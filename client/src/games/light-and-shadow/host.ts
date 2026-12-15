// Light & Shadow: side view, working together. Each player is Light or Shadow.
// Glow blocks are lit while a lamp shines on them; Light players stand only on
// lit blocks, Shadow players only on dark ones, and to the other side a block
// is air. Levers and plates switch lamps, so every flip changes the path for
// the other side. A team clears a level when everyone stands at their own door
// at once. Bigger groups split into teams that race on copies of the level.
//
// Built on the platform kit: one kit world per team copy (play.ts), the kit's
// bodies, jumping, tile collision, fit cameras, split views and avatars. This
// file runs the levels, the phones, the sounds and the TV picture. A level
// saves when it starts and when it ends (the next level, the stars won); a
// host refresh replays the level it was in with the stars kept, and a refresh
// after the last level goes to the results.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { STEP_MS, clamp, ease, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { BODY_SIZE } from '../_platform-kit/tuning.ts';
import { makeTileset } from '../_platform-kit/tiles.ts';
import type { Level } from '../_platform-kit/level.ts';
import { parseLevel } from '../_platform-kit/level.ts';
import type { Body } from '../_platform-kit/bodies.ts';
import type { CameraState, View } from '../_platform-kit/camera.ts';
import { createCamera, snapCamera, viewOf } from '../_platform-kit/camera.ts';
import { AVATAR_MIN_PX, AVATAR_SCALE, TAG_MIN_SCALE, drawBodies, drawTiles } from '../_platform-kit/draw.ts';
import { readPad } from '../_platform-kit/pad.ts';
import { formTeams } from '../_platform-kit/teams.ts';
import { drawAura, drawBadge, drawBeam, drawBurst, drawDoor, drawGlowBlock, drawLamp, drawLever, drawPlate, drawWire, lightColors } from './art.ts';
import { TEAM_TAG_PX, placeCopies } from './layout.ts';
import { LEVELS, LIGHT_TILES } from './levels.ts';
import type { Role } from './light.ts';
import { ROLES, isGlow, stopsLight } from './light.ts';
import { manifest } from './manifest.ts';
import type { Play, PlayEvent } from './play.ts';
import { addMember, bodyOf, createPlay, everyoneHome, leverInReach, memberOf, now as playNow, removeMember, resetPlay, setRole, stepPlay } from './play.ts';
import type { Tally } from './rules.ts';
import {
  BREAK_MS,
  HURRY_MS,
  LEVEL_MS,
  MIN_AVATAR_PX,
  MIN_BADGE_PX,
  RESET_HOLD_MS,
  TENSE_MS,
  awardsFor,
  clearStars,
  emptyTally,
  liveVotes,
  placements,
  rebalance,
  rolesFor,
  sideToJoin,
  votesNeeded,
} from './rules.ts';

export interface Saved {
  /** The level to play, an index into LEVELS; LEVELS.length once the last has been played. */
  level: number;
  /** Who plays together, in team order. */
  teams: PlayerId[][];
  tallies: Record<PlayerId, Tally>;
}

export const TEAM_NAMES = ['Lantern', 'Candle', 'Torch', 'Star'];
const TILESET = makeTileset(LIGHT_TILES);

/** How tall an avatar is drawn at this zoom, in world units: the kit's size, never under MIN_AVATAR_PX on screen. */
export function avatarSize(zoom: number): number {
  return Math.max(BODY_SIZE * AVATAR_SCALE, Math.max(MIN_AVATAR_PX, AVATAR_MIN_PX) / zoom);
}

/** Teams of one join the smallest other team. */
export function mergeLoners(list: readonly PlayerId[][]): PlayerId[][] {
  const out = list.map((t) => [...t]).filter((t) => t.length > 0);
  for (;;) {
    const i = out.findIndex((t) => t.length === 1);
    if (i < 0 || out.length < 2) return out;
    const [lone] = out.splice(i, 1);
    const smallest = out.reduce((best, t) => (t.length < best.length ? t : best), out[0]!);
    smallest.push(lone![0]!);
  }
}

interface Copy {
  index: number;
  name: string;
  play: Play;
  camera: CameraState;
  /** The band over the view for the team tag; null with one copy. */
  tag: Rect | null;
  votes: Map<PlayerId, number>;
  cleared: boolean;
  /** Game time it cleared, for the doors' burst. */
  clearedAt: number;
  /** Flips waiting for the next step, by player. */
  flips: PlayerId[];
}

interface Seat {
  player: Player;
  copy: Copy;
  canFlip: boolean;
  /** Reset pips as last sent, to patch only on a change. */
  pips: string;
}

interface Puff {
  copy: Copy;
  x: number;
  y: number;
  at: number;
}

type Phase = 'ready' | 'playing' | 'break' | 'over';

/** The doors' burst on a clear, in ms. */
const BURST_MS = 1300;
/** Name tags: the kit's scale at zoom 1, and the room kept between two side by side. */
const TAG_SCALE = 0.8;
const TAG_GAP = 4;

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    // A checkpoint past the last level: the game was over, bar the results.
    const finished = (resume?.level ?? 0) >= LEVELS.length;
    let levelIndex = clamp(Math.floor(resume?.level ?? 0), 0, LEVELS.length - 1);
    const tallies = new Map<PlayerId, Tally>();
    for (const p of ctx.players) tallies.set(p.id, { ...emptyTally(), ...(resume?.tallies?.[p.id] ?? {}) });
    const order = (): PlayerId[] => ctx.players.map((p) => p.id);

    // Teams: kept from the checkpoint (minus anyone gone), else formed now.
    let teams: PlayerId[][] = resume?.teams
      ? resume.teams.map((t) => t.filter((id) => ctx.player(id)))
      : formTeams(order(), { max: 4, random: ctx.random });
    const missing = order().filter((id) => !teams.some((t) => t.includes(id)));
    if (missing.length > 0) teams = [...teams, missing];
    teams = mergeLoners(teams);

    let copies: Copy[] = [];
    const seats = new Map<PlayerId, Seat>();
    let phase: Phase = 'ready';
    let levelStart = 0;
    let endsAt = LEVEL_MS;
    let tense = false;
    let anyCleared = false;
    let puffs: Puff[] = [];
    let dead = false;

    const note = (p: Player): number => colorIndex(p.color.id);
    const levelOf = (): Level => parseLevel(LEVELS[levelIndex]!, TILESET);
    const live = (): Copy[] => copies.filter((c) => c.play.members.length > 0);
    const roleOf = (seat: Seat): Role => memberOf(seat.copy.play, seat.player.id)?.role ?? 'light';
    const homeOf = (seat: Seat): boolean => (memberOf(seat.copy.play, seat.player.id)?.homeSince ?? null) !== null;
    const starsOf = (id: PlayerId): number => tallies.get(id)?.stars ?? 0;

    /** Builds every team's copy of the level, everyone at their start. */
    const setUpLevel = (): void => {
      const level = levelOf();
      const places = placeCopies(teams.length, level.width / level.height, ctx.players.length);
      seats.clear();
      copies = teams.map((members, i) => {
        const roles = rolesFor(members, levelIndex);
        const play = createPlay(
          level,
          ctx.random.int(1, 2 ** 31),
          members.map((id) => ({ id, role: roles.get(id) ?? 'light' })),
        );
        const copy: Copy = {
          index: i,
          name: TEAM_NAMES[i] ?? `Team ${i + 1}`,
          play,
          camera: createCamera(play.world, { mode: 'fit', viewport: places[i]!.view }),
          tag: places[i]!.tag,
          votes: new Map(),
          cleared: false,
          clearedAt: -1,
          flips: [],
        };
        for (const id of members) {
          const player = ctx.player(id);
          if (player) seats.set(id, { player, copy, canFlip: false, pips: '' });
        }
        return copy;
      });
      puffs = [];
      anyCleared = false;
      tense = false;
    };

    /** Lays the copies still in play out again, after a whole team has gone: the rest close up. */
    const relayout = (): void => {
      const racing = live();
      const level = levelOf();
      const places = placeCopies(racing.length, level.width / level.height, ctx.players.length);
      racing.forEach((copy, i) => {
        copy.camera.viewport = places[i]!.view;
        copy.tag = places[i]!.tag;
        snapCamera(copy.camera, copy.play.world, []);
      });
    };

    // --- Phones ---

    const resetPips = (copy: Copy): { filled: number; total: number } => {
      const members = copy.play.members.map((m) => m.id);
      const connected = members.filter((id) => ctx.player(id)?.connected).length;
      return { filled: liveVotes(copy.votes, members, ctx.time.now()).length, total: votesNeeded(connected) };
    };

    const padScreen = (seat: Seat): ControllerScreen => {
      const pips = resetPips(seat.copy);
      seat.pips = `${pips.filled}/${pips.total}`;
      const role = roleOf(seat);
      return {
        template: 'gamepad',
        left: { type: 'joystick', id: 'move', mode: 'horizontal' },
        right: [
          { type: 'button', id: 'jump', label: 'Jump' },
          { type: 'button', id: 'flip', label: 'Flip', icon: 'bolt', disabled: !seat.canFlip },
          { type: 'button', id: 'reset', label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS, pips },
        ],
        status: {
          type: 'status',
          id: 'state',
          icon: role === 'light' ? 'sun' : 'moon',
          title: role === 'light' ? 'Light' : 'Shadow',
          score: starsOf(seat.player.id),
          ...(homeOf(seat) ? { text: 'Home', tone: 'good' as const } : {}),
        },
      };
    };

    const clearedScreen = (seat: Seat): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'star', title: 'Cleared', score: starsOf(seat.player.id), tone: 'good' },
    });

    const timeScreen = (seat: Seat): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'clock', title: 'Time', score: starsOf(seat.player.id), tone: 'warn' },
    });

    /** The screen a player should have now. */
    const screenFor = (seat: Seat): ControllerScreen => (seat.copy.cleared ? clearedScreen(seat) : padScreen(seat));

    const syncPips = (copy: Copy): void => {
      if (copy.cleared || phase !== 'playing') return;
      const pips = resetPips(copy);
      const key = `${pips.filled}/${pips.total}`;
      for (const m of copy.play.members) {
        const seat = seats.get(m.id);
        if (!seat || key === seat.pips) continue;
        seat.pips = key;
        ctx.controller.patch(seat.player, 'reset', { pips });
      }
    };

    const showScores = (): void => {
      ctx.hud.scores(ctx.players.map((p) => ({ playerId: p.id, value: starsOf(p.id) })));
    };

    // --- Levels ---

    /** Who plays together now: the copies' members, minus anyone kicked, with nobody left alone. */
    const teamsNow = (): PlayerId[][] => mergeLoners(live().map((c) => c.play.members.map((m) => m.id)));

    const save = (level: number): void => {
      ctx.checkpoint({ level, teams: teamsNow(), tallies: Object.fromEntries(tallies) });
    };

    const beginLevel = (): void => {
      phase = 'playing';
      levelStart = ctx.time.now();
      endsAt = levelStart + LEVEL_MS;
      save(levelIndex);
      ctx.hud.timer({ endsAt, totalMs: LEVEL_MS });
      ctx.audio.music('chill');
      showScores();
      ctx.hud.banner(LEVELS[levelIndex]!.name ?? `Level ${levelIndex + 1}`);
    };

    const clearCopy = (copy: Copy): void => {
      if (copy.cleared || phase !== 'playing') return;
      copy.cleared = true;
      const t = ctx.time.now();
      copy.clearedAt = t;
      const racing = live();
      const stars = clearStars(racing.length, !anyCleared);
      anyCleared = true;
      let first: { id: PlayerId; at: number } | null = null;
      for (const m of copy.play.members) {
        const tally = tallies.get(m.id) ?? emptyTally();
        tally.stars += stars;
        tally.ms += t - levelStart;
        tallies.set(m.id, tally);
        if (m.homeSince !== null && (!first || m.homeSince < first.at)) first = { id: m.id, at: m.homeSince };
      }
      if (first) tallies.get(first.id)!.firstHome += 1;
      for (const m of copy.play.members) {
        const seat = seats.get(m.id);
        if (!seat) continue;
        ctx.controller.set(seat.player, clearedScreen(seat));
        ctx.controller.buzz(seat.player, 'win');
      }
      ctx.audio.sfx('goal');
      showScores();
      // A lone team has the seal on its copy; a race names who cleared.
      if (racing.length > 1) ctx.hud.banner(`${copy.name} clears`, { tone: 'good' });
      if (racing.every((c) => c.cleared)) {
        endLevel();
        return;
      }
      if (endsAt - t > HURRY_MS) {
        endsAt = t + HURRY_MS;
        ctx.hud.timer({ endsAt, totalMs: LEVEL_MS });
        ctx.hud.banner('Hurry', { tone: 'warn' });
      }
    };

    const endLevel = (): void => {
      if (phase !== 'playing') return;
      phase = 'break';
      ctx.hud.timer(null);
      let timedOut = false;
      for (const copy of live()) {
        if (copy.cleared) continue;
        timedOut = true;
        for (const m of copy.play.members) {
          const tally = tallies.get(m.id) ?? emptyTally();
          tally.ms += LEVEL_MS;
          tallies.set(m.id, tally);
          const seat = seats.get(m.id);
          if (seat) ctx.controller.set(seat.player, timeScreen(seat));
        }
      }
      if (timedOut) {
        ctx.audio.sfx('timer-end');
        if (!anyCleared) ctx.hud.banner('Time', { tone: 'warn' });
      } else {
        ctx.audio.sfx('round-end');
      }
      // The stars are banked: a refresh in the break goes on to the next level (or the results).
      save(levelIndex + 1);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (levelIndex >= LEVELS.length - 1) {
          finishGame();
          return;
        }
        const before = new Map([...seats.values()].map((seat) => [seat.player.id, roleOf(seat)]));
        levelIndex += 1;
        teams = teamsNow();
        setUpLevel();
        for (const seat of seats.values()) {
          ctx.controller.set(seat.player, padScreen(seat));
          if (before.get(seat.player.id) !== roleOf(seat)) ctx.controller.buzz(seat.player, 'turn');
        }
        // The card runs on real time: the game may have been quit while it showed.
        void ctx.hud.interstitial(`Level ${levelIndex + 1}`, { subtitle: LEVELS[levelIndex]!.name }).then(() => {
          if (!dead && phase === 'break') beginLevel();
        });
      });
    };

    const finishGame = (): void => {
      if (phase === 'over') return;
      phase = 'over';
      const ids = order();
      ctx.end({ placements: placements(ids, tallies), awards: awardsFor(ids, tallies) });
    };

    // --- Input ---

    ctx.input.on('flip', 'down', (player) => {
      const seat = seats.get(player.id);
      if (seat && phase === 'playing' && !seat.copy.cleared) seat.copy.flips.push(player.id);
    });

    ctx.input.on('reset', 'up', (player, event) => {
      const seat = seats.get(player.id);
      if (!seat || phase !== 'playing' || seat.copy.cleared) return;
      if (event.ms < RESET_HOLD_MS * 0.9) return;
      const copy = seat.copy;
      copy.votes.set(player.id, ctx.time.now());
      const members = copy.play.members.map((m) => m.id);
      const connected = members.filter((id) => ctx.player(id)?.connected).length;
      if (liveVotes(copy.votes, members, ctx.time.now()).length >= votesNeeded(connected)) {
        copy.votes.clear();
        handle(copy, resetPlay(copy.play));
        for (const m of copy.play.members) {
          const s = seats.get(m.id);
          if (s) ctx.controller.set(s.player, padScreen(s));
        }
        ctx.audio.sfx('crumble');
      } else {
        ctx.audio.sfx('tick');
      }
      syncPips(copy);
    });

    // --- Players coming and going ---

    ctx.on('playerLeft', (player) => {
      tallies.delete(player.id);
      const seat = seats.get(player.id);
      seats.delete(player.id);
      if (seat) {
        const copy = seat.copy;
        removeMember(copy.play, player.id);
        copy.votes.delete(player.id);
        const members = copy.play.members;
        const playing = phase === 'playing';
        // Mid-level, only a team still playing takes a newcomer: one that has cleared is done with it.
        const open = live().filter((c) => c !== copy && !(playing && c.cleared));
        if (members.length === 1 && playing && copy.cleared) {
          // Alone on a copy that has cleared: done for this level, and with a team again at the next.
        } else if (members.length === 1 && open.length > 0) {
          // Alone on a copy: join the smallest other team, on the side it has fewer of.
          const loneId = members[0]!.id;
          const lone = seats.get(loneId);
          const was = members[0]!.role;
          const to = open.reduce((best, c) => (c.play.members.length < best.play.members.length ? c : best), open[0]!);
          removeMember(copy.play, loneId);
          const roles = new Map(to.play.members.map((m) => [m.id, m.role]));
          const side = sideToJoin([...roles.keys()], roles);
          addMember(to.play, loneId, side);
          if (lone) {
            lone.copy = to;
            lone.canFlip = false;
            if (playing) ctx.controller.set(lone.player, screenFor(lone));
            if (side !== was) ctx.controller.buzz(lone.player, 'turn');
          }
        } else if (members.length === 1 && playing && live().length > 1) {
          // Alone, and every other team has cleared: nobody finishes alone, so the level ends now.
          endLevel();
        } else {
          // Nobody left on one side: a teammate switches.
          const roles = new Map(members.map((m) => [m.id, m.role]));
          const switched = rebalance(
            members.map((m) => m.id),
            roles,
          );
          const moved = switched ? seats.get(switched) : undefined;
          if (switched && moved) {
            setRole(copy.play, switched, roles.get(switched)!);
            if (phase === 'playing' && !copy.cleared) ctx.controller.set(moved.player, padScreen(moved));
            ctx.controller.buzz(moved.player, 'turn');
          }
        }
        for (const c of copies) syncPips(c);
        if (copy.play.members.length === 0) relayout();
        // The last team still playing may have just lost its last member.
        const racing = live();
        if (phase === 'playing' && racing.length > 0 && racing.every((c) => c.cleared)) endLevel();
      }
      showScores();
    });

    ctx.on('playerDisconnected', (player) => {
      const seat = seats.get(player.id);
      if (seat) syncPips(seat.copy);
    });
    ctx.on('playerReconnected', (player) => {
      const seat = seats.get(player.id);
      if (seat) syncPips(seat.copy);
    });

    // --- One copy's step ---

    /** Sound, phones and pictures for what happened in a copy. */
    const handle = (copy: Copy, events: readonly PlayEvent[]): void => {
      for (const e of events) {
        const seat = 'id' in e ? seats.get(e.id) : undefined;
        switch (e.type) {
          case 'flip':
            if (seat) {
              const tally = tallies.get(seat.player.id) ?? emptyTally();
              tally.flips += 1;
              tallies.set(seat.player.id, tally);
              ctx.controller.buzz(seat.player, 'tap');
              ctx.audio.sfx('select', { color: note(seat.player), gain: 0.5 });
            }
            break;
          case 'lamp':
            ctx.audio.sfx(e.on ? 'reveal' : 'whoosh', { gain: 0.5 });
            break;
          case 'fall':
            puffs.push({ copy, x: e.x, y: e.y, at: ctx.time.now() });
            if (seat) {
              ctx.audio.sfx('fall', { color: note(seat.player), gain: 0.6 });
              ctx.controller.buzz(seat.player, 'hit');
            }
            break;
          case 'back':
            puffs.push({ copy, x: e.x, y: e.y, at: ctx.time.now() });
            break;
          case 'home':
            if (seat && phase === 'playing' && !copy.cleared) {
              ctx.controller.patch(seat.player, 'state', e.home ? { text: 'Home', tone: 'good' } : { text: null, tone: null });
              if (e.home) ctx.audio.sfx('score', { color: note(seat.player), gain: 0.6 });
            }
            break;
          case 'jump':
            if (seat) ctx.audio.sfx('jump', { color: note(seat.player), gain: 0.35 });
            break;
          case 'lift':
            break;
        }
      }
    };

    const stepCopy = (copy: Copy): void => {
      const play = copy.play;
      const playing = phase === 'playing' && !copy.cleared;
      for (const m of play.members) {
        const body = bodyOf(play, m.id);
        const seat = seats.get(m.id);
        // A sleeping phone is out of play: no plates, no levers, not needed at a door.
        m.asleep = !(ctx.player(m.id)?.connected ?? false);
        if (!body || !seat) continue;
        if (playing && m.respawnAt === null) {
          readPad(ctx.input, seat.player, body);
        } else {
          body.move = 0;
          body.jumpHeld = false;
        }
      }
      handle(copy, stepPlay(play, playing ? copy.flips.splice(0) : [], STEP_MS));
      if (!playing) copy.flips.length = 0;

      // The Flip button wakes up only within reach of a lever.
      for (const m of play.members) {
        const seat = seats.get(m.id);
        const body = bodyOf(play, m.id);
        if (!seat || !body) continue;
        const can = playing && leverInReach(play, body) >= 0;
        if (can !== seat.canFlip) {
          seat.canFlip = can;
          if (playing) ctx.controller.patch(seat.player, 'flip', { disabled: can ? null : true });
        }
      }
      if (playing && everyoneHome(play)) clearCopy(copy);
    };

    if (finished) {
      // Every level was played: the results come straight after the countdown.
      for (const p of ctx.players) {
        ctx.controller.set(p, { template: 'message', status: { type: 'status', id: 'state', icon: 'star', title: 'Done', score: starsOf(p.id) } });
      }
    } else {
      setUpLevel();
      // Phones are ready before the countdown (later levels get theirs before their card).
      for (const seat of seats.values()) ctx.controller.set(seat.player, padScreen(seat));
    }

    // --- Drawing ---

    /** The night behind a level: world-bg, darkening towards world-void at the bottom. */
    const drawNight = (g: CanvasRenderingContext2D, vp: Rect): void => {
      const t = ctx.theme;
      g.save();
      g.fillStyle = t['world-bg'];
      g.fillRect(vp.x, vp.y, vp.w, vp.h);
      const fade = g.createLinearGradient(0, vp.y, 0, vp.y + vp.h);
      fade.addColorStop(0, t['world-bg']);
      fade.addColorStop(1, t['world-void']);
      g.globalAlpha = 0.6;
      g.fillStyle = fade;
      g.fillRect(vp.x, vp.y, vp.w, vp.h);
      g.restore();
    };

    const drawCopy = (g: CanvasRenderingContext2D, copy: Copy, alpha: number): void => {
      const t = ctx.theme;
      const colors = lightColors(t);
      const view = viewOf(copy.camera, alpha);
      const zoom = view.camera.zoom;
      const play = copy.play;
      const world = play.world;
      const rig = play.rig;
      const level = play.level;
      const tile = rig.tile;
      const wt = playNow(play);
      const size = avatarSize(zoom);
      drawNight(g, view.viewport);
      withCamera(g, view.camera, view.viewport, () => {
        // Wires first, so stone hides them where they pass behind it.
        rig.levers.forEach((lever, i) => {
          for (const lamp of lever.lamps) drawWire(g, t, lever.thing, rig.lamps[lamp]!.thing, tile, Math.max(0, 1 - (wt - play.leverAt[i]!) / 500));
        });
        rig.plates.forEach((plate, i) => {
          for (const lamp of plate.lamps) drawWire(g, t, plate.thing, rig.lamps[lamp]!.thing, tile, play.pressed[i] ? 1 : 0);
        });
        rig.lamps.forEach((lamp, i) => {
          if (play.on[i]) drawBeam(g, t, colors, lamp, rig.cols, tile, Math.max(0, 1 - (wt - play.lampAt[i]!) / 300));
        });
        drawTiles(g, t, world, view, {
          drawTile: (gg, type, col, row, rect) => {
            if (!isGlow(type)) return;
            const cell = row * rig.cols + col;
            drawGlowBlock(gg, t, colors, rect, play.lit[cell] === 1, col, row, Math.max(0, 1 - (wt - play.cellAt[cell]!) / 250));
          },
        });
        rig.lamps.forEach((lamp, i) => {
          const c = lamp.thing.col;
          const r = lamp.thing.row;
          const [bc, br] = lamp.dir === 'down' ? [c, r - 1] : lamp.dir === 'up' ? [c, r + 1] : lamp.dir === 'right' ? [c - 1, r] : [c + 1, r];
          const inside = bc >= 0 && br >= 0 && bc < rig.cols && br < rig.rows;
          const held = !inside || stopsLight(level.tiles.types[level.cells[br * rig.cols + bc]!]!);
          drawLamp(g, t, colors, lamp, tile, play.on[i]!, held ? (lamp.dir === 'down' || lamp.dir === 'up' ? 'ceiling' : 'wall') : 'none');
        });
        rig.plates.forEach((plate, i) => drawPlate(g, t, colors, plate.thing.x, plate.thing.y + tile / 2, tile, play.pressed[i] ? 1 : 0));
        for (const role of ROLES) {
          const door = rig.doors[role];
          // Pips for the awake (a sleeper is not needed), but one at least: a side all asleep is waited for.
          const awake = play.members.filter((m) => m.role === role && !m.asleep);
          const home = awake.filter((m) => m.homeSince !== null).length;
          drawDoor(g, t, colors, role, door.x, door.y + tile / 2, tile, home, Math.max(1, awake.length), copy.cleared ? 1 : 0);
        }
        // Auras behind the avatars, the avatars, then the role badges on top.
        // The kit stands each avatar on its box's floor, `size` tall.
        const centre = (b: Body): { x: number; y: number } => ({ x: b.px + (b.x - b.px) * alpha, y: b.py + (b.y - b.py) * alpha + b.h / 2 - size / 2 });
        for (const m of play.members) {
          const body = bodyOf(play, m.id);
          if (!body || !body.active) continue;
          const p = centre(body);
          drawAura(g, colors, m.role, p.x, p.y, size);
        }
        drawBodies(g, ctx, world, view, alpha, {
          ring: true,
          alpha: (b) => (wt < (memberOf(play, b.id)?.ghostUntil ?? 0) ? 0.55 : 1),
          expression: (b, player) => {
            if (!player.connected) return 'asleep';
            if (copy.cleared) return 'cheer';
            return (memberOf(play, b.id)?.homeSince ?? null) !== null ? 'happy' : undefined;
          },
        });
        // Levers over the avatars: one standing at a lever never hides it.
        const ready = new Set<number>();
        for (const m of play.members) {
          const body = bodyOf(play, m.id);
          const i = body && !m.asleep ? leverInReach(play, body) : -1;
          if (i >= 0) ready.add(i);
        }
        rig.levers.forEach((lever, i) => {
          const k = clamp((wt - play.leverAt[i]!) / 160, 0, 1);
          const swing = play.levers[i] ? ease.outBack(k) : 1 - ease.outBack(k);
          drawLever(g, t, colors, lever.thing.x, lever.thing.y + tile / 2, tile, swing, ready.has(i));
        });
        const badge = Math.max(MIN_BADGE_PX / zoom, size * 0.4);
        for (const m of play.members) {
          const body = bodyOf(play, m.id);
          if (!body || !body.active) continue;
          const p = centre(body);
          drawBadge(g, t, colors, m.role, p.x + size * 0.36, p.y - size * 0.36, badge);
        }
        // A clear bursts both doors.
        const gameNow = ctx.time.now();
        const burst = copy.cleared ? (gameNow - copy.clearedAt) / BURST_MS : 2;
        if (burst >= 0 && burst < 1) {
          for (const role of ROLES) {
            const door = rig.doors[role];
            drawBurst(g, t, colors, door.x, door.y + tile / 2 - tile * 0.65, tile, burst);
          }
        }
        // Puffs where someone fell or came back.
        g.save();
        g.fillStyle = t['world-line'];
        for (const puff of puffs) {
          if (puff.copy !== copy) continue;
          const k = (gameNow - puff.at) / 450;
          if (k < 0 || k > 1) continue;
          g.globalAlpha = 1 - k;
          for (let i = 0; i < 6; i += 1) {
            const a = (i / 6) * Math.PI * 2;
            g.beginPath();
            g.arc(puff.x + Math.cos(a) * tile * 0.6 * k, puff.y + Math.sin(a) * tile * 0.6 * k, tile * 0.12 * (1 - k * 0.5), 0, Math.PI * 2);
            g.fill();
          }
        }
        g.restore();
      });
      drawTags(g, copy, view, alpha, size);
      if (copy.tag) drawTeamTag(g, copy, copy.tag);
      if (copy.cleared) drawClearedSeal(g, view.viewport);
    };

    /**
     * Name tags over the heads, sized as the kit's, but tags that would
     * overlap (two players at their doors side by side) spread apart sideways.
     */
    const drawTags = (g: CanvasRenderingContext2D, copy: Copy, view: View, alpha: number, size: number): void => {
      const vp = view.viewport;
      const scale = clamp(TAG_SCALE * view.camera.zoom, TAG_MIN_SCALE, TAG_SCALE);
      // The SDK's tag: 28 px text in a pill 1.5 times as tall.
      const px = 28 * scale;
      const h = px * 1.5;
      g.save();
      g.font = font(px);
      const tags: { player: Player; x: number; y: number; w: number }[] = [];
      for (const m of copy.play.members) {
        const b = bodyOf(copy.play, m.id);
        const player = ctx.player(m.id);
        if (!b || !b.active || !player) continue;
        const x = b.px + (b.x - b.px) * alpha;
        const y = b.py + (b.y - b.py) * alpha;
        const head = worldToStage(view.camera, vp, { x, y: y + b.h / 2 - size });
        tags.push({ player, x: head.x, y: head.y - 22 * scale, w: g.measureText(player.name).width + px * 1.1 });
      }
      g.restore();
      tags.sort((a, b) => a.x - b.x);
      // Push overlapping neighbours apart, keeping every tag inside the view (one at an edge pushes the rest inward).
      for (let pass = 0; pass < 16; pass += 1) {
        for (let i = 0; i < tags.length; i += 1) {
          for (let j = i + 1; j < tags.length; j += 1) {
            const a = tags[i]!;
            const b = tags[j]!;
            const need = (a.w + b.w) / 2 + TAG_GAP - (b.x - a.x);
            if (Math.abs(a.y - b.y) >= h || need <= 0) continue;
            a.x -= need / 2;
            b.x += need / 2;
          }
        }
        for (const tag of tags) tag.x = clamp(tag.x, vp.x + tag.w / 2, vp.x + vp.w - tag.w / 2);
      }
      g.save();
      g.beginPath();
      g.rect(vp.x, vp.y, vp.w, vp.h);
      g.clip();
      for (const tag of tags) ctx.hud.nameTag(g, tag.player, tag.x, tag.y, { scale });
      g.restore();
    };

    const font = (px: number): string => `${ctx.theme['weight-display']} ${px}px ${ctx.theme['font-display']}`;

    /** The team's name and stars, in the band over its copy. */
    const drawTeamTag = (g: CanvasRenderingContext2D, copy: Copy, band: Rect): void => {
      const t = ctx.theme;
      const stars = Math.max(0, ...copy.play.members.map((m) => starsOf(m.id)));
      const text = `${copy.name}  ★ ${stars}`;
      const h = TEAM_TAG_PX * 1.5;
      g.save();
      g.font = font(TEAM_TAG_PX);
      const w = g.measureText(text).width + 36;
      g.beginPath();
      g.roundRect(band.x, band.y, w, h, t['radius-pill']);
      g.fillStyle = t.surface;
      g.globalAlpha = 0.92;
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = t.ink;
      g.textBaseline = 'middle';
      g.fillText(text, band.x + 18, band.y + h / 2 + 1);
      g.restore();
    };

    const drawClearedSeal = (g: CanvasRenderingContext2D, vp: Rect): void => {
      const t = ctx.theme;
      const big = copies.length === 1;
      g.save();
      g.globalAlpha = 0.35;
      g.fillStyle = t.overlay;
      g.fillRect(vp.x, vp.y, vp.w, vp.h);
      g.globalAlpha = 1;
      g.font = font(big ? 72 : 52);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const text = 'Cleared';
      const w = g.measureText(text).width + 60;
      const h = big ? 110 : 80;
      g.beginPath();
      g.roundRect(vp.x + vp.w / 2 - w / 2, vp.y + vp.h / 2 - h / 2, w, h, t['radius-l']);
      g.fillStyle = t.surface;
      g.fill();
      g.lineWidth = t['outline-width'];
      g.strokeStyle = t.good;
      g.stroke();
      g.fillStyle = t.ink;
      g.fillText(text, vp.x + vp.w / 2, vp.y + vp.h / 2 + 2);
      g.restore();
    };

    return {
      start() {
        if (finished) finishGame();
        else beginLevel();
      },

      update() {
        if (phase === 'over') return;
        const t = ctx.time.now();
        for (const copy of live()) stepCopy(copy);
        puffs = puffs.filter((p) => t - p.at < 600);
        if (phase !== 'playing') return;
        // Votes go stale; the phones' pips follow.
        if (Math.floor(t / 500) !== Math.floor((t - STEP_MS) / 500)) for (const copy of copies) syncPips(copy);
        if (!tense && endsAt - t <= TENSE_MS) {
          tense = true;
          ctx.audio.music('tense');
        }
        if (t >= endsAt) endLevel();
      },

      render(g, alpha) {
        // A copy whose whole team has gone is not drawn.
        for (const copy of live()) drawCopy(g, copy, alpha);
      },

      destroy() {
        dead = true;
        seats.clear();
        copies = [];
        puffs = [];
      },
    };
  },
});

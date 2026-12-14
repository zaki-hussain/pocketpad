// Light & Shadow: side view, working together. Each player is Light or Shadow.
// Glow blocks are lit while a lamp shines on them; Light players stand only on
// lit blocks, Shadow players only on dark ones, and to the other side a block
// is air. Levers and plates switch lamps, so every flip changes the path for
// the other side. A team clears a level when everyone stands at their own door
// at once. Bigger groups split into teams that race on copies of the level.
//
// Built on the platform kit: one kit world per team copy (play.ts), the kit's
// bodies, jumping, tile collision, fit cameras, split views and avatars. This
// file runs the levels, the phones, the sounds and the TV picture. Each level
// starts from a checkpoint; a host refresh replays the level with the stars kept.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { STEP_MS, clamp, ease, withCamera } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { BODY_SIZE } from '../_platform-kit/tuning.ts';
import { makeTileset } from '../_platform-kit/tiles.ts';
import type { Level } from '../_platform-kit/level.ts';
import { parseLevel } from '../_platform-kit/level.ts';
import type { Body } from '../_platform-kit/bodies.ts';
import type { CameraState } from '../_platform-kit/camera.ts';
import { PLAY_AREA, createCamera, splitViews, viewOf } from '../_platform-kit/camera.ts';
import { AVATAR_MIN_PX, AVATAR_SCALE, drawBodies, drawNameTags, drawTiles } from '../_platform-kit/draw.ts';
import { readPad } from '../_platform-kit/pad.ts';
import { formTeams } from '../_platform-kit/teams.ts';
import { drawAura, drawBadge, drawBeam, drawDoor, drawGlowBlock, drawLamp, drawLever, drawPlate, drawWire, lightColors } from './art.ts';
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
  /** The level to play, an index into LEVELS. */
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
  votes: Map<PlayerId, number>;
  cleared: boolean;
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

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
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
      const views = splitViews(teams.length, level.width / level.height, PLAY_AREA);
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
          camera: createCamera(play.world, { mode: 'fit', viewport: views[i] ?? PLAY_AREA }),
          votes: new Map(),
          cleared: false,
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

    const save = (): void => {
      ctx.checkpoint({
        level: levelIndex,
        teams: live().map((c) => c.play.members.map((m) => m.id)),
        tallies: Object.fromEntries(tallies),
      });
    };

    const beginLevel = (): void => {
      phase = 'playing';
      levelStart = ctx.time.now();
      endsAt = levelStart + LEVEL_MS;
      save();
      ctx.hud.timer({ endsAt, totalMs: LEVEL_MS });
      ctx.audio.music('chill');
      showScores();
      ctx.hud.banner(LEVELS[levelIndex]!.name ?? `Level ${levelIndex + 1}`);
    };

    const clearCopy = (copy: Copy): void => {
      if (copy.cleared || phase !== 'playing') return;
      copy.cleared = true;
      const t = ctx.time.now();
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
      ctx.hud.banner(racing.length > 1 ? `${copy.name} clears` : 'Cleared', { tone: 'good' });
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
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (levelIndex >= LEVELS.length - 1) {
          finishGame();
          return;
        }
        levelIndex += 1;
        teams = mergeLoners(live().map((c) => c.play.members.map((m) => m.id)));
        setUpLevel();
        for (const seat of seats.values()) {
          ctx.controller.set(seat.player, padScreen(seat));
          ctx.controller.buzz(seat.player, 'turn');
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
        const others = live().filter((c) => c !== copy);
        if (members.length === 1 && others.length > 0) {
          // Alone on a copy: join the smallest other team, on the side it has fewer of.
          const loneId = members[0]!.id;
          const lone = seats.get(loneId);
          const to = others.reduce((best, c) => (c.play.members.length < best.play.members.length ? c : best), others[0]!);
          removeMember(copy.play, loneId);
          const roles = new Map(to.play.members.map((m) => [m.id, m.role]));
          addMember(to.play, loneId, sideToJoin([...roles.keys()], roles));
          if (lone) {
            lone.copy = to;
            lone.canFlip = false;
            if (phase === 'playing') ctx.controller.set(lone.player, screenFor(lone));
            ctx.controller.buzz(lone.player, 'turn');
          }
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
      if (playing && everyoneHome(play, (id) => ctx.player(id)?.connected ?? false)) clearCopy(copy);
    };

    setUpLevel();
    // Phones are ready before the countdown (later levels get theirs before their card).
    for (const seat of seats.values()) ctx.controller.set(seat.player, padScreen(seat));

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
        const ready = new Set<number>();
        for (const m of play.members) {
          const body = bodyOf(play, m.id);
          const i = body ? leverInReach(play, body) : -1;
          if (i >= 0) ready.add(i);
        }
        rig.levers.forEach((lever, i) => {
          const k = clamp((wt - play.leverAt[i]!) / 160, 0, 1);
          const swing = play.levers[i] ? ease.outBack(k) : 1 - ease.outBack(k);
          drawLever(g, t, colors, lever.thing.x, lever.thing.y + tile / 2, tile, swing, ready.has(i));
        });
        rig.plates.forEach((plate, i) => drawPlate(g, t, colors, plate.thing.x, plate.thing.y + tile / 2, tile, play.pressed[i] ? 1 : 0));
        for (const role of ROLES) {
          const door = rig.doors[role];
          const side = play.members.filter((m) => m.role === role);
          const home = side.filter((m) => m.homeSince !== null).length;
          drawDoor(g, t, colors, role, door.x, door.y + tile / 2, tile, home, side.length, copy.cleared ? 1 : 0);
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
        const badge = Math.max(MIN_BADGE_PX / zoom, size * 0.4);
        for (const m of play.members) {
          const body = bodyOf(play, m.id);
          if (!body || !body.active) continue;
          const p = centre(body);
          drawBadge(g, t, colors, m.role, p.x + size * 0.36, p.y - size * 0.36, badge);
        }
        // Puffs where someone fell or came back.
        g.save();
        g.fillStyle = t['world-line'];
        const gameNow = ctx.time.now();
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
      drawNameTags(g, ctx, world, view, alpha);
      if (copies.length > 1) drawTeamTag(g, copy, view.viewport);
      if (copy.cleared) drawClearedSeal(g, view.viewport);
    };

    const font = (px: number): string => `${ctx.theme['weight-display']} ${px}px ${ctx.theme['font-display']}`;

    const drawTeamTag = (g: CanvasRenderingContext2D, copy: Copy, vp: Rect): void => {
      const t = ctx.theme;
      const stars = Math.max(0, ...copy.play.members.map((m) => starsOf(m.id)));
      const text = `${copy.name}  ★ ${stars}`;
      g.save();
      g.font = font(30);
      const w = g.measureText(text).width + 36;
      g.beginPath();
      g.roundRect(vp.x + 10, vp.y + 8, w, 46, t['radius-pill']);
      g.fillStyle = t.surface;
      g.globalAlpha = 0.92;
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = t.ink;
      g.textBaseline = 'middle';
      g.fillText(text, vp.x + 28, vp.y + 32);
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
        beginLevel();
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
        for (const copy of copies) drawCopy(g, copy, alpha);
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

// Light & Shadow: side view, working together. Each player is Light or Shadow.
// Glow blocks are lit while a lamp shines on them; Light players stand only on
// lit blocks, Shadow players only on dark ones, and to the other side a block
// is air. Levers and plates switch lamps, so every flip changes the path for
// the other side. A team clears a level when everyone stands at their own door
// at once. Bigger groups split into teams that race on copies of the level.
//
// Built on the platform kit: one kit world per team copy, the kit's bodies,
// jumping, tile collision and fit cameras. The game adds the lights (light.ts)
// through the world's solidFor hook, and the rules in rules.ts. Each level
// starts from a checkpoint; a host refresh replays the level with the stars kept.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { STEP_MS, clamp, ease, withCamera } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { BODY_SIZE, TILE, jumpFor } from '../_platform-kit/tuning.ts';
import { makeTileset } from '../_platform-kit/tiles.ts';
import type { Level } from '../_platform-kit/level.ts';
import { parseLevel, thingRect } from '../_platform-kit/level.ts';
import type { World, WorldEvent } from '../_platform-kit/world.ts';
import { bodiesIn, createWorld, overlapsSolid, stepWorld } from '../_platform-kit/world.ts';
import type { Body } from '../_platform-kit/bodies.ts';
import { addBody, bodyRect, getBody, overlaps, removeBody, teleport } from '../_platform-kit/bodies.ts';
import type { CameraState } from '../_platform-kit/camera.ts';
import { PLAY_AREA, createCamera, splitViews, viewOf } from '../_platform-kit/camera.ts';
import { drawBackdrop, drawBodies, drawNameTags, drawTiles } from '../_platform-kit/draw.ts';
import { readPad } from '../_platform-kit/pad.ts';
import { formTeams } from '../_platform-kit/teams.ts';
import { drawAura, drawBadge, drawBeam, drawDoor, drawGlowBlock, drawLamp, drawLever, drawPlate, drawWire, lightColors } from './art.ts';
import { LEVELS, LIGHT_TILES } from './levels.ts';
import type { Rig, Role } from './light.ts';
import { ROLES, buildRig, glowSolid, isGlow, lampsOn, litCells, stopsLight } from './light.ts';
import { manifest } from './manifest.ts';
import type { Tally } from './rules.ts';
import {
  BREAK_MS,
  FLIP_COOLDOWN_MS,
  GHOST_MS,
  HURRY_MS,
  LEVEL_MS,
  MIN_AVATAR_PX,
  MIN_BADGE_PX,
  NUDGE,
  REACH_X,
  REACH_Y,
  RESET_HOLD_MS,
  RESPAWN_MS,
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

// ---------------------------------------------------------------------------
// Tuning: the feel, on top of the kit's defaults. World units, ms.
// ---------------------------------------------------------------------------

/** A full jump rises this many tiles: two-tile steps yes, three no. */
export const JUMP_TILES = 2.35;
export const JUMP_APEX_MS = 330;
export const RUN_SPEED = 384;
export const WORLD_TUNING = { ...jumpFor(JUMP_TILES * TILE, JUMP_APEX_MS), runSpeed: RUN_SPEED };

export const TEAM_NAMES = ['Lantern', 'Candle', 'Torch', 'Star'];
const TILESET = makeTileset(LIGHT_TILES);

interface Copy {
  index: number;
  name: string;
  members: PlayerId[];
  roles: Map<PlayerId, Role>;
  world: World;
  rig: Rig;
  camera: CameraState;
  levers: boolean[];
  leverAt: number[];
  pressed: boolean[];
  on: boolean[];
  lit: Uint8Array;
  /** Game time each lamp last changed, and each cell last changed, for the flash and pop. */
  lampAt: number[];
  cellAt: Float64Array;
  votes: Map<PlayerId, number>;
  cleared: boolean;
  /** Flips waiting for the next step, by player. */
  flips: PlayerId[];
}

interface Seat {
  player: Player;
  copy: Copy;
  role: Role;
  /** Game time to come back at, after a fall or a squish; null while in play. */
  respawnAt: number | null;
  ghostUntil: number;
  /** Game time they reached their door; null while away from it. */
  homeSince: number | null;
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
    let levelIndex = clamp(resume?.level ?? 0, 0, LEVELS.length - 1);
    const tallies = new Map<PlayerId, Tally>();
    for (const p of ctx.players) tallies.set(p.id, { ...emptyTally(), ...(resume?.tallies[p.id] ?? {}) });
    const order = (): PlayerId[] => ctx.players.map((p) => p.id);

    // Teams: kept from the checkpoint (minus anyone gone), else formed now.
    let teams: PlayerId[][] = resume
      ? resume.teams.map((t) => t.filter((id) => ctx.player(id))).filter((t) => t.length > 0)
      : formTeams(order(), { max: 4, random: ctx.random });
    const missing = order().filter((id) => !teams.some((t) => t.includes(id)));
    if (missing.length > 0) teams = [...teams, missing];
    teams = mergeLoners(teams);

    let copies: Copy[] = [];
    const seats = new Map<PlayerId, Seat>();
    let views: Rect[] = [];
    let phase: Phase = 'ready';
    let levelStart = 0;
    let endsAt = LEVEL_MS;
    let tense = false;
    let anyCleared = false;
    let puffs: Puff[] = [];
    let dead = false;

    const note = (p: Player): number => colorIndex(p.color.id);
    const levelOf = (): Level => parseLevel(LEVELS[levelIndex]!, TILESET);

    // --- Lights ---

    const relight = (copy: Copy): boolean => {
      const on = lampsOn(copy.rig, copy.levers, copy.pressed);
      if (on.every((v, i) => v === copy.on[i])) return false;
      const now = ctx.time.now();
      const lit = litCells(copy.rig, on);
      for (let i = 0; i < lit.length; i += 1) if (lit[i] !== copy.lit[i]) copy.cellAt[i] = now;
      on.forEach((v, i) => {
        if (v !== copy.on[i]) {
          copy.lampAt[i] = now;
          ctx.audio.sfx(v ? 'reveal' : 'whoosh', { gain: 0.5 });
        }
      });
      copy.on = on;
      copy.lit = lit;
      return true;
    };

    /** After the lights change: lift anyone caught a little way into a block, send home anyone caught deeper. */
    const squish = (copy: Copy): void => {
      for (const id of copy.members) {
        const seat = seats.get(id);
        const body = getBody(copy.world, id);
        if (!seat || !body || !body.active) continue;
        if (!overlapsSolid(copy.world, body)) continue;
        let lifted = false;
        for (let d = 4; d <= NUDGE; d += 4) {
          const r = bodyRect(body);
          if (!overlapsSolid(copy.world, body, { ...r, y: r.y - d })) {
            teleport(body, body.x, body.y - d);
            lifted = true;
            break;
          }
        }
        if (!lifted) knock(seat);
      }
    };

    // --- Seats and bodies ---

    const startSpot = (copy: Copy, role: Role, id: PlayerId): { x: number; y: number } => {
      const start = copy.rig.starts[role];
      const same = copy.members.filter((m) => copy.roles.get(m) === role);
      const k = Math.max(0, same.indexOf(id));
      const spread = (k - (same.length - 1) / 2) * 16;
      return { x: start.x + spread, y: start.y + start.h / 2 - BODY_SIZE / 2 - 1 };
    };

    const placeBody = (copy: Copy, seat: Seat): Body => {
      const spot = startSpot(copy, seat.role, seat.player.id);
      let body = getBody(copy.world, seat.player.id);
      if (!body) body = addBody(copy.world, { id: seat.player.id, x: spot.x, y: spot.y, tag: seat.role });
      else teleport(body, spot.x, spot.y);
      body.tag = seat.role;
      body.active = true;
      return body;
    };

    /** A fall or a squish: out of sight for a moment, then back at the start. */
    const knock = (seat: Seat): void => {
      const body = getBody(seat.copy.world, seat.player.id);
      if (!body || seat.respawnAt !== null) return;
      puffs.push({ copy: seat.copy, x: body.x, y: Math.min(body.y, seat.copy.world.level.height - TILE / 2), at: ctx.time.now() });
      body.active = false;
      seat.respawnAt = ctx.time.now() + RESPAWN_MS;
      setHome(seat, null);
      ctx.audio.sfx('fall', { color: note(seat.player), gain: 0.6 });
      ctx.controller.buzz(seat.player, 'hit');
    };

    const buildCopy = (members: PlayerId[], index: number, level: Level): Copy => {
      const rig = buildRig(level);
      const copy: Copy = {
        index,
        name: TEAM_NAMES[index] ?? `Team ${index + 1}`,
        members: [...members],
        roles: rolesFor(members, levelIndex),
        world: null as unknown as World,
        rig,
        camera: null as unknown as CameraState,
        levers: rig.levers.map(() => false),
        leverAt: rig.levers.map(() => -1e9),
        pressed: rig.plates.map(() => false),
        on: [],
        lit: new Uint8Array(rig.cols * rig.rows),
        lampAt: rig.lamps.map(() => -1e9),
        cellAt: new Float64Array(rig.cols * rig.rows).fill(-1e9),
        votes: new Map(),
        cleared: false,
        flips: [],
      };
      copy.on = lampsOn(rig, copy.levers, copy.pressed);
      copy.lit = litCells(rig, copy.on);
      copy.world = createWorld(level, {
        seed: ctx.random.int(1, 2 ** 31),
        tuning: WORLD_TUNING,
        hooks: {
          solidFor: (body, tile, col, row) => {
            if (!isGlow(tile)) return undefined;
            return glowSolid(body.tag as Role, copy.lit[row * rig.cols + col] === 1) ? 'solid' : 'empty';
          },
        },
      });
      return copy;
    };

    /** Builds every team's copy of the level and puts everyone at their start. */
    const setUpLevel = (): void => {
      const level = levelOf();
      copies = teams.map((members, i) => buildCopy(members, i, level));
      views = splitViews(copies.length, level.width / level.height, PLAY_AREA);
      copies.forEach((copy, i) => {
        copy.camera = createCamera(copy.world, { mode: 'fit', viewport: views[i] ?? PLAY_AREA });
      });
      seats.clear();
      for (const copy of copies) {
        for (const id of copy.members) {
          const player = ctx.player(id);
          if (!player) continue;
          const seat: Seat = { player, copy, role: copy.roles.get(id) ?? 'light', respawnAt: null, ghostUntil: 0, homeSince: null, canFlip: false, pips: '' };
          seats.set(id, seat);
          placeBody(copy, seat);
        }
      }
      puffs = [];
      anyCleared = false;
      tense = false;
    };

    // --- Phones ---

    const resetPips = (seat: Seat): { filled: number; total: number } => {
      const copy = seat.copy;
      const connected = copy.members.filter((id) => ctx.player(id)?.connected).length;
      return { filled: liveVotes(copy.votes, copy.members, ctx.time.now()).length, total: votesNeeded(connected) };
    };

    const padScreen = (seat: Seat): ControllerScreen => {
      const pips = resetPips(seat);
      seat.pips = `${pips.filled}/${pips.total}`;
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
          icon: seat.role === 'light' ? 'sun' : 'moon',
          title: seat.role === 'light' ? 'Light' : 'Shadow',
          score: tallies.get(seat.player.id)?.stars ?? 0,
          ...(seat.homeSince !== null ? { text: 'Home', tone: 'good' as const } : {}),
        },
      };
    };

    const clearedScreen = (seat: Seat): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'star', title: 'Cleared', score: tallies.get(seat.player.id)?.stars ?? 0, tone: 'good' },
    });

    const timeScreen = (seat: Seat): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'clock', title: 'Time', score: tallies.get(seat.player.id)?.stars ?? 0, tone: 'warn' },
    });

    const setHome = (seat: Seat, at: number | null): void => {
      if ((seat.homeSince === null) === (at === null)) return;
      seat.homeSince = at;
      if (phase !== 'playing' || seat.copy.cleared) return;
      ctx.controller.patch(seat.player, 'state', at !== null ? { text: 'Home', tone: 'good' } : { text: null, tone: null });
      if (at !== null) ctx.audio.sfx('score', { color: note(seat.player), gain: 0.6 });
    };

    const showScores = (): void => {
      ctx.hud.scores(ctx.players.map((p) => ({ playerId: p.id, value: tallies.get(p.id)?.stars ?? 0 })));
    };

    // --- Levels ---

    const save = (): void => {
      ctx.checkpoint({ level: levelIndex, teams: copies.map((c) => [...c.members]).filter((t) => t.length > 0), tallies: Object.fromEntries(tallies) });
    };

    const beginLevel = (): void => {
      phase = 'playing';
      levelStart = ctx.time.now();
      endsAt = levelStart + LEVEL_MS;
      save();
      ctx.hud.timer({ endsAt, totalMs: LEVEL_MS });
      ctx.audio.music('chill');
      for (const seat of seats.values()) ctx.controller.set(seat.player, padScreen(seat));
      showScores();
      ctx.hud.banner(LEVELS[levelIndex]!.name ?? `Level ${levelIndex + 1}`);
    };

    const clearCopy = (copy: Copy): void => {
      if (copy.cleared || phase !== 'playing') return;
      copy.cleared = true;
      const now = ctx.time.now();
      const live = copies.filter((c) => c.members.length > 0);
      const stars = clearStars(live.length, !anyCleared);
      anyCleared = true;
      const here = copy.members.map((id) => seats.get(id)).filter((s): s is Seat => !!s);
      let first: Seat | null = null;
      for (const seat of here) {
        const t = tallies.get(seat.player.id) ?? emptyTally();
        t.stars += stars;
        t.ms += now - levelStart;
        tallies.set(seat.player.id, t);
        if (seat.homeSince !== null && (!first || seat.homeSince < first.homeSince!)) first = seat;
      }
      if (first) tallies.get(first.player.id)!.firstHome += 1;
      for (const seat of here) {
        ctx.controller.set(seat.player, clearedScreen(seat));
        ctx.controller.buzz(seat.player, 'win');
      }
      ctx.audio.sfx('goal');
      showScores();
      ctx.hud.banner(live.length > 1 ? `${copy.name} clears` : 'Cleared', { tone: 'good' });
      if (live.every((c) => c.cleared)) {
        endLevel();
        return;
      }
      if (endsAt - now > HURRY_MS) {
        endsAt = now + HURRY_MS;
        ctx.hud.timer({ endsAt, totalMs: LEVEL_MS });
        ctx.hud.banner('Hurry', { tone: 'warn' });
      }
    };

    const endLevel = (): void => {
      if (phase !== 'playing') return;
      phase = 'break';
      ctx.hud.timer(null);
      let timedOut = false;
      for (const copy of copies) {
        if (copy.cleared || copy.members.length === 0) continue;
        timedOut = true;
        for (const id of copy.members) {
          const t = tallies.get(id) ?? emptyTally();
          t.ms += LEVEL_MS;
          tallies.set(id, t);
          const seat = seats.get(id);
          if (seat) ctx.controller.set(seat.player, timeScreen(seat));
        }
      }
      if (timedOut) {
        ctx.audio.sfx('timer-end');
        if (!anyCleared) ctx.hud.banner('Time', { tone: 'warn' });
      }
      ctx.audio.sfx('round-end');
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (levelIndex >= LEVELS.length - 1) {
          finishGame();
          return;
        }
        levelIndex += 1;
        teams = mergeLoners(copies.map((c) => c.members).filter((t) => t.length > 0));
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
      phase = 'over';
      const ids = order();
      ctx.end({ placements: placements(ids, tallies), awards: awardsFor(ids, tallies) });
    };

    /** Starts a team's copy over: levers back, everyone at the start. Its clock keeps running. */
    const resetCopy = (copy: Copy): void => {
      copy.levers = copy.levers.map(() => false);
      copy.pressed = copy.pressed.map(() => false);
      copy.votes.clear();
      relight(copy);
      for (const id of copy.members) {
        const seat = seats.get(id);
        if (!seat) continue;
        seat.respawnAt = null;
        seat.ghostUntil = ctx.time.now() + GHOST_MS;
        setHome(seat, null);
        const body = placeBody(copy, seat);
        puffs.push({ copy, x: body.x, y: body.y, at: ctx.time.now() });
        ctx.controller.set(seat.player, padScreen(seat));
      }
      ctx.audio.sfx('crumble');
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
      const connected = copy.members.filter((id) => ctx.player(id)?.connected).length;
      if (liveVotes(copy.votes, copy.members, ctx.time.now()).length >= votesNeeded(connected)) resetCopy(copy);
      else ctx.audio.sfx('tick');
      syncPips(copy);
    });

    const syncPips = (copy: Copy): void => {
      if (copy.cleared || phase !== 'playing') return;
      for (const id of copy.members) {
        const seat = seats.get(id);
        if (!seat) continue;
        const pips = resetPips(seat);
        const key = `${pips.filled}/${pips.total}`;
        if (key === seat.pips) continue;
        seat.pips = key;
        ctx.controller.patch(seat.player, 'reset', { pips });
      }
    };

    /** The lever this body could flip now, or -1. */
    const leverInReach = (copy: Copy, body: Body): number => {
      if (!body.active || !body.ground) return -1;
      let best = -1;
      let bestD = Infinity;
      copy.rig.levers.forEach((lever, i) => {
        const dx = Math.abs(body.x - lever.thing.x);
        const dy = Math.abs(body.y - lever.thing.y);
        if (dx <= REACH_X && dy <= REACH_Y && dx < bestD) {
          best = i;
          bestD = dx;
        }
      });
      return best;
    };

    const flip = (copy: Copy, seat: Seat): void => {
      const body = getBody(copy.world, seat.player.id);
      if (!body) return;
      const i = leverInReach(copy, body);
      const now = ctx.time.now();
      if (i < 0) return;
      if (now - copy.leverAt[i]! < FLIP_COOLDOWN_MS) return;
      copy.levers[i] = !copy.levers[i];
      copy.leverAt[i] = now;
      const t = tallies.get(seat.player.id) ?? emptyTally();
      t.flips += 1;
      tallies.set(seat.player.id, t);
      ctx.controller.buzz(seat.player, 'tap');
      ctx.audio.sfx('select', { color: note(seat.player), gain: 0.5 });
    };

    // --- Players coming and going ---

    ctx.on('playerLeft', (player) => {
      const seat = seats.get(player.id);
      tallies.delete(player.id);
      if (!seat) {
        showScores();
        return;
      }
      const copy = seat.copy;
      seats.delete(player.id);
      removeBody(copy.world, player.id);
      copy.members = copy.members.filter((id) => id !== player.id);
      copy.roles.delete(player.id);
      copy.votes.delete(player.id);
      // Alone on a copy: join the smallest other team, on the side it has fewer of.
      const others = copies.filter((c) => c !== copy && c.members.length > 0);
      if (copy.members.length === 1 && others.length > 0) {
        const loneId = copy.members[0]!;
        const lone = seats.get(loneId);
        const to = others.slice().sort((a, b) => a.members.length - b.members.length || a.index - b.index)[0]!;
        removeBody(copy.world, loneId);
        copy.members = [];
        copy.roles.clear();
        if (lone) {
          const role = sideToJoin(to.members, to.roles);
          to.members.push(loneId);
          to.roles.set(loneId, role);
          lone.copy = to;
          lone.role = role;
          lone.homeSince = null;
          lone.respawnAt = null;
          lone.ghostUntil = ctx.time.now() + GHOST_MS;
          placeBody(to, lone);
          if (phase === 'playing') ctx.controller.set(lone.player, to.cleared ? clearedScreen(lone) : padScreen(lone));
          ctx.controller.buzz(lone.player, 'turn');
        }
      } else {
        // Nobody left on one side: a teammate switches.
        const switched = rebalance(copy.members, copy.roles);
        const moved = switched ? seats.get(switched) : undefined;
        if (moved) {
          moved.role = copy.roles.get(moved.player.id)!;
          moved.homeSince = null;
          moved.respawnAt = null;
          moved.ghostUntil = ctx.time.now() + GHOST_MS;
          placeBody(copy, moved);
          if (phase === 'playing' && !copy.cleared) ctx.controller.set(moved.player, padScreen(moved));
          ctx.controller.buzz(moved.player, 'turn');
        }
      }
      for (const c of copies) syncPips(c);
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

    const stepCopy = (copy: Copy): void => {
      const now = ctx.time.now();
      const world = copy.world;
      for (const id of copy.members) {
        const seat = seats.get(id);
        const body = getBody(world, id);
        if (!seat || !body) continue;
        if (seat.respawnAt !== null) {
          if (now >= seat.respawnAt) {
            seat.respawnAt = null;
            seat.ghostUntil = now + GHOST_MS;
            placeBody(copy, seat);
          }
          continue;
        }
        if (copy.cleared || phase !== 'playing') {
          body.move = 0;
          body.jumpHeld = false;
        } else {
          readPad(ctx.input, seat.player, body);
        }
      }

      // Levers, then plates, then the lights they make.
      for (const id of copy.flips.splice(0)) {
        const seat = seats.get(id);
        if (seat && seat.copy === copy) flip(copy, seat);
      }
      copy.pressed = copy.rig.plates.map((plate) => bodiesIn(world, thingRect(plate.thing)).some((b) => b.kind === 'player' && b.ground));
      if (relight(copy)) squish(copy);

      const events: WorldEvent[] = stepWorld(world, STEP_MS);
      for (const e of events) {
        if (e.type === 'out' && e.side === 'bottom') {
          const seat = seats.get(e.body);
          if (seat) knock(seat);
        } else if (e.type === 'jump') {
          const seat = seats.get(e.body);
          if (seat) ctx.audio.sfx('jump', { color: note(seat.player), gain: 0.35 });
        }
      }

      // Doors, the Flip button, and the clear.
      for (const id of copy.members) {
        const seat = seats.get(id);
        const body = getBody(world, id);
        if (!seat || !body) continue;
        const door = copy.rig.doors[seat.role];
        const home = body.active && body.ground && overlaps(body, thingRect(door));
        if (home && seat.homeSince === null) setHome(seat, now);
        else if (!home && seat.homeSince !== null) setHome(seat, null);
        const can = phase === 'playing' && !copy.cleared && leverInReach(copy, body) >= 0;
        if (can !== seat.canFlip) {
          seat.canFlip = can;
          if (phase === 'playing' && !copy.cleared) ctx.controller.patch(seat.player, 'flip', { disabled: can ? null : true });
        }
      }
      if (phase === 'playing' && !copy.cleared) {
        const awake = copy.members.map((id) => seats.get(id)).filter((s): s is Seat => !!s && s.player.connected);
        if (awake.length > 0 && awake.every((s) => s.homeSince !== null)) clearCopy(copy);
      }
    };

    setUpLevel();

    // --- Drawing ---

    const drawCopy = (g: CanvasRenderingContext2D, copy: Copy, alpha: number): void => {
      const t = ctx.theme;
      const colors = lightColors(t);
      const view = viewOf(copy.camera, alpha);
      const zoom = view.camera.zoom;
      const world = copy.world;
      const rig = copy.rig;
      const tile = rig.tile;
      const now = ctx.time.now();
      const level = world.level;
      const size = avatarScale(zoom);
      drawBackdrop(g, t, view, 'cave');
      withCamera(g, view.camera, view.viewport, () => {
        // Wires sit behind everything, so stone hides them where they pass.
        const center = (thing: { x: number; y: number }): { x: number; y: number } => ({ x: thing.x, y: thing.y });
        const wire = (from: { x: number; y: number }, lamps: number[], at: number): void => {
          for (const i of lamps) drawWire(g, t, from, center(rig.lamps[i]!.thing), tile, Math.max(0, 1 - (now - at) / 500));
        };
        rig.levers.forEach((lever, i) => wire(center(lever.thing), lever.lamps, copy.leverAt[i]!));
        rig.plates.forEach((plate) => wire(center(plate.thing), plate.lamps, -1e9));
        rig.lamps.forEach((lamp, i) => {
          if (copy.on[i]) drawBeam(g, t, colors, lamp, rig.cols, tile, Math.max(0, 1 - (now - copy.lampAt[i]!) / 300));
        });
        drawTiles(g, t, world, view, {
          drawTile: (gg, tileType, col, row, rect) => {
            if (!isGlow(tileType)) return;
            const cell = row * rig.cols + col;
            drawGlowBlock(gg, t, colors, rect, copy.lit[cell] === 1, col, row, Math.max(0, 1 - (now - copy.cellAt[cell]!) / 250));
          },
        });
        rig.lamps.forEach((lamp, i) => {
          const c = lamp.thing.col;
          const r = lamp.thing.row;
          const behind = lamp.dir === 'down' ? [c, r - 1] : lamp.dir === 'up' ? [c, r + 1] : lamp.dir === 'right' ? [c - 1, r] : [c + 1, r];
          const [bc, br] = behind as [number, number];
          const inside = bc >= 0 && br >= 0 && bc < rig.cols && br < rig.rows;
          const solid = !inside || stopsLight(level.tiles.types[level.cells[br * rig.cols + bc]!]!);
          drawLamp(g, t, colors, lamp, tile, copy.on[i]!, solid ? (lamp.dir === 'down' || lamp.dir === 'up' ? 'ceiling' : 'wall') : 'none');
        });
        const ready = new Set<number>();
        for (const id of copy.members) {
          const body = getBody(world, id);
          if (body) {
            const i = leverInReach(copy, body);
            if (i >= 0) ready.add(i);
          }
        }
        rig.levers.forEach((lever, i) => {
          const k = clamp((now - copy.leverAt[i]!) / 150, 0, 1);
          const swing = copy.levers[i] ? ease.outBack(k) : 1 - ease.outBack(k);
          drawLever(g, t, colors, lever.thing.x, lever.thing.y + tile / 2, tile, swing, ready.has(i));
        });
        rig.plates.forEach((plate, i) => drawPlate(g, t, colors, plate.thing.x, plate.thing.y + tile / 2, tile, copy.pressed[i] ? 1 : 0));
        for (const role of ROLES) {
          const door = rig.doors[role];
          const side = copy.members.filter((id) => copy.roles.get(id) === role);
          const home = side.filter((id) => seats.get(id)?.homeSince !== null && seats.get(id)?.homeSince !== undefined).length;
          drawDoor(g, t, colors, role, door.x, door.y + tile / 2, tile, home, side.length, copy.cleared ? 1 : 0);
        }
        // Auras behind the avatars, the avatars, then the role badges on top.
        const at = (b: Body): { x: number; y: number } => ({ x: b.px + (b.x - b.px) * alpha, y: b.py + (b.y - b.py) * alpha });
        for (const id of copy.members) {
          const seat = seats.get(id);
          const body = getBody(world, id);
          if (!seat || !body || !body.active) continue;
          const p = at(body);
          drawAura(g, colors, seat.role, p.x, p.y, body.h * size);
        }
        drawBodies(g, ctx, world, view, alpha, {
          size,
          ring: true,
          alpha: (b) => (now < (seats.get(b.id)?.ghostUntil ?? 0) ? 0.5 : 1),
          expression: (b, player) => (!player.connected ? 'asleep' : copy.cleared ? 'cheer' : seats.get(b.id)?.homeSince !== null ? 'happy' : undefined),
        });
        const badge = Math.max(MIN_BADGE_PX / zoom, tile * 0.42);
        for (const id of copy.members) {
          const seat = seats.get(id);
          const body = getBody(world, id);
          if (!seat || !body || !body.active) continue;
          const p = at(body);
          const half = (body.h * size) / 2;
          drawBadge(g, t, colors, seat.role, p.x + half * 0.72, p.y - half * 0.72, badge);
        }
        // Puffs where someone fell or came back.
        g.save();
        for (const puff of puffs) {
          if (puff.copy !== copy) continue;
          const k = (now - puff.at) / 450;
          if (k < 0 || k > 1) continue;
          g.globalAlpha = 1 - k;
          g.fillStyle = t['world-line'];
          for (let i = 0; i < 6; i += 1) {
            const a = (i / 6) * Math.PI * 2;
            g.beginPath();
            g.arc(puff.x + Math.cos(a) * tile * 0.6 * k, puff.y + Math.sin(a) * tile * 0.6 * k, tile * 0.12 * (1 - k * 0.5), 0, Math.PI * 2);
            g.fill();
          }
        }
        g.restore();
      });
      drawNameTags(g, ctx, world, view, alpha, { scale: copies.length > 1 ? 0.6 : 0.8 });
      if (copies.length > 1) drawTeamTag(g, copy, view.viewport);
      if (copy.cleared) drawClearedSeal(g, view.viewport);
    };

    const font = (px: number): string => `${ctx.theme['weight-display']} ${px}px ${ctx.theme['font-display']}`;

    const drawTeamTag = (g: CanvasRenderingContext2D, copy: Copy, vp: Rect): void => {
      const t = ctx.theme;
      g.save();
      g.font = font(30);
      const w = g.measureText(copy.name).width + 36;
      g.beginPath();
      g.roundRect(vp.x + 10, vp.y + 8, w, 46, t['radius-pill']);
      g.fillStyle = t.surface;
      g.globalAlpha = 0.92;
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = t.ink;
      g.textBaseline = 'middle';
      g.fillText(copy.name, vp.x + 28, vp.y + 32);
      g.restore();
    };

    const drawClearedSeal = (g: CanvasRenderingContext2D, vp: Rect): void => {
      const t = ctx.theme;
      g.save();
      g.globalAlpha = 0.35;
      g.fillStyle = t.overlay;
      g.fillRect(vp.x, vp.y, vp.w, vp.h);
      g.globalAlpha = 1;
      g.font = font(copies.length > 1 ? 52 : 72);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const text = 'Cleared';
      const w = g.measureText(text).width + 60;
      const h = copies.length > 1 ? 80 : 110;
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

    /** The spare quarter with three copies: each team's members and stars, best first. */
    const drawStandings = (g: CanvasRenderingContext2D, area: Rect): void => {
      const t = ctx.theme;
      const live = copies.filter((c) => c.members.length > 0);
      const starsOf = (c: Copy): number => Math.max(0, ...c.members.map((id) => tallies.get(id)?.stars ?? 0));
      const ranked = live.slice().sort((a, b) => starsOf(b) - starsOf(a) || a.index - b.index);
      g.save();
      g.beginPath();
      g.roundRect(area.x, area.y, area.w, area.h, t['radius-l']);
      g.fillStyle = t.surface;
      g.globalAlpha = 0.9;
      g.fill();
      g.globalAlpha = 1;
      const rowH = Math.min(120, (area.h - 40) / Math.max(1, ranked.length));
      ranked.forEach((copy, i) => {
        const y = area.y + 20 + rowH * i + rowH / 2;
        g.font = font(34);
        g.fillStyle = t.ink;
        g.textBaseline = 'middle';
        g.textAlign = 'left';
        g.fillText(copy.name, area.x + 30, y);
        copy.members.forEach((id, k) => {
          const player = ctx.player(id);
          if (player) ctx.drawAvatar(g, player, area.x + 260 + k * 70, y, 60, { expression: copy.cleared ? 'happy' : 'idle' });
        });
        g.textAlign = 'right';
        g.font = font(40);
        g.fillText(`★ ${starsOf(copy)}`, area.x + area.w - 30, y);
      });
      g.restore();
    };

    return {
      start() {
        beginLevel();
      },

      update() {
        if (phase === 'over') return;
        const now = ctx.time.now();
        for (const copy of copies) if (copy.members.length > 0) stepCopy(copy);
        puffs = puffs.filter((p) => now - p.at < 600);
        if (phase !== 'playing') return;
        // Votes go stale; the phones' pips follow.
        if (Math.floor(now / 500) !== Math.floor((now - STEP_MS) / 500)) for (const copy of copies) syncPips(copy);
        if (!tense && endsAt - now <= TENSE_MS) {
          tense = true;
          ctx.audio.music('tense');
        }
        if (now >= endsAt) endLevel();
      },

      render(g, alpha) {
        copies.forEach((copy, i) => {
          if (copy.members.length > 0 || i < views.length) drawCopy(g, copy, alpha);
        });
        if (copies.length === 3 && views.length === 3) {
          const [a, b, c] = views as [Rect, Rect, Rect];
          if (a.y === b.y && c.y > a.y) drawStandings(g, { x: b.x, y: c.y, w: b.w, h: c.h });
        }
      },

      destroy() {
        dead = true;
        seats.clear();
        copies = [];
        puffs = [];
      },
    };

    /** Teams of one join the smallest other team. */
    function mergeLoners(list: PlayerId[][]): PlayerId[][] {
      const out = list.map((t) => [...t]);
      for (;;) {
        const i = out.findIndex((t) => t.length === 1);
        if (i < 0 || out.length < 2) return out;
        const [lone] = out.splice(i, 1);
        out.sort((a, b) => a.length - b.length);
        out[0]!.push(lone![0]!);
      }
    }
  },
});

/** For the tests: the zoom each copy is drawn at, so avatars can be checked against MIN_AVATAR_PX. */
export function avatarScale(zoom: number): number {
  return Math.max(1.3, MIN_AVATAR_PX / (BODY_SIZE * zoom));
}

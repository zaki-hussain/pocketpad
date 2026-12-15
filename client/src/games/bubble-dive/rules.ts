// Bubble Dive's rules that need no world: the numbers that decide the feel, the
// pace of each cave, pearls (who takes one, crowd pearls, spills), clams, where
// divers start, and the final placements and awards. Plain data and functions,
// no ctx and no kit at run time, so they are tested directly.
//
// Numbers are world units (a tile is 60) unless they say stage px. The cave is
// drawn a little smaller than 1:1 (about 0.9), so its water starts under the
// score strip and the clock at every player count: dive.ts, caveViewport().

import type { PlayerId } from '../../../../shared/protocol.ts';
import { STEP_MS } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// The cave
// ---------------------------------------------------------------------------

export const CAVES = 3;
export const TILE_SIZE = 60;
/**
 * Rock rows above the water and below it. The rows above are drawn behind the
 * score strip, up to the top of the stage (dive.ts, caveViewport()).
 */
export const ROCK_TOP_ROWS = 6;
export const ROCK_BOTTOM_ROWS = 1;
/** Rows of water a section is written with. */
export const WATER_ROWS = 14;
export const LEVEL_ROWS = ROCK_TOP_ROWS + WATER_ROWS + ROCK_BOTTOM_ROWS;
/** One section is one screen wide. */
export const SECTION_COLS = 32;
export const WATER_TOP = ROCK_TOP_ROWS * TILE_SIZE;
export const WATER_BOTTOM = (ROCK_TOP_ROWS + WATER_ROWS) * TILE_SIZE;

// ---------------------------------------------------------------------------
// The feel (stage px and seconds)
// ---------------------------------------------------------------------------

/** Sinking: the diver's own gravity, down, while let go. */
export const SINK = 1000;
/** Holding adds this much up: 1300 net, so the water's drag tops a rise out at 520. */
export const HOLD_LIFT = 2300;
/** Water drag on both axes, per second. */
export const WATER_DRAG = 2.5;
/**
 * Fastest rise and fall (the kit's maxRise and maxFall). Sinking tops out lower
 * by itself (SINK / WATER_DRAG = 400), a down-draft reaches it; holding in a
 * vent reaches the rise cap.
 */
export const MAX_VERTICAL = 520;
/** How hard a diver's own swimming pulls it to the cave's pace, per second. */
export const SWIM_PULL = 3;
/** A stream moves divers this much faster (forward) or slower (back) than the cave. */
export const STREAM_SHIFT = 220;
/** How hard a stream pulls, per second. */
export const STREAM_PULL = 4;
/** Gravity inside a vent (lifts a diver who lets go) and a down-draft (a hold still rises, slowly). */
export const VENT_GRAVITY = -0.4;
export const DRAFT_GRAVITY = 2.1;
/**
 * The push a diver swims with along the cave, per second²: towards the pace,
 * plus exactly what the water's drag takes back over one step (the kit applies
 * drag as a factor after forces), so a diver in still water keeps the pace.
 */
export function swimForce(pace: number, vx: number, dtMs: number = STEP_MS): number {
  const dt = dtMs / 1000;
  return SWIM_PULL * (pace - vx) + (pace * (Math.exp(WATER_DRAG * dt) - 1)) / dt;
}

/**
 * The speed a stream's water must flow so a swimming diver in it settles at
 * pace ± STREAM_SHIFT. Per step the kit adds forces, then pulls towards the
 * flow, then applies drag; this solves that step for its fixed point.
 */
export function streamFlow(pace: number, dir: 1 | -1, dtMs: number = STEP_MS): number {
  const dt = dtMs / 1000;
  const v = pace + dir * STREAM_SHIFT;
  const afterForce = v + swimForce(pace, v, dtMs) * dt;
  const beforeDrag = v * Math.exp(WATER_DRAG * dt);
  return afterForce + (beforeDrag - afterForce) / (1 - Math.exp(-STREAM_PULL * dt));
}

/** Pace at the start of cave 1, 2, 3, units/s; it gains PACE_ACCEL every second. */
export const PACE_START = [210, 230, 250] as const;
export const PACE_ACCEL: number = 1.25;

export function paceStart(cave: number): number {
  return PACE_START[Math.min(PACE_START.length, Math.max(1, cave)) - 1]!;
}

/** Pace `seconds` into a cave. */
export function paceAt(cave: number, seconds: number): number {
  return paceStart(cave) + PACE_ACCEL * Math.max(0, seconds);
}

/** Seconds a cave takes to scroll `distance` units, from its starting pace, speeding up. */
export function caveSeconds(cave: number, distance: number): number {
  const p0 = paceStart(cave);
  if (PACE_ACCEL === 0) return distance / p0;
  return (-p0 + Math.sqrt(p0 * p0 + 2 * PACE_ACCEL * distance)) / PACE_ACCEL;
}

// ---------------------------------------------------------------------------
// Divers
// ---------------------------------------------------------------------------

/**
 * The body's box, and the drawn bubble. The box is a little under a tile, so
 * a diver level with a gap slips through it instead of catching on a corner
 * (the kit's step-up and corner slip are for running bodies).
 */
export const DIVER_BOX = 48;
export const DIVER_DRAWN = 88;
/** A pearl is taken when it is this close to a diver's centre. */
export const PEARL_REACH = 44;
/** Stage px: the screen's trailing edge pushes divers at x 100, and the leading edge holds them back at x 1720. */
export const EDGE_BACK = 100;
export const EDGE_FRONT = 200;
/**
 * Stage px from the top of the kit's play area (under the score strip, however
 * it wraps, and the clock) down to the water: room for a ceiling diver's tag.
 */
export const CEILING_ROOM = 56;
/**
 * Each diver drifts back to its own column on screen (where it started), this
 * many px/s per px away, at most HOME_MAX px/s: a stream or a knock moves it
 * along the screen for a while, and the trailing edge is no lasting trap.
 */
export const HOME_PULL = 0.6;
export const HOME_MAX = 70;
/** At GO divers hover until their first hold, or this long. */
export const HOVER_MS = 1500;
/** Popped: pearls spilled, time without control, time safe. */
export const SPILL = 3;
export const TUMBLE_MS = 500;
export const SAFE_MS = 1500;
/** Back from asleep: safe this long. */
export const WAKE_SAFE_MS = 1000;
/** A pop knocks the diver back and up. */
export const POP_KNOCK_X = -260;
export const POP_KNOCK_Y = -220;

export type PopReason = 'sting' | 'pinned';

// ---------------------------------------------------------------------------
// Pearls and clams
// ---------------------------------------------------------------------------

export const PEARL_VALUE = 1;
export const BIG_PEARL_VALUE = 5;
/** Crowd pearls: marked in the caves, there only with this many divers or more. */
export const CROWD_SOME = 5;
export const CROWD_MANY = 9;
/** A clam is open for CLAM_OPEN_MS of every CLAM_CYCLE_MS. */
export const CLAM_CYCLE_MS = 4000;
export const CLAM_OPEN_MS = 1500;
/** Spilled pearls: others can grab one after this long, the diver who spilled it after SAFE_MS. */
export const SPILL_GRAB_MS = 300;
/** Spilled pearls burst out at this speed, slow down, and sink at SPILL_SINK. */
export const SPILL_SPEED = 300;
export const SPILL_DRAG = 3;
export const SPILL_SINK = 120;
export const PEARL_RADIUS = 16;

export interface Pearl {
  /** Unique within a cave. */
  id: number;
  x: number;
  y: number;
  /** Moving only when spilled. */
  vx: number;
  vy: number;
  /** Who spilled it, and when (cave ms); null for a pearl that was always there. */
  spilledBy: PlayerId | null;
  spilledAt: number;
  /** Resting on rock (a spilled pearl that sank). */
  resting: boolean;
  taken: boolean;
}

export interface Clam {
  id: number;
  /** Centre of the shell, sitting on the floor. */
  x: number;
  y: number;
  /** Ms into the cycle at cave time 0, so clams side by side open in turn. */
  phase: number;
  taken: boolean;
}

/** A pearl or clam thing has a `crowd` prop: it is there only with that many divers. */
export function inCrowd(props: { readonly [key: string]: unknown }, divers: number): boolean {
  const crowd = Number(props.crowd ?? 0);
  return !(crowd > 0) || divers >= crowd;
}

/** Ms into a clam's cycle; its open window is the first CLAM_OPEN_MS. */
function clamClock(clam: Clam, ms: number): number {
  return (((ms + clam.phase) % CLAM_CYCLE_MS) + CLAM_CYCLE_MS) % CLAM_CYCLE_MS;
}

export function clamOpen(clam: Clam, ms: number): boolean {
  return clamClock(clam, ms) < CLAM_OPEN_MS;
}

/** How long the shell takes to swing open or shut, drawn just outside the open window. */
export const CLAM_SWING_MS = 220;

/** 0 shut, 1 wide open, for drawing: wide open for the whole time it can be taken. */
export function clamOpenness(clam: Clam, ms: number): number {
  const t = clamClock(clam, ms);
  if (t < CLAM_OPEN_MS) return 1;
  const after = t - CLAM_OPEN_MS;
  if (after < CLAM_SWING_MS) return 1 - after / CLAM_SWING_MS;
  const before = CLAM_CYCLE_MS - t;
  if (before < CLAM_SWING_MS) return 1 - before / CLAM_SWING_MS;
  return 0;
}

/** What a diver needs to be for pickups. */
export interface Reach {
  id: PlayerId;
  /** Seat: breaks a dead heat, lowest first. */
  index: number;
  x: number;
  y: number;
  /** Asleep or out of the game: takes nothing. */
  canTake: boolean;
}

/** May this diver take this pearl at cave time `ms`? Its own spill only after SAFE_MS; anyone's after SPILL_GRAB_MS. */
export function mayTake(pearl: Pearl, diver: PlayerId, ms: number): boolean {
  if (pearl.taken) return false;
  if (pearl.spilledBy === null) return true;
  const age = ms - pearl.spilledAt;
  return pearl.spilledBy === diver ? age >= SAFE_MS : age >= SPILL_GRAB_MS;
}

/**
 * Who takes a thing at (x, y) this step: the nearest diver in reach who may,
 * a dead heat going to the lowest seat. Null: nobody.
 */
export function taker(x: number, y: number, divers: readonly Reach[], may: (d: Reach) => boolean = () => true): Reach | null {
  let best: Reach | null = null;
  let bestD = Infinity;
  for (const d of divers) {
    if (!d.canTake || !may(d)) continue;
    const dist = Math.hypot(d.x - x, d.y - y);
    if (dist > PEARL_REACH) continue;
    if (dist < bestD - 1e-9 || (Math.abs(dist - bestD) <= 1e-9 && best && d.index < best.index)) {
      best = d;
      bestD = dist;
    }
  }
  return best;
}

/**
 * The pearls a popped diver spills: `count` of them, bursting out in a fan
 * above it (`turn`, 0..1, rotates the fan so two spills never look the same).
 */
export function spillPearls(count: number, x: number, y: number, by: PlayerId, ms: number, firstId: number, turn = 0): Pearl[] {
  const out: Pearl[] = [];
  for (let i = 0; i < count; i++) {
    // Spread over the upper half, from up-left to up-right.
    const a = -Math.PI / 2 + (count === 1 ? 0 : (i / (count - 1) - 0.5) * 1.6) + (turn - 0.5) * 0.5;
    out.push({
      id: firstId + i,
      x,
      y,
      vx: Math.cos(a) * SPILL_SPEED,
      vy: Math.sin(a) * SPILL_SPEED,
      spilledBy: by,
      spilledAt: ms,
      resting: false,
      taken: false,
    });
  }
  return out;
}

/**
 * Moves a spilled pearl one step: it slows down, sinks, and comes to rest on
 * rock. `solidAt(x, y)` says whether a world point is inside rock.
 */
export function stepSpill(pearl: Pearl, dt: number, solidAt: (x: number, y: number) => boolean): void {
  if (pearl.taken || pearl.resting || pearl.spilledBy === null) return;
  const k = Math.exp(-SPILL_DRAG * dt);
  pearl.vx *= k;
  pearl.vy = pearl.vy * k + SPILL_SINK * (1 - k);
  const nx = pearl.x + pearl.vx * dt;
  if (!solidAt(nx + Math.sign(pearl.vx) * PEARL_RADIUS, pearl.y)) pearl.x = nx;
  else pearl.vx = 0;
  const ny = pearl.y + pearl.vy * dt;
  if (!solidAt(pearl.x, ny + Math.sign(pearl.vy) * PEARL_RADIUS)) pearl.y = ny;
  else if (pearl.vy > 0) {
    pearl.vy = 0;
    pearl.vx = 0;
    pearl.resting = true;
  } else pearl.vy = 0;
}

// ---------------------------------------------------------------------------
// Where divers start
// ---------------------------------------------------------------------------

/**
 * Start positions for `n` divers, in seat order: a staggered column at the
 * left of the screen, spread over the water's height; two columns from 7.
 */
export function startSlots(n: number): { x: number; y: number }[] {
  const top = WATER_TOP + TILE_SIZE * 1.5;
  const bottom = WATER_BOTTOM - TILE_SIZE * 1.5;
  const two = n >= 7;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const y = n === 1 ? (top + bottom) / 2 : top + ((bottom - top) * i) / (n - 1);
    const x = two ? (i % 2 === 0 ? 330 : 520) : i % 2 === 0 ? 420 : 470;
    out.push({ x, y });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The end
// ---------------------------------------------------------------------------

export interface Tally {
  id: PlayerId;
  index: number;
  pearls: number;
  /** Big pearls from clams. */
  clams: number;
  /** Pearls grabbed that someone else spilled. */
  thefts: number;
}

/** Placements by pearls, most first; equal totals share a place. */
export function placements(tallies: readonly Tally[]): PlayerId[][] {
  const ranked = tallies.slice().sort((a, b) => b.pearls - a.pearls || a.index - b.index);
  const out: PlayerId[][] = [];
  let last = Number.NaN;
  for (const t of ranked) {
    if (t.pearls === last) out[out.length - 1]!.push(t.id);
    else out.push([t.id]);
    last = t.pearls;
  }
  return out;
}

export interface Award {
  playerId: PlayerId;
  title: string;
  value: string;
}

/** Most clams and Pearl thief, each only when someone earned it; a tie goes to the lower seat. */
export function awards(tallies: readonly Tally[]): Award[] {
  const out: Award[] = [];
  const best = (key: 'clams' | 'thefts'): Tally | undefined =>
    tallies.slice().sort((a, b) => b[key] - a[key] || a.index - b.index)[0];
  const clams = best('clams');
  if (clams && clams.clams > 0) out.push({ playerId: clams.id, title: 'Most clams', value: String(clams.clams) });
  const thief = best('thefts');
  if (thief && thief.thefts > 0) out.push({ playerId: thief.id, title: 'Pearl thief', value: String(thief.thefts) });
  return out;
}

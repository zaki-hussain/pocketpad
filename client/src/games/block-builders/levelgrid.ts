// Block Builders: a level as a plain grid, and a search over it that bounds
// what the kit's physics lets a crew do. The tests use it to check levels:
// that no crew can reach the door without every kind of block, and that in a
// crew of 3 or 4 nobody's share can be left unplaced.
//
// The search is generous on purpose. Anything a body can do in the kit's
// world it can do here, so "no route" here means no route in the game:
//
// - walking, and the kit's one-tile step-up (tuning.stepUp), with head room;
// - walking off an edge at full speed and falling with the kit's gravity and
//   fall cap, steering anywhere up to walking speed either way in the air, and
//   catching a ledge up to one tile above the feet on the way down (the kit
//   steps a falling body up too);
// - standing over an edge (the centre up to half a body past it) and placing
//   from there, and placing in mid-air from any cell a fall passes through
//   (the fall goes on as it was);
// - crewmates: a block that lands on one lifts them on top of it, and one may
//   be falling when another places, so lands on the new block;
// - the water as it starts (it only rises), and no clock.
//
// Positions are cells: a body's centre's column and its feet's row.

import { AIR_ACCEL, BODY_SIZE, FALL_GRAVITY, GRAVITY, MAX_FALL, TILE } from '../_platform-kit/index.ts';
import type { LevelSource } from '../_platform-kit/level.ts';
import { landing } from './blocks.ts';
import type { GridCell, KindId, Landing } from './blocks.ts';
import { WALK_SPEED } from './copy.ts';

/** Grid characters that are solid ground. */
const SOLID_CHARS = new Set(['#', 'H', 'o', '%']);

export interface PlainGrid {
  cols: number;
  rows: number;
  /** 1 where solid, row by row. */
  solid: Uint8Array;
  /** Cells no block may take: the door and the row above it. */
  reserved: Uint8Array;
  /** The door's cells (where the crew stands to clear). */
  exit: GridCell[];
  spawns: GridCell[];
  /** The first row under water at the start: standing with feet in it is being caught. Past the grid: none. */
  water: number;
  /** The level's top edge is a ceiling (no standing above the grid). */
  topSolid: boolean;
}

export function plainGrid(source: LevelSource, water = Number.POSITIVE_INFINITY): PlainGrid {
  const rows = source.grid.length;
  const cols = source.grid[0]?.length ?? 0;
  const solid = new Uint8Array(cols * rows);
  const reserved = new Uint8Array(cols * rows);
  const exit: GridCell[] = [];
  const spawns: GridCell[] = [];
  source.grid.forEach((line, row) => {
    for (let col = 0; col < cols; col += 1) {
      const ch = line[col] ?? '.';
      if (SOLID_CHARS.has(ch)) solid[row * cols + col] = 1;
      if (ch === 'S') spawns.push({ col, row });
      if (ch === 'E') {
        exit.push({ col, row });
        reserved[row * cols + col] = 1;
        if (row > 0) reserved[(row - 1) * cols + col] = 1;
      }
    }
  });
  return { cols, rows, solid, reserved, exit, spawns, water, topSolid: source.edges?.top === 'solid' };
}

export function copyGrid(grid: PlainGrid): PlainGrid {
  return { ...grid, solid: grid.solid.slice() };
}

/** Solid for walking. Past the sides and the bottom is solid; above the top, as the level's edge says. */
export function isSolid(grid: PlainGrid, col: number, row: number): boolean {
  if (col < 0 || col >= grid.cols || row >= grid.rows) return true;
  if (row < 0) return grid.topSolid;
  return grid.solid[row * grid.cols + col] === 1;
}

/** A block may take this cell: inside the grid, empty, not the door's. */
export function blockFree(grid: PlainGrid, col: number, row: number): boolean {
  if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) return false;
  const i = row * grid.cols + col;
  return grid.solid[i] === 0 && grid.reserved[i] === 0;
}

/** Where someone standing in (col, row) lands after falling straight down that column. */
export function fallFrom(grid: PlainGrid, col: number, row: number): GridCell {
  let r = row;
  while (!isSolid(grid, col, r + 1)) r += 1;
  return { col, row: r };
}

/** Where a block lands on this grid, placed from (col, feetRow). */
export function landOn(grid: PlainGrid, kind: KindId, facing: 1 | -1, col: number, feetRow: number): Landing | null {
  return landing(kind, facing, col, feetRow, (c, r) => blockFree(grid, c, r));
}

/** Makes a landing's cells solid. */
export function fill(grid: PlainGrid, cells: readonly GridCell[]): void {
  for (const c of cells) grid.solid[c.row * grid.cols + c.col] = 1;
}

export type Stock = Partial<Record<KindId, number>>;

// ---------------------------------------------------------------------------
// Where a body can get to
// ---------------------------------------------------------------------------

const HALF_W = BODY_SIZE / 2;
const FALL_G = GRAVITY * FALL_GRAVITY;
const CAP_S = MAX_FALL / FALL_G;
const CAP_D = 0.5 * FALL_G * CAP_S * CAP_S;

/** Seconds a body takes to fall `depth` world units from rest, with the kit's falling gravity and cap. */
export function fallSeconds(depth: number): number {
  if (depth <= 0) return 0;
  return depth <= CAP_D ? Math.sqrt((2 * depth) / FALL_G) : CAP_S + (depth - CAP_D) / MAX_FALL;
}

/** How far the centre can get sideways while falling `depth`: at walking speed from the start, or from standing still (`still`), speeding up at the kit's air acceleration. */
const RANGE: number[] = [];
const RANGE_STILL: number[] = [];
const TOP_SPEED_S = WALK_SPEED / AIR_ACCEL;
function across(t: number, still: boolean): number {
  if (!still) return WALK_SPEED * t;
  return t <= TOP_SPEED_S ? 0.5 * AIR_ACCEL * t * t : 0.5 * WALK_SPEED * TOP_SPEED_S + WALK_SPEED * (t - TOP_SPEED_S);
}
function sideways(depth: number, still = false): number {
  const k = depth / TILE;
  const table = still ? RANGE_STILL : RANGE;
  if (Number.isInteger(k) && k >= 0 && k < 64) {
    while (table.length <= k) table.push(across(fallSeconds(table.length * TILE), still) + 1e-6);
    return table[k]!;
  }
  return across(fallSeconds(depth), still) + 1e-6;
}

/** The least a body falls while its centre goes `dist` sideways (the kit falls a little faster than this). */
function dropFor(dist: number, still: boolean): number {
  if (dist <= 0) return 0;
  let t: number;
  if (!still) t = dist / WALK_SPEED;
  else {
    const ramp = 0.5 * WALK_SPEED * TOP_SPEED_S;
    t = dist <= ramp ? Math.sqrt((2 * dist) / AIR_ACCEL) : TOP_SPEED_S + (dist - ramp) / WALK_SPEED;
  }
  const t1 = Math.min(t, CAP_S);
  return Math.max(0, 0.5 * FALL_G * t1 * t1 + MAX_FALL * (t - t1) - 2);
}

/**
 * A fall that started from rest with the centre anywhere from xa to xb and
 * the feet at y0 (world units), now in `cell`.
 */
export interface Fall {
  cell: number;
  xa: number;
  xb: number;
  y0: number;
  /** It started standing still (stepped back, pushed): no speed sideways yet. A walk-off starts at walking speed. */
  still?: boolean;
}

/** Where a body can be. Cells are its centre's column and its feet's row. */
export interface Reach {
  /** 1 where it can stand: feet in the cell, on the one below. */
  stand: Uint8Array;
  /** 1 where it can be in the air... */
  air: Uint8Array;
  /** ...and there, the fall it is part way through (the widest and highest start of any that gets there). */
  xa: Float64Array;
  xb: Float64Array;
  y0: Float64Array;
  /** 1 where any such fall started at walking speed (else all started still). */
  moving: Uint8Array;
}

let marks = new Int32Array(0);
let markGen = 0;

/** Every cell a body can stand in or pass through in the air, from standing in `stand` cells or part way through `falls`. */
export function explore(grid: PlainGrid, stand: Iterable<number>, falls: Iterable<Fall> = []): Reach {
  const { cols, rows, water } = grid;
  const n = cols * rows;
  const reach: Reach = {
    stand: new Uint8Array(n),
    air: new Uint8Array(n),
    xa: new Float64Array(n),
    xb: new Float64Array(n),
    y0: new Float64Array(n),
    moving: new Uint8Array(n),
  };
  if (marks.length < n) marks = new Int32Array(n);
  const solid = (c: number, r: number): boolean => isSolid(grid, c, r);
  const standQ: number[] = [];
  const launches: Fall[] = [];
  const addStand = (c: number, r: number): void => {
    if (c < 0 || c >= cols || r < 0 || r >= rows || r >= water || solid(c, r) || !solid(c, r + 1)) return;
    const i = r * cols + c;
    if (reach.stand[i]) return;
    reach.stand[i] = 1;
    standQ.push(i);
  };
  for (const i of stand) addStand(i % cols, Math.floor(i / cols));
  for (const f of falls) if (!solid(f.cell % cols, Math.floor(f.cell / cols))) launches.push(f);
  const q: number[] = [];
  while (standQ.length > 0 || launches.length > 0) {
    const s = standQ.pop();
    if (s !== undefined) {
      const c = s % cols;
      const r = (s - c) / cols;
      for (const d of [1, -1]) {
        const nc = c + d;
        if (nc < 0 || nc >= cols) continue;
        if (solid(nc, r)) {
          // The kit's step-up: one tile, with head room on both sides.
          if (!solid(nc, r - 1) && !solid(c, r - 1)) addStand(nc, r - 1);
          continue;
        }
        if (solid(nc, r + 1)) {
          addStand(nc, r);
          continue;
        }
        // Off the edge: it stands until its box clears the edge, half a body past it, then falls.
        const edge = d > 0 ? (c + 1) * TILE : c * TILE;
        launches.push({ cell: r * cols + nc, xa: Math.min(edge, edge + d * HALF_W), xb: Math.max(edge, edge + d * HALF_W), y0: (r + 1) * TILE });
      }
      continue;
    }
    const { cell, xa, xb, y0, still = false } = launches.pop()!;
    markGen += 1;
    const gen = markGen;
    // How far the centre can be from where it started while the feet are still in row r.
    const range = (r: number): number => sideways((r + 1) * TILE - y0, still);
    // While the feet are in row r, can the centre get as far as x going way d? (It is somewhere in the cell already.)
    const reachX = (x: number, d: number, r: number): boolean => (d > 0 ? xb + range(r) >= x : xa - range(r) <= x);
    q.length = 0;
    q.push(cell);
    marks[cell] = gen;
    while (q.length > 0) {
      const i = q.pop()!;
      const c = i % cols;
      const r = (i - c) / cols;
      // Feet below the water's surface (half way down its first row): caught.
      if (r > water) continue;
      if (!reach.air[i]) {
        reach.air[i] = 1;
        reach.xa[i] = xa;
        reach.xb[i] = xb;
        reach.y0[i] = y0;
        reach.moving[i] = still ? 0 : 1;
      } else {
        reach.xa[i] = Math.min(reach.xa[i]!, xa);
        reach.xb[i] = Math.max(reach.xb[i]!, xb);
        reach.y0[i] = Math.min(reach.y0[i]!, y0);
        if (!still) reach.moving[i] = 1;
      }
      if (solid(c, r + 1)) addStand(c, r);
      for (const d of [1, -1]) {
        const nc = c + d;
        if (nc < 0 || nc >= cols) continue;
        // Its box reaches into the next column once the centre is half a body from the boundary.
        const touch = reachX((d > 0 ? (c + 1) * TILE : c * TILE) - d * HALF_W, d, r);
        // Over the corner of the next column's ground.
        if (touch && solid(nc, r + 1) && !solid(nc, r)) addStand(nc, r);
        if (solid(nc, r)) {
          // Moving into a ledge at most a tile above the feet steps up onto it.
          if (touch && !solid(nc, r - 1) && !solid(c, r - 1)) addStand(nc, r - 1);
          continue;
        }
        const j = i + d;
        if (marks[j] !== gen && reachX(d > 0 ? nc * TILE : (nc + 1) * TILE, d, r)) {
          marks[j] = gen;
          q.push(j);
        }
      }
      if (r + 1 < rows && !solid(c, r + 1) && marks[i + cols] !== gen) {
        marks[i + cols] = gen;
        q.push(i + cols);
      }
    }
  }
  return reach;
}

/** Someone who can get here can stand in the door. */
export function atDoor(grid: PlainGrid, reach: Reach): boolean {
  return grid.exit.some((c) => reach.stand[c.row * grid.cols + c.col] === 1);
}

/** The highest its feet can be in air cell `i`: no higher than the row's top, and as low as getting to this column from where the fall began takes. */
function feetIn(reach: Reach, i: number, cols: number): number {
  const c = i % cols;
  const r = (i - c) / cols;
  const dist = Math.max(0, c * TILE - reach.xb[i]!, reach.xa[i]! - (c + 1) * TILE);
  return Math.max(r * TILE + 1, reach.y0[i]! + dropFor(dist, !reach.moving[i]));
}

/**
 * Where the placer carries on from after placing from cell `i` of `reach`,
 * facing `facing`, a block that landed in `cells`. Standing, it stays standing
 * (stepped back if the block clips it, still over its own cell). In the air,
 * placing does not change how it moves; but where the block meets its box (the
 * cell in front at its feet's row or the one above) the kit steps it back out
 * of the way and it falls on from standing still (a body within a pixel of the
 * block counts as met). One over an edge at the moment it walked off may still
 * be standing on the corner behind.
 */
function placerAfter(grid: PlainGrid, reach: Reach, i: number, facing: 1 | -1, cells: readonly GridCell[], stand: number[], falls: Fall[]): void {
  if (reach.stand[i]) {
    stand.push(i);
    return;
  }
  const cols = grid.cols;
  const c = i % cols;
  const r = (i - c) / cols;
  const xa = reach.xa[i]!;
  const xb = reach.xb[i]!;
  const y0 = reach.y0[i]!;
  const still = !reach.moving[i];
  falls.push({ cell: i, xa, xb, y0, still });
  const front = c + facing;
  if (cells.some((k) => k.col === front && (k.row === r || k.row === r - 1))) {
    const back = facing > 0 ? (c + 1) * TILE - HALF_W - 0.5 : c * TILE + HALF_W + 0.5;
    falls.push({ cell: i, xa: back, xb: back, y0: feetIn(reach, i, cols), still: true });
  }
  if (y0 >= (r + 1) * TILE) {
    if (xa <= c * TILE + HALF_W && c > 0 && reach.stand[i - 1]) stand.push(i - 1);
    if (xb >= (c + 1) * TILE - HALF_W && c + 1 < cols && reach.stand[i + 1]) stand.push(i + 1);
  }
}

// ---------------------------------------------------------------------------
// A crew's search
// ---------------------------------------------------------------------------

/** One placement in a route: who placed what, from where, where it landed, and who it lifted. */
export interface CrewMove {
  who: number;
  kind: KindId;
  facing: 1 | -1;
  from: GridCell;
  cells: GridCell[];
  lifted: number[];
}

/** A member: the cells they can stand in, and the falls they may be part way through. */
interface Member {
  stand: Uint8Array;
  falls: Fall[];
}

// Exact: a fall's numbers are kept as they are (a rounded edge could reach a ledge the real one cannot).
const fallKey = (f: Fall): string => `${f.cell}:${f.xa}:${f.xb}:${f.y0}:${f.still ? 1 : 0}`;

// Cells as bits, 15 to a character from U+0100 up, so no character is ever a separator of a key.
const BITS = 15;
const BASE = 0x100;
function packBits(a: Uint8Array): string {
  let out = '';
  for (let i = 0; i < a.length; i += BITS) {
    let v = 0;
    for (let k = 0; k < BITS && i + k < a.length; k += 1) v |= (a[i + k]! & 1) << k;
    out += String.fromCharCode(BASE + v);
  }
  return out;
}
function unpackBits(s: string, n: number): Uint8Array {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) a[i] = ((s.charCodeAt(Math.floor(i / BITS)) - BASE) >> i % BITS) & 1;
  return a;
}

interface Node {
  grid: Uint8Array;
  left: number[];
  members: Member[];
}

function encode(node: Node): string {
  const members = node.members.map((m) => `${packBits(m.stand)}${m.falls.map(fallKey).sort().join(';')}`);
  return `${packBits(node.grid)}\u0001${node.left.join(',')}\u0001${members.join('\u0001')}`;
}

function decode(key: string, n: number): Node {
  const [grid, left, ...members] = key.split('\u0001');
  const len = Math.ceil(n / BITS);
  return {
    grid: unpackBits(grid!, n),
    left: left!.split(',').map(Number),
    members: members.map((m) => ({
      stand: unpackBits(m.slice(0, len), n),
      falls:
        m.length > len
          ? m
              .slice(len)
              .split(';')
              .map((f) => {
                const [cell, xa, xb, y0, still] = f.split(':').map(Number);
                return { cell: cell!, xa: xa!, xb: xb!, y0: y0!, still: still === 1 };
              })
          : [],
    })),
  };
}

/** Some cell of `cells` is next to (or in) a cell the body can stand in or pass through. */
function near(reach: Reach, cells: readonly GridCell[], cols: number, rows: number): boolean {
  for (const c of cells) {
    for (let dr = -1; dr <= 1; dr += 1) {
      const r = c.row + dr;
      if (r < 0 || r >= rows) continue;
      for (let dc = -1; dc <= 1; dc += 1) {
        const col = c.col + dc;
        if (col < 0 || col >= cols) continue;
        const i = r * cols + col;
        if (reach.stand[i] || reach.air[i]) return true;
      }
    }
  }
  return false;
}

function cellsOf(stand: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < stand.length; i += 1) if (stand[i]) out.push(i);
  return out;
}

const EPS = 1e-4;

/** A body's box (centre x, feet y) meets solid ground: the kit's solidAt over tiles. */
function boxSolid(grid: PlainGrid, x: number, feet: number): boolean {
  const c0 = Math.floor((x - HALF_W + EPS) / TILE);
  const c1 = Math.floor((x + HALF_W - EPS) / TILE);
  const r0 = Math.floor((feet - BODY_SIZE + EPS) / TILE);
  const r1 = Math.floor((feet - EPS) / TILE);
  for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) if (isSolid(grid, c, r)) return true;
  return false;
}

/** Where the kit's unstick (physics.ts) puts a body stuck at (x, feet): the shortest way out, up to two tiles; null if none. */
function unstuck(grid: PlainGrid, x: number, feet: number): { x: number; feet: number } | null {
  const tries: { ax: 0 | 1; dir: number }[] = [
    { ax: 1, dir: -1 },
    { ax: 0, dir: -1 },
    { ax: 0, dir: 1 },
    { ax: 1, dir: 1 },
  ];
  let best: { ax: 0 | 1; d: number } | null = null;
  for (const { ax, dir } of tries) {
    const half = ax === 0 ? HALF_W : BODY_SIZE / 2;
    const p = ax === 0 ? x : feet - BODY_SIZE / 2;
    for (let k = 0; k <= 4; k += 1) {
      const edge = dir > 0 ? Math.ceil((p - half) / TILE + EPS) * TILE + k * TILE : Math.floor((p + half) / TILE - EPS) * TILE - k * TILE;
      let d = dir > 0 ? edge - (p - half) : edge - (p + half);
      if (dir * d < 0) continue;
      d += dir * EPS * 2;
      if (Math.abs(d) > 2 * TILE) break;
      if (best && Math.abs(d) >= Math.abs(best.d)) break;
      if (!(ax === 0 ? boxSolid(grid, x + d, feet) : boxSolid(grid, x, feet + d))) {
        best = { ax, d };
        break;
      }
    }
  }
  if (!best) return null;
  return best.ax === 0 ? { x: x + best.d, feet } : { x, feet: feet + best.d };
}

/**
 * A crewmate who could be anywhere in `reach` when `cells` land (the grid
 * `grid` has them). Where a body meets the block and the top has room, it is
 * lifted on top: one way per distinct spot. Where it has not, the kit pushes
 * it out the shortest way (unstick): tried here for positions all over the
 * cell, a pixel or two apart, and kept as falls from rest, all together one
 * outcome.
 */
function liftsOnto(grid: PlainGrid, reach: Reach, cells: readonly GridCell[]): { lifts: number[][]; pushed: Fall[] } {
  const cols = grid.cols;
  const lifts = new Map<string, number[]>();
  const pushed = new Map<string, Fall>();
  const push = (x: number, feet: number): void => {
    const cell = Math.floor((feet - 1) / TILE) * cols + Math.floor(x / TILE);
    const f = pushed.get(`${cell}`);
    if (f) {
      f.xa = Math.min(f.xa, x);
      f.xb = Math.max(f.xb, x);
      f.y0 = Math.min(f.y0, feet);
    } else pushed.set(`${cell}`, { cell, xa: x, xb: x, y0: feet, still: true });
  };
  const meetsBlock = (x: number, feet: number): number[] => {
    const out: number[] = [];
    for (const c of cells) {
      const rx = c.col * TILE + 1;
      const ry = c.row * TILE + 1;
      if (x - HALF_W < rx + TILE - 2 && x + HALF_W > rx && feet - BODY_SIZE < ry + TILE - 2 && feet > ry && !out.includes(c.col)) out.push(c.col);
    }
    return out;
  };
  for (let i = 0; i < reach.stand.length; i += 1) {
    if (!reach.stand[i] && !reach.air[i]) continue;
    const col = i % cols;
    const row = (i - col) / cols;
    // A body's box reaches into the columns either side, and in the air into the row above its feet's.
    const meets = (c: GridCell): boolean => Math.abs(c.col - col) <= 1 && (c.row === row || (reach.air[i] === 1 && c.row === row - 1));
    const hit = [...new Set(cells.filter(meets).map((c) => c.col))];
    if (hit.length === 0) continue;
    const top = Math.min(...cells.filter((c) => hit.includes(c.col)).map((c) => c.row));
    const to = hit.filter((hc) => !isSolid(grid, hc, top - 1) && isSolid(grid, hc, top)).map((hc) => (top - 1) * cols + hc);
    if (to.length > 0) lifts.set(to.sort((x, y) => x - y).join(','), to);
    if (to.length === hit.length) continue;
    // Where the lift has no room, the kit leaves the body inside and unstick pushes it out.
    const feetFrom = reach.air[i] ? feetIn(reach, i, cols) : (row + 1) * TILE;
    const feetTo = (row + 1) * TILE;
    for (let x = col * TILE; x < (col + 1) * TILE; x += 2) {
      for (let feet = feetFrom; ; feet = Math.min(feetTo, feet + 4)) {
        const met = meetsBlock(x, feet);
        if (met.length > 0) {
          const lt = Math.min(...cells.filter((c) => met.includes(c.col)).map((c) => c.row));
          const liftedFeet = lt * TILE - 0.5;
          if (boxSolid(grid, x, liftedFeet)) {
            const out = unstuck(grid, x, feet);
            if (out) push(out.x, out.feet);
          }
        }
        if (feet >= feetTo) break;
      }
    }
  }
  return { lifts: [...lifts.values()], pushed: [...pushed.values()] };
}

export interface CrewSearch {
  /** The first row under water at the start. */
  water?: number;
  /** Give up after this many states (the answer is then null). */
  limit?: number;
}

/**
 * Can a crew whose members hold `hands` (one entry per member; an empty one
 * places nothing but must get there too) all reach the door? Breadth-first
 * over placements: before each, every member may be anywhere it could get to,
 * so a route found has the fewest placements. Returns that route, false when
 * there is none, and null when it gave up after `limit` states.
 */
export function crewSolve(source: LevelSource, hands: readonly Stock[], options: CrewSearch = {}): CrewMove[] | false | null {
  const base = plainGrid(source, options.water);
  const limit = options.limit ?? 200_000;
  const kinds = [...new Set(hands.flatMap((h) => (Object.keys(h) as KindId[]).filter((k) => (h[k] ?? 0) > 0)))];
  const nk = kinds.length;
  const { cols } = base;
  const n = cols * base.rows;
  const gridOf = (solid: Uint8Array): PlainGrid => ({ ...base, solid });
  // A member from where they stand and the falls they may be part way through.
  // A fall that standing could start anyway (same cell, inside the same reach)
  // adds nothing and is dropped, so equal members meet as one state.
  const memberOf = (grid: PlainGrid, stand: readonly number[], falls: readonly Fall[]): Member => {
    if (falls.length === 0) return { stand: explore(grid, stand).stand, falls: [] };
    const plain = explore(grid, stand);
    const kept = new Map<string, Fall>();
    for (const f of falls) {
      const i = f.cell;
      if (plain.stand[i] || (plain.air[i] && plain.xa[i]! <= f.xa && plain.xb[i]! >= f.xb && plain.y0[i]! <= f.y0 && (plain.moving[i] || f.still))) continue;
      kept.set(fallKey(f), f);
    }
    if (kept.size === 0) return { stand: plain.stand, falls: [] };
    const all = [...kept.values()];
    return { stand: explore(grid, stand, all).stand, falls: all };
  };
  const start: Node = {
    grid: base.solid,
    left: hands.flatMap((h) => kinds.map((k) => h[k] ?? 0)),
    members: hands.map((_, i) => {
      const s = base.spawns[i % base.spawns.length]!;
      const at = fallFrom(base, s.col, s.row);
      return memberOf(base, [at.row * cols + at.col], []);
    }),
  };
  const keys: string[] = [encode(start)];
  const parents: number[] = [-1];
  const moves: (CrewMove | null)[] = [null];
  const seen = new Set<string>(keys);
  const route = (i: number): CrewMove[] => {
    const out: CrewMove[] = [];
    for (let j = i; j > 0; j = parents[j]!) out.push(moves[j]!);
    return out.reverse();
  };
  for (let head = 0; head < keys.length; head += 1) {
    if (head > limit) return null;
    const s = decode(keys[head]!, n);
    const grid = gridOf(s.grid);
    const reaches = s.members.map((m) => explore(grid, cellsOf(m.stand), m.falls));
    if (reaches.every((r) => atDoor(grid, r))) return route(head);
    for (let a = 0; a < hands.length; a += 1) {
      if (kinds.every((_, k) => s.left[a * nk + k]! <= 0)) continue;
      const mine = reaches[a]!;
      // Every placement this member could make, grouped by where the block lands.
      const groups = new Map<string, { kind: number; facing: 1 | -1; cells: GridCell[]; from: GridCell; stand: number[]; falls: Fall[] }>();
      for (let i = 0; i < n; i += 1) {
        if (!mine.stand[i] && !mine.air[i]) continue;
        const col = i % cols;
        const row = (i - col) / cols;
        for (let k = 0; k < nk; k += 1) {
          if (s.left[a * nk + k]! <= 0) continue;
          for (const facing of [1, -1] as const) {
            const land = landOn(grid, kinds[k]!, facing, col, row);
            if (!land) continue;
            const key = `${k}:${land.cells.map((c) => c.row * cols + c.col).join(',')}`;
            let g = groups.get(key);
            if (!g) {
              g = { kind: k, facing, cells: land.cells, from: { col, row }, stand: [], falls: [] };
              groups.set(key, g);
            }
            // After placing, the placer carries on from where they placed.
            placerAfter(grid, mine, i, facing, land.cells, g.stand, g.falls);
          }
        }
      }
      for (const g of groups.values()) {
        const solid = s.grid.slice();
        for (const c of g.cells) solid[c.row * cols + c.col] = 1;
        const after = gridOf(solid);
        const gone = new Set(g.cells.map((c) => c.row * cols + c.col));
        const left = s.left.slice();
        left[a * nk + g.kind]! -= 1;
        // Each crewmate: not lifted (anywhere they could have stood, part way through a fall, or pushed out of the block), or lifted onto it.
        const each: { member: Member; lifted: boolean }[][] = s.members.map((m, b) => {
          if (b === a) return [{ member: memberOf(after, g.stand, g.falls), lifted: false }];
          // A block nowhere near anywhere they can be (no cell within one of it) changes nothing for them.
          if (!near(reaches[b]!, g.cells, cols, base.rows)) return [{ member: m, lifted: false }];
          const { lifts, pushed } = liftsOnto(after, reaches[b]!, g.cells);
          const stay = memberOf(
            after,
            cellsOf(m.stand).filter((i) => !gone.has(i)),
            [...m.falls.filter((f) => !gone.has(f.cell)), ...pushed],
          );
          return [{ member: stay, lifted: false }, ...lifts.map((to) => ({ member: memberOf(after, to, []), lifted: true }))];
        });
        let combos: { member: Member; lifted: boolean }[][] = [[]];
        for (const opts of each) combos = combos.flatMap((c) => opts.map((o) => [...c, o]));
        for (const combo of combos) {
          const key = encode({ grid: solid, left, members: combo.map((o) => o.member) });
          if (seen.has(key)) continue;
          seen.add(key);
          keys.push(key);
          parents.push(head);
          moves.push({ who: a, kind: kinds[g.kind]!, facing: g.facing, from: g.from, cells: g.cells, lifted: combo.flatMap((o, i) => (o.lifted ? [i] : [])) });
        }
      }
    }
    keys[head] = '';
  }
  return false;
}

/** A route as text, for a failing test's message. */
export function describeRoute(route: readonly CrewMove[]): string {
  return route
    .map((m) => {
      const cells = m.cells.map((c) => `${c.col},${c.row}`).join(' ');
      const lifted = m.lifted.length > 0 ? ` lifting #${m.lifted.map((i) => i + 1).join(' #')}` : '';
      return `#${m.who + 1} ${m.kind}${m.facing > 0 ? '>' : '<'} from ${m.from.col},${m.from.row} to ${cells}${lifted}`;
    })
    .join('; ');
}

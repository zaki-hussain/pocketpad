// Paint Brawl's rules: the floor, two sides of painters, their blasters and
// blobs, being sent home, and the paint bucket. No platform calls here: the host
// feeds in stick input and the game clock, and hears back through `RuleEvents`.
// That keeps the rules testable on their own.
//
// Units: the floor is a grid of square cells, and every distance is in cells
// (x right, y down, the floor's top-left corner at 0, 0). Times are game-clock
// ms; `step` takes its `dt` in seconds like the SDK.

import { circleCircleHit, circleRectHit, clamp, distanceToSegment, pushOut } from '../../sdk/helpers.ts';
import type { Random, Rect, Vec2 } from '../../sdk/helpers.ts';

/** Side 1 is Left (`team-1`, base on the left), side 2 is Right (`team-2`, base on the right). */
export type Side = 1 | 2;
export const SIDES: readonly Side[] = [1, 2];
export const otherSide = (side: Side): Side => (side === 1 ? 2 : 1);

// ---------------------------------------------------------------------------
// Tuning. Cells, cells a second, and ms.
// ---------------------------------------------------------------------------

export const MAX_SEATS = 12;
/** A painter's body, for bumping, hits and the bucket. Drawn a little bigger. */
export const BODY = 1.25;
/** The brush: every floor cell whose centre is this close to a painter takes their side's colour. */
export const BRUSH = 1.5;
export const SPEED = 10;
/** The smaller side's paint is bigger by k = bigger ÷ smaller (awake players), at most this. */
export const BOOST_CAP = 2;
/**
 * The smaller side also walks faster, by k to this power. Paint alone cannot even
 * uneven sides: a hit sends a bigger share of a small side home, and the bigger
 * side reaches more buckets. Tried against the same AI on every painter (the
 * fairness test), this brings the small side's round wins near half.
 */
export const SPEED_POW = 0.6;
export const BLOB_SPEED = 24;
export const BLOB_RANGE = 9;
/** A blob's own size, for hitting a body. */
export const BLOB_RADIUS = 0.45;
/** The disc a blob leaves where it lands. */
export const SPLAT = 1.8;
/** The disc left where a rival was hit. */
export const HIT_SPLAT = 2.6;
/** Blobs a full blaster holds. */
export const AMMO = 4;
/** Nothing comes back until the blaster has held fire this long; then one blob every REFILL_MS. */
export const RELOAD_DELAY_MS = 700;
export const REFILL_MS = 450;
export const FIRE_GAP_MS = 160;
/** Sent home: splatted on the spot this long, then flung home over FLY_MS. */
export const SPLAT_MS = 350;
export const FLY_MS = 800;
/** Back at base: safe from hits this long, unless they fire. */
export const SAFE_MS = 1500;
export const BUCKET_FIRST_MS = 15_000;
export const BUCKET_GAP_MS: readonly [number, number] = [15_000, 20_000];
export const BUCKET_LIFE_MS = 12_000;
/** How close (gap between body and bucket centre) takes it. */
export const BUCKET_REACH = 1.2;
/** A bucket's splash covers about this share of the floor. */
export const BUCKET_SHARE = 0.06;
export const SPLASH_GROW_MS = 320;
/** A bucket never lands this close to a painter, if it can help it. */
export const BUCKET_CLEARANCE = 6;
/** A base's radius, as a share of the floor's rows. */
export const BASE_SHARE = 0.2;

/**
 * Columns by player count; rows are always half. From 44×22 cells for two to
 * 76×38 for twelve, about as wide as the space under the side bar.
 */
export const ARENAS: Readonly<Record<number, number>> = {
  2: 44,
  3: 48,
  4: 52,
  5: 56,
  6: 60,
  7: 62,
  8: 64,
  9: 68,
  10: 70,
  11: 72,
  12: 76,
};

export function arenaSize(players: number): { cols: number; rows: number } {
  const cols = ARENAS[clamp(Math.round(players), 2, MAX_SEATS)]!;
  return { cols, rows: cols / 2 };
}

// ---------------------------------------------------------------------------
// Sides
// ---------------------------------------------------------------------------

export type Sides = Record<string, Side>;

/** Deals players into two sides from a shuffle: they differ by one at most, and the odd player's side is random. */
export function dealSides(ids: readonly string[], random: Random): Sides {
  const first: Side = random.chance(0.5) ? 1 : 2;
  const sides: Sides = {};
  random.shuffle(ids).forEach((id, i) => {
    sides[id] = i % 2 === 0 ? first : otherSide(first);
  });
  return sides;
}

export function sideCounts(sides: Sides): Record<Side, number> {
  const counts: Record<Side, number> = { 1: 0, 2: 0 };
  for (const side of Object.values(sides)) counts[side] += 1;
  return counts;
}

/**
 * Evens out sides that differ by two or more: the last-seated player of the
 * bigger side moves across, until they differ by one at most. `order` lists the
 * players in seat order. Changes `sides` in place and returns who moved.
 */
export function evenSides(sides: Sides, order: readonly string[]): string[] {
  const moved: string[] = [];
  for (;;) {
    const counts = sideCounts(sides);
    if (Math.abs(counts[1] - counts[2]) < 2) return moved;
    const big: Side = counts[1] > counts[2] ? 1 : 2;
    const who = [...order].reverse().find((id) => sides[id] === big)!;
    sides[who] = otherSide(big);
    moved.push(who);
  }
}

/** How much bigger a side's paint is: bigger ÷ smaller for the smaller side (at most BOOST_CAP), else 1. Count awake players only. */
export function boostFor(side: Side, counts: Record<Side, number>): number {
  const mine = counts[side];
  const theirs = counts[otherSide(side)];
  if (mine <= 0 || theirs <= mine) return 1;
  return Math.min(BOOST_CAP, theirs / mine);
}

// ---------------------------------------------------------------------------
// The arena: blocks and bases
// ---------------------------------------------------------------------------

export type LayoutId = 'posts' | 'crates' | 'gates';
/** One layout a round, in this order. */
export const LAYOUTS: readonly LayoutId[] = ['posts', 'crates', 'gates'];

export interface Post {
  x: number;
  y: number;
  r: number;
}

export interface Base {
  x: number;
  y: number;
  r: number;
}

export interface Arena {
  cols: number;
  rows: number;
  layout: LayoutId;
  /** Whole-cell rectangles. */
  walls: Rect[];
  posts: Post[];
  bases: Record<Side, Base>;
}

/** Builds a floor's blocks and bases. Everything is mirrored left to right, so neither side has an edge. */
export function buildArena(players: number, layout: LayoutId): Arena {
  const { cols, rows } = arenaSize(players);
  const walls: Rect[] = [];
  const posts: Post[] = [];
  /** A wall in the left half, given as shares of the floor, and its mirror image on the right. */
  const pair = (fx: number, fy: number, fw: number, fh: number): void => {
    const x = Math.round(fx * cols);
    const w = Math.max(2, Math.round(fw * cols));
    const y = Math.round(fy * rows);
    const h = Math.max(2, Math.round((fy + fh) * rows) - y);
    walls.push({ x, y, w, h }, { x: cols - x - w, y, w, h });
  };
  if (layout === 'posts') {
    const r = Math.max(1.5, rows * 0.075);
    for (const [fx, fy] of [
      [0.3, 0.27],
      [0.3, 0.73],
    ] as const) {
      posts.push({ x: fx * cols, y: fy * rows, r }, { x: cols - fx * cols, y: fy * rows, r });
    }
  } else if (layout === 'crates') {
    // Far and high, near and low, in each half.
    pair(0.2, 0.16, 0.04, 0.26);
    pair(0.34, 0.58, 0.04, 0.26);
  } else {
    // A wall down the middle, broken by three gaps; the middle gap is level with the bases.
    const x = cols / 2 - 1;
    for (const [from, to] of [
      [0, 0.13],
      [0.33, 0.42],
    ] as const) {
      const y0 = Math.round(from * rows);
      const y1 = Math.round(to * rows);
      walls.push({ x, y: y0, w: 2, h: y1 - y0 }, { x, y: rows - y1, w: 2, h: y1 - y0 });
    }
  }
  const r = rows * BASE_SHARE;
  return { cols, rows, layout, walls, posts, bases: { 1: { x: 0, y: rows / 2, r }, 2: { x: cols, y: rows / 2, r } } };
}

/**
 * Where a side's players stand on their base, by how many there are: a share of
 * the base's usable radius and an angle in degrees, 0 pointing out onto the floor.
 * Every spot is at least a body's width from the next, for every floor size.
 */
const HOME_SPOTS: readonly (readonly (readonly [number, number])[])[] = [
  [],
  [[0.55, 0]],
  [
    [0.72, -50],
    [0.72, 50],
  ],
  [
    [0.4, 0],
    [0.97, -54],
    [0.97, 54],
  ],
  [
    [0.95, -66],
    [0.95, -22],
    [0.95, 22],
    [0.95, 66],
  ],
  [
    [0.3, 0],
    [0.92, -66],
    [0.92, -22],
    [0.92, 22],
    [0.92, 66],
  ],
  [
    [0.42, -45],
    [0.42, 45],
    [0.98, -68],
    [0.98, -23],
    [0.98, 23],
    [0.98, 68],
  ],
];

/** Spots for `n` players on a side's base, top to bottom. Past six, spots are shared (bodies push apart). */
export function homeSpots(arena: Arena, side: Side, n: number): Vec2[] {
  if (n <= 0) return [];
  const base = arena.bases[side];
  const usable = base.r - BODY - 0.1;
  const table = HOME_SPOTS[Math.min(n, HOME_SPOTS.length - 1)]!;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const [share, deg] = table[i % table.length]!;
    const a = (deg * Math.PI) / 180;
    const along = share * usable * Math.cos(a);
    out.push({ x: side === 1 ? base.x + along : base.x - along, y: base.y + share * usable * Math.sin(a) });
  }
  return out.sort((p, q) => p.y - q.y || p.x - q.x);
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

/** What a cell is: open floor, a block, or one side's base. Only open floor is painted and counted. */
export const OPEN = 0;
export const BLOCK = 1;
export const BASE_1 = 2;
export const BASE_2 = 3;

/** Chunks of this many cells square are what the renderer redraws when something changes. */
export const CHUNK = 4;

export class Floor {
  readonly cols: number;
  readonly rows: number;
  readonly kind: Uint8Array;
  /** Whose paint is on each cell: 0 bare, else a side. */
  readonly owner: Uint8Array;
  /** Open cells by owner: `counts[0]` bare, `counts[1]` and `counts[2]` the sides. */
  readonly counts: Int32Array;
  /** Open floor cells: what shares are out of. */
  readonly open: number;
  readonly chunkCols: number;
  readonly chunkRows: number;
  /** Chunks changed since the renderer last looked. */
  readonly dirty: Uint8Array;
  /** Set when everything changed at once (a new floor). */
  allDirty = true;

  constructor(arena: Arena) {
    const { cols, rows } = arena;
    this.cols = cols;
    this.rows = rows;
    this.kind = new Uint8Array(cols * rows);
    this.owner = new Uint8Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c + 0.5;
        const y = r + 0.5;
        let kind = OPEN;
        if (arena.walls.some((w) => x > w.x && x < w.x + w.w && y > w.y && y < w.y + w.h)) kind = BLOCK;
        else if (arena.posts.some((p) => (x - p.x) ** 2 + (y - p.y) ** 2 <= p.r * p.r)) kind = BLOCK;
        else {
          const b1 = arena.bases[1];
          const b2 = arena.bases[2];
          if ((x - b1.x) ** 2 + (y - b1.y) ** 2 <= b1.r * b1.r) kind = BASE_1;
          else if ((x - b2.x) ** 2 + (y - b2.y) ** 2 <= b2.r * b2.r) kind = BASE_2;
        }
        this.kind[r * cols + c] = kind;
      }
    }
    let open = 0;
    for (const k of this.kind) if (k === OPEN) open += 1;
    this.open = open;
    this.counts = new Int32Array(3);
    this.counts[0] = open;
    this.chunkCols = Math.ceil(cols / CHUNK);
    this.chunkRows = Math.ceil(rows / CHUNK);
    this.dirty = new Uint8Array(this.chunkCols * this.chunkRows);
  }

  kindAt(c: number, r: number): number {
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? BLOCK : this.kind[r * this.cols + c]!;
  }

  /** A side's share of the open floor, 0 to 1. */
  share(side: Side): number {
    return this.open > 0 ? this.counts[side]! / this.open : 0;
  }

  /** Paints an open cell for `side`. Returns true if it changed colour. */
  set(c: number, r: number, side: Side): boolean {
    const i = r * this.cols + c;
    if (this.kind[i] !== OPEN) return false;
    const was = this.owner[i]!;
    if (was === side) return false;
    this.owner[i] = side;
    this.counts[was]! -= 1;
    this.counts[side]! += 1;
    // A cell's paint spills a little into its neighbours, so they redraw too.
    const c0 = Math.max(0, Math.floor((c - 1) / CHUNK));
    const c1 = Math.min(this.chunkCols - 1, Math.floor((c + 1) / CHUNK));
    const r0 = Math.max(0, Math.floor((r - 1) / CHUNK));
    const r1 = Math.min(this.chunkRows - 1, Math.floor((r + 1) / CHUNK));
    for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) this.dirty[y * this.chunkCols + x] = 1;
    return true;
  }

  /** Calls `fn` for every cell whose centre is within `radius` of (x, y). */
  disc(x: number, y: number, radius: number, fn: (c: number, r: number) => void): void {
    const r2 = radius * radius;
    const r0 = Math.max(0, Math.floor(y - radius));
    const r1 = Math.min(this.rows - 1, Math.floor(y + radius));
    const c0 = Math.max(0, Math.floor(x - radius));
    const c1 = Math.min(this.cols - 1, Math.floor(x + radius));
    for (let r = r0; r <= r1; r++) {
      const dy = r + 0.5 - y;
      for (let c = c0; c <= c1; c++) {
        const dx = c + 0.5 - x;
        if (dx * dx + dy * dy <= r2) fn(c, r);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Painters, blobs and the bucket
// ---------------------------------------------------------------------------

/** `play`: on the floor. `splat`: just hit, stuck on the spot. `fly`: on the way home. */
export type Phase = 'play' | 'splat' | 'fly';

export interface Painter {
  id: string;
  /** The player's seat, 1 to 12. */
  seat: number;
  side: Side;
  x: number;
  y: number;
  home: Vec2;
  stickX: number;
  stickY: number;
  /** Which way they face and aim: the last way the stick pointed. */
  dirX: number;
  dirY: number;
  /** 0 to 1: how fast they are going, for drawing. */
  pace: number;
  ammo: number;
  /** When the next blob comes back, while not full. */
  reloadAt: number;
  lastShotAt: number;
  phase: Phase;
  /** When they were last hit, and where. */
  downAt: number;
  fromX: number;
  fromY: number;
  hitBy: string | null;
  safeUntil: number;
  /** Their phone has gone: they stand still, and their side counts one fewer for the boost. */
  asleep: boolean;
  /** Rivals sent home this round. */
  splats: number;
  /** Cells turned to their side's colour this round. */
  painted: number;
}

export interface Blob {
  owner: Painter;
  side: Side;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Distance still to fly. */
  left: number;
  /** The disc it leaves. */
  splat: number;
}

export interface Bucket {
  x: number;
  y: number;
  born: number;
}

/** A bucket's splash growing out from where it was taken. */
export interface Splash {
  by: Painter;
  side: Side;
  x: number;
  y: number;
  radius: number;
  from: number;
}

/** Something to draw for a moment: a blob landing, a hit, a splash. */
export interface Burst {
  x: number;
  y: number;
  radius: number;
  side: Side;
  at: number;
  kind: 'blob' | 'hit' | 'splash';
}

export type HitHow = 'blob' | 'bucket';

/** Where a blob ended in a step: a splat to paint, and maybe a rival to send home. */
interface Landing {
  x: number;
  y: number;
  radius: number;
  side: Side;
  by: Painter;
  kind: 'blob' | 'hit';
  victim?: Painter;
}

export interface RuleEvents {
  fire(p: Painter): void;
  /** Blobs in the blaster changed. */
  ammo(p: Painter): void;
  /** A rival's paint caught them: they are splatted, then flung home. */
  hit(victim: Painter, by: Painter | null, how: HitHow): void;
  /** The flight home has started. */
  fly(p: Painter): void;
  /** Home, with a full blaster and a moment's safety. */
  land(p: Painter): void;
  /** A blob hit them while safe: it splatted, and they stay. */
  shielded(p: Painter): void;
  bucketShown(bucket: Bucket): void;
  bucketTaken(p: Painter, bucket: Bucket): void;
}

const NO_EVENTS: RuleEvents = { fire() {}, ammo() {}, hit() {}, fly() {}, land() {}, shielded() {}, bucketShown() {}, bucketTaken() {} };

/** How long a burst stays in `bursts` for drawing. */
const BURST_MS = 700;

export class World {
  readonly arena: Arena;
  readonly floor: Floor;
  readonly painters: Painter[] = [];
  blobs: Blob[] = [];
  splashes: Splash[] = [];
  bursts: Burst[] = [];
  bucket: Bucket | null = null;
  nextBucketAt: number;
  /** Nothing moves, paints or hits: the round is over. */
  frozen = false;
  /** A bucket splash's full radius on this floor. */
  readonly bucketRadius: number;
  private readonly random: Random;
  private readonly events: RuleEvents;

  constructor(arena: Arena, random: Random, events: RuleEvents = NO_EVENTS, now = 0) {
    this.arena = arena;
    this.floor = new Floor(arena);
    this.random = random;
    this.events = events;
    this.bucketRadius = Math.sqrt((BUCKET_SHARE * this.floor.open) / Math.PI);
    this.nextBucketAt = now + BUCKET_FIRST_MS;
  }

  add(id: string, seat: number, side: Side, home: Vec2): Painter {
    const p: Painter = {
      id,
      seat,
      side,
      x: home.x,
      y: home.y,
      home: { x: home.x, y: home.y },
      stickX: 0,
      stickY: 0,
      // Face the other side's base.
      dirX: side === 1 ? 1 : -1,
      dirY: 0,
      pace: 0,
      ammo: AMMO,
      reloadAt: 0,
      lastShotAt: -1e9,
      phase: 'play',
      downAt: -1e9,
      fromX: home.x,
      fromY: home.y,
      hitBy: null,
      safeUntil: 0,
      asleep: false,
      splats: 0,
      painted: 0,
    };
    this.painters.push(p);
    return p;
  }

  get(id: string): Painter | undefined {
    return this.painters.find((p) => p.id === id);
  }

  /** A painter leaves for good: gone at once, with their blobs and splashes. Their paint stays: it is the side's. */
  remove(id: string): void {
    const i = this.painters.findIndex((p) => p.id === id);
    if (i < 0) return;
    const [p] = this.painters.splice(i, 1);
    this.blobs = this.blobs.filter((b) => b.owner !== p);
    this.splashes = this.splashes.filter((s) => s.by !== p);
  }

  /** Awake painters on each side, the live count: a side whose player has gone to sleep is that much smaller. */
  sizes(): Record<Side, number> {
    const counts: Record<Side, number> = { 1: 0, 2: 0 };
    for (const p of this.painters) if (!p.asleep) counts[p.side] += 1;
    return counts;
  }

  boost(side: Side): number {
    return boostFor(side, this.sizes());
  }

  /** A side's brush radius: wider for the smaller side. */
  brush(side: Side): number {
    return BRUSH * this.boost(side);
  }

  /** How much bigger a side's splats are in radius: their area grows with the boost. */
  splatScale(side: Side): number {
    return Math.sqrt(this.boost(side));
  }

  /** A side's walking speed: faster for the smaller side. */
  speed(side: Side): number {
    return SPEED * this.boost(side) ** SPEED_POW;
  }

  /** Splatted or flying home: off the floor, painting nothing, hit by nothing. */
  down(p: Painter): boolean {
    return p.phase !== 'play';
  }

  safe(p: Painter, now: number): boolean {
    return p.phase === 'play' && now < p.safeUntil;
  }

  steer(p: Painter, x: number, y: number): void {
    const len = Math.hypot(x, y);
    const k = len > 1 ? 1 / len : 1;
    p.stickX = x * k;
    p.stickY = y * k;
  }

  /** Fires a blob the way they face. False when down, empty, too soon, or the round is over. */
  fire(p: Painter, now: number): boolean {
    if (this.frozen || this.down(p) || p.ammo < 1 || now - p.lastShotAt < FIRE_GAP_MS) return false;
    const len = Math.hypot(p.stickX, p.stickY);
    if (len > 0.2) {
      p.dirX = p.stickX / len;
      p.dirY = p.stickY / len;
    }
    // It leaves from the nozzle, or from the body if the nozzle is in a block.
    const muzzle = { x: p.x + p.dirX * BODY, y: p.y + p.dirY * BODY };
    const from = this.solidAt(muzzle.x, muzzle.y) ? { x: p.x, y: p.y } : muzzle;
    this.blobs.push({
      owner: p,
      side: p.side,
      x: from.x,
      y: from.y,
      vx: p.dirX * BLOB_SPEED,
      vy: p.dirY * BLOB_SPEED,
      left: BLOB_RANGE,
      splat: SPLAT * this.splatScale(p.side),
    });
    p.ammo -= 1;
    p.reloadAt = now + RELOAD_DELAY_MS;
    p.lastShotAt = now;
    // Firing ends the safety at base: nobody shoots from behind a bubble.
    p.safeUntil = 0;
    this.events.fire(p);
    this.events.ammo(p);
    return true;
  }

  /** The round is over: everything stops where it is, and blobs in the air are gone. */
  freeze(): void {
    this.frozen = true;
    this.blobs = [];
    this.splashes = [];
    for (const p of this.painters) p.pace = 0;
  }

  /** One fixed step. `now` is the game clock after it. */
  step(dt: number, now: number): void {
    this.bursts = this.bursts.filter((b) => now - b.at < BURST_MS);
    if (this.frozen) return;
    this.recover(now);
    this.refill(now);
    this.move(dt);
    this.bump();
    this.paint();
    this.flyBlobs(dt, now);
    this.grow(now);
    this.buckets(now);
  }

  /** Splatted painters take off, and flying ones land at home. */
  private recover(now: number): void {
    for (const p of this.painters) {
      if (p.phase === 'splat' && now >= p.downAt + SPLAT_MS) {
        p.phase = 'fly';
        this.events.fly(p);
      }
      if (p.phase === 'fly' && now >= p.downAt + SPLAT_MS + FLY_MS) {
        p.phase = 'play';
        p.x = p.home.x;
        p.y = p.home.y;
        p.dirX = p.side === 1 ? 1 : -1;
        p.dirY = 0;
        p.ammo = AMMO;
        p.safeUntil = now + SAFE_MS;
        this.events.land(p);
        this.events.ammo(p);
      }
    }
  }

  private refill(now: number): void {
    for (const p of this.painters) {
      if (this.down(p)) continue;
      let back = false;
      while (p.ammo < AMMO && now >= p.reloadAt) {
        p.ammo += 1;
        p.reloadAt += REFILL_MS;
        back = true;
      }
      if (back) this.events.ammo(p);
    }
  }

  private move(dt: number): void {
    const speed: Record<Side, number> = { 1: this.speed(1), 2: this.speed(2) };
    for (const p of this.painters) {
      if (this.down(p)) {
        p.pace = 0;
        continue;
      }
      const len = Math.hypot(p.stickX, p.stickY);
      if (len > 0.2) {
        p.dirX = p.stickX / len;
        p.dirY = p.stickY / len;
      }
      p.pace = Math.min(1, len);
      p.x += p.stickX * speed[p.side] * dt;
      p.y += p.stickY * speed[p.side] * dt;
    }
  }

  /** Painters push each other apart, then out of blocks and back inside the floor. */
  private bump(): void {
    // Every push is worked out from where everyone was, then applied together,
    // so the order painters are listed in never decides anything.
    const list = this.painters.filter((p) => !this.down(p));
    const moves = list.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= BODY * 2) continue;
        if (d < 1e-6) {
          // Exactly on top of each other: part them up and down.
          dx = 0;
          dy = 1;
          d = 1;
        }
        const push = (BODY * 2 - Math.min(d, BODY * 2)) / 2;
        moves[i]!.x -= (dx / d) * push;
        moves[i]!.y -= (dy / d) * push;
        moves[j]!.x += (dx / d) * push;
        moves[j]!.y += (dy / d) * push;
      }
    }
    list.forEach((p, i) => {
      p.x += moves[i]!.x;
      p.y += moves[i]!.y;
      this.keepIn(p);
    });
  }

  /** Pushes a body out of the blocks and keeps it on the floor. */
  keepIn(p: Painter): void {
    const { cols, rows, walls, posts } = this.arena;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      const body = { x: p.x, y: p.y, r: BODY };
      for (const w of walls) {
        const hit = circleRectHit(body, w);
        if (!hit) continue;
        pushOut(p, hit);
        body.x = p.x;
        body.y = p.y;
        moved = true;
      }
      for (const post of posts) {
        const hit = circleCircleHit(body, post);
        if (!hit) continue;
        pushOut(p, hit);
        body.x = p.x;
        body.y = p.y;
        moved = true;
      }
      p.x = clamp(p.x, BODY, cols - BODY);
      p.y = clamp(p.y, BODY, rows - BODY);
      if (!moved) break;
    }
  }

  /**
   * Every painter on the floor paints under their brush. A cell under two rival
   * brushes goes to the nearer painter (a dead heat leaves it as it is), so the
   * order painters are listed in never decides anything.
   */
  private paint(): void {
    const active = this.painters.filter((p) => !this.down(p));
    const reach: Record<Side, number> = { 1: this.brush(1) ** 2, 2: this.brush(2) ** 2 };
    for (const p of active) {
      this.floor.disc(p.x, p.y, Math.sqrt(reach[p.side]), (c, r) => {
        const cx = c + 0.5;
        const cy = r + 0.5;
        const mine = (cx - p.x) ** 2 + (cy - p.y) ** 2;
        for (const q of active) {
          if (q.side === p.side) continue;
          const theirs = (cx - q.x) ** 2 + (cy - q.y) ** 2;
          if (theirs <= reach[q.side] && theirs <= mine) return;
        }
        if (this.floor.set(c, r, p.side)) p.painted += 1;
      });
    }
  }

  /** A disc of a side's paint, credited to `by`. Returns the cells it turned. */
  splatAt(x: number, y: number, radius: number, side: Side, by: Painter | null): number {
    let turned = 0;
    this.floor.disc(x, y, radius, (c, r) => {
      if (this.floor.set(c, r, side)) turned += 1;
    });
    if (by) by.painted += turned;
    return turned;
  }

  /** True if a point is inside a block or off the floor. */
  solidAt(x: number, y: number): boolean {
    const { cols, rows, walls, posts } = this.arena;
    if (x < 0 || y < 0 || x > cols || y > rows) return true;
    for (const w of walls) if (x > w.x && x < w.x + w.w && y > w.y && y < w.y + w.h) return true;
    for (const p of posts) if ((x - p.x) ** 2 + (y - p.y) ** 2 < p.r * p.r) return true;
    return false;
  }

  private flyBlobs(dt: number, now: number): void {
    const kept: Blob[] = [];
    const landings: Landing[] = [];
    for (const b of this.blobs) {
      const step = Math.min(b.left, BLOB_SPEED * dt);
      const from = { x: b.x, y: b.y };
      const to = { x: b.x + (b.vx / BLOB_SPEED) * step, y: b.y + (b.vy / BLOB_SPEED) * step };
      b.left -= step;

      // A rival in the way: the nearest one along the path takes it.
      let victim: Painter | null = null;
      let best = Infinity;
      for (const q of this.painters) {
        if (q.side === b.side || this.down(q)) continue;
        if (distanceToSegment(q, from, to) > BODY + BLOB_RADIUS) continue;
        const along = (q.x - from.x) ** 2 + (q.y - from.y) ** 2;
        if (along < best) {
          best = along;
          victim = q;
        }
      }
      if (victim) {
        if (this.safe(victim, now)) {
          landings.push({ x: victim.x, y: victim.y, radius: b.splat, side: b.side, by: b.owner, kind: 'blob' });
          this.events.shielded(victim);
        } else {
          landings.push({ x: victim.x, y: victim.y, radius: HIT_SPLAT * this.splatScale(b.side), side: b.side, by: b.owner, kind: 'hit', victim });
        }
        continue;
      }
      // A block or the edge: it splats just short of it.
      if (this.solidAt(to.x, to.y)) {
        landings.push({ x: from.x, y: from.y, radius: b.splat, side: b.side, by: b.owner, kind: 'blob' });
        continue;
      }
      b.x = to.x;
      b.y = to.y;
      if (b.left <= 1e-9) {
        landings.push({ x: b.x, y: b.y, radius: b.splat, side: b.side, by: b.owner, kind: 'blob' });
        continue;
      }
      kept.push(b);
    }
    this.blobs = kept;
    if (landings.length === 0) return;

    // Hits first, all at once: two rivals who hit each other in the same step both go home.
    for (const l of landings) if (l.victim) this.sendHome(l.victim, l.by, 'blob', now);
    // Then the paint. A cell under two rival splats goes to the nearer centre (a
    // dead heat leaves it), so neither side wins a tie by being listed first.
    for (const l of landings) {
      let turned = 0;
      this.floor.disc(l.x, l.y, l.radius, (c, r) => {
        const cx = c + 0.5;
        const cy = r + 0.5;
        const mine = (cx - l.x) ** 2 + (cy - l.y) ** 2;
        for (const o of landings) {
          if (o.side === l.side) continue;
          const theirs = (cx - o.x) ** 2 + (cy - o.y) ** 2;
          if (theirs <= o.radius * o.radius && theirs <= mine) return;
        }
        if (this.floor.set(c, r, l.side)) turned += 1;
      });
      l.by.painted += turned;
      this.bursts.push({ x: l.x, y: l.y, radius: l.radius, side: l.side, at: now, kind: l.kind });
    }
  }

  /** Caught by a rival's paint: splatted where they stand, then flung home. */
  sendHome(victim: Painter, by: Painter | null, how: HitHow, now: number): void {
    if (this.down(victim)) return;
    victim.phase = 'splat';
    victim.downAt = now;
    victim.fromX = victim.x;
    victim.fromY = victim.y;
    victim.hitBy = by?.id ?? null;
    victim.safeUntil = 0;
    victim.pace = 0;
    if (by) by.splats += 1;
    this.events.hit(victim, by, how);
  }

  private grow(now: number): void {
    for (const s of this.splashes) {
      const k = Math.min(1, (now - s.from) / SPLASH_GROW_MS);
      // Out fast, then settling.
      const radius = s.radius * (1 - (1 - k) * (1 - k));
      this.splatAt(s.x, s.y, radius, s.side, s.by);
      for (const q of this.painters) {
        if (q.side === s.side || this.down(q) || this.safe(q, now)) continue;
        if ((q.x - s.x) ** 2 + (q.y - s.y) ** 2 <= radius * radius) this.sendHome(q, s.by, 'bucket', now);
      }
    }
    this.splashes = this.splashes.filter((s) => now - s.from < SPLASH_GROW_MS);
  }

  private buckets(now: number): void {
    const bucket = this.bucket;
    if (bucket) {
      // Whoever is nearest takes it, if two arrive in the same step.
      let taker: Painter | null = null;
      let best = (BODY + BUCKET_REACH) ** 2;
      for (const p of this.painters) {
        if (this.down(p)) continue;
        const d = (p.x - bucket.x) ** 2 + (p.y - bucket.y) ** 2;
        if (d < best) {
          best = d;
          taker = p;
        } else if (d === best && taker && taker.side !== p.side) {
          // Rivals dead level: nobody this step.
          taker = null;
        }
      }
      if (taker) {
        this.bucket = null;
        this.nextBucketAt = now + this.random.int(BUCKET_GAP_MS[0], BUCKET_GAP_MS[1]);
        this.splashes.push({ by: taker, side: taker.side, x: bucket.x, y: bucket.y, radius: this.bucketRadius, from: now });
        this.bursts.push({ x: bucket.x, y: bucket.y, radius: this.bucketRadius, side: taker.side, at: now, kind: 'splash' });
        this.events.bucketTaken(taker, bucket);
      } else if (now - bucket.born >= BUCKET_LIFE_MS) {
        this.bucket = null;
        this.nextBucketAt = now + this.random.int(BUCKET_GAP_MS[0], BUCKET_GAP_MS[1]);
      }
      return;
    }
    if (now < this.nextBucketAt) return;
    const spot = this.bucketSpot();
    this.bucket = { x: spot.x, y: spot.y, born: now };
    this.events.bucketShown(this.bucket);
  }

  /** A spot on the middle line, clear of the blocks and as far from everyone as it can find. */
  bucketSpot(): Vec2 {
    const { cols, rows } = this.arena;
    const margin = 3;
    const x = cols / 2;
    let best: Vec2 | null = null;
    let bestGap = -1;
    for (let i = 0; i < 40; i++) {
      const y = this.random.float(margin, rows - margin);
      if (this.blockedNear(x, y, BODY + 0.5)) continue;
      let gap = Infinity;
      for (const p of this.painters) gap = Math.min(gap, Math.hypot(p.x - x, p.y - y));
      if (gap >= BUCKET_CLEARANCE) return { x, y };
      if (gap > bestGap) {
        bestGap = gap;
        best = { x, y };
      }
    }
    return best ?? { x, y: rows / 2 };
  }

  /** True if a circle there would touch a block. */
  blockedNear(x: number, y: number, r: number): boolean {
    const body = { x, y, r };
    return this.arena.walls.some((w) => circleRectHit(body, w) !== null) || this.arena.posts.some((p) => circleCircleHit(body, p) !== null);
  }
}

// ---------------------------------------------------------------------------
// Rounds and the game
// ---------------------------------------------------------------------------

/** The side with more floor, or 0 for a draw. */
export function roundWinner(counts: ArrayLike<number>): Side | 0 {
  const a = counts[1]!;
  const b = counts[2]!;
  return a > b ? 1 : b > a ? 2 : 0;
}

/**
 * The game's winner: more round wins, then more floor over all rounds (shares
 * added up), or 0 for a shared win.
 */
export function gameWinner(wins: Record<Side, number>, floor: Record<Side, number>): Side | 0 {
  if (wins[1] !== wins[2]) return wins[1] > wins[2] ? 1 : 2;
  if (Math.abs(floor[1] - floor[2]) > 1e-9) return floor[1] > floor[2] ? 1 : 2;
  return 0;
}

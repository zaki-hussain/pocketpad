// Inside the kit: the step and the collision code behind world.ts and
// bodies.ts. Not exported from index.ts; games use the functions in world.ts.
//
// Collision is axis by axis against a tile grid, in slices no longer than half
// the smallest box, so nothing tunnels. A body only collides with cells it is
// moving into, never with cells it already overlaps, and its box is shrunk by
// EPS across the direction of travel, so sliding along a floor or wall made of
// many tiles never catches on their seams.

import { angleDelta, approach, clamp } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Body, ContactMode, Dir, Side, Touch } from './bodies.ts';
import { tuned } from './bodies.ts';
import type { Link } from './links.ts';
import type { Platform } from './platforms.ts';
import type { TileKind, TileType } from './tiles.ts';
import type { Cell, World, WorldEvent } from './world.ts';

export const EPS = 1e-4;
/** A step longer than this is split, so the result depends only on the steps asked for. */
export const MAX_SUBSTEP_MS = 17;
/** Landing slower than this never bounces. */
const BOUNCE_MIN = 140;
/** Landing slower than this is settling (a body placed on the floor), not a landing: no event, no squash. */
export const LAND_MIN = 100;
/** airMs after a jump or launch: coyote time is used up. */
export const AIR_LONG = 1e6;
/** How fast the avatar turns to a new gravity, per second. */
const TURN_RATE = 16;

const EDGE_SOLID: TileType = { name: 'invisible', kind: 'solid', look: 'none' };
const EDGE_OPEN: TileType = { name: 'empty', kind: 'empty', look: 'none' };

export type Ax = 0 | 1;

export function gAxis(dir: Dir): Ax {
  return dir === 'down' || dir === 'up' ? 1 : 0;
}
export function gSign(dir: Dir): 1 | -1 {
  return dir === 'down' || dir === 'right' ? 1 : -1;
}
export function gravityAngle(dir: Dir): number {
  return dir === 'down' ? 0 : dir === 'up' ? Math.PI : dir === 'left' ? Math.PI / 2 : -Math.PI / 2;
}
export function opposite(dir: Dir): Dir {
  return dir === 'down' ? 'up' : dir === 'up' ? 'down' : dir === 'left' ? 'right' : 'left';
}

function posOf(b: { x: number; y: number }, ax: Ax): number {
  return ax === 0 ? b.x : b.y;
}
function setPos(b: { x: number; y: number }, ax: Ax, v: number): void {
  if (ax === 0) b.x = v;
  else b.y = v;
}
function halfOf(b: Body, ax: Ax): number {
  return (ax === 0 ? b.w : b.h) / 2;
}
function velOf(b: Body, ax: Ax): number {
  return ax === 0 ? b.vx : b.vy;
}
function setVel(b: Body, ax: Ax, v: number): void {
  if (ax === 0) b.vx = v;
  else b.vy = v;
}
function sideOf(ax: Ax, dir: number): Side {
  return ax === 0 ? (dir > 0 ? 'right' : 'left') : dir > 0 ? 'bottom' : 'top';
}

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------

/** The tile type at a cell, past the grid's edge included. */
export function tileTypeAt(world: World, col: number, row: number): TileType {
  const { level } = world;
  if (col < 0 || row < 0 || col >= level.cols || row >= level.rows) {
    const e = level.edges;
    const solid = (col < 0 && e.left === 'solid') || (col >= level.cols && e.right === 'solid') || (row < 0 && e.top === 'solid') || (row >= level.rows && e.bottom === 'solid');
    if (solid) return world.tiles.types[world.tiles.byName.invisible ?? -1] ?? EDGE_SOLID;
    return world.tiles.types[world.tiles.byName.empty ?? -1] ?? EDGE_OPEN;
  }
  return world.tiles.types[world.state.cells[row * level.cols + col]!] ?? EDGE_OPEN;
}

/** How a cell collides for one body: the solidFor hook, else the tile's own kind. */
export function kindFor(world: World, body: Body, col: number, row: number): TileKind {
  const tile = tileTypeAt(world, col, row);
  const hook = world.hooks.solidFor;
  if (hook) {
    const k = hook(body, tile, col, row);
    if (k !== undefined) return k;
  }
  return tile.kind;
}

/** Cells a rectangle covers (shrunk by EPS, so touching is not overlapping). */
function cellRange(world: World, r: Rect): { c0: number; c1: number; r0: number; r1: number } {
  const t = world.level.tile;
  return {
    c0: Math.floor((r.x + EPS) / t),
    c1: Math.floor((r.x + r.w - EPS) / t),
    r0: Math.floor((r.y + EPS) / t),
    r1: Math.floor((r.y + r.h - EPS) / t),
  };
}

function boxOf(b: Body): Rect {
  return { x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h };
}

function rectsOverlap(a: Rect, b: Rect, margin = 0): boolean {
  return a.x < b.x + b.w + margin && a.x + a.w > b.x - margin && a.y < b.y + b.h + margin && a.y + a.h > b.y - margin;
}

/** Something solid for this body overlaps the rectangle: a tile by solidFor, or a solid platform. */
export function solidAt(world: World, body: Body, r: Rect): boolean {
  const { c0, c1, r0, r1 } = cellRange(world, r);
  for (let row = r0; row <= r1; row += 1) {
    for (let col = c0; col <= c1; col += 1) if (kindFor(world, body, col, row) === 'solid') return true;
  }
  const shrunk = { x: r.x + EPS, y: r.y + EPS, w: r.w - 2 * EPS, h: r.h - 2 * EPS };
  for (const p of world.state.platforms) if (p.kind === 'solid' && rectsOverlap(shrunk, p)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Sweeping
// ---------------------------------------------------------------------------

interface Block {
  /** How far the body may go, same sign as the request (or 0). */
  allowed: number;
  what: 'tile' | 'platform' | 'body';
  id: string | null;
  cells: Cell[];
}

/**
 * The nearest thing that stops a move of `s` along `ax` from the body's
 * position, or null. Only faces at or ahead of the leading edge count.
 */
function findBlock(world: World, body: Body, ax: Ax, s: number): Block | null {
  const t = world.level.tile;
  const qa: Ax = ax === 0 ? 1 : 0;
  const p = posOf(body, ax);
  const q = posOf(body, qa);
  const hp = halfOf(body, ax);
  const hq = halfOf(body, qa);
  const dir = s > 0 ? 1 : -1;
  const lead = p + dir * hp;
  const target = lead + s;
  const q0 = Math.floor((q - hq + EPS) / t);
  const q1 = Math.floor((q + hq - EPS) / t);
  const gax = gAxis(body.gravity);
  const oneway = ax === gax && dir === gSign(body.gravity) && !body.drop;
  let best: Block | null = null;

  const blocks = (col: number, row: number): boolean => {
    const k = kindFor(world, body, col, row);
    return k === 'solid' || (k === 'oneway' && oneway);
  };
  if (dir > 0) {
    for (let c = Math.ceil((lead - EPS) / t); c * t < target; c += 1) {
      const cells: Cell[] = [];
      for (let r = q0; r <= q1; r += 1) {
        const col = ax === 0 ? c : r;
        const row = ax === 0 ? r : c;
        if (blocks(col, row)) cells.push({ col, row });
      }
      if (cells.length > 0) {
        best = { allowed: Math.max(0, c * t - lead), what: 'tile', id: null, cells };
        break;
      }
    }
  } else {
    for (let c = Math.floor((lead + EPS) / t) - 1; (c + 1) * t > target; c -= 1) {
      const cells: Cell[] = [];
      for (let r = q0; r <= q1; r += 1) {
        const col = ax === 0 ? c : r;
        const row = ax === 0 ? r : c;
        if (blocks(col, row)) cells.push({ col, row });
      }
      if (cells.length > 0) {
        best = { allowed: Math.min(0, (c + 1) * t - lead), what: 'tile', id: null, cells };
        break;
      }
    }
  }

  // Platforms: their near face, if it lies between the leading edge and the target.
  for (const pl of world.state.platforms) {
    if (pl.kind === 'none') continue;
    if (pl.kind === 'oneway' && !oneway) continue;
    if (!platformAcross(pl, qa, q, hq)) continue;
    const near = dir > 0 ? posOf(pl, ax) : posOf(pl, ax) + (ax === 0 ? pl.w : pl.h);
    const ahead = dir > 0 ? near >= lead - EPS && near < target : near <= lead + EPS && near > target;
    if (!ahead) continue;
    const allowed = dir > 0 ? Math.max(0, near - lead) : Math.min(0, near - lead);
    if (!best || Math.abs(allowed) < Math.abs(best.allowed)) best = { allowed, what: 'platform', id: pl.id, cells: [] };
  }

  // Bodies: solid ones from every side, `stand` ones only to land on.
  for (const o of world.state.bodies) {
    if (o === body || o.id === body.id || !o.active) continue;
    const oq = posOf(o, qa);
    const ohq = halfOf(o, qa);
    if (!(oq - ohq < q + hq - EPS && oq + ohq > q - hq + EPS)) continue;
    const near = posOf(o, ax) - dir * halfOf(o, ax);
    const ahead = dir > 0 ? near >= lead - EPS && near < target : near <= lead + EPS && near > target;
    if (!ahead) continue;
    const mode = contactMode(world, body, o);
    if (mode === 'none' || mode === 'soft' || (mode === 'stand' && !oneway)) continue;
    const allowed = dir > 0 ? Math.max(0, near - lead) : Math.min(0, near - lead);
    if (!best || Math.abs(allowed) < Math.abs(best.allowed)) best = { allowed, what: 'body', id: o.id, cells: [] };
  }
  return best;
}

/** May `pusher` shove `o` along this axis? Only across o's own gravity: boxes slide, they are not lifted. */
function canShove(world: World, pusher: Body, o: Body, ax: Ax): boolean {
  if (!o.pushable || o.pinned || !o.active || o.attachedTo !== null) return false;
  if (ax === gAxis(o.gravity)) return false;
  return world.hooks.canPush?.(pusher, o) ?? true;
}

/** Riders on a body that moved: carried along with it (and their riders), stopping at walls. */
function carryRiders(world: World, body: Body, ax: Ax, delta: number, depth = 0): void {
  if (delta === 0 || depth > 8) return;
  for (const r of world.state.bodies) {
    if (r === body || !r.active || r.attachedTo !== null || r.support !== 'body' || r.supportId !== body.id) continue;
    const moved = sweep(world, r, ax, delta).moved;
    carryRiders(world, r, ax, moved, depth + 1);
  }
}

/**
 * How two bodies meet: the `contact` hook, else solid where a box is
 * involved, else the world's `bodyContact`.
 */
export function contactMode(world: World, a: Body, b: Body): ContactMode {
  const hooked = world.hooks.contact?.(a, b);
  if (hooked !== undefined) return hooked;
  if (a.kind === 'box' || b.kind === 'box') return 'solid';
  return world.state.tuning.bodyContact;
}

function platformAcross(pl: Platform, qa: Ax, q: number, hq: number): boolean {
  const start = posOf(pl, qa);
  const size = qa === 0 ? pl.w : pl.h;
  return start < q + hq - EPS && start + size > q - hq + EPS;
}

interface SweepOptions {
  /** Try slipping past a ceiling's corner (moving against gravity). */
  slip?: number;
  /** Try stepping up onto a ledge this high (moving along the run axis). */
  stepUp?: number;
  /**
   * Push pushable bodies in the way: at most this fast (units/s, scaled by
   * the mass ratio) over `dt` seconds; Infinity pushes as far as asked (movers).
   */
  push?: number;
  dt?: number;
  /** How deep a chain of pushes this is. */
  depth?: number;
}

interface SweepResult {
  moved: number;
  block: Block | null;
  /** A body it pushed (and is now against): how far that body went, and the push's top speed. */
  pushed: { id: string; got: number; speed: number } | null;
}

/** Moves a body along one axis, slice by slice; returns how far it went and what stopped it. */
export function sweep(world: World, body: Body, ax: Ax, delta: number, options: SweepOptions = {}): SweepResult {
  const t = world.level.tile;
  const maxSlice = Math.max(1, Math.min(body.w, body.h, t) / 2 - 0.5);
  let moved = 0;
  let rest = delta;
  let slipped = false;
  let stepped = false;
  let guard = 0;
  while (Math.abs(rest) > 1e-9 && guard < 100000) {
    guard += 1;
    const s = rest > 0 ? Math.min(rest, maxSlice) : Math.max(rest, -maxSlice);
    const block = findBlock(world, body, ax, s);
    if (block) {
      if (block.what === 'tile' && !slipped && options.slip && trySlip(world, body, ax, block, options.slip)) {
        slipped = true;
        continue;
      }
      if (block.what === 'tile' && !stepped && options.stepUp && tryStepUp(world, body, ax, s, block, options.stepUp)) {
        stepped = true;
        continue;
      }
      setPos(body, ax, posOf(body, ax) + block.allowed);
      moved += block.allowed;
      rest -= block.allowed;
      const o = block.what === 'body' && options.push !== undefined && options.push > 0 && (options.depth ?? 0) < 8 ? world.state.bodies.find((b) => b.id === block.id) : undefined;
      if (o && canShove(world, body, o, ax)) {
        const dir = rest > 0 ? 1 : -1;
        const speed = options.push === Infinity ? Infinity : options.push! * Math.min(1, body.mass / Math.max(1e-6, o.mass));
        const want = Math.min(Math.abs(rest), speed === Infinity ? Infinity : speed * (options.dt ?? 0));
        let got = 0;
        if (want > 0) {
          const chain = speed === Infinity ? Infinity : want / Math.max(1e-9, options.dt ?? 0);
          got = Math.abs(sweep(world, o, ax, dir * want, { push: chain, dt: options.dt ?? 0, depth: (options.depth ?? 0) + 1 }).moved);
          carryRiders(world, o, ax, dir * got);
          setPos(body, ax, posOf(body, ax) + dir * got);
          moved += dir * got;
        }
        return { moved, block, pushed: { id: o.id, got, speed } };
      }
      return { moved, block, pushed: null };
    }
    setPos(body, ax, posOf(body, ax) + s);
    moved += s;
    rest -= s;
  }
  return { moved, block: null, pushed: null };
}

/** A head that clips a ceiling's corner by a little slides past it. */
function trySlip(world: World, body: Body, ax: Ax, block: Block, slip: number): boolean {
  const t = world.level.tile;
  const qa: Ax = ax === 0 ? 1 : 0;
  const q = posOf(body, qa);
  const hq = halfOf(body, qa);
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of block.cells) {
    const start = (qa === 0 ? c.col : c.row) * t;
    lo = Math.min(lo, start);
    hi = Math.max(hi, start + t);
  }
  let shift = 0;
  if (hi - (q - hq) <= slip && lo <= q - hq) shift = hi - (q - hq) + EPS * 2;
  else if (q + hq - lo <= slip && hi >= q + hq) shift = -(q + hq - lo) - EPS * 2;
  if (shift === 0) return false;
  const r = boxOf(body);
  if (qa === 0) r.x += shift;
  else r.y += shift;
  if (solidAt(world, body, r)) return false;
  setPos(body, qa, q + shift);
  return true;
}

/** Walking or falling into a low ledge puts the body on top of it. */
function tryStepUp(world: World, body: Body, ax: Ax, s: number, block: Block, stepUp: number): boolean {
  const t = world.level.tile;
  const gax = gAxis(body.gravity);
  if (ax === gax) return false;
  const gs = gSign(body.gravity);
  const q = posOf(body, gax);
  const hq = halfOf(body, gax);
  const feet = q + gs * hq;
  let face = gs > 0 ? Infinity : -Infinity;
  for (const c of block.cells) {
    const start = (gax === 0 ? c.col : c.row) * t;
    face = gs > 0 ? Math.min(face, start) : Math.max(face, start + t);
  }
  const need = gs * (feet - face);
  if (!(need > 0 && need <= stepUp)) return false;
  const lift = -gs * (need + EPS * 2);
  const r = boxOf(body);
  if (gax === 0) r.x += lift;
  else r.y += lift;
  if (solidAt(world, body, r)) return false;
  if (ax === 0) r.x += s;
  else r.y += s;
  if (solidAt(world, body, r)) return false;
  setPos(body, gax, q + lift);
  return true;
}

/** Moves a body by (dx, dy) with collisions, x then y; no events. */
export function moveWithCollision(world: World, body: Body, dx: number, dy: number): { x: number; y: number } {
  const x = dx !== 0 ? sweep(world, body, 0, dx).moved : 0;
  const y = dy !== 0 ? sweep(world, body, 1, dy).moved : 0;
  return { x, y };
}

/**
 * Moves a body out of anything solid it is inside, the shortest way (against
 * its gravity on a tie), up to two tiles. Returns true if it was inside.
 */
export function unstick(world: World, body: Body): boolean {
  const box = boxOf(body);
  if (!solidAt(world, body, box)) return false;
  const t = world.level.tile;
  const gax = gAxis(body.gravity);
  const gs = gSign(body.gravity);
  const tries: { ax: Ax; dir: number }[] = [
    { ax: gax, dir: -gs },
    { ax: (1 - gax) as Ax, dir: -1 },
    { ax: (1 - gax) as Ax, dir: 1 },
    { ax: gax, dir: gs },
  ];
  let best: { ax: Ax; d: number } | null = null;
  for (const { ax, dir } of tries) {
    const half = halfOf(body, ax);
    const p = posOf(body, ax);
    // Candidate positions: the body's trailing edge on each cell boundary in that direction, then a little further.
    for (let k = 0; k <= 2 * 2; k += 1) {
      const edge = dir > 0 ? Math.ceil((p - half) / t + EPS) * t + k * t : Math.floor((p + half) / t - EPS) * t - k * t;
      let d = dir > 0 ? edge - (p - half) : edge - (p + half);
      if (dir * d < 0) continue;
      d += dir * EPS * 2;
      if (Math.abs(d) > 2 * t) break;
      if (best && Math.abs(d) >= Math.abs(best.d)) break;
      const r = { ...box };
      if (ax === 0) r.x += d;
      else r.y += d;
      if (!solidAt(world, body, r)) {
        best = { ax, d };
        break;
      }
    }
  }
  if (best) setPos(body, best.ax, posOf(body, best.ax) + best.d);
  return true;
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

/** One substep of the world. */
export function substep(world: World, dtMs: number, events: WorldEvent[]): void {
  const state = world.state;
  const dt = dtMs / 1000;
  state.time += dtMs;

  const bodies = state.bodies.filter((b) => b.active);
  for (const b of bodies) {
    if (!b.pinned && unstick(world, b)) events.push({ type: 'stuck', body: b.id });
  }

  movePlatforms(world, dt, dtMs, events);
  riseZones(world, dt);
  tickCrumbles(world, events);

  world.hooks.forces?.(world, dtMs);

  // Lowest first along its own gravity, so stacks settle in one step.
  const order = bodies
    .map((b, i) => ({ b, i, key: gSign(b.gravity) * posOf(b, gAxis(b.gravity)) }))
    .sort((a, b) => b.key - a.key || a.i - b.i)
    .map((e) => e.b);

  const starts = new Map(bodies.map((b) => [b.id, { x: b.x, y: b.y }]));
  for (const b of order) {
    if (b.pinned) {
      b.vx = 0;
      b.vy = 0;
      b.ax = 0;
      b.ay = 0;
      continue;
    }
    const x0 = b.x;
    const y0 = b.y;
    accelerate(world, b, dt, dtMs, events);
    move(world, b, dt, dtMs, events);
    carryRiders(world, b, 0, b.x - x0);
    carryRiders(world, b, 1, b.y - y0);
  }

  solveLinks(world, dt, events, starts);
  world.hooks.constrain?.(world, dtMs);
  separate(world, bodies, dt);
  for (const b of bodies) {
    if (!b.pinned) unstick(world, b);
    b.ax = 0;
    b.ay = 0;
    b.angle += angleDelta(b.angle, gravityAngle(b.gravity)) * (1 - Math.exp(-TURN_RATE * dt));
  }

  sense(world, bodies, events);
}

/** Zone multipliers and flows at a body's centre. */
function zoneEffects(world: World, b: Body): { gravity: number; drag: number; flows: { x: number; y: number; pull: number }[] } {
  let gravity = 1;
  let drag = 0;
  const flows: { x: number; y: number; pull: number }[] = [];
  for (const z of world.state.zones) {
    if (b.x < z.x || b.x >= z.x + z.w || b.y < z.y || b.y >= z.y + z.h) continue;
    gravity *= z.gravity;
    drag += z.drag;
    if (z.pull > 0) flows.push({ x: z.flowX, y: z.flowY, pull: z.pull });
  }
  return { gravity, drag, flows };
}

/** Running, jumping, gravity, forces, zones, drag and caps: the body's new velocity. */
function accelerate(world: World, b: Body, dt: number, dtMs: number, events: WorldEvent[]): void {
  const T = <K extends Parameters<typeof tuned>[2]>(k: K) => tuned(world, b, k);
  const gax = gAxis(b.gravity);
  const gs = gSign(b.gravity);
  const rax: Ax = gax === 0 ? 1 : 0;
  let vg = velOf(b, gax) * gs; // + falls
  let vr = velOf(b, rax);
  const zone = zoneEffects(world, b);
  const gravity = T('gravity') * zone.gravity;

  if (b.jumpBuffer < 0) b.jumpBuffer = T('jumpBufferMs');

  if (b.control === 'run') {
    const ground = b.ground;
    b.lockMs = Math.max(0, b.lockMs - dtMs);
    let move = Number.isFinite(b.move) ? clamp(b.move, -1, 1) : 0;
    const locked = b.lockMs > 0 && b.wallSide !== 0 && move * b.wallSide > 0;
    if (locked) move = 0;
    const runSpeed = T('runSpeed');
    const accel = ground ? T('runAccel') : T('airAccel');
    // Swinging on a link: no air braking, so a swing keeps its speed.
    const decel = ground ? T('runDecel') : b.tethered ? 0 : T('airDecel');
    if (move !== 0) {
      const target = move * runSpeed;
      if (vr * target < 0) vr = approach(vr, target, Math.max(accel, decel) * dt);
      else if (Math.abs(vr) < Math.abs(target)) vr = approach(vr, target, accel * dt);
      else if (ground) vr = approach(vr, target, decel * dt);
      b.facing = move > 0 ? 1 : -1;
    } else if (!locked) {
      vr = approach(vr, 0, decel * dt);
    }

    if (b.jumpBuffer > 0) {
      const coyote = T('coyoteMs');
      if (ground || (b.airMs <= coyote && !b.rising)) {
        const carrier = carrierVelocity(world, b);
        vg = -T('jumpSpeed') + (gax === 0 ? carrier.x : carrier.y) * gs;
        vr += gax === 0 ? carrier.y : carrier.x;
        jumped(world, b, false, events);
      } else if (T('wallJump') && (b.wall !== 0 || (b.wallSide !== 0 && b.wallMs <= coyote))) {
        const side = b.wall !== 0 ? b.wall : b.wallSide;
        vg = -T('wallJumpSpeed');
        vr = -side * T('wallJumpPush');
        b.lockMs = T('wallJumpLockMs');
        b.wallSide = side;
        b.wallMs = AIR_LONG;
        b.facing = side > 0 ? -1 : 1;
        jumped(world, b, true, events);
      }
    }
    b.jumpBuffer = Math.max(0, b.jumpBuffer - dtMs);

    if (b.rising) {
      if (vg >= 0) b.rising = false;
      else if (!b.jumpHeld) {
        vg *= T('jumpCut');
        b.rising = false;
      }
    }
    vg += gravity * (gravity > 0 && vg > 0 && !b.tethered ? T('fallGravity') : 1) * dt;
    if (T('wallJump') && !ground && b.wall !== 0 && move * b.wall > 0) vg = Math.min(vg, T('wallSlide'));
  } else {
    b.jumpBuffer = 0;
    vg += gravity * dt;
  }
  const maxFall = T('maxFall');
  if (maxFall > 0) vg = gravity >= 0 ? Math.min(vg, maxFall) : Math.max(vg, -maxFall);

  let vx = gax === 0 ? vg * gs : vr;
  let vy = gax === 0 ? vr : vg * gs;
  vx += b.ax * dt;
  vy += b.ay * dt;
  for (const f of zone.flows) {
    const len = Math.hypot(f.x, f.y);
    const k = 1 - Math.exp(-f.pull * dt);
    if (len < 1e-9) {
      vx -= vx * k;
      vy -= vy * k;
      continue;
    }
    const ux = f.x / len;
    const uy = f.y / len;
    const along = vx * ux + vy * uy;
    const change = (len - along) * k;
    vx += ux * change;
    vy += uy * change;
  }
  const drag = T('drag') + zone.drag;
  if (drag > 0) {
    const keep = Math.exp(-drag * dt);
    vx *= keep;
    vy *= keep;
  }
  // A rise against the body's own gravity, forces included.
  const maxRise = T('maxRise');
  if (maxRise > 0) {
    if (gax === 0) {
      if (vx * gs < -maxRise) vx = -maxRise * gs;
    } else if (vy * gs < -maxRise) vy = -maxRise * gs;
  }
  const maxSpeed = T('maxSpeed');
  if (maxSpeed > 0) {
    const sp = Math.hypot(vx, vy);
    if (sp > maxSpeed) {
      vx *= maxSpeed / sp;
      vy *= maxSpeed / sp;
    }
  }
  b.vx = vx;
  b.vy = vy;
}

function jumped(world: World, b: Body, wall: boolean, events: WorldEvent[]): void {
  b.jumpBuffer = 0;
  b.rising = true;
  b.ground = false;
  b.airMs = AIR_LONG;
  b.support = null;
  b.supportId = null;
  b.jumpedAt = world.state.time;
  events.push({ type: 'jump', body: b.id, wall });
}

/** The velocity of what the body stands on (a moving platform or body), else zero. */
function carrierVelocity(world: World, b: Body): { x: number; y: number } {
  if (b.support === 'platform') {
    const p = world.state.platforms.find((pl) => pl.id === b.supportId);
    if (p) return { x: p.vx, y: p.vy };
  } else if (b.support === 'body') {
    const o = world.state.bodies.find((ob) => ob.id === b.supportId);
    if (o) return { x: o.vx, y: o.vy };
  }
  return { x: 0, y: 0 };
}

/** Movement against everything, then ground, ceiling, walls and touches. */
function move(world: World, b: Body, dt: number, dtMs: number, events: WorldEvent[]): void {
  const gax = gAxis(b.gravity);
  const gs = gSign(b.gravity);
  const rax: Ax = gax === 0 ? 1 : 0;
  const wasGround = b.ground;
  const T = <K extends Parameters<typeof tuned>[2]>(k: K) => tuned(world, b, k);
  b.ground = false;
  b.ceiling = false;
  b.support = null;
  b.supportId = null;
  b.touches = [];
  const run = b.control === 'run';

  // Along the run axis.
  const vr = velOf(b, rax);
  if (vr !== 0) {
    const vgNow = velOf(b, gax) * gs;
    const stepUp = run && vgNow >= 0 ? T('stepUp') : 0;
    const res = sweep(world, b, rax, vr * dt, { ...(stepUp > 0 ? { stepUp } : {}), push: T('pushSpeed'), dt });
    if (res.block) {
      addTouches(world, b, sideOf(rax, vr), res.block);
      // Pushing: keep going at the push's speed while the pushed body moves.
      if (res.pushed && res.pushed.got > 0) setVel(b, rax, Math.sign(vr) * Math.min(Math.abs(vr), res.pushed.speed));
      else setVel(b, rax, 0);
    }
  }

  // Along gravity.
  const vgw = velOf(b, gax);
  if (vgw !== 0) {
    const rising = vgw * gs < 0;
    const slip = run && rising ? T('cornerSlip') : 0;
    const res = sweep(world, b, gax, vgw * dt, slip > 0 ? { slip } : {});
    if (res.block) {
      const block = res.block;
      const speed = Math.abs(vgw);
      addTouches(world, b, sideOf(gax, vgw), block);
      if (!rising) {
        b.ground = true;
        b.support = block.what;
        b.supportId = block.id;
        b.rising = false;
        let bounced = false;
        const bounce = T('bounce');
        if (!wasGround && speed >= LAND_MIN) {
          events.push({ type: 'land', body: b.id, speed, on: block.what, id: block.id, cells: block.cells });
          b.landedAt = world.state.time;
          b.landSpeed = speed;
          if (bounce > 0 && speed * bounce > BOUNCE_MIN) {
            setVel(b, gax, -gs * speed * bounce);
            b.ground = false;
            bounced = true;
          }
        }
        if (!bounced) setVel(b, gax, 0);
        if (b.ground) startCrumbles(world, block.cells, events);
      } else {
        b.ceiling = true;
        b.rising = false;
        setVel(b, gax, 0);
        events.push({ type: 'bump', body: b.id, speed, cells: block.cells });
      }
    }
  }

  // Walls: probe a hair to each side along the run axis.
  let before = false;
  let after = false;
  for (const dir of [-1, 1]) {
    const block = findBlock(world, b, rax, dir * 1);
    if (block && Math.abs(block.allowed) < 0.5) {
      if (dir < 0) before = true;
      else after = true;
      const side = sideOf(rax, dir);
      if (!b.touches.some((t) => t.side === side)) addTouches(world, b, side, block);
    }
  }
  const pressed = Math.sign(b.move);
  b.wall = pressed < 0 && before ? -1 : pressed > 0 && after ? 1 : b.facing < 0 && before ? -1 : b.facing > 0 && after ? 1 : before ? -1 : after ? 1 : 0;
  if (b.wall !== 0) {
    b.wallMs = 0;
    b.wallSide = b.wall;
  } else {
    b.wallMs = Math.min(AIR_LONG, b.wallMs + dtMs);
  }
  b.airMs = b.ground ? 0 : Math.min(AIR_LONG * 2, b.airMs + dtMs);
}

function addTouches(world: World, b: Body, side: Side, block: Block): void {
  if (block.what === 'tile') {
    for (const c of block.cells) {
      const touch: Touch = { side, what: 'tile', tile: tileTypeAt(world, c.col, c.row).name, col: c.col, row: c.row, id: null };
      b.touches.push(touch);
    }
  } else {
    b.touches.push({ side, what: block.what, tile: '', col: -1, row: -1, id: block.id });
  }
}

/**
 * Bodies that overlap: `solid` pairs are put apart at once (by the shortest
 * way, the lighter moving more), `soft` and `stand` pairs drift apart
 * sideways at `softPush`. A body standing on the other is left alone.
 */
function separate(world: World, bodies: readonly Body[], dt: number): void {
  for (let i = 0; i < bodies.length; i += 1) {
    const a = bodies[i]!;
    for (let j = i + 1; j < bodies.length; j += 1) {
      const b = bodies[j]!;
      const ox = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
      const oy = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
      if (ox <= EPS * 4 || oy <= EPS * 4) continue;
      if ((a.support === 'body' && a.supportId === b.id) || (b.support === 'body' && b.supportId === a.id)) continue;
      const mode = contactMode(world, a, b);
      if (mode === 'none') continue;
      const fixedA = a.pinned || a.attachedTo !== null;
      const fixedB = b.pinned || b.attachedTo !== null;
      if (fixedA && fixedB) continue;
      const share = fixedA ? 0 : fixedB ? 1 : b.mass / Math.max(1e-6, a.mass + b.mass);
      let ax: Ax;
      let amount: number;
      if (mode === 'solid') {
        ax = ox <= oy ? 0 : 1;
        amount = (ax === 0 ? ox : oy) + EPS * 2;
      } else {
        ax = gAxis(a.gravity) === 1 ? 0 : 1;
        amount = Math.min(ax === 0 ? ox : oy, tuned(world, a, 'softPush') * dt * 2);
      }
      const dir = posOf(b, ax) > posOf(a, ax) ? 1 : posOf(b, ax) < posOf(a, ax) ? -1 : 1;
      if (share > 0) sweep(world, a, ax, -dir * amount * share);
      if (share < 1) sweep(world, b, ax, dir * amount * (1 - share));
    }
  }
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** How much a stretchy link damps its bounce, times the root of its stiffness, per step. */
const LINK_DAMPING = 0.6;

interface LinkEnds {
  a: Body;
  /** The other body, or null for a point. */
  b: Body | null;
  /** The far end now, and its velocity. */
  x: number;
  y: number;
  vx: number;
  vy: number;
}

function linkEnds(world: World, l: Link): LinkEnds | null {
  const state = world.state;
  const a = state.bodies.find((o) => o.id === l.a);
  if (!a || !a.active) return null;
  if (l.b !== null) {
    const b = state.bodies.find((o) => o.id === l.b);
    if (!b || !b.active) return null;
    return { a, b, x: b.x, y: b.y, vx: b.vx, vy: b.vy };
  }
  if (l.on !== null) {
    const p = state.platforms.find((pl) => pl.id === l.on);
    if (p) return { a, b: null, x: p.x + l.x, y: p.y + l.y, vx: p.vx, vy: p.vy };
  }
  return { a, b: null, x: l.x, y: l.y, vx: 0, vy: 0 };
}

/** 1/mass, or 0 for a body that links cannot move (pinned, attached to a mover). */
function inverseMass(b: Body | null): number {
  if (!b || b.pinned || b.attachedTo !== null) return 0;
  return 1 / Math.max(1e-6, b.mass);
}

/** How far past (positive) or short of (negative) its length a link is, as it pulls or pushes. */
function linkError(l: Link, dist: number): number {
  if (l.mode === 'rope') return Math.max(0, dist - l.length);
  return dist - l.length;
}

/**
 * Links snap when stretched past `breakAt`; then several passes move bodies
 * (by mass, never into walls) to meet each link, and several more take the
 * stretching speed out of their velocities, so a swing keeps its speed along
 * the arc and a chain settles instead of shaking.
 */
function solveLinks(world: World, dt: number, events: WorldEvent[], starts: ReadonlyMap<string, { x: number; y: number }>): void {
  const state = world.state;
  for (const b of state.bodies) b.tethered = false;
  if (state.links.length === 0) return;
  for (const l of [...state.links]) {
    if (!(l.breakAt > 0)) continue;
    const e = linkEnds(world, l);
    if (!e || Math.hypot(e.x - e.a.x, e.y - e.a.y) <= l.breakAt) continue;
    state.links = state.links.filter((o) => o !== l);
    events.push({ type: 'snap', link: l.id });
  }
  const n = Math.max(1, Math.round(state.tuning.linkIterations));

  for (let pass = 0; pass < n; pass += 1) {
    for (const l of state.links) {
      const e = linkEnds(world, l);
      if (!e) continue;
      const wa = inverseMass(e.a);
      const wb = inverseMass(e.b);
      if (wa + wb === 0) continue;
      const dx = e.x - e.a.x;
      const dy = e.y - e.a.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-9) continue;
      const stiff = clamp(l.stiffness, 0, 1);
      const k = stiff >= 1 ? 1 : 1 - Math.pow(1 - stiff, 1 / n);
      let fix = linkError(l, dist) * k;
      if (l.limit > 0 && dist - fix > l.limit) fix = dist - l.limit;
      if (Math.abs(fix) < 1e-9) continue;
      const ux = dx / dist;
      const uy = dy / dist;
      // A stretchy link is a spring: what it moves, it also adds to the speed.
      // A hard one only moves: its speed is put right below, so swings keep their energy.
      const spring = stiff < 1 && dt > 0 ? 1 / dt : 0;
      const ka = (fix * wa) / (wa + wb);
      if (ka !== 0) {
        const got = moveWithCollision(world, e.a, ux * ka, uy * ka);
        e.a.vx += got.x * spring;
        e.a.vy += got.y * spring;
      }
      if (e.b && wb > 0) {
        const kb = (fix * wb) / (wa + wb);
        const got = moveWithCollision(world, e.b, -ux * kb, -uy * kb);
        e.b.vx += got.x * spring;
        e.b.vy += got.y * spring;
      }
    }
  }

  // A body swinging on one hard link from something fixed keeps its speed exactly:
  // its velocity turns with the link instead of losing a little each step.
  const count = new Map<string, number>();
  for (const l of state.links) {
    count.set(l.a, (count.get(l.a) ?? 0) + 1);
    if (l.b !== null) count.set(l.b, (count.get(l.b) ?? 0) + 1);
  }
  const swung = new Set<Link>();
  for (const l of state.links) {
    if (clamp(l.stiffness, 0, 1) < 1) continue;
    const e = linkEnds(world, l);
    if (!e) continue;
    const wa = inverseMass(e.a);
    const wb = inverseMass(e.b);
    if ((wa > 0) === (wb > 0)) continue;
    const mover = wa > 0 ? e.a : e.b!;
    if (count.get(mover.id) !== 1) continue;
    const fixed = wa > 0 ? { x: e.x, y: e.y, vx: e.vx, vy: e.vy } : { x: e.a.x, y: e.a.y, vx: e.a.vx, vy: e.a.vy };
    const m0 = starts.get(mover.id) ?? mover;
    const fixedBody = wa > 0 ? e.b : e.a;
    const f0 = fixedBody ? (starts.get(fixedBody.id) ?? fixed) : fixed;
    const d0x = f0.x - m0.x;
    const d0y = f0.y - m0.y;
    const d1x = fixed.x - mover.x;
    const d1y = fixed.y - mover.y;
    const len0 = Math.hypot(d0x, d0y);
    const len1 = Math.hypot(d1x, d1y);
    swung.add(l);
    if (len0 < 1e-9 || len1 < 1e-9) continue;
    if (l.mode === 'rope' && len1 < l.length - 0.5) continue;
    const u0x = d0x / len0;
    const u0y = d0y / len0;
    const u1x = d1x / len1;
    const u1y = d1y / len1;
    const rx = mover.vx - fixed.vx;
    const ry = mover.vy - fixed.vy;
    const rel0 = rx * u0x + ry * u0y;
    const remove = l.mode === 'rope' ? Math.min(0, rel0) : rel0;
    const tx = rx - u0x * remove;
    const ty = ry - u0y * remove;
    const c = u0x * u1x + u0y * u1y;
    const sn = u0x * u1y - u0y * u1x;
    mover.vx = fixed.vx + tx * c - ty * sn;
    mover.vy = fixed.vy + tx * sn + ty * c;
  }

  for (let pass = 0; pass < n * 2; pass += 1) {
    for (const l of state.links) {
      if (swung.has(l)) continue;
      const e = linkEnds(world, l);
      if (!e) continue;
      const wa = inverseMass(e.a);
      const wb = inverseMass(e.b);
      if (wa + wb === 0) continue;
      const dx = e.x - e.a.x;
      const dy = e.y - e.a.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-9) continue;
      const ux = dx / dist;
      const uy = dy / dist;
      // Positive: the ends are closing; negative: they are flying apart.
      const rel = (e.a.vx - e.vx) * ux + (e.a.vy - e.vy) * uy;
      const stiff = clamp(l.stiffness, 0, 1);
      let change = 0;
      if (stiff >= 1) {
        // Hard: a taut rope stops them flying apart; a rod or stiff spring holds them both ways.
        if (l.mode !== 'rope') change = rel;
        else if (dist >= l.length - 0.5 && rel < 0) change = rel;
      } else if (l.limit > 0 && dist >= l.limit - 0.5 && rel < 0) {
        change = rel;
      } else if (l.mode !== 'rope' || dist > l.length) {
        // Stretchy: damped, so it bounces a little and settles.
        change = rel * (1 - Math.pow(1 - clamp(LINK_DAMPING * Math.sqrt(stiff), 0, 1), 1 / (n * 2)));
      }
      if (change === 0) continue;
      const ca = (change * wa) / (wa + wb);
      e.a.vx -= ux * ca;
      e.a.vy -= uy * ca;
      if (e.b && wb > 0) {
        const cb = (change * wb) / (wa + wb);
        e.b.vx += ux * cb;
        e.b.vy += uy * cb;
      }
    }
  }

  for (const l of state.links) {
    const e = linkEnds(world, l);
    if (!e) continue;
    if (l.mode === 'rope' && Math.hypot(e.x - e.a.x, e.y - e.a.y) < l.length - 0.5) continue;
    e.a.tethered = true;
    if (e.b) e.b.tethered = true;
  }
}

// ---------------------------------------------------------------------------
// Movers
// ---------------------------------------------------------------------------

/** How near a body's face must be to a mover's to be in its way when it moves. */
const NEAR = 0.01;

/** Moves every platform one substep: along its route or to its target, carrying riders and pushing what is in its way. */
function movePlatforms(world: World, dt: number, dtMs: number, events: WorldEvent[]): void {
  for (const p of world.state.platforms) {
    const x0 = p.x;
    const y0 = p.y;
    p.blocked = false;
    const want = platformWant(p, dt, dtMs);
    if (want.dx !== 0) shove(world, p, 0, want.dx, events);
    if (want.dy !== 0) shove(world, p, 1, want.dy, events);
    if (want.arrive && !p.blocked) {
      p.x = want.arrive.x;
      p.y = want.arrive.y;
      if (!p.target) {
        p.wait = p.waitMs;
        const n = p.stops.length;
        if (p.loop) p.next = (p.next + 1) % n;
        else {
          if (p.next + p.dir < 0 || p.next + p.dir >= n) p.dir = p.dir > 0 ? -1 : 1;
          p.next += p.dir;
        }
      }
    }
    const mx = p.x - x0;
    const my = p.y - y0;
    if (mx !== 0 || my !== 0) {
      for (const b of world.state.bodies) {
        if (!b.active || b.attachedTo !== p.id) continue;
        b.x += mx;
        b.y += my;
      }
    }
    p.vx = dt > 0 ? mx / dt : 0;
    p.vy = dt > 0 ? my / dt : 0;
  }
}

/** Where a platform wants to go this substep, and the point it reaches if it gets there. */
function platformWant(p: Platform, dt: number, dtMs: number): { dx: number; dy: number; arrive: { x: number; y: number } | null } {
  let goal: { x: number; y: number } | null = null;
  if (p.target) goal = p.target;
  else if (p.running && p.stops.length > 1) {
    if (p.wait > 0) {
      p.wait = Math.max(0, p.wait - dtMs);
      return { dx: 0, dy: 0, arrive: null };
    }
    goal = p.stops[Math.max(0, Math.min(p.stops.length - 1, p.next))]!;
  }
  if (!goal) return { dx: 0, dy: 0, arrive: null };
  const dx = goal.x - p.x;
  const dy = goal.y - p.y;
  const dist = Math.hypot(dx, dy);
  const reach = Math.max(0, p.speed) * dt;
  if (dist <= reach) return { dx, dy, arrive: dist > 0 || !p.target ? { x: goal.x, y: goal.y } : null };
  return { dx: (dx / dist) * reach, dy: (dy / dist) * reach, arrive: null };
}

/** Bodies standing on the platform, and on those, and so on. */
function ridersOf(world: World, p: Platform): Set<Body> {
  const riders = new Set<Body>();
  if (p.kind === 'none') return riders;
  for (const b of world.state.bodies) {
    if (!b.active || b.attachedTo !== null) continue;
    if (b.support === 'platform' && b.supportId === p.id && !(p.kind === 'oneway' && b.drop)) riders.add(b);
  }
  let grew = riders.size > 0;
  while (grew) {
    grew = false;
    for (const b of world.state.bodies) {
      if (!b.active || b.attachedTo !== null || riders.has(b) || b.support !== 'body') continue;
      for (const r of riders) {
        if (r.id === b.supportId) {
          riders.add(b);
          grew = true;
          break;
        }
      }
    }
  }
  return riders;
}

/**
 * Moves a platform by `s` along one axis. Riders go with it; bodies its
 * leading face runs into are pushed. A body that cannot be pushed far enough
 * stops the platform there (onBlock 'stop'), or is crushed (a `crush` event)
 * while the platform goes on.
 */
function shove(world: World, p: Platform, ax: Ax, s: number, events: WorldEvent[]): void {
  const d = s > 0 ? 1 : -1;
  const qa: Ax = ax === 0 ? 1 : 0;
  const size = ax === 0 ? p.w : p.h;
  const start = posOf(p, ax);
  const lead = start + (d > 0 ? size : 0);
  const riders = ridersOf(world, p);
  const pushed: { b: Body; gap: number }[] = [];
  if (p.kind !== 'none') {
    for (const b of world.state.bodies) {
      if (!b.active || b.attachedTo !== null) continue;
      if (p.kind === 'oneway' && !(ax === gAxis(b.gravity) && d === -gSign(b.gravity) && !b.drop)) continue;
      if (!platformAcross(p, qa, posOf(b, qa), halfOf(b, qa))) continue;
      const gap = d * (posOf(b, ax) - d * halfOf(b, ax) - lead);
      if (gap < -NEAR || gap >= Math.abs(s)) continue;
      pushed.push({ b, gap: Math.max(0, gap) });
    }
  }
  const movers: { b: Body; need: (amount: number) => number; push: boolean }[] = [];
  for (const { b, gap } of pushed) movers.push({ b, need: (amount) => Math.max(0, amount - gap), push: true });
  for (const b of riders) if (!pushed.some((e) => e.b === b)) movers.push({ b, need: (amount) => amount, push: false });
  // Front-most first, so a stack makes room for itself.
  movers.sort((a, b) => d * posOf(b.b, ax) - d * posOf(a.b, ax));
  const saved = movers.map((m) => ({ x: m.b.x, y: m.b.y }));

  const attempt = (amount: number): { allowed: number; short: Body[] } => {
    setPos(p, ax, start + d * amount);
    let allowed = amount;
    const short: Body[] = [];
    for (const m of movers) {
      const need = m.need(amount);
      if (need <= 0) continue;
      const moved = Math.abs(sweep(world, m.b, ax, d * need, { push: Infinity }).moved);
      if (m.push && moved < need - 1e-6) {
        short.push(m.b);
        allowed = Math.min(allowed, amount - (need - moved));
      }
    }
    return { allowed: Math.max(0, allowed), short };
  };

  const first = attempt(Math.abs(s));
  if (first.short.length === 0) return;
  if (p.onBlock === 'crush') {
    for (const b of first.short) events.push({ type: 'crush', body: b.id, by: p.id });
    return;
  }
  p.blocked = true;
  movers.forEach((m, i) => {
    m.b.x = saved[i]!.x;
    m.b.y = saved[i]!.y;
  });
  attempt(first.allowed);
}

// ---------------------------------------------------------------------------
// Crumbling, zones, sensing
// ---------------------------------------------------------------------------

function startCrumbles(world: World, cells: readonly Cell[], events: WorldEvent[]): void {
  const state = world.state;
  for (const c of cells) {
    if (c.col < 0 || c.row < 0 || c.col >= world.level.cols || c.row >= world.level.rows) continue;
    const index = state.cells[c.row * world.level.cols + c.col]!;
    const type = world.tiles.types[index];
    if (!type?.crumble) continue;
    if (state.crumbling.some((k) => k.col === c.col && k.row === c.row)) continue;
    state.crumbling.push({ col: c.col, row: c.row, tile: index, at: state.time, gone: false });
    events.push({ type: 'crumble', cell: { col: c.col, row: c.row } });
  }
}

/** Starts one cell crumbling (crumbleTile); false if it cannot. */
export function startCrumble(world: World, col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= world.level.cols || row >= world.level.rows) return false;
  const state = world.state;
  const index = state.cells[row * world.level.cols + col]!;
  if (!world.tiles.types[index]?.crumble) return false;
  if (state.crumbling.some((k) => k.col === col && k.row === row)) return false;
  state.crumbling.push({ col, row, tile: index, at: state.time, gone: false });
  return true;
}

function tickCrumbles(world: World, events: WorldEvent[]): void {
  const state = world.state;
  if (state.crumbling.length === 0) return;
  const cols = world.level.cols;
  const t = world.level.tile;
  const empty = world.tiles.byName.empty ?? 0;
  const keep: typeof state.crumbling = [];
  for (const k of state.crumbling) {
    const spec = world.tiles.types[k.tile]?.crumble;
    if (!spec) continue;
    const cell = { col: k.col, row: k.row };
    if (!k.gone) {
      if (state.time - k.at >= spec.ms) {
        state.cells[k.row * cols + k.col] = empty;
        k.gone = true;
        events.push({ type: 'crumbled', cell });
        if (!spec.backMs) continue;
      }
      keep.push(k);
      continue;
    }
    if (!spec.backMs) continue;
    if (state.time - k.at >= spec.ms + spec.backMs) {
      const r = { x: k.col * t, y: k.row * t, w: t, h: t };
      const blocked = state.bodies.some((b) => b.active && rectsOverlap(boxOf(b), r, -EPS));
      if (!blocked) {
        state.cells[k.row * cols + k.col] = k.tile;
        events.push({ type: 'restored', cell });
        continue;
      }
    }
    keep.push(k);
  }
  state.crumbling = keep;
}

function riseZones(world: World, dt: number): void {
  for (const z of world.state.zones) {
    if (z.rise === 0) continue;
    const bottom = z.y + z.h;
    let top = z.y - z.rise * dt;
    if (z.rise > 0 && top < z.riseTo) top = Math.min(z.y, z.riseTo);
    if (top > bottom) top = bottom;
    z.y = top;
    z.h = bottom - top;
  }
}

/** Contacts, zones, hazards and leaving the level, after everything has moved. */
function sense(world: World, bodies: readonly Body[], events: WorldEvent[]): void {
  const { level, state } = world;
  const t = level.tile;
  const ids = new Set(bodies.map((b) => b.id));

  // Body contacts: overlapping or within a unit.
  const before = new Map<string, Set<string>>();
  for (const b of bodies) before.set(b.id, new Set(b.contacts));
  for (const b of bodies) b.contacts = [];
  for (let i = 0; i < bodies.length; i += 1) {
    const a = bodies[i]!;
    const ra = boxOf(a);
    for (let j = i + 1; j < bodies.length; j += 1) {
      const b = bodies[j]!;
      if (!rectsOverlap(ra, boxOf(b), 1)) continue;
      a.contacts.push(b.id);
      b.contacts.push(a.id);
      if (!before.get(a.id)!.has(b.id)) events.push({ type: 'touch', a: a.id, b: b.id });
    }
  }

  for (const b of bodies) {
    const box = boxOf(b);
    // Zones.
    const was = new Set(b.zones);
    const zones: string[] = [];
    let submerged = 0;
    let hazardZone: string | null = null;
    for (const z of state.zones) {
      if (b.x >= z.x && b.x < z.x + z.w && b.y >= z.y && b.y < z.y + z.h) zones.push(z.id);
      const overlapping = rectsOverlap(box, z);
      if (z.liquid && overlapping) submerged = Math.max(submerged, clamp((box.y + box.h - z.y) / box.h, 0, 1));
      if (z.hazard && overlapping && hazardZone === null) hazardZone = z.id;
    }
    for (const id of zones) if (!was.has(id) && state.zones.find((z) => z.id === id)?.liquid) events.push({ type: 'enter', body: b.id, zone: id });
    for (const id of was) if (!zones.includes(id) && state.zones.find((z) => z.id === id)?.liquid) events.push({ type: 'leave', body: b.id, zone: id });
    b.zones = zones;
    b.submerged = submerged;

    // Hazards: tiles inside an inset box, hazard zones, hazard platforms.
    const inset = Math.min(tuned(world, b, 'hazardInset'), b.w / 2 - 1, b.h / 2 - 1);
    const inner = { x: box.x + inset, y: box.y + inset, w: box.w - inset * 2, h: box.h - inset * 2 };
    let cell: Cell | null = null;
    const range = cellRange(world, inner);
    scan: for (let row = range.r0; row <= range.r1; row += 1) {
      for (let col = range.c0; col <= range.c1; col += 1) {
        if (kindFor(world, b, col, row) !== 'hazard') continue;
        if (!rectsOverlap(inner, hazardBox(world, col, row, t))) continue;
        cell = { col, row };
        break scan;
      }
    }
    let platform: string | null = null;
    for (const p of state.platforms) {
      if (p.hazard && rectsOverlap(box, p, 0.5)) {
        platform = p.id;
        break;
      }
    }
    const hazard = cell !== null || hazardZone !== null || platform !== null;
    if (hazard && !b.hazard) events.push({ type: 'hazard', body: b.id, cell, zone: cell ? null : hazardZone, platform: cell || hazardZone ? null : platform });
    b.hazard = hazard;

    // Leaving the grid.
    const outside = box.x + box.w <= 0 || box.x >= level.width || box.y + box.h <= 0 || box.y >= level.height;
    if (outside && !b.outside) {
      const side = box.y >= level.height ? 'bottom' : box.y + box.h <= 0 ? 'top' : box.x + box.w <= 0 ? 'left' : 'right';
      events.push({ type: 'out', body: b.id, side });
    }
    b.outside = outside;
  }
  for (const b of bodies) b.contacts = b.contacts.filter((id) => ids.has(id));
}

/** The part of a hazard cell that hurts: spikes only their pointed half. */
function hazardBox(world: World, col: number, row: number, t: number): Rect {
  const type = tileTypeAt(world, col, row);
  const x = col * t;
  const y = row * t;
  if (type.look !== 'spikes') return { x, y, w: t, h: t };
  const f = type.facing ?? 'up';
  const h = t * 0.6;
  if (f === 'up') return { x, y: y + t - h, w: t, h };
  if (f === 'down') return { x, y, w: t, h };
  if (f === 'left') return { x: x + t - h, y, w: h, h: t };
  return { x, y, w: h, h: t };
}

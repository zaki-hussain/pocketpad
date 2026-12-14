// Small things every arcade game would otherwise rewrite: numbers, 2D vectors,
// circle and rectangle collision, cameras and split screen, easing, and the
// seeded random generator. No DOM, no state: plain functions on plain objects.

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------

export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;
/** Fixed update rate. */
export const STEP_HZ = 60;
export const STEP_MS = 1000 / STEP_HZ;
export const STEP_SECONDS = 1 / STEP_HZ;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Circle {
  x: number;
  y: number;
  r: number;
}

/** The stage minus a margin on every side (default 5%), which every TV shows. */
export function safeArea(margin = 0.05, width = STAGE_WIDTH, height = STAGE_HEIGHT): Rect {
  return { x: width * margin, y: height * margin, w: width * (1 - 2 * margin), h: height * (1 - 2 * margin) };
}

/** How a stage sits inside a container: scaled to fit, centred, letterboxed. */
export interface StageFit {
  /** Container pixels per stage pixel. */
  scale: number;
  /** Top-left of the stage inside the container. */
  x: number;
  y: number;
  /** Size of the stage on screen. */
  width: number;
  height: number;
}

export function fitStage(containerWidth: number, containerHeight: number, width = STAGE_WIDTH, height = STAGE_HEIGHT): StageFit {
  const scale = Math.max(0, Math.min(containerWidth / width, containerHeight / height)) || 0;
  const w = width * scale;
  const h = height * scale;
  return { scale, x: (containerWidth - w) / 2, y: (containerHeight - h) / 2, width: w, height: h };
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export const TAU = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Where `value` sits between `a` and `b`, 0..1 (not clamped). */
export function invLerp(a: number, b: number, value: number): number {
  return a === b ? 0 : (value - a) / (b - a);
}

/** Maps `value` from one range to another, clamped to the target range. */
export function remap(value: number, fromA: number, fromB: number, toA: number, toB: number): number {
  return lerp(toA, toB, clamp(invLerp(fromA, fromB, value), 0, 1));
}

/** Moves `current` towards `target` by at most `maxDelta`. */
export function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(current + maxDelta, target);
  return Math.max(current - maxDelta, target);
}

/**
 * Smooth follow that behaves the same at any frame rate: closes the gap to
 * `target` at `rate` per second (higher is snappier).
 */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-rate * dt));
}

/** An angle wrapped into -PI..PI. */
export function wrapAngle(angle: number): number {
  const a = (angle + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
}

/** The shortest signed turn from `from` to `to`. */
export function angleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

export function lerpAngle(from: number, to: number, t: number): number {
  return from + angleDelta(from, to) * t;
}

/** Turns `current` towards `target` by at most `maxDelta` radians, the short way round. */
export function approachAngle(current: number, target: number, maxDelta: number): number {
  const delta = angleDelta(current, target);
  return Math.abs(delta) <= maxDelta ? target : current + Math.sign(delta) * maxDelta;
}

// ---------------------------------------------------------------------------
// Vectors
// ---------------------------------------------------------------------------

export function vec(x = 0, y = 0): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(v: Vec2, k: number): Vec2 {
  return { x: v.x * k, y: v.y * k };
}

/** `a + b * k`: the usual "position plus velocity times dt". */
export function addScaled(a: Vec2, b: Vec2, k: number): Vec2 {
  return { x: a.x + b.x * k, y: a.y + b.y * k };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

/** The z of the 3D cross product: positive when `b` is clockwise from `a` on screen. */
export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function lengthSq(v: Vec2): number {
  return v.x * v.x + v.y * v.y;
}

export function length(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function distanceSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Unit vector in the same direction; (0, 0) stays (0, 0). */
export function normalize(v: Vec2): Vec2 {
  const len = Math.hypot(v.x, v.y);
  return len > 1e-9 ? { x: v.x / len, y: v.y / len } : { x: 0, y: 0 };
}

/** The same direction, no longer than `max`. */
export function clampLength(v: Vec2, max: number): Vec2 {
  const len = Math.hypot(v.x, v.y);
  return len > max && len > 0 ? { x: (v.x / len) * max, y: (v.y / len) * max } : { x: v.x, y: v.y };
}

/** Rotated by `angle` radians, clockwise on screen (y is down). */
export function rotate(v: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** A quarter turn clockwise on screen. */
export function perp(v: Vec2): Vec2 {
  return { x: -v.y, y: v.x };
}

/** Direction of a vector in radians: 0 is right, PI/2 is down. */
export function angleOf(v: Vec2): number {
  return Math.atan2(v.y, v.x);
}

export function fromAngle(angle: number, len = 1): Vec2 {
  return { x: Math.cos(angle) * len, y: Math.sin(angle) * len };
}

export function lerpVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

/** `v` bounced off a surface with unit normal `n`. `bounce` 1 keeps all the speed. */
export function reflect(v: Vec2, n: Vec2, bounce = 1): Vec2 {
  const along = dot(v, n);
  if (along >= 0) return { x: v.x, y: v.y }; // already moving away
  return { x: v.x - (1 + bounce) * along * n.x, y: v.y - (1 + bounce) * along * n.y };
}

// ---------------------------------------------------------------------------
// Collision
// ---------------------------------------------------------------------------

/**
 * How to separate two overlapping shapes: move the first by `depth` along the
 * unit normal (`nx`, `ny`) and it just touches the second.
 */
export interface Hit {
  nx: number;
  ny: number;
  depth: number;
}

export function pointInRect(p: Vec2, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function pointInCircle(p: Vec2, c: Circle): boolean {
  return distanceSq(p, c) <= c.r * c.r;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function circlesOverlap(a: Circle, b: Circle): boolean {
  const r = a.r + b.r;
  return distanceSq(a, b) < r * r;
}

/** Circle `a` against circle `b`: null when apart. The normal points from `b` to `a`. */
export function circleCircleHit(a: Circle, b: Circle): Hit | null {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const r = a.r + b.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return null;
  const d = Math.sqrt(d2);
  if (d < 1e-9) return { nx: 1, ny: 0, depth: r }; // exactly on top of each other: pick a side
  return { nx: dx / d, ny: dy / d, depth: r - d };
}

/** The point of `r` nearest to `p`. */
export function closestPointOnRect(p: Vec2, r: Rect): Vec2 {
  return { x: clamp(p.x, r.x, r.x + r.w), y: clamp(p.y, r.y, r.y + r.h) };
}

/** A circle against an axis-aligned rectangle: null when apart. The normal pushes the circle out. */
export function circleRectHit(c: Circle, r: Rect): Hit | null {
  const near = closestPointOnRect(c, r);
  const dx = c.x - near.x;
  const dy = c.y - near.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= c.r * c.r) return null;
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    return { nx: dx / d, ny: dy / d, depth: c.r - d };
  }
  // The centre is inside the rectangle: leave by the nearest side.
  const left = c.x - r.x;
  const right = r.x + r.w - c.x;
  const top = c.y - r.y;
  const bottom = r.y + r.h - c.y;
  const least = Math.min(left, right, top, bottom);
  if (least === left) return { nx: -1, ny: 0, depth: left + c.r };
  if (least === right) return { nx: 1, ny: 0, depth: right + c.r };
  if (least === top) return { nx: 0, ny: -1, depth: top + c.r };
  return { nx: 0, ny: 1, depth: bottom + c.r };
}

/** The point on the segment `a`–`b` nearest to `p`. */
export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 > 0 ? clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / len2, 0, 1) : 0;
  return { x: a.x + abx * t, y: a.y + aby * t };
}

/** Distance from `p` to the segment `a`–`b`: how far off a beam or a track centre line. */
export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  return distance(p, closestPointOnSegment(p, a, b));
}

/** A circle against a line segment (a thin wall): null when apart. */
export function circleSegmentHit(c: Circle, a: Vec2, b: Vec2): Hit | null {
  const near = closestPointOnSegment(c, a, b);
  const dx = c.x - near.x;
  const dy = c.y - near.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= c.r * c.r) return null;
  const d = Math.sqrt(d2);
  if (d < 1e-9) {
    const n = normalize(perp(sub(b, a)));
    return { nx: n.x, ny: n.y, depth: c.r };
  }
  return { nx: dx / d, ny: dy / d, depth: c.r - d };
}

/** Moves a position out of a collision. */
export function pushOut<T extends Vec2>(position: T, hit: Hit, share = 1): T {
  position.x += hit.nx * hit.depth * share;
  position.y += hit.ny * hit.depth * share;
  return position;
}

/**
 * Separates two overlapping circles and returns the hit, or null when apart.
 * `shareA` is how much of the push `a` takes: 0.5 for equals, 1 when `b` is
 * immovable, 0 when `a` is.
 */
export function separateCircles(a: Circle, b: Circle, shareA = 0.5): Hit | null {
  const hit = circleCircleHit(a, b);
  if (!hit) return null;
  a.x += hit.nx * hit.depth * shareA;
  a.y += hit.ny * hit.depth * shareA;
  b.x -= hit.nx * hit.depth * (1 - shareA);
  b.y -= hit.ny * hit.depth * (1 - shareA);
  return hit;
}

// ---------------------------------------------------------------------------
// Cameras and split screen
// ---------------------------------------------------------------------------

/** A view of the game world: the world point at the centre of the view, and how magnified. */
export interface Camera {
  x: number;
  y: number;
  /** Screen pixels per world unit. */
  zoom: number;
  /** Radians the view is turned, clockwise. Default 0. */
  rotation?: number;
}

/** The canvas calls a camera needs. A CanvasRenderingContext2D has them all. */
export interface CameraSurface {
  save(): void;
  restore(): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(angle: number): void;
}

/**
 * Draws the world through a camera into one rectangle of the stage, clipped to
 * it. Inside `draw`, coordinates are world coordinates. For split screen, call
 * it once per player with that player's viewport and camera.
 */
export function withCamera(g: CameraSurface, camera: Camera, viewport: Rect, draw: () => void): void {
  g.save();
  g.beginPath();
  g.rect(viewport.x, viewport.y, viewport.w, viewport.h);
  g.clip();
  g.translate(viewport.x + viewport.w / 2, viewport.y + viewport.h / 2);
  g.scale(camera.zoom, camera.zoom);
  if (camera.rotation) g.rotate(-camera.rotation);
  g.translate(-camera.x, -camera.y);
  try {
    draw();
  } finally {
    g.restore();
  }
}

export function worldToStage(camera: Camera, viewport: Rect, world: Vec2): Vec2 {
  const local = rotate({ x: world.x - camera.x, y: world.y - camera.y }, -(camera.rotation ?? 0));
  return { x: viewport.x + viewport.w / 2 + local.x * camera.zoom, y: viewport.y + viewport.h / 2 + local.y * camera.zoom };
}

export function stageToWorld(camera: Camera, viewport: Rect, point: Vec2): Vec2 {
  const local = { x: (point.x - viewport.x - viewport.w / 2) / camera.zoom, y: (point.y - viewport.y - viewport.h / 2) / camera.zoom };
  const turned = rotate(local, camera.rotation ?? 0);
  return { x: turned.x + camera.x, y: turned.y + camera.y };
}

/** The world rectangle a camera can see (its bounding box when rotated), for skipping off-screen things. */
export function visibleWorld(camera: Camera, viewport: Rect): Rect {
  const hw = viewport.w / 2 / camera.zoom;
  const hh = viewport.h / 2 / camera.zoom;
  const r = camera.rotation ?? 0;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  const w = hw * c + hh * s;
  const h = hw * s + hh * c;
  return { x: camera.x - w, y: camera.y - h, w: w * 2, h: h * 2 };
}

/** Eases a camera towards a point at `rate` per second. Mutates and returns the camera. */
export function followCamera(camera: Camera, target: Vec2, rate: number, dt: number): Camera {
  camera.x = damp(camera.x, target.x, rate, dt);
  camera.y = damp(camera.y, target.y, rate, dt);
  return camera;
}

/** A camera that shows the whole of `world` inside `viewport`, with `padding` stage pixels spare. */
export function frameCamera(world: Rect, viewport: Rect, padding = 0, maxZoom = Infinity): Camera {
  const w = Math.max(1, viewport.w - padding * 2);
  const h = Math.max(1, viewport.h - padding * 2);
  const zoom = Math.min(w / Math.max(world.w, 1e-6), h / Math.max(world.h, 1e-6), maxZoom);
  return { x: world.x + world.w / 2, y: world.y + world.h / 2, zoom };
}

/** The smallest rectangle around some points, grown by `margin`. For a camera that keeps everyone in view. */
export function boundsOf(points: readonly Vec2[], margin = 0): Rect {
  if (points.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX - margin, y: minY - margin, w: maxX - minX + margin * 2, h: maxY - minY + margin * 2 };
}

/**
 * Splits an area into `count` equal views with a gap between them: 1 full, 2
 * side by side, 3–4 in quarters, then a grid. With an odd count the last cell
 * is left over for a shared minimap; it is returned as `spare`.
 */
export function splitViewports(count: number, area: Rect = { x: 0, y: 0, w: STAGE_WIDTH, h: STAGE_HEIGHT }, gap = 12): { views: Rect[]; spare: Rect | null } {
  const n = Math.max(1, Math.floor(count));
  const cols = n === 1 ? 1 : n <= 4 ? 2 : Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const w = (area.w - gap * (cols - 1)) / cols;
  const h = (area.h - gap * (rows - 1)) / rows;
  const cells: Rect[] = [];
  for (let i = 0; i < cols * rows; i += 1) {
    cells.push({ x: area.x + (i % cols) * (w + gap), y: area.y + Math.floor(i / cols) * (h + gap), w, h });
  }
  return { views: cells.slice(0, n), spare: cells[n] ?? null };
}

// ---------------------------------------------------------------------------
// Easing. Each takes and returns 0..1.
// ---------------------------------------------------------------------------

export const ease = {
  linear: (t: number): number => t,
  inQuad: (t: number): number => t * t,
  outQuad: (t: number): number => 1 - (1 - t) * (1 - t),
  inOutQuad: (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t: number): number => t * t * t,
  outCubic: (t: number): number => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  /** Overshoots a little, then settles: pops and presses. */
  outBack: (t: number): number => {
    const c = 1.70158;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  },
  /** Springs past and wobbles into place. */
  outElastic: (t: number): number => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return Math.pow(2, -10 * t) * Math.sin(((t * 10 - 0.75) * TAU) / 3) + 1;
  },
  /** Drops and bounces. */
  outBounce: (t: number): number => {
    const n = 7.5625;
    const d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
} as const;

export type EaseName = keyof typeof ease;

/** 0 → 1 → 0 over `t` 0..1: a squash, a flash. */
export function pulse(t: number): number {
  return Math.sin(clamp(t, 0, 1) * Math.PI);
}

// ---------------------------------------------------------------------------
// Seeded random
// ---------------------------------------------------------------------------

export interface Random {
  /** A number in [0, 1), like Math.random. */
  next(): number;
  /** A number in [min, max). */
  float(min: number, max: number): number;
  /** A whole number from min to max, both included. */
  int(min: number, max: number): number;
  /** True with probability `p`. */
  chance(p: number): boolean;
  /** -1 or 1. */
  sign(): number;
  /** An angle in radians, 0 to a full turn. */
  angle(): number;
  /** One item of a non-empty list. */
  pick<T>(items: readonly T[]): T;
  /** A shuffled copy. */
  shuffle<T>(items: readonly T[]): T[];
  /** An independent generator, e.g. one per map, so extra draws elsewhere do not change it. */
  fork(): Random;
}

/** A small, fast, seedable generator (mulberry32). The same seed gives the same sequence. */
export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const random: Random = {
    next,
    float: (min, max) => min + next() * (max - min),
    int: (min, max) => {
      const low = Math.ceil(min);
      const high = Math.floor(max);
      return low + Math.floor(next() * (high - low + 1));
    },
    chance: (p) => next() < p,
    sign: () => (next() < 0.5 ? -1 : 1),
    angle: () => next() * TAU,
    pick: <T>(items: readonly T[]): T => {
      if (items.length === 0) throw new Error('pick() needs a non-empty list');
      return items[Math.floor(next() * items.length)]!;
    },
    shuffle: <T>(items: readonly T[]): T[] => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    },
    fork: () => createRandom(Math.floor(next() * 4294967296)),
  };
  return random;
}

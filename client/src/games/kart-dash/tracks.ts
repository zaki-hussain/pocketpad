// Kart Dash's tracks (PLAN 6.5): three closed loops on a flat plane, in world
// units. Nothing here draws or knows about the platform: a track is a centre
// line with a width, plus where its gates, boost pads, boost boxes and tyre
// stacks are. The race (race.ts) and the drawing (art.ts) both read it, and a
// later 3D view could too.
//
// A track is written as a few control points; a smooth closed curve runs
// through them, and is then sampled every few units from the start line on, so
// "how far round the lap" is simply an arc length `s` from 0 to `length`.

import type { Rect, Vec2 } from '../../sdk/helpers.ts';

export const TRACK_IDS = ['ring', 'snake', 'hairpin'] as const;
export type TrackId = (typeof TRACK_IDS)[number];

export interface TrackSpec {
  id: TrackId;
  /** A word, for the option on the how-to-play screen. */
  name: string;
  /** The centre line passes through these, in driving order, and closes back to the first. */
  points: readonly (readonly [number, number])[];
  /** Road width. */
  width: number;
  /** Where the start line is: an index into `points`, fractions allowed. */
  start: number;
  /** Boost pads: how far round the lap (0 to 1 from the start line) and across (-1 the left edge, 1 the right). */
  pads: readonly { at: number; side: number }[];
  /** Rows of boost boxes across the road, by how far round the lap. */
  boxes: readonly number[];
  /** Tyre stacks off the road, which karts bounce off: x, y, radius. */
  tyres: readonly (readonly [number, number, number])[];
}

/** A line across the road. Passing all of them in order, then the start line, is a lap. */
export interface Gate {
  /** How far round the lap. Gate 0 is the start line, at 0. */
  s: number;
  /** The middle of the gate, and the road's direction there. */
  x: number;
  y: number;
  tx: number;
  ty: number;
  /** Its two ends, past the road's edges on the left (a) and the right (b). */
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface Pad {
  x: number;
  y: number;
  /** Direction of the road at the pad. */
  angle: number;
  s: number;
}

export interface ParkingSpot {
  x: number;
  y: number;
  /** Facing along the road. */
  heading: number;
  /** How far round the lap it is, and which side of the road: 1 the driver's right, -1 the left. */
  s: number;
  side: 1 | -1;
}

export interface Tyre {
  x: number;
  y: number;
  r: number;
}

export interface Track {
  spec: TrackSpec;
  /** Centre-line samples, evenly spaced from the start line; the loop closes from the last back to the first. */
  xs: Float64Array;
  ys: Float64Array;
  /** Unit direction of travel at each sample. */
  tx: Float64Array;
  ty: Float64Array;
  /** Distance between samples. */
  step: number;
  /** Length of one lap. */
  length: number;
  halfWidth: number;
  gates: Gate[];
  pads: Pad[];
  /** Where boost boxes stand. */
  boxes: Vec2[];
  tyres: Tyre[];
  /** The fenced area karts drive in. */
  bounds: Rect;
  /** Where finished karts park, in finishing order: on the grass just past the line, staggered so names do not overlap. */
  parking: ParkingSpot[];
  /** The road and its edges, for framing a whole-track view. */
  box: Rect;
}

// ---------------------------------------------------------------------------
// The three tracks. World units; a kart is about 60 long.
// ---------------------------------------------------------------------------

export const TRACKS: Record<TrackId, TrackSpec> = {
  // A friendly loop: long straights, wide sweepers and one dip in the bottom.
  ring: {
    id: 'ring',
    name: 'Ring',
    points: [
      [620, 250],
      [1400, 230],
      [2180, 250],
      [2560, 470],
      [2620, 880],
      [2400, 1220],
      [1940, 1280],
      [1560, 1080],
      [1180, 1270],
      [640, 1280],
      [280, 1060],
      [250, 560],
    ],
    width: 220,
    start: 0.8,
    pads: [
      { at: 0.17, side: 0.4 },
      { at: 0.5, side: -0.3 },
      { at: 0.79, side: 0.35 },
    ],
    boxes: [0.3, 0.66],
    tyres: [
      [1400, 760, 46],
      [1010, 700, 40],
      [1790, 700, 40],
      [1560, 1470, 40],
      [2770, 1180, 40],
      [110, 300, 40],
    ],
  },
  // S-bends across the top, a wiggle back along the bottom.
  snake: {
    id: 'snake',
    name: 'Snake',
    points: [
      [380, 320],
      [920, 240],
      [1270, 470],
      [1600, 640],
      [1990, 470],
      [2420, 280],
      [2680, 620],
      [2470, 1010],
      [2040, 1250],
      [1520, 1120],
      [1010, 1290],
      [520, 1250],
      [250, 840],
    ],
    width: 200,
    start: 1,
    pads: [
      { at: 0.24, side: 0 },
      { at: 0.56, side: 0.35 },
      { at: 0.88, side: -0.35 },
    ],
    boxes: [0.12, 0.47, 0.75],
    tyres: [
      [1600, 340, 44],
      [1330, 880, 40],
      [1880, 880, 40],
      [760, 760, 46],
      [2150, 760, 40],
    ],
  },
  // A fast top straight, a deep hairpin pushed up from the bottom, and a long sweep home.
  hairpin: {
    id: 'hairpin',
    name: 'Hairpin',
    points: [
      [560, 230],
      [1320, 210],
      [2100, 240],
      [2560, 420],
      [2640, 870],
      [2380, 1250],
      [1900, 1290],
      [1800, 1010],
      [1530, 780],
      [1260, 1010],
      [1160, 1290],
      [620, 1290],
      [270, 1010],
      [280, 520],
    ],
    width: 190,
    start: 0.7,
    pads: [
      { at: 0.08, side: -0.35 },
      { at: 0.25, side: 0.35 },
      { at: 0.69, side: 0 },
    ],
    boxes: [0.36, 0.86],
    tyres: [
      [1530, 1150, 48],
      [1530, 470, 40],
      [800, 760, 46],
      [2200, 760, 46],
      [2780, 1300, 40],
    ],
  },
};

/** Gates are about this far apart round the lap. */
export const GATE_SPACING = 520;
/**
 * How far past each edge of the road a gate reaches at most, so a kart running
 * wide on the grass still passes it. Less where another stretch of road is near.
 */
export const GATE_MARGIN = 320;
/** A gate stops this far short of any other stretch of road. */
const GATE_CLEAR = 40;
/** Space between the outermost road and the fence. */
export const FENCE_MARGIN = 260;
/** Spacing of the centre-line samples. */
const SAMPLE_STEP = 12;

// ---------------------------------------------------------------------------
// Building a track
// ---------------------------------------------------------------------------

/** A closed centripetal Catmull-Rom curve through the points, finely sampled. Returns the samples and where each control point fell. */
function smoothLoop(points: readonly (readonly [number, number])[], perSegment = 48): { x: number[]; y: number[]; at: number[] } {
  const n = points.length;
  const x: number[] = [];
  const y: number[] = [];
  const at: number[] = [];
  const p = (i: number): readonly [number, number] => points[((i % n) + n) % n]!;
  for (let i = 0; i < n; i++) {
    const p0 = p(i - 1);
    const p1 = p(i);
    const p2 = p(i + 1);
    const p3 = p(i + 2);
    const knot = (a: readonly [number, number], b: readonly [number, number]): number => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    at.push(x.length);
    for (let k = 0; k < perSegment; k++) {
      const t = t1 + ((t2 - t1) * k) / perSegment;
      const mix = (a: number, b: number, ta: number, tb: number): number => ((tb - t) / (tb - ta)) * a + ((t - ta) / (tb - ta)) * b;
      const coord = (c: 0 | 1): number => {
        const a1 = mix(p0[c], p1[c], t0, t1);
        const a2 = mix(p1[c], p2[c], t1, t2);
        const a3 = mix(p2[c], p3[c], t2, t3);
        const b1 = mix(a1, a2, t0, t2);
        const b2 = mix(a2, a3, t1, t3);
        return mix(b1, b2, t1, t2);
      };
      x.push(coord(0));
      y.push(coord(1));
    }
  }
  return { x, y, at };
}

export function buildTrack(spec: TrackSpec): Track {
  const dense = smoothLoop(spec.points);
  const m = dense.x.length;
  // Arc length along the dense loop.
  const arc = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    arc[i + 1] = arc[i]! + Math.hypot(dense.x[j]! - dense.x[i]!, dense.y[j]! - dense.y[i]!);
  }
  const total = arc[m]!;
  const pointArc = (index: number): number => {
    const whole = Math.floor(index);
    const a = arc[dense.at[whole % spec.points.length]!]!;
    const b = whole + 1 >= spec.points.length ? total : arc[dense.at[whole + 1]!]!;
    return a + (b - a) * (index - whole);
  };
  const startArc = pointArc(spec.start);

  // Even samples from the start line round.
  const count = Math.round(total / SAMPLE_STEP);
  const step = total / count;
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const want = (startArc + i * step) % total;
    // Walk the dense loop to the segment holding `want` (wrapping once at the end).
    if (i === 0 || arc[j]! > want) j = 0;
    while (j < m - 1 && arc[j + 1]! <= want) j++;
    const k = (j + 1) % m;
    const f = (want - arc[j]!) / Math.max(1e-9, arc[j + 1]! - arc[j]!);
    xs[i] = dense.x[j]! + (dense.x[k]! - dense.x[j]!) * f;
    ys[i] = dense.y[j]! + (dense.y[k]! - dense.y[j]!) * f;
  }
  const tx = new Float64Array(count);
  const ty = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count;
    const b = (i + 1) % count;
    const dx = xs[b]! - xs[a]!;
    const dy = ys[b]! - ys[a]!;
    const d = Math.hypot(dx, dy) || 1;
    tx[i] = dx / d;
    ty[i] = dy / d;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, xs[i]!);
    minY = Math.min(minY, ys[i]!);
    maxX = Math.max(maxX, xs[i]!);
    maxY = Math.max(maxY, ys[i]!);
  }
  const halfWidth = spec.width / 2;
  const edge = halfWidth + 24;
  const track: Track = {
    spec,
    xs,
    ys,
    tx,
    ty,
    step,
    length: total,
    halfWidth,
    gates: [],
    pads: [],
    boxes: [],
    tyres: spec.tyres.map(([x, y, r]) => ({ x, y, r })),
    bounds: { x: 0, y: 0, w: 0, h: 0 },
    parking: [],
    box: { x: 0, y: 0, w: 0, h: 0 },
  };

  const fence = { x: minX - FENCE_MARGIN, y: minY - FENCE_MARGIN, w: maxX - minX + FENCE_MARGIN * 2, h: maxY - minY + FENCE_MARGIN * 2 };
  const gateCount = Math.max(4, Math.floor(total / GATE_SPACING));
  for (let g = 0; g < gateCount; g++) {
    const s = (g * total) / gateCount;
    const at = pointAt(track, s);
    // The normal (-ty, tx) points to the driver's right; the left end goes the other way.
    const left = gateReach(track, s, at, -1, fence);
    const right = gateReach(track, s, at, 1, fence);
    track.gates.push({
      s,
      x: at.x,
      y: at.y,
      tx: at.tx,
      ty: at.ty,
      ax: at.x + at.ty * left,
      ay: at.y - at.tx * left,
      bx: at.x - at.ty * right,
      by: at.y + at.tx * right,
    });
  }

  for (const pad of spec.pads) {
    const s = pad.at * total;
    const at = pointAt(track, s);
    const across = pad.side * (halfWidth - PAD_SIZE.w / 2 - 8);
    track.pads.push({ x: at.x - at.ty * across, y: at.y + at.tx * across, angle: Math.atan2(at.ty, at.tx), s });
  }
  for (const row of spec.boxes) {
    const at = pointAt(track, row * total);
    for (const side of [-0.55, 0, 0.55]) {
      const across = side * halfWidth;
      track.boxes.push({ x: at.x - at.ty * across, y: at.y + at.tx * across });
    }
  }

  track.bounds = fence;
  track.parking = parkingFor(track);
  track.box = { x: minX - edge, y: minY - edge, w: maxX - minX + edge * 2, h: maxY - minY + edge * 2 };
  return track;
}

/**
 * How far from the centre line a gate at `s` reaches on one side (`dir` 1 for
 * the driver's right, -1 for the left): out to GATE_MARGIN past the edge, but
 * short of the fence and of any stretch of road further round the lap.
 */
function gateReach(track: Track, s: number, at: { x: number; y: number; tx: number; ty: number }, dir: number, fence: Rect): number {
  const n = track.xs.length;
  const far = track.halfWidth + GATE_CLEAR;
  let reach = track.halfWidth;
  for (let out = track.halfWidth; out <= track.halfWidth + GATE_MARGIN; out += 10) {
    const x = at.x - at.ty * out * dir;
    const y = at.y + at.tx * out * dir;
    if (x < fence.x + 10 || y < fence.y + 10 || x > fence.x + fence.w - 10 || y > fence.y + fence.h - 10) break;
    let blocked = false;
    for (let i = 0; i < n && !blocked; i++) {
      // The road right beside the gate is where it starts from; anything further round must not be crossed.
      if (Math.abs(deltaS(track, s, i * track.step)) < far + 30) continue;
      const dx = track.xs[i]! - x;
      const dy = track.ys[i]! - y;
      if (dx * dx + dy * dy < far * far) blocked = true;
    }
    if (blocked) break;
    reach = out;
  }
  return reach;
}

/** Parking bays for finished karts: how many, where the first is past the line, and the gap between them along the road. */
export const PARK_SPOTS = 8;
const PARK_FIRST = 240;
const PARK_GAP = 150;
/** How far beyond the road's edge the bays stand: near and far in turn, so neighbours' name tags do not meet. */
const PARK_OUT = [70, 160] as const;
/** Room a parked kart needs round it (a kart's radius and a little). */
const PARK_ROOM = 46;

/**
 * Bays on the grass just past the start line, on whichever side has more room,
 * clear of other road, the tyre stacks and the fence.
 */
function parkingFor(track: Track): ParkingSpot[] {
  const spotAt = (s: number, dir: 1 | -1, out: number): ParkingSpot => {
    const at = pointAt(track, s);
    const across = dir * (track.halfWidth + out);
    return { x: at.x - at.ty * across, y: at.y + at.tx * across, heading: Math.atan2(at.ty, at.tx), s: wrapS(track, s), side: dir };
  };
  const clear = (spot: ParkingSpot, s: number, taken: ParkingSpot[]): boolean => {
    const near = nearest(track, spot.x, spot.y);
    const b = track.bounds;
    return (
      near.d >= track.halfWidth + PARK_ROOM - 10 &&
      Math.abs(deltaS(track, s, near.s)) < 400 &&
      spot.x > b.x + PARK_ROOM &&
      spot.x < b.x + b.w - PARK_ROOM &&
      spot.y > b.y + PARK_ROOM &&
      spot.y < b.y + b.h - PARK_ROOM &&
      track.tyres.every((t) => Math.hypot(t.x - spot.x, t.y - spot.y) > t.r + PARK_ROOM) &&
      taken.every((o) => Math.hypot(o.x - spot.x, o.y - spot.y) > PARK_GAP * 0.7)
    );
  };
  const lay = (dir: 1 | -1): { spots: ParkingSpot[]; reach: number } => {
    const spots: ParkingSpot[] = [];
    let s = PARK_FIRST;
    for (let n = 0; n < PARK_SPOTS; n++) {
      let spot = spotAt(s, dir, PARK_OUT[n % 2]!);
      // Further along until the bay is clear.
      for (let tries = 0; tries < 40 && !clear(spot, s, spots); tries++) {
        s += 30;
        spot = spotAt(s, dir, PARK_OUT[n % 2]!);
      }
      spots.push(spot);
      s += PARK_GAP;
    }
    return { spots, reach: s };
  };
  const right = lay(1);
  const left = lay(-1);
  // The side that fits all eight in the shorter stretch.
  return right.reach <= left.reach ? right.spots : left.spots;
}

/** Size of a boost pad: `l` along the road, `w` across it. */
export const PAD_SIZE = { l: 110, w: 76 };

const built = new Map<TrackId, Track>();

/** The track with this id (built once and kept). An unknown id gives the first track. */
export function trackById(id: string): Track {
  const key: TrackId = (TRACK_IDS as readonly string[]).includes(id) ? (id as TrackId) : TRACK_IDS[0];
  let track = built.get(key);
  if (!track) {
    track = buildTrack(TRACKS[key]);
    built.set(key, track);
  }
  return track;
}

// ---------------------------------------------------------------------------
// Questions about a track
// ---------------------------------------------------------------------------

/** `s` wrapped into 0..length. */
export function wrapS(track: Track, s: number): number {
  const L = track.length;
  return ((s % L) + L) % L;
}

/** The signed shortest distance round the loop from `a` to `b`. */
export function deltaS(track: Track, a: number, b: number): number {
  const L = track.length;
  let d = wrapS(track, b - a);
  if (d > L / 2) d -= L;
  return d;
}

/** The centre line at `s`: the point and the direction of travel. The driver's right is (-ty, tx). */
export function pointAt(track: Track, s: number): { x: number; y: number; tx: number; ty: number } {
  const n = track.xs.length;
  const f = wrapS(track, s) / track.step;
  const i = Math.floor(f) % n;
  const k = (i + 1) % n;
  const u = f - Math.floor(f);
  const tx = track.tx[i]! + (track.tx[k]! - track.tx[i]!) * u;
  const ty = track.ty[i]! + (track.ty[k]! - track.ty[i]!) * u;
  const d = Math.hypot(tx, ty) || 1;
  return { x: track.xs[i]! + (track.xs[k]! - track.xs[i]!) * u, y: track.ys[i]! + (track.ys[k]! - track.ys[i]!) * u, tx: tx / d, ty: ty / d };
}

export interface Nearest {
  /** How far round the lap the nearest point of the centre line is. */
  s: number;
  /** Distance from the centre line. */
  d: number;
  /** Signed offset across the road: positive to the driver's right. */
  side: number;
}

/** Projection of (x, y) onto the segment from sample `i` to the next. */
function onSegment(track: Track, i: number, x: number, y: number): { d2: number; u: number } {
  const n = track.xs.length;
  const k = (i + 1) % n;
  const ax = track.xs[i]!;
  const ay = track.ys[i]!;
  const dx = track.xs[k]! - ax;
  const dy = track.ys[k]! - ay;
  const len2 = dx * dx + dy * dy;
  const u = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
  const px = ax + dx * u - x;
  const py = ay + dy * u - y;
  return { d2: px * px + py * py, u };
}

function nearestFrom(track: Track, i: number, u: number, x: number, y: number): Nearest {
  const s = (i + u) * track.step;
  const at = pointAt(track, s);
  const side = (x - at.x) * -at.ty + (y - at.y) * at.tx;
  const n = track.xs.length;
  const k = (i + 1) % n;
  const px = track.xs[i]! + (track.xs[k]! - track.xs[i]!) * u;
  const py = track.ys[i]! + (track.ys[k]! - track.ys[i]!) * u;
  return { s: wrapS(track, s), d: Math.hypot(x - px, y - py), side };
}

/** The nearest point of the whole centre line. */
export function nearest(track: Track, x: number, y: number): Nearest {
  const n = track.xs.length;
  // Coarse pass over every fourth sample, then a fine one round the best.
  let best = 0;
  let bestD2 = Infinity;
  for (let i = 0; i < n; i += 4) {
    const dx = track.xs[i]! - x;
    const dy = track.ys[i]! - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = i;
    }
  }
  return nearestNear(track, x, y, best * track.step, 8 * track.step);
}

/** The nearest point of the centre line within `span` either side of `around`: for following one kart round the lap. */
export function nearestNear(track: Track, x: number, y: number, around: number, span: number): Nearest {
  const n = track.xs.length;
  const first = Math.floor(wrapS(track, around - span) / track.step);
  const steps = Math.min(n, Math.ceil((span * 2) / track.step) + 1);
  let bestI = first;
  let best = { d2: Infinity, u: 0 };
  for (let k = 0; k < steps; k++) {
    const i = (first + k) % n;
    const hit = onSegment(track, i, x, y);
    if (hit.d2 < best.d2) {
      best = hit;
      bestI = i;
    }
  }
  return nearestFrom(track, bestI, best.u, x, y);
}

/** Whether a point is on the road. */
export function onRoad(track: Track, x: number, y: number): boolean {
  return nearest(track, x, y).d <= track.halfWidth;
}

/** How far back the grid for eight karts reaches from its front line. */
export const GRID_DEPTH = 340;

/**
 * A starting spot behind the line at `s` (0 is the start line): two abreast and
 * staggered, slot 0 at the front on the left. Facing along the road.
 */
export function gridSpot(track: Track, s: number, slot: number): { x: number; y: number; heading: number } {
  const row = Math.floor(slot / 2);
  const right = slot % 2 === 1;
  const back = 60 + row * 78 + (right ? 39 : 0);
  const at = pointAt(track, s - back);
  const across = (right ? 1 : -1) * track.halfWidth * 0.42;
  return { x: at.x - at.ty * across, y: at.y + at.tx * across, heading: Math.atan2(at.ty, at.tx) };
}

/** How sharply the road bends at `s`, in radians per unit: for kerbs on the corners. */
export function curvature(track: Track, s: number, span = 60): number {
  const a = pointAt(track, s - span);
  const b = pointAt(track, s + span);
  const turn = Math.atan2(a.tx * b.ty - a.ty * b.tx, a.tx * b.tx + a.ty * b.ty);
  return turn / (span * 2);
}

// Crack Up's drawing: the floor and its three tile states, the shudder and
// the quake, the ring and pointer at a player's feet, the shove puff, and the
// library card. Every colour that is not a player's comes from the theme.
//
// The tile states are told apart by shape and height, not by colour alone, so
// they read under every theme: a whole tile is one raised slab with a lip; a
// cracked one sits lower, with no lip, outlined and split by bold jagged lines
// in the theme's ink (which stands out from the ground in every theme); one
// giving way sags, darkens and shakes; a broken one is gone.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { CRACKED, HOLE, WHOLE } from './floor.ts';
import type { Geometry } from './floor.ts';
import { GIVE_MS } from './world.ts';

type G = CanvasRenderingContext2D;
type Pt = [number, number];

/** How long a broken tile's pieces take to fall away. */
export const BREAK_ANIM_MS = 450;
/** A new crack snaps open over this long. */
const SNAP_MS = 140;

// ---------------------------------------------------------------------------
// Crack shapes: one per tile, the same every time, in tile-local units (0..1)
// ---------------------------------------------------------------------------

interface CrackShape {
  /** The jagged lines, each from the crack's middle to the tile's edge. */
  lines: Pt[][];
  /** The pieces between the lines, for a tile falling away. */
  shards: Pt[][];
}

/** A small hash, so each tile gets its own crack without using the game's random. */
function hash(n: number, salt: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Where a ray from `p` leaves the unit square, and how far round the edge that is (0..4, clockwise from the top left). */
function exit(p: Pt, a: number): { at: Pt; t: number } {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  let best = Infinity;
  if (dx > 1e-9) best = Math.min(best, (1 - p[0]) / dx);
  if (dx < -1e-9) best = Math.min(best, -p[0] / dx);
  if (dy > 1e-9) best = Math.min(best, (1 - p[1]) / dy);
  if (dy < -1e-9) best = Math.min(best, -p[1] / dy);
  const x = Math.min(1, Math.max(0, p[0] + dx * best));
  const y = Math.min(1, Math.max(0, p[1] + dy * best));
  let t: number;
  if (y <= 1e-6) t = x;
  else if (x >= 1 - 1e-6) t = 1 + y;
  else if (y >= 1 - 1e-6) t = 2 + (1 - x);
  else t = 3 + (1 - y);
  return { at: [x, y], t };
}

const CORNERS: Pt[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

const shapes = new Map<number, CrackShape>();

function crackShape(tile: number): CrackShape {
  const cached = shapes.get(tile);
  if (cached) return cached;
  const mid: Pt = [0.5 + (hash(tile, 1) - 0.5) * 0.3, 0.5 + (hash(tile, 2) - 0.5) * 0.3];
  const count = hash(tile, 3) < 0.5 ? 3 : 4;
  const turn = hash(tile, 4) * TAU;
  const rays = Array.from({ length: count }, (_, i) => {
    const a = turn + (i * TAU) / count + (hash(tile, 10 + i) - 0.5) * 0.9;
    const end = exit(mid, a);
    // One kink on the way out, to the side, so the line is jagged.
    const k = 0.35 + hash(tile, 20 + i) * 0.3;
    const side = (hash(tile, 30 + i) - 0.5) * 0.24;
    const kink: Pt = [mid[0] + (end.at[0] - mid[0]) * k - Math.sin(a) * side, mid[1] + (end.at[1] - mid[1]) * k + Math.cos(a) * side];
    return { line: [mid, kink, end.at] as Pt[], t: end.t };
  });
  rays.sort((a, b) => a.t - b.t);
  const shards: Pt[][] = rays.map((ray, i) => {
    const next = rays[(i + 1) % rays.length]!;
    const to = next.t > ray.t ? next.t : next.t + 4;
    const corners: Pt[] = [];
    for (let k = Math.floor(ray.t) + 1; k < to; k++) corners.push(CORNERS[k % 4]!);
    return [...ray.line, ...corners, ...next.line.slice().reverse()];
  });
  const shape = { lines: rays.map((r) => r.line), shards };
  shapes.set(tile, shape);
  return shape;
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

export interface FloorView {
  geo: Geometry;
  cells: Uint8Array;
  crackedAt: Float64Array;
  brokeAt: Float64Array;
  /** When each cracked tile gives way, while stepped on; Infinity otherwise. */
  giveAt: Float64Array;
  /** 0 to 1 while the floor shudders before a quake; 0 otherwise. */
  shudder: number;
  /** Tiles the coming quake will break; drawn pulsing. */
  doomed: (tile: number) => boolean;
  /** Whole tiles the coming quake will crack; drawn with hairlines. */
  planned: ReadonlySet<number>;
  now: number;
}

/** The slab's sizes for a tile of `s` pixels. */
function slab(s: number): { gap: number; lip: number; radius: number } {
  return { gap: Math.max(2, Math.round(s * 0.035)), lip: Math.round(s * 0.1), radius: Math.round(s * 0.12) };
}

function tracePath(g: G, pts: readonly Pt[], x: number, y: number, w: number, h: number): void {
  pts.forEach((p, i) => (i === 0 ? g.moveTo(x + p[0] * w, y + p[1] * h) : g.lineTo(x + p[0] * w, y + p[1] * h)));
}

/** The floor: the drop under it, then every tile. */
export function drawFloor(g: G, t: ThemeTokens, v: FloorView): void {
  const { geo, cells, now } = v;
  const s = geo.tile;
  const { gap, lip, radius } = slab(s);
  const edge = Math.max(1.5, t['outline-width'] * 0.75);

  // The drop: a dark pit under the whole floor, a little bigger than it.
  g.beginPath();
  g.roundRect(geo.x - s * 0.14, geo.y - s * 0.14, geo.cols * s + s * 0.28, geo.rows * s + s * 0.28, t['radius-l']);
  g.fillStyle = t['world-void'];
  g.fill();

  const amp = v.shudder > 0 ? 1 + v.shudder * 3.5 : 0;
  const pulse = 0.55 + 0.45 * Math.sin(now / 70);

  for (let r = 0; r < geo.rows; r++) {
    for (let c = 0; c < geo.cols; c++) {
      const i = r * geo.cols + c;
      const state = cells[i];
      if (state === HOLE) continue;
      let x = geo.x + c * s + gap;
      let y = geo.y + r * s + gap;
      const doomed = state === CRACKED && v.doomed(i);
      if (amp > 0) {
        // Tiles the quake will break shake twice as hard.
        const k = doomed ? amp * 2 : amp;
        x += Math.sin(now * 0.09 + i * 1.7) * k;
        y += Math.cos(now * 0.11 + i * 2.3) * k;
      }
      const w = s - gap * 2;
      const h = s - gap * 2 - lip;

      if (state === WHOLE) {
        // A raised slab: its front face (the lip) under the top.
        g.beginPath();
        g.roundRect(x, y, w, h + lip, radius);
        g.fillStyle = t['world-wall-edge'];
        g.fill();
        g.beginPath();
        g.roundRect(x, y, w, h, radius);
        g.fillStyle = t['world-ground'];
        g.fill();
        g.lineWidth = edge;
        g.strokeStyle = t['world-wall-edge'];
        g.stroke();
        if (v.planned.has(i)) {
          // The quake will crack it: hairlines first.
          g.beginPath();
          for (const line of crackShape(i).lines) tracePath(g, line, x, y, w, h);
          g.lineWidth = Math.max(1.5, s * 0.025);
          g.lineJoin = 'round';
          g.lineCap = 'round';
          g.strokeStyle = t.ink;
          g.globalAlpha = 0.3 + 0.35 * v.shudder;
          g.stroke();
          g.globalAlpha = 1;
        }
        continue;
      }

      // Cracked: sunk to where the lip was, no lip, outlined and split in ink.
      // Giving way: sagging further, shrinking, darkening and shaking.
      const give = Math.min(1, Math.max(0, 1 - (v.giveAt[i]! - now) / GIVE_MS));
      let cw = w;
      let ch = h;
      y += lip;
      if (give > 0) {
        const inset = give * s * 0.07;
        const jitter = (1 + give * 3) * Math.max(1, s / 80);
        x += inset + Math.sin(now * 0.13 + i * 1.3) * jitter;
        y += inset + give * lip + Math.cos(now * 0.17 + i * 2.1) * jitter;
        cw -= inset * 2;
        ch -= inset * 2;
      }
      g.beginPath();
      g.roundRect(x, y, cw, ch, radius);
      g.fillStyle = t['world-ground-2'];
      g.fill();
      if (give > 0) {
        g.fillStyle = t['world-void'];
        g.globalAlpha = give * 0.55;
        g.fill();
        g.globalAlpha = 1;
      }
      g.lineWidth = edge * 1.4;
      g.strokeStyle = t.ink;
      g.stroke();
      const snap = Math.min(1, (now - v.crackedAt[i]!) / SNAP_MS);
      g.beginPath();
      for (const line of crackShape(i).lines) {
        if (snap >= 1) tracePath(g, line, x, y, cw, ch);
        else tracePath(g, [line[0]!, [line[0]![0] + (line[2]![0] - line[0]![0]) * snap, line[0]![1] + (line[2]![1] - line[0]![1]) * snap]], x, y, cw, ch);
      }
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.lineWidth = Math.max(4, s * 0.075) * (1 + give * 0.8);
      g.strokeStyle = t.ink;
      g.stroke();
      if (doomed) {
        // About to break: washed and ringed in the danger colour, pulsing.
        g.beginPath();
        g.roundRect(x, y, cw, ch, radius);
        g.fillStyle = t.bad;
        g.globalAlpha = 0.2 + 0.25 * pulse;
        g.fill();
        g.lineWidth = Math.max(5, s * 0.08);
        g.strokeStyle = t.bad;
        g.globalAlpha = 0.6 + 0.4 * pulse;
        g.stroke();
        g.globalAlpha = 1;
      }
    }
  }
}

/** Broken tiles' pieces, dropping and shrinking into the dark. Drawn over the floor, under the players. */
export function drawBreaking(g: G, t: ThemeTokens, v: FloorView): void {
  const { geo, now } = v;
  const s = geo.tile;
  const { gap, lip } = slab(s);
  for (let i = 0; i < v.cells.length; i++) {
    const p = (now - v.brokeAt[i]!) / BREAK_ANIM_MS;
    if (!(p >= 0 && p < 1)) continue;
    const c = i % geo.cols;
    const r = Math.floor(i / geo.cols);
    const x = geo.x + c * s + gap;
    const y = geo.y + r * s + gap + lip;
    const w = s - gap * 2;
    const h = s - gap * 2 - lip;
    const shape = crackShape(i);
    shape.shards.forEach((shard, k) => {
      const cx = shard.reduce((sum, q) => sum + q[0], 0) / shard.length;
      const cy = shard.reduce((sum, q) => sum + q[1], 0) / shard.length;
      const scale = 1 - 0.7 * p;
      const spin = (k % 2 === 0 ? 1 : -1) * p * 1.1;
      g.save();
      g.translate(x + cx * w + (cx - 0.5) * w * p * 0.4, y + cy * h + (cy - 0.5) * h * p * 0.4 + p * s * 0.18);
      g.rotate(spin);
      g.scale(scale, scale);
      g.beginPath();
      shard.forEach((q, n) => (n === 0 ? g.moveTo((q[0] - cx) * w, (q[1] - cy) * h) : g.lineTo((q[0] - cx) * w, (q[1] - cy) * h)));
      g.closePath();
      g.globalAlpha = 1 - p;
      g.fillStyle = t['world-ground-2'];
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = t.ink;
      g.stroke();
      g.restore();
    });
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Players' feet: a ring that refills with the shove, a pointer where it goes
// ---------------------------------------------------------------------------

export function drawFeet(g: G, t: ThemeTokens, x: number, y: number, s: number, face: number, ready: number, color: PlayerColor): void {
  // Shadow.
  g.beginPath();
  g.ellipse(x, y + s * 0.06, s * 0.3, s * 0.14, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  // The ring: faint when the shove is ready, filling while it rests.
  const rad = s * 0.36;
  g.lineCap = 'round';
  g.lineWidth = Math.max(3, s * 0.045);
  g.strokeStyle = color.base;
  g.beginPath();
  if (ready >= 1) {
    g.globalAlpha = 0.6;
    g.ellipse(x, y, rad, rad * 0.62, 0, 0, TAU);
  } else {
    g.globalAlpha = 0.9;
    g.ellipse(x, y, rad, rad * 0.62, 0, -Math.PI / 2, -Math.PI / 2 + TAU * ready);
  }
  g.stroke();
  g.globalAlpha = 1;
  // The pointer, on the ring where the shove goes.
  const px = x + Math.cos(face) * rad * 1.08;
  const py = y + Math.sin(face) * rad * 0.62 * 1.08;
  const k = s * 0.13;
  g.save();
  g.translate(px, py);
  g.rotate(Math.atan2(Math.sin(face) * 0.62, Math.cos(face)));
  g.beginPath();
  g.moveTo(k * 1.1, 0);
  g.lineTo(-k * 0.6, -k * 0.8);
  g.lineTo(-k * 0.6, k * 0.8);
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, t['outline-width'] * 0.8);
  g.strokeStyle = color.dark;
  g.stroke();
  g.restore();
}

/** A shove: a puff of streaks in front of the shover, in their light colour. `p` runs 0 to 1. */
export function drawShovePuff(g: G, x: number, y: number, s: number, face: number, p: number, color: PlayerColor): void {
  g.save();
  g.translate(x, y);
  g.rotate(face);
  g.globalAlpha = 1 - p;
  g.lineCap = 'round';
  g.lineWidth = Math.max(4, s * 0.07);
  g.strokeStyle = color.light;
  for (const a of [-0.45, 0, 0.45]) {
    const from = s * (0.45 + p * 0.3);
    const to = s * (0.75 + p * 0.55);
    g.beginPath();
    g.moveTo(Math.cos(a) * from, Math.sin(a) * from);
    g.lineTo(Math.cos(a) * to, Math.sin(a) * to);
    g.stroke();
  }
  g.beginPath();
  g.arc(0, 0, s * (0.6 + p * 0.5), -0.7, 0.7);
  g.strokeStyle = color.base;
  g.stroke();
  g.restore();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-void'];
  g.fillRect(0, 0, width, height);
  // Big slabs: one row through the middle of the strip the card shows, the edges of two more.
  const rows = 3;
  const tile = Math.round(height * 0.6);
  const cols = Math.ceil(width / tile) + 1;
  const geo: Geometry = { cols, rows, tile, x: Math.round((width - cols * tile) / 2), y: Math.round((height - rows * tile) / 2) };
  const cells = new Uint8Array(cols * rows).fill(WHOLE);
  const mid = Math.floor(cols / 2);
  const set = (c: number, r: number, v: number): void => {
    if (c >= 0 && c < cols && r >= 0 && r < rows) cells[r * cols + c] = v;
  };
  // A trail of cracks behind the shover; the rival is about to go into a hole.
  for (let c = mid - 3; c <= mid; c++) set(c, 1, CRACKED);
  set(mid + 1, 1, HOLE);
  for (const [c, r] of [
    [mid - 4, 0],
    [mid + 2, 2],
    [mid + 3, 1],
  ] as const) {
    set(c, r, CRACKED);
  }
  const old = new Float64Array(cells.length).fill(-1e9);
  const never = new Float64Array(cells.length).fill(Infinity);
  drawFloor(g, t, { geo, cells, crackedAt: old, brokeAt: old, giveAt: never, shudder: 0, doomed: () => false, planned: new Set(), now: 0 });
  const at = (c: number, r: number): [number, number] => [geo.x + (c + 0.5) * tile, geo.y + (r + 0.5) * tile];
  const size = tile * 0.95;
  const [ax, ay] = at(mid - 1, 1);
  const [bx, by] = at(mid, 1);
  drawShovePuff(g, ax + tile * 0.05, ay - tile * 0.1, tile * 0.9, 0, 0.3, playerColor('tangerine'));
  drawAvatar(g, { color: 'tangerine', body: 'round', face: 'cheeky', extra: 'none' }, ax - tile * 0.15, ay - tile * 0.25, size, { expression: 'happy' });
  drawAvatar(g, { color: 'teal', body: 'bean', face: 'wide', extra: 'cap' }, bx + tile * 0.35, by - tile * 0.2, size, { expression: 'hit', rotation: 0.35, scaleX: 1.1, scaleY: 0.9 });
}

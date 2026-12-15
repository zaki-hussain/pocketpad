// Twist Maze's drawing: the maze, its plates with their turn arrows, switches,
// the gate and the library card. Every colour that is not a player's comes
// from the theme. Positions are in tiles, turned into stage pixels by a Frame.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { DIRS, GATE, WALL, WIND_MS, TURN_MS } from './maze.ts';
import type { Maze, Plate, PlateDef } from './maze.ts';

type G = CanvasRenderingContext2D;

/** Where a maze sits on the stage: the top-left of tile (0, 0) and the tile size. */
export interface Frame {
  ox: number;
  oy: number;
  tile: number;
}

/** A plate's or switch's owner colour, or null when the owner is away and anyone may use it. */
export type OwnerColor = PlayerColor | null;

export const px = (f: Frame, x: number): number => f.ox + x * f.tile;
export const py = (f: Frame, y: number): number => f.oy + y * f.tile;

const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/** How far the frame round a maze reaches past its tiles, in stage pixels. */
export const framePad = (tile: number): number => Math.max(6, tile * 0.16);

// ---------------------------------------------------------------------------
// Floor, walls and the gate
// ---------------------------------------------------------------------------

/** The frame round the maze, the floor with its checks, and the gate tiles. */
export function drawFloor(g: G, t: ThemeTokens, f: Frame, maze: Maze, now: number): void {
  const w = maze.cols * f.tile;
  const h = maze.rows * f.tile;
  const pad = framePad(f.tile);
  g.beginPath();
  g.roundRect(f.ox - pad, f.oy - pad, w + pad * 2, h + pad * 2, t['radius-m']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.fillStyle = t['world-ground'];
  g.fillRect(f.ox, f.oy, w, h);
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r < maze.rows; r++) for (let c = r % 2; c < maze.cols; c += 2) g.fillRect(px(f, c), py(f, r), f.tile, f.tile);
  // The gate: a mat in the theme's `good` with chevrons pointing out of the maze.
  // (`world-item` is white in the light themes: no contrast on a cream floor.)
  for (let r = 0; r < maze.rows; r++) {
    for (let c = 0; c < maze.cols; c++) {
      if (maze.cells[r * maze.cols + c] !== GATE) continue;
      g.fillStyle = t.good;
      g.globalAlpha = 0.3;
      g.fillRect(px(f, c), py(f, r), f.tile, f.tile);
      g.globalAlpha = 1;
      const [ox, oy] = outward(maze, c, r);
      const shift = ((now / 900) % 1) * 0.22;
      g.strokeStyle = t.good;
      g.lineWidth = Math.max(2, f.tile * 0.08);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const k of [-0.18, 0.12]) {
        const cx = c + 0.5 + ox * (k + shift);
        const cy = r + 0.5 + oy * (k + shift);
        g.beginPath();
        g.moveTo(px(f, cx - ox * 0.12 - oy * 0.2), py(f, cy - oy * 0.12 - ox * 0.2));
        g.lineTo(px(f, cx + ox * 0.08), py(f, cy + oy * 0.08));
        g.lineTo(px(f, cx - ox * 0.12 + oy * 0.2), py(f, cy - oy * 0.12 + ox * 0.2));
        g.stroke();
      }
    }
  }
}

/** Which way is out of the maze from a gate tile: towards the nearest edge. */
function outward(maze: Maze, c: number, r: number): [number, number] {
  const d = [r, maze.cols - 1 - c, maze.rows - 1 - r, c];
  const k = d.indexOf(Math.min(...d));
  return DIRS[k] as [number, number];
}

/** The fixed walls: a flat top, a darker front face where a wall ends, and an outline. */
export function drawWalls(g: G, t: ThemeTokens, f: Frame, maze: Maze): void {
  const wall = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < maze.cols && r < maze.rows && maze.cells[r * maze.cols + c] === WALL;
  const depth = f.tile * 0.16;
  for (let r = 0; r < maze.rows; r++) {
    for (let c = 0; c < maze.cols; c++) {
      if (!wall(c, r)) continue;
      const x = px(f, c);
      const y = py(f, r);
      g.fillStyle = t['world-wall'];
      g.fillRect(x - 0.5, y - 0.5, f.tile + 1, f.tile + 1);
      if (!wall(c, r + 1) && r + 1 < maze.rows) {
        g.fillStyle = t['world-wall-edge'];
        g.fillRect(x - 0.5, y + f.tile - depth, f.tile + 1, depth);
      }
    }
  }
  g.lineWidth = Math.max(2, t['outline-width'] * (f.tile / 60));
  g.lineCap = 'round';
  g.strokeStyle = t['world-wall-edge'];
  g.beginPath();
  for (let r = 0; r < maze.rows; r++) {
    for (let c = 0; c < maze.cols; c++) {
      if (!wall(c, r)) continue;
      const x = px(f, c);
      const y = py(f, r);
      const s = f.tile;
      const open = (cc: number, rr: number): boolean => cc >= 0 && rr >= 0 && cc < maze.cols && rr < maze.rows && !wall(cc, rr) && maze.plateAt(cc, rr) < 0;
      const edge = (x0: number, y0: number, x1: number, y1: number): void => {
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
      };
      if (open(c - 1, r)) edge(x, y, x, y + s);
      if (open(c + 1, r)) edge(x + s, y, x + s, y + s);
      if (open(c, r - 1)) edge(x, y, x + s, y);
      if (open(c, r + 1)) edge(x, y + s, x + s, y + s);
    }
  }
  g.stroke();
}

// ---------------------------------------------------------------------------
// Plates
// ---------------------------------------------------------------------------

/** The plate's walls in its own frame, at its starting turn: corners and closed arms. */
function plateWalls(def: PlateDef): [number, number][] {
  const list: [number, number][] = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];
  DIRS.forEach(([dc, dr], k) => {
    if (!def.arms[k]) list.push([dc, dr]);
  });
  return list;
}

/** How far the turn arrows have run ahead: 0 at rest, up to a quarter during the wind-up and turn. */
function lead(plate: Plate, now: number): number {
  if (plate.state === 'wind') return easeInOut(Math.min(1, (now - plate.since) / WIND_MS));
  if (plate.state === 'turn') return 1;
  return 0;
}

export interface PlateLook {
  color: OwnerColor;
  /** Someone who may turn it stands on one of its switches: show where it would go. */
  armed: boolean;
}

/**
 * A plate: its square set into the wall, a round turning top tinted in the
 * owner's colour with its own walls, a rim in the owner's colour carrying two
 * arrows that show which way it turns, and while armed a ghost of where it
 * would go. During the wind-up it shakes and the arrows run ahead.
 */
export function drawPlate(g: G, t: ThemeTokens, f: Frame, maze: Maze, plate: Plate, look: PlateLook, now: number): void {
  const def = plate.def;
  const s = f.tile;
  const cx = px(f, def.c + 0.5);
  const cy = py(f, def.r + 0.5);
  const radius = 1.5 * s;
  const base = look.color?.base ?? t['world-line'];
  const dark = look.color?.dark ?? t['world-wall-edge'];
  const light = look.color?.light ?? t['world-ground-2'];
  const on = look.color?.on ?? t['world-wall-edge'];
  // The square: wall, where the round top does not reach.
  g.fillStyle = t['world-wall'];
  g.fillRect(cx - radius - 0.5, cy - radius - 0.5, radius * 2 + 1, radius * 2 + 1);

  const angle = maze.angle(plate, now);
  const wind = plate.state === 'wind' ? Math.min(1, (now - plate.since) / WIND_MS) : 0;
  const shake = wind > 0 ? Math.sin(now / 22) * s * 0.035 * (0.4 + wind) : 0;
  const lift = plate.state === 'turn' ? Math.sin(Math.min(1, (now - plate.since) / TURN_MS) * Math.PI) : 0;

  g.save();
  g.translate(cx + shake, cy);
  // A soft shadow while it lifts to turn.
  if (lift > 0) {
    g.beginPath();
    g.arc(s * 0.06 * lift, s * 0.1 * lift, radius, 0, TAU);
    g.fillStyle = t['world-shadow'];
    g.fill();
  }
  g.save();
  g.rotate(angle);
  g.beginPath();
  g.arc(0, 0, radius, 0, TAU);
  g.fillStyle = t['world-ground'];
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = light;
  g.globalAlpha = 0.55;
  g.fillRect(-radius, -radius, radius * 2, radius * 2);
  g.globalAlpha = 1;
  // Its walls.
  g.fillStyle = t['world-wall'];
  for (const [dc, dr] of plateWalls(def)) g.fillRect((dc - 0.5) * s - 0.5, (dr - 0.5) * s - 0.5, s + 1, s + 1);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = Math.max(2, t['outline-width'] * (s / 60));
  for (const [dc, dr] of plateWalls(def)) g.strokeRect((dc - 0.5) * s, (dr - 0.5) * s, s, s);
  g.restore();
  g.restore();

  // Where its path would go one turn on: a tint with a dashed edge.
  if (look.armed && plate.state === 'idle') {
    const open: [number, number][] = [[0, 0]];
    DIRS.forEach(([dc, dr], k) => {
      if (def.arms[k]) open.push([dc, dr]);
    });
    const isOpen = (c: number, r: number): boolean => open.some(([a, b]) => a === c && b === r);
    g.save();
    g.rotate(angle + def.dir * (Math.PI / 2));
    g.beginPath();
    g.arc(0, 0, radius, 0, TAU);
    g.clip();
    const pulse = 0.5 + 0.5 * Math.sin(now / 160);
    g.fillStyle = base;
    g.globalAlpha = 0.16 + 0.14 * pulse;
    for (const [dc, dr] of open) g.fillRect((dc - 0.5) * s, (dr - 0.5) * s, s, s);
    g.globalAlpha = 0.6 + 0.35 * pulse;
    g.beginPath();
    const seg = (x1: number, y1: number, x2: number, y2: number): void => {
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
    };
    for (const [dc, dr] of open) {
      const x0 = (dc - 0.5) * s;
      const y0 = (dr - 0.5) * s;
      if (!isOpen(dc, dr - 1)) seg(x0, y0, x0 + s, y0);
      if (!isOpen(dc, dr + 1)) seg(x0, y0 + s, x0 + s, y0 + s);
      if (!isOpen(dc - 1, dr)) seg(x0, y0, x0, y0 + s);
      if (!isOpen(dc + 1, dr)) seg(x0 + s, y0, x0 + s, y0 + s);
    }
    g.setLineDash([s * 0.14, s * 0.1]);
    g.lineWidth = Math.max(2, s * 0.07);
    g.strokeStyle = base;
    g.stroke();
    g.restore();
  }

  // The rim, and a glow while armed or turning.
  if (look.armed || plate.state !== 'idle') {
    g.beginPath();
    g.arc(0, 0, radius, 0, TAU);
    g.strokeStyle = light;
    g.globalAlpha = 0.6 + 0.3 * Math.sin(now / 120);
    g.lineWidth = s * 0.34;
    g.stroke();
    g.globalAlpha = 1;
  }
  g.beginPath();
  g.arc(0, 0, radius - s * 0.02, 0, TAU);
  g.strokeStyle = base;
  g.lineWidth = s * 0.16;
  g.stroke();
  g.beginPath();
  g.arc(0, 0, radius + s * 0.07, 0, TAU);
  g.strokeStyle = dark;
  g.lineWidth = Math.max(1.5, s * 0.035);
  g.stroke();
  if (!look.color) {
    // Open to anyone: a dashed ring over the rim.
    g.setLineDash([s * 0.14, s * 0.12]);
    g.strokeStyle = t['world-wall-edge'];
    g.lineWidth = s * 0.06;
    g.beginPath();
    g.arc(0, 0, radius - s * 0.02, 0, TAU);
    g.stroke();
    g.setLineDash([]);
  }

  // Two arrows on the rim, on the diagonals, running ahead during a turn.
  const arrowAt = (plate.rot * Math.PI) / 2 + Math.PI / 4 + def.dir * (Math.PI / 2) * lead(plate, now);
  for (const k of [0, Math.PI]) drawRimArrow(g, radius - s * 0.02, arrowAt + k, def.dir, s, on);
  g.restore();
}

/** A curved arrow along a circle of radius `r`, centred at angle `at`, pointing `dir` (1 clockwise). */
function drawRimArrow(g: G, r: number, at: number, dir: 1 | -1, s: number, color: string): void {
  const span = 0.55;
  const a0 = at - (dir * span) / 2;
  const a1 = at + (dir * span) / 2;
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = s * 0.07;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(0, 0, r, Math.min(a0, a1), Math.max(a0, a1));
  g.stroke();
  // The head: a triangle at a1, pointing along the circle.
  const hx = Math.cos(a1) * r;
  const hy = Math.sin(a1) * r;
  const tx = -Math.sin(a1) * dir;
  const ty = Math.cos(a1) * dir;
  const nx = Math.cos(a1);
  const ny = Math.sin(a1);
  const len = s * 0.2;
  const wid = s * 0.13;
  g.beginPath();
  g.moveTo(hx + tx * len * 0.7, hy + ty * len * 0.7);
  g.lineTo(hx - tx * len * 0.3 + nx * wid, hy - ty * len * 0.3 + ny * wid);
  g.lineTo(hx - tx * len * 0.3 - nx * wid, hy - ty * len * 0.3 - ny * wid);
  g.closePath();
  g.fill();
}

// ---------------------------------------------------------------------------
// Switches and their links
// ---------------------------------------------------------------------------

/** The dotted line from a switch to its plate's middle. */
export function drawLink(g: G, t: ThemeTokens, f: Frame, from: { x: number; y: number }, to: { x: number; y: number }, color: OwnerColor, strong: boolean): void {
  g.save();
  g.setLineDash([f.tile * 0.08, f.tile * 0.16]);
  g.lineCap = 'round';
  g.lineWidth = Math.max(2, f.tile * (strong ? 0.08 : 0.05));
  g.strokeStyle = color?.base ?? t['world-line'];
  g.globalAlpha = strong ? 0.95 : 0.45;
  g.beginPath();
  g.moveTo(px(f, from.x), py(f, from.y));
  g.lineTo(px(f, to.x), py(f, to.y));
  g.stroke();
  g.restore();
}

/** A switch: a round pad in the owner's colour with a turn arrow on it. Open switches are neutral with a dashed ring. */
export function drawSwitch(g: G, t: ThemeTokens, f: Frame, x: number, y: number, color: OwnerColor, dir: 1 | -1, armed: boolean, now: number): void {
  const s = f.tile;
  const cx = px(f, x);
  const cy = py(f, y);
  const r = s * 0.33;
  if (armed) {
    g.beginPath();
    g.arc(cx, cy, r + s * (0.1 + 0.04 * Math.sin(now / 110)), 0, TAU);
    g.fillStyle = color?.light ?? t['world-item'];
    g.globalAlpha = 0.8;
    g.fill();
    g.globalAlpha = 1;
  }
  // A low base, then the top.
  g.beginPath();
  g.arc(cx, cy + s * 0.05, r, 0, TAU);
  g.fillStyle = color?.dark ?? t['world-wall-edge'];
  g.fill();
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
  g.fillStyle = color?.base ?? t['world-line'];
  g.fill();
  g.lineWidth = Math.max(1.5, s * 0.04);
  g.strokeStyle = color?.dark ?? t['world-wall-edge'];
  if (!color) g.setLineDash([s * 0.08, s * 0.07]);
  g.stroke();
  g.setLineDash([]);
  g.save();
  g.translate(cx, cy);
  drawRimArrow(g, r * 0.55, -Math.PI / 2, dir, s * 0.6, color?.on ?? t['world-wall-edge']);
  drawRimArrow(g, r * 0.55, Math.PI / 2, dir, s * 0.6, color?.on ?? t['world-wall-edge']);
  g.restore();
}

// ---------------------------------------------------------------------------
// Around the maze
// ---------------------------------------------------------------------------

/**
 * One dot per player the gate waits for, filled in their colour while they
 * stand in it. They sit on the wall either end of the gate, where nobody
 * standing in it covers them: half at one end, the rest at the other, two
 * side by side on a tile. Without a wall there, over the gate.
 */
export function drawGateDots(g: G, t: ThemeTokens, f: Frame, maze: Maze, dots: (PlayerColor | null)[]): void {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let r = 0; r < maze.rows; r++) {
    for (let c = 0; c < maze.cols; c++) {
      if (maze.cells[r * maze.cols + c] !== GATE) continue;
      x0 = Math.min(x0, c);
      y0 = Math.min(y0, r);
      x1 = Math.max(x1, c + 1);
      y1 = Math.max(y1, r + 1);
    }
  }
  if (!Number.isFinite(x0) || dots.length === 0) return;
  // Along a row (gate in the top or bottom wall) or down a column.
  const [dx, dy] = outward(maze, x0, y0);
  const across = x1 - x0 > y1 - y0 || (x1 - x0 === y1 - y0 && dx === 0);
  const ends: [number, number][] = across
    ? [
        [x0 - 1, y0],
        [x1, y0],
      ]
    : [
        [x0, y0 - 1],
        [x0, y1],
      ];
  const wall = ([c, r]: [number, number]): boolean => c >= 0 && r >= 0 && c < maze.cols && r < maze.rows && maze.cells[r * maze.cols + c] === WALL && maze.plateAt(c, r) < 0;
  const size = Math.max(6, f.tile * 0.15);
  const dot = (x: number, y: number, color: PlayerColor | null): void => {
    g.beginPath();
    g.arc(x, y, size, 0, TAU);
    g.fillStyle = color ? color.base : t['world-ground'];
    g.fill();
    g.lineWidth = Math.max(1.5, size * 0.35);
    g.strokeStyle = color ? color.dark : t['world-wall-edge'];
    g.stroke();
  };
  if (ends.every(wall) && dots.length <= 4) {
    const first = Math.ceil(dots.length / 2);
    const groups = [dots.slice(0, first), dots.slice(first)];
    groups.forEach((group, k) => {
      const [c, r] = ends[k]!;
      group.forEach((color, i) => {
        // Side by side across the line, so each keeps half a tile from the gate.
        const off = (i - (group.length - 1) / 2) * f.tile * 0.4;
        dot(px(f, c + 0.5) + (across ? 0 : off), py(f, r + 0.5) + (across ? off : 0), color);
      });
    });
    return;
  }
  // Else along the wall just outside the gate, or failing that over the gate itself.
  const band: [number, number][] = [];
  for (let r = y0; r < y1; r++) for (let c = x0; c < x1; c++) band.push([c + dx, r + dy]);
  const out = band.every(wall);
  const gap = Math.min(f.tile * 0.36, ((across ? x1 - x0 : y1 - y0) * f.tile) / (dots.length + 0.5));
  const mx = px(f, (x0 + x1) / 2 + (out ? dx : 0));
  const my = py(f, (y0 + y1) / 2 + (out ? dy : 0));
  dots.forEach((color, i) => {
    const k = (i - (dots.length - 1) / 2) * gap;
    dot(across ? mx + k : mx, across ? my : my + k, color);
  });
}

/** A round badge with a word or a place on it, such as "1st", over an escaped copy. */
export function drawStamp(g: G, t: ThemeTokens, x: number, y: number, size: number, text: string, tone: 'good' | 'bad'): void {
  g.save();
  g.translate(x, y);
  g.rotate(-0.12);
  g.beginPath();
  g.arc(0, 0, size / 2, 0, TAU);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = size * 0.07;
  g.strokeStyle = t[tone];
  g.stroke();
  g.fillStyle = t.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${t['weight-display']} ${Math.round(size * (text.length > 3 ? 0.24 : 0.36))}px ${t['font-display']}`;
  g.fillText(text, 0, size * 0.03);
  g.restore();
}

/** The size of the votes chip: a turn-back arrow and one dot per vote needed, in a row or standing up. */
export function voteChipSize(size: number, need: number, upright: boolean): { w: number; h: number } {
  const long = size * (1.15 + need * 0.46);
  const short = size * 1.05;
  return upright ? { w: short, h: long } : { w: long, h: short };
}

/** Votes to start over: a chip with a turn-back arrow and dots, `votes` of `need` filled. (x, y) is its top-left. */
export function drawVoteChip(g: G, t: ThemeTokens, x: number, y: number, size: number, votes: number, need: number, upright: boolean): void {
  const { w, h } = voteChipSize(size, need, upright);
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(w, h) / 2);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = Math.max(2, size * 0.06);
  g.strokeStyle = t.warn;
  g.stroke();
  // The arrow, in the first square of the chip.
  g.translate(x + size * 0.525, y + size * 0.525);
  g.strokeStyle = t.warn;
  g.fillStyle = t.warn;
  g.lineWidth = size * 0.13;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(0, 0, size * 0.27, -Math.PI * 0.2, Math.PI * 1.25);
  g.stroke();
  g.beginPath();
  const a = -Math.PI * 0.2;
  const hx = Math.cos(a) * size * 0.27;
  const hy = Math.sin(a) * size * 0.27;
  g.moveTo(hx + size * 0.17, hy - size * 0.02);
  g.lineTo(hx - size * 0.05, hy - size * 0.2);
  g.lineTo(hx - size * 0.07, hy + size * 0.1);
  g.closePath();
  g.fill();
  for (let i = 0; i < need; i++) {
    const along = size * (0.68 + i * 0.46);
    g.beginPath();
    g.arc(upright ? 0 : along, upright ? along : 0, size * 0.16, 0, TAU);
    g.fillStyle = i < votes ? t.warn : t['surface-2'];
    g.fill();
    g.lineWidth = size * 0.05;
    g.strokeStyle = t.ink;
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const s = 150;
  // Checks, lined up on the plate.
  const cx = Math.round(W * 0.56 / s) * s + s / 2;
  const cy = 320;
  const x0 = ((cx - s / 2) % s) - s;
  const y0 = ((cy - s / 2) % s) - s;
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; y0 + r * s < 640; r++) {
    for (let c = 0; x0 + c * s < W; c++) if ((r + c) % 2 === 0) g.fillRect(x0 + c * s, y0 + r * s, s, s);
  }
  const block = (x: number, y: number, w: number, h: number): void => {
    g.fillStyle = t['world-wall'];
    g.fillRect(x, y, w, h);
    g.fillStyle = t['world-wall-edge'];
    g.fillRect(x, y + h - 18, w, 18);
    g.lineWidth = t['outline-width'] * 2.5;
    g.strokeStyle = t['world-wall-edge'];
    g.strokeRect(x, y, w, h);
  };
  // Walls either side of the plate's open arms.
  block(cx - s * 1.5, -20, s * 3, cy - s * 1.5 + 20);
  block(cx - s * 1.5, cy + s * 1.5, s * 3, 640);
  block(cx + s * 1.5, cy - s * 1.5 - 20, s * 1.2, s + 20);
  block(cx + s * 1.5, cy + s * 0.5, s * 1.2, s + 20);
  // A plate mid-turn in one player's colour, and its switch with its owner on it.
  const red = playerColor('cherry');
  const plateDef: PlateDef = { id: 'A', c: 0, r: 0, arms: [false, true, false, true], dir: 1, owner: 0 };
  const fake = { angle: () => 0.55 } as unknown as Maze;
  const plate: Plate = { def: plateDef, index: 0, rot: 0, state: 'turn', since: -TURN_MS / 2, until: TURN_MS / 2, readyAt: 0, by: null, riders: [], offsets: [] };
  const f: Frame = { ox: cx - s / 2, oy: cy - s / 2, tile: s };
  const pad = { x: (cx - s * 3.4) / s, y: cy / s };
  drawLink(g, t, { ox: 0, oy: 0, tile: s }, pad, { x: cx / s, y: cy / s }, red, true);
  drawPlate(g, t, f, fake, plate, { color: red, armed: false }, 0);
  drawSwitch(g, t, { ox: 0, oy: 0, tile: s }, pad.x, pad.y, red, 1, true, 0);
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, cx - s * 3.4, cy - s * 0.25, 230, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, cx + Math.cos(0.55) * s, cy - s * 0.25 + Math.sin(0.55) * s, 220, { expression: 'happy', rotation: 0.3 });
  g.restore();
}

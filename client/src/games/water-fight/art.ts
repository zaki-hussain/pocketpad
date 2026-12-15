// Water Fight's drawing: the garden, hedges, fountains, squirters, drops,
// splashes, towels and the rain. Every colour that is not a player's comes from
// the theme. Garden units throughout; the host scales the garden onto the stage.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import type { Vec2 } from '../../sdk/helpers.ts';
import { BASIN_R, HEDGE, PAVING_R, TILE, cellAt } from './garden.ts';
import type { Garden } from './garden.ts';
import type { Splash } from './world.ts';

type G = CanvasRenderingContext2D;
type Ramp = Pick<PlayerColor, 'base' | 'dark' | 'light'>;

// ---------------------------------------------------------------------------
// The garden
// ---------------------------------------------------------------------------

/** The lawn, its frame, the hedges and the fountains. */
export function drawGarden(g: G, t: ThemeTokens, garden: Garden, now: number): void {
  const { w, h } = garden;
  // A low hedge frame round the edge.
  g.beginPath();
  g.roundRect(-18, -18, w + 36, h + 36, t['radius-l']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, w, h);
  // Mown stripes.
  g.fillStyle = t['world-ground-2'];
  for (let c = 1; c < garden.cols; c += 2) g.fillRect(c * TILE, 0, TILE, h);

  for (const f of garden.fountains) drawPaving(g, t, f, now);
  drawHedges(g, t, garden);
  for (const f of garden.fountains) drawFountain(g, t, f, now);
}

function drawHedges(g: G, t: ThemeTokens, garden: Garden): void {
  const isHedge = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < garden.cols && r < garden.rows && cellAt(garden, c, r) === HEDGE;
  const tiles: { c: number; r: number }[] = [];
  for (let r = 0; r < garden.rows; r++) for (let c = 0; c < garden.cols; c++) if (isHedge(c, r)) tiles.push({ c, r });
  const inset = TILE * 0.1;
  const bump = TILE * 0.2;
  /**
   * One tile of hedge: a block that runs into its neighbours, with a scalloped
   * edge of round bushy bumps wherever it meets the lawn. `dy` shifts it down
   * (for the shadow and the dark underside); `grow` fattens it.
   */
  const tile = (c: number, r: number, dy: number, grow: number): void => {
    const x = c * TILE;
    const y = r * TILE + dy;
    const left = !isHedge(c - 1, r);
    const right = !isHedge(c + 1, r);
    const up = !isHedge(c, r - 1);
    const down = !isHedge(c, r + 1);
    const x0 = x + (left ? inset - grow : 0);
    const x1 = x + TILE - (right ? inset - grow : 0);
    const y0 = y + (up ? inset - grow : 0);
    const y1 = y + TILE - (down ? inset - grow : 0);
    g.rect(x0, y0, x1 - x0, y1 - y0);
    const circle = (cx: number, cy: number): void => {
      g.moveTo(cx + bump + grow, cy);
      g.arc(cx, cy, bump + grow, 0, TAU);
    };
    for (const k of [0.27, 0.73]) {
      if (up) circle(x + k * TILE, y0 + grow);
      if (down) circle(x + k * TILE, y1 - grow);
      if (left) circle(x0 + grow, y + k * TILE);
      if (right) circle(x1 - grow, y + k * TILE);
    }
  };
  const fill = (dx: number, dy: number, grow: number): void => {
    g.beginPath();
    for (const { c, r } of tiles) {
      g.save();
      g.translate(dx, 0);
      tile(c, r, dy, grow);
      g.restore();
    }
    g.fill();
  };
  // Shadow on the lawn, the dark underside, then the leafy top.
  g.fillStyle = t['world-shadow'];
  fill(5, 14, 0);
  g.fillStyle = t['world-wall-edge'];
  fill(0, 9, t['outline-width'] * 0.6);
  g.fillStyle = t['world-wall'];
  fill(0, 0, 0);
  // Leafy marks: small curls, scattered the same way every time.
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = t['outline-width'] * 0.8;
  g.lineCap = 'round';
  g.globalAlpha = 0.45;
  g.beginPath();
  for (const { c, r } of tiles) {
    for (let i = 0; i < 2; i++) {
      const s = (c * 31 + r * 17 + i * 13) % 11;
      const px = c * TILE + TILE * (0.25 + 0.5 * ((s % 4) / 3)) ;
      const py = r * TILE + TILE * (0.3 + 0.4 * i) + ((s % 3) - 1) * 4;
      g.moveTo(px - 7, py - 2);
      g.quadraticCurveTo(px - 2, py + 5, px + 6, py - 3);
    }
  }
  g.stroke();
  g.globalAlpha = 1;
}

/** The wet paving round a fountain: stand on it to refill. */
function drawPaving(g: G, t: ThemeTokens, f: Vec2, now: number): void {
  const line = t['outline-width'];
  g.beginPath();
  g.arc(f.x, f.y, PAVING_R, 0, TAU);
  g.fillStyle = t['world-line'];
  g.fill();
  g.lineWidth = line * 1.5;
  g.strokeStyle = t['world-wall-edge'];
  g.globalAlpha = 0.45;
  g.stroke();
  // Flagstones: a ring and spokes.
  g.lineWidth = line;
  g.beginPath();
  g.arc(f.x, f.y, (PAVING_R + BASIN_R) / 2 + 6, 0, TAU);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + 0.2;
    g.moveTo(f.x + Math.cos(a) * (BASIN_R + 4), f.y + Math.sin(a) * (BASIN_R + 4));
    g.lineTo(f.x + Math.cos(a) * (PAVING_R - 4), f.y + Math.sin(a) * (PAVING_R - 4));
  }
  g.globalAlpha = 0.25;
  g.stroke();
  // Wet patches that shimmer.
  g.fillStyle = t['world-item'];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.37 + 0.4;
    const d = BASIN_R + 18 + (i % 3) * 12;
    g.globalAlpha = 0.25 + 0.15 * Math.sin(now / 400 + i);
    g.beginPath();
    g.ellipse(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d, 10, 5, a, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}

/** A stone basin of foamy water with a bubbling jet. */
function drawFountain(g: G, t: ThemeTokens, f: Vec2, now: number): void {
  const line = t['outline-width'] * 1.5;
  // The rim, seen a little from the front.
  g.beginPath();
  g.arc(f.x, f.y + 8, BASIN_R, 0, TAU);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.beginPath();
  g.arc(f.x, f.y, BASIN_R, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // The water.
  const inner = BASIN_R - 10;
  g.beginPath();
  g.arc(f.x, f.y, inner, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = t['world-line'];
  g.lineWidth = line;
  for (let i = 0; i < 3; i++) {
    const k = (now / 1400 + i / 3) % 1;
    g.globalAlpha = 0.9 * (1 - k);
    g.beginPath();
    g.arc(f.x, f.y, 6 + k * inner, 0, TAU);
    g.stroke();
  }
  g.restore();
  g.globalAlpha = 1;
  // The jet: a bubbling column and drops falling back.
  const bob = Math.sin(now / 130) * 3;
  g.fillStyle = t['world-item'];
  g.strokeStyle = t['world-line'];
  g.lineWidth = t['outline-width'];
  for (let i = 0; i < 4; i++) {
    const r = 9 - i * 1.6;
    g.beginPath();
    g.arc(f.x, f.y - 8 - i * 11 + bob * (i / 3), r, 0, TAU);
    g.fill();
    g.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const k = (now / 700 + i / 4) % 1;
    const a = i * (TAU / 4) + 0.6;
    const x = f.x + Math.cos(a) * k * (inner - 6);
    const y = f.y - 44 + k * 40 + k * k * 10 + Math.sin(a) * k * (inner - 10) * 0.5;
    g.globalAlpha = 1 - k * 0.6;
    g.beginPath();
    g.arc(x, y, 4, 0, TAU);
    g.fill();
    g.stroke();
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

/** The darker wet ground and puddle under a player, growing as they soak. `wet` is 0 to 1. */
export function drawPuddle(g: G, t: ThemeTokens, x: number, y: number, wet: number): void {
  const rx = 26 + 24 * wet;
  g.beginPath();
  g.ellipse(x + 3, y + 22, rx, rx * 0.36, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  if (wet <= 0.05) return;
  g.globalAlpha = Math.min(1, wet * 1.4);
  g.fill();
  // A glint on the water.
  g.beginPath();
  g.ellipse(x - rx * 0.35, y + 20, rx * 0.22, rx * 0.06, 0, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.7 * wet;
  g.fill();
  g.globalAlpha = 1;
}

/** Drops running off a wet player. */
export function drawDrips(g: G, t: ThemeTokens, x: number, y: number, wet: number, now: number, seed: number): void {
  const count = Math.ceil(wet * 4);
  g.fillStyle = t['world-item'];
  g.strokeStyle = t.outline;
  g.lineWidth = t['outline-width'] * 0.5;
  for (let i = 0; i < count; i++) {
    const k = (now / 650 + i * 0.37 + seed * 0.11) % 1;
    const dx = ((i * 41 + seed * 17) % 44) - 22;
    g.globalAlpha = 1 - k;
    g.beginPath();
    g.arc(x + dx, y - 14 + k * 34, 4, 0, TAU);
    g.fill();
    g.stroke();
  }
  g.globalAlpha = 1;
}

/**
 * A chunky toy squirter pointing along `facing`, held at (x, y). Its bulb shows
 * the water left (`full`, 0 to 1); it jolts while squirting.
 */
export function drawSquirter(g: G, t: ThemeTokens, x: number, y: number, facing: number, color: Ramp, full: number, squirting: boolean, now: number): void {
  const line = t['outline-width'] * 1.3;
  const kick = squirting ? Math.sin(now / 25) * 1.5 : 0;
  g.save();
  g.translate(x, y);
  g.rotate(facing);
  g.translate(kick, 0);
  // Barrel and nozzle.
  g.beginPath();
  g.roundRect(8, -8, 28, 16, 7);
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = color.dark;
  g.stroke();
  g.beginPath();
  g.roundRect(34, -4.5, 13, 9, 3);
  g.fillStyle = color.dark;
  g.fill();
  // The bulb: clear, with the water left inside.
  g.beginPath();
  g.arc(16, 0, 11, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.stroke();
  if (full > 0) {
    g.beginPath();
    g.arc(16, 0, 8 * Math.sqrt(full), 0, TAU);
    g.fillStyle = color.light;
    g.fill();
  }
  g.restore();
}

/**
 * The tank as a row of small dots in the player's colour, like the pips on
 * their phone; an empty one is a ring. Drawn on the meters' pill (`surface`),
 * so the rings are in its ink, which reads on it in every theme.
 */
export function drawTankDots(g: G, t: ThemeTokens, x: number, y: number, filled: number, total: number, color: Ramp): void {
  const r = 5;
  const gap = 13;
  const left = x - ((total - 1) * gap) / 2;
  g.save();
  g.lineWidth = t['outline-width'] * 0.7;
  g.fillStyle = color.base;
  for (let i = 0; i < total; i++) {
    g.beginPath();
    g.arc(left + i * gap, y, r, 0, TAU);
    if (i < filled) {
      g.fill();
      g.strokeStyle = t.ink;
      g.globalAlpha = 0.6;
      g.stroke();
      g.globalAlpha = 1;
    } else {
      g.strokeStyle = t['ink-soft'];
      g.stroke();
    }
  }
  g.restore();
}

function heartPath(g: G, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x, y + s * 0.42);
  g.bezierCurveTo(x - s * 0.62, y + s * 0.02, x - s * 0.5, y - s * 0.52, x, y - s * 0.2);
  g.bezierCurveTo(x + s * 0.5, y - s * 0.52, x + s * 0.62, y + s * 0.02, x, y + s * 0.42);
  g.closePath();
}

/**
 * How dry a player still is: `total` hearts, draining from the right as they
 * soak (`dry` hearts left, fractions shown as a part-filled heart). The last
 * heart pulses in the warning colour.
 */
export function drawHearts(g: G, t: ThemeTokens, x: number, y: number, dry: number, total: number, color: Ramp, now: number): void {
  const s = 18;
  const gap = 20;
  const left = x - ((total - 1) * gap) / 2;
  const last = dry <= 1 && dry > 0;
  g.save();
  g.lineWidth = t['outline-width'] * 0.7;
  for (let i = 0; i < total; i++) {
    const cx = left + i * gap;
    const fill = Math.max(0, Math.min(1, dry - i));
    const pulse = last && i === 0 ? 1 + 0.15 * Math.sin(now / 110) : 1;
    heartPath(g, cx, y, s * pulse);
    // On the pill: an empty heart in its soft ink, a full one edged in its ink.
    g.strokeStyle = fill > 0 ? t.ink : t['ink-soft'];
    g.globalAlpha = fill > 0 ? 0.6 : 1;
    g.stroke();
    if (fill <= 0) continue;
    g.save();
    heartPath(g, cx, y, s * pulse);
    g.clip();
    g.globalAlpha = 1;
    g.fillStyle = last ? t.warn : color.base;
    // Drains from the top down.
    g.fillRect(cx - s, y + s * 0.5 - s * fill, s * 2, s * fill + 1);
    g.restore();
  }
  g.restore();
}

/**
 * Under a player: their tank as dots and how dry they are as hearts, on a pill
 * of the theme's `surface`, so both read over a hedge, the lawn or the rain,
 * and the empty ones (in its ink) in a dark theme too. (x, y) is the middle of
 * the dots; the pill runs from 12 above it to 34 below.
 */
export function drawMeters(g: G, t: ThemeTokens, x: number, y: number, pips: number, totalPips: number, dry: number, hearts: number, color: Ramp, now: number): void {
  g.beginPath();
  g.roundRect(x - 60, y - 12, 120, 46, 14);
  g.fillStyle = t.surface;
  g.globalAlpha = 0.85;
  g.fill();
  g.globalAlpha = 1;
  drawTankDots(g, t, x, y, pips, totalPips, color);
  drawHearts(g, t, x, y + 20, dry, hearts, color, now);
}

// ---------------------------------------------------------------------------
// Drops, splashes, towels, rain
// ---------------------------------------------------------------------------

export function drawDrop(g: G, t: ThemeTokens, x: number, y: number, vx: number, vy: number, color: Pick<PlayerColor, 'base' | 'dark'>): void {
  const speed = Math.hypot(vx, vy) || 1;
  const ux = vx / speed;
  const uy = vy / speed;
  g.fillStyle = color.base;
  for (let i = 2; i >= 1; i--) {
    g.globalAlpha = 0.55 - i * 0.15;
    g.beginPath();
    g.arc(x - ux * i * 9, y - uy * i * 9, 7 - i * 1.6, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(x, y, 7, 0, TAU);
  g.fill();
  g.lineWidth = t['outline-width'] * 0.7;
  g.strokeStyle = color.dark;
  g.stroke();
  g.beginPath();
  g.arc(x - 2.2, y - 2.4, 2.2, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
}

export function drawSplash(g: G, t: ThemeTokens, s: Splash, now: number, color: Pick<PlayerColor, 'base'> | null): void {
  const age = (now - s.at) / 1000;
  if (s.kind === 'soaked') {
    const k = Math.min(1, age / 0.8);
    if (k >= 1) return;
    g.beginPath();
    g.arc(s.x, s.y + 10, 24 + 70 * k, 0, TAU);
    g.lineWidth = t['outline-width'] * 3.4 * (1 - k);
    g.strokeStyle = t['world-item'];
    g.globalAlpha = 1 - k;
    g.stroke();
    g.fillStyle = t['world-item'];
    g.strokeStyle = t.outline;
    g.lineWidth = t['outline-width'] * 0.7;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + 0.2;
      const d = 20 + 70 * k;
      g.beginPath();
      g.arc(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d * 0.7 - 50 * k * (1 - k), 8 * (1 - k) + 2, 0, TAU);
      g.fill();
      g.stroke();
    }
    g.globalAlpha = 1;
    return;
  }
  if (s.kind === 'towel') {
    const k = Math.min(1, age / 0.35);
    if (k >= 1) return;
    g.beginPath();
    g.arc(s.x, s.y, 26 + 26 * k, 0, TAU);
    g.fillStyle = t['world-item'];
    g.globalAlpha = 0.75 * (1 - k);
    g.fill();
    g.globalAlpha = 1;
    return;
  }
  // A drop landing: a ring and a few flecks, in the drop's colour (white into a fountain).
  const k = Math.min(1, age / 0.45);
  if (k >= 1) return;
  const ink = s.kind === 'basin' || !color ? t['world-item'] : color.base;
  g.globalAlpha = 0.85 * (1 - k);
  g.beginPath();
  g.arc(s.x, s.y, 4 + 12 * k, 0, TAU);
  g.lineWidth = t['outline-width'];
  g.strokeStyle = ink;
  g.stroke();
  g.fillStyle = ink;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + s.x * 0.1;
    const d = 6 + 16 * k;
    g.beginPath();
    g.arc(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, 2.6 * (1 - k) + 0.6, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}

/** A folded, striped beach towel lying on the lawn; it blinks for its last three seconds. */
export function drawTowel(g: G, t: ThemeTokens, x: number, y: number, age: number, leftMs: number): void {
  if (leftMs < 3000 && Math.floor(leftMs / 150) % 2 === 0) return;
  const grow = Math.min(1, age / 250);
  const bob = Math.sin(age / 260) * 3;
  const w = 52 * grow;
  const h = 34 * grow;
  g.beginPath();
  g.ellipse(x, y + 20, w * 0.55, h * 0.32, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  g.save();
  g.translate(x, y + bob - 4);
  g.rotate(-0.12);
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, 7 * grow);
  g.fillStyle = t['world-item'];
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = t['world-line'];
  for (const sx of [-0.3, 0, 0.3]) g.fillRect(sx * w - w * 0.06, -h / 2, w * 0.12, h);
  g.restore();
  g.lineWidth = t['outline-width'] * 1.4;
  g.strokeStyle = t.outline;
  g.stroke();
  // The fold.
  g.beginPath();
  g.moveTo(-w / 2, h * 0.1);
  g.lineTo(w / 2, h * 0.1);
  g.globalAlpha = 0.4;
  g.stroke();
  g.restore();
  g.globalAlpha = 1;
}

/**
 * Rain over the garden, in two layers: `ground` darkens the yard and rings the
 * lawn (under the players), `sky` is the falling streaks (over them). `k` fades
 * it in, 0 to 1.
 */
export function drawRain(g: G, t: ThemeTokens, w: number, h: number, now: number, k: number, layer: 'ground' | 'sky'): void {
  if (k <= 0) return;
  g.save();
  if (layer === 'ground') {
    g.fillStyle = t['world-shadow'];
    g.globalAlpha = 0.9 * k;
    g.fillRect(-18, -18, w + 36, h + 36);
    g.strokeStyle = t['world-item'];
    g.lineWidth = t['outline-width'] * 0.7;
    for (let i = 0; i < 26; i++) {
      const cycle = now / 900 + i * 0.137;
      const phase = cycle % 1;
      const n = Math.floor(cycle);
      const rx = ((i * 271 + n * 113) % 997) / 997;
      const ry = ((i * 619 + n * 389) % 991) / 991;
      g.globalAlpha = 0.7 * (1 - phase) * k;
      g.beginPath();
      g.ellipse(rx * w, ry * h, 4 + 16 * phase, (4 + 16 * phase) * 0.45, 0, 0, TAU);
      g.stroke();
    }
  } else {
    g.strokeStyle = t['world-item'];
    g.lineWidth = t['outline-width'];
    g.lineCap = 'round';
    g.globalAlpha = 0.45 * k;
    g.beginPath();
    for (let i = 0; i < 120; i++) {
      const x = ((i * 157.3) % (w + 200)) - 100;
      const y = ((now * 1.3 + i * 89.7) % (h + 120)) - 60;
      g.moveTo(x, y);
      g.lineTo(x - 7, y + 24);
    }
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
  g.fillStyle = t['world-ground-2'];
  for (let x = TILE; x < W; x += TILE * 2) g.fillRect(x, 0, TILE, 640);
  const garden: Garden = {
    cols: Math.ceil(W / TILE),
    rows: 10,
    w: W,
    h: 640,
    cells: new Uint8Array(Math.ceil(W / TILE) * 10),
    fountains: [{ x: W * 0.5, y: 430 }],
    spawns: [],
  };
  const hedgeCol = Math.floor((W * 0.5) / TILE) - 1;
  for (const [c, r] of [
    [hedgeCol, 1],
    [hedgeCol + 1, 1],
    [hedgeCol + 2, 1],
  ] as const) {
    garden.cells[r * garden.cols + c] = HEDGE;
  }
  g.save();
  g.translate(0, 0);
  drawPaving(g, t, garden.fountains[0]!, 400);
  drawHedges(g, t, garden);
  drawFountain(g, t, garden.fountains[0]!, 400);
  g.restore();

  const red = playerColor('cherry');
  const blue = playerColor('sky');
  const a = { x: W * 0.2, y: 330 };
  const b = { x: W * 0.8, y: 290 };
  g.save();
  g.scale(2, 2);
  drawPuddle(g, t, a.x / 2, a.y / 2, 0.1);
  drawPuddle(g, t, b.x / 2, b.y / 2, 0.8);
  g.restore();
  const aim = Math.atan2(b.y - a.y, b.x - a.x);
  for (let i = 0; i < 7; i++) {
    const d = 120 + i * 48;
    drawDropScaled(g, t, a.x + Math.cos(aim) * d, a.y + Math.sin(aim) * d + Math.sin(i) * 6, aim, red);
  }
  for (let i = 0; i < 3; i++) {
    const d = 120 + i * 48;
    drawDropScaled(g, t, b.x - Math.cos(aim) * d, b.y - Math.sin(aim) * d, aim + Math.PI, blue);
  }
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, a.x, a.y, 130, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, b.x, b.y, 130, { expression: 'hit', flip: true });
  g.save();
  g.translate(a.x, a.y + 26);
  g.scale(2.2, 2.2);
  drawSquirter(g, t, 0, 0, aim, red, 0.7, true, 0);
  g.restore();
  g.save();
  g.translate(b.x, b.y + 26);
  g.scale(2.2, 2.2);
  drawSquirter(g, t, 0, 0, aim + Math.PI, blue, 0.2, false, 0);
  drawDrips(g, t, 0, -20, 0.9, 300, 3);
  g.restore();
  g.restore();
}

function drawDropScaled(g: G, t: ThemeTokens, x: number, y: number, angle: number, color: PlayerColor): void {
  g.save();
  g.translate(x, y);
  g.scale(2, 2);
  drawDrop(g, t, 0, 0, Math.cos(angle), Math.sin(angle), color);
  g.restore();
}

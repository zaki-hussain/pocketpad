// Crown Grab's drawing: the courtyard, the crown, the little effects and the
// library card. Every colour that is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { CENTRE, FLOOR } from './courts.ts';
import type { Court, Obstacle } from './courts.ts';
import type { Burst } from './world.ts';

type G = CanvasRenderingContext2D;

/** How wide the crown is drawn at rest. It grows with its weight. */
export const CROWN_SIZE = 54;

// ---------------------------------------------------------------------------
// The courtyard
// ---------------------------------------------------------------------------

/** The floor, its low wall and the obstacles. `glow` (0 to 1) lights the wall in the final stretch. */
export function drawCourt(g: G, t: ThemeTokens, court: Court, glow: number): void {
  const line = t['outline-width'];
  // The low wall round the floor.
  g.beginPath();
  g.roundRect(FLOOR.x - 20, FLOOR.y - 20, FLOOR.w + 40, FLOOR.h + 40, t['radius-l']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  if (glow > 0) {
    g.lineWidth = 10;
    g.strokeStyle = t.warn;
    g.globalAlpha = glow;
    g.stroke();
    g.globalAlpha = 1;
  }
  g.fillStyle = t['world-ground'];
  g.fillRect(FLOOR.x, FLOOR.y, FLOOR.w, FLOOR.h);

  // Each courtyard has its own floor.
  g.save();
  g.beginPath();
  g.rect(FLOOR.x, FLOOR.y, FLOOR.w, FLOOR.h);
  g.clip();
  g.fillStyle = t['world-ground-2'];
  if (court.id === 'hall') {
    const tile = 80;
    for (let r = 0; r * tile < FLOOR.h; r++) for (let c = r % 2; c * tile < FLOOR.w; c += 2) g.fillRect(FLOOR.x + c * tile, FLOOR.y + r * tile, tile, tile);
  } else if (court.id === 'garden') {
    const band = 90;
    for (let c = 0; c * band < FLOOR.w; c += 2) g.fillRect(FLOOR.x + c * band, FLOOR.y, band, FLOOR.h);
  } else {
    const tile = 160;
    for (let r = 0; r * tile < FLOOR.h; r++) for (let c = r % 2; c * tile < FLOOR.w; c += 2) g.fillRect(FLOOR.x + c * tile, FLOOR.y + r * tile, tile, tile);
    g.strokeStyle = t['world-line'];
    g.lineWidth = line;
    g.beginPath();
    for (let x = FLOOR.x; x <= FLOOR.x + FLOOR.w; x += tile / 2) {
      g.moveTo(x, FLOOR.y);
      g.lineTo(x, FLOOR.y + FLOOR.h);
    }
    for (let y = FLOOR.y; y <= FLOOR.y + FLOOR.h; y += tile / 2) {
      g.moveTo(FLOOR.x, y);
      g.lineTo(FLOOR.x + FLOOR.w, y);
    }
    g.stroke();
  }
  g.restore();

  // A ring on the floor round the cushion.
  g.beginPath();
  g.arc(CENTRE.x, CENTRE.y, 110, 0, TAU);
  g.lineWidth = line * 2;
  g.strokeStyle = t['world-line'];
  g.stroke();

  for (const o of court.obstacles) drawObstacle(g, t, o);
}

function drawObstacle(g: G, t: ThemeTokens, o: Obstacle): void {
  const line = t['outline-width'] * 2;
  if (o.look === 'corner') {
    // A corner walled off: the low wall comes in, rounded on its inner corner.
    const left = o.x <= FLOOR.x;
    const top = o.y <= FLOOR.y;
    const r = t['radius-l'];
    g.beginPath();
    g.roundRect(o.x, o.y, o.w, o.h, [!left && !top ? r : 0, left && !top ? r : 0, left && top ? r : 0, !left && top ? r : 0]);
    g.fillStyle = t['world-wall-edge'];
    g.fill();
    return;
  }
  if (o.shape === 'circle') {
    g.beginPath();
    g.ellipse(o.x + 6, o.y + 12, o.r, o.r * 0.85, 0, 0, TAU);
    g.fillStyle = t['world-shadow'];
    g.fill();
    g.beginPath();
    g.arc(o.x, o.y, o.r, 0, TAU);
    g.fillStyle = t['world-wall'];
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
    // The top of the pillar: a ring and a shine.
    g.beginPath();
    g.arc(o.x, o.y, o.r * 0.62, 0, TAU);
    g.lineWidth = line * 0.6;
    g.globalAlpha = 0.6;
    g.stroke();
    g.beginPath();
    g.arc(o.x - o.r * 0.3, o.y - o.r * 0.3, o.r * 0.18, 0, TAU);
    g.fillStyle = t['world-ground-2'];
    g.globalAlpha = 0.35;
    g.fill();
    g.globalAlpha = 1;
    return;
  }
  // Rectangles: a shadow first.
  g.beginPath();
  g.roundRect(o.x + 6, o.y + 12, o.w, o.h, t['radius-s']);
  g.fillStyle = t['world-shadow'];
  g.fill();
  if (o.look === 'hedge') {
    // A bushy row: overlapping round clumps, set a little off the middle in turn.
    // Outlines first, then fills over them, so only the outer edge shows.
    const across = o.w >= o.h;
    const long = across ? o.w : o.h;
    const short = across ? o.h : o.w;
    const r = short / 2 + 8;
    const count = Math.max(3, Math.round(long / (r * 0.95)));
    const clumps: [number, number, number][] = [];
    for (let i = 0; i < count; i++) {
      const along = r * 0.8 + (i / (count - 1)) * (long - r * 1.6);
      const off = (i % 2 === 0 ? -1 : 1) * r * 0.22;
      const size = r * (i % 2 === 0 ? 1 : 0.9);
      clumps.push(across ? [o.x + along, o.y + o.h / 2 + off, size] : [o.x + o.w / 2 + off, o.y + along, size]);
    }
    g.strokeStyle = t['world-wall-edge'];
    g.lineWidth = line * 2;
    for (const [x, y, cr] of clumps) {
      g.beginPath();
      g.arc(x, y, cr, 0, TAU);
      g.stroke();
    }
    g.fillStyle = t['world-wall'];
    for (const [x, y, cr] of clumps) {
      g.beginPath();
      g.arc(x, y, cr, 0, TAU);
      g.fill();
    }
    // A light edge on each clump, like leaves catching the light.
    g.strokeStyle = t['world-ground-2'];
    g.lineWidth = line * 0.7;
    g.lineCap = 'round';
    g.globalAlpha = 0.35;
    for (const [x, y, cr] of clumps) {
      g.beginPath();
      g.arc(x, y, cr * 0.62, Math.PI * 1.05, Math.PI * 1.45);
      g.stroke();
    }
    g.globalAlpha = 1;
    return;
  }
  // A planter: a box with a bush in it.
  g.beginPath();
  g.roundRect(o.x, o.y, o.w, o.h, t['radius-s']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.beginPath();
  g.roundRect(o.x + 12, o.y + 12, o.w - 24, o.h - 24, t['radius-s'] / 2);
  g.fillStyle = t['world-line'];
  g.fill();
  const cx = o.x + o.w / 2;
  const cy = o.y + o.h / 2;
  const leaf = o.w * 0.2;
  const leaves: [number, number][] = [
    [-0.6, -0.4],
    [0.6, -0.4],
    [-0.5, 0.55],
    [0.5, 0.55],
    [0, 0],
  ];
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = line;
  g.fillStyle = t['world-wall'];
  for (const [dx, dy] of leaves) {
    g.beginPath();
    g.arc(cx + dx * leaf, cy + dy * leaf, leaf, 0, TAU);
    g.fill();
    g.stroke();
  }
}

/** The cushion in the middle, where the crown starts each round. */
export function drawCushion(g: G, t: ThemeTokens): void {
  const s = 64;
  g.beginPath();
  g.ellipse(CENTRE.x + 4, CENTRE.y + 10, s * 0.62, s * 0.4, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  g.beginPath();
  g.roundRect(CENTRE.x - s / 2, CENTRE.y - s / 2 + 8, s, s - 16, 18);
  g.fillStyle = t['world-line'];
  g.fill();
  g.lineWidth = t['outline-width'] * 1.4;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // A tuft in the middle and tassels at the corners.
  g.fillStyle = t['world-wall-edge'];
  for (const [dx, dy] of [
    [0, 0],
    [-s / 2, -s / 2 + 8],
    [s / 2, -s / 2 + 8],
    [-s / 2, s / 2 - 8],
    [s / 2, s / 2 - 8],
  ] as const) {
    g.beginPath();
    g.arc(CENTRE.x + dx, CENTRE.y + dy, dx === 0 ? 4 : 5, 0, TAU);
    g.fill();
  }
}

// ---------------------------------------------------------------------------
// The crown
// ---------------------------------------------------------------------------

export interface CrownLook {
  /** 0 to 1: rays behind the crown, for the leader. */
  rays?: number;
  /** 0 to 1: how strongly the rays pulse (the final stretch). */
  pulse?: number;
  /** Radians of tilt. */
  tilt?: number;
  alpha?: number;
  /** A band round the crown in this colour (the holder's), keylined, so it reads on any floor. */
  band?: string;
}

/** A crown centred on (x, y), `size` px wide. */
export function drawCrown(g: G, t: ThemeTokens, x: number, y: number, size: number, now: number, look: CrownLook = {}): void {
  const s = size;
  g.save();
  g.globalAlpha = look.alpha ?? 1;
  g.translate(x, y);
  const rays = look.rays ?? 0;
  if (rays > 0) {
    const pulse = look.pulse ?? 0;
    const grow = 1 + pulse * (0.25 + 0.25 * Math.sin(now / 110));
    const spin = now / 1600;
    // A soft glow, then the rays.
    g.beginPath();
    g.arc(0, 0, s * 0.75 * grow, 0, TAU);
    g.fillStyle = t.warn;
    g.globalAlpha = (look.alpha ?? 1) * rays * (0.22 + pulse * 0.12);
    g.fill();
    g.globalAlpha = (look.alpha ?? 1) * rays * (0.75 + pulse * 0.2);
    const count = 10;
    for (let i = 0; i < count; i++) {
      const a = spin + (i / count) * TAU;
      const len = s * (i % 2 === 0 ? 1.15 : 0.85) * grow;
      g.beginPath();
      g.moveTo(Math.cos(a - 0.13) * s * 0.3, Math.sin(a - 0.13) * s * 0.3);
      g.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      g.lineTo(Math.cos(a + 0.13) * s * 0.3, Math.sin(a + 0.13) * s * 0.3);
      g.closePath();
      g.fill();
    }
    g.globalAlpha = look.alpha ?? 1;
  }
  g.rotate(look.tilt ?? 0);
  const w = s;
  const h = s * 0.7;
  const top = -h / 2;
  const base = h / 2;
  const band = h * 0.3;
  // Three points on a band.
  g.beginPath();
  g.moveTo(-w / 2, base);
  g.lineTo(-w / 2, top + h * 0.12);
  g.lineTo(-w / 4, top + h * 0.48);
  g.lineTo(0, top);
  g.lineTo(w / 4, top + h * 0.48);
  g.lineTo(w / 2, top + h * 0.12);
  g.lineTo(w / 2, base);
  g.closePath();
  const edge = Math.max(2, t['outline-width'] * (s / 46));
  g.lineJoin = 'round';
  if (look.band) {
    // The band sits outside the crown's own outline, with a keyline outside it.
    const ring = Math.max(3, s * 0.07);
    g.lineWidth = edge + ring * 2 + edge * 1.5;
    g.strokeStyle = t.outline;
    g.stroke();
    g.lineWidth = edge + ring * 2;
    g.strokeStyle = look.band;
    g.stroke();
  }
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = edge;
  g.strokeStyle = t.outline;
  g.stroke();
  // The band, darker, and a shine.
  g.beginPath();
  g.rect(-w / 2, base - band, w, band);
  g.fillStyle = t.outline;
  g.globalAlpha = (look.alpha ?? 1) * 0.22;
  g.fill();
  g.globalAlpha = look.alpha ?? 1;
  g.beginPath();
  g.moveTo(-w / 2 + s * 0.1, top + h * 0.3);
  g.lineTo(-w / 2 + s * 0.1, base - band - s * 0.06);
  g.lineWidth = Math.max(2, s * 0.06);
  g.lineCap = 'round';
  g.strokeStyle = t['world-item'];
  g.globalAlpha = (look.alpha ?? 1) * 0.7;
  g.stroke();
  g.globalAlpha = look.alpha ?? 1;
  // Balls on the points and a jewel on the band.
  for (const [px, py] of [
    [-w / 2, top + h * 0.12],
    [0, top],
    [w / 2, top + h * 0.12],
  ] as const) {
    g.beginPath();
    g.arc(px, py, s * 0.08, 0, TAU);
    g.fillStyle = t['world-item'];
    g.fill();
    g.lineWidth = Math.max(1.5, s * 0.04);
    g.strokeStyle = t.outline;
    g.stroke();
  }
  g.beginPath();
  g.arc(0, base - band / 2, s * 0.09, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.stroke();
  g.restore();
}

/** A soft pool of light under the holder's feet. */
export function drawSpotlight(g: G, t: ThemeTokens, x: number, y: number, size: number): void {
  g.beginPath();
  g.ellipse(x, y, size, size * 0.42, 0, 0, TAU);
  g.fillStyle = t.warn;
  g.globalAlpha = 0.28;
  g.fill();
  g.beginPath();
  g.ellipse(x, y, size * 0.7, size * 0.3, 0, 0, TAU);
  g.globalAlpha = 0.3;
  g.fill();
  g.globalAlpha = 1;
}

/**
 * The grace: a ring round the holder that drains, with sparkles running round it.
 * `boost` (1 or more) is how many times the usual grace it is: a holder far
 * behind in the final stretch gets a wider ring with more sparkles.
 */
export function drawGrace(g: G, t: ThemeTokens, x: number, y: number, left: number, now: number, boost = 1): void {
  const more = Math.max(0, boost - 1);
  const r = 50 + 10 * more;
  const end = -Math.PI / 2 + TAU * Math.max(0, Math.min(1, left));
  g.save();
  g.lineCap = 'round';
  g.lineWidth = 7 + 5 * more;
  g.strokeStyle = t.warn;
  g.globalAlpha = 0.25;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.stroke();
  g.globalAlpha = 0.95;
  g.beginPath();
  g.arc(x, y, r, -Math.PI / 2, end);
  g.stroke();
  g.fillStyle = t['world-item'];
  g.strokeStyle = t.outline;
  g.lineWidth = 1.5;
  const count = 3 + Math.round(more * 2);
  for (let i = 0; i < count; i++) {
    const a = now / 180 + (i * TAU) / count;
    g.globalAlpha = 0.9;
    sparkle(g, x + Math.cos(a) * r, y + Math.sin(a) * r, 7 + 3 * more);
    g.stroke();
  }
  g.restore();
}

/** Little stars circling over a dazed runner's head. */
export function drawDaze(g: G, t: ThemeTokens, x: number, y: number, now: number): void {
  g.save();
  g.fillStyle = t['world-item'];
  g.strokeStyle = t.outline;
  g.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    const a = now / 140 + (i * TAU) / 3;
    star(g, x + Math.cos(a) * 26, y + Math.sin(a) * 9, 8);
    g.fill();
    g.stroke();
  }
  g.restore();
}

/** Streaks behind a lunging runner in its own colour, keylined, `dir` the way it lunges. */
export function drawLunge(g: G, t: ThemeTokens, x: number, y: number, dir: number, color: string): void {
  g.save();
  g.lineCap = 'round';
  const bx = -Math.cos(dir);
  const by = -Math.sin(dir);
  for (const [width, ink] of [
    [10, t.outline],
    [6, color],
  ] as const) {
    g.lineWidth = width;
    g.strokeStyle = ink;
    for (const side of [-18, 0, 18]) {
      const sx = x + bx * 36 - by * side;
      const sy = y + by * 36 + bx * side;
      const len = side === 0 ? 40 : 26;
      g.beginPath();
      g.moveTo(sx, sy);
      g.lineTo(sx + bx * len, sy + by * len);
      g.stroke();
    }
  }
  g.restore();
}

export function drawBurst(g: G, t: ThemeTokens, b: Burst, now: number, total: number): void {
  const k = Math.min(1, (now - b.at) / total);
  g.save();
  if (b.kind === 'stars') {
    g.fillStyle = t.warn;
    g.strokeStyle = t.outline;
    g.lineWidth = 2;
    g.globalAlpha = 1 - k;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + 0.4;
      const d = 18 + 70 * k;
      star(g, b.x + Math.cos(a) * d, b.y + Math.sin(a) * d * 0.8, 11 * (1 - k * 0.5));
      g.fill();
      g.stroke();
    }
  } else if (b.kind === 'spark') {
    g.strokeStyle = t['world-item'];
    g.lineWidth = 5 * (1 - k) + 1;
    g.lineCap = 'round';
    g.globalAlpha = 1 - k;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      g.beginPath();
      g.moveTo(b.x + Math.cos(a) * (10 + 20 * k), b.y + Math.sin(a) * (10 + 20 * k));
      g.lineTo(b.x + Math.cos(a) * (22 + 34 * k), b.y + Math.sin(a) * (22 + 34 * k));
      g.stroke();
    }
  } else {
    // A puff, keylined so it shows on a pale floor too.
    g.beginPath();
    g.arc(b.x, b.y, 16 + 30 * k, 0, TAU);
    g.fillStyle = t['world-item'];
    g.globalAlpha = 0.7 * (1 - k);
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t.outline;
    g.globalAlpha = 0.6 * (1 - k);
    g.stroke();
  }
  g.restore();
}

function star(g: G, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const d = i % 2 === 0 ? r : r * 0.45;
    if (i === 0) g.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    else g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  g.closePath();
}

function sparkle(g: G, x: number, y: number, r: number): void {
  g.beginPath();
  g.moveTo(x, y - r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.quadraticCurveTo(x, y, x, y + r);
  g.quadraticCurveTo(x, y, x - r, y);
  g.quadraticCurveTo(x, y, x, y - r);
  g.fill();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

/** The card's art: a strip (776 × 184 in the library), filled edge to edge. */
export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  const k = height / 184;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const tile = 46;
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r * tile < 184; r++) for (let c = r % 2; c * tile < W; c += 2) g.fillRect(c * tile, r * tile, tile, tile);
  // Pillars at both ends.
  drawObstacle(g, t, { shape: 'circle', look: 'pillar', x: W * 0.06, y: 120, r: 40 });
  drawObstacle(g, t, { shape: 'circle', look: 'pillar', x: W * 0.94, y: 120, r: 40 });
  // A chaser lunging in from the left.
  const cx = W * 0.3;
  const cy = 128;
  g.save();
  g.translate(cx, cy);
  g.scale(1.3, 1.3);
  drawLunge(g, t, 0, 0, 0, playerColor('sky').base);
  g.restore();
  drawAvatar(g, { color: 'sky', body: 'bean', face: 'cheeky', extra: 'cap' }, cx, cy, 104, { expression: 'idle', scaleX: 1.14, scaleY: 0.9 });
  // The holder in the middle, crowned and lit.
  const hx = W * 0.52;
  const hy = 124;
  drawSpotlight(g, t, hx, hy + 38, 66);
  drawAvatar(g, { color: 'honey', body: 'round', face: 'beam', extra: 'none' }, hx, hy, 116, { expression: 'happy' });
  drawCrown(g, t, hx, hy - 86, 64, 0, { rays: 1, tilt: 0.1, band: playerColor('honey').base });
  // More on their way.
  drawAvatar(g, { color: 'cherry', body: 'drop', face: 'wide', extra: 'none' }, W * 0.73, 132, 98, { expression: 'idle', flip: true });
  drawAvatar(g, { color: 'clover', body: 'square', face: 'dots', extra: 'bow' }, W * 0.85, 140, 86, { expression: 'idle', flip: true });
  g.restore();
}

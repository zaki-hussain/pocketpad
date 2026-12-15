// Gravity Grab's own drawing, on top of what the platform kit draws (tiles,
// movers, avatars, name tags): the void in the gaps, the spiked caps on the
// movers, boots, grab halos, flip rings, dizzy stars, "+1" pops, hearts by
// the avatars in big games, and the library card. Every colour that is not a
// player's comes from the theme. World coordinates unless a function says
// otherwise.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp, lerp } from '../../sdk/helpers.ts';

type G = CanvasRenderingContext2D;

const easeOut = (k: number): number => 1 - (1 - k) * (1 - k);

/** A gap in the floor or ceiling: a hole onto the void, with a few faint specks. */
export function drawVoidCell(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number, seed: number): void {
  g.fillStyle = t['world-void'];
  g.fillRect(x - 0.5, y, w + 1, h);
  g.fillStyle = t['world-line'];
  g.globalAlpha = 0.35;
  for (let i = 0; i < 3; i++) {
    const n = (seed * 7919 + i * 104729) % 997;
    const sx = x + ((n % 89) / 89) * w;
    const sy = y + (((n * 13) % 97) / 97) * h;
    g.beginPath();
    g.arc(sx, sy, 2 + (n % 3), 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}

/**
 * The spiked cap on a mover's outer end: a plate against the mover and three
 * teeth pointing along `facing`, filling the cap's box (its hit box) to the
 * edges, flat along the top and bottom, so touching the drawing is touching
 * the hazard.
 */
export function drawCap(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number, facing: 'left' | 'right'): void {
  const line = t['outline-width'];
  // Inset by half the outline, so the stroke stays inside the box too.
  const top = y + line / 2;
  const bottom = y + h - line / 2;
  const base = Math.max(8, w * 0.22);
  const plateX = facing === 'left' ? x + w - base : x;
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(plateX, y, base, h);
  const tip = facing === 'left' ? x + line / 2 : x + w - line / 2;
  const root = facing === 'left' ? plateX : plateX + base;
  const third = (bottom - top) / 3;
  g.beginPath();
  g.moveTo(root, top);
  g.lineTo(tip, top);
  g.lineTo(root, top + third);
  g.lineTo(tip, top + third * 1.5);
  g.lineTo(root, top + third * 2);
  g.lineTo(tip, bottom);
  g.lineTo(root, bottom);
  g.closePath();
  g.fillStyle = t['world-void'];
  g.fill();
  g.lineJoin = 'round';
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
}

/**
 * Little boots on the side a player falls to, turned with the avatar (`angle`
 * 0 for gravity down, PI for up), so which way everyone falls reads at a glance.
 */
export function drawBoots(g: G, color: PlayerColor, x: number, y: number, angle: number, w: number, h: number, facing: 1 | -1): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  const bw = w * 0.34;
  const bh = Math.max(10, h * 0.2);
  for (const side of [-1, 1]) {
    const bx = side * w * 0.24 - bw / 2 + facing * w * 0.06;
    g.beginPath();
    g.roundRect(bx, h / 2 - bh * 0.55, bw, bh, [bh * 0.25, bh * 0.25, bh * 0.5, bh * 0.5]);
    g.fillStyle = color.dark;
    g.fill();
  }
  g.restore();
}

/** Behind a grabbed rival: a halo in the grabber's colour until they land. */
export function drawHalo(g: G, color: PlayerColor, x: number, y: number, r: number, now: number): void {
  const pulse = 1 + 0.06 * Math.sin(now / 70);
  g.beginPath();
  g.arc(x, y, r * pulse, 0, TAU);
  g.fillStyle = color.base;
  g.globalAlpha = 0.32;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = 7;
  g.strokeStyle = color.base;
  g.stroke();
}

/** A ring going out from a flip (or a drop), `k` from 0 to 1. */
export function drawRing(g: G, color: PlayerColor, x: number, y: number, k: number, size: number): void {
  if (k < 0 || k >= 1) return;
  const e = easeOut(k);
  g.beginPath();
  g.arc(x, y, lerp(size * 0.35, size * 1.25, e), 0, TAU);
  g.globalAlpha = 1 - k;
  g.lineWidth = lerp(12, 3, k);
  g.strokeStyle = color.base;
  g.stroke();
  g.globalAlpha = 1;
}

function heartPath(g: G, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x, y + s * 0.85);
  g.bezierCurveTo(x - s * 1.2, y + s * 0.05, x - s * 0.95, y - s * 0.95, x, y - s * 0.35);
  g.bezierCurveTo(x + s * 0.95, y - s * 0.95, x + s * 1.2, y + s * 0.05, x, y + s * 0.85);
  g.closePath();
}

/** Between hearts in a row, in units of `s`. */
const HEART_STEP = 2.5;

/** A row of small hearts centred on (x, y), `s` about half a heart: full ones in `bad`, lost ones hollow. */
export function drawHeartRow(g: G, t: ThemeTokens, x: number, y: number, filled: number, total: number, s: number): void {
  const left = x - ((total - 1) * HEART_STEP * s) / 2;
  g.save();
  g.lineJoin = 'round';
  g.lineWidth = Math.max(1.5, s * 0.32);
  g.strokeStyle = t.outline;
  for (let i = 0; i < total; i++) {
    heartPath(g, left + i * HEART_STEP * s, y, s);
    g.fillStyle = i < filled ? t.bad : t['world-shadow'];
    g.globalAlpha = i < filled ? 1 : 0.45;
    g.fill();
    g.globalAlpha = i < filled ? 1 : 0.6;
    g.stroke();
  }
  g.restore();
}

function star(g: G, x: number, y: number, r: number, turn: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = turn + (i * Math.PI) / 5 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

/** Dizzy: three stars circling a head. */
export function drawDizzy(g: G, t: ThemeTokens, x: number, y: number, size: number, now: number): void {
  for (let i = 0; i < 3; i++) {
    const a = now / 160 + (i * TAU) / 3;
    star(g, x + Math.cos(a) * size * 0.42, y + Math.sin(a) * size * 0.14, size * 0.13, now / 200 + i);
    g.fillStyle = t['world-item'];
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = t.outline;
    g.stroke();
  }
}

/**
 * A "+1" floating away from the player who earned it, `k` from 0 to 1: up the
 * screen (`dir` -1) over someone on the floor, down (`dir` 1) under someone
 * hanging from the ceiling. (x, y) is its centre at the start.
 */
export function drawPop(g: G, t: ThemeTokens, color: PlayerColor, x: number, y: number, k: number, size: number, dir: 1 | -1 = -1, text = '+1'): void {
  if (k < 0 || k >= 1) return;
  g.save();
  g.globalAlpha = 1 - k * k;
  const s = k < 0.15 ? lerp(0.6, 1.15, k / 0.15) : lerp(1.15, 1, clamp((k - 0.15) / 0.2, 0, 1));
  g.translate(x, y + dir * size * 0.6 * easeOut(k));
  g.scale(s, s);
  g.font = `700 ${Math.round(size * 0.62)}px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(4, size * 0.09);
  g.strokeStyle = t.outline;
  g.strokeText(text, 0, 0);
  g.fillStyle = color.base;
  g.fillText(text, 0, 0);
  g.restore();
}

/**
 * The library card (a wide strip, 776 x 184 in the library): a ceiling and a
 * floor with gaps; one player has just flipped and takes a rival up with them,
 * towards the gap; two others stand on the floor and hang from the ceiling.
 */
export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  const k = height / 184;
  const W = width / k;
  g.save();
  g.scale(k, k);
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, W, 184);
  const band = 30;
  const slab = (x: number, y: number, w: number): void => {
    g.fillStyle = t['world-wall'];
    g.fillRect(x, y, w, band);
    g.lineWidth = t['outline-width'] * 1.5;
    g.strokeStyle = t['world-wall-edge'];
    g.strokeRect(x, y, w, band);
  };
  const ceilingGap = { x: W * 0.6, w: 112 };
  const floorGap = { x: W * 0.12, w: 100 };
  drawVoidCell(g, t, ceilingGap.x, 0, ceilingGap.w, band, 3);
  drawVoidCell(g, t, floorGap.x, 184 - band, floorGap.w, band, 5);
  slab(-10, 0, ceilingGap.x + 10);
  slab(ceilingGap.x + ceilingGap.w, 0, W - ceilingGap.x - ceilingGap.w + 10);
  slab(-10, 184 - band, floorGap.x + 10);
  slab(floorGap.x + floorGap.w, 184 - band, W - floorGap.x - floorGap.w + 10);

  const size = 74;
  const box = size * 0.62;
  const streaks = (x: number, y: number): void => {
    g.strokeStyle = t['world-line'];
    g.lineWidth = 4;
    g.lineCap = 'round';
    g.globalAlpha = 0.7;
    for (const dx of [-14, 0, 14]) {
      g.beginPath();
      g.moveTo(x + dx, y + 8 + Math.abs(dx) * 0.4);
      g.lineTo(x + dx, y + 26 + Math.abs(dx) * 0.4);
      g.stroke();
    }
    g.globalAlpha = 1;
  };
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  // The flipper and the rival it took along, rising; the rival heads for the gap.
  const fx = ceilingGap.x - 70;
  const fy = 96;
  const rx = ceilingGap.x + ceilingGap.w / 2;
  const ry = 82;
  streaks(fx, fy + size * 0.42);
  streaks(rx, ry + size * 0.42);
  drawRing(g, red, fx, fy, 0.3, size * 0.9);
  drawHalo(g, red, rx, ry, size * 0.56, 0);
  drawBoots(g, red, fx, fy, Math.PI, box, box, 1);
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, fx, fy, size, { expression: 'happy', rotation: Math.PI });
  drawBoots(g, blue, rx, ry, Math.PI, box, box, -1);
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, rx, ry, size, { expression: 'hit', rotation: Math.PI });
  // Someone hanging from the ceiling, someone on the floor.
  const grape = playerColor('grape');
  const lime = playerColor('lime');
  const cx = W * 0.3;
  const cy = band + size * 0.46;
  drawBoots(g, grape, cx, cy, Math.PI, box, box, 1);
  drawAvatar(g, { color: 'grape', body: 'drop', face: 'chill', extra: 'headphones' }, cx, cy, size, { expression: 'idle', rotation: Math.PI });
  const lx = W * 0.88;
  const ly = 184 - band - size * 0.46;
  drawBoots(g, lime, lx, ly, 0, box, box, -1);
  drawAvatar(g, { color: 'lime', body: 'square', face: 'beam', extra: 'propeller' }, lx, ly, size, { expression: 'happy' });
  g.restore();
}

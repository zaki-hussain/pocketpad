// Rope Pals' own drawing, on top of the platform kit's: ropes that sag and
// stretch, pegs (brittle ones crack), the hook on its wire, fists on holds,
// camp and summit flags, slick tiles, the crew badges and the race bar, and the
// library card. Every colour that is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';

type G = CanvasRenderingContext2D;

// ---------------------------------------------------------------------------
// In the world (world units, inside the camera)
// ---------------------------------------------------------------------------

/**
 * A rope between two bodies. Slack, it sags; stretched, it thins; at its hard
 * stop it flashes `warn`. `px` is how many world units make a screen pixel
 * (1 / zoom), so it never draws thinner than a few pixels.
 */
/** The deepest a slack rope's curve is drawn (its control point; the dip is half this). */
const SAG_MAX = 48;

export function drawRope(
  g: G,
  t: ThemeTokens,
  a: { x: number; y: number },
  b: { x: number; y: number },
  length: number,
  stop: boolean,
  now: number,
  px: number,
): void {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const slack = Math.max(0, length - d);
  // Slack hangs in a curve, but no deeper than a body's half-height: rope between
  // two players standing close lies along the ground instead of through it.
  const sag = Math.min(length * 0.45, Math.sqrt(Math.max(0, length * length - d * d)) * 0.42, SAG_MAX) * (slack > 0 ? 1 : 0);
  const thin = d > length ? Math.max(0.55, length / d) : 1;
  const width = Math.max(8, 6 * px) * thin;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2 + sag;
  const path = (): void => {
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.quadraticCurveTo(mx, my, b.x, b.y);
  };
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  path();
  g.strokeStyle = t.outline;
  g.lineWidth = width + Math.max(4, 3 * px);
  g.stroke();
  const flashing = stop && Math.floor(now / 120) % 2 === 0;
  path();
  g.strokeStyle = flashing ? t.warn : t['world-item'];
  g.lineWidth = width;
  g.stroke();
  // A braid along it, so it reads as rope and shows it moving.
  path();
  g.setLineDash([width * 1.1, width * 1.3]);
  g.lineDashOffset = -d * 0.15;
  g.strokeStyle = t['world-shadow'];
  g.globalAlpha = 0.5;
  g.lineWidth = width * 0.45;
  g.stroke();
  g.restore();
}

/** A hand on a hold, in the player's colour. */
export function drawFist(g: G, x: number, y: number, color: PlayerColor, px: number): void {
  const r = Math.max(9, 5 * px);
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = Math.max(3, 2 * px);
  g.strokeStyle = color.dark;
  g.stroke();
}

/** Cracks over a brittle peg; `crack` 0..1 is how close it is to dropping (it shakes more). */
export function drawCracks(g: G, t: ThemeTokens, x: number, y: number, size: number, crack: number, now: number): void {
  const shake = crack > 0 ? Math.sin(now / 35) * crack * size * 0.08 : 0;
  // Short zig-zags across the peg's ring (radius about 0.28 of its size), never
  // through its middle: more of them as it weakens.
  const ring = size * 0.28;
  const angles = [-2.2, 0.35, 2.6, -0.9];
  const count = 2 + Math.min(2, Math.floor(crack * 3));
  g.save();
  g.translate(x + shake, y);
  g.strokeStyle = t.outline;
  g.lineWidth = Math.max(2.5, size * 0.07);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  for (const a of angles.slice(0, count)) {
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    // A kink sideways halfway along, so it reads as a crack.
    const kx = -uy * size * 0.06;
    const ky = ux * size * 0.06;
    g.moveTo(ux * (ring - size * 0.12), uy * (ring - size * 0.12));
    g.lineTo(ux * ring + kx, uy * ring + ky);
    g.lineTo(ux * (ring + size * 0.13), uy * (ring + size * 0.13));
  }
  g.stroke();
  g.restore();
}

/** Where a brittle peg will come back: a faint ring. */
export function drawPegGhost(g: G, t: ThemeTokens, x: number, y: number, size: number): void {
  g.save();
  g.globalAlpha = 0.35;
  g.setLineDash([size * 0.12, size * 0.12]);
  g.beginPath();
  g.arc(x, y, size * 0.32, 0, TAU);
  g.strokeStyle = t['world-line'];
  g.lineWidth = Math.max(3, size * 0.07);
  g.stroke();
  g.restore();
}

/** The hook's wire between its two stops, with a post at each end. */
export function drawWire(g: G, t: ThemeTokens, from: { x: number; y: number }, to: { x: number; y: number }, tile: number): void {
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(from.x, from.y - tile * 0.25);
  g.lineTo(to.x, to.y - tile * 0.25);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = tile * 0.09;
  g.stroke();
  g.strokeStyle = t['world-line'];
  g.lineWidth = tile * 0.04;
  g.stroke();
  for (const p of [from, to]) {
    g.beginPath();
    g.arc(p.x, p.y - tile * 0.25, tile * 0.11, 0, TAU);
    g.fillStyle = t['world-wall'];
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
  }
  g.restore();
}

/** The hook: a little trolley on the wire with a hook hanging under it. */
export function drawHook(g: G, t: ThemeTokens, x: number, y: number, tile: number, held: boolean): void {
  const s = tile;
  g.save();
  // Trolley.
  g.beginPath();
  g.roundRect(x - s * 0.22, y - s * 0.36, s * 0.44, s * 0.2, s * 0.06);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Stem and hook.
  g.beginPath();
  g.moveTo(x, y - s * 0.16);
  g.lineTo(x, y);
  g.arc(x - s * 0.1, y, s * 0.1, 0, Math.PI, false);
  g.lineCap = 'round';
  g.strokeStyle = t.outline;
  g.lineWidth = s * 0.11;
  g.stroke();
  g.strokeStyle = held ? t.good : t['world-item'];
  g.lineWidth = s * 0.06;
  g.stroke();
  g.restore();
}

/** A camp's flag on its ledge: pale until the crew has passed it, then `good`. */
export function drawCampFlag(g: G, t: ThemeTokens, x: number, floor: number, tile: number, lit: boolean, now: number): void {
  const pole = tile * 1.25;
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x, floor);
  g.lineTo(x, floor - pole);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = tile * 0.08;
  g.stroke();
  const wave = lit ? Math.sin(now / 180) * tile * 0.05 : 0;
  g.beginPath();
  g.moveTo(x, floor - pole);
  g.lineTo(x + tile * 0.62, floor - pole + tile * 0.2 + wave);
  g.lineTo(x, floor - pole + tile * 0.42);
  g.closePath();
  g.fillStyle = lit ? t.good : t['world-ground-2'];
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/** The summit: a soft band over its area and a big flag with a star. */
export function drawSummit(g: G, t: ThemeTokens, area: Rect, tile: number, now: number): void {
  g.save();
  g.globalAlpha = 0.16;
  g.fillStyle = t.good;
  g.beginPath();
  g.roundRect(area.x, area.y, area.w, area.h, tile * 0.3);
  g.fill();
  g.restore();
  const x = area.x + area.w - tile * 0.5;
  const floor = area.y + area.h;
  const pole = tile * 1.9;
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x, floor);
  g.lineTo(x, floor - pole);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = tile * 0.1;
  g.stroke();
  const wave = Math.sin(now / 160) * tile * 0.07;
  g.beginPath();
  g.moveTo(x, floor - pole);
  g.lineTo(x - tile * 1.0, floor - pole + tile * 0.3 + wave);
  g.lineTo(x, floor - pole + tile * 0.62);
  g.closePath();
  g.fillStyle = t.good;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  star(g, x - tile * 0.38, floor - pole + tile * 0.31, tile * 0.13);
  g.fillStyle = t.surface;
  g.fill();
  g.restore();
}

function star(g: G, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

/** A slick tile (look 'custom'): wall colours with shiny streaks, so it reads as "can't hold". */
export function drawSlick(g: G, t: ThemeTokens, r: Rect): void {
  g.fillStyle = t['world-wall'];
  g.fillRect(r.x, r.y, r.w, r.h);
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w, r.h);
  g.clip();
  g.strokeStyle = t['world-line'];
  g.globalAlpha = 0.55;
  g.lineWidth = r.w * 0.09;
  g.lineCap = 'round';
  for (const k of [0.25, 0.7]) {
    g.beginPath();
    g.moveTo(r.x + r.w * (k - 0.2), r.y + r.h * 0.9);
    g.lineTo(r.x + r.w * (k + 0.2), r.y + r.h * 0.1);
    g.stroke();
  }
  g.restore();
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = Math.max(2, t['outline-width'] * 0.8);
  g.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
}

// ---------------------------------------------------------------------------
// On the stage (stage pixels)
// ---------------------------------------------------------------------------

/** The crew's number over its column (null with one crew), and its reset votes as pips beside it. */
export function drawCrewBadge(g: G, t: ThemeTokens, x: number, y: number, crew: number | null, votes: number, needed: number, up: boolean): void {
  const size = 52;
  g.save();
  let pipsX = x + 20;
  if (crew !== null) {
    g.beginPath();
    g.roundRect(x, y, size, size, t['radius-m']);
    g.fillStyle = up ? t.good : t.surface;
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = t.outline;
    g.stroke();
    g.fillStyle = t.ink;
    g.font = `${t['weight-display']} 34px ${t['font-display']}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(crew), x + size / 2, y + size / 2 + 2);
    pipsX = x + size + 20;
  }
  if (votes > 0) {
    for (let i = 0; i < needed; i++) {
      g.beginPath();
      g.arc(pipsX + i * 30, y + size / 2, 11, 0, TAU);
      g.fillStyle = i < votes ? t.warn : t['surface-2'];
      g.fill();
      g.lineWidth = t['outline-width'];
      g.strokeStyle = t.outline;
      g.stroke();
    }
  }
  g.restore();
}

export interface RaceLane {
  crew: number;
  /** Each member's height, 0 (start) to 1 (summit), with the player for the dot. */
  members: { player: Player; at: number }[];
  /** Camps as heights 0..1, and whether each is lit. */
  camps: { at: number; lit: boolean }[];
  /** Place once up this level; 0 while climbing. */
  place: number;
}

/**
 * The race bar down the right edge: one lane per crew, its camps as ticks,
 * the summit flag on top, and each member as a small avatar at its height.
 */
export function drawRaceBar(g: G, t: ThemeTokens, area: Rect, lanes: readonly RaceLane[], drawFace: (player: Player, x: number, y: number, size: number) => void): void {
  const n = lanes.length;
  const laneW = Math.min(34, (area.w - (n - 1) * 8) / Math.max(1, n));
  const top = area.y + 70;
  const bottom = area.y + area.h - 54;
  const total = n * laneW + (n - 1) * 8;
  const x0 = area.x + (area.w - total) / 2;
  g.save();
  // Summit flag over the lanes.
  const fx = area.x + area.w / 2;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(fx - 12, top - 14);
  g.lineTo(fx - 12, top - 62);
  g.strokeStyle = t['on-bg-soft'];
  g.lineWidth = 5;
  g.stroke();
  g.beginPath();
  g.moveTo(fx - 12, top - 62);
  g.lineTo(fx + 22, top - 50);
  g.lineTo(fx - 12, top - 38);
  g.closePath();
  g.fillStyle = t.good;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  lanes.forEach((lane, i) => {
    const x = x0 + i * (laneW + 8);
    g.beginPath();
    g.roundRect(x, top, laneW, bottom - top, laneW / 2);
    g.fillStyle = lane.place > 0 ? t.good : t['surface-2'];
    g.globalAlpha = lane.place > 0 ? 0.6 : 0.85;
    g.fill();
    g.globalAlpha = 1;
    // Ink outside, the surface's edge inside: it reads on light and dark stages alike.
    g.lineWidth = t['outline-width'] * 1.6;
    g.strokeStyle = t.outline;
    g.stroke();
    g.lineWidth = t['outline-width'] * 0.7;
    g.strokeStyle = t['surface-edge'];
    g.stroke();
    for (const camp of lane.camps) {
      const y = bottom - camp.at * (bottom - top);
      g.beginPath();
      g.moveTo(x + 4, y);
      g.lineTo(x + laneW - 4, y);
      g.strokeStyle = camp.lit ? t.good : t['world-line'];
      g.lineWidth = 5;
      g.stroke();
    }
    if (n > 1) {
      g.fillStyle = t['on-bg'];
      g.font = `${t['weight-display']} 30px ${t['font-display']}`;
      g.textAlign = 'center';
      g.textBaseline = 'top';
      // Below the faces waiting at the start.
      g.fillText(String(lane.crew), x + laneW / 2, bottom + 22);
    }
    const members = lane.members.slice().sort((p, q) => p.at - q.at);
    members.forEach((m, j) => {
      const y = bottom - m.at * (bottom - top);
      drawFace(m.player, x + laneW / 2 + (j % 2 === 0 ? 0 : 6), y, 30);
    });
  });
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

/** Two pals on a rope: one holds a peg, the other swings out over a slick tower. */
export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const tile = 120;
  // Far hills.
  g.fillStyle = t['world-ground-2'];
  g.beginPath();
  g.moveTo(0, 470);
  g.quadraticCurveTo(W * 0.25, 330, W * 0.5, 450);
  g.quadraticCurveTo(W * 0.75, 350, W, 420);
  g.lineTo(W, 640);
  g.lineTo(0, 640);
  g.fill();
  // A slick tower on the right, a rock floor, a plank beside the tower.
  for (let row = 0; row < 6; row++) drawSlick(g, t, { x: W - tile * 1.6, y: row * tile, w: tile * 1.6, h: tile });
  g.fillStyle = t['world-wall'];
  g.fillRect(0, 572, W, 68);
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 556, W, 20);
  const plank = { x: W - tile * 4.4, y: 372, w: tile * 2.8 };
  g.beginPath();
  g.roundRect(plank.x, plank.y, plank.w, 26, 13);
  g.fillStyle = t['world-line'];
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = t.outline;
  g.stroke();
  // A chain of three: one hangs from the peg, one swings, one has landed.
  const size = 250;
  const peg = { x: W * 0.2, y: 70 };
  const anchor = { x: peg.x, y: peg.y + size * 0.55 };
  const swing = { x: W * 0.43, y: 380 };
  const landed = { x: plank.x + plank.w * 0.45, y: plank.y - size * 0.42 };
  drawRope(g, t, anchor, swing, 380, false, 0, 2.2);
  drawRope(g, t, swing, landed, 520, false, 0, 2.2);
  g.beginPath();
  g.arc(peg.x, peg.y, 30, 0, TAU);
  g.lineWidth = 16;
  g.strokeStyle = t.outline;
  g.stroke();
  g.lineWidth = 8;
  g.strokeStyle = t['world-line'];
  g.stroke();
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, anchor.x, anchor.y, size, { expression: 'happy' });
  drawFist(g, peg.x, peg.y, playerColor('cherry'), 2.4);
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, swing.x, swing.y, size, { expression: 'cheer', rotation: -0.35 });
  drawAvatar(g, { color: 'lime', body: 'drop', face: 'beam', extra: 'flower' }, landed.x, landed.y, size, { expression: 'happy' });
  g.restore();
}

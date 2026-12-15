// Snowball Fort's drawing: the field and creek, snow blocks, snowballs, aim
// guides, splats, buried players, the pennants that keep the round score, and
// the library card. Every colour that is not a player's comes from the theme;
// the two sides are `team-1` (left) and `team-2` (right).

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, createRandom } from '../../sdk/helpers.ts';
import { BLOCK, CREEK, FIELD, MID } from './field.ts';
import type { Side } from './field.ts';
import { LAYERS, LAYER_HEIGHT, LIFT, SPLAT_RADIUS, heightAt } from './world.ts';
import type { Block, Landing, Puff } from './world.ts';

type G = CanvasRenderingContext2D;
type Tint = Pick<PlayerColor, 'base' | 'dark'>;

export function teamColor(t: ThemeTokens, side: Side): string {
  return side === 1 ? t['team-1'] : t['team-2'];
}

// ---------------------------------------------------------------------------
// The field
// ---------------------------------------------------------------------------

/** Soft drifts on the snow, the same every frame. */
const DRIFTS = (() => {
  const r = createRandom(1207);
  return Array.from({ length: 26 }, () => ({
    x: FIELD.x + r.float(0.03, 0.97) * FIELD.w,
    y: FIELD.y + r.float(0.04, 0.96) * FIELD.h,
    rx: r.float(40, 90),
    ry: r.float(12, 22),
  })).filter((d) => Math.abs(d.x - MID) > CREEK + d.rx);
})();

export function drawField(g: G, t: ThemeTokens): void {
  const line = t['outline-width'];
  // A bank of snow round the edge.
  g.beginPath();
  g.roundRect(FIELD.x - 16, FIELD.y - 16, FIELD.w + 32, FIELD.h + 32, t['radius-l']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.fillStyle = t['world-ground'];
  g.fillRect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);

  // Each half faintly in its side's colour, with a solid stripe along its back edge.
  for (const side of [1, 2] as const) {
    const x = side === 1 ? FIELD.x : MID + CREEK / 2;
    g.fillStyle = teamColor(t, side);
    g.globalAlpha = 0.07;
    g.fillRect(x, FIELD.y, FIELD.w / 2 - CREEK / 2, FIELD.h);
    g.globalAlpha = 0.85;
    g.fillRect(side === 1 ? FIELD.x : FIELD.x + FIELD.w - 10, FIELD.y, 10, FIELD.h);
    g.globalAlpha = 1;
  }

  g.fillStyle = t['world-ground-2'];
  for (const d of DRIFTS) {
    g.beginPath();
    g.ellipse(d.x, d.y, d.rx, d.ry, 0, 0, TAU);
    g.fill();
  }

  // The creek: a strip of ice with cracks, banked on both sides.
  const left = MID - CREEK / 2;
  g.fillStyle = t['world-void'];
  g.globalAlpha = 0.16;
  g.fillRect(left, FIELD.y, CREEK, FIELD.h);
  g.globalAlpha = 1;
  g.strokeStyle = t['world-line'];
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = line * 1.5;
  g.beginPath();
  g.moveTo(left, FIELD.y);
  g.lineTo(left, FIELD.y + FIELD.h);
  g.moveTo(left + CREEK, FIELD.y);
  g.lineTo(left + CREEK, FIELD.y + FIELD.h);
  g.stroke();
  g.lineWidth = line;
  g.globalAlpha = 0.7;
  g.beginPath();
  for (let y = FIELD.y + 30; y < FIELD.y + FIELD.h - 30; y += 90) {
    g.moveTo(MID - 8, y);
    g.lineTo(MID + 4, y + 14);
    g.lineTo(MID - 3, y + 28);
    g.lineTo(MID + 7, y + 40);
  }
  g.stroke();
  g.globalAlpha = 1;
}

/** Snow left where a snowball landed, fading over its last two seconds. */
export function drawSplat(g: G, t: ThemeTokens, x: number, y: number, age: number, lifeMs: number): void {
  const alpha = Math.min(1, (lifeMs - age) / 2000) * 0.9;
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = t['world-item'];
  g.strokeStyle = t['world-line'];
  g.lineWidth = t['outline-width'];
  g.beginPath();
  g.ellipse(x, y, 20, 13, 0, 0, TAU);
  g.fill();
  g.stroke();
  const seed = Math.floor(x * 7 + y * 13);
  for (let i = 0; i < 5; i++) {
    const a = ((seed + i * 71) % 360) * (Math.PI / 180);
    g.beginPath();
    g.arc(x + Math.cos(a) * 28, y + Math.sin(a) * 18, 4 + (i % 2) * 2, 0, TAU);
    g.fill();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Snow blocks
// ---------------------------------------------------------------------------

/** How far up a block's top is drawn. */
export function blockLift(layers: number): number {
  return layers * LAYER_HEIGHT * LIFT;
}

/**
 * A snow block seen a little from the front: a top and a front face of one
 * brick per layer left. It gets shorter, smaller and more cracked with every
 * layer lost, and a flat heap is left when the last one goes.
 */
export function drawBlock(g: G, t: ThemeTokens, b: Block, now: number): void {
  const line = t['outline-width'] * 1.4;
  if (b.layers <= 0) {
    g.beginPath();
    g.ellipse(b.x + BLOCK / 2, b.y + BLOCK / 2 + 8, BLOCK * 0.46, BLOCK * 0.26, 0, 0, TAU);
    g.fillStyle = t['world-item'];
    g.globalAlpha = 0.9;
    g.fill();
    g.globalAlpha = 0.6;
    g.lineWidth = line * 0.8;
    g.strokeStyle = t['world-line'];
    g.stroke();
    g.globalAlpha = 1;
    return;
  }
  const since = now - b.hitAt;
  const shake = since < 220 ? Math.sin(since / 18) * 4 * (1 - since / 220) : 0;
  const lost = LAYERS - b.layers;
  const inset = 2 + lost * 3;
  const x = b.x + inset + shake;
  const w = BLOCK - inset * 2;
  const lift = blockLift(b.layers);
  const top = b.y + inset - lift;
  const face = top + w;
  const bottom = face + lift;
  const r = Math.min(12, t['radius-s']);
  // Shadow on the snow behind it.
  g.fillStyle = t['world-shadow'];
  g.beginPath();
  g.roundRect(x + 8, b.y + inset + 6, w, w, r);
  g.fill();
  // The whole silhouette in snow, then the front shaded and cut into bricks.
  g.beginPath();
  g.roundRect(x, top, w, bottom - top, r);
  g.fillStyle = t['world-item'];
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = t['world-wall'];
  g.globalAlpha = 0.3;
  g.fillRect(x, face, w, lift + 1);
  g.globalAlpha = 0.55;
  g.strokeStyle = t['world-wall'];
  g.lineWidth = line * 0.7;
  g.beginPath();
  g.moveTo(x, face);
  g.lineTo(x + w, face);
  const brick = lift / b.layers;
  for (let i = 0; i < b.layers; i++) {
    const y = face + brick * i;
    if (i > 0) {
      g.moveTo(x, y);
      g.lineTo(x + w, y);
    }
    const joint = x + w * (i % 2 === 0 ? 0.36 : 0.64);
    g.moveTo(joint, y);
    g.lineTo(joint, y + brick);
  }
  g.stroke();
  // Cracks on top, more for every layer lost.
  if (lost > 0) {
    g.globalAlpha = 0.6;
    g.beginPath();
    const cx = x + w / 2;
    const cy = top + w / 2;
    for (let i = 0; i < lost * 2; i++) {
      const a = 0.6 + i * 2.1;
      g.moveTo(cx + Math.cos(a) * 3, cy + Math.sin(a) * 3);
      g.lineTo(cx + Math.cos(a + 0.3) * w * 0.28, cy + Math.sin(a + 0.3) * w * 0.24);
      g.lineTo(cx + Math.cos(a) * w * 0.46, cy + Math.sin(a) * w * 0.4);
    }
    g.stroke();
  }
  g.restore();
  g.beginPath();
  g.roundRect(x, top, w, bottom - top, r);
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

/** The ring under a player's feet in their side's colour. */
export function drawTeamRing(g: G, t: ThemeTokens, x: number, y: number, side: Side, alpha = 1): void {
  g.save();
  g.globalAlpha = alpha;
  g.beginPath();
  g.ellipse(x, y + 4, 36, 15, 0, 0, TAU);
  g.fillStyle = teamColor(t, side);
  g.globalAlpha = alpha * 0.4;
  g.fill();
  g.globalAlpha = alpha;
  g.lineWidth = 5;
  g.strokeStyle = teamColor(t, side);
  g.stroke();
  g.restore();
}

function heartPath(g: G, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x, y + s * 0.9);
  g.bezierCurveTo(x - s * 1.3, y, x - s * 0.9, y - s * 1.1, x, y - s * 0.4);
  g.bezierCurveTo(x + s * 0.9, y - s * 1.1, x + s * 1.3, y, x, y + s * 0.9);
  g.closePath();
}

/** A row of small hearts centred on (x, y). */
export function drawHearts(g: G, t: ThemeTokens, x: number, y: number, filled: number, total: number): void {
  const gap = 20;
  const left = x - ((total - 1) * gap) / 2;
  g.save();
  g.lineWidth = 2;
  g.strokeStyle = t.outline;
  for (let i = 0; i < total; i++) {
    heartPath(g, left + i * gap, y, 9);
    if (i < filled) {
      g.globalAlpha = 1;
      g.fillStyle = t.bad;
      g.fill();
      g.stroke();
    } else {
      g.globalAlpha = 0.35;
      g.stroke();
    }
  }
  g.restore();
}

/** A heap of snow over a player who is out, up to their eyes. */
export function drawMound(g: G, t: ThemeTokens, x: number, y: number): void {
  g.beginPath();
  g.moveTo(x - 46, y + 14);
  g.quadraticCurveTo(x - 44, y - 6, x - 26, y - 6);
  g.quadraticCurveTo(x - 16, y - 22, x, y - 14);
  g.quadraticCurveTo(x + 16, y - 24, x + 28, y - 6);
  g.quadraticCurveTo(x + 46, y - 4, x + 46, y + 14);
  g.closePath();
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = t['outline-width'] * 1.3;
  g.strokeStyle = t['world-line'];
  g.stroke();
}

// ---------------------------------------------------------------------------
// Snowballs and aiming
// ---------------------------------------------------------------------------

export function drawBallShadow(g: G, t: ThemeTokens, x: number, y: number, h: number): void {
  const k = Math.max(0.35, 1 - h / 400);
  g.beginPath();
  g.ellipse(x, y, 12 * k, 6 * k, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
}

/** A snowball at (x, y), `h` up in the air, ringed in the thrower's colour. */
export function drawBall(g: G, t: ThemeTokens, x: number, y: number, h: number, color: Tint, r = 12): void {
  const sy = y - h * LIFT;
  g.beginPath();
  g.arc(x, sy, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = Math.max(2.5, r * 0.3);
  g.strokeStyle = color.base;
  g.stroke();
  g.beginPath();
  g.arc(x - r * 0.35, sy - r * 0.35, r * 0.28, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.fill();
}

/**
 * The landing ring: where a snowball will come down, on the ground or on the
 * block in the way. `pulse` makes it shimmer (a full wind-up).
 */
export function drawLanding(g: G, t: ThemeTokens, end: Landing, color: Tint, alpha: number, pulse: number, now: number): void {
  const x = end.x;
  const y = end.y - end.h * LIFT;
  const r = SPLAT_RADIUS + pulse * Math.sin(now / 70) * 4;
  g.save();
  g.globalAlpha = alpha;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = color.base;
  g.globalAlpha = alpha * 0.22;
  g.fill();
  g.globalAlpha = alpha;
  g.lineWidth = 5;
  g.strokeStyle = color.base;
  if (end.block) g.setLineDash([9, 7]);
  g.stroke();
  g.setLineDash([]);
  // A small cross in the middle.
  g.lineWidth = 3;
  g.strokeStyle = t.outline;
  g.globalAlpha = alpha * 0.7;
  g.beginPath();
  g.moveTo(x - 7, y);
  g.lineTo(x + 7, y);
  g.moveTo(x, y - 7);
  g.lineTo(x, y + 7);
  g.stroke();
  g.restore();
}

/** The dotted arc of a throw being wound up, from the hand to where it ends. */
export function drawAimArc(g: G, t: ThemeTokens, sx: number, sy: number, tx: number, ty: number, arc: number, end: Landing, color: Tint): void {
  const len = Math.hypot(tx - sx, ty - sy);
  const endS = len > 0 ? Math.hypot(end.x - sx, end.y - sy) / len : 1;
  const dots = Math.max(4, Math.round((len * endS) / 44));
  g.save();
  g.fillStyle = color.base;
  g.strokeStyle = t.outline;
  g.lineWidth = 1.5;
  for (let i = 1; i < dots; i++) {
    const s = (i / dots) * endS;
    const x = sx + (tx - sx) * s;
    const y = sy + (ty - sy) * s - heightAt(s, arc) * LIFT;
    g.globalAlpha = 0.9;
    g.beginPath();
    g.arc(x, y, 5, 0, TAU);
    g.fill();
    g.globalAlpha = 0.5;
    g.stroke();
  }
  g.restore();
}

/** The snowball in hand: held out when ready, drawn back over the head while winding up. */
export function drawHandBall(g: G, t: ThemeTokens, x: number, y: number, facing: number, charge: number | null, color: Tint, now: number): void {
  const dir = Math.cos(facing) >= 0 ? 1 : -1;
  if (charge === null) {
    drawBall(g, t, x + dir * 30, y - 16, 0, color, 9);
    return;
  }
  const shake = charge >= 1 ? Math.sin(now / 25) * 2 : 0;
  drawBall(g, t, x - dir * (22 + 10 * charge) + shake, y - 46 - 8 * charge, 0, color, 9 + 3 * charge);
}

export function drawPuff(g: G, t: ThemeTokens, puff: Puff, now: number): void {
  const age = (now - puff.at) / 1000;
  const x = puff.x;
  const y = puff.y - puff.h * LIFT;
  g.save();
  if (puff.kind === 'crumble') {
    const k = Math.min(1, age / 0.6);
    g.fillStyle = t['world-item'];
    g.strokeStyle = t['world-line'];
    g.lineWidth = 2;
    g.globalAlpha = 1 - k;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.4;
      const d = 12 + 54 * k;
      g.beginPath();
      g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7 - 30 * k + 50 * k * k, 9 * (1 - k) + 3, 0, TAU);
      g.fill();
      g.stroke();
    }
  } else if (puff.kind === 'thaw') {
    // A drip running down.
    const k = Math.min(1, age / 0.7);
    g.fillStyle = t['world-line'];
    g.globalAlpha = 0.8 * (1 - k);
    g.beginPath();
    g.arc(x + 14, y - 10 + 30 * k, 5, 0, TAU);
    g.fill();
  } else {
    const k = Math.min(1, age / 0.35);
    g.fillStyle = t['world-item'];
    g.globalAlpha = 0.85 * (1 - k);
    g.beginPath();
    g.arc(x, y, 10 + 26 * k, 0, TAU);
    g.fill();
    g.strokeStyle = t['world-line'];
    g.lineWidth = 2;
    g.stroke();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.2;
      g.beginPath();
      g.arc(x + Math.cos(a) * (14 + 30 * k), y + Math.sin(a) * (10 + 22 * k), 5 * (1 - k) + 1, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The pennants: round wins, above the field by the creek
// ---------------------------------------------------------------------------

function starPath(g: G, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const d = i % 2 === 0 ? r : r * 0.45;
    if (i === 0) g.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    else g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  g.closePath();
}

/** The top of the pennant poles: below a one-row score strip (about y 141 with its shadow), the flags above the field's snow bank. */
export const PENNANT_TOP = FIELD.y - 86;

/** A small figure and how many of a side are still standing, centred on (x, y). */
function drawStanding(g: G, t: ThemeTokens, x: number, y: number, count: number): void {
  g.save();
  g.lineWidth = 2.5;
  g.strokeStyle = t['world-wall-edge'];
  g.fillStyle = t['world-item'];
  if (count === 0) g.globalAlpha = 0.5;
  const fx = x - 11;
  g.beginPath();
  g.arc(fx, y - 8, 7, 0, TAU);
  g.fill();
  g.stroke();
  g.beginPath();
  g.moveTo(fx - 11, y + 14);
  g.quadraticCurveTo(fx - 11, y, fx, y);
  g.quadraticCurveTo(fx + 11, y, fx + 11, y + 14);
  g.closePath();
  g.fill();
  g.stroke();
  g.font = `${t['weight-display']} 34px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 5;
  g.strokeText(String(count), x + 13, y + 2);
  g.fillText(String(count), x + 13, y + 2);
  g.restore();
}

/**
 * A pennant for each side, its flag pointing away from the creek: how many of
 * the side are still standing (when `standing` is given), then a star per
 * round won.
 */
export function drawPennants(
  g: G,
  t: ThemeTokens,
  wins: Readonly<Record<Side, number>>,
  total: number,
  glow: Side | null,
  now: number,
  standing: Readonly<Record<Side, number>> | null,
): void {
  const line = t['outline-width'] * 1.4;
  for (const side of [1, 2] as const) {
    const dir = side === 1 ? -1 : 1;
    const pole = MID + dir * 26;
    const flagW = 96 + (total + 1) * 56;
    const top = PENNANT_TOP + 4;
    const h = 56;
    const wave = Math.sin(now / 300 + side) * 3;
    g.lineCap = 'round';
    g.lineWidth = 7;
    g.strokeStyle = t['world-wall-edge'];
    g.beginPath();
    g.moveTo(pole, PENNANT_TOP);
    g.lineTo(pole, FIELD.y - 4);
    g.stroke();
    g.beginPath();
    g.moveTo(pole, top);
    g.lineTo(pole + dir * flagW, top + wave);
    g.lineTo(pole + dir * (flagW - 24), top + h / 2 + wave);
    g.lineTo(pole + dir * flagW, top + h + wave);
    g.lineTo(pole, top + h);
    g.closePath();
    g.fillStyle = teamColor(t, side);
    g.fill();
    g.lineJoin = 'round';
    g.lineWidth = line;
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
    if (glow === side) {
      g.globalAlpha = 0.35 + 0.35 * Math.sin(now / 90);
      g.lineWidth = line * 3;
      g.strokeStyle = t['world-item'];
      g.stroke();
      g.globalAlpha = 1;
    }
    if (standing) drawStanding(g, t, pole + dir * 46, top + h / 2 + wave * 0.3, standing[side]);
    for (let i = 0; i < total; i++) {
      const sx = pole + dir * (44 + (i + 1) * 56);
      starPath(g, sx, top + h / 2 + wave * (i + 1) * 0.3, 19);
      g.lineWidth = 2.5;
      g.strokeStyle = t['world-wall-edge'];
      if (i < wins[side]) {
        g.fillStyle = t['world-item'];
        g.fill();
        g.stroke();
      } else {
        g.globalAlpha = 0.5;
        g.strokeStyle = t['world-item'];
        g.stroke();
        g.globalAlpha = 1;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  // The card shows a wide strip, cropped at the sides: keep it all in the middle.
  const k = height / 184;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const H = 184;
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, W, H);
  for (const side of [1, 2] as const) {
    g.fillStyle = teamColor(t, side);
    g.globalAlpha = 0.09;
    g.fillRect(side === 1 ? 0 : W / 2, 0, W / 2, H);
    g.globalAlpha = 1;
  }
  g.fillStyle = t['world-void'];
  g.globalAlpha = 0.16;
  g.fillRect(W / 2 - 12, 0, 24, H);
  g.globalAlpha = 1;
  g.strokeStyle = t['world-line'];
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(W / 2 - 12, 0);
  g.lineTo(W / 2 - 12, H);
  g.moveTo(W / 2 + 12, 0);
  g.lineTo(W / 2 + 12, H);
  g.stroke();
  // A wall on each side, the right one already chipped.
  drawBlock(g, t, { side: 1, x: W * 0.37 - 30, y: H - 76, layers: 3, hitAt: -Infinity }, 0);
  drawBlock(g, t, { side: 2, x: W * 0.6 - 30, y: H - 76, layers: 2, hitAt: -Infinity }, 0);
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  // A lob from the left over both walls, coming down on the right.
  const from = { x: W * 0.28, y: H - 118 };
  const to = { x: W * 0.74, y: H - 30 };
  const arcAt = (s: number) => ({ x: from.x + (to.x - from.x) * s, y: from.y + (to.y - from.y) * s - 4 * 80 * s * (1 - s) });
  drawTeamRing(g, t, W * 0.24, H - 24, 1);
  drawTeamRing(g, t, W * 0.76, H - 24, 2);
  drawLanding(g, t, { x: to.x, y: to.y, h: 0, block: null }, red, 0.9, 0, 0);
  g.fillStyle = red.base;
  for (let i = 1; i < 16; i++) {
    if (i === 10) continue;
    const p = arcAt(i / 16);
    g.beginPath();
    g.arc(p.x, p.y, 5, 0, TAU);
    g.fill();
  }
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, W * 0.24, H - 74, 116, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, W * 0.76, H - 74, 116, { expression: 'hit', flip: true });
  const ball = arcAt(10 / 16);
  drawBall(g, t, ball.x, ball.y, 0, red, 17);
  g.restore();
}

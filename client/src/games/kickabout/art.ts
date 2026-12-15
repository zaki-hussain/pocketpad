// Kickabout's drawing: the pitch, the goals, the ball, the team rings and the
// scoreboard, plus the library card. Every colour that is not a player's comes
// from the theme; the two sides are `team-1` (left) and `team-2` (right).

import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { BALL_R, CENTRE, CENTRE_CIRCLE, CORNER_R, GOAL_DEPTH, GOAL_HALF, PITCH, POST_R, POSTS } from './world.ts';
import type { Burst, Side } from './world.ts';

type G = CanvasRenderingContext2D;

/** A side's colour. */
export function teamColor(t: ThemeTokens, side: Side): string {
  return side === 'left' ? t['team-1'] : t['team-2'];
}

/** The boards' outline: a rounded rectangle round the field of play. */
function boardsPath(g: G, grow: number): void {
  g.beginPath();
  g.roundRect(PITCH.x - grow, PITCH.y - grow, PITCH.w + grow * 2, PITCH.h + grow * 2, CORNER_R + grow);
}

// ---------------------------------------------------------------------------
// The pitch
// ---------------------------------------------------------------------------

/**
 * The pitch: mown stripes, each half washed in the colour of the side that
 * defends it, the markings, and the boards. `flash` lights up one half's goal
 * area just after a goal (0..1).
 */
export function drawPitch(g: G, t: ThemeTokens, flash: { side: Side; k: number } | null): void {
  const line = t['outline-width'];
  // The boards: a frame in the walls' colours.
  boardsPath(g, 16);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();

  g.save();
  boardsPath(g, 0);
  g.clip();
  g.fillStyle = t['world-ground'];
  g.fillRect(PITCH.x, PITCH.y, PITCH.w, PITCH.h);
  // Mown stripes.
  const stripes = 14;
  const sw = PITCH.w / stripes;
  g.fillStyle = t['world-ground-2'];
  for (let i = 1; i < stripes; i += 2) g.fillRect(PITCH.x + i * sw, PITCH.y, sw, PITCH.h);
  // Each half in its side's colour, faintly.
  for (const side of ['left', 'right'] as const) {
    g.globalAlpha = 0.13;
    g.fillStyle = teamColor(t, side);
    g.fillRect(side === 'left' ? PITCH.x : CENTRE.x, PITCH.y, PITCH.w / 2, PITCH.h);
  }
  if (flash && flash.k > 0) {
    g.globalAlpha = 0.35 * flash.k;
    g.fillStyle = teamColor(t, flash.side === 'left' ? 'right' : 'left');
    g.fillRect(flash.side === 'left' ? PITCH.x : CENTRE.x, PITCH.y, PITCH.w / 2, PITCH.h);
  }
  g.globalAlpha = 1;
  g.restore();

  // Markings. Themes with a glow (Arcade) light the lines up.
  g.save();
  if (t.glow > 0) {
    g.shadowColor = t['world-line'];
    g.shadowBlur = t.glow;
  }
  g.strokeStyle = t['world-line'];
  g.lineWidth = line * 2.4;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(CENTRE.x, PITCH.y);
  g.lineTo(CENTRE.x, PITCH.y + PITCH.h);
  g.stroke();
  g.beginPath();
  g.arc(CENTRE.x, CENTRE.y, CENTRE_CIRCLE, 0, TAU);
  g.stroke();
  g.beginPath();
  g.arc(CENTRE.x, CENTRE.y, 9, 0, TAU);
  g.fillStyle = t['world-line'];
  g.fill();
  // The box in front of each goal, rounded like the boards.
  const boxW = 200;
  const boxH = GOAL_HALF + 110;
  for (const side of ['left', 'right'] as const) {
    const x = side === 'left' ? PITCH.x : PITCH.x + PITCH.w;
    const dir = side === 'left' ? 1 : -1;
    g.beginPath();
    g.moveTo(x, CENTRE.y - boxH);
    g.lineTo(x + dir * (boxW - 40), CENTRE.y - boxH);
    g.quadraticCurveTo(x + dir * boxW, CENTRE.y - boxH, x + dir * boxW, CENTRE.y - boxH + 40);
    g.lineTo(x + dir * boxW, CENTRE.y + boxH - 40);
    g.quadraticCurveTo(x + dir * boxW, CENTRE.y + boxH, x + dir * (boxW - 40), CENTRE.y + boxH);
    g.lineTo(x, CENTRE.y + boxH);
    g.stroke();
  }
  g.restore();
  // The boards' inner edge, open at the goal mouths.
  g.save();
  if (t.glow > 0) {
    g.shadowColor = t['world-wall-edge'];
    g.shadowBlur = t.glow;
  }
  g.beginPath();
  g.rect(0, 0, PITCH.x * 2 + PITCH.w, PITCH.y * 2 + PITCH.h);
  for (const x of [PITCH.x, PITCH.x + PITCH.w]) g.rect(x - 24, CENTRE.y - GOAL_HALF, 48, GOAL_HALF * 2);
  g.clip('evenodd');
  boardsPath(g, 0);
  g.lineWidth = line * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.restore();
}

/** A goal: the net behind the line in the side's colour, and the posts. `bulge` (0..1) shakes the net after a goal. */
export function drawGoal(g: G, t: ThemeTokens, side: Side, bulge: number): void {
  const line = t['outline-width'];
  const dir = side === 'left' ? -1 : 1;
  const x0 = side === 'left' ? PITCH.x : PITCH.x + PITCH.w;
  const back = x0 + dir * (GOAL_DEPTH + bulge * 14);
  const top = CENTRE.y - GOAL_HALF;
  const bottom = CENTRE.y + GOAL_HALF;
  const color = teamColor(t, side);

  // The net's floor and mesh.
  g.beginPath();
  g.moveTo(x0, top);
  g.lineTo(back, top + 10);
  g.lineTo(back, bottom - 10);
  g.lineTo(x0, bottom);
  g.closePath();
  g.fillStyle = t['world-void'];
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = t['world-item'];
  g.globalAlpha = 0.35;
  g.lineWidth = 2;
  for (let y = top; y <= bottom; y += 20) {
    g.beginPath();
    g.moveTo(x0, y);
    g.lineTo(back, y + Math.sin((y - top) / 30) * bulge * 8);
    g.stroke();
  }
  for (let i = 1; i < 4; i++) {
    const x = x0 + (back - x0) * (i / 4);
    g.beginPath();
    g.moveTo(x, top);
    g.lineTo(x, bottom);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.restore();

  // The frame in the side's colour.
  g.beginPath();
  g.moveTo(x0, top);
  g.lineTo(back, top + 10);
  g.lineTo(back, bottom - 10);
  g.lineTo(x0, bottom);
  g.lineJoin = 'round';
  g.lineWidth = 7 + line * 2;
  g.strokeStyle = t.outline;
  g.stroke();
  g.save();
  if (t.glow > 0) {
    g.shadowColor = color;
    g.shadowBlur = t.glow;
  }
  g.lineWidth = 7;
  g.strokeStyle = color;
  g.stroke();
  g.restore();

  for (const post of POSTS) {
    if ((post.x === PITCH.x) !== (side === 'left')) continue;
    g.beginPath();
    g.arc(post.x, post.y, POST_R + 4, 0, TAU);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = t.outline;
    g.stroke();
  }
}

// ---------------------------------------------------------------------------
// The ball and the players' marks
// ---------------------------------------------------------------------------

export function drawBallShadow(g: G, t: ThemeTokens, x: number, y: number): void {
  g.beginPath();
  g.ellipse(x + 5, y + BALL_R * 0.7, BALL_R * 1.05, BALL_R * 0.5, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
}

/** The ball: white with patches that turn as it rolls, and a streak behind it when it flies. */
export function drawBall(g: G, t: ThemeTokens, x: number, y: number, vx: number, vy: number, rolled: number, alpha = 1): void {
  const speed = Math.hypot(vx, vy);
  g.save();
  g.globalAlpha = alpha;
  if (speed > 700) {
    const k = Math.min(1, (speed - 700) / 1200);
    const ux = vx / speed;
    const uy = vy / speed;
    const len = 50 + 90 * k;
    const grad = g.createLinearGradient(x, y, x - ux * len, y - uy * len);
    grad.addColorStop(0, t['world-item']);
    grad.addColorStop(1, t['world-shadow']);
    g.globalAlpha = alpha * (0.35 + 0.4 * k);
    g.strokeStyle = grad;
    g.lineCap = 'round';
    g.lineWidth = BALL_R * 1.5;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - ux * len, y - uy * len);
    g.stroke();
    g.globalAlpha = alpha;
  }
  g.beginPath();
  g.arc(x, y, BALL_R, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.save();
  g.clip();
  // Patches on a turning ball: slide across the face in the direction of travel.
  const angle = speed > 1 ? Math.atan2(vy, vx) : 0;
  const turn = rolled / (BALL_R * 1.4);
  g.fillStyle = t.outline;
  for (let i = 0; i < 3; i++) {
    const p = ((turn + i * 2.1) % (TAU)) / TAU; // 0..1 across the face
    const along = (p * 2 - 1) * BALL_R * 1.3;
    const side = (i - 1) * BALL_R * 0.75;
    const px = x + Math.cos(angle) * along - Math.sin(angle) * side;
    const py = y + Math.sin(angle) * along + Math.cos(angle) * side;
    g.beginPath();
    g.arc(px, py, BALL_R * 0.32, 0, TAU);
    g.fill();
  }
  g.restore();
  g.beginPath();
  g.arc(x, y, BALL_R, 0, TAU);
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/**
 * The ring under a player's feet in their side's colour, with a shadow. While
 * Kick is held, an arc in the player's own colour fills round it.
 */
export function drawRing(g: G, t: ThemeTokens, x: number, y: number, side: Side, charge: number, color: Pick<PlayerColor, 'base' | 'dark'>, alpha = 1): void {
  g.save();
  g.globalAlpha = alpha;
  g.beginPath();
  g.ellipse(x + 3, y + 9, 44, 23, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  const rx = 44;
  const ry = 24;
  const line = t['outline-width'];
  g.beginPath();
  g.ellipse(x, y + 4, rx, ry, 0, 0, TAU);
  g.lineWidth = 11 + line * 2;
  g.strokeStyle = t.outline;
  g.stroke();
  g.lineWidth = 11;
  g.strokeStyle = teamColor(t, side);
  g.stroke();
  if (charge > 0) {
    const full = charge >= 1;
    g.beginPath();
    g.ellipse(x, y + 4, rx + 14, ry + 10, 0, -Math.PI / 2, -Math.PI / 2 + TAU * charge);
    g.lineCap = 'round';
    g.lineWidth = full ? 11 : 8;
    g.strokeStyle = color.dark;
    g.stroke();
    g.lineWidth = full ? 6 : 4;
    g.strokeStyle = color.base;
    g.stroke();
  }
  g.restore();
}

/** Speed lines behind a dashing player. */
export function drawDash(g: G, t: ThemeTokens, x: number, y: number, dx: number, dy: number, k: number): void {
  g.save();
  g.strokeStyle = t['world-item'];
  g.lineCap = 'round';
  g.lineWidth = t['outline-width'] * 2;
  g.globalAlpha = 0.85 * k;
  for (const off of [-22, 0, 22]) {
    const bx = x - dx * 40 - dy * off;
    const by = y - 20 - dy * 40 + dx * off;
    const len = 34 + (off === 0 ? 26 : 0);
    g.beginPath();
    g.moveTo(bx, by);
    g.lineTo(bx - dx * len, by - dy * len);
    g.stroke();
  }
  g.restore();
}

export function drawBurst(g: G, t: ThemeTokens, b: Burst, now: number): void {
  const age = (now - b.at) / 1000;
  // Line widths follow the theme's outline (3 px in Cute).
  const line = t['outline-width'] / 3;
  g.save();
  if (b.kind === 'kick') {
    const k = Math.min(1, age / 0.35);
    if (k >= 1) return g.restore();
    g.beginPath();
    g.arc(b.x, b.y, BALL_R + 10 + (30 + 40 * b.power) * k, 0, TAU);
    g.lineWidth = (4 + 6 * b.power) * (1 - k) * line;
    g.strokeStyle = t['world-item'];
    g.globalAlpha = 1 - k;
    g.stroke();
  } else if (b.kind === 'post') {
    const k = Math.min(1, age / 0.3);
    if (k >= 1) return g.restore();
    g.strokeStyle = t['world-item'];
    g.lineWidth = 5 * line;
    g.lineCap = 'round';
    g.globalAlpha = 1 - k;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const r0 = 16 + 18 * k;
      g.beginPath();
      g.moveTo(b.x + Math.cos(a) * r0, b.y + Math.sin(a) * r0);
      g.lineTo(b.x + Math.cos(a) * (r0 + 14), b.y + Math.sin(a) * (r0 + 14));
      g.stroke();
    }
  } else {
    const k = Math.min(1, age / 0.4);
    if (k >= 1) return g.restore();
    g.fillStyle = t['world-item'];
    g.strokeStyle = t.outline;
    g.lineWidth = 2 * line;
    g.globalAlpha = 1 - k;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 0.4;
      const d = 14 + 40 * k;
      g.beginPath();
      g.arc(b.x + Math.cos(a) * d, b.y - 20 + Math.sin(a) * d, 8 * (1 - k) + 2, 0, TAU);
      g.fill();
      g.stroke();
    }
  }
  g.restore();
}

/** Confetti out of a goal mouth after a goal, in the scorer's colour and the scoring side's. */
export function drawGoalBurst(g: G, t: ThemeTokens, into: Side, scoring: Side, color: Pick<PlayerColor, 'base' | 'dark'> | null, age: number): void {
  if (age > 1.6) return;
  const x0 = into === 'left' ? PITCH.x : PITCH.x + PITCH.w;
  const dir = into === 'left' ? 1 : -1;
  g.save();
  g.globalAlpha = Math.max(0, 1 - age / 1.6);
  for (let i = 0; i < 28; i++) {
    // Fixed spread per piece: no random needed, and the same every time.
    const a = ((i * 137.5) % 180) - 90;
    const rad = (a * Math.PI) / 180;
    const speed = 380 + ((i * 53) % 7) * 70;
    const px = x0 + dir * Math.cos(rad) * speed * age;
    const py = CENTRE.y + Math.sin(rad) * speed * age + 260 * age * age;
    g.save();
    g.translate(px, py);
    g.rotate(age * 6 + i);
    g.fillStyle = i % 3 === 0 && color ? color.base : i % 3 === 1 ? teamColor(t, scoring) : t['world-item'];
    g.fillRect(-9, -5, 18, 10);
    g.lineWidth = (2 * t['outline-width']) / 3;
    g.strokeStyle = t.outline;
    g.strokeRect(-9, -5, 18, 10);
    g.restore();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The scoreboard
// ---------------------------------------------------------------------------

export type BoardMode = 'teams' | 'play' | 'golden';

/**
 * The score at the top middle: a chip in each side's colour, with the score or,
 * while sides are picked, how many each side has. `lead` raises one side's chip
 * a little (a goal just scored, or the winner).
 */
export function drawScoreboard(
  g: G,
  t: ThemeTokens,
  left: number,
  right: number,
  mode: BoardMode,
  now: number,
  pop: { side: Side; at: number } | null,
  /** How far into golden goal, ms, to pop its tag in; or null to leave the tag off. */
  goldenAge: number | null = null,
): void {
  const cx = CENTRE.x;
  const cy = 100;
  const line = t['outline-width'];
  const font = (size: number): string => `${t['weight-display']} ${size}px ${t['font-display']}`;
  g.save();
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  // The middle plate.
  const plateW = mode === 'teams' ? 230 : 120;
  g.beginPath();
  g.roundRect(cx - plateW / 2, cy - 36, plateW, 72, 36);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.ink;
  g.font = font(mode === 'teams' ? 44 : 50);
  g.fillText(mode === 'teams' ? 'Teams' : '–', cx, cy + 2);

  for (const side of ['left', 'right'] as const) {
    const dir = side === 'left' ? -1 : 1;
    const value = side === 'left' ? left : right;
    const bump = pop && pop.side === side ? Math.max(0, 1 - (now - pop.at) / 500) : 0;
    const scale = 1 + 0.35 * Math.sin(bump * Math.PI);
    const x = cx + dir * (plateW / 2 + 62);
    g.save();
    g.translate(x, cy);
    g.scale(scale, scale);
    g.beginPath();
    g.roundRect(-58, -46, 116, 92, t['radius-l']);
    g.fillStyle = teamColor(t, side);
    g.fill();
    g.lineWidth = line * 1.5;
    g.strokeStyle = t.outline;
    g.stroke();
    g.font = font(mode === 'teams' ? 52 : 64);
    g.lineWidth = line * 2.2;
    g.lineJoin = 'round';
    g.strokeStyle = t.outline;
    g.strokeText(String(value), 0, 4);
    g.fillStyle = t['world-item'];
    g.fillText(String(value), 0, 4);
    g.restore();
  }

  if (mode === 'golden' && goldenAge !== null) {
    const k = clamp01(goldenAge / 260);
    const scale = k < 1 ? 0.6 + 0.4 * k + 0.25 * Math.sin(k * Math.PI) : 1;
    g.save();
    g.translate(cx, CALLOUT_Y);
    g.scale(scale, scale);
    pill(g, t, 'Golden goal', t.warn, t.outline);
    g.restore();
  }
  g.restore();
}

/** Where short messages sit: in the gap between the scoreboard and the boards. */
export const CALLOUT_Y = 171;
const CALLOUT_H = 42;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** A pill of text centred on the origin, in the display font. */
function pill(g: G, t: ThemeTokens, text: string, fill: string, ink: string): void {
  g.font = `${t['weight-display']} 28px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(text).width + 44;
  g.beginPath();
  g.roundRect(-w / 2, -CALLOUT_H / 2, w, CALLOUT_H, CALLOUT_H / 2);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = ink;
  g.fillText(text, 0, 1);
}

/**
 * A short message under the scoreboard ("Sam scores", "Bo swaps"), clear of the
 * pitch: in the player's colour if it is about one player, otherwise in the
 * tone's. `age` and `ms` (how long it shows) pop it in and fade it out.
 */
export function drawCallout(
  g: G,
  t: ThemeTokens,
  text: string,
  color: Pick<PlayerColor, 'base' | 'on'> | null,
  tone: 'good' | 'bad' | 'warn' | 'neutral',
  age: number,
  ms: number,
): void {
  const k = clamp01(age / 200);
  const out = clamp01((ms - age) / 220);
  const scale = (0.7 + 0.3 * k + 0.18 * Math.sin(k * Math.PI)) * (0.85 + 0.15 * out);
  const fill = color ? color.base : tone === 'neutral' ? t.surface : t[tone];
  const ink = color ? color.on : tone === 'neutral' ? t.ink : t.outline;
  g.save();
  g.globalAlpha = out;
  g.translate(CENTRE.x, CALLOUT_Y);
  g.scale(scale, scale);
  pill(g, t, text, fill, ink);
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  // The card is a wide strip: the middle band of the pitch, goal to goal.
  const viewW = 1800;
  const k = width / viewW;
  const viewH = height / k;
  g.save();
  g.scale(k, k);
  g.translate(-(CENTRE.x - viewW / 2), -(CENTRE.y - viewH / 2));
  drawPitch(g, t, null);
  drawGoal(g, t, 'left', 0);
  drawGoal(g, t, 'right', 0);
  const player = (spec: Parameters<typeof drawAvatar>[1], side: Side, x: number, y: number, size: number, expression: 'happy' | 'idle'): void => {
    const s = size / 84;
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    drawRing(g, t, 0, 0, side, 0, { base: t['world-item'], dark: t.outline });
    g.restore();
    drawAvatar(g, spec, x, y - 24 * s, size, { expression });
  };
  player({ color: 'tangerine', body: 'round', face: 'beam', extra: 'cap' }, 'left', CENTRE.x - 360, CENTRE.y + 60, 230, 'happy');
  player({ color: 'sky', body: 'bean', face: 'wide', extra: 'none' }, 'right', CENTRE.x + 470, CENTRE.y + 10, 210, 'idle');
  g.save();
  g.translate(CENTRE.x + 70, CENTRE.y + 30);
  g.scale(2.6, 2.6);
  drawBallShadow(g, t, 0, 0);
  drawBall(g, t, 0, 0, 1600, -300, 30);
  g.restore();
  g.restore();
}

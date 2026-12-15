// Lane Dash's drawing: the track seen side-on from a little above, the crates,
// mud and boosts, the roller, the finish, the little bursts, the progress line
// and the library card. Every colour that is not a player's comes from the theme.

import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { CRATE_W, GRID_X, LANES, MUD_W } from './track.ts';
import type { Track } from './track.ts';

type G = CanvasRenderingContext2D;

// ---------------------------------------------------------------------------
// Layout on the 1920×1080 stage
// ---------------------------------------------------------------------------

/**
 * The far rail. The score strip sits above, over the far verge: even wrapped to
 * two rows (11 or 12 players) it ends above the rail, so the lanes stay clear
 * of it and never move.
 */
export const TRACK_TOP = 240;
export const LANE_H = 228;
export const TRACK_BOTTOM = TRACK_TOP + LANES * LANE_H;
export const RUNNER_SIZE = 92;
/** Name tags sit under a runner's feet, or over its head when a neighbour's tag is in the way. */
export const TAG_BELOW = 66;
export const TAG_ABOVE = -92;
/** Name tags' scale: larger with up to TAG_ROOMY_UP_TO runners, never under 0.72 (about 20 px). */
export const TAG_SCALE = { roomy: 0.9, crowded: 0.72 } as const;
export const TAG_ROOMY_UP_TO = 6;
/** A finisher's place pill: half its height, and where it sits over the runner's head, inside its lane. */
export const PILL_HALF = 24;
export const PILL_ABOVE = -88;
/**
 * The score strip as the TV lays it out (measured for the platform kit under
 * every theme): it starts 54 down; cells are 80 tall, or 68 from 9 players;
 * 11 or 12 players wrap it to two rows, 12 apart, whatever their scores (two
 * digits at most here). Then its drop shadow and a little air.
 */
const STRIP = { top: 54, tall: 80, short: 68, gap: 12, clear: 16 } as const;
export const PROGRESS_Y = 1002;
const PROGRESS_X0 = 380;
const PROGRESS_X1 = 1540;
/** The roller's radius as drawn. */
const ROLLER_R = 120;

/** Where the score strip ends for a field of this many players: nothing that matters is drawn above it. */
export function stripBottom(players: number): number {
  const rows = players > 10 ? 2 : 1;
  const tall = players > 8 ? STRIP.short : STRIP.tall;
  return STRIP.top + rows * tall + (rows - 1) * STRIP.gap + STRIP.clear;
}

/** The name tags' scale for a field of this many players. */
export function tagScale(players: number): number {
  return players <= TAG_ROOMY_UP_TO ? TAG_SCALE.roomy : TAG_SCALE.crowded;
}

/** The middle of a lane, on screen. Takes fractions, for runners between lanes. */
export function laneY(lane: number): number {
  return TRACK_TOP + LANE_H * (lane + 0.5);
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

/**
 * Verges, lanes, rails, the start and finish lines, mud, crates and boosts.
 * `cam` is the track x at the left edge; `skyTop` is where the score strip ends.
 */
export function drawTrack(g: G, t: ThemeTokens, track: Track, cam: number, width: number, height: number, now: number, skyTop = 0): void {
  const line = t['outline-width'];
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);

  // Verges: grass strips with posts that go by with the track.
  g.fillStyle = t['world-ground-2'];
  g.fillRect(0, TRACK_TOP - 90, width, 90);
  g.fillRect(0, TRACK_BOTTOM, width, height - TRACK_BOTTOM);
  const post = (x: number, top: number, h: number): void => {
    g.beginPath();
    g.roundRect(x - 7, top, 14, h, 5);
    g.fillStyle = t['world-wall'];
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
  };
  const spacing = 220;
  for (let k = Math.floor(cam / spacing); k * spacing < cam + width + spacing; k++) {
    const x = k * spacing - cam;
    post(x, TRACK_TOP - 70, 56);
    post(x + spacing / 2, TRACK_BOTTOM + 10, 40);
  }

  // The lanes and the dashed lines between them.
  g.fillStyle = t['world-ground'];
  g.fillRect(0, TRACK_TOP, width, TRACK_BOTTOM - TRACK_TOP);
  g.strokeStyle = t['world-line'];
  g.lineWidth = 8;
  g.lineCap = 'round';
  g.setLineDash([60, 54]);
  g.lineDashOffset = cam % 114;
  for (let l = 1; l < LANES; l++) {
    const y = TRACK_TOP + l * LANE_H;
    g.beginPath();
    g.moveTo(-20, y);
    g.lineTo(width + 20, y);
    g.stroke();
  }
  g.setLineDash([]);
  g.lineDashOffset = 0;

  // Rails along both edges.
  for (const y of [TRACK_TOP - 12, TRACK_BOTTOM]) {
    g.fillStyle = t['world-wall-edge'];
    g.fillRect(0, y, width, 12);
  }

  // The start line, then the finish: a chequered band across the track.
  const startX = GRID_X + 70 - cam;
  if (startX > -20 && startX < width + 20) {
    g.fillStyle = t['world-line'];
    g.fillRect(startX - 5, TRACK_TOP, 10, TRACK_BOTTOM - TRACK_TOP);
  }
  const fx = track.finishX - cam;
  if (fx > -60 && fx < width + 60) drawFinish(g, t, fx, skyTop);

  for (const m of track.mud) {
    const x = m.x - cam;
    if (x > width || x + MUD_W < 0) continue;
    drawMud(g, t, x, laneY(m.lane), m.w, now);
  }
  for (const p of track.boosts) {
    const x = p.x - cam;
    if (p.taken || x < -60 || x > width + 60) continue;
    drawBoostPad(g, t, x, laneY(p.lane), now);
  }
  for (const c of track.crates) {
    const x = c.x - cam;
    if (c.broken) continue;
    if (x > width || x + CRATE_W < 0) continue;
    drawCrate(g, t, x, laneY(c.lane), c.w);
  }
}

/** The chequered line, with a flag on a pole at each rail; the far one only if it clears the score strip. */
function drawFinish(g: G, t: ThemeTokens, x: number, skyTop: number): void {
  const cell = 19;
  for (let r = 0; (r + 1) * cell <= TRACK_BOTTOM - TRACK_TOP + cell; r++) {
    for (let c = 0; c < 2; c++) {
      g.fillStyle = (r + c) % 2 === 0 ? t['world-line'] : t.outline;
      const y = TRACK_TOP + r * cell;
      g.fillRect(x - cell + c * cell, y, cell, Math.min(cell, TRACK_BOTTOM - y));
    }
  }
  // Two poles with flags at the rails.
  const poles: [number, number][] = [[TRACK_BOTTOM - 10, TRACK_BOTTOM + 60]];
  const farTop = Math.max(TRACK_TOP - 120, skyTop);
  if (TRACK_TOP - farTop >= 60) poles.push([farTop, TRACK_TOP]);
  for (const [y0, y1] of poles) {
    g.beginPath();
    g.roundRect(x - 8, y0, 16, y1 - y0, 6);
    g.fillStyle = t['world-wall-edge'];
    g.fill();
    g.beginPath();
    g.moveTo(x + 8, y0 + 4);
    g.lineTo(x + 70, y0 + 22);
    g.lineTo(x + 8, y0 + 40);
    g.closePath();
    g.fillStyle = t['world-item'];
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = t.outline;
    g.stroke();
  }
}

/** A crate whose front edge is at `x`, standing in a lane. */
export function drawCrate(g: G, t: ThemeTokens, x: number, y: number, w: number): void {
  const line = t['outline-width'];
  const bottom = y + 40;
  const front = 76;
  const top = 22;
  // Shadow on the floor.
  g.fillStyle = t['world-shadow'];
  g.beginPath();
  g.ellipse(x + w / 2 + 6, bottom, w * 0.62, 14, 0, 0, Math.PI * 2);
  g.fill();
  // The lid, seen from a little above.
  g.beginPath();
  g.rect(x, bottom - front - top, w, top);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 0.35;
  g.fill();
  g.globalAlpha = 1;
  // The face, with planks.
  g.fillStyle = t['world-wall'];
  g.fillRect(x, bottom - front, w, front);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = line * 1.6;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x + 8, bottom - front + 8);
  g.lineTo(x + w - 8, bottom - 8);
  g.moveTo(x + w - 8, bottom - front + 8);
  g.lineTo(x + 8, bottom - 8);
  g.stroke();
  g.lineWidth = line * 2;
  g.strokeRect(x, bottom - front - top, w, front + top);
  g.beginPath();
  g.moveTo(x, bottom - front);
  g.lineTo(x + w, bottom - front);
  g.stroke();
}

function drawMud(g: G, t: ThemeTokens, x: number, y: number, w: number, now: number): void {
  const cy = y + 14;
  // A lumpy puddle: an ellipse with a wobbly edge, darker in the middle, with slow ripples.
  const blob = (rx: number, ry: number): void => {
    g.beginPath();
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const wob = 1 + 0.08 * Math.sin(a * 5 + x * 0.01);
      const px = x + w / 2 + Math.cos(a) * rx * wob;
      const py = cy + Math.sin(a) * ry * wob;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
  };
  g.fillStyle = t['world-void'];
  g.globalAlpha = 0.4;
  blob(w / 2, 64);
  g.fill();
  g.globalAlpha = 0.35;
  blob(w / 2 - 34, 40);
  g.fill();
  g.globalAlpha = 1;
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = t['outline-width'];
  blob(w / 2, 64);
  g.stroke();
  g.strokeStyle = t['world-line'];
  g.lineWidth = 3;
  for (const [dx, dy, phase] of [
    [0.3, -14, 0],
    [0.68, 12, 0.5],
  ] as const) {
    const k = (now / 1400 + phase) % 1;
    g.globalAlpha = 0.7 * (1 - k);
    g.beginPath();
    g.ellipse(x + w * dx, cy + dy, 10 + 34 * k, 4 + 12 * k, 0, 0, Math.PI * 2);
    g.stroke();
  }
  g.globalAlpha = 1;
}

/** A boost: two chevrons pointing down the track, on a dark token that bobs. */
export function drawBoostPad(g: G, t: ThemeTokens, x: number, y: number, now: number): void {
  const bob = Math.sin(now / 180 + x * 0.01) * 6;
  const cy = y - 8 + bob;
  const line = t['outline-width'];
  g.fillStyle = t['world-shadow'];
  g.beginPath();
  g.ellipse(x, y + 38, 34, 9, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(x, cy, 46 + 3 * Math.sin(now / 140), 0, Math.PI * 2);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.lineJoin = 'round';
  for (const dx of [-12, 16]) {
    g.beginPath();
    g.moveTo(x + dx - 14, cy - 26);
    g.lineTo(x + dx + 12, cy);
    g.lineTo(x + dx - 14, cy + 26);
    g.lineTo(x + dx - 25, cy + 16);
    g.lineTo(x + dx - 8, cy);
    g.lineTo(x + dx - 25, cy - 16);
    g.closePath();
    g.fillStyle = t['world-item'];
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = t.outline;
    g.stroke();
  }
}

/** The roller, its front edge at screen `x`; `turned` is how far it has rolled. */
export function drawRoller(g: G, t: ThemeTokens, x: number, turned: number, now: number): void {
  const R = ROLLER_R;
  const left = x - 2 * R;
  const top = TRACK_TOP - 70;
  const bottom = TRACK_BOTTOM + 34;
  const cx = x - R;
  const line = t['outline-width'];

  // Dust kicked up in front of it, in every lane.
  g.fillStyle = t['world-shadow'];
  for (let l = 0; l < LANES; l++) {
    for (let k = 0; k < 3; k++) {
      const phase = (now / 300 + k / 3 + l * 0.37) % 1;
      g.globalAlpha = 1 - phase;
      g.beginPath();
      g.arc(x + 14 + phase * 70, laneY(l) + 30 - phase * 40 + k * 10, 14 + phase * 22, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;

  // The drum.
  g.beginPath();
  g.roundRect(left, top, 2 * R, bottom - top, R * 0.5);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.save();
  g.clip();
  // Bands across it that roll round: thin at the sides, wide in the middle, each with a bright edge.
  const turn = turned / R;
  for (let k = 0; k < 6; k++) {
    const a = turn + (k * Math.PI) / 3;
    const face = Math.cos(a);
    if (face <= 0.05) continue;
    const bx = cx + Math.sin(a) * R;
    g.fillStyle = t['world-wall-edge'];
    g.fillRect(bx - 20 * face, top, 40 * face, bottom - top);
    g.fillStyle = t['world-ground-2'];
    g.globalAlpha = 0.35;
    g.fillRect(bx + 20 * face, top, 8 * face, bottom - top);
    g.globalAlpha = 1;
  }
  // A shine down one side, so it reads as round.
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 0.18;
  g.fillRect(left + R * 0.35, top, R * 0.4, bottom - top);
  g.globalAlpha = 1;
  g.restore();
  g.lineWidth = line * 2.5;
  g.strokeStyle = t['world-wall-edge'];
  g.beginPath();
  g.roundRect(left, top, 2 * R, bottom - top, R * 0.5);
  g.stroke();

  // Its leading edge glows a warning.
  g.strokeStyle = t.bad;
  g.lineWidth = 10;
  g.globalAlpha = 0.45 + 0.25 * Math.sin(now / 110);
  g.beginPath();
  g.moveTo(x - 4, top + R * 0.5);
  g.lineTo(x - 4, bottom - R * 0.5);
  g.stroke();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Runners' extras
// ---------------------------------------------------------------------------

/** A runner's shadow on the floor. */
export function drawShadow(g: G, t: ThemeTokens, x: number, y: number, k: number): void {
  g.fillStyle = t['world-shadow'];
  g.beginPath();
  g.ellipse(x, y + 36, 32 * k, 10 * k, 0, 0, Math.PI * 2);
  g.fill();
}

/** A boost's streak behind a runner, in their colour. */
export function drawStreak(g: G, x: number, y: number, color: PlayerColor, length: number, alpha: number): void {
  const grad = g.createLinearGradient(x - length, y, x, y);
  grad.addColorStop(0, color.base);
  grad.addColorStop(1, color.light);
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(x - length, y);
  g.quadraticCurveTo(x - length * 0.4, y - 34, x - 10, y - 38);
  g.lineTo(x - 10, y + 30);
  g.quadraticCurveTo(x - length * 0.4, y + 26, x - length, y);
  g.fill();
  g.restore();
}

/** The hop between lanes: a quick arc. */
export function hopLift(t: number): number {
  return t <= 0 || t >= 1 ? 0 : Math.sin(t * Math.PI) * 34;
}

/** Ease for sliding between lanes. */
export function hopEase(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** A little pill over a runner's head: its place as it crosses the line. */
export function drawPlacePill(g: G, t: ThemeTokens, x: number, y: number, text: string, alpha: number): void {
  g.save();
  g.globalAlpha = alpha;
  g.font = `${t['weight-display']} 34px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(text).width + 32;
  g.beginPath();
  g.roundRect(x - w / 2, y - PILL_HALF, w, PILL_HALF * 2, PILL_HALF);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.ink;
  g.fillText(text, x, y + 2);
  g.restore();
}

/** The short effects: a barge's burst, a pin's sparks, a crash's splinters, a grab's ring. */
export function drawBurst(g: G, t: ThemeTokens, kind: string, x: number, y: number, age: number): void {
  const line = t['outline-width'];
  if (kind === 'barge' || kind === 'clash') {
    const life = 420;
    if (age > life) return;
    const k = age / life;
    const r0 = 14 + 40 * k;
    const r1 = r0 + (kind === 'barge' ? 34 : 22) * (1 - k);
    g.save();
    g.globalAlpha = 1 - k;
    g.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
      g.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
      g.strokeStyle = t.outline;
      g.lineWidth = 12;
      g.stroke();
      g.strokeStyle = t['world-item'];
      g.lineWidth = 6;
      g.stroke();
    }
    g.restore();
  } else if (kind === 'pin') {
    const life = 380;
    if (age > life) return;
    const k = age / life;
    g.save();
    g.globalAlpha = 1 - k;
    g.strokeStyle = t.warn;
    g.lineWidth = 6;
    g.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i - 2.5) * 0.45;
      const r = 20 + 50 * k;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5);
      g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      g.stroke();
    }
    g.restore();
  } else if (kind === 'crash') {
    const life = 650;
    if (age > life) return;
    const k = age / life;
    const s = age / 1000;
    g.save();
    g.globalAlpha = 1 - k * k;
    for (let i = 0; i < 9; i++) {
      const vx = (i - 4) * 80 + 60;
      const vy = -360 - (i % 3) * 110;
      const px = x + vx * s;
      const py = y - 20 + vy * s + 900 * s * s;
      g.save();
      g.translate(px, py);
      g.rotate(s * (i % 2 === 0 ? 9 : -7));
      g.fillStyle = t['world-wall'];
      g.fillRect(-20, -7, 40, 14);
      g.lineWidth = line;
      g.strokeStyle = t['world-wall-edge'];
      g.strokeRect(-20, -7, 40, 14);
      g.restore();
    }
    g.restore();
  } else if (kind === 'grab' || kind === 'boost') {
    const life = 400;
    if (age > life) return;
    const k = age / life;
    g.save();
    g.globalAlpha = 1 - k;
    g.strokeStyle = t['world-item'];
    g.lineWidth = 8 * (1 - k) + 2;
    g.beginPath();
    g.arc(x, y - 10, 30 + 60 * k, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
}

// ---------------------------------------------------------------------------
// The progress line along the bottom
// ---------------------------------------------------------------------------

/** Where a track position falls on the progress line. */
export function progressX(x: number, finishX: number): number {
  const k = Math.min(1, Math.max(0, (x - GRID_X) / (finishX - GRID_X)));
  return PROGRESS_X0 + (PROGRESS_X1 - PROGRESS_X0) * k;
}

/** The bar, the finish flag at its end and the roller as a dark wedge. Runners' dots are drawn by the caller. */
export function drawProgress(g: G, t: ThemeTokens, rollerX: number, finishX: number): void {
  const y = PROGRESS_Y;
  g.beginPath();
  g.roundRect(PROGRESS_X0 - 12, y - 9, PROGRESS_X1 - PROGRESS_X0 + 24, 18, 9);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.beginPath();
  g.roundRect(PROGRESS_X0 - 8, y - 5, PROGRESS_X1 - PROGRESS_X0 + 16, 10, 5);
  g.fillStyle = t['world-line'];
  g.fill();
  // The flag.
  const fx = PROGRESS_X1 + 34;
  const cell = 10;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      g.fillStyle = (r + c) % 2 === 0 ? t['world-line'] : t.outline;
      g.fillRect(fx - 15 + c * cell, y - 15 + r * cell, cell, cell);
    }
  }
  g.lineWidth = 2;
  g.strokeStyle = t.outline;
  g.strokeRect(fx - 15, y - 15, 3 * cell, 3 * cell);
  // The roller: a wedge pushing along from the left.
  const rx = progressX(rollerX, finishX);
  g.beginPath();
  g.moveTo(PROGRESS_X0 - 12, y - 16);
  g.lineTo(rx, y - 16);
  g.lineTo(rx + 12, y);
  g.lineTo(rx, y + 16);
  g.lineTo(PROGRESS_X0 - 12, y + 16);
  g.closePath();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
}

/** One runner's dot on the progress line. */
export function drawProgressDot(g: G, t: ThemeTokens, x: number, color: PlayerColor, alpha: number): void {
  g.save();
  g.globalAlpha = alpha;
  g.beginPath();
  g.arc(x, PROGRESS_Y, 12, 0, Math.PI * 2);
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = color.dark;
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  // The game's own layout, cropped to the track and scaled to the card.
  const k = height / 760;
  const W = width / k;
  g.save();
  g.scale(k, k);
  g.translate(0, -200);
  const cam = 10_000;
  const track: Track = {
    finishX: 1e9,
    crates: [
      { lane: 1, x: cam + W * 0.66, w: CRATE_W, broken: false },
      { lane: 2, x: cam + W * 0.92, w: CRATE_W, broken: false },
    ],
    mud: [],
    boosts: [{ lane: 0, x: cam + W * 0.8, taken: false }],
  };
  drawTrack(g, t, track, cam, W, 1080, 0);
  drawRoller(g, t, 230, 40, 0);
  const runner = (spec: Parameters<typeof drawAvatar>[1], x: number, lane: number, expression: 'happy' | 'hit', rotation: number): void => {
    drawShadow(g, t, x, laneY(lane), 1.3);
    drawAvatar(g, spec, x, laneY(lane) - 10, 130, { expression, rotation });
  };
  runner({ color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, W * 0.46, 1, 'happy', 0.12);
  runner({ color: 'sky', body: 'round', face: 'wide', extra: 'none' }, W * 0.5, 0.35, 'hit', -0.25);
  runner({ color: 'lime', body: 'drop', face: 'dots', extra: 'none' }, W * 0.34, 2, 'happy', 0.12);
  drawBurst(g, t, 'barge', W * 0.49, laneY(0.6), 140);
  g.restore();
}

// Tug of War's scenery, drawn from theme tokens only: the field with its mud
// pit, the two lines, the rope and its marker, the drum that keeps the beat,
// and the round-win panels. Shared by the game and its library card.

import { playerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';

/** Where the ground starts, on the 1920×1080 stage. */
export const GROUND_Y = 820;
export const CENTRE_X = 960;
/** The two lines, this far either side of the middle. The marker crossing one wins the round. */
export const LINE_DIST = 240;
/** The mud pit's half width and depth. */
export const PIT_HALF = 125;
export const PIT_DEPTH = 118;
/** Where the mud's surface sits below the ground line. */
export const MUD_DROP = 26;
/** The drum and its beat track: below the HUD's banners (two of them reach about 415), above the tallest players. */
export const BEAT_Y = 500;
export const DRUM_R = 62;
/** How far the beat dots start from the drum: two beats away. */
export const BEAT_TRACK = 420;
/** The round-win panels. */
export const PANEL_Y = 104;

export type TeamColor = 'team-1' | 'team-2';

/** The sky, two rows of far hills, and the ground with each team's turf and the pit cut into it. */
export function drawField(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, height: number, centre = CENTRE_X): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, GROUND_Y);
  g.fillStyle = t['world-ground-2'];
  for (const [radius, spacing, rise, shift, alpha] of [
    [320, 600, 0.42, 90, 0.55],
    [200, 380, 0.26, 0, 1],
  ] as const) {
    g.globalAlpha = alpha;
    for (let x = -shift; x < width + radius; x += spacing) {
      g.beginPath();
      g.arc(x, GROUND_Y + radius * (1 - rise), radius, Math.PI, 0);
      g.fill();
    }
  }
  g.globalAlpha = 1;

  const line = t['outline-width'] * 2;
  // The ground, with the pit as a rounded basin in the middle.
  g.fillStyle = t['world-wall'];
  g.fillRect(0, GROUND_Y, width, height - GROUND_Y);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(0, GROUND_Y, width, line * 1.5);
  // Each team's turf: a band in its colour along the top of the ground, out from the pit.
  const turf = 16;
  g.fillStyle = t['team-1'];
  g.fillRect(0, GROUND_Y + line * 1.5, centre - PIT_HALF, turf);
  g.fillStyle = t['team-2'];
  g.fillRect(centre + PIT_HALF, GROUND_Y + line * 1.5, width - centre - PIT_HALF, turf);
  // Clods in the ground, so it reads as earth.
  g.fillStyle = t['world-wall-edge'];
  g.globalAlpha = 0.5;
  for (let i = 0; i < 26; i++) {
    const x = ((i * 377) % width) + 20;
    const y = GROUND_Y + 70 + ((i * 131) % Math.max(40, height - GROUND_Y - 90));
    if (Math.abs(x - centre) < PIT_HALF + 40) continue;
    g.beginPath();
    g.ellipse(x, y, 22 + (i % 3) * 8, 9, 0, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  drawPit(g, t, centre);
}

function pitPath(g: CanvasRenderingContext2D, centre: number, inset = 0): void {
  const left = centre - PIT_HALF + inset;
  const right = centre + PIT_HALF - inset;
  g.beginPath();
  g.moveTo(left - 14, GROUND_Y);
  g.bezierCurveTo(left, GROUND_Y + PIT_DEPTH * 0.7, left + 30, GROUND_Y + PIT_DEPTH, centre, GROUND_Y + PIT_DEPTH);
  g.bezierCurveTo(right - 30, GROUND_Y + PIT_DEPTH, right, GROUND_Y + PIT_DEPTH * 0.7, right + 14, GROUND_Y);
  g.closePath();
}

/** The pit: a dark basin of mud with a lip, behind anyone in it. */
function drawPit(g: CanvasRenderingContext2D, t: ThemeTokens, centre: number): void {
  const line = t['outline-width'] * 2;
  pitPath(g, centre);
  g.fillStyle = t['world-void'];
  g.fill();
  g.lineWidth = line * 1.5;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
}

/**
 * The mud's surface, drawn over anyone sinking into the pit so they look waist
 * deep. `time` (ms) moves the bubbles; `stir` (0..1) makes the mud heave after a splash.
 */
export function drawMud(g: CanvasRenderingContext2D, t: ThemeTokens, time: number, stir = 0, centre = CENTRE_X): void {
  const top = GROUND_Y + MUD_DROP;
  g.save();
  pitPath(g, centre);
  g.clip();
  g.beginPath();
  g.moveTo(centre - PIT_HALF - 20, GROUND_Y + PIT_DEPTH + 10);
  const waves = 6;
  for (let i = 0; i <= waves; i++) {
    const x = centre - PIT_HALF - 20 + ((PIT_HALF * 2 + 40) * i) / waves;
    const y = top + Math.sin(time / 380 + i * 1.7) * (3 + stir * 9);
    g.lineTo(x, y);
  }
  g.lineTo(centre + PIT_HALF + 20, GROUND_Y + PIT_DEPTH + 10);
  g.closePath();
  g.fillStyle = t['world-void'];
  g.fill();
  // Bubbles that swell and pop.
  g.fillStyle = t['world-wall'];
  for (let i = 0; i < 5; i++) {
    const phase = (time / (900 + i * 170) + i * 0.37) % 1;
    const x = centre - PIT_HALF + 34 + ((i * 53) % (PIT_HALF * 2 - 68));
    const y = top + 18 + ((i * 29) % 50);
    g.globalAlpha = 0.7 * (1 - phase);
    g.beginPath();
    g.arc(x, y, 4 + phase * 10, 0, TAU);
    g.fill();
  }
  g.restore();
  g.globalAlpha = 1;
}

/** A team's line: a stripe across the ground and a pole with a pennant in the team's colour. */
export function drawLine(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, team: TeamColor, top: number, facing: 1 | -1, wave: number): void {
  const line = t['outline-width'] * 2;
  // The stripe on the ground.
  g.fillStyle = t[team];
  g.fillRect(x - 6, GROUND_Y, 12, 64);
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.strokeRect(x - 6, GROUND_Y, 12, 64);
  // The pole.
  g.lineCap = 'round';
  g.lineWidth = 10;
  g.strokeStyle = t['world-wall-edge'];
  g.beginPath();
  g.moveTo(x, GROUND_Y + 4);
  g.lineTo(x, top);
  g.stroke();
  // The pennant flutters, pointing away from the middle.
  const w = 78 * facing;
  g.beginPath();
  g.moveTo(x, top);
  g.quadraticCurveTo(x + w * 0.5, top + 10 + wave * 8, x + w, top + 24 + wave * 4);
  g.quadraticCurveTo(x + w * 0.5, top + 34 + wave * 6, x, top + 50);
  g.closePath();
  g.fillStyle = t[team];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
  g.lineCap = 'butt';
}

/**
 * The rope from `x0` to `x1` at height `y`. `slide` (stage pixels) moves its
 * twist marks, so the rope is seen to slide when the marker moves.
 */
export function drawRope(g: CanvasRenderingContext2D, t: ThemeTokens, x0: number, x1: number, y: number, slide: number, thickness = 18): void {
  g.lineCap = 'round';
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = thickness + t['outline-width'] * 2;
  g.beginPath();
  g.moveTo(x0, y);
  g.lineTo(x1, y);
  g.stroke();
  g.strokeStyle = t['world-line'];
  g.lineWidth = thickness;
  g.stroke();
  // Twist marks.
  g.save();
  g.beginPath();
  g.rect(x0, y - thickness, x1 - x0, thickness * 2);
  g.clip();
  g.strokeStyle = t['world-wall-edge'];
  g.globalAlpha = 0.45;
  g.lineWidth = 3;
  const step = 22;
  const offset = ((slide % step) + step) % step;
  for (let x = x0 - step + offset; x < x1 + step; x += step) {
    g.beginPath();
    g.moveTo(x - 6, y + thickness / 2 - 2);
    g.lineTo(x + 6, y - thickness / 2 + 2);
    g.stroke();
  }
  g.restore();
  g.lineCap = 'butt';
}

/** The marker: a knot on the rope with a ribbon hanging from it. `sway` is -1..1. */
export function drawMarker(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, sway: number): void {
  const line = t['outline-width'] * 2;
  g.save();
  g.translate(x, y);
  g.rotate(sway * 0.25);
  g.beginPath();
  g.moveTo(-16, 4);
  g.lineTo(16, 4);
  g.lineTo(22, 74);
  g.lineTo(0, 60);
  g.lineTo(-22, 74);
  g.closePath();
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
  g.beginPath();
  g.arc(x, y, 15, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
}

/** Two hands gripping the rope, in the player's colour. */
export function drawHands(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, color: string, edge: string, size: number): void {
  const r = size * 0.1;
  for (const dx of [-r * 1.25, r * 1.25]) {
    g.beginPath();
    g.arc(x + dx, y, r, 0, TAU);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = Math.max(2, t['outline-width']);
    g.strokeStyle = edge;
    g.stroke();
  }
}

/**
 * The drum, front on. `hit` (0..1) is how fresh the last beat is: the drum
 * swells and a ring spreads from it.
 */
export function drawDrum(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, hit: number): void {
  const line = t['outline-width'] * 2;
  if (hit > 0) {
    g.beginPath();
    g.arc(x, y, r * (1.05 + (1 - hit) * 0.55), 0, TAU);
    g.lineWidth = line * 2 * hit;
    g.strokeStyle = t['world-wall-edge'];
    g.globalAlpha = hit * 0.7;
    g.stroke();
    g.globalAlpha = 1;
  }
  const k = 1 + 0.16 * hit * hit;
  const R = r * k;
  // Shell, then the head inside its hoop.
  g.beginPath();
  g.arc(x, y, R, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.beginPath();
  g.arc(x, y, R * 0.78, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.fill();
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Lugs around the hoop.
  g.fillStyle = t['world-line'];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.2;
    g.beginPath();
    g.arc(x + Math.cos(a) * R * 0.89, y + Math.sin(a) * R * 0.89, R * 0.06, 0, TAU);
    g.fill();
  }
  // The beater's mark, brighter on the beat.
  g.beginPath();
  g.arc(x, y, R * 0.24, 0, TAU);
  g.fillStyle = hit > 0.5 ? t['world-item'] : t['world-line'];
  g.fill();
}

/**
 * The beat track: dots slide in from both sides and meet the drum on each beat.
 * `untilNext` is ms to the next beat; `periodMs` the beat's period.
 */
export function drawBeatTrack(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, untilNext: number, periodMs: number, active: boolean): void {
  const line = t['outline-width'] * 2;
  // The track.
  g.beginPath();
  g.roundRect(x - BEAT_TRACK - 24, y - 12, (BEAT_TRACK + 24) * 2, 24, 12);
  g.fillStyle = t['world-ground-2'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.globalAlpha = 0.5;
  g.stroke();
  g.globalAlpha = 1;
  // Ticks where the dots will be one beat away.
  g.fillStyle = t['world-wall-edge'];
  g.globalAlpha = 0.35;
  for (const side of [-1, 1]) {
    g.beginPath();
    g.arc(x + side * (BEAT_TRACK / 2), y, 6, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  if (!active || !(periodMs > 0)) return;
  for (let k = 0; k < 3; k++) {
    const away = (untilNext + k * periodMs) / periodMs; // beats away
    if (away > 2) break;
    const d = (away / 2) * BEAT_TRACK;
    const alpha = clamp(2.1 - away, 0, 1);
    for (const side of [-1, 1]) {
      g.beginPath();
      g.arc(x + side * (DRUM_R * 0.8 + d), y, 17, 0, TAU);
      g.globalAlpha = alpha;
      g.fillStyle = t['world-wall'];
      g.fill();
      g.lineWidth = line;
      g.strokeStyle = t['world-wall-edge'];
      g.stroke();
    }
  }
  g.globalAlpha = 1;
}

function star(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.48;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

/**
 * A team's round wins: a pill in its colour with a star slot per win needed.
 * `pop` (0..1) swells the newest star just after it is won.
 */
export function drawRoundPanel(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, team: TeamColor, wins: number, needed: number, pop: number): void {
  const line = t['outline-width'] * 2;
  const w = 96 + needed * 74;
  const h = 88;
  g.beginPath();
  g.roundRect(x - w / 2, y - h / 2 + t.lip, w, h, h / 2);
  g.fillStyle = t.outline;
  g.fill();
  g.beginPath();
  g.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
  g.fillStyle = t[team];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
  for (let i = 0; i < needed; i++) {
    const sx = x + (i - (needed - 1) / 2) * 74;
    const won = i < wins;
    const swell = won && i === wins - 1 ? 1 + 0.5 * pop * pop : 1;
    star(g, sx, y + 2, 28 * swell);
    if (won) {
      g.fillStyle = t['world-item'];
      g.fill();
      g.lineWidth = line;
      g.strokeStyle = t.outline;
      g.stroke();
    } else {
      g.globalAlpha = 0.35;
      g.fillStyle = t.outline;
      g.fill();
      g.globalAlpha = 1;
    }
  }
}

/** A small four-point sparkle, for a tap on the beat. */
export function drawSparkle(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, alpha: number): void {
  g.save();
  g.globalAlpha *= alpha;
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rr = i % 2 === 0 ? r : r * 0.32;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/** A drop of sweat, for a tired player. */
export function drawSweat(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, alpha: number): void {
  g.save();
  g.globalAlpha *= alpha;
  g.beginPath();
  g.moveTo(x, y - r * 1.8);
  g.quadraticCurveTo(x + r * 1.1, y - r * 0.2, x, y + r);
  g.quadraticCurveTo(x - r * 1.1, y - r * 0.2, x, y - r * 1.8);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/** A blob of mud flying out of the pit. */
export function drawSplash(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, alpha: number): void {
  g.globalAlpha = alpha;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-void'];
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.globalAlpha = 1;
}

/** The library card (776×184, cropped to its middle on the card): two against two over the mud, the drum above. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.save();
  // A close-up: the library shows the whole card small, so the players fill its height.
  const k = height / 260;
  g.scale(k, k);
  const W = width / k;
  const cx = W / 2;
  // The ground lands at 225 of 260.
  g.translate(0, 225 - GROUND_Y);
  drawField(g, t, W, GROUND_Y + 200, cx);
  const size = 190;
  const ropeY = GROUND_Y - size * 0.33;
  const players = [
    { color: 'tangerine', body: 'round', face: 'beam', extra: 'cap', side: -1, i: 0 },
    { color: 'grape', body: 'bean', face: 'cheeky', extra: 'none', side: -1, i: 1 },
    { color: 'sky', body: 'drop', face: 'wide', extra: 'propeller', side: 1, i: 0 },
    { color: 'lime', body: 'round', face: 'beam', extra: 'none', side: 1, i: 1 },
  ] as const;
  const shift = -30;
  const xOf = (p: (typeof players)[number]): number => cx + shift + p.side * (PIT_HALF + size * 0.3 + p.i * 165);
  drawRope(g, t, 0, W, ropeY, 0, 18);
  for (const p of players) {
    drawAvatar(g, { color: p.color, body: p.body, face: p.face, extra: p.extra }, xOf(p), ropeY, size, {
      expression: p.side < 0 ? 'happy' : 'hit',
      rotation: p.side * (p.side < 0 ? 0.36 : 0.12),
    });
  }
  for (const p of players) {
    const ramp = playerColor(p.color);
    drawHands(g, t, xOf(p) - p.side * size * 0.36, ropeY, ramp.base, ramp.dark, size);
  }
  drawMarker(g, t, cx + shift, ropeY, 0.4);
  drawDrum(g, t, cx + shift, GROUND_Y - 186, DRUM_R * 0.72, 0.5);
  g.restore();
}

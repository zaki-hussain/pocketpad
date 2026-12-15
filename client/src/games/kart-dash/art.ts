// Kart Dash's drawing: the track, karts, boost pads and boxes, tyre stacks, the
// minimap and the library card. It only reads the race; every colour that is
// not a player's comes from the theme. Coordinates are world units inside a
// camera (sdk/helpers withCamera) unless a function says it draws on the stage.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Box } from './race.ts';
import { PAD_SIZE, curvature, pointAt } from './tracks.ts';
import type { Gate, Pad, Track, Tyre } from './tracks.ts';

type G = CanvasRenderingContext2D;

export function font(t: ThemeTokens, size: number): string {
  return `${t['weight-display']} ${size}px ${t['font-display']}`;
}

/** 1st, 2nd, 3rd, 4th… */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

// ---------------------------------------------------------------------------
// The track
// ---------------------------------------------------------------------------

function traceLoop(g: G, track: Track, offset = 0): void {
  const n = track.xs.length;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const x = track.xs[i]! - track.ty[i]! * offset;
    const y = track.ys[i]! + track.tx[i]! * offset;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
}

/**
 * Everything that does not move: grass, fence, road, kerbs, the start line,
 * the grid and the tyre stacks. `seen` is the part of the world in view, so
 * the grass dots off screen are skipped; `zoom` keeps thin lines visible.
 */
export function drawTrack(g: G, t: ThemeTokens, track: Track, seen: Rect, zoom: number): void {
  const b = track.bounds;
  const px = 1 / zoom;
  // Grass, with a few tufts so movement shows off the road too.
  g.fillStyle = t['world-ground-2'];
  g.fillRect(b.x, b.y, b.w, b.h);
  const gap = 110;
  const x0 = Math.max(b.x, Math.floor(seen.x / gap) * gap);
  const y0 = Math.max(b.y, Math.floor(seen.y / gap) * gap);
  const x1 = Math.min(b.x + b.w, seen.x + seen.w);
  const y1 = Math.min(b.y + b.h, seen.y + seen.h);
  g.fillStyle = t['world-line'];
  g.globalAlpha = 0.55;
  for (let y = y0; y <= y1; y += gap) {
    for (let x = x0; x <= x1; x += gap) {
      const shift = ((Math.round(y / gap) % 2) * gap) / 2;
      g.fillRect(x + shift - 7, y - 2, 14, 4);
      g.fillRect(x + shift - 2, y - 7, 4, 14);
    }
  }
  g.globalAlpha = 1;

  // The fence round the edge.
  g.lineJoin = 'round';
  g.strokeStyle = t['world-wall'];
  g.lineWidth = 22;
  g.strokeRect(b.x - 11, b.y - 11, b.w + 22, b.h + 22);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = Math.max(4, t['outline-width'] * 1.5 * px);
  g.strokeRect(b.x, b.y, b.w, b.h);

  // The road: a dark edge, kerbs on the bends, then the surface.
  const w = track.spec.width;
  g.lineCap = 'round';
  traceLoop(g, track);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = w + Math.max(16, t['outline-width'] * 3 * px);
  g.stroke();
  drawKerbs(g, t, track);
  traceLoop(g, track);
  g.strokeStyle = t['world-ground'];
  g.lineWidth = w;
  g.stroke();

  // A dashed middle line: it streams past at speed.
  traceLoop(g, track);
  g.setLineDash([46, 54]);
  g.strokeStyle = t['world-line'];
  g.lineWidth = 7;
  g.stroke();
  g.setLineDash([]);

  drawStartLine(g, t, track);
  for (const tyre of track.tyres) drawTyre(g, t, tyre);
}

/** Striped kerbs along both edges where the road bends. */
function drawKerbs(g: G, t: ThemeTokens, track: Track): void {
  const n = track.xs.length;
  const bendy: boolean[] = [];
  for (let i = 0; i < n; i++) bendy.push(Math.abs(curvature(track, i * track.step, 70)) > 0.0016);
  const edge = track.halfWidth + 2;
  for (const side of [-1, 1]) {
    // Each run of bendy samples becomes one stroked stretch.
    const runs: number[][] = [];
    let run: number[] | null = null;
    for (let i = 0; i <= n; i++) {
      const on = bendy[i % n]!;
      if (on) {
        run ??= [];
        run.push(i % n);
      } else if (run) {
        runs.push(run);
        run = null;
      }
    }
    if (run) runs.push(run);
    for (const r of runs) {
      if (r.length < 4) continue;
      g.beginPath();
      r.forEach((i, k) => {
        const x = track.xs[i]! - track.ty[i]! * edge * side;
        const y = track.ys[i]! + track.tx[i]! * edge * side;
        if (k === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.lineCap = 'butt';
      g.lineWidth = 16;
      g.strokeStyle = t['world-item'];
      g.stroke();
      g.setLineDash([26, 26]);
      g.strokeStyle = t['world-wall'];
      g.stroke();
      g.setLineDash([]);
      g.lineCap = 'round';
    }
  }
}

/** A chequered band across the road at the start, and the grid's slots behind it. */
function drawStartLine(g: G, t: ThemeTokens, track: Track): void {
  const at = pointAt(track, 0);
  const angle = Math.atan2(at.ty, at.tx);
  const size = 22;
  const across = Math.floor(track.spec.width / size);
  g.save();
  g.translate(at.x, at.y);
  g.rotate(angle);
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < across; k++) {
      g.fillStyle = (row + k) % 2 === 0 ? t['world-item'] : t.outline;
      g.fillRect(-size + row * size, -track.halfWidth + k * (track.spec.width / across), size, track.spec.width / across);
    }
  }
  g.restore();
  // Grid slots: a bracket in front of each.
  g.strokeStyle = t['world-line'];
  g.lineWidth = 6;
  g.lineCap = 'round';
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2);
    const right = slot % 2 === 1;
    const back = 60 + row * 78 + (right ? 39 : 0);
    const p = pointAt(track, -back + 34);
    const side = (right ? 1 : -1) * track.halfWidth * 0.42;
    const cx = p.x - p.ty * side;
    const cy = p.y + p.tx * side;
    g.beginPath();
    g.moveTo(cx - p.ty * 26 - p.tx * 14, cy + p.tx * 26 - p.ty * 14);
    g.lineTo(cx - p.ty * 26, cy + p.tx * 26);
    g.lineTo(cx + p.ty * 26, cy - p.tx * 26);
    g.lineTo(cx + p.ty * 26 - p.tx * 14, cy - p.tx * 26 - p.ty * 14);
    g.stroke();
  }
}

function drawTyre(g: G, t: ThemeTokens, tyre: Tyre): void {
  g.beginPath();
  g.ellipse(tyre.x + 6, tyre.y + 10, tyre.r, tyre.r * 0.9, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  g.beginPath();
  g.arc(tyre.x, tyre.y, tyre.r, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Rings of the stack, and the hole in the middle.
  g.beginPath();
  g.arc(tyre.x, tyre.y, tyre.r * 0.68, 0, TAU);
  g.lineWidth = 5;
  g.stroke();
  g.beginPath();
  g.arc(tyre.x, tyre.y, tyre.r * 0.36, 0, TAU);
  g.fillStyle = t['world-void'];
  g.fill();
}

// ---------------------------------------------------------------------------
// Pads and boxes
// ---------------------------------------------------------------------------

/** A boost pad: a plate with chevrons that run forwards. */
export function drawPad(g: G, t: ThemeTokens, pad: Pad, now: number): void {
  const l = PAD_SIZE.l;
  const w = PAD_SIZE.w;
  g.save();
  g.translate(pad.x, pad.y);
  g.rotate(pad.angle);
  g.beginPath();
  g.roundRect(-l / 2, -w / 2, l, w, 14);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.clip();
  const shift = ((now / 6) % 36) - 36;
  g.lineWidth = 10;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let k = -l / 2 - 36; k < l / 2 + 36; k += 36) {
    const x = k + shift;
    g.beginPath();
    g.moveTo(x - 12, -w * 0.3);
    g.lineTo(x + 6, 0);
    g.lineTo(x - 12, w * 0.3);
    g.strokeStyle = t.warn;
    g.stroke();
  }
  g.restore();
}

/** A boost box: a little crate with a lightning bolt, bobbing and turning. Gone while taken. */
export function drawBox(g: G, t: ThemeTokens, box: Box, now: number): void {
  const back = box.backAt > 0 ? box.backAt - now : 0;
  if (back > 600) return;
  const grow = back > 0 ? 1 - back / 600 : 1;
  const r = 22 * grow;
  const bob = Math.sin(now / 260 + box.x) * 3;
  g.save();
  g.translate(box.x, box.y + bob);
  g.rotate(now / 900 + box.y);
  g.beginPath();
  g.roundRect(-r, -r, r * 2, r * 2, 8 * grow);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.fillStyle = t.warn;
  bolt(g, 0, 0, r * 0.8);
  g.restore();
}

/** A lightning bolt centred on (x, y), `r` tall each way, filled with the current fill. */
export function bolt(g: G, x: number, y: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r * 0.15, y - r);
  g.lineTo(x - r * 0.55, y + r * 0.12);
  g.lineTo(x - r * 0.02, y + r * 0.12);
  g.lineTo(x - r * 0.18, y + r);
  g.lineTo(x + r * 0.55, y - r * 0.16);
  g.lineTo(x + r * 0.02, y - r * 0.16);
  g.closePath();
  g.fill();
}

// ---------------------------------------------------------------------------
// Karts
// ---------------------------------------------------------------------------

export interface KartLook {
  x: number;
  y: number;
  heading: number;
  color: Pick<PlayerColor, 'base' | 'dark'>;
  /** Drawn bigger than life in the whole-track view. */
  scale: number;
  /** -1 to 1: the front wheels turn with it. */
  steer: number;
  boosting: boolean;
  /** Distance driven: the tyre treads roll. */
  rolled: number;
  alpha?: number;
}

/** Where the driver sits, in front of the kart's centre along its heading. */
export const SEAT = -6;

/** A kart from above, nose along its heading. The driver is drawn separately, upright, at the seat. */
export function drawKart(g: G, t: ThemeTokens, k: KartLook, now: number): void {
  const line = Math.max(3, t['outline-width'] * 1.3);
  g.save();
  g.globalAlpha = k.alpha ?? 1;
  g.translate(k.x, k.y);
  g.rotate(k.heading);
  g.scale(k.scale, k.scale);
  // Shadow.
  g.beginPath();
  g.ellipse(4, 8, 38, 26, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  // Boost flames out of the back.
  if (k.boosting) {
    const flicker = 0.8 + 0.2 * Math.sin(now / 30);
    for (const side of [-11, 11]) {
      g.beginPath();
      g.moveTo(-30, side - 7);
      g.quadraticCurveTo(-30 - 34 * flicker, side, -30, side + 7);
      g.closePath();
      g.fillStyle = t.warn;
      g.fill();
      g.beginPath();
      g.moveTo(-30, side - 4);
      g.quadraticCurveTo(-30 - 18 * flicker, side, -30, side + 4);
      g.closePath();
      g.fillStyle = t['world-item'];
      g.fill();
    }
  }
  // Wheels: the front pair turns with the steering; treads roll.
  for (const [wx, wy, front] of [
    [-18, -21, false],
    [-18, 21, false],
    [19, -20, true],
    [19, 20, true],
  ] as const) {
    g.save();
    g.translate(wx, wy);
    if (front) g.rotate(k.steer * 0.45);
    g.beginPath();
    g.roundRect(-10, -6, 20, 12, 4);
    g.fillStyle = t['world-wall-edge'];
    g.fill();
    g.strokeStyle = t['world-wall'];
    g.lineWidth = 2.5;
    const shift = (k.rolled % 8) - 4;
    g.beginPath();
    for (let x = -8 + shift; x < 10; x += 8) {
      g.moveTo(x, -5);
      g.lineTo(x, 5);
    }
    g.stroke();
    g.restore();
  }
  // Body: a rounded tub, a nose and a bumper.
  g.beginPath();
  g.moveTo(-28, -16);
  g.quadraticCurveTo(-30, 0, -28, 16);
  g.lineTo(14, 15);
  g.quadraticCurveTo(34, 10, 34, 0);
  g.quadraticCurveTo(34, -10, 14, -15);
  g.closePath();
  g.fillStyle = k.color.base;
  g.fill();
  g.lineJoin = 'round';
  g.lineWidth = line;
  g.strokeStyle = k.color.dark;
  g.stroke();
  // A stripe down the nose.
  g.beginPath();
  g.moveTo(12, 0);
  g.lineTo(30, 0);
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.strokeStyle = t['world-item'];
  g.globalAlpha *= 0.7;
  g.stroke();
  g.globalAlpha = k.alpha ?? 1;
  // The seat.
  g.beginPath();
  g.ellipse(SEAT - 2, 0, 15, 13, 0, 0, TAU);
  g.fillStyle = k.color.dark;
  g.fill();
  g.restore();
}

/** A round badge with a number, on the stage: a kart's place in the whole-track view. */
export function drawPlaceBadge(g: G, t: ThemeTokens, x: number, y: number, place: number, r = 17): void {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = Math.max(2.5, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.outline;
  g.font = font(t, r * 1.35);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(place), x, y + r * 0.06);
}

/** A chunky arrow on the stage, centred on (x, y), pointing along `angle`; it nudges the way it points. */
export function drawArrow(g: G, t: ThemeTokens, x: number, y: number, angle: number, size: number, fill: string, now: number): void {
  const nudge = Math.sin(now / 130) * size * 0.12;
  g.save();
  g.translate(x + Math.cos(angle) * nudge, y + Math.sin(angle) * nudge);
  g.rotate(angle);
  const s = size / 2;
  g.beginPath();
  g.moveTo(s, 0);
  g.lineTo(-s * 0.05, -s * 0.85);
  g.lineTo(-s * 0.05, -s * 0.36);
  g.lineTo(-s, -s * 0.36);
  g.lineTo(-s, s * 0.36);
  g.lineTo(-s * 0.05, s * 0.36);
  g.lineTo(-s * 0.05, s * 0.85);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.lineJoin = 'round';
  g.lineWidth = Math.max(3, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/** A gate a kart missed, marked across the road in that player's colour, pulsing. In the world. */
export function drawMissedGate(g: G, t: ThemeTokens, track: Track, gate: Gate, color: PlayerColor, now: number): void {
  const hw = track.halfWidth;
  const ax = gate.x + gate.ty * hw;
  const ay = gate.y - gate.tx * hw;
  const bx = gate.x - gate.ty * hw;
  const by = gate.y + gate.tx * hw;
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(ax, ay);
  g.lineTo(bx, by);
  g.strokeStyle = t.outline;
  g.lineWidth = 34;
  g.stroke();
  g.strokeStyle = color.base;
  g.lineWidth = 24;
  g.stroke();
  // A light dash running along it, pulsing.
  g.globalAlpha = 0.5 + 0.5 * Math.sin(now / 160);
  g.setLineDash([26, 30]);
  g.lineDashOffset = -now / 20;
  g.strokeStyle = color.on;
  g.lineWidth = 8;
  g.stroke();
  g.restore();
}

/** Small bolts beside a kart, one for each boost it carries, on the stage. */
export function drawBoostsHeld(g: G, t: ThemeTokens, x: number, y: number, count: number, r = 12): void {
  for (let i = 0; i < count; i++) {
    const cx = x + (i - (count - 1) / 2) * (r * 2.3);
    g.beginPath();
    g.arc(cx, y, r, 0, TAU);
    g.fillStyle = t['world-item'];
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = t.outline;
    g.stroke();
    g.fillStyle = t.warn;
    bolt(g, cx, y, r * 0.72);
  }
}

// ---------------------------------------------------------------------------
// Labels on the stage
// ---------------------------------------------------------------------------

/** How wide `drawPill` will draw this text. */
export function pillWidth(g: G, t: ThemeTokens, text: string, size: number, padX = size * 0.7): number {
  g.font = font(t, size);
  return g.measureText(text).width + padX * 2;
}

/**
 * A rounded label on the stage. `x` is its left edge unless `align` is
 * 'center' or 'right'. Returns its width.
 */
export function drawPill(
  g: G,
  t: ThemeTokens,
  text: string,
  x: number,
  y: number,
  o: { size: number; fill: string; ink: string; edge: string; align?: 'left' | 'center' | 'right'; padX?: number },
): number {
  const w = pillWidth(g, t, text, o.size, o.padX);
  const h = o.size * 1.45;
  const left = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
  g.beginPath();
  g.roundRect(left, y, w, h, h / 2);
  g.fillStyle = o.fill;
  g.fill();
  g.lineWidth = Math.max(3, t['outline-width']);
  g.strokeStyle = o.edge;
  g.stroke();
  g.fillStyle = o.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, left + w / 2, y + h / 2 + o.size * 0.05);
  return w;
}

// ---------------------------------------------------------------------------
// The minimap
// ---------------------------------------------------------------------------

export interface MapDot {
  x: number;
  y: number;
  color: Pick<PlayerColor, 'base' | 'dark'>;
  /** Drawn last and a little bigger. */
  lead?: boolean;
  dim?: boolean;
}

/** The whole track in a small panel, with a dot for each kart. `rect` is on the stage. */
export function drawMinimap(g: G, t: ThemeTokens, track: Track, rect: Rect, dots: MapDot[]): void {
  const pad = 14;
  g.save();
  g.beginPath();
  g.roundRect(rect.x - pad, rect.y - pad, rect.w + pad * 2, rect.h + pad * 2, t['radius-l']);
  g.fillStyle = t['world-bg'];
  g.globalAlpha = 0.88;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = Math.max(3, t['outline-width']);
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  const k = Math.min(rect.w / track.box.w, rect.h / track.box.h);
  const ox = rect.x + (rect.w - track.box.w * k) / 2 - track.box.x * k;
  const oy = rect.y + (rect.h - track.box.h * k) / 2 - track.box.y * k;
  g.translate(ox, oy);
  g.scale(k, k);
  g.lineJoin = 'round';
  traceLoop(g, track);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = track.spec.width + 8 / k;
  g.stroke();
  traceLoop(g, track);
  g.strokeStyle = t['world-ground'];
  g.lineWidth = track.spec.width;
  g.stroke();
  // The start line.
  const at = pointAt(track, 0);
  g.beginPath();
  g.moveTo(at.x + at.ty * track.halfWidth, at.y - at.tx * track.halfWidth);
  g.lineTo(at.x - at.ty * track.halfWidth, at.y + at.tx * track.halfWidth);
  g.lineWidth = 8 / k;
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
  // Dots in stage pixels, so they keep their size.
  const r = Math.max(10, Math.min(15, rect.w / 32));
  const ordered = [...dots.filter((d) => !d.lead), ...dots.filter((d) => d.lead)];
  for (const d of ordered) {
    const sx = ox + d.x * k;
    const sy = oy + d.y * k;
    g.beginPath();
    g.arc(sx, sy, d.lead ? r * 1.2 : r, 0, TAU);
    g.globalAlpha = d.dim ? 0.55 : 1;
    g.fillStyle = d.color.base;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t.outline;
    g.stroke();
    g.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground-2'];
  g.fillRect(0, 0, width, height);
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  // Tufts.
  g.fillStyle = t['world-line'];
  g.globalAlpha = 0.55;
  for (let y = 40; y < 640; y += 110) {
    for (let x = ((y / 110) % 2) * 55 + 20; x < W; x += 110) {
      g.fillRect(x - 7, y - 2, 14, 4);
      g.fillRect(x - 2, y - 7, 4, 14);
    }
  }
  g.globalAlpha = 1;
  // A wide, gentle bend of road across the card.
  const road = (): void => {
    g.beginPath();
    g.moveTo(-80, 470);
    g.bezierCurveTo(W * 0.3, 500, W * 0.5, 250, W * 0.78, 270);
    g.quadraticCurveTo(W * 0.92, 280, W + 80, 200);
  };
  g.lineCap = 'round';
  road();
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = 470;
  g.stroke();
  road();
  g.strokeStyle = t['world-ground'];
  g.lineWidth = 440;
  g.stroke();
  road();
  g.setLineDash([60, 70]);
  g.strokeStyle = t['world-line'];
  g.lineWidth = 12;
  g.stroke();
  g.setLineDash([]);
  // Chequers across the road on the left, inside the part of the card that is never cropped.
  g.save();
  g.translate(W * 0.19, 452);
  g.rotate(-0.1);
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 10; i++) {
      g.fillStyle = (row + i) % 2 === 0 ? t['world-item'] : t.outline;
      g.fillRect(row * 44 - 44, -220 + i * 44, 44, 44);
    }
  }
  g.restore();
  // A boost pad on the bend.
  g.save();
  g.translate(W * 0.6, 300);
  g.scale(1.8, 1.8);
  drawPad(g, t, { x: 0, y: 0, angle: -0.35, s: 0 }, 0);
  g.restore();
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  const kart = (x: number, y: number, heading: number, color: PlayerColor, boosting: boolean): void => {
    drawKart(g, t, { x, y, heading, color, scale: 4.2, steer: -0.4, boosting, rolled: 0 }, 0);
  };
  kart(W * 0.36, 430, -0.18, red, true);
  kart(W * 0.75, 262, -0.12, blue, false);
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, W * 0.36 - 22, 390, 236, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, W * 0.75 - 22, 224, 236, { expression: 'idle' });
  g.restore();
}

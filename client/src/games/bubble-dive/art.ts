// Bubble Dive's art: the water behind the cave, the divers' bubbles, pearls,
// clams, urchins, jellies, bursts and the library card. Theme tokens only; a
// player's colour appears only on that player's own bubble rim and pearl pops.
// The kit draws the rock and the currents.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { playerColor } from '../../../../shared/palette.ts';
import type { ColorId } from '../../../../shared/palette.ts';
import type { AvatarBody, AvatarExtra, AvatarFace } from '../../../../shared/avatar.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { PEARL_RADIUS } from './rules.ts';

/** Runs `draw` at an alpha on top of whatever alpha is already set. */
function faded(g: CanvasRenderingContext2D, alpha: number, draw: () => void): void {
  const before = g.globalAlpha;
  g.globalAlpha = before * alpha;
  draw();
  g.globalAlpha = before;
}

// ---------------------------------------------------------------------------
// Water
// ---------------------------------------------------------------------------

/** Slanting light from the surface: x of each shaft's top in a 2400 px band, its width, and its sway phase. */
const SHAFTS: readonly (readonly [number, number, number])[] = [
  [120, 150, 0],
  [620, 90, 1.7],
  [980, 220, 3.1],
  [1560, 120, 4.4],
  [1990, 170, 5.6],
];
const SHAFT_BAND = 2400;

/**
 * The water behind the cave, in stage coordinates over a viewport: the deep
 * fill, then slanting light from the surface and drifting motes, both moving
 * slower than the rock (`scrollX` is the camera's left edge in the world).
 */
export function drawWater(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  vp: { x: number; y: number; w: number; h: number },
  scrollX: number,
  time: number,
): void {
  g.save();
  g.beginPath();
  g.rect(vp.x, vp.y, vp.w, vp.h);
  g.clip();
  g.fillStyle = t['world-bg'];
  g.fillRect(vp.x, vp.y, vp.w, vp.h);

  // Light shafts: wide at the bottom, leaning right, fading downwards.
  const shift = -((scrollX * 0.15) % SHAFT_BAND);
  const lean = vp.h * 0.35;
  g.fillStyle = t['world-item'];
  for (let band = shift - SHAFT_BAND; band < vp.w + SHAFT_BAND; band += SHAFT_BAND) {
    for (const [x0, w, phase] of SHAFTS) {
      const x = vp.x + band + x0 + Math.sin(time / 2600 + phase) * 30;
      if (x + w * 3 + lean < vp.x || x - w > vp.x + vp.w) continue;
      // Two layers, the upper half brighter, so the light fades with depth.
      const glow = 0.022 + 0.008 * Math.sin(time / 1900 + phase);
      for (const depth of [1, 0.5]) {
        faded(g, glow, () => {
          g.beginPath();
          g.moveTo(x, vp.y);
          g.lineTo(x + w, vp.y);
          g.lineTo(x + w + (w * 1.4 + lean) * depth, vp.y + vp.h * depth);
          g.lineTo(x + lean * depth, vp.y + vp.h * depth);
          g.closePath();
          g.fill();
        });
      }
    }
  }

  // Motes drifting up, slower than the rock.
  const motes = 46;
  const drift = scrollX * 0.3;
  g.fillStyle = t['world-line'];
  for (let i = 0; i < motes; i++) {
    const seed = (i * 7919) % 1000;
    const span = vp.w + 200;
    const x = vp.x + ((((seed * 2.39 + i * 97) - drift) % span) + span) % span - 100;
    const rise = (time * (0.012 + (seed % 7) * 0.003) + seed * 3.1) % (vp.h + 80);
    const y = vp.y + vp.h + 40 - rise;
    const r = 1.5 + (seed % 3);
    faded(g, 0.18 + (seed % 5) * 0.04, () => {
      g.beginPath();
      g.arc(x + Math.sin(time / 900 + i) * 6, y, r, 0, TAU);
      g.fill();
    });
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Divers
// ---------------------------------------------------------------------------

/** The inside of a diver's bubble: a faint fill, drawn before the avatar. */
export function drawBubbleBack(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, alpha = 1): void {
  faded(g, 0.22 * alpha, () => {
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fillStyle = t['world-item'];
    g.fill();
  });
}

/**
 * The bubble's rim in the player's colour and a shine, drawn after the
 * avatar. `wobble` (0..1) squeezes it a little, as a swelling bubble does.
 */
export function drawBubbleFront(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  color: string,
  x: number,
  y: number,
  r: number,
  options: { alpha?: number; wobble?: number; time?: number } = {},
): void {
  const alpha = options.alpha ?? 1;
  const wobble = options.wobble ?? 0;
  const phase = (options.time ?? 0) / 160;
  const rx = r * (1 + 0.04 * wobble * Math.sin(phase));
  const ry = r * (1 - 0.04 * wobble * Math.sin(phase));
  const line = t['outline-width'];
  faded(g, alpha, () => {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.lineWidth = line * 3;
    g.strokeStyle = t.outline;
    faded(g, 0.35, () => g.stroke());
    g.lineWidth = line * 2;
    g.strokeStyle = color;
    g.stroke();
    // The shine: a short arc top left, and a dot.
    g.beginPath();
    g.arc(x, y, r * 0.78, Math.PI * 1.08, Math.PI * 1.42);
    g.lineWidth = Math.max(3, r * 0.09);
    g.lineCap = 'round';
    g.strokeStyle = t['world-item'];
    faded(g, 0.85, () => g.stroke());
    g.beginPath();
    g.arc(x + r * 0.36, y - r * 0.6, Math.max(2, r * 0.06), 0, TAU);
    g.fillStyle = t['world-item'];
    faded(g, 0.85, () => g.fill());
  });
}

/** Small bubbles trailing a diver that holds: each is (x, y, size 0..1, age 0..1). */
export function drawFizz(g: CanvasRenderingContext2D, t: ThemeTokens, bubbles: readonly { x: number; y: number; r: number; k: number }[]): void {
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t['world-item'];
  for (const b of bubbles) {
    faded(g, 0.7 * (1 - b.k), () => {
      g.beginPath();
      g.arc(b.x, b.y, b.r, 0, TAU);
      g.stroke();
    });
  }
}

/** A popped bubble: a ring flying apart in the player's colour, and droplets. `k` runs 0..1. */
export function drawBurst(g: CanvasRenderingContext2D, t: ThemeTokens, color: string, x: number, y: number, r: number, k: number): void {
  if (k >= 1) return;
  const grow = r * (1 + k * 0.9);
  faded(g, 1 - k, () => {
    g.setLineDash([grow * 0.35, grow * 0.3]);
    g.beginPath();
    g.arc(x, y, grow, k * 2, k * 2 + TAU);
    g.lineWidth = t['outline-width'] * 2 * (1 - k * 0.6);
    g.strokeStyle = color;
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = t['world-item'];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.3;
      const d = r * (1.1 + k * 1.4);
      g.beginPath();
      g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(1.5, r * 0.08 * (1 - k)), 0, TAU);
      g.fill();
    }
  });
}

/** "+1" rising over a diver in its colour, outlined so it reads on any water. `k` runs 0..1. */
export function drawGain(g: CanvasRenderingContext2D, t: ThemeTokens, text: string, color: string, x: number, y: number, k: number, size = 44): void {
  if (k >= 1) return;
  const rise = 70 * Math.sqrt(k);
  const pop = k < 0.15 ? 0.7 + (k / 0.15) * 0.3 : 1;
  faded(g, k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3, () => {
    g.font = `${t['weight-display']} ${Math.round(size * pop)}px ${t['font-display']}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = t['outline-width'] * 2.5;
    g.strokeStyle = t.outline;
    g.strokeText(text, x, y - rise);
    g.fillStyle = color;
    g.fillText(text, x, y - rise);
  });
}

/** Clear water behind the hauls at a cave's end, so pearls and rock behind them don't clutter the lines. */
export function drawHaulPanel(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, w: number, h: number, alpha = 1): void {
  faded(g, alpha * 0.82, () => {
    g.beginPath();
    if (typeof g.roundRect === 'function') g.roundRect(x, y, w, h, Math.min(w, h) * 0.25);
    else g.rect(x, y, w, h);
    g.fillStyle = t['world-bg'];
    g.fill();
  });
}

/** A diver's haul at a cave's end, left-aligned at (x, y) in its colour, outlined so it reads on any water. */
export function drawHaul(g: CanvasRenderingContext2D, t: ThemeTokens, text: string, color: string, x: number, y: number, size: number, alpha = 1): void {
  faded(g, alpha, () => {
    g.font = `${t['weight-display']} ${Math.round(size)}px ${t['font-display']}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = t['outline-width'] * 2.5;
    g.strokeStyle = t.outline;
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  });
}

// ---------------------------------------------------------------------------
// The cave's things
// ---------------------------------------------------------------------------

/** A pearl with a glint that comes round every few seconds. */
export function drawPearl(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, time: number, r = PEARL_RADIUS, alpha = 1): void {
  faded(g, alpha, () => {
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fillStyle = t['world-item'];
    g.fill();
    g.lineWidth = Math.max(2, t['outline-width'] * 0.8);
    g.strokeStyle = t.outline;
    g.stroke();
    g.beginPath();
    g.arc(x - r * 0.32, y - r * 0.32, r * 0.28, 0, TAU);
    g.fillStyle = t.surface;
    faded(g, 0.8, () => g.fill());
    // A glint: a small four-point star, now and then, different for each pearl.
    const beat = ((time + x * 3.1 + y * 1.7) % 2600) / 2600;
    if (beat < 0.18) {
      const s = Math.sin((beat / 0.18) * Math.PI) * r * 0.9;
      g.beginPath();
      g.moveTo(x + r * 0.4, y - r * 0.4 - s);
      g.lineTo(x + r * 0.4, y - r * 0.4 + s);
      g.moveTo(x + r * 0.4 - s, y - r * 0.4);
      g.lineTo(x + r * 0.4 + s, y - r * 0.4);
      g.lineWidth = 2;
      g.lineCap = 'round';
      g.strokeStyle = t.surface;
      g.stroke();
    }
  });
}

/** A clam sitting on the floor at (x, bottom), `w` wide; `open` 0..1; a big pearl inside if not yet taken. */
export function drawClam(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, bottom: number, w: number, open: number, pearl: boolean, time: number): void {
  const h = w * 0.36;
  const line = t['outline-width'];
  const hingeX = x - w / 2;
  const lipY = bottom - h;
  // Lower shell.
  g.beginPath();
  g.moveTo(hingeX, lipY);
  g.quadraticCurveTo(x, bottom + h * 0.35, x + w / 2, lipY);
  g.closePath();
  g.fillStyle = t['world-ground-2'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
  if (pearl && open > 0.05) drawPearl(g, t, x + w * 0.06, lipY - PEARL_RADIUS * 0.6, time, PEARL_RADIUS * 1.5);
  // Upper shell, swinging up from the hinge at the back.
  g.save();
  g.translate(hingeX, lipY);
  g.rotate(-open * 0.95);
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(w / 2, -h * 1.5, w, 0);
  g.closePath();
  g.fillStyle = t['world-ground'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
  // Ridges.
  g.lineWidth = Math.max(1.5, line * 0.6);
  g.strokeStyle = t['world-line'];
  for (const k of [0.3, 0.5, 0.7]) {
    g.beginPath();
    g.moveTo(w * k, -h * 0.05);
    g.lineTo(w * (0.5 + (k - 0.5) * 0.6), -h * 0.62);
    g.stroke();
  }
  g.restore();
}

/** An urchin filling one cell: a dark ball and spikes that sway. */
export function drawUrchin(g: CanvasRenderingContext2D, t: ThemeTokens, cx: number, cy: number, size: number, time: number): void {
  const r = size * 0.27;
  const spikes = 14;
  const sway = Math.sin(time / 420 + cx * 0.01) * 0.08;
  g.lineCap = 'round';
  for (const [width, color] of [
    [Math.max(4, t['outline-width'] * 2.2), t.outline],
    [Math.max(2, t['outline-width'] * 0.9), t['world-line']],
  ] as const) {
    g.lineWidth = width;
    g.strokeStyle = color;
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * TAU + sway;
      const long = i % 2 === 0 ? size * 0.5 : size * 0.4;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8);
      g.lineTo(cx + Math.cos(a) * long, cy + Math.sin(a) * long);
      g.stroke();
    }
  }
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
  g.fillStyle = t.bad;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.arc(cx - r * 0.3, cy - r * 0.3, r * 0.25, 0, TAU);
  g.fillStyle = t['world-item'];
  faded(g, 0.5, () => g.fill());
}

/** A jelly centred on (x, y), `size` across: a dome and trailing tentacles. */
export function drawJelly(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number, time: number): void {
  const pulse = Math.sin(time / 260 + x * 0.02);
  const w = size * (0.5 + 0.04 * pulse);
  const top = y - size * 0.34;
  const base = y + size * 0.06;
  g.lineCap = 'round';
  g.lineWidth = Math.max(3, t['outline-width'] * 1.1);
  g.strokeStyle = t['world-line'];
  for (let i = 0; i < 4; i++) {
    const sx = x - w * 0.6 + (i / 3) * w * 1.2;
    g.beginPath();
    g.moveTo(sx, base);
    for (let k = 1; k <= 4; k++) g.lineTo(sx + Math.sin(time / 300 + i + k) * 6, base + k * size * 0.1);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(x - w, base);
  g.bezierCurveTo(x - w, top - size * 0.1, x + w, top - size * 0.1, x + w, base);
  g.quadraticCurveTo(x, base - size * 0.1, x - w, base);
  g.closePath();
  g.fillStyle = t.bad;
  faded(g, 0.85, () => g.fill());
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.arc(x - w * 0.35, top + size * 0.12, size * 0.06, 0, TAU);
  g.fillStyle = t['world-item'];
  faded(g, 0.7, () => g.fill());
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

function rockBand(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, y: number, h: number, up: boolean): void {
  g.beginPath();
  g.moveTo(0, up ? 0 : y + h);
  for (let x = 0; x <= width + 40; x += 40) {
    const bump = Math.sin(x * 0.021) * h * 0.25 + Math.sin(x * 0.057) * h * 0.12;
    g.lineTo(x, up ? h + bump : y - bump);
  }
  g.lineTo(width, up ? 0 : y + h);
  g.closePath();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
}

/** The library card: three divers in bubbles over a current, pearls ahead, a clam on the floor. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  g.save();
  const k = height / 640;
  g.scale(k, k);
  const W = width / k;
  const H = 640;
  // A forward current through the middle.
  g.lineCap = 'round';
  g.strokeStyle = t['world-line'];
  g.lineWidth = 6;
  for (let i = 0; i < 9; i++) {
    const y = 300 + (i % 3) * 46;
    const x = ((i * 173) % W) - 40;
    faded(g, 0.5, () => {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 110, y);
      g.stroke();
    });
  }
  rockBand(g, t, W, 0, 90, true);
  rockBand(g, t, W, H - 80, 80, false);
  drawClam(g, t, W * 0.8, H - 92, 150, 1, true, 0);
  for (const [px, py] of [
    [0.62, 200],
    [0.7, 170],
    [0.78, 200],
    [0.66, 350],
    [0.74, 330],
  ] as const) {
    drawPearl(g, t, W * px, py, 0, 18);
  }
  const divers: { color: ColorId; body: AvatarBody; face: AvatarFace; extra: AvatarExtra; x: number; y: number }[] = [
    { color: 'sky', body: 'round', face: 'beam', extra: 'glasses', x: 0.42, y: 215 },
    { color: 'tangerine', body: 'drop', face: 'wide', extra: 'none', x: 0.26, y: 345 },
    { color: 'orchid', body: 'bean', face: 'cheeky', extra: 'bow', x: 0.12, y: 230 },
  ];
  for (const d of divers) {
    const x = W * d.x;
    drawFizz(g, t, [
      { x: x - 18, y: d.y + 110, r: 10, k: 0.2 },
      { x: x + 6, y: d.y + 140, r: 7, k: 0.4 },
      { x: x - 8, y: d.y + 168, r: 5, k: 0.6 },
    ]);
    drawBubbleBack(g, t, x, d.y, 96);
    drawAvatar(g, { color: d.color, body: d.body, face: d.face, extra: d.extra }, x, d.y + 6, 150, { expression: 'happy', rotation: -0.12 });
    drawBubbleFront(g, t, playerColor(d.color).base, x, d.y, 96);
  }
  g.restore();
}

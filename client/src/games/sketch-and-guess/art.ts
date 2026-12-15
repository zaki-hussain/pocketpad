// Sketch & Guess on the TV, apart from the drawing itself (the doodle kit's
// sheet) and the players (the shared avatars): hint tiles, the guess feed,
// face-down word cards, a pencil, a tick, and the library card. Theme colours
// only; hand in `ctx.theme` every frame.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Rect } from '../../sdk/helpers.ts';

export function displayFont(t: ThemeTokens, px: number): string {
  return `${t['weight-display']} ${Math.round(px)}px ${t['font-display']}`;
}

export function bodyFont(t: ThemeTokens, px: number): string {
  return `${t['weight-bold']} ${Math.round(px)}px ${t['font-body']}`;
}

/** A rounded box filled and outlined with the theme's line. */
export function roundBox(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect, fill: string, radius: number = t['radius-m'], stroke: string = t.outline): void {
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, Math.min(radius, r.w / 2, r.h / 2));
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = stroke;
  g.stroke();
}

/** The largest font size from `max` down to `min` at which `text` fits `width`. */
export function fitFont(g: CanvasRenderingContext2D, text: string, width: number, max: number, min: number, font: (px: number) => string): number {
  let px = max;
  for (; px > min; px -= 2) {
    g.font = font(px);
    if (g.measureText(text).width <= width) return px;
  }
  g.font = font(min);
  return min;
}

/** `text` cut short with an ellipsis so it fits `width` in the current font. */
export function clipText(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  const chars = [...text];
  while (chars.length > 1 && g.measureText(`${chars.join('')}…`).width > width) chars.pop();
  return `${chars.join('')}…`;
}

/** Springs from `from` to 1 over `ms` after `at` (game time). */
export function pop(now: number, at: number, ms = 360, from = 1.35): number {
  const k = Math.min(1, Math.max(0, (now - at) / ms));
  if (k >= 1) return 1;
  const overshoot = Math.sin(k * Math.PI) * 0.12;
  return from + (1 - from) * k + overshoot;
}

// ---------------------------------------------------------------------------
// Hint tiles
// ---------------------------------------------------------------------------

/** How the hint tiles sit in their area: see `hintLayout`. */
export interface HintLayout {
  /** One or two lines, each a list of words, each a list of slot indexes. */
  lines: number[][][];
  /** A tile's width and height, and the margin inside it. */
  tile: number;
  tileH: number;
  inset: number;
  /** The letters' type size. */
  letterPx: number;
}

/** Space between words, in tiles. */
const WORD_GAP = 0.55;
/** Space between two lines, in tile heights. */
const LINE_GAP = 0.18;

/**
 * The tiles for `slots` (the doodle kit's `hintSlots`) in `area`: on one line,
 * or broken between words into two, whichever gives the bigger tiles. Never
 * more than two lines, so the letters stay big enough to read across a room.
 */
export function hintLayout(slots: readonly (string | null)[], area: Rect): HintLayout {
  // Words, as runs of slot indexes.
  const words: number[][] = [];
  let run: number[] = [];
  slots.forEach((slot, i) => {
    if (slot === ' ') {
      if (run.length) words.push(run);
      run = [];
    } else run.push(i);
  });
  if (run.length) words.push(run);

  const widthOf = (line: number[][]): number => line.reduce((n, w) => n + w.length, 0) + Math.max(0, line.length - 1) * WORD_GAP;
  const maxTile = Math.min(92, area.h * 0.8);
  const tileFor = (lines: number[][][]): number =>
    Math.min(maxTile, area.w / Math.max(1, ...lines.map(widthOf)), area.h / (lines.length * (1 + LINE_GAP)) / 1.12);
  let lines: number[][][] = [words];
  // The best place to break, if any: the one with the narrowest longer line.
  for (let i = 1; i < words.length; i += 1) {
    const two = [words.slice(0, i), words.slice(i)];
    if (tileFor(two) > tileFor(lines)) lines = two;
  }
  const tile = tileFor(lines);
  const tileH = tile * 1.12;
  const inset = Math.max(3, tile * 0.07);
  return { lines, tile, tileH, inset, letterPx: (tileH - inset * 2) * 0.66 };
}

/**
 * One tile per letter of the word, on one line or two (`hintLayout`). `slots`
 * is the doodle kit's `hintSlots`: a character that shows, null for a letter
 * still hidden, ' ' between words. `poppedAt` maps a slot's index to the game
 * time it was revealed, for the pop. `solved` draws every tile as found.
 */
export function drawHintTiles(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  slots: readonly (string | null)[],
  area: Rect,
  options: { now: number; poppedAt?: ReadonlyMap<number, number>; solved?: boolean } = { now: 0 },
): void {
  if (slots.length === 0) return;
  const { lines, tile, tileH, inset } = hintLayout(slots, area);
  const widthOf = (line: number[][]): number => line.reduce((n, w) => n + w.length, 0) + Math.max(0, line.length - 1) * WORD_GAP;
  const total = lines.length * tileH + (lines.length - 1) * tileH * LINE_GAP;
  let y = area.y + (area.h - total) / 2;
  for (const line of lines) {
    let x = area.x + (area.w - widthOf(line) * tile) / 2;
    for (const word of line) {
      for (const i of word) {
        const slot = slots[i];
        const box = { x: x + inset, y: y + inset, w: tile - inset * 2, h: tileH - inset * 2 };
        const letter = typeof slot === 'string' && /[\p{L}\p{N}]/u.test(slot);
        if (slot !== null && !letter) {
          // Punctuation shows as it is, without a tile.
          g.font = displayFont(t, tile * 0.7);
          g.fillStyle = t['on-bg'];
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(slot ?? '', x + tile / 2, y + tileH / 2);
        } else {
          const k = slot !== null ? pop(options.now, options.poppedAt?.get(i) ?? -1e9) : 1;
          g.save();
          g.translate(box.x + box.w / 2, box.y + box.h / 2);
          g.scale(k, k);
          const local = { x: -box.w / 2, y: -box.h / 2, w: box.w, h: box.h };
          if (slot === null) {
            roundBox(g, t, local, t['surface-2'], t['radius-s'], t['surface-edge']);
            g.fillStyle = t['ink-soft'];
            g.fillRect(-box.w * 0.28, box.h * 0.22, box.w * 0.56, Math.max(3, box.h * 0.06));
          } else {
            roundBox(g, t, local, t.surface, t['radius-s'], options.solved ? t.good : t.outline);
            g.font = displayFont(t, box.h * 0.66);
            g.fillStyle = t.ink;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(slot.toUpperCase(), 0, box.h * 0.04);
          }
          g.restore();
        }
        x += tile;
      }
      x += tile * WORD_GAP;
    }
    y += tileH * (1 + LINE_GAP);
  }
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

/** A pencil, its tip at (x, y), pointing down-left at `angle` 0. */
export function drawPencil(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number, angle = 0): void {
  g.save();
  g.translate(x, y);
  g.rotate(-Math.PI / 4 + angle);
  const w = size * 0.22;
  const body = size * 0.62;
  const tip = size * 0.2;
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  // Tip: wood, then lead.
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(-w / 2, -tip);
  g.lineTo(w / 2, -tip);
  g.closePath();
  g.fillStyle = t['surface-2'];
  g.fill();
  g.stroke();
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(-w * 0.18, -tip * 0.36);
  g.lineTo(w * 0.18, -tip * 0.36);
  g.closePath();
  g.fillStyle = t.outline;
  g.fill();
  // Body and eraser.
  g.beginPath();
  g.rect(-w / 2, -tip - body, w, body);
  g.fillStyle = t.accent;
  g.fill();
  g.stroke();
  g.beginPath();
  g.roundRect(-w / 2, -tip - body - w * 0.7, w, w * 0.7, [w * 0.3, w * 0.3, 0, 0]);
  g.fillStyle = t.bad;
  g.fill();
  g.stroke();
  g.restore();
}

/** A tick mark centred on (x, y). */
export function drawTick(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number, color: string = t.good): void {
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const path = (): void => {
    g.beginPath();
    g.moveTo(x - size * 0.36, y + size * 0.02);
    g.lineTo(x - size * 0.1, y + size * 0.28);
    g.lineTo(x + size * 0.38, y - size * 0.26);
  };
  path();
  g.lineWidth = size * 0.3;
  g.strokeStyle = t.outline;
  g.stroke();
  path();
  g.lineWidth = size * 0.18;
  g.strokeStyle = color;
  g.stroke();
  g.restore();
}

/** A face-down card (the words the artist picks from stay on their phone). */
export function drawCardBack(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, w: number, h: number, angle: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.fillStyle = t['world-shadow'];
  g.beginPath();
  g.roundRect(-w / 2 + 6, -h / 2 + 8, w, h, t['radius-m']);
  g.fill();
  roundBox(g, t, { x: -w / 2, y: -h / 2, w, h }, t.accent, t['radius-m']);
  g.font = displayFont(t, h * 0.5);
  g.fillStyle = t['on-accent'];
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('?', 0, h * 0.03);
  g.restore();
}

/** A speech bubble with a short tail on its left, at the middle. */
export function drawBubble(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect, fill: string, stroke: string = t.outline): void {
  const tail = Math.min(18, r.h * 0.3);
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, Math.min(t['radius-m'], r.h / 2));
  g.moveTo(r.x + 1, r.y + r.h / 2 - tail * 0.6);
  g.lineTo(r.x - tail, r.y + r.h / 2);
  g.lineTo(r.x + 1, r.y + r.h / 2 + tail * 0.6);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = stroke;
  g.stroke();
  // Hide the outline where the tail joins the box.
  g.beginPath();
  g.rect(r.x - 1, r.y + r.h / 2 - tail * 0.6 + t['outline-width'], t['outline-width'] + 2, tail * 1.2 - t['outline-width'] * 2);
  g.fillStyle = fill;
  g.fill();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

/** The library card: an artist at a sketch, hint tiles, and guessers wondering. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  g.save();
  const k = height / 184;
  g.scale(k, k);
  const W = width / k;

  // The sketch: a sheet with a house doodled in the theme's ink.
  g.save();
  g.translate(150, 96);
  g.rotate(-0.06);
  g.fillStyle = t['world-shadow'];
  g.fillRect(-92 + 6, -74 + 8, 184, 150);
  roundBox(g, t, { x: -92, y: -74, w: 184, h: 150 }, t.surface, t['radius-s']);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = t.ink;
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(-44, 46);
  g.lineTo(-44, -2);
  g.lineTo(0, -40);
  g.lineTo(44, -2);
  g.lineTo(44, 46);
  g.closePath();
  g.moveTo(-10, 46);
  g.lineTo(-10, 14);
  g.lineTo(12, 14);
  g.lineTo(12, 46);
  g.stroke();
  g.beginPath();
  g.arc(56, -46, 12, 0, Math.PI * 2);
  g.stroke();
  g.restore();
  drawPencil(g, t, 214, 128, 96, 0.25);
  drawAvatar(g, { color: 'tangerine', body: 'round', face: 'beam', extra: 'none' }, 286, 120, 120, { expression: 'happy', rotation: -0.08 });

  // Hint tiles.
  drawHintTiles(g, t, ['h', null, null, null, 'e'], { x: 360, y: 26, w: 230, h: 64 }, { now: 0 });

  // Guessers with bubbles.
  const guessers = [
    { color: 'sky', body: 'drop', face: 'wide', extra: 'none', x: 420 },
    { color: 'lime', body: 'bean', face: 'cheeky', extra: 'cap', x: 530 },
    { color: 'grape', body: 'square', face: 'dots', extra: 'none', x: Math.min(W - 70, 640) },
  ] as const;
  guessers.forEach((f, i) => {
    drawAvatar(g, { color: f.color, body: f.body, face: f.face, extra: f.extra }, f.x, 140, 92, { expression: i === 1 ? 'happy' : 'idle', rotation: (i - 1) * 0.08 });
  });
  drawBubble(g, t, { x: 466, y: 96, w: 40, h: 34 }, t.surface);
  g.font = displayFont(t, 24);
  g.fillStyle = t.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('?', 486, 114);
  drawTick(g, t, Math.min(W - 70, 640) + 46, 100, 30);
  g.restore();
}

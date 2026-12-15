// Sanitising: what a game does to a drawing or a text from a phone before it
// keeps it, shows it on the TV or hands it to another phone. Phones are not
// trusted, and the SDK only checks an event's shape; this makes the content safe
// to draw and small enough to keep.
//
// Used by: all three games (the kit's phases and live drawings already call it).
//
// sanitizeDrawing:
//   - rejects anything that is not a version-1 drawing (null back);
//   - clamps the aspect to ASPECT_MIN..ASPECT_MAX, widths to WIDTH_MIN..WIDTH_MAX,
//     and every point onto the page, rounded to whole units;
//   - drops a stroke whose ink is not a CSS hex colour (or recolours it with
//     `options.ink`), drops strokes with no points and a trailing odd coordinate;
//     a stroke with a bad width gets the pad's middle width;
//   - replaces a bad paper colour with `options.bg`, or the pad's DRAW_PAD_PAPER;
//   - keeps at most MAX_DRAWING_STROKES strokes and MAX_DRAWING_POINTS points
//     (shared/limits.ts), cutting the rest off the end rather than refusing it all.
//   It never changes its input.
//
// sanitizeText: trims, folds runs of white space into one space, removes control
// and invisible formatting characters, and cuts it to `maxLength` characters.
// Null when nothing is left.
//
//   ctx.input.on('pad', 'drawing', (player, e) => {
//     const drawing = sanitizeDrawing(e.drawing);
//     if (drawing) saved.set(player.id, drawing);
//   });
//   const prompt = sanitizeText(e.text, PROMPT_LENGTH) ?? ctx.random.pick(TELEPHONE_PROMPTS);

import { DRAW_COORD_MAX, DRAW_PAD_PAPER, DRAW_PAD_SIZES } from '../../../../shared/controller.ts';
import type { Drawing, Stroke } from '../../../../shared/controller.ts';
import { MAX_DRAWING_POINTS, MAX_DRAWING_STROKES, MAX_TEXT_INPUT_LENGTH } from '../../../../shared/limits.ts';

/** Narrowest and widest pads the kit accepts (width / height). */
export const ASPECT_MIN = 0.5;
export const ASPECT_MAX = 2;

/** Thinnest and thickest line, in drawing units (the pad is 1000 across). */
export const WIDTH_MIN = 1;
export const WIDTH_MAX = 160;

/** What to substitute for bad values instead of dropping them. */
export interface SanitizeOptions {
  /** Paper for a drawing whose `bg` is not a hex colour. Default DRAW_PAD_PAPER. */
  bg?: string;
  /** Ink for a stroke whose colour is not a hex colour. Default: the stroke is dropped. */
  ink?: string;
}

/** A CSS hex colour: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
}

/** A safe copy of a drawing from a phone (see the header), or null if it is not a drawing at all. */
export function sanitizeDrawing(raw: unknown, options: SanitizeOptions = {}): Drawing | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const d = raw as Record<string, unknown>;
  if (d.v !== 1 || !Array.isArray(d.strokes)) return null;
  const aspect = clampAspect(d.aspect);
  const bg = isHexColor(d.bg) ? d.bg : isHexColor(options.bg) ? options.bg : DRAW_PAD_PAPER;
  const ink = isHexColor(options.ink) ? options.ink : null;
  const height = DRAW_COORD_MAX / aspect;
  const strokes: Stroke[] = [];
  let points = 0;
  for (const item of d.strokes as unknown[]) {
    if (strokes.length >= MAX_DRAWING_STROKES || points >= MAX_DRAWING_POINTS) break;
    if (typeof item !== 'object' || item === null) continue;
    const s = item as Record<string, unknown>;
    const c = isHexColor(s.c) ? s.c : ink;
    if (c === null || !Array.isArray(s.p)) continue;
    const p = cleanPoints(s.p as unknown[], height, MAX_DRAWING_POINTS - points);
    if (p.length === 0) continue;
    points += p.length / 2;
    strokes.push({ c, w: clampWidth(s.w), p });
  }
  return { v: 1, aspect, bg, strokes };
}

/** The aspect a drawing is shown at: a finite number clamped to the kit's range, else 1. */
export function clampAspect(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(ASPECT_MAX, Math.max(ASPECT_MIN, value)) : 1;
}

/** A line width clamped to the kit's range; a bad one is the pad's middle width. */
export function clampWidth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DRAW_PAD_SIZES[Math.floor(DRAW_PAD_SIZES.length / 2)] ?? 12;
  return Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, value));
}

/**
 * Flattened points kept on a page `height` units tall, rounded to whole
 * units: pairs with a non-number are skipped, a trailing odd value is dropped,
 * and at most `room` points are kept.
 */
export function cleanPoints(raw: readonly unknown[], height: number, room: number = MAX_DRAWING_POINTS): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < raw.length && out.length < room * 2; i += 2) {
    const x = raw[i];
    const y = raw[i + 1];
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push(Math.round(Math.min(DRAW_COORD_MAX, Math.max(0, x))), Math.round(Math.min(height, Math.max(0, y))));
  }
  return out;
}

/**
 * Tidied text from a phone (see the header), or null when it is empty or not a
 * string. `maxLength` counts characters as people see them, not UTF-16 units.
 */
export function sanitizeText(raw: unknown, maxLength: number = MAX_TEXT_INPUT_LENGTH): string | null {
  if (typeof raw !== 'string') return null;
  const limit = Math.max(0, Math.min(Math.floor(maxLength), MAX_TEXT_INPUT_LENGTH));
  const text = raw
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    // Control, private-use and invisible formatting characters (bidi overrides,
    // zero-width spaces). The zero-width joiner stays: emoji are built with it.
    .replace(/[\p{Cc}\p{Co}\p{Cs}]|(?!\u200d)\p{Cf}/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  const cut = graphemes(text).slice(0, limit).join('').trim();
  return cut === '' ? null : cut;
}

/** The characters of a string as a person counts them. */
function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

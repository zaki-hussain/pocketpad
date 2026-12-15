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
//   - replaces a bad paper colour with `options.bg`, or `''` (paper not known);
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

import type { Drawing } from '../../../../shared/controller.ts';
import { MAX_TEXT_INPUT_LENGTH } from '../../../../shared/limits.ts';

/** Narrowest and widest pads the kit accepts (width / height). */
export const ASPECT_MIN = 0.5;
export const ASPECT_MAX = 2;

/** Thinnest and thickest line, in drawing units (the pad is 1000 across). */
export const WIDTH_MIN = 1;
export const WIDTH_MAX = 160;

/** What to substitute for bad values instead of dropping them. */
export interface SanitizeOptions {
  /** Paper for a drawing whose `bg` is not a hex colour. Default `''` (paper not known). */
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
  throw new Error('doodle-kit: not built yet');
}

/**
 * Tidied text from a phone (see the header), or null when it is empty or not a
 * string. `maxLength` counts characters as people see them, not UTF-16 units.
 */
export function sanitizeText(raw: unknown, maxLength: number = MAX_TEXT_INPUT_LENGTH): string | null {
  throw new Error('doodle-kit: not built yet');
}

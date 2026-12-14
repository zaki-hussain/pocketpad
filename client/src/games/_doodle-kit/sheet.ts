// Drawings on the TV: a player's picture as a sheet of paper on the stage
// canvas, and a line of words as a card. Pure drawing functions: hand them
// `ctx.theme` every frame (the theme can change mid-game).
//
// Used by: all three games, and by the album, the replay and the demo.
//
// What comes from where:
//   - the ink and the paper are the player's art and stay exactly as drawn
//     (`stroke.c`, `drawing.bg`); a drawing whose paper is not known (`bg` '')
//     is shown on the theme's `surface`;
//   - everything around it comes from the theme: the outline (`outline`,
//     `outline-width`), the corners (`radius-s`), the shadow (`world-shadow`),
//     the glow (`glow`), a hand-drawn edge (`wobble`), and for text cards the
//     card (`surface`, `ink`) and the type (`font-display`, `weight-display`).
//
// A sheet keeps its drawing's shape: `drawSheet` fits the largest sheet of the
// drawing's aspect inside the area you give it, centred, and returns where it
// went, so name tags and avatars can be placed against it.
//
//   render(g) {
//     const t = ctx.theme;
//     const sheet = drawSheet(g, t, drawing, { x: 560, y: 200, w: 800, h: 760 }, { tilt: -0.02 });
//     ctx.drawAvatar(g, author, sheet.x, sheet.y + sheet.h, 96);
//     drawTextCard(g, t, 'a dragon eating pizza', { x: 160, y: 200, w: 360, h: 200 });
//   }
//
//   // A live whiteboard (Sketch & Guess), with the pen's tip marked:
//   drawSheet(g, t, live.drawing(artist.id), board, { tip: true, shadow: false });

import type { Drawing } from '../../../../shared/controller.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import type { Rect } from '../../sdk/helpers.ts';

export interface SheetStyle {
  /** How much of the drawing is inked, 0..1, stroke by stroke in drawing order (a replay). Default 1. */
  progress?: number;
  /** Turns the sheet about its centre, in radians: a casual pile of pages. Default 0. */
  tilt?: number;
  /** Grows or shrinks the sheet about its centre: pops and page flips. Default 1. */
  scale?: number;
  /** 0..1. Default 1. */
  alpha?: number;
  /** A drop shadow under the sheet. Default true. */
  shadow?: boolean;
  /** Marks the end of the last stroke with a pen dot: a picture being drawn live. Default false. */
  tip?: boolean;
  /** Paper left around the drawing, as a share of the sheet's shorter side. Default 0.04. */
  margin?: number;
  /** Seeds the hand-drawn edge under a wobbly theme, so it does not shimmer between frames. Default 0. */
  seed?: number;
}

export interface CardStyle {
  tilt?: number;
  scale?: number;
  alpha?: number;
  shadow?: boolean;
  /** Largest and smallest type size in stage pixels; the text shrinks to fit. Defaults 72 and 28. */
  maxFont?: number;
  minFont?: number;
  seed?: number;
}

/** The largest rectangle of this aspect (width / height) that fits in `area`, centred in it. */
export function fitSheet(aspect: number, area: Rect): Rect {
  const a = aspect > 0 ? aspect : 1;
  const w = Math.min(area.w, area.h * a);
  const h = w / a;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/**
 * Draws a sheet of paper with the drawing on it, fitted inside `area` (see the
 * header). `drawing` null draws an empty sheet of the theme's paper, square.
 * Returns the sheet's rectangle before tilt and scale.
 */
export function drawSheet(g: CanvasRenderingContext2D, theme: ThemeTokens, drawing: Drawing | null, area: Rect, style: SheetStyle = {}): Rect {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Only the ink: the strokes scaled into `rect` (which should already have the
 * drawing's aspect), with round ends and joins, no paper and no frame.
 * `progress` as in SheetStyle. For thumbnails and custom frames.
 */
export function drawInk(g: CanvasRenderingContext2D, drawing: Drawing, rect: Rect, progress = 1): void {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Draws a card with a short text on it (a prompt, a description, a guess),
 * filling `area`. The text wraps onto lines and shrinks between `maxFont` and
 * `minFont` to fit; below that it is cut short with an ellipsis. Returns the
 * card's rectangle.
 */
export function drawTextCard(g: CanvasRenderingContext2D, theme: ThemeTokens, text: string, area: Rect, style: CardStyle = {}): Rect {
  throw new Error('doodle-kit: not built yet');
}

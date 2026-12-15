// Where each team's copy goes on the TV: clear of the score strip and the
// round clock (the kit's playArea, sized for two-digit stars so nothing moves
// when a star count reaches 10), split the way the kit's splitViews splits,
// and, with two or more copies, a band over each one for its team tag, so a
// tag never covers a lamp or a lever.

import type { Rect } from '../../sdk/helpers.ts';
import { playArea, splitViews } from '../_platform-kit/camera.ts';

/** Stars reach 12 at most (two a level): the strip is laid out for two digits from the start. */
export const STAR_DIGITS = 2;
/** The team tag's text size in stage pixels: no smaller than the SDK's name tags. */
export const TEAM_TAG_PX = 28;
/** The band over each copy holding its team tag, in stage pixels: the tag's pill (1.5 times its text) and a gap. */
export const TAG_BAND = 48;

export interface CopyPlace {
  /** The level is fitted inside this. */
  view: Rect;
  /** The team tag's band, just over the view; null with a single copy (no tag). */
  tag: Rect | null;
}

/**
 * Places `count` copies of a level of this `aspect` (width / height) for a
 * game of `players` (the strip's cells). The views stay put for the level.
 */
export function placeCopies(count: number, aspect: number, players: number): CopyPlace[] {
  const n = Math.max(1, Math.floor(count));
  const strip = { players, digits: STAR_DIGITS, clock: true };
  if (n === 1) return [{ view: playArea({ ...strip, aspect }), tag: null }];
  // Each box is a view and its band; the band is fixed in pixels, so the box's shape depends on its width.
  const boxes = (area: Rect): Rect[] => {
    let shape = aspect;
    let found = splitViews(n, shape, area);
    for (let i = 0; i < 4; i += 1) {
      const w = found[0]!.w;
      shape = w / (w / aspect + TAG_BAND);
      found = splitViews(n, shape, area);
    }
    return found;
  };
  // Whether they fit better beside the clock or under it depends on the shape they make together.
  const under = boxes(playArea(strip));
  const x0 = Math.min(...under.map((b) => b.x));
  const y0 = Math.min(...under.map((b) => b.y));
  const x1 = Math.max(...under.map((b) => b.x + b.w));
  const y1 = Math.max(...under.map((b) => b.y + b.h));
  const placed = boxes(playArea({ ...strip, aspect: (x1 - x0) / (y1 - y0) }));
  return placed.map((b) => ({
    tag: { x: b.x, y: b.y, w: b.w, h: TAG_BAND },
    view: { x: b.x, y: b.y + TAG_BAND, w: b.w, h: b.h - TAG_BAND },
  }));
}

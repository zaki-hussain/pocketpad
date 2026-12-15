/**
 * Where name tags go so none covers another and none sits in the rock: each
 * off its runner's head, pushed a step further out while it would cover a tag
 * already placed, and kept inside the open corridor. A runner just off one
 * surface keeps its tag on the old side until there is room on the new one.
 */

/** One runner's tag, in world units. */
export interface TagSpot {
  /** The tag's centre across, and its avatar's centre down. */
  x: number;
  centre: number;
  /** The side it wants: -1 above the avatar (a floor runner), 1 below (a ceiling runner). */
  side: number;
  width: number;
  /**
   * Where it is now, if it is easing towards its place: kept there while that
   * covers no tag already placed and is in the corridor, else placed afresh.
   */
  reach?: number;
}

export interface TagLayout {
  /** Tag centre to avatar centre for the nearest tag. */
  reach: number;
  /** Each further tag in a stack is this much further. */
  step: number;
  height: number;
  /** Clear space kept between tags side by side and above each other. */
  gapX: number;
  gapY: number;
  /** The open corridor (world y): tags stay wholly between these where they can. */
  top: number;
  bottom: number;
}

/** Where a tag went: its side of the avatar and how far its centre is from the avatar's. */
export interface TagPlace {
  side: number;
  reach: number;
}

/** A place for each tag, in order: earlier spots get the nearer places. */
export function placeTags(spots: readonly TagSpot[], layout: TagLayout): TagPlace[] {
  const placed: { x: number; y: number; w: number }[] = [];
  const covers = (s: TagSpot, y: number): boolean =>
    placed.some((p) => Math.abs(p.x - s.x) < (p.w + s.width) / 2 + layout.gapX && Math.abs(p.y - y) < layout.height + layout.gapY);
  const inside = (y: number): boolean => y - layout.height / 2 >= layout.top && y + layout.height / 2 <= layout.bottom;
  /** The nearest free place on one side, inside the corridor unless `anywhere`. */
  const free = (s: TagSpot, side: number, anywhere: boolean): TagPlace | null => {
    // Each placed tag can block at most two slots a step apart, so this many tries always finds a free one.
    for (let k = 0; k <= 2 * placed.length; k++) {
      const reach = layout.reach + k * layout.step;
      const y = s.centre + side * reach;
      if (!anywhere && !inside(y)) return null;
      if (!covers(s, y)) return { side, reach };
    }
    return null;
  };
  return spots.map((s) => {
    const side = s.side < 0 ? -1 : 1;
    const place =
      s.reach !== undefined
        ? // Where it is, if that is clear and in the corridor; else as below.
          (!covers(s, s.centre + side * s.reach) && inside(s.centre + side * s.reach) ? { side, reach: s.reach } : null) ??
          free(s, side, false) ??
          free(s, -side, false) ??
          free(s, side, true) ?? { side, reach: s.reach }
        : // Its own side; else the other (a runner mid-flip); else its own side, wherever it falls.
          free(s, side, false) ?? free(s, -side, false) ?? free(s, side, true) ?? { side, reach: layout.reach };
    placed.push({ x: s.x, y: s.centre + place.side * place.reach, w: s.width });
    return place;
  });
}

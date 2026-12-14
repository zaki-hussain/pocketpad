/**
 * Where name tags go so none covers another: each off its runner's head,
 * pushed a step further out while it would cover a tag already placed.
 */

/** One runner's tag, in world units. */
export interface TagSpot {
  /** The tag's centre across, and its avatar's centre down. */
  x: number;
  centre: number;
  /** -1: the tag goes above the avatar; 1: below. */
  side: number;
  width: number;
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
}

/** How far each tag sits from its avatar's centre; earlier spots get the nearer places. */
export function tagReaches(spots: readonly TagSpot[], layout: TagLayout): number[] {
  const placed: { x: number; y: number; w: number }[] = [];
  return spots.map((s) => {
    let reach = layout.reach;
    // Each placed tag can block at most two slots a step apart, so this many tries always finds a free one.
    for (let k = 0; k <= 2 * placed.length; k++) {
      const y = s.centre + s.side * reach;
      const covers = placed.some((p) => Math.abs(p.x - s.x) < (p.w + s.width) / 2 + layout.gapX && Math.abs(p.y - y) < layout.height + layout.gapY);
      if (!covers) break;
      reach += layout.step;
    }
    placed.push({ x: s.x, y: s.centre + s.side * reach, w: s.width });
    return reach;
  });
}

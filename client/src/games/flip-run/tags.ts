/**
 * Where name tags go so none covers another and none sits in the rock: each
 * off its runner's head, pushed a step further out while it would cover a tag
 * already placed, and kept inside the open corridor. A runner just off one
 * surface keeps its tag on the old side until there is room on the new one.
 * A tag never goes further than `most` from its runner: in a bunch too big
 * for that, it covers the fewest tags it can instead of drifting away.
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
  /** The furthest a tag's centre goes from its avatar's. */
  most: number;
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
  /** How many tags already placed a tag at height y would cover. */
  const covered = (s: TagSpot, y: number): number =>
    placed.filter((p) => Math.abs(p.x - s.x) < (p.w + s.width) / 2 + layout.gapX && Math.abs(p.y - y) < layout.height + layout.gapY).length;
  const covers = (s: TagSpot, y: number): boolean => covered(s, y) > 0;
  const inside = (y: number): boolean => y - layout.height / 2 >= layout.top && y + layout.height / 2 <= layout.bottom;
  /** Every place a tag may go on one side, nearest first. */
  const slots = (side: number): TagPlace[] => {
    const all: TagPlace[] = [];
    for (let reach = layout.reach; reach <= layout.most + 0.01; reach += layout.step) all.push({ side, reach });
    return all;
  };
  /** The nearest free place on one side, inside the corridor unless `anywhere`. */
  const free = (s: TagSpot, side: number, anywhere: boolean): TagPlace | null =>
    slots(side).find((p) => (anywhere || inside(s.centre + side * p.reach)) && !covers(s, s.centre + side * p.reach)) ?? null;
  /** No free place: the one covering the fewest tags, in the corridor if any is, its own side and nearer first. */
  const least = (s: TagSpot, side: number): TagPlace => {
    const mine = slots(side);
    const theirs = slots(-side);
    const ok = [...mine, ...theirs].filter((p) => inside(s.centre + p.side * p.reach));
    const pool = ok.length > 0 ? ok : mine;
    let best = pool[0]!;
    for (const p of pool) if (covered(s, s.centre + p.side * p.reach) < covered(s, s.centre + best.side * best.reach)) best = p;
    return best;
  };
  return spots.map((s) => {
    const side = s.side < 0 ? -1 : 1;
    const now = s.reach === undefined ? null : Math.min(s.reach, layout.most);
    const place =
      // Where it is, if that is clear and in the corridor; else its own side; else the other (a
      // runner mid-flip); else its own side out of the corridor (a runner by a gap); else overlapping.
      (now !== null && !covers(s, s.centre + side * now) && inside(s.centre + side * now) ? { side, reach: now } : null) ??
      free(s, side, false) ??
      free(s, -side, false) ??
      free(s, side, true) ??
      least(s, side);
    placed.push({ x: s.x, y: s.centre + place.side * place.reach, w: s.width });
    return place;
  });
}

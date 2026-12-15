// Where everyone stands on the TV, and where their name tags go. Pure numbers,
// so the layout can be checked at every head count without a browser.
//
// Each team stands in a line behind its front player, who is on the pit's rim.
// The whole line moves with the marker, out to the winners' victory heave past
// the line (HEAVE_TO), and the back player still stands inside the safe area.
// Tags sit in rows under the feet, staggered by rank; the rows and the tag size
// are picked so no two tags touch. A tag never moves down with its player when
// they sink: the mud stops just under the face (FACE_LOW), so the tag below the
// mud line names a face that can still be seen.

import type { Rect } from '../../sdk/helpers.ts';
import { clamp } from '../../sdk/helpers.ts';
import { CENTRE_X, GROUND_Y, LINE_DIST, MUD_DROP, PIT_HALF } from './art.ts';

/** How far past the line the winners heave the rope at the end of a round. */
export const HEAVE_TO = 1.18;
/** How far an avatar reaches behind itself, leaning back to cheer, as a share of its size. */
export const BACK_REACH = 0.6;
/** The tug on each tap moves an avatar back by up to this. */
export const TUG_PX = 16;
/** A sunk player goes no deeper than this share of their size from their middle to the mud, so the face stays out. */
export const FACE_LOW = 0.12;

/** The HUD's name tag at scale 1 (client/src/host/hud.ts): text this size, the pill 1.5 times as tall, padded by 1.1 text heights. */
export const TAG_FONT = 28;
/** The top edge of the first row of tags: just under the mud's surface, so a sunk player's face is never covered. */
export const TAG_TOP = GROUND_Y + MUD_DROP + 1;
/** Space kept between two tags, across and down. */
export const TAG_GAP_X = 10;
export const TAG_GAP_Y = 6;
/** Tags shrink this far at most, when long names crowd a full team. */
export const TAG_SCALES = [1, 0.9, 0.8, 0.7] as const;

export type Side = 1 | 2;

/** Avatar size for the bigger team's head count, so six a side still fits. */
export function avatarSize(perTeam: number): number {
  return [200, 200, 184, 160, 142, 128, 118][clamp(Math.round(perTeam), 0, 6)]!;
}

/** The front player's distance from the marker: on the pit's rim. */
export function frontGap(size: number): number {
  return PIT_HALF + size * 0.3;
}

/** Room an avatar needs behind it, past its centre: its lean and its tug. */
export function backReach(size: number): number {
  return size * BACK_REACH + TUG_PX;
}

/**
 * The gap between neighbours on a team of `perTeam`, so the back player (and
 * `backTag`, the widest back player's tag half-width) stays inside `safe` with
 * the marker anywhere out to the heave.
 */
export function spacing(perTeam: number, safe: Rect, backTag = 0): number {
  if (perTeam <= 1) return 0;
  const size = avatarSize(perTeam);
  const back = Math.max(backReach(size), backTag) + 8;
  const room = CENTRE_X - safe.x - LINE_DIST * HEAVE_TO - frontGap(size) - back;
  return Math.min(size * 1.2, room / (perTeam - 1));
}

/** Across the stage, the middle of a player of rank `rank` (0 at the front) with the marker at `marker`. */
export function standX(side: Side, rank: number, marker: number, size: number, gap: number): number {
  return CENTRE_X + marker * LINE_DIST + (side === 1 ? -1 : 1) * (frontGap(size) + rank * gap);
}

/** A tag's height at a scale. */
export function tagHeight(scale: number): number {
  return TAG_FONT * 1.5 * scale;
}

/** A tag's width at scale 1, from the width of its text at TAG_FONT. */
export function tagWidth(textWidth: number): number {
  return textWidth + TAG_FONT * 1.1;
}

/** The middle of a row of tags. */
export function tagY(row: number, scale: number): number {
  const h = tagHeight(scale);
  return TAG_TOP + h / 2 + row * (h + TAG_GAP_Y);
}

/** How many rows of tags fit above the bottom of the safe area. */
export function maxRows(scale: number, safe: Rect): number {
  let rows = 1;
  while (tagY(rows, scale) + tagHeight(scale) / 2 <= safe.y + safe.h) rows += 1;
  return rows;
}

export interface TagSpot {
  side: Side;
  rank: number;
  /** Its width at scale 1. */
  width: number;
}

export interface TagPlan {
  rows: number;
  scale: number;
}

/**
 * Rows and a size for the tags, so none touch: the fewest rows at the biggest
 * size. Tags go in rows by rank (front players on the first row); their places
 * across follow the players, whose distances apart never change in a round.
 */
export function planTags(tags: readonly TagSpot[], size: number, gap: number, safe: Rect): TagPlan {
  const offset = (t: TagSpot): number => (t.side === 1 ? -1 : 1) * (frontGap(size) + t.rank * gap);
  const fits = (rows: number, scale: number): boolean => {
    for (let i = 0; i < tags.length; i++) {
      for (let j = i + 1; j < tags.length; j++) {
        const a = tags[i]!;
        const b = tags[j]!;
        if (a.rank % rows !== b.rank % rows) continue;
        if (Math.abs(offset(a) - offset(b)) < ((a.width + b.width) * scale) / 2 + TAG_GAP_X) return false;
      }
    }
    return true;
  };
  for (const scale of TAG_SCALES) {
    const most = maxRows(scale, safe);
    for (let rows = 1; rows <= most; rows++) if (fits(rows, scale)) return { rows, scale };
  }
  const scale = TAG_SCALES[TAG_SCALES.length - 1]!;
  return { rows: maxRows(scale, safe), scale };
}

/** A tag's middle across, kept inside the safe area. */
export function tagX(x: number, width: number, scale: number, safe: Rect): number {
  const half = (width * scale) / 2;
  return clamp(x, safe.x + half, safe.x + safe.w - half);
}

/**
 * How far an avatar standing with its middle at `ropeY` sinks, given how far
 * into the pit it is (`sunk`, 0..1): up to half its size, but never past its face.
 */
export function sinkDepth(sunk: number, size: number, ropeY: number): number {
  const deepest = Math.max(0, GROUND_Y + MUD_DROP - FACE_LOW * size - ropeY);
  return Math.min(sunk * size * 0.5, deepest);
}

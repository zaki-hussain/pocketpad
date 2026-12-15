// Where each crew's copy goes on the TV, and how close its camera sits.
//
//   1 crew    the whole level, fitted to the play area (tiles 72 px, avatars ~73 px)
//   2 crews   two bands, one above the other; each shows the level's full width
//             at COPY_ZOOM and follows its crew up and down; the crew's panel
//             sits beside it
//   3 crews   a 2 x 2 grid; each copy follows its crew both ways at COPY_ZOOM;
//             the fourth cell is the race board
//
// A whole 24 x 12 level fitted into half the TV would draw avatars at about
// 35 px, too small to read across a room. COPY_ZOOM keeps every avatar at
// least MIN_AVATAR_PX, so a copy shows part of its level and follows its crew;
// members outside the view get a pointer at its edge.
//
// Everything sits in the kit's playArea: clear of the score strip however many
// rows it wraps to, and of the round clock, which can show in the last minute.
// It is worked out once, for the players the game starts with, so the views
// never move during a game.

import type { Rect } from '../../sdk/helpers.ts';
import { BODY_SIZE, TILE, playArea } from '../_platform-kit/index.ts';
import { COLS, ROWS } from './levels.ts';

/** Avatar size as a multiple of the body's box (the kit's drawBodies `size`). */
export const AVATAR_SCALE = 1.35;
/** No avatar is drawn smaller than this on the TV. */
export const MIN_AVATAR_PX = 56;
/** A member outside a follow view: their face at its edge, this big. */
export const POINTER_PX = 60;
/** Members on one spot spread this far apart (a share of a body's width), so each face shows. */
export const FAN = 0.85;
/** Camera zoom for copies in a split view: the smallest that keeps avatars at MIN_AVATAR_PX. */
export const COPY_ZOOM = Math.ceil((MIN_AVATAR_PX / (BODY_SIZE * AVATAR_SCALE)) * 100) / 100;

export const LEVEL_W = COLS * TILE;
export const LEVEL_H = ROWS * TILE;
export const GAP = 24;

export interface CopyLayout {
  /** Where the level is drawn. */
  view: Rect;
  /** The crew's own card beside its view (2 crews only). */
  panel: Rect | null;
  mode: 'fit' | 'follow';
  zoom: number;
}

export interface Layout {
  copies: CopyLayout[];
  /** The race board (3 crews). */
  board: Rect | null;
}

/**
 * Room for `count` copies with `players` faces in the score strip and the round
 * clock showing. One crew's level is fitted whole, so it may stop short of the
 * clock instead of going under it; split views go under it.
 */
export function areaFor(count: number, players: number): Rect {
  return playArea({ players, clock: true, ...(count <= 1 ? { aspect: LEVEL_W / LEVEL_H } : {}) });
}

/** The copies of `count` crews, `players` in all (the score strip's cells). */
export function layoutFor(count: number, players = count * 4): Layout {
  const area = areaFor(count, players);
  if (count <= 1) {
    const zoom = Math.min(area.w / LEVEL_W, area.h / LEVEL_H);
    const w = LEVEL_W * zoom;
    const h = LEVEL_H * zoom;
    return {
      copies: [{ view: { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h }, panel: null, mode: 'fit', zoom }],
      board: null,
    };
  }
  if (count === 2) {
    const h = (area.h - GAP) / 2;
    const w = Math.min(area.w - GAP - 260, Math.round(LEVEL_W * COPY_ZOOM));
    return {
      copies: [0, 1].map((i) => {
        const y = area.y + i * (h + GAP);
        return {
          view: { x: area.x, y, w, h },
          panel: { x: area.x + w + GAP, y, w: area.w - w - GAP, h },
          mode: 'follow' as const,
          zoom: COPY_ZOOM,
        };
      }),
      board: null,
    };
  }
  const w = (area.w - GAP) / 2;
  const h = (area.h - GAP) / 2;
  const cells: Rect[] = [0, 1, 2, 3].map((i) => ({ x: area.x + (i % 2) * (w + GAP), y: area.y + Math.floor(i / 2) * (h + GAP), w, h }));
  return {
    copies: cells.slice(0, Math.min(count, 3)).map((view) => ({ view, panel: null, mode: 'follow' as const, zoom: COPY_ZOOM })),
    board: cells[3]!,
  };
}

/** How big an avatar is on screen in a copy drawn at `zoom`. */
export function avatarPx(zoom: number): number {
  return BODY_SIZE * AVATAR_SCALE * zoom;
}

/**
 * Members pass through each other, so several can stand on one spot. Bodies
 * closer than about half a body each way form a bunch; a bunch is drawn
 * spread sideways, FAN of a body apart in the order given. Returns, per
 * point, the sideways shift in world units.
 */
export function fanOut(points: readonly { x: number; y: number }[], w: number, h: number): number[] {
  const n = points.length;
  const group = points.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const a = points[i]!;
      const b = points[j]!;
      if (Math.abs(a.x - b.x) < w * 0.6 && Math.abs(a.y - b.y) < h * 0.6) group[find(j)] = find(i);
    }
  }
  const out = points.map(() => 0);
  const bunches = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) bunches.set(find(i), [...(bunches.get(find(i)) ?? []), i]);
  for (const members of bunches.values()) {
    if (members.length < 2) continue;
    members.forEach((i, k) => {
      out[i] = (k - (members.length - 1) / 2) * w * FAN;
    });
  }
  return out;
}

/**
 * Name tags never cover each other: lowest first (then in the order given),
 * each tag that would overlap one already placed goes up a row until it is
 * clear. Tags are centred on x, with y their centre. Returns rows up, per tag.
 */
export function stackTags(tags: readonly { x: number; y: number; w: number }[], row: number): number[] {
  const order = tags.map((_, i) => i).sort((a, b) => tags[b]!.y - tags[a]!.y || a - b);
  const placed: { x: number; y: number; w: number }[] = [];
  const rows = tags.map(() => 0);
  for (const i of order) {
    const t = tags[i]!;
    let up = 0;
    const hits = (y: number): boolean => placed.some((p) => Math.abs(p.y - y) < row && Math.abs(p.x - t.x) < (p.w + t.w) / 2);
    while (hits(t.y - up * row) && up < tags.length) up += 1;
    rows[i] = up;
    placed.push({ x: t.x, y: t.y - up * row, w: t.w });
  }
  return rows;
}

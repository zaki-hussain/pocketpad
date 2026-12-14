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

import type { Rect } from '../../sdk/helpers.ts';
import { BODY_SIZE, PLAY_AREA, TILE } from '../_platform-kit/index.ts';
import { COLS, ROWS } from './levels.ts';

/** Avatar size as a multiple of the body's box (the kit's drawBodies `size`). */
export const AVATAR_SCALE = 1.35;
/** No avatar is drawn smaller than this on the TV. */
export const MIN_AVATAR_PX = 56;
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

export function layoutFor(count: number, area: Rect = PLAY_AREA): Layout {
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

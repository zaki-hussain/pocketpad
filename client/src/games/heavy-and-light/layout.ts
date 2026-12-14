// Where each crew's room goes on the TV, inside the safe area and under the
// score strip:
//   1 crew    the room fills the play area
//   2 crews   two rooms one above the other, each with its crew panel beside it
//   3 crews   a 2x2 grid; the fourth cell is the race board
//   4 crews   a 2x2 grid (12 players make three crews of four, so this is spare)

import type { Rect } from '../../sdk/helpers.ts';
import { ROOM_COLS, ROOM_ROWS } from './levels.ts';

/** Inside the TV-safe margin and below the score strip (the kit's PLAY_AREA). */
export const AREA: Readonly<Rect> = { x: 96, y: 150, w: 1728, h: 876 };
export const GAP = 24;
const ASPECT = ROOM_COLS / ROOM_ROWS;

export interface Layout {
  /** Each crew's room, in crew order: the camera fits the whole room into it. */
  rooms: Rect[];
  /** Each crew's panel beside its room (two crews only). */
  panels: (Rect | null)[];
  /** The race board (three crews). */
  board: Rect | null;
}

/** The biggest rectangle of the rooms' shape inside `box`, centred. */
function fit(box: Rect): Rect {
  const w = Math.min(box.w, box.h * ASPECT);
  const h = w / ASPECT;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

export function layoutFor(count: number, area: Rect = AREA): Layout {
  if (count <= 1) return { rooms: [fit(area)], panels: [null], board: null };
  if (count === 2) {
    const h = (area.h - GAP) / 2;
    const rooms: Rect[] = [];
    const panels: Rect[] = [];
    for (let i = 0; i < 2; i++) {
      const row = { x: area.x, y: area.y + i * (h + GAP), w: area.w, h };
      const room = fit({ ...row, w: row.h * ASPECT });
      rooms.push({ ...room, x: area.x });
      panels.push({ x: area.x + room.w + GAP, y: row.y, w: area.w - room.w - GAP, h: row.h });
    }
    return { rooms, panels, board: null };
  }
  const w = (area.w - GAP) / 2;
  const h = (area.h - GAP) / 2;
  const cells: Rect[] = [0, 1, 2, 3].map((i) => ({ x: area.x + (i % 2) * (w + GAP), y: area.y + Math.floor(i / 2) * (h + GAP), w, h }));
  const n = Math.min(count, 4);
  return { rooms: cells.slice(0, n).map(fit), panels: cells.slice(0, n).map(() => null), board: n === 3 ? cells[3]! : null };
}

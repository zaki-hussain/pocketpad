// Where each crew's room goes on the TV, inside the safe area and clear of the
// score strip and the round clock:
//   1 crew    the room fills the play area
//   2 crews   two rooms side by side, each crew's panel under its room
//   3 crews   a 2x2 grid; the fourth cell is the race board
//   4 crews   a 2x2 grid (12 players make three crews of four, so this is spare)
//
// The top of the play area: one row of the strip reaches about y 150 and the
// clock about y 190, on the right. From 5 players the strip may wrap to a
// second row, which reaches y 226 with full-size cells (up to 8 players; and
// 9 drop to 8 when someone leaves mid-room) and y 202 with small ones. Split
// views always start under two full-size rows.

import type { Rect } from '../../sdk/helpers.ts';
import { ROOM_COLS, ROOM_ROWS } from './levels.ts';

/** The safe area's sides and bottom. */
const LEFT = 96;
const RIGHT = 1824;
const BOTTOM = 1026;
/** One crew (2 to 4 players): under the clock. */
export const SOLO_TOP = 204;
/** Crews racing (5 players or more): under two full-size rows of the strip. */
export const SPLIT_TOP = 240;

/** The play area for one crew. */
export const SOLO_AREA: Readonly<Rect> = { x: LEFT, y: SOLO_TOP, w: RIGHT - LEFT, h: BOTTOM - SOLO_TOP };
/** The play area for crews racing. */
export const SPLIT_AREA: Readonly<Rect> = { x: LEFT, y: SPLIT_TOP, w: RIGHT - LEFT, h: BOTTOM - SPLIT_TOP };
export const GAP = 24;
const ASPECT = ROOM_COLS / ROOM_ROWS;

export interface Layout {
  /** Each crew's room, in crew order: the camera fits the whole room into it. */
  rooms: Rect[];
  /** Each crew's panel under its room (two crews only). */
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

export function layoutFor(count: number): Layout {
  if (count <= 1) return { rooms: [fit(SOLO_AREA)], panels: [null], board: null };
  const area = SPLIT_AREA;
  const w = (area.w - GAP) / 2;
  if (count === 2) {
    const h = w / ASPECT;
    const rooms: Rect[] = [];
    const panels: Rect[] = [];
    for (let i = 0; i < 2; i++) {
      const x = area.x + i * (w + GAP);
      rooms.push({ x, y: area.y, w, h });
      panels.push({ x, y: area.y + h + GAP, w, h: area.h - h - GAP });
    }
    return { rooms, panels, board: null };
  }
  const h = (area.h - GAP) / 2;
  const cells: Rect[] = [0, 1, 2, 3].map((i) => ({ x: area.x + (i % 2) * (w + GAP), y: area.y + Math.floor(i / 2) * (h + GAP), w, h }));
  const n = Math.min(count, 4);
  return { rooms: cells.slice(0, n).map(fit), panels: cells.slice(0, n).map(() => null), board: n === 3 ? cells[3]! : null };
}

/**
 * Centres for a row of labels `w` wide, each as near its wanted centre `x` as
 * it can be without overlapping the others (at least `gap` apart), inside
 * [min, max]. Labels that would overlap move together as a block, centred on
 * where they want to be. Returned in the items' order.
 */
export function spreadRow(items: readonly { x: number; w: number }[], min: number, max: number, gap: number): number[] {
  interface Block {
    ids: number[];
    width: number;
    left: number;
  }
  const order = items.map((_, i) => i).sort((a, b) => items[a]!.x - items[b]!.x || a - b);
  const settle = (ids: number[]): Block => {
    let width = 0;
    let sum = 0;
    for (const i of ids) {
      const it = items[i]!;
      // This label's centre sits `width + w / 2` in from the block's left.
      sum += it.x - (width + it.w / 2);
      width += it.w + gap;
    }
    width -= gap;
    const left = Math.max(min, Math.min(max - width, sum / ids.length));
    return { ids, width, left };
  };
  const blocks: Block[] = [];
  for (const i of order) {
    blocks.push(settle([i]));
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1]!;
      const a = blocks[blocks.length - 2]!;
      if (a.left + a.width + gap <= b.left + 0.001) break;
      blocks.splice(-2, 2, settle([...a.ids, ...b.ids]));
    }
  }
  const out: number[] = new Array<number>(items.length).fill(0);
  for (const b of blocks) {
    let x = b.left;
    for (const i of b.ids) {
      out[i] = x + items[i]!.w / 2;
      x += items[i]!.w + gap;
    }
  }
  return out;
}

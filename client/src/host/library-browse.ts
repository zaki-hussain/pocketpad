// How the game library is browsed (PLAN 5.2), with no DOM in it so it can be
// tested on its own: the shelves (one per category, in rail order), which games
// a shelf shows for a player count and in what order, the player-count filter,
// and where the arrow keys go. library-screen.ts draws what this decides.

import { MAX_PLAYERS } from '../../../shared/limits.ts';
import { availability } from '../sdk/game.ts';
import type { GameCategory, GameManifest } from '../sdk/types.ts';

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

/** Each category's label (a word or two) and its place on the rail. Every category must be here. */
const CATEGORY_INFO = {
  arcade: { label: 'Arcade', order: 0 },
  battle: { label: 'Battle', order: 1 },
  puzzle: { label: 'Puzzle', order: 2 },
  party: { label: 'Party', order: 3 },
  drawing: { label: 'Drawing', order: 4 },
  utility: { label: 'Tools', order: 5 },
} satisfies Record<GameCategory, { label: string; order: number }>;

/** Every category, in the order the rail lists them. */
export const CATEGORY_ORDER: readonly GameCategory[] = (Object.keys(CATEGORY_INFO) as GameCategory[]).sort(
  (a, b) => CATEGORY_INFO[a].order - CATEGORY_INFO[b].order,
);

export function categoryLabel(category: GameCategory): string {
  return CATEGORY_INFO[category].label;
}

/** A category this build does not know (a newer game on an older page) goes with the arcade games. */
function categoryOf(manifest: GameManifest): GameCategory {
  return Object.hasOwn(CATEGORY_INFO, manifest.category) ? manifest.category : 'arcade';
}

// ---------------------------------------------------------------------------
// Player-count filter
// ---------------------------------------------------------------------------

/**
 * room   the games that fit the players in the room, following it as people come and go (the default)
 * count  the games that fit a number the host chose
 * all    every game, the ones the room can start first
 */
export type PlayerFilter = { mode: 'room' } | { mode: 'count'; count: number } | { mode: 'all' };

export const ROOM_FILTER: PlayerFilter = { mode: 'room' };
export const ALL_FILTER: PlayerFilter = { mode: 'all' };

/** The player count a filter shows games for, or null for every game. An empty room has no count yet, so it shows everything. */
export function filterCount(filter: PlayerFilter, roomCount: number): number | null {
  if (filter.mode === 'all') return null;
  if (filter.mode === 'count') return filter.count;
  return roomCount > 0 ? roomCount : null;
}

/** What the filter control shows: the number, whether the host set it, and whether All is on. */
export function filterView(filter: PlayerFilter, roomCount: number): { count: number; custom: boolean; all: boolean } {
  return {
    count: filter.mode === 'count' ? filter.count : roomCount,
    custom: filter.mode === 'count',
    all: filter.mode === 'all',
  };
}

/**
 * One step up or down from the number shown, kept to 1–12. Landing on the
 * room's own count goes back to following the room.
 */
export function stepFilter(filter: PlayerFilter, roomCount: number, delta: number): PlayerFilter {
  const from = filter.mode === 'count' ? filter.count : roomCount;
  const next = Math.min(MAX_PLAYERS, Math.max(1, from + delta));
  return next === roomCount ? ROOM_FILTER : { mode: 'count', count: next };
}

export function toggleAll(filter: PlayerFilter): PlayerFilter {
  return filter.mode === 'all' ? ROOM_FILTER : ALL_FILTER;
}

/** A chosen count the room has since reached is the room's count again: from then on it follows the room. */
export function settleFilter(filter: PlayerFilter, roomCount: number): PlayerFilter {
  return filter.mode === 'count' && filter.count === roomCount ? ROOM_FILTER : filter;
}

// ---------------------------------------------------------------------------
// Shelves
// ---------------------------------------------------------------------------

export interface ShelfGame {
  manifest: GameManifest;
  /** The players in the room can start it now. Shown dimmed when false. */
  playable: boolean;
}

export interface Shelf {
  category: GameCategory;
  label: string;
  /** What the shelf shows, in order: the games the room can start now, then the rest. */
  games: ShelfGame[];
  /** Games in the category, shown or not. */
  total: number;
  /** The fewest and the most players any game in the category takes. */
  players: { min: number; max: number };
}

/**
 * The library as shelves, in rail order. A category with no game in the library
 * has no shelf; one whose games are all filtered out has an empty shelf. Within a
 * shelf the library's own order is kept, except that every game the room can
 * start comes before every game it cannot, so a big room never scrolls past
 * games for two to reach its own.
 */
export function arrangeShelves(entries: readonly GameManifest[], filter: PlayerFilter, roomCount: number): Shelf[] {
  const count = filterCount(filter, roomCount);
  const shelves: Shelf[] = [];
  for (const category of CATEGORY_ORDER) {
    const all = entries.filter((manifest) => categoryOf(manifest) === category);
    if (all.length === 0) continue;
    const shown = count === null ? all : all.filter((manifest) => availability(manifest, count).ok);
    const games = shown.map((manifest) => ({ manifest, playable: availability(manifest, roomCount).ok }));
    shelves.push({
      category,
      label: categoryLabel(category),
      games: [...games.filter((g) => g.playable), ...games.filter((g) => !g.playable)],
      total: all.length,
      players: { min: Math.min(...all.map((m) => m.minPlayers)), max: Math.max(...all.map((m) => m.maxPlayers)) },
    });
  }
  return shelves;
}

/** The shelf to show: the one asked for if there is one, else the first with a game showing, else the first. */
export function pickShelf(shelves: readonly Shelf[], wanted: GameCategory | null): GameCategory | null {
  if (wanted && shelves.some((shelf) => shelf.category === wanted)) return wanted;
  return (shelves.find((shelf) => shelf.games.length > 0) ?? shelves[0])?.category ?? null;
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

export type Move = 'left' | 'right' | 'up' | 'down' | 'home' | 'end' | 'page-up' | 'page-down';

const MOVES: Record<string, Move> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Home: 'home',
  End: 'end',
  PageUp: 'page-up',
  PageDown: 'page-down',
};

export function moveOf(key: string): Move | null {
  return MOVES[key] ?? null;
}

/**
 * Where a move goes from card `index` in a grid of `count` cards laid out in
 * `columns`: another index, `'rail'` (left off the first column), or null to
 * stay put. Moves never wrap. Down from a row with nothing straight below goes
 * to the last card. A page is `pageRows` rows.
 */
export function gridMove(index: number, count: number, columns: number, move: Move, pageRows = 3): number | 'rail' | null {
  if (count <= 0) return move === 'left' ? 'rail' : null;
  const i = Math.min(Math.max(index, 0), count - 1);
  const col = i % columns;
  const lastRow = Math.floor((count - 1) / columns);
  const row = Math.floor(i / columns);
  const at = (target: number): number | null => (target === i ? null : target);
  switch (move) {
    case 'left':
      return col === 0 ? 'rail' : i - 1;
    case 'right':
      return col < columns - 1 && i + 1 < count ? i + 1 : null;
    case 'up':
      return row > 0 ? i - columns : null;
    case 'down':
      if (i + columns < count) return i + columns;
      return row < lastRow ? count - 1 : null;
    case 'home':
      return at(0);
    case 'end':
      return at(count - 1);
    case 'page-up':
      return at(Math.max(row - pageRows, 0) * columns + col);
    case 'page-down': {
      const target = Math.min(row + pageRows, lastRow) * columns + col;
      return at(Math.min(target, count - 1));
    }
  }
}

/** A place on the rail: a row, and an item in that row. */
export interface RailSpot {
  row: number;
  col: number;
}

/**
 * Where a move goes on the rail: another spot, `'grid'` (right off the end of a
 * row), or null to stay put. `rows` gives how many items each row holds. The
 * category tabs are one per row from `tabs.first` on, and the tab list is
 * entered at the selected tab (`tabs.selected`), whichever way it is entered.
 * Up and down keep roughly to the same side of the rail.
 */
export function railMove(rows: readonly number[], spot: RailSpot, move: Move, tabs: { first: number; selected: number }): RailSpot | 'grid' | null {
  const length = rows[spot.row] ?? 0;
  const vertical = (row: number): RailSpot => {
    const target = row === tabs.first && spot.row < tabs.first ? tabs.selected : row;
    const share = (spot.col + 0.5) / Math.max(length, 1);
    return { row: target, col: Math.min(Math.floor(share * (rows[target] ?? 1)), (rows[target] ?? 1) - 1) };
  };
  switch (move) {
    case 'up':
      return spot.row > 0 ? vertical(spot.row - 1) : null;
    case 'down':
      return spot.row < rows.length - 1 ? vertical(spot.row + 1) : null;
    case 'left':
      return spot.col > 0 ? { row: spot.row, col: spot.col - 1 } : null;
    case 'right':
      return spot.col < length - 1 ? { row: spot.row, col: spot.col + 1 } : 'grid';
    default:
      return null;
  }
}

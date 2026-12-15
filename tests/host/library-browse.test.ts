// @vitest-environment happy-dom
//
// The library screen: shelves by category, the player-count filter, the arrow
// keys (library-browse.ts, no DOM), then the screen itself (library-screen.ts)
// and how the host shell opens it from the lobby.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { COLOR_IDS } from '../../shared/palette.ts';
import type { PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import type { ThemeTokens } from '../../shared/theme.ts';
import { Store } from '../../client/src/net/clients.ts';
import type { ConnectionState, HostOpened } from '../../client/src/net/clients.ts';
import { createRegistry } from '../../client/src/sdk/game.ts';
import type { GameCategory, GameManifest } from '../../client/src/sdk/types.ts';
import { mountHost } from '../../client/src/host/index.ts';
import type { HostAudioLike, HostClientLike, HostShell } from '../../client/src/host/index.ts';
import { DEMO_MANIFESTS, demoRegistry, libraryCard, minutesLabel } from '../../client/src/host/library.ts';
import { games as realGames } from '../../client/src/games/index.ts';
import type { StorageLike } from '../../client/src/net/clients.ts';
import {
  ALL_FILTER,
  CATEGORY_ORDER,
  ROOM_FILTER,
  arrangeShelves,
  categoryLabel,
  filterCount,
  filterView,
  gridMove,
  moveOf,
  pickShelf,
  railMove,
  settleFilter,
  stepFilter,
  toggleAll,
} from '../../client/src/host/library-browse.ts';
import type { PlayerFilter, Shelf } from '../../client/src/host/library-browse.ts';
import { COLUMNS, PLACE_KEY, createLibraryScreen } from '../../client/src/host/library-screen.ts';
import type { LibraryScreen, LibraryScreenOptions } from '../../client/src/host/library-screen.ts';

function game(id: string, category: GameCategory, minPlayers: number, maxPlayers: number, extra: Partial<GameManifest> = {}): GameManifest {
  return { id, name: id, pitch: 'A game', category, minPlayers, maxPlayers, parts: ['joystick'], howTo: [], ...extra };
}

/** The library `?demo` shows: the registered games, then the planned ones. */
const DEMO_LIBRARY: GameManifest[] = demoRegistry(realGames).list().map((entry) => entry.manifest);

const ids = (shelf: Shelf | undefined): string[] => shelf?.games.map((g) => g.manifest.id) ?? [];
const shelfOf = (shelves: Shelf[], category: GameCategory): Shelf | undefined => shelves.find((s) => s.category === category);

// ---------------------------------------------------------------------------
// Shelves and the filter
// ---------------------------------------------------------------------------

describe('library shelves', () => {
  it('has every category, each labelled in a word or two, arcade first and tools last', () => {
    expect([...CATEGORY_ORDER].sort()).toEqual(['arcade', 'battle', 'drawing', 'party', 'puzzle', 'utility']);
    expect(CATEGORY_ORDER[0]).toBe('arcade');
    expect(CATEGORY_ORDER.at(-1)).toBe('utility');
    for (const category of CATEGORY_ORDER) {
      const words = categoryLabel(category).trim().split(/\s+/);
      expect(words.length).toBeGreaterThanOrEqual(1);
      expect(words.length).toBeLessThanOrEqual(2);
    }
    expect(new Set(CATEGORY_ORDER.map(categoryLabel)).size).toBe(CATEGORY_ORDER.length);
  });

  it('makes a shelf for each category the library has, in rail order, with its count and player range', () => {
    const entries = [game('quiz', 'party', 3, 8), game('zoom', 'arcade', 1, 4), game('race', 'arcade', 2, 12)];
    const shelves = arrangeShelves(entries, ALL_FILTER, 0);
    expect(shelves.map((s) => s.category)).toEqual(['arcade', 'party']);
    expect(shelves[0]).toMatchObject({ label: 'Arcade', total: 2, players: { min: 1, max: 12 } });
    expect(shelves[1]).toMatchObject({ label: 'Party', total: 1, players: { min: 3, max: 8 } });
  });

  it('puts a game of a category it does not know with the arcade games', () => {
    const odd = game('odd', 'sport' as GameCategory, 1, 12);
    expect(ids(shelfOf(arrangeShelves([odd], ROOM_FILTER, 4), 'arcade'))).toEqual(['odd']);
  });

  it('shows the games that fit the room, and follows the room as people come and go', () => {
    const entries = [game('duo', 'arcade', 2, 2), game('small', 'arcade', 1, 4), game('any', 'arcade', 1, 12), game('big', 'arcade', 6, 12)];
    expect(ids(arrangeShelves(entries, ROOM_FILTER, 2)[0])).toEqual(['duo', 'small', 'any']);
    expect(ids(arrangeShelves(entries, ROOM_FILTER, 9)[0])).toEqual(['any', 'big']);
    expect(arrangeShelves(entries, ROOM_FILTER, 9)[0]!.games.every((g) => g.playable)).toBe(true);
  });

  it('shows the whole library to an empty room, with only what it can start lit', () => {
    const shelves = arrangeShelves(DEMO_LIBRARY, ROOM_FILTER, 0);
    expect(shelves.reduce((n, s) => n + s.games.length, 0)).toBe(DEMO_LIBRARY.length);
    const playable = shelves.flatMap((s) => s.games.filter((g) => g.playable).map((g) => g.manifest.id));
    expect(playable).toEqual(['timer']);
  });

  it('with All, shows every game: the ones the room can start first, the library order kept otherwise', () => {
    const entries = [game('big', 'battle', 6, 12), game('duo', 'battle', 2, 2), game('crowd', 'battle', 8, 12), game('any', 'battle', 1, 12)];
    const shelf = arrangeShelves(entries, ALL_FILTER, 2)[0]!;
    expect(ids(shelf)).toEqual(['duo', 'any', 'big', 'crowd']);
    expect(shelf.games.map((g) => g.playable)).toEqual([true, true, false, false]);
  });

  it('with a chosen count, shows the games for that many, dimming the ones the room cannot start yet', () => {
    const entries = [game('duo', 'arcade', 2, 2), game('mid', 'arcade', 2, 8), game('party', 'arcade', 5, 12)];
    const shelf = arrangeShelves(entries, { mode: 'count', count: 6 }, 2)[0]!;
    expect(ids(shelf)).toEqual(['mid', 'party']);
    expect(shelf.games.map((g) => g.playable)).toEqual([true, false]);
  });

  it('never makes a room scroll past a game it cannot start to reach one it can', () => {
    const filters: PlayerFilter[] = [ROOM_FILTER, ALL_FILTER, ...Array.from({ length: 12 }, (_, i) => ({ mode: 'count' as const, count: i + 1 }))];
    for (let room = 0; room <= 12; room++) {
      for (const filter of filters) {
        for (const shelf of arrangeShelves(DEMO_LIBRARY, filter, room)) {
          const firstDim = shelf.games.findIndex((g) => !g.playable);
          if (firstDim >= 0) expect(shelf.games.slice(firstDim).every((g) => !g.playable)).toBe(true);
        }
      }
      // Following the room, a room of people sees only what it can play.
      if (room > 0) {
        for (const shelf of arrangeShelves(DEMO_LIBRARY, ROOM_FILTER, room)) {
          for (const { manifest, playable } of shelf.games) {
            expect(playable).toBe(true);
            expect(manifest.minPlayers <= room && room <= manifest.maxPlayers).toBe(true);
          }
        }
      }
    }
  });

  it('groups the demo library, the real games and the planned ones, on a shelf for each category', () => {
    const demo = DEMO_LIBRARY;
    const shelves = arrangeShelves(demo, ALL_FILTER, 0);
    expect(shelves.map((s) => s.category)).toEqual(['arcade', 'battle', 'puzzle', 'party', 'drawing', 'utility']);
    expect(ids(shelfOf(shelves, 'puzzle'))).toContain('rope-pals');
    expect(ids(shelfOf(shelves, 'battle'))).toContain('pillow-brawl');
    expect(ids(shelfOf(shelves, 'utility'))).toEqual(['timer']);
    expect(shelves.reduce((n, s) => n + s.total, 0)).toBe(demo.length);
  });

  it('keeps stand-ins only for games not registered yet', () => {
    const stale = DEMO_MANIFESTS.filter((manifest) => realGames.get(manifest.id));
    expect(stale.map((manifest) => manifest.id)).toEqual([]);
    expect(DEMO_MANIFESTS.length).toBeGreaterThan(0);
  });

  it('files the fighting games under Battle', () => {
    expect(realGames.get('tank-tussle')?.manifest.category).toBe('battle');
    expect(realGames.get('plank-panic')?.manifest.category).toBe('battle');
    expect(realGames.get('boom-toss')?.manifest.category).toBe('arcade');
    expect(realGames.get('kickabout')?.manifest.category).toBe('arcade');
  });

  it('picks the shelf asked for, else the first with something on it', () => {
    const shelves = arrangeShelves([game('quiz', 'party', 3, 12), game('zoom', 'arcade', 1, 2)], ROOM_FILTER, 3);
    expect(ids(shelfOf(shelves, 'arcade'))).toEqual([]);
    expect(pickShelf(shelves, 'arcade')).toBe('arcade');
    expect(pickShelf(shelves, null)).toBe('party');
    expect(pickShelf(shelves, 'drawing')).toBe('party');
    expect(pickShelf(arrangeShelves([game('zoom', 'arcade', 1, 2)], ROOM_FILTER, 5), null)).toBe('arcade');
    expect(pickShelf([], null)).toBeNull();
  });
});

describe('player-count filter', () => {
  it('reads as a count, or every game', () => {
    expect(filterCount(ROOM_FILTER, 6)).toBe(6);
    expect(filterCount(ROOM_FILTER, 0)).toBeNull();
    expect(filterCount({ mode: 'count', count: 3 }, 6)).toBe(3);
    expect(filterCount(ALL_FILTER, 6)).toBeNull();
    expect(filterView(ROOM_FILTER, 6)).toEqual({ count: 6, custom: false, all: false });
    expect(filterView({ mode: 'count', count: 9 }, 6)).toEqual({ count: 9, custom: true, all: false });
    expect(filterView(ALL_FILTER, 6)).toEqual({ count: 6, custom: false, all: true });
  });

  it('steps from the number showing, within 1 to 12, and follows the room again on its own count', () => {
    expect(stepFilter(ROOM_FILTER, 6, 1)).toEqual({ mode: 'count', count: 7 });
    expect(stepFilter({ mode: 'count', count: 7 }, 6, -1)).toEqual(ROOM_FILTER);
    expect(stepFilter({ mode: 'count', count: 12 }, 6, 1)).toEqual({ mode: 'count', count: 12 });
    expect(stepFilter({ mode: 'count', count: 1 }, 6, -1)).toEqual({ mode: 'count', count: 1 });
    expect(stepFilter(ROOM_FILTER, 12, 1)).toEqual(ROOM_FILTER);
    expect(stepFilter(ALL_FILTER, 4, -1)).toEqual({ mode: 'count', count: 3 });
    expect(stepFilter(ROOM_FILTER, 0, 1)).toEqual({ mode: 'count', count: 1 });
  });

  it('turns All on and off, and lets a chosen count go once the room reaches it', () => {
    expect(toggleAll(ROOM_FILTER)).toEqual(ALL_FILTER);
    expect(toggleAll({ mode: 'count', count: 3 })).toEqual(ALL_FILTER);
    expect(toggleAll(ALL_FILTER)).toEqual(ROOM_FILTER);
    expect(settleFilter({ mode: 'count', count: 6 }, 6)).toEqual(ROOM_FILTER);
    expect(settleFilter({ mode: 'count', count: 6 }, 5)).toEqual({ mode: 'count', count: 6 });
    expect(settleFilter(ALL_FILTER, 6)).toEqual(ALL_FILTER);
  });
});

// ---------------------------------------------------------------------------
// Arrow keys
// ---------------------------------------------------------------------------

describe('arrow keys', () => {
  it('names the keys it moves on', () => {
    expect(moveOf('ArrowLeft')).toBe('left');
    expect(moveOf('PageDown')).toBe('page-down');
    expect(moveOf('Enter')).toBeNull();
    expect(moveOf('a')).toBeNull();
  });

  // Eight cards, three across:  0 1 2 / 3 4 5 / 6 7
  it('walks a grid of cards without wrapping, and steps off its left edge to the rail', () => {
    const move = (from: number, key: Parameters<typeof gridMove>[3]) => gridMove(from, 8, 3, key);
    expect(move(0, 'right')).toBe(1);
    expect(move(2, 'right')).toBeNull();
    expect(move(7, 'right')).toBeNull();
    expect(move(1, 'left')).toBe(0);
    expect(move(3, 'left')).toBe('rail');
    expect(move(0, 'left')).toBe('rail');
    expect(move(0, 'down')).toBe(3);
    expect(move(4, 'down')).toBe(7);
    expect(move(5, 'down')).toBe(7);
    expect(move(6, 'down')).toBeNull();
    expect(move(4, 'up')).toBe(1);
    expect(move(1, 'up')).toBeNull();
    expect(move(5, 'home')).toBe(0);
    expect(move(0, 'home')).toBeNull();
    expect(move(1, 'end')).toBe(7);
    expect(gridMove(1, 8, 3, 'page-down', 1)).toBe(4);
    expect(move(1, 'page-down')).toBe(7);
    expect(move(7, 'page-up')).toBe(1);
    expect(move(2, 'page-up')).toBeNull();
    expect(gridMove(0, 0, 3, 'left')).toBe('rail');
    expect(gridMove(0, 0, 3, 'down')).toBeNull();
  });

  // Back / fewer, count, more / All / six tabs, the third selected.
  const rows = [1, 3, 1, 1, 1, 1, 1, 1, 1];
  const tabs = { first: 3, selected: 5 };
  it('walks the rail, coming into the tabs at the selected one', () => {
    expect(railMove(rows, { row: 0, col: 0 }, 'down', tabs)).toEqual({ row: 1, col: 1 });
    expect(railMove(rows, { row: 1, col: 0 }, 'down', tabs)).toEqual({ row: 2, col: 0 });
    expect(railMove(rows, { row: 2, col: 0 }, 'up', tabs)).toEqual({ row: 1, col: 1 });
    expect(railMove(rows, { row: 2, col: 0 }, 'down', tabs)).toEqual({ row: 5, col: 0 });
    expect(railMove(rows, { row: 5, col: 0 }, 'up', tabs)).toEqual({ row: 4, col: 0 });
    expect(railMove(rows, { row: 3, col: 0 }, 'up', tabs)).toEqual({ row: 2, col: 0 });
    expect(railMove(rows, { row: 5, col: 0 }, 'down', tabs)).toEqual({ row: 6, col: 0 });
    expect(railMove(rows, { row: 8, col: 0 }, 'down', tabs)).toBeNull();
    expect(railMove(rows, { row: 0, col: 0 }, 'up', tabs)).toBeNull();
  });

  it('moves along a row of the rail and off its right end into the cards', () => {
    expect(railMove(rows, { row: 1, col: 1 }, 'left', tabs)).toEqual({ row: 1, col: 0 });
    expect(railMove(rows, { row: 1, col: 0 }, 'left', tabs)).toBeNull();
    expect(railMove(rows, { row: 1, col: 1 }, 'right', tabs)).toEqual({ row: 1, col: 2 });
    expect(railMove(rows, { row: 1, col: 2 }, 'right', tabs)).toBe('grid');
    expect(railMove(rows, { row: 5, col: 0 }, 'right', tabs)).toBe('grid');
    expect(railMove(rows, { row: 5, col: 0 }, 'home', tabs)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

/**
 * happy-dom has no 2D canvas: a stand-in context lets cards paint, and each
 * game's thumbnail notes its id and the theme's ground colour it was painted in.
 */
function paintedThemes() {
  const calls: Array<[string, string]> = [];
  const context = { save: () => {}, restore: () => {}, clearRect: () => {} } as unknown as CanvasRenderingContext2D;
  const original = HTMLCanvasElement.prototype.getContext;
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, ...args: unknown[]) {
    return this.parentElement?.classList.contains('host-game__art') ? context : (original as (...a: unknown[]) => unknown).apply(this, args);
  } as never);
  document.documentElement.style.setProperty('--world-ground', '#112233');
  return {
    calls,
    each: (entries: GameManifest[]): GameManifest[] =>
      entries.map((entry) => ({
        ...entry,
        thumbnail: (_g: CanvasRenderingContext2D, _w: number, _h: number, theme: ThemeTokens) => void calls.push([entry.id, theme['world-ground']]),
      })),
    done() {
      spy.mockRestore();
      document.documentElement.style.removeProperty('--world-ground');
    },
  };
}

describe('library card', () => {
  const minutes = (min: number, max: number) => ({ type: 'stepper' as const, id: 'minutes', label: 'Minutes', min, max, default: min });

  it('shows how long a game runs: the range of a Minutes option, else the typical length', () => {
    expect(minutesLabel(game('a', 'arcade', 2, 12, { minutes: 4 }))).toBe('4 min');
    expect(minutesLabel(game('a', 'arcade', 2, 12, { minutes: 4, options: [minutes(1, 5)] }))).toBe('1–5 min');
    expect(minutesLabel(game('a', 'arcade', 2, 12, { options: [{ ...minutes(3, 3), id: 'length', label: 'Mins' }] }))).toBe('3 min');
    // Bounds that follow the player count, or an option about something else: the typical length.
    expect(minutesLabel(game('a', 'arcade', 2, 12, { minutes: 4, options: [{ ...minutes(1, 5), max: (n: number) => n }] }))).toBe('4 min');
    expect(minutesLabel(game('a', 'arcade', 2, 12, { minutes: 4, options: [{ ...minutes(1, 5), id: 'goals', label: 'Goals' }] }))).toBe('4 min');
    expect(minutesLabel(game('a', 'arcade', 2, 12, {}))).toBeNull();
    const card = libraryCard(game('a', 'arcade', 2, 12, { minutes: 4, options: [minutes(1, 5)] }), () => {});
    expect(card.el.querySelector('.host-game__time')!.textContent).toBe('1–5 min');
  });

  it('paints its art again in the theme showing now', () => {
    const painted = paintedThemes();
    const card = libraryCard(painted.each([game('a', 'arcade', 2, 12)])[0]!, () => {});
    document.documentElement.style.setProperty('--world-ground', '#445566');
    card.redraw();
    expect(painted.calls).toEqual([['a', '#112233'], ['a', '#445566']]);
    painted.done();
  });

  it('says Soon on a planned game\'s stand-in, and only there', () => {
    const planned = libraryCard(DEMO_MANIFESTS[0]!, () => {});
    expect(planned.el.dataset.soon).toBe('true');
    expect(planned.el.querySelector('.host-game__soon')?.textContent).toBe('Soon');
    const real = libraryCard({ ...DEMO_MANIFESTS[0]! }, () => {});
    expect(real.el.dataset.soon).toBeUndefined();
    expect(real.el.querySelector('.host-game__soon')).toBeNull();
  });

  it('shows each part once, leaving out the passive ones', () => {
    const card = libraryCard(game('a', 'arcade', 2, 12, { parts: ['joystick', 'button', 'button', 'choice', 'text', 'card', 'status', 'timer'] }), () => {});
    const labels = [...card.el.querySelectorAll('.host-game__parts svg')].map((svg) => svg.getAttribute('aria-label'));
    expect(labels).toEqual(['Joystick', 'Buttons', 'Choices', 'Typing', 'Secret']);
  });
});

function player(id: string, connected = true): PlayerPublic {
  const n = Number(id.slice(1));
  return {
    id,
    name: `P${n}`,
    avatar: { color: COLOR_IDS[n % COLOR_IDS.length]!, body: 'round', face: 'dots', extra: 'none' },
    connected,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: n,
    ready: false,
    spectating: false,
  };
}

function room(count: number, extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    code: '482913',
    phase: 'lobby',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: Array.from({ length: count }, (_, i) => player(`p${i}`)),
    now: 0,
    ...extra,
  };
}

// Seven arcade games (three rows), two battle games, one party game for five or more.
const ENTRIES: GameManifest[] = [
  game('a1', 'arcade', 1, 12),
  game('a2', 'arcade', 2, 4),
  game('a3', 'arcade', 1, 12),
  game('a4', 'arcade', 2, 12),
  game('a5', 'arcade', 6, 12),
  game('a6', 'arcade', 1, 8),
  game('a7', 'arcade', 2, 12),
  game('b1', 'battle', 2, 12),
  game('b2', 'battle', 2, 8),
  game('mafia', 'party', 5, 12),
];

function key(name: string): void {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
}

const focused = (): string | undefined => {
  const el = document.activeElement as HTMLElement | null;
  return el?.dataset.game ?? el?.dataset.category ?? el?.getAttribute('aria-label') ?? el?.textContent?.trim();
};

describe('library screen', () => {
  let screen: LibraryScreen;
  let onPick: Mock<(entry: GameManifest) => void>;
  let onRefuse: Mock<(entry: GameManifest) => void>;
  let onClose: Mock<() => void>;

  function make(extra: Partial<LibraryScreenOptions> = {}, entries = ENTRIES): LibraryScreen {
    onPick = vi.fn();
    onRefuse = vi.fn();
    onClose = vi.fn();
    screen = createLibraryScreen({ entries, onPick, onRefuse, onClose, ...extra });
    document.body.append(screen.el);
    return screen;
  }

  const shownCards = (): string[] =>
    [...screen.el.querySelectorAll<HTMLElement>('.host-browse__grid .host-game')].filter((c) => !c.hidden).map((c) => c.dataset.game!);
  const card = (id: string): HTMLElement => screen.el.querySelector<HTMLElement>(`.host-game[data-game="${id}"]`)!;
  const tab = (category: string): HTMLElement => screen.el.querySelector<HTMLElement>(`.host-browse__tab[data-category="${category}"]`)!;
  const shelf = (): HTMLElement => screen.el.querySelector<HTMLElement>('.host-browse__shelf')!;

  afterEach(() => {
    screen?.dispose();
    document.body.textContent = '';
  });

  it('lays the cards out three across', () => {
    expect(COLUMNS).toBe(3);
  });

  it('opens on the first category, with the cards for the room in shelf order and a tab for each category', () => {
    make();
    screen.render(room(3));
    expect(screen.el.hidden).toBe(true);
    screen.open();
    expect(screen.el.hidden).toBe(false);
    expect(screen.category).toBe('arcade');
    expect(shownCards()).toEqual(['a1', 'a2', 'a3', 'a4', 'a6', 'a7']);
    expect([...screen.el.querySelectorAll<HTMLElement>('.host-browse__tab')].map((t) => t.dataset.category)).toEqual(['arcade', 'battle', 'party']);
    expect(tab('arcade').getAttribute('aria-selected')).toBe('true');
    expect(tab('arcade').textContent).toContain('6');
    expect(tab('party').dataset.empty).toBe('true');
    expect(screen.el.querySelector('.host-browse__count-n')?.textContent).toBe('3');
    expect(screen.el.querySelector('.host-browse__code')?.textContent).toBe('482 913');
    expect(focused()).toBe('a1');
  });

  // For three players: a1 a2 a3 / a4 a6 a7.
  it('walks the cards with the arrow keys, out to the tabs and back', () => {
    make();
    screen.render(room(3));
    screen.open();
    key('ArrowRight');
    expect(focused()).toBe('a2');
    key('ArrowDown');
    expect(focused()).toBe('a6');
    key('ArrowRight');
    expect(focused()).toBe('a7');
    key('ArrowRight');
    key('ArrowDown');
    expect(focused()).toBe('a7');
    key('ArrowUp');
    expect(focused()).toBe('a3');
    key('ArrowLeft');
    key('ArrowLeft');
    key('ArrowDown');
    expect(focused()).toBe('a4');
    key('ArrowLeft');
    expect(focused()).toBe('arcade');
    // Down the tabs: the category follows the focus.
    key('ArrowDown');
    expect(focused()).toBe('battle');
    expect(screen.category).toBe('battle');
    expect(shownCards()).toEqual(['b1', 'b2']);
    key('ArrowRight');
    expect(focused()).toBe('b1');
    // Back to arcade: the card last touched there takes the focus again.
    key('ArrowLeft');
    key('ArrowUp');
    expect(screen.category).toBe('arcade');
    key('ArrowRight');
    expect(focused()).toBe('a4');
    key('End');
    expect(focused()).toBe('a7');
    key('Home');
    expect(focused()).toBe('a1');
  });

  it('reaches the filter and Back from the tabs, and comes into the tabs at the selected one', () => {
    make();
    screen.render(room(3));
    screen.open();
    key('ArrowLeft');
    key('ArrowDown');
    expect(screen.category).toBe('battle');
    key('ArrowUp');
    key('ArrowUp');
    expect(focused()).toBe('All');
    key('ArrowUp');
    expect(focused()).toBe('Players');
    key('ArrowLeft');
    expect(focused()).toBe('Fewer players');
    key('ArrowUp');
    expect(focused()).toBe('Back');
    key('ArrowDown');
    key('ArrowDown');
    key('ArrowDown');
    expect(focused()).toBe('arcade');
    expect(screen.category).toBe('arcade');
    key('ArrowRight');
    expect(focused()).toBe('a1');
  });

  it('jumps to a category by its number', () => {
    make();
    screen.render(room(3));
    screen.open();
    key('2');
    expect(screen.category).toBe('battle');
    expect(focused()).toBe('battle');
    key('9');
    expect(screen.category).toBe('battle');
  });

  it('starts a game the room can play and refuses one it cannot', () => {
    make();
    screen.render(room(2));
    screen.open();
    card('a2').click();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]![0].id).toBe('a2');
    (screen.el.querySelector('.host-browse__all') as HTMLElement).click();
    expect(shownCards()).toEqual(['a1', 'a2', 'a3', 'a4', 'a6', 'a7', 'a5']);
    expect(card('a5').dataset.fits).toBe('false');
    card('a5').click();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onRefuse).toHaveBeenCalledTimes(1);
    expect(card('a5').classList.contains('is-refused')).toBe(true);
  });

  it('follows the room as people join, and keeps the focus on a card still there', () => {
    make();
    screen.render(room(2));
    screen.open();
    key('ArrowRight');
    expect(focused()).toBe('a2');
    // a2 is for two to four: with nine it goes, and the card now in its place has the focus.
    screen.render(room(9));
    expect(shownCards()).toEqual(['a1', 'a3', 'a4', 'a5', 'a7']);
    expect(focused()).toBe('a3');
    expect(screen.el.querySelector('.host-browse__count-n')?.textContent).toBe('9');
    // Asleep players do not count.
    screen.render({ ...room(9), players: room(9).players.map((p, i) => ({ ...p, connected: i < 4 })) });
    expect(screen.el.querySelector('.host-browse__count-n')?.textContent).toBe('4');
    expect(shownCards()).toEqual(['a1', 'a2', 'a3', 'a4', 'a6', 'a7']);
    expect(focused()).toBe('a3');
  });

  it('steps the count with its buttons and keys, back to the room with a press on the count', () => {
    make();
    screen.render(room(3));
    screen.open();
    const count = screen.el.querySelector<HTMLElement>('.host-browse__count')!;
    const more = screen.el.querySelector<HTMLElement>('[aria-label="More players"]')!;
    more.click();
    more.click();
    more.click();
    expect(screen.filter).toEqual({ mode: 'count', count: 6 });
    expect(count.dataset.custom).toBe('true');
    expect(shownCards()).toEqual(['a1', 'a3', 'a4', 'a6', 'a7', 'a5']);
    // The room cannot start a5 yet: shown, but dimmed, and after the rest.
    expect(card('a5').dataset.fits).toBe('false');
    key('-');
    expect(screen.filter).toEqual({ mode: 'count', count: 5 });
    key('+');
    expect(screen.filter).toEqual({ mode: 'count', count: 6 });
    // The room's own count shows beside a picked one.
    expect(count.querySelector('.host-browse__count-n')?.textContent).toBe('6');
    expect(count.querySelector('.host-browse__count-room')?.textContent).toBe('3');
    count.click();
    expect(screen.filter).toEqual(ROOM_FILTER);
    expect(count.dataset.custom).toBe('false');
    // The room reaching the chosen count makes it the room's count again.
    more.click();
    screen.render(room(4));
    expect(screen.filter).toEqual(ROOM_FILTER);
  });

  it('shows who an empty category is for, and Show all fills it', () => {
    make();
    screen.render(room(2));
    screen.open();
    tab('party').click();
    expect(screen.category).toBe('party');
    const empty = screen.el.querySelector<HTMLElement>('.host-browse__empty')!;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toContain('5–12');
    key('ArrowRight');
    expect(focused()).toBe('Show all');
    (document.activeElement as HTMLElement).click();
    expect(empty.hidden).toBe(true);
    expect(shownCards()).toEqual(['mafia']);
    expect(focused()).toBe('mafia');
    expect(screen.filter).toEqual(ALL_FILTER);
  });

  it('closes on Escape and Back, and keeps its place: category, scroll and the card last touched', () => {
    make();
    screen.render(room(3));
    screen.open();
    key('ArrowDown');
    expect(focused()).toBe('a4');
    shelf().scrollTop = 240;
    shelf().dispatchEvent(new Event('scroll'));
    key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    screen.close();
    expect(screen.el.hidden).toBe(true);
    (document.activeElement as HTMLElement | null)?.blur();
    shelf().scrollTop = 0;
    screen.open();
    expect(shelf().scrollTop).toBe(240);
    expect(focused()).toBe('a4');
    // Each category has its own scroll.
    tab('battle').click();
    expect(shelf().scrollTop).toBe(0);
    tab('arcade').click();
    expect(shelf().scrollTop).toBe(240);
    screen.el.querySelector<HTMLElement>('.host-browse__back')!.click();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows a small join card in the corner: QR code, room code and address, dimmed when locked', () => {
    make({ origin: 'https://play.example.com' });
    screen.render(room(3));
    screen.open();
    const join = screen.el.querySelector<HTMLElement>('.host-browse__join')!;
    expect(join.hidden).toBe(false);
    expect(join.querySelector('.host-browse__code')?.textContent).toBe('482 913');
    expect(join.querySelector('.host-browse__site')?.textContent).toBe('play.example.com');
    expect(join.querySelector<HTMLElement>('.host-browse__qr')?.dataset.link).toBe('https://play.example.com/join?code=482913');
    expect(join.querySelector('.host-browse__qr svg')).not.toBeNull();
    expect(join.dataset.locked).toBe('false');
    screen.render(room(3, { locked: true }));
    expect(join.dataset.locked).toBe('true');
    screen.setOrigin('http://192.168.1.20:3000');
    expect(join.querySelector('.host-browse__site')?.textContent).toBe('192.168.1.20:3000');
    expect(join.querySelector<HTMLElement>('.host-browse__qr')?.dataset.link).toBe('http://192.168.1.20:3000/join?code=482913');
    screen.render(room(3, { code: '111222' }));
    expect(join.querySelector('.host-browse__code')?.textContent).toBe('111 222');
    expect(join.querySelector<HTMLElement>('.host-browse__qr')?.dataset.link).toBe('http://192.168.1.20:3000/join?code=111222');
  });

  it('comes back to its category and the card last touched after a refresh', () => {
    const data = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
    make({ storage });
    screen.render(room(3));
    screen.open();
    tab('battle').click();
    tab('battle').focus();
    key('ArrowRight');
    key('ArrowRight');
    expect(focused()).toBe('b2');
    tab('arcade').click();
    card('a7').focus();
    expect(focused()).toBe('a7');
    tab('battle').click();
    expect(JSON.parse(data.get(PLACE_KEY)!)).toEqual({ category: 'battle', cards: { arcade: 'a7', battle: 'b2' } });
    screen.dispose();
    document.body.textContent = '';

    // The page reloads: a new screen, the same storage.
    make({ storage });
    screen.render(room(3));
    expect(screen.category).toBe('battle');
    screen.open();
    expect(focused()).toBe('b2');
    // A click focuses the tab first, as in a browser.
    tab('arcade').focus();
    tab('arcade').click();
    key('ArrowRight');
    expect(focused()).toBe('a7');
  });

  it('ignores a saved place it cannot use', () => {
    const storage: StorageLike = { getItem: () => '{"category":"nope","cards":{"arcade":"gone","battle":7}}', setItem: () => {}, removeItem: () => {} };
    make({ storage });
    screen.render(room(3));
    screen.open();
    expect(screen.category).toBe('arcade');
    expect(focused()).toBe('a1');
    screen.dispose();
    make({ storage: { getItem: () => 'not json', setItem: () => { throw new Error('full'); }, removeItem: () => {} } });
    screen.render(room(3));
    screen.open();
    tab('battle').click();
    expect(screen.category).toBe('battle');
  });

  it('puts the scroll and the focus back when the page shows again after a game', () => {
    make();
    screen.render(room(3));
    screen.open();
    key('ArrowDown');
    card('a4').click();
    expect(onPick).toHaveBeenCalledTimes(1);
    shelf().scrollTop = 120;
    shelf().dispatchEvent(new Event('scroll'));
    // The game hides the lobby layer: the browser forgets the scroll and the focus.
    shelf().scrollTop = 0;
    (document.activeElement as HTMLElement).blur();
    screen.restore();
    expect(shelf().scrollTop).toBe(120);
    expect(focused()).toBe('a4');
  });

  it('keeps a view scrolled by wheel or touch, bringing the focus into it', () => {
    make();
    screen.render(room(3));
    // Laid out as on the TV: rows of cards 420 apart on a shelf 600 high.
    Object.defineProperty(shelf(), 'clientHeight', { configurable: true, value: 600 });
    for (const el of screen.el.querySelectorAll<HTMLElement>('.host-game')) {
      Object.defineProperty(el, 'offsetHeight', { configurable: true, value: 380 });
      Object.defineProperty(el, 'offsetTop', { configurable: true, get: () => Math.floor(shownCards().indexOf(el.dataset.game!) / 3) * 420 });
    }
    screen.open();
    expect(focused()).toBe('a1');
    shelf().scrollTop = 384;
    shelf().dispatchEvent(new Event('scroll'));
    screen.close();
    screen.open();
    expect(shelf().scrollTop).toBe(384);
    expect(focused()).toBe('a4');
    key('ArrowRight');
    screen.close();
    screen.open();
    expect(shelf().scrollTop).toBe(384);
    expect(focused()).toBe('a6');
  });

  it('paints the art again for a new theme: the cards showing at once, the others as they show', () => {
    const painted = paintedThemes();
    make({}, painted.each(ENTRIES));
    screen.render(room(3));
    screen.open();
    key('ArrowRight');
    const before = card('a2');
    painted.calls.length = 0;
    document.documentElement.style.setProperty('--world-ground', '#445566');
    screen.restyle();
    expect(painted.calls).toEqual(['a1', 'a2', 'a3', 'a4', 'a6', 'a7'].map((id) => [id, '#445566']));
    // The cards themselves stay: focus, order, dimming and picking are as they were.
    expect(card('a2')).toBe(before);
    expect(focused()).toBe('a2');
    expect(card('a5').dataset.fits).toBe('false');
    painted.calls.length = 0;
    tab('battle').click();
    expect(painted.calls).toEqual([['b1', '#445566'], ['b2', '#445566']]);
    painted.calls.length = 0;
    tab('arcade').click();
    expect(painted.calls).toEqual([]);
    card('a2').click();
    expect(onPick).toHaveBeenCalledTimes(1);
    painted.done();
  });

  it('leaves the keyboard alone while closed, covered or typing', () => {
    const onOpen = vi.fn();
    let active = true;
    make({ onOpen, active: () => active });
    screen.render(room(3));
    // Closed, nothing focused: an arrow or Enter opens it.
    key('ArrowDown');
    expect(onOpen).toHaveBeenCalledTimes(1);
    // Closed with a button focused: that button keeps the keyboard.
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    key('Enter');
    expect(onOpen).toHaveBeenCalledTimes(1);
    other.blur();
    active = false;
    key('ArrowDown');
    expect(onOpen).toHaveBeenCalledTimes(1);
    active = true;
    screen.open();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    field.blur();
    active = false;
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// In the host shell
// ---------------------------------------------------------------------------

describe('library in the host shell', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    document.body.textContent = '';
    vi.useRealTimers();
  });

  async function mount(entries = ENTRIES) {
    const root = document.createElement('div');
    document.body.append(root);
    const rooms = new Store<RoomSnapshot | null>(null);
    const connection = new Store<ConnectionState>({ status: 'idle' });
    let settle: ((result: HostOpened) => void) | null = null;
    const off = () => () => {};
    const client = {
      room: rooms,
      connection,
      code: null,
      open: vi.fn(
        () =>
          new Promise<HostOpened>((resolve) => {
            settle = resolve;
          }),
      ),
      kick: vi.fn(),
      setLocked: vi.fn(),
      setPhase: vi.fn(),
      setPaused: vi.fn(),
      setTheme: vi.fn(),
      addScores: vi.fn(),
      end: vi.fn(),
      send: vi.fn(),
      onPlayerMessage: off,
      onRoster: off,
      onPlayerSession: off,
      onReconnected: off,
      onError: off,
      serverNow: () => 0,
      savedSession: null,
      dispose: vi.fn(),
    } as unknown as HostClientLike;
    const audio = {
      unlock: vi.fn(() => Promise.resolve(true)),
      unlockOnGesture: vi.fn(() => () => {}),
      sfx: vi.fn(),
      music: vi.fn(),
      say: vi.fn(),
      stopSpeech: vi.fn(),
      canSpeak: false,
      setTheme: vi.fn(),
      setSfxVolume: vi.fn(),
      setMusicVolume: vi.fn(),
      sfxVolume: 1,
      musicVolume: 0.7,
      setMuted: vi.fn(),
      muted: false,
      dispose: vi.fn(),
    } as unknown as HostAudioLike;
    const startGame = vi.fn();
    const registry = createRegistry(entries.map((manifest) => ({ manifest, load: () => Promise.reject(new Error('unused')) })));
    const host = mountHost(root, { client, audio, registry, storage: null, origin: 'https://play.example.com', demo: false, startGame, resumeGame: vi.fn(() => false) });
    const snapshot = room(3);
    rooms.set(snapshot);
    connection.set({ status: 'open' });
    settle!({ code: snapshot.code, resumed: false, resumeFailed: false, room: snapshot });
    await Promise.resolve();
    await Promise.resolve();
    return { root, rooms, startGame, audio, dispose: () => host.dispose() };
  }

  const browse = (host: { root: HTMLElement }) => host.root.querySelector<HTMLElement>('.host-browse')!;
  const lobbyEl = (host: { root: HTMLElement }) => host.root.querySelector<HTMLElement>('.host-lobby')!;
  const countShown = (host: { root: HTMLElement }) => host.root.querySelector<HTMLElement>('.host-browse__count-n')!.textContent;

  it('is the library view of the lobby: Games opens it over the lobby, and Back or Escape returns to the floor', async () => {
    const host = await mount();
    const games = host.root.querySelector<HTMLElement>('.host-games')!;
    expect(games.textContent).toBe('Games');
    expect(lobbyEl(host).dataset.library).toBe('yes');
    expect(lobbyEl(host).dataset.view).toBe('floor');
    expect(browse(host).hidden).toBe(true);
    games.click();
    expect(lobbyEl(host).dataset.view).toBe('library');
    expect(browse(host).hidden).toBe(false);
    expect(lobbyEl(host).hidden).toBe(true);
    key('Escape');
    expect(lobbyEl(host).dataset.view).toBe('floor');
    expect(browse(host).hidden).toBe(true);
    expect(lobbyEl(host).hidden).toBe(false);
    expect(document.activeElement).toBe(games);
    games.click();
    host.root.querySelector<HTMLElement>('.host-browse__back')!.click();
    expect(lobbyEl(host).dataset.view).toBe('floor');
    expect(browse(host).hidden).toBe(true);
    expect(document.activeElement).toBe(games);
    host.dispose();
  });

  it('hands a pick to the runner, and the way back the host chooses lands on the library as it was left', async () => {
    const host = await mount();
    host.root.querySelector<HTMLElement>('.host-games')!.click();
    key('-');
    key('ArrowRight');
    key('ArrowDown');
    expect(countShown(host)).toBe('2');
    expect(focused()).toBe('a6');
    (document.activeElement as HTMLElement).click();
    expect(host.startGame).toHaveBeenCalledTimes(1);
    const [picked, shell] = host.startGame.mock.calls[0]! as [GameManifest, HostShell];
    expect(picked.id).toBe('a6');
    shell.leaveLobby();
    // While a game is on, the library keeps out of the keyboard.
    (document.activeElement as HTMLElement | null)?.blur();
    key('Escape');
    // Library on the leaderboard, Back on how to play, Esc, pause Quit, a pick that came to nothing.
    shell.backToLobby('library');
    expect(browse(host).hidden).toBe(false);
    expect(lobbyEl(host).dataset.view).toBe('library');
    expect(countShown(host)).toBe('2');
    expect(focused()).toBe('a6');
    // A card the room cannot start is refused with the error sound.
    host.root.querySelector<HTMLElement>('.host-browse__all')!.click();
    host.root.querySelector<HTMLElement>('.host-game[data-game="mafia"]')!.click();
    expect(host.startGame).toHaveBeenCalledTimes(1);
    expect(host.audio.sfx).toHaveBeenCalledWith('error');
    host.dispose();
  });

  it('after a game that ended by itself, lands on the floor; Games opens the library again on the game just played', async () => {
    const host = await mount();
    const games = host.root.querySelector<HTMLElement>('.host-games')!;
    games.click();
    key('-');
    key('ArrowRight');
    key('ArrowDown');
    (document.activeElement as HTMLElement).click();
    const [, shell] = host.startGame.mock.calls[0]! as [GameManifest, HostShell];
    shell.leaveLobby();
    host.rooms.set(room(3, { phase: 'intro', game: { id: 'a6', name: 'a6' } }));
    shell.backToLobby();
    expect(lobbyEl(host).dataset.view).toBe('floor');
    expect(browse(host).hidden).toBe(true);
    expect(lobbyEl(host).hidden).toBe(false);
    expect(document.activeElement).toBe(games);
    games.click();
    expect(focused()).toBe('a6');
    expect(countShown(host)).toBe('2');
    host.dispose();
  });

  it('opens for the library view after a game that did not start from it (a resumed one)', async () => {
    const host = await mount();
    host.root.querySelector<HTMLElement>('.host-games')!.click();
    key('ArrowRight');
    (document.activeElement as HTMLElement).click();
    const [, shell] = host.startGame.mock.calls[0]! as [GameManifest, HostShell];
    shell.leaveLobby();
    shell.backToLobby();
    expect(browse(host).hidden).toBe(true);
    // The next game runs from the floor, and the host quits it.
    shell.leaveLobby();
    shell.backToLobby('library');
    expect(lobbyEl(host).dataset.view).toBe('library');
    expect(browse(host).hidden).toBe(false);
    expect(lobbyEl(host).hidden).toBe(true);
    expect(focused()).toBe('a2');
    host.dispose();
  });

  it('paints the card art again when the room changes theme', async () => {
    const painted = paintedThemes();
    const host = await mount(painted.each(ENTRIES));
    const before = host.root.querySelector('.host-game[data-game="a1"]');
    painted.calls.length = 0;
    document.documentElement.style.setProperty('--world-ground', '#445566');
    host.rooms.set(room(3, { theme: 'midnight' }));
    expect(painted.calls).toEqual(['a1', 'a2', 'a3', 'a4', 'a6', 'a7'].map((id) => [id, '#445566']));
    expect(host.root.querySelector('.host-game[data-game="a1"]')).toBe(before);
    // The same theme again: nothing to paint.
    painted.calls.length = 0;
    host.rooms.set(room(4, { theme: 'midnight' }));
    expect(painted.calls).toEqual([]);
    painted.done();
    host.dispose();
  });
});

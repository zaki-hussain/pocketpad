// The game library as a screen of its own (PLAN 5.2), opened from the lobby's
// Games button and drawn over the lobby. A rail down the left holds Back, the
// player-count filter, a tab per category and, in its corner, a small join card
// (QR code, room code, address) for latecomers; the right is a grid of the
// category's cards, three across, that scrolls.
//
// What to show and where the arrow keys go is decided in library-browse.ts;
// the cards themselves are library.ts's. The screen keeps its place while it is
// closed or a game is on: category, filter, scroll and the card last touched.
// The category and the card last touched in each are saved too, so a host
// refresh comes back to them.

import './library-screen.css';
import type { RoomCode, RoomSnapshot } from '../../../shared/protocol.ts';
import type { StorageLike } from '../net/index.ts';
import { icon, iconMarkup } from '../design/index.ts';
import type { GameCategory, GameManifest } from '../sdk/types.ts';
import { button, h, uiSound } from '../ui/index.ts';
import { glyphMarkup, libraryCard } from './library.ts';
import type { LibraryCard } from './library.ts';
import { ALL_FILTER, ROOM_FILTER, arrangeShelves, filterView, gridMove, moveOf, pickShelf, railMove, settleFilter, stepFilter, toggleAll } from './library-browse.ts';
import type { Move, PlayerFilter, RailSpot, Shelf } from './library-browse.ts';
import { formatCode, joinUrl, qrSvg, siteLabel } from './lobby.ts';

/** Cards per row. The stylesheet reads it from `--cols`. */
export const COLUMNS = 3;
/** Rows one Page Up or Page Down moves: about a screenful. */
const PAGE_ROWS = 3;
/** Room kept above and below a card scrolled into view, for its lift and focus ring. */
const SCROLL_MARGIN = 36;
/** The bottom of the shelf fades out; a card there is not yet in view. */
const FADE_BOTTOM = 96;
/** Where the category and the card last touched in each are saved, for a host refresh. */
export const PLACE_KEY = 'pocketpad:library-place';

interface SavedPlace {
  category: GameCategory | null;
  cards: Partial<Record<GameCategory, string>>;
}

function loadPlace(storage: StorageLike | null): SavedPlace | null {
  try {
    const raw = storage?.getItem(PLACE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { category?: unknown; cards?: unknown } | null;
    const cards: SavedPlace['cards'] = {};
    if (saved?.cards && typeof saved.cards === 'object') {
      for (const [category, id] of Object.entries(saved.cards)) if (typeof id === 'string') cards[category as GameCategory] = id;
    }
    return { category: typeof saved?.category === 'string' ? (saved.category as GameCategory) : null, cards };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Category glyphs, in the shared icons' style (24 grid, round 2.4 strokes)
// ---------------------------------------------------------------------------

const SOLID = 'fill="currentColor" stroke-width="1.6"';
const dot = (cx: number, cy: number, r: number): string => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;
/** An upright sword, turned either way for the crossed pair. */
const SWORD = `<path ${SOLID} stroke-width="1.2" d="M12 2.2l1.2 1.8v11h-2.4V4z"/><path d="M7.6 15.2h8.8M12 15.4v3.6"/>${dot(12, 20.6, 1.6)}`;

const GLYPHS = {
  arcade:
    `<path d="M7.4 7.6h9.2a4.6 4.6 0 0 1 4.5 5.6l-.8 3.7a2.5 2.5 0 0 1-4.4 1.1l-1.6-2.2H9.7l-1.6 2.2a2.5 2.5 0 0 1-4.4-1.1l-.8-3.7a4.6 4.6 0 0 1 4.5-5.6z"/>` +
    `<path d="M8.2 10.3v3.4M6.5 12h3.4"/>${dot(15.8, 11, 1.2)}${dot(17.6, 13.4, 1.2)}`,
  battle: `<g transform="rotate(-45 12 12)">${SWORD}</g><g transform="rotate(45 12 12)">${SWORD}</g>`,
  puzzle: `<path d="M4 8.5h3.8a2.6 2.6 0 1 1 4.4 0H16v3.8a2.6 2.6 0 1 1 0 4.4v3.8H4z"/>`,
  party:
    `<path ${SOLID} d="M3.2 20.8 7.6 9.4l7 7z"/><path d="M10.8 8.2c1.6-1.1 1.8-2.8.8-4.4M15.8 13.2c1.1-1.6 2.8-1.8 4.4-.8"/>` +
    `${dot(15.4, 5.4, 1.3)}${dot(18.6, 8.6, 1.3)}${dot(20, 4, 1.1)}`,
  fewer: `<path stroke-width="3.2" d="M5.5 12h13"/>`,
  more: `<path stroke-width="3.2" d="M5.5 12h13M12 5.5v13"/>`,
} as const;

function glyph(id: keyof typeof GLYPHS): string {
  return (
    `<svg class="pp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[id]}</svg>`
  );
}

function categoryGlyph(category: GameCategory): string {
  if (category === 'drawing') return iconMarkup('pencil');
  if (category === 'utility') return iconMarkup('clock');
  return glyph(category);
}


// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export interface LibraryScreenOptions {
  entries: readonly GameManifest[];
  /** A card the room can start was picked. */
  onPick(entry: GameManifest): void;
  /** A card the room cannot start was picked. */
  onRefuse?(entry: GameManifest): void;
  /** Back, or Escape. */
  onClose(): void;
  /** An arrow key or Enter in the lobby, with nothing focused there: open the library. */
  onOpen?(): void;
  /** Whether the keyboard is the library's: the lobby is showing and nothing covers it. Default: always. */
  active?(): boolean;
  /** The site's address, for the join card in the corner. Default: the page's. */
  origin?: string;
  /** Where the place is saved across a refresh. Default: none. */
  storage?: StorageLike | null;
}

export interface LibraryScreen {
  el: HTMLElement;
  readonly isOpen: boolean;
  /** The category showing. */
  readonly category: GameCategory | null;
  readonly filter: PlayerFilter;
  /** Shows the screen where it was left, with the last card touched focused. */
  open(): void;
  /** Hides the screen. Its place is kept. */
  close(): void;
  /** Takes the players, the code and the lock from a room snapshot. */
  render(room: RoomSnapshot): void;
  /** Changes the address on the join card and in its QR code. */
  setOrigin(origin: string): void;
  /** The page is showing again (back from a game that didn't start): puts the scroll and the focus back. */
  restore(): void;
  /** The theme changed: paints the card art again, the cards showing at once and the others as they show. */
  restyle(): void;
  dispose(): void;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true;
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function createLibraryScreen(options: LibraryScreenOptions): LibraryScreen {
  const entries = [...options.entries];
  const active = options.active ?? (() => true);
  const storage = options.storage ?? null;
  const saved = loadPlace(storage);

  let isOpen = false;
  let roomCount = 0;
  let filter: PlayerFilter = ROOM_FILTER;
  let shelves: Shelf[] = arrangeShelves(entries, filter, roomCount);
  let category: GameCategory | null = pickShelf(shelves, saved?.category ?? null);
  /** Ids of the cards showing, in order. */
  let shown: string[] = [];
  const lastCard = new Map<GameCategory, string>(Object.entries(saved?.cards ?? {}) as [GameCategory, string][]);
  const scrollTops = new Map<GameCategory, number>();

  let savedText = '';
  const savePlace = (): void => {
    const text = JSON.stringify({ category, cards: Object.fromEntries(lastCard) } satisfies SavedPlace);
    if (!storage || text === savedText) return;
    savedText = text;
    try {
      storage.setItem(PLACE_KEY, text);
    } catch {
      /* private mode or a full disk: the place just lasts for this visit */
    }
  };
  const touchCard = (id: string): void => {
    if (!category) return;
    lastCard.set(category, id);
    savePlace();
  };

  // --- Cards ---
  const grid = h('div', { class: 'host-browse__grid' });
  grid.style.setProperty('--cols', String(COLUMNS));
  const cards = new Map<string, LibraryCard>();
  const makeCard = (entry: GameManifest): LibraryCard => {
    const card = libraryCard(entry, (picked, ok) => {
      touchCard(picked.id);
      if (ok) {
        options.onPick(picked);
        return;
      }
      card.refuse();
      options.onRefuse?.(picked);
    });
    card.setPlayers(roomCount);
    card.el.hidden = true;
    return card;
  };
  for (const entry of entries) {
    const card = makeCard(entry);
    cards.set(entry.id, card);
    grid.append(card.el);
  }
  /** Cards whose art was painted under an earlier theme: each is painted again when it next shows. */
  const staleArt = new Set<string>();
  const freshenArt = (): void => {
    for (const id of shown) if (staleArt.delete(id)) cards.get(id)!.redraw();
  };

  const showAll = button({ label: 'Show all', onPress: () => setFilter(ALL_FILTER) });
  const empty = h('div', { class: 'host-browse__empty', hidden: true });
  const emptyRange = h('span');
  const emptyMark = h('div', { class: 'host-browse__empty-mark' });
  emptyMark.innerHTML = glyphMarkup('people');
  emptyMark.append(emptyRange);
  empty.append(emptyMark, showAll);

  const shelf = h('div', { class: 'host-browse__shelf', role: 'tabpanel' }, grid, empty);

  // --- Rail ---
  const back = button({ icon: 'arrow-left', label: 'Back', variant: 'soft', size: 's', onPress: () => options.onClose() });
  back.classList.add('host-browse__back');

  const less = button({ variant: 'soft', size: 's', ariaLabel: 'Fewer players', onPress: () => step(-1) });
  less.insertAdjacentHTML('beforeend', glyph('fewer'));
  less.classList.add('pp-btn--icon');
  const more = button({ variant: 'soft', size: 's', ariaLabel: 'More players', onPress: () => step(1) });
  more.insertAdjacentHTML('beforeend', glyph('more'));
  more.classList.add('pp-btn--icon');
  const countText = h('span', { class: 'host-browse__count-n' });
  const count = button({ variant: 'soft', size: 's', ariaLabel: 'Players', onPress: () => setFilter(ROOM_FILTER) });
  count.classList.add('host-browse__count');
  count.insertAdjacentHTML('beforeend', glyphMarkup('people'));
  // The room's own count, beside a count the host picked.
  const countRoom = h('span', { class: 'host-browse__count-room', 'aria-hidden': 'true' });
  count.append(countText, countRoom);
  const all = button({ label: 'All', variant: 'soft', size: 's', onPress: () => setFilter(toggleAll(filter)) });
  all.classList.add('host-browse__all');
  const players = h('div', { class: 'host-browse__players' }, less, count, more);

  const tabs = new Map<GameCategory, { el: HTMLButtonElement; count: HTMLElement }>();
  const tabList = h('div', { class: 'host-browse__tabs', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'Categories' });
  for (const { category: id, label } of shelves) {
    const tabCount = h('span', { class: 'host-browse__tab-count' });
    const tab = h('button', { type: 'button', role: 'tab', class: 'host-browse__tab', 'data-category': id });
    tab.insertAdjacentHTML('beforeend', categoryGlyph(id));
    tab.append(h('span', { class: 'host-browse__tab-label' }, label), tabCount);
    tab.addEventListener('click', (event) => {
      uiSound('tap');
      // Enter or Space on the tab already showing steps into its cards.
      if (event.detail === 0 && id === category) enterGrid();
      else select(id);
    });
    tabs.set(id, { el: tab, count: tabCount });
    tabList.append(tab);
  }

  // --- Join card, in the rail's corner ---
  let origin = options.origin ?? location.origin;
  let shownLink = '';
  // The join card's QR class too: each theme keeps it dark on light, which every phone camera reads.
  const qrBox = h('div', { class: 'host-join__qr host-browse__qr' });
  const qrLock = h('div', { class: 'host-browse__qr-lock' }, icon('lock'));
  const codeText = h('div', { class: 'host-browse__code', 'aria-label': 'Room code' });
  const siteText = h('div', { class: 'host-browse__site' });
  const code = h(
    'div',
    { class: 'host-browse__join', hidden: true },
    h('div', { class: 'host-browse__qr-box' }, qrBox, qrLock),
    h('div', { class: 'host-browse__join-text' }, codeText, siteText),
  );
  let shownCode: RoomCode | null = null;
  let shownLock: boolean | null = null;

  const drawJoin = (): void => {
    // An address breaks after a dot or a colon, not in the middle of a name.
    siteText.replaceChildren();
    siteLabel(origin)
      .split(/(?<=[.:])/)
      .forEach((part, i) => siteText.append(...(i > 0 ? [h('wbr'), part] : [part])));
    if (!shownCode) return;
    const link = joinUrl(origin, shownCode);
    if (link === shownLink) return;
    shownLink = link;
    qrBox.replaceChildren(qrSvg(link));
    qrBox.dataset.link = link;
  };

  const rail = h('nav', { class: 'host-browse__rail', 'aria-label': 'Library' }, back, players, all, tabList, code);
  const el = h('section', { class: 'host-browse host-safe', 'aria-label': 'Games', hidden: true }, rail, shelf);

  /** The rail as rows of focusable items, top to bottom; the tabs are one per row from TAB_ROW on. */
  const TAB_ROW = 3;
  const railRows = (): HTMLElement[][] => [[back], [less, count, more], [all], ...[...tabs.values()].map((tab) => [tab.el])];

  // --- Drawing ---

  const currentShelf = (): Shelf | undefined => shelves.find((s) => s.category === category);

  /** The card that has the focus, if any. */
  const focusedCard = (): string | null => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !grid.contains(focused)) return null;
    return focused.closest<HTMLElement>('.host-game')?.dataset.game ?? null;
  };

  const focusEl = (target: HTMLElement | undefined): void => {
    target?.focus({ preventScroll: true });
  };

  const scrollTo = (top: number, smooth: boolean): void => {
    const clamped = Math.max(0, top);
    if (typeof shelf.scrollTo === 'function') shelf.scrollTo({ top: clamped, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
    else shelf.scrollTop = clamped;
  };

  /** Scrolls the shelf just enough that a card is wholly in view. */
  const reveal = (card: HTMLElement, smooth: boolean): void => {
    const view = shelf.clientHeight - FADE_BOTTOM;
    if (view <= 0) return;
    const top = card.offsetTop - SCROLL_MARGIN;
    const bottom = card.offsetTop + card.offsetHeight + SCROLL_MARGIN;
    if (top < shelf.scrollTop) scrollTo(top, smooth);
    else if (bottom > shelf.scrollTop + view) scrollTo(bottom - view, smooth);
  };

  const focusCard = (id: string | undefined, smooth = true): boolean => {
    const card = id ? cards.get(id) : undefined;
    if (!card || card.el.hidden) return false;
    focusEl(card.el);
    reveal(card.el, smooth);
    return true;
  };

  /** The first card whose top is in view, for coming into the grid from the rail. */
  const firstInView = (): string | undefined =>
    shown.find((id) => {
      const card = cards.get(id)!;
      return card.el.offsetTop + card.el.offsetHeight / 2 >= shelf.scrollTop;
    }) ?? shown[0];

  /** Into the grid: the card last touched in this category if it is showing, else the first in view. */
  const enterGrid = (): void => {
    if (shown.length === 0) {
      if (!empty.hidden) focusEl(showAll);
      return;
    }
    const remembered = category ? lastCard.get(category) : undefined;
    if (!(remembered && shown.includes(remembered) && focusCard(remembered))) focusCard(firstInView());
  };

  const focusTab = (): void => {
    if (category) focusEl(tabs.get(category)?.el);
  };

  const drawFilter = (): void => {
    const view = filterView(filter, roomCount);
    countText.textContent = String(view.count);
    count.dataset.custom = String(view.custom);
    countRoom.textContent = String(roomCount);
    count.dataset.on = String(!view.all);
    all.setAttribute('aria-pressed', String(view.all));
    less.setAttribute('aria-disabled', String(!view.all && view.count <= 1));
    more.setAttribute('aria-disabled', String(!view.all && view.count >= 12));
  };

  /** Lays the current category's cards out in shelf order and hides the rest, keeping the focus where it can. */
  const draw = (): void => {
    shelves = arrangeShelves(entries, filter, roomCount);
    category = pickShelf(shelves, category);
    const current = currentShelf();
    const next = current ? current.games.map((g) => g.manifest.id) : [];

    const had = focusedCard();
    const hadIndex = had ? shown.indexOf(had) : -1;
    const changed = next.length !== shown.length || next.some((id, i) => id !== shown[i]);
    if (changed) {
      const keep = new Set(next);
      for (const [id, card] of cards) card.el.hidden = !keep.has(id);
      // Only move what is out of place: moving the focused card would drop the focus.
      let before: Element | null = grid.firstElementChild;
      for (const id of next) {
        const cardEl = cards.get(id)!.el;
        while (before && (before as HTMLElement).hidden && before !== cardEl) before = before.nextElementSibling;
        if (before === cardEl) before = cardEl.nextElementSibling;
        else grid.insertBefore(cardEl, before);
      }
      shown = next;
    }
    freshenArt();
    grid.hidden = shown.length === 0;
    empty.hidden = shown.length !== 0;
    // Nothing fits: show who the category's games are for.
    if (current && shown.length === 0) {
      const { min, max } = current.players;
      emptyRange.textContent = min === max ? String(min) : `${min}–${max}`;
    }

    for (const s of shelves) {
      const tab = tabs.get(s.category);
      if (!tab) continue;
      const selected = s.category === category;
      tab.count.textContent = String(s.games.length);
      tab.el.dataset.empty = String(s.games.length === 0);
      tab.el.setAttribute('aria-selected', String(selected));
      tab.el.tabIndex = selected ? 0 : -1;
    }
    shelf.setAttribute('aria-label', current?.label ?? '');
    drawFilter();

    // The focused card was filtered out: the one now in its place takes the focus.
    if (had && !shown.includes(had) && isOpen) {
      if (shown.length > 0) focusCard(shown[Math.min(Math.max(hadIndex, 0), shown.length - 1)]);
      else focusTab();
    } else if (had && changed && isOpen) {
      focusCard(had, false);
    }
  };

  const select = (next: GameCategory): void => {
    if (next === category) return;
    category = next;
    draw();
    scrollTo(scrollTops.get(next) ?? 0, false);
    savePlace();
  };

  const setFilter = (next: PlayerFilter): void => {
    const wasFocused = document.activeElement;
    filter = settleFilter(next, roomCount);
    draw();
    // Show all leaves with the empty shelf: carry on in the grid.
    if (wasFocused === showAll) enterGrid();
  };

  const step = (delta: number): void => {
    if (filter.mode !== 'all' && filterView(filter, roomCount).count + delta < 1) return;
    setFilter(stepFilter(filter, roomCount, delta));
  };

  // --- Keyboard ---

  const railSpot = (target: Element | null): RailSpot | null => {
    const rows = railRows();
    for (let row = 0; row < rows.length; row++) {
      const col = rows[row]!.findIndex((item) => item === target || item.contains(target));
      if (col >= 0) return { row, col };
    }
    return null;
  };

  const moveOnRail = (from: RailSpot, move: Move): void => {
    const rows = railRows();
    const selected = TAB_ROW + Math.max(0, [...tabs.keys()].indexOf(category!));
    const to = railMove(
      rows.map((row) => row.length),
      from,
      move,
      { first: TAB_ROW, selected },
    );
    if (to === 'grid') {
      enterGrid();
      return;
    }
    if (!to) return;
    const target = rows[to.row]![to.col]!;
    if (to.row >= TAB_ROW) {
      const id = target.dataset.category as GameCategory;
      if (id !== category) uiSound('toggle');
      select(id);
    }
    focusEl(target);
  };

  const moveInGrid = (from: string, move: Move, smooth: boolean): void => {
    const to = gridMove(shown.indexOf(from), shown.length, COLUMNS, move, PAGE_ROWS);
    if (to === 'rail') focusTab();
    else if (to !== null) focusCard(shown[to], smooth);
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!active() || isTyping(event.target)) return;
    const move = moveOf(event.key);

    if (!isOpen) {
      const idle = !document.activeElement || document.activeElement === document.body;
      if (options.onOpen && idle && !event.repeat && (move || event.key === 'Enter')) {
        event.preventDefault();
        options.onOpen();
      }
      return;
    }

    if (event.key === 'Escape' || event.key === 'Backspace') {
      event.preventDefault();
      options.onClose();
      return;
    }
    if (event.key === '-' || event.key === '+' || event.key === '=') {
      event.preventDefault();
      step(event.key === '-' ? -1 : 1);
      uiSound('toggle');
      return;
    }
    const digit = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
    if (digit >= 0 && digit < shelves.length) {
      event.preventDefault();
      select(shelves[digit]!.category);
      uiSound('toggle');
      focusTab();
      return;
    }
    if (!move) return;
    event.preventDefault();

    const focused = document.activeElement;
    const card = focusedCard();
    if (card) {
      moveInGrid(card, move, !event.repeat);
      return;
    }
    if (focused === showAll) {
      if (move === 'left') focusTab();
      return;
    }
    const spot = railSpot(focused);
    if (spot) {
      moveOnRail(spot, move);
      return;
    }
    // Nothing of the library had the focus (a click on the background): pick up where it was.
    enterGrid();
  };
  window.addEventListener('keydown', onKey);

  // --- Place keeping ---

  el.addEventListener('focusin', (event) => {
    const id = (event.target as HTMLElement | null)?.closest?.<HTMLElement>('.host-game')?.dataset.game;
    if (id && grid.contains(event.target as Node)) touchCard(id);
  });
  // Remembered per category, and put back by hand: a shelf hidden with its layer (during a game) comes back at the top.
  shelf.addEventListener('scroll', () => {
    if (isOpen && category) scrollTops.set(category, shelf.scrollTop);
  });

  /** Whether a card's middle is in view on the shelf as it is scrolled now (yes, if it isn't laid out). */
  const inView = (id: string): boolean => {
    const view = shelf.clientHeight - FADE_BOTTOM;
    if (view <= 0) return true;
    const card = cards.get(id)!.el;
    const middle = card.offsetTop + card.offsetHeight / 2;
    return middle >= shelf.scrollTop && middle <= shelf.scrollTop + view;
  };

  const putBack = (): void => {
    if (!category) return;
    const remembered = lastCard.get(category);
    const top = scrollTops.get(category);
    // Not scrolled on this page yet (just after a refresh): the remembered card is scrolled into view.
    if (top === undefined && remembered && shown.includes(remembered)) {
      scrollTo(0, false);
      focusCard(remembered, false);
      return;
    }
    scrollTo(top ?? 0, false);
    // Scrolled on by wheel or touch since: the view stays as it was left, and the focus comes into it.
    if (remembered && shown.includes(remembered) && inView(remembered)) focusCard(remembered, false);
    else if (shown.length > 0) focusCard(firstInView(), false);
    else focusTab();
  };

  draw();

  return {
    el,
    get isOpen() {
      return isOpen;
    },
    get category() {
      return category;
    },
    get filter() {
      return filter;
    },
    open() {
      if (isOpen) return;
      isOpen = true;
      el.hidden = false;
      draw();
      putBack();
    },
    close() {
      if (!isOpen) return;
      isOpen = false;
      el.hidden = true;
    },
    render(room) {
      const ready = room.players.filter((p) => p.connected).length;
      if (ready !== roomCount) {
        roomCount = ready;
        for (const card of cards.values()) card.setPlayers(roomCount);
        filter = settleFilter(filter, roomCount);
        draw();
      }
      if (room.code !== shownCode || room.locked !== shownLock) {
        shownCode = room.code;
        shownLock = room.locked;
        code.hidden = !room.code;
        codeText.textContent = room.code ? formatCode(room.code) : '';
        code.dataset.locked = String(room.locked);
        drawJoin();
      }
    },
    setOrigin(next) {
      origin = next;
      drawJoin();
    },
    restore() {
      if (isOpen) putBack();
    },
    restyle() {
      for (const id of cards.keys()) staleArt.add(id);
      freshenArt();
    },
    dispose() {
      window.removeEventListener('keydown', onKey);
      el.remove();
    },
  };
}

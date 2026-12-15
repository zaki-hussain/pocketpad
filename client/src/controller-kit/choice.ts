// Choice list (PLAN 4.1, `ChoiceListPart` in shared/controller.ts): pick one or
// several options; with player options it is the voting part.
//
// How a tap behaves:
//   - `max` 1 and no `submitLabel`: the tap chooses at once (`choose`), and a tap
//     on another option chooses again. A tap on the chosen option does nothing
//     more once it was sent (it is sent again only if it never went out), or
//     clears it when `min` is 0.
//   - With a `submitLabel`, taps select up to `max` and the confirm button under
//     the options sends `choose`. It is enabled only with `min`..`max` selected,
//     and rests, ticked, once that selection is sent.
//   - `max` above 1 and no `submitLabel`: there is nothing to press, so each tap
//     that leaves `min`..`max` selected sends `choose` at once.
//   - `live` adds `pick` with the current ids, before anything else, on every
//     change the player makes.
// Ids always go out in option order.
//
// What survives update(): the player's selection. The same screen sent again (a
// reconnect, a patch) keeps it, unless the game changed `selected`, which then
// wins. A part that goes from locked to open starts again from `selected`: the
// choice was made, so this is a new question. Either way a new question has
// nothing sent yet, so the same answer as last time goes out again. The whole
// screen sent again (the deck does at GO and when the host's link returns)
// reopens a sent answer the game did not lock, keeping the selection: it may
// never have arrived. Patches never reopen it.
// An answer shows as sent only if emit() says it went out, and never with a
// disabled option in it (the host drops those).
//
// Fitting: the options are laid out from the space the part is given, so twelve
// players fit a 360 x 640 phone without scrolling: list rows flow into two or
// more columns, and a grid takes the column count that gives the biggest cells.
// Labels are measured in their own font and kept whole: a long one steps down
// in size or wraps at a space (never inside a word), the others staying close
// to it in size, and a column count that would cut one is not used. A grid that only fits as rows is drawn as rows.
// Only when even the smallest comfortable row does not fit does the list scroll,
// inside itself and by drag, since the page blocks the browser's own touch
// scrolling (lockPhone); its rows are sized so part of one shows at the foot.
//
// Colour: options are neutral; the selected ones take the player's colour.

import './choice.css';

import type { ChoiceListPart, ChoiceOption } from '../../../shared/controller.ts';
import type { PlayerId, PlayerPublic } from '../../../shared/protocol.ts';
import { avatarSvg, updateAvatar } from '../avatar/index.ts';
import { icon } from '../design/index.ts';
import { h } from '../ui/index.ts';
import { registerPart } from './runtime.ts';
import type { PartFactory } from './runtime.ts';

// ---------------------------------------------------------------------------
// Fitting the options into the space
// ---------------------------------------------------------------------------

/** Sizes in em of the stage's font, which the runtime sets from the phone's short side. */
export const CHOICE_FIT = {
  /** Gap between list rows, and between grid cells. */
  listGap: 0.5,
  gridGap: 0.6,
  /** A list row is never shorter than this (a thumb still hits it)... */
  listMinRow: 2.9,
  /** ...is happiest at this height or more... */
  listGoodRow: 3.6,
  /** ...and is never taller than this, or this when the rows are split into columns. */
  listMaxRow: 5.4,
  listMaxRowSplit: 4.6,
  /** A list column is never narrower than this. */
  listMinCol: 6.5,
  /** A list column is happiest this wide: a face and an eight-letter name, or a word. */
  listGoodCol: 9,
  listGoodColText: 7,
  /** A grid cell is never smaller than this, nor bigger. */
  gridMinCell: 4.4,
  gridMaxCell: 12,
  /** Room kept under the options for the last row's lip. */
  lip: 0.4,
  /**
   * A label steps down in size until it fits its option (wrapping at spaces,
   * never inside a word), but not below this; a layout where one would have to
   * is not used if another fits.
   */
  textFloor: 0.8,
  /** Where no layout keeps every label whole at the floor, labels may go down to this before they are cut. */
  textLast: 0.62,
  /** Labels this size or bigger read well; smaller ones count against a layout. */
  textGood: 1.0,
  /** No label is bigger than this times the smallest on the screen, so they read as one set. */
  textSpread: 1.2,
  /** A label's line height, as in choice.css. */
  lineHeight: 1.1,
  /** A list that scrolls shows this much of a row at its foot, so it reads as more below. */
  peek: 0.45,
  /** ...and keeps this much room at its top, inside the scroll, for badges on the first row's corners. */
  scrollPad: 0.5,
} as const;

/**
 * An option's own room around its label, in stage em, from choice.css: its
 * padding, the gap beside the face, the tick of a text row, and both borders
 * (about 0.4em), with a little to spare.
 */
const CHROME = {
  listFace: 2.2,
  listText: 4.2,
  listY: 1.0,
  gridX: 1.2,
  gridY: 1.65,
  gridYText: 1.4,
} as const;

/** A label, measured: each word's width and a space's, in em of the label's own size. */
export interface LabelMetrics {
  words: number[];
  space: number;
  /** The option shows a face (avatar or icon) beside or above its label. */
  face: boolean;
  /** Room kept beside the label in a one-column list (others' picks), in stage em. */
  reserve?: number;
}

export interface ChoiceFit {
  layout: 'list' | 'grid';
  cols: number;
  /** Cell size in stage pixels. */
  cellW: number;
  cellH: number;
  /** Even the smallest cells do not fit: the list scrolls inside itself. */
  scroll: boolean;
  /** Face (avatar or icon) and the labels' top size, in pixels. */
  face: number;
  text: number;
  /** Each label's size in pixels, in option order (empty without metrics). */
  labels: number[];
  /** Every label fits whole at its size. */
  labelsFit: boolean;
}

type Cell = Pick<ChoiceFit, 'cols' | 'cellW' | 'cellH'>;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Lines the words take at `size` px in `width` px, breaking at spaces; Infinity if a word alone is wider. */
function linesAt(m: LabelMetrics, size: number, width: number): number {
  let lines = 1;
  let line = 0;
  for (const word of m.words) {
    const w = word * size;
    if (w > width) return Infinity;
    if (line === 0) line = w;
    else if (line + (m.space + word) * size <= width) line += (m.space + word) * size;
    else {
      lines++;
      line = w;
    }
  }
  return lines;
}

/**
 * The biggest size from `top` down to `floor` (px) at which a label fits a
 * `width` x `height` box in at most `maxLines`. `fits` is false when not even
 * the floor does, and the floor is used.
 */
export function labelSize(m: LabelMetrics, width: number, height: number, top: number, floor: number, maxLines: number): { px: number; fits: boolean } {
  const ok = (s: number): boolean => {
    const n = linesAt(m, s, width);
    return n <= maxLines && n * CHOICE_FIT.lineHeight * s <= height + 0.5;
  };
  if (m.words.length === 0 || ok(top)) return { px: top, fits: true };
  if (top <= floor || !ok(floor)) return { px: Math.min(top, floor), fits: false };
  let lo = floor;
  let hi = top;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  return { px: lo, fits: true };
}

/** The narrowest a label can be at 1px, wrapped onto at most two lines at a space: roughly. */
function needOf(m: LabelMetrics): number {
  if (m.words.length === 0) return 0;
  const longest = Math.max(...m.words);
  const total = m.words.reduce((a, b) => a + b, 0) + m.space * (m.words.length - 1);
  return m.words.length > 1 ? Math.max(longest, total / 2 + m.space) : total;
}

/** Face (avatar or icon) and label sizes for a cell, in pixels. */
export function faceAndText(
  fit: Cell,
  em: number,
  layout: 'list' | 'grid',
  faces: boolean,
  labels: readonly LabelMetrics[] = [],
): { face: number; text: number } {
  if (layout === 'list') {
    let face = clamp(Math.min(fit.cellH - 1.0 * em, fit.cols > 1 ? fit.cellW * 0.32 : Infinity), 1.6 * em, 3.8 * em);
    const text = clamp(fit.cellH * 0.3, CHOICE_FIT.textGood * em, 1.6 * em);
    // In a narrow column the face gives way, so the longest name keeps a good
    // size: nearly the full one, the rest from that name stepping down a little.
    if (fit.cols > 1) {
      const need = Math.max(0, ...labels.filter((m) => m.face).map(needOf)) * CHOICE_FIT.textGood * 0.85 * em;
      face = Math.max(1.6 * em, Math.min(face, fit.cellW - CHROME.listFace * em - need));
    }
    return { face, text };
  }
  const text = faces
    ? clamp(Math.min(fit.cellW / 6.6, fit.cellH / 4.6), 0.95 * em, 1.5 * em)
    : clamp(Math.min(fit.cellW / 6.4, fit.cellH / 3.2), 1.05 * em, 2 * em);
  // The face takes what the name and the padding leave.
  const face = clamp(Math.min(fit.cellW * 0.62, fit.cellH - text * 1.3 - 1.25 * em), 1.6 * em, 7 * em);
  return { face, text };
}

/** Everything about a cell: face, text, and each label's size. */
function sized(cell: Cell, scroll: boolean, em: number, layout: 'list' | 'grid', faces: boolean, labels: readonly LabelMetrics[]): ChoiceFit {
  const { face, text } = faceAndText(cell, em, layout, faces, labels);
  const floor = Math.min(text, CHOICE_FIT.textFloor * em);
  let labelsFit = true;
  const sizes = labels.map((m) => {
    let width: number;
    let height: number;
    let lines: number;
    if (layout === 'list') {
      width = cell.cellW - (m.face ? CHROME.listFace * em + face : CHROME.listText * em) - (cell.cols === 1 ? (m.reserve ?? 0) * em : 0);
      height = cell.cellH - CHROME.listY * em;
      lines = 2;
    } else {
      width = cell.cellW - CHROME.gridX * em;
      height = m.face ? cell.cellH - CHROME.gridY * em - face : cell.cellH - CHROME.gridYText * em;
      lines = m.face ? 2 : 3;
    }
    let size = labelSize(m, width, height, text, floor, lines);
    if (!size.fits) {
      labelsFit = false;
      // Smaller still rather than cut, though a layout that needs this is a last resort.
      size = labelSize(m, width, height, floor, Math.min(floor, CHOICE_FIT.textLast * em), lines);
    }
    return size.px;
  });
  const most = Math.min(...sizes) * CHOICE_FIT.textSpread;
  return { layout, ...cell, scroll, face, text, labels: sizes.map((px) => Math.min(px, most)), labelsFit };
}

/** Rows of `min` or more that fill `height` with `peek` of one more showing at the foot. */
function peekRows(height: number, gap: number, min: number): number {
  const peek = CHOICE_FIT.peek;
  let best = min;
  for (let k = 1; k < 200; k++) {
    const row = (height - k * gap - peek * gap) / (k + peek);
    if (row < min) break;
    best = row;
  }
  return best;
}

/**
 * How `count` options share a `width` x `height` box (stage pixels) at a font
 * size of `em` pixels. `faces`: some options show an avatar or an icon.
 * `labels`, when measured, keep every label whole at a readable size: fewer
 * columns rather than cut names. A grid whose cells would have to scroll, but
 * whose options fit as rows, comes back as a list. Null while the box has no size.
 */
export function fitChoices(
  count: number,
  width: number,
  height: number,
  em: number,
  layout: 'list' | 'grid',
  faces = true,
  labels: readonly LabelMetrics[] = [],
): ChoiceFit | null {
  if (!(width > 0 && height > 0 && em > 0) || count < 1) return null;
  if (layout === 'grid') {
    const grid = fitGrid(count, width, height, em, faces, labels);
    if (!grid.scroll) return grid;
    const rows = fitList(count, width, height, em, faces, labels);
    return rows.scroll ? grid : rows;
  }
  return fitList(count, width, height, em, faces, labels);
}

function fitList(count: number, width: number, height: number, em: number, faces: boolean, labels: readonly LabelMetrics[]): ChoiceFit {
  // Rows a thumb can hit and labels kept whole, then whichever split keeps the
  // rows, the columns and the labels nearest their happy size. A tie goes to
  // fewer columns.
  const F = CHOICE_FIT;
  const gap = F.listGap * em;
  const minRow = F.listMinRow * em;
  const goodCol = (faces ? F.listGoodCol : F.listGoodColText) * em;
  let best: ChoiceFit | null = null;
  let bestScore = -1;
  let scrollCols = 1;
  for (let cols = 1; cols <= count; cols++) {
    const colW = (width - (cols - 1) * gap) / cols;
    if (cols > 1 && colW < F.listMinCol * em) break;
    const rows = Math.ceil(count / cols);
    const rowH = (height - (rows - 1) * gap) / rows;
    const cap = (cols > 1 ? F.listMaxRowSplit : F.listMaxRow) * em;
    const trial = sized({ cols, cellW: colW, cellH: clamp(rowH, minRow, cap) }, false, em, 'list', faces, labels);
    // Narrower columns only cut more.
    if (cols > 1 && !trial.labelsFit) break;
    scrollCols = cols;
    if (rowH < minRow) continue;
    const smallest = trial.labels.length ? Math.min(...trial.labels) : trial.text;
    const score = Math.min(1, rowH / (F.listGoodRow * em), colW / goodCol, smallest / (F.textGood * em));
    if (score > bestScore) {
      bestScore = score;
      best = trial;
    }
  }
  if (best) return best;
  // Scrolls: as many columns as keep the labels whole, and part of a row showing at the foot.
  const colW = (width - (scrollCols - 1) * gap) / scrollCols;
  const cellH = Math.min(peekRows(height - F.scrollPad * em, gap, minRow), F.listGoodRow * em);
  return sized({ cols: scrollCols, cellW: colW, cellH }, true, em, 'list', faces, labels);
}

function fitGrid(count: number, width: number, height: number, em: number, faces: boolean, labels: readonly LabelMetrics[]): ChoiceFit {
  const F = CHOICE_FIT;
  const gap = F.gridGap * em;
  const min = F.gridMinCell * em;
  const max = F.gridMaxCell * em;
  // The biggest cells whose labels stay whole; failing that, the biggest cells.
  let best: { fit: ChoiceFit; side: number; smallest: number } | null = null;
  for (let cols = 1; cols <= count; cols++) {
    const colW = (width - (cols - 1) * gap) / cols;
    const rows = Math.ceil(count / cols);
    const rowH = (height - (rows - 1) * gap) / rows;
    const side = Math.min(colW, rowH);
    // No taller than a little over square, so a few options do not become towers.
    const cell = { cols, cellW: Math.min(colW, max * 1.6), cellH: Math.min(rowH, colW * 1.15, max) };
    const fit = sized({ ...cell, cellH: Math.max(cell.cellH, Math.min(min, colW * 1.15)) }, false, em, 'grid', faces, labels);
    const smallest = fit.labels.length ? Math.min(...fit.labels) : fit.text;
    // Labels whole first; where none are, the least shrunk; then the biggest cells.
    const better =
      !best ||
      (fit.labelsFit && !best.fit.labelsFit) ||
      (fit.labelsFit === best.fit.labelsFit && (fit.labelsFit || Math.abs(smallest - best.smallest) < 0.5) && side > best.side) ||
      (!fit.labelsFit && !best.fit.labelsFit && smallest > best.smallest + 0.5);
    if (better) best = { fit: { ...fit, cellH: cell.cellH }, side, smallest };
  }
  if (best && best.side >= min) return sized(best.fit, false, em, 'grid', faces, labels);
  // Scrolls: as many columns of the smallest cells as fit across, fewer if their labels would be cut.
  let cols = Math.max(1, Math.floor((width + gap) / (min + gap)));
  let fit: ChoiceFit;
  for (;;) {
    const cellW = (width - (cols - 1) * gap) / cols;
    const cellH = clamp(peekRows(height - F.scrollPad * em, gap, min), min, Math.max(min, cellW * 1.5));
    fit = sized({ cols, cellW, cellH }, true, em, 'grid', faces, labels);
    if (fit.labelsFit || cols === 1) return fit;
    cols--;
  }
}

// ---------------------------------------------------------------------------
// The part
// ---------------------------------------------------------------------------

/** A finger that moves further than this (stage pixels) is not a tap. */
const SLOP = 10;
/** Others' picks shown as avatars on one option before the rest become "+n". */
const PEERS_SHOWN = 3;
/** keyOf(undefined): no `selected` at all, which differs from an empty one. */
const NO_KEY = '\u0001';
/** Matches no key, so the next adopt() takes `selected` whatever it is. */
const STALE = '\u0002';

/** The same ids in any order give the same key. */
function keyOf(ids: readonly string[] | undefined): string {
  return ids ? [...new Set(ids)].sort().join('\u0000') : NO_KEY;
}

interface OptionView {
  el: HTMLButtonElement;
  face: HTMLElement;
  label: HTMLElement;
  peers: HTMLElement;
  mark: HTMLElement;
  avatar: SVGSVGElement | null;
  /** What is drawn now, so a redraw only touches what changed. */
  faceKey: string;
  peersKey: string;
}

type PressTarget = { kind: 'option'; id: string } | { kind: 'submit' } | { kind: 'list' };

interface Press {
  pointerId: number;
  target: PressTarget;
  /** Where it started, in stage pixels, and the list's scroll then. */
  x: number;
  y: number;
  scrollTop: number;
  /** `press` may still be a tap; `drag` scrolls the list; `dead` moved off and does nothing. */
  state: 'press' | 'drag' | 'dead';
}

export const choiceList: PartFactory<ChoiceListPart> = (initial, ctx) => {
  let part = initial;

  const list = h('div', { class: 'ppk-choice__list', role: 'group' });
  const submitLabel = h('span', { class: 'ppk-btn__label' });
  const submit = h(
    'button',
    { class: 'ppk-btn ppk-btn--primary ppk-choice__submit', type: 'button' },
    h('span', { class: 'ppk-btn__icon' }, icon('check')),
    submitLabel,
  );
  const foot = h('div', { class: 'ppk-foot ppk-choice__foot' }, submit);
  const el = h('div', { class: 'ppk-choice' }, list, foot);

  const views = new Map<string, OptionView>();
  /** The player's selection. Read it out with selection(), in option order. */
  let chosen = new Set<string>();
  /** `selected` as last received: a re-send that leaves it alone keeps the player's taps. */
  let selectedKey = NO_KEY;
  /** The selection last sent as `choose` (or shown by the game in tap-to-choose mode). */
  let sentKey: string | null = null;
  let wasLocked = initial.locked === true;
  let press: Press | null = null;
  let fitKey = '';
  let observer: ResizeObserver | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const maxOf = (): number => Math.max(1, Math.floor(part.max ?? 1));
  const minOf = (): number => Math.max(0, Math.min(Math.floor(part.min ?? 1), maxOf()));
  /** No confirm button: a valid selection is sent as it is made. */
  const auto = (): boolean => !part.submitLabel;
  const layout = (): 'list' | 'grid' => (part.layout === 'grid' ? 'grid' : 'list');
  const optionById = (id: string): ChoiceOption | undefined => part.options.find((o) => o.id === id);
  const ordered = (ids: Iterable<string>): string[] => {
    const set = new Set(ids);
    return part.options.filter((o) => set.has(o.id)).map((o) => o.id);
  };
  const selection = (): string[] => ordered(chosen);
  const valid = (count: number): boolean => count >= minOf() && count <= maxOf();
  const isOff = (id: string): boolean => optionById(id)?.disabled === true;
  /** A selection that can be sent: min..max of them, none disabled (the host would drop it). */
  const sendable = (ids: readonly string[]): boolean => valid(ids.length) && !ids.some(isOff);
  /** The selection shown is the one made: locked, or sent as it stands. */
  const settled = (): boolean => part.locked === true || (chosen.size > 0 && sentKey === keyOf(selection()));

  /**
   * Takes `selected` when the game changed it, otherwise keeps the player's own
   * selection, minus options that are gone or can no longer be picked.
   */
  const adopt = (): void => {
    const key = keyOf(part.selected);
    const fromGame = new Set(part.selected ?? []);
    if (key !== selectedKey) {
      selectedKey = key;
      chosen = new Set(ordered(fromGame).slice(0, maxOf()));
      const now = keyOf(selection());
      // Tap-to-choose: whatever the game shows was chosen. Otherwise what was
      // sent before still counts only if it is what the game now shows: any
      // other `selected` is a new question, and the same answer must go again.
      if (auto() && chosen.size > 0 && sendable(selection())) sentKey = now;
      else if (sentKey !== now) sentKey = null;
      return;
    }
    const keep = part.options.filter((o) => chosen.has(o.id) && (!o.disabled || fromGame.has(o.id))).map((o) => o.id);
    chosen = new Set(keep.slice(0, maxOf()));
    // Tap-to-choose: the game's own `selected` still says what it has.
    if (auto() && sentKey === null && chosen.size > 0 && key === keyOf(selection()) && sendable(selection())) sentKey = key;
  };

  // ---- Drawing ----

  const playerOf = (id: PlayerId | undefined): PlayerPublic | undefined =>
    id === undefined ? undefined : ctx.players().find((p) => p.id === id);

  const kindOf = (option: ChoiceOption): 'player' | 'icon' | 'text' =>
    option.playerId !== undefined ? 'player' : option.icon ? 'icon' : 'text';

  const makeView = (id: string): OptionView => {
    const face = h('span', { class: 'ppk-choice__face' });
    const label = h('span', { class: 'ppk-choice__label' });
    // Others' picks are seen, not read out: the option's name stays its own.
    const peers = h('span', { class: 'ppk-choice__peers', 'aria-hidden': 'true' });
    peers.hidden = true;
    const mark = h('span', { class: 'ppk-choice__mark', 'aria-hidden': 'true' }, icon('check'));
    const button = h('button', { class: 'ppk-choice__opt', type: 'button', 'data-id': id }, face, label, peers);
    return { el: button, face, label, peers, mark, avatar: null, faceKey: '', peersKey: '' };
  };

  const drawFace = (view: OptionView, option: ChoiceOption): void => {
    const kind = kindOf(option);
    if (kind === 'player') {
      const player = playerOf(option.playerId);
      const expression = player && !player.connected ? 'asleep' : 'idle';
      const key = `${player ? `p:${JSON.stringify(player.avatar)}:${expression}` : 'p:gone'}:${option.icon ?? ''}`;
      if (key === view.faceKey) return;
      if (!view.faceKey.startsWith('p:')) view.face.replaceChildren();
      view.faceKey = key;
      if (!player) {
        view.avatar?.remove();
        view.avatar = null;
      } else if (view.avatar) updateAvatar(view.avatar, player.avatar, { expression });
      else {
        view.avatar = avatarSvg(player.avatar, { size: '100%', expression });
        view.face.prepend(view.avatar);
      }
      // A person with an icon: the icon is a small badge on the face's other corner
      // from the tick (Mafia's ghosts see each face with its role).
      const badge = view.face.querySelector<HTMLElement>(':scope > .ppk-choice__badge');
      if (!option.icon) badge?.remove();
      else if (badge?.dataset.icon !== option.icon) {
        badge?.remove();
        view.face.append(h('span', { class: 'ppk-choice__badge', 'data-icon': option.icon, 'aria-hidden': 'true' }, icon(option.icon)));
      }
      return;
    }
    const key = kind === 'icon' ? `i:${option.icon}` : 't';
    if (key === view.faceKey) return;
    view.faceKey = key;
    view.avatar = null;
    view.face.replaceChildren();
    if (option.icon) view.face.append(icon(option.icon));
  };

  const drawPeers = (view: OptionView, option: ChoiceOption): void => {
    const myId = ctx.me()?.id;
    const ids = [...new Set(part.peerPicks?.[option.id] ?? [])].filter((id) => id !== myId);
    const players = ids.map((id) => playerOf(id)).filter((p): p is PlayerPublic => p !== undefined);
    const key = players.map((p) => `${p.id}:${JSON.stringify(p.avatar)}`).join('|');
    if (key === view.peersKey) return;
    view.peersKey = key;
    view.peers.replaceChildren();
    const shown = players.length > PEERS_SHOWN ? players.slice(0, PEERS_SHOWN - 1) : players;
    for (const p of shown) {
      const peer = h('span', { class: 'ppk-choice__peer', 'data-player': p.id });
      peer.append(avatarSvg(p.avatar, { size: '100%', ring: true }));
      view.peers.append(peer);
    }
    if (players.length > shown.length) {
      view.peers.append(h('span', { class: 'ppk-choice__more' }, h('span', {}, `+${players.length - shown.length}`)));
    }
    view.peers.hidden = players.length === 0;
  };

  const render = (): void => {
    if (!fitKey) el.dataset.layout = layout();
    el.classList.toggle('is-locked', part.locked === true);

    // Options are keyed by id and kept while they stay, so a press or an avatar survives a patch.
    const ids = new Set(part.options.map((o) => o.id));
    for (const [id, view] of views) {
      if (ids.has(id)) continue;
      view.el.remove();
      views.delete(id);
    }
    const made = settled();
    let faces = false;
    part.options.forEach((option, index) => {
      let view = views.get(option.id);
      if (!view) {
        view = makeView(option.id);
        views.set(option.id, view);
      }
      if (list.children[index] !== view.el) list.insertBefore(view.el, list.children[index] ?? null);
      const kind = kindOf(option);
      if (kind !== 'text') faces = true;
      view.el.dataset.kind = kind;
      drawFace(view, option);
      view.face.hidden = kind === 'text';
      // The tick sits on the face when there is one, otherwise at the end of the row.
      const markHome = kind === 'text' ? view.el : view.face;
      if (view.mark.parentElement !== markHome) markHome.append(view.mark);
      const player = kind === 'player' ? playerOf(option.playerId) : undefined;
      view.label.textContent = option.label ?? player?.name ?? '';
      view.label.hidden = view.label.textContent === '';
      drawPeers(view, option);
      const on = chosen.has(option.id);
      view.el.classList.toggle('is-selected', on);
      view.el.classList.toggle('is-chosen', on && made);
      view.el.classList.toggle('is-disabled', option.disabled === true);
      view.el.disabled = option.disabled === true;
      view.el.setAttribute('aria-pressed', String(on));
      const pressed = press?.state === 'press' && press.target.kind === 'option' && press.target.id === option.id;
      view.el.classList.toggle('is-pressed', pressed && !part.locked && option.disabled !== true);
    });
    el.dataset.faces = String(faces);

    foot.hidden = !part.submitLabel;
    submitLabel.textContent = part.submitLabel ?? '';
    const done = chosen.size > 0 && made;
    submit.classList.toggle('is-done', done);
    submit.disabled = done || part.locked === true || !sendable(selection());
    submit.classList.toggle('is-pressed', press?.state === 'press' && press.target.kind === 'submit' && !submit.disabled);

    fit();
  };

  // ---- Fitting ----

  const fontSize = (): number => {
    let px = Number.parseFloat(typeof getComputedStyle === 'function' ? getComputedStyle(list).fontSize : '');
    if (!(px > 0)) px = Number.parseFloat(list.closest<HTMLElement>('.ppk-stage')?.style.fontSize ?? '');
    return px > 0 ? px : 16;
  };

  // Labels are measured with the label's own font on a canvas: no layout needed.
  // Without a canvas (a test DOM) a letter is taken as a little over half an em.
  let pen: CanvasRenderingContext2D | null | undefined;
  const widths = new Map<string, number>();
  const widthOf = (font: string, spacing: number, word: string): number => {
    const key = `${font}\u0000${spacing}\u0000${word}`;
    let w = widths.get(key);
    if (w === undefined) {
      if (pen === undefined) {
        try {
          pen = document.createElement('canvas').getContext('2d');
        } catch {
          pen = null;
        }
      }
      if (pen) {
        pen.font = font;
        w = pen.measureText(word).width / 100;
      }
      if (!(w !== undefined && w > 0)) w = word.length * 0.58;
      w += spacing * word.length;
      widths.set(key, w);
    }
    return w;
  };

  const measureLabels = (): LabelMetrics[] => {
    const first = views.get(part.options[0]?.id ?? '');
    const style = first && typeof getComputedStyle === 'function' ? getComputedStyle(first.label) : null;
    const family = style?.fontFamily || 'sans-serif';
    const font = `${style?.fontStyle || 'normal'} ${style?.fontWeight || '700'} 100px ${family}`;
    const size = Number.parseFloat(style?.fontSize ?? '');
    const spacing = size > 0 ? (Number.parseFloat(style?.letterSpacing ?? '') || 0) / size : 0;
    return part.options.map((option) => {
      const view = views.get(option.id);
      const words = (view?.label.textContent ?? '').split(/\s+/).filter(Boolean);
      const shown = view && !view.peers.hidden ? Math.min(view.peers.childElementCount, PEERS_SHOWN) : 0;
      return {
        words: words.map((word) => widthOf(font, spacing, word)),
        space: widthOf(font, spacing, ' ') || 0.28,
        face: kindOf(option) !== 'text',
        // Others' picks at the end of a one-column row: about two em each, overlapping.
        reserve: shown > 0 ? 0.6 + 2.1 * (1 + 0.66 * (shown - 1)) : 0,
      };
    });
  };

  /** Lays the options out for the space they have. Needs the page's layout; harmless without one. */
  const fit = (): void => {
    if (!list.isConnected) return;
    const box = ctx.boxOf(list);
    const em = fontSize();
    const faces = el.dataset.faces === 'true';
    const result = fitChoices(part.options.length, box.width, box.height - CHOICE_FIT.lip * em, em, layout(), faces, measureLabels());
    const key = result
      ? [result.layout, result.cols, result.cellW, result.cellH, result.scroll, result.face, result.text, ...result.labels.map((px) => px.toFixed(1))].join(',')
      : '';
    if (key === fitKey) return;
    fitKey = key;
    // A grid that only fits as rows is drawn as rows.
    el.dataset.layout = result?.layout ?? layout();
    const vars: Array<[string, number | undefined]> = [
      ['--ppk-cell-w', result?.cellW],
      ['--ppk-cell-h', result?.cellH],
      ['--ppk-face', result?.face],
      ['--ppk-text', result?.text],
    ];
    // Rounded down, so a row of grid cells never comes out a hair too wide and wraps.
    const px = (v: number): string => `${(Math.floor(v * 10) / 10).toFixed(1)}px`;
    for (const [name, v] of vars) {
      if (v === undefined) list.style.removeProperty(name);
      else list.style.setProperty(name, px(v));
    }
    part.options.forEach((option, i) => {
      const label = views.get(option.id)?.label;
      const size = result?.labels[i];
      if (!label) return;
      // Only labels that step down get their own size.
      if (size === undefined || !result || size >= result.text - 0.05) label.style.removeProperty('font-size');
      else label.style.fontSize = px(size);
    });
    if (result) list.style.setProperty('--ppk-cols', String(result.cols));
    else list.style.removeProperty('--ppk-cols');
    // Rows split into columns are narrow: others' picks move onto the corner.
    list.classList.toggle('is-narrow', result?.layout === 'list' && result.cols > 1);
    const wasScrolling = list.classList.contains('is-scroll');
    const scroll = result?.scroll === true;
    list.classList.toggle('is-scroll', scroll);
    if (!scroll) {
      list.scrollTop = 0;
      list.classList.remove('is-scrolled');
    } else if (!wasScrolling) {
      // A long list: bring the selection into view.
      const first = selection()[0];
      const view = first === undefined ? undefined : views.get(first);
      if (view) list.scrollTop = Math.max(0, view.el.offsetTop - list.clientHeight / 2 + view.el.offsetHeight / 2);
    }
  };

  // Web fonts land after the first layout: measure again with the real ones.
  const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
  const fontsLoaded = (): void => {
    widths.clear();
    fitKey = '';
    fit();
  };
  fonts?.addEventListener?.('loadingdone', fontsLoaded);
  void fonts?.ready?.then(() => {
    if (observer) fontsLoaded();
  });

  // ---- Input ----

  /** Restarts a short CSS animation on an element. */
  const flash = (target: HTMLElement, cls: string, ms: number): void => {
    target.classList.remove(cls);
    void target.offsetWidth;
    target.classList.add(cls);
    const timer = setTimeout(() => {
      timers.delete(timer);
      target.classList.remove(cls);
    }, ms);
    timers.add(timer);
  };

  const confirmed = (): void => {
    ctx.sfx('confirm');
    ctx.vibrate([8, 30, 14]);
  };

  /**
   * Sends what the player's change calls for. `again`: the same choice, sent
   * once more. A choice only shows as sent if it went out.
   */
  const changed = (again: boolean): void => {
    const ids = selection();
    if (part.live && !again) ctx.emit({ n: 'pick', ids });
    if (auto() && sendable(ids)) {
      if (ctx.emit({ n: 'choose', ids })) {
        sentKey = keyOf(ids);
        confirmed();
        return;
      }
      sentKey = null;
    }
    ctx.sfx(chosen.size > 0 ? 'select' : 'tap');
    ctx.vibrate(8);
  };

  const tapOption = (id: string): void => {
    const option = optionById(id);
    const view = views.get(id);
    if (!option || !view || part.locked || option.disabled) return;
    const max = maxOf();
    // Options that can no longer be picked drop out as soon as the player changes anything.
    const pickable = (ids: Iterable<string>): Set<string> => new Set([...ids].filter((x) => optionById(x)?.disabled !== true));
    if (chosen.has(id)) {
      if (auto() && max === 1 && minOf() > 0) {
        // Tap-to-choose: the same option again is the same choice. Sent once
        // already, a second tap (or a double tap) only nods; if it never went
        // out, it goes now.
        if (!settled()) changed(true);
        flash(view.el, 'is-pop', 260);
        render();
        return;
      }
      chosen.delete(id);
      chosen = pickable(chosen);
      changed(false);
      render();
      return;
    }
    if (max === 1) chosen = new Set([id]);
    else {
      const next = pickable(chosen);
      if (next.size >= max) {
        // Full: say no, rather than drop an earlier pick behind the player's back.
        flash(view.el, 'is-nope', 320);
        ctx.sfx('error');
        ctx.vibrate(30);
        return;
      }
      next.add(id);
      chosen = next;
    }
    changed(false);
    flash(view.el, 'is-pop', 260);
    render();
  };

  const confirm = (): void => {
    if (!part.submitLabel || submit.disabled) return;
    const ids = selection();
    if (part.locked || !sendable(ids)) return;
    if (!ctx.emit({ n: 'choose', ids })) {
      // The link is down: the button stays up, to press again.
      ctx.sfx('error');
      ctx.vibrate(30);
      return;
    }
    sentKey = keyOf(ids);
    confirmed();
    render();
  };

  const optionAt = (target: EventTarget | null): string | null => {
    const button = target instanceof Element ? target.closest<HTMLElement>('.ppk-choice__opt') : null;
    return button && list.contains(button) ? (button.dataset.id ?? null) : null;
  };

  const unpress = (): void => {
    for (const view of views.values()) view.el.classList.remove('is-pressed');
    submit.classList.remove('is-pressed');
  };

  const cancelPress = (): void => {
    press = null;
    unpress();
  };

  el.addEventListener('pointerdown', (event) => {
    if (press) return;
    const node = event.target instanceof Node ? event.target : null;
    let target: PressTarget;
    if (node && submit.contains(node)) {
      if (submit.disabled) return;
      target = { kind: 'submit' };
    } else {
      const id = optionAt(event.target);
      if (id !== null) target = { kind: 'option', id };
      else if (node && list.contains(node) && list.classList.contains('is-scroll')) target = { kind: 'list' };
      else return;
    }
    event.preventDefault();
    try {
      el.setPointerCapture?.(event.pointerId);
    } catch {
      // The pointer may already be gone.
    }
    const at = ctx.point(event);
    press = { pointerId: event.pointerId, target, x: at.x, y: at.y, scrollTop: list.scrollTop, state: 'press' };
    if (target.kind === 'submit') submit.classList.add('is-pressed');
    else if (target.kind === 'option' && !part.locked && optionById(target.id)?.disabled !== true) {
      views.get(target.id)?.el.classList.add('is-pressed');
    }
  });

  el.addEventListener('pointermove', (event) => {
    if (!press || event.pointerId !== press.pointerId || press.state === 'dead') return;
    const at = ctx.point(event);
    const dy = at.y - press.y;
    if (press.state === 'press' && Math.hypot(at.x - press.x, dy) > SLOP) {
      // Not a tap: a long list scrolls under the finger; anything else lets go.
      press.state = press.target.kind !== 'submit' && list.classList.contains('is-scroll') ? 'drag' : 'dead';
      unpress();
    }
    if (press.state === 'drag') list.scrollTop = press.scrollTop - dy;
  });

  el.addEventListener('pointerup', (event) => {
    if (!press || event.pointerId !== press.pointerId) return;
    const done = press;
    cancelPress();
    if (done.state !== 'press') return;
    if (done.target.kind === 'submit') confirm();
    else if (done.target.kind === 'option') tapOption(done.target.id);
  });
  const onCancel = (event: PointerEvent): void => {
    if (press && event.pointerId === press.pointerId) cancelPress();
  };
  el.addEventListener('pointercancel', onCancel);
  el.addEventListener('lostpointercapture', onCancel);
  // Touch and mouse work through the pointer events above. A click with no
  // pointer behind it (detail 0) comes from the keyboard: Enter or Space.
  el.addEventListener('click', (event) => {
    event.preventDefault();
    if (event.detail !== 0) return;
    if (event.target instanceof Node && submit.contains(event.target)) confirm();
    else {
      const id = optionAt(event.target);
      if (id !== null) tapOption(id);
    }
  });

  list.addEventListener('scroll', () => list.classList.toggle('is-scrolled', list.scrollTop > 2), { passive: true });

  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => fit());
    observer.observe(list);
  }

  adopt();
  render();

  return {
    el,
    update(next) {
      // A whole screen comes as a new object; a patch changes the same one.
      const screen = next !== part;
      part = next;
      const locked = part.locked === true;
      if (wasLocked && !locked) {
        // Opened again after the choice was made: a new question, from what the
        // game shows, and nothing in it sent yet.
        selectedKey = STALE;
        sentKey = null;
      } else if (screen && !locked) {
        // The screen again (at GO, or the host's link back): an answer the game
        // did not lock may never have reached it, so it reopens, kept, to send again.
        sentKey = null;
      }
      wasLocked = locked;
      adopt();
      if (locked) cancelPress();
      render();
    },
    release: cancelPress,
    resize: fit,
    roomChanged: render,
    destroy() {
      observer?.disconnect();
      observer = null;
      fonts?.removeEventListener?.('loadingdone', fontsLoaded);
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      press = null;
    },
  };
};

/** Registers this part. Called once by the kit's index. */
export function registerChoice(): void {
  registerPart('choice', choiceList);
}

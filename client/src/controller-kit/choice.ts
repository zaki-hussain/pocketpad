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
// nothing sent yet, so the same answer as last time goes out again.
// An answer shows as sent only if emit() says it went out, and never with a
// disabled option in it (the host drops those).
//
// Fitting: the options are laid out from the space the part is given, so twelve
// players fit a 360 x 640 phone without scrolling: list rows flow into two or
// three columns, and a grid takes the column count that gives the biggest cells.
// Only when even the smallest comfortable row does not fit does the list scroll,
// inside itself and by drag, since the page blocks the browser's own touch
// scrolling (lockPhone).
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
} as const;

export interface ChoiceFit {
  cols: number;
  /** Cell size in stage pixels. */
  cellW: number;
  cellH: number;
  /** Even the smallest cells do not fit: the list scrolls inside itself. */
  scroll: boolean;
}

/**
 * How `count` options share a `width` x `height` box (stage pixels) at a font
 * size of `em` pixels. `faces`: some options show an avatar or an icon, so
 * list columns want more width. Null while the box has no size.
 */
export function fitChoices(
  count: number,
  width: number,
  height: number,
  em: number,
  layout: 'list' | 'grid',
  faces = true,
): ChoiceFit | null {
  if (!(width > 0 && height > 0 && em > 0) || count < 1) return null;
  const F = CHOICE_FIT;
  if (layout === 'list') {
    // Rows a thumb can hit, then whichever split keeps both the rows and the
    // columns nearest their happy size. A tie goes to fewer columns.
    const gap = F.listGap * em;
    const minRow = F.listMinRow * em;
    const goodCol = (faces ? F.listGoodCol : F.listGoodColText) * em;
    let best: ChoiceFit | null = null;
    let bestScore = -1;
    let fallback: ChoiceFit = { cols: 1, cellW: width, cellH: minRow, scroll: true };
    for (let cols = 1; cols <= count; cols++) {
      const colW = (width - (cols - 1) * gap) / cols;
      if (cols > 1 && colW < F.listMinCol * em) break;
      const rows = Math.ceil(count / cols);
      const rowH = (height - (rows - 1) * gap) / rows;
      // The most columns the width allows scrolls the least.
      fallback = { cols, cellW: colW, cellH: minRow, scroll: true };
      if (rowH < minRow) continue;
      const score = Math.min(1, rowH / (F.listGoodRow * em), colW / goodCol);
      if (score > bestScore) {
        bestScore = score;
        const cap = (cols > 1 ? F.listMaxRowSplit : F.listMaxRow) * em;
        best = { cols, cellW: colW, cellH: Math.min(rowH, cap), scroll: false };
      }
    }
    return best ?? fallback;
  }

  const gap = F.gridGap * em;
  let best = { cols: 1, colW: 0, rowH: 0, side: -1 };
  for (let cols = 1; cols <= count; cols++) {
    const colW = (width - (cols - 1) * gap) / cols;
    const rows = Math.ceil(count / cols);
    const rowH = (height - (rows - 1) * gap) / rows;
    const side = Math.min(colW, rowH);
    if (side > best.side) best = { cols, colW, rowH, side };
  }
  const min = F.gridMinCell * em;
  const max = F.gridMaxCell * em;
  if (best.side >= min) {
    return {
      cols: best.cols,
      cellW: Math.min(best.colW, max * 1.6),
      // No taller than a little over square, so a few options do not become towers.
      cellH: Math.min(best.rowH, best.colW * 1.15, max),
      scroll: false,
    };
  }
  const cols = Math.max(1, Math.floor((width + gap) / (min + gap)));
  return { cols, cellW: (width - (cols - 1) * gap) / cols, cellH: min, scroll: true };
}

/** Face (avatar or icon) and label sizes for a fit, in pixels. */
export function faceAndText(fit: ChoiceFit, em: number, layout: 'list' | 'grid', faces: boolean): { face: number; text: number } {
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  if (layout === 'list') {
    // In a narrow column the face gives the name some room, and the name
    // shrinks a little so about eight letters fit beside it.
    const face = clamp(Math.min(fit.cellH - 1.0 * em, fit.cols > 1 ? fit.cellW * 0.32 : Infinity), 1.6 * em, 3.8 * em);
    const room = fit.cellW - (faces ? face + 1.7 * em : 1.9 * em);
    return { face, text: clamp(Math.min(fit.cellH * 0.3, room / 4.8), 1.0 * em, 1.6 * em) };
  }
  const text = faces
    ? clamp(Math.min(fit.cellW / 6.6, fit.cellH / 4.6), 0.95 * em, 1.5 * em)
    : clamp(Math.min(fit.cellW / 6.4, fit.cellH / 3.2), 1.05 * em, 2 * em);
  // The face takes what the name and the padding leave.
  const face = clamp(Math.min(fit.cellW * 0.62, fit.cellH - text * 1.3 - 1.25 * em), 1.6 * em, 7 * em);
  return { face, text };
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
      const key = player ? `p:${JSON.stringify(player.avatar)}:${expression}` : 'p:gone';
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
    el.dataset.layout = layout();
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

  /** Lays the options out for the space they have. Needs the page's layout; harmless without one. */
  const fit = (): void => {
    if (!list.isConnected) return;
    const box = ctx.boxOf(list);
    const em = fontSize();
    const lay = layout();
    const faces = el.dataset.faces === 'true';
    const result = fitChoices(part.options.length, box.width, box.height - CHOICE_FIT.lip * em, em, lay, faces);
    const sizes = result ? faceAndText(result, em, lay, faces) : null;
    const key = result && sizes ? [lay, result.cols, result.cellW, result.cellH, result.scroll, sizes.face, sizes.text].join(',') : '';
    if (key === fitKey) return;
    fitKey = key;
    const vars: Array<[string, number | undefined]> = [
      ['--ppk-cell-w', result?.cellW],
      ['--ppk-cell-h', result?.cellH],
      ['--ppk-face', sizes?.face],
      ['--ppk-text', sizes?.text],
    ];
    for (const [name, px] of vars) {
      if (px === undefined) list.style.removeProperty(name);
      // Rounded down, so a row of grid cells never comes out a hair too wide and wraps.
      else list.style.setProperty(name, `${(Math.floor(px * 10) / 10).toFixed(1)}px`);
    }
    if (result) list.style.setProperty('--ppk-cols', String(result.cols));
    else list.style.removeProperty('--ppk-cols');
    // Rows split into columns are narrow: others' picks move onto the corner.
    list.classList.toggle('is-narrow', lay === 'list' && (result?.cols ?? 1) > 1);
    const wasScrolling = list.classList.contains('is-scroll');
    const scroll = result?.scroll === true;
    list.classList.toggle('is-scroll', scroll);
    if (!scroll) list.scrollTop = 0;
    else if (!wasScrolling) {
      // A long list: bring the selection into view.
      const first = selection()[0];
      const view = first === undefined ? undefined : views.get(first);
      if (view) list.scrollTop = Math.max(0, view.el.offsetTop - list.clientHeight / 2 + view.el.offsetHeight / 2);
    }
  };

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
      part = next;
      const locked = part.locked === true;
      // Opened again after the choice was made: a new question, from what the
      // game shows, and nothing in it sent yet.
      if (wasLocked && !locked) {
        selectedKey = STALE;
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

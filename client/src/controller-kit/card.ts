// Private card (PLAN 4.1, `PrivateCardPart` in shared/controller.ts): something
// only this player should see, such as a Mafia role or the artist's word.
//
// `reveal: 'hold'` keeps it under a cover until pressed and held; letting go,
// a cancelled touch, or the page going away covers it again. A covered card
// gives nothing away: it has the same size and look whatever the secret, and
// the secret is not in the DOM at all (no text, avatars, tone or icon) until
// a finger is down.
//
// Emits nothing. Silent, so it can be used at night.
//
// Colour rule: the card is neutral. Its tone comes from the tone tokens, and
// only the players shown on it (their avatars and name chips) carry colour.

import './card.css';

import type { PrivateCardPart } from '../../../shared/controller.ts';
import type { PlayerId, PlayerPublic } from '../../../shared/protocol.ts';
import { avatarSvg } from '../avatar/index.ts';
import { icon, setPlayerColor } from '../design/index.ts';
import { h, playerChip } from '../ui/index.ts';
import { drawingCanvas, registerPart } from './runtime.ts';
import type { PartFactory } from './runtime.ts';

/** Captures a pointer so its lift arrives here even off the card; harmless where unsupported. */
function capture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // The pointer may already be gone.
  }
}

/**
 * How big the big line can be: by its longest word, so a short word fills the
 * card and a long one still fits on a line.
 */
export function textSize(text: string): 'xl' | 'l' | 'm' | 's' {
  const words = text.trim().split(/\s+/);
  const longest = Math.max(0, ...words.map((w) => [...w].length));
  const span = Math.max(longest, [...text.trim()].length / 2);
  if (span <= 7) return 'xl';
  if (span <= 10) return 'l';
  if (span <= 14) return 'm';
  return 's';
}

/** The card's contents: built only while it is shown. */
function face(part: PrivateCardPart, room: PlayerPublic[]): HTMLElement {
  const words = h('div', { class: 'ppk-card__words' });
  if (part.title) words.append(h('div', { class: 'ppk-card__title' }, part.title));
  if (part.text) words.append(h('div', { class: 'ppk-card__text', 'data-size': textSize(part.text) }, part.text));

  const people = (part.players ?? [])
    .map((id: PlayerId) => room.find((p) => p.id === id))
    .filter((p): p is PlayerPublic => p !== undefined);
  if (people.length > 0) {
    // A few people get name chips; a crowd gets faces only, so eleven long names
    // never spill off a small phone, upright or sideways.
    const faces = people.length > CARD_NAMES_MAX;
    const row = h('div', { class: `ppk-card__players${faces ? ' is-faces' : ''}` });
    for (const p of people) {
      const expression = p.connected ? 'idle' : 'asleep';
      if (faces) {
        const face = h('span', { class: 'ppk-card__person', 'data-player': p.id, role: 'img', 'aria-label': p.name }, avatarSvg(p.avatar, { size: '100%', expression }));
        setPlayerColor(face, p.avatar.color);
        row.append(face);
      } else row.append(playerChip({ name: p.name, avatar: p.avatar, size: 's', state: p.connected ? 'idle' : 'asleep' }).el);
    }
    words.append(row);
  }

  let art: HTMLElement | null = null;
  if (part.drawing) {
    const aspect = part.drawing.aspect > 0 ? part.drawing.aspect : 1;
    art = h('div', { class: 'ppk-card__art' }, drawingCanvas(part.drawing));
    art.style.setProperty('--ar', String(aspect));
  }

  const el = h(
    'div',
    { class: 'ppk-card__face', 'data-tone': part.tone ?? 'neutral' },
    part.icon ? h('span', { class: 'ppk-card__badge' }, icon(part.icon)) : null,
    words.childElementCount > 0 ? words : null,
    art,
  );
  el.classList.toggle('has-art', art !== null);
  return el;
}

/** Players on a card shown with their names; more than this are shown as faces only. */
export const CARD_NAMES_MAX = 4;

/** The same for every covered card: an eye that peeks, and a pulse that asks for a press. */
function cover(): HTMLElement {
  return h(
    'div',
    { class: 'ppk-card__cover' },
    h('span', { class: 'ppk-card__eye' }, icon('eye-closed'), icon('eye')),
  );
}

export const privateCard: PartFactory<PrivateCardPart> = (initial, ctx) => {
  let part = initial;
  const el = h('div', { class: 'ppk-card' });
  /** Fingers holding a `hold` card open. */
  const fingers = new Set<number>();
  let shown: HTMLElement | null = null;
  let covered: HTMLElement | null = null;

  const holds = (): boolean => part.reveal === 'hold';

  const render = (): void => {
    const hold = holds();
    const open = !hold || fingers.size > 0;
    el.dataset.reveal = hold ? 'hold' : 'always';
    el.classList.toggle('is-held', hold && fingers.size > 0);
    // A covered card is a control with one name whatever it hides; an open one reads as its words.
    if (hold && !open) {
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', 'Hold to see');
    } else {
      el.removeAttribute('role');
      el.removeAttribute('aria-label');
    }
    if (open) {
      const opening = covered !== null;
      covered?.remove();
      covered = null;
      const next = face(part, ctx.players());
      // Only the moment the cover comes off is animated, not a later patch while held.
      next.classList.toggle('is-in', opening);
      if (shown) shown.replaceWith(next);
      else el.append(next);
      shown = next;
    } else {
      // Gone from the page, not just hidden: nothing to find in the DOM.
      shown?.remove();
      shown = null;
      if (!covered) {
        covered = cover();
        el.append(covered);
      }
    }
  };

  const letGo = (): void => {
    if (fingers.size === 0) return;
    fingers.clear();
    render();
  };

  el.addEventListener('pointerdown', (event) => {
    if (!holds()) return;
    event.preventDefault();
    if (fingers.has(event.pointerId)) return;
    capture(el, event.pointerId);
    fingers.add(event.pointerId);
    if (fingers.size === 1) {
      ctx.vibrate(8);
      render();
    }
  });
  const onLift = (event: PointerEvent): void => {
    if (!fingers.delete(event.pointerId)) return;
    if (fingers.size === 0) render();
  };
  el.addEventListener('pointerup', onLift);
  el.addEventListener('pointercancel', onLift);
  el.addEventListener('lostpointercapture', onLift);
  // A long press must not open a menu or a magnifier over the secret.
  el.addEventListener('contextmenu', (event) => event.preventDefault());

  render();
  return {
    el,
    update(next) {
      const wasHold = holds();
      part = next;
      // Fingers only count on a card that is held to read.
      if (!holds() || !wasHold) fingers.clear();
      render();
    },
    release: letGo,
    roomChanged() {
      if (shown && part.players && part.players.length > 0) render();
    },
    destroy() {
      fingers.clear();
    },
  };
};

/** Registers this part. Called once by the kit's index. */
export function registerCard(): void {
  registerPart('card', privateCard);
}

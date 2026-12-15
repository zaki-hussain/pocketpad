// @vitest-environment happy-dom
// The private card part (PLAN 4.1): every prop, the hold-to-reveal behaviour,
// and that a covered card keeps its secret out of the DOM.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ControllerScreen, Drawing, PartEvent, PartId, PrivateCardPart } from '../../shared/controller.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime, isPartRegistered } from '../../client/src/controller-kit/index.ts';
import type { Box, ControllerClient, ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import { CARD_NAMES_MAX, textSize } from '../../client/src/controller-kit/card.ts';
import { Store } from '../../client/src/net/clients.ts';

// ---------------------------------------------------------------------------
// A fake client and page, as in kit.test.ts
// ---------------------------------------------------------------------------

function player(id: string, name: string, connected = true): PlayerPublic {
  return {
    id,
    name,
    avatar: randomAvatar('sky', () => 0.3),
    connected,
    session: 1,
    score: 7,
    wins: 0,
    joinOrder: 0,
    ready: false,
    spectating: false,
  };
}

function snapshot(players: PlayerPublic[] = ROOM): RoomSnapshot {
  return {
    code: '123456',
    phase: 'playing',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players,
    now: 0,
  } as RoomSnapshot;
}

const ROOM = [player('p0', 'Sam'), player('p1', 'Priya'), player('p2', 'Jo'), player('p3', 'Mateo')];

interface Harness {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  host(payload: HostToPhone): void;
  events: Array<[PartId, PartEvent, number]>;
  room: Store<RoomSnapshot | null>;
  sounds: string[];
  buzzes: Array<number | number[]>;
  area: Box;
}

function harness(area: Box = { x: 0, y: 0, width: 390, height: 844 }): Harness {
  const listeners = new Set<(payload: HostToPhone) => void>();
  const room = new Store<RoomSnapshot | null>(snapshot());
  const out: Harness = {
    runtime: undefined as unknown as ControllerRuntime,
    mount: document.createElement('div'),
    host: (payload) => {
      const copy = JSON.parse(JSON.stringify(payload)) as HostToPhone;
      for (const listener of [...listeners]) listener(copy);
    },
    events: [],
    room,
    sounds: [],
    buzzes: [],
    area,
  };
  const client: ControllerClient = {
    onHostMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sendEvent(partId, event, rev) {
      out.events.push([partId, event, rev]);
      return true;
    },
    inputs: { set() {}, release() {}, releaseAll() {}, resync() {} },
    serverNow: () => 1_000_000,
    me: () => room.get()?.players[0] ?? null,
    room,
  };
  document.body.append(out.mount);
  out.runtime = createControllerRuntime({
    mount: out.mount,
    client,
    audio: { sfx: (name) => out.sounds.push(name) },
    measure: () => out.area,
    boxOf: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    vibrate: (pattern) => void out.buzzes.push(pattern),
  });
  return out;
}

function pointer(el: Element, type: string, id: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: id, clientX: 10, clientY: 10 });
  el.dispatchEvent(event);
}

const q = (h: Harness, selector: string): HTMLElement => {
  const el = h.mount.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
};
const has = (h: Harness, selector: string): boolean => h.mount.querySelector(selector) !== null;

const DOODLE: Drawing = {
  v: 1,
  aspect: 1.5,
  bg: '#ffffff',
  strokes: [{ c: '#2b2140', w: 20, p: [100, 100, 900, 500] }],
};

/** Mafia's role card, as the Mafia game will send it. */
const ROLE: PrivateCardPart = {
  type: 'card',
  id: 'role',
  title: 'You are',
  text: 'Mafia',
  icon: 'skull',
  tone: 'bad',
  players: ['p1', 'p2'],
  reveal: 'hold',
};

function form(card: Omit<PrivateCardPart, 'type' | 'id'> & { id?: string }, extra: Partial<ControllerScreen> = {}): ControllerScreen {
  return {
    template: 'form',
    prompt: { text: 'Your role', icon: 'moon' },
    content: { type: 'card', id: 'role', ...card },
    action: { type: 'button', id: 'ok', label: 'Got it', icon: 'check' },
    ...extra,
  } as ControllerScreen;
}

/** Everything a covered card must not give away, anywhere in the phone's DOM. */
function expectNoSecret(h: Harness, secrets: string[] = ['Mafia', 'You are', 'Priya', 'Jo']): void {
  const card = q(h, '.ppk-card');
  for (const secret of secrets) expect(card.textContent).not.toContain(secret);
  expect(card.querySelector('.ppk-card__face')).toBeNull();
  expect(card.querySelector('.pp-avatar, .pp-chip, canvas, .ppk-card__badge')).toBeNull();
  expect(card.querySelector('[data-tone]')).toBeNull();
  expect(card.hasAttribute('data-tone')).toBe(false);
  // Only the cover's own eye icons are drawn.
  const icons = [...card.querySelectorAll('[data-icon]')].map((el) => el.getAttribute('data-icon'));
  expect(icons).toEqual(['eye-closed', 'eye']);
  expect(q(h, '.ppk-card__cover')).toBeTruthy();
  expect(card.classList.contains('is-held')).toBe(false);
}

function expectShown(h: Harness, text: string): void {
  expect(has(h, '.ppk-card__cover')).toBe(false);
  expect(q(h, '.ppk-card__text').textContent).toBe(text);
}

let open: Harness[] = [];
function start(area?: Box): Harness {
  const h = harness(area);
  open.push(h);
  return h;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
});

afterEach(() => {
  for (const h of open) {
    h.runtime.dispose();
    h.mount.remove();
  }
  open = [];
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

describe('private card: what it shows', () => {
  it('is a registered part, drawn in the middle of a form', () => {
    expect(isPartRegistered('card')).toBe(true);
    const h = start();
    h.host(['s', form({ text: 'Mafia' }), 1]);
    expect(has(h, '.ppk-missing')).toBe(false);
    expect(q(h, '.ppk-form__content > .ppk-card').dataset.slot).toBe('content');
    // The form around it is all there and still works.
    expect(q(h, '.ppk-prompt').textContent).toBe('Your role');
    pointer(q(h, '.ppk-foot .ppk-btn'), 'pointerdown', 1);
    expect(h.events).toEqual([['ok', { n: 'down' }, 1]]);
  });

  it('shows the title, the big line, the icon and the tone, openly by default', () => {
    const h = start();
    h.host(['s', form({ title: 'You are', text: 'Mafia', icon: 'skull', tone: 'bad' }), 1]);
    const card = q(h, '.ppk-card');
    expect(card.dataset.reveal).toBe('always');
    expect(has(h, '.ppk-card__cover')).toBe(false);
    expect(q(h, '.ppk-card__title').textContent).toBe('You are');
    expect(q(h, '.ppk-card__text').textContent).toBe('Mafia');
    expect(q(h, '.ppk-card__text').dataset.size).toBe('xl');
    expect(q(h, '.ppk-card__badge [data-icon]').getAttribute('data-icon')).toBe('skull');
    expect(q(h, '.ppk-card__face').dataset.tone).toBe('bad');
  });

  it('draws nothing for props it was not given, and is neutral without a tone', () => {
    const h = start();
    h.host(['s', form({ text: 'Villager' }), 1]);
    expect(q(h, '.ppk-card__face').dataset.tone).toBe('neutral');
    expect(has(h, '.ppk-card__title')).toBe(false);
    expect(has(h, '.ppk-card__badge')).toBe(false);
    expect(has(h, '.ppk-card__players')).toBe(false);
    expect(has(h, '.ppk-card__art')).toBe(false);

    h.host(['s', form({ title: 'Wait' }), 2]);
    expect(has(h, '.ppk-card__text')).toBe(false);
    expect(q(h, '.ppk-card__title').textContent).toBe('Wait');
  });

  it('takes each tone from its token', () => {
    const h = start();
    for (const [i, tone] of (['neutral', 'good', 'bad', 'warn'] as const).entries()) {
      h.host(['s', form({ text: 'Role', tone }), i + 1]);
      expect(q(h, '.ppk-card__face').dataset.tone).toBe(tone);
    }
  });

  it('shows players as avatars with names, in the order given, skipping anyone not in the room', () => {
    const h = start();
    h.host(['s', form({ text: 'Mafia', players: ['p3', 'gone', 'p1'] }), 1]);
    const chips = [...h.mount.querySelectorAll('.ppk-card__players .pp-chip')];
    expect(chips.map((c) => c.querySelector('.pp-chip__name')?.textContent)).toEqual(['Mateo', 'Priya']);
    expect(chips.every((c) => c.querySelector('.pp-avatar') !== null)).toBe(true);
    // Each in their own colour (PLAN 7.2: a player's avatar and name chip).
    expect((chips[0] as HTMLElement).style.getPropertyValue('--player')).not.toBe('');
  });

  it('shows one player, or three', () => {
    const h = start();
    h.host(['s', form({ text: 'Mafia', players: ['p1'] }), 1]);
    expect(h.mount.querySelectorAll('.ppk-card__players .pp-chip')).toHaveLength(1);
    h.host(['s', form({ text: 'Mafia', players: ['p1', 'p2', 'p3'] }), 2]);
    expect(h.mount.querySelectorAll('.ppk-card__players .pp-chip')).toHaveLength(3);
  });

  it('shows a player who has dropped as asleep', () => {
    const h = start();
    h.room.set(snapshot([...ROOM.slice(0, 2), player('p2', 'Jo', false), ROOM[3]!]));
    h.host(['s', form({ text: 'Mafia', players: ['p1', 'p2'] }), 1]);
    const states = [...h.mount.querySelectorAll<HTMLElement>('.ppk-card__players .pp-chip')].map((c) => c.dataset.state);
    expect(states).toEqual(['idle', 'asleep']);
  });

  it('follows the room: a renamed player is renamed on the card', () => {
    const h = start();
    h.host(['s', form({ text: 'Mafia', players: ['p1'] }), 1]);
    const renamed = ROOM.map((p) => (p.id === 'p1' ? { ...p, name: 'Pri' } : p));
    h.room.set(snapshot(renamed));
    expect(q(h, '.ppk-card__players .pp-chip__name').textContent).toBe('Pri');
  });

  it('shows a drawing at its own shape', () => {
    const h = start();
    h.host(['s', form({ title: 'Your card', drawing: DOODLE }), 1]);
    const art = q(h, '.ppk-card__art');
    expect(art.querySelector('canvas.ppk-drawing')).not.toBeNull();
    expect(art.style.getPropertyValue('--ar')).toBe('1.5');
    expect(q(h, '.ppk-card__face').classList.contains('has-art')).toBe(true);
  });

  it('sizes the big line by its longest word', () => {
    expect(textSize('Mafia')).toBe('xl');
    expect(textSize('Villager')).toBe('l');
    expect(textSize('Pineapple')).toBe('l');
    expect(textSize('Hot air balloon')).toBe('l');
    expect(textSize('Hippopotamuses')).toBe('m');
    expect(textSize('Supercalifragilistic')).toBe('s');
    expect(textSize('A very long phrase indeed to draw')).toBe('s');
  });

  it('shows a crowd of players as faces only, each named for a screen reader', () => {
    const crowd = Array.from({ length: 11 }, (_, i) => player(`c${i}`, `Longername${i}`));
    const h = start();
    h.room.set(snapshot([...ROOM, ...crowd]));
    h.host(['s', form({ text: 'Crew', players: crowd.map((p) => p.id) }), 1]);
    expect(h.mount.querySelectorAll('.ppk-card__players .pp-chip')).toHaveLength(0);
    const faces = [...h.mount.querySelectorAll('.ppk-card__players.is-faces .ppk-card__person')];
    expect(faces).toHaveLength(11);
    expect(faces[0]!.getAttribute('aria-label')).toBe('Longername0');
    expect(faces[0]!.querySelector('.pp-avatar')).not.toBeNull();
    // Four or fewer keep their name chips.
    h.host(['s', form({ text: 'Crew', players: crowd.slice(0, CARD_NAMES_MAX).map((p) => p.id) }), 2]);
    expect(h.mount.querySelectorAll('.ppk-card__players .pp-chip')).toHaveLength(CARD_NAMES_MAX);
  });

  it('changes with a patch, and loses a prop patched to null', () => {
    const h = start();
    h.host(['s', form({ title: 'You are', text: 'Mafia', icon: 'skull', tone: 'bad', players: ['p1'] }), 1]);
    const card = q(h, '.ppk-card');
    h.host(['p', 'role', { text: 'Doctor', icon: 'shield', tone: 'good', players: null }, 1]);
    expect(q(h, '.ppk-card')).toBe(card);
    expect(q(h, '.ppk-card__text').textContent).toBe('Doctor');
    expect(q(h, '.ppk-card__badge [data-icon]').getAttribute('data-icon')).toBe('shield');
    expect(q(h, '.ppk-card__face').dataset.tone).toBe('good');
    expect(has(h, '.ppk-card__players')).toBe(false);
    h.host(['p', 'role', { tone: null, icon: null }, 1]);
    expect(q(h, '.ppk-card__face').dataset.tone).toBe('neutral');
    expect(has(h, '.ppk-card__badge')).toBe(false);
  });

  it('emits nothing, and makes no sound, whatever is done to it', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');
    pointer(card, 'pointerdown', 1);
    pointer(card, 'pointerup', 1);
    pointer(card, 'pointerdown', 2);
    pointer(card, 'pointercancel', 2);
    h.host(['s', form({ text: 'Open' }), 2]);
    pointer(q(h, '.ppk-card'), 'pointerdown', 3);
    pointer(q(h, '.ppk-card'), 'pointerup', 3);
    expect(h.events).toEqual([]);
    expect(h.sounds).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Hold to reveal
// ---------------------------------------------------------------------------

describe('private card: hold to reveal', () => {
  it('starts covered, with no secret anywhere in the DOM', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    expect(q(h, '.ppk-card').dataset.reveal).toBe('hold');
    expectNoSecret(h);
    expect(h.mount.innerHTML).not.toContain('Mafia');
    expect(h.mount.innerHTML).not.toContain('skull');
  });

  it('has one name and a role while covered, whatever it hides, and reads as its words when open', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');
    expect(card.getAttribute('role')).toBe('button');
    expect(card.getAttribute('aria-label')).toBe('Hold to see');
    pointer(card, 'pointerdown', 1);
    expect(card.hasAttribute('role')).toBe(false);
    expect(card.hasAttribute('aria-label')).toBe(false);
    pointer(card, 'pointerup', 1);
    expect(card.getAttribute('aria-label')).toBe('Hold to see');
    // A card that is always open is just its words.
    h.host(['s', form({ text: 'Open' }), 2]);
    expect(q(h, '.ppk-card').hasAttribute('role')).toBe(false);
  });

  it('looks exactly the same whatever the secret', () => {
    const covered = (card: Omit<PrivateCardPart, 'type' | 'id'>): string => {
      const h = start();
      h.host(['s', form(card), 1]);
      return q(h, '.ppk-card').outerHTML;
    };
    const mafia = covered(ROLE);
    expect(covered({ title: 'You are', text: 'Villager', icon: 'sun', reveal: 'hold' })).toBe(mafia);
    expect(covered({ title: 'You are', text: 'Doctor', icon: 'shield', tone: 'good', reveal: 'hold' })).toBe(mafia);
    expect(covered({ title: 'Your word', text: 'Hot air balloon', drawing: DOODLE, reveal: 'hold' })).toBe(mafia);
    expect(covered({ reveal: 'hold' })).toBe(mafia);
  });

  it('shows the secret while pressed, and covers it again on release', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');
    pointer(card, 'pointerdown', 1);
    expect(card.classList.contains('is-held')).toBe(true);
    expectShown(h, 'Mafia');
    expect(q(h, '.ppk-card__title').textContent).toBe('You are');
    expect(q(h, '.ppk-card__face').dataset.tone).toBe('bad');
    expect(h.mount.querySelectorAll('.ppk-card__players .pp-chip')).toHaveLength(2);
    // A tiny tick, and nothing anyone else could hear from the speaker.
    expect(h.buzzes).toEqual([8]);
    expect(h.sounds).toEqual([]);

    vi.advanceTimersByTime(1500);
    pointer(card, 'pointerup', 1);
    expectNoSecret(h);
    // And again.
    pointer(card, 'pointerdown', 4);
    expectShown(h, 'Mafia');
    pointer(card, 'pointerup', 4);
    expectNoSecret(h);
  });

  it('covers again when the touch is cancelled or the capture is lost', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');
    pointer(card, 'pointerdown', 1);
    pointer(card, 'pointercancel', 1);
    expectNoSecret(h);
    pointer(card, 'pointerdown', 2);
    pointer(card, 'lostpointercapture', 2);
    expectNoSecret(h);
  });

  it('stays open while any finger is down, and ignores a lift it never saw', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');
    pointer(card, 'pointerdown', 1);
    pointer(card, 'pointerdown', 2);
    pointer(card, 'pointerup', 9);
    expectShown(h, 'Mafia');
    pointer(card, 'pointerup', 1);
    expectShown(h, 'Mafia');
    pointer(card, 'pointerup', 2);
    expectNoSecret(h);
    // One tick for the reveal, not one per finger.
    expect(h.buzzes).toEqual([8]);
  });

  it('covers again when the page is hidden, left or loses focus', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');

    pointer(card, 'pointerdown', 1);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
    expectNoSecret(h);
    // The lift that follows changes nothing.
    pointer(card, 'pointerup', 1);
    expectNoSecret(h);

    pointer(card, 'pointerdown', 2);
    window.dispatchEvent(new Event('pagehide'));
    expectNoSecret(h);

    pointer(card, 'pointerdown', 3);
    window.dispatchEvent(new Event('blur'));
    expectNoSecret(h);
  });

  it('covers again when the phone turns', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    pointer(q(h, '.ppk-card'), 'pointerdown', 1);
    expectShown(h, 'Mafia');
    h.area = { x: 0, y: 0, width: 844, height: 390 };
    h.runtime.relayout();
    expectNoSecret(h);
  });

  it('keeps a long press from opening a menu', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const menu = new Event('contextmenu', { bubbles: true, cancelable: true });
    q(h, '.ppk-card').dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
  });

  it('ignores presses on a card shown openly', () => {
    const h = start();
    h.host(['s', form({ ...ROLE, reveal: 'always' }), 1]);
    const card = q(h, '.ppk-card');
    pointer(card, 'pointerdown', 1);
    expect(card.classList.contains('is-held')).toBe(false);
    expect(h.buzzes).toEqual([]);
    pointer(card, 'pointerup', 1);
    expectShown(h, 'Mafia');
  });

  it('takes a patch while covered without showing it, and shows the new secret when pressed', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    h.host(['p', 'role', { text: 'Doctor', icon: 'shield', tone: 'good', players: null }, 1]);
    expectNoSecret(h, ['Doctor', 'Mafia']);
    pointer(q(h, '.ppk-card'), 'pointerdown', 1);
    expectShown(h, 'Doctor');
    expect(q(h, '.ppk-card__face').dataset.tone).toBe('good');
  });

  it('updates in place while held, and covers on the lift', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');
    pointer(card, 'pointerdown', 1);
    // The cover coming off is animated; a change while held is not.
    expect(q(h, '.ppk-card__face').classList.contains('is-in')).toBe(true);
    h.host(['p', 'role', { text: 'Detective' }, 1]);
    expectShown(h, 'Detective');
    expect(q(h, '.ppk-card__face').classList.contains('is-in')).toBe(false);
    pointer(card, 'pointerup', 1);
    expectNoSecret(h, ['Detective']);
  });

  it('switches between hold and always by patch', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    h.host(['p', 'role', { reveal: 'always' }, 1]);
    expectShown(h, 'Mafia');
    expect(q(h, '.ppk-card').dataset.reveal).toBe('always');
    // A finger already down on an open card does not hold a later cover open.
    pointer(q(h, '.ppk-card'), 'pointerdown', 1);
    h.host(['p', 'role', { reveal: 'hold' }, 1]);
    expectNoSecret(h);
    pointer(q(h, '.ppk-card'), 'pointerup', 1);
    expectNoSecret(h);
    // Removing `reveal` means the default: shown.
    h.host(['p', 'role', { reveal: null }, 1]);
    expectShown(h, 'Mafia');
  });

  it('shows nothing new when the room changes while covered', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    h.room.set(snapshot(ROOM.map((p) => ({ ...p, score: p.score + 1 }))));
    expectNoSecret(h);
  });
});

// ---------------------------------------------------------------------------
// Reconnecting
// ---------------------------------------------------------------------------

describe('private card: after a reconnect', () => {
  it('shows the same card when the same screen comes again, at the same or a new revision', () => {
    const h = start();
    const screen = form(ROLE);
    h.host(['s', screen, 1]);
    const card = q(h, '.ppk-card');
    h.host(['s', screen, 1]);
    expect(q(h, '.ppk-card')).toBe(card);
    expectNoSecret(h);
    h.host(['s', screen, 2]);
    expect(q(h, '.ppk-card')).toBe(card);
    expect(h.runtime.rev).toBe(2);
    expectNoSecret(h);
    pointer(card, 'pointerdown', 1);
    expectShown(h, 'Mafia');
    pointer(card, 'pointerup', 1);

    // Shown openly: the text is back as it was.
    const openly = form({ ...ROLE, reveal: 'always' });
    h.host(['s', openly, 3]);
    expectShown(h, 'Mafia');
    h.host(['s', openly, 4]);
    expectShown(h, 'Mafia');
    expect(h.mount.querySelectorAll('.ppk-card__players .pp-chip')).toHaveLength(2);
  });

  it('keeps a card open for the finger still on it when the screen is sent again', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    const card = q(h, '.ppk-card');
    pointer(card, 'pointerdown', 1);
    h.host(['s', form(ROLE), 2]);
    expectShown(h, 'Mafia');
    pointer(card, 'pointerup', 1);
    expectNoSecret(h);
  });

  it('covers a card that comes back in a new layout', () => {
    const h = start();
    h.host(['s', form(ROLE), 1]);
    pointer(q(h, '.ppk-card'), 'pointerdown', 1);
    // No prompt: a different layout, so the card is built afresh.
    h.host(['s', form(ROLE, { prompt: undefined }), 2]);
    expectNoSecret(h);
  });

  it('a fresh page shows the same card from the same props, covered when held to read', () => {
    const first = start();
    first.host(['s', form(ROLE), 5]);
    pointer(q(first, '.ppk-card'), 'pointerdown', 1);
    first.runtime.dispose();

    const again = start();
    again.host(['s', form(ROLE), 6]);
    expectNoSecret(again);
    pointer(q(again, '.ppk-card'), 'pointerdown', 1);
    expectShown(again, 'Mafia');
    expect(again.mount.querySelectorAll('.ppk-card__players .pp-chip')).toHaveLength(2);

    const openly = start();
    openly.host(['s', form({ ...ROLE, reveal: 'always' }), 6]);
    expectShown(openly, 'Mafia');
  });
});

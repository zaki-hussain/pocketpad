// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ChoiceListPart, ControllerScreen, PartEvent, PartId, PartPatch } from '../../shared/controller.ts';
import type { ColorId } from '../../shared/palette.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { Box, ControllerClient, ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import { readFileSync } from 'node:fs';
import { CHOICE_FIT, faceAndText, fitChoices, labelSize } from '../../client/src/controller-kit/choice.ts';
import type { LabelMetrics } from '../../client/src/controller-kit/choice.ts';
import { Store } from '../../client/src/net/clients.ts';

// ---------------------------------------------------------------------------
// A fake client and page (the same shape as kit.test.ts)
// ---------------------------------------------------------------------------

const COLORS: ColorId[] = ['tangerine', 'teal', 'honey', 'cobalt', 'cherry', 'lime', 'clover', 'sky', 'grape', 'orchid', 'bubblegum', 'cocoa'];
const NAMES = ['Sam', 'Priya', 'Jo', 'Mateo', 'Aiko', 'Lena', 'Omar', 'Tunde', 'Freya', 'Kai', 'Noor', 'Bea'];

function player(i: number): PlayerPublic {
  return {
    id: `p${i}`,
    name: NAMES[i]!,
    avatar: randomAvatar(COLORS[i]!, () => 0.3),
    connected: true,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: i,
    ready: false,
    spectating: false,
  };
}

function snapshot(count = 4): RoomSnapshot {
  return {
    code: '123456',
    phase: 'playing',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: Array.from({ length: count }, (_, i) => player(i)),
    now: 0,
  } as RoomSnapshot;
}

interface Harness {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  host(payload: HostToPhone): void;
  events: Array<[PartId, PartEvent, number]>;
  room: Store<RoomSnapshot | null>;
  sounds: string[];
  boxes: Map<string, Box>;
  /** The link is down: events do not go out, and sendEvent says so. */
  down: boolean;
}

let open: Harness[] = [];

function start(options: { players?: number; room?: Store<RoomSnapshot | null>; area?: Box } = {}): Harness {
  const listeners = new Set<(payload: HostToPhone) => void>();
  const room = options.room ?? new Store<RoomSnapshot | null>(snapshot(options.players));
  const area = options.area ?? { x: 0, y: 0, width: 390, height: 844 };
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
    boxes: new Map(),
    down: false,
  };
  const client: ControllerClient = {
    onHostMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sendEvent(partId, event, rev) {
      if (out.down) return false;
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
    measure: () => area,
    // Elements have no layout in the test DOM: boxes on the glass are given by class name.
    boxOf: (el) => {
      for (const [cls, box] of out.boxes) if (el.classList.contains(cls)) return box;
      return { x: 0, y: 0, width: 0, height: 0 };
    },
    vibrate: () => {},
  });
  open.push(out);
  return out;
}

function pointer(el: Element, type: string, id: number, x = 0, y = 0): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: id, clientX: x, clientY: y });
  el.dispatchEvent(event);
}

const q = (h: Harness, selector: string): HTMLElement => {
  const el = h.mount.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
};
const opt = (h: Harness, id: string): HTMLElement => q(h, `.ppk-choice__opt[data-id="${id}"]`);
const submit = (h: Harness): HTMLButtonElement => q(h, '.ppk-choice__submit') as HTMLButtonElement;

/** A finger down and up on an element. */
function tap(el: Element, id = 1): void {
  pointer(el, 'pointerdown', id, 100, 100);
  pointer(el, 'pointerup', id, 100, 100);
}

/** What the part sent, without the part id and revision. */
const sent = (h: Harness): PartEvent[] => h.events.map(([, e]) => e);
const selectedIds = (h: Harness): string[] =>
  [...h.mount.querySelectorAll<HTMLElement>('.ppk-choice__opt.is-selected')].map((el) => el.dataset.id!);
const chosenIds = (h: Harness): string[] =>
  [...h.mount.querySelectorAll<HTMLElement>('.ppk-choice__opt.is-chosen')].map((el) => el.dataset.id!);

function form(content: Partial<ChoiceListPart> & { options: ChoiceListPart['options'] }, extra: Partial<ControllerScreen> = {}): ControllerScreen {
  return { template: 'form', prompt: { text: 'Vote' }, content: { type: 'choice', id: 'c', ...content }, ...extra } as ControllerScreen;
}

const WORDS = [
  { id: 'a', label: 'Apple' },
  { id: 'b', label: 'Bridge' },
  { id: 'c', label: 'Cactus' },
  { id: 'd', label: 'Dragon' },
];
const PEOPLE = [{ id: 'p1', playerId: 'p1' }, { id: 'p2', playerId: 'p2' }, { id: 'p3', playerId: 'p3' }];

const patch = (h: Harness, change: PartPatch, rev = 1): void => h.host(['p', 'c', change, rev]);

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
// Showing options
// ---------------------------------------------------------------------------

describe('choice list: options', () => {
  it('replaces the placeholder and shows text, icon and player options', () => {
    const h = start();
    h.host([
      's',
      form({
        options: [
          { id: 'w', label: 'Pancake' },
          { id: 'l', label: 'Left', icon: 'arrow-left' },
          { id: 'only', icon: 'star' },
          { id: 'p2', playerId: 'p2' },
          { id: 'named', playerId: 'p3', label: 'Chain 3' },
        ],
      }),
      1,
    ]);
    expect(h.mount.querySelector('.ppk-missing')).toBeNull();
    expect(opt(h, 'w').dataset.kind).toBe('text');
    expect(opt(h, 'w').textContent).toBe('Pancake');
    expect(opt(h, 'l').dataset.kind).toBe('icon');
    expect(opt(h, 'l').querySelector('.ppk-choice__face .pp-icon')).not.toBeNull();
    expect(opt(h, 'l').querySelector('.ppk-choice__label')!.textContent).toBe('Left');
    expect((opt(h, 'only').querySelector('.ppk-choice__label') as HTMLElement).hidden).toBe(true);
    // A player option is that player's avatar and name; a label wins over the name.
    expect(opt(h, 'p2').dataset.kind).toBe('player');
    expect(opt(h, 'p2').querySelector('.ppk-choice__face .pp-avatar')).not.toBeNull();
    expect(opt(h, 'p2').querySelector('.ppk-choice__label')!.textContent).toBe('Jo');
    expect(opt(h, 'named').querySelector('.ppk-choice__label')!.textContent).toBe('Chain 3');
    // Text only: no words of the part's own, and no confirm button unless asked.
    expect((q(h, '.ppk-choice__foot') as HTMLElement).hidden).toBe(true);
  });

  it('shows a person with an icon as their face with the icon as a badge', () => {
    const h = start();
    h.host(['s', form({ options: [{ id: 'p2', playerId: 'p2', icon: 'ghost' }, { id: 'p3', playerId: 'p3' }] }), 1]);
    expect(opt(h, 'p2').dataset.kind).toBe('player');
    expect(opt(h, 'p2').querySelector('.ppk-choice__face .pp-avatar')).not.toBeNull();
    expect(opt(h, 'p2').querySelector('.ppk-choice__face > .ppk-choice__badge[data-icon="ghost"] .pp-icon')).not.toBeNull();
    expect(opt(h, 'p2').querySelector('.ppk-choice__label')!.textContent).toBe('Jo');
    expect(opt(h, 'p3').querySelector('.ppk-choice__badge')).toBeNull();
    // A patch changes the badge, or takes it away, and keeps the face.
    const face = opt(h, 'p2').querySelector('.pp-avatar');
    patch(h, { options: [{ id: 'p2', playerId: 'p2', icon: 'crown' }, { id: 'p3', playerId: 'p3' }] });
    expect(opt(h, 'p2').querySelectorAll('.ppk-choice__badge')).toHaveLength(1);
    expect(opt(h, 'p2').querySelector('.ppk-choice__badge')?.getAttribute('data-icon')).toBe('crown');
    patch(h, { options: [{ id: 'p2', playerId: 'p2' }, { id: 'p3', playerId: 'p3' }] });
    expect(opt(h, 'p2').querySelector('.ppk-choice__badge')).toBeNull();
    expect(opt(h, 'p2').querySelector('.pp-avatar')).toBe(face);
  });

  it('keeps player options in step with the room: name, look, and asleep when the phone drops', () => {
    const h = start();
    h.host(['s', form({ options: PEOPLE }), 1]);
    const face = opt(h, 'p2').querySelector('.pp-avatar')!;
    const before = face.innerHTML;
    const room = h.room.get()!;
    const players = room.players.map((p) =>
      p.id === 'p2' ? { ...p, name: 'Joanna', avatar: { ...p.avatar, color: 'snow' as ColorId }, connected: false } : p,
    );
    h.room.set({ ...room, players });
    expect(opt(h, 'p2').querySelector('.ppk-choice__label')!.textContent).toBe('Joanna');
    // The same element, redrawn: a new colour and the sleeping face.
    expect(opt(h, 'p2').querySelector('.pp-avatar')).toBe(face);
    expect(face.innerHTML).not.toBe(before);
    // A player who has left keeps an empty face rather than breaking the list.
    h.room.set({ ...room, players: room.players.filter((p) => p.id !== 'p3') });
    expect(opt(h, 'p3').querySelector('.pp-avatar')).toBeNull();
  });

  it('lays out as a list by default, or as a grid', () => {
    const h = start();
    h.host(['s', form({ options: WORDS }), 1]);
    expect(q(h, '.ppk-choice').dataset.layout).toBe('list');
    patch(h, { layout: 'grid' });
    expect(q(h, '.ppk-choice').dataset.layout).toBe('grid');
  });

  it('greys out a disabled option and ignores it', () => {
    const h = start();
    h.host(['s', form({ options: [...WORDS.slice(0, 2), { id: 'x', label: 'Gone', disabled: true }] }), 1]);
    expect(opt(h, 'x').classList.contains('is-disabled')).toBe(true);
    expect((opt(h, 'x') as HTMLButtonElement).disabled).toBe(true);
    tap(opt(h, 'x'));
    expect(h.events).toEqual([]);
    expect(selectedIds(h)).toEqual([]);
  });

  it('drops a selection whose option goes away or becomes disabled', () => {
    const h = start();
    h.host(['s', form({ options: WORDS, max: 3, submitLabel: 'Done' }), 1]);
    tap(opt(h, 'a'));
    tap(opt(h, 'b'));
    tap(opt(h, 'c'));
    h.host(['s', form({ options: [WORDS[0]!, { ...WORDS[1]!, disabled: true }, WORDS[3]!], max: 3, submitLabel: 'Done' }), 2]);
    expect(selectedIds(h)).toEqual(['a']);
  });
});

// ---------------------------------------------------------------------------
// Picking and choosing
// ---------------------------------------------------------------------------

describe('choice list: picking', () => {
  it('with max 1 and no confirm, a tap chooses at once and shows it chosen', () => {
    const h = start();
    h.host(['s', form({ options: WORDS }), 3]);
    tap(opt(h, 'b'));
    expect(h.events).toEqual([['c', { n: 'choose', ids: ['b'] }, 3]]);
    expect(selectedIds(h)).toEqual(['b']);
    expect(chosenIds(h)).toEqual(['b']);
    expect(opt(h, 'b').getAttribute('aria-pressed')).toBe('true');
    expect(h.sounds).toContain('confirm');
    // Another tap chooses again; no `pick` without `live`.
    tap(opt(h, 'd'));
    expect(sent(h)).toEqual([
      { n: 'choose', ids: ['b'] },
      { n: 'choose', ids: ['d'] },
    ]);
    expect(selectedIds(h)).toEqual(['d']);
  });

  it('sends one choice for a double tap, and clears it on a second tap when min is 0', () => {
    const h = start();
    h.host(['s', form({ options: WORDS }), 1]);
    tap(opt(h, 'a'));
    tap(opt(h, 'a'));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['a'] }]);
    expect(h.sounds.filter((s) => s === 'confirm')).toHaveLength(1);
    expect(chosenIds(h)).toEqual(['a']);

    const g = start();
    g.host(['s', form({ options: WORDS, min: 0 }), 1]);
    tap(opt(g, 'a'));
    tap(opt(g, 'a'));
    expect(sent(g)).toEqual([
      { n: 'choose', ids: ['a'] },
      { n: 'choose', ids: [] },
    ]);
    expect(selectedIds(g)).toEqual([]);
  });

  it('shows a choice as sent only if it went out, and sends it on the next tap', () => {
    const h = start();
    h.host(['s', form({ options: WORDS }), 1]);
    h.down = true;
    tap(opt(h, 'a'));
    expect(h.events).toEqual([]);
    expect(selectedIds(h)).toEqual(['a']);
    expect(chosenIds(h)).toEqual([]);
    expect(h.sounds).not.toContain('confirm');
    h.down = false;
    tap(opt(h, 'a'));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['a'] }]);
    expect(chosenIds(h)).toEqual(['a']);

    // With a confirm button it stays up, to press again.
    const g = start();
    g.host(['s', form({ options: PEOPLE, submitLabel: 'Vote' }), 1]);
    tap(opt(g, 'p2'));
    g.down = true;
    tap(submit(g));
    expect(g.events).toEqual([]);
    expect(g.sounds).toContain('error');
    expect(submit(g).disabled).toBe(false);
    expect(submit(g).classList.contains('is-done')).toBe(false);
    expect(chosenIds(g)).toEqual([]);
    g.down = false;
    tap(submit(g));
    expect(sent(g)).toEqual([{ n: 'choose', ids: ['p2'] }]);
    expect(submit(g).classList.contains('is-done')).toBe(true);
  });

  it('never offers a selection with a disabled option in it, even one the game sent', () => {
    const options = [{ id: 'p1', playerId: 'p1' }, { id: 'p2', playerId: 'p2', disabled: true }, { id: 'p3', playerId: 'p3' }];
    const h = start();
    h.host(['s', form({ options, selected: ['p2'], submitLabel: 'Vote' }), 1]);
    expect(selectedIds(h)).toEqual(['p2']);
    expect(submit(h).disabled).toBe(true);
    tap(submit(h));
    expect(h.events).toEqual([]);
    tap(opt(h, 'p3'));
    expect(selectedIds(h)).toEqual(['p3']);
    expect(submit(h).disabled).toBe(false);

    // Several: the disabled one drops out as soon as the player adds another.
    const g = start();
    g.host(['s', form({ options, max: 2, selected: ['p1', 'p2'], submitLabel: 'Vote' }), 1]);
    expect(submit(g).disabled).toBe(true);
    tap(opt(g, 'p3'));
    expect(selectedIds(g)).toEqual(['p1', 'p3']);
    expect(submit(g).disabled).toBe(false);

    // Tap-to-choose: the game's pick is shown but not ticked as made.
    const t = start();
    t.host(['s', form({ options, selected: ['p2'] }), 1]);
    expect(selectedIds(t)).toEqual(['p2']);
    expect(chosenIds(t)).toEqual([]);
  });

  it('reports every change as `pick` when live, before any `choose`', () => {
    const h = start();
    h.host(['s', form({ options: WORDS, live: true }), 1]);
    tap(opt(h, 'c'));
    expect(sent(h)).toEqual([
      { n: 'pick', ids: ['c'] },
      { n: 'choose', ids: ['c'] },
    ]);

    const g = start();
    g.host(['s', form({ options: WORDS, live: true, max: 2, submitLabel: 'Done' }), 1]);
    tap(opt(g, 'c'));
    tap(opt(g, 'a'));
    tap(opt(g, 'c'));
    expect(sent(g)).toEqual([
      { n: 'pick', ids: ['c'] },
      { n: 'pick', ids: ['a', 'c'] },
      { n: 'pick', ids: ['a'] },
    ]);
  });

  it('selects up to max, refuses one more, and sends ids in option order', () => {
    const h = start();
    h.host(['s', form({ options: WORDS, min: 2, max: 3, submitLabel: 'Done' }), 1]);
    tap(opt(h, 'd'));
    tap(opt(h, 'b'));
    tap(opt(h, 'a'));
    tap(opt(h, 'c'));
    expect(selectedIds(h)).toEqual(['a', 'b', 'd']);
    expect(opt(h, 'c').classList.contains('is-nope')).toBe(true);
    expect(h.sounds).toContain('error');
    vi.advanceTimersByTime(400);
    expect(opt(h, 'c').classList.contains('is-nope')).toBe(false);
    // Untapping one makes room.
    tap(opt(h, 'b'));
    tap(opt(h, 'c'));
    expect(selectedIds(h)).toEqual(['a', 'c', 'd']);
    tap(submit(h));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['a', 'c', 'd'] }]);
  });

  it('enables the confirm button only with min..max selected, and rests it once sent', () => {
    const h = start();
    h.host(['s', form({ options: WORDS, min: 2, max: 2, submitLabel: 'Done' }), 1]);
    expect((q(h, '.ppk-choice__foot') as HTMLElement).hidden).toBe(false);
    expect(submit(h).textContent).toBe('Done');
    expect(submit(h).disabled).toBe(true);
    tap(opt(h, 'a'));
    expect(submit(h).disabled).toBe(true);
    tap(submit(h));
    expect(h.events).toEqual([]);
    tap(opt(h, 'b'));
    expect(submit(h).disabled).toBe(false);
    expect(chosenIds(h)).toEqual([]);
    tap(submit(h));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['a', 'b'] }]);
    // Sent: ticked, and the button rests until the selection changes.
    expect(chosenIds(h)).toEqual(['a', 'b']);
    expect(submit(h).classList.contains('is-done')).toBe(true);
    expect(submit(h).disabled).toBe(true);
    tap(opt(h, 'b'));
    tap(opt(h, 'c'));
    expect(chosenIds(h)).toEqual([]);
    expect(submit(h).disabled).toBe(false);
    tap(submit(h));
    expect(sent(h).at(-1)).toEqual({ n: 'choose', ids: ['a', 'c'] });
  });

  it('with max 1 and a confirm button, a tap only selects; a second tap clears it', () => {
    const h = start();
    h.host(['s', form({ options: PEOPLE, submitLabel: 'Vote' }), 1]);
    tap(opt(h, 'p1'));
    tap(opt(h, 'p2'));
    expect(h.events).toEqual([]);
    expect(selectedIds(h)).toEqual(['p2']);
    tap(opt(h, 'p2'));
    expect(selectedIds(h)).toEqual([]);
    expect(submit(h).disabled).toBe(true);
    tap(opt(h, 'p3'));
    tap(submit(h));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['p3'] }]);
  });

  it('with several and no confirm button, chooses each valid selection as it is made', () => {
    const h = start();
    h.host(['s', form({ options: WORDS, min: 2, max: 2 }), 1]);
    tap(opt(h, 'a'));
    expect(h.events).toEqual([]);
    tap(opt(h, 'c'));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['a', 'c'] }]);
    expect(chosenIds(h)).toEqual(['a', 'c']);
    tap(opt(h, 'a'));
    expect(sent(h)).toHaveLength(1);
    tap(opt(h, 'd'));
    expect(sent(h).at(-1)).toEqual({ n: 'choose', ids: ['c', 'd'] });
  });

  it('is not a tap when the finger moves, nor when the press is cancelled', () => {
    const h = start();
    h.host(['s', form({ options: WORDS }), 1]);
    pointer(opt(h, 'a'), 'pointerdown', 1, 100, 100);
    expect(opt(h, 'a').classList.contains('is-pressed')).toBe(true);
    pointer(opt(h, 'a'), 'pointermove', 1, 100, 140);
    expect(opt(h, 'a').classList.contains('is-pressed')).toBe(false);
    pointer(opt(h, 'a'), 'pointerup', 1, 100, 140);
    pointer(opt(h, 'b'), 'pointerdown', 2, 100, 100);
    pointer(opt(h, 'b'), 'pointercancel', 2, 100, 100);
    pointer(opt(h, 'b'), 'pointerup', 2, 100, 100);
    expect(h.events).toEqual([]);
    // A small wobble is still a tap; a second finger is ignored.
    pointer(opt(h, 'c'), 'pointerdown', 3, 100, 100);
    pointer(opt(h, 'd'), 'pointerdown', 4, 100, 100);
    pointer(opt(h, 'c'), 'pointermove', 3, 104, 103);
    pointer(opt(h, 'd'), 'pointerup', 4, 100, 100);
    pointer(opt(h, 'c'), 'pointerup', 3, 104, 103);
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['c'] }]);
  });

  it('answers the keyboard: Enter on an option or on the confirm button', () => {
    const h = start();
    h.host(['s', form({ options: WORDS, submitLabel: 'Done' }), 1]);
    const key = (el: Element): void => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    key(opt(h, 'b'));
    expect(selectedIds(h)).toEqual(['b']);
    key(submit(h));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['b'] }]);
    // The click that follows a real tap is not a second press.
    opt(h, 'c').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(selectedIds(h)).toEqual(['b']);
  });

  it('tags events with the revision on show, after the same screen is sent again', () => {
    const h = start();
    h.host(['s', form({ options: WORDS }), 1]);
    h.host(['s', form({ options: WORDS }), 2]);
    tap(opt(h, 'a'));
    expect(h.events).toEqual([['c', { n: 'choose', ids: ['a'] }, 2]]);
  });
});

// ---------------------------------------------------------------------------
// Locked, others' picks
// ---------------------------------------------------------------------------

describe('choice list: locked and peer picks', () => {
  it('when locked, shows the selection ticked and takes no input', () => {
    const h = start();
    h.host(['s', form({ options: PEOPLE, selected: ['p2'], submitLabel: 'Vote', locked: true, live: true }), 1]);
    expect(q(h, '.ppk-choice').classList.contains('is-locked')).toBe(true);
    expect(selectedIds(h)).toEqual(['p2']);
    expect(chosenIds(h)).toEqual(['p2']);
    expect(submit(h).disabled).toBe(true);
    expect(submit(h).classList.contains('is-done')).toBe(true);
    tap(opt(h, 'p1'));
    tap(opt(h, 'p2'));
    tap(submit(h));
    expect(h.events).toEqual([]);
    expect(selectedIds(h)).toEqual(['p2']);
  });

  it('locks in the middle of a press, and opens again', () => {
    const h = start();
    h.host(['s', form({ options: WORDS }), 1]);
    pointer(opt(h, 'a'), 'pointerdown', 1);
    patch(h, { locked: true });
    pointer(opt(h, 'a'), 'pointerup', 1);
    expect(h.events).toEqual([]);
    patch(h, { locked: null });
    tap(opt(h, 'a'));
    expect(sent(h)).toEqual([{ n: 'choose', ids: ['a'] }]);
  });

  it("shows others' picks as small avatars, never the player's own, and follows patches", () => {
    const h = start();
    h.host(['s', form({ options: PEOPLE, live: true, peerPicks: { p2: ['p1', 'p0'], p3: ['p3'] } }), 1]);
    const peersOf = (id: string): string[] =>
      [...opt(h, id).querySelectorAll<HTMLElement>('.ppk-choice__peer')].map((el) => el.dataset.player!);
    expect(peersOf('p2')).toEqual(['p1']);
    expect(peersOf('p3')).toEqual(['p3']);
    expect(peersOf('p1')).toEqual([]);
    expect((opt(h, 'p1').querySelector('.ppk-choice__peers') as HTMLElement).hidden).toBe(true);
    // A pick moves: the avatar goes with it.
    patch(h, { peerPicks: { p1: ['p1'], p3: ['p3'] } });
    expect(peersOf('p2')).toEqual([]);
    expect(peersOf('p1')).toEqual(['p1']);
    patch(h, { peerPicks: null });
    expect(h.mount.querySelectorAll('.ppk-choice__peer')).toHaveLength(0);
    // Others' picks never change the player's own selection.
    expect(selectedIds(h)).toEqual([]);
  });

  it('counts the rest when many picked the same option', () => {
    const h = start({ players: 12 });
    const everyone = Array.from({ length: 12 }, (_, i) => `p${i}`);
    h.host(['s', form({ options: PEOPLE, layout: 'grid', peerPicks: { p1: everyone.slice(1) } }), 1]);
    expect(opt(h, 'p1').querySelectorAll('.ppk-choice__peer')).toHaveLength(2);
    expect(opt(h, 'p1').querySelector('.ppk-choice__more')!.textContent).toBe('+9');
    patch(h, { peerPicks: { p1: ['p4', 'p5', 'p6'] } });
    expect(opt(h, 'p1').querySelectorAll('.ppk-choice__peer')).toHaveLength(3);
    expect(opt(h, 'p1').querySelector('.ppk-choice__more')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Coming back: the same screen again, a patch, a fresh phone
// ---------------------------------------------------------------------------

describe('choice list: reconnecting', () => {
  const SCREEN = form({ options: WORDS, max: 2, submitLabel: 'Done' });

  it('keeps an in-progress selection when the same screen is sent again, same or new revision', () => {
    const h = start();
    h.host(['s', SCREEN, 1]);
    const part = q(h, '.ppk-choice');
    tap(opt(h, 'b'));
    h.host(['s', SCREEN, 1]);
    expect(selectedIds(h)).toEqual(['b']);
    h.host(['s', SCREEN, 2]);
    expect(q(h, '.ppk-choice')).toBe(part);
    expect(selectedIds(h)).toEqual(['b']);
    // A patch to something else keeps it too.
    h.host(['p', 'c', { peerPicks: { a: ['p1'] } }, 2]);
    expect(selectedIds(h)).toEqual(['b']);
    tap(submit(h));
    expect(h.events).toEqual([['c', { n: 'choose', ids: ['b'] }, 2]]);
  });

  it('keeps it when `selected` is sent again unchanged, and takes `selected` when the game changes it', () => {
    const h = start();
    const screen = (selected: string[]): ControllerScreen => form({ options: WORDS, max: 2, submitLabel: 'Done', selected });
    h.host(['s', screen(['a']), 1]);
    expect(selectedIds(h)).toEqual(['a']);
    // In submit mode the game's selection is shown but not yet sent.
    expect(chosenIds(h)).toEqual([]);
    tap(opt(h, 'c'));
    h.host(['s', screen(['a']), 2]);
    expect(selectedIds(h)).toEqual(['a', 'c']);
    h.host(['s', screen(['d']), 3]);
    expect(selectedIds(h)).toEqual(['d']);
    // An empty selection is a change too: the game clears the phone.
    h.host(['p', 'c', { selected: [] }, 3]);
    expect(selectedIds(h)).toEqual([]);
  });

  it('in tap-to-choose mode, shows what the game says was chosen', () => {
    const h = start();
    h.host(['s', form({ options: WORDS, selected: ['b'] }), 1]);
    expect(chosenIds(h)).toEqual(['b']);
    // The screen again, unchanged: the game still has it.
    h.host(['s', form({ options: WORDS, selected: ['b'] }), 2]);
    expect(chosenIds(h)).toEqual(['b']);
    tap(opt(h, 'c'));
    expect(chosenIds(h)).toEqual(['c']);
    // The host sends its older screen: the new choice stays, open, and the next tap sends it again.
    h.host(['s', form({ options: WORDS, selected: ['b'] }), 3]);
    expect(selectedIds(h)).toEqual(['c']);
    expect(chosenIds(h)).toEqual([]);
    tap(opt(h, 'c'));
    expect(h.events.at(-1)).toEqual(['c', { n: 'choose', ids: ['c'] }, 3]);
    expect(chosenIds(h)).toEqual(['c']);
  });

  it('reopens a sent answer when the same screen comes again unlocked (GO, the host back), keeping it', () => {
    const h = start();
    const vote = form({ options: PEOPLE, submitLabel: 'Vote', live: true });
    h.host(['s', vote, 1]);
    tap(opt(h, 'p3'));
    tap(submit(h));
    expect(submit(h).classList.contains('is-done')).toBe(true);
    // A patch is not the screen again: still sent.
    h.host(['p', 'c', { peerPicks: { p3: ['p1'] } }, 1]);
    expect(submit(h).classList.contains('is-done')).toBe(true);
    // The deck sends the screen again: the vote reopens, with Mateo still picked.
    h.host(['s', vote, 2]);
    expect(selectedIds(h)).toEqual(['p3']);
    expect(chosenIds(h)).toEqual([]);
    expect(submit(h).disabled).toBe(false);
    tap(submit(h));
    expect(h.events.filter(([, e]) => e.n === 'choose')).toEqual([
      ['c', { n: 'choose', ids: ['p3'] }, 1],
      ['c', { n: 'choose', ids: ['p3'] }, 2],
    ]);
    // Once the game locks it, the screen again leaves it shut.
    patch(h, { locked: true, selected: ['p3'] }, 2);
    h.host(['s', form({ options: PEOPLE, submitLabel: 'Vote', live: true, locked: true, selected: ['p3'] }), 3]);
    expect(chosenIds(h)).toEqual(['p3']);
    expect(submit(h).disabled).toBe(true);
    tap(opt(h, 'p1'));
    expect(h.events).toHaveLength(3);
  });

  it('starts again from `selected` when opened after being locked: a new question', () => {
    const h = start();
    h.host(['s', form({ options: PEOPLE }), 1]);
    tap(opt(h, 'p2'));
    // Night: the pick is made and the game locks it, leaving `selected` alone.
    patch(h, { locked: true });
    expect(chosenIds(h)).toEqual(['p2']);
    // Day, on the same layout: open again with nothing selected.
    patch(h, { locked: null });
    expect(selectedIds(h)).toEqual([]);
    tap(opt(h, 'p3'));
    // Opened again with a `selected` the game kept: that is what shows.
    patch(h, { locked: true, selected: ['p3'] });
    patch(h, { locked: null });
    expect(selectedIds(h)).toEqual(['p3']);
  });

  it('sends the same answer again in a new round after a lock', () => {
    const h = start();
    const vote = form({ options: PEOPLE, submitLabel: 'Vote' });
    h.host(['s', vote, 1]);
    tap(opt(h, 'p3'));
    tap(submit(h));
    patch(h, { locked: true });
    // The next round: the same layout, open again.
    h.host(['s', vote, 2]);
    expect(selectedIds(h)).toEqual([]);
    tap(opt(h, 'p2'));
    tap(opt(h, 'p3'));
    expect(chosenIds(h)).toEqual([]);
    expect(submit(h).disabled).toBe(false);
    expect(submit(h).classList.contains('is-done')).toBe(false);
    tap(submit(h));
    expect(h.events).toEqual([
      ['c', { n: 'choose', ids: ['p3'] }, 1],
      ['c', { n: 'choose', ids: ['p3'] }, 2],
    ]);
    expect(chosenIds(h)).toEqual(['p3']);
  });

  it('sends the same answer again when the game clears `selected`, but keeps it sent when the game echoes it', () => {
    const h = start();
    h.host(['s', form({ options: PEOPLE, submitLabel: 'Vote' }), 1]);
    tap(opt(h, 'p3'));
    tap(submit(h));
    // The game shows back what it got: still sent.
    patch(h, { selected: ['p3'] });
    expect(chosenIds(h)).toEqual(['p3']);
    expect(submit(h).classList.contains('is-done')).toBe(true);
    // A new round clears it.
    patch(h, { selected: [] });
    expect(selectedIds(h)).toEqual([]);
    tap(opt(h, 'p3'));
    expect(chosenIds(h)).toEqual([]);
    expect(submit(h).disabled).toBe(false);
    tap(submit(h));
    expect(sent(h)).toEqual([
      { n: 'choose', ids: ['p3'] },
      { n: 'choose', ids: ['p3'] },
    ]);
  });

  it('a fresh phone shows `selected` and `locked` from the props alone', () => {
    const screen = form({ options: PEOPLE, selected: ['p3'], locked: true, submitLabel: 'Vote', peerPicks: { p3: ['p1'] } });
    const room = new Store<RoomSnapshot | null>(snapshot());
    const first = start({ room });
    first.host(['s', screen, 4]);
    const before = {
      selected: selectedIds(first),
      chosen: chosenIds(first),
      locked: q(first, '.ppk-choice').classList.contains('is-locked'),
      done: submit(first).classList.contains('is-done'),
      peers: first.mount.querySelectorAll('.ppk-choice__peer').length,
    };
    first.runtime.dispose();

    const again = start({ room });
    again.host(['s', screen, 5]);
    expect(selectedIds(again)).toEqual(['p3']);
    expect(chosenIds(again)).toEqual(['p3']);
    expect(q(again, '.ppk-choice').classList.contains('is-locked')).toBe(true);
    expect(submit(again).classList.contains('is-done')).toBe(true);
    expect(submit(again).disabled).toBe(true);
    expect({
      selected: selectedIds(again),
      chosen: chosenIds(again),
      locked: true,
      done: true,
      peers: again.mount.querySelectorAll('.ppk-choice__peer').length,
    }).toEqual(before);
    tap(opt(again, 'p1'));
    expect(again.events).toEqual([]);

    // Unlocked, a fresh phone shows the selection, ready to send.
    const open = start({ room });
    open.host(['s', form({ options: PEOPLE, selected: ['p1'], submitLabel: 'Vote' }), 6]);
    expect(selectedIds(open)).toEqual(['p1']);
    expect(submit(open).disabled).toBe(false);
    tap(submit(open));
    expect(open.events).toEqual([['c', { n: 'choose', ids: ['p1'] }, 6]]);
  });
});

// ---------------------------------------------------------------------------
// Fitting
// ---------------------------------------------------------------------------

/** Labels measured the way the part does without a canvas: a letter a little over half an em. */
const words = (labels: string[], face = false): LabelMetrics[] =>
  labels.map((label) => ({ words: label.split(' ').map((w) => w.length * 0.58), space: 0.28, face }));
const people = (names: string[]): LabelMetrics[] => words(names, true);
const LONG = ['Bartholomew', 'Maximiliana', 'Christopher', 'Wolfgang', 'Alexandria', 'Jo', 'Guinevere', 'Konstantinos', 'Priya', 'Oluwaseun', 'Evangeline', 'Mateo'];
const WORDS40 = 'Apple Bridge Cactus Dragon Engine Falcon Guitar Hammock Igloo Jelly Kettle Ladder Magnet Noodle Octopus Parrot Rocket Saddle Tulip Walrus Anchor Banana Candle Donut Feather Glove Helmet Island Jacket Kite Lemon Mitten Nest Orange Pirate Quilt Robot Sandal Tiger Umbrella'.split(' ');

describe('choice list: fitting', () => {
  // A 360 x 640 phone: the stage font is 360 / 23 px; a vote form with a prompt
  // and a timer leaves the options about 328 x 340.
  const EM = 360 / 23;
  const W = 328;
  const H = 340;

  it('fits twelve players as a list in two columns, with rows a thumb can hit', () => {
    const fit = fitChoices(12, W, H, EM, 'list')!;
    expect(fit.scroll).toBe(false);
    expect(fit.cols).toBe(2);
    expect(fit.cellH).toBeGreaterThanOrEqual(CHOICE_FIT.listMinRow * EM);
    expect(6 * fit.cellH + 5 * CHOICE_FIT.listGap * EM).toBeLessThanOrEqual(H + 0.01);
  });

  it('fits twelve players as a grid of three by four', () => {
    const fit = fitChoices(12, W, H, EM, 'grid')!;
    expect(fit.scroll).toBe(false);
    expect(fit.cols).toBe(3);
    expect(3 * fit.cellW + 2 * CHOICE_FIT.gridGap * EM).toBeLessThanOrEqual(W + 0.01);
    expect(4 * fit.cellH + 3 * CHOICE_FIT.gridGap * EM).toBeLessThanOrEqual(H + 0.01);
    const sizes = faceAndText(fit, EM, 'grid', true);
    expect(sizes.face).toBeGreaterThanOrEqual(1.6 * EM);
    expect(sizes.face + sizes.text * 1.3).toBeLessThanOrEqual(fit.cellH);
  });

  it('keeps a few options in one column, capped, and two big ones as wide cells', () => {
    const list = fitChoices(3, W, H, EM, 'list')!;
    expect([list.cols, list.scroll]).toEqual([1, false]);
    expect(list.cellH).toBeCloseTo(CHOICE_FIT.listMaxRow * EM);
    const grid = fitChoices(2, W, H, EM, 'grid')!;
    expect(grid.cols).toBe(1);
    expect(grid.cellW).toBeGreaterThan(grid.cellH);
  });

  it('prefers two roomy columns to one column of thin rows, but keeps a few options in one', () => {
    // Nine at night on a 430 x 932 phone.
    const nine = fitChoices(9, 392, 540, 18.7, 'list')!;
    expect(nine.cols).toBe(2);
    expect(nine.cellH).toBeLessThanOrEqual(CHOICE_FIT.listMaxRowSplit * 18.7);
    expect(fitChoices(4, 392, 540, 18.7, 'list')!.cols).toBe(1);
  });

  it('scrolls only when even the smallest rows cannot fit, using every column the width allows', () => {
    const fit = fitChoices(40, W, H, EM, 'list')!;
    expect(fit.scroll).toBe(true);
    expect(fit.cols).toBe(3);
    expect(fit.cellH).toBeGreaterThanOrEqual(CHOICE_FIT.listMinRow * EM);
    // The rows are sized so part of one shows at the foot: it reads as more below.
    const rows = (H - CHOICE_FIT.scrollPad * EM) / (fit.cellH + CHOICE_FIT.listGap * EM);
    expect(rows % 1).toBeCloseTo(CHOICE_FIT.peek, 2);
    // A grid that scrolls does the same.
    const grid = fitChoices(40, W, H, EM, 'grid', false, words(WORDS40))!;
    expect([grid.layout, grid.scroll]).toEqual(['grid', true]);
    expect(((H - CHOICE_FIT.scrollPad * EM) / (grid.cellH + CHOICE_FIT.gridGap * EM)) % 1).toBeCloseTo(CHOICE_FIT.peek, 2);
    expect(fitChoices(12, 0, 0, EM, 'list')).toBeNull();
  });

  it('uses more columns on a phone held sideways', () => {
    const fit = fitChoices(12, 780, 150, 17, 'list')!;
    expect(fit.scroll).toBe(false);
    expect(fit.cols).toBeGreaterThanOrEqual(4);
  });

  it('keeps twelve-letter names whole: fewer columns, a smaller face, a step down in size', () => {
    const names = people(LONG);
    // 430 x 932 upright: two columns, every name whole and readable.
    const tall = fitChoices(12, 392, 540, 18.7, 'list', true, names)!;
    expect([tall.cols, tall.scroll, tall.labelsFit]).toEqual([2, false, true]);
    expect(Math.min(...tall.labels)).toBeGreaterThanOrEqual(CHOICE_FIT.textGood * 18.7 * 0.8);
    // Short names step down with them, to within the spread, so the names read as one set.
    const jo = tall.labels[LONG.indexOf('Jo')]!;
    expect(jo).toBeLessThan(tall.text);
    expect(jo).toBeCloseTo(Math.min(...tall.labels) * CHOICE_FIT.textSpread);
    // 844 x 390 sideways: fewer, wider columns than plain names get, and still no scroll.
    const wide = fitChoices(12, 780, 175, 17, 'list', true, names)!;
    expect(wide.labelsFit).toBe(true);
    expect(wide.scroll).toBe(false);
    expect(wide.cols).toBeLessThan(fitChoices(12, 780, 175, 17, 'list', true, people(NAMES))!.cols + 1);
    expect(wide.cols).toBeLessThanOrEqual(4);
    // 360 x 640 under a ready bar: still two columns, not three narrow ones.
    const squeezed = fitChoices(12, W, 280, EM, 'list', true, names)!;
    expect(squeezed.cols).toBe(2);
    expect(squeezed.labelsFit).toBe(true);
  });

  it('wraps long text options onto two lines at a space, in a list as in a grid', () => {
    const titles = words(['a monkey eating spaghetti', 'a jellyfish with an umbrella', 'grandma on a skateboard']);
    const fit = fitChoices(3, W, H, EM, 'list', false, titles)!;
    expect(fit.labelsFit).toBe(true);
    expect(Math.min(...fit.labels)).toBeGreaterThanOrEqual(CHOICE_FIT.textGood * EM);
    // On one line the longest would not fit at that size: it is on two.
    const width = fit.cellW - 4.1 * EM;
    expect(titles[1]!.words.reduce((a, b) => a + b, 0) * fit.labels[1]!).toBeGreaterThan(width);
  });

  it('keeps the labels on one screen close in size: a short one does not tower over a long one', () => {
    const titles = words([
      'a sock escaping the washing machine', 'an elephant hiding behind a tree', 'a tractor pulling a giant carrot',
      'an astronaut golfing on the moon', 'a dragon toasting marshmallows', 'grandma on a skateboard',
      'a caterpillar putting on shoes', 'a squirrel with a treasure map', 'a lighthouse with a disco ball',
      'a rain cloud following a person', 'a dolphin jumping through a hoop', 'a window cleaner on a skyscraper',
    ]);
    for (const [w, h] of [[W, H], [329, 365], [810, 235]] as const) {
      const fit = fitChoices(12, w, h, EM, 'grid', false, titles)!;
      expect(fit.labelsFit).toBe(true);
      expect(Math.max(...fit.labels)).toBeLessThanOrEqual(Math.min(...fit.labels) * CHOICE_FIT.textSpread + 1e-9);
    }
    // Short names all fit at the top size, so nothing changes for them.
    const names = fitChoices(12, W, H, EM, 'list', true, people(['Sam', 'Priya', 'Jo', 'Mateo', 'Aiko', 'Lena', 'Omar', 'Tunde', 'Freya', 'Kai', 'Noor', 'Bea']))!;
    expect(new Set(names.labels).size).toBe(1);
  });

  it('never breaks inside a word: it steps down, or takes fewer columns', () => {
    const m = words(['Octopus'])[0]!;
    // Too narrow even at the floor: no fit, rather than "Octopu / s".
    expect(labelSize(m, 30, 100, 20, 12, 3).fits).toBe(false);
    const step = labelSize(m, 60, 100, 20, 12, 3);
    expect(step.fits).toBe(true);
    expect(m.words[0]! * step.px).toBeLessThanOrEqual(60.5);
    // Two words wrap at the space.
    const two = words(['Ice cream'])[0]!;
    expect(labelSize(two, 50, 100, 16, 10, 3)).toEqual({ px: 16, fits: true });
    // Thirty words in a grid: every word whole in its cell.
    const grid = fitChoices(30, W, 414, EM, 'grid', false, words(WORDS40.slice(0, 30)))!;
    expect(grid.labelsFit).toBe(true);
  });

  it('draws a grid that would have to scroll as rows, when rows fit', () => {
    // Sideways and short: two rows of grid cells are too small, two rows of six names are not.
    expect(fitChoices(12, 780, 130, 17, 'grid', true, people(NAMES))).toMatchObject({ layout: 'list', scroll: false, labelsFit: true });
    // Where rows would scroll too, it stays a grid.
    expect(fitChoices(40, W, H, EM, 'grid', false, words(WORDS40))!.layout).toBe('grid');
  });

  it('scrolls a grid from its first row: the scroll rule beats the grid centring', () => {
    const style = document.createElement('style');
    style.textContent = readFileSync(`${process.cwd()}/client/src/controller-kit/choice.css`, 'utf8');
    document.head.append(style);
    try {
      const h = start();
      h.host(['s', form({ options: WORDS, layout: 'grid' }), 1]);
      const list = q(h, '.ppk-choice__list');
      expect(q(h, '.ppk-choice').dataset.layout).toBe('grid');
      list.classList.add('is-scroll');
      expect(getComputedStyle(list).alignContent).toBe('start');
      q(h, '.ppk-choice').dataset.layout = 'list';
      expect(getComputedStyle(list).alignContent).toBe('start');
    } finally {
      style.remove();
    }
  });

  it('sets the sizes on the list from the space it is given', () => {
    const h = start({ players: 12, area: { x: 0, y: 0, width: 360, height: 640 } });
    h.boxes.set('ppk-choice__list', { x: 16, y: 230, width: W, height: H });
    const everyone = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, playerId: `p${i}` }));
    h.host(['s', form({ options: everyone }), 1]);
    const list = q(h, '.ppk-choice__list');
    expect(list.style.getPropertyValue('--ppk-cols')).toBe('2');
    expect(list.classList.contains('is-narrow')).toBe(true);
    expect(list.classList.contains('is-scroll')).toBe(false);
    patch(h, { layout: 'grid' });
    expect(list.style.getPropertyValue('--ppk-cols')).toBe('3');
    expect(Number.parseFloat(list.style.getPropertyValue('--ppk-face'))).toBeGreaterThan(20);
    // Squeezed (a ready bar, a long prompt): the list scrolls inside itself, and a drag scrolls it.
    h.boxes.set('ppk-choice__list', { x: 16, y: 230, width: W, height: 120 });
    patch(h, { layout: 'list' });
    expect(list.classList.contains('is-scroll')).toBe(true);
    pointer(opt(h, 'p5'), 'pointerdown', 1, 100, 300);
    pointer(opt(h, 'p5'), 'pointermove', 1, 100, 260);
    pointer(opt(h, 'p5'), 'pointerup', 1, 100, 260);
    expect(h.events).toEqual([]);
  });
});

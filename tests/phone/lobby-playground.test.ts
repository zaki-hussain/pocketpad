// @vitest-environment happy-dom
//
// The phone's side of the lobby playground (PLAN 5.4): the lobby screen keeps
// its avatar, name and button and gains the controller kit's joystick below
// them, which sends ordinary continuous input under the lobby's part id.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColorId } from '../../shared/palette.ts';
import { LOBBY_STICK_ID } from '../../shared/protocol.ts';
import type { ErrorMessage, HostToPhone, PhoneToHost, PlayerPublic, RoomSnapshot, SavedPlayerSession } from '../../shared/protocol.ts';
import type { ControllerScreen } from '../../shared/controller.ts';
import { AxisSender, Store } from '../../client/src/net/clients.ts';
import type { ConnectionState, JoinResult } from '../../client/src/net/clients.ts';
import { PhoneApp } from '../../client/src/phone/app.ts';
import type { PhoneClientLike } from '../../client/src/phone/app.ts';
import type { Device } from '../../client/src/phone/device.ts';

const CODE = '482913';

function player(id: string, name: string, color: ColorId, extra: Partial<PlayerPublic> = {}): PlayerPublic {
  return {
    id,
    name,
    avatar: { color, body: 'round', face: 'dots', extra: 'none' },
    connected: true,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: Number(id.slice(1)),
    ready: false,
    spectating: false,
    ...extra,
  };
}

function room(extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    code: CODE,
    phase: 'lobby',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'teal')],
    now: 0,
    ...extra,
  };
}

class FakeClient implements PhoneClientLike {
  readonly room = new Store<RoomSnapshot | null>(null);
  readonly connection = new Store<ConnectionState>({ status: 'idle' });
  /** What went to the host, as the wire carries it. */
  readonly sent: PhoneToHost[] = [];
  readonly inputs: AxisSender | undefined;
  playerId: string | null = null;
  saved: SavedPlayerSession | null = null;
  private settle: ((result: JoinResult) => void) | null = null;

  constructor(withInputs = true) {
    this.inputs = withInputs
      ? new AxisSender((payload) => {
          this.sent.push(payload);
          return true;
        })
      : undefined;
  }

  private readonly enter = (): Promise<JoinResult> => {
    this.connection.set({ status: 'connecting' });
    return new Promise<JoinResult>((resolve) => {
      this.settle = resolve;
    });
  };

  /** The host's messages to this phone. */
  private readonly hostListeners = new Set<(payload: HostToPhone) => void>();
  onHostMessage = (listener: (payload: HostToPhone) => void): (() => void) => {
    this.hostListeners.add(listener);
    return () => this.hostListeners.delete(listener);
  };
  fromHost(payload: HostToPhone): void {
    for (const listener of [...this.hostListeners]) listener(payload);
  }

  serverNow = (): number => 1_000_000;
  onError = (_listener: (error: ErrorMessage) => void): (() => void) => () => {};
  savedSession = (): SavedPlayerSession | null => this.saved;
  me = (): PlayerPublic | null => this.room.get()?.players.find((p) => p.id === this.playerId) ?? null;
  join = vi.fn((_code: string, _name: string) => this.enter());
  acceptReclaim = vi.fn(() => this.enter());
  rejoinSaved = vi.fn(() => this.enter());
  update = vi.fn();
  claimColor = vi.fn(async (_color: ColorId) => true);
  setReady = vi.fn();
  leave = vi.fn();

  async welcome(snapshot: RoomSnapshot, rejoined: boolean): Promise<void> {
    this.playerId = 'p0';
    this.room.set(snapshot);
    this.connection.set({ status: 'open' });
    this.settle?.({ ok: true, playerId: 'p0', rejoined, room: snapshot });
    this.settle = null;
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
}

function fakeDevice(): Device {
  return {
    lock: vi.fn(() => vi.fn()),
    holdAwake: vi.fn(),
    fullscreen: vi.fn(),
    vibrate: vi.fn(),
    reload: vi.fn(),
    getMuted: () => false,
    setMuted: vi.fn(),
    dispose: vi.fn(),
  };
}

interface Rig {
  root: HTMLElement;
  client: FakeClient;
  screen: Store<ControllerScreen | null>;
}

/** A phone in the room: back from a saved session (lands on the lobby screen), or fresh (lands in the customiser). */
async function phone(options: { fresh?: boolean; inputs?: boolean } = {}): Promise<Rig> {
  const root = document.createElement('div');
  document.body.append(root);
  const client = new FakeClient(options.inputs ?? true);
  if (!options.fresh) client.saved = { code: CODE, playerId: 'p0', token: 't' };
  const screen = new Store<ControllerScreen | null>(null);
  new PhoneApp(root, options.fresh ? { code: CODE } : {}, {
    client,
    audio: { unlock: vi.fn(async () => true), unlockOnGesture: vi.fn(() => vi.fn()), sfx: vi.fn(() => true), setTheme: vi.fn(), setMuted: vi.fn() },
    device: fakeDevice(),
    createRuntime: () => ({ screen, dispose: vi.fn() }),
  });
  if (options.fresh) {
    const field = root.querySelector<HTMLInputElement>('.pp-field--big')!;
    field.value = 'Sam';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    [...root.querySelectorAll<HTMLElement>('.pp-btn')].find((b) => b.textContent?.trim() === 'Join')!.click();
  }
  await client.welcome(room(), !options.fresh);
  return { root, client, screen };
}

const PAD = { left: 16, top: 490, width: 328, height: 134 };

/** Gives the stick a real size (happy-dom has no layout) and returns its touch surface. */
function stickOf(rig: Rig): HTMLElement {
  const stick = rig.root.querySelector<HTMLElement>('.ph-stickpad .ppk-stick');
  if (!stick) throw new Error('no stick');
  const box = { ...PAD, x: PAD.left, y: PAD.top, right: PAD.left + PAD.width, bottom: PAD.top + PAD.height, toJSON: () => ({}) } as DOMRect;
  stick.getBoundingClientRect = () => box;
  rig.root.querySelector<HTMLElement>('.ph-stickpad')!.getBoundingClientRect = () => box;
  return stick;
}

function touch(el: HTMLElement, type: string, x: number, y: number): void {
  el.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: x, clientY: y, bubbles: true, cancelable: true }));
}

const lobbyInput = (rig: Rig): PhoneToHost[] => rig.client.sent.filter((m) => m[0] === 'a' && m[1] === LOBBY_STICK_ID);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.textContent = '';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the lobby stick on the phone', () => {
  it('sits under the avatar, the name and the button, which all stay', async () => {
    const rig = await phone();
    const page = rig.root.querySelector<HTMLElement>('.ph-room--lobby')!;
    expect(page.classList.contains('has-stick')).toBe(true);
    const parts = [...page.children].map((el) => el.className);
    expect(parts).toEqual(['ph-top', 'ph-room__body', 'ph-foot', 'ph-stickpad']);
    expect(page.querySelector('.ph-room__face .pp-avatar')).not.toBeNull();
    expect(page.querySelector('.ph-room__body .pp-chip')?.textContent).toContain('Sam');
    expect(page.querySelector('.ph-foot .pp-btn')?.textContent?.trim()).toBe('Edit');
    // The kit's own joystick, knob in the player's colour, with no words.
    expect(page.querySelector('.ph-stickpad .ppk-stick .ppk-stick__knob')).not.toBeNull();
    expect(page.querySelector('.ph-stickpad')?.textContent).toBe('');
  });

  it('sends the stick to the host as lobby input, and centres it when the thumb lifts', async () => {
    const rig = await phone();
    const stick = stickOf(rig);
    const cx = PAD.left + PAD.width / 2;
    const cy = PAD.top + PAD.height / 2;
    touch(stick, 'pointerdown', cx, cy);
    touch(stick, 'pointermove', cx + 60, cy);
    await vi.advanceTimersByTimeAsync(100);
    const moves = lobbyInput(rig);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.at(-1)).toEqual(['a', LOBBY_STICK_ID, 100, 0]);
    touch(stick, 'pointerup', cx + 60, cy);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 0, 0]);
    touch(stick, 'pointerdown', cx, cy);
    touch(stick, 'pointermove', cx, cy - 60);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 0, -100]);
    touch(stick, 'pointerup', cx, cy - 60);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 0, 0]);
    // Nothing else rides along: no events, no other part.
    expect(rig.client.sent.every((m) => m[0] === 'a' && m[1] === LOBBY_STICK_ID)).toBe(true);
  });

  it('lets go when a game takes the phone, and has no stick on the other screens', async () => {
    const rig = await phone();
    const stick = stickOf(rig);
    const cx = PAD.left + PAD.width / 2;
    const cy = PAD.top + PAD.height / 2;
    touch(stick, 'pointerdown', cx, cy);
    touch(stick, 'pointermove', cx - 60, cy);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, -100, 0]);
    rig.client.room.set(room({ phase: 'intro', game: { id: 'kickabout', name: 'Kickabout' } }));
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 0, 0]);
    expect(rig.root.querySelector('.ph-stickpad')).toBeNull();
    rig.client.room.set(room({ phase: 'playing', game: { id: 'kickabout', name: 'Kickabout' } }));
    expect(rig.root.querySelector('.ph-stickpad')).toBeNull();
    // Back in the lobby, the stick is back.
    rig.client.room.set(room());
    expect(rig.root.querySelector('.ph-room--lobby .ph-stickpad .ppk-stick')).not.toBeNull();
  });

  it('greys out and lets go while the big screen has its floor stopped, and comes back when it runs', async () => {
    const rig = await phone();
    const stick = stickOf(rig);
    const cx = PAD.left + PAD.width / 2;
    const cy = PAD.top + PAD.height / 2;
    touch(stick, 'pointerdown', cx, cy);
    touch(stick, 'pointermove', cx + 60, cy);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 100, 0]);
    // The host opens its library.
    rig.client.fromHost(['p', LOBBY_STICK_ID, { disabled: true }, 0]);
    await vi.advanceTimersByTimeAsync(100);
    const pad = rig.root.querySelector<HTMLElement>('.ph-stickpad')!;
    expect(pad.classList.contains('is-off')).toBe(true);
    expect(pad.getAttribute('aria-disabled')).toBe('true');
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 0, 0]);
    const sent = lobbyInput(rig).length;
    touch(stick, 'pointermove', cx + 30, cy);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig)).toHaveLength(sent);
    // A redraw of the lobby screen (a new look) keeps it greyed.
    rig.client.room.set(room({ players: [player('p0', 'Sammy', 'cherry'), player('p1', 'Priya', 'teal')] }));
    expect(rig.root.querySelector('.ph-stickpad')!.classList.contains('is-off')).toBe(true);
    // Back on the floor.
    rig.client.fromHost(['p', LOBBY_STICK_ID, { disabled: false }, 0]);
    expect(rig.root.querySelector('.ph-stickpad')!.classList.contains('is-off')).toBe(false);
    touch(stick, 'pointerup', cx, cy);
    touch(stick, 'pointerdown', cx, cy);
    touch(stick, 'pointermove', cx, cy - 60);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 0, -100]);
    // A game's own patches are not about the lobby.
    rig.client.fromHost(['p', 'move', { disabled: true } as never, 3]);
    expect(rig.root.querySelector('.ph-stickpad')!.classList.contains('is-off')).toBe(false);
  });

  it('waits for Done in the customiser, then shows the stick', async () => {
    const rig = await phone({ fresh: true });
    expect(rig.root.querySelector('.ph-custom')).not.toBeNull();
    expect(rig.root.querySelector('.ph-stickpad')).toBeNull();
    [...rig.root.querySelectorAll<HTMLElement>('.pp-btn')].find((b) => b.textContent?.trim() === 'Done')!.click();
    expect(rig.root.querySelector('.ph-room--lobby .ph-stickpad .ppk-stick')).not.toBeNull();
  });

  it('keeps its screen as before on a page with no lobby input', async () => {
    const rig = await phone({ inputs: false });
    const page = rig.root.querySelector<HTMLElement>('.ph-room--lobby')!;
    expect(page.classList.contains('has-stick')).toBe(false);
    expect(page.querySelector('.ph-stickpad')).toBeNull();
    expect(page.querySelector('.ph-foot .pp-btn')?.textContent?.trim()).toBe('Edit');
  });

  it('gives the thumb to a controller when a game puts one up', async () => {
    const rig = await phone();
    const stick = stickOf(rig);
    touch(stick, 'pointerdown', PAD.left + PAD.width / 2, PAD.top + PAD.height / 2);
    touch(stick, 'pointermove', PAD.left + PAD.width / 2 + 60, PAD.top + PAD.height / 2);
    await vi.advanceTimersByTimeAsync(100);
    rig.screen.set({ template: 'gamepad', left: { type: 'joystick', id: 'move' }, right: [] });
    rig.client.room.set(room({ phase: 'intro', game: { id: 'kickabout', name: 'Kickabout' } }));
    expect(rig.root.querySelector('.ph-own')?.hasAttribute('hidden')).toBe(true);
    expect(rig.root.querySelector('.ph-stickpad')).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(lobbyInput(rig).at(-1)).toEqual(['a', LOBBY_STICK_ID, 0, 0]);
  });
});

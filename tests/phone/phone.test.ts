// @vitest-environment happy-dom
//
// The phone app's flow, with a fake network client, runtime, audio and device.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvatarSpec } from '../../shared/avatar.ts';
import type { ControllerScreen } from '../../shared/controller.ts';
import type { ColorId } from '../../shared/palette.ts';
import type { ErrorMessage, PlayerPublic, RoomSnapshot, SavedPlayerSession } from '../../shared/protocol.ts';
import { Store } from '../../client/src/net/clients.ts';
import type { ConnectionState, JoinResult } from '../../client/src/net/clients.ts';
import { GIVE_UP_OFFER_MS, LEAVE_WAIT_MS, PhoneApp, RECONNECT_NOTICE_MS, roomKind } from '../../client/src/phone/app.ts';
import type { ControllerRuntime, PhoneClientLike } from '../../client/src/phone/app.ts';
import { browserDevice, isSideways } from '../../client/src/phone/device.ts';
import type { Device } from '../../client/src/phone/device.ts';
import { HOLD_MS, formatCode, ordinal } from '../../client/src/phone/views.ts';

const CODE = '482913';

function avatar(color: ColorId, extra: Partial<AvatarSpec> = {}): AvatarSpec {
  return { color, body: 'round', face: 'dots', extra: 'none', ...extra };
}

function player(id: string, name: string, color: ColorId, extra: Partial<PlayerPublic> = {}): PlayerPublic {
  return { id, name, avatar: avatar(color), connected: true, session: 1, score: 0, wins: 0, joinOrder: Number(id.slice(1)), ready: false, spectating: false, ...extra };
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
  playerId: string | null = null;
  saved: SavedPlayerSession | null = null;
  clock = 1_000_000;
  private readonly errorListeners = new Set<(error: ErrorMessage) => void>();
  private settle: ((result: JoinResult) => void) | null = null;
  private settleClaim: ((won: boolean) => void) | null = null;

  private readonly enter = (): Promise<JoinResult> => {
    this.connection.set({ status: 'connecting' });
    return new Promise<JoinResult>((resolve) => {
      this.settle = resolve;
    });
  };

  serverNow = (): number => this.clock;
  onError = (listener: (error: ErrorMessage) => void): (() => void) => {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  };
  savedSession = (): SavedPlayerSession | null => this.saved;
  me = (): PlayerPublic | null => this.room.get()?.players.find((p) => p.id === this.playerId) ?? null;
  join = vi.fn((_code: string, _name: string) => this.enter());
  acceptReclaim = vi.fn(() => this.enter());
  rejoinSaved = vi.fn(() => this.enter());
  update = vi.fn();
  claimColor = vi.fn(
    (_color: ColorId) =>
      new Promise<boolean>((resolve) => {
        this.settleClaim = resolve;
      }),
  );
  setReady = vi.fn();
  leave = vi.fn(() => {
    this.playerId = null;
    this.saved = null;
    this.connection.set({ status: 'idle' });
  });

  // ---- what the server would do ----

  /** Answers the join in flight. */
  async answer(result: JoinResult): Promise<void> {
    if (result.ok) {
      this.playerId = result.playerId;
      this.room.set(result.room);
      this.connection.set({ status: 'open' });
    } else if (this.connection.get().status !== 'stale') {
      this.connection.set({ status: 'idle' });
    }
    this.settle?.(result);
    this.settle = null;
    await flush();
  }

  welcome(snapshot: RoomSnapshot = room(), id = 'p0', rejoined = false): Promise<void> {
    return this.answer({ ok: true, playerId: id, rejoined, room: snapshot });
  }

  refuse(code: Extract<JoinResult, { reason: 'error' }>['code']): Promise<void> {
    return this.answer({ ok: false, reason: 'error', code });
  }

  async answerClaim(won: boolean): Promise<void> {
    this.settleClaim?.(won);
    this.settleClaim = null;
    await flush();
  }

  error(code: ErrorMessage['code']): void {
    for (const listener of [...this.errorListeners]) listener({ t: 'error', code });
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function fakeDevice(): Device & { muted: boolean } {
  return {
    muted: false,
    lock: vi.fn(() => vi.fn()),
    holdAwake: vi.fn(),
    fullscreen: vi.fn(),
    vibrate: vi.fn(),
    reload: vi.fn(),
    getMuted() {
      return this.muted;
    },
    setMuted(muted: boolean) {
      this.muted = muted;
    },
    dispose: vi.fn(),
  };
}

function fakeAudio() {
  return {
    unlock: vi.fn(async () => true),
    unlockOnGesture: vi.fn(() => vi.fn()),
    sfx: vi.fn(() => true),
    setTheme: vi.fn(),
    setMuted: vi.fn(),
  };
}

interface Rig {
  root: HTMLElement;
  client: FakeClient;
  device: ReturnType<typeof fakeDevice>;
  audio: ReturnType<typeof fakeAudio>;
  screen: Store<ControllerScreen | null>;
  runtime: ControllerRuntime & { dispose: ReturnType<typeof vi.fn> };
  mounts: HTMLElement[];
  app: PhoneApp;
}

function start(options: { code?: string; saved?: SavedPlayerSession } = {}): Rig {
  const root = document.createElement('div');
  document.body.append(root);
  const client = new FakeClient();
  client.saved = options.saved ?? null;
  const device = fakeDevice();
  const audio = fakeAudio();
  const screen = new Store<ControllerScreen | null>(null);
  const runtime = { screen, dispose: vi.fn() };
  const mounts: HTMLElement[] = [];
  const app = new PhoneApp(root, options.code ? { code: options.code } : {}, {
    client,
    audio,
    device,
    createRuntime: (mount) => {
      mounts.push(mount);
      return runtime;
    },
  });
  return { root, client, device, audio, screen, runtime, mounts, app };
}

const $ = <T extends Element = HTMLElement>(rig: Rig, selector: string): T | null => rig.root.querySelector<T>(selector);
const $$ = <T extends Element = HTMLElement>(rig: Rig, selector: string): T[] => [...rig.root.querySelectorAll<T>(selector)];

function click(el: Element | null | undefined): void {
  if (!el) throw new Error('nothing to click');
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

function type(input: HTMLInputElement | null, value: string): void {
  if (!input) throw new Error('no field');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function byText(rig: Rig, selector: string, text: string): HTMLElement {
  const found = $$(rig, selector).find((el) => el.textContent?.trim() === text);
  if (!found) throw new Error(`no ${selector} saying "${text}"`);
  return found;
}

const toasts = (rig: Rig): string[] => $$(rig, '.pp-toast').map((el) => el.textContent ?? '');
const overlay = (rig: Rig): string | null => $(rig, '.ph-overlay')?.dataset.kind ?? null;

/** Types a code and a name and presses Join. */
async function joinAs(rig: Rig, name = 'Sam'): Promise<void> {
  if ($(rig, '.ph-code__input')) {
    type($<HTMLInputElement>(rig, '.ph-code__input'), CODE);
    await vi.advanceTimersByTimeAsync(200);
  }
  type($<HTMLInputElement>(rig, '.pp-field--big'), name);
  click(byText(rig, '.pp-btn', 'Join'));
}

/** A phone already in the lobby (as after a refresh). */
async function inRoom(snapshot: RoomSnapshot = room()): Promise<Rig> {
  const rig = start({ saved: { code: CODE, playerId: 'p0', token: 't' } });
  await rig.client.welcome(snapshot, 'p0', true);
  return rig;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.textContent = '';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('joining', () => {
  it('asks for the code, then the name', async () => {
    const rig = start();
    expect(rig.client.rejoinSaved).not.toHaveBeenCalled();
    expect($$(rig, '.ph-code__box')).toHaveLength(6);
    expect($(rig, '.ph-code__input')?.getAttribute('inputmode')).toBe('numeric');

    type($<HTMLInputElement>(rig, '.ph-code__input'), '48a2');
    expect($$(rig, '.ph-code__box').map((box) => box.textContent)).toEqual(['4', '8', '2', '', '', '']);
    expect($(rig, '.pp-field--big')).toBeNull();

    type($<HTMLInputElement>(rig, '.ph-code__input'), CODE);
    await vi.advanceTimersByTimeAsync(200);
    expect($(rig, '.ph-code')).toBeNull();
    expect($(rig, '.pp-field--big')).not.toBeNull();
    expect($(rig, '.ph-pill')?.textContent).toBe('482 913');
  });

  it('skips the code step when the code came from the QR link', () => {
    const rig = start({ code: CODE });
    expect($(rig, '.ph-code')).toBeNull();
    expect($(rig, '.pp-field--big')).not.toBeNull();
  });

  it('ignores a malformed code in the link', () => {
    const rig = start({ code: '12ab' });
    expect($(rig, '.ph-code')).not.toBeNull();
  });

  it('joins on the tap that also turns on sound and full screen, and opens the customiser', async () => {
    const rig = start();
    await joinAs(rig, '  Sam ');
    expect(rig.client.join).toHaveBeenCalledWith(CODE, 'Sam');
    expect(rig.audio.unlock).toHaveBeenCalled();
    expect(rig.device.fullscreen).toHaveBeenCalled();
    expect(byText(rig, '.pp-btn', 'Join').classList.contains('is-busy')).toBe(true);

    await rig.client.welcome();
    expect($(rig, '.ph-custom')).not.toBeNull();
    expect(rig.device.holdAwake).toHaveBeenLastCalledWith(true);
    expect(rig.audio.sfx).toHaveBeenCalledWith('join', { color: 0 });
  });

  it('does not send an empty name', async () => {
    const rig = start({ code: CODE });
    const join = byText(rig, '.pp-btn', 'Join') as HTMLButtonElement;
    expect(join.disabled).toBe(true);
    type($<HTMLInputElement>(rig, '.pp-field--big'), '   ');
    expect(join.disabled).toBe(true);
    expect(rig.client.join).not.toHaveBeenCalled();
  });

  it('sends a wrong code back to the code step', async () => {
    const rig = start();
    await joinAs(rig);
    await rig.client.refuse('room-not-found');
    expect($(rig, '.ph-code')).not.toBeNull();
    expect($<HTMLInputElement>(rig, '.ph-code__input')?.value).toBe('');
    expect(toasts(rig)).toEqual(['No room']);
  });

  it.each([
    ['room-locked', 'Locked'],
    ['room-full', 'Full'],
    ['name-taken', 'Name taken'],
    ['rate-limited', 'Slow down'],
    ['internal', 'Try again'],
  ] as const)('says why on %s and stays on the name step', async (code, text) => {
    const rig = start({ code: CODE });
    await joinAs(rig);
    await rig.client.refuse(code);
    expect(toasts(rig)).toEqual([text]);
    expect($(rig, '.pp-field--big')).not.toBeNull();
    expect(byText(rig, '.pp-btn', 'Join').classList.contains('is-busy')).toBe(false);
  });

  it('offers to rejoin as a disconnected player, and takes the slot on Yes', async () => {
    const rig = start({ code: CODE });
    await joinAs(rig);
    await rig.client.answer({ ok: false, reason: 'reclaim', name: 'Sam' });
    expect($(rig, '.pp-modal')?.textContent).toContain('Rejoin as Sam?');

    click(byText(rig, '.pp-modal .pp-btn', 'Yes'));
    expect(rig.client.acceptReclaim).toHaveBeenCalled();
    await rig.client.welcome(room(), 'p0', true);
    expect($(rig, '.ph-room--lobby')).not.toBeNull();
  });

  it('lets the player pick another name instead', async () => {
    const rig = start({ code: CODE });
    await joinAs(rig);
    await rig.client.answer({ ok: false, reason: 'reclaim', name: 'Sam' });
    click(byText(rig, '.pp-modal .pp-btn', 'No'));
    expect(rig.client.acceptReclaim).not.toHaveBeenCalled();
    expect($(rig, '.pp-field--big')).not.toBeNull();
    expect((byText(rig, '.pp-btn', 'Join') as HTMLButtonElement).disabled).toBe(false);
  });

  it('gives the slot up when the player backs out of a join in flight', async () => {
    const rig = start({ code: CODE });
    await joinAs(rig);
    click($(rig, '.ph-top .pp-btn'));
    expect(rig.client.leave).toHaveBeenCalled();
    expect($(rig, '.ph-code')).not.toBeNull();
    // The late answer to the abandoned join changes nothing.
    await rig.client.welcome();
    expect($(rig, '.ph-code')).not.toBeNull();
  });
});

describe('coming back', () => {
  it('rejoins from a saved session before showing anything else', async () => {
    const rig = start({ saved: { code: CODE, playerId: 'p0', token: 't' } });
    expect(rig.client.rejoinSaved).toHaveBeenCalled();
    expect($(rig, '.ph-splash')).not.toBeNull();
    expect($(rig, '.ph-code, .pp-field--big')).toBeNull();

    await rig.client.welcome(room(), 'p0', true);
    expect($(rig, '.ph-room--lobby')).not.toBeNull();
    expect($(rig, '.ph-custom')).toBeNull();
    expect(rig.device.holdAwake).toHaveBeenLastCalledWith(true);
  });

  it('asks for full screen on the first tap after coming back', async () => {
    const rig = await inRoom();
    expect(rig.device.fullscreen).not.toHaveBeenCalled();
    $(rig, '.ph-stage')!.dispatchEvent(new Event('pointerup', { bubbles: true }));
    $(rig, '.ph-stage')!.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(rig.device.fullscreen).toHaveBeenCalledTimes(1);
  });

  it('falls back to the join screen when the saved room is gone', async () => {
    const rig = start({ saved: { code: CODE, playerId: 'p0', token: 't' } });
    await rig.client.refuse('room-not-found');
    expect($(rig, '.ph-code')).not.toBeNull();
    expect(toasts(rig)).toEqual([]);
  });

  it('lets a QR code for another room win over an old session', () => {
    const rig = start({ code: '111111', saved: { code: CODE, playerId: 'p0', token: 't' } });
    expect(rig.client.rejoinSaved).not.toHaveBeenCalled();
    expect($(rig, '.pp-field--big')).not.toBeNull();
  });

  it('rejoins when the QR code is for the saved room', () => {
    const rig = start({ code: CODE, saved: { code: CODE, playerId: 'p0', token: 't' } });
    expect(rig.client.rejoinSaved).toHaveBeenCalled();
  });
});

describe('customiser', () => {
  async function editing(): Promise<Rig> {
    const rig = start({ code: CODE });
    await joinAs(rig);
    await rig.client.welcome(room({ players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'teal'), player('p2', 'Mateo', 'cobalt', { connected: false })] }));
    return rig;
  }

  it('locks taken colours and shows who holds them', async () => {
    const rig = await editing();
    const swatches = $$<HTMLButtonElement>(rig, '.ph-swatch');
    expect(swatches).toHaveLength(14);
    const taken = swatches.filter((s) => s.classList.contains('is-taken'));
    expect(taken.map((s) => s.getAttribute('aria-label'))).toEqual(['Teal: Priya', 'Cobalt: Mateo']);
    expect(taken.every((s) => s.disabled && s.querySelector('.pp-avatar') !== null)).toBe(true);
    expect($(rig, '.ph-swatch.is-on')?.getAttribute('aria-label')).toBe('Cherry');
  });

  it('claims a colour through the server and moves when the room shows it', async () => {
    const rig = await editing();
    click($(rig, '.ph-swatch[aria-label="Honey"]'));
    expect(rig.client.claimColor).toHaveBeenCalledWith('honey');
    expect($(rig, '.ph-swatch.is-claiming')?.getAttribute('aria-label')).toBe('Honey');
    // A second tap while one claim is out does nothing.
    click($(rig, '.ph-swatch[aria-label="Lime"]'));
    expect(rig.client.claimColor).toHaveBeenCalledTimes(1);

    rig.client.room.set(room({ players: [player('p0', 'Sam', 'honey'), player('p1', 'Priya', 'teal')] }));
    await rig.client.answerClaim(true);
    expect($(rig, '.ph-swatch.is-on')?.getAttribute('aria-label')).toBe('Honey');
    expect($(rig, '.ph-swatch.is-claiming')).toBeNull();
    expect(toasts(rig)).toEqual([]);
  });

  it('handles losing the race for a colour', async () => {
    const rig = await editing();
    click($(rig, '.ph-swatch[aria-label="Honey"]'));
    // Priya got honey first.
    rig.client.room.set(room({ players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'honey')] }));
    await rig.client.answerClaim(false);
    expect(toasts(rig)).toEqual(['Taken']);
    expect($(rig, '.ph-swatch.is-on')?.getAttribute('aria-label')).toBe('Cherry');
    expect($<HTMLButtonElement>(rig, '.ph-swatch[aria-label="Honey: Priya"]')?.disabled).toBe(true);
    expect($<HTMLButtonElement>(rig, '.ph-swatch[aria-label="Teal"]')?.disabled).toBe(false);
  });

  it('sends body, face and hat changes as they are made', async () => {
    const rig = await editing();
    click(byText(rig, '.ph-tab', 'Body'));
    expect($$(rig, '.ph-tile')).toHaveLength(6);
    click($(rig, '.ph-tile[aria-label="star"]'));
    expect(rig.client.update).toHaveBeenLastCalledWith({ avatar: { body: 'star' } });
    expect($(rig, '.ph-tile.is-on')?.getAttribute('aria-label')).toBe('star');

    click(byText(rig, '.ph-tab', 'Face'));
    expect($$(rig, '.ph-tile')).toHaveLength(8);
    click($(rig, '.ph-tile[aria-label="wink"]'));
    expect(rig.client.update).toHaveBeenLastCalledWith({ avatar: { face: 'wink' } });

    click(byText(rig, '.ph-tab', 'Extras'));
    expect($$(rig, '.ph-tile')).toHaveLength(10);
    click($(rig, '.ph-tile[aria-label="tophat"]'));
    expect(rig.client.update).toHaveBeenLastCalledWith({ avatar: { extra: 'tophat' } });
  });

  it('rolls a random look without touching the colour', async () => {
    const rig = await editing();
    click($(rig, '.pp-btn[aria-label="Random"]'));
    const change = rig.client.update.mock.lastCall?.[0] as { avatar: Partial<AvatarSpec> };
    expect(Object.keys(change.avatar).sort()).toEqual(['body', 'extra', 'face']);
    expect(rig.client.claimColor).not.toHaveBeenCalled();
  });

  it('renames, and puts the name back when the server refuses it', async () => {
    const rig = await editing();
    const field = $<HTMLInputElement>(rig, '.ph-custom__name')!;
    field.value = 'Priya';
    field.dispatchEvent(new Event('blur'));
    expect(rig.client.update).toHaveBeenLastCalledWith({ name: 'Priya' });
    rig.client.error('name-taken');
    expect(field.value).toBe('Sam');
    expect(toasts(rig)).toEqual(['Name taken']);
  });

  it('closes to the waiting screen on Done, and reopens from Edit', async () => {
    const rig = await editing();
    click(byText(rig, '.pp-btn', 'Done'));
    expect($(rig, '.ph-custom')).toBeNull();
    expect($(rig, '.ph-room--lobby .ph-room__title')?.textContent).toBe("You're in!");
    click(byText(rig, '.pp-btn', 'Edit'));
    expect($(rig, '.ph-custom')).not.toBeNull();
  });

  it('closes when a game starts', async () => {
    const rig = await editing();
    rig.client.room.set(room({ phase: 'intro', game: { id: 'g', name: 'Flutter Rush' } }));
    expect($(rig, '.ph-custom')).toBeNull();
    expect($(rig, '.ph-room--intro')).not.toBeNull();
  });
});

describe('room screens', () => {
  it('gives only the player-coloured parts the colour: the page stays neutral', async () => {
    const rig = await inRoom();
    expect(rig.root.style.getPropertyValue('--player')).toBe('#F0353D');
    expect(rig.root.classList.contains('pp-surface')).toBe(true);
    expect(rig.root.style.background).toBe('');
  });

  it('shows the controller when the game puts one up, and its own screen when it is taken away', async () => {
    const rig = await inRoom();
    expect(rig.mounts).toHaveLength(1);
    expect($(rig, '.ph-stage')?.classList.contains('has-controller')).toBe(false);

    rig.client.room.set(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' } }));
    rig.screen.set({ template: 'tap', zone: { type: 'tap', id: 'flap' } });
    expect($(rig, '.ph-stage')?.classList.contains('has-controller')).toBe(true);
    expect($(rig, '.ph-own')?.hidden).toBe(true);
    expect($(rig, '.ph-bar')?.hidden).toBe(true);

    rig.screen.set(null);
    expect($(rig, '.ph-stage')?.classList.contains('has-controller')).toBe(false);
    expect($(rig, '.ph-own')?.hidden).toBe(false);
    expect($(rig, '.ph-room--watch .ph-room__title')?.textContent).toBe('Flutter Rush');
  });

  it('has Ready on the intro screen', async () => {
    const rig = await inRoom(room({ phase: 'intro', game: { id: 'g', name: 'Flutter Rush' } }));
    click($(rig, '.ph-ready'));
    expect(rig.client.setReady).toHaveBeenLastCalledWith(true);
    rig.client.room.set(room({ phase: 'intro', game: { id: 'g', name: 'Flutter Rush' }, players: [player('p0', 'Sam', 'cherry', { ready: true })] }));
    expect($(rig, '.ph-ready')?.classList.contains('is-on')).toBe(true);
    click($(rig, '.ph-ready'));
    expect(rig.client.setReady).toHaveBeenLastCalledWith(false);
  });

  it('keeps Ready reachable above a practice controller', async () => {
    const rig = await inRoom(room({ phase: 'intro', game: { id: 'g', name: 'Flutter Rush' } }));
    rig.screen.set({ template: 'tap', zone: { type: 'tap', id: 'flap' } });
    expect($(rig, '.ph-bar')?.hidden).toBe(false);
    expect($(rig, '.ph-bar__game')?.textContent).toBe('Flutter Rush');
    click($(rig, '.ph-bar .ph-ready'));
    expect(rig.client.setReady).toHaveBeenLastCalledWith(true);
  });

  it('tells a late joiner they are in the next round', async () => {
    const rig = await inRoom(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' }, players: [player('p0', 'Sam', 'cherry', { spectating: true })] }));
    expect($(rig, '.ph-room--next .ph-room__title')?.textContent).toBe('Next game');
  });

  it('shows the place and score on results', async () => {
    const rig = await inRoom(
      room({
        phase: 'results',
        game: { id: 'g', name: 'Flutter Rush' },
        players: [player('p0', 'Sam', 'cherry', { score: 7 }), player('p1', 'Priya', 'teal', { score: 10 }), player('p2', 'Jo', 'honey', { score: 3 })],
      }),
    );
    expect($(rig, '.ph-room--results .ph-room__title')?.textContent).toBe('2nd');
    expect($(rig, '.ph-room--results .ph-pill')?.textContent).toBe('7');
  });

  it('picks the screen from the phase', () => {
    const me = player('p0', 'Sam', 'cherry');
    expect(roomKind(room(), me)).toBe('lobby');
    expect(roomKind(room({ phase: 'intro' }), me)).toBe('intro');
    expect(roomKind(room({ phase: 'countdown' }), me)).toBe('watch');
    expect(roomKind(room({ phase: 'playing' }), me)).toBe('watch');
    expect(roomKind(room({ phase: 'results' }), me)).toBe('results');
    expect(roomKind(room({ phase: 'results' }), { ...me, spectating: true })).toBe('next');
  });

  it('follows the room theme', async () => {
    const rig = await inRoom(room({ theme: 'arcade' }));
    expect(document.documentElement.dataset.theme).toBe('arcade');
    expect(rig.audio.setTheme).toHaveBeenLastCalledWith('arcade');
  });

  it('mutes and remembers it', async () => {
    const rig = await inRoom();
    click($(rig, '.ph-iconbtn'));
    expect(rig.audio.setMuted).toHaveBeenLastCalledWith(true);
    expect(rig.device.muted).toBe(true);
    expect($(rig, '.ph-iconbtn')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('counts down in step with the server clock', async () => {
    const rig = await inRoom();
    const game = { id: 'g', name: 'Flutter Rush' };
    rig.client.room.set(room({ phase: 'countdown', game, goAt: rig.client.clock + 2500 }));
    const num = (): string | null => ($(rig, '.ph-count')?.hidden ? null : ($(rig, '.ph-count__num')?.textContent ?? null));
    expect(num()).toBe('3');

    const pass = async (ms: number): Promise<void> => {
      rig.client.clock += ms;
      await vi.advanceTimersByTimeAsync(ms);
    };
    await pass(600);
    expect(num()).toBe('2');
    await pass(1000);
    expect(num()).toBe('1');
    await pass(1000);
    expect(num()).toBe('GO');
    // The host moves on at GO; GO still gets its moment.
    rig.client.room.set(room({ phase: 'playing', game }));
    expect(num()).toBe('GO');
    await pass(1000);
    expect(num()).toBeNull();
    expect(rig.device.vibrate).toHaveBeenCalledTimes(4);
    // It arrived half a second into "3", so that beat is shown without its sound.
    const beats = rig.audio.sfx.mock.calls.map((call) => (call as unknown[])[0]).filter((name) => String(name).startsWith('countdown'));
    expect(beats).toEqual(['countdown-2', 'countdown-1', 'countdown-go']);
  });

  it('sounds every beat when the countdown starts on time', async () => {
    const rig = await inRoom(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' } }));
    rig.screen.set({ template: 'tap', zone: { type: 'tap', id: 'flap' } });
    rig.client.room.set(room({ phase: 'countdown', game: { id: 'g', name: 'Flutter Rush' }, goAt: rig.client.clock + 3300 }));
    expect($(rig, '.ph-count')?.hidden).toBe(true);
    for (let i = 0; i < 9; i++) {
      rig.client.clock += 500;
      await vi.advanceTimersByTimeAsync(500);
    }
    const beats = rig.audio.sfx.mock.calls.map((call) => (call as unknown[])[0]).filter((name) => String(name).startsWith('countdown'));
    expect(beats).toEqual(['countdown-3', 'countdown-2', 'countdown-1', 'countdown-go']);
    expect($(rig, '.ph-count')?.hidden).toBe(true);
    expect($(rig, '.ph-stage')?.classList.contains('has-controller')).toBe(true);
  });

  it('keeps a late joiner out of the countdown: no digits, no beats, no buzz', async () => {
    const game = { id: 'g', name: 'Flutter Rush' };
    const rig = await inRoom(room({ phase: 'playing', game, players: [player('p0', 'Sam', 'cherry', { spectating: true })] }));
    rig.client.room.set(room({ phase: 'countdown', game, goAt: rig.client.clock + 3300, players: [player('p0', 'Sam', 'cherry', { spectating: true })] }));
    for (let i = 0; i < 9; i++) {
      rig.client.clock += 500;
      await vi.advanceTimersByTimeAsync(500);
      expect($(rig, '.ph-count')?.hidden).toBe(true);
    }
    const beats = rig.audio.sfx.mock.calls.map((call) => (call as unknown[])[0]).filter((name) => String(name).startsWith('countdown'));
    expect(beats).toEqual([]);
    expect(rig.device.vibrate).not.toHaveBeenCalled();
    expect($(rig, '.ph-room--next .ph-room__title')?.textContent).toBe('Next game');
  });

  it('counts down in silence under a quiet screen (a resume during Mafia\'s night)', async () => {
    const game = { id: 'g', name: 'Mafia' };
    const rig = await inRoom(room({ phase: 'playing', game }));
    rig.screen.set({ template: 'message', status: { type: 'status', id: 'wait', icon: 'tv' }, quiet: true });
    rig.client.room.set(room({ phase: 'countdown', game, goAt: rig.client.clock + 3300 }));
    const shown: string[] = [];
    for (let i = 0; i < 9; i++) {
      rig.client.clock += 500;
      await vi.advanceTimersByTimeAsync(500);
      const text = $(rig, '.ph-count')?.hidden ? null : ($(rig, '.ph-count__num')?.textContent ?? null);
      if (text && shown.at(-1) !== text) shown.push(text);
    }
    expect(shown).toEqual(['3', '2', '1', 'GO']);
    const beats = rig.audio.sfx.mock.calls.map((call) => (call as unknown[])[0]).filter((name) => String(name).startsWith('countdown'));
    expect(beats).toEqual([]);
    expect(rig.device.vibrate).not.toHaveBeenCalled();
  });

  it('shows Paused over a live controller', async () => {
    const rig = await inRoom(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' } }));
    rig.screen.set({ template: 'tap', zone: { type: 'tap', id: 'flap' } });
    rig.client.room.set(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' }, paused: true }));
    expect(overlay(rig)).toBe('paused');
    expect($(rig, '.ph-stage')?.classList.contains('has-controller')).toBe(true);
    rig.client.room.set(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' } }));
    expect(overlay(rig)).toBeNull();
  });

  it('goes straight to the controller for an entry with no intro or countdown', async () => {
    const rig = await inRoom();
    rig.client.room.set(room({ phase: 'playing', game: { id: 'timer', name: 'Timer' } }));
    rig.screen.set({ template: 'form', body: [] } as unknown as ControllerScreen);
    expect($(rig, '.ph-stage')?.classList.contains('has-controller')).toBe(true);
    expect($(rig, '.ph-bar')?.hidden).toBe(true);
    expect($(rig, '.ph-count')?.hidden).toBe(true);
  });
});

describe('leaving', () => {
  const hold = async (rig: Rig, ms: number): Promise<void> => {
    const el = $(rig, '.ph-hold')!;
    el.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(ms);
    el.dispatchEvent(new Event('pointerup'));
  };

  it('needs a hold', async () => {
    const rig = await inRoom();
    await hold(rig, HOLD_MS - 200);
    expect(rig.client.leave).not.toHaveBeenCalled();
    expect($(rig, '.ph-room--lobby')).not.toBeNull();
  });

  it('leaves for good and goes back to the code step', async () => {
    const rig = await inRoom();
    await hold(rig, HOLD_MS + 50);
    expect(rig.client.leave).toHaveBeenCalledTimes(1);
    expect($(rig, '.ph-code')).not.toBeNull();
    expect($(rig, '.ph-stage')).toBeNull();
    expect(rig.runtime.dispose).toHaveBeenCalled();
    expect(rig.device.holdAwake).toHaveBeenLastCalledWith(false);
  });

  it('waits for the link to come back before leaving, so the server hears about it', async () => {
    const rig = await inRoom();
    rig.client.connection.set({ status: 'reconnecting', attempt: 1 });
    await hold(rig, HOLD_MS + 50);
    expect(rig.client.leave).not.toHaveBeenCalled();
    expect($(rig, '.ph-stage')).not.toBeNull();

    rig.client.connection.set({ status: 'open' });
    expect(rig.client.leave).toHaveBeenCalledTimes(1);
    expect($(rig, '.ph-code')).not.toBeNull();
  });

  it('says so and stays in the room when the link does not come back', async () => {
    const rig = await inRoom();
    rig.client.connection.set({ status: 'reconnecting', attempt: 1 });
    await hold(rig, HOLD_MS + 50);
    await vi.advanceTimersByTimeAsync(LEAVE_WAIT_MS + 50);
    expect(rig.client.leave).not.toHaveBeenCalled();
    expect(toasts(rig)).toEqual(['No signal']);
    expect($(rig, '.ph-stage')).not.toBeNull();
    // Coming back later does not spring a leave the player has stopped expecting.
    rig.client.connection.set({ status: 'open' });
    expect(rig.client.leave).not.toHaveBeenCalled();
  });
});

describe('connection and room states', () => {
  it('says nothing about a blip, and Reconnecting once it lasts', async () => {
    const rig = await inRoom();
    rig.client.connection.set({ status: 'reconnecting', attempt: 0 });
    await vi.advanceTimersByTimeAsync(RECONNECT_NOTICE_MS - 100);
    expect(overlay(rig)).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(overlay(rig)).toBe('link');
    expect($(rig, '.ph-overlay')?.textContent).toBe('Reconnecting');
    // Retries do not restart the wait or flicker the overlay.
    rig.client.connection.set({ status: 'reconnecting', attempt: 1 });
    expect(overlay(rig)).toBe('link');

    rig.client.connection.set({ status: 'open' });
    expect(overlay(rig)).toBeNull();
  });

  it('offers Leave once the link has been down a long while, and a late reconnect still wins', async () => {
    const rig = await inRoom();
    rig.client.connection.set({ status: 'reconnecting', attempt: 0 });
    await vi.advanceTimersByTimeAsync(GIVE_UP_OFFER_MS - 100);
    // Retries along the way do not restart the wait.
    rig.client.connection.set({ status: 'connecting' });
    rig.client.connection.set({ status: 'reconnecting', attempt: 3 });
    expect($(rig, '.ph-overlay .pp-btn')).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(byText(rig, '.ph-overlay .pp-btn', 'Leave')).toBeTruthy();

    // The server comes back before anyone presses it: straight back into the room.
    rig.client.connection.set({ status: 'open' });
    expect(overlay(rig)).toBeNull();
    expect(rig.client.leave).not.toHaveBeenCalled();

    // Down again for good: Leave stops the retries and returns to the join screen.
    rig.client.connection.set({ status: 'reconnecting', attempt: 0 });
    await vi.advanceTimersByTimeAsync(GIVE_UP_OFFER_MS + 50);
    click(byText(rig, '.ph-overlay .pp-btn', 'Leave'));
    expect(rig.client.leave).toHaveBeenCalledTimes(1);
    expect(overlay(rig)).toBeNull();
    // The join screen, with the room and the name already filled in.
    expect($(rig, '.ph-code__input')).toBeNull();
    expect($<HTMLInputElement>(rig, '.pp-field--big')?.value).toBe('Sam');
  });

  it('shows the big screen as reconnecting while the host is away and the phone is fine', async () => {
    const rig = await inRoom(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' } }));
    rig.screen.set({ template: 'tap', zone: { type: 'tap', id: 'flap' } });
    rig.client.room.set(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' }, hostConnected: false }));
    expect(overlay(rig)).toBe('host');
    expect($(rig, '.ph-overlay')?.textContent).toBe('Reconnecting');
    rig.client.room.set(room({ phase: 'playing', game: { id: 'g', name: 'Flutter Rush' } }));
    expect(overlay(rig)).toBeNull();
  });

  it('shows Paused', async () => {
    const rig = await inRoom(room({ phase: 'playing', paused: true }));
    expect(overlay(rig)).toBe('paused');
  });

  it('offers to take the slot back when another tab took over', async () => {
    const rig = await inRoom();
    rig.client.playerId = null;
    rig.client.connection.set({ status: 'replaced' });
    expect(overlay(rig)).toBe('replaced');
    click(byText(rig, '.ph-overlay .pp-btn', 'Use here'));
    expect(rig.client.rejoinSaved).toHaveBeenCalledTimes(2);
    await rig.client.welcome(room(), 'p0', true);
    expect(overlay(rig)).toBeNull();
    expect($(rig, '.ph-room--lobby')).not.toBeNull();
  });

  it('says Removed when kicked, then starts over', async () => {
    const rig = await inRoom();
    rig.client.playerId = null;
    rig.client.connection.set({ status: 'kicked' });
    expect(overlay(rig)).toBe('kicked');
    expect($(rig, '.ph-overlay')?.textContent).toBe('RemovedOK');
    expect($(rig, '.ph-stage')).toBeNull();
    expect(rig.runtime.dispose).toHaveBeenCalled();
    expect(rig.device.holdAwake).toHaveBeenLastCalledWith(false);

    click(byText(rig, '.ph-overlay .pp-btn', 'OK'));
    expect(overlay(rig)).toBeNull();
    expect($(rig, '.ph-code')).not.toBeNull();
  });

  it.each([
    ['host-ended', 'Game over'],
    ['host-timeout', 'Room closed'],
    ['gone', 'Room closed'],
  ] as const)('says the room has closed (%s)', async (reason, title) => {
    const rig = await inRoom();
    rig.client.playerId = null;
    rig.client.connection.set({ status: 'closed', reason });
    expect(overlay(rig)).toBe('closed');
    expect($(rig, '.ph-overlay .pp-title')?.textContent).toBe(title);
    click(byText(rig, '.ph-overlay .pp-btn', 'OK'));
    expect($(rig, '.ph-code')).not.toBeNull();
  });

  it('asks for a reload when the page is older than the server', async () => {
    const rig = start({ code: CODE });
    await joinAs(rig);
    rig.client.connection.set({ status: 'stale' });
    await rig.client.refuse('bad-version');
    expect(overlay(rig)).toBe('stale');
    expect(toasts(rig)).toEqual([]);
    click(byText(rig, '.ph-overlay .pp-btn', 'Reload'));
    expect(rig.device.reload).toHaveBeenCalled();
  });
});

describe('lifecycle', () => {
  it('locks the page down while mounted and cleans up after itself', async () => {
    const rig = await inRoom();
    expect(rig.device.lock).toHaveBeenCalledTimes(1);
    const undo = vi.mocked(rig.device.lock).mock.results[0]!.value as ReturnType<typeof vi.fn>;
    rig.app.dispose();
    expect(undo).toHaveBeenCalled();
    expect(rig.runtime.dispose).toHaveBeenCalled();
    expect(rig.device.holdAwake).toHaveBeenLastCalledWith(false);
    expect(rig.root.children).toHaveLength(0);
    expect(rig.root.classList.contains('ph-app')).toBe(false);
  });
});

describe('device', () => {
  it('holds the screen awake and takes the lock again when the page comes back', async () => {
    const sentinels: Array<{ release: ReturnType<typeof vi.fn>; fire(): void }> = [];
    const request = vi.fn(async () => {
      let onRelease = (): void => {};
      const sentinel = {
        release: vi.fn(async () => onRelease()),
        addEventListener: (_type: string, listener: () => void) => {
          onRelease = listener;
        },
        fire: () => onRelease(),
      };
      sentinels.push(sentinel);
      return sentinel;
    });
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

    const device = browserDevice();
    device.holdAwake(true);
    await flush();
    expect(request).toHaveBeenCalledTimes(1);

    // The browser lets go of it when the page is hidden; showing the page asks again.
    sentinels[0]!.fire();
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);

    // Already held: showing the page again asks for nothing.
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);

    device.holdAwake(false);
    expect(sentinels[1]!.release).toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    device.dispose();
  });

  it('remembers mute', () => {
    const device = browserDevice();
    expect(device.getMuted()).toBe(false);
    device.setMuted(true);
    expect(browserDevice().getMuted()).toBe(true);
    device.setMuted(false);
    expect(browserDevice().getMuted()).toBe(false);
  });

  it('knows when a controller is drawn turned', () => {
    expect(isSideways('gamepad', 390, 844)).toBe(true);
    expect(isSideways('gamepad', 844, 390)).toBe(false);
    expect(isSideways('form', 390, 844)).toBe(false);
    expect(isSideways('tap', 390, 844)).toBe(false);
    expect(isSideways(null, 390, 844)).toBe(false);
  });
});

describe('small helpers', () => {
  it('formats codes and places', () => {
    expect(formatCode('482913')).toBe('482 913');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  });
});

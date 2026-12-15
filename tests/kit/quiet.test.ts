// @vitest-environment happy-dom
// A `quiet` screen (added after the freeze, for Mafia's night): no sound and no
// vibration from the phone while it is up, from taps, parts or buzzes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ControllerScreen } from '../../shared/controller.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import { Store } from '../../client/src/net/clients.ts';

const me: PlayerPublic = {
  id: 'p0',
  name: 'Sam',
  avatar: randomAvatar('sky', () => 0.3),
  connected: true,
  session: 1,
  score: 0,
  wins: 0,
  joinOrder: 0,
  ready: false,
  spectating: false,
};

let runtime: ControllerRuntime;
let mount: HTMLElement;
let send: (payload: HostToPhone) => void;
let sounds: string[];
let buzzes: Array<number | number[]>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  sounds = [];
  buzzes = [];
  const listeners = new Set<(payload: HostToPhone) => void>();
  send = (payload) => {
    for (const listener of [...listeners]) listener(JSON.parse(JSON.stringify(payload)) as HostToPhone);
  };
  mount = document.createElement('div');
  document.body.append(mount);
  const room = new Store<RoomSnapshot | null>({
    code: '123456', phase: 'playing', game: null, goAt: null, paused: false, locked: false,
    theme: 'cute', hostConnected: true, players: [me], now: 0,
  } as RoomSnapshot);
  runtime = createControllerRuntime({
    mount,
    client: {
      onHostMessage(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      sendEvent: () => true,
      inputs: { set() {}, release() {}, releaseAll() {}, resync() {} },
      serverNow: () => 1_000_000,
      me: () => me,
      room,
    },
    audio: { sfx: (name) => sounds.push(name) },
    vibrate: (pattern) => buzzes.push(pattern),
    measure: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    boxOf: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  });
});

afterEach(() => {
  runtime.dispose();
  mount.remove();
  vi.useRealTimers();
});

const tapScreen = (quiet?: boolean): ControllerScreen => ({ template: 'tap', zone: { type: 'tap', id: 'go' }, ...(quiet === undefined ? {} : { quiet }) });

function press(): void {
  const zone = mount.querySelector<HTMLElement>('.ppk-tap')!;
  for (const type of ['pointerdown', 'pointerup']) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, clientX: 10, clientY: 10 });
    zone.dispatchEvent(event);
  }
}

describe('quiet screens', () => {
  it('a normal screen sounds and buzzes on a tap and on a buzz', () => {
    send(['s', tapScreen(), 1]);
    press();
    send(['b', 'turn']);
    expect(sounds.length).toBeGreaterThan(0);
    expect(buzzes.length).toBeGreaterThan(0);
  });

  it('a quiet screen makes no sound and no vibration at all', () => {
    send(['s', tapScreen(true), 1]);
    press();
    send(['b', 'win']);
    send(['b', 'turn']);
    expect(sounds).toEqual([]);
    expect(buzzes).toEqual([]);
  });

  it('stays quiet through a re-send, and speaks again on the next normal screen', () => {
    send(['s', tapScreen(true), 1]);
    send(['s', tapScreen(true), 2]);
    press();
    expect(sounds).toEqual([]);
    send(['s', tapScreen(false), 3]);
    press();
    expect(sounds.length).toBeGreaterThan(0);
  });

  it('a cleared screen is not quiet', () => {
    send(['s', tapScreen(true), 1]);
    send(['s', null, 2]);
    send(['b', 'hit']);
    expect(sounds).toEqual(['hit']);
  });
});

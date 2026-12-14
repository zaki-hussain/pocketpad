// @vitest-environment happy-dom
// The tap zone's two additions after the freeze: `beat` (a pulse in time with
// the TV, counted on the server clock) and `team` (the zone in a team colour).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ControllerScreen, PartEvent, PartId } from '../../shared/controller.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import { Store } from '../../client/src/net/clients.ts';

function player(id: string, name: string): PlayerPublic {
  return {
    id,
    name,
    avatar: randomAvatar('sky', () => 0.3),
    connected: true,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: 0,
    ready: false,
    spectating: false,
  };
}

interface Harness {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  host(payload: HostToPhone): void;
  events: Array<[PartId, PartEvent]>;
  now: { value: number };
}

let open: Harness[] = [];

function start(): Harness {
  const listeners = new Set<(payload: HostToPhone) => void>();
  const room = new Store<RoomSnapshot | null>({
    code: '123456',
    phase: 'playing',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [player('p0', 'Sam')],
    now: 0,
  } as RoomSnapshot);
  const h: Harness = {
    runtime: undefined as unknown as ControllerRuntime,
    mount: document.createElement('div'),
    host: (payload) => {
      const copy = JSON.parse(JSON.stringify(payload)) as HostToPhone;
      for (const listener of [...listeners]) listener(copy);
    },
    events: [],
    now: { value: 1_000_000 },
  };
  document.body.append(h.mount);
  h.runtime = createControllerRuntime({
    mount: h.mount,
    client: {
      onHostMessage(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      sendEvent(partId, event) {
        h.events.push([partId, event]);
        return true;
      },
      inputs: { set() {}, release() {}, releaseAll() {}, resync() {} },
      serverNow: () => h.now.value,
      me: () => room.get()?.players[0] ?? null,
      room,
    },
    measure: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    boxOf: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    vibrate: () => {},
  });
  open.push(h);
  return h;
}

const PULL = (extra: Partial<Extract<ControllerScreen, { template: 'tap' }>['zone']> = {}): ControllerScreen => ({
  template: 'tap',
  zone: { type: 'tap', id: 'pull', ...extra },
});

const ring = (h: Harness): HTMLElement => h.mount.querySelector<HTMLElement>('.ppk-tap__beat')!;
const zone = (h: Harness): HTMLElement => h.mount.querySelector<HTMLElement>('.ppk-tap')!;

/** Moves the server clock and lets animation frames run. */
function advance(h: Harness, ms: number): void {
  for (let t = 0; t < ms; t += 16) {
    h.now.value += 16;
    vi.advanceTimersByTime(16);
  }
}

/** Counts pulses by watching the ring's class being re-added. */
function countPulses(h: Harness, ms: number): number {
  let pulses = 0;
  const el = ring(h);
  const add = el.classList.add.bind(el.classList);
  el.classList.add = (...tokens: string[]) => {
    if (tokens.includes('is-on')) pulses += 1;
    add(...tokens);
  };
  advance(h, ms);
  return pulses;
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

describe('tap zone beat', () => {
  it('has no beat ring showing unless asked', () => {
    const h = start();
    h.host(['s', PULL(), 1]);
    expect(ring(h).hidden).toBe(true);
    expect(countPulses(h, 2000)).toBe(0);
  });

  it('pulses once per beat, on the server clock', () => {
    const h = start();
    h.host(['s', PULL({ beat: { at: h.now.value + 100, everyMs: 500 } }), 1]);
    expect(ring(h).hidden).toBe(false);
    // Beats land at +100, +600, +1100, +1600 within two seconds.
    expect(countPulses(h, 2000)).toBe(4);
  });

  it('follows a new tempo from a patch, and stops when the beat is removed', () => {
    const h = start();
    h.host(['s', PULL({ beat: { at: h.now.value, everyMs: 1000 } }), 1]);
    advance(h, 50);
    h.host(['p', 'pull', { beat: { at: h.now.value + 10, everyMs: 250 } }, 1]);
    expect(countPulses(h, 1000)).toBe(4);
    h.host(['p', 'pull', { beat: null }, 1]);
    expect(ring(h).hidden).toBe(true);
    expect(countPulses(h, 1000)).toBe(0);
  });

  it('stays quiet while disabled', () => {
    const h = start();
    h.host(['s', PULL({ beat: { at: h.now.value, everyMs: 300 }, disabled: true }), 1]);
    expect(countPulses(h, 1500)).toBe(0);
  });

  it('keeps tapping as before: down and up, beat or not', () => {
    const h = start();
    h.host(['s', PULL({ beat: { at: h.now.value, everyMs: 400 } }), 1]);
    const down = new Event('pointerdown', { bubbles: true, cancelable: true });
    Object.assign(down, { pointerId: 1, clientX: 10, clientY: 10 });
    zone(h).dispatchEvent(down);
    const up = new Event('pointerup', { bubbles: true, cancelable: true });
    Object.assign(up, { pointerId: 1, clientX: 10, clientY: 10 });
    zone(h).dispatchEvent(up);
    expect(h.events.map(([, e]) => e.n)).toEqual(['down', 'up']);
  });
});

describe('tap zone team colour', () => {
  it('marks the zone with its team, and clears it again', () => {
    const h = start();
    h.host(['s', PULL({ team: 2 }), 1]);
    expect(zone(h).dataset.team).toBe('2');
    h.host(['p', 'pull', { team: 1 }, 1]);
    expect(zone(h).dataset.team).toBe('1');
    h.host(['p', 'pull', { team: null }, 1]);
    expect(zone(h).dataset.team).toBeUndefined();
  });

  it('survives a re-send after a reconnect', () => {
    const h = start();
    const screen = PULL({ team: 1, beat: { at: h.now.value, everyMs: 500 } });
    h.host(['s', screen, 1]);
    h.host(['s', screen, 2]);
    expect(zone(h).dataset.team).toBe('1');
    expect(ring(h).hidden).toBe(false);
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ControllerScreen, PartEvent, PartId } from '../../shared/controller.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime, isPartRegistered, registerPart } from '../../client/src/controller-kit/index.ts';
import type { Box, ControllerClient, ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import {
  Frame,
  clampInto,
  followOrigin,
  needsRotation,
  ordinal,
  stickValue,
} from '../../client/src/controller-kit/geometry.ts';
import { Store } from '../../client/src/net/clients.ts';

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

describe('Frame', () => {
  it('maps the glass straight through when upright, allowing for the area offset', () => {
    const frame = new Frame({ x: 10, y: 20, width: 800, height: 360 }, false);
    expect([frame.width, frame.height]).toEqual([800, 360]);
    expect(frame.toLocal(110, 70)).toEqual({ x: 100, y: 50 });
    expect(frame.vectorToLocal(5, -7)).toEqual({ x: 5, y: -7 });
    expect(frame.boxToLocal({ x: 60, y: 30, width: 100, height: 40 })).toEqual({ x: 50, y: 10, width: 100, height: 40 });
    expect(frame.stageStyle()).toEqual({ width: '800px', height: '360px', transform: 'none' });
  });

  it('maps the glass through a quarter turn when the stage is drawn rotated', () => {
    // A portrait phone, 390 wide and 844 tall; the stage is 844 x 390.
    const frame = new Frame({ x: 0, y: 0, width: 390, height: 844 }, true);
    expect([frame.width, frame.height]).toEqual([844, 390]);
    // The glass's top-right corner is the stage's top-left.
    expect(frame.toLocal(390, 0)).toEqual({ x: 0, y: 0 });
    expect(frame.toLocal(0, 0)).toEqual({ x: 0, y: 390 });
    expect(frame.toLocal(390, 844)).toEqual({ x: 844, y: 0 });
    expect(frame.toLocal(0, 844)).toEqual({ x: 844, y: 390 });
    // Down the glass is rightwards on the stage; rightwards on the glass is up the stage.
    expect(frame.vectorToLocal(0, 10)).toEqual({ x: 10, y: 0 });
    expect(frame.vectorToLocal(10, 0)).toEqual({ x: 0, y: -10 });
    expect(frame.boxToLocal({ x: 290, y: 100, width: 80, height: 200 })).toEqual({ x: 100, y: 20, width: 200, height: 80 });
    expect(frame.stageStyle()).toEqual({ width: '844px', height: '390px', transform: 'translateX(390px) rotate(90deg)' });
  });

  it('keeps toLocal and the CSS transform in agreement', () => {
    const frame = new Frame({ x: 7, y: 3, width: 390, height: 844 }, true);
    // The transform sends stage (lx, ly) to area (W - ly, lx); toLocal must undo it.
    for (const [lx, ly] of [[0, 0], [100, 50], [844, 390], [420, 195]] as const) {
      const glassX = 7 + (390 - ly);
      const glassY = 3 + lx;
      expect(frame.toLocal(glassX, glassY)).toEqual({ x: lx, y: ly });
    }
  });

  it('rotates only a landscape screen on a portrait area', () => {
    expect(needsRotation('landscape', 390, 844)).toBe(true);
    expect(needsRotation('landscape', 844, 390)).toBe(false);
    expect(needsRotation('portrait', 844, 390)).toBe(false);
    expect(needsRotation('any', 390, 844)).toBe(false);
  });
});

describe('stickValue', () => {
  it('reads exactly zero inside the dead zone', () => {
    expect(stickValue(0, 0, 60)).toEqual({ x: 0, y: 0 });
    expect(stickValue(8, -3, 60)).toEqual({ x: 0, y: 0 });
    expect(stickValue(9, 0, 60, { deadZone: 0.15 })).toEqual({ x: 0, y: 0 });
  });

  it('rises smoothly from the edge of the dead zone to full throw', () => {
    const half = stickValue(0.575 * 60, 0, 60, { deadZone: 0.15 });
    expect(half.x).toBeCloseTo(0.5, 5);
    expect(half.y).toBe(0);
    expect(stickValue(60, 0, 60)).toEqual({ x: 1, y: 0 });
    expect(stickValue(0, -60, 60)).toEqual({ x: 0, y: -1 });
  });

  it('never exceeds length 1, however far the thumb goes', () => {
    for (const [dx, dy] of [[500, 0], [300, 300], [-90, 200], [61, -61]] as const) {
      const v = stickValue(dx, dy, 60);
      expect(Math.hypot(v.x, v.y)).toBeLessThanOrEqual(1 + 1e-9);
    }
    const diagonal = stickValue(300, 300, 60);
    expect(diagonal.x).toBeCloseTo(Math.SQRT1_2, 5);
    expect(diagonal.y).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it('snaps to eight directions at full strength in 8way mode', () => {
    expect(stickValue(40, 8, 60, { mode: '8way' })).toEqual({ x: 1, y: 0 });
    expect(stickValue(-5, -30, 60, { mode: '8way' })).toEqual({ x: 0, y: -1 });
    const diagonal = stickValue(-30, 28, 60, { mode: '8way' });
    expect(diagonal.x).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(diagonal.y).toBeCloseTo(Math.SQRT1_2, 5);
    expect(stickValue(4, 4, 60, { mode: '8way' })).toEqual({ x: 0, y: 0 });
  });

  it('reports x only in horizontal mode', () => {
    expect(stickValue(60, 500, 60, { mode: 'horizontal' })).toEqual({ x: 1, y: 0 });
    expect(stickValue(-200, 0, 60, { mode: 'horizontal' })).toEqual({ x: -1, y: 0 });
    expect(stickValue(5, 60, 60, { mode: 'horizontal' })).toEqual({ x: 0, y: 0 });
  });
});

describe('geometry helpers', () => {
  it('drags the stick centre behind a thumb that leaves the travel', () => {
    expect(followOrigin(100, 100, 30, 0, 60)).toEqual({ x: 100, y: 100 });
    expect(followOrigin(100, 100, 90, 0, 60)).toEqual({ x: 130, y: 100 });
    const moved = followOrigin(0, 0, 0, -120, 60);
    expect(moved.x).toBeCloseTo(0);
    expect(moved.y).toBeCloseTo(-60);
  });

  it('keeps a new stick inside its zone', () => {
    const zone = { x: 10, y: 10, width: 300, height: 200 };
    expect(clampInto(0, 0, zone, 30)).toEqual({ x: 40, y: 40 });
    expect(clampInto(500, 100, zone, 30)).toEqual({ x: 280, y: 100 });
    // A zone with no size yet leaves the point alone.
    expect(clampInto(5, 5, { x: 0, y: 0, width: 0, height: 0 }, 30)).toEqual({ x: 5, y: 5 });
  });

  it('writes finishing places', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  });
});

// ---------------------------------------------------------------------------
// A fake client and page
// ---------------------------------------------------------------------------

function player(id: string, name: string): PlayerPublic {
  return {
    id,
    name,
    avatar: randomAvatar('sky', () => 0.3),
    connected: true,
    session: 1,
    score: 7,
    wins: 0,
    joinOrder: 0,
    ready: false,
    spectating: false,
  };
}

function snapshot(change: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    code: '123456',
    phase: 'playing',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [player('p0', 'Sam'), player('p1', 'Priya')],
    now: 0,
    ...change,
  } as RoomSnapshot;
}

interface Harness {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  host(payload: HostToPhone): void;
  events: Array<[PartId, PartEvent, number]>;
  axes: Array<[PartId, number, number]>;
  released: PartId[];
  counts: { releaseAll: number; releaseAllNow: number; resync: number };
  room: Store<RoomSnapshot | null>;
  sounds: string[];
  buzzes: Array<number | number[]>;
  boxes: Map<string, Box>;
  area: Box;
  now: { value: number };
}

function harness(area: Box = { x: 0, y: 0, width: 844, height: 390 }): Harness {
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
    axes: [],
    released: [],
    counts: { releaseAll: 0, releaseAllNow: 0, resync: 0 },
    room,
    sounds: [],
    buzzes: [],
    boxes: new Map(),
    area,
    now: { value: 1_000_000 },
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
    inputs: {
      set: (partId, x, y) => void out.axes.push([partId, x, y]),
      release: (partId) => void out.released.push(partId),
      releaseAll: (immediately) => {
        out.counts.releaseAll += 1;
        if (immediately) out.counts.releaseAllNow += 1;
      },
      resync: () => void (out.counts.resync += 1),
    },
    serverNow: () => out.now.value,
    me: () => room.get()?.players[0] ?? null,
    room,
  };
  document.body.append(out.mount);
  out.runtime = createControllerRuntime({
    mount: out.mount,
    client,
    audio: { sfx: (name) => out.sounds.push(name) },
    measure: () => out.area,
    // Elements have no layout in the test DOM: boxes on the glass are given by class name.
    boxOf: (el) => {
      for (const [cls, box] of out.boxes) if (el.classList.contains(cls)) return box;
      return { x: 0, y: 0, width: 0, height: 0 };
    },
    vibrate: (pattern) => void out.buzzes.push(pattern),
  });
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

const TANKS: ControllerScreen = {
  template: 'gamepad',
  left: { type: 'joystick', id: 'move' },
  right: [{ type: 'button', id: 'fire', label: 'Fire', icon: 'fire', pips: { filled: 3, total: 3 } }],
  status: { type: 'status', id: 'st', hearts: { filled: 3, total: 3 } },
};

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
// The runtime
// ---------------------------------------------------------------------------

describe('controller runtime', () => {
  it('shows nothing until the host sets a screen, and hides again on null', () => {
    const h = start();
    const root = q(h, '.ppk');
    expect(root.hidden).toBe(true);
    expect(h.runtime.screen.get()).toBeNull();

    const seen: Array<string | null> = [];
    h.runtime.screen.subscribe((screen) => seen.push(screen?.template ?? null));
    h.host(['s', TANKS, 1]);
    expect(root.hidden).toBe(false);
    expect(h.runtime.screen.get()?.template).toBe('gamepad');
    expect(h.runtime.rev).toBe(1);
    expect(h.mount.querySelector('.ppk-stick')).not.toBeNull();
    expect(q(h, '.ppk-btn__label').textContent).toBe('Fire');
    expect(q(h, '.ppk-who').textContent).toContain('Sam');

    h.host(['s', null, 2]);
    expect(root.hidden).toBe(true);
    expect(h.mount.querySelector('.ppk-stick')).toBeNull();
    expect(seen).toEqual(['gamepad', null]);
  });

  it('tags every event with the revision of the screen on show', () => {
    const h = start();
    h.host(['s', TANKS, 4]);
    pointer(q(h, '.ppk-btn'), 'pointerdown', 1);
    vi.advanceTimersByTime(120);
    pointer(q(h, '.ppk-btn'), 'pointerup', 1);
    expect(h.events).toEqual([
      ['fire', { n: 'down' }, 4],
      ['fire', { n: 'up', ms: 120 }, 4],
    ]);
  });

  it('applies a patch for the screen on show and ignores one for another revision', () => {
    const h = start();
    h.host(['s', TANKS, 2]);
    const lit = (): number => h.mount.querySelectorAll('.ppk-btn .ppk-dots .is-on').length;
    expect(lit()).toBe(3);
    h.host(['p', 'fire', { pips: { filled: 1, total: 3 } }, 1]);
    expect(lit()).toBe(3);
    h.host(['p', 'fire', { pips: { filled: 1, total: 3 }, label: 'Reload' }, 2]);
    expect(lit()).toBe(1);
    expect(q(h, '.ppk-btn__label').textContent).toBe('Reload');
    // A patch for a part that is not on the screen is harmless.
    h.host(['p', 'nope', { label: 'x' }, 2]);
  });

  it('removes a prop patched to null: a frozen timer bar runs again', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    h.host([
      's',
      {
        template: 'message',
        status: { type: 'status', id: 'st', title: 'Waiting' },
        timer: { type: 'timer', id: 't', endsAt: 0, durationMs: 10_000, pausedLeftMs: 5_000 },
      },
      1,
    ]);
    const bar = q(h, '.ppk-timer .pp-timerbar');
    expect(bar.style.getPropertyValue('--p')).toBe('0.5000');
    // Frozen: time passing changes nothing.
    h.now.value += 2_000;
    vi.advanceTimersByTime(100);
    expect(bar.style.getPropertyValue('--p')).toBe('0.5000');
    // The SDK restarts it with a new deadline and pausedLeftMs: null.
    h.host(['p', 't', { endsAt: h.now.value + 2_500, pausedLeftMs: null }, 1]);
    expect(bar.style.getPropertyValue('--p')).toBe('0.2500');
    h.now.value += 1_500;
    vi.advanceTimersByTime(100);
    expect(bar.style.getPropertyValue('--p')).toBe('0.1000');
  });

  it('shows a timer as a clock with digits, and swaps look on a patch', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    h.host([
      's',
      {
        template: 'message',
        status: { type: 'status', id: 'st' },
        timer: { type: 'timer', id: 't', endsAt: 0, durationMs: 120_000, pausedLeftMs: 90_000, look: 'clock' },
      },
      1,
    ]);
    const holder = q(h, '.ppk-timer');
    expect(holder.dataset.look).toBe('clock');
    expect(q(h, '.ppk-timer .pp-clock__digits').textContent).toBe('1:30');
    h.host(['p', 't', { endsAt: h.now.value + 45_000, pausedLeftMs: null }, 1]);
    expect(q(h, '.ppk-timer .pp-clock__digits').textContent).toBe('45');
    h.now.value += 2_000;
    vi.advanceTimersByTime(100);
    expect(q(h, '.ppk-timer .pp-clock__digits').textContent).toBe('43');
    // Same place on the screen, other look.
    h.host(['p', 't', { look: 'bar' }, 1]);
    expect(q(h, '.ppk-timer')).toBe(holder);
    expect(holder.querySelector('.pp-clock')).toBeNull();
    expect(holder.querySelector('.pp-timerbar')).not.toBeNull();
  });

  it('keeps the same parts when the same layout is sent again, and uses the new revision', () => {
    const h = start();
    h.host(['s', TANKS, 1]);
    const stick = q(h, '.ppk-stick');
    const button = q(h, '.ppk-btn');
    pointer(button, 'pointerdown', 1);

    const again: ControllerScreen = { ...TANKS, right: [{ ...TANKS.right[0]!, label: 'Shoot' }] } as ControllerScreen;
    h.host(['s', again, 2]);
    expect(q(h, '.ppk-stick')).toBe(stick);
    expect(q(h, '.ppk-btn')).toBe(button);
    expect(q(h, '.ppk-btn__label').textContent).toBe('Shoot');
    // The press that began on revision 1 ends on revision 2, so the host accepts it.
    pointer(button, 'pointerup', 1);
    expect(h.events.map(([, e, rev]) => [e.n, rev])).toEqual([
      ['down', 1],
      ['down', 2],
      ['up', 2],
    ]);
    // The new revision brought a reminder that the button is still held, not a new press.
    expect(h.events[1]![1]).toEqual({ n: 'down', again: true });
    expect(h.runtime.rev).toBe(2);
  });

  it('says again what is held when the same screen comes as a new revision, and only then', () => {
    const h = start();
    h.host(['s', TANKS, 1]);
    const button = q(h, '.ppk-btn');
    h.host(['s', TANKS, 2]); // nothing held: nothing to say
    expect(h.events).toEqual([]);
    pointer(button, 'pointerdown', 1);
    h.host(['s', TANKS, 2]); // the same revision again: the host has not lost anything
    h.host(['s', TANKS, 3]);
    expect(h.events.map(([, e, rev]) => [e, rev])).toEqual([
      [{ n: 'down' }, 2],
      [{ n: 'down', again: true }, 3],
    ]);
  });

  it('rebuilds for a different layout and lets go of what was held', () => {
    const h = start();
    h.host(['s', TANKS, 1]);
    const stick = q(h, '.ppk-stick');
    const before = h.counts.releaseAll;
    h.host(['s', { template: 'tap', zone: { type: 'tap', id: 'flap' } }, 2]);
    expect(h.mount.querySelector('.ppk-stick')).toBeNull();
    expect(stick.isConnected).toBe(false);
    expect(h.mount.querySelector('.ppk-tap')).not.toBeNull();
    expect(h.counts.releaseAll).toBeGreaterThan(before);
  });

  it('draws a landscape screen rotated on a portrait phone, and a form upright', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    h.host(['s', TANKS, 1]);
    const stage = q(h, '.ppk-stage');
    expect(q(h, '.ppk').dataset.rotated).toBe('true');
    expect(stage.style.width).toBe('844px');
    expect(stage.style.height).toBe('390px');
    expect(stage.style.transform).toBe('translateX(390px) rotate(90deg)');

    h.host(['s', { template: 'form', content: { type: 'text', id: 'g', maxLength: 20 } }, 2]);
    expect(q(h, '.ppk').dataset.rotated).toBe('false');
    expect(stage.style.width).toBe('390px');
    expect(stage.style.transform).toBe('none');

    // Turning the phone: the same gamepad now fits without rotating.
    h.host(['s', TANKS, 3]);
    h.area = { x: 0, y: 0, width: 844, height: 390 };
    h.runtime.relayout();
    expect(q(h, '.ppk').dataset.rotated).toBe('false');
    expect(stage.style.width).toBe('844px');
  });

  it('shows a neutral placeholder for a part nobody has built, and takes a late registration', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    // A type no part file registers: by Phase 3 every real type has its part.
    const unbuilt = 'unbuilt' as unknown as 'draw';
    expect(isPartRegistered(unbuilt)).toBe(false);
    const screen: ControllerScreen = {
      template: 'form',
      prompt: { text: 'Draw', icon: 'pencil' },
      content: { type: unbuilt, id: 'pad' },
      action: { type: 'button', id: 'done', label: 'Done' },
    };
    h.host(['s', screen, 1]);
    expect(q(h, '.ppk-missing').dataset.part).toBe('unbuilt');
    expect(q(h, '.ppk-prompt').textContent).toBe('Draw');
    // The rest of the screen still works.
    pointer(q(h, '.ppk-foot .ppk-btn'), 'pointerdown', 1);
    expect(h.events[0]).toEqual(['done', { n: 'down' }, 1]);

    let made = 0;
    registerPart('card', (part) => {
      made += 1;
      const el = document.createElement('div');
      el.className = 'test-card';
      el.textContent = part.text ?? '';
      return {
        el,
        update(next) {
          el.textContent = next.text ?? '';
        },
        destroy() {},
      };
    });
    h.host(['s', { template: 'form', content: { type: 'card', id: 'role', text: 'Mafia' } }, 2]);
    expect(made).toBe(1);
    expect(q(h, '.test-card').textContent).toBe('Mafia');
    h.host(['p', 'role', { text: 'Doctor' }, 2]);
    expect(q(h, '.test-card').textContent).toBe('Doctor');
  });

  it('plays a sound and vibrates on a buzz', () => {
    const h = start();
    h.host(['b', 'hit']);
    h.host(['b', 'win']);
    expect(h.sounds).toEqual(['hit', 'win']);
    expect(h.buzzes).toEqual([60, [30, 60, 30, 60, 90]]);
  });

  it('follows the room: the header shows the new name, and never the session score', () => {
    const h = start();
    h.host(['s', TANKS, 1]);
    const renamed = snapshot();
    renamed.players[0] = { ...renamed.players[0]!, name: 'Sammy', score: 19 };
    h.room.set(renamed);
    expect(q(h, '.ppk-who').textContent).toContain('Sammy');
    // During a game the score that counts is the game's own, on its status part.
    expect(q(h, '.ppk-who').textContent).not.toContain('19');
  });

  it('sends held input again when the big screen comes back', () => {
    const h = start();
    h.host(['s', TANKS, 1]);
    h.room.set(snapshot({ hostConnected: false }));
    expect(h.counts.resync).toBe(0);
    h.room.set(snapshot({ hostConnected: true }));
    expect(h.counts.resync).toBe(1);
    // An ordinary snapshot change does not resend.
    h.room.set(snapshot({ paused: true }));
    expect(h.counts.resync).toBe(1);
  });

  it('lets go of everything when the page is hidden', () => {
    const h = start();
    h.host(['s', TANKS, 1]);
    pointer(q(h, '.ppk-btn'), 'pointerdown', 1);
    pointer(q(h, '.ppk-stick'), 'pointerdown', 2, 100, 100);
    vi.advanceTimersByTime(300);
    window.dispatchEvent(new Event('pagehide'));
    expect(h.events.map(([part, e]) => [part, e.n])).toEqual([
      ['fire', 'down'],
      ['fire', 'up'],
    ]);
    expect(h.released).toContain('move');
    expect(h.counts.releaseAllNow).toBe(1);
    expect(q(h, '.ppk-btn').classList.contains('is-pressed')).toBe(false);
    // The lift that follows is not reported twice.
    pointer(q(h, '.ppk-btn'), 'pointerup', 1);
    expect(h.events).toHaveLength(2);
  });

  it('stops listening and removes itself on dispose', () => {
    const h = start();
    h.host(['s', TANKS, 1]);
    h.runtime.dispose();
    expect(h.mount.querySelector('.ppk')).toBeNull();
    h.host(['s', TANKS, 2]);
    expect(h.runtime.rev).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

describe('big button', () => {
  const screen = (button: object): ControllerScreen =>
    ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'b', label: 'Go', ...button }],
    }) as ControllerScreen;

  it('reports how long it was held and ignores a second finger', () => {
    const h = start();
    h.host(['s', screen({}), 1]);
    const el = q(h, '.ppk-btn');
    pointer(el, 'pointerdown', 1);
    expect(el.classList.contains('is-pressed')).toBe(true);
    pointer(el, 'pointerdown', 2);
    pointer(el, 'pointerup', 2);
    vi.advanceTimersByTime(640);
    pointer(el, 'pointerup', 1);
    expect(h.events).toEqual([
      ['b', { n: 'down' }, 1],
      ['b', { n: 'up', ms: 640 }, 1],
    ]);
    expect(el.classList.contains('is-pressed')).toBe(false);
    expect(h.sounds).toEqual(['tap']);
  });

  it('ends the press on pointercancel', () => {
    const h = start();
    h.host(['s', screen({}), 1]);
    pointer(q(h, '.ppk-btn'), 'pointerdown', 1);
    pointer(q(h, '.ppk-btn'), 'pointercancel', 1);
    expect(h.events.map(([, e]) => e.n)).toEqual(['down', 'up']);
  });

  it('does nothing while disabled, and lets go when it becomes disabled', () => {
    const h = start();
    h.host(['s', screen({ disabled: true }), 1]);
    pointer(q(h, '.ppk-btn'), 'pointerdown', 1);
    expect(h.events).toEqual([]);
    h.host(['p', 'b', { disabled: null }, 1]);
    pointer(q(h, '.ppk-btn'), 'pointerdown', 1);
    h.host(['p', 'b', { disabled: true }, 1]);
    expect(h.events.map(([, e]) => e.n)).toEqual(['down', 'up']);
  });

  it('locks for its cooldown after a tap', () => {
    const h = start();
    h.host(['s', screen({ cooldownMs: 1000 }), 1]);
    const el = q(h, '.ppk-btn');
    pointer(el, 'pointerdown', 1);
    pointer(el, 'pointerup', 1);
    expect(el.classList.contains('is-cooling')).toBe(true);
    vi.advanceTimersByTime(600);
    pointer(el, 'pointerdown', 1);
    pointer(el, 'pointerup', 1);
    expect(h.events).toHaveLength(2);
    vi.advanceTimersByTime(500);
    expect(el.classList.contains('is-cooling')).toBe(false);
    pointer(el, 'pointerdown', 1);
    expect(h.events).toHaveLength(3);
  });

  it('fills its charge meter while held and starts the cooldown on release', () => {
    const h = start();
    h.host(['s', screen({ chargeMs: 800, cooldownMs: 500 }), 1]);
    const el = q(h, '.ppk-btn');
    const fill = q(h, '.ppk-btn__charge i');
    pointer(el, 'pointerdown', 1);
    expect(el.classList.contains('is-cooling')).toBe(false);
    vi.advanceTimersByTime(400);
    expect(Number(/scaleX\(([\d.]+)\)/.exec(fill.style.transform)![1])).toBeGreaterThan(0.4);
    vi.advanceTimersByTime(500);
    expect(el.classList.contains('is-charged')).toBe(true);
    pointer(el, 'pointerup', 1);
    expect(h.events[1]).toEqual(['b', { n: 'up', ms: 900 }, 1]);
    expect(el.classList.contains('is-cooling')).toBe(true);
    expect(fill.style.transform).toBe('scaleX(0.000)');
  });

  it('holds its cooldowns while the game is paused or the big screen is away', () => {
    const h = start();
    h.host(['s', screen({ cooldownMs: 1000 }), 1]);
    const el = q(h, '.ppk-btn');
    pointer(el, 'pointerdown', 1);
    pointer(el, 'pointerup', 1);
    vi.advanceTimersByTime(400);
    h.room.set(snapshot({ paused: true }));
    vi.advanceTimersByTime(5000);
    h.room.set(snapshot({ paused: false }));
    // 400 ms of the cooldown have run; the pause did not count.
    expect(el.classList.contains('is-cooling')).toBe(true);
    vi.advanceTimersByTime(500);
    expect(el.classList.contains('is-cooling')).toBe(true);
    h.room.set(snapshot({ hostConnected: false }));
    vi.advanceTimersByTime(3000);
    h.room.set(snapshot());
    vi.advanceTimersByTime(150);
    expect(el.classList.contains('is-cooling')).toBe(false);

    // A cooldown the game set on the server clock stands still too.
    h.host(['s', screen({ cooldownUntil: h.now.value + 2000 }), 2]);
    const again = q(h, '.ppk-btn');
    // The server's clock and the page's run together.
    const run = (ms: number): void => {
      for (let t = 0; t < ms; t += 50) {
        h.now.value += 50;
        vi.advanceTimersByTime(50);
      }
    };
    h.room.set(snapshot({ paused: true }));
    run(4000);
    h.room.set(snapshot());
    run(1500);
    expect(again.classList.contains('is-cooling')).toBe(true);
    run(600);
    expect(again.classList.contains('is-cooling')).toBe(false);
  });

  it('honours a cooldown the game set on the server clock', () => {
    const h = start();
    h.host(['s', screen({ cooldownUntil: h.now.value + 2000 }), 1]);
    const el = q(h, '.ppk-btn');
    expect(el.classList.contains('is-cooling')).toBe(true);
    pointer(el, 'pointerdown', 1);
    expect(h.events).toEqual([]);
    h.now.value += 2100;
    vi.advanceTimersByTime(50);
    pointer(el, 'pointerdown', 1);
    expect(h.events).toHaveLength(1);
  });
});

describe('joystick', () => {
  it('centres under the thumb and reports the offset, upright', () => {
    const h = start({ x: 0, y: 0, width: 844, height: 390 });
    h.boxes.set('ppk-stick', { x: 10, y: 50, width: 400, height: 300 });
    h.host(['s', TANKS, 1]);
    const el = q(h, '.ppk-stick');
    // Travel is 27% of the zone's short side, capped at 78.
    pointer(el, 'pointerdown', 1, 200, 200);
    expect(h.axes.at(-1)).toEqual(['move', 0, 0]);
    expect(el.classList.contains('is-idle')).toBe(false);
    pointer(el, 'pointermove', 1, 278, 200);
    expect(h.axes.at(-1)).toEqual(['move', 1, 0]);
    pointer(el, 'pointermove', 1, 200, 122);
    expect(h.axes.at(-1)).toEqual(['move', 0, -1]);
    // Half-way out on the diagonal: both axes, well short of full.
    pointer(el, 'pointermove', 1, 228, 228);
    const [, x, y] = h.axes.at(-1)!;
    expect(x).toBeCloseTo(y, 5);
    expect(x).toBeGreaterThan(0.2);
    expect(Math.hypot(x, y)).toBeLessThan(0.6);
    pointer(el, 'pointerup', 1);
    expect(h.released).toEqual(['move']);
    expect(el.classList.contains('is-idle')).toBe(true);
  });

  it('follows a thumb that overshoots, so reversing is immediate', () => {
    const h = start();
    h.boxes.set('ppk-stick', { x: 0, y: 0, width: 400, height: 300 });
    h.host(['s', TANKS, 1]);
    const el = q(h, '.ppk-stick');
    pointer(el, 'pointerdown', 1, 150, 150);
    pointer(el, 'pointermove', 1, 350, 150);
    expect(h.axes.at(-1)).toEqual(['move', 1, 0]);
    // 200 px out with 78 of travel: the centre is now 78 behind the thumb, so 78 back is centre.
    pointer(el, 'pointermove', 1, 272, 150);
    expect(h.axes.at(-1)).toEqual(['move', 0, 0]);
    pointer(el, 'pointermove', 1, 194, 150);
    expect(h.axes.at(-1)).toEqual(['move', -1, 0]);
  });

  it('maps the thumb through the rotation on a portrait phone', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    // Where the stick zone sits on the glass when the stage is drawn rotated.
    h.boxes.set('ppk-stick', { x: 20, y: 20, width: 320, height: 400 });
    h.host(['s', TANKS, 1]);
    expect(q(h, '.ppk').dataset.rotated).toBe('true');
    const el = q(h, '.ppk-stick');
    pointer(el, 'pointerdown', 1, 180, 220);
    // Down the glass is "right" for a player holding the phone sideways.
    pointer(el, 'pointermove', 1, 180, 298);
    expect(h.axes.at(-1)).toEqual(['move', 1, 0]);
    // Back to where it started, then rightwards on the glass: "up".
    pointer(el, 'pointermove', 1, 180, 220);
    pointer(el, 'pointermove', 1, 258, 220);
    expect(h.axes.at(-1)).toEqual(['move', 0, -1]);
    pointer(el, 'pointermove', 1, 180, 220);
    pointer(el, 'pointermove', 1, 180, 142);
    expect(h.axes.at(-1)).toEqual(['move', -1, 0]);
    pointer(el, 'pointermove', 1, 180, 220);
    pointer(el, 'pointermove', 1, 102, 220);
    expect(h.axes.at(-1)).toEqual(['move', 0, 1]);
  });

  it('works together with a button under another finger', () => {
    const h = start();
    h.boxes.set('ppk-stick', { x: 0, y: 0, width: 400, height: 300 });
    h.host(['s', TANKS, 1]);
    const stick = q(h, '.ppk-stick');
    const button = q(h, '.ppk-btn');
    pointer(stick, 'pointerdown', 1, 200, 150);
    pointer(stick, 'pointermove', 1, 278, 150);
    pointer(button, 'pointerdown', 2, 700, 200);
    // Another finger landing in the zone, or the button finger moving, does not disturb the stick.
    pointer(stick, 'pointerdown', 3, 50, 50);
    pointer(stick, 'pointermove', 2, 0, 0);
    pointer(stick, 'pointerup', 3);
    expect(h.axes.at(-1)).toEqual(['move', 1, 0]);
    expect(h.released).toEqual([]);
    pointer(button, 'pointerup', 2);
    expect(h.events.map(([part, e]) => [part, e.n])).toEqual([
      ['fire', 'down'],
      ['fire', 'up'],
    ]);
    pointer(stick, 'pointermove', 1, 200, 228);
    expect(h.axes.at(-1)).toEqual(['move', 0, 1]);
    pointer(stick, 'pointercancel', 1);
    expect(h.released).toEqual(['move']);
  });

  it('stands in for tilt as a left-right stick', () => {
    const h = start();
    h.boxes.set('ppk-stick', { x: 0, y: 0, width: 400, height: 300 });
    h.host([
      's',
      { template: 'gamepad', left: { type: 'tilt', id: 'steer' }, right: [{ type: 'button', id: 'go', label: 'Go' }] },
      1,
    ]);
    const el = q(h, '.ppk-stick');
    expect(el.dataset.mode).toBe('horizontal');
    pointer(el, 'pointerdown', 1, 200, 150);
    pointer(el, 'pointermove', 1, 122, 290);
    expect(h.axes.at(-1)).toEqual(['steer', -1, 0]);
  });
});

describe('tap zone', () => {
  it('reports every touch, and the lift when the last finger leaves', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    h.host(['s', { template: 'tap', zone: { type: 'tap', id: 'flap' } }, 1]);
    expect(q(h, '.ppk').dataset.rotated).toBe('false');
    const el = q(h, '.ppk-tap');
    pointer(el, 'pointerdown', 1);
    vi.advanceTimersByTime(50);
    pointer(el, 'pointerdown', 2);
    pointer(el, 'pointerup', 1);
    vi.advanceTimersByTime(50);
    pointer(el, 'pointerup', 2);
    expect(h.events).toEqual([
      ['flap', { n: 'down' }, 1],
      ['flap', { n: 'down' }, 1],
      ['flap', { n: 'up', ms: 100 }, 1],
    ]);
  });

  it('ignores touches while disabled', () => {
    const h = start();
    h.host(['s', { template: 'tap', zone: { type: 'tap', id: 'flap', disabled: true } }, 1]);
    pointer(q(h, '.ppk-tap'), 'pointerdown', 1);
    expect(h.events).toEqual([]);
  });
});

describe('status panel', () => {
  it('shows hearts, place and score, as a strip and at full size', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st', title: 'Out', place: 4, tone: 'bad', score: 3, hearts: { filled: 1, total: 3 } } }, 1]);
    const full = q(h, '.ppk-status--full');
    expect(full.dataset.tone).toBe('bad');
    expect(q(h, '.ppk-status__place').textContent).toBe('4th');
    expect(q(h, '.ppk-status__title').textContent).toBe('Out');
    expect(full.querySelectorAll('.pp-meter .pp-icon').length).toBe(3);
    expect(full.querySelectorAll('.pp-meter .is-empty').length).toBe(2);
    h.host(['p', 'st', { title: 'Winner', place: 1, tone: 'good', hearts: null }, 1]);
    expect(q(h, '.ppk-status__place').textContent).toBe('1st');
    expect(full.querySelector('.pp-meter')).toBeNull();

    h.host(['s', TANKS, 2]);
    expect(h.mount.querySelector('.ppk-status--strip')).not.toBeNull();
  });

  it('shows a list of icons after the main one, and drops them on a null patch', () => {
    const h = start({ x: 0, y: 0, width: 390, height: 844 });
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st', icon: 'crown', icons: ['shield', 'triple', 'bolt'] } }, 1]);
    expect(h.mount.querySelectorAll('.ppk-status__icon')).toHaveLength(4);
    h.host(['p', 'st', { icons: null }, 1]);
    expect(h.mount.querySelectorAll('.ppk-status__icon')).toHaveLength(1);
  });
});

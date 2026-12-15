// @vitest-environment happy-dom
//
// The tilt part: the orientation maths for every way of holding the phone, and
// the part itself on the real runtime, with readings dispatched as
// deviceorientation events and the browser's secure context, permission API
// and rotation stubbed per test.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ControllerScreen, TiltPart } from '../../shared/controller.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { Box, ControllerClient, ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import {
  CENTRE_SAMPLES,
  DEFAULT_MAX_ANGLE,
  OneEuroFilter,
  STEER_KEY,
  TILT_DEAD_ZONE,
  TILT_FULL_AT,
  TILT_WAIT_MS,
  WHEEL_TURN_DEG,
  heldAngle,
  holdAngles,
  normAngle,
  pictureAngle,
  pictureAxes,
  resetTiltPage,
  screenAngle,
  tiltValue,
  worldUp,
  wrapDeg,
} from '../../client/src/controller-kit/tilt.ts';
import type { Vec3 } from '../../client/src/controller-kit/tilt.ts';
import { Store } from '../../client/src/net/clients.ts';

// ---------------------------------------------------------------------------
// Holds: what a phone held a given way reports
// ---------------------------------------------------------------------------

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/**
 * "Up" in device axes for a phone whose picture is turned `phi` degrees
 * anticlockwise, tipped back so the picture's top edge is `pitch` degrees above
 * lying flat, then with its right edge `roll` degrees below level.
 */
function upFor(phi: number, pitch: number, roll: number): Vec3 {
  const { right, up } = pictureAxes(phi);
  const r = roll * RAD;
  const p = pitch * RAD;
  // Normal out of the glass is +z.
  return {
    x: -Math.sin(r) * right.x + Math.cos(r) * (Math.sin(p) * up.x),
    y: -Math.sin(r) * right.y + Math.cos(r) * (Math.sin(p) * up.y),
    z: Math.cos(r) * Math.cos(p),
  };
}

/** The beta and gamma a spec-following browser reports for "up" in device axes (beta in [-180, 180), gamma in [-90, 90)). */
function anglesFor(up: Vec3): { beta: number; gamma: number } {
  const y = Math.max(-1, Math.min(1, up.y));
  if (up.z >= 0) return { beta: Math.asin(y) * DEG, gamma: Math.atan2(-up.x, up.z) * DEG };
  return { beta: wrapDeg(180 - Math.asin(y) * DEG), gamma: Math.atan2(up.x, -up.z) * DEG };
}

const readingFor = (phi: number, pitch: number, roll: number): { beta: number; gamma: number } => anglesFor(upFor(phi, pitch, roll));

const close = (a: Vec3, b: Vec3): void => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
  expect(a.z).toBeCloseTo(b.z, 6);
};

describe('orientation maths', () => {
  it('turns beta and gamma into "up" in device axes', () => {
    close(worldUp(0, 0), { x: 0, y: 0, z: 1 }); // flat on a table
    close(worldUp(90, 0), { x: 0, y: 1, z: 0 }); // upright, portrait
    // Right edge tipped down: up leans towards the device's left.
    expect(worldUp(0, 30).x).toBeCloseTo(-0.5, 6);
    // Top edge lifted: up leans towards the device's top.
    expect(worldUp(30, 0).y).toBeCloseTo(0.5, 6);
    // Upright in landscape with the top to the left: the device's right edge points up.
    close(worldUp(0, -90), { x: 1, y: 0, z: 0 });
  });

  it('knows how the picture is turned on the device', () => {
    expect(pictureAngle(0, false)).toBe(0);
    // The kit draws the stage a quarter turn clockwise on a portrait screen: top to the left.
    expect(pictureAngle(0, true)).toBe(90);
    expect(pictureAngle(90, false)).toBe(90);
    expect(pictureAngle(-90, false)).toBe(270);
    expect(pictureAngle(180, true)).toBe(270);
    expect(normAngle(-450)).toBe(270);
    expect(wrapDeg(190)).toBe(-170);
    expect(wrapDeg(-180)).toBe(-180);
    close(pictureAxes(90).right, { x: 0, y: -1, z: 0 });
    close(pictureAxes(90).up, { x: 1, y: 0, z: 0 });
    close(pictureAxes(270).right, { x: 0, y: 1, z: 0 });
  });

  it('reads back roll and pitch for every way round, upright, tipped back and nearly flat', () => {
    for (const phi of [0, 90, 180, 270]) {
      for (const pitch of [5, 25, 45, 70, 88, 100]) {
        for (const roll of [-45, -20, -3, 0, 8, 30, 60]) {
          const { beta, gamma } = readingFor(phi, pitch, roll);
          expect(beta).toBeGreaterThanOrEqual(-180);
          expect(beta).toBeLessThan(180);
          expect(Math.abs(gamma)).toBeLessThanOrEqual(90);
          const read = holdAngles(worldUp(beta, gamma), phi);
          expect(read.roll).toBeCloseTo(roll, 6);
          expect(read.pitch).toBeCloseTo(pitch, 6);
        }
      }
    }
  });

  it('steers like a wheel: upright with the top to the left, beta is the turn', () => {
    // Turning clockwise as the player sees it is steering right.
    for (const turn of [-30, -10, 0, 12, 30]) {
      const read = holdAngles(worldUp(turn, -90), 90);
      expect(read.roll).toBeCloseTo(turn, 6);
      expect(read.pitch).toBeCloseTo(90, 6);
    }
    // Top to the right (picture turned 270): the same turn reads through gamma's other side.
    const right = holdAngles(worldUp(-20, 90 - 1e-9), 270);
    expect(right.roll).toBeCloseTo(20, 4);
  });

  it('follows the hands when the picture is reported the wrong way round', () => {
    // The picture claims top-left (90), but gravity says the top is clearly at the bottom.
    const upsideDown = upFor(270, 60, 10);
    const held = heldAngle(90, upsideDown, false);
    expect(held).toEqual({ phi: 270, flipped: true });
    expect(holdAngles(upsideDown, held.phi).roll).toBeCloseTo(10, 6);
    // Lying flat says nothing either way: the report stands, and so does an earlier flip.
    expect(heldAngle(90, upFor(90, 2, 10), false)).toEqual({ phi: 90, flipped: false });
    expect(heldAngle(90, upFor(270, 2, 10), true)).toEqual({ phi: 270, flipped: true });
    // Turned back the right way: the flip undoes itself.
    expect(heldAngle(90, upFor(90, 60, 0), true)).toEqual({ phi: 90, flipped: false });
    // Hard turns of a normal hold never flip it.
    expect(heldAngle(90, upFor(90, 80, 70), false).flipped).toBe(false);
  });

  it('turns degrees into the joystick contract', () => {
    expect(tiltValue(0, 0, 'x', 30)).toEqual({ x: 0, y: 0 });
    expect(tiltValue(30 * TILT_DEAD_ZONE, 0, 'x', 30)).toEqual({ x: 0, y: 0 });
    expect(tiltValue(30, 25, 'x', 30)).toEqual({ x: 1, y: 0 });
    expect(tiltValue(-80, 0, 'x', 30)).toEqual({ x: -1, y: 0 });
    expect(tiltValue(15, 0, 'x', 30).x).toBeCloseTo((0.5 - TILT_DEAD_ZONE) / (TILT_FULL_AT - TILT_DEAD_ZONE), 9);
    // Just short of maxAngle already reads as full, so full lock is easy to hold.
    expect(tiltValue(30 * TILT_FULL_AT, 0, 'x', 30)).toEqual({ x: 1, y: 0 });
    expect(tiltValue(-30 * TILT_FULL_AT + 0.5, 0, 'x', 30).x).toBeGreaterThan(-1);
    expect(tiltValue(10, 0, 'x', 20).x).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 9);
    // Two axes: y is down-positive (the top edge raised), and the length never passes 1.
    expect(tiltValue(0, -30, 'xy', 30)).toEqual({ x: 0, y: -1 });
    const corner = tiltValue(60, 60, 'xy', 30);
    expect(Math.hypot(corner.x, corner.y)).toBeCloseTo(1, 9);
    expect(corner.x).toBeCloseTo(Math.SQRT1_2, 9);
    expect(tiltValue(1, -1, 'xy', 30)).toEqual({ x: 0, y: 0 });
  });

  it('smooths a steady hold without dragging behind a turn', () => {
    const filter = new OneEuroFilter();
    // Hand tremor of ±0.6 degrees around 12: the output barely moves.
    const steady: number[] = [];
    for (let i = 0; i < 120; i++) steady.push(filter.next(12 + (i % 2 ? 0.6 : -0.6), i * 16));
    const tail = steady.slice(60);
    expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(0.35);
    // A quick turn (to 30 degrees in 100 ms) is followed closely.
    filter.reset();
    let out = 0;
    let t = 0;
    for (let a = 0; a <= 30; a += 30 / 6) out = filter.next(a, (t += 16));
    expect(out).toBeGreaterThan(24);
    // And it settles on the new value within a few tenths of a second.
    for (let i = 0; i < 15; i++) out = filter.next(30, (t += 16));
    expect(out).toBeCloseTo(30, 0);
  });
});

// ---------------------------------------------------------------------------
// The part on the runtime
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

interface Harness {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  host(payload: HostToPhone): void;
  axes: Array<[string, number, number]>;
  released: string[];
  /** What the host holds for each part now: the last value sent, or zero after a release. */
  now: Map<string, [number, number]>;
  sounds: string[];
  boxes: Map<string, Box>;
}

const LANDSCAPE: Box = { x: 0, y: 0, width: 844, height: 390 };
const PORTRAIT: Box = { x: 0, y: 0, width: 390, height: 844 };

let open: Harness[] = [];

function start(area: Box = LANDSCAPE): Harness {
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
  const out: Harness = {
    runtime: undefined as unknown as ControllerRuntime,
    mount: document.createElement('div'),
    host: (payload) => {
      const copy = JSON.parse(JSON.stringify(payload)) as HostToPhone;
      for (const listener of [...listeners]) listener(copy);
    },
    axes: [],
    released: [],
    now: new Map(),
    sounds: [],
    boxes: new Map([
      ['ppk-stick', { x: 0, y: 0, width: 400, height: 300 }],
      ['ppk-tilt', { x: 0, y: 0, width: 400, height: 300 }],
    ]),
  };
  const client: ControllerClient = {
    onHostMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sendEvent: () => true,
    inputs: {
      set: (partId, x, y) => {
        out.axes.push([partId, x, y]);
        out.now.set(partId, [x, y]);
      },
      release: (partId) => {
        out.released.push(partId);
        out.now.set(partId, [0, 0]);
      },
      releaseAll: () => {},
      resync: () => {},
    },
    serverNow: () => 0,
    me: () => room.get()?.players[0] ?? null,
    room,
  };
  document.body.append(out.mount);
  out.runtime = createControllerRuntime({
    mount: out.mount,
    client,
    audio: { sfx: (name) => out.sounds.push(name) },
    measure: () => area,
    boxOf: (el) => {
      for (const [cls, box] of out.boxes) if (el.classList.contains(cls)) return box;
      return { x: 0, y: 0, width: 0, height: 0 };
    },
    vibrate: () => {},
  });
  open.push(out);
  return out;
}

const kart = (tilt: Partial<TiltPart> = {}): ControllerScreen => ({
  template: 'gamepad',
  left: { type: 'tilt', id: 'steer', ...tilt },
  right: [
    { type: 'button', id: 'go', label: 'Go', icon: 'go' },
    { type: 'button', id: 'brake', label: 'Brake', icon: 'brake', variant: 'secondary' },
  ],
});

const q = (h: Harness, selector: string): HTMLElement => {
  const el = h.mount.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
};
const mode = (h: Harness): string | undefined => q(h, '.ppk-tilt').dataset.mode;
const shown = (h: Harness, selector: string): boolean => {
  const el = h.mount.querySelector<HTMLElement>(selector);
  return el !== null && !el.hidden;
};
const held = (h: Harness): [number, number] => h.now.get('steer') ?? [0, 0];
const last = (h: Harness): [number, number] => {
  const entry = h.axes.at(-1);
  return entry ? [entry[1], entry[2]] : [0, 0];
};

/** One deviceorientation event, as the browser fires it. */
function reading(beta: number | null, gamma: number | null): void {
  const event = new Event('deviceorientation');
  Object.assign(event, { alpha: beta === null ? null : 0, beta, gamma, absolute: false });
  window.dispatchEvent(event);
}

/** Readings 16 ms apart, as a phone sends them. */
function feed(angles: { beta: number; gamma: number }, count = 25): void {
  for (let i = 0; i < count; i++) {
    vi.advanceTimersByTime(16);
    reading(angles.beta, angles.gamma);
  }
}

function pointer(el: Element, type: string, id: number, x = 0, y = 0): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: id, clientX: x, clientY: y });
  el.dispatchEvent(event);
}

/** A secure page whose browser has the orientation API (Android, or a desktop). */
function secure(api: object = {}): void {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('DeviceOrientationEvent', api);
}

/** An iPhone: a secure page whose browser wants a tap before asking for motion. */
function iphone(answer: (fromTap: boolean) => Promise<string>): { calls: number } {
  const seen = { calls: 0 };
  let tapping = false;
  secure({
    requestPermission: () => {
      seen.calls += 1;
      return answer(tapping);
    },
  });
  // A click on a button inside the part is a tap.
  document.addEventListener('click', () => (tapping = true), { capture: true });
  document.addEventListener('click', () => setTimeout(() => (tapping = false), 0));
  return seen;
}

const noTap = (): Promise<string> => Promise.reject(new Error('NotAllowedError: requires a user gesture'));

/** Lets promise callbacks run. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** Starts a phone held at a hold and lets tilt go live, centred there. */
function goLive(h: Harness, centre: { beta: number; gamma: number }): void {
  feed(centre, CENTRE_SAMPLES + 2);
  expect(mode(h)).toBe('tilt');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  resetTiltPage();
  localStorage.clear();
  vi.stubGlobal('orientation', 90);
});

afterEach(() => {
  for (const h of open) {
    h.runtime.dispose();
    h.mount.remove();
  }
  open = [];
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('tilt: falling back to the stick', () => {
  it('shows a left-right stick at once on a plain HTTP page, with no prompt and no switch', () => {
    vi.stubGlobal('isSecureContext', false);
    const h = start();
    h.host(['s', kart(), 1]);
    expect(mode(h)).toBe('stick');
    expect(q(h, '.ppk-stick').dataset.mode).toBe('horizontal');
    expect(shown(h, '.ppk-tilt__ask')).toBe(false);
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
    expect(shown(h, '.ppk-tilt__view')).toBe(false);
    // Readings are not even listened to.
    feed(readingFor(90, 50, 20));
    expect(mode(h)).toBe('stick');
    expect(h.axes).toEqual([]);
    // The stick steers, with the tilt part's id.
    const stick = q(h, '.ppk-stick');
    pointer(stick, 'pointerdown', 1, 200, 150);
    pointer(stick, 'pointermove', 1, 122, 290);
    expect(h.axes.at(-1)).toEqual(['steer', -1, 0]);
  });

  it('shows a full stick for two axes', () => {
    vi.stubGlobal('isSecureContext', false);
    const h = start();
    h.host(['s', kart({ axes: 'xy' }), 1]);
    expect(q(h, '.ppk-stick').dataset.mode).toBe('analog');
  });

  it('shows the stick at once on a browser with no orientation API', () => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('DeviceOrientationEvent', undefined);
    const h = start();
    h.host(['s', kart(), 1]);
    expect(mode(h)).toBe('stick');
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
  });

  it('waits a moment for a first reading, then falls back without a switch', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    expect(mode(h)).toBe('wait');
    expect(shown(h, '.ppk-tilt__view')).toBe(true);
    expect(h.mount.querySelector('.ppk-stick')).toBeNull();
    vi.advanceTimersByTime(TILT_WAIT_MS - 10);
    expect(mode(h)).toBe('wait');
    vi.advanceTimersByTime(20);
    expect(mode(h)).toBe('stick');
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
    // The next screen on this page goes straight to the stick.
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st' } }, 2]);
    h.host(['s', kart(), 3]);
    expect(mode(h)).toBe('stick');
  });

  it('falls back at once when the browser reports an empty reading', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    reading(null, null);
    expect(mode(h)).toBe('stick');
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
  });

  it('lets a sensor that wakes up late take over an untouched fallback', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    vi.advanceTimersByTime(TILT_WAIT_MS + 10);
    expect(mode(h)).toBe('stick');
    goLive(h, readingFor(90, 50, 0));
    expect(h.mount.querySelector('.ppk-stick')).toBeNull();
  });

  it('keeps a fallback stick the player is using, and offers tilt once it works', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    vi.advanceTimersByTime(TILT_WAIT_MS + 10);
    pointer(q(h, '.ppk-stick'), 'pointerdown', 1, 200, 150);
    pointer(q(h, '.ppk-stick'), 'pointerup', 1, 200, 150);
    feed(readingFor(90, 50, 0), 5);
    expect(mode(h)).toBe('stick');
    expect(shown(h, '.ppk-tilt__switch')).toBe(true);
    expect(q(h, '.ppk-tilt__switch').dataset.to).toBe('tilt');
  });
});

describe('tilt: steering', () => {
  it('reads the hold when tilt starts as centre, then steers both ways', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    // Held tipped back, a little off level: that is straight ahead.
    goLive(h, readingFor(90, 50, 4));
    expect(shown(h, '.ppk-tilt__centre')).toBe(true);
    expect(h.sounds).toContain('confirm');
    feed(readingFor(90, 50, 4));
    expect(last(h)).toEqual([0, 0]);
    feed(readingFor(90, 50, 4 + 15));
    expect(last(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', DEFAULT_MAX_ANGLE).x, 3);
    expect(last(h)[1]).toBe(0);
    feed(readingFor(90, 50, 4 - 30));
    expect(last(h)).toEqual([-1, 0]);
    feed(readingFor(90, 50, 4 + 70));
    expect(last(h)).toEqual([1, 0]);
    // Pitching forward and back does nothing to steering-only tilt.
    feed(readingFor(90, 20, 4));
    expect(last(h)).toEqual([0, 0]);
    expect(h.axes.every(([id]) => id === 'steer')).toBe(true);
  });

  const HOLDS: Array<{ name: string; area: Box; orientation?: number; angle?: number; phi: number }> = [
    { name: 'sideways, top to the left (landscape page)', area: LANDSCAPE, orientation: 90, phi: 90 },
    { name: 'sideways, top to the right (landscape page)', area: LANDSCAPE, orientation: -90, phi: 270 },
    { name: 'upright page drawn turned (top to the left)', area: PORTRAIT, orientation: 0, phi: 90 },
    { name: 'landscape page, screen.orientation only', area: LANDSCAPE, angle: 270, phi: 270 },
    { name: 'upright page drawn turned, screen.orientation only', area: PORTRAIT, angle: 0, phi: 90 },
  ];

  for (const hold of HOLDS) {
    it(`steers the way the phone turns: ${hold.name}`, () => {
      secure();
      vi.stubGlobal('orientation', hold.orientation);
      if (hold.angle !== undefined) vi.stubGlobal('screen', { orientation: { angle: hold.angle } });
      expect(screenAngle()).toBe(normAngle(hold.orientation ?? hold.angle ?? 0));
      const h = start(hold.area);
      h.host(['s', kart(), 1]);
      expect(q(h, '.ppk').dataset.rotated).toBe(String(hold.area === PORTRAIT));
      goLive(h, readingFor(hold.phi, 60, 0));
      // Right edge down, as a wheel turned clockwise: right.
      feed(readingFor(hold.phi, 60, 12));
      expect(last(h)[0]).toBeCloseTo(tiltValue(12, 0, 'x', 30).x, 3);
      // And left.
      feed(readingFor(hold.phi, 60, -24));
      expect(last(h)[0]).toBeCloseTo(tiltValue(-24, 0, 'x', 30).x, 3);
      // Upright like a wheel, turned right: right.
      feed(readingFor(hold.phi, 89, 20));
      expect(last(h)[0]).toBeGreaterThan(0.5);
      // Nearly flat, rolled right: right.
      feed(readingFor(hold.phi, 8, 20));
      expect(last(h)[0]).toBeGreaterThan(0.5);
    });
  }

  it('follows the hands when the browser reports its rotation the wrong way round', () => {
    secure();
    // The page says top to the left, but the phone is held top to the right.
    vi.stubGlobal('orientation', 90);
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(270, 60, 0));
    feed(readingFor(270, 60, 15));
    expect(last(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
  });

  it('reaches full deflection at maxAngle, and takes a new maxAngle from a patch', () => {
    secure();
    const h = start();
    h.host(['s', kart({ maxAngle: 15 }), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 15));
    expect(last(h)).toEqual([1, 0]);
    feed(readingFor(90, 50, 7.5));
    expect(last(h)[0]).toBeCloseTo(tiltValue(7.5, 0, 'x', 15).x, 3);
    h.host(['p', 'steer', { maxAngle: 45 }, 1]);
    feed(readingFor(90, 50, 15));
    expect(last(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 45).x, 3);
    // Back to the default when the prop is removed.
    h.host(['p', 'steer', { maxAngle: null }, 1]);
    feed(readingFor(90, 50, 15));
    expect(last(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', DEFAULT_MAX_ANGLE).x, 3);
  });

  it('reports forward and back too with axes "xy", never longer than 1', () => {
    secure();
    const h = start();
    h.host(['s', kart({ axes: 'xy' }), 1]);
    goLive(h, readingFor(90, 45, 0));
    expect(shown(h, '.ppk-tilt__ball')).toBe(true);
    expect(h.mount.querySelector('.ppk-tilt__wheel')).toBeNull();
    // Top edge tipped away: forward, which is up on a stick.
    feed(readingFor(90, 45 - 15, 0));
    expect(last(h)[0]).toBeCloseTo(0, 6);
    expect(last(h)[1]).toBeCloseTo(-tiltValue(15, 0, 'x', 30).x, 3);
    // Top edge raised towards the player: back.
    feed(readingFor(90, 45 + 40, 0));
    expect(last(h)).toEqual([0, 1]);
    // Both at once, past full: length 1.
    feed(readingFor(90, 45 + 40, 40));
    const [x, y] = last(h);
    expect(x).toBeGreaterThan(0.5);
    expect(y).toBeGreaterThan(0.5);
    expect(Math.hypot(x, y)).toBeLessThanOrEqual(1 + 1e-9);
    // A patch back to steering only swaps the ball for the wheel.
    h.host(['p', 'steer', { axes: 'x' }, 1]);
    expect(h.mount.querySelector('.ppk-tilt__wheel')).not.toBeNull();
    expect(shown(h, '.ppk-tilt__ball')).toBe(false);
  });

  it('turns the wheel with the steering', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 30));
    expect(q(h, '.ppk-tilt__turn').style.transform).toBe(`rotate(${WHEEL_TURN_DEG.toFixed(1)}deg)`);
    feed(readingFor(90, 50, -30));
    expect(q(h, '.ppk-tilt__turn').style.transform).toBe(`rotate(${(-WHEEL_TURN_DEG).toFixed(1)}deg)`);
  });

  it('holds steady through hand tremor', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    // Around the centre, a shaky hand reads as straight.
    for (let i = 0; i < 40; i++) feed(readingFor(90, 50, i % 2 ? 0.7 : -0.7), 1);
    expect(last(h)).toEqual([0, 0]);
    // Held at a turn, it does not flicker.
    feed(readingFor(90, 50, 15), 30);
    const before = h.axes.length;
    for (let i = 0; i < 40; i++) feed(readingFor(90, 50, 15 + (i % 2 ? 0.7 : -0.7)), 1);
    const values = h.axes.slice(before).map(([, x]) => x);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.02);
  });

  it('recentres on the icon tap: the hold at that moment becomes straight', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 10));
    expect(last(h)[0]).toBeGreaterThan(0.2);
    const released = h.released.length;
    q(h, '.ppk-tilt__centre').click();
    expect(h.released.length).toBeGreaterThan(released);
    expect(h.sounds).toContain('tap');
    feed(readingFor(90, 50, 10));
    expect(last(h)).toEqual([0, 0]);
    feed(readingFor(90, 50, 25));
    expect(last(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
  });

  it('sends zero while the page is hidden, and recentres when it is back', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 20));
    expect(last(h)[0]).toBeGreaterThan(0.5);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.released.at(-1)).toBe('steer');
    const sent = h.axes.length;
    feed(readingFor(90, 50, 25));
    expect(h.axes.length).toBe(sent);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    // However it is held on return is straight ahead.
    feed(readingFor(90, 30, 25));
    expect(last(h)).toEqual([0, 0]);
  });

  it('sends zero and ignores readings while the window is out of focus, then carries on from the same centre', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 20));
    window.dispatchEvent(new Event('blur'));
    expect(h.released.at(-1)).toBe('steer');
    // A notification shade is down: the phone keeps sending, nothing steers.
    const sent = h.axes.length;
    feed(readingFor(90, 50, 15));
    vi.advanceTimersByTime(1000);
    expect(h.axes.length).toBe(sent);
    expect(held(h)).toEqual([0, 0]);
    // Focus back: the hold now, against the same centre, with no new reading needed.
    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(16);
    expect(held(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
    feed(readingFor(90, 50, 0));
    expect(held(h)).toEqual([0, 0]);
    // A touch on the page brings focus back too.
    feed(readingFor(90, 50, -10));
    window.dispatchEvent(new Event('blur'));
    feed(readingFor(90, 50, -20));
    expect(held(h)).toEqual([0, 0]);
    pointer(q(h, '.ppk-tilt'), 'pointerdown', 1);
    feed(readingFor(90, 50, -20), 3);
    expect(held(h)[0]).toBeCloseTo(tiltValue(-20, 0, 'x', 30).x, 3);
  });

  it('starts while out of focus, centred on the hold, and steers once focus is back', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    expect(mode(h)).toBe('wait');
    window.dispatchEvent(new Event('blur'));
    feed(readingFor(90, 50, 6), 3);
    vi.advanceTimersByTime(TILT_WAIT_MS * 2);
    expect(mode(h)).toBe('tilt');
    expect(h.axes).toEqual([]);
    window.dispatchEvent(new Event('focus'));
    feed(readingFor(90, 50, 6 + 15));
    expect(held(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
  });

  it('eases all the way to a hold the phone stops reporting, then stops sending', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    // A quick turn to 20 degrees, then held dead still: the browser goes quiet.
    for (const roll of [4, 8, 12, 16, 20]) feed(readingFor(90, 50, roll), 1);
    const target = tiltValue(20, 0, 'x', 30).x;
    expect(held(h)[0]).toBeLessThan(target - 0.02);
    vi.advanceTimersByTime(1000);
    expect(held(h)[0]).toBeCloseTo(target, 3);
    const sent = h.axes.length;
    vi.advanceTimersByTime(2000);
    expect(h.axes.length).toBe(sent);
    // Quickly back to straight, then still: exactly zero.
    for (const roll of [15, 10, 5, 0]) feed(readingFor(90, 50, roll), 1);
    expect(held(h)[0]).toBeGreaterThan(0);
    vi.advanceTimersByTime(1000);
    expect(held(h)).toEqual([0, 0]);
  });

  it('takes the centre from the first readings, even when the next comes much later', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    // One reading, then a phone held still sends nothing.
    feed(readingFor(90, 50, 3), 1);
    expect(mode(h)).toBe('tilt');
    vi.advanceTimersByTime(2000);
    // The player turns: steering, not part of the centre.
    feed(readingFor(90, 50, 3 + 15), 2);
    vi.advanceTimersByTime(1000);
    expect(held(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
  });

  it('recentres on a phone held still, and shows a new maxAngle without a reading', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 10), 3);
    vi.advanceTimersByTime(1000);
    expect(held(h)[0]).toBeCloseTo(tiltValue(10, 0, 'x', 30).x, 3);
    h.host(['p', 'steer', { maxAngle: 10 }, 1]);
    vi.advanceTimersByTime(16);
    expect(held(h)).toEqual([1, 0]);
    q(h, '.ppk-tilt__centre').click();
    vi.advanceTimersByTime(1000);
    expect(held(h)).toEqual([0, 0]);
    feed(readingFor(90, 50, 15), 3);
    vi.advanceTimersByTime(1000);
    expect(held(h)[0]).toBeCloseTo(tiltValue(5, 0, 'x', 10).x, 3);
  });

  it('keeps maxAngle within sensible bounds', () => {
    secure();
    const h = start();
    h.host(['s', kart({ maxAngle: -3 }), 1]);
    goLive(h, readingFor(90, 50, 0));
    // Read as 5 degrees: a 5 degree tilt is full lock.
    feed(readingFor(90, 50, 5));
    expect(last(h)).toEqual([1, 0]);
    h.host(['p', 'steer', { maxAngle: 400 }, 1]);
    feed(readingFor(90, 50, 45));
    expect(last(h)[0]).toBeCloseTo(tiltValue(45, 0, 'x', 90).x, 3);
  });

  it('lets go and stops listening when the screen changes', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 20));
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st', title: 'Out' } }, 2]);
    expect(h.released.at(-1)).toBe('steer');
    const sent = h.axes.length;
    feed(readingFor(90, 50, 25));
    expect(h.axes.length).toBe(sent);
  });

  it('keeps working, centred where it was, when the same screen is sent again', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 5));
    const part = q(h, '.ppk-tilt');
    // The same revision again, then a new one, as after a reconnect.
    h.host(['s', kart(), 1]);
    h.host(['s', kart(), 2]);
    expect(q(h, '.ppk-tilt')).toBe(part);
    expect(mode(h)).toBe('tilt');
    feed(readingFor(90, 50, 5 + 15));
    expect(last(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
  });
});

describe('tilt: switching to the stick and back', () => {
  it('swaps with one tap, and remembers the choice on the phone', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 20));
    const sw = q(h, '.ppk-tilt__switch');
    expect(sw.dataset.to).toBe('stick');
    sw.click();
    expect(mode(h)).toBe('stick');
    expect(q(h, '.ppk-stick').dataset.mode).toBe('horizontal');
    expect(h.released.at(-1)).toBe('steer');
    expect(localStorage.getItem(STEER_KEY)).toBe('stick');
    expect(q(h, '.ppk-tilt__switch').dataset.to).toBe('tilt');
    // Tilting does nothing now.
    const sent = h.axes.length;
    feed(readingFor(90, 50, 25));
    expect(h.axes.length).toBe(sent);
    // And back: the hold at that moment is straight ahead.
    q(h, '.ppk-tilt__switch').click();
    expect(localStorage.getItem(STEER_KEY)).toBe('tilt');
    expect(h.mount.querySelector('.ppk-stick')).toBeNull();
    goLive(h, readingFor(90, 50, 25));
    feed(readingFor(90, 50, 25));
    expect(last(h)).toEqual([0, 0]);
  });

  it('switches back to tilt at once on a phone held still', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    q(h, '.ppk-tilt__switch').click();
    feed(readingFor(90, 50, 12), 3);
    // Held still: no more readings. Tilt goes live from the last one, which is straight.
    vi.advanceTimersByTime(3000);
    q(h, '.ppk-tilt__switch').click();
    expect(mode(h)).toBe('tilt');
    vi.advanceTimersByTime(TILT_WAIT_MS * 2);
    expect(mode(h)).toBe('tilt');
    expect(held(h)).toEqual([0, 0]);
    feed(readingFor(90, 50, 12 + 15), 3);
    vi.advanceTimersByTime(1000);
    expect(held(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
  });

  it('keeps the chosen stick when the same screen is sent again', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    q(h, '.ppk-tilt__switch').click();
    const stick = q(h, '.ppk-stick');
    h.host(['s', kart(), 1]);
    h.host(['s', kart(), 2]);
    expect(mode(h)).toBe('stick');
    expect(q(h, '.ppk-stick')).toBe(stick);
    pointer(stick, 'pointerdown', 1, 200, 150);
    pointer(stick, 'pointermove', 1, 300, 150);
    expect(h.axes.at(-1)).toEqual(['steer', 1, 0]);
  });

  it('comes up in the remembered mode on a fresh runtime', () => {
    secure();
    localStorage.setItem(STEER_KEY, 'stick');
    const a = start();
    a.host(['s', kart(), 1]);
    expect(mode(a)).toBe('stick');
    expect(q(a, '.ppk-tilt__switch').dataset.to).toBe('tilt');
    a.runtime.dispose();

    localStorage.setItem(STEER_KEY, 'tilt');
    const b = start();
    b.host(['s', kart(), 1]);
    expect(mode(b)).toBe('wait');
    goLive(b, readingFor(90, 50, 0));
  });

  it('chooses the stick, then a fresh runtime from the same props comes up as a stick', () => {
    secure();
    const a = start();
    a.host(['s', kart(), 1]);
    goLive(a, readingFor(90, 50, 0));
    q(a, '.ppk-tilt__switch').click();
    a.runtime.dispose();
    const b = start();
    b.host(['s', kart(), 7]);
    expect(mode(b)).toBe('stick');
    feed(readingFor(90, 50, 20));
    expect(mode(b)).toBe('stick');
  });

  it('offers no switch with allowSwitch false, and ignores a remembered stick', () => {
    secure();
    localStorage.setItem(STEER_KEY, 'stick');
    const h = start();
    h.host(['s', kart({ allowSwitch: false }), 1]);
    expect(mode(h)).toBe('wait');
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
    goLive(h, readingFor(90, 50, 0));
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
    expect(shown(h, '.ppk-tilt__centre')).toBe(true);
  });

  it('turns a chosen stick back into tilt when a patch stops the switching', () => {
    secure();
    const h = start();
    h.host(['s', kart(), 1]);
    goLive(h, readingFor(90, 50, 0));
    q(h, '.ppk-tilt__switch').click();
    expect(mode(h)).toBe('stick');
    h.host(['p', 'steer', { allowSwitch: false }, 1]);
    // Readings came before: live at once from the last one.
    expect(mode(h)).toBe('tilt');
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
    feed(readingFor(90, 50, 15), 3);
    vi.advanceTimersByTime(1000);
    expect(held(h)[0]).toBeCloseTo(tiltValue(15, 0, 'x', 30).x, 3);
  });

  it('still falls back to the stick with allowSwitch false when there is no tilt', () => {
    vi.stubGlobal('isSecureContext', false);
    const h = start();
    h.host(['s', kart({ allowSwitch: false }), 1]);
    expect(mode(h)).toBe('stick');
  });
});

describe('tilt: asking on iPhone', () => {
  it('offers a "Tilt" tap, asks from the tap, and goes live once allowed', async () => {
    const ask = iphone((fromTap) => (fromTap ? Promise.resolve('granted') : noTap()));
    const h = start();
    h.host(['s', kart(), 1]);
    await settle();
    expect(mode(h)).toBe('ask');
    const button = q(h, '.ppk-tilt__ask');
    expect(button.textContent).toBe('Tilt');
    expect(shown(h, '.ppk-tilt__switch')).toBe(true);
    expect(ask.calls).toBe(1);
    button.click();
    expect(ask.calls).toBe(2);
    await settle();
    expect(mode(h)).toBe('wait');
    goLive(h, readingFor(90, 50, 0));
    feed(readingFor(90, 50, 30));
    expect(last(h)).toEqual([1, 0]);
    // The next screen on this page does not ask again.
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st' } }, 2]);
    h.host(['s', kart(), 3]);
    expect(mode(h)).toBe('wait');
    expect(ask.calls).toBe(2);
    goLive(h, readingFor(90, 50, 0));
  });

  it('falls back to the stick, with no switch, when the player declines', async () => {
    iphone((fromTap) => (fromTap ? Promise.resolve('denied') : noTap()));
    const h = start();
    h.host(['s', kart(), 1]);
    await settle();
    q(h, '.ppk-tilt__ask').click();
    await settle();
    expect(mode(h)).toBe('stick');
    expect(shown(h, '.ppk-tilt__switch')).toBe(false);
    expect(h.sounds).toContain('error');
    // A later screen on this page skips the question.
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st' } }, 2]);
    h.host(['s', kart(), 3]);
    expect(mode(h)).toBe('stick');
  });

  it('skips the question when motion was allowed before', async () => {
    const ask = iphone(() => Promise.resolve('granted'));
    const h = start();
    h.host(['s', kart(), 1]);
    expect(mode(h)).toBe('wait');
    await settle();
    expect(ask.calls).toBe(1);
    expect(shown(h, '.ppk-tilt__ask')).toBe(false);
    goLive(h, readingFor(90, 50, 0));
  });

  it('goes live from the question if readings arrive anyway', async () => {
    iphone(noTap);
    const h = start();
    h.host(['s', kart(), 1]);
    await settle();
    expect(mode(h)).toBe('ask');
    goLive(h, readingFor(90, 50, 0));
  });

  it('lets the player pick the stick instead, then ask from the switch later', async () => {
    const ask = iphone((fromTap) => (fromTap ? Promise.resolve('granted') : noTap()));
    const h = start();
    h.host(['s', kart(), 1]);
    await settle();
    q(h, '.ppk-tilt__switch').click();
    expect(mode(h)).toBe('stick');
    expect(localStorage.getItem(STEER_KEY)).toBe('stick');
    const calls = ask.calls;
    // The stick stays under the thumb while the browser asks.
    q(h, '.ppk-tilt__switch').click();
    expect(ask.calls).toBe(calls + 1);
    expect(mode(h)).toBe('stick');
    await settle();
    expect(mode(h)).toBe('wait');
    goLive(h, readingFor(90, 50, 0));
  });

  it('starts as a remembered stick without asking aloud, and keeps the switch', async () => {
    localStorage.setItem(STEER_KEY, 'stick');
    const ask = iphone((fromTap) => (fromTap ? Promise.resolve('granted') : noTap()));
    const h = start();
    h.host(['s', kart(), 1]);
    await settle();
    expect(mode(h)).toBe('stick');
    expect(ask.calls).toBe(1);
    expect(shown(h, '.ppk-tilt__switch')).toBe(true);
    expect(shown(h, '.ppk-tilt__ask')).toBe(false);
  });
});

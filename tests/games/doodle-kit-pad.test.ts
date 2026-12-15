// @vitest-environment happy-dom
// The doodle kit's live board against the real draw pad: everything the pad
// sends (strokes, undo, clear, and its resend after a drop: clear, then every
// stroke again) goes straight into LiveDrawings, which must end with the
// picture the pad holds, and, given the game clock, never show less than it
// had while a resend comes in.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ControllerScreen, Drawing, DrawPadPart, PartEvent } from '../../shared/controller.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { CLEAR_HOLD_MS, REPAIR_BURST } from '../../client/src/controller-kit/draw.ts';
import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { ControllerClient, ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import { Store } from '../../client/src/net/clients.ts';
import { CLEAR_WAIT_MS, LiveDrawings, RESEND_GAP_MS } from '../../client/src/games/_doodle-kit/index.ts';

// ---------------------------------------------------------------------------
// A phone with one draw pad, whose events go to a live board
// ---------------------------------------------------------------------------

const PAPER_X = 20;
const PAPER_Y = 100;
const PAPER_W = 500;

function player(id: string, name: string): PlayerPublic {
  return { id, name, avatar: randomAvatar('sky', () => 0.3), connected: true, session: 1, score: 0, wins: 0, joinOrder: 0, ready: false, spectating: false };
}

interface Phone {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  host(payload: HostToPhone): void;
  /** While false, the pad's events cannot go (emit says so). */
  linkUp: boolean;
  /** Every event that reached the host. */
  sent: PartEvent[];
  live: LiveDrawings;
  /** The most strokes the board showed at any moment. */
  fewest: number;
}

let phones: Phone[] = [];

function phone(): Phone {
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
    players: [player('p1', 'Sam')],
    now: 0,
  } as RoomSnapshot);
  const out: Phone = {
    runtime: undefined as unknown as ControllerRuntime,
    mount: document.createElement('div'),
    host: (payload) => {
      const copy = JSON.parse(JSON.stringify(payload)) as HostToPhone;
      for (const listener of [...listeners]) listener(copy);
    },
    linkUp: true,
    sent: [],
    live: new LiveDrawings({ time: { now: () => Date.now() } }),
    fewest: Infinity,
  };
  const client: ControllerClient = {
    onHostMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sendEvent(_partId, event) {
      if (!out.linkUp) return false;
      const copy = structuredClone(event);
      out.sent.push(copy);
      out.live.apply('p1', copy);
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
    audio: { sfx: () => {} },
    measure: () => ({ x: 0, y: 0, width: 540, height: 960 }),
    boxOf: (el) => {
      if (el.classList.contains('ppk-draw__canvas')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: PAPER_W };
      if (el.classList.contains('ppk-draw__fit')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: 700 };
      return { x: 0, y: 0, width: 0, height: 0 };
    },
    vibrate: () => {},
  });
  phones.push(out);
  return out;
}

const form = (pad: Partial<DrawPadPart> = {}): ControllerScreen => ({ template: 'form', prompt: { text: 'a cat' }, content: { type: 'draw', id: 'pad', live: true, ...pad } });

function pointer(el: Element, type: string, id: number, x = 0, y = 0): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: id, clientX: x, clientY: y, button: 0 });
  el.dispatchEvent(event);
}

const q = (p: Phone, selector: string): HTMLElement => {
  const el = p.mount.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
};

const glass = (x: number, y: number): [number, number] => [PAPER_X + x / 2, PAPER_Y + y / 2];

/** The board's picture, noting the fewest strokes it ever showed. */
function look(p: Phone): Drawing {
  const shown = p.live.drawing('p1');
  p.fewest = Math.min(p.fewest, shown.strokes.length);
  return shown;
}

/** Time passes 16 ms at a time, the board looked at every frame. */
function wait(p: Phone, ms: number): void {
  for (let t = 0; t < ms; t += 16) {
    vi.advanceTimersByTime(16);
    look(p);
  }
}

/** A wobbly stroke through drawing units; `lift: false` leaves the finger down. */
function stroke(p: Phone, x0: number, y0: number, x1: number, y1: number, options: { lift?: boolean; n?: number } = {}): void {
  const well = q(p, '.ppk-draw__well');
  const n = options.n ?? 20;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [gx, gy] = glass(x0 + (x1 - x0) * t + Math.sin(i * 1.3) * 12, y0 + (y1 - y0) * t + Math.cos(i * 0.9) * 12);
    pointer(well, i === 0 ? 'pointerdown' : 'pointermove', 1, gx, gy);
    wait(p, 16);
  }
  if (options.lift !== false) {
    pointer(well, 'pointerup', 1, ...glass(x1, y1));
    wait(p, 16);
  }
}

function done(p: Phone): Drawing {
  q(p, '.ppk-draw__done').click();
  const last = p.sent.filter((e) => e.n === 'drawing').at(-1);
  if (!last || last.n !== 'drawing') throw new Error('no drawing sent');
  return last.drawing;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
});

afterEach(() => {
  for (const p of phones) {
    p.runtime.dispose();
    p.mount.remove();
  }
  phones = [];
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('the live board and the real draw pad', () => {
  it('ends with the pad’s picture after a drop, the stroke under the finger included', () => {
    const p = phone();
    p.host(['s', form(), 1]);
    stroke(p, 100, 100, 800, 100);
    stroke(p, 100, 250, 800, 250);
    expect(look(p).strokes).toHaveLength(2);
    p.fewest = Infinity;
    // The link drops: a stroke and the start of another never reach the host.
    p.linkUp = false;
    stroke(p, 100, 400, 800, 400);
    stroke(p, 100, 550, 500, 550, { lift: false });
    p.linkUp = true;
    // The screen comes again (a reconnect): the pad sends its whole picture again.
    const before = p.sent.length;
    p.host(['s', form(), 2]);
    expect(p.sent[before]).toEqual({ n: 'clear' });
    expect(p.sent.slice(before).some((e) => e.n === 'drawing')).toBe(false);
    wait(p, 200);
    // The finger moves on and lifts; then Done.
    const well = q(p, '.ppk-draw__well');
    pointer(well, 'pointermove', 1, ...glass(700, 560));
    wait(p, 100);
    pointer(well, 'pointerup', 1, ...glass(800, 550));
    wait(p, 100);
    const board = structuredClone(look(p));
    expect(p.live.finished('p1')).toBe(false);
    const drawing = done(p);
    expect(board.strokes).toEqual(drawing.strokes);
    expect(drawing.strokes).toHaveLength(4);
    // Through it all the board never showed fewer than the two strokes it had.
    expect(p.fewest).toBeGreaterThanOrEqual(2);
  });

  it('shows the whole picture all through a long resend', () => {
    const p = phone();
    p.host(['s', form(), 1]);
    const well = q(p, '.ppk-draw__well');
    for (let i = 0; i < 120; i++) {
      pointer(well, 'pointerdown', 1, ...glass(20 + (i % 30) * 32, 20 + Math.floor(i / 30) * 150));
      pointer(well, 'pointermove', 1, ...glass(40 + (i % 30) * 32, 80 + Math.floor(i / 30) * 150));
      pointer(well, 'pointerup', 1, ...glass(40 + (i % 30) * 32, 80 + Math.floor(i / 30) * 150));
      vi.advanceTimersByTime(50);
    }
    expect(look(p).strokes).toHaveLength(120);
    p.fewest = Infinity;
    const before = p.sent.length;
    p.host(['s', form(), 2]);
    // More than one burst: it takes a while to come in.
    expect(p.sent.length - before).toBe(REPAIR_BURST);
    wait(p, 4000);
    expect(p.sent.length - before).toBe(1 + 120 * 3);
    expect(p.fewest).toBe(120);
    expect(look(p).strokes).toEqual(done(p).strokes);
  });

  it('blanks soon after the player clears, and an undo made offline does not come back', () => {
    const p = phone();
    p.host(['s', form(), 1]);
    stroke(p, 100, 100, 800, 100);
    stroke(p, 100, 300, 800, 300);
    stroke(p, 100, 500, 800, 500);
    p.linkUp = false;
    q(p, '[data-tool="undo"]').click();
    p.linkUp = true;
    p.host(['s', form(), 2]);
    wait(p, 100);
    // Held while more might be coming, then what came in.
    expect(look(p).strokes).toHaveLength(3);
    wait(p, RESEND_GAP_MS + 100);
    expect(look(p).strokes).toHaveLength(2);
    // The player holds the bin: blank on the TV as soon as no stroke follows the clear.
    const bin = q(p, '[data-tool="clear"]');
    pointer(bin, 'pointerdown', 9);
    vi.advanceTimersByTime(CLEAR_HOLD_MS);
    pointer(bin, 'pointerup', 9);
    vi.advanceTimersByTime(CLEAR_WAIT_MS);
    expect(look(p).strokes).toEqual([]);
    stroke(p, 200, 200, 600, 600);
    expect(look(p).strokes).toEqual(done(p).strokes);
  });
});

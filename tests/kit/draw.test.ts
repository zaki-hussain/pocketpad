// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import { DRAW_PAD_INKS, DRAW_PAD_PAPER, DRAW_PAD_SIZES } from '../../shared/controller.ts';
import type { ControllerScreen, Drawing, DrawPadPart, PartEvent, PartId, Stroke } from '../../shared/controller.ts';
import { MAX_DRAWING_POINTS, MAX_DRAWING_STROKES, MAX_PHONE_MESSAGE_BYTES } from '../../shared/limits.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { CLEAR_HOLD_MS, CORNER_REACH, InkLine, LIVE_BATCH_MS, MIN_STEP, STRAIGHT_TOLERANCE, drawPad, paintStroke } from '../../client/src/controller-kit/draw.ts';
import { Frame, createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { Box, ControllerClient, ControllerRuntime, PartContext } from '../../client/src/controller-kit/index.ts';
import { Bot } from '../../client/src/dev/wall-bots.ts';
import type { BotClient } from '../../client/src/dev/wall-bots.ts';
import { Store } from '../../client/src/net/clients.ts';

// ---------------------------------------------------------------------------
// Thinning
// ---------------------------------------------------------------------------

/** Runs raw points through an InkLine the way the pad does, returning the kept points. */
function thin(raw: Array<[number, number]>): number[] {
  const [first, ...rest] = raw;
  const kept = [Math.round(first![0]), Math.round(first![1])];
  const line = new InkLine(kept[0]!, kept[1]!);
  for (const [x, y] of rest) {
    const k = line.add(x, y);
    if (k) kept.push(...k);
  }
  const last = line.finish();
  if (last) kept.push(...last);
  return kept;
}

function distanceToPolyline(x: number, y: number, p: number[]): number {
  let best = Infinity;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const [ax, ay, bx, by] = [p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!];
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return p.length === 2 ? Math.hypot(x - p[0]!, y - p[1]!) : best;
}

describe('InkLine', () => {
  it('drops points closer than a few units to the last one', () => {
    const kept = thin([
      [100, 100],
      [101, 101],
      [102, 99],
      [101.5, 100.5],
    ]);
    expect(kept).toEqual([100, 100]);
    expect(MIN_STEP).toBeGreaterThanOrEqual(2);
  });

  it('keeps only the ends of a straight run, and the corner of a bend', () => {
    const straight: Array<[number, number]> = [];
    for (let i = 0; i <= 40; i++) straight.push([100 + i * 15, 300 + (i % 2) * 0.4]);
    expect(thin(straight)).toEqual([100, 300, 700, 300]);
    // A very long run keeps a point now and then, which bounds the work per point.
    const long: Array<[number, number]> = [];
    for (let i = 0; i <= 300; i++) long.push([i * 3 + 50, 500]);
    expect(thin(long).length / 2).toBeLessThan(10);

    const bend: Array<[number, number]> = [];
    for (let i = 0; i <= 30; i++) bend.push([100 + i * 10, 100]);
    for (let i = 1; i <= 30; i++) bend.push([400, 100 + i * 10]);
    expect(thin(bend)).toEqual([100, 100, 400, 100, 400, 400]);
  });

  it('keeps a curve close to what was drawn, in whole units', () => {
    const raw: Array<[number, number]> = [];
    for (let i = 0; i <= 400; i++) {
      const a = (i / 400) * Math.PI * 2;
      raw.push([500 + Math.cos(a) * 300, 400 + Math.sin(a) * 220]);
    }
    const kept = thin(raw);
    expect(kept.every(Number.isInteger)).toBe(true);
    // Far fewer points than drawn, and every raw point stays close to the kept line.
    expect(kept.length / 2).toBeLessThan(raw.length / 3);
    for (const [x, y] of raw) expect(distanceToPolyline(x, y, kept)).toBeLessThanOrEqual(STRAIGHT_TOLERANCE + 1);
  });

  it('gives up a point held on a straight run once it is old enough', () => {
    const line = new InkLine(0, 0);
    expect(line.add(10, 0, 0)).toBeNull();
    expect(line.add(20, 0, 50)).toBeNull();
    expect(line.flushOlderThan(100, 120)).toBeNull();
    expect(line.flushOlderThan(130, 120)).toEqual([20, 0]);
    expect(line.finish()).toBeNull();
  });

  it('never drops the turn of a stroke that doubles back on itself', () => {
    const raw: Array<[number, number]> = [];
    for (let i = 0; i <= 40; i++) raw.push([100 + i * 10, 200]);
    for (let i = 1; i <= 20; i++) raw.push([500 - i * 10, 200]);
    expect(thin(raw)).toEqual([100, 200, 500, 200, 300, 200]);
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

function snapshot(): RoomSnapshot {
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
  } as RoomSnapshot;
}

/** Where things sit on the glass. The paper is 500 px wide, so one pixel is two drawing units. */
const PAPER_X = 20;
const PAPER_Y = 100;
const PAPER_W = 500;

interface Harness {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  host(payload: HostToPhone): void;
  events: Array<[PartId, PartEvent, number]>;
  sounds: string[];
  buzzes: Array<number | number[]>;
  /** Paper height on the glass, for the aspect under test. */
  aspect: number;
}

let open: Harness[] = [];

function start(aspect = 1): Harness {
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
    sounds: [],
    buzzes: [],
    aspect,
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
    measure: () => ({ x: 0, y: 0, width: 540, height: 960 }),
    boxOf: (el) => {
      if (el.classList.contains('ppk-draw__canvas')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: PAPER_W / out.aspect };
      if (el.classList.contains('ppk-draw__fit')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: 700 };
      return { x: 0, y: 0, width: 0, height: 0 };
    },
    vibrate: (pattern) => void out.buzzes.push(pattern),
  });
  open.push(out);
  return out;
}

function form(pad: Partial<DrawPadPart> = {}, extra: Partial<Extract<ControllerScreen, { template: 'form' }>> = {}): ControllerScreen {
  return { template: 'form', ...extra, content: { type: 'draw', id: 'pad', ...pad } };
}

function show(pad: Partial<DrawPadPart> = {}, rev = 1, aspect = pad.aspect ?? 1): Harness {
  const h = start(aspect);
  h.host(['s', form(pad), rev]);
  return h;
}

function pointer(el: Element, type: string, id: number, x = 0, y = 0, button = 0): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: id, clientX: x, clientY: y, button });
  el.dispatchEvent(event);
}

const q = (h: Harness, selector: string): HTMLElement => {
  const el = h.mount.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
};
const all = (h: Harness, selector: string): HTMLElement[] => [...h.mount.querySelectorAll<HTMLElement>(selector)];

/** A point on the glass for drawing units (x, y). */
const glass = (x: number, y: number): [number, number] => [PAPER_X + x / 2, PAPER_Y + y / 2];

/** Draws through points given in drawing units. `ms` between moves; `lift: false` keeps the finger down. */
function drag(h: Harness, path: Array<[number, number]>, options: { id?: number; ms?: number; lift?: boolean } = {}): void {
  const id = options.id ?? 1;
  const well = q(h, '.ppk-draw__well');
  const [first, ...rest] = path;
  pointer(well, 'pointerdown', id, ...glass(first![0], first![1]));
  for (const [x, y] of rest) {
    if (options.ms) vi.advanceTimersByTime(options.ms);
    pointer(well, 'pointermove', id, ...glass(x, y));
  }
  if (options.lift !== false) pointer(well, 'pointerup', id, ...glass(path.at(-1)![0], path.at(-1)![1]));
}

/** A wobbly line from (x0, y0) to (x1, y1) in `n` steps. */
function wobble(x0: number, y0: number, x1: number, y1: number, n = 30): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([x0 + (x1 - x0) * t + Math.sin(i * 1.3) * 12, y0 + (y1 - y0) * t + Math.cos(i * 0.9) * 12]);
  }
  return out;
}

const named = (h: Harness, n: PartEvent['n']): PartEvent[] => h.events.filter(([, e]) => e.n === n).map(([, e]) => e);
const stream = (h: Harness): PartEvent[] => h.events.map(([, e]) => e).filter((e) => e.n !== 'drawing');

function done(h: Harness): Drawing {
  q(h, '.ppk-draw__done').click();
  const sent = named(h, 'drawing');
  const last = sent.at(-1);
  if (!last || last.n !== 'drawing') throw new Error('no drawing sent');
  return last.drawing;
}

/** What the TV does with the live stream. */
function replay(events: PartEvent[]): Stroke[] {
  const strokes: Stroke[] = [];
  for (const e of events) {
    if (e.n === 'stroke-start') strokes.push({ c: e.c, w: e.w, p: [e.x, e.y] });
    else if (e.n === 'stroke-add') strokes.at(-1)!.p.push(...e.p);
    else if (e.n === 'undo') strokes.pop();
    else if (e.n === 'clear') strokes.length = 0;
  }
  return strokes;
}

function holdClear(h: Harness, ms = CLEAR_HOLD_MS): void {
  const bin = q(h, '[data-tool="clear"]');
  pointer(bin, 'pointerdown', 9);
  vi.advanceTimersByTime(ms);
  pointer(bin, 'pointerup', 9);
}

const ROBOT: Drawing = {
  v: 1,
  aspect: 1,
  bg: '#fff8e0',
  strokes: [
    { c: '#2b2140', w: 18, p: [330, 360, 330, 700, 670, 700] },
    { c: '#f0353d', w: 40, p: [500, 230] },
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
});

afterEach(() => {
  for (const h of open) {
    h.runtime.dispose();
    h.mount.remove();
  }
  open = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// The pad
// ---------------------------------------------------------------------------

describe('draw pad: props', () => {
  it('shows paper, the default inks and brushes, undo, clear and Done', () => {
    const h = show();
    expect(h.mount.querySelector('.ppk-missing')).toBeNull();
    expect(h.mount.querySelector('canvas.ppk-draw__canvas')).not.toBeNull();
    expect(all(h, '.ppk-draw__ink').map((b) => b.dataset.ink)).toEqual([...DRAW_PAD_INKS]);
    expect(all(h, '.ppk-draw__size').map((b) => Number(b.dataset.size))).toEqual([...DRAW_PAD_SIZES]);
    // The first ink and the middle brush to begin with, clearly marked.
    expect(all(h, '.ppk-draw__ink[aria-pressed="true"]').map((b) => b.dataset.ink)).toEqual([DRAW_PAD_INKS[0]]);
    expect(all(h, '.ppk-draw__size[aria-pressed="true"]').map((b) => Number(b.dataset.size))).toEqual([DRAW_PAD_SIZES[1]]);
    expect(q(h, '.ppk-draw__done .ppk-btn__label').textContent).toBe('Done');
    expect(q(h, '.ppk-draw__done').classList.contains('ppk-btn--primary')).toBe(true);
    // Tools are icons, not words.
    expect(q(h, '[data-tool="undo"]').textContent).toBe('');
    expect(q(h, '[data-tool="clear"]').textContent).toBe('');
    // Nothing to undo, clear or send yet.
    expect((q(h, '[data-tool="undo"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q(h, '[data-tool="clear"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
    expect(['#ffffff', 'rgb(255, 255, 255)']).toContain(q(h, '.ppk-draw__paper').style.background);
  });

  it('takes its own inks, brushes, paper and label', () => {
    const h = show({ colors: ['#112233', '#445566'], sizes: [3, 9, 27, 81], bg: '#203040', submitLabel: 'Send' });
    expect(all(h, '.ppk-draw__ink').map((b) => b.dataset.ink)).toEqual(['#112233', '#445566']);
    expect(all(h, '.ppk-draw__size').map((b) => Number(b.dataset.size))).toEqual([3, 9, 27, 81]);
    expect(q(h, '.ppk-draw__done .ppk-btn__label').textContent).toBe('Send');
    drag(h, [
      [100, 100],
      [300, 300],
    ]);
    const drawing = done(h);
    expect(drawing.bg).toBe('#203040');
    expect(drawing.strokes[0]).toMatchObject({ c: '#112233', w: 9 });
  });

  it('draws in drawing units: whole numbers, x to 1000, y to 1000 / aspect, held to the edges', () => {
    const h = show({ aspect: 2 });
    drag(h, [
      [100, 50],
      [400, 200],
      [1300, 900],
    ]);
    const drawing = done(h);
    expect(drawing).toMatchObject({ v: 1, aspect: 2, bg: DRAW_PAD_PAPER });
    expect(drawing.strokes).toHaveLength(1);
    const p = drawing.strokes[0]!.p;
    expect(p.slice(0, 2)).toEqual([100, 50]);
    expect(p.slice(-2)).toEqual([1000, 500]);
    expect(p.every(Number.isInteger)).toBe(true);
  });

  it('draws with the ink and brush picked, and marks them', () => {
    const h = show();
    all(h, '.ppk-draw__ink')[3]!.click();
    all(h, '.ppk-draw__size')[2]!.click();
    expect(all(h, '.ppk-draw__ink')[3]!.getAttribute('aria-pressed')).toBe('true');
    expect(all(h, '.ppk-draw__ink')[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(all(h, '.ppk-draw__size')[2]!.getAttribute('aria-pressed')).toBe('true');
    expect(h.sounds.filter((s) => s === 'select')).toHaveLength(2);
    drag(h, wobble(100, 100, 600, 600));
    expect(done(h).strokes[0]).toMatchObject({ c: DRAW_PAD_INKS[3], w: DRAW_PAD_SIZES[2] });
  });

  it('shows a value and keeps drawing over it', () => {
    const h = show({ value: ROBOT });
    expect((q(h, '[data-tool="undo"]') as HTMLButtonElement).disabled).toBe(false);
    drag(h, wobble(100, 800, 900, 800));
    const drawing = done(h);
    expect(drawing.bg).toBe('#fff8e0');
    expect(drawing.strokes).toHaveLength(3);
    expect(drawing.strokes.slice(0, 2)).toEqual(ROBOT.strokes);
  });

  it('when locked, shows the drawing and takes no input', () => {
    const h = show({ value: ROBOT, locked: true });
    expect(q(h, '.ppk-draw').classList.contains('is-locked')).toBe(true);
    drag(h, wobble(100, 100, 600, 600));
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
    q(h, '.ppk-draw__done').click();
    expect(h.events).toEqual([]);
  });

  it('sends nothing while drawing unless live', () => {
    const h = show();
    drag(h, wobble(100, 100, 600, 600), { ms: 20 });
    q(h, '[data-tool="undo"]').click();
    drag(h, wobble(100, 100, 600, 600), { ms: 20 });
    expect(h.events).toEqual([]);
    done(h);
    expect(h.events.map(([, e]) => e.n)).toEqual(['drawing']);
  });
});

describe('draw pad: tools', () => {
  it('undo takes back the last stroke', () => {
    const h = show();
    drag(h, wobble(100, 100, 600, 100));
    drag(h, wobble(100, 500, 600, 500));
    q(h, '[data-tool="undo"]').click();
    const drawing = done(h);
    expect(drawing.strokes).toHaveLength(1);
    expect(drawing.strokes[0]!.p[1]).toBeLessThan(200);
  });

  it('clears only on a hold, and says so with a wiggle when let go too soon', () => {
    const h = show();
    drag(h, wobble(100, 100, 600, 100));
    holdClear(h, 120);
    expect(q(h, '[data-tool="clear"]').classList.contains('is-nudged')).toBe(true);
    expect((q(h, '[data-tool="undo"]') as HTMLButtonElement).disabled).toBe(false);
    holdClear(h);
    expect((q(h, '[data-tool="undo"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
    drag(h, wobble(300, 300, 400, 400));
    expect(done(h).strokes).toHaveLength(1);
  });

  it('Done rests after sending until the drawing changes', () => {
    const h = show();
    drag(h, wobble(100, 100, 600, 100));
    done(h);
    const button = q(h, '.ppk-draw__done') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.classList.contains('is-sent')).toBe(true);
    expect(h.sounds).toContain('confirm');
    button.click();
    expect(named(h, 'drawing')).toHaveLength(1);
    drag(h, wobble(100, 400, 600, 400));
    expect(button.disabled).toBe(false);
    expect(done(h).strokes).toHaveLength(2);
  });
});

describe('draw pad: touch', () => {
  it('draws with one finger; a second finger is ignored', () => {
    const h = show();
    const well = q(h, '.ppk-draw__well');
    pointer(well, 'pointerdown', 1, ...glass(100, 100));
    pointer(well, 'pointerdown', 2, ...glass(800, 800));
    pointer(well, 'pointermove', 2, ...glass(900, 900));
    pointer(well, 'pointermove', 1, ...glass(300, 100));
    pointer(well, 'pointerup', 2, ...glass(900, 900));
    pointer(well, 'pointermove', 1, ...glass(300, 300));
    pointer(well, 'pointerup', 1, ...glass(300, 300));
    const drawing = done(h);
    expect(drawing.strokes).toHaveLength(1);
    expect(drawing.strokes[0]!.p).toEqual([100, 100, 300, 100, 300, 300]);
  });

  it('draws with a mouse’s main button only', () => {
    const h = show();
    const well = q(h, '.ppk-draw__well');
    pointer(well, 'pointerdown', 1, ...glass(100, 100), 2);
    pointer(well, 'pointermove', 1, ...glass(400, 400));
    pointer(well, 'pointerup', 1, ...glass(400, 400));
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
    drag(h, [
      [100, 100],
      [400, 400],
    ]);
    expect(done(h).strokes).toHaveLength(1);
  });

  it('takes a touch just off the paper’s edge, not one far from it', () => {
    const h = show();
    const well = q(h, '.ppk-draw__well');
    pointer(well, 'pointerdown', 1, PAPER_X - 6, PAPER_Y + 100);
    pointer(well, 'pointerup', 1, PAPER_X - 6, PAPER_Y + 100);
    pointer(well, 'pointerdown', 2, PAPER_X + 100, PAPER_Y + PAPER_W + 120);
    pointer(well, 'pointerup', 2, PAPER_X + 100, PAPER_Y + PAPER_W + 120);
    const drawing = done(h);
    expect(drawing.strokes).toEqual([{ c: DRAW_PAD_INKS[0], w: DRAW_PAD_SIZES[1], p: [0, 200] }]);
  });

  it('a tap is a dot', () => {
    const h = show();
    drag(h, [[250, 250]]);
    expect(done(h).strokes[0]!.p).toEqual([250, 250]);
  });

  it('ends a stroke when the page lets go of the finger', () => {
    const h = show({ live: true });
    drag(h, wobble(100, 100, 500, 500), { lift: false, ms: 10 });
    window.dispatchEvent(new Event('blur'));
    expect(stream(h).at(-1)).toEqual({ n: 'stroke-end' });
    // The finger's later moves start nothing.
    pointer(q(h, '.ppk-draw__well'), 'pointermove', 1, ...glass(700, 700));
    expect(done(h).strokes).toHaveLength(1);
  });

  it('maps touches through a stage drawn rotated', () => {
    // A portrait phone, 390 x 844, with the stage turned a quarter. The paper
    // is at (100, 50) on the stage, 400 x 200, which on the glass is (140, 100),
    // 200 wide and 400 tall.
    const frame = new Frame({ x: 0, y: 0, width: 390, height: 844 }, true);
    const events: PartEvent[] = [];
    const glassBoxes = new Map<string, Box>([
      ['ppk-draw__canvas', { x: 140, y: 100, width: 200, height: 400 }],
      ['ppk-draw__fit', { x: 140, y: 100, width: 200, height: 400 }],
    ]);
    const ctx: PartContext = {
      slot: 'content',
      emit: (event) => void events.push(event),
      axis() {},
      releaseAxis() {},
      now: () => 0,
      frame: () => frame,
      boxOf: (el) => {
        for (const [cls, box] of glassBoxes) if (el.classList.contains(cls)) return frame.boxToLocal(box);
        return { x: 0, y: 0, width: 0, height: 0 };
      },
      point: (event) => frame.toLocal(event.clientX, event.clientY),
      sfx() {},
      vibrate() {},
      me: () => null,
      players: () => [],
    };
    const handle = drawPad({ type: 'draw', id: 'pad', aspect: 2 }, ctx);
    document.body.append(handle.el);
    handle.resize?.();
    const well = handle.el.querySelector('.ppk-draw__well')!;
    // Stage (x, y) is glass (390 - y, x).
    const at = (sx: number, sy: number): [number, number] => [390 - sy, sx];
    pointer(well, 'pointerdown', 1, ...at(100, 50));
    pointer(well, 'pointermove', 1, ...at(300, 150));
    pointer(well, 'pointermove', 1, ...at(500, 250));
    pointer(well, 'pointerup', 1, ...at(500, 250));
    (handle.el.querySelector('.ppk-draw__done') as HTMLButtonElement).click();
    const sent = events.find((e) => e.n === 'drawing');
    expect(sent?.n === 'drawing' && sent.drawing.strokes[0]!.p).toEqual([0, 0, 1000, 500]);
    handle.destroy();
    handle.el.remove();
  });
});

describe('draw pad: live', () => {
  it('streams start, batched adds and end, then undo and clear, in order', () => {
    const h = show({ live: true });
    const well = q(h, '.ppk-draw__well');
    pointer(well, 'pointerdown', 1, ...glass(100, 100));
    expect(stream(h)).toEqual([{ n: 'stroke-start', c: DRAW_PAD_INKS[0], w: DRAW_PAD_SIZES[1], x: 100, y: 100 }]);
    // A zigzag, so every point is kept; one move every 10 ms.
    const zig: Array<[number, number]> = [];
    for (let i = 1; i <= 30; i++) zig.push([100 + i * 20, i % 2 === 0 ? 100 : 160]);
    for (const [x, y] of zig) {
      vi.advanceTimersByTime(10);
      pointer(well, 'pointermove', 1, ...glass(x, y));
    }
    const adds = named(h, 'stroke-add');
    // Batched: one message about every 50 ms, not one per move.
    expect(adds.length).toBeGreaterThanOrEqual(Math.floor((30 * 10) / LIVE_BATCH_MS) - 1);
    expect(adds.length).toBeLessThanOrEqual(Math.ceil((30 * 10) / LIVE_BATCH_MS) + 1);
    pointer(well, 'pointerup', 1, ...glass(700, 100));
    expect(stream(h).at(-1)).toEqual({ n: 'stroke-end' });

    drag(h, wobble(100, 600, 900, 600), { ms: 16 });
    q(h, '[data-tool="undo"]').click();
    drag(h, wobble(100, 800, 900, 800), { ms: 16 });
    const names = stream(h).map((e) => e.n);
    // Every stroke is start, adds, end; nothing comes between.
    expect(names.join(' ').replace(/ stroke-add/g, '')).toBe('stroke-start stroke-end stroke-start stroke-end undo stroke-start stroke-end');
    const drawing = done(h);
    expect(replay(stream(h))).toEqual(drawing.strokes);
    expect(drawing.strokes).toHaveLength(2);

    holdClear(h);
    expect(stream(h).at(-1)).toEqual({ n: 'clear' });
    expect(replay(stream(h))).toEqual([]);
  });

  it('a slow straight line still reaches the TV while it is drawn', () => {
    const h = show({ live: true });
    const well = q(h, '.ppk-draw__well');
    pointer(well, 'pointerdown', 1, ...glass(100, 500));
    for (let i = 1; i <= 40; i++) {
      vi.advanceTimersByTime(25);
      pointer(well, 'pointermove', 1, ...glass(100 + i * 10, 500));
    }
    // A second in, with the finger still down, the TV has most of the line.
    const sofar = replay(stream(h));
    expect(sofar[0]!.p.at(-2)).toBeGreaterThan(350);
    pointer(well, 'pointerup', 1, ...glass(500, 500));
    expect(replay(stream(h))).toEqual(done(h).strokes);
  });

  it('ends a stroke before an undo or a Done pressed with another finger', () => {
    const h = show({ live: true });
    drag(h, wobble(100, 100, 600, 100));
    drag(h, wobble(100, 500, 600, 500), { lift: false, ms: 10 });
    q(h, '[data-tool="undo"]').click();
    expect(stream(h).slice(-2)).toEqual([{ n: 'stroke-end' }, { n: 'undo' }]);
    drag(h, wobble(100, 700, 600, 700), { lift: false, ms: 10 });
    const drawing = done(h);
    expect(h.events.at(-2)![1]).toEqual({ n: 'stroke-end' });
    expect(replay(stream(h))).toEqual(drawing.strokes);
    expect(drawing.strokes).toHaveLength(2);
  });

  it('tags the stream with the revision of the screen on show', () => {
    const h = show({ live: true }, 7);
    drag(h, wobble(100, 100, 600, 100), { ms: 20 });
    expect(new Set(h.events.map(([, , rev]) => rev))).toEqual(new Set([7]));
    expect(new Set(h.events.map(([id]) => id))).toEqual(new Set(['pad']));
  });
});

describe('draw pad: caps', () => {
  it('stops taking strokes at the cap, with a shake and a thud', () => {
    const h = show();
    const well = q(h, '.ppk-draw__well');
    for (let i = 0; i < MAX_DRAWING_STROKES + 5; i++) {
      pointer(well, 'pointerdown', 1, ...glass(10 + (i % 40) * 24, 10 + Math.floor(i / 40) * 40));
      pointer(well, 'pointerup', 1, 0, 0);
    }
    expect(h.sounds.filter((s) => s === 'error')).toHaveLength(5);
    expect(q(h, '.ppk-draw__paper').classList.contains('is-full')).toBe(true);
    expect(h.buzzes.length).toBeGreaterThan(0);
    expect(done(h).strokes).toHaveLength(MAX_DRAWING_STROKES);
  });

  it('stops taking points at the cap, mid-stroke, and keeps what came before', () => {
    const h = show();
    const well = q(h, '.ppk-draw__well');
    // A dense zigzag scribble: every point is a corner, so every point is kept.
    for (let s = 0; s < 20; s++) {
      pointer(well, 'pointerdown', 1, ...glass(20, 20 + s * 45));
      for (let i = 1; i <= 400; i++) pointer(well, 'pointermove', 1, ...glass(20 + (i % 2) * 960, 20 + s * 45 + (i % 4 < 2 ? 0 : 20)));
      pointer(well, 'pointerup', 1, 0, 0);
    }
    expect(h.sounds).toContain('error');
    const drawing = done(h);
    const points = drawing.strokes.reduce((n, s) => n + s.p.length / 2, 0);
    expect(points).toBeLessThanOrEqual(MAX_DRAWING_POINTS);
    expect(points).toBeGreaterThan(MAX_DRAWING_POINTS - 30);
  });

  it('keeps a long scribble under the message size cap, whatever the inks', () => {
    for (const colors of [undefined, ['rgba(250, 128, 114, 0.95)', 'hsl(210deg 80% 40% / 0.9)']]) {
      const h = show({ colors, sizes: [12.375, 33.125] });
      const well = q(h, '.ppk-draw__well');
      let n = 0;
      for (let s = 0; s < MAX_DRAWING_STROKES; s++) {
        all(h, '.ppk-draw__ink')[s % all(h, '.ppk-draw__ink').length]!.click();
        pointer(well, 'pointerdown', 1, ...glass(500, 500));
        for (let i = 0; i < 14; i++) {
          n += 1;
          // Long numbers: points near the far corner, each a sharp turn.
          pointer(well, 'pointermove', 1, ...glass(i % 2 ? 990 - (n % 7) : 900 + (n % 11), 990 - (n % 13) * (i % 3)));
        }
        pointer(well, 'pointerup', 1, 0, 0);
      }
      const drawing = done(h);
      const message = JSON.stringify({ t: 'relay', d: ['e', 'pad', { n: 'drawing', drawing }, 123456789] });
      expect(new TextEncoder().encode(message).length).toBeLessThanOrEqual(MAX_PHONE_MESSAGE_BYTES);
      const points = drawing.strokes.reduce((total, s) => total + s.p.length / 2, 0);
      expect(points).toBeLessThanOrEqual(MAX_DRAWING_POINTS);
      expect(drawing.strokes.length).toBeLessThanOrEqual(MAX_DRAWING_STROKES);
      if (colors) {
        // Long ink names reach the byte budget before the point cap.
        expect(points).toBeLessThan(MAX_DRAWING_POINTS);
        expect(message.length).toBeGreaterThan(MAX_PHONE_MESSAGE_BYTES - 2048);
      }
    }
  });

  it('undo makes room again', () => {
    const h = show();
    const well = q(h, '.ppk-draw__well');
    for (let i = 0; i < MAX_DRAWING_STROKES; i++) {
      pointer(well, 'pointerdown', 1, ...glass(500, 500));
      pointer(well, 'pointerup', 1, 0, 0);
    }
    drag(h, [[100, 100]]);
    expect(h.sounds).toContain('error');
    q(h, '[data-tool="undo"]').click();
    drag(h, [[100, 100]]);
    const drawing = done(h);
    expect(drawing.strokes).toHaveLength(MAX_DRAWING_STROKES);
    expect(drawing.strokes.at(-1)!.p).toEqual([100, 100]);
  });
});

describe('draw pad: updates and reconnects', () => {
  it('keeps the strokes when the same screen comes again, at the same or a new revision', () => {
    const h = show({}, 3);
    drag(h, wobble(100, 100, 600, 100));
    all(h, '.ppk-draw__ink')[2]!.click();
    h.host(['s', form(), 3]);
    drag(h, wobble(100, 400, 600, 400));
    h.host(['s', form(), 4]);
    expect(all(h, '.ppk-draw__ink')[2]!.getAttribute('aria-pressed')).toBe('true');
    const drawing = done(h);
    expect(drawing.strokes).toHaveLength(2);
    expect(drawing.strokes[1]!.c).toBe(DRAW_PAD_INKS[2]);
    expect(h.events.at(-1)![2]).toBe(4);
  });

  it('keeps a stroke going through a re-send in the middle of it', () => {
    const h = show({ live: true });
    const well = q(h, '.ppk-draw__well');
    pointer(well, 'pointerdown', 1, ...glass(100, 100));
    pointer(well, 'pointermove', 1, ...glass(300, 160));
    pointer(well, 'pointermove', 1, ...glass(500, 100));
    h.host(['s', form({ live: true }, { timer: { type: 'timer', id: 't', endsAt: 2_000_000, durationMs: 60_000 } }), 2]);
    pointer(well, 'pointermove', 1, ...glass(700, 160));
    pointer(well, 'pointerup', 1, ...glass(700, 160));
    expect(stream(h).filter((e) => e.n === 'stroke-start')).toHaveLength(1);
  });

  it('keeps the strokes through a patch to another part, or to another prop', () => {
    const h = start();
    h.host(['s', form({}, { timer: { type: 'timer', id: 't', endsAt: 2_000_000, durationMs: 60_000 } }), 1]);
    drag(h, wobble(100, 100, 600, 100));
    h.host(['p', 't', { pausedLeftMs: 20_000 }, 1]);
    h.host(['p', 'pad', { submitLabel: 'Send' }, 1]);
    expect(q(h, '.ppk-draw__done .ppk-btn__label').textContent).toBe('Send');
    expect(done(h).strokes).toHaveLength(1);
  });

  it('shows a new value when the host sends one on purpose', () => {
    const h = show();
    drag(h, wobble(100, 100, 600, 100));
    h.host(['p', 'pad', { value: ROBOT }, 1]);
    expect(done(h).strokes).toEqual(ROBOT.strokes);
    // Taking the value away empties the page.
    h.host(['p', 'pad', { value: null }, 1]);
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
  });

  it('takes a value that only repeats what is drawn as an echo, even mid-stroke', () => {
    const h = show();
    drag(h, [
      [100, 100],
      [300, 300],
    ]);
    const first = done(h);
    drag(h, [
      [500, 500],
      [700, 500],
    ], { lift: false });
    h.host(['p', 'pad', { value: first }, 1]);
    pointer(q(h, '.ppk-draw__well'), 'pointermove', 1, ...glass(700, 700));
    pointer(q(h, '.ppk-draw__well'), 'pointerup', 1, ...glass(700, 700));
    const drawing = done(h);
    expect(drawing.strokes).toHaveLength(2);
    expect(drawing.strokes[1]!.p).toEqual([500, 500, 700, 500, 700, 700]);
  });

  it('locks when the host says so after Done, and a reopened pad starts afresh', () => {
    const h = show();
    drag(h, wobble(100, 100, 600, 100));
    const drawing = done(h);
    h.host(['p', 'pad', { locked: true, value: drawing }, 1]);
    expect(q(h, '.ppk-draw').classList.contains('is-locked')).toBe(true);
    expect((q(h, '[data-tool="undo"]') as HTMLButtonElement).disabled).toBe(true);
    // The next round on the same layout: not locked, no value.
    h.host(['s', form(), 2]);
    expect(q(h, '.ppk-draw').classList.contains('is-locked')).toBe(false);
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
    // Locked without a value, then unlocked: also a fresh page.
    drag(h, wobble(100, 100, 600, 100));
    h.host(['p', 'pad', { locked: true }, 2]);
    h.host(['p', 'pad', { locked: null }, 2]);
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
  });

  it('ends a stroke when the host locks the pad mid-stroke', () => {
    const h = show({ live: true });
    drag(h, wobble(100, 100, 600, 100), { lift: false, ms: 10 });
    h.host(['p', 'pad', { locked: true }, 1]);
    expect(stream(h).at(-1)).toEqual({ n: 'stroke-end' });
    pointer(q(h, '.ppk-draw__well'), 'pointermove', 1, ...glass(700, 700));
    pointer(q(h, '.ppk-draw__well'), 'pointerup', 1, ...glass(700, 700));
    expect(stream(h).filter((e) => e.n === 'stroke-end')).toHaveLength(1);
  });

  it('a fresh page given the same props shows the value, locked or open', () => {
    const locked = show({ value: ROBOT, locked: true });
    expect(q(locked, '.ppk-draw').classList.contains('is-locked')).toBe(true);
    const openPad = show({ value: ROBOT });
    expect(q(openPad, '.ppk-draw').classList.contains('is-locked')).toBe(false);
    expect(done(openPad).strokes).toEqual(ROBOT.strokes);
  });

  it('a Done the host may not have heard can be pressed again after it updates the part', () => {
    const h = show();
    drag(h, wobble(100, 100, 600, 100));
    done(h);
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(true);
    h.host(['s', form(), 2]);
    expect((q(h, '.ppk-draw__done') as HTMLButtonElement).disabled).toBe(false);
    expect(done(h).strokes).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Painting
// ---------------------------------------------------------------------------

describe('draw pad: painting', () => {
  /** A 2D context that counts what is called on it. */
  function countingContext(): { calls: Record<string, number>; context: CanvasRenderingContext2D } {
    const calls: Record<string, number> = {};
    const context = new Proxy({} as Record<string | symbol, unknown>, {
      get(target, key) {
        if (key in target) return target[key];
        return (..._args: unknown[]) => {
          calls[String(key)] = (calls[String(key)] ?? 0) + 1;
        };
      },
      set(target, key, value) {
        target[key] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    return { calls, context };
  }

  it('paints each move as one new segment and never repaints everything while drawing', () => {
    const { calls, context } = countingContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context as never);
    const h = show({ value: ROBOT });
    const repaints = calls.fillRect ?? 0;
    expect(repaints).toBeGreaterThan(0);
    const canvas = q(h, '.ppk-draw__canvas') as HTMLCanvasElement;
    expect(canvas.width).toBe(500);
    expect(canvas.height).toBe(500);

    const well = q(h, '.ppk-draw__well');
    pointer(well, 'pointerdown', 1, ...glass(100, 100));
    const before = calls.quadraticCurveTo ?? 0;
    for (let i = 1; i <= 50; i++) pointer(well, 'pointermove', 1, ...glass(100 + i * 12, 100 + (i % 2) * 40));
    pointer(well, 'pointerup', 1, ...glass(700, 100));
    expect(calls.fillRect).toBe(repaints);
    expect((calls.quadraticCurveTo ?? 0) - before).toBe(49);

    // Undo is a repaint.
    q(h, '[data-tool="undo"]').click();
    expect(calls.fillRect).toBe(repaints + 1);
  });

  it('smooths close points through their midpoints but keeps the corners of long runs', () => {
    const path: Array<[string, number[]]> = [];
    const g = new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, key) => (key in target ? target[key] : (...args: number[]) => void path.push([String(key), args])),
      set: (target, key, value) => ((target[key] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    // An L of two long runs: straight to within CORNER_REACH of the corner, then a short curve.
    paintStroke(g, { c: '#000000', w: 10, p: [0, 0, 400, 0, 400, 400] });
    expect(path.filter(([k]) => k !== 'beginPath' && k !== 'stroke')).toEqual([
      ['moveTo', [0, 0]],
      ['lineTo', [400 - CORNER_REACH, 0]],
      ['quadraticCurveTo', [400, 0, 400, CORNER_REACH]],
      ['lineTo', [400, 400]],
    ]);
    // Close points: curves from midpoint to midpoint.
    path.length = 0;
    paintStroke(g, { c: '#000000', w: 10, p: [0, 0, 10, 0, 10, 10] });
    expect(path.find(([k]) => k === 'quadraticCurveTo')![1]).toEqual([10, 0, 10, 5]);
    // A single point is a dot.
    path.length = 0;
    paintStroke(g, { c: '#000000', w: 10, p: [50, 60] });
    expect(path.map(([k]) => k)).toEqual(['beginPath', 'arc', 'fill']);
  });

  it('sizes the paper to its well at the aspect, for the screen’s density', () => {
    const { context } = countingContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context as never);
    vi.stubGlobal('devicePixelRatio', 2);
    const h = show({ aspect: 0.5 });
    const paper = q(h, '.ppk-draw__paper');
    // The well is 500 x 700: a half-wide page is 350 x 700.
    expect([paper.style.width, paper.style.height]).toEqual(['350px', '700px']);
    const canvas = q(h, '.ppk-draw__canvas') as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([700, 1400]);
    vi.unstubAllGlobals();
  });
});

// ---------------------------------------------------------------------------
// The dev wall's bots
// ---------------------------------------------------------------------------

describe('a bot at a live draw pad', () => {
  class FakeBotClient implements BotClient {
    events: Array<{ partId: PartId; event: PartEvent; rev: number }> = [];
    private listener: ((payload: HostToPhone) => void) | null = null;
    private readonly snapshot = snapshot();
    room = { get: (): RoomSnapshot | null => this.snapshot };
    inputs = { set() {}, releaseAll() {} };
    me(): PlayerPublic | null {
      return this.snapshot.players[0]!;
    }
    setReady(): void {}
    sendEvent(partId: PartId, event: PartEvent, rev: number): boolean {
      this.events.push({ partId, event, rev });
      return true;
    }
    onHostMessage(listener: (payload: HostToPhone) => void): () => void {
      this.listener = listener;
      return () => {
        this.listener = null;
      };
    }
    host(payload: HostToPhone): void {
      this.listener?.(JSON.parse(JSON.stringify(payload)) as HostToPhone);
    }
  }

  function seeded(seed = 11): () => number {
    let state = seed;
    return () => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return state / 0x7fffffff;
    };
  }

  it('streams its strokes over several ticks, then hands in the same drawing', () => {
    const client = new FakeBotClient();
    const bot = new Bot(client, { random: seeded() });
    client.host(['s', form({ live: true, aspect: 4 / 3 }), 5]);
    let ticks = 0;
    for (let t = 0; t < 20_000 && !client.events.some((e) => e.event.n === 'drawing'); t += 80) {
      bot.tick(t);
      ticks += 1;
    }
    const events = client.events.map((e) => e.event);
    const last = events.at(-1)!;
    expect(last.n).toBe('drawing');
    const live = events.slice(0, -1);
    expect(live[0]!.n).toBe('stroke-start');
    expect(live.at(-1)!.n).toBe('stroke-end');
    expect(live.filter((e) => e.n === 'stroke-add').length).toBeGreaterThan(live.filter((e) => e.n === 'stroke-start').length);
    expect(last.n === 'drawing' && replay(live)).toEqual(last.n === 'drawing' && last.drawing.strokes);
    // Drawn over time, not in one burst.
    const firstAt = client.events.findIndex((e) => e.event.n === 'stroke-start');
    expect(ticks - firstAt).toBeGreaterThan(5);
    expect(new Set(client.events.map((e) => e.rev))).toEqual(new Set([5]));

    // And never again for the same screen.
    for (let t = 20_000; t < 30_000; t += 80) bot.tick(t);
    expect(client.events.filter((e) => e.event.n === 'drawing')).toHaveLength(1);
  });

  it('hands in a drawing alone when the pad is not live', () => {
    const client = new FakeBotClient();
    const bot = new Bot(client, { random: seeded() });
    client.host(['s', form(), 1]);
    for (let t = 0; t < 10_000; t += 80) bot.tick(t);
    expect(client.events.map((e) => e.event.n)).toEqual(['drawing']);
  });
});

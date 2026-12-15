// @vitest-environment happy-dom
// Doodle Telephone with a real draw pad on one phone, through a host refresh in
// the middle of drawing. The pad has strokes the host's last checkpoint does
// not: they must all end up in the chain, and the pad must never be handed a
// picture (a `value`) that replaces them.
//
// And a phone that drops across a step: it comes back in a later drawing step
// on a fresh pad. Its old picture is not sent again as the new step's, and a
// Done it pressed offline does not land in the new step.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import { PassingOrder, TEXT_ID, stepPadId } from '../../client/src/games/_doodle-kit/index.ts';
import game from '../../client/src/games/doodle-telephone/host.ts';
import type { Saved } from '../../client/src/games/doodle-telephone/host.ts';
import { PAD_ASPECT } from '../../client/src/games/doodle-telephone/rules.ts';
import { Store } from '../../client/src/net/clients.ts';
import type { Drawing, PartEvent } from '../../shared/controller.ts';
import type { HostToPhone, PlayerId, RoomSnapshot } from '../../shared/protocol.ts';
import { playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;

const PAPER_X = 20;
const PAPER_Y = 100;
const PAPER_W = 500;
const PAPER_H = PAPER_W / PAD_ASPECT;
const ME: PlayerId = 'p2';

/** A phone running the real controller kit, wired to whichever host is up. */
interface Phone {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  /** The host it talks to; null while its link is down. */
  host: Play | null;
  /** How many of the host's messages it has taken. */
  read: number;
  /** Everything the pad sent, in order, and the part each went from. */
  sent: PartEvent[];
  from: string[];
  /** The link is up. While it is down nothing goes either way, and what the host sends meanwhile is lost. */
  online: boolean;
}

const runs: Play[] = [];
let phone: Phone | null = null;

function makePhone(t: Play): Phone {
  const listeners = new Set<(payload: HostToPhone) => void>();
  const me = t.link.players.find((p) => p.id === ME)!;
  const room = new Store<RoomSnapshot | null>({
    code: '123456',
    phase: 'playing',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [me],
    now: 0,
  } as RoomSnapshot);
  const mount = document.createElement('div');
  document.body.append(mount);
  const out: Phone = { runtime: undefined as unknown as ControllerRuntime, mount, host: t, read: 0, sent: [], from: [], online: true };
  out.runtime = createControllerRuntime({
    mount,
    client: {
      onHostMessage(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      sendEvent(partId, event, rev) {
        const host = out.host;
        if (!host || !out.online) return false;
        out.sent.push(structuredClone(event));
        out.from.push(partId);
        host.link.event(ME, partId, structuredClone(event), rev);
        return true;
      },
      inputs: { set() {}, release() {}, releaseAll() {}, resync() {} },
      serverNow: () => 1_000_000,
      me: () => me,
      room,
    },
    audio: { sfx: () => {} },
    measure: () => ({ x: 0, y: 0, width: 540, height: 960 }),
    boxOf: (el) => {
      if (el.classList.contains('ppk-draw__canvas')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: PAPER_H };
      if (el.classList.contains('ppk-draw__fit')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: 800 };
      return { x: 0, y: 0, width: 0, height: 0 };
    },
    vibrate: () => {},
  });
  // Messages from the host reach the phone when `deliver` is called, never inside a host call.
  (out as Phone & { listeners: typeof listeners }).listeners = listeners;
  return out;
}

/** Hands the phone what its host has sent it since last time. */
function deliver(p: Phone): void {
  const host = p.host;
  if (!host) return;
  const all = host.link.to(ME);
  const listeners = (p as Phone & { listeners: Set<(payload: HostToPhone) => void> }).listeners;
  for (; p.read < all.length; p.read++) {
    if (!p.online) continue;
    const copy = JSON.parse(JSON.stringify(all[p.read])) as HostToPhone;
    for (const listener of [...listeners]) listener(copy);
  }
}

/** The phone now talks to `t` (a host that came back), from its first message. */
function switchHost(p: Phone, t: Play | null): void {
  p.host = t;
  p.read = 0;
}

/** Host and phone time move on together, `step` ms at a time, promise callbacks let run between. */
async function wait(t: Play, ms: number, step = 16): Promise<void> {
  for (let spent = 0; spent < ms; spent += step) {
    t.run(step);
    vi.advanceTimersByTime(step);
    if (phone) deliver(phone);
    await settle();
  }
}

function pointer(el: Element, type: string, x: number, y: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: 1, clientX: x, clientY: y, button: 0 });
  el.dispatchEvent(event);
}

const glass = (x: number, y: number): [number, number] => [PAPER_X + (x * PAPER_W) / 1000, PAPER_Y + (y * PAPER_W) / 1000];

/** A wobbly stroke across the paper (drawing units), many points, so a thinned copy differs. */
async function stroke(t: Play, p: Phone, y: number): Promise<void> {
  const well = p.mount.querySelector('.ppk-draw__well')!;
  for (let i = 0; i <= 24; i++) {
    const x = 80 + i * 34;
    pointer(well, i === 0 ? 'pointerdown' : 'pointermove', ...glass(x, y + Math.sin(i * 0.8) * 40 + (i % 3) * 7));
    await wait(t, 16);
  }
  pointer(well, 'pointerup', ...glass(80 + 24 * 34, y));
  await wait(t, 200);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
});

afterEach(() => {
  phone?.runtime.dispose();
  phone?.mount.remove();
  phone = null;
  for (const t of runs.splice(0)) t.session.destroy();
  vi.useRealTimers();
});

function begin(resume?: Saved): Play {
  const t = playGame(game, { players: 4, resume });
  runs.push(t);
  return t;
}

const drawing = (t: Play): boolean => {
  const screen = t.screen(ME);
  return screen?.template === 'form' && screen.content.type === 'draw';
};

/** Everyone writes a prompt (from the harness); waits for the drawing step. */
async function toDrawing(t: Play): Promise<void> {
  t.go();
  await wait(t, 200);
  for (const id of ['p1', 'p2', 'p3', 'p4']) t.link.event(id, TEXT_ID, { n: 'text', text: `prompt ${id}` });
  for (let i = 0; i < 400 && !drawing(t); i++) await wait(t, 50);
  expect(drawing(t)).toBe(true);
}

const drawnBy = (t: Play, id: PlayerId): Drawing | undefined => {
  const entry = t
    .saved()
    ?.chains.flatMap((c) => c.entries)
    .find((e) => e.author === id && e.kind === 'drawing');
  return entry?.kind === 'drawing' ? entry.drawing : undefined;
};

const others = (t: Play): void => {
  for (const id of ['p1', 'p3', 'p4']) {
    t.link.event(id, stepPadId(t.saved()!.step), { n: 'drawing', drawing: { v: 1, aspect: PAD_ASPECT, bg: '#ffffff', strokes: [{ c: '#2b2140', w: 12, p: [100, 100, 500, 500] }] } });
  }
};

describe('Doodle Telephone with the real draw pad', () => {
  it('keeps strokes drawn after the last checkpoint through a host refresh', async () => {
    const t = begin();
    phone = makePhone(t);
    await toDrawing(t);
    deliver(phone);
    await stroke(t, phone, 200);
    await stroke(t, phone, 450);
    // Saved every few seconds: the checkpoint has the first two strokes.
    await wait(t, 5_500);
    const saved = JSON.parse(JSON.stringify(t.saved())) as Saved;
    expect(saved.sketches[ME]?.strokes).toHaveLength(2);
    // A third stroke, then the host page reloads before the next save.
    await stroke(t, phone, 700);
    expect(phone.sent.filter((e) => e.n === 'stroke-start')).toHaveLength(3);
    switchHost(phone, null);

    const again = begin(saved);
    switchHost(phone, again);
    again.go();
    await wait(again, 3_000);
    // No screen from the new host carried a picture for the pad.
    for (const { screen } of again.link.screensTo(ME)) {
      if (screen?.template === 'form' && screen.content.type === 'draw') expect(screen.content.value).toBeUndefined();
    }
    // The pad still has its three strokes, and sent them all again.
    const resend = phone.sent.slice(phone.sent.findLastIndex((e) => e.n === 'clear'));
    expect(resend.filter((e) => e.n === 'stroke-start')).toHaveLength(3);
    // Nobody presses Done on this phone: at the time-out the chain gets all three.
    others(again);
    for (let i = 0; i < 200 && !drawnBy(again, ME); i++) await wait(again, 1_000, 250);
    expect(drawnBy(again, ME)?.strokes).toHaveLength(3);
  }, 60_000);

  it('keeps strokes drawn while the phone was away during a host refresh', async () => {
    const t = begin();
    phone = makePhone(t);
    await toDrawing(t);
    deliver(phone);
    await stroke(t, phone, 200);
    await stroke(t, phone, 450);
    await wait(t, 5_500);
    const saved = JSON.parse(JSON.stringify(t.saved())) as Saved;
    expect(saved.sketches[ME]?.strokes).toHaveLength(2);

    // The phone's link drops; the host reloads; the phone draws on, offline.
    switchHost(phone, null);
    const again = begin(saved);
    again.link.disconnect(ME);
    again.go();
    await wait(again, 500);
    await stroke(again, phone, 700);
    // It comes back: the host puts the saved picture on the pad, which knows those
    // strokes as its own and keeps the newer one.
    switchHost(phone, again);
    again.link.reconnect(ME);
    await wait(again, 3_000);
    const patch = again.link.patchesTo(ME).find((p) => p.partId === stepPadId(again.saved()!.step) && 'value' in p.patch);
    expect((patch?.patch as { value?: Drawing } | undefined)?.value?.strokes).toEqual(saved.sketches[ME]!.strokes);
    others(again);
    for (let i = 0; i < 200 && !drawnBy(again, ME); i++) await wait(again, 1_000, 250);
    expect(drawnBy(again, ME)?.strokes).toHaveLength(3);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// A phone that drops across a step
// ---------------------------------------------------------------------------

const OTHERS: PlayerId[] = ['p1', 'p3', 'p4'];
const scribble = (ink: string): Drawing => ({ v: 1, aspect: PAD_ASPECT, bg: '#ffffff', strokes: [{ c: ink, w: 12, p: [100, 100, 500, 500, 900, 200] }] });

/** The fake phones do their work for the step being played, except `idle`. */
function othersWork(t: Play, idle: PlayerId[] = []): void {
  const step = t.saved()!.step;
  for (const id of OTHERS) {
    if (idle.includes(id)) continue;
    const screen = t.screen(id);
    if (screen?.template !== 'form') continue;
    if (screen.content.type === 'draw') t.link.event(id, stepPadId(step), { n: 'drawing', drawing: scribble('#2456ec') });
    if (screen.content.type === 'text') t.link.event(id, TEXT_ID, { n: 'text', text: `words ${id} ${step}` });
  }
}

/** Runs on until step `s` is being played and has handed out its screens. */
async function untilStep(t: Play, s: number): Promise<void> {
  for (let i = 0; i < 1000 && !(t.saved()!.step === s && (t.saved()!.draw || t.saved()!.text)); i++) await wait(t, 250, 50);
  expect(t.saved()!.step).toBe(s);
}

/** ME's drawings in the chains, in step order. */
const drawingsBy = (t: Play): Drawing[] =>
  t.saved()!.chains.flatMap((c) => c.entries.flatMap((e) => (e.kind === 'drawing' && e.author === ME ? [e.drawing] : [])));

/** The link drops (the harness's link too, so the host draws the player asleep). */
function drop(t: Play, p: Phone): void {
  p.online = false;
  t.link.disconnect(ME);
}

/** The link is back: the host sends the screen of the moment again. Returns how many events the phone had sent. */
async function back(t: Play, p: Phone): Promise<number> {
  const before = p.sent.length;
  p.online = true;
  t.link.reconnect(ME);
  await wait(t, 1_500);
  return before;
}

/** ME draws a new stroke and presses Done, online. */
async function drawAndDone(t: Play, p: Phone): Promise<void> {
  await stroke(t, p, 600);
  (p.mount.querySelector('.ppk-draw__done') as HTMLElement).click();
  await wait(t, 300);
}

describe('Doodle Telephone with the real draw pad: a phone that drops across a step', () => {
  it('does not let a Done pressed offline land in the next drawing step', async () => {
    const t = begin();
    phone = makePhone(t);
    await toDrawing(t);
    deliver(phone);
    // The chain ME works on next is left blank by its drawer now, so ME draws two steps in a row.
    const order = PassingOrder.load(t.saved()!.order);
    const next = order.chainOf(ME, 2);
    const blank = OTHERS.find((id) => order.chainOf(id, 1) === next)!;
    othersWork(t, [blank]);
    await stroke(t, phone, 200);
    // The link drops; Done, pressed with the link down, cannot go.
    drop(t, phone);
    (phone.mount.querySelector('.ppk-draw__done') as HTMLElement).click();
    await wait(t, 200);
    expect(phone.sent.some((e) => e.n === 'drawing')).toBe(false);
    // Step 1 runs out: ME's picture so far is its step-1 drawing.
    await untilStep(t, 2);
    expect(drawingsBy(t)).toHaveLength(1);
    expect(drawing(t)).toBe(true);

    // Back in step 2, drawing again: a fresh pad, and the waiting Done is not sent into it.
    const before = await back(t, phone);
    expect(phone.sent.slice(before)).toEqual([]);
    expect(phone.mount.querySelector('.ppk-draw__well')).not.toBeNull();
    expect(t.saved()!.draw!.answers[ME]).toBeUndefined();
    // What ME draws now is its step-2 drawing, from step 2's pad.
    await drawAndDone(t, phone);
    const sentDone = phone.sent.map((e, i) => (e.n === 'drawing' ? phone!.from[i] : null)).filter((id) => id !== null);
    expect(sentDone).toEqual([stepPadId(2)]);
    const answer = t.saved()!.draw!.answers[ME]!;
    expect(answer.strokes).toHaveLength(1);
    expect(answer.strokes[0]!.p).not.toEqual(drawingsBy(t)[0]!.strokes[0]!.p);
  }, 60_000);

  it('does not send the old picture again into a drawing step after missing a step', async () => {
    const t = begin();
    phone = makePhone(t);
    await toDrawing(t);
    deliver(phone);
    othersWork(t);
    await stroke(t, phone, 200);
    // The link drops mid-drawing; step 1 runs out, and step 2 (describing) goes by without ME.
    drop(t, phone);
    await untilStep(t, 2);
    expect(drawingsBy(t)).toHaveLength(1);
    othersWork(t);
    await untilStep(t, 3);
    expect(drawing(t)).toBe(true);

    // Back in step 3, drawing: a fresh pad, with nothing of the step-1 picture sent again.
    const before = await back(t, phone);
    expect(phone.sent.slice(before)).toEqual([]);
    expect(t.saved()!.draw!.answers[ME]).toBeUndefined();
    await drawAndDone(t, phone);
    const answer = t.saved()!.draw?.answers[ME] ?? drawingsBy(t)[1]!;
    expect(answer.strokes).toHaveLength(1);
    expect(answer.strokes[0]!.p).not.toEqual(drawingsBy(t)[0]!.strokes[0]!.p);
  }, 60_000);
});

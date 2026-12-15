// @vitest-environment happy-dom
// Copycat with one real phone: the controller runtime and the real draw pad,
// wired to the game through the harness's link, against fake phones for the
// others. What it guards: a phone that drops near the end of a step and comes
// back in the next one starts that step on a fresh pad. Its old picture is not
// sent again as the new step's picture, and a Done it pressed while offline
// does not land in the new step.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Drawing, FormScreen, PartEvent } from '../../shared/controller.ts';
import type { HostToPhone, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { ControllerClient, ControllerRuntime } from '../../client/src/controller-kit/index.ts';
import { Store } from '../../client/src/net/clients.ts';
import game, { PAD_ASPECT } from '../../client/src/games/copycat/host.ts';
import { stepPadId as padId } from '../../client/src/games/_doodle-kit/screens.ts';
import type { Saved } from '../../client/src/games/copycat/host.ts';
import type { DrawingEntry } from '../../client/src/games/_doodle-kit/types.ts';
import { playGame } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;

const PAPER_X = 20;
const PAPER_Y = 100;
const PAPER_W = 500;

interface Phone {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  /** Delivers what the game has sent since; while offline it is lost. */
  pump(): void;
  online: boolean;
  /** Every event that reached the game, with its part id. */
  sent: { partId: string; event: PartEvent }[];
}

const plays: Play[] = [];
const phones: Phone[] = [];

/** A real phone for player `id`, on the harness's link. */
function realPhone(t: Play, id: string): Phone {
  const listeners = new Set<(payload: HostToPhone) => void>();
  const room = new Store<RoomSnapshot | null>(t.link.room.get());
  let delivered = 0;
  const out: Phone = {
    runtime: undefined as unknown as ControllerRuntime,
    mount: document.createElement('div'),
    online: true,
    sent: [],
    pump() {
      const all = t.link.to(id);
      for (; delivered < all.length; delivered++) {
        if (!out.online) continue;
        const copy = structuredClone(all[delivered]!);
        for (const listener of [...listeners]) listener(copy);
      }
    },
  };
  const client: ControllerClient = {
    onHostMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sendEvent(partId, event, rev) {
      if (!out.online) return false;
      const copy = structuredClone(event);
      out.sent.push({ partId, event: copy });
      t.link.event(id, partId, copy, rev);
      return true;
    },
    inputs: { set() {}, release() {}, releaseAll() {}, resync() {} },
    serverNow: () => t.link.now,
    me: () => t.link.players.find((p) => p.id === id) ?? null,
    room,
  };
  document.body.append(out.mount);
  out.runtime = createControllerRuntime({
    mount: out.mount,
    client,
    audio: { sfx: () => {} },
    measure: () => ({ x: 0, y: 0, width: 540, height: 960 }),
    boxOf: (el) => {
      if (el.classList.contains('ppk-draw__canvas')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: PAPER_W / PAD_ASPECT };
      if (el.classList.contains('ppk-draw__fit')) return { x: PAPER_X, y: PAPER_Y, width: PAPER_W, height: 700 };
      return { x: 0, y: 0, width: 0, height: 0 };
    },
    vibrate: () => {},
  });
  phones.push(out);
  out.pump();
  return out;
}

function pointer(el: Element, type: string, x: number, y: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: 1, clientX: x, clientY: y, button: 0 });
  el.dispatchEvent(event);
}

const q = (p: Phone, selector: string): HTMLElement | null => p.mount.querySelector<HTMLElement>(selector);

/** Game time and the phone's timers move on together, the phone kept up to date. */
function run(t: Play, p: Phone, ms: number): void {
  for (let spent = 0; spent < ms; spent += 50) {
    t.run(50);
    vi.advanceTimersByTime(50);
    p.pump();
  }
}

async function runUntil(t: Play, p: Phone, done: () => boolean): Promise<void> {
  await t.runUntil(() => {
    vi.advanceTimersByTime(16);
    p.pump();
    return done();
  }, 300_000);
  p.pump();
}

/** A stroke across the pad, finger lifted. */
function stroke(t: Play, p: Phone, y: number): void {
  const well = q(p, '.ppk-draw__well');
  if (!well) throw new Error('no pad on the phone');
  for (let i = 0; i <= 12; i++) {
    pointer(well, i === 0 ? 'pointerdown' : 'pointermove', PAPER_X + 40 + i * 30, PAPER_Y + y + Math.sin(i) * 8);
    run(t, p, 50);
  }
  pointer(well, 'pointerup', PAPER_X + 400, PAPER_Y + y);
  run(t, p, 100);
}

function scribble(ink: string): Drawing {
  return { v: 1, aspect: PAD_ASPECT, bg: '#ffffff', strokes: [{ c: ink, w: 18, p: [100, 100, 300, 260, 520, 140] }] };
}

function padOn(t: Play, id: string): FormScreen | null {
  const screen = t.screen(id);
  return screen?.template === 'form' && screen.content.type === 'draw' && screen.timer ? screen : null;
}

const byP1 = (t: Play): DrawingEntry[] =>
  t.saved()!.chains.flatMap((c) => c.entries.filter((e): e is DrawingEntry => e.kind === 'drawing' && e.author === 'p1'));

/**
 * Plays up to step 1 under way, the fake phones handing in at once and p1
 * dropping before the end of step 0; then p1 is back. Returns how many events
 * p1 had sent when it came back.
 */
async function dropAcrossTheStep(t: Play, p1: Phone, offline: () => void): Promise<number> {
  stroke(t, p1, 120);
  const pad0 = padOn(t, 'p1')!.content.id;
  for (const id of ['p2', 'p3']) t.link.event(id, pad0, { n: 'drawing', drawing: scribble('#0000ab') });
  // The link drops; the step runs out without p1.
  p1.online = false;
  t.link.disconnect('p1');
  offline();
  await runUntil(t, p1, () => t.saved()!.step === 1 && t.saved()!.phase !== null);
  // p1's step-0 picture is its strokes so far.
  expect(byP1(t)).toHaveLength(1);
  // Back, in step 1.
  const before = p1.sent.length;
  p1.online = true;
  t.link.reconnect('p1');
  run(t, p1, 1500);
  return before;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
});

afterEach(() => {
  for (const p of phones.splice(0)) {
    p.runtime.dispose();
    p.mount.remove();
  }
  for (const t of plays.splice(0)) t.session.destroy();
  vi.useRealTimers();
});

function start(): { t: Play; p1: Phone } {
  const t = playGame(game, { players: 3 });
  plays.push(t);
  const p1 = realPhone(t, 'p1');
  t.go();
  run(t, p1, 200);
  return { t, p1 };
}

describe('Copycat with a real draw pad: a phone that drops across a step', () => {
  it('starts the next step on a fresh pad: its old picture is not sent as the new one', async () => {
    const { t, p1 } = start();
    const before = await dropAcrossTheStep(t, p1, () => {});
    // Step 1's pad is a fresh one: nothing of the old picture is sent again.
    expect(p1.sent.slice(before)).toEqual([]);
    expect(q(p1, '.ppk-draw__well')).not.toBeNull();
    expect(t.saved()!.phase!.answers.p1).toBeUndefined();
    // Step 1 runs out with p1 drawing nothing: a blank page, left out of the chain.
    await runUntil(t, p1, () => t.saved()!.step === 2 || t.saved()!.stage === 'album');
    expect(byP1(t)).toHaveLength(1);
  });

  it('does not let a Done pressed offline land in the next step', async () => {
    const { t, p1 } = start();
    await dropAcrossTheStep(t, p1, () => {
      // Done, pressed with the link down: it cannot go.
      q(p1, '.ppk-draw__done')!.click();
      run(t, p1, 200);
    });
    // The waiting Done was for step 0: it is not sent into step 1, and p1 still has to copy.
    expect(p1.sent.some((s) => s.event.n === 'drawing')).toBe(false);
    expect(t.saved()!.phase!.answers.p1).toBeUndefined();
    expect(padOn(t, 'p1')).not.toBeNull();
    // p1 copies, and that is its step-1 picture.
    stroke(t, p1, 300);
    q(p1, '.ppk-draw__done')!.click();
    run(t, p1, 200);
    expect(p1.sent.filter((s) => s.event.n === 'drawing').map((s) => s.partId)).toEqual([padId(1)]);
    const answer = t.saved()!.phase!.answers.p1!;
    expect(answer.strokes).toHaveLength(1);
    expect(answer.strokes[0]!.p).not.toEqual(byP1(t)[0]!.drawing.strokes[0]!.p);
  });
});

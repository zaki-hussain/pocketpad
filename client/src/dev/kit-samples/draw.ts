// Kit-demo samples for the draw part. kit-demo.ts lists them after its own.
//
// The pretend host does what a drawing game should: on Done it locks the pad
// and shows the drawing as its `value`, and it remembers both, so "send again"
// (a reconnect) brings back what was shown. For a live pad it rebuilds the
// picture from the stream, as the TV would, and counts the strokes; the
// `draw-mirror` sample shows that rebuilt copy, and the count, as the prompt,
// re-sending the screen (a new revision) once the stream goes quiet and the copy
// has changed. Each re-send makes the pad bring the host in step again (a
// clear, then every stroke), which must leave both pictures as they were.
//
// For headless checks the page exposes `window.__drawKit`: the rebuilt live
// copy, the last drawing sent, the stream events seen, and the stroke count.

import type { Drawing, DrawPadPart, FormScreen, PartEvent, PartId, TimerBarPart } from '../../../../shared/controller.ts';
import type { KitDemoApi, KitSamples } from './types.ts';

const ROBOT: Drawing = {
  v: 1,
  aspect: 1,
  bg: '#ffffff',
  strokes: [
    { c: '#2b2140', w: 18, p: [330, 360, 330, 700, 670, 700, 670, 360, 330, 360] },
    { c: '#2b2140', w: 18, p: [500, 360, 500, 250] },
    { c: '#f0353d', w: 40, p: [500, 230] },
    { c: '#2456ec', w: 40, p: [420, 480] },
    { c: '#2456ec', w: 40, p: [580, 480] },
    { c: '#2b2140', w: 8, p: [420, 600, 450, 625, 500, 632, 550, 625, 580, 600] },
    { c: '#ff8510', w: 18, p: [330, 520, 240, 470, 200, 400] },
    { c: '#ff8510', w: 18, p: [670, 520, 760, 470, 800, 400] },
  ],
};

/** A 4:3 drawing to copy, as Copycat deals one. */
const CAT: Drawing = {
  v: 1,
  aspect: 4 / 3,
  bg: '#ffffff',
  strokes: [
    { c: '#2b2140', w: 18, p: [300, 560, 270, 420, 290, 250, 380, 330, 500, 310, 620, 330, 710, 250, 730, 420, 700, 560, 500, 640, 300, 560] },
    { c: '#2b2140', w: 40, p: [420, 450] },
    { c: '#2b2140', w: 40, p: [580, 450] },
    { c: '#f0353d', w: 18, p: [480, 520, 520, 520, 500, 545, 480, 520] },
    { c: '#8a5522', w: 8, p: [400, 540, 220, 510] },
    { c: '#8a5522', w: 8, p: [600, 540, 780, 510] },
    { c: '#12a446', w: 18, p: [60, 700, 940, 700] },
  ],
};

/** What the pretend host holds for the draw sample on show. */
interface Held {
  /** The drawing sent on Done: the pad is then locked and shows it. */
  done: Drawing | null;
  /** The picture rebuilt from the live stream, as the TV would draw it. */
  tv: Drawing;
  /** Finished strokes on the live stream, less undos. */
  strokes: number;
  events: PartEvent[];
}

function fresh(pad: DrawPadPart): Held {
  return { done: null, tv: { v: 1, aspect: pad.aspect ?? 1, bg: pad.bg ?? '#ffffff', strokes: [] }, strokes: 0, events: [] };
}

let held: Held = fresh({ type: 'draw', id: 'pad' });
let heldFor = '';

/** The state for a sample: kept while the same sample is sent again, fresh when another was shown. */
function stateFor(id: string, pad: DrawPadPart): Held {
  if (heldFor !== id) {
    held = fresh(pad);
    heldFor = id;
  }
  return held;
}

/** A form with the pad as the host holds it: locked, showing the drawing, once Done came in. */
function inForm(id: string, pad: DrawPadPart, rest: Omit<FormScreen, 'template' | 'content'> = {}): FormScreen {
  const state = stateFor(id, pad);
  const content: DrawPadPart = state.done ? { ...pad, locked: true, value: state.done } : pad;
  return { template: 'form', ...rest, content };
}

/** What the TV does with the stream: one rule per event. */
function replay(tv: Drawing, event: PartEvent): void {
  switch (event.n) {
    case 'stroke-start':
      tv.strokes.push({ c: event.c, w: event.w, p: [event.x, event.y] });
      break;
    case 'stroke-add':
      tv.strokes.at(-1)?.p.push(...event.p);
      break;
    case 'undo':
      tv.strokes.pop();
      break;
    case 'clear':
      tv.strokes.length = 0;
      break;
    default:
      break;
  }
}

/** The mirror's prompt, as last sent, and the wait for the stream to go quiet. */
let mirrorShown = '';
let mirrorWait: ReturnType<typeof setTimeout> | 0 = 0;
const mirrorKey = (state: Held): string => JSON.stringify([state.tv.strokes, state.strokes]);

const timer = (leftMs: number, durationMs: number): TimerBarPart => ({ type: 'timer', id: 't', endsAt: Date.now() + leftMs, durationMs });

export const drawSamples: KitSamples = {
  samples: {
    // Doodle Telephone: draw what you were given.
    draw: () => inForm('draw', { type: 'draw', id: 'pad' }, { prompt: { text: 'Robot chef' }, timer: timer(52_000, 60_000) }),
    // Sketch & Guess: the artist draws live, the secret word on top.
    'draw-live': () =>
      inForm(
        'draw-live',
        { type: 'draw', id: 'pad', live: true, aspect: 4 / 3 },
        { prompt: { text: 'Volcano', icon: 'eye' }, timer: timer(61_000, 80_000) },
      ),
    // After a reconnect: the drawing so far comes back as `value`, and drawing goes on over it.
    'draw-value': () => inForm('draw-value', { type: 'draw', id: 'pad', value: ROBOT }, { prompt: { text: 'Robot chef' } }),
    // Sent and locked.
    'draw-locked': () => inForm('draw-locked', { type: 'draw', id: 'pad', value: ROBOT, locked: true }, { prompt: { text: 'Robot chef' } }),
    // Every prop: a wide chalkboard with its own inks, five brushes and its own label.
    'draw-wide': () =>
      inForm(
        'draw-wide',
        {
          type: 'draw',
          id: 'pad',
          aspect: 16 / 9,
          bg: '#21403a',
          colors: ['#f7f4ea', '#ffd84d', '#ff8fa3', '#7fd6ff', '#9be07a'],
          sizes: [4, 10, 24, 48, 80],
          submitLabel: 'Send',
        },
        { prompt: { text: 'Chalk' }, timer: timer(30_000, 45_000) },
      ),
    // Copycat: copy a 4:3 drawing on a pad of the same shape, live, against a short clock.
    'draw-copy': () =>
      inForm(
        'draw-copy',
        { type: 'draw', id: 'pad', live: true, aspect: CAT.aspect },
        { prompt: { text: 'Copy it', icon: 'eye', drawing: CAT }, timer: timer(18_000, 25_000) },
      ),
    // A tall page, nothing else on the screen.
    'draw-tall': () => inForm('draw-tall', { type: 'draw', id: 'pad', aspect: 3 / 4 }),
    // The live stream rebuilt as the TV would, with the stroke count, shown back as the prompt.
    'draw-mirror': () => {
      const pad: DrawPadPart = { type: 'draw', id: 'pad', live: true };
      const state = stateFor('draw-mirror', pad);
      mirrorShown = mirrorKey(state);
      return inForm('draw-mirror', pad, { prompt: { text: String(state.strokes), drawing: structuredClone(state.tv) } });
    },
  },

  onEvent(part: PartId, event: PartEvent, api: KitDemoApi) {
    const id = api.current();
    if (!id.startsWith('draw')) {
      // Another sample is on show: the next draw sample starts fresh.
      heldFor = '';
      return;
    }
    if (part !== 'pad') return;
    if (event.n === 'drawing') {
      held.done = event.drawing;
      api.buzz('tap');
      api.patch('pad', { locked: true, value: event.drawing });
      return;
    }
    held.events.push(event);
    replay(held.tv, event);
    if (event.n === 'stroke-end') held.strokes += 1;
    if (event.n === 'undo' || event.n === 'clear') held.strokes = held.tv.strokes.length;
    if (id !== 'draw-mirror') return;
    if (mirrorWait) clearTimeout(mirrorWait);
    mirrorWait = setTimeout(() => {
      mirrorWait = 0;
      if (api.current() === 'draw-mirror' && mirrorKey(held) !== mirrorShown) api.resend();
    }, 300);
  },
};

if (typeof window !== 'undefined') {
  Object.assign(window, {
    __drawKit: {
      get tv() {
        return held.tv;
      },
      get done() {
        return held.done;
      },
      get events() {
        return held.events;
      },
      get strokes() {
        return held.strokes;
      },
    },
  });
}

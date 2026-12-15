// The doodle kit's pure parts: drawings, sanitising, live strokes, the passing
// order, scoring, words and the phone screens. The TV parts (panel, phase,
// album, replay on the game clock) are in doodle-kit-tv.test.ts.

import { describe, expect, it } from 'vitest';
import {
  applyPartPatch,
  DRAW_COORD_MAX,
  DRAW_PAD_INKS,
  DRAW_PAD_PAPER,
  partsOf,
  screenProblems,
} from '../../shared/controller.ts';
import type { Drawing, PartEvent } from '../../shared/controller.ts';
import { MAX_DRAWING_POINTS, MAX_DRAWING_STROKES, MAX_TEXT_INPUT_LENGTH } from '../../shared/limits.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import {
  ASPECT_MAX,
  ASPECT_MIN,
  LiveDrawings,
  PAD_ID,
  PICK_ID,
  PassingOrder,
  CLEAR_WAIT_MS,
  RESEND_GAP_MS,
  RESEND_QUIET_MS,
  STATUS_ID,
  TEXT_ID,
  WIDTH_MAX,
  WordDealer,
  blankDrawing,
  chainOptions,
  chainTitle,
  cloneDrawing,
  compactDrawing,
  copyScreen,
  countPoints,
  dealFrom,
  describeScreen,
  doneScreen,
  drawScreen,
  entryOptions,
  GONE_ICON,
  guessPatch,
  guessScreen,
  hintSlots,
  hintText,
  inkLength,
  isBlankDrawing,
  isCloseGuess,
  isCorrectGuess,
  isHexColor,
  leaders,
  likeScreen,
  normalizeGuess,
  partialDrawing,
  pickWordScreen,
  placementsFromPoints,
  replayDuration,
  revealOrder,
  sanitizeDrawing,
  sanitizeText,
  strokeLength,
  tally,
  voteScreen,
  watchScreen,
  writeScreen,
} from '../../client/src/games/_doodle-kit/index.ts';
import type { Chain } from '../../client/src/games/_doodle-kit/index.ts';

const INK = '#2b2140';
const line = (x0: number, y0: number, x1: number, y1: number, c = INK, w = 10) => ({ c, w, p: [x0, y0, x1, y1] });
const drawing = (strokes: Drawing['strokes'], aspect = 1): Drawing => ({ v: 1, aspect, bg: '#ffffff', strokes });

// ---------------------------------------------------------------------------

describe('drawings', () => {
  it('measures, copies and blanks', () => {
    const d = drawing([line(0, 0, 300, 400), { c: INK, w: 5, p: [10, 10] }]);
    expect(strokeLength(d.strokes[0]!)).toBe(500);
    expect(inkLength(d)).toBe(500);
    expect(countPoints(d)).toBe(3);
    expect(isBlankDrawing(d)).toBe(false);
    expect(isBlankDrawing(blankDrawing())).toBe(true);
    expect(blankDrawing(2).bg).toBe(DRAW_PAD_PAPER);
    const copy = cloneDrawing(d);
    copy.strokes[0]!.p[0] = 99;
    expect(d.strokes[0]!.p[0]).toBe(0);
  });

  it('compacts a stroke without changing its shape', () => {
    const p: number[] = [];
    for (let x = 0; x <= 500; x += 5) p.push(x, 200 + Math.round(Math.sin(x / 80) * 60) + (x % 10 === 0 ? 0.3 : -0.3));
    const d = drawing([{ c: INK, w: 8, p }]);
    const small = compactDrawing(d, 1.5);
    expect(countPoints(small)).toBeLessThan(countPoints(d) / 2);
    expect(small.strokes[0]!.p.slice(0, 2)).toEqual([0, 200]);
    expect(small.strokes[0]!.p.slice(-2)).toEqual([500, Math.round(p.at(-1)!)]);
    expect(small.strokes[0]!.p.every(Number.isInteger)).toBe(true);
    // A straight line keeps only its ends.
    expect(compactDrawing(drawing([{ c: INK, w: 8, p: [0, 0, 100, 100, 200, 200, 300, 300] }])).strokes[0]!.p).toEqual([0, 0, 300, 300]);
  });

  it('cuts a drawing part-way for a replay', () => {
    const d = drawing([line(0, 0, 100, 0), line(0, 100, 100, 100)]);
    expect(partialDrawing(d, 0).strokes).toEqual([]);
    expect(partialDrawing(d, 1).strokes).toHaveLength(2);
    const half = partialDrawing(d, 0.5);
    expect(half.strokes).toHaveLength(1);
    expect(half.strokes[0]!.p).toEqual([0, 0, 100, 0]);
    const quarter = partialDrawing(d, 0.25);
    expect(quarter.strokes).toHaveLength(1);
    expect(quarter.strokes[0]!.p[2]).toBeGreaterThan(0);
    expect(quarter.strokes[0]!.p[2]).toBeLessThan(100);
    expect(d.strokes[0]!.p).toEqual([0, 0, 100, 0]); // untouched
  });

  it('picks a replay time from the ink', () => {
    expect(replayDuration(blankDrawing())).toBe(1500);
    const busy = drawing(Array.from({ length: 200 }, (_, i) => line(0, i * 4, 1000, i * 4)));
    expect(replayDuration(busy)).toBe(6000);
    const some = drawing([line(0, 0, 1000, 0), line(0, 500, 1000, 500), line(0, 900, 1000, 900)]);
    expect(replayDuration(some)).toBeGreaterThan(1500);
    expect(replayDuration(some)).toBeLessThan(6000);
  });
});

// ---------------------------------------------------------------------------

describe('sanitising', () => {
  it('accepts hex colours only', () => {
    for (const c of ['#fff', '#ffff', '#a1b2c3', '#A1B2C3d4']) expect(isHexColor(c)).toBe(true);
    for (const c of ['fff', '#ff', '#fffff', 'red', 'url(x)', '#ggg', 12, null]) expect(isHexColor(c)).toBe(false);
  });

  it('refuses what is not a version-1 drawing', () => {
    expect(sanitizeDrawing(null)).toBeNull();
    expect(sanitizeDrawing('drawing')).toBeNull();
    expect(sanitizeDrawing({ v: 2, aspect: 1, bg: '#fff', strokes: [] })).toBeNull();
    expect(sanitizeDrawing({ v: 1, aspect: 1, bg: '#fff' })).toBeNull();
  });

  it('clamps, drops and repairs', () => {
    const raw = {
      v: 1,
      aspect: 9,
      bg: 'javascript:alert(1)',
      strokes: [
        { c: '#ff0000', w: 999, p: [-50, 30, 2000, 9999, 7] },
        { c: 'red', w: 10, p: [1, 1, 2, 2] },
        { c: '#00ff00', w: Number.NaN, p: [10.6, 20.4] },
        { c: '#0000ff', w: 4, p: [] },
        { c: '#0000ff', w: 0, p: ['x', 1, 5, 5] },
        'junk',
      ],
    };
    const d = sanitizeDrawing(raw)!;
    expect(d.aspect).toBe(ASPECT_MAX);
    expect(d.bg).toBe(DRAW_PAD_PAPER);
    expect(d.strokes).toHaveLength(3);
    expect(d.strokes[0]).toEqual({ c: '#ff0000', w: WIDTH_MAX, p: [0, 30, DRAW_COORD_MAX, DRAW_COORD_MAX / ASPECT_MAX] });
    expect(d.strokes[1]).toEqual({ c: '#00ff00', w: 18, p: [11, 20] });
    expect(d.strokes[2]).toEqual({ c: '#0000ff', w: 1, p: [5, 5] });
    expect(sanitizeDrawing({ ...raw, aspect: 0.1 })!.aspect).toBe(ASPECT_MIN);
    expect(sanitizeDrawing({ ...raw, aspect: 'wide' })!.aspect).toBe(1);
    // Replacements instead of drops.
    const kept = sanitizeDrawing(raw, { ink: '#123456', bg: '#fafafa' })!;
    expect(kept.bg).toBe('#fafafa');
    expect(kept.strokes.map((s) => s.c)).toContain('#123456');
    // The input is untouched.
    expect(raw.strokes[0]).toEqual({ c: '#ff0000', w: 999, p: [-50, 30, 2000, 9999, 7] });
  });

  it('cuts to the caps rather than refusing', () => {
    const many = { v: 1, aspect: 1, bg: '#fff', strokes: Array.from({ length: MAX_DRAWING_STROKES + 50 }, () => line(1, 1, 2, 2)) };
    expect(sanitizeDrawing(many)!.strokes).toHaveLength(MAX_DRAWING_STROKES);
    const long = { v: 1, aspect: 1, bg: '#fff', strokes: [{ c: INK, w: 4, p: Array.from({ length: (MAX_DRAWING_POINTS + 500) * 2 }, (_, i) => i % 1000) }, line(1, 1, 2, 2)] };
    const d = sanitizeDrawing(long)!;
    expect(countPoints(d)).toBe(MAX_DRAWING_POINTS);
    expect(d.strokes).toHaveLength(1);
  });

  it('tidies text', () => {
    expect(sanitizeText('  a   dog\n on\ta   skateboard  ')).toBe('a dog on a skateboard');
    expect(sanitizeText('hi‮evil​!')).toBe('hievil!');
    expect(sanitizeText('👨‍👩‍👧 family')).toBe('👨‍👩‍👧 family');
    expect(sanitizeText('abcdefghij', 4)).toBe('abcd');
    expect(sanitizeText('ab cd', 3)).toBe('ab');
    expect(sanitizeText('👍🏽👍🏽👍🏽', 2)).toBe('👍🏽👍🏽');
    expect(sanitizeText('x'.repeat(500))!.length).toBe(MAX_TEXT_INPUT_LENGTH);
    expect(sanitizeText('   ')).toBeNull();
    expect(sanitizeText('​')).toBeNull();
    expect(sanitizeText(42)).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe('live drawings', () => {
  const start = (x: number, y: number, c = INK, w = 10): PartEvent => ({ n: 'stroke-start', c, w, x, y });
  const add = (...p: number[]): PartEvent => ({ n: 'stroke-add', p });
  const end: PartEvent = { n: 'stroke-end' };

  it('builds a picture from events in order', () => {
    let now = 0;
    const live = new LiveDrawings({ aspect: 4 / 3, time: { now: () => now } });
    expect(live.drawing('p1').strokes).toEqual([]);
    expect(live.drawing('p1').aspect).toBe(4 / 3);
    expect(live.drawing('p1').bg).toBe(DRAW_PAD_PAPER);
    expect(live.apply('p1', start(10, 10))).toBe(true);
    expect(live.tip('p1')).toEqual({ x: 10, y: 10, c: INK, w: 10 });
    expect(live.apply('p1', add(20, 20, 30, 30))).toBe(true);
    expect(live.apply('p1', end)).toBe(false);
    expect(live.tip('p1')).toBeNull();
    live.apply('p1', start(100, 100, '#ff0000', 20));
    live.apply('p1', add(110, 120));
    live.apply('p1', end);
    expect(live.drawing('p1').strokes).toEqual([
      { c: INK, w: 10, p: [10, 10, 20, 20, 30, 30] },
      { c: '#ff0000', w: 20, p: [100, 100, 110, 120] },
    ]);
    expect(live.apply('p1', { n: 'undo' })).toBe(true);
    expect(live.drawing('p1').strokes).toHaveLength(1);
    expect(live.apply('p1', { n: 'clear' })).toBe(true);
    // A clear may start a resend: the page stays a moment, then goes blank.
    expect(live.drawing('p1').strokes).toHaveLength(1);
    now += CLEAR_WAIT_MS;
    expect(live.drawing('p1').strokes).toEqual([]);
    expect(live.version('p1')).toBeGreaterThan(5);
    // Other players are separate.
    expect(live.drawing('p2').strokes).toEqual([]);
  });

  it('copes with a lost start, a lost end and a lost ink', () => {
    const live = new LiveDrawings();
    // Points with no stroke open: a new stroke in the pad's first ink and middle width.
    live.apply('p1', add(5, 5, 6, 6));
    expect(live.drawing('p1').strokes).toEqual([{ c: DRAW_PAD_INKS[0], w: 18, p: [5, 5, 6, 6] }]);
    live.apply('p1', end);
    live.apply('p1', start(50, 50, '#ff0000', 30));
    live.apply('p1', add(60, 60));
    // The end is lost: the next start closes the stroke and nothing is lost.
    live.apply('p1', start(200, 200, '#00ff00', 6));
    live.apply('p1', add(210, 210));
    live.apply('p1', end);
    // The start is lost: the points carry on in the last ink and width.
    live.apply('p1', add(300, 300, 310, 310));
    expect(live.drawing('p1').strokes.map((s) => [s.c, s.w, s.p])).toEqual([
      [DRAW_PAD_INKS[0], 18, [5, 5, 6, 6]],
      ['#ff0000', 30, [50, 50, 60, 60]],
      ['#00ff00', 6, [200, 200, 210, 210]],
      ['#00ff00', 6, [300, 300, 310, 310]],
    ]);
  });

  it('ignores repeats', () => {
    const live = new LiveDrawings();
    live.apply('p1', start(10, 10));
    expect(live.apply('p1', start(10, 10))).toBe(false);
    live.apply('p1', add(20, 20));
    expect(live.apply('p1', add(20, 20))).toBe(false);
    live.apply('p1', end);
    expect(live.apply('p1', end)).toBe(false);
    expect(live.drawing('p1').strokes).toEqual([{ c: INK, w: 10, p: [10, 10, 20, 20] }]);
    live.apply('p1', { n: 'clear' });
    expect(live.apply('p1', { n: 'clear' })).toBe(false);
    // A real second stroke at the same spot after an end is not a repeat.
    live.apply('p1', start(10, 10));
    live.apply('p1', end);
    live.apply('p1', start(10, 10));
    expect(live.drawing('p1').strokes).toHaveLength(2);
  });

  it('keeps values safe and holds the caps', () => {
    const live = new LiveDrawings();
    live.apply('p1', start(-40, 5000, 'red', 999));
    const s = live.drawing('p1').strokes[0]!;
    expect(s.c).toBe(DRAW_PAD_INKS[0]);
    expect(s.w).toBe(WIDTH_MAX);
    expect(s.p).toEqual([0, 1000]);
    for (let i = 0; i < MAX_DRAWING_STROKES + 20; i++) live.apply('p2', start(i % 900, 5));
    expect(live.drawing('p2').strokes).toHaveLength(MAX_DRAWING_STROKES);
    live.apply('p3', start(0, 0));
    for (let i = 0; i < 200; i++) live.apply('p3', add(...Array.from({ length: 80 }, (_, j) => (i * 7 + j) % 1000)));
    expect(countPoints(live.drawing('p3'))).toBe(MAX_DRAWING_POINTS);
  });

  it('takes the final drawing over everything, then stops', () => {
    const live = new LiveDrawings();
    live.apply('p1', start(10, 10));
    live.apply('p1', add(20, 20));
    const final = drawing([line(0, 0, 500, 500, '#ff0000', 12), line(500, 0, 0, 500)], 1);
    expect(live.apply('p1', { n: 'drawing', drawing: final })).toBe(true);
    expect(live.finished('p1')).toBe(true);
    expect(live.drawing('p1').strokes).toEqual(final.strokes);
    // Late live events after Done change nothing.
    expect(live.apply('p1', start(900, 900))).toBe(false);
    expect(live.apply('p1', { n: 'clear' })).toBe(false);
    expect(live.drawing('p1').strokes).toHaveLength(2);
    // A bad final drawing changes nothing.
    expect(live.apply('p2', { n: 'drawing', drawing: { v: 9 } as unknown as Drawing })).toBe(false);
    expect(live.finished('p2')).toBe(false);
    live.reset('p1');
    expect(live.finished('p1')).toBe(false);
    expect(live.drawing('p1').strokes).toEqual([]);
  });

  it('recovers after a reconnect: strokes lost in the gap, then the whole drawing', () => {
    const live = new LiveDrawings();
    live.apply('p1', start(10, 10));
    live.apply('p1', add(20, 20));
    // Offline: the end, a whole stroke and an undo never arrive.
    // Back: the phone carries on mid-stroke, then presses Done.
    live.apply('p1', add(400, 400, 410, 420));
    live.apply('p1', end);
    expect(live.drawing('p1').strokes.length).toBeGreaterThan(0);
    const whole = drawing([line(10, 10, 20, 20), line(400, 400, 410, 420)]);
    live.apply('p1', { n: 'drawing', drawing: whole });
    expect(live.drawing('p1').strokes).toEqual(whole.strokes);
    // A restored picture (host refresh) is not finished.
    const other = new LiveDrawings();
    other.set('p1', whole);
    expect(other.finished('p1')).toBe(false);
    other.apply('p1', start(1, 1));
    expect(other.drawing('p1').strokes).toHaveLength(3);
  });

  it('takes a resend as the pad sends it: clear, every stroke, the open one carried on', () => {
    for (const time of [undefined, { now: () => 0 }]) {
      const live = new LiveDrawings({ time });
      live.apply('p1', start(10, 10));
      live.apply('p1', add(20, 20));
      live.apply('p1', end);
      live.apply('p1', start(100, 100, '#ff0000', 20));
      live.apply('p1', add(110, 110));
      // A drop: the rest of the second stroke, a third, and the start of a fourth never arrive.
      // The pad sends its whole picture again; the finger is still down on the fourth.
      const resend: PartEvent[] = [
        { n: 'clear' },
        start(10, 10),
        add(20, 20),
        end,
        start(100, 100, '#ff0000', 20),
        add(110, 110, 120, 120),
        end,
        start(300, 300),
        add(310, 310),
        end,
        start(500, 500, '#00ff00', 6),
        add(510, 510),
      ];
      for (const e of resend) live.apply('p1', e);
      // The finger moves on, and lifts.
      live.apply('p1', add(520, 520, 530, 530));
      live.apply('p1', end);
      const whole = [
        { c: INK, w: 10, p: [10, 10, 20, 20] },
        { c: '#ff0000', w: 20, p: [100, 100, 110, 110, 120, 120] },
        { c: INK, w: 10, p: [300, 300, 310, 310] },
        { c: '#00ff00', w: 6, p: [500, 500, 510, 510, 520, 520, 530, 530] },
      ];
      expect(live.drawing('p1').strokes).toEqual(whole);
      // A resend is not Done.
      expect(live.finished('p1')).toBe(false);
      // The same picture again (the screen came again) ends the same.
      live.apply('p1', { n: 'clear' });
      for (const s of whole) {
        live.apply('p1', start(s.p[0]!, s.p[1]!, s.c, s.w));
        live.apply('p1', add(...s.p.slice(2)));
        live.apply('p1', end);
      }
      expect(live.drawing('p1').strokes).toEqual(whole);
      expect(countPoints(live.drawing('p1'))).toBe(11);
    }
  });

  it('keeps showing its picture through a resend, given the game clock', () => {
    let now = 0;
    const live = new LiveDrawings({ time: { now: () => now } });
    const strokes = [line(10, 10, 20, 20), line(100, 100, 200, 200, '#ff0000', 20), line(300, 300, 400, 400)];
    const send = (s: (typeof strokes)[number], close = true): void => {
      live.apply('p1', start(s.p[0]!, s.p[1]!, s.c, s.w));
      live.apply('p1', add(...s.p.slice(2)));
      if (close) live.apply('p1', end);
    };
    for (const s of strokes) send(s);
    live.apply('p1', { n: 'clear' });
    // Between the clear and the first stroke the picture stays: no blank frame.
    now += CLEAR_WAIT_MS - 20;
    expect(live.drawing('p1').strokes).toEqual(strokes);
    // The first stroke again: a resend. The picture stays whole while the rest comes in.
    const v = live.version('p1');
    live.apply('p1', start(10, 10));
    expect(live.drawing('p1').strokes).toEqual(strokes);
    expect(live.tip('p1')).toBeNull();
    live.apply('p1', add(20, 20));
    live.apply('p1', end);
    send(strokes[1]!);
    expect(live.drawing('p1').strokes).toEqual(strokes);
    expect(live.version('p1')).toBeGreaterThan(v);
    // All in: what came in is the picture again, the live object.
    send(strokes[2]!, false);
    expect(live.drawing('p1').strokes).toEqual(strokes);
    expect(live.tip('p1')).toEqual({ x: 400, y: 400, c: INK, w: 10 });
    live.apply('p1', add(450, 450));
    expect(live.drawing('p1').strokes[2]!.p).toEqual([300, 300, 400, 400, 450, 450]);
  });

  it('lets go of a held picture for a new one, an undo, Done, or when the resend goes quiet', () => {
    let now = 0;
    const strokes = [line(10, 10, 20, 20), line(100, 100, 200, 200), line(300, 300, 400, 400)];
    const fresh = (): LiveDrawings => {
      const live = new LiveDrawings({ time: { now: () => now } });
      for (const s of strokes) {
        live.apply('p1', start(s.p[0]!, s.p[1]!, s.c, s.w));
        live.apply('p1', add(...s.p.slice(2)));
        live.apply('p1', end);
      }
      live.apply('p1', { n: 'clear' });
      live.apply('p1', start(10, 10));
      live.apply('p1', add(20, 20));
      live.apply('p1', end);
      expect(live.drawing('p1').strokes).toHaveLength(3);
      return live;
    };

    // Cleared offline and drew something else: the resend's stroke is new, so that is the picture.
    let live = fresh();
    live.apply('p1', start(600, 600, '#00ff00', 6));
    expect(live.drawing('p1').strokes.map((s) => s.c)).toEqual([INK, '#00ff00']);

    // An undo is the player's own: on what has come in.
    live = fresh();
    expect(live.apply('p1', { n: 'undo' })).toBe(true);
    expect(live.drawing('p1').strokes).toEqual([]);

    // Done says it all.
    live = fresh();
    live.apply('p1', { n: 'drawing', drawing: drawing([line(1, 1, 2, 2)]) });
    expect(live.drawing('p1').strokes).toEqual([line(1, 1, 2, 2)]);

    // The last two were undone offline: the resend stops after one. Nothing more
    // for RESEND_GAP_MS after it ended, the board shows what came in, and its
    // version moves on, so a time-out then keeps the undo.
    live = fresh();
    now += RESEND_GAP_MS - 10;
    expect(live.drawing('p1').strokes).toHaveLength(3);
    const v = live.version('p1');
    now += 20;
    expect(live.version('p1')).toBe(v + 1);
    expect(live.drawing('p1').strokes).toEqual([strokes[0]]);
    // A resend cut off mid-stroke (the link went again) waits longer for the rest.
    live = fresh();
    live.apply('p1', start(100, 100));
    now += RESEND_GAP_MS + 10;
    expect(live.drawing('p1').strokes).toHaveLength(3);
    now += RESEND_QUIET_MS;
    expect(live.drawing('p1').strokes).toHaveLength(2);
    // The player clears the page: blank once CLEAR_WAIT_MS goes by with no stroke.
    live = fresh();
    live.apply('p1', start(100, 100));
    live.apply('p1', add(200, 200));
    live.apply('p1', end);
    live.apply('p1', start(300, 300));
    live.apply('p1', add(400, 400));
    live.apply('p1', end);
    live.apply('p1', { n: 'clear' });
    now += CLEAR_WAIT_MS - 1;
    expect(live.drawing('p1').strokes).toHaveLength(3);
    now += 2;
    expect(live.drawing('p1').strokes).toEqual([]);
    // A held picture a second clear finds is held again, not lost.
    live = fresh();
    live.apply('p1', { n: 'clear' });
    live.apply('p1', { n: 'clear' });
    live.apply('p1', start(10, 10));
    expect(live.drawing('p1').strokes).toHaveLength(3);
    // Without the game clock it holds on the wall clock.
    const plain = new LiveDrawings();
    for (const s of strokes) {
      plain.apply('p1', start(s.p[0]!, s.p[1]!, s.c, s.w));
      plain.apply('p1', add(...s.p.slice(2)));
      plain.apply('p1', end);
    }
    plain.apply('p1', { n: 'clear' });
    plain.apply('p1', start(10, 10));
    expect(plain.drawing('p1').strokes).toHaveLength(3);
  });

  it('forgets players and listens through ctx.input', () => {
    const live = new LiveDrawings();
    live.apply('p1', start(1, 1));
    live.remove('p1');
    expect(live.drawing('p1').strokes).toEqual([]);
    const handlers: ((player: { id: string }, event: PartEvent) => void)[] = [];
    const input = { on: (_id: string, fn: (player: { id: string }, event: PartEvent) => void) => (handlers.push(fn), () => {}) };
    const changes: string[] = [];
    live.listen(input as never, PAD_ID, (player, event) => changes.push(`${player.id}:${event.n}`));
    handlers[0]!({ id: 'p4' }, start(3, 3));
    handlers[0]!({ id: 'p4' }, end);
    expect(changes).toEqual(['p4:stroke-start']);
  });
});

// ---------------------------------------------------------------------------

describe('passing order', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

  /** Checks every rule for an order, stepping through it with players leaving at the given steps. */
  function check(order: PassingOrder, leavers: Map<number, string[]>): void {
    const n = order.players.length;
    const worked = new Map<number, string[]>(); // chain -> players who worked on it
    for (let step = 0; step < order.steps; step++) {
      for (const id of leavers.get(step) ?? []) order.remove(id);
      const jobs = order.assignments(step);
      const still = order.players.filter((p) => order.has(p));
      // Each player still in has exactly one chain, and no two share one.
      expect(jobs.map((j) => j.player)).toEqual(still);
      expect(new Set(jobs.map((j) => j.chain)).size).toBe(jobs.length);
      // The chains nobody works on are exactly those of the leavers.
      expect(order.idle(step)).toHaveLength(n - still.length);
      for (const { player, chain } of jobs) {
        expect(order.handler(chain, step)).toBe(player);
        expect(order.chainOf(player, step)).toBe(chain);
        const before = worked.get(chain) ?? [];
        // Step 0 is the owner's own; nobody sees their own chain again or any chain twice.
        if (step === 0) expect(player).toBe(order.owner(chain));
        else expect(player).not.toBe(order.owner(chain));
        expect(before).not.toContain(player);
        worked.set(chain, [...before, player]);
      }
    }
  }

  for (let n = 3; n <= 12; n++) {
    it(`works for ${n} players, with one leaving part-way`, () => {
      const steps = Math.min(n, 8);
      check(new PassingOrder(ids(n), steps), new Map());
      check(new PassingOrder(ids(n), steps, createRandom(n)), new Map([[Math.min(2, steps - 1), [`p${n}`]]]));
      check(new PassingOrder(ids(n), steps, createRandom(n * 7)), new Map([[1, ['p1']], [Math.min(3, steps - 1), ['p2']]]));
    });
  }

  it('hands to the left without a random, and shuffles with one', () => {
    const plain = new PassingOrder(ids(4), 4);
    expect([0, 1, 2, 3].map((s) => plain.chainOf('p1', s))).toEqual([0, 3, 2, 1]);
    const shuffled = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      const order = new PassingOrder(ids(6), 6, createRandom(seed));
      shuffled.add([0, 1, 2, 3, 4, 5].map((s) => order.chainOf('p1', s)).join());
    }
    expect(shuffled.size).toBeGreaterThan(3);
  });

  it('cuts steps to the player count and answers null out of range', () => {
    const order = new PassingOrder(ids(3), 10);
    expect(order.steps).toBe(3);
    expect(order.chains).toBe(3);
    expect(order.handler(0, 3)).toBeNull();
    expect(order.handler(5, 0)).toBeNull();
    expect(order.chainOf('nobody', 0)).toBeNull();
    expect(order.assignments(7)).toEqual([]);
  });

  it('saves and loads, leavers included', () => {
    const order = new PassingOrder(ids(7), 6, createRandom(3));
    order.remove('p4');
    const saved = JSON.parse(JSON.stringify(order.save()));
    const back = PassingOrder.load(saved);
    for (let s = 0; s < 6; s++) expect(back.assignments(s)).toEqual(order.assignments(s));
    expect(back.has('p4')).toBe(false);
    // A damaged save still keeps the rules.
    const broken = PassingOrder.load({ ...saved, offsets: [0, 1, 1, 9, 2, 3] });
    check(broken, new Map());
  });
});

// ---------------------------------------------------------------------------

describe('scoring', () => {
  it('tallies votes and likes', () => {
    const ballots = new Map([
      ['p1', ['c2']],
      ['p2', ['c1']],
      ['p3', ['c1', 'c1', 'c3']],
      ['p4', ['c4']],
    ]);
    const votes = tally(ballots, { skip: (voter, id) => id === `c${voter.slice(1)}` });
    // p3's own c3 and p4's own c4 are skipped; p3's second c1 counts once.
    expect(votes).toEqual(new Map([['c2', 1], ['c1', 2]]));
    expect(tally(ballots)).toEqual(new Map([['c2', 1], ['c1', 2], ['c3', 1], ['c4', 1]]));
  });

  it('places with ties, everyone once', () => {
    const players = ['a', 'b', 'c', 'd', 'e'];
    expect(placementsFromPoints(players, { a: 3, b: 5, c: 3, e: 0 })).toEqual([['b'], ['a', 'c'], ['d', 'e']]);
    expect(placementsFromPoints(players, new Map([['e', 1]]))).toEqual([['e'], ['a', 'b', 'c', 'd']]);
    expect(leaders(players, { a: 3, b: 3, c: 1 })).toEqual(['a', 'b']);
    expect(leaders(players, {})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe('words', () => {
  it('deals without repeats', () => {
    const random = createRandom(1);
    const list = ['a', 'b', 'c', 'd'];
    expect(new Set(dealFrom(random, list, 4)).size).toBe(4);
    expect(dealFrom(random, list, 2, ['a', 'b']).sort()).toEqual(['c', 'd']);
    const six = dealFrom(random, list, 6, ['a']);
    expect(six).toHaveLength(6);
    expect(new Set(six.slice(0, 4)).size).toBe(4);
    expect(six.indexOf('a')).toBe(3);
    expect(dealFrom(random, [], 3)).toEqual([]);
  });

  it('deals three words a turn, one per level, none twice', () => {
    const words = { easy: ['e1', 'e2', 'e3'], medium: ['m1', 'm2', 'm3'], hard: ['h1', 'h2', 'h3'] };
    const dealer = new WordDealer(createRandom(5), { words });
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      const [e, m, h] = dealer.deal();
      expect([e[0], m[0], h[0]]).toEqual(['e', 'm', 'h']);
      seen.push(e, m, h);
    }
    expect(new Set(seen).size).toBe(9);
    // Run out: words come back, but never the ones just dealt.
    const last = seen.slice(-3);
    const again = dealer.deal();
    for (const w of again) expect(last).not.toContain(w);
    // A resumed dealer remembers.
    const resumed = new WordDealer(createRandom(9), { words, used: ['e1', 'e2', 'm1', 'm2', 'h1', 'h2'] });
    expect(resumed.deal()).toEqual(['e3', 'm3', 'h3']);
    expect(resumed.used()).toHaveLength(9);
    // The real lists work too.
    expect(new WordDealer(createRandom(2)).deal().every((w) => typeof w === 'string' && w.length > 0)).toBe(true);
  });

  it('never deals a word inside another dealt this game while there are others', () => {
    const inside = (a: string, b: string): boolean => {
      const x = normalizeGuess(a);
      const y = normalizeGuess(b);
      return x !== y && (x.includes(y) || y.includes(x));
    };
    const words = {
      easy: ['pillow', 'snow', 'cat', 'sun'],
      medium: ['pillow fort', 'snowman', 'kite', 'drum'],
      hard: ['catapult', 'sunflower', 'Snow globe', 'harp'],
    };
    for (let seed = 0; seed < 40; seed++) {
      const dealer = new WordDealer(createRandom(seed), { words });
      const seen: string[] = [];
      for (let turn = 0; turn < 2; turn++) seen.push(...dealer.deal());
      // Six words dealt from lists where a clean set of six exists.
      for (const a of seen) for (const b of seen) expect(inside(a, b)).toBe(false);
    }
    // A resumed game remembers what was dealt.
    const resumed = new WordDealer(createRandom(3), { words, used: ['pillow fort'] });
    for (let turn = 0; turn < 2; turn++) expect(resumed.deal()).not.toContain('pillow');
    // The real lists, a long game: no word follows one it is inside, or that is inside it, within four turns.
    const real = new WordDealer(createRandom(11));
    const dealt: string[] = [];
    for (let turn = 0; turn < 20; turn++) {
      const deal = real.deal();
      for (const w of deal) for (const o of dealt.slice(-12)) expect(inside(w, o)).toBe(false);
      for (const a of deal) for (const b of deal) expect(inside(a, b)).toBe(false);
      dealt.push(...deal);
    }
  });

  it('compares guesses without case, accents, spaces or punctuation', () => {
    expect(normalizeGuess('Traffic-Light!')).toBe('trafficlight');
    expect(normalizeGuess('Crème Brûlée')).toBe('cremebrulee');
    expect(isCorrectGuess('  SNOW man ', 'snowman')).toBe(true);
    expect(isCorrectGuess('snowmen', 'snowman')).toBe(false);
    expect(isCorrectGuess('', '')).toBe(false);
    expect(isCloseGuess('snowmen', 'snowman')).toBe(true);
    expect(isCloseGuess('snwoman', 'snowman')).toBe(true);
    expect(isCloseGuess('snowman', 'snowman')).toBe(false);
    expect(isCloseGuess('cot', 'cat')).toBe(false);
    expect(isCloseGuess('lighthuose', 'lighthouse')).toBe(true);
    expect(isCloseGuess('lihthuose', 'lighthouse')).toBe(true);
    expect(isCloseGuess('house', 'lighthouse')).toBe(false);
  });

  it('builds hint letters', () => {
    const order = revealOrder('traffic light', createRandom(4));
    expect(order).toHaveLength(12);
    expect(order).not.toContain(7);
    expect(hintSlots('ice-cream', [])).toEqual([null, null, null, '-', null, null, null, null, null]);
    expect(hintSlots('red cat', [4])).toEqual([null, null, null, ' ', 'c', null, null]);
    // Slots of a word are held together by no-break spaces; words are apart by plain ones.
    expect(hintText('red cat', [4])).toBe('_\u00a0_\u00a0_   c\u00a0_\u00a0_');
    expect(hintText('sun', [0, 1, 2])).toBe('s\u00a0u\u00a0n');
    const long = hintText('a pillow fort for us', [3, 10]);
    // Wrapped where a narrow box may wrap it (at plain spaces), every word stays whole.
    expect(long.split(/ +/)).toEqual(['_', '_\u00a0i\u00a0_\u00a0_\u00a0_\u00a0_', '_\u00a0o\u00a0_\u00a0_', '_\u00a0_\u00a0_', '_\u00a0_']);
    expect(long.replace(/\u00a0/g, '')).not.toMatch(/_ _/);
  });
});

// ---------------------------------------------------------------------------

describe('phone screens', () => {
  const pic = drawing([line(0, 0, 10, 10)], 4 / 3);
  const timer = { type: 'timer' as const, id: 'timer', endsAt: 1000, durationMs: 1000 };

  it('builds valid forms with the kit ids', () => {
    const screens = [
      drawScreen({ prompt: 'a rocket', timer }),
      copyScreen({ drawing: pic, timer }),
      describeScreen({ drawing: pic }),
      writeScreen(),
      guessScreen({ hint: '_ _ _' }),
      pickWordScreen({ words: ['cat', 'snowman', 'campfire'] }),
      voteScreen({ options: [{ id: 'c1', label: 'a rocket' }] }),
      likeScreen({ options: [{ id: '1', playerId: 'p2' }] }),
      doneScreen({ timer }),
      watchScreen({ text: 'Sam draws' }),
    ];
    for (const screen of screens) {
      expect(screenProblems(screen)).toEqual([]);
      // Plain JSON, no undefined left in.
      expect(JSON.parse(JSON.stringify(screen))).toEqual(screen);
    }
    const draw = drawScreen({ prompt: 'a rocket', timer });
    expect(draw).toMatchObject({ template: 'form', prompt: { text: 'a rocket' }, timer, content: { type: 'draw', id: PAD_ID, live: true } });
    expect(copyScreen({ drawing: pic })).toMatchObject({ prompt: { drawing: pic }, content: { type: 'draw', aspect: 4 / 3, live: true } });
    expect(copyScreen({ drawing: pic, pad: { live: false, aspect: 1 } }).content).toMatchObject({ live: false, aspect: 1 });
    expect(describeScreen({ drawing: pic }).content).toMatchObject({ type: 'text', id: TEXT_ID, maxLength: 40 });
    expect(guessScreen().content).toMatchObject({ type: 'text', repeat: true, maxLength: 24 });
    expect(guessScreen({ locked: true }).content).toMatchObject({ locked: true });
    // The hint sits in the box, not the prompt, so it can change by patch.
    const guess = guessScreen({ hint: '_ _ _', timer });
    expect(guess.prompt).toEqual({ text: 'Guess' });
    expect(guess.content).toMatchObject({ id: TEXT_ID, placeholder: '_ _ _' });
    expect(guessScreen({ hint: '_ _ _', note: 'Close!' }).content).toMatchObject({ placeholder: 'Close!' });
    expect(guessScreen().content).not.toHaveProperty('placeholder');
    expect(pickWordScreen({ words: ['cat', 'dog', 'owl'] }).content).toMatchObject({ type: 'choice', id: PICK_ID, options: [{ id: 'cat', label: 'cat' }, { id: 'dog' }, { id: 'owl' }] });
    expect(likeScreen({ options: [{ id: '1' }, { id: '2' }] }).content).toMatchObject({ min: 0, max: 2, live: true });
    expect(doneScreen()).toMatchObject({ template: 'message', status: { id: STATUS_ID, icon: 'check', title: 'Done', tone: 'good' } });
    // Labels are a word or two.
    for (const screen of screens) {
      const words = [screen.template === 'form' ? screen.prompt?.text : screen.status.title].filter(Boolean);
      for (const w of words) if (w !== 'a rocket' && w !== '_ _ _') expect(w!.split(' ').length).toBeLessThanOrEqual(2);
      expect(partsOf(screen).length).toBeGreaterThan(0);
    }
  });

  it('builds guess patches that change the box, never the screen', () => {
    expect(guessPatch({ hint: 'c _ t' })).toEqual({ placeholder: 'c _ t' });
    expect(guessPatch({ hint: 'c _ t', note: 'Close!' })).toEqual({ placeholder: 'Close!' });
    expect(guessPatch()).toEqual({ placeholder: null });
    expect(guessPatch({ hint: 'c _ t', locked: true })).toEqual({ placeholder: 'c _ t', locked: true });
    expect(guessPatch({ locked: false })).toEqual({ placeholder: null, locked: false });
    // Never what the player is typing.
    expect(guessPatch({ hint: 'x' })).not.toHaveProperty('value');
    // Applied to the screen's part, as the phone does.
    const part = guessScreen({ hint: '_ _ _' }).content;
    expect(applyPartPatch(part, guessPatch({ hint: 'c _ _' }))).toMatchObject({ placeholder: 'c _ _', repeat: true });
    expect(applyPartPatch(part, guessPatch())).not.toHaveProperty('placeholder');
  });

  it('turns chains into vote and like options', () => {
    const chains: Chain[] = [
      { id: 'p1', owner: 'p1', entries: [{ kind: 'text', author: null, text: 'a rocket' }, { kind: 'drawing', author: 'p1', drawing: pic }, { kind: 'drawing', author: 'p2', drawing: pic }] },
      { id: 'p2', owner: 'p2', entries: [{ kind: 'drawing', author: 'p2', drawing: pic }, { kind: 'text', author: 'p1', text: 'a cat' }] },
      { id: 'p3', owner: 'p3', entries: [{ kind: 'drawing', author: 'p3', drawing: pic }] },
    ];
    expect(chainTitle(chains[0]!)).toBe('a rocket');
    expect(chainTitle(chains[1]!)).toBe('a cat');
    expect(chainTitle(chains[2]!)).toBe('');
    expect(chainOptions(chains, 'p2')).toEqual([{ id: 'p1', label: 'a rocket' }, { id: 'p3', playerId: 'p3' }]);
    expect(chainOptions(chains)).toHaveLength(3);
    expect(entryOptions(chains[0]!, 'p1')).toEqual([{ id: '2', playerId: 'p2', icon: 'pencil' }]);
    expect(entryOptions(chains[1]!, 'p3')).toEqual([{ id: '0', playerId: 'p2', icon: 'pencil' }, { id: '1', playerId: 'p1' }]);
  });

  it('shows a player who has left by name, as the phones no longer have their face', () => {
    const chains: Chain[] = [
      { id: 'p1', owner: 'p1', entries: [{ kind: 'text', author: 'p1', text: 'a rocket' }, { kind: 'drawing', author: 'p2', drawing: pic }, { kind: 'text', author: 'p3', text: 'a moon' }] },
      { id: 'p2', owner: 'p2', entries: [{ kind: 'drawing', author: 'p2', drawing: pic }] },
    ];
    // p2 has left the room; the game still knows their name. Nobody knows p3's.
    const here = new Set(['p1', 'p4']);
    const ctx = { player: (id: string) => (here.has(id) ? { id } : undefined) };
    const cast = new Map([['p1', { name: 'Ann' }], ['p2', { name: 'Bartholomew' }]]);
    const players = { ctx, known: (id: string) => cast.get(id) };
    expect(entryOptions(chains[0]!, 'p4', players)).toEqual([
      { id: '0', playerId: 'p1' },
      { id: '1', label: 'Bartholomew', icon: GONE_ICON },
      { id: '2', label: '?', icon: GONE_ICON },
    ]);
    expect(chainOptions(chains, 'p4', players)).toEqual([
      { id: 'p1', label: 'a rocket' },
      { id: 'p2', label: 'Bartholomew', icon: GONE_ICON },
    ]);
    // Without a cast, still never a blank row.
    expect(entryOptions(chains[0]!, 'p4', { ctx })[1]).toEqual({ id: '1', label: '?', icon: GONE_ICON });
    // Everyone still here: as before.
    here.add('p2');
    here.add('p3');
    expect(entryOptions(chains[0]!, 'p4', players)).toEqual(entryOptions(chains[0]!, 'p4'));
  });
});

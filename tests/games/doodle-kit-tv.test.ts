// The doodle kit's parts that run on a real game session: the replay on the
// game clock, the "who has finished" panel, private phases, the album and the
// sheets. The pure parts are in doodle-kit.test.ts; the demo game in
// doodle-kit-demo.test.ts.

import { describe, expect, it } from 'vitest';
import { DRAW_PAD_PAPER } from '../../shared/controller.ts';
import type { Drawing, FormScreen, PartEvent } from '../../shared/controller.ts';
import { defineGame } from '../../client/src/sdk/game.ts';
import {
  Album,
  BELOW_HUD,
  DonePanel,
  FLIP_MS,
  FLIP_TEXT_MS,
  GRACE_MS,
  HOLD_MS,
  LAST_TICK_MS,
  PAD_ID,
  PICK_ID,
  REVEAL_DRAWING_MS,
  REVEAL_TEXT_MS,
  Replay,
  TEXT_ID,
  belowHud,
  boardArea,
  chainTimeline,
  choicePhase,
  copyScreen,
  drawEntry,
  drawScreen,
  drawSheet,
  drawTextCard,
  drawingPhase,
  guessPatch,
  guessScreen,
  hintText,
  isBlankDrawing,
  stepPadId,
  stripSize,
  textPhase,
  voteScreen,
  writeScreen,
} from '../../client/src/games/_doodle-kit/index.ts';
import type { Chain } from '../../client/src/games/_doodle-kit/index.ts';
import { player } from '../sdk/fakes.ts';
import { TEST_THEME, playGame } from './harness.ts';

const idle = defineGame({
  manifest: { id: 'kit-probe', name: 'Probe', pitch: 'x', category: 'drawing', minPlayers: 1, maxPlayers: 12, parts: [], howTo: [] },
  create: () => ({ destroy() {} }),
});

/** A room of `n` players at GO, with nothing running but the kit pieces a test adds. */
function room(n: number) {
  const t = playGame(idle, { players: n });
  t.go();
  return t;
}

/** A canvas context that writes down every call and every property set. */
function recorder() {
  const log: { op: string; args: unknown[] }[] = [];
  const props: Record<string | symbol, unknown> = {};
  const g = new Proxy(props, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return (text: string) => ({ width: String(text).length * 10 });
      return (...args: unknown[]) => void log.push({ op: String(key), args });
    },
    set(target, key, value) {
      target[key] = value;
      log.push({ op: `=${String(key)}`, args: [value] });
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return {
    g,
    log,
    texts: () => log.filter((e) => e.op === 'fillText').map((e) => e.args[0]),
    styles: () => log.filter((e) => e.op === '=fillStyle' || e.op === '=strokeStyle').map((e) => e.args[0]),
  };
}

const LONG_NAMES = ['Ann', 'MMMMMMMMMMMM', 'Wilhelmina W', 'Christopher', 'Bartholomew', 'Jo', 'Gwendolyn M', 'Kit', 'Maximilian', 'Anastasia', 'Lu', 'Bea'];

/** 12 players with long names, at GO. */
function longNames() {
  const t = playGame(idle, { players: LONG_NAMES.map((name, i) => player(`p${i + 1}`, { name })) });
  t.go();
  return t;
}

interface Tag {
  name: string;
  x: number;
  y: number;
  scale: number;
}

/** Records the name tags drawn through `ctx.hud.nameTag`. */
function watchTags(t: ReturnType<typeof room>): Tag[] {
  const tags: Tag[] = [];
  (t.ctx.hud as { nameTag: unknown }).nameTag = (_g: unknown, p: { name: string }, x: number, y: number, o: { scale?: number } = {}) =>
    void tags.push({ name: p.name, x, y, scale: o.scale ?? 1 });
  return tags;
}

/** A tag's width as the HUD draws it, with the recorder's 10 px a letter. */
const tagW = (tag: Tag): number => [...tag.name].length * 10 + 28 * tag.scale * 1.1;

/** Every tag readable (scale 0.72 or more) and clear of the others on its line. */
function expectApart(tags: Tag[]): void {
  for (const tag of tags) expect(tag.scale).toBeGreaterThanOrEqual(0.72);
  for (const a of tags) {
    for (const b of tags) {
      if (a === b || Math.abs(a.y - b.y) > 42 * Math.max(a.scale, b.scale)) continue;
      expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual((tagW(a) + tagW(b)) / 2);
    }
  }
}

const INK = '#ff00aa';
const pic = (strokes = 3, ink = INK): Drawing => ({
  v: 1,
  aspect: 1,
  bg: '#ffffff',
  strokes: Array.from({ length: strokes }, (_, i) => ({ c: ink, w: 10, p: [100, 100 + i * 50, 900, 100 + i * 50] })),
});

// ---------------------------------------------------------------------------

describe('replay on the game clock', () => {
  it('runs over its time, stops with a pause, and can restart or finish', () => {
    const t = room(2);
    const replay = new Replay(t.ctx.time, pic(), { durationMs: 2000, delayMs: 500 });
    expect(replay.progress()).toBe(0);
    t.run(500);
    expect(replay.progress()).toBeLessThan(0.05);
    t.run(1000);
    expect(replay.progress()).toBeCloseTo(0.5, 1);
    t.session.setPaused(true);
    t.run(5000);
    expect(replay.progress()).toBeCloseTo(0.5, 1);
    expect(replay.done()).toBe(false);
    t.session.setPaused(false);
    t.run(1100);
    expect(replay.done()).toBe(true);
    replay.restart();
    expect(replay.progress()).toBe(0);
    replay.finish();
    expect(replay.progress()).toBe(1);
    // Without a duration it picks one from the ink.
    expect(new Replay(t.ctx.time, pic(40)).durationMs).toBeGreaterThan(1500);
  });
});

// ---------------------------------------------------------------------------

describe('the who-has-finished panel', () => {
  it('keeps ticks and draws faces, never words or pictures', () => {
    const t = room(4);
    const panel = new DonePanel(t.ctx, { title: 'Draw!' });
    panel.timer({ endsAt: t.ctx.time.now() + 30_000, totalMs: 30_000 });
    expect(panel.allFinished()).toBe(false);
    panel.finish('p1');
    panel.finish('p2');
    panel.finish('p2', false);
    expect(panel.isFinished('p1')).toBe(true);
    expect(panel.isFinished('p2')).toBe(false);
    t.link.disconnect('p3');
    t.run(1000);

    const rec = recorder();
    t.stage.onBegin = null;
    panel.render(rec.g);
    const drawn = t.drawn();
    expect(drawn).toHaveLength(4);
    expect(drawn.map((d) => d.options.expression)).toEqual(['happy', 'idle', 'asleep', 'idle']);
    // Only the title and the clock's seconds are written: names are the shared tags.
    expect(rec.texts()).toEqual(['Draw!', '29']);

    const row = recorder();
    panel.render(row.g, { x: 0, y: 900, w: 1920, h: 140 }, 'row');
    expect(row.texts()).toEqual([]);

    panel.remove('p2');
    panel.remove('p4');
    panel.finish('p3');
    expect(panel.allFinished()).toBe(true);
    panel.setPlayers([t.ctx.player('p1')!]);
    expect(panel.isFinished('p3')).toBe(false);
    expect(panel.allFinished()).toBe(true);
  });

  it('keeps 12 long names readable and apart, below a score strip of two rows', () => {
    const t = longNames();
    const tags = watchTags(t);
    const panel = new DonePanel(t.ctx, { title: 'Draw!' });
    panel.timer({ endsAt: t.ctx.time.now() + 30_000, totalMs: 30_000 });
    const rec = recorder();
    t.stage.onBegin = null;
    panel.render(rec.g);
    // Nothing above the strip's second row (it ends at y 202).
    const title = rec.log.find((e) => e.op === 'fillText' && e.args[0] === 'Draw!')!;
    expect(title.args[2] as number).toBeGreaterThan(218);
    for (const a of t.drawn()) expect(a.y - a.size * 0.55).toBeGreaterThanOrEqual(218);
    expect(tags).toHaveLength(12);
    expectApart(tags);
    // The row layout too, in a strip along the bottom.
    tags.length = 0;
    panel.render(recorder().g, { x: 96, y: 900, w: 1728, h: 120 }, 'row');
    expect(tags).toHaveLength(12);
    expectApart(tags);
    // A name cut short ends on an ellipsis; a short one is whole.
    expect(tags.some((tag) => tag.name.endsWith('…'))).toBe(true);
    expect(tags.map((tag) => tag.name)).toContain('Jo');
  });

  it('lays out under the strip as it is for this game, and keeps it when a player leaves', () => {
    const stage = { safe: { x: 96, y: 54, w: 1728, h: 972 } };
    expect(belowHud(stage)).toEqual({ x: 96, y: BELOW_HUD, w: 1728, h: 856 });
    expect(belowHud(stage, { players: 8 }).y).toBe(BELOW_HUD);
    expect(belowHud(stage, { players: 10 }).y).toBe(BELOW_HUD);
    expect(belowHud(stage, { players: 12 }).y).toBe(218);
    // Three-digit scores make the cells wider: 8 players wrap to two rows.
    expect(belowHud(stage, { players: 8, digits: 3 }).y).toBeGreaterThan(BELOW_HUD);
    const t = longNames();
    expect(boardArea(t.ctx).y).toBe(218);
    t.link.remove('p12');
    t.link.remove('p11');
    t.run(100);
    expect(boardArea(t.ctx).y).toBe(218);
    // A game can say what its strip holds.
    stripSize(t.ctx, { players: 4 });
    expect(boardArea(t.ctx).y).toBe(BELOW_HUD);
  });
});

// ---------------------------------------------------------------------------

describe('private phases', () => {
  const strokes = (t: ReturnType<typeof room>, id: string, events: PartEvent[]) => {
    for (const e of events) t.link.event(id, PAD_ID, e);
  };

  it('collects drawings, takes the live picture on time-out, drops leavers', () => {
    const t = room(4);
    const ends: Map<string, Drawing>[] = [];
    const answered: string[] = [];
    const phase = drawingPhase(t.ctx, {
      title: 'Draw!',
      durationMs: 10_000,
      screen: (player, timer) => drawScreen({ prompt: `prompt ${player.id}`, timer }),
      onAnswer: (player) => answered.push(player.id),
      onEnd: (drawings) => ends.push(drawings),
    });
    phase.start();
    const screen = t.screen('p1') as FormScreen;
    expect(screen.prompt?.text).toBe('prompt p1');
    expect(screen.content).toMatchObject({ type: 'draw', id: PAD_ID, live: true });
    expect(screen.timer).toMatchObject({ id: 'timer', durationMs: 10_000 });

    t.link.event('p1', PAD_ID, { n: 'drawing', drawing: pic(2) });
    expect(answered).toEqual(['p1']);
    expect(phase.has('p1')).toBe(true);
    expect(phase.panel.isFinished('p1')).toBe(true);
    expect(t.screen('p1')).toMatchObject({ template: 'message', status: { title: 'Done' } });
    expect(t.sfx).toContain('ready');

    strokes(t, 'p2', [{ n: 'stroke-start', c: INK, w: 8, x: 10, y: 10 }, { n: 'stroke-add', p: [50, 50, 90, 90] }]);
    t.link.disconnect('p3');
    t.link.remove('p4');
    expect(phase.players().map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);

    t.run(9_900);
    expect(ends).toHaveLength(0);
    expect(t.sfx.filter((s) => s === 'tick')).toHaveLength(5);
    t.run(200 + GRACE_MS);
    expect(t.sfx).toContain('timer-end');
    expect(ends).toHaveLength(1);
    const got = ends[0]!;
    expect([...got.keys()]).toEqual(['p1', 'p2', 'p3']);
    expect(got.get('p1')!.strokes).toHaveLength(2);
    expect(got.get('p2')!.strokes).toEqual([{ c: INK, w: 8, p: [10, 10, 50, 50, 90, 90] }]);
    expect(isBlankDrawing(got.get('p3')!)).toBe(true);
    expect(got.get('p3')!.bg).toBe(DRAW_PAD_PAPER);
    expect(phase.running).toBe(false);
    // Nothing more after the end.
    t.link.event('p2', PAD_ID, { n: 'drawing', drawing: pic(1) });
    t.run(20_000);
    expect(ends).toHaveLength(1);
  });

  it('keeps what a leaver drew: a finished drawing, or a picture so far that is not blank, also over a host refresh', () => {
    const t = room(5);
    let got: Map<string, Drawing> | null = null;
    const phase = drawingPhase(t.ctx, { durationMs: 10_000, screen: (_p, timer) => drawScreen({ prompt: 'x', timer }), onEnd: (d) => (got = d) });
    phase.start();
    // p1 finishes and leaves; p2 is kicked mid-drawing; p3 leaves with nothing drawn.
    t.link.event('p1', PAD_ID, { n: 'drawing', drawing: pic(2) });
    t.link.remove('p1');
    strokes(t, 'p2', [{ n: 'stroke-start', c: INK, w: 8, x: 10, y: 10 }, { n: 'stroke-add', p: [50, 50, 90, 90] }, { n: 'stroke-end' }]);
    t.link.remove('p2');
    t.link.remove('p3');
    expect(phase.players().map((p) => p.id)).toEqual(['p4', 'p5']);
    expect(['p1', 'p2', 'p3'].map((id) => phase.has(id))).toEqual([true, true, false]);
    const snap = JSON.parse(JSON.stringify(phase.snapshot())) as ReturnType<typeof phase.snapshot>;
    expect(Object.keys(snap.answers).sort()).toEqual(['p1', 'p2']);
    for (const id of ['p4', 'p5']) t.link.event(id, PAD_ID, { n: 'drawing', drawing: pic(1) });
    t.run(LAST_TICK_MS + 100);
    expect([...got!.keys()].sort()).toEqual(['p1', 'p2', 'p4', 'p5']);
    expect(got!.get('p1')!.strokes).toHaveLength(2);
    expect(got!.get('p2')!.strokes).toEqual([{ c: INK, w: 8, p: [10, 10, 50, 50, 90, 90] }]);

    // A host refresh with p1 and p2 gone from the room: what they left is kept again.
    const again = playGame(idle, { players: ['p3', 'p4', 'p5'].map((id) => player(id)) });
    again.go();
    let after: Map<string, Drawing> | null = null;
    const resumed = drawingPhase(again.ctx, { durationMs: 10_000, resume: snap, screen: (_p, timer) => drawScreen({ prompt: 'x', timer }), onEnd: (d) => (after = d) });
    resumed.start();
    expect(resumed.players().map((p) => p.id)).toEqual(['p3', 'p4', 'p5']);
    again.run(10_000 + GRACE_MS + 50);
    expect(after!.get('p1')!.strokes).toHaveLength(2);
    expect(after!.get('p2')!.strokes).toHaveLength(1);
  });

  it('drops leavers when told to', () => {
    const t = room(3);
    let got: Map<string, Drawing> | null = null;
    const phase = drawingPhase(t.ctx, { durationMs: 10_000, leaver: () => undefined, screen: (_p, timer) => drawScreen({ prompt: 'x', timer }), onEnd: (d) => (got = d) });
    phase.start();
    t.link.event('p1', PAD_ID, { n: 'drawing', drawing: pic(2) });
    t.link.remove('p1');
    expect(phase.has('p1')).toBe(false);
    for (const id of ['p2', 'p3']) t.link.event(id, PAD_ID, { n: 'drawing', drawing: pic(1) });
    t.run(LAST_TICK_MS + 100);
    expect([...got!.keys()]).toEqual(['p2', 'p3']);
  });

  it('ends early once everyone is in, after a beat for the last tick', () => {
    const t = room(3);
    let ended = 0;
    const phase = drawingPhase(t.ctx, { durationMs: 60_000, screen: (_p, timer) => copyScreen({ drawing: pic(), timer }), onEnd: () => (ended += 1) });
    phase.start();
    for (const id of ['p1', 'p2']) t.link.event(id, PAD_ID, { n: 'drawing', drawing: pic() });
    t.run(LAST_TICK_MS + 100);
    expect(ended).toBe(0);
    // The last one leaves instead of answering: the rest are all in.
    t.link.remove('p3');
    t.run(LAST_TICK_MS + 100);
    expect(ended).toBe(1);
  });

  it('stands still while paused', () => {
    const t = room(2);
    let ended = 0;
    const phase = textPhase(t.ctx, { durationMs: 5000, screen: (_p, timer) => writeScreen({ timer }), onEnd: () => (ended += 1) });
    phase.start();
    t.run(2000);
    t.session.setPaused(true);
    t.run(20_000);
    expect(ended).toBe(0);
    expect(phase.leftMs()).toBeCloseTo(3000, -2);
    t.session.setPaused(false);
    t.run(3000 + GRACE_MS + 100);
    expect(ended).toBe(1);
  });

  it('takes texts and choices, with fallbacks', () => {
    const t = room(3);
    let texts: Map<string, string> | null = null;
    const phase = textPhase(t.ctx, {
      durationMs: 5000,
      screen: (_p, timer) => writeScreen({ timer }),
      fallback: (player) => (player.id === 'p3' ? 'a robot baking a cake' : undefined),
      onEnd: (got) => (texts = got),
    });
    phase.start();
    t.link.event('p1', TEXT_ID, { n: 'text', text: '  a dog ​on a skateboard ' });
    t.run(5000 + GRACE_MS + 50);
    expect(texts).toEqual(new Map([['p1', 'a dog on a skateboard'], ['p3', 'a robot baking a cake']]));

    let votes: Map<string, string[]> | null = null;
    const vote = choicePhase(t.ctx, {
      durationMs: 5000,
      screen: (_p, timer) => voteScreen({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], timer }),
      onEnd: (got) => (votes = got),
    });
    vote.start();
    t.link.event('p2', PICK_ID, { n: 'choose', ids: ['b'] });
    t.link.event('p2', PICK_ID, { n: 'choose', ids: ['a'] }); // from the replaced screen: ignored
    t.run(5000 + GRACE_MS + 50);
    expect(votes).toEqual(new Map([['p2', ['b']]]));
  });

  it('resumes from a snapshot after a host refresh', () => {
    const t = room(3);
    const phase = drawingPhase(t.ctx, { durationMs: 20_000, screen: (_p, timer) => drawScreen({ prompt: 'x', timer }), onEnd: () => {} });
    phase.start();
    t.link.event('p2', PAD_ID, { n: 'drawing', drawing: pic(1) });
    t.run(5000);
    const snap = JSON.parse(JSON.stringify(phase.snapshot()));
    expect(snap.leftMs).toBeCloseTo(15_000, -2);
    expect(Object.keys(snap.answers)).toEqual(['p2']);

    const again = room(3);
    let got: Map<string, Drawing> | null = null;
    const resumed = drawingPhase(again.ctx, { durationMs: 20_000, resume: snap, screen: (_p, timer) => drawScreen({ prompt: 'x', timer }), onEnd: (d) => (got = d) });
    resumed.start();
    expect(again.screen('p2')).toMatchObject({ template: 'message' });
    expect(again.screen('p1')).toMatchObject({ template: 'form' });
    expect((again.screen('p1') as FormScreen).timer?.durationMs).toBe(20_000);
    expect(resumed.panel.isFinished('p2')).toBe(true);
    again.run(15_000 + GRACE_MS + 50);
    expect(got).not.toBeNull();
    expect(got!.get('p2')!.strokes).toHaveLength(1);
  });

  it('keeps the whole picture when time runs out in the middle of a resend', () => {
    const t = room(2);
    let got: Map<string, Drawing> | null = null;
    const phase = drawingPhase(t.ctx, { durationMs: 10_000, screen: (_p, timer) => drawScreen({ prompt: 'x', timer }), onEnd: (d) => (got = d) });
    phase.start();
    const picture = Array.from({ length: 150 }, (_, i) => ({ c: INK, w: 8, p: [10 + (i % 30) * 30, 10 + Math.floor(i / 30) * 150, 30 + (i % 30) * 30, 80 + Math.floor(i / 30) * 150] }));
    const asEvents = (list: typeof picture): PartEvent[] =>
      list.flatMap((s): PartEvent[] => [{ n: 'stroke-start', c: s.c, w: s.w, x: s.p[0]!, y: s.p[1]! }, { n: 'stroke-add', p: s.p.slice(2) }, { n: 'stroke-end' }]);
    strokes(t, 'p1', asEvents(picture));
    t.run(9_500);
    // The phone comes back and sends its picture again, as the pad paces it:
    // 80 events at once, then about one every 10 ms. Time runs out half-way.
    const resend: PartEvent[] = [{ n: 'clear' }, ...asEvents(picture)];
    for (let i = 0; i < resend.length && got === null; i++) {
      strokes(t, 'p1', [resend[i]!]);
      if (i >= 80 && i % 2 === 0) t.run(1000 / 60);
    }
    expect(got).not.toBeNull();
    expect(got!.get('p1')!.strokes).toEqual(picture);
  });

  it('listens only to its own pad, so the last step\'s picture cannot come into this one', () => {
    const t = room(2);
    let got: Map<string, Drawing> | null = null;
    const id = stepPadId(1);
    expect(id).not.toBe(stepPadId(0));
    const phase = drawingPhase(t.ctx, { partId: id, durationMs: 5000, screen: (_p, timer) => drawScreen({ prompt: 'x', timer, pad: { id } }), onEnd: (d) => (got = d) });
    phase.start();
    expect(t.screen('p1')).toMatchObject({ content: { type: 'draw', id } });
    // p1's phone dropped across the change: it sends the last step's picture again, and its Done.
    const old: PartEvent[] = [{ n: 'clear' }, { n: 'stroke-start', c: INK, w: 8, x: 10, y: 10 }, { n: 'stroke-add', p: [20, 20] }, { n: 'stroke-end' }, { n: 'drawing', drawing: pic() }];
    for (const e of old) t.link.event('p1', stepPadId(0), e);
    expect(phase.has('p1')).toBe(false);
    // On this step's pad it counts.
    t.link.event('p1', id, { n: 'drawing', drawing: pic(1) });
    expect(phase.has('p1')).toBe(true);
    t.run(7000);
    expect(got!.get('p1')!.strokes).toEqual(pic(1).strokes);
    expect(got!.get('p2')!.strokes).toEqual([]);
  });

  it('takes the shape and paper of each pad from the screen when not told them', () => {
    const t = room(2);
    let got: Map<string, Drawing> | null = null;
    const phase = drawingPhase(t.ctx, {
      durationMs: 5000,
      screen: (p, timer) => drawScreen({ prompt: 'x', timer, pad: p.id === 'p1' ? { aspect: 0.75, bg: '#fff3c4' } : {} }),
      onEnd: (d) => (got = d),
    });
    phase.start();
    // A tall pad: a stroke down to y 1300 is on its page (1000 / 0.75 tall).
    strokes(t, 'p1', [{ n: 'stroke-start', c: INK, w: 18, x: 500, y: 100 }, { n: 'stroke-add', p: [500, 700, 500, 1300] }, { n: 'stroke-end' }]);
    strokes(t, 'p2', [{ n: 'stroke-start', c: INK, w: 18, x: 500, y: 100 }, { n: 'stroke-add', p: [500, 900] }, { n: 'stroke-end' }]);
    t.run(7000);
    expect(got!.get('p1')).toMatchObject({ aspect: 0.75, bg: '#fff3c4', strokes: [{ p: [500, 100, 500, 700, 500, 1300] }] });
    expect(got!.get('p2')).toMatchObject({ aspect: 1, bg: DRAW_PAD_PAPER });
  });

  it('puts the picture so far back on a pad after a reconnect', () => {
    const t = room(2);
    const phase = drawingPhase(t.ctx, { durationMs: 30_000, screen: (_p, timer) => drawScreen({ prompt: 'x', timer }), onEnd: () => {} });
    phase.start();
    strokes(t, 'p1', [{ n: 'stroke-start', c: INK, w: 8, x: 10, y: 10 }, { n: 'stroke-add', p: [20, 20] }, { n: 'stroke-end' }]);
    t.link.disconnect('p1');
    t.link.reconnect('p1');
    const patch = t.link.patchesTo('p1').find((p) => p.partId === PAD_ID);
    expect(patch?.patch).toMatchObject({ value: { strokes: [{ c: INK, w: 8, p: [10, 10, 20, 20] }] } });
    // Nothing drawn yet: nothing to put back.
    t.link.disconnect('p2');
    t.link.reconnect('p2');
    expect(t.link.patchesTo('p2').some((p) => p.partId === PAD_ID)).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('guess hints', () => {
  it('change by patch, so a guess sent before the hint moved still arrives', () => {
    const t = room(2);
    const guesses: string[] = [];
    t.ctx.input.on(TEXT_ID, 'text', (_player, e) => guesses.push(e.text));
    t.ctx.controller.set('p1', guessScreen({ hint: hintText('cat', []) }));
    const rev = t.link.revOf('p1');
    t.ctx.controller.patch('p1', TEXT_ID, guessPatch({ hint: hintText('cat', [1]) }));
    t.ctx.controller.patch('p1', TEXT_ID, guessPatch({ hint: hintText('cat', [1]), note: 'Close!' }));
    expect(t.link.revOf('p1')).toBe(rev);
    expect(t.link.patchesTo('p1').map((p) => p.patch)).toEqual([{ placeholder: '_\u00a0a\u00a0_' }, { placeholder: 'Close!' }]);
    // A guess typed against the screen as first sent.
    t.link.event('p1', TEXT_ID, { n: 'text', text: 'cot' }, rev);
    expect(guesses).toEqual(['cot']);
  });
});

// ---------------------------------------------------------------------------

const text = (s: string, author: string | null = null) => ({ kind: 'text' as const, author, text: s });
const drawn = (author: string | null, d = pic()) => ({ kind: 'drawing' as const, author, drawing: d });

describe('the album', () => {
  const chains: Chain[] = [
    { id: 'p1', owner: 'p1', entries: [text('a rocket', 'p1'), drawn('p2'), text('a carrot', 'p3'), drawn('p1')] },
    { id: 'p2', owner: 'p2', entries: [text('a cat'), drawn('p2'), drawn('p3')] },
  ];

  it('times each chain', () => {
    expect(chainTimeline(chains[0]!, { style: 'reveal' })).toEqual({
      at: [0, REVEAL_TEXT_MS, REVEAL_TEXT_MS + REVEAL_DRAWING_MS, REVEAL_TEXT_MS * 2 + REVEAL_DRAWING_MS],
      endsAt: REVEAL_TEXT_MS * 2 + REVEAL_DRAWING_MS * 2,
    });
    expect(chainTimeline(chains[1]!, { style: 'flipbook' })).toEqual({ at: [0, FLIP_TEXT_MS, FLIP_TEXT_MS + FLIP_MS], endsAt: FLIP_TEXT_MS + FLIP_MS * 2 });
    expect(chainTimeline(chains[1]!, { style: 'flipbook', entryMs: 500 }).endsAt).toBe(1500);
    expect(chainTimeline(chains[1]!, { style: 'reveal', entryMs: (e, i) => (e.kind === 'text' ? 100 : i * 1000) })).toEqual({ at: [0, 100, 1100], endsAt: 3100 });
    expect(chainTimeline({ id: 'x', owner: null, entries: [] }, { style: 'reveal' })).toEqual({ at: [], endsAt: 0 });
  });

  it('plays chain by chain, entry by entry, then holds and moves on', () => {
    const t = room(3);
    const events: string[] = [];
    const album = new Album(t.ctx, chains, {
      style: 'flipbook',
      onChainStart: (c) => events.push(`start ${c}`),
      onEntry: (c, e) => events.push(`entry ${c}.${e}`),
      onChainShown: (c) => events.push(`shown ${c}`),
      onDone: () => events.push('done'),
    });
    expect(album.state()).toEqual({ phase: 'idle', chain: -1, shown: 0 });
    album.play();
    expect(events).toEqual(['start 0', 'entry 0.0']);
    expect(album.state()).toEqual({ phase: 'playing', chain: 0, shown: 1 });
    t.run(FLIP_TEXT_MS + 20);
    expect(album.state().shown).toBe(2);
    t.session.setPaused(true);
    t.run(30_000);
    expect(album.state().shown).toBe(2);
    t.session.setPaused(false);
    t.run(FLIP_MS + FLIP_TEXT_MS + FLIP_MS);
    expect(album.state()).toEqual({ phase: 'holding', chain: 0, shown: 4 });
    t.run(HOLD_MS);
    expect(album.state()).toMatchObject({ phase: 'playing', chain: 1 });
    t.run(20_000);
    expect(album.state()).toEqual({ phase: 'done', chain: -1, shown: 0 });
    expect(events).toEqual(['start 0', 'entry 0.0', 'entry 0.1', 'entry 0.2', 'entry 0.3', 'shown 0', 'start 1', 'entry 1.0', 'entry 1.1', 'entry 1.2', 'shown 1', 'done']);
    expect(t.sfx.filter((s) => s === 'whoosh')).toHaveLength(7);
  });

  it('waits for next() when told to, and next() skips ahead', () => {
    const t = room(3);
    const shown: number[] = [];
    let done = false;
    const album = new Album(t.ctx, chains, { style: 'reveal', holdMs: null, onChainShown: (c) => shown.push(c), onDone: () => (done = true) });
    album.play();
    album.next(); // the rest of chain 0 at once
    expect(album.state()).toEqual({ phase: 'holding', chain: 0, shown: 4 });
    expect(shown).toEqual([0]);
    t.run(60_000);
    expect(album.state().phase).toBe('holding');
    album.next();
    expect(album.state()).toMatchObject({ phase: 'playing', chain: 1, shown: 1 });
    t.run(60_000);
    expect(shown).toEqual([0, 1]);
    album.next();
    expect(done).toBe(true);
    album.next(); // nothing left: no harm
    expect(album.state().phase).toBe('done');
  });

  it('does not skip a chain when a callback moves it on', () => {
    const t = room(3);
    const starts: number[] = [];
    const album: Album = new Album(t.ctx, [...chains, chains[0]!], {
      style: 'reveal',
      holdMs: 1000,
      onChainStart: (c) => starts.push(c),
      onChainShown: () => album.next(),
    });
    album.play();
    t.run(60_000);
    expect(starts).toEqual([0, 1, 2]);
    expect(album.state().phase).toBe('done');
  });

  it('resumes from a chain, shows an overview, and keeps marks', () => {
    const t = room(3);
    const album = new Album(t.ctx, chains, { style: 'reveal' });
    album.play(1);
    expect(album.state()).toMatchObject({ phase: 'playing', chain: 1 });
    album.mark(1, 2, ['p1', 'p2', 'p1']);
    album.mark(0, null, ['p3']);
    expect(album.marks(1, 2)).toEqual(['p1', 'p2']);
    expect(album.marks(0, null)).toEqual(['p3']);
    expect(album.marks(0, 1)).toEqual([]);
    album.mark(1, 2, []);
    expect(album.marks(1, 2)).toEqual([]);
    album.overview();
    expect(album.state()).toEqual({ phase: 'overview', chain: -1, shown: 0 });
    t.run(10_000);
    expect(album.state().phase).toBe('overview');
    album.play(5);
    expect(album.state().phase).toBe('done');
  });

  it('draws every phase in both styles without fault, with authors and their likes', () => {
    const t = room(3);
    for (const style of ['reveal', 'flipbook'] as const) {
      const album = new Album(t.ctx, chains, { style });
      album.mark(0, 1, ['p1']);
      album.mark(1, null, ['p1', 'p3']);
      const rec = recorder();
      album.render(rec.g);
      expect(rec.log).toHaveLength(0); // idle
      album.play();
      for (let i = 0; i < 12; i++) {
        t.run(700);
        album.render(rec.g);
        album.render(recorder().g, { x: 0, y: 0, w: 400, h: 300 });
      }
      album.overview();
      t.run(1000);
      const board = recorder();
      album.render(board.g);
      expect(board.texts()).toEqual(expect.arrayContaining(['a rocket', 'a cat', '2']));
      // The players' own inks are drawn as they are.
      expect(rec.styles()).toContain(INK);
      album.destroy();
    }
  });

  it('puts the author and the likes under the sheet, never over it, in any cell', () => {
    const t = room(12);
    const tags: { x: number; y: number; scale: number }[] = [];
    t.ctx.hud.nameTag = (_g, _p, x, y, o) => void tags.push({ x, y, scale: o?.scale ?? 1 });
    const author = t.ctx.player('p12')!;
    // Cells as the replay grid and the album make them, from 1 to 12 players, and odd shapes.
    const cells = [
      { x: 96, y: 170, w: 1700, h: 820 },
      { x: 110, y: 184, w: 832, h: 792 },
      { x: 110, y: 184, w: 548, h: 400 },
      { x: 110, y: 184, w: 402, h: 380 },
      { x: 110, y: 184, w: 260, h: 260 },
      { x: 110, y: 184, w: 323, h: 281 },
      { x: 0, y: 0, w: 600, h: 180 },
      { x: 0, y: 0, w: 160, h: 520 },
    ];
    for (const cell of cells) {
      for (const entry of [drawn('p12'), text('a dragon eating pizza', 'p12')]) {
        t.stage.onBegin?.();
        tags.length = 0;
        const rec = recorder();
        const sheet = drawEntry(t.ctx, rec.g, entry, cell, { author, marks: ['p1', 'p2', 'p3'] });
        const bottom = sheet.y + sheet.h;
        const avatar = t.drawn().at(-1)!;
        // The avatar's box (hat included) starts under the sheet; its feet (0.34 below its middle) stay in the cell.
        expect(avatar.y - avatar.size * 0.58).toBeGreaterThanOrEqual(bottom);
        expect(avatar.y + avatar.size * 0.36).toBeLessThanOrEqual(cell.y + cell.h + 1);
        expect(avatar.x - avatar.size * 0.34).toBeGreaterThanOrEqual(cell.x - 1);
        const tag = tags.at(-1)!;
        expect(tag.y - 21 * tag.scale).toBeGreaterThan(bottom);
        expect(tag.y + 21 * tag.scale).toBeLessThanOrEqual(cell.y + cell.h + 1);
        expect(tag.scale).toBeGreaterThanOrEqual(0.72);
        // The heart and its count are under the sheet too.
        const boxes = rec.log.filter((e) => e.op === 'roundRect').map((e) => e.args[1] as number);
        expect(boxes.some((y) => y >= bottom)).toBe(true);
        // Everything else drawn as a box is the sheet itself (its shadow, paper and edge).
        for (const y of boxes) expect(y <= sheet.y + 25 || y >= bottom).toBe(true);
      }
    }
  });

  it('keeps sheets in a grid the same size whether or not their author is still known', () => {
    const t = room(3);
    const cell = { x: 110, y: 184, w: 260, h: 260 };
    const known = drawEntry(t.ctx, recorder().g, drawn('p2'), cell, { author: t.ctx.player('p2')! });
    const before = t.drawn().length;
    // As the album does it: the band kept for any entry with an author.
    const unknown = drawEntry(t.ctx, recorder().g, drawn('p9'), cell, { author: null, row: true });
    expect(unknown).toEqual(known);
    expect(t.drawn().length).toBe(before); // no avatar for nobody
    // Not told the author: looked up in the room, and no empty band for one who is not there.
    expect(drawEntry(t.ctx, recorder().g, drawn('p2'), cell)).toEqual(known);
    expect(t.drawn().length).toBe(before + 1);
    expect(drawEntry(t.ctx, recorder().g, drawn('p9'), cell).h).toBeGreaterThan(known.h);
    // A dealt prompt has no author and takes the whole cell; `row` says otherwise.
    const wide = { ...cell, w: 600 };
    const prompt = drawEntry(t.ctx, recorder().g, text('a dragon'), wide);
    const kept = drawEntry(t.ctx, recorder().g, text('a dragon'), wide, { row: true });
    expect(kept.h).toBeLessThan(prompt.h);
  });

  it('keeps the author row readable and inside its cell, however narrow', () => {
    const t = longNames();
    const tags = watchTags(t);
    const author = t.ctx.player('p2')!; // MMMMMMMMMMMM
    for (const w of [600, 260, 160]) {
      const cell = { x: 1000, y: 300, w, h: 300 };
      tags.length = 0;
      const rec = recorder();
      drawEntry(t.ctx, rec.g, drawn('p2'), cell, { author, marks: Array.from({ length: 11 }, (_, i) => `p${i + 1}`) });
      expect(tags).toHaveLength(1);
      const tag = tags[0]!;
      expect(tag.scale).toBeGreaterThanOrEqual(0.72);
      expect(tag.x - tagW(tag) / 2).toBeGreaterThanOrEqual(cell.x - 1);
      expect(tag.x + tagW(tag) / 2).toBeLessThanOrEqual(cell.x + cell.w + 1);
      if (w === 160) expect(tag.name.endsWith('…')).toBe(true);
      // The likes' count is 28 px or more.
      const at = rec.log.findIndex((e) => e.op === 'fillText' && e.args[0] === '11');
      const font = rec.log.slice(0, at).reverse().find((e) => e.op === '=font')!.args[0] as string;
      expect(Number(/(\d+)px/.exec(font)![1])).toBeGreaterThanOrEqual(28);
    }
  });

  it('shows players who left, through a lookup that still knows them', () => {
    const t = room(3);
    const p2 = t.ctx.player('p2')!;
    t.link.remove('p2');
    const rec = recorder();
    t.stage.onBegin = null;
    drawEntry(t.ctx, rec.g, drawn('p2'), { x: 0, y: 0, w: 500, h: 500 }, { author: p2 });
    expect(t.drawn().at(-1)?.options.expression).toBe('asleep');
    const album = new Album(t.ctx, [chains[1]!], { style: 'reveal', player: (id) => (id === 'p2' ? p2 : t.ctx.player(id)) });
    album.play();
    album.next();
    const before = t.drawn().length;
    album.render(recorder().g);
    expect(t.drawn().length - before).toBe(2); // p2 and p3; the dealt prompt has no author
  });
});

// ---------------------------------------------------------------------------

describe('sheets and cards', () => {
  it('fits the sheet to the drawing and keeps the art', () => {
    const rec = recorder();
    const wide: Drawing = { ...pic(), aspect: 2, bg: '#fdf6e3' };
    const sheet = drawSheet(rec.g, TEST_THEME, wide, { x: 0, y: 0, w: 1000, h: 1000 });
    expect(sheet).toEqual({ x: 0, y: 250, w: 1000, h: 500 });
    expect(rec.styles()).toContain('#fdf6e3');
    expect(rec.styles()).toContain(INK);
    const bad = recorder();
    drawSheet(bad.g, TEST_THEME, { ...pic(), bg: 'url(evil)' }, { x: 0, y: 0, w: 300, h: 300 }, { progress: 0.5, tip: true, tilt: 0.1, scale: 0.8 });
    expect(bad.styles()).toContain(DRAW_PAD_PAPER);
    expect(bad.styles()).not.toContain('url(evil)');
    const empty = recorder();
    expect(drawSheet(empty.g, TEST_THEME, null, { x: 0, y: 0, w: 400, h: 200 })).toEqual({ x: 100, y: 0, w: 200, h: 200 });
    // A dot is drawn as a dot.
    const dot = recorder();
    drawSheet(dot.g, TEST_THEME, { ...pic(0), strokes: [{ c: INK, w: 20, p: [500, 500] }] }, { x: 0, y: 0, w: 100, h: 100 });
    expect(dot.log.some((e) => e.op === 'arc')).toBe(true);
  });

  it('wraps and shrinks text to fit, and cuts it short when it cannot', () => {
    const rec = recorder();
    const r = drawTextCard(rec.g, TEST_THEME, 'a dragon eating pizza', { x: 0, y: 0, w: 600, h: 300 });
    expect(r).toEqual({ x: 0, y: 0, w: 600, h: 300 });
    expect(rec.texts().join(' ')).toBe('a dragon eating pizza');
    const tight = recorder();
    drawTextCard(tight.g, TEST_THEME, 'a very long description that goes on and on about the picture', { x: 0, y: 0, w: 200, h: 80 });
    const lines = tight.texts() as string[];
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.at(-1)!.endsWith('…')).toBe(true);
  });

  it('never goes under 28 px or splits a word: what does not fit is cut short', () => {
    // Text half as wide as the font is tall, per letter.
    const texts: { text: string; font: string }[] = [];
    const state: Record<string | symbol, unknown> = {};
    const g = new Proxy(state, {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'measureText') return (text: string) => ({ width: String(text).length * 0.5 * Number(/(\d+)px/.exec(String(target.font))?.[1] ?? 10) });
        if (key === 'fillText') return (text: string) => texts.push({ text, font: String(target.font) });
        return () => {};
      },
      set(target, key, value) {
        target[key] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const size = (t: { font: string }): number => Number(/(\d+)px/.exec(t.font)![1]);
    // 120 wide, inner 96: "penguin" is 7 letters, so it would need 26px; at 28 the word is cut short.
    drawTextCard(g, TEST_THEME, 'penguin', { x: 0, y: 0, w: 120, h: 120 }, { maxFont: 40, minFont: 20 });
    expect(texts.map((t) => t.text)).toEqual(['pengu…']);
    expect(size(texts[0]!)).toBe(28);
    // Lines break between words; only a word too long for any line is cut, never carried on.
    texts.length = 0;
    drawTextCard(g, TEST_THEME, 'a Supercalifragilisticexpialidocious hat', { x: 0, y: 0, w: 300, h: 300 }, { maxFont: 40 });
    expect(texts.map((t) => t.text)).toEqual(['a', 'Supercalifragili…', 'hat']);
    expect(texts.every((t) => size(t) === 28)).toBe(true);
    // Too many lines: the last that fits ends on an ellipsis, cut at a word.
    texts.length = 0;
    drawTextCard(g, TEST_THEME, 'two cats arguing about pizza on a roof in the rain', { x: 0, y: 0, w: 200, h: 100 });
    expect(texts.every((t) => size(t) >= 28)).toBe(true);
    expect(texts.at(-1)!.text.endsWith('…')).toBe(true);
    for (const t of texts.slice(0, -1)) for (const w of t.text.split(' ')) expect('two cats arguing about pizza on a roof in the rain'.split(' ')).toContain(w);
  });
});

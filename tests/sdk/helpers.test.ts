import { describe, expect, it } from 'vitest';

import { CheckpointStore, availability, createRegistry, defineGame, manifestProblems, resolveOptions, stepperRange } from '../../client/src/sdk/game.ts';
import {
  STAGE_HEIGHT,
  STAGE_WIDTH,
  angleDelta,
  approach,
  approachAngle,
  boundsOf,
  circleCircleHit,
  circleRectHit,
  circleSegmentHit,
  clampLength,
  createRandom,
  damp,
  distanceToSegment,
  ease,
  fitStage,
  frameCamera,
  normalize,
  reflect,
  remap,
  rotate,
  safeArea,
  separateCircles,
  splitViewports,
  stageToWorld,
  visibleWorld,
  withCamera,
  worldToStage,
  wrapAngle,
} from '../../client/src/sdk/helpers.ts';
import type { Camera, CameraSurface, Rect } from '../../client/src/sdk/helpers.ts';
import { ControllerDeck, FixedLoop, GameClock, InputStore, cleanEvent } from '../../client/src/sdk/runtime.ts';
import type { GameDefinition, GameManifest, StepperOption } from '../../client/src/sdk/types.ts';
import { applyPartPatch } from '../../shared/controller.ts';
import type { ButtonPart, DrawPadPart, TextInputPart, TimerBarPart } from '../../shared/controller.ts';
import { MAX_DRAWING_STROKES } from '../../shared/limits.ts';
import type { HostToPhone, RelayTarget } from '../../shared/protocol.ts';
import { CODE, FakeFrames, GAMEPAD, MANIFEST, MemoryStorage } from './fakes.ts';

describe('stage fitting', () => {
  it('letterboxes a wider or taller container and keeps the stage centred', () => {
    expect(fitStage(1920, 1080)).toEqual({ scale: 1, x: 0, y: 0, width: 1920, height: 1080 });
    expect(fitStage(3840, 1080)).toEqual({ scale: 1, x: 960, y: 0, width: 1920, height: 1080 });
    const tall = fitStage(960, 1080);
    expect(tall.scale).toBe(0.5);
    expect(tall).toMatchObject({ x: 0, y: 270, width: 960, height: 540 });
    expect(fitStage(0, 0).scale).toBe(0);
  });

  it('has a 5% safe margin', () => {
    expect(safeArea()).toEqual({ x: 96, y: 54, w: 1728, h: 972 });
  });
});

describe('numbers and vectors', () => {
  it('wraps and compares angles the short way round', () => {
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(-Math.PI);
    expect(angleDelta(-3, 3)).toBeCloseTo(6 - Math.PI * 2);
    expect(approachAngle(3, -3, 0.1)).toBeCloseTo(3.1);
    expect(approachAngle(0, 0.05, 0.1)).toBe(0.05);
  });

  it('approaches, remaps and damps', () => {
    expect(approach(0, 10, 3)).toBe(3);
    expect(approach(9, 10, 3)).toBe(10);
    expect(approach(5, 0, 10)).toBe(0);
    expect(remap(5, 0, 10, 100, 200)).toBe(150);
    expect(remap(50, 0, 10, 100, 200)).toBe(200);
    // Two half steps land where one whole step does.
    expect(damp(damp(0, 10, 4, 0.05), 10, 4, 0.05)).toBeCloseTo(damp(0, 10, 4, 0.1));
  });

  it('does the usual vector things', () => {
    expect(normalize({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(normalize({ x: 3, y: 4 })).toEqual({ x: 0.6, y: 0.8 });
    expect(clampLength({ x: 3, y: 4 }, 1)).toEqual({ x: 0.6, y: 0.8 });
    const r = rotate({ x: 1, y: 0 }, Math.PI / 2);
    expect(r.x).toBeCloseTo(0);
    expect(r.y).toBeCloseTo(1); // clockwise on a y-down screen
  });

  it('bounces off a wall but not when already leaving', () => {
    expect(reflect({ x: 1, y: 2 }, { x: 0, y: -1 })).toEqual({ x: 1, y: -2 });
    expect(reflect({ x: 1, y: 2 }, { x: 0, y: -1 }, 0.5)).toEqual({ x: 1, y: -1 });
    expect(reflect({ x: 1, y: -2 }, { x: 0, y: -1 })).toEqual({ x: 1, y: -2 });
  });
});

describe('collision', () => {
  it('separates overlapping circles', () => {
    expect(circleCircleHit({ x: 0, y: 0, r: 5 }, { x: 20, y: 0, r: 5 })).toBeNull();
    expect(circleCircleHit({ x: 0, y: 0, r: 5 }, { x: 8, y: 0, r: 5 })).toEqual({ nx: -1, ny: 0, depth: 2 });
    const a = { x: 0, y: 0, r: 5 };
    const b = { x: 8, y: 0, r: 5 };
    separateCircles(a, b);
    expect(b.x - a.x).toBeCloseTo(10);
    const wall = { x: 8, y: 0, r: 5 };
    const mover = { x: 0, y: 0, r: 5 };
    separateCircles(mover, wall, 1);
    expect(wall.x).toBe(8);
    expect(mover.x).toBeCloseTo(-2);
    expect(circleCircleHit({ x: 1, y: 1, r: 2 }, { x: 1, y: 1, r: 3 })).toMatchObject({ depth: 5 });
  });

  it('pushes a circle out of a rectangle by the nearest way', () => {
    const box: Rect = { x: 0, y: 0, w: 100, h: 50 };
    expect(circleRectHit({ x: 150, y: 25, r: 10 }, box)).toBeNull();
    expect(circleRectHit({ x: 105, y: 25, r: 10 }, box)).toEqual({ nx: 1, ny: 0, depth: 5 });
    expect(circleRectHit({ x: 50, y: -4, r: 10 }, box)).toEqual({ nx: 0, ny: -1, depth: 6 });
    // Centre inside: out through the top, which is nearest.
    expect(circleRectHit({ x: 50, y: 5, r: 10 }, box)).toEqual({ nx: 0, ny: -1, depth: 15 });
    const corner = circleRectHit({ x: 103, y: 54, r: 10 }, box)!;
    expect(corner.nx).toBeCloseTo(0.6);
    expect(corner.ny).toBeCloseTo(0.8);
    expect(corner.depth).toBeCloseTo(5);
  });

  it('measures against a segment', () => {
    expect(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distanceToSegment({ x: 14, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
    expect(circleSegmentHit({ x: 5, y: 3, r: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({ nx: 0, ny: 1, depth: 1 });
    expect(circleSegmentHit({ x: 5, y: 30, r: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeNull();
  });
});

describe('cameras', () => {
  const viewport: Rect = { x: 960, y: 0, w: 960, h: 540 };
  const camera: Camera = { x: 100, y: 200, zoom: 2, rotation: 0.3 };

  it('maps world to stage and back', () => {
    expect(worldToStage({ x: 100, y: 200, zoom: 2 }, viewport, { x: 110, y: 200 })).toEqual({ x: 1460, y: 270 });
    const back = stageToWorld(camera, viewport, worldToStage(camera, viewport, { x: 37, y: -12 }));
    expect(back.x).toBeCloseTo(37);
    expect(back.y).toBeCloseTo(-12);
  });

  it('draws through a clipped, transformed view and always restores', () => {
    const calls: string[] = [];
    const g: CameraSurface = {
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      beginPath: () => calls.push('beginPath'),
      rect: (x, y, w, h) => calls.push(`rect ${x} ${y} ${w} ${h}`),
      clip: () => calls.push('clip'),
      translate: (x, y) => calls.push(`translate ${x} ${y}`),
      scale: (x, y) => calls.push(`scale ${x} ${y}`),
      rotate: (a) => calls.push(`rotate ${a}`),
    };
    expect(() =>
      withCamera(g, { x: 100, y: 200, zoom: 2 }, viewport, () => {
        calls.push('draw');
        throw new Error('oops');
      }),
    ).toThrow('oops');
    expect(calls).toEqual(['save', 'beginPath', 'rect 960 0 960 540', 'clip', 'translate 1440 270', 'scale 2 2', 'translate -100 -200', 'draw', 'restore']);
  });

  it('frames a world rectangle and reports what is visible', () => {
    const cam = frameCamera({ x: 0, y: 0, w: 4000, h: 1000 }, { x: 0, y: 0, w: STAGE_WIDTH, h: STAGE_HEIGHT }, 60);
    expect(cam).toEqual({ x: 2000, y: 500, zoom: 0.45 });
    expect(visibleWorld({ x: 0, y: 0, zoom: 2 }, { x: 0, y: 0, w: 200, h: 100 })).toEqual({ x: -50, y: -25, w: 100, h: 50 });
    expect(boundsOf([{ x: 1, y: 5 }, { x: -3, y: 2 }], 1)).toEqual({ x: -4, y: 1, w: 6, h: 5 });
  });

  it('splits the screen', () => {
    const area: Rect = { x: 0, y: 0, w: 1920, h: 1080 };
    expect(splitViewports(1, area, 0)).toEqual({ views: [area], spare: null });
    expect(splitViewports(2, area, 0).views).toEqual([
      { x: 0, y: 0, w: 960, h: 1080 },
      { x: 960, y: 0, w: 960, h: 1080 },
    ]);
    const three = splitViewports(3, area, 20);
    expect(three.views).toHaveLength(3);
    expect(three.views[0]).toEqual({ x: 0, y: 0, w: 950, h: 530 });
    expect(three.spare).toEqual({ x: 970, y: 550, w: 950, h: 530 }); // room for the minimap
    expect(splitViewports(4, area, 20).spare).toBeNull();
    expect(splitViewports(8, area).views).toHaveLength(8);
  });
});

describe('easing and random', () => {
  it('starts at 0 and ends at 1', () => {
    for (const fn of Object.values(ease)) {
      expect(fn(0)).toBeCloseTo(0);
      expect(fn(1)).toBeCloseTo(1);
    }
    expect(ease.outBack(0.7)).toBeGreaterThan(1);
  });

  it('gives the same sequence for the same seed', () => {
    const a = createRandom(42);
    const b = createRandom(42);
    const c = createRandom(43);
    const seq = (r: ReturnType<typeof createRandom>): number[] => Array.from({ length: 5 }, () => r.next());
    const first = seq(a);
    expect(seq(b)).toEqual(first);
    expect(seq(c)).not.toEqual(first);
    expect(first.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it('stays in range and shuffles without losing anything', () => {
    const r = createRandom(1);
    const ints = Array.from({ length: 500 }, () => r.int(2, 5));
    expect(new Set(ints)).toEqual(new Set([2, 3, 4, 5]));
    const items = [1, 2, 3, 4, 5, 6];
    const shuffled = r.shuffle(items);
    expect([...shuffled].sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5, 6]);
    expect(items).toContain(r.pick(items));
    const fork = r.fork();
    expect(fork.next()).not.toBe(r.next());
  });
});

describe('game clock', () => {
  it('runs a timer set inside a callback on the next advance, never in a spin', () => {
    const clock = new GameClock();
    let count = 0;
    const again = (): void => {
      count += 1;
      clock.after(0, again);
    };
    clock.after(0, again);
    clock.advance(10);
    expect(count).toBe(1);
    clock.advance(10);
    expect(count).toBe(2);
  });

  it('reports the due time inside the callback and repeats on schedule', () => {
    const clock = new GameClock();
    const at: number[] = [];
    clock.every(4, () => at.push(clock.now()));
    clock.advance(10);
    expect(at).toEqual([4, 8]);
    expect(clock.now()).toBe(10);
    clock.clear();
    clock.advance(10);
    expect(at).toHaveLength(2);
  });
});

describe('fixed loop', () => {
  it('can be stopped from inside a step', () => {
    const frames = new FakeFrames();
    let steps = 0;
    let draws = 0;
    const loop: FixedLoop = new FixedLoop(
      frames,
      () => {
        steps += 1;
        loop.stop();
      },
      () => {
        draws += 1;
      },
    );
    loop.start();
    frames.frame(0);
    frames.frame(100);
    expect(steps).toBe(1);
    expect(draws).toBe(1);
    expect(frames.waiting).toBe(false);
  });
});

describe('input store', () => {
  it('keeps the parts it is told to when zeroing', () => {
    const input = new InputStore();
    input.setAxis('p1', 'move', 1, 0);
    input.setAxis('p1', 'aim', 0, 1);
    input.setAxis('p10', 'move', 1, 1);
    input.press('p1', 'fire');
    input.zero('p1', new Set(['move']));
    expect(input.axis('p1', 'move')).toEqual({ x: 1, y: 0 });
    expect(input.axis('p1', 'aim')).toEqual({ x: 0, y: 0 });
    expect(input.held('p1', 'fire')).toBe(false);
    expect(input.axis('p10', 'move')).toEqual({ x: 1, y: 1 }); // a different player whose id starts the same
  });
});

describe('checking events', () => {
  const button: ButtonPart = { type: 'button', id: 'fire', label: 'Fire' };
  const pad: DrawPadPart = { type: 'draw', id: 'pad' };

  it('lets a disabled button finish a press but not start one', () => {
    expect(cleanEvent({ ...button, disabled: true }, { n: 'down' })).toBeNull();
    expect(cleanEvent({ ...button, disabled: true }, { n: 'up', ms: 5 })).toEqual({ n: 'up', ms: 5 });
    expect(cleanEvent(button, { n: 'up', ms: 'long' })).toEqual({ n: 'up', ms: 0 });
    expect(cleanEvent(button, null)).toBeNull();
  });

  it('only passes live choices and strokes when the part is live', () => {
    const choice = { type: 'choice', id: 'v', options: [{ id: 'a' }, { id: 'b' }], max: 2 } as const;
    expect(cleanEvent({ ...choice, options: [...choice.options] }, { n: 'pick', ids: ['a'] })).toBeNull();
    expect(cleanEvent({ ...choice, options: [...choice.options], live: true }, { n: 'pick', ids: ['a', 'a', 'b'] })).toEqual({ n: 'pick', ids: ['a', 'b'] });
    expect(cleanEvent({ ...choice, options: [...choice.options], locked: true }, { n: 'choose', ids: ['a'] })).toBeNull();
    expect(cleanEvent(pad, { n: 'stroke-end' })).toBeNull();
    expect(cleanEvent({ ...pad, live: true }, { n: 'stroke-add', p: [1, 2, 3, 4] })).toEqual({ n: 'stroke-add', p: [1, 2, 3, 4] });
    expect(cleanEvent({ ...pad, live: true }, { n: 'stroke-add', p: [1, 2, 3] })).toBeNull();
  });

  it('accepts a well-formed drawing and refuses an oversized or malformed one', () => {
    const drawing = { v: 1, aspect: 1, bg: '#fff', strokes: [{ c: '#000', w: 8, p: [0, 0, 10, 10] }], extra: 'dropped' };
    expect(cleanEvent(pad, { n: 'drawing', drawing })).toEqual({ n: 'drawing', drawing: { v: 1, aspect: 1, bg: '#fff', strokes: [{ c: '#000', w: 8, p: [0, 0, 10, 10] }] } });
    const many = { ...drawing, strokes: Array.from({ length: MAX_DRAWING_STROKES + 1 }, () => ({ c: '#000', w: 8, p: [0, 0] })) };
    expect(cleanEvent(pad, { n: 'drawing', drawing: many })).toBeNull();
    expect(cleanEvent(pad, { n: 'drawing', drawing: { ...drawing, strokes: [{ c: '#000', w: 8, p: [0, 'x'] }] } })).toBeNull();
    expect(cleanEvent({ ...pad, locked: true }, { n: 'drawing', drawing })).toBeNull();
  });

  it("passes a text field's drafts only when it asks for them: tidied, cut, maybe empty, and none once locked", () => {
    const text: TextInputPart = { type: 'text', id: 'words', maxLength: 5 };
    expect(cleanEvent(text, { n: 'draft', text: 'a cat' })).toBeNull();
    expect(cleanEvent({ ...text, draft: true }, { n: 'draft', text: '  a   cat on a mat ' })).toEqual({ n: 'draft', text: 'a cat' });
    expect(cleanEvent({ ...text, draft: true }, { n: 'draft', text: '   ' })).toEqual({ n: 'draft', text: '' });
    expect(cleanEvent({ ...text, draft: true }, { n: 'draft', text: 7 })).toBeNull();
    expect(cleanEvent({ ...text, draft: true, locked: true }, { n: 'draft', text: 'a cat' })).toBeNull();
    // A send is as before: never empty.
    expect(cleanEvent({ ...text, draft: true }, { n: 'text', text: '  ' })).toBeNull();
    expect(cleanEvent({ ...text, draft: true }, { n: 'text', text: 'a dog' })).toEqual({ n: 'text', text: 'a dog' });
  });
});

describe('controller deck', () => {
  function deck(strict = true) {
    const sent: { to: RelayTarget; d: HostToPhone }[] = [];
    const link = { up: true, now: 1000, send: (to: RelayTarget, d: HostToPhone) => (link.up ? (sent.push({ to, d }), true) : false), serverNow: () => link.now };
    return { deck: new ControllerDeck(link, 500, strict), sent, link };
  }

  it('numbers screens upwards from its starting point and shares a relay between players', () => {
    const { deck: d, sent } = deck();
    d.set(['a', 'b'], GAMEPAD);
    d.set(['a'], GAMEPAD);
    expect(sent.map(({ to, d: payload }) => [to, payload[0], payload[2]])).toEqual([
      [['a', 'b'], 's', 501],
      ['a', 's', 502],
    ]);
    expect(d.accepts('a', 501)).toBe(false);
    expect(d.accepts('a', 502)).toBe(true);
    expect(d.accepts('b', 501)).toBe(true);
    expect(d.accepts('c', 501)).toBe(false);
    // Players on different revisions cannot share a patch relay.
    d.patch(['a', 'b'], 'status', { title: 'Hi' });
    expect(sent.slice(2).map(({ to, d: payload }) => [to, payload[3]])).toEqual([
      ['a', 502],
      ['b', 501],
    ]);
  });

  it('does not accept events once the controller is removed', () => {
    const { deck: d } = deck();
    d.set(['a'], GAMEPAD);
    d.set(['a'], null);
    expect(d.screen('a')).toBeNull();
    expect(d.accepts('a', d.revOf('a'))).toBe(false);
  });

  it('copies the screen, so later edits by the game do not leak in', () => {
    const { deck: d } = deck();
    const screen = JSON.parse(JSON.stringify(GAMEPAD)) as typeof GAMEPAD;
    d.set(['a'], screen);
    (screen as { template: string }).template = 'changed';
    expect(d.screen('a')!.template).toBe('gamepad');
  });

  it('re-sends only to phones that missed something while the link was down', () => {
    const { deck: d, sent, link } = deck();
    d.setFrozen(false);
    d.set(['a', 'b'], GAMEPAD);
    link.up = false;
    d.patch(['a'], 'status', { title: 'Missed' });
    link.up = true;
    d.resendDirty();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.to).toBe('a');
    expect(sent[1]!.d).toMatchObject(['s', { status: { title: 'Missed' } }, 502]);
    d.resendDirty();
    expect(sent).toHaveLength(2);
  });

  it('logs instead of throwing when not strict', () => {
    const { deck: d } = deck(false);
    const warn = console.warn;
    const warnings: unknown[] = [];
    console.warn = (...args: unknown[]) => void warnings.push(args);
    try {
      d.patch(['a'], 'status', { title: 'x' });
    } finally {
      console.warn = warn;
    }
    expect(warnings).toHaveLength(1);
  });

  it('treats a new end time set while frozen as time left', () => {
    const { deck: d, sent, link } = deck();
    const timer: TimerBarPart = { type: 'timer', id: 't', endsAt: 6000, durationMs: 5000 };
    d.set(['a'], { template: 'message', status: { type: 'status', id: 's' }, timer });
    expect(sent[0]!.d).toMatchObject(['s', { timer: { pausedLeftMs: 5000 } }, 501]);
    d.patch(['a'], 't', { endsAt: 4000 });
    expect(sent[1]!.d).toEqual(['p', 't', { endsAt: 4000, pausedLeftMs: 3000 }, 501]);
    link.now = 9000;
    d.setFrozen(false);
    expect(sent[2]!.d).toEqual(['p', 't', { endsAt: 12000, pausedLeftMs: null }, 501]);
  });
});

describe('patches', () => {
  it('replaces props, removes them with null, and never touches type or id', () => {
    const part: ButtonPart = { type: 'button', id: 'fire', label: 'Fire', cooldownUntil: 99, pips: { filled: 1, total: 3 } };
    applyPartPatch(part, { label: 'Zap', cooldownUntil: null, type: 'tap', id: 'other' } as never);
    expect(part).toEqual({ type: 'button', id: 'fire', label: 'Zap', pips: { filled: 1, total: 3 } });
  });
});

describe('manifest, options and registry', () => {
  const mafia: StepperOption = { type: 'stepper', id: 'mafia', label: 'Mafia', min: 1, max: (n) => Math.max(1, Math.ceil(n / 2) - 1), default: (n) => (n <= 6 ? 1 : n <= 9 ? 2 : 3) };
  const manifest: GameManifest = {
    ...MANIFEST,
    id: 'mafia',
    options: [mafia, { type: 'toggle', id: 'doctor', label: 'Doctor', default: false }, { type: 'choice', id: 'pace', label: 'Pace', choices: [{ id: 'slow', label: 'Slow' }, { id: 'fast', label: 'Fast' }], default: 'slow' }],
  };

  it('finds the problems in a manifest', () => {
    expect(manifestProblems(manifest)).toEqual([]);
    const bad: GameManifest = { ...MANIFEST, id: 'Bad Id', minPlayers: 5, maxPlayers: 99, howTo: ['a', 'b', 'c', 'd'], parts: ['wheel' as never], options: [mafia, mafia] };
    expect(manifestProblems(bad)).toHaveLength(5);
    expect(() => defineGame({ manifest: bad, create: () => ({ destroy() {} }) })).toThrow(/Bad Id/);
  });

  it('gives defaults that depend on the player count and clamps what the host chose', () => {
    expect(resolveOptions(manifest, 5)).toEqual({ mafia: 1, doctor: false, pace: 'slow' });
    expect(resolveOptions(manifest, 12)).toEqual({ mafia: 3, doctor: false, pace: 'slow' });
    expect(stepperRange(mafia, 12)).toEqual({ min: 1, max: 5, step: 1, value: 3 });
    expect(resolveOptions(manifest, 8, { mafia: 9, doctor: true, pace: 'warp', bogus: 1 })).toEqual({ mafia: 3, doctor: true, pace: 'slow' });
    expect(resolveOptions(manifest, 8, { mafia: 2.4 })).toMatchObject({ mafia: 2 });
  });

  it('says whether a game fits the room', () => {
    expect(availability(MANIFEST, 1)).toEqual({ ok: false, reason: 'too-few', needed: 2 });
    expect(availability(MANIFEST, 12)).toEqual({ ok: true });
    expect(availability({ ...MANIFEST, maxPlayers: 8 }, 9)).toEqual({ ok: false, reason: 'too-many', needed: 8 });
  });

  it('lists entries in order and loads game code once, on demand', async () => {
    const definition: GameDefinition = { manifest: MANIFEST, create: () => ({ destroy() {} }) };
    let loads = 0;
    const registry = createRegistry([
      { manifest, load: () => Promise.resolve({ default: definition }) }, // the wrong module
      { manifest: MANIFEST, load: () => ((loads += 1), Promise.resolve({ default: definition })) },
    ]);
    expect(registry.list().map((e) => e.manifest.id)).toEqual(['mafia', 'test-game']);
    expect(registry.get('nope')).toBeUndefined();
    expect(loads).toBe(0);
    expect(await registry.load('test-game')).toBe(definition);
    expect(await registry.load('test-game')).toBe(definition);
    expect(loads).toBe(1);
    await expect(registry.load('mafia')).rejects.toThrow(/loaded a module for "test-game"/);
    await expect(registry.load('nope')).rejects.toThrow(/No game/);
    expect(registry.availability('test-game', 0)).toMatchObject({ ok: false });
    expect(() => createRegistry([{ manifest: MANIFEST, load: () => Promise.reject(new Error('unused')) }, { manifest: MANIFEST, load: () => Promise.reject(new Error('unused')) }])).toThrow(/twice/);
  });

  it('retries a load that failed', async () => {
    const definition: GameDefinition = { manifest: MANIFEST, create: () => ({ destroy() {} }) };
    let attempts = 0;
    const registry = createRegistry([{ manifest: MANIFEST, load: () => ((attempts += 1), attempts === 1 ? Promise.reject(new Error('offline')) : Promise.resolve({ default: definition })) }]);
    await expect(registry.load('test-game')).rejects.toThrow('offline');
    expect(await registry.load('test-game')).toBe(definition);
  });
});

describe('checkpoint store', () => {
  it('survives rubbish in storage', () => {
    const storage = new MemoryStorage();
    const store = new CheckpointStore(storage);
    storage.setItem('pocketpad:checkpoint', '{not json');
    expect(store.load(CODE)).toBeNull();
    storage.setItem('pocketpad:checkpoint', JSON.stringify({ v: 2, code: CODE }));
    expect(store.load(CODE)).toBeNull();
    expect(storage.items.size).toBe(0);
  });

  it('keeps working in memory when storage is full', () => {
    const full = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => undefined };
    const store = new CheckpointStore(full);
    expect(store.save({ v: 1, code: CODE, gameId: 'g', options: {}, players: ['a'], state: { round: 3 }, savedAt: 1 })).toBe(false);
    expect(store.load(CODE)?.state).toEqual({ round: 3 });
  });
});

// The platform kit's cameras, split views, drawing, phone pad and teams, headless.

import { describe, expect, it } from 'vitest';

import {
  AVATAR_MIN_PX,
  BODY_SIZE,
  FULL_VIEW,
  PLAY_AREA,
  TAG_MIN_SCALE,
  TILE,
  addBody,
  addLink,
  addZone,
  cameraBounds,
  createCamera,
  createWorld,
  drawMarker,
  drawScene,
  flipGravity,
  formTeams,
  holdInView,
  inView,
  isBehind,
  makeTileset,
  parseLevel,
  playArea,
  readPad,
  requestJump,
  shakeCamera,
  snapCamera,
  splitViews,
  stepWorld,
  updateCamera,
  viewOf,
} from '../../client/src/games/_platform-kit/index.ts';
import type { Body, KitArt, MarkerKind, World } from '../../client/src/games/_platform-kit/index.ts';
import { SAMPLE_LEVEL, SAMPLE_TILES } from '../../client/src/games/_platform-kit/levels/sample.ts';
import { STEP_MS, createRandom } from '../../client/src/sdk/helpers.ts';
import type { Rect } from '../../client/src/sdk/helpers.ts';
import type { GameInput, Player } from '../../client/src/sdk/types.ts';
import { THEME_TOKENS, THEME_TOKEN_NAMES } from '../../shared/theme.ts';
import type { ThemeTokens } from '../../shared/theme.ts';

const T = TILE;

function worldOf(grid: string[]): World {
  return createWorld(parseLevel({ grid }, makeTileset()));
}

function runner(cols: number, rows = 9): string[] {
  const out: string[] = [];
  for (let r = 0; r < rows; r += 1) out.push(r === rows - 1 ? '#'.repeat(cols) : '.'.repeat(cols));
  return out;
}

function step(world: World, ms: number, each?: () => void): void {
  for (let i = 0; i < Math.round(ms / STEP_MS); i += 1) {
    each?.();
    stepWorld(world, STEP_MS);
  }
}

// ---------------------------------------------------------------------------
// Cameras
// ---------------------------------------------------------------------------

describe('platform kit cameras', () => {
  it('fits a whole level into its viewport', () => {
    const world = createWorld(parseLevel(SAMPLE_LEVEL, makeTileset(SAMPLE_TILES)));
    const cam = createCamera(world, { mode: 'fit', viewport: { x: 0, y: 0, w: 960, h: 540 } });
    expect(cam.zoom).toBeCloseTo(Math.min(960 / (30 * T), 540 / (15 * T)), 9);
    expect([cam.x, cam.y]).toEqual([15 * T, 7.5 * T]);
    const b = cameraBounds(cam);
    expect(b.x).toBeLessThanOrEqual(0);
    expect(b.x + b.w).toBeGreaterThanOrEqual(30 * T);
  });

  it('follows a group, zooming out as it spreads, inside the level', () => {
    const world = worldOf(runner(80, 30));
    const a = addBody(world, { id: 'a', x: 10 * T, y: 20 * T });
    const b = addBody(world, { id: 'b', x: 12 * T, y: 20 * T });
    const cam = createCamera(world, { mode: 'follow', minZoom: 0.4, maxZoom: 1 });
    snapCamera(cam, world, [a, b]);
    expect(cam.zoom).toBe(1);
    expect(cam.x).toBeCloseTo(960, 6); // clamped: the level's left edge stays at the view's edge
    b.x = 60 * T;
    for (let i = 0; i < 300; i += 1) updateCamera(cam, world, [a, b], STEP_MS);
    expect(cam.zoom).toBeLessThan(0.7);
    expect(cam.zoom).toBeGreaterThanOrEqual(0.4);
    expect(inView(cam, { x: a.x, y: a.y, w: 1, h: 1 })).toBe(true);
    expect(inView(cam, { x: b.x, y: b.y, w: 1, h: 1 })).toBe(true);
    // Wider than the level is tall: centred on it. Narrower than it is wide: inside it.
    const bounds = cameraBounds(cam);
    expect(bounds.h).toBeGreaterThan(30 * T);
    expect(cam.y).toBeCloseTo(15 * T, 6);
    expect(bounds.x).toBeGreaterThanOrEqual(-1e-6);
    expect(bounds.x + bounds.w).toBeLessThanOrEqual(80 * T + 1e-6);
  });

  it('scrolls a runner on, speeding up, and says who fell behind', () => {
    const world = worldOf(runner(400));
    const cam = createCamera(world, { mode: 'scroll', axis: 'x', speed: 300, accel: 60, maxSpeed: 420 });
    expect(cam.zoom).toBeCloseTo(1080 / (9 * T), 9);
    const start = cam.x;
    const slow = addBody(world, { id: 'slow', x: start, y: 7 * T });
    for (let i = 0; i < 180; i += 1) updateCamera(cam, world, [slow], STEP_MS);
    expect(cam.speed).toBeCloseTo(420, 6);
    expect(cam.x - start).toBeGreaterThan(300 * 3 * 0.99);
    expect(isBehind(cam, slow)).toBe(true);
    // A leader past 70% of the view pulls the camera on.
    const fast = addBody(world, { id: 'fast', x: cam.x + 900, y: 7 * T });
    updateCamera(cam, world, [slow, fast], STEP_MS);
    const b = cameraBounds(cam);
    expect((fast.x - b.x) / b.w).toBeCloseTo(0.7, 6);
  });

  it('scrolls a climber upwards and never back down', () => {
    const grid = Array.from({ length: 200 }, () => '#..........#');
    const world = worldOf(grid);
    const cam = createCamera(world, { mode: 'scroll', axis: 'y', dir: -1, speed: 120 });
    expect(cam.zoom).toBeCloseTo(1920 / (12 * T), 9);
    const y0 = cam.y;
    const b = addBody(world, { id: 'b', x: 6 * T, y: 199 * T });
    for (let i = 0; i < 60; i += 1) updateCamera(cam, world, [b], STEP_MS);
    expect(cam.y).toBeCloseTo(y0 - 120, 6);
    b.y = cam.y + 2000;
    expect(isBehind(cam, b)).toBe(true);
    const before = cam.y;
    updateCamera(cam, world, [b], STEP_MS);
    expect(cam.y).toBeLessThan(before);
  });

  it('lets the game drive a camera itself', () => {
    const world = worldOf(runner(100));
    const cam = createCamera(world, { mode: 'scroll', axis: 'x', speed: 0 });
    cam.x = 2000;
    updateCamera(cam, world, [], STEP_MS);
    expect(cam.x).toBe(2000);
    expect(viewOf(cam, 0.5).camera.x).toBe(2000);
  });

  it('pushes bodies along at the trailing edge, holds them at the leading edge, and finds the pinned', () => {
    const grid = runner(200);
    grid[7] = '.'.repeat(40) + '#' + '.'.repeat(159);
    const world = worldOf(grid);
    const cam = createCamera(world, { mode: 'scroll', axis: 'x', speed: 400 });
    const free = addBody(world, { id: 'free', x: 3 * T, y: 6.5 * T });
    const blocked = addBody(world, { id: 'blocked', x: 39 * T, y: 7.5 * T });
    const ahead = addBody(world, { id: 'ahead', x: 60 * T, y: 7.5 * T });
    cam.x = 41 * T + 960 / cam.zoom; // the left edge just past the block
    cam.px = cam.x;
    const pinned = holdInView(cam, world, [free, blocked, ahead], { push: true, hold: true });
    const b = cameraBounds(cam);
    expect(free.x - free.w / 2).toBeCloseTo(b.x, 6);
    expect(pinned).toEqual(['blocked']);
    expect(blocked.x + blocked.w / 2).toBeCloseTo(40 * T, 6);
    expect(ahead.x + ahead.w / 2).toBeLessThanOrEqual(b.x + b.w + 1e-6);
  });

  it('keeps its own margin at each edge, or one for both', () => {
    const world = worldOf(runner(200));
    const cam = createCamera(world, { mode: 'scroll', axis: 'x', speed: 400 });
    const b = cameraBounds(cam);
    const place = (): Body[] => [addBody(world, { id: `back${world.state.bodies.length}`, x: b.x + 10, y: 7.5 * T }), addBody(world, { id: `front${world.state.bodies.length}`, x: b.x + b.w - 10, y: 7.5 * T })];
    const [back1, front1] = place() as [Body, Body];
    holdInView(cam, world, [back1, front1], { push: true, hold: true, margin: 100 });
    expect(back1.x - back1.w / 2).toBeCloseTo(b.x + 100, 6);
    expect(front1.x + front1.w / 2).toBeCloseTo(b.x + b.w - 100, 6);
    const [back2, front2] = place() as [Body, Body];
    holdInView(cam, world, [back2, front2], { push: true, hold: true, margin: { back: 60, front: 300 } });
    expect(back2.x - back2.w / 2).toBeCloseTo(b.x + 60, 6);
    expect(front2.x + front2.w / 2).toBeCloseTo(b.x + b.w - 300, 6);
    const [back3, front3] = place() as [Body, Body];
    holdInView(cam, world, [back3, front3], { push: true, hold: true, margin: { front: 200 } });
    expect(back3.x - back3.w / 2).toBeCloseTo(b.x, 6);
    expect(front3.x + front3.w / 2).toBeCloseTo(b.x + b.w - 200, 6);
    // A climber scrolling up: back is the bottom edge, front the top.
    const tower = worldOf(Array.from({ length: 60 }, (_, r) => (r === 59 ? '#'.repeat(30) : '.'.repeat(30))));
    const up = createCamera(tower, { mode: 'scroll', axis: 'y', dir: -1, speed: 200 });
    const ub = cameraBounds(up);
    const low = addBody(tower, { id: 'low', x: 15 * T, y: ub.y + ub.h - 10, control: 'free', tune: { gravity: 0 } });
    const high = addBody(tower, { id: 'high', x: 15 * T, y: ub.y + 10, control: 'free', tune: { gravity: 0 } });
    holdInView(up, tower, [low, high], { push: true, hold: true, margin: { back: 50, front: 150 } });
    expect(low.y + low.h / 2).toBeCloseTo(ub.y + ub.h - 50, 6);
    expect(high.y - high.h / 2).toBeCloseTo(ub.y + 150, 6);
  });

  it('interpolates between updates and shakes without moving the world', () => {
    const world = worldOf(runner(100));
    const cam = createCamera(world, { mode: 'scroll', axis: 'x', speed: 600 });
    const x0 = cam.x;
    updateCamera(cam, world, [], STEP_MS);
    expect(viewOf(cam, 0).camera.x).toBeCloseTo(x0, 9);
    expect(viewOf(cam, 0.5).camera.x).toBeCloseTo(x0 + 5, 9);
    shakeCamera(cam, 20);
    updateCamera(cam, world, [], STEP_MS);
    expect(Math.abs(viewOf(cam).camera.x - cam.x)).toBeGreaterThan(0);
    for (let i = 0; i < 60; i += 1) updateCamera(cam, world, [], STEP_MS);
    expect(cam.shake).toBe(0);
    const other = { x: 960, y: 0, w: 960, h: 1080 };
    expect(viewOf(cam, 1, other).viewport).toEqual(other);
  });
});

// ---------------------------------------------------------------------------
// Split views
// ---------------------------------------------------------------------------

describe('platform kit split views', () => {
  const inside = (r: Rect, area: Rect): boolean => r.x >= area.x - 1e-6 && r.y >= area.y - 1e-6 && r.x + r.w <= area.x + area.w + 1e-6 && r.y + r.h <= area.y + area.h + 1e-6;
  const apart = (a: Rect, b: Rect): boolean => a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.y + a.h <= b.y + 1e-6 || b.y + b.h <= a.y + 1e-6;

  for (const count of [1, 2, 3, 4]) {
    for (const aspect of [0.5, 1, 16 / 9, 3]) {
      it(`gives ${count} views of a level ${aspect.toFixed(2)} wide, apart, inside the area, at its shape`, () => {
        const views = splitViews(count, aspect);
        expect(views).toHaveLength(count);
        for (const v of views) {
          expect(inside(v, PLAY_AREA)).toBe(true);
          expect(v.w / v.h).toBeCloseTo(aspect, 6);
        }
        for (let i = 0; i < count; i += 1) for (let j = i + 1; j < count; j += 1) expect(apart(views[i]!, views[j]!)).toBe(true);
      });
    }
  }

  it('keeps the play area clear of the score strip as it wraps', () => {
    const bottom = PLAY_AREA.y + PLAY_AREA.h;
    // One row: PLAY_AREA, up to 8 players with scores below 100.
    expect(playArea()).toEqual(PLAY_AREA);
    expect(playArea({ players: 8 })).toEqual(PLAY_AREA);
    expect(playArea({ rows: 1 })).toEqual(PLAY_AREA);
    // Three digits wrap 8 full-size cells (80 tall) to two rows: 54 + 80 + 12 + 80, then clearance.
    expect(playArea({ players: 8, digits: 3 })).toEqual({ x: 96, y: 242, w: 1728, h: bottom - 242 });
    // More than 8: small cells (68 tall). One row still clears PLAY_AREA's top.
    expect(playArea({ players: 10 })).toEqual(PLAY_AREA);
    // 12 players wrap to two rows, whatever the scores: 54 + 68 + 12 + 68, then clearance.
    for (const digits of [1, 2, 3]) expect(playArea({ players: 12, digits })).toEqual({ x: 96, y: 218, w: 1728, h: bottom - 218 });
    // Wide cells wrap sooner: 7 players with hearts in two rows of 80-tall cells.
    expect(playArea({ players: 7, cellWidth: 260 })).toEqual({ x: 96, y: 242, w: 1728, h: bottom - 242 });
    expect(playArea({ players: 12, cellWidth: 260 }).y).toBe(54 + 3 * 68 + 2 * 12 + 16);
    // No strip: the whole TV-safe area.
    expect(playArea({ rows: 0 })).toEqual({ x: 96, y: 54, w: 1728, h: bottom - 54 });
    expect(playArea({ players: 0 })).toEqual({ x: 96, y: 54, w: 1728, h: bottom - 54 });
    // Split views inside it stay clear of the strip.
    for (const v of splitViews(3, 16 / 9, playArea({ players: 12 }))) expect(v.y).toBeGreaterThanOrEqual(218);
  });

  it('never fits more score cells in a row than the TV does, under any theme', () => {
    // Cell widths measured on the host (runner.css) for values of 1, 2 and 3 characters.
    const measured: Record<string, { full: number[]; small: number[] }> = {
      cute: { full: [141.2, 164.6, 188.9], small: [116.6, 135.8, 155.6] },
      midnight: { full: [141, 164.4, 190.5], small: [115.8, 134.8, 156.3] },
      sketchbook: { full: [140.2, 166.4, 192.5], small: [115.4, 136.8, 158.3] },
      arcade: { full: [142.8, 169.5, 196.3], small: [117.9, 139.8, 161.7] },
    };
    const top = (rows: number, small: boolean): number => Math.max(PLAY_AREA.y, 54 + rows * (small ? 68 : 80) + (rows - 1) * 12 + 16);
    for (const [theme, widths] of Object.entries(measured)) {
      for (let players = 1; players <= 12; players += 1) {
        for (const digits of [1, 2, 3]) {
          const small = players > 8;
          const cell = (small ? widths.small : widths.full)[digits - 1]!;
          const rows = Math.ceil(players / Math.floor((1534 + 12) / (cell + 12)));
          expect(playArea({ players, digits }).y, `${theme}, ${players} players, ${digits} digits`).toBeGreaterThanOrEqual(top(rows, small));
        }
      }
    }
  });

  it('keeps the play area clear of the round clock in the top-right corner', () => {
    const bottom = PLAY_AREA.y + PLAY_AREA.h;
    const clock = { x: 1682, y: 44, w: 142, h: 154 };
    const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(overlaps(PLAY_AREA, clock)).toBe(true);
    // Under the clock, by default.
    expect(playArea({ clock: true })).toEqual({ x: 96, y: 210, w: 1728, h: bottom - 210 });
    expect(playArea({ rows: 0, clock: true })).toEqual({ x: 96, y: 210, w: 1728, h: bottom - 210 });
    // A strip of two rows already clears it.
    expect(playArea({ players: 12, clock: true })).toEqual(playArea({ players: 12 }));
    expect(playArea({ players: 8, digits: 3, clock: true })).toEqual(playArea({ players: 8, digits: 3 }));
    // A 16:9 level shows bigger beside the clock than under it; a long runner, under it.
    const beside = playArea({ players: 4, clock: true, aspect: 16 / 9 });
    expect(beside).toEqual({ x: 96, y: 150, w: 1574, h: 876 });
    expect(playArea({ players: 4, clock: true, aspect: 3 })).toEqual(playArea({ clock: true }));
    for (const players of [1, 4, 8, 9, 12]) {
      for (const aspect of [undefined, 0.5, 1, 16 / 9, 2, 4]) {
        const area = playArea({ players, clock: true, aspect });
        expect(overlaps(area, clock)).toBe(false);
        expect(area.y).toBeGreaterThanOrEqual(playArea({ players }).y);
        for (const v of splitViews(2, aspect ?? 1, area)) expect(overlaps(v, clock)).toBe(false);
      }
    }
  });

  it('puts tall levels side by side, wide ones in a stack, and four squares in a grid', () => {
    const tall = splitViews(2, 0.5);
    expect(tall[0]!.y).toBeCloseTo(tall[1]!.y, 6);
    const wide = splitViews(2, 4);
    expect(wide[0]!.x).toBeCloseTo(wide[1]!.x, 6);
    const four = splitViews(4, 16 / 9);
    expect(four[0]!.y).toBeCloseTo(four[1]!.y, 6);
    expect(four[2]!.y).toBeGreaterThan(four[0]!.y);
    // Three in a 2x2 grid: the last one centred in its row.
    const three = splitViews(3, 16 / 9);
    expect(three[2]!.x + three[2]!.w / 2).toBeCloseTo(PLAY_AREA.x + PLAY_AREA.w / 2, 6);
  });
});

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** A canvas that accepts every call and remembers the colours it was given. */
function fakeCanvas(): { g: CanvasRenderingContext2D; colours: Set<string>; calls: number } {
  const colours = new Set<string>();
  const state = { calls: 0 };
  const target: Record<string, unknown> = {};
  const g = new Proxy(target, {
    get(obj, key) {
      if (key in obj) return obj[key as string];
      return () => {
        state.calls += 1;
      };
    },
    set(obj, key, value) {
      if ((key === 'fillStyle' || key === 'strokeStyle') && typeof value === 'string') colours.add(value);
      obj[key as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return {
    g,
    colours,
    get calls() {
      return state.calls;
    },
  };
}

function fakeTheme(): ThemeTokens {
  const out: Record<string, string | number> = {};
  for (const name of THEME_TOKEN_NAMES) {
    const kind = THEME_TOKENS[name];
    out[name] = kind === 'length' || kind === 'number' || kind === 'time' ? 3 : `token:${name}`;
  }
  return out as ThemeTokens;
}

function fakeArt(players: string[]): KitArt & { avatars: { id: string; size: number; options: unknown }[]; tags: { id: string; scale: number }[] } {
  const avatars: { id: string; size: number; options: unknown }[] = [];
  const tags: { id: string; scale: number }[] = [];
  const list = players.map(
    (id, index) => ({ id, index, name: id, connected: index !== 1, avatar: { color: 'sky', body: 'round', face: 'beam', extra: 'none' }, color: { id: 'sky', base: '', dark: '', light: '', on: '' } }) as unknown as Player,
  );
  return {
    theme: fakeTheme(),
    player: (id: string) => list.find((p) => p.id === id),
    drawAvatar: (_g, player, _x, _y, size, options) => {
      avatars.push({ id: player.id, size, options });
    },
    hud: {
      nameTag: (_g: unknown, player: Player, _x: number, _y: number, options?: { scale?: number }) => {
        tags.push({ id: player.id, scale: options?.scale ?? 1 });
      },
    } as unknown as KitArt['hud'],
    avatars,
    tags,
  };
}

describe('platform kit drawing', () => {
  const sample = (): World => {
    const world = createWorld(parseLevel(SAMPLE_LEVEL, makeTileset(SAMPLE_TILES)));
    addBody(world, { id: 'p1', x: 3 * T, y: 10.5 * T });
    addBody(world, { id: 'p2', x: 4 * T, y: 10.5 * T });
    addBody(world, { id: 'bird', x: 8 * T, y: 3 * T, kind: 'other' });
    addLink(world, { id: 'rope', a: 'p1', x: 5.5 * T, y: 1.5 * T });
    addZone(world, { id: 'wind', x: 0, y: 0, w: 5 * T, h: 5 * T, look: 'wind', flowX: 200, pull: 1 });
    addZone(world, { id: 'lava', x: 0, y: 14 * T, w: 30 * T, h: T, look: 'lava', hazard: true });
    step(world, 300);
    return world;
  };

  it('draws a whole scene in every backdrop, from theme tokens only', () => {
    const world = sample();
    const art = fakeArt(['p1', 'p2']);
    const cam = createCamera(world, { mode: 'fit' });
    for (const backdrop of ['plain', 'hills', 'city', 'cave', 'sky'] as const) {
      const canvas = fakeCanvas();
      drawScene(canvas.g, art, world, viewOf(cam, 0.5), 0.5, { backdrop, under: () => {}, over: () => {} });
      expect(canvas.calls).toBeGreaterThan(100);
      for (const c of canvas.colours) expect(c.startsWith('token:'), c).toBe(true);
    }
  });

  it('draws players as avatars, asleep when disconnected, with name tags, and leaves other bodies to the game', () => {
    const world = sample();
    const art = fakeArt(['p1', 'p2']);
    const cam = createCamera(world, { mode: 'fit' });
    drawScene(fakeCanvas().g, art, world, viewOf(cam), 1);
    expect(art.avatars.map((a) => a.id)).toEqual(['p1', 'p2']);
    expect((art.avatars[1]!.options as { expression: string }).expression).toBe('asleep');
    expect(art.tags.map((t) => t.id)).toEqual(['p1', 'p2']);
    art.avatars.length = 0;
    drawScene(fakeCanvas().g, art, world, viewOf(cam), 1, { bodies: { show: (b: Body) => b.id === 'p2' }, tags: false });
    expect(art.avatars.map((a) => a.id)).toEqual(['p2']);
  });

  it('keeps avatars and name tags readable in small views', () => {
    const world = sample();
    const art = fakeArt(['p1', 'p2']);
    const [small] = splitViews(4, 2);
    const cam = createCamera(world, { mode: 'fit', viewport: small });
    expect(cam.zoom).toBeLessThan(0.5);
    drawScene(fakeCanvas().g, art, world, viewOf(cam), 1);
    for (const a of art.avatars) expect(a.size * cam.zoom).toBeCloseTo(AVATAR_MIN_PX, 6);
    // Name tags stay at the 20 px floor (28 px type x 0.72), unless the game asks for less.
    expect(TAG_MIN_SCALE * 28).toBeGreaterThanOrEqual(20);
    for (const t of art.tags) expect(t.scale).toBeCloseTo(TAG_MIN_SCALE, 6);
    art.tags.length = 0;
    drawScene(fakeCanvas().g, art, world, viewOf(cam), 1, { tags: { minScale: 0.5 } });
    for (const t of art.tags) expect(t.scale).toBeCloseTo(0.5, 6);
    art.avatars.length = 0;
    drawScene(fakeCanvas().g, art, world, viewOf(cam), 1, { bodies: { minPx: 80 } });
    for (const a of art.avatars) expect(a.size * cam.zoom).toBeCloseTo(80, 6);
    // At zoom 1 the avatar is its usual size, a bit bigger than its box.
    art.avatars.length = 0;
    const near = createCamera(world, { mode: 'follow', zoom: 1, viewport: FULL_VIEW });
    drawScene(fakeCanvas().g, art, world, viewOf(near), 1);
    expect(art.avatars[0]!.size).toBeCloseTo(BODY_SIZE * 1.3, 6);
  });

  it('turns an avatar upside down with its gravity, facing its way', () => {
    const world = worldOf(runner(30));
    const b = addBody(world, { id: 'p1', x: 5 * T, y: 3 * T });
    flipGravity(b);
    step(world, 1500);
    const art = fakeArt(['p1']);
    drawScene(fakeCanvas().g, art, world, viewOf(createCamera(world, { mode: 'fit' })), 1);
    const options = art.avatars[0]!.options as { rotation: number; flip: boolean };
    expect(Math.cos(options.rotation)).toBeCloseTo(-1, 3);
    expect(options.flip).toBe(true);
  });

  it('draws every marker', () => {
    const theme = fakeTheme();
    for (const kind of ['exit', 'switch', 'plate', 'pickup', 'anchor', 'lamp'] as MarkerKind[]) {
      for (const on of [false, true]) {
        const canvas = fakeCanvas();
        drawMarker(canvas.g, theme, kind, 100, 100, 64, { on });
        expect(canvas.calls).toBeGreaterThan(2);
        for (const c of canvas.colours) expect(c.startsWith('token:'), c).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The phone pad and teams
// ---------------------------------------------------------------------------

describe('platform kit pad', () => {
  const input = (axis: { x: number; y: number }, pressed: boolean, held: boolean): GameInput =>
    ({
      axis: () => axis,
      pressed: () => pressed,
      held: () => held,
      released: () => false,
      on: () => () => {},
    }) as unknown as GameInput;

  it('runs from the stick, jumps on a press, and drops on a firm push down', () => {
    const world = worldOf(runner(20));
    const b = addBody(world, { id: 'p', x: 5 * T, y: 7.5 * T });
    readPad(input({ x: 0.5, y: 0.9 }, true, false), 'p', b);
    expect(b.move).toBe(0.5);
    expect(b.drop).toBe(true);
    expect(b.jumpBuffer).toBe(-1);
    expect(b.jumpHeld).toBe(false);
    readPad(input({ x: -1, y: 0 }, false, true), 'p', b);
    expect(b.move).toBe(-1);
    expect(b.drop).toBe(false);
    expect(b.jumpHeld).toBe(true);
    // Upside down, pushing up is down.
    flipGravity(b);
    readPad(input({ x: 0, y: -0.9 }, false, false), 'p', b);
    expect(b.drop).toBe(true);
    // No stick: move is left to the game.
    b.move = 0.25;
    readPad(input({ x: 1, y: 0 }, false, false), 'p', b, { move: null });
    expect(b.move).toBe(0.25);
  });

  it('turns a tap that went down and up between steps into a short hop', () => {
    const world = worldOf(runner(20));
    const b = addBody(world, { id: 'p', x: 5 * T, y: 7.5 * T });
    step(world, 200);
    readPad(input({ x: 0, y: 0 }, true, false), 'p', b);
    const y0 = b.y;
    let top = b.y;
    step(world, 600, () => (top = Math.min(top, b.y)));
    expect(y0 - top).toBeGreaterThan(10);
    expect(y0 - top).toBeLessThan(60);
  });
});

describe('platform kit teams', () => {
  const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

  it('makes as few teams as fit four, even in size, bigger first', () => {
    const sizes = (n: number): number[] => formTeams(ids(n)).map((t) => t.length);
    expect(sizes(2)).toEqual([2]);
    expect(sizes(4)).toEqual([4]);
    expect(sizes(5)).toEqual([3, 2]);
    expect(sizes(8)).toEqual([4, 4]);
    expect(sizes(9)).toEqual([3, 3, 3]);
    expect(sizes(10)).toEqual([4, 3, 3]);
    expect(sizes(12)).toEqual([4, 4, 4]);
    expect(formTeams([])).toEqual([]);
    expect(formTeams(ids(6), { max: 2 }).map((t) => t.length)).toEqual([2, 2, 2]);
  });

  it('deals seat order round the teams, or shuffles with a seeded random', () => {
    expect(formTeams(ids(5))).toEqual([
      ['p1', 'p3', 'p5'],
      ['p2', 'p4'],
    ]);
    const a = formTeams(ids(10), { random: createRandom(5) });
    const b = formTeams(ids(10), { random: createRandom(5) });
    expect(a).toEqual(b);
    expect(a.flat().sort()).toEqual(ids(10).sort());
  });
});

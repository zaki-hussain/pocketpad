// The platform kit's core, headless: levels, bodies, jumping, gravity, tiles
// and the solidity hook, the step's events, determinism and saving.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  BODY_SIZE,
  JUMP_HEIGHT,
  TILE,
  addBody,
  addForce,
  addZone,
  bodiesIn,
  bodiesNear,
  canPlace,
  cellAt,
  createWorld,
  fillTiles,
  flipGravity,
  getBody,
  launch,
  linksFrom,
  makeTileset,
  moveBody,
  overlapsSolid,
  parseLevel,
  requestJump,
  restoreTiles,
  saveWorld,
  setTile,
  stepWorld,
  stitchLevels,
  thingById,
  thingRect,
  thingsOf,
  tileAt,
  validateLevel,
  worldRandom,
} from '../../client/src/games/_platform-kit/index.ts';
import type { Body, LevelSource, TileType, World, WorldEvent, WorldOptions } from '../../client/src/games/_platform-kit/index.ts';
import { SAMPLE_LEVEL, SAMPLE_TILES } from '../../client/src/games/_platform-kit/levels/sample.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

const T = TILE;

/** A world from a few rows of text. */
function worldOf(grid: string[], options: WorldOptions & { legend?: LevelSource['legend']; tiles?: TileType[]; edges?: LevelSource['edges'] } = {}): World {
  const source: LevelSource = { grid, ...(options.legend ? { legend: options.legend } : {}), ...(options.edges ? { edges: options.edges } : {}) };
  return createWorld(parseLevel(source, makeTileset(options.tiles ?? [])), options);
}

/** Steps for `ms`, calling `each` before every step; returns every event. */
function run(world: World, ms: number, each?: (step: number) => void): WorldEvent[] {
  const events: WorldEvent[] = [];
  const n = Math.round(ms / STEP_MS);
  for (let i = 0; i < n; i += 1) {
    each?.(i);
    events.push(...stepWorld(world, STEP_MS));
  }
  return events;
}

/** A body standing on the floor of a cell (its feet on the cell's bottom edge). */
function standIn(world: World, id: string, col: number, row: number, extra: Partial<Parameters<typeof addBody>[1]> = {}): Body {
  return addBody(world, { id, x: (col + 0.5) * T, y: (row + 1) * T - BODY_SIZE / 2, ...extra });
}

const ROOM = [
  '##############################',
  '#............................#',
  '#............................#',
  '#............................#',
  '#............................#',
  '#............................#',
  '#............................#',
  '#............................#',
  '##############################',
];

// ---------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------

describe('platform kit levels', () => {
  const tiles = makeTileset(SAMPLE_TILES);

  it('parses the sample level: tiles, things, merged areas, links', () => {
    expect(validateLevel(SAMPLE_LEVEL, { tiles, spawns: [2, 4], require: ['exit', 'switch'] })).toEqual([]);
    const level = parseLevel(SAMPLE_LEVEL, tiles);
    expect(level.cols).toBe(30);
    expect(level.rows).toBe(15);
    expect(level.width).toBe(30 * T);
    expect(thingsOf(level, 'spawn').map((t) => t.id)).toEqual(['spawn1', 'spawn2', 'spawn3', 'spawn4']);
    const gate = thingById(level, 'gate1')!;
    expect([gate.col, gate.row, gate.cols, gate.rows]).toEqual([24, 8, 1, 3]);
    expect(thingRect(gate)).toEqual({ x: 24 * T, y: 8 * T, w: T, h: 3 * T });
    const lift = thingById(level, 'platform1')!;
    expect([lift.cols, lift.rows]).toEqual([3, 1]);
    const pool = thingById(level, 'zone1')!;
    expect([pool.col, pool.row, pool.cols, pool.rows]).toEqual([16, 12, 3, 2]);
    expect(thingById(level, 'hook')!.x).toBe(5.5 * T);
    expect(linksFrom(level, 'lever')).toEqual(['gate1']);
    // The gate's cells hold the sample's door tile; the spawn cells are empty.
    expect(tiles.types[level.cells[8 * 30 + 24]!]!.name).toBe('door');
    expect(tiles.types[level.cells[10 * 30 + 2]!]!.name).toBe('empty');
  });

  it('builds the kit things from level data', () => {
    const world = createWorld(parseLevel(SAMPLE_LEVEL, tiles), { seed: 3 });
    expect(world.state.bodies.map((b) => [b.id, b.kind])).toEqual([['box1', 'box']]);
    const lift = world.state.platforms[0]!;
    expect(lift.id).toBe('platform1');
    expect(lift.stops).toEqual([
      { x: 12 * T, y: 10 * T },
      { x: 12 * T, y: 4 * T },
    ]);
    expect(lift.speed).toBe(140);
    const pool = world.state.zones[0]!;
    expect([pool.look, pool.liquid, pool.gravity, pool.drag]).toEqual(['water', true, 0.35, 2.5]);
  });

  it('finds every problem with a broken level', () => {
    const issues = validateLevel(
      {
        grid: ['#####', '#.Q.#', '#S..', '#####'],
        legend: { X: 'lava' },
        things: [{ id: 'far', type: 'anchor', at: [9, 9] }],
        links: [['far', 'nowhere']],
      },
      { spawns: 2, require: ['exit'] },
    );
    expect(issues.some((i) => i.includes('row 2'))).toBe(true);
    // Rows of different lengths stop the rest of the checks.
    expect(issues).toHaveLength(1);

    const more = validateLevel(
      {
        grid: ['#####', '#.QS#', '#S#X#', '#####'],
        legend: { X: 'lava', S: { tile: 'ground', thing: 'spawn' } },
        things: [
          { id: 'far', type: 'anchor', at: [9, 9] },
          { id: 'spawn1', type: 'spawn', at: [1, 1] },
          { id: 'p', type: 'platform', at: [1, 1], props: { speed: 'fast', kind: 'jelly' } },
        ],
        links: [['far', 'nowhere']],
      },
      { spawns: [4, 5], require: ['exit'], types: ['spawn', 'anchor'] },
    );
    const has = (text: string): boolean => more.some((i) => i.includes(text));
    expect(has("unknown character 'Q'")).toBe(true);
    expect(has("unknown tile type 'lava'")).toBe(true);
    expect(has("'far' is outside the grid")).toBe(true);
    expect(has("ends at 'nowhere'")).toBe(true);
    expect(has("two things have the id 'spawn1'")).toBe(true);
    expect(has('inside a solid tile')).toBe(true);
    expect(has("'speed' should be a number")).toBe(true);
    expect(has("'kind' should be one of")).toBe(true);
    expect(has('spawns, wanted 4 to 5')).toBe(true);
    expect(has("no 'exit'")).toBe(true);
    expect(() => parseLevel({ grid: ['#Q#'] }, makeTileset())).toThrow(/unknown character/);
  });

  it('splits an area that is not a rectangle into rectangles', () => {
    const level = parseLevel(
      {
        grid: ['#######', '#ww...#', '#wwww.#', '#######'],
        legend: { w: { thing: 'zone', merge: true, props: { look: 'water' } } },
      },
      makeTileset(),
    );
    const zones = thingsOf(level, 'zone').map((z) => [z.col, z.row, z.cols, z.rows]);
    expect(zones).toEqual([
      [1, 1, 2, 2],
      [3, 2, 2, 1],
    ]);
  });

  it('refuses one id on two cells', () => {
    const issues = validateLevel({ grid: ['#K.K#'], legend: { K: { thing: 'switch', id: 'lever' } } });
    expect(issues.some((i) => i.includes("'lever'"))).toBe(true);
  });

  it('stitches chunks side by side and stacked', () => {
    const a: LevelSource = { grid: ['#..', '#S.', '###'], things: [{ id: 'star', type: 'pickup', at: [1, 0] }], links: [['star', 'star']] };
    const b: LevelSource = { grid: ['...', '.E.', '###'], things: [{ id: 'star', type: 'pickup', at: [2, 0] }] };
    const wide = stitchLevels([a, b], 'x', 'run');
    expect(wide.grid).toEqual(['#.....', '#S..E.', '######']);
    expect(wide.things!.map((t) => [t.id, t.at[0]])).toEqual([
      ['1:star', 1],
      ['2:star', 5],
    ]);
    expect(wide.links).toEqual([['1:star', '1:star']]);
    expect(validateLevel(wide)).toEqual([]);
    const tall = stitchLevels([b, a], 'y');
    expect(tall.grid).toEqual(['...', '.E.', '###', '#..', '#S.', '###']);
    expect(tall.things!.map((t) => t.at[1])).toEqual([0, 3]);
    expect(() => stitchLevels([a, { grid: ['..'] }], 'x')).toThrow(/rows/);
    expect(() => stitchLevels([{ grid: ['x'], legend: { x: 'ground' } }, { grid: ['x'], legend: { x: 'empty' } }])).toThrow(/disagree/);
  });
});

// ---------------------------------------------------------------------------
// Bodies, gravity and jumping
// ---------------------------------------------------------------------------

describe('platform kit bodies', () => {
  it('stands still on the floor without jitter', () => {
    const world = worldOf(ROOM);
    const b = standIn(world, 'p', 5, 7);
    const y0 = b.y;
    run(world, 2000);
    expect(b.ground).toBe(true);
    expect(b.support).toBe('tile');
    expect(b.y).toBeCloseTo(y0, 6);
    expect(b.vy).toBe(0);
    const ys = new Set<number>();
    run(world, 500, () => ys.add(b.y));
    expect(ys.size).toBe(1);
  });

  it('runs along a floor of many tiles without catching on the seams', () => {
    const world = worldOf(ROOM);
    const b = standIn(world, 'p', 1, 7);
    let walls = 0;
    run(world, 1500, () => {
      b.move = 1;
      if (b.wall !== 0) walls += 1;
    });
    expect(b.x).toBeGreaterThan(10 * T);
    expect(b.vx).toBeCloseTo(world.state.tuning.runSpeed, 3);
    expect(b.y).toBeCloseTo(8 * T - BODY_SIZE / 2, 6);
    expect(walls).toBe(0);
    // Then into the far wall: stopped, flush, and the wall is reported.
    run(world, 3500, () => (b.move = 1));
    expect(b.x + b.w / 2).toBeCloseTo(29 * T, 6);
    expect(b.wall).toBe(1);
    expect(b.touches.some((t) => t.side === 'right' && t.what === 'tile' && t.tile === 'ground')).toBe(true);
  });

  it('jumps as high as JUMP_HEIGHT, and lower on a short press', () => {
    const peak = (hold: number): number => {
      const world = worldOf(['#####', ...Array.from({ length: 8 }, () => '#...#'), '#####']);
      const b = standIn(world, 'p', 2, 8);
      const floor = b.y;
      let top = b.y;
      requestJump(b);
      run(world, 1200, (i) => {
        b.jumpHeld = i * STEP_MS < hold;
        top = Math.min(top, b.y);
      });
      expect(b.ground).toBe(true);
      return floor - top;
    };
    const full = peak(10_000);
    expect(full).toBeGreaterThan(JUMP_HEIGHT * 0.95);
    expect(full).toBeLessThan(JUMP_HEIGHT * 1.05);
    const tap = peak(0);
    expect(tap).toBeLessThan(full * 0.3);
    const mid = peak(150);
    expect(mid).toBeGreaterThan(tap);
    expect(mid).toBeLessThan(full);
  });

  it('gives a jump event and a landing event with the speed and cells', () => {
    const world = worldOf(ROOM);
    const b = standIn(world, 'p', 5, 7);
    requestJump(b);
    b.jumpHeld = true;
    const events = run(world, 1500);
    // Placed on the floor, it settled there without a landing.
    expect(events.filter((e) => e.type === 'land')).toHaveLength(1);
    expect(events.find((e) => e.type === 'jump')).toEqual({ type: 'jump', body: 'p', wall: false });
    const land = events.find((e) => e.type === 'land');
    expect(land).toBeDefined();
    if (land?.type !== 'land') return;
    expect(land.speed).toBeGreaterThan(500);
    expect(land.on).toBe('tile');
    expect(land.cells).toEqual([{ col: 5, row: 8 }]);
  });

  it('keeps a jump for coyote time after running off an edge, not after', () => {
    // A ledge over a deep pit, so a late press cannot be buffered into a landing.
    const grid = ['##########', '#........#', '#........#', '#........#', '#........#', '####.....#', ...Array.from({ length: 12 }, () => '#........#'), '##########'];
    const tryJump = (afterMs: number): boolean => {
      const world = worldOf(grid);
      const b = standIn(world, 'p', 3, 4, { x: 4 * T - BODY_SIZE / 2 - 1 });
      b.vx = 300;
      let leftAt = -1;
      let jumped = false;
      run(world, 800, (i) => {
        const now = i * STEP_MS;
        b.move = leftAt < 0 ? 1 : 0;
        if (leftAt < 0 && !b.ground && i > 2) leftAt = now;
        if (leftAt >= 0 && now - leftAt >= afterMs && now - leftAt < afterMs + STEP_MS) requestJump(b);
        b.jumpHeld = true;
      }).forEach((e) => {
        if (e.type === 'jump') jumped = true;
      });
      return jumped;
    };
    expect(tryJump(50)).toBe(true);
    expect(tryJump(200)).toBe(false);
  });

  it('buffers a jump pressed just before landing', () => {
    const world = worldOf(ROOM);
    const b = addBody(world, { id: 'p', x: 5 * T, y: 3 * T });
    let jumps = 0;
    run(world, 2000, () => {
      // Press once, about 80 ms before the feet reach the floor.
      if (!b.ground && b.vy > 0 && 8 * T - (b.y + b.h / 2) < b.vy * 0.08 && jumps === 0 && b.jumpBuffer === 0) {
        requestJump(b);
        jumps = 1;
      }
      b.jumpHeld = true;
    }).forEach((e) => {
      if (e.type === 'jump') jumps += 1;
    });
    expect(jumps).toBe(2);
  });

  it('flips gravity: lands on the ceiling, grounded there, and jumps downwards', () => {
    const world = worldOf(ROOM);
    const b = standIn(world, 'p', 5, 7);
    run(world, 100);
    flipGravity(b);
    expect(b.gravity).toBe('up');
    expect(b.ground).toBe(false);
    const events = run(world, 1500);
    expect(b.ground).toBe(true);
    expect(b.y - b.h / 2).toBeCloseTo(T, 6);
    expect(b.touches.some((t) => t.side === 'top')).toBe(true);
    expect(events.some((e) => e.type === 'land' && e.body === 'p')).toBe(true);
    expect(Math.cos(b.angle)).toBeCloseTo(-1, 3);
    requestJump(b);
    b.jumpHeld = true;
    run(world, 100);
    expect(b.vy).toBeGreaterThan(0);
    // Running stays rightwards with gravity flipped.
    run(world, 1500, () => (b.move = 1));
    expect(b.vx).toBeGreaterThan(0);
  });

  it('turns gravity sideways: walls become floors', () => {
    const world = worldOf(ROOM);
    const b = addBody(world, { id: 'p', x: 10 * T, y: 4 * T, gravity: 'right' });
    run(world, 2000);
    expect(b.ground).toBe(true);
    expect(b.x + b.w / 2).toBeCloseTo(29 * T, 6);
    const y = b.y;
    run(world, 300, () => (b.move = 1));
    expect(b.y).toBeGreaterThan(y + 50);
    expect(b.ground).toBe(true);
  });

  it('never tunnels through a thin wall or floor at any speed', () => {
    const world = worldOf(['##########', '#....#...#', '#....#...#', '##########']);
    const b = addBody(world, { id: 'p', x: 2 * T, y: 2 * T, control: 'free', tune: { gravity: 0 } });
    b.vx = 50_000;
    stepWorld(world, STEP_MS);
    expect(b.x + b.w / 2).toBeCloseTo(5 * T, 6);
    expect(b.vx).toBe(0);

    const fall = worldOf(['#####', '#...#', '#...#', '#...#', '#===#', '#...#', '#...#', '#####'], { tuning: { maxFall: 60_000 } });
    const c = addBody(fall, { id: 'c', x: 2.5 * T, y: 1.5 * T });
    c.vy = 50_000;
    stepWorld(fall, STEP_MS);
    expect(c.y + c.h / 2).toBeCloseTo(4 * T, 6);
    expect(c.ground).toBe(true);
  });

  it('jumps up through one-way platforms, lands on them, and drops through on purpose', () => {
    const world = worldOf(['#######', '#.....#', '#.....#', '#.....#', '#=====#', '#.....#', '#.....#', '#######']);
    const b = standIn(world, 'p', 3, 6);
    requestJump(b);
    b.jumpHeld = true;
    run(world, 1500);
    expect(b.ground).toBe(true);
    expect(b.y + b.h / 2).toBeCloseTo(4 * T, 6);
    expect(b.touches[0]?.tile).toBe('platform');
    // Walking along it does not snag on its own seams.
    b.drop = true;
    run(world, 1500);
    expect(b.y + b.h / 2).toBeCloseTo(7 * T, 6);
  });

  it('asks solidFor per body: a colour gate lets its own colour through', () => {
    const tiles: TileType[] = [{ name: 'gate-red', kind: 'solid', look: 'gate', tag: 'red' }];
    const world = worldOf(['########', '#......#', '#..r...#', '#..r...#', '########'], {
      legend: { r: 'gate-red' },
      tiles,
      hooks: { solidFor: (body, tile) => (tile.tag && tile.tag === body.tag ? 'empty' : undefined) },
    });
    const red = standIn(world, 'red', 1, 3, { tag: 'red' });
    const blue = standIn(world, 'blue', 1, 3, { tag: 'blue', x: 1.5 * T });
    red.x = 1.5 * T;
    run(world, 2000, () => {
      red.move = 1;
      blue.move = 1;
    });
    expect(red.x).toBeGreaterThan(5 * T);
    expect(blue.x + blue.w / 2).toBeCloseTo(3 * T, 6);
    expect(blue.wall).toBe(1);
    expect(overlapsSolid(world, blue, { x: 3 * T, y: 2 * T, w: 10, h: 10 })).toBe(true);
    expect(overlapsSolid(world, red, { x: 3 * T, y: 2 * T, w: 10, h: 10 })).toBe(false);
  });

  it('reports hazards once, with a forgiving hit box on spikes', () => {
    const world = worldOf(['#########', '#.......#', '#.......#', '#...^...#', '#########']);
    const b = standIn(world, 'p', 1, 3);
    const events = run(world, 3000, () => (b.move = 1));
    const hits = events.filter((e) => e.type === 'hazard');
    expect(hits).toEqual([{ type: 'hazard', body: 'p', cell: { col: 4, row: 3 }, zone: null, platform: null }]);
    // Standing right next to the spikes is safe.
    const near = worldOf(['#########', '#.......#', '#...^...#', '#########']);
    const c = addBody(near, { id: 'c', x: 4 * T - BODY_SIZE / 2 - 0.5, y: 3 * T - BODY_SIZE / 2 });
    run(near, 500);
    expect(c.hazard).toBe(false);
  });

  it('says when a body leaves the level, by which side', () => {
    const world = worldOf(['#....#', '#....#', '#....#']);
    const b = addBody(world, { id: 'p', x: 2.5 * T, y: T });
    const out = run(world, 2000).filter((e) => e.type === 'out');
    expect(out).toEqual([{ type: 'out', body: 'p', side: 'bottom' }]);
    expect(b.outside).toBe(true);
  });

  it('wall-jumps up a shaft when wall jumps are on, and not when off', () => {
    const shaft = ['#####', ...Array.from({ length: 20 }, () => '#...#'), '#####'];
    const climb = (wallJump: boolean): number => {
      const world = worldOf(shaft, { tuning: { wallJump } });
      const b = standIn(world, 'p', 1, 20);
      b.x = T + b.w / 2;
      const start = b.y;
      let top = b.y;
      let side = 1;
      run(world, 4000, (i) => {
        b.move = side;
        b.jumpHeld = true;
        if (i % 6 === 0 && (b.ground || b.wall !== 0)) {
          requestJump(b);
          side = -side;
        }
        top = Math.min(top, b.y);
      });
      return start - top;
    };
    expect(climb(true)).toBeGreaterThan(8 * T);
    expect(climb(false)).toBeLessThan(JUMP_HEIGHT * 1.1);
  });

  it('sets the wall while the stick presses into one, and slides down it slowly', () => {
    const shaft = ['#####', ...Array.from({ length: 30 }, () => '#...#'), '#####'];
    const world = worldOf(shaft, { tuning: { wallJump: true, wallSlide: 150 } });
    const b = addBody(world, { id: 'p', x: 3 * T, y: 3 * T });
    const speeds: number[] = [];
    run(world, 1500, () => {
      b.move = 1;
      if (b.wall === 1) speeds.push(b.vy);
    });
    expect(b.wall).toBe(1);
    expect(b.x + b.w / 2).toBeCloseTo(4 * T, 6);
    expect(speeds.length).toBeGreaterThan(30);
    expect(Math.max(...speeds.slice(5))).toBeLessThanOrEqual(150 + 1e-9);
    // Without wall jumps the wall is still reported, but there is no slide.
    const plain = worldOf(shaft);
    const c = addBody(plain, { id: 'c', x: 3 * T, y: 3 * T });
    run(plain, 600, () => (c.move = 1));
    expect(c.wall).toBe(1);
    expect(c.vy).toBeGreaterThan(400);
  });

  it('steps up a one-tile ledge with stepUp, and is stopped without it', () => {
    const grid = ['########', '#......#', '#......#', '#...####', '########'];
    const walk = (stepUp: number): Body => {
      const world = worldOf(grid, { tuning: { stepUp } });
      const b = standIn(world, 'p', 1, 3);
      run(world, 2000, () => (b.move = 1));
      return b;
    };
    const up = walk(T);
    expect(up.y + up.h / 2).toBeCloseTo(3 * T, 2);
    expect(up.x).toBeGreaterThan(4 * T);
    const stuck = walk(0);
    expect(stuck.x + stuck.w / 2).toBeCloseTo(4 * T, 6);
  });

  it('slips past a ceiling corner it only clips', () => {
    const world = worldOf(['#######', '#.....#', '##....#', '#.....#', '#.....#', '#######']);
    const b = standIn(world, 'p', 1, 4);
    // Its left edge is 8 units under the block at (1, 2): a clip, not a hit.
    b.x = 2 * T - 8 + b.w / 2;
    requestJump(b);
    b.jumpHeld = true;
    let top = b.y;
    run(world, 600, () => (top = Math.min(top, b.y)));
    expect(top).toBeLessThan(3 * T - b.h / 2 - 1);
  });

  it('launches in its own frame and keeps that speed through a jump release', () => {
    const world = worldOf(ROOM);
    const b = standIn(world, 'p', 5, 7);
    flipGravity(b);
    launch(b, 500, 200);
    expect(b.vy).toBe(500);
    expect(b.vx).toBe(200);
    expect(b.ground).toBe(false);
  });

  it('applies zones: floaty water, a current, rising lava as a hazard', () => {
    const world = worldOf(ROOM);
    addZone(world, { id: 'sea', x: 0, y: 0, w: 30 * T, h: 9 * T, liquid: true, gravity: 0.2, drag: 3, look: 'water' });
    const b = addBody(world, { id: 'p', x: 5 * T, y: 2 * T });
    const events = run(world, 300);
    expect(events.some((e) => e.type === 'enter' && e.zone === 'sea')).toBe(true);
    expect(b.submerged).toBe(1);
    expect(b.vy).toBeLessThan(250);

    const windy = worldOf(ROOM);
    addZone(windy, { id: 'gust', x: 0, y: 0, w: 30 * T, h: 9 * T, flowX: 400, pull: 4 });
    const c = addBody(windy, { id: 'c', x: 5 * T, y: 4 * T, control: 'free', tune: { gravity: 0 } });
    run(windy, 1000);
    expect(c.vx).toBeGreaterThan(350);
    expect(c.vy).toBe(0);

    const hot = worldOf(ROOM);
    addZone(hot, { id: 'lava', x: 0, y: 9 * T, w: 30 * T, h: T, rise: 200, liquid: true, hazard: true, look: 'lava' });
    standIn(hot, 'd', 5, 7);
    const hit = run(hot, 2000).find((e) => e.type === 'hazard');
    expect(hit).toEqual({ type: 'hazard', body: 'd', cell: null, zone: 'lava', platform: null });
  });

  it('caps a rise against gravity with maxRise, forces included, whichever way gravity pulls', () => {
    const open = Array.from({ length: 40 }, (_, r) => (r === 0 || r === 39 ? '#'.repeat(40) : '#' + '.'.repeat(38) + '#'));
    // A diver: sinks under its own gravity and lifts itself with a force twice as strong.
    const lift = (dir: 'down' | 'up' | 'left' | 'right', maxRise: number): Body => {
      const world = worldOf(open);
      const b = addBody(world, { id: 'd', x: 20 * T, y: 20 * T, control: 'free', gravity: dir, tune: { gravity: 1000, maxRise } });
      const [ux, uy] = dir === 'down' ? [0, -1] : dir === 'up' ? [0, 1] : dir === 'left' ? [1, 0] : [-1, 0];
      run(world, 700, () => addForce(b, ux * 2000, uy * 2000));
      return b;
    };
    // No cap by default: 0.7 s at a net 1000 up is about 700.
    expect(-lift('down', 0).vy).toBeGreaterThan(650);
    expect(-lift('down', 300).vy).toBeCloseTo(300, 6);
    expect(lift('up', 300).vy).toBeCloseTo(300, 6);
    expect(lift('left', 300).vx).toBeCloseTo(300, 6);
    expect(-lift('right', 300).vx).toBeCloseTo(300, 6);
    // It leaves falling and sideways speed alone.
    const world = worldOf(open, { tuning: { maxRise: 100 } });
    const faller = addBody(world, { id: 'f', x: 10 * T, y: 5 * T, control: 'free', tune: { gravity: 1000 } });
    faller.vx = 800;
    run(world, 300);
    expect(faller.vy).toBeGreaterThan(250);
    expect(faller.vx).toBeCloseTo(800, 6);
    // A jump's take-off is a rise too.
    const room = worldOf(['#####', '#...#', '#...#', '#...#', '#...#', '#####'], { tuning: { maxRise: 400 } });
    const jumper = standIn(room, 'j', 2, 4);
    run(room, 100);
    requestJump(jumper);
    jumper.jumpHeld = true;
    stepWorld(room, STEP_MS);
    expect(jumper.vy).toBeCloseTo(-400, 6);
  });
});

// ---------------------------------------------------------------------------
// Tiles at run time
// ---------------------------------------------------------------------------

describe('platform kit tiles at run time', () => {
  it('places blocks only where they fit, and moves a body out of a block set on it', () => {
    const world = worldOf(ROOM);
    const b = standIn(world, 'p', 5, 7);
    expect(canPlace(world, 5, 7)).toBe(false);
    expect(canPlace(world, 6, 7)).toBe(true);
    expect(canPlace(world, 0, 0)).toBe(false);
    expect(canPlace(world, 40, 3)).toBe(false);
    setTile(world, 6, 7, 'block');
    expect(tileAt(world, 6, 7).name).toBe('block');
    // A block set on it moves it out the shortest way: here sideways.
    setTile(world, 5, 7, 'block');
    expect(overlapsSolid(world, b)).toBe(true);
    const events = run(world, 100);
    expect(events).toContainEqual({ type: 'stuck', body: 'p' });
    expect(overlapsSolid(world, b)).toBe(false);
    expect(b.x).toBeLessThan(5 * T);
    // Under a wide block, the shortest way is up, on top of it.
    fillTiles(world, { col: 3, row: 7, cols: 2, rows: 1 }, 'block');
    run(world, 100);
    expect(overlapsSolid(world, b)).toBe(false);
    expect(b.y + b.h / 2).toBeLessThanOrEqual(7 * T + 0.01);
    // The body now stands on top of the placed block.
    run(world, 500);
    expect(b.ground).toBe(true);
    restoreTiles(world);
    expect(tileAt(world, 6, 7).name).toBe('empty');
    fillTiles(world, { col: 1, row: 1, cols: 3, rows: 2 }, 'brick');
    expect(tileAt(world, 3, 2).name).toBe('brick');
    expect(tileAt(world, 4, 2).name).toBe('empty');
    // Past the grid: solid sides, open top and bottom.
    expect(tileAt(world, -1, 3).kind).toBe('solid');
    expect(tileAt(world, 3, -1).kind).toBe('empty');
    expect(cellAt(world, 3.5 * T, 2.2 * T)).toEqual({ col: 3, row: 2 });
  });

  it('crumbles a tile after it is stood on, and brings it back when asked to', () => {
    const tiles: TileType[] = [{ name: 'slab', kind: 'solid', look: 'crumble', crumble: { ms: 400, backMs: 1000 } }];
    const world = worldOf(['#######', '#.....#', '#.....#', '##%%%##', '#.....#', '#.....#', '#######'], { legend: { '%': 'slab' }, tiles });
    const b = standIn(world, 'p', 3, 2);
    const events = run(world, 300);
    expect(events).toContainEqual({ type: 'crumble', cell: { col: 3, row: 3 } });
    expect(b.ground).toBe(true);
    const later = run(world, 600);
    expect(later).toContainEqual({ type: 'crumbled', cell: { col: 3, row: 3 } });
    expect(tileAt(world, 3, 3).name).toBe('empty');
    // It comes back once nobody is in it, 1000 ms after it fell.
    const back = run(world, 1200);
    expect(b.y).toBeGreaterThan(4 * T);
    expect(back).toContainEqual({ type: 'restored', cell: { col: 3, row: 3 } });
    expect(tileAt(world, 3, 3).name).toBe('slab');
  });
});

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

describe('platform kit world', () => {
  const play = (world: World): void => {
    const a = standIn(world, 'a', 3, 7);
    const b = standIn(world, 'b', 9, 7, { tune: { runSpeed: 600, jumpSpeed: 900 } });
    run(world, 4000, (i) => {
      a.move = Math.sin(i * 0.05);
      b.move = Math.cos(i * 0.031);
      if (i % 37 === 0) requestJump(a);
      if (i % 53 === 0) requestJump(b);
      a.jumpHeld = i % 37 < 20;
      b.jumpHeld = i % 53 < 9;
      if (i % 90 === 0) worldRandom(world);
    });
  };

  it('is deterministic: the same steps give the same state', () => {
    const one = worldOf(ROOM, { seed: 7 });
    const two = worldOf(ROOM, { seed: 7 });
    play(one);
    play(two);
    expect(JSON.stringify(saveWorld(one))).toBe(JSON.stringify(saveWorld(two)));
  });

  it('saves to plain JSON and carries on from it exactly', () => {
    const level = parseLevel({ grid: ROOM }, makeTileset());
    const one = createWorld(level, { seed: 11 });
    play(one);
    const saved = JSON.parse(JSON.stringify(saveWorld(one))) as ReturnType<typeof saveWorld>;
    const two = createWorld(level, { state: saved });
    for (const w of [one, two]) {
      const a = getBody(w, 'a')!;
      run(w, 1000, (i) => {
        a.move = i % 40 < 20 ? 1 : -1;
        if (i === 10) requestJump(a);
        a.jumpHeld = true;
      });
    }
    expect(JSON.stringify(saveWorld(two))).toBe(JSON.stringify(saveWorld(one)));
    expect(worldRandom(one)).toBe(worldRandom(two));
  });

  it('carries on from a save made before a tuning field existed, with its default', () => {
    const level = parseLevel({ grid: ROOM }, makeTileset());
    const one = createWorld(level, { seed: 3, tuning: { runSpeed: 300 } });
    play(one);
    const saved = JSON.parse(JSON.stringify(saveWorld(one))) as ReturnType<typeof saveWorld>;
    delete (saved.tuning as Partial<typeof saved.tuning>).maxRise;
    const two = createWorld(level, { state: saved });
    expect(two.state.tuning.maxRise).toBe(0);
    expect(two.state.tuning.runSpeed).toBe(300);
    run(one, 500);
    run(two, 500);
    expect(JSON.stringify(saveWorld(two))).toBe(JSON.stringify(saveWorld(one)));
  });

  it('gives the same random numbers from the same seed', () => {
    const a = worldOf(ROOM, { seed: 99 });
    const b = worldOf(ROOM, { seed: 99 });
    const xs = Array.from({ length: 5 }, () => worldRandom(a));
    expect(Array.from({ length: 5 }, () => worldRandom(b))).toEqual(xs);
    expect(new Set(xs).size).toBe(5);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('splits long steps, and the result depends only on the steps asked for', () => {
    const one = worldOf(ROOM);
    const two = worldOf(ROOM);
    const a = addBody(one, { id: 'p', x: 5 * T, y: 2 * T });
    const b = addBody(two, { id: 'p', x: 5 * T, y: 2 * T });
    stepWorld(one, 100);
    stepWorld(two, 100);
    expect(a.y).toBe(b.y);
    expect(a.ground).toBe(false);
    expect(one.state.time).toBeCloseTo(100, 9);
  });

  it('reports touching bodies, near ones, and who is in an area', () => {
    const world = worldOf(ROOM);
    const a = standIn(world, 'a', 5, 7);
    const b = standIn(world, 'b', 5, 7, { x: 5.5 * T + BODY_SIZE });
    standIn(world, 'c', 12, 7);
    const events = run(world, 50);
    expect(events).toContainEqual({ type: 'touch', a: 'a', b: 'b' });
    expect(a.contacts).toEqual(['b']);
    expect(bodiesNear(world, a, 2).map((o) => o.id)).toEqual(['b']);
    expect(bodiesIn(world, { x: 4 * T, y: 6 * T, w: 3 * T, h: 2 * T }).map((o) => o.id)).toEqual(['a', 'b']);
    // The default contact mode lets them pass through each other.
    run(world, 1000, () => (b.move = -1));
    expect(b.x).toBeLessThan(a.x);
  });

  it('moves a body by hand without passing walls', () => {
    const world = worldOf(ROOM);
    const b = standIn(world, 'p', 3, 7);
    const moved = moveBody(world, b, -10 * T, 0);
    expect(moved.x).toBeCloseTo(-(3.5 * T - T - b.w / 2), 6);
    expect(b.x - b.w / 2).toBeCloseTo(T, 6);
  });

  it('keeps no state outside its worlds, and uses no clock or Math.random', () => {
    const dir = join(__dirname, '../../client/src/games/_platform-kit');
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(dir);
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(text, f).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now|setTimeout|setInterval/);
      expect(text, f).not.toMatch(/^let /m);
      expect(text, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    }
  });
});

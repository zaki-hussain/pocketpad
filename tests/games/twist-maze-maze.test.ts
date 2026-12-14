// Twist Maze's rules on their own: reading maps, turning plates, the seal that
// keeps everyone out of walls, switches, corner help and starting over.

import { describe, expect, it } from 'vitest';

import { LEVELS } from '../../client/src/games/twist-maze/levels.ts';
import type { LevelSize, TeamSize } from '../../client/src/games/twist-maze/levels.ts';
import { Maze, RADIUS, REST_MS, TURN_MS, WALK, WIND_MS, layoutFor, parseLayout, turnOffset } from '../../client/src/games/twist-maze/maze.ts';
import { overlapsWall } from '../../client/src/games/twist-maze/solver.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

const STEP = 1000 / 60;

/** Steps a maze on its own clock, with a stick per seat. */
function runner(maze: Maze) {
  let now = 0;
  return {
    get now() {
      return now;
    },
    run(ms: number, sticks: Record<number, [number, number]> = {}): void {
      for (let i = 0; i < Math.round(ms / STEP); i++) {
        now += STEP;
        maze.step(now);
        for (const w of maze.walkers) {
          const s = sticks[w.seat] ?? [0, 0];
          maze.move(w, s[0], s[1], 1 / 60);
        }
      }
    },
  };
}

// A bend plate A (open north and east) owned by seat 1, its switch at (2, 1).
const BEND: LevelSize = {
  map: [
    '#######', //
    '#1a...#',
    '###.###',
    '###A.2#',
    '#######',
  ],
  plates: { A: { owner: 1 } },
};

const place = (maze: Maze, seat: number, x: number, y: number): void => {
  maze.walkers[seat]!.x = x;
  maze.walkers[seat]!.y = y;
};

describe('Twist Maze maps', () => {
  it('reads plates, their arms, owners and turn ways, switches and starts', () => {
    const layout = parseLayout(BEND);
    expect(layout.plates).toHaveLength(1);
    expect(layout.plates[0]).toMatchObject({ id: 'A', c: 3, r: 3, arms: [true, true, false, false], dir: 1, owner: 0 });
    expect(layout.switches).toEqual([{ plate: 0, c: 2, r: 1 }]);
    expect(layout.starts).toEqual([
      { c: 1, r: 1 },
      { c: 5, r: 3 },
    ]);
    const ccw = parseLayout({ ...BEND, plates: { A: { owner: 2, dir: -1 } } });
    expect(ccw.plates[0]).toMatchObject({ dir: -1, owner: 1 });
  });

  it('refuses a plate without wall corners, an unowned plate and a switch with no plate', () => {
    expect(() => parseLayout({ map: ['#####', '#1A.#', '#...#', '#####'], plates: { A: { owner: 1 } } })).toThrow(/corners/);
    expect(() => parseLayout({ ...BEND, plates: {} })).toThrow(/owner/);
    expect(() => parseLayout({ map: ['####', '#1b#', '####'], plates: {} })).toThrow(/no plate/);
  });

  it('turns offsets a quarter at a time, both ways', () => {
    expect(turnOffset(0, -1, 1)).toEqual([1, 0]);
    expect(turnOffset(0, -1, 2)).toEqual([-0, 1]);
    expect(turnOffset(0, -1, -1)).toEqual([-1, -0]);
    expect(turnOffset(1, 0, 4)).toEqual([1, 0]);
  });
});

describe('Twist Maze plates', () => {
  it('turns only for its owner standing on its switch, after a wind-up, a quarter each time', () => {
    const maze = new Maze(parseLayout(BEND));
    const clock = runner(maze);
    expect(maze.press(maze.walkers[1]!, 0)).toBeNull(); // not on a switch
    place(maze, 1, 2.5, 1.5);
    expect(maze.press(maze.walkers[1]!, 0)).toBeNull(); // not theirs
    place(maze, 1, 5.5, 3.5);
    place(maze, 0, 2.5, 1.5);
    const plate = maze.press(maze.walkers[0]!, 0)!;
    expect(plate).not.toBeNull();
    expect(plate.state).toBe('wind');
    expect(maze.press(maze.walkers[0]!, 1)).toBeNull(); // already going
    clock.run(WIND_MS + 20);
    expect(plate.state).toBe('turn');
    expect(plate.rot).toBe(0);
    clock.run(TURN_MS);
    expect(plate.state).toBe('idle');
    expect(plate.rot).toBe(1);
    // Open north and east, turned clockwise: now east and south.
    expect(maze.solidAt(3, 2)).toBe(true);
    expect(maze.solidAt(4, 3)).toBe(false);
    expect(maze.solidAt(3, 4)).toBe(false);
    expect(maze.walkers[0]!.turns).toBe(1);
    // A short rest before the next turn.
    expect(maze.press(maze.walkers[0]!, clock.now)).toBeNull();
    clock.run(REST_MS + 20);
    expect(maze.press(maze.walkers[0]!, clock.now)).not.toBeNull();
  });

  it('turns an anticlockwise plate the other way', () => {
    const maze = new Maze(parseLayout({ ...BEND, plates: { A: { owner: 1, dir: -1 } } }));
    const clock = runner(maze);
    place(maze, 0, 2.5, 1.5);
    maze.press(maze.walkers[0]!, 0);
    clock.run(WIND_MS + TURN_MS + 50);
    expect(maze.plates[0]!.rot).toBe(3);
    // North and east, turned anticlockwise: now west and north.
    expect(maze.solidAt(2, 3)).toBe(false);
    expect(maze.solidAt(3, 2)).toBe(false);
    expect(maze.solidAt(4, 3)).toBe(true);
  });

  it('carries riders round with it and counts the ride', () => {
    const maze = new Maze(parseLayout(BEND));
    const clock = runner(maze);
    place(maze, 0, 2.5, 1.5);
    place(maze, 1, 4.5, 3.5); // on the east arm
    maze.press(maze.walkers[0]!, 0);
    expect(maze.walkers[1]!.riding).toBe(0);
    clock.run(WIND_MS + TURN_MS / 2);
    // Halfway round, on the arc between east and south.
    const w = maze.walkers[1]!;
    expect(Math.hypot(w.x - 3.5, w.y - 3.5)).toBeCloseTo(1, 5);
    expect(w.x).toBeGreaterThan(3.5);
    expect(w.y).toBeGreaterThan(3.5);
    clock.run(TURN_MS / 2 + 50);
    expect(w.x).toBeCloseTo(3.5, 6);
    expect(w.y).toBeCloseTo(4.5, 6);
    expect(w.riding).toBe(-1);
    expect(w.rides).toBe(1);
    expect(overlapsWall(maze, w)).toBe(false);
  });

  it('nudges anyone across the rim fully on or off, by where their middle is', () => {
    const maze = new Maze(parseLayout(BEND));
    place(maze, 0, 2.5, 1.5);
    // Middle just off the plate (it spans x 2 to 5), overlapping its east arm.
    place(maze, 1, 5.1, 3.5);
    maze.press(maze.walkers[0]!, 0);
    expect(maze.walkers[1]!.riding).toBe(-1);
    expect(maze.walkers[1]!.x).toBeCloseTo(5 + RADIUS, 6);

    const again = new Maze(parseLayout(BEND));
    place(again, 0, 2.5, 1.5);
    place(again, 1, 4.9, 3.5); // middle just on it
    again.press(again.walkers[0]!, 0);
    expect(again.walkers[1]!.riding).toBe(0);
    expect(again.walkers[1]!.x).toBeCloseTo(5 - RADIUS, 6);
  });

  it('is a wall to everyone else while it turns, and its riders cannot step off', () => {
    const maze = new Maze(parseLayout(BEND));
    const clock = runner(maze);
    place(maze, 0, 3.5, 1.5); // above the north arm, off the plate
    place(maze, 1, 4.5, 3.5); // on the east arm
    // Seat 1 goes to its switch first.
    place(maze, 0, 2.5, 1.5);
    maze.press(maze.walkers[0]!, 0);
    place(maze, 0, 3.5, 1.5);
    clock.run(WIND_MS - 50, { 0: [0, 1], 1: [1, 0] });
    expect(maze.walkers[0]!.y).toBeLessThanOrEqual(2 - RADIUS + 1e-9);
    expect(maze.walkers[1]!.x).toBeLessThanOrEqual(5 - RADIUS + 1e-9);
    expect(maze.walkers[1]!.riding).toBe(0);
  });

  it("opens an absent owner's switches to everyone", () => {
    const maze = new Maze(parseLayout(BEND));
    place(maze, 1, 2.5, 1.5);
    expect(maze.usableSwitch(maze.walkers[1]!)).toBeNull();
    maze.walkers[0]!.away = true;
    expect(maze.usableSwitch(maze.walkers[1]!)).not.toBeNull();
    expect(maze.press(maze.walkers[1]!, 0)).not.toBeNull();
    maze.walkers[0]!.away = false;
    maze.walkers[0]!.gone = true;
    expect(maze.ownerAbsent(0)).toBe(true);
  });

  it('turns a switch that rides on a plate along with it', () => {
    const layout = layoutFor(LEVELS[3]!, 2); // Relay: switches on the plates
    const maze = new Maze(layout);
    const clock = runner(maze);
    const sw = layout.switches.find((s) => s.plate === 0)!;
    const plate = maze.plates[0]!;
    expect(maze.switchHost(sw)).toBe(0);
    expect(maze.switchTile(sw)).toEqual({ c: sw.c, r: sw.r });
    place(maze, 0, sw.c + 0.5, sw.r + 0.5);
    maze.press(maze.walkers[0]!, 0);
    clock.run(WIND_MS + TURN_MS + 50);
    const [dc, dr] = turnOffset(sw.c - plate.def.c, sw.r - plate.def.r, 1);
    expect(maze.switchTile(sw)).toEqual({ c: plate.def.c + dc, r: plate.def.r + dr });
    // The presser rode along and still stands on it.
    expect(maze.usableSwitch(maze.walkers[0]!)).toBe(sw);
  });

  it('starts over: everyone on their starts, every plate as it began', () => {
    const maze = new Maze(parseLayout(BEND));
    const clock = runner(maze);
    place(maze, 0, 2.5, 1.5);
    maze.press(maze.walkers[0]!, 0);
    clock.run(WIND_MS + 100);
    maze.reset();
    expect(maze.plates[0]).toMatchObject({ rot: 0, state: 'idle', riders: [] });
    expect(maze.walkers.map((w) => [w.x, w.y, w.riding])).toEqual([
      [1.5, 1.5, -1],
      [5.5, 3.5, -1],
    ]);
    expect(maze.walkers[0]!.turns).toBe(1);
  });
});

describe('Twist Maze walking', () => {
  it('walks at its speed and stops at walls', () => {
    const maze = new Maze(parseLayout(BEND));
    const clock = runner(maze);
    clock.run(500, { 0: [1, 0] });
    expect(maze.walkers[0]!.x).toBeCloseTo(1.5 + WALK * 0.5, 1);
    clock.run(3000, { 0: [1, 0] });
    expect(maze.walkers[0]!.x).toBeCloseTo(6 - RADIUS, 6);
    clock.run(500, { 0: [0, -1] });
    expect(maze.walkers[0]!.y).toBeCloseTo(1 + RADIUS, 6);
  });

  it('slides into a side opening when a little off line', () => {
    // Hello Turn for two: the corridor runs under plate A's south arm at column 2.
    const maze = new Maze(layoutFor(LEVELS[0]!, 2));
    const clock = runner(maze);
    maze.plates[0]!.rot = 1; // open north and south
    place(maze, 0, 2.85, 7.5);
    clock.run(800, { 0: [0, -1] });
    expect(maze.walkers[0]!.y).toBeLessThan(6.5);
    // Inside the one-tile lane.
    expect(maze.walkers[0]!.x).toBeGreaterThanOrEqual(2 + RADIUS - 1e-9);
    expect(maze.walkers[0]!.x).toBeLessThanOrEqual(3 - RADIUS + 1e-9);
    // Too far off line, it stays put.
    place(maze, 0, 3.5, 7.5);
    clock.run(500, { 0: [0, -1] });
    expect(maze.walkers[0]!.y).toBeCloseTo(7 + RADIUS, 6);
  });

  it('never leaves anyone inside a wall, whatever turns under them, on every map', () => {
    for (const level of LEVELS) {
      for (const size of [2, 3, 4] as TeamSize[]) {
        const maze = new Maze(layoutFor(level, size));
        const random = createRandom(level.name.length * 31 + size);
        let now = 0;
        const sticks = maze.walkers.map(() => [0, 0] as [number, number]);
        for (let i = 0; i < 60 * 40; i++) {
          if (i % 20 === 0) for (const s of sticks) [s[0], s[1]] = [random.float(-1, 1), random.float(-1, 1)];
          // Now and then someone steps onto one of their switches (never onto a plate that is moving).
          if (i % 90 === 0) {
            const w = random.pick(maze.walkers);
            const mine = maze.switches.filter((sw) => maze.mayUse(w, sw));
            const sw = mine.length > 0 ? random.pick(mine) : null;
            const host = sw ? maze.switchHost(sw) : -1;
            if (sw && w.riding < 0 && (host < 0 || maze.plates[host]!.state === 'idle')) {
              const at = maze.switchTile(sw);
              w.x = at.c + 0.5;
              w.y = at.r + 0.5;
            }
          }
          // Anyone on a switch presses; the first seat is sometimes away, opening theirs to all.
          for (const w of maze.walkers) {
            w.away = i % 600 > 500 && w.seat === 0;
            if (random.chance(0.2)) maze.press(w, now);
          }
          now += STEP;
          maze.step(now);
          for (const w of maze.walkers) {
            maze.move(w, sticks[w.seat]![0], sticks[w.seat]![1], 1 / 60);
            const turning = w.riding >= 0 && maze.plates[w.riding]!.state === 'turn';
            if (!turning && overlapsWall(maze, w)) throw new Error(`${level.name} for ${size}: seat ${w.seat + 1} in a wall at ${w.x.toFixed(2)},${w.y.toFixed(2)}`);
            if (w.x < 0 || w.y < 0 || w.x > maze.cols || w.y > maze.rows) throw new Error(`${level.name}: seat ${w.seat + 1} left the maze`);
          }
        }
        expect(maze.walkers.some((w) => w.turns > 0)).toBe(true);
      }
    }
  });
});

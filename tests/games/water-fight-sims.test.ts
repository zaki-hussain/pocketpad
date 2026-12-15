// Water Fight sims: whole exchanges played out on the world, for the numbers
// behind three balance rules. Each prints its table (run with
// `--reporter verbose --silent=false` to read them) and checks the rule holds.
//
// - Aim: the assist bends a drop to meet a moving rival where they will be, so
//   a rival running across the stream is hit like one running away, a lead by
//   hand is kept, and only a change of direction dodges.
// - Paving: no refilling while Squirt is held, so a tank still runs dry on a
//   fountain; the refill chime plays once per real refill.
// - Spawns: start spots spread out, and nobody squirts in the first moment of a
//   round, so nobody is soaked before they can move.
//
// Before these fixes (for the record): a strafer at 150 / 250 / 350 px took
// 4 / 0 / 0 drops of a tank, a 10° lead 28 / 0 / 4; holding Squirt on the paving
// for 10 s fired 160 drops with 160 chimes; the closest start spots were 384 /
// 256 / 256 / 208 / 208 px apart at 4 / 6 / 8 / 10 / 12 players, and a player
// who took a second to find themselves had 10 / 26 / 26 / 24 / 28 soak of 28.

import { describe, expect, it } from 'vitest';

import { OPEN, PAVING_R, TILE, makeGarden } from '../../client/src/games/water-fight/garden.ts';
import type { Garden } from '../../client/src/games/water-fight/garden.ts';
import { DROP_R, NOZZLE, PLAYER_R, RANGE, SOAK_OUT, START_CALM_MS, TANK, World } from '../../client/src/games/water-fight/world.ts';
import type { Soaker, WorldEvents } from '../../client/src/games/water-fight/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { Vec2 } from '../../client/src/sdk/helpers.ts';

const DT = 1 / 60;
const STEP = 1000 / 60;
/** How far a drop reaches a standing rival's middle: from the nozzle, its flight, both radii. */
const REACH = NOZZLE + RANGE + PLAYER_R + DROP_R;

function openGarden(fountains: Vec2[] = []): Garden {
  const cols = 26;
  const rows = 13;
  return { cols, rows, w: cols * TILE, h: rows * TILE, cells: new Uint8Array(cols * rows).fill(OPEN), fountains, spawns: [] };
}

function makeSim(garden: Garden) {
  const log = { hits: new Map<string, number>(), pickups: 0, tanks: 0 };
  const events: WorldEvents = {
    hit: (target) => void log.hits.set(target.id, (log.hits.get(target.id) ?? 0) + 1),
    soaked() {},
    tank: () => void (log.tanks += 1),
    dried() {},
    sound(name) {
      if (name === 'pickup') log.pickups += 1;
    },
  };
  const world = new World(garden, events, createRandom(11));
  const fired = new Set<object>();
  let now = 1000;
  return {
    world,
    log,
    get now() {
      return now;
    },
    /** Drops that have left a squirter so far. */
    fired: () => fired.size,
    /** Steps the world for `ms`, calling `each` (with the time so far) before every step. */
    run(ms: number, each?: (t: number) => void): void {
      const from = now;
      for (let t = 0; t < ms - 1e-6; t += STEP) {
        each?.(now - from);
        now += STEP;
        world.step(DT, now);
        for (const d of world.drops) fired.add(d);
      }
    },
  };
}

const angleTo = (a: Vec2, b: Vec2): number => Math.atan2(b.y - a.y, b.x - a.x);

// ---------------------------------------------------------------------------
// Aim
// ---------------------------------------------------------------------------

type Move = 'stand' | 'strafe' | 'zigzag' | 'flee' | 'chased';

/**
 * One full tank at a rival `d` away. The shooter points straight at where the
 * rival is now (plus `lead` degrees towards where they are going), as a thumb
 * on a stick would, and stands still, except against `chased`, when it walks
 * after them. The rival stands, runs across the stream at full speed, zigzags
 * across it (turning every half second), or runs straight away. Returns the
 * drops that landed (28 soaks them through, and then no more count).
 */
function tankAt(d: number, move: Move, lead = 0): number {
  const sim = makeSim(openGarden());
  const { world } = sim;
  const across = move === 'strafe' || move === 'zigzag';
  // Across: the rival runs along x, d above the shooter. Away: along x, d ahead of it.
  const a = across ? world.addSoaker('a', 832, 790, 0) : world.addSoaker('a', 200, 416, 0);
  const b = across ? world.addSoaker('b', move === 'strafe' ? 832 - 300 : 832, 790 - d, 0) : world.addSoaker('b', 200 + d, 416, 0);
  const stick = (t: number): number => (move === 'stand' ? 0 : move === 'zigzag' ? (Math.floor(t / 500) % 2 === 0 ? 1 : -1) : 1);
  world.press(a, sim.now);
  sim.run(2700, (t) => {
    world.walk(b, stick(t), 0, DT);
    const towards = angleTo(a, b);
    // Towards where the rival is heading, as seen from the shooter.
    const side = Math.sign(-Math.sin(towards) * b.vx);
    if (move === 'chased') world.walk(a, Math.cos(towards), Math.sin(towards), DT);
    a.facing = towards + side * ((lead * Math.PI) / 180);
  });
  return sim.log.hits.get('b') ?? 0;
}

describe('Water Fight sims: aim', () => {
  it('meets a rival running across the stream, keeps a lead by hand, and a zigzag still dodges', () => {
    const at = [150, 250, 350];
    const table: Record<string, number[]> = {};
    for (const [name, move, lead] of [
      ['stand', 'stand', 0],
      ['flee', 'flee', 0],
      ['flee, chased', 'chased', 0],
      ['strafe', 'strafe', 0],
      ['strafe, lead 10°', 'strafe', 10],
      ['zigzag', 'zigzag', 0],
    ] as const) {
      table[name] = at.map((d) => tankAt(d, move, lead));
    }
    console.log(
      `aim: drops landed of a tank of ${TANK} (${SOAK_OUT} is soaked through), at ${at.join(' / ')} px\n` +
        Object.entries(table)
          .map(([name, row]) => `${name.padEnd(18)} ${row.map((n) => String(n).padStart(4)).join(' ')}`)
          .join('\n'),
    );
    // A standing rival is soaked through by one tank anywhere in range.
    expect(table.stand).toEqual([SOAK_OUT, SOAK_OUT, SOAK_OUT]);
    // Running straight across the stream no longer dodges it (it was 4 / 0 / 0).
    for (const n of table.strafe!) expect(n).toBeGreaterThanOrEqual(20);
    // A lead by hand inside the assist is kept, not pulled back (it was 28 / 0 / 4).
    for (const n of table['strafe, lead 10°']!) expect(n).toBeGreaterThanOrEqual(20);
    // Turning about still beats the stream at range.
    expect(table.zigzag![2]!).toBeLessThan(table.strafe![2]!);
    expect(table.zigzag![2]!).toBeLessThan(SOAK_OUT / 2);
    // A runner gets away from a shooter who stands; one who chases with Squirt held soaks them up close.
    expect(table.flee![2]!).toBeLessThan(SOAK_OUT / 2);
    expect(table['flee, chased']![0]!).toBeGreaterThan(table.flee![0]!);
  });
});

// ---------------------------------------------------------------------------
// Paving
// ---------------------------------------------------------------------------

describe('Water Fight sims: paving', () => {
  it('runs a tank dry on the paving while Squirt is held, and chimes once per refill', () => {
    const f = { x: 800, y: 416 };
    const sim = makeSim(openGarden([f]));
    const a = sim.world.addSoaker('a', f.x + PAVING_R - 10, f.y, 0);
    sim.world.press(a, sim.now);
    sim.run(10_000);
    const held = { drops: sim.fired(), pickups: sim.log.pickups, tanks: sim.log.tanks, water: Math.floor(a.water) };
    sim.world.hold(a, false);
    sim.run(2000);
    const after = { pickups: sim.log.pickups - held.pickups, water: a.water };
    // Taps: three drops (still a full row of pips), then six (one pip down), letting go between.
    const taps: number[] = [];
    for (const n of [3, 6]) {
      const before = sim.log.pickups;
      sim.world.press(a, sim.now);
      sim.world.hold(a, true);
      sim.run(((n - 1) * 1000) / 16 + 1);
      sim.world.hold(a, false);
      sim.run(1500);
      expect(a.water).toBe(TANK);
      taps.push(sim.log.pickups - before);
    }
    console.log(
      `paving: Squirt held 10 s on the paving: ${held.drops} drops, ${held.pickups} chimes, ${held.tanks} tank changes, ${held.water} left; ` +
        `let go: ${after.pickups} chime, tank ${after.water}; a 3-drop tap: ${taps[0]} chime; a 6-drop tap: ${taps[1]}`,
    );
    // One tank's worth (it was 160 drops and 160 chimes), then empty until Squirt is let go.
    expect(held).toEqual({ drops: TANK, pickups: 0, tanks: 8, water: 0 });
    expect(after).toEqual({ pickups: 1, water: TANK });
    expect(taps).toEqual([0, 1]);
  });
});

// ---------------------------------------------------------------------------
// Spawns
// ---------------------------------------------------------------------------

/** The start spots a round of `n` uses, as the host fills them. */
const spotsFor = (garden: Garden, n: number): Vec2[] => Array.from({ length: n }, (_, i) => garden.spawns[i % garden.spawns.length]!);

function gapsOf(spots: Vec2[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) out.push(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y));
  return out;
}

/**
 * A round's start, as the host makes it: everyone on their spot facing the
 * middle, and the calm. Everyone but `slow` turns to their nearest rival at GO
 * and holds Squirt; `slow` stands for `ms` finding themselves on the TV.
 * Returns the soak `slow` has taken by then.
 */
function slowStart(garden: Garden, n: number, slow: number, ms: number): number {
  const sim = makeSim(garden);
  const { world } = sim;
  const centre = { x: garden.w / 2, y: garden.h / 2 };
  const players: Soaker[] = spotsFor(garden, n).map((s, i) => world.addSoaker(`p${i}`, s.x, s.y, angleTo(s, centre)));
  world.calmUntil = sim.now + START_CALM_MS;
  const hunters = players.filter((_, i) => i !== slow);
  sim.run(ms, () => {
    for (const p of hunters) {
      let best: Soaker | null = null;
      for (const q of players) {
        if (q === p || q.out) continue;
        if (!best || Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = q;
      }
      if (best) p.facing = angleTo(p, best);
      world.hold(p, true);
    }
  });
  return players[slow]!.soak;
}

describe('Water Fight sims: spawns', () => {
  it('starts players apart, and nobody is soaked before they can move', () => {
    const lines: string[] = [];
    const results: { n: number; closest: number; soakAt1: number; soakAt2: number }[] = [];
    const seeds = 8;
    for (const n of [4, 6, 8, 10, 12]) {
      let closest = Infinity;
      let inRange = 0;
      let inReach = 0;
      let soakAt1 = 0;
      let soakAt2 = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const garden = makeGarden(createRandom(seed), n);
        const gaps = gapsOf(spotsFor(garden, n));
        closest = Math.min(closest, ...gaps);
        inRange += gaps.filter((g) => g < RANGE).length;
        inReach += gaps.filter((g) => g < REACH).length;
        for (let slow = 0; slow < n; slow++) {
          soakAt1 = Math.max(soakAt1, slowStart(garden, n, slow, 1000));
          if (seed <= 2) soakAt2 = Math.max(soakAt2, slowStart(garden, n, slow, 2000));
        }
      }
      lines.push(
        `${String(n).padStart(2)} players: closest ${Math.round(closest)} px; pairs under ${RANGE} px ${(inRange / seeds).toFixed(0)}, ` +
          `under ${Math.round(REACH)} px ${(inReach / seeds).toFixed(0)}; worst soak standing 1 s ${soakAt1.toFixed(0)}, 2 s ${soakAt2.toFixed(0)} of ${SOAK_OUT}`,
      );
      results.push({ n, closest, soakAt1, soakAt2 });
    }
    console.log(`spawns (calm ${START_CALM_MS} ms):\n${lines.join('\n')}`);
    for (const { n, closest, soakAt1, soakAt2 } of results) {
      // Spread out (it was 208 px at 10 and 12 players, 256 at 6 and 8).
      expect(closest).toBeGreaterThanOrEqual(n <= 6 ? REACH : 300);
      // Nobody squirts during the calm: a second to find yourself costs nothing.
      expect(soakAt1).toBe(0);
      // Even standing still for two seconds, nobody is anywhere near soaked through.
      expect(soakAt2).toBeLessThan(SOAK_OUT / 2);
    }
  });
});

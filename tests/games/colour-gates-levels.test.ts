// Every level version is solved by a scripted run on the real rules and the
// platform kit's world. A script is a list of moves: a member walks to a
// column (jumping when a wall is in the way) and the run waits until they are
// there, standing; or the run waits a while (for a lift). At the end the whole
// crew must be in the exit, and every member must have held the way open for
// someone at least once, so no level can be finished by one player.

import { describe, expect, it } from 'vitest';

import { LEVELS } from '../../client/src/games/colour-gates/levels.ts';
import type { CrewSize } from '../../client/src/games/colour-gates/levels.ts';
import { createCopy, stepCopy } from '../../client/src/games/colour-gates/rules.ts';
import type { Copy, CopyEvent } from '../../client/src/games/colour-gates/rules.ts';
import { TILE, getBody, overlaps, requestJump } from '../../client/src/games/_platform-kit/index.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

type Who = 'A' | 'B' | 'C' | 'D';
type Move = readonly [Who, number] | readonly ['wait', number];

const SOLUTIONS: Record<string, Record<CrewSize, readonly Move[]>> = {
  Leapfrog: {
    2: [['B', 5], ['A', 15], ['B', 19], ['A', 20]],
    3: [['B', 5], ['A', 11], ['B', 13], ['C', 18], ['A', 20], ['B', 21], ['C', 21]],
    4: [['B', 5], ['A', 10], ['B', 12], ['C', 16], ['D', 20], ['A', 21], ['B', 22], ['C', 22], ['D', 21]],
  },
  Lift: {
    2: [['B', 2], ['A', 19], ['wait', 2000], ['B', 5], ['A', 14], ['B', 11], ['wait', 2000], ['A', 7], ['B', 6]],
    3: [
      ['B', 2], ['C', 2], ['A', 19], ['wait', 2000], ['B', 4], ['C', 4], ['A', 14], ['B', 5], ['wait', 2000],
      ['A', 11], ['C', 9], ['A', 8], ['B', 7], ['C', 8],
    ],
    4: [
      ['B', 2], ['C', 2], ['D', 11], ['A', 20], ['wait', 2000], ['B', 4], ['C', 4], ['A', 14], ['D', 14], ['B', 5],
      ['wait', 2000], ['A', 11], ['D', 12], ['C', 9], ['A', 8], ['B', 7], ['D', 8], ['C', 8],
    ],
  },
  Trapdoors: {
    2: [['B', 21], ['A', 14], ['wait', 1700], ['B', 19], ['A', 17], ['B', 18]],
    3: [
      ['A', 12], ['B', 13], ['C', 21], ['A', 13], ['wait', 1700], ['C', 20], ['A', 12], ['wait', 2300], ['B', 21],
      ['A', 13], ['wait', 1700], ['B', 20], ['C', 19], ['A', 17], ['B', 18], ['C', 18],
    ],
    4: [
      ['B', 13], ['C', 21], ['D', 22], ['B', 21], ['A', 14], ['wait', 1700], ['C', 19], ['D', 20], ['B', 17],
      ['A', 16], ['C', 17], ['D', 16],
    ],
  },
  Swap: {
    2: [['A', 4], ['B', 15], ['A', 3], ['wait', 2700], ['B', 13], ['A', 4], ['wait', 2000], ['B', 10], ['A', 7], ['B', 8]],
    3: [
      ['A', 4], ['B', 15], ['C', 15], ['A', 3], ['wait', 2700], ['B', 13], ['A', 4], ['wait', 2000], ['B', 10],
      ['C', 16], ['A', 7], ['B', 8], ['C', 8],
    ],
    4: [
      ['A', 3], ['B', 15], ['C', 15], ['A', 2], ['wait', 2700], ['B', 13], ['A', 3], ['wait', 2000], ['D', 4],
      ['B', 10], ['C', 16], ['A', 7], ['D', 8], ['B', 8], ['C', 8],
    ],
  },
  Tower: {
    2: [
      ['B', 1], ['A', 5], ['wait', 1300], ['B', 3], ['A', 21], ['B', 9], ['wait', 1300], ['A', 19], ['B', 5],
      ['wait', 1700], ['A', 14], ['wait', 1300], ['B', 7], ['A', 17], ['B', 8], ['wait', 1300], ['A', 12], ['B', 11],
    ],
    3: [
      ['B', 1], ['C', 1], ['A', 5], ['wait', 1300], ['B', 3], ['C', 3], ['A', 21], ['B', 9], ['wait', 1300],
      ['A', 19], ['B', 5], ['C', 5], ['wait', 1700], ['A', 14], ['wait', 1300], ['B', 7], ['C', 7], ['A', 17],
      ['B', 8], ['wait', 1300], ['A', 16], ['C', 13], ['A', 12], ['B', 11], ['C', 12],
    ],
    4: [
      ['B', 1], ['C', 1], ['D', 17], ['A', 5], ['wait', 1300], ['B', 3], ['C', 3], ['A', 21], ['D', 21], ['B', 9],
      ['wait', 1300], ['A', 19], ['D', 19], ['B', 5], ['C', 5], ['wait', 1700], ['A', 14], ['wait', 1300], ['B', 7],
      ['C', 7], ['A', 17], ['D', 17], ['B', 8], ['wait', 1300], ['A', 16], ['D', 16], ['C', 13], ['A', 12], ['B', 11],
      ['D', 12], ['C', 12],
    ],
  },
};

const SLOT: Record<Who, number> = { A: 1, B: 2, C: 3, D: 4 };
const ARRIVE = 8;
const MOVE_LIMIT_MS = 15_000;

interface Run {
  copy: Copy;
  now: number;
  goals: Map<number, number>;
  events: CopyEvent[];
}

function steer(run: Run): void {
  for (const m of run.copy.members) {
    const body = getBody(run.copy.world, m.id);
    if (!body) continue;
    const goal = run.goals.get(m.slot);
    body.jumpHeld = true;
    if (goal === undefined) {
      body.move = 0;
      continue;
    }
    const dx = goal * TILE + TILE / 2 - body.x;
    body.move = Math.abs(dx) < 3 ? 0 : Math.max(-1, Math.min(1, dx / 30));
    const dir = Math.sign(dx);
    if (Math.abs(dx) > 3 && body.wall === dir && body.ground) requestJump(body);
  }
}

function tick(run: Run): void {
  steer(run);
  run.now += STEP_MS;
  run.events.push(...stepCopy(run.copy, STEP_MS, run.now));
}

function arrived(run: Run, slot: number): boolean {
  const m = run.copy.members.find((x) => x.slot === slot)!;
  const body = getBody(run.copy.world, m.id)!;
  return Math.abs(run.goals.get(slot)! * TILE + TILE / 2 - body.x) < ARRIVE && body.ground;
}

function solve(levelIndex: number, size: CrewSize, moves: readonly Move[]): Run {
  const crew = ['p1', 'p2', 'p3', 'p4'].slice(0, size);
  const run: Run = { copy: createCopy(crew, levelIndex, size), now: 0, goals: new Map(), events: [] };
  for (let i = 0; i < 30; i += 1) tick(run); // settle onto the floor
  moves.forEach((move, n) => {
    if (move[0] === 'wait') {
      for (let t = 0; t < move[1]; t += STEP_MS) tick(run);
      return;
    }
    const slot = SLOT[move[0]];
    run.goals.set(slot, move[1]);
    let t = 0;
    while (!arrived(run, slot)) {
      tick(run);
      t += STEP_MS;
      if (run.copy.cleared) break;
      if (t > MOVE_LIMIT_MS) {
        const body = getBody(run.copy.world, `p${slot}`)!;
        throw new Error(`move ${n} (${move[0]} to col ${move[1]}) stuck at col ${(body.x / TILE).toFixed(2)}, row ${(body.y / TILE).toFixed(2)}`);
      }
    }
  });
  for (let t = 0; t < 4000 && !run.copy.cleared; t += STEP_MS) tick(run);
  return run;
}

describe('Colour Gates levels can be solved, and need everyone', () => {
  LEVELS.forEach((set, levelIndex) => {
    for (const size of [2, 3, 4] as const) {
      it(`${set.name} for ${size}`, () => {
        const script = SOLUTIONS[set.name]?.[size];
        expect(script, 'a script').toBeDefined();
        const run = solve(levelIndex, size, script!);
        expect(run.copy.cleared, 'cleared').toBe(true);
        const helpers = new Set(run.events.filter((e) => e.type === 'help').map((e) => (e as { helper: string }).helper));
        for (const m of run.copy.members) expect(helpers.has(m.id), `${m.id} held the way for someone`).toBe(true);
      });
    }
  });
});

describe('Colour Gates rules', () => {
  const settle = (copy: Copy, ms: number, from = 0): number => {
    let now = from;
    for (let t = 0; t < ms; t += STEP_MS) {
      now += STEP_MS;
      stepCopy(copy, STEP_MS, now);
    }
    return now;
  };

  it('keeps a gate shut for others, open for its owner, and open for all while its plate is held', () => {
    const copy = createCopy(['p1', 'p2'], 0, 2);
    const a = getBody(copy.world, 'p1')!;
    const tile = copy.level.tiles.types.find((t) => t.tag === '2')!;
    const solidFor = copy.world.hooks.solidFor!;
    const b = getBody(copy.world, 'p2')!;
    expect(solidFor(a, tile, 12, 5)).toBeUndefined();
    expect(solidFor(b, tile, 12, 5)).toBe('empty');
    copy.open[2] = true;
    expect(solidFor(a, tile, 12, 5)).toBe('empty');
  });

  it('presses a plate only under its owner, and lets go a moment after', () => {
    const copy = createCopy(['p1', 'p2'], 0, 2);
    let now = settle(copy, 500);
    const plate = copy.plates.find((p) => p.props['slot'] === 2)!;
    const a = getBody(copy.world, 'p1')!;
    a.x = plate.x;
    now = settle(copy, 200, now);
    expect(copy.held[2]).toBe(false);
    const b = getBody(copy.world, 'p2')!;
    b.x = plate.x;
    b.px = plate.x;
    const events: CopyEvent[] = [];
    for (let t = 0; t < 200; t += STEP_MS) events.push(...stepCopy(copy, STEP_MS, (now += STEP_MS)));
    expect(copy.held[2]).toBe(true);
    expect(copy.open[2]).toBe(true);
    expect(events).toContainEqual({ type: 'plate', slot: 2, on: true });
    b.x = plate.x - 3 * TILE;
    b.px = b.x;
    stepCopy(copy, STEP_MS, (now += STEP_MS));
    expect(copy.held[2]).toBe(true);
    now = settle(copy, 200, now);
    expect(copy.held[2]).toBe(false);
  });

  it('never shuts a gate on someone standing in it', () => {
    const copy = createCopy(['p1', 'p2'], 0, 2);
    let now = settle(copy, 300);
    copy.pressedAt[2] = now;
    now = settle(copy, 50, now);
    expect(copy.open[2]).toBe(true);
    const gate = copy.gates[2]!.find((r) => r.y > 8 * TILE)!;
    const a = getBody(copy.world, 'p1')!;
    a.x = gate.x + gate.w / 2;
    a.px = a.x;
    now = settle(copy, 400, now);
    expect(copy.held[2]).toBe(false);
    expect(copy.open[2]).toBe(true);
    a.x = gate.x + gate.w * 2;
    a.px = a.x;
    settle(copy, 50, now);
    expect(copy.open[2]).toBe(false);
  });

  it('resets on more than half the awake crew, and votes run out', async () => {
    const { castVote, setAsleep, votesNeeded } = await import('../../client/src/games/colour-gates/rules.ts');
    const copy = createCopy(['p1', 'p2', 'p3'], 0, 3);
    settle(copy, 300);
    getBody(copy.world, 'p1')!.x += 3 * TILE;
    expect(votesNeeded(copy)).toBe(2);
    expect(castVote(copy, 'p1', 1000)).toEqual({ votes: 1, needed: 2, reset: false });
    expect(castVote(copy, 'p2', 12_000).reset).toBe(false);
    const r = castVote(copy, 'p3', 13_000);
    expect(r.reset).toBe(true);
    expect(getBody(copy.world, 'p1')!.x).toBeLessThan(4 * TILE);
    setAsleep(copy, 'p3', true, 14_000);
    expect(votesNeeded(copy)).toBe(2);
    setAsleep(copy, 'p2', true, 14_000);
    expect(votesNeeded(copy)).toBe(1);
  });

  it('opens a gone member\'s gates for everyone and stops waiting for them at the exit', async () => {
    const { removeMember, counted } = await import('../../client/src/games/colour-gates/rules.ts');
    const copy = createCopy(['p1', 'p2'], 0, 2);
    removeMember(copy, 'p2');
    expect(getBody(copy.world, 'p2')).toBeUndefined();
    settle(copy, 100);
    expect(copy.neutral[2]).toBe(true);
    expect(copy.open[2]).toBe(true);
    expect(counted(copy).map((m) => m.id)).toEqual(['p1']);
  });

  it('keeps a sleeper\'s colour: their gates stay theirs and the exit waits for them, however long they sleep', async () => {
    const { setAsleep, counted } = await import('../../client/src/games/colour-gates/rules.ts');
    const copy = createCopy(['p1', 'p2'], 0, 2);
    setAsleep(copy, 'p2', true, 0);
    const now = settle(copy, 60_000);
    expect(copy.neutral[2]).toBe(false);
    expect(copy.open[2]).toBe(false);
    expect(counted(copy).map((m) => m.id)).toEqual(['p1', 'p2']);
    // p1 alone on p2's plate does nothing: it is still p2's.
    const plate = copy.plateRects[copy.plates.findIndex((p) => Number(p.props['slot']) === 2)]!;
    const b1 = getBody(copy.world, 'p1')!;
    b1.x = b1.px = plate.x + plate.w / 2;
    settle(copy, 500, now);
    expect(overlaps(b1, plate)).toBe(true);
    expect(copy.held[2]).toBe(false);
  });

  it('lets lifts rise under a rider once someone has left the crew, not for sleepers', async () => {
    const { removeMember, setAsleep } = await import('../../client/src/games/colour-gates/rules.ts');
    const LIFT = 1;
    /** How far the first lift rose with p1 riding it for 3 s. */
    const rise = (copy: ReturnType<typeof createCopy>): number => {
      let now = settle(copy, 300);
      const lift = copy.world.state.platforms[0]!;
      const rest = lift.y;
      const b = getBody(copy.world, 'p1')!;
      b.x = b.px = lift.x + lift.w / 2;
      b.y = b.py = lift.y - b.h / 2 - 1;
      now = settle(copy, 3000, now);
      return rest - lift.y;
    };
    const asleep = createCopy(['p1', 'p2'], LIFT, 2);
    setAsleep(asleep, 'p2', true, 0);
    expect(rise(asleep)).toBeCloseTo(0, 0);
    const kicked = createCopy(['p1', 'p2'], LIFT, 2);
    removeMember(kicked, 'p2');
    expect(rise(kicked)).toBeGreaterThan(2 * TILE);
    const three = createCopy(['p1', 'p2', 'p3'], LIFT, 3);
    removeMember(three, 'p3');
    expect(rise(three)).toBeGreaterThan(2 * TILE);
    const full = createCopy(['p1', 'p2', 'p3'], LIFT, 3);
    expect(rise(full)).toBeCloseTo(0, 0);
  });
});

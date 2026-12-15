// Heavy & Light's rooms: every version (crews of 2, 3 and 4) is valid level
// data, and can be solved, shown by a scripted run through the real rules.
// Each crew member follows a short script (walk to a column, jump towards
// one, wait for something to be pressed); the room must clear in time.

import { describe, expect, it } from 'vitest';

import { TILE, getBody, requestJump, teleport, thingRect, validateLevel } from '../../client/src/games/_platform-kit/index.ts';
import type { Body } from '../../client/src/games/_platform-kit/index.ts';
import { rolesFor } from '../../client/src/games/heavy-and-light/crews.ts';
import { HL_THING_TYPES, ROOMS, ROOM_COLS, ROOM_ROWS, levelFor } from '../../client/src/games/heavy-and-light/levels.ts';
import { TILESET, buildRoom, stepRoom } from '../../client/src/games/heavy-and-light/room.ts';
import type { CrewRoom, Member } from '../../client/src/games/heavy-and-light/room.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

// ---------------------------------------------------------------------------
// The script runner
// ---------------------------------------------------------------------------

type Check = (room: CrewRoom) => boolean;
type Step =
  /** Walk to the centre of a column (a number) or of the door. */
  | { go: number | 'door' }
  /** Jump, holding it, steering towards a column; done once landed and there. */
  | { jump: number }
  /** Run towards `to`, jump on reaching `at` (a column, centre), done once landed at `to`. */
  | { leap: number; to: number }
  /** Stand still until something is true. */
  | { until: Check }
  /** Stand still this long. */
  | { wait: number };

const go = (col: number | 'door'): Step => ({ go: col });
const jump = (col: number): Step => ({ jump: col });
const leap = (at: number, to: number): Step => ({ leap: at, to });
const until = (check: Check): Step => ({ until: check });
const wait = (ms: number): Step => ({ wait: ms });
const pressed = (...ids: string[]): Step => until((r) => ids.every((id) => r.pressed.has(id)));
const open = (...ids: string[]): Step => until((r) => ids.every((id) => r.on.has(id)));
const inDoor = (...ids: string[]): Step => until((r) => ids.every((id) => r.inside.has(id)));
const door: Step = go('door');

interface Runner {
  steps: Step[];
  at: number;
  started: boolean;
  left: number;
  airborne: boolean;
}

const centre = (col: number): number => (col + 0.5) * TILE;

/** Plays one step of a member's script. True when the step is done. */
function drive(room: CrewRoom, body: Body, r: Runner, dtMs: number): boolean {
  const step = r.steps[r.at];
  body.move = 0;
  body.jumpHeld = false;
  if (!step) return false;
  if ('wait' in step) {
    if (!r.started) r.left = step.wait;
    r.started = true;
    r.left -= dtMs;
    return r.left <= 0;
  }
  if ('until' in step) return step.until(room);
  if ('go' in step) {
    const x = step.go === 'door' ? room.door.x : centre(step.go);
    const dx = x - body.x;
    if (Math.abs(dx) < 6 && Math.abs(body.vx) < 40 && (body.ground || body.zones.length > 0)) return true;
    body.move = Math.max(-1, Math.min(1, dx / 24));
    return false;
  }
  if ('leap' in step) {
    const x = centre(step.to);
    const dx = x - body.x;
    body.move = Math.abs(dx) < 6 ? 0 : Math.sign(dx);
    if (!r.started && body.ground && Math.sign(dx) * (body.x - centre(step.leap)) >= 0) {
      r.started = true;
      requestJump(body);
    }
    if (!r.started) return false;
    body.jumpHeld = !r.airborne || !body.ground;
    if (!body.ground) r.airborne = true;
    if (r.airborne && body.ground) body.move = Math.abs(dx) < 6 ? 0 : Math.max(-1, Math.min(1, dx / 24));
    return r.airborne && body.ground && Math.abs(dx) < 6;
  }
  // A jump: press once, hold, steer; done once it has been in the air, landed, and walked to the column.
  const x = centre(step.jump);
  const dx = x - body.x;
  if (!r.started) {
    r.started = true;
    r.airborne = false;
    requestJump(body);
  }
  body.jumpHeld = !r.airborne || !body.ground;
  body.move = Math.abs(dx) < 6 ? 0 : Math.max(-1, Math.min(1, dx / 24));
  if (!body.ground) r.airborne = true;
  // Landed short against something: try again.
  if (r.airborne && body.ground && Math.abs(dx) >= 6 && body.wall !== 0) r.started = false;
  return r.airborne && body.ground && Math.abs(dx) < 6;
}

/**
 * Runs the scripts (by member, in crew order) until the room clears or
 * `limitMs` passes. Returns how long it took, or throws with where each
 * member's script got stuck.
 */
function solve(room: CrewRoom, scripts: Step[][], limitMs = 90_000): number {
  const runners: Runner[] = scripts.map((steps) => ({ steps, at: 0, started: false, left: 0, airborne: false }));
  let t = 0;
  while (t < limitMs) {
    room.members.forEach((m, i) => {
      const body = getBody(room.world, m.id);
      const r = runners[i];
      if (!body || !r) return;
      if (!body.active) {
        body.move = 0;
        return;
      }
      if (drive(room, body, r, STEP_MS)) {
        r.at += 1;
        r.started = false;
      }
    });
    stepRoom(room, STEP_MS, () => true);
    t += STEP_MS;
    if (room.cleared) return t;
  }
  const where = room.members
    .map((m, i) => {
      const b = getBody(room.world, m.id)!;
      return `${m.id} at step ${runners[i]!.at} (${(b.x / TILE).toFixed(2)}, ${(b.y / TILE).toFixed(2)}) ground ${b.ground}`;
    })
    .join('; ');
  const lifts = room.world.state.platforms.map((p) => `${p.id} (${(p.x / TILE).toFixed(2)}, ${(p.y / TILE).toFixed(2)})`).join(', ');
  throw new Error(`${room.name} (${room.members.length}) not cleared: ${where}; pressed ${[...room.pressed].join(',')}; on ${[...room.on].join(',')}; lifts ${lifts}`);
}

/** Members in crew order: H1, H2 for Heavies and L1, L2 for Lights, in the order given. */
function crew(...roles: ('H' | 'L')[]): Member[] {
  let h = 0;
  let l = 0;
  return roles.map((r) => (r === 'H' ? { id: `H${++h}`, role: 'heavy' } : { id: `L${++l}`, role: 'light' }));
}

// ---------------------------------------------------------------------------
// The level data
// ---------------------------------------------------------------------------

describe('Heavy & Light rooms', () => {
  it('has six rooms, each 20 by 10', () => {
    expect(ROOMS).toHaveLength(6);
    for (const room of ROOMS) {
      expect(room.source.grid).toHaveLength(ROOM_ROWS);
      for (const row of room.source.grid) expect(row).toHaveLength(ROOM_COLS);
    }
  });

  for (const [i, room] of ROOMS.entries()) {
    for (const size of [2, 3, 4]) {
      it(`${i + 1}. ${room.name}, crew of ${size}: valid, with a door and four spawns`, () => {
        const source = levelFor(room.source, size);
        expect(validateLevel(source, { tiles: TILESET, spawns: 4, require: ['exit', 'plate', 'switch', 'lamp'], types: HL_THING_TYPES })).toEqual([]);
      });
    }
  }

  it('adds pieces for bigger crews, and drops their links for smaller ones', () => {
    const two = levelFor(ROOMS[0]!.source, 2);
    const four = levelFor(ROOMS[0]!.source, 4);
    expect(two.grid.join('')).not.toContain('m');
    expect(four.grid.join('')).toContain('m');
    expect(two.links!.some(([from]) => from === 'b')).toBe(false);
    expect(four.links!.some(([from]) => from === 'b')).toBe(true);
    // The other characters stay put.
    expect(two.grid[8]!.indexOf('a')).toBe(four.grid[8]!.indexOf('a'));
  });

  it('clears a room only with every awake member in the door, never one alone', () => {
    for (const i of ROOMS.keys()) {
      const room = buildRoom(i, crew('H', 'L', 'L'), 1);
      const d = thingRect(room.door);
      const put = (id: string): void => {
        const b = getBody(room.world, id)!;
        teleport(b, d.x + d.w / 2, d.y + d.h - b.h / 2 - 1);
      };
      const run = (awake: (id: string) => boolean, ms = 300): void => {
        for (let t = 0; t < ms; t += STEP_MS) stepRoom(room, STEP_MS, awake);
      };
      put('L1');
      run(() => true);
      expect(room.inside.has('L1')).toBe(true);
      expect(room.cleared).toBe(false);
      put('H1');
      run(() => true);
      expect(room.cleared).toBe(false);
      // L2's phone has gone: the door doesn't wait for a sleeper.
      run((id) => id !== 'L2');
      expect(room.cleared).toBe(true);
    }
  });

  it('keeps plates at least two cells apart, so one Heavy never presses two', () => {
    for (const room of ROOMS) {
      const level = buildRoom(ROOMS.indexOf(room), crew('H', 'H', 'L', 'L'), 1).level;
      const plates = level.things.filter((t) => t.type === 'plate');
      for (const a of plates) for (const b of plates) if (a !== b && a.row === b.row) expect(Math.abs(a.col - b.col)).toBeGreaterThanOrEqual(2);
    }
  });
});

// ---------------------------------------------------------------------------
// Scripted runs, one per room and crew size
// ---------------------------------------------------------------------------

/** The kit pieces a room needs that are still to come: flip each when it lands. */
const KIT = { movers: true, stand: true, push: true };

const bodyOf = (r: CrewRoom, id: string): Body => getBody(r.world, id)!;
/** The member stands near a column's centre. */
const near = (id: string, col: number): Check => (r) => Math.abs(bodyOf(r, id).x - centre(col)) < 10 && bodyOf(r, id).ground;
/** The member stands on a mover (a lift) or another body. */
const riding = (id: string, on: string): Check => (r) => bodyOf(r, id).supportId === on;
/** A lift is still at its stop (0: where it starts, 1: where power sends it). */
const liftAt = (id: string, stop: 0 | 1): Check => (r) => {
  const p = r.world.state.platforms.find((q) => q.id === id);
  const at = p?.stops[stop];
  return !!p && !!at && Math.abs(p.x - at.x) < 1 && Math.abs(p.y - at.y) < 1;
};
const lifted = (id: string): Check => liftAt(id, 1);
/** These members are above a height (in tiles from the top), or below it. */
const above = (...ids: string[]): Check => (r) => ids.every((id) => bodyOf(r, id).y < 5 * TILE);
const below = (...ids: string[]): Check => (r) => ids.every((id) => bodyOf(r, id).y > 6 * TILE);
/** These Lights stand on the top floor. */
const up = (...ids: string[]): Check => (r) => ids.every((id) => bodyOf(r, id).y < 3 * TILE && bodyOf(r, id).ground);

interface Run {
  room: number;
  roles: ('H' | 'L')[];
  scripts: Step[][];
  needs?: keyof typeof KIT;
}

const RUNS: Run[] = [
  // 1. Hold Open
  {
    room: 0,
    roles: ['H', 'L'],
    scripts: [
      [go(5), pressed('k'), door],
      [pressed('a'), go(10), jump(12), inDoor('H1'), door],
    ],
  },
  {
    room: 0,
    roles: ['H', 'L', 'L'],
    scripts: [
      [go(5), pressed('k', 'n'), door],
      [go(6), jump(3), pressed('n'), go(10), jump(12), inDoor('H1'), door],
      [open('g1'), go(14), jump(16), inDoor('H1'), go(18), door],
    ],
  },
  {
    room: 0,
    roles: ['H', 'H', 'L', 'L'],
    scripts: [
      [go(5), pressed('k', 'n'), go(13), inDoor('H2'), door],
      [go(8), pressed('c'), door],
      [go(6), jump(3), pressed('n'), go(10), jump(12), inDoor('H1', 'H2'), door],
      [open('g1'), go(14), jump(16), inDoor('H1', 'H2'), go(18), door],
    ],
  },
  // 2. Crack Down
  {
    room: 1,
    roles: ['H', 'L'],
    scripts: [
      [pressed('k'), go(5.5), open('g1'), go(14), inDoor('L1'), door],
      [go(13), pressed('a'), go(17), door],
    ],
  },
  {
    room: 1,
    roles: ['H', 'L', 'L'],
    scripts: [
      [pressed('k', 'n'), go(5.5), open('g1'), go(14), inDoor('L1', 'L2'), door],
      [go(13), pressed('a'), go(17), door],
      [go(16), pressed('a'), wait(400), go(17), door],
    ],
  },
  {
    room: 1,
    roles: ['H', 'H', 'L', 'L'],
    scripts: [
      [pressed('k', 'n'), go(5.5), open('g1'), go(14), inDoor('L1', 'L2'), door],
      [pressed('k', 'n'), wait(1500), go(5.5), open('g1'), go(16), inDoor('L1', 'L2'), door],
      [go(13), pressed('a', 'b'), go(17), door],
      [go(16), pressed('a', 'b'), wait(400), go(17), door],
    ],
  },
  // 3. Lift Off: the Lights board the lift, a Heavy's plate sends it up; they
  // hold the bridge for the Heavies, then come down and leap the pit.
  {
    room: 2,
    roles: ['H', 'L'],
    needs: 'movers',
    scripts: [
      [until(riding('L1', 'lift')), go(4.8), pressed('k'), door],
      [go(4), jump(7), until(lifted('lift')), go(9), inDoor('H1'), leap(13.3, 17.5), door],
    ],
  },
  {
    room: 2,
    roles: ['H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [until((r) => riding('L1', 'lift')(r) && riding('L2', 'lift')(r)), go(4.8), pressed('k', 'n'), door],
      [go(4), jump(7), until(lifted('lift')), go(9), inDoor('H1'), leap(13.3, 17.5), door],
      [go(3), jump(6), until(lifted('lift')), go(11), inDoor('H1'), wait(600), leap(13.3, 17.5), door],
    ],
  },
  {
    room: 2,
    roles: ['H', 'H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [until((r) => riding('L1', 'lift')(r) && riding('L2', 'lift')(r)), go(4.8), pressed('k', 'n'), door],
      [go(3), jump(7), go(8.3), pressed('k', 'n'), wait(800), door],
      [until(near('H2', 8.3)), go(4), jump(7), until(lifted('lift')), go(9), inDoor('H1', 'H2'), leap(13.3, 17.5), door],
      [until(near('H2', 8.3)), go(3), jump(6), until(lifted('lift')), go(11), inDoor('H1', 'H2'), wait(600), leap(13.3, 17.5), door],
    ],
  },
  // 4. Vent Run
  {
    room: 3,
    roles: ['H', 'L'],
    scripts: [
      [go(5), pressed('k'), go(11), inDoor('L1'), door],
      [pressed('a'), go(5), jump(7), go(10), pressed('b'), go(15), door],
    ],
  },
  {
    room: 3,
    roles: ['H', 'L', 'L'],
    scripts: [
      [go(5), pressed('k', 'n'), go(11), inDoor('L1', 'L2'), door],
      [pressed('a'), go(5), jump(7), go(10), pressed('b'), go(15), door],
      [pressed('a'), wait(300), go(5), jump(7), go(13), pressed('b'), wait(400), go(15), door],
    ],
  },
  {
    room: 3,
    roles: ['H', 'H', 'L', 'L'],
    scripts: [
      [go(5), pressed('k', 'n'), go(11), inDoor('L1', 'L2'), door],
      [go(7), pressed('k', 'n'), go(14), inDoor('L1', 'L2'), door],
      [pressed('a', 'c'), go(5), jump(7), go(10), pressed('b', 'd'), go(15), door],
      [pressed('a', 'c'), wait(300), go(5), jump(7), go(13), pressed('b', 'd'), wait(400), go(15), door],
    ],
  },
  // 5. Piggyback: Lights jump onto a Heavy's head and up to the switches; a
  // lone Heavy pushes the crate through the gate onto p and stands on q;
  // the Lights drop through the hatch.
  {
    room: 4,
    roles: ['H', 'L'],
    needs: 'push',
    scripts: [
      [go(3), until(above('L1')), pressed('k'), go(10.81), pressed('p'), go(9.5), jump(14), until(below('L1')), door],
      [until(near('H1', 3)), jump(3), jump(6), go(11), pressed('p', 'q'), go(15), door],
    ],
  },
  {
    room: 4,
    roles: ['H', 'L', 'L'],
    needs: 'push',
    scripts: [
      [go(3), until(above('L1', 'L2')), pressed('k', 'n'), go(10.81), pressed('p'), go(9.5), jump(14), until(below('L1', 'L2')), door],
      [until(near('H1', 3)), jump(3), jump(6), go(11), pressed('p', 'q'), go(15), door],
      [until((r) => near('H1', 3)(r) && above('L1')(r)), wait(300), jump(3), jump(6), go(14), pressed('p', 'q'), wait(400), go(15), door],
    ],
  },
  {
    room: 4,
    roles: ['H', 'H', 'L', 'L'],
    needs: 'stand',
    scripts: [
      [go(3), until(above('L1', 'L2')), pressed('k', 'n'), go(12), until(below('L1', 'L2')), door],
      [pressed('k', 'n'), go(14), until(below('L1', 'L2')), door],
      [until(near('H1', 3)), jump(3), jump(6), go(11), pressed('p', 'q'), go(15), door],
      [until((r) => near('H1', 3)(r) && above('L1')(r)), wait(300), jump(3), jump(6), go(14), pressed('p', 'q'), wait(400), go(15), door],
    ],
  },
  // 6. Top Floor: the fan carries the Lights up; the lift carries the Heavies.
  {
    room: 5,
    roles: ['H', 'L'],
    needs: 'movers',
    scripts: [
      [go(7), until((r) => bodyOf(r, 'L1').y < 3 * TILE && bodyOf(r, 'L1').ground), until(lifted('lift')), jump(10.5), until((r) => !r.on.has('lift')), until(liftAt('lift', 0)), go(15), door],
      [pressed('a'), go(5.5), until((r) => bodyOf(r, 'L1').y < 2.5 * TILE), go(8), until((r) => riding('H1', 'lift')(r)), go(9), wait(2500), go(15), door],
    ],
  },
  {
    room: 5,
    roles: ['H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [go(7), until(up('L1', 'L2')), until(lifted('lift')), jump(10.6), until((r) => !r.on.has('lift')), until(liftAt('lift', 0)), go(15), door],
      [pressed('a'), go(5.5), until((r) => bodyOf(r, 'L1').y < 2.5 * TILE), go(8), until(riding('H1', 'lift')), go(9), inDoor('H1'), go(14.5), door],
      [pressed('a'), wait(300), go(5.5), until((r) => bodyOf(r, 'L2').y < 2.5 * TILE), go(12), until(riding('H1', 'lift')), wait(300), go(13), inDoor('H1'), go(14.5), door],
    ],
  },
  {
    room: 5,
    roles: ['H', 'H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [go(7), until(up('L1', 'L2')), until(lifted('lift')), jump(10.6), until((r) => !r.on.has('lift')), until(liftAt('lift', 0)), go(15), door],
      [go(9), until(up('L1', 'L2')), go(8), until(lifted('lift')), jump(10.6), until((r) => !r.on.has('lift')), until(liftAt('lift', 0)), wait(300), go(15), door],
      [pressed('a', 'b'), go(5.5), until((r) => bodyOf(r, 'L1').y < 2.5 * TILE), go(8), until((r) => riding('H1', 'lift')(r) && riding('H2', 'lift')(r)), go(9), inDoor('H1', 'H2'), go(14.5), door],
      [pressed('a', 'b'), wait(300), go(5.5), until((r) => bodyOf(r, 'L2').y < 2.5 * TILE), go(12), until((r) => riding('H1', 'lift')(r) && riding('H2', 'lift')(r)), wait(300), go(13), inDoor('H1', 'H2'), go(14.5), door],
    ],
  },
];

describe('Heavy & Light scripted runs', () => {
  for (const [i, room] of ROOMS.entries()) {
    for (const size of [2, 3, 4]) {
      if (!RUNS.some((r) => r.room === i && r.roles.length === size)) it.todo(`${i + 1}. ${room.name}, crew of ${size}`);
    }
  }
  for (const run of RUNS) {
    const name = `${run.room + 1}. ${ROOMS[run.room]!.name}, crew of ${run.roles.length}`;
    const pending = run.needs !== undefined && !KIT[run.needs];
    it.skipIf(pending)(name, () => {
      const room = buildRoom(run.room, crew(...run.roles), 1);
      const ms = solve(room, run.scripts);
      expect(ms).toBeLessThan(90_000);
    });
  }
});

/**
 * The same runs with the crew in other orders: the order the game deals that
 * room's roles in (the Heavy is not always first), and the crew back to front
 * (Lights first), on another seed. Heavies still start on the first spots.
 */
describe('Heavy & Light scripted runs, other crew orders', () => {
  it('starts Heavies on the first spots at the door, whatever the crew order', () => {
    for (const i of ROOMS.keys()) {
      const room = buildRoom(i, crew('L', 'L', 'H', 'H'), 1);
      const xs = ['H1', 'H2', 'L1', 'L2'].map((id) => getBody(room.world, id)!.x);
      expect(xs).toEqual(room.spawns.map((s) => s.x));
    }
  });

  /** The members and their scripts, put in `order` (indexes into the run's crew). */
  const reorder = (run: Run, order: number[]): { members: Member[]; scripts: Step[][] } => {
    const members = crew(...run.roles);
    return { members: order.map((i) => members[i]!), scripts: order.map((i) => run.scripts[i]!) };
  };
  /** The game's seats for this room: seat k gets the k-th Heavy or Light of the run's crew, as rolesFor deals them. */
  const gameOrder = (run: Run): number[] => {
    const seats = run.roles.map((_, k) => k);
    const roles = rolesFor(seats, run.room);
    const heavies = run.roles.flatMap((r, i) => (r === 'H' ? [i] : []));
    const lights = run.roles.flatMap((r, i) => (r === 'L' ? [i] : []));
    return seats.map((k) => (roles.get(k) === 'heavy' ? heavies.shift()! : lights.shift()!));
  };
  for (const run of RUNS) {
    const name = `${run.room + 1}. ${ROOMS[run.room]!.name}, crew of ${run.roles.length}`;
    const pending = run.needs !== undefined && !KIT[run.needs];
    const orders: [string, number[]][] = [['back to front', run.roles.map((_, i) => run.roles.length - 1 - i)]];
    const dealt = gameOrder(run);
    if (dealt.some((v, i) => v !== i)) orders.unshift(['as the game deals it', dealt]);
    for (const [label, order] of orders) {
      it.skipIf(pending)(`${name}, ${label}`, () => {
        const { members, scripts } = reorder(run, order);
        const room = buildRoom(run.room, members, 7);
        const ms = solve(room, scripts);
        expect(ms).toBeLessThan(90_000);
      });
    }
  }
});

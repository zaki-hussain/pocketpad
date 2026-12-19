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
  const boxes = room.world.state.bodies.filter((b) => b.kind === 'box').map((b) => `(${(b.x / TILE).toFixed(2)}, ${(b.y / TILE).toFixed(2)})`).join(', ');
  throw new Error(`${room.name} (${room.members.length}) not cleared: ${where}; pressed ${[...room.pressed].join(',')}; on ${[...room.on].join(',')}; lifts ${lifts}; crates ${boxes}`);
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
    expect(two.grid.join('')).not.toContain('n');
    expect(four.grid.join('')).toContain('n');
    expect(two.links!.some(([from]) => from === 'f')).toBe(false);
    expect(four.links!.some(([from]) => from === 'f')).toBe(true);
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
/** These members stand on the top shelf, left of its gate. */
const landed = (...ids: string[]): Check => (r) => ids.every((id) => bodyOf(r, id).y < 4 * TILE && bodyOf(r, id).x > 8 * TILE && bodyOf(r, id).ground);
/** These members are in the tunnel over Vent Run's rooms, right of a column's left edge. */
const inTunnel = (col: number, ...ids: string[]): Check => (r) => ids.every((id) => bodyOf(r, id).y < 3 * TILE && bodyOf(r, id).x > col * TILE);
/** The member stands on something a tile up: the crate. */
const onCrate = (id: string): Check => (r) => bodyOf(r, id).y < 7.5 * TILE && bodyOf(r, id).ground;
/** The member stands on the crate under Piggyback's second ledge. */
const stacked = (id: string): Check => (r) => onCrate(id)(r) && bodyOf(r, id).x > 10 * TILE;
/** These Lights stand on Top Floor's top floor, left of the lift. */
const topLeft = (...ids: string[]): Check => (r) => ids.every((id) => bodyOf(r, id).y < 3 * TILE && bodyOf(r, id).x < 9 * TILE && bodyOf(r, id).ground);
/** Every Heavy is on Top Floor's lift, with the crate for a crew with one Heavy. */
const boarded: Check = (r) => {
  const heavies = r.members.filter((m) => m.role === 'heavy');
  const crate = r.world.state.bodies.find((b) => b.kind === 'box');
  return heavies.every((m) => riding(m.id, 'lift')(r)) && (heavies.length > 1 || crate?.supportId === 'lift');
};
/** The member is right of a column's left edge. */
const past = (id: string, col: number): Check => (r) => bodyOf(r, id).x > col * TILE;
const up = (...ids: string[]): Check => (r) => ids.every((id) => bodyOf(r, id).y < 3 * TILE && bodyOf(r, id).ground);

interface Run {
  room: number;
  roles: ('H' | 'L')[];
  scripts: Step[][];
  needs?: keyof typeof KIT;
}

const RUNS: Run[] = [
  // 1. Hold Open: H holds a, then L holds k, to get both into the middle; H
  // holds c while L goes back to m; H goes through and holds d, which opens
  // the vent; L crawls the tunnel.
  {
    room: 0,
    roles: ['H', 'L'],
    scripts: [
      [go(5), pressed('k'), go(9), pressed('m'), go(14), inDoor('L1'), door],
      [pressed('a'), go(11), jump(11), pressed('c'), go(4), jump(4), jump(6), pressed('d'), door],
    ],
  },
  {
    room: 0,
    roles: ['H', 'L', 'L'],
    scripts: [
      [go(5), pressed('k'), go(9), pressed('m'), go(14), inDoor('L1', 'L2'), door],
      [pressed('a', 'n'), go(11), jump(11), pressed('c'), go(4), jump(4), jump(6), pressed('d'), door],
      [go(4), jump(4), pressed('d'), jump(6), door],
    ],
  },
  {
    room: 0,
    roles: ['H', 'H', 'L', 'L'],
    scripts: [
      [go(5), pressed('k'), go(9), pressed('m'), go(16), inDoor('L1', 'L2'), door],
      [pressed('k'), go(11), pressed('g'), go(14), inDoor('L1', 'L2'), door],
      [pressed('a', 'n'), go(11), jump(11), pressed('c', 'f'), go(4), jump(4), jump(6), pressed('d'), door],
      [go(4), jump(4), pressed('d'), jump(6), door],
    ],
  },
  // 2. Crack Down: the Lights hop the crate and cross the bridge first; H
  // pushes the crate onto it, so it drops onto a, and follows; the gate
  // opens from up top, and the Lights drop through the hatch.
  {
    room: 1,
    roles: ['H', 'L'],
    needs: 'push',
    scripts: [
      [pressed('k'), go(10), go(14), inDoor('L1'), door],
      [go(4), jump(7), go(13), until(past('H1', 13)), go(15), door],
    ],
  },
  {
    room: 1,
    roles: ['H', 'L', 'L'],
    needs: 'push',
    scripts: [
      [pressed('k', 'n'), go(10), go(14), inDoor('L1', 'L2'), door],
      [go(4), jump(7), go(13), until(past('H1', 13)), go(15), door],
      [go(4), jump(7), go(17), until(past('H1', 13)), go(15), door],
    ],
  },
  {
    room: 1,
    roles: ['H', 'H', 'L', 'L'],
    needs: 'push',
    scripts: [
      [pressed('k', 'n'), go(10), pressed('e'), go(14), until(past('H2', 13)), door],
      [pressed('a'), go(6.5), go(3), until((r) => r.pressed.has('q') && r.pressed.has('g')), jump(6.5), go(13.5), door],
      [go(4), jump(7), go(13), until((r) => past('H1', 13)(r) && r.pressed.has('e')), go(15), go(14), jump(14), until(past('H2', 13)), door],
      [go(4), jump(7), go(17), until((r) => past('H1', 13)(r) && r.pressed.has('e')), go(15), door],
    ],
  },
  // 3. Lift Off: H on a sends the Lights up; H on b opens the gate for them;
  // H boards the lift, and a Light past the gate sends it up with k; a Light
  // on m opens the gate for H.
  {
    room: 2,
    roles: ['H', 'L'],
    needs: 'movers',
    scripts: [
      [go(5), until(landed('L1')), go(10), until(past('L1', 13)), go(8.5), jump(6.5), until(lifted('lift')), go(10), pressed('m'), door],
      [go(5), jump(6.5), until(lifted('lift')), go(10.5), pressed('b'), go(14), until(riding('H1', 'lift')), go(15), until(landed('H1')), go(16), until(past('H1', 13)), door],
    ],
  },
  {
    room: 2,
    roles: ['H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [go(5), until(landed('L1', 'L2')), go(10), until(past('L1', 13)), go(8.5), jump(6.5), until(lifted('lift')), go(10), pressed('m', 'p'), door],
      [go(5), jump(6.5), until(lifted('lift')), go(9), until(past('L2', 13)), pressed('p'), go(14), until(riding('H1', 'lift')), go(15), until(landed('H1')), go(16), until(past('H1', 13)), door],
      [go(5), jump(7), until(lifted('lift')), go(10.5), pressed('b', 'n'), go(13), until(past('H1', 13)), door],
    ],
  },
  {
    room: 2,
    roles: ['H', 'H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [until(past('H2', 9)), go(5), until(landed('L1', 'L2')), go(10), until(past('L1', 13)), go(8.5), jump(6.5), until(lifted('lift')), go(10), until(past('H2', 13)), pressed('m', 'p', 'e'), door],
      [go(5), jump(9), go(13), until(past('L1', 13)), go(8.5), jump(6.5), until(lifted('lift')), until(landed('H1')), go(14), door],
      [go(5), jump(6.5), until(lifted('lift')), go(9), until(past('L2', 13)), pressed('p'), go(14), until((r) => riding('H1', 'lift')(r) && riding('H2', 'lift')(r)), go(15), until(landed('H1', 'H2')), go(16), until(past('H1', 13)), door],
      [go(5), jump(7), until(lifted('lift')), go(10.5), pressed('b', 'n', 'c'), go(13), until(past('H1', 13)), door],
    ],
  },
  // 4. Vent Run: the Lights climb into the tunnel; H opens the first two
  // vents from the start, then the gates and vents take turns.
  {
    room: 3,
    roles: ['H', 'L'],
    scripts: [
      [go(5), until(inTunnel(5, 'L1')), go(6.8), until(inTunnel(11, 'L1')), pressed('k'), go(10), pressed('m'), go(16), door],
      [until(past('H1', 4)), go(2), jump(1), jump(2), jump(2), pressed('a'), go(8), pressed('b'), go(12), until(past('H1', 9)), pressed('c'), go(16), until(past('H1', 14)), door],
    ],
  },
  {
    room: 3,
    roles: ['H', 'L', 'L'],
    scripts: [
      [go(5), until(inTunnel(5, 'L1', 'L2')), go(6.8), until(inTunnel(11, 'L1', 'L2')), pressed('k'), go(10), pressed('m', 'n'), go(15), inDoor('L1', 'L2'), door],
      [until(past('H1', 4)), go(2), jump(1), jump(2), jump(2), pressed('a'), go(8), pressed('b'), go(12), until(past('H1', 9)), pressed('c'), go(16), until(past('H1', 14)), door],
      [until(past('H1', 4)), go(2), jump(1), jump(2), jump(2), pressed('a'), go(6), pressed('b'), go(13), pressed('d'), door],
    ],
  },
  {
    room: 3,
    roles: ['H', 'H', 'L', 'L'],
    scripts: [
      [go(5), until(inTunnel(5, 'L1', 'L2')), go(6.8), until(inTunnel(11, 'L1', 'L2')), pressed('k', 'q'), go(12), pressed('m', 'n'), go(15), inDoor('L1', 'L2'), door],
      [go(3), pressed('r'), go(10), pressed('m', 'n'), go(17.5), door],
      [until(past('H1', 4)), go(2), jump(1), jump(2), jump(2), pressed('a'), go(8), pressed('b'), go(12), until((r) => past('H1', 9)(r) && past('H2', 9)(r)), pressed('c'), go(16), until((r) => past('H1', 14)(r) && past('H2', 14)(r)), door],
      [until(past('H1', 4)), go(2), jump(1), jump(2), jump(2), pressed('a'), go(6), pressed('b'), go(13), pressed('d'), door],
    ],
  },
  // 5. Piggyback: H on the crate, L from H's head to k; H pushes the crate
  // onto p; L comes through; the crate goes under the second ledge, and L
  // goes up again to m.
  {
    room: 4,
    roles: ['H', 'L'],
    needs: 'push',
    scripts: [
      [go(3.8), jump(5.5), pressed('k'), go(3.8), go(8.81), until(past('L1', 12)), go(9.81), jump(11.5), pressed('m'), go(16.5), door],
      [until(onCrate('H1')), jump(5.5), jump(7), pressed('p'), go(5), go(8.3), jump(12.5), go(13.5), until(onCrate('H1')), jump(11.5), jump(13), until(past('H1', 16)), go(18), door],
    ],
  },
  {
    room: 4,
    roles: ['H', 'L', 'L'],
    needs: 'push',
    scripts: [
      [go(3.8), jump(5.5), pressed('k', 'n'), go(3.8), go(8.81), until((r) => past('L1', 12)(r) && past('L2', 12)(r)), go(9.81), jump(11.5), pressed('m', 'o'), go(16.5), door],
      [until(onCrate('H1')), jump(5.5), jump(7), pressed('p'), go(5), go(8.3), jump(9), until(past('L2', 12)), jump(12.5), go(13.5), until(stacked('H1')), jump(11.5), jump(13), until(past('H1', 16)), go(18), door],
      [until(onCrate('H1')), wait(400), jump(5.5), jump(8), pressed('p', 's'), go(5), go(8.3), jump(12.5), go(14), until(stacked('H1')), wait(400), jump(11.5), jump(14), until(past('H1', 16)), go(18), door],
    ],
  },
  {
    room: 4,
    roles: ['H', 'H', 'L', 'L'],
    needs: 'push',
    scripts: [
      [go(3.8), jump(5.5), pressed('k', 'n'), go(3.8), go(8.81), until((r) => past('L1', 12)(r) && past('L2', 12)(r)), go(9.81), jump(11.5), until(past('H2', 15.5)), pressed('m', 'o', 't'), go(16.5), door],
      [pressed('k', 'n'), pressed('p'), go(8.6), jump(10.5), go(13.5), pressed('m', 'o'), go(16.5), until(past('H1', 15.5)), door],
      [until(onCrate('H1')), jump(5.5), jump(7), pressed('p'), until(past('H2', 12)), go(5), go(8.3), jump(9), until(past('L2', 12)), jump(12.5), go(14), until(stacked('H1')), jump(11.5), jump(13), until((r) => past('H1', 16)(r) && past('H2', 16)(r)), go(18), door],
      [until(onCrate('H1')), wait(400), jump(5.5), jump(8), pressed('p', 's'), go(5), go(8.3), jump(12.5), go(14), until(stacked('H1')), wait(400), jump(11.5), jump(14), until((r) => past('H1', 16)(r) && past('H2', 16)(r)), go(18), door],
    ],
  },
  // 6. Top Floor: the fan takes the Lights up; the lift takes H and the
  // crate; the crate holds d against the gate while H holds c, which keeps
  // the lift up as a bridge; a Light crosses to m; H pushes the crate through onto the cracks, and all drop.
  {
    room: 5,
    roles: ['H', 'L'],
    needs: 'movers',
    scripts: [
      [go(7), until(topLeft('L1')), go(9.5), until(lifted('lift')), go(12.81), go(12), pressed('m'), go(17), door],
      [pressed('b'), go(5.5), until((r) => bodyOf(r, 'L1').y < 2.5 * TILE), go(7), until(boarded), go(8), pressed('c', 'd'), go(13), jump(17), until(past('H1', 15.5)), door],
    ],
  },
  {
    room: 5,
    roles: ['H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [go(7), until(topLeft('L1', 'L2')), go(9.5), until(lifted('lift')), go(12.81), go(12), pressed('m'), until(past('L2', 15.5)), go(17), door],
      [pressed('b'), go(5.5), until((r) => bodyOf(r, 'L1').y < 2.5 * TILE), go(7), until(boarded), go(8), pressed('c', 'd'), go(13), jump(17), until(past('H1', 15.5)), door],
      [pressed('b'), wait(300), go(5.5), until((r) => bodyOf(r, 'L2').y < 2.5 * TILE), go(7), pressed('c', 'd'), until(past('L1', 15.5)), go(13), jump(17), until(past('H1', 15.5)), door],
    ],
  },
  {
    room: 5,
    roles: ['H', 'H', 'L', 'L'],
    needs: 'movers',
    scripts: [
      [until(past('H2', 11.5)), go(7), until(topLeft('L1', 'L2')), go(9.5), until(lifted('lift')), go(12), pressed('m'), until(past('L2', 15.5)), go(17), door],
      [go(11.5), go(12), until(topLeft('L1', 'L2')), go(10.5), until(lifted('lift')), go(14), pressed('m'), until(past('L2', 15.5)), go(17), door],
      [pressed('b', 'e'), go(5.5), until((r) => bodyOf(r, 'L1').y < 2.5 * TILE), go(7), until(boarded), go(8), pressed('c', 'd'), go(13), jump(17), until((r) => past('H1', 15.5)(r) && past('H2', 15.5)(r)), door],
      [pressed('b', 'e'), wait(300), go(5.5), until((r) => bodyOf(r, 'L2').y < 2.5 * TILE), go(7), pressed('c', 'd'), until(past('L1', 15.5)), go(13), jump(17), until((r) => past('H1', 15.5)(r) && past('H2', 15.5)(r)), door],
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

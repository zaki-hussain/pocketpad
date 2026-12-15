// Magnet Mates: one team's copy of a level on the real platform kit (room.ts).
// The rules that need the world running: rooted players, the hold under
// plates, hops, falls and flags, crates that come back, pads and gates, the
// exit that waits for every awake member, and the reset vote.

import { describe, expect, it } from 'vitest';

import { BODY_SIZE, TILE, getBody, teleport, thingRect } from '../../client/src/games/_platform-kit/index.ts';
import { Room } from '../../client/src/games/magnet-mates/room.ts';
import type { RoomEvent, StickReader } from '../../client/src/games/magnet-mates/room.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { CRATE_RESPAWN_MS, EXIT_HOLD_MS, HOP_HEIGHT, PLAYING_MS, RESPAWN_MS, VOTE_MS } from '../../client/src/games/magnet-mates/tuning.ts';

const STEP_UP = 0;
const MONKEY_BARS = 2;
const CRATE_LIFT = 3;
const HEAVY_LIFT = 4;

/** Sticks and who is awake, set by the test; everyone awake and at rest to begin with. */
function driver(room: Room) {
  const sticks = new Map<string, { x: number; y: number }>();
  const asleep = new Set<string>();
  const reader: StickReader = {
    stick: (id) => sticks.get(id) ?? { x: 0, y: 0 },
    awake: (id) => !asleep.has(id),
  };
  const events: RoomEvent[] = [];
  const run = (ms: number, until?: () => boolean): void => {
    for (let t = 0; t < ms; t += STEP_MS) {
      events.push(...room.update(reader));
      if (until?.()) return;
    }
  };
  return { sticks, asleep, reader, events, run };
}

const at = (room: Room, id: string): { x: number; y: number; ground: boolean } => {
  const b = room.body(id)!;
  return { x: b.x / TILE, y: b.y / TILE, ground: b.ground };
};

/** Puts a member's feet on the floor of the cell at (col, row). */
function standAt(room: Room, id: string, col: number, row: number): void {
  teleport(getBody(room.world, id)!, (col + 0.5) * TILE, (row + 1) * TILE - BODY_SIZE / 2);
}

describe('Magnet Mates: a room', () => {
  it('never moves a mate on their feet, however hard the plates and mates pull', () => {
    // Everyone + under the - bars and beside each other: every pair is in range.
    const room = new Room(MONKEY_BARS, ['p1', 'p2', 'p3', 'p4'], 1);
    room.poles = { p1: 1, p2: -1, p3: 1, p4: 1 };
    const d = driver(room);
    d.run(200);
    const before = room.members.map((id) => at(room, id));
    d.run(1500);
    expect(room.links.length).toBeGreaterThan(0);
    expect(room.links.some((l) => l.strip)).toBe(true);
    room.members.forEach((id, i) => {
      const now = at(room, id);
      expect(now.ground, id).toBe(true);
      expect(now.x, id).toBeCloseTo(before[i]!.x, 3);
      expect(now.y, id).toBeCloseTo(before[i]!.y, 3);
    });
  });

  it('catches a mate who walks off under opposite plates, lets them shuffle along, and drops them on a flip', () => {
    const room = new Room(MONKEY_BARS, ['p1', 'p2'], 1);
    room.poles = { p1: 1, p2: 1 };
    const d = driver(room);
    d.run(100);
    // p2 walks right off the ledge into the pit under the - bars.
    d.sticks.set('p2', { x: 0.6, y: 0 });
    d.run(3000, () => !at(room, 'p2').ground);
    d.sticks.set('p2', { x: 0, y: 0 });
    d.run(1500);
    const hanging = at(room, 'p2');
    expect(room.held.has('p2')).toBe(true);
    expect(hanging.ground).toBe(false);
    // Up against the underside of the bars (row 6), well over the pit.
    expect(hanging.y).toBeLessThan(7.6);
    expect(hanging.x).toBeGreaterThan(5);
    // Shuffle along to the right.
    d.sticks.set('p2', { x: 1, y: 0 });
    d.run(800);
    d.sticks.set('p2', { x: 0, y: 0 });
    const along = at(room, 'p2');
    expect(along.x).toBeGreaterThan(hanging.x + 2);
    expect(along.y).toBeLessThan(7.6);
    // Flip to - (the bars' own pole): pushed off and down into the pit.
    expect(room.flip('p2')).toBe(true);
    d.run(2000, () => d.events.some((e) => e.type === 'fell'));
    expect(d.events).toContainEqual({ type: 'fell', id: 'p2' });
  });

  it('hops a tile and a bit: a step, never a wall', () => {
    const room = new Room(STEP_UP, ['p1', 'p2'], 1);
    const d = driver(room);
    // p2 well out of range: nothing but the hop.
    standAt(room, 'p2', 11, 10);
    d.run(200);
    expect(room.links).toEqual([]);
    const floor = at(room, 'p1').y;
    let top = floor;
    d.sticks.set('p1', { x: 0, y: -1 });
    d.run(50);
    d.sticks.set('p1', { x: 0, y: 0 });
    for (let t = 0; t < 1000; t += STEP_MS) {
      d.run(STEP_MS);
      top = Math.min(top, at(room, 'p1').y);
    }
    expect(floor - top).toBeGreaterThan(1);
    expect(floor - top).toBeLessThan(HOP_HEIGHT / TILE + 0.5);
    expect(at(room, 'p1').ground).toBe(true);
  });

  it('pops a fallen mate back after a second, at the furthest flag a mate has touched', () => {
    const room = new Room(MONKEY_BARS, ['p1', 'p2'], 1);
    room.poles = { p1: -1, p2: -1 };
    const d = driver(room);
    d.run(100);
    // p1 reaches the flag.
    const flag = room.flags[0]!;
    standAt(room, 'p1', flag.col, flag.row);
    d.run(100);
    expect(room.flag).toBe(0);
    // p2 (- like the bars, so pushed down) walks off into the pit.
    d.sticks.set('p2', { x: 1, y: 0 });
    d.run(3000, () => d.events.some((e) => e.type === 'fell'));
    d.sticks.set('p2', { x: 0, y: 0 });
    expect(d.events).toContainEqual({ type: 'fell', id: 'p2' });
    expect(room.body('p2')).toBeUndefined();
    d.run(RESPAWN_MS - 100);
    expect(room.body('p2')).toBeUndefined();
    d.run(200);
    const back = room.body('p2')!;
    expect(back).toBeDefined();
    const r = thingRect(flag);
    expect(back.x).toBeGreaterThanOrEqual(r.x);
    expect(back.x).toBeLessThanOrEqual(r.x + r.w);
  });

  it('puts a lost crate back where it started after two seconds', () => {
    const room = new Room(CRATE_LIFT, ['p1', 'p2'], 1);
    const d = driver(room);
    d.run(100);
    const crate = room.crates()[0]!.body;
    const start = { x: crate.x, y: crate.y };
    teleport(crate, start.x, room.level.height + TILE);
    d.run(100);
    expect(room.crates()).toHaveLength(0);
    d.run(CRATE_RESPAWN_MS - 200);
    expect(room.crates()).toHaveLength(0);
    d.run(200);
    const again = room.crates()[0]!.body;
    expect(again.x).toBeCloseTo(start.x, 0);
    expect(again.y).toBeCloseTo(start.y, 0);
  });

  it('opens the gate while its pad is held down, and clamps a crate that lands on the pad', () => {
    const room = new Room(CRATE_LIFT, ['p1', 'p2'], 1);
    const d = driver(room);
    d.run(100);
    const pad = room.pads[0]!;
    const gate = room.gates[0]!;
    expect(room.isGateOpen(gate.id)).toBe(false);
    standAt(room, 'p1', pad.col, pad.row);
    d.run(200);
    expect(room.isPadDown(pad.id)).toBe(true);
    expect(room.isGateOpen(gate.id)).toBe(true);
    standAt(room, 'p1', 2, 10);
    d.run(200);
    expect(room.isPadDown(pad.id)).toBe(false);
    expect(room.isGateOpen(gate.id)).toBe(false);
    // The crate lands on the pad: clamped there, and the gate stays open for good.
    const crate = room.crates()[0]!.body;
    teleport(crate, pad.x, pad.y - TILE);
    d.run(600);
    expect(crate.pinned).toBe(true);
    expect(room.isGateOpen(gate.id)).toBe(true);
  });

  it('clears only when every awake member has stood in the exit for a moment', () => {
    const room = new Room(STEP_UP, ['p1', 'p2', 'p3'], 1);
    const d = driver(room);
    d.run(100);
    const exit = room.exit!;
    const floorRow = exit.row + exit.rows - 1;
    standAt(room, 'p1', exit.col, floorRow);
    standAt(room, 'p2', exit.col + 1, floorRow);
    d.run(EXIT_HOLD_MS + 500);
    // p3 is still down at the start.
    expect(room.inside.has('p1') && room.inside.has('p2')).toBe(true);
    expect(room.cleared).toBe(false);
    // p3's phone drops: asleep, they no longer hold the team up.
    d.asleep.add('p3');
    d.run(EXIT_HOLD_MS - 100);
    expect(room.cleared).toBe(false);
    d.run(200);
    expect(room.cleared).toBe(true);
    expect(d.events).toContainEqual({ type: 'cleared' });
  });

  it('resets on more than half the awake team, and lets a lone vote run out', () => {
    const room = new Room(STEP_UP, ['p1', 'p2', 'p3'], 1);
    const d = driver(room);
    d.run(100);
    const start = at(room, 'p1');
    standAt(room, 'p1', 8, 10);
    expect(room.flip('p1')).toBe(true);
    expect(room.vote('p1', d.reader)).toEqual([{ type: 'votes', votes: 1, needed: 2 }]);
    d.run(VOTE_MS + 100);
    expect(room.votes.size).toBe(0);
    expect(d.events).toContainEqual({ type: 'votes', votes: 0, needed: 2 });
    // Two of three: back to the start, poles as they began.
    room.vote('p1', d.reader);
    expect(room.vote('p2', d.reader).map((e) => e.type)).toContain('reset');
    expect(at(room, 'p1').x).toBeCloseTo(start.x, 3);
    expect(room.poles).toEqual({ p1: 1, p2: -1, p3: 1 });
    // With p3 asleep, two awake need both.
    d.asleep.add('p3');
    expect(room.vote('p1', d.reader)).toEqual([{ type: 'votes', votes: 1, needed: 2 }]);
  });

  it('credits a boost to the mate who pushed, and a tow to the mate who pulled', () => {
    const room = new Room(STEP_UP, ['a', 'b'], 1);
    room.poles = { a: 1, b: 1 };
    const d = driver(room);
    // a against the 4-high wall, b just behind: a hops and rides the push up.
    standAt(room, 'a', 12, 10);
    standAt(room, 'b', 11, 10);
    d.run(300);
    d.sticks.set('a', { x: 1, y: -1 });
    d.run(50);
    d.sticks.set('a', { x: 1, y: 0 });
    d.run(2500, () => at(room, 'a').ground && at(room, 'a').y < 7);
    expect(at(room, 'a').y).toBeLessThan(7);
    expect(d.events).toContainEqual({ type: 'launch', by: 'b', who: 'a' });
    // Now a, up top, pulls b up: opposite poles, b hops toward the wall.
    standAt(room, 'a', 13, 6);
    room.poles = { a: -1, b: 1 };
    d.sticks.set('a', { x: 0, y: 0 });
    d.run(300);
    d.sticks.set('b', { x: 1, y: -1 });
    d.run(50);
    d.sticks.set('b', { x: 0.3, y: 0 });
    d.run(2500, () => at(room, 'b').ground && at(room, 'b').y < 7);
    expect(d.events).toContainEqual({ type: 'tow', by: 'a', who: 'b' });
  });

  it('credits nobody for a ride the plates gave', () => {
    // A hang across Monkey Bars, an opposite mate standing back at the start: the plates carried them.
    const room = new Room(MONKEY_BARS, ['p1', 'p2'], 1);
    room.poles = { p1: -1, p2: 1 };
    const d = driver(room);
    d.run(100);
    d.sticks.set('p2', { x: 0.6, y: 0 });
    d.run(3000, () => !at(room, 'p2').ground);
    d.sticks.set('p2', { x: 1, y: 0 });
    d.run(4000, () => at(room, 'p2').x > 13.5);
    room.flip('p2');
    d.run(2000, () => at(room, 'p2').ground);
    expect(at(room, 'p2').x).toBeGreaterThan(12);
    expect(d.events.filter((e) => e.type === 'launch' || e.type === 'tow')).toEqual([]);
  });

  it('lets a crate move no player, and nobody lift the crate under their own feet', () => {
    // Heavy Lift: a - mate hops beside the - crate at the plated face; the crate pushes nobody up.
    const room = new Room(HEAVY_LIFT, ['p1'], 1);
    room.poles = { p1: -1 };
    const d = driver(room);
    d.run(800);
    const crate = room.crates()[0]!.body;
    expect(crate.x / TILE).toBeCloseTo(10.5, 1);
    standAt(room, 'p1', 9, 10);
    d.run(200);
    d.sticks.set('p1', { x: 0.5, y: -1 });
    d.run(50);
    d.sticks.set('p1', { x: 0, y: 0 });
    let top = Infinity;
    d.run(1500, () => {
      top = Math.min(top, at(room, 'p1').y);
      return false;
    });
    // A hop off the floor: about 1.2 tiles, no more.
    expect(top).toBeGreaterThan(10.625 - HOP_HEIGHT / TILE - 0.3);
    // Standing on the crate as +, the face and their own pull would float it: they don't act on it.
    room.poles = { p1: 1 };
    teleport(getBody(room.world, 'p1')!, crate.x, crate.y - TILE / 2 - BODY_SIZE / 2);
    d.run(1500);
    expect(room.crates()[0]!.body.y / TILE).toBeCloseTo(10.5, 1);
    expect(room.held.has(crate.id)).toBe(false);
  });

  it('holds a mate only in front of a plated face: past the end of a run, they drop', () => {
    const room = new Room(MONKEY_BARS, ['p1', 'p2'], 1);
    room.poles = { p1: 1, p2: -1 };
    const d = driver(room);
    d.run(100);
    // In the air on their own stick (magnets move only a player who is playing).
    const leap = (x: number): void => {
      teleport(getBody(room.world, 'p1')!, x * TILE, 7.6 * TILE);
      d.sticks.set('p1', { x: 0.5, y: 0 });
      d.run(STEP_MS);
      d.sticks.delete('p1');
    };
    // Just past the end of the bars (columns 4 to 13), in the air under where they would be.
    leap(14.6);
    d.run(50);
    expect(room.held.has('p1')).toBe(false);
    d.run(1500, () => at(room, 'p1').ground);
    expect(at(room, 'p1').ground).toBe(true);
    // Under them: held.
    leap(12);
    d.run(50);
    expect(room.held.has('p1')).toBe(true);
  });

  it('moves nobody who is not playing: an idle mate knocked into the air just falls', () => {
    const room = new Room(MONKEY_BARS, ['p1', 'p2'], 1);
    room.poles = { p1: 1, p2: 1 };
    const d = driver(room);
    d.run(100);
    // Under the Minus bars as Plus, off their feet without touching the stick: not pulled up, not held.
    teleport(getBody(room.world, 'p2')!, 12 * TILE, 7.6 * TILE);
    d.run(50);
    expect(room.held.has('p2')).toBe(false);
    d.run(1500, () => !room.body('p2') || at(room, 'p2').ground || at(room, 'p2').y > 11);
    expect(!room.body('p2') || at(room, 'p2').y > 10).toBe(true);
  });

  it('counts no vote or held stick as playing: an idle mate who keeps voting still falls', () => {
    const room = new Room(MONKEY_BARS, ['p1', 'p2', 'p3'], 1);
    room.poles = { p1: 1, p2: 1, p3: 1 };
    const d = driver(room);
    // p3, on the floor past the pit, holds the stick straight up: one hop on the up edge, then nothing.
    standAt(room, 'p3', 17, 10);
    d.run(100);
    d.sticks.set('p3', { x: 0, y: -1 });
    d.run(PLAYING_MS + 1500);
    expect(at(room, 'p3').ground).toBe(true);
    teleport(getBody(room.world, 'p2')!, 12 * TILE, 7.6 * TILE);
    teleport(getBody(room.world, 'p3')!, 9 * TILE, 7.6 * TILE);
    for (let t = 0; t < 1500 && room.body('p2') && !at(room, 'p2').ground; t += 300) {
      room.vote('p2', d.reader);
      d.run(300);
      expect(room.held.has('p2')).toBe(false);
      expect(room.held.has('p3')).toBe(false);
    }
    expect(!room.body('p2') || at(room, 'p2').y > 10).toBe(true);
    expect(!room.body('p3') || at(room, 'p3').y > 10).toBe(true);
  });

  /** p1 (Plus) hops up under the Minus bars of Monkey Bars and hangs there. */
  function hanging(): { room: Room; d: ReturnType<typeof driver> } {
    const room = new Room(MONKEY_BARS, ['p1', 'p2'], 1);
    room.poles = { p1: 1, p2: 1 };
    const d = driver(room);
    d.run(100);
    teleport(getBody(room.world, 'p1')!, 8 * TILE, 7.6 * TILE);
    d.sticks.set('p1', { x: 0.5, y: 0 });
    d.run(STEP_MS);
    d.sticks.delete('p1');
    d.run(300);
    expect(room.held.has('p1')).toBe(true);
    return { room, d };
  }

  it('holds a hands-off hang, but then no mate moves or leans on them', () => {
    const { room, d } = hanging();
    d.run(PLAYING_MS + 1500);
    expect(room.held.has('p1')).toBe(true);
    expect(at(room, 'p1').y).toBeLessThan(8);
    // A Plus mate right under them pushes nothing: they stay put, and nothing links the two.
    const x0 = at(room, 'p1').x;
    standAt(room, 'p2', 7, 10);
    d.run(1000);
    expect(at(room, 'p1').x).toBeCloseTo(x0, 1);
    expect(at(room, 'p1').y).toBeLessThan(8);
    expect(room.links.some((l) => (l.a === 'p1' && l.b === 'p2') || (l.a === 'p2' && l.b === 'p1'))).toBe(false);
  });

  it('lets a mate wait on a still head, but carries nobody hands-off: they slide off a mate who walks', () => {
    const room = new Room(STEP_UP, ['p1', 'p2'], 1);
    room.poles = { p1: 1, p2: 1 };
    const d = driver(room);
    standAt(room, 'p1', 6, 10);
    d.run(100);
    // p2 hops onto p1's head, then lets go of the phone.
    teleport(getBody(room.world, 'p2')!, 6.5 * TILE, 8.6 * TILE);
    d.sticks.set('p2', { x: 0, y: -1 });
    d.run(STEP_MS);
    d.sticks.delete('p2');
    d.run(PLAYING_MS + 1000);
    expect(at(room, 'p2').y).toBeLessThan(at(room, 'p1').y - 0.5);
    expect(room.body('p2')!.support).toBe('body');
    // p1 walks off left: p2 is not carried along; they slide off onto the floor and stay behind.
    const x2 = at(room, 'p2').x;
    d.sticks.set('p1', { x: -1, y: 0 });
    d.run(1200);
    d.sticks.delete('p1');
    d.run(500);
    expect(room.body('p2')!.support).toBe('tile');
    expect(at(room, 'p2').y).toBeGreaterThan(10);
    expect(at(room, 'p2').x).toBeGreaterThan(x2 - 0.5);
    expect(at(room, 'p2').x - at(room, 'p1').x).toBeGreaterThan(2);
  });

  it('keeps a hang through a drop and a return: waking counts as a touch', () => {
    const { room, d } = hanging();
    d.asleep.add('p1');
    d.run(3000);
    d.asleep.delete('p1');
    d.run(PLAYING_MS + 1000);
    expect(room.held.has('p1')).toBe(true);
    expect(at(room, 'p1').y).toBeLessThan(8);
  });

  it('takes a sleeper out of play where they dropped: no magnet, nothing to shove or stand on, and the exit waits for them', () => {
    const room = new Room(STEP_UP, ['p1', 'p2'], 1);
    const d = driver(room);
    standAt(room, 'p1', 9, 10);
    standAt(room, 'p2', 11, 10);
    room.poles = { p1: 1, p2: -1 };
    d.run(100);
    d.asleep.add('p2');
    d.run(100);
    const where = room.ghost('p2')!;
    expect(where).toBeDefined();
    expect(room.body('p2')).toBeUndefined();
    const x0 = where.x;
    // Walk into and through them: they stay put.
    d.sticks.set('p1', { x: 1, y: 0 });
    d.run(1200);
    expect(room.ghost('p2')!.x).toBe(x0);
    expect(at(room, 'p1').x).toBeGreaterThan(x0 / TILE);
    // No pull from them: nothing links to them.
    expect(room.links.some((l) => l.a === 'p2' || l.b === 'p2')).toBe(false);
    // Back awake: in play again where they were.
    d.asleep.delete('p2');
    d.sticks.delete('p1');
    d.run(50);
    expect(room.body('p2')?.x).toBe(x0);
    // One awake player in the exit while the only mate sleeps: the team waits.
    d.asleep.add('p2');
    const exit = room.exit!;
    standAt(room, 'p1', exit.col, exit.row + exit.rows - 1);
    d.run(EXIT_HOLD_MS * 3);
    expect(room.inside.has('p1')).toBe(true);
    expect(room.cleared).toBe(false);
  });
});

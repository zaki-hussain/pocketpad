// Heavy & Light: its rules on their own (roles, crews, votes, wiring, points,
// awards, the split layout), then the whole game on the harness: phones,
// a room cleared through the phones, the clock, reset votes, checkpoints,
// leavers and sleepers, at 2 and 12 players.

import { afterEach, describe, expect, it } from 'vitest';

import { TILE, formTeams } from '../../client/src/games/_platform-kit/index.ts';
import { MAX_CREW, heaviesIn, mergeLoners, rolesFor, votesNeeded } from '../../client/src/games/heavy-and-light/crews.ts';
import game, { MIN_AVATAR_PX, ROOM_MS } from '../../client/src/games/heavy-and-light/host.ts';
import type { Saved } from '../../client/src/games/heavy-and-light/host.ts';
import { areaFor, layoutFor, spreadRow } from '../../client/src/games/heavy-and-light/layout.ts';
import { ROOMS } from '../../client/src/games/heavy-and-light/levels.ts';
import { buildRoom } from '../../client/src/games/heavy-and-light/room.ts';
import { awardsFrom, emptyStats, placementsFor, pointsForClear } from '../../client/src/games/heavy-and-light/scoring.ts';
import type { Stats } from '../../client/src/games/heavy-and-light/scoring.ts';
import { power, wiringOf } from '../../client/src/games/heavy-and-light/wiring.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

describe('Heavy & Light crews', () => {
  it('splits crews of 2, 3 and 4 into one Heavy and one Light, one Heavy and two Lights, two and two', () => {
    const count = (crew: string[], room: number) => {
      const roles = [...rolesFor(crew, room).values()];
      return { heavy: roles.filter((r) => r === 'heavy').length, light: roles.filter((r) => r === 'light').length };
    };
    for (let room = 0; room < ROOMS.length; room++) {
      expect(count(['a', 'b'], room)).toEqual({ heavy: 1, light: 1 });
      expect(count(['a', 'b', 'c'], room)).toEqual({ heavy: 1, light: 2 });
      expect(count(['a', 'b', 'c', 'd'], room)).toEqual({ heavy: 2, light: 2 });
    }
    expect([2, 3, 4].map(heaviesIn)).toEqual([1, 1, 2]);
  });

  it('passes the Heavy role round, so everyone is a Heavy in some room', () => {
    for (const crew of [['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']]) {
      const heavies = new Set<string>();
      for (let room = 0; room < ROOMS.length; room++) for (const [id, role] of rolesFor(crew, room)) if (role === 'heavy') heavies.add(id);
      expect(heavies.size).toBe(crew.length);
      // And it changes every room.
      expect(rolesFor(crew, 0)).not.toEqual(rolesFor(crew, 1));
    }
  });

  it('forms the fewest crews of two to four, as even as can be', () => {
    const sizes = (n: number) =>
      formTeams(
        Array.from({ length: n }, (_, i) => `p${i}`),
        { max: MAX_CREW, random: createRandom(n) },
      )
        .map((c) => c.length)
        .sort((a, b) => b - a);
    expect(sizes(2)).toEqual([2]);
    expect(sizes(4)).toEqual([4]);
    expect(sizes(5)).toEqual([3, 2]);
    expect(sizes(7)).toEqual([4, 3]);
    expect(sizes(9)).toEqual([3, 3, 3]);
    expect(sizes(10)).toEqual([4, 3, 3]);
    expect(sizes(12)).toEqual([4, 4, 4]);
  });

  it('moves a player left alone into a crew with room, or says there is none', () => {
    expect(mergeLoners([['a', 'b', 'c'], ['d']])).toEqual([['a', 'b', 'c', 'd']]);
    expect(mergeLoners([['a', 'b'], [], ['c', 'd']])).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(mergeLoners([['a', 'b', 'c', 'd'], ['e']])).toBeNull();
  });

  it('needs two votes to reset, whatever the crew size, or one when only one is awake', () => {
    expect([2, 3, 4].map(votesNeeded)).toEqual([2, 2, 2]);
    expect(votesNeeded(1)).toBe(1);
  });
});

describe('Heavy & Light wiring', () => {
  it('opens Hold Open\'s gate from either side for two, and needs a switch held too for three', () => {
    const two = wiringOf(buildRoom(0, [
      { id: 'H', role: 'heavy' },
      { id: 'L', role: 'light' },
    ], 1).level);
    // The plate holds it for L; the switch, on the far side, holds it for H.
    expect(power(two, new Set(['a'])).pieces.has('g1')).toBe(true);
    expect(power(two, new Set(['k'])).pieces.has('g1')).toBe(true);
    const three = wiringOf(buildRoom(0, [
      { id: 'H', role: 'heavy' },
      { id: 'L1', role: 'light' },
      { id: 'L2', role: 'light' },
    ], 1).level);
    expect(power(three, new Set(['a'])).pieces.has('g1')).toBe(false);
    expect(power(three, new Set(['a', 'n'])).pieces.has('g1')).toBe(true);
  });

  it('wires every switch and plate to a lamp, and every piece to a lamp, in every version', () => {
    for (const [i] of ROOMS.entries()) {
      for (const roles of [['heavy', 'light'], ['heavy', 'light', 'light'], ['heavy', 'heavy', 'light', 'light']] as const) {
        const room = buildRoom(i, roles.map((role, k) => ({ id: `m${k}`, role })), 1);
        const wiring = wiringOf(room.level);
        const fed = new Set([...wiring.lamps.values()].flat());
        for (const s of wiring.sources.keys()) expect(fed.has(s)).toBe(true);
        for (const piece of wiring.pieces.values()) expect(piece.lamps.length).toBeGreaterThan(0);
        // Every piece needs both a plate (a Heavy) and a switch (a Light) somewhere upstream, or the room needs both some other way.
        const kinds = new Set([...wiring.sources.values()]);
        expect(kinds.has('plate')).toBe(true);
        expect(kinds.has('switch')).toBe(true);
      }
    }
  });
});

describe('Heavy & Light points', () => {
  it('gives 3, 2 and 1 to the first three crews through, and 1 to a crew on its own', () => {
    expect([0, 1, 2].map((before) => pointsForClear(before, 3))).toEqual([3, 2, 1]);
    expect(pointsForClear(0, 1)).toBe(1);
  });

  it('ranks by points, then by the shorter total time; equal on both share a place', () => {
    const tallies: Record<string, { points: number; ms: number }> = {
      a: { points: 9, ms: 400_000 },
      b: { points: 9, ms: 300_000 },
      c: { points: 4, ms: 500_000 },
      d: { points: 4, ms: 500_000 },
      e: { points: 0, ms: 900_000 },
    };
    expect(placementsFor(['a', 'b', 'c', 'd', 'e'], (id) => tallies[id]!)).toEqual([['b'], ['a'], ['c', 'd'], ['e']]);
  });

  it('hands out the awards that were earned, ties to the earlier seat', () => {
    const stats = new Map<string, Stats>([
      ['a', { ...emptyStats(), plateMs: 42_300, cracks: 2 }],
      ['b', { ...emptyStats(), switchMs: 30_000, firstIn: 3, cracks: 2 }],
      ['c', emptyStats()],
    ]);
    const awards = awardsFrom(stats, ['a', 'b', 'c']);
    expect(awards).toContainEqual({ playerId: 'a', title: 'Plate holder', value: '42 s' });
    expect(awards).toContainEqual(expect.objectContaining({ playerId: 'a', title: 'Floor breaker' }));
    expect(awards).toContainEqual(expect.objectContaining({ playerId: 'b', title: 'Switch holder' }));
    expect(awards).toContainEqual(expect.objectContaining({ playerId: 'b', title: 'First in' }));
    expect(awardsFrom(new Map([['c', emptyStats()]]), ['c'])).toEqual([]);
  });
});

describe('Heavy & Light layout', () => {
  it('keeps every room the same shape, inside the play area, side by side for crews', () => {
    for (const [count, players] of [[1, 4], [2, 8], [3, 12], [4, 12]] as const) {
      const area = areaFor(count, players);
      const layout = layoutFor(count, area);
      expect(layout.rooms).toHaveLength(count);
      for (const r of [...layout.rooms, ...layout.panels.filter((p) => p !== null), ...(layout.board ? [layout.board] : [])]) {
        expect(r.x).toBeGreaterThanOrEqual(area.x);
        expect(r.y).toBeGreaterThanOrEqual(area.y);
        expect(r.x + r.w).toBeLessThanOrEqual(area.x + area.w + 0.5);
        expect(r.y + r.h).toBeLessThanOrEqual(area.y + area.h + 0.5);
      }
      for (const r of layout.rooms) expect(r.w / r.h).toBeCloseTo(2, 1);
    }
    const two = layoutFor(2, areaFor(2, 6));
    expect(two.panels).toHaveLength(2);
    expect(two.rooms[0]!.y).toBe(two.rooms[1]!.y);
    expect(two.panels[0]!.y).toBeGreaterThan(two.rooms[0]!.y + two.rooms[0]!.h);
    expect(layoutFor(3, areaFor(3, 9)).board).not.toBeNull();
  });

  it('lays the role words out in a row without overlaps, each as near its avatar as it can be', () => {
    // Apart already: left where they are.
    expect(spreadRow([{ x: 100, w: 50 }, { x: 300, w: 50 }], 0, 1000, 6)).toEqual([100, 300]);
    // Four avatars a tile apart at the start door, labels wider than a tile.
    const items = [130, 90, 170, 210].map((x) => ({ x, w: 100 }));
    const xs = spreadRow(items, -1000, 1000, 6);
    const order = [1, 0, 2, 3];
    for (let k = 1; k < 4; k++) expect(xs[order[k]!]! - xs[order[k - 1]!]!).toBeCloseTo(106, 6);
    // Centred on the avatars as a group, but kept inside the room.
    expect(xs.reduce((a, b) => a + b, 0) / 4).toBeCloseTo(150, 6);
    expect(Math.min(...spreadRow(items, 80, 1000, 6)) - 50).toBeCloseTo(80, 6);
  });

  it('keeps every room under the round clock, and under the score strip when it wraps to two rows', () => {
    for (let players = 2; players <= 12; players++) {
      const crews = Math.ceil(players / 4);
      const layout = layoutFor(crews, areaFor(crews, players));
      for (const r of [...layout.rooms, ...layout.panels.filter((p) => p !== null), ...(layout.board ? [layout.board] : [])]) {
        // The clock, measured on the wall, reaches y 186 (its drop shadow a little more).
        expect(r.y).toBeGreaterThanOrEqual(198);
        expect(r.y + r.h).toBeLessThanOrEqual(1026.5);
      }
      // 11 and 12 players: two rows of small cells, which reach y 202.
      if (players >= 11) for (const r of layout.rooms) expect(r.y).toBeGreaterThanOrEqual(212);
    }
  });
});

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(game, o);
  active.push(t);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};
const roleOf = (t: Play, id: string): 'Heavy' | 'Light' => status(t, id).title as 'Heavy' | 'Light';
/** World x of a player's avatar, from the last frame (the kit draws avatars in world coordinates). */
const xOf = (t: Play, id: string): number => t.avatarOf(id)!.x;
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** Rooms started so far: each start puts the room's clock on the TV. */
const roomsStarted = (t: Play): number => t.hud.timers.filter((x) => x?.totalMs === ROOM_MS).length;

/**
 * A crew of two clears Hold Open through their phones: H holds a and L runs
 * through to the perch with k; H goes through onto c; L goes back to the perch
 * with m by the start; H goes through the second gate onto d, which opens the
 * vent; L crawls the tunnel and drops in by the door, and H follows. Ends
 * once `done`.
 */
async function clearHoldOpen(t: Play, heavy: string, light: string, done: () => boolean): Promise<void> {
  const steer = (id: string, col: number): boolean => {
    const dx = (col + 0.5) * TILE - xOf(t, id);
    t.link.axis(id, 'move', Math.abs(dx) < 5 ? 0 : Math.max(-1, Math.min(1, dx / 30)), 0);
    return Math.abs(dx) < 5;
  };
  const jump = async (id: string, col: number): Promise<void> => {
    t.link.event(id, 'jump', { n: 'down' });
    for (let i = 0; i < 24; i++) {
      steer(id, col);
      t.run(1000 / 60);
    }
    t.link.event(id, 'jump', { n: 'up', ms: 400 });
    // Steer until there and still: landed, not passing over in the air.
    let still = 0;
    let y = -1;
    await t.runUntil(() => {
      const now = t.avatarOf(id)!.y;
      still = steer(id, col) && Math.abs(now - y) < 0.5 ? still + 1 : 0;
      y = now;
      return still >= 6;
    }, 5000);
  };
  await t.runUntil(() => [steer(heavy, 5), steer(light, 11)].every(Boolean), 10_000);
  await jump(light, 11);
  expect(t.avatarOf(light)!.y).toBeLessThan(7 * TILE);
  await t.runUntil(() => steer(heavy, 9), 10_000);
  await t.runUntil(() => steer(light, 4) && t.avatarOf(light)!.y > 8 * TILE, 15_000);
  await jump(light, 4);
  await jump(light, 6);
  expect(t.avatarOf(light)!.y).toBeLessThan(5 * TILE);
  await t.runUntil(() => steer(heavy, 14), 15_000);
  await t.runUntil(() => {
    const through = xOf(t, light) > 14 * TILE;
    steer(light, 17);
    steer(heavy, through ? 17 : 14);
    return done();
  }, 15_000);
  t.link.axis(heavy, 'move', 0, 0);
  t.link.axis(light, 'move', 0, 0);
}

/** Runs a room out on the clock and on into the next room's start. */
async function runRoomOut(t: Play, room: number): Promise<void> {
  await t.runUntil(() => roomsStarted(t) >= room + 2 || t.session.state === 'ended', ROOM_MS + 30_000);
}

describe('Heavy & Light', () => {
  it('gives each phone a stick, Jump and a hold-to-reset, with its role, and one of each role in a crew of two', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move', mode: 'horizontal' });
      expect(screen.right).toHaveLength(2);
      expect(screen.right[0]).toMatchObject({ id: 'jump', label: 'Jump' });
      expect(screen.right[1]).toMatchObject({ id: 'reset', label: 'Reset', chargeMs: 1000 });
      expect(screen.status).toMatchObject({ score: 0 });
    }
    const roles = ['p1', 'p2'].map((id) => roleOf(t, id)).sort();
    expect(roles).toEqual(['Heavy', 'Light']);
    for (const id of ['p1', 'p2']) expect(status(t, id).icon).toBe(roleOf(t, id) === 'Heavy' ? 'brake' : 'flap');
    expect(t.hud.scores.at(-1)).toHaveLength(2);
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: ROOM_MS });
  });

  it('draws Heavies bigger than Lights, and never an avatar under 56 px, even in three split rooms', () => {
    const t = start({ players: 12 });
    t.run(100);
    const crews = t.saved()!.crews;
    expect(crews.map((c) => c.length)).toEqual([4, 4, 4]);
    // A split room on the stage, for a 1280 by 640 level.
    const r = layoutFor(3, areaFor(3, 12)).rooms[0]!;
    const zoom = Math.min(r.w / (ROOMS[0]!.source.grid[0]!.length * TILE), r.h / (ROOMS[0]!.source.grid.length * TILE));
    // The rooms' avatars first, then the race board's.
    const drawn = t.drawn().slice(0, 12);
    expect(t.drawn().length).toBeGreaterThanOrEqual(12);
    for (const d of drawn) expect(d.size * zoom).toBeGreaterThanOrEqual(MIN_AVATAR_PX - 0.01);
    const heavy = ids(12).find((id) => roleOf(t, id) === 'Heavy')!;
    const light = ids(12).find((id) => roleOf(t, id) === 'Light')!;
    expect(t.avatarOf(heavy)!.size).toBeGreaterThan(t.avatarOf(light)!.size);
  });

  it('lets a crew of two clear Hold Open through their phones, for a point each, and moves on to the next room', async () => {
    const t = start({ players: 2 });
    const heavy = roleOf(t, 'p1') === 'Heavy' ? 'p1' : 'p2';
    const light = heavy === 'p1' ? 'p2' : 'p1';
    t.run(50);
    await clearHoldOpen(t, heavy, light, () => t.hud.banners.includes('Cleared'));
    expect(t.sfx).toContain('goal');
    expect(status(t, heavy)).toMatchObject({ title: 'Done', score: 1 });
    // The result is saved at once, for a refresh in the break.
    expect(t.saved()!.room).toBe(1);
    expect(t.saved()!.points).toEqual({ [heavy]: 1, [light]: 1 });
    expect(t.saved()!.cleared[heavy]).toEqual([true]);
    await runRoomOut(t, 0);
    expect(t.hud.interstitials).toContain('Room 2');
    // Roles swap for the next room.
    expect(roleOf(t, heavy)).toBe('Light');
    expect(roleOf(t, light)).toBe('Heavy');
  });

  it('resets the room when two of the crew hold Reset, and shows one vote on its own', () => {
    const t = start({ players: 3 });
    t.run(50);
    t.link.axis('p1', 'move', 1, 0);
    t.run(600);
    t.link.axis('p1', 'move', 0, 0);
    const moved = xOf(t, 'p1');
    t.link.event('p1', 'reset', { n: 'down' });
    t.run(1100);
    expect((t.screen('p2') as GamepadScreen).right[1]!.pips).toEqual({ filled: 1, total: 2 });
    expect(t.sfx).not.toContain('reveal');
    t.link.event('p2', 'reset', { n: 'down' });
    t.run(1100);
    expect(t.sfx).toContain('reveal');
    t.run(50);
    expect(xOf(t, 'p1')).toBeLessThan(moved - TILE);
    expect((t.screen('p2') as GamepadScreen).right[1]!.pips).toBeUndefined();
  });

  it('lets a crew of two reset on one vote while the other is asleep, and counts no sleeper\'s vote', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.link.axis('p1', 'move', 1, 0);
    t.run(600);
    t.link.axis('p1', 'move', 0, 0);
    const moved = xOf(t, 'p1');
    // p2 votes, then falls asleep: the vote no longer counts, and one is enough now.
    t.link.event('p2', 'reset', { n: 'down' });
    t.run(1100);
    expect(t.sfx).not.toContain('reveal');
    t.link.disconnect('p2');
    t.run(100);
    expect(t.sfx).not.toContain('reveal');
    t.link.event('p1', 'reset', { n: 'down' });
    t.run(1100);
    expect(t.sfx).toContain('reveal');
    t.run(50);
    expect(xOf(t, 'p1')).toBeLessThan(moved - TILE);
  });

  it('plays all six rooms on the clock at two players, and ends with both sharing first place', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.session.state === 'ended', 7 * (ROOM_MS + 20_000));
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toHaveLength(1);
    expect([...outcome.result.placements[0]!].sort()).toEqual(['p1', 'p2']);
    expect(t.hud.banners.filter((b) => b === 'Time')).toHaveLength(6);
    expect(t.hud.interstitials).toEqual(['Room 2', 'Room 3', 'Room 4', 'Room 5', 'Room 6']);
  }, 60_000);

  it('plays only the first three rooms in a short game', async () => {
    const t = start({ players: 2, options: { rooms: '3' } });
    await t.runUntil(() => t.session.state === 'ended', 4 * (ROOM_MS + 20_000));
    expect(t.hud.interstitials).toEqual(['Room 2', 'Room 3']);
  }, 60_000);

  it('plays a full game with twelve players in three crews', async () => {
    const t = start({ players: 12 });
    await t.runUntil(() => t.session.state === 'ended', 7 * (ROOM_MS + 20_000));
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(ids(12).sort());
  }, 120_000);

  it('saves each room, and a refresh replays the room with points, crews and roles kept', async () => {
    const t = start({ players: 3 });
    await runRoomOut(t, 0);
    const saved = t.saved()!;
    expect(saved.room).toBe(1);
    expect(saved.cleared.p1).toEqual([false]);
    expect(saved.ms.p1).toBe(ROOM_MS);
    const back = start({ players: 3, resume: saved });
    expect(back.saved()).toEqual(saved);
    for (const id of ids(3)) expect(roleOf(back, id)).toBe(roleOf(t, id));
  });

  it('goes on with the next room after a refresh in the break, the last room\'s result kept', async () => {
    const t = start({ players: 2 });
    const roles = new Map(ids(2).map((id) => [id, roleOf(t, id)]));
    await t.runUntil(() => t.hud.banners.includes('Time'), ROOM_MS + 1000);
    t.run(100);
    const saved = t.saved()!;
    expect(saved.room).toBe(1);
    expect(saved.ms).toEqual({ p1: ROOM_MS, p2: ROOM_MS });
    expect(saved.cleared).toEqual({ p1: [false], p2: [false] });
    const back = start({ players: 2, resume: saved });
    expect(back.saved()!.room).toBe(1);
    expect(back.saved()!.ms).toEqual(saved.ms);
    // Room 2's roles: swapped.
    for (const id of ids(2)) expect(roleOf(back, id)).not.toBe(roles.get(id));
    expect(back.hud.timers.at(-1)).toMatchObject({ totalMs: ROOM_MS });
  });

  it('ends at once on a refresh after the last room, ranked by points', async () => {
    const saved: Saved = {
      room: 3,
      seed: 5,
      crews: [['p1', 'p2'], ['p3', 'p4', 'p5']],
      points: { p1: 4, p2: 4, p3: 7, p4: 7, p5: 7 },
      ms: Object.fromEntries(ids(5).map((id) => [id, 300_000])),
      cleared: Object.fromEntries(ids(5).map((id) => [id, [true, true, true]])),
      stats: Object.fromEntries(ids(5).map((id) => [id, emptyStats()])),
    };
    const t = playGame(game, { players: 5, options: { rooms: '3' }, resume: saved });
    active.push(t);
    expect(status(t, 'p1')).toMatchObject({ title: 'Done', score: 4 });
    t.go();
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.map((g) => [...g].sort())).toEqual([
      ['p3', 'p4', 'p5'],
      ['p1', 'p2'],
    ]);
  });

  it('ranks by points at the end of a resumed game', async () => {
    const saved: Saved = {
      room: 5,
      seed: 99,
      crews: [['p1', 'p2', 'p3', 'p4'], ['p5', 'p6', 'p7', 'p8']],
      points: { p1: 12, p2: 12, p3: 12, p4: 12, p5: 8, p6: 8, p7: 8, p8: 8 },
      ms: Object.fromEntries(ids(8).map((id) => [id, 500_000])),
      cleared: Object.fromEntries(ids(8).map((id) => [id, [true, true, true, true, true]])),
      stats: Object.fromEntries(ids(8).map((id) => [id, emptyStats()])),
    };
    const t = start({ players: 8, resume: saved });
    await t.runUntil(() => t.session.state === 'ended', ROOM_MS + 30_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.map((g) => [...g].sort())).toEqual([
      ['p1', 'p2', 'p3', 'p4'],
      ['p5', 'p6', 'p7', 'p8'],
    ]);
  });

  it('takes a kicked player out at once and replays the room for the smaller crew', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId).sort()).toEqual(['p1', 'p2']);
    expect(['p1', 'p2'].map((id) => roleOf(t, id)).sort()).toEqual(['Heavy', 'Light']);
    expect(t.session.state).toBe('running');
  });

  it('sets a player left alone in their crew to wait, then puts them in another crew for the next room', async () => {
    const t = start({ players: 5 });
    t.run(100);
    const pair = t.saved()!.crews.find((c) => c.length === 2)!;
    t.link.remove(pair[0]!);
    t.run(100);
    const lone = pair[1]!;
    expect(t.screen(lone)!.template).toBe('message');
    expect(status(t, lone).title).toBe('Waiting');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === lone)!.out).toBe(true);
    await runRoomOut(t, 0);
    expect(t.saved()!.crews.map((c) => c.length)).toEqual([4]);
    expect(t.saved()!.crews[0]).toContain(lone);
  });

  it('ends the room without a "Time" when kicks leave the last crew still in with one player', async () => {
    const t = start({ players: 5 });
    t.run(100);
    const crews = t.saved()!.crews;
    const pair = crews.find((c) => c.length === 2)!;
    const three = crews.find((c) => c.length === 3)!;
    const heavy = pair.find((id) => roleOf(t, id) === 'Heavy')!;
    const light = pair.find((id) => id !== heavy)!;
    await clearHoldOpen(t, heavy, light, () => status(t, heavy).title === 'Done');
    expect(status(t, heavy)).toMatchObject({ title: 'Done', place: 1 });
    expect(t.saved()!.room).toBe(0);
    // Two of the three leave: the one left waits, and nobody is still playing.
    t.link.remove(three[0]!);
    t.run(100);
    expect(t.saved()!.room).toBe(0);
    t.link.remove(three[1]!);
    t.run(100);
    expect(status(t, three[2]!).title).toBe('Waiting');
    expect(t.saved()!.room).toBe(1);
    expect(t.hud.banners).not.toContain('Time');
    expect(t.sfx).not.toContain('timer-end');
    // The pair keeps its points; the next room has everyone in one crew.
    expect(t.saved()!.points[heavy]).toBe(3);
    await runRoomOut(t, 0);
    expect(t.saved()!.crews.map((c) => c.length)).toEqual([3]);
  });

  it('shows a player whose phone has gone as asleep, and the door waits only for those awake', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });
});

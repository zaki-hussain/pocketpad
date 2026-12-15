// Magnet Mates: nobody clears a level alone (DESIGN.md "No one-player
// finishes"). A search plays one player through each level, from its start
// and from the spots a team only reaches together, and must never reach the
// exit. It is a go-explore: it keeps a snapshot of the room for every new place
// reached (half-tile cell, pole, standing or not, where the crate and the mates
// are), picks one (the least tried first), plays a few random moves from it
// (walk, hop, flip, for 50 to 800 ms) and keeps whatever new place that leads
// to. The same search is shown to find the ways one player can go alone (a
// hang, a crate step, the lift up top), so a pass means the way is shut, not
// that the search is weak.
//
// The same search runs with mates who never steer: asleep (out of play), idle
// (awake, never touching the phone), of either pole, in teams of two and three,
// and mates who hop a couple of times on cue. One player must not get the team
// home with them: a sleeper is never pushed into place or used as a magnet, and
// a mate is never carried there.
//
// The default run is a fast version of every case. MM_DEEP=1 runs the deep
// searches: more tries, more seeds, and the hop-on-cue mates on every level.

import { describe, expect, it } from 'vitest';

import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { TILE, getBody, parseLevel, teleport } from '../../client/src/games/_platform-kit/index.ts';
import { LEVELS, TILES } from '../../client/src/games/magnet-mates/levels.ts';
import type { Pole } from '../../client/src/games/magnet-mates/levels.ts';
import { Room } from '../../client/src/games/magnet-mates/room.ts';

const DEEP = process.env.MM_DEEP === '1';
/** Tries per search and seeds per case: the deep run, or the fast default. */
const ALONE_TRIES = DEEP ? 8000 : 2500;
const ALONE_SEEDS = DEEP ? [1, 2] : [1];
const MATE_TRIES = DEEP ? 4000 : 500;
const MATE_SEEDS = DEEP ? [3, 4] : [3];
const TIMEOUT = DEEP ? 600_000 : 60_000;

interface Move {
  x: number;
  hop: boolean;
  flip: boolean;
  ms: number;
}

interface Place {
  room: Room;
  tries: number;
  /** How far up and right the mates have got: the search leans on the best places. */
  score: number;
  /** Hops on cue the mates have used getting here. */
  used: number;
}

const ME = 'p1';
const STILL = { x: 0, y: 0 };
const HOP = { x: 0, y: -1 };

/** A mate who never steers: asleep, or awake with this pole, hopping on cue at most `hops` times. */
interface Mate {
  pole: Pole;
  asleep: boolean;
  hops?: number;
}

/** A seeded random number in [0, 1). */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function placeOf(room: Room, used: number): string | null {
  const b = room.body(ME);
  if (!b) return null;
  const crate = room.crates()[0]?.body;
  const half = TILE / 2;
  const c = crate ? `${Math.floor(crate.x / half)}:${Math.floor(crate.y / half)}${crate.pinned ? 'P' : ''}` : '-';
  // Where each mate is, too: shoving or carrying one somewhere new is a new place.
  const mates = room.members.slice(1).map((id) => {
    const m = room.body(id) ?? room.ghost(id);
    return m ? `${Math.floor(m.x / half)}:${Math.floor(m.y / half)}${m.ground ? 1 : 0}` : 'x';
  });
  return `${Math.floor(b.x / half)},${Math.floor(b.y / half)},${room.poles[ME]},${b.ground ? 1 : 0},${c},${mates.join(';')},${used}`;
}

/**
 * Searches one level with one player, from `from` (tiles, the body's centre)
 * or the start. True as soon as `goal` holds (by default: in the exit; with
 * awake mates, everyone awake in the exit).
 */
function search(
  level: number,
  options: {
    from?: readonly [number, number];
    goal?: (room: Room) => boolean;
    tries?: number;
    seed?: number;
    mates?: readonly Mate[];
    /** Where the mates start instead (tiles, the body's centre), and the flag already touched. */
    matesAt?: readonly [number, number];
    flag?: number;
  } = {},
): boolean {
  const mates = options.mates ?? [];
  const members = [ME, ...mates.map((_m, i) => `p${i + 2}`)];
  const mateOf = (id: string): Mate | undefined => mates[members.indexOf(id) - 1];
  // Only p1 steers. A mate's stick is at rest, but for a hop on cue.
  let stick = STILL;
  const hopping = new Set<string>();
  const reader = {
    stick: (id: string) => (id === ME ? stick : hopping.has(id) ? HOP : STILL),
    awake: (id: string) => id === ME || !mateOf(id)!.asleep,
  };
  const awake = members.filter((id) => reader.awake(id));
  const goal = options.goal ?? ((room: Room) => room.cleared || awake.every((id) => room.inside.has(id)));
  const random = seeded(options.seed ?? 1);
  const start = new Room(level, members, 7);
  mates.forEach((m, i) => (start.poles[members[i + 1]!] = m.pole));
  // From a spot: everyone there, the mates just behind p1.
  if (options.from) members.forEach((id, i) => teleport(getBody(start.world, id)!, (options.from![0] - 0.9 * i) * TILE, options.from![1] * TILE));
  if (options.matesAt) members.slice(1).forEach((id, i) => teleport(getBody(start.world, id)!, (options.matesAt![0] - 0.9 * i) * TILE, options.matesAt![1] * TILE));
  if (options.flag !== undefined) start.flag = options.flag;
  for (let t = 0; t < 200; t += STEP_MS) start.update(reader);
  // With awake mates, the way home is to carry them: often pick among the places that got them furthest.
  const lagging = awake.slice(1);
  const budget = mates.reduce((n, m) => n + (m.hops ?? 0), 0);
  const score = (room: Room): number =>
    Math.min(
      ...lagging.map((id) => {
        const b = room.body(id);
        return b ? -b.y / TILE + 0.3 * (b.x / TILE) : -99;
      }),
    );
  const places = new Map<string, Place>([[placeOf(start, 0)!, { room: start, tries: 0, score: score(start), used: 0 }]]);
  for (let i = 0; i < (options.tries ?? 8000); i++) {
    const all = [...places.values()];
    let pick = all[0]!;
    if (lagging.length > 0 && random() < 0.4) {
      const best = all.slice().sort((a, b) => b.score - a.score);
      pick = best[Math.floor(random() ** 3 * Math.min(best.length, 60))]!;
    } else {
      const weights = all.map((p) => 1 / Math.sqrt(1 + p.tries));
      let r = random() * weights.reduce((a, b) => a + b, 0);
      for (let k = 0; k < all.length; k++) {
        r -= weights[k]!;
        if (r <= 0) {
          pick = all[k]!;
          break;
        }
      }
    }
    pick.tries += 1;
    const room = pick.room.clone();
    let used = pick.used;
    let fell = false;
    const moves = 1 + Math.floor(random() * 4);
    for (let m = 0; m < moves && !fell; m++) {
      const move: Move = {
        x: [-1, -0.5, 0, 0.5, 1][Math.floor(random() * 5)]!,
        hop: random() < 0.4,
        flip: random() < 0.3,
        ms: [50, 100, 200, 400, 800][Math.floor(random() * 5)]!,
      };
      // Now and then a mate with hops left hops on cue at the start of the move.
      const cue = used < budget && random() < 0.15 ? members.find((id) => (mateOf(id)?.hops ?? 0) > 0) : undefined;
      if (cue) used += 1;
      if (move.flip) room.flip(ME);
      for (let t = 0; t < move.ms; t += STEP_MS) {
        stick = { x: move.x, y: move.hop && t < 50 ? -1 : 0 };
        hopping.clear();
        if (cue && t < 50) hopping.add(cue);
        const events = room.update(reader);
        if (goal(room)) return true;
        // p1 falling is a dead end; a mate falling (and coming back at the flag) is a way to try.
        if (events.some((e) => e.type === 'fell' && e.id === ME)) fell = true;
      }
    }
    hopping.clear();
    if (fell) continue;
    const key = placeOf(room, used);
    if (key !== null && !places.has(key)) places.set(key, { room, tries: 0, score: score(room), used });
  }
  return false;
}

/**
 * The re-check's Tower route: p1 plays it, and p2 (Minus) only hops twice, on
 * cue (h). Each move: stick x, hop, flip, ms[, h]. Before mates in a flight of
 * their own felt plates only after a while, p1 carried p2 through the level on it.
 */
const TOWER_TWO_HOPS =
  '1,1,1,200;0,1,0,133;1,0,0,17;1,1,0,33;0,0,0,500;0,1,1,50;1,1,0,133;1,1,1,300;-1,0,0,800;-0.25,0,1,800;' +
  '0.5,0,0,33;0,0,0,83;0,0,0,300;0.5,1,1,83;1,0,0,300;0,0,0,50;0,1,1,200;1,1,1,33;0.25,1,0,17;1,0,1,133;' +
  '-0.5,0,0,33;1,1,0,50;-0.25,1,1,300;-0.5,0,0,200;0,1,0,300;0.25,1,1,133;0,1,1,300;0,0,0,800;-0.5,1,0,133;' +
  '0,1,0,133;0,0,1,133;-0.5,1,0,83;0.25,0,0,50;0.25,0,0,300;1,0,1,800;0,0,1,133;-1,1,1,500;0.25,0,0,33;' +
  '0.25,0,0,17;1,0,0,300;0.25,1,1,500;1,0,1,50;0.25,1,0,200;0.5,0,0,50,h;0,1,0,83;0.25,0,0,200;1,0,0,300;' +
  '0,0,0,33;-0.5,0,0,33;-0.25,0,0,300;-0.25,0,0,500;0,0,0,500;-0.5,1,1,200;0.25,0,0,33;1,0,0,50;' +
  '-0.5,0,0,50;-0.25,0,1,17,h;0.25,0,1,17;0,1,0,50;0.25,0,1,800;0.25,1,1,200;-0.5,0,0,800;0.5,0,0,200;' +
  '0.5,0,0,50;0.5,0,0,33;0.25,1,0,50;0.25,0,0,133;0.5,0,0,50;-0.25,0,1,50;0.25,0,1,83;-1,0,1,17;' +
  '-0.25,0,1,500;0.5,0,0,133;-0.25,0,1,17;1,1,0,200;-0.25,1,1,500;-0.5,0,1,200;-0.5,1,0,133;1,0,1,50;' +
  '0.25,0,0,133;1,0,1,500;0,0,0,83;-0.5,0,1,200;-0.5,1,1,133;1,0,1,200;-1,0,1,50;-0.5,0,0,83;-0.25,0,0,50;' +
  '0,0,1,800;0,0,0,133;-0.25,0,0,300;-0.5,0,0,17;1,0,1,500;0.25,1,1,133;-0.5,0,0,83;0,0,0,17;0.5,1,0,133;' +
  '-1,0,1,50;-1,0,1,200;0.25,1,1,800;0.25,1,0,17;-0.25,1,1,83;0.25,0,0,800;-1,0,1,500;-0.25,0,1,33;' +
  '0,1,0,33;1,0,0,83;-0.5,0,0,50;0.5,1,0,500;-0.25,0,0,50;0.25,1,0,50;-1,1,1,50;-1,0,1,200;-0.5,1,1,17;' +
  '1,1,0,800;0.5,1,1,17;0,0,0,83;0.25,0,1,133;0,0,1,300;0.5,0,0,300;-1,0,0,500;-1,0,0,83;-0.25,0,0,800;' +
  '0.25,0,0,300;0.25,0,0,33;1,1,0,800;1,1,0,500;0,0,0,133;0.25,0,0,50;0.5,0,1,200;1,0,0,500;0.5,0,1,500;' +
  '-0.25,1,0,33;-0.5,0,0,33;-0.25,0,0,17;0,0,0,50;-0.5,1,0,33;0,1,0,50;1,0,0,300;0,1,1,800;-0.25,0,0,800';

function playTowerTwoHops(): Room {
  const room = new Room(5, [ME, 'p2'], 7);
  room.poles.p2 = -1;
  let p1 = STILL;
  let p2 = STILL;
  const reader = { stick: (id: string) => (id === ME ? p1 : p2), awake: () => true };
  for (let i = 0; i < 15; i++) room.update(reader);
  for (const move of TOWER_TWO_HOPS.split(';')) {
    const [x, hop, flip, ms, cue] = move.split(',');
    if (flip === '1') room.flip(ME);
    for (let t = 0; t < Number(ms); t += STEP_MS) {
      p1 = { x: Number(x), y: hop === '1' && t < 50 ? -1 : 0 };
      p2 = cue === 'h' && t < 50 ? HOP : STILL;
      room.update(reader);
      if (room.cleared) return room;
    }
  }
  return room;
}

const kitReady = (() => {
  try {
    parseLevel(LEVELS[0]!, TILES);
    return true;
  } catch {
    return false;
  }
})();

const standing = (test: (x: number, y: number) => boolean) => (room: Room) => {
  const b = room.body(ME);
  return !!b && b.ground && test(b.x / TILE, b.y / TILE);
};

describe.skipIf(!kitReady)(`Magnet Mates: nobody clears a level alone${DEEP ? ' (deep)' : ''}`, () => {
  // Spots a team reaches only together; from each, the rest still takes a mate.
  const ALONE: { level: number; name: string; from?: readonly [number, number] }[] = [
    { level: 0, name: 'Step Up' },
    { level: 1, name: 'Wide Gap' },
    { level: 2, name: 'Monkey Bars' },
    { level: 2, name: 'Monkey Bars, past the pit', from: [16.5, 10.625] },
    { level: 3, name: 'Crate Lift' },
    { level: 3, name: 'Crate Lift, up on the shelf', from: [14.5, 8.625] },
    { level: 4, name: 'Heavy Lift' },
    { level: 5, name: 'Tower' },
    { level: 5, name: 'Tower, on the first ledge', from: [8.5, 7.625] },
    { level: 5, name: 'Tower, across the gap', from: [17, 7.625] },
    { level: 5, name: 'Tower, at the foot of the exit shelf', from: [19.5, 7.625] },
  ];
  for (const c of ALONE) {
    it(`${c.name}: one player never reaches the exit`, { timeout: TIMEOUT }, () => {
      for (const seed of ALONE_SEEDS) expect(search(c.level, { from: c.from, seed, tries: ALONE_TRIES })).toBe(false);
    });
  }

  // With mates who never steer, from the start and from the spots past each barrier.
  const MATES: { name: string; mates: Mate[] }[] = [
    { name: 'a sleeping Plus mate', mates: [{ pole: 1, asleep: true }] },
    { name: 'a sleeping Minus mate', mates: [{ pole: -1, asleep: true }] },
    { name: 'two sleeping mates', mates: [{ pole: 1, asleep: true }, { pole: -1, asleep: true }] },
    { name: 'an idle Plus mate', mates: [{ pole: 1, asleep: false }] },
    { name: 'an idle Minus mate', mates: [{ pole: -1, asleep: false }] },
    { name: 'two idle mates', mates: [{ pole: 1, asleep: false }, { pole: -1, asleep: false }] },
    { name: 'two idle Plus mates', mates: [{ pole: 1, asleep: false }, { pole: 1, asleep: false }] },
  ];
  for (const c of ALONE) {
    for (const m of MATES) {
      it(`${c.name}, with ${m.name}: one player never gets the team home`, { timeout: TIMEOUT }, () => {
        for (const seed of MATE_SEEDS) expect(search(c.level, { from: c.from, seed, tries: MATE_TRIES, mates: m.mates })).toBe(false);
      });
    }
  }

  it('never carries an idle mate who starts under the Monkey Bars: they fall, and stay put past the pit', { timeout: TIMEOUT }, () => {
    for (const pole of [1, -1] as const) {
      const mates = [{ pole, asleep: false }];
      expect(search(2, { from: [16.5, 10.625], matesAt: [12.5, 7.4], flag: 0, seed: 4, tries: DEEP ? 4000 : 1000, mates })).toBe(false);
    }
  });

  it('never carries a mate who only hops twice on cue through the Tower: the re-check route fails', { timeout: TIMEOUT }, () => {
    const room = playTowerTwoHops();
    expect(room.cleared).toBe(false);
    // Nor any route the search finds, with either pole.
    for (const pole of [1, -1] as const) {
      expect(search(5, { seed: 5, tries: DEEP ? 6000 : 1500, mates: [{ pole, asleep: false, hops: 2 }] })).toBe(false);
    }
  });

  // Deep only: a mate who hops twice on cue, through every level that takes more than two hops each.
  // (Step Up and Wide Gap are a boost or fling and a tow: two hops at the right moments are a mate's
  // whole part there, as they are on the last wall from its foot. That is playing, not watching.)
  const LONG = ['Monkey Bars', 'Crate Lift', 'Heavy Lift', 'Tower', 'Tower, on the first ledge'];
  for (const c of DEEP ? ALONE.filter((a) => LONG.includes(a.name)) : []) {
    it(`${c.name}, with a mate who hops twice on cue: one player never gets the team home`, { timeout: TIMEOUT }, () => {
      for (const pole of [1, -1] as const) {
        for (const seed of MATE_SEEDS) expect(search(c.level, { from: c.from, seed, tries: MATE_TRIES, mates: [{ pole, asleep: false, hops: 2 }] })).toBe(false);
      }
    });
  }

  it('finds the ways one player can go alone, so it is strong enough to trust', { timeout: TIMEOUT }, () => {
    // A hang across Monkey Bars' pit.
    expect(search(2, { goal: standing((x) => x > 14.6) })).toBe(true);
    // Up Crate Lift's shelf off the crate.
    expect(search(3, { goal: standing((_x, y) => y < 9) })).toBe(true);
    // Up on Heavy Lift's shelf, one player and the plated face lift the crate and clear it.
    expect(search(4, { from: [14.5, 7.625] })).toBe(true);
  });
});

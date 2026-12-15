// Magnet Mates: nobody clears a level alone (DESIGN.md "No one-player
// finishes"). A search plays one player through each level, from its start
// and from the spots a team only reaches together, and must never reach the
// exit. It is a go-explore: it keeps a snapshot of the room for every new place
// reached (half-tile cell, pole, standing or not, where the crate is), picks one
// (the least tried first), plays a few random moves from it (walk, hop, flip,
// for 50 to 800 ms) and keeps whatever new place that leads to. The same search
// is shown to find the ways one player can go alone (a hang, a crate step, the
// lift up top), so a pass means the way is shut, not that the search is weak.
//
// The same search runs with mates who never touch their phone: asleep (out of
// play) or awake and idle, of either pole, in teams of two and three. One
// player must not get the team home with them: a sleeper is never pushed into
// place or used as a magnet, and an idle mate is never carried there.

import { describe, expect, it } from 'vitest';

import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { TILE, getBody, parseLevel, teleport } from '../../client/src/games/_platform-kit/index.ts';
import { LEVELS, TILES } from '../../client/src/games/magnet-mates/levels.ts';
import type { Pole } from '../../client/src/games/magnet-mates/levels.ts';
import { Room } from '../../client/src/games/magnet-mates/room.ts';

interface Move {
  x: number;
  hop: boolean;
  flip: boolean;
  ms: number;
}

interface Place {
  room: Room;
  tries: number;
  /** How far up and right the idle mates have got: the search leans on the best places. */
  score: number;
}

const ME = 'p1';
const STILL = { x: 0, y: 0 };

/** A mate who never touches their phone: asleep, or awake with this pole. */
interface Mate {
  pole: Pole;
  asleep: boolean;
}

/** Only p1 plays: the mates' sticks stay at rest. */
const readerFor = (mates: readonly Mate[]) => (stick: { x: number; y: number }) => ({
  stick: (id: string) => (id === ME ? stick : STILL),
  awake: (id: string) => id === ME || !mates[Number(id.slice(1)) - 2]!.asleep,
});

/** A seeded random number in [0, 1). */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function placeOf(room: Room): string | null {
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
  return `${Math.floor(b.x / half)},${Math.floor(b.y / half)},${room.poles[ME]},${b.ground ? 1 : 0},${c},${mates.join(';')}`;
}

/**
 * Searches one level with one player, from `from` (tiles, the body's centre)
 * or the start. True as soon as `goal` holds (by default: in the exit).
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
  const reader = readerFor(mates);
  const members = [ME, ...mates.map((_m, i) => `p${i + 2}`)];
  // Alone or with sleepers: p1 must not reach the exit. With idle mates: the awake must not all get home.
  const awake = members.filter((_id, i) => i === 0 || !mates[i - 1]!.asleep);
  const goal = options.goal ?? ((room: Room) => room.cleared || awake.every((id) => room.inside.has(id)));
  const random = seeded(options.seed ?? 1);
  const start = new Room(level, members, 7);
  mates.forEach((m, i) => (start.poles[members[i + 1]!] = m.pole));
  // From a spot: everyone there, the mates just behind p1.
  if (options.from) members.forEach((id, i) => teleport(getBody(start.world, id)!, (options.from![0] - 0.9 * i) * TILE, options.from![1] * TILE));
  if (options.matesAt) members.slice(1).forEach((id, i) => teleport(getBody(start.world, id)!, (options.matesAt![0] - 0.9 * i) * TILE, options.matesAt![1] * TILE));
  if (options.flag !== undefined) start.flag = options.flag;
  const still = reader({ x: 0, y: 0 });
  for (let t = 0; t < 200; t += STEP_MS) start.update(still);
  // With idle mates, the way home is to carry them: often pick among the places that got them furthest.
  const idle = members.filter((_id, i) => i > 0 && !mates[i - 1]!.asleep);
  const score = (room: Room): number =>
    Math.min(
      ...idle.map((id) => {
        const b = room.body(id);
        return b ? -b.y / TILE + 0.3 * (b.x / TILE) : -99;
      }),
    );
  const places = new Map<string, Place>([[placeOf(start)!, { room: start, tries: 0, score: score(start) }]]);
  for (let i = 0; i < (options.tries ?? 8000); i++) {
    const all = [...places.values()];
    let pick = all[0]!;
    if (idle.length > 0 && random() < 0.4) {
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
    let fell = false;
    const moves = 1 + Math.floor(random() * 4);
    for (let m = 0; m < moves && !fell; m++) {
      const move: Move = {
        x: [-1, -0.5, 0, 0.5, 1][Math.floor(random() * 5)]!,
        hop: random() < 0.4,
        flip: random() < 0.3,
        ms: [50, 100, 200, 400, 800][Math.floor(random() * 5)]!,
      };
      if (move.flip) room.flip(ME);
      for (let t = 0; t < move.ms; t += STEP_MS) {
        const events = room.update(reader({ x: move.x, y: move.hop && t < 50 ? -1 : 0 }));
        if (goal(room)) return true;
        // p1 falling is a dead end; a mate falling (and coming back at the flag) is a way to try.
        if (events.some((e) => e.type === 'fell' && e.id === ME)) fell = true;
      }
    }
    if (fell) continue;
    const key = placeOf(room);
    if (key !== null && !places.has(key)) places.set(key, { room, tries: 0, score: score(room) });
  }
  return false;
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

describe.skipIf(!kitReady)('Magnet Mates: nobody clears a level alone', () => {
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
    it(`${c.name}: one player never reaches the exit`, { timeout: 60_000 }, () => {
      expect(search(c.level, { from: c.from, seed: 1 })).toBe(false);
      expect(search(c.level, { from: c.from, seed: 2 })).toBe(false);
    });
  }

  // With mates who never touch their phone, from the start and from the spots past each barrier.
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
      it(`${c.name}, with ${m.name}: one player never gets the team home`, { timeout: 60_000 }, () => {
        expect(search(c.level, { from: c.from, seed: 3, tries: 4000, mates: m.mates })).toBe(false);
      });
    }
  }

  it('never carries an idle mate who starts under the Monkey Bars: they fall, and stay put past the pit', { timeout: 60_000 }, () => {
    for (const pole of [1, -1] as const) {
      const mates = [{ pole, asleep: false }];
      expect(search(2, { from: [16.5, 10.625], matesAt: [12.5, 7.4], flag: 0, seed: 4, tries: 4000, mates })).toBe(false);
    }
  });

  it('finds the ways one player can go alone, so it is strong enough to trust', { timeout: 60_000 }, () => {
    // A hang across Monkey Bars' pit.
    expect(search(2, { goal: standing((x) => x > 14.6) })).toBe(true);
    // Up Crate Lift's shelf off the crate.
    expect(search(3, { goal: standing((_x, y) => y < 9) })).toBe(true);
    // Up on Heavy Lift's shelf, one player and the plated face lift the crate and clear it.
    expect(search(4, { from: [14.5, 7.625] })).toBe(true);
  });
});

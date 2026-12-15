// Mafia's vote reveal on the TV (art.ts voteLayout): at every room size, each
// group of voters' faces sits clear of every other group and of every seat, with
// its count right beside its own faces, inside the TV's safe area.

import { describe, expect, it } from 'vitest';

import { MINI, RING, countWidth, seatBox, seatPositions, seatSize, tagWidth, voteLayout } from '../../client/src/games/mafia/art.ts';
import type { Box, Seat, VoteGroup, VoteSpot } from '../../client/src/games/mafia/art.ts';
import { NOBODY } from '../../client/src/games/mafia/rules.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

const SAFE = { left: 96, right: 1824, top: 54, bottom: 1026 };

/** The gap between two boxes, negative where they overlap. */
function gap(a: Box, b: Box): number {
  return Math.max(Math.abs(a.x - b.x) - (a.w + b.w) / 2, Math.abs(a.y - b.y) - (a.h + b.h) / 2);
}

/** How far a seat is from the nearest edge of a group. */
function reach(box: Box, seat: Seat): number {
  const dx = Math.max(0, Math.abs(seat.x - box.x) - box.w / 2);
  const dy = Math.max(0, Math.abs(seat.y - box.y) - box.h / 2);
  return Math.hypot(dx, dy);
}

interface Room {
  n: number;
  seats: Seat[];
  clear: Box[];
}

function room(n: number): Room {
  const seats = seatPositions(n);
  const scale = n > 9 ? 0.85 : 1;
  // Twelve-letter names: the widest tags there can be.
  return { n, seats, clear: seats.map((seat) => seatBox(seat, seatSize(n), tagWidth('Wwwwwwwwwwww', scale))) };
}

/** Votes as a choice per voter: a seat index, or -1 for Nobody. */
function groupsOf(r: Room, votes: number[]): VoteGroup[] {
  const counts = new Map<number, number>();
  for (const v of votes) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([seat, voters]) => ({ choice: seat < 0 ? NOBODY : `p${seat}`, seat: seat < 0 ? null : r.seats[seat]!, voters }));
}

function check(r: Room, votes: number[], what: string): VoteSpot[] {
  const groups = groupsOf(r, votes);
  const spots = voteLayout(groups, r.clear);
  expect(spots).toHaveLength(groups.length);
  spots.forEach((spot, i) => {
    const label = `${what}: ${spot.choice}`;
    const { box } = spot;
    // Inside the safe area.
    expect(box.x - box.w / 2, label).toBeGreaterThanOrEqual(SAFE.left);
    expect(box.x + box.w / 2, label).toBeLessThanOrEqual(SAFE.right);
    expect(box.y - box.h / 2, label).toBeGreaterThanOrEqual(SAFE.top);
    expect(box.y + box.h / 2, label).toBeLessThanOrEqual(SAFE.bottom);
    // Clear of every seat and of every other group.
    r.clear.forEach((seat, s) => expect(gap(box, seat), `${label} on seat ${s}`).toBeGreaterThanOrEqual(8));
    spots.forEach((other, j) => {
      if (j !== i) expect(gap(box, other.box), `${label} on ${other.choice}`).toBeGreaterThanOrEqual(8);
    });
    // One face per vote, all inside the group, and the count right after the faces on the same line.
    expect(spot.faces).toHaveLength(groups[i]!.voters);
    const right = Math.max(...spot.faces.map((f) => f.x + MINI / 2));
    for (const face of spot.faces) {
      expect(face.x - MINI / 2, label).toBeGreaterThanOrEqual(box.x - box.w / 2 - 0.5);
      expect(face.y - MINI / 2, label).toBeGreaterThanOrEqual(box.y - box.h / 2 - 0.5);
      expect(face.y + MINI / 2, label).toBeLessThanOrEqual(box.y + box.h / 2 + 0.5);
    }
    const countLeft = spot.count.x - countWidth(groups[i]!.voters) / 2;
    expect(countLeft - right, label).toBeGreaterThanOrEqual(4);
    expect(countLeft - right, label).toBeLessThanOrEqual(16);
    expect(spot.count.y).toBeCloseTo(box.y, 5);
    expect(spot.count.x + countWidth(groups[i]!.voters) / 2).toBeLessThanOrEqual(box.x + box.w / 2 + 0.5);
    // Nobody's group carries its cross; a player's sits nearer their own seat than the middle does.
    if (spot.choice === NOBODY) expect(spot.cross).not.toBeNull();
    else {
      const seat = groups[i]!.seat!;
      expect(spot.cross).toBeNull();
      expect(reach(box, seat), label).toBeLessThan(Math.hypot(RING.x - seat.x, RING.y - seat.y));
      // A group of one row (the crowded case: many small groups) is never clearly nearer someone else's seat than its own.
      // A bigger group may be pushed further in, but then most of the room voted together and there is little to mix up.
      if (groups[i]!.voters <= 4) for (const other of r.seats) expect(reach(box, seat), `${label} near another seat`).toBeLessThan(reach(box, other) * 1.2 + 1);
    }
  });
  return spots;
}

describe('Mafia: the vote reveal', () => {
  for (let n = 5; n <= 12; n++) {
    it(`keeps every group and its count clear of the rest with ${n} players`, () => {
      const r = room(n);
      // One player is out (a vote happens after a night): n - 1 voters.
      const voters = n - 1;
      // Everyone for a different player.
      check(r, Array.from({ length: voters }, (_, i) => (i + 1) % n), 'spread');
      // Everyone on one player, for each seat in turn.
      for (let s = 0; s < n; s++) check(r, Array(voters).fill(s), `all on ${s}`);
      // Everyone for Nobody.
      check(r, Array(voters).fill(-1), 'all nobody');
      // Two neighbours split the room, and Nobody takes one.
      for (let s = 0; s < n; s++) check(r, Array.from({ length: voters }, (_, i) => (i === 0 ? -1 : i % 2 === 0 ? s : (s + 1) % n)), `split ${s}`);
      // Every seat but one gets a vote, and Nobody a couple.
      check(r, [...Array.from({ length: voters - 2 }, (_, i) => i), -1, -1], 'nearly all');
      // At random.
      const random = createRandom(n);
      for (let trial = 0; trial < 120; trial++) {
        const options = [-1, ...Array.from({ length: n }, (_, i) => i)];
        const count = random.int(1, voters);
        check(
          r,
          Array.from({ length: count }, () => random.pick(options)),
          `random ${trial}`,
        );
      }
    });
  }
});

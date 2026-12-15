// Tug of War fairness: uneven teams of equally skilled players, played out on the
// game's own rules (client/src/games/tug-of-war/rules.ts). The smaller team's boost
// (BOOST_EXPONENT) should give it an even chance. Started as the checker's sim.
//
// A player taps at their own tempo (a little rushed or dragged), with noise on
// every tap, re-syncing a little to the drum each beat, and now and then looks
// away for a few beats. Every tap reaches the host after the phone's own lag plus
// some jitter, and is seen at the next 60 Hz step, as on the real host.

import { describe, expect, it } from 'vitest';

import { ROUND_MS, Rope, matchOver, matchWinner, tempoFor } from '../../client/src/games/tug-of-war/rules.ts';
import type { Team } from '../../client/src/games/tug-of-war/rules.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { Random } from '../../client/src/sdk/helpers.ts';

const STEP = 1000 / 60;
/** Matches a pairing plays: about two and a half rounds each. */
const MATCHES = 160;

interface Human {
  /** Their own beat as a share of the drum's: 1.03 drags a little. */
  bias: number;
  /** Noise on each tap, ms. */
  sd: number;
  /** Where their taps sit against the drum, ms. */
  phase: number;
  /** Chance each beat of looking away for a few beats. */
  lapse: number;
}

/** How alike the players are. */
interface Spread {
  biasSd: number;
  sdLo: number;
  sdHi: number;
  lapse: number;
}

const NARROW: Spread = { biasSd: 0.03, sdLo: 15, sdHi: 45, lapse: 0.01 };
const WIDE: Spread = { biasSd: 0.06, sdLo: 15, sdHi: 90, lapse: 0.03 };

const gauss = (rnd: Random): number => Math.sqrt(-2 * Math.log(rnd.next() + 1e-12)) * Math.cos(2 * Math.PI * rnd.next());

function makeHuman(rnd: Random, s: Spread): Human {
  return { bias: 1 + s.biasSd * gauss(rnd), sd: s.sdLo + rnd.next() * (s.sdHi - s.sdLo), phase: gauss(rnd) * 30, lapse: s.lapse };
}

/** A player's taps for a round of `ms` at period `p`, on their phone's clock. */
function taps(rnd: Random, h: Human, p: number, ms: number): number[] {
  const out: number[] = [];
  let t = p + h.phase;
  let lapseUntil = 0;
  while (t < ms) {
    if (t > lapseUntil) out.push(t + gauss(rnd) * h.sd);
    if (rnd.next() < h.lapse) lapseUntil = t + p * (2 + 3 * rnd.next());
    t += p * h.bias;
    // People pull back towards the drum.
    t += (Math.round(t / p) * p - t) * 0.25;
  }
  return out;
}

/** When the host sees each tap: lag, jitter, then the next 60 Hz step. */
function arrivals(rnd: Random, list: number[], lag: number, jitter: number): number[] {
  return list.map((t) => Math.ceil((t + lag + Math.max(-lag + 5, gauss(rnd) * jitter)) / STEP) * STEP).sort((a, b) => a - b);
}

/** One round; the winning team (0 for a draw). */
function playRound(rnd: Random, players: { team: Team; h: Human }[], round: number): Team | 0 {
  const p = tempoFor(round);
  const rope = new Rope(p);
  const events: [number, string][] = [];
  players.forEach((pl, i) => {
    rope.add(String(i), pl.team);
    const lag = 50 + rnd.next() * 100;
    for (const at of arrivals(rnd, taps(rnd, pl.h, p, ROUND_MS + 400), lag, 15)) events.push([at, String(i)]);
  });
  events.sort((a, b) => a[0] - b[0]);
  let e = 0;
  for (let step = 1; ; step++) {
    const now = step * STEP;
    while (e < events.length && events[e]![0] <= now + 1e-6) {
      rope.tap(events[e]![1], now);
      e++;
    }
    const crossed = rope.step(1 / 60);
    if (crossed !== null) return crossed;
    if (now >= ROUND_MS) return rope.leader();
  }
}

/** The bigger team's share of rounds and of matches, `small` against `big`. */
function bigShare(small: number, big: number, spread: Spread, seed: number): { rounds: number; matches: number } {
  const rnd = createRandom(seed);
  let bigRounds = 0;
  let rounds = 0;
  let bigMatches = 0;
  for (let m = 0; m < MATCHES; m++) {
    // The bigger team takes each side in turn.
    const bigTeam: Team = m % 2 === 0 ? 2 : 1;
    const smallTeam: Team = bigTeam === 1 ? 2 : 1;
    const players = [
      ...Array.from({ length: small }, () => ({ team: smallTeam, h: makeHuman(rnd, spread) })),
      ...Array.from({ length: big }, () => ({ team: bigTeam, h: makeHuman(rnd, spread) })),
    ];
    const wins = { 1: 0, 2: 0 };
    let round = 1;
    while (!matchOver(wins, round - 1)) {
      const winner = playRound(rnd, players, round);
      if (winner !== 0) wins[winner] += 1;
      rounds += 1;
      if (winner === bigTeam) bigRounds += 1;
      round += 1;
    }
    if (matchWinner(wins) === bigTeam) bigMatches += 1;
  }
  return { rounds: bigRounds / rounds, matches: bigMatches / MATCHES };
}

describe('Tug of War fairness', () => {
  const pairings = [
    [1, 2],
    [2, 3],
    [3, 4],
    [5, 6],
  ] as const;
  for (const [name, spread] of [
    ['alike', NARROW],
    ['mixed', WIDE],
  ] as const) {
    for (const [small, big] of pairings) {
      it(`gives ${small} against ${big} an even contest, with ${name} players`, () => {
        const share = bigShare(small, big, spread, small * 100 + big + (spread === WIDE ? 7 : 0));
        const label = `${small}v${big} ${name}: the bigger team took ${Math.round(share.rounds * 100)}% of rounds, ${Math.round(share.matches * 100)}% of matches`;
        expect(share.rounds, label).toBeGreaterThanOrEqual(0.4);
        expect(share.rounds, label).toBeLessThanOrEqual(0.6);
        expect(share.matches, label).toBeGreaterThanOrEqual(0.4);
        expect(share.matches, label).toBeLessThanOrEqual(0.6);
      }, 60_000);
    }
  }
});

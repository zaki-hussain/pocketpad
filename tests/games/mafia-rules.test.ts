import { describe, expect, it } from 'vitest';

import { manifest } from '../../client/src/games/mafia/manifest.ts';
import {
  NOBODY,
  deal,
  defaultMafia,
  discussMs,
  mafiaTarget,
  maxMafia,
  nightVictim,
  scriptLine,
  tally,
  winner,
} from '../../client/src/games/mafia/rules.ts';
import type { Role } from '../../client/src/games/mafia/rules.ts';
import { NARRATION, PACING } from '../../client/src/games/mafia/script.ts';
import { resolveOptions } from '../../client/src/sdk/game.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const count = (roles: Record<string, Role>, role: Role): number => Object.values(roles).filter((r) => r === role).length;

describe('Mafia setup', () => {
  it('pre-sets the Mafia count from the room, and caps it so no game ends at the first dawn', () => {
    expect([5, 6, 7, 8, 9, 10, 11, 12].map(defaultMafia)).toEqual([1, 1, 2, 2, 2, 3, 3, 3]);
    expect([5, 6, 7, 8, 9, 10, 11, 12].map(maxMafia)).toEqual([1, 2, 2, 3, 3, 4, 4, 5]);
    for (let n = 5; n <= 12; n++) {
      // One night's kill still leaves the Mafia fewer than the town: no game ends at the first dawn.
      const mafia = maxMafia(n);
      expect(mafia, `${n} players`).toBeLessThan(n - mafia - 1);
      // And it is the most that does: one more could end the game that morning.
      expect(mafia + 1, `${n} players`).toBeGreaterThanOrEqual(n - (mafia + 1) - 1);
      // The pre-set count is always allowed.
      expect(defaultMafia(n)).toBeLessThanOrEqual(mafia);
    }
  });

  it('gives the host a stepper for the Mafia and switches for the Doctor and Detective', () => {
    expect(resolveOptions(manifest, 5)).toEqual({ mafia: 1, doctor: true, detective: true });
    expect(resolveOptions(manifest, 8)).toEqual({ mafia: 2, doctor: true, detective: true });
    expect(resolveOptions(manifest, 12)).toEqual({ mafia: 3, doctor: true, detective: true });
    // Capped below half the room, whatever the host asks.
    expect(resolveOptions(manifest, 6, { mafia: 5 }).mafia).toBe(2);
    expect(resolveOptions(manifest, 12, { mafia: 9 }).mafia).toBe(5);
    expect(manifest.minPlayers).toBe(5);
    expect(manifest.maxPlayers).toBe(12);
  });

  it('deals every player one role: the Mafia asked for, a Doctor and a Detective if on, villagers for the rest', () => {
    for (let n = 5; n <= 12; n++) {
      const roles = deal(ids(n), { mafia: defaultMafia(n), doctor: true, detective: true }, createRandom(n));
      // In the players' own order: not even the order of the keys says who is who.
      expect(Object.keys(roles)).toEqual(ids(n));
      expect(count(roles, 'mafia')).toBe(defaultMafia(n));
      expect(count(roles, 'doctor')).toBe(1);
      expect(count(roles, 'detective')).toBe(1);
      expect(count(roles, 'villager')).toBe(n - defaultMafia(n) - 2);
    }
    const plain = deal(ids(7), { mafia: 2, doctor: false, detective: false }, createRandom(3));
    expect(count(plain, 'mafia')).toBe(2);
    expect(count(plain, 'villager')).toBe(5);
    expect(count(deal(ids(6), { mafia: 4, doctor: true, detective: false }, createRandom(1)), 'mafia')).toBe(2);
  });

  it('deals at random, the same from the same seed', () => {
    const a = deal(ids(10), { mafia: 3, doctor: true, detective: true }, createRandom(11));
    expect(deal(ids(10), { mafia: 3, doctor: true, detective: true }, createRandom(11))).toEqual(a);
    const mafiaSeats = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      const roles = deal(ids(10), { mafia: 3, doctor: true, detective: true }, createRandom(seed));
      for (const [id, role] of Object.entries(roles)) if (role === 'mafia') mafiaSeats.add(id);
    }
    expect(mafiaSeats.size).toBe(10);
  });
});

describe('Mafia nights', () => {
  const roles: Record<string, Role> = { m1: 'mafia', m2: 'mafia', m3: 'mafia', d: 'doctor', c: 'detective', v1: 'villager', v2: 'villager' };
  const all = new Set(Object.keys(roles));

  it('takes the Mafia’s most picked target', () => {
    expect(mafiaTarget({ m1: 'v1', m2: 'v1', m3: 'v2' }, roles, all, createRandom(1))).toBe('v1');
    expect(mafiaTarget({ m1: 'd' }, roles, all, createRandom(1))).toBe('d');
  });

  it('never takes one of the Mafia’s own', () => {
    expect(mafiaTarget({ m1: 'm2', m2: 'v1', m3: 'm2' }, roles, all, createRandom(1))).toBe('v1');
    // Only teammates picked: as if nobody picked, someone from the town.
    for (let seed = 0; seed < 20; seed++) expect(roles[mafiaTarget({ m1: 'm2', m2: 'm1' }, roles, all, createRandom(seed))!]).not.toBe('mafia');
  });

  it('settles a split at random between the tied picks', () => {
    const seen = new Set<string | null>();
    for (let seed = 0; seed < 30; seed++) seen.add(mafiaTarget({ m1: 'v1', m2: 'v2' }, roles, all, createRandom(seed)));
    expect(seen).toEqual(new Set(['v1', 'v2']));
  });

  it('counts only living Mafia players picking living targets', () => {
    const living = new Set(['m1', 'm2', 'd', 'c', 'v1']);
    // m3 is out, v2 is out, and the Doctor's pick here is not a Mafia pick.
    expect(mafiaTarget({ m1: 'c', m3: 'v1', d: 'v1', m2: 'v2' }, roles, living, createRandom(2))).toBe('c');
  });

  it('takes someone from the town at random when no Mafia player picks', () => {
    const seen = new Set<string | null>();
    for (let seed = 0; seed < 60; seed++) seen.add(mafiaTarget({}, roles, all, createRandom(seed)));
    expect(seen).toEqual(new Set(['d', 'c', 'v1', 'v2']));
  });

  it('loses nobody when the Doctor protects the target', () => {
    expect(nightVictim('v1', 'v1', all)).toBeNull();
    expect(nightVictim('v1', 'v2', all)).toBe('v1');
    expect(nightVictim('v1', null, all)).toBe('v1');
    expect(nightVictim(null, null, all)).toBeNull();
    expect(nightVictim('v1', null, new Set(['m1']))).toBeNull();
  });
});

describe('Mafia days', () => {
  const living = new Set(['a', 'b', 'c', 'd', 'e']);

  it('votes out whoever has the most votes', () => {
    expect(tally({ a: 'c', b: 'c', c: 'a', d: 'c', e: 'b' }, living).out).toBe('c');
    expect(tally({ a: 'c', b: 'c', c: 'a' }, living).out).toBe('c');
  });

  it('sends nobody out on a tie at the top', () => {
    expect(tally({ a: 'c', b: 'c', c: 'a', d: 'a', e: 'b' }, living).out).toBeNull();
    expect(tally({ a: 'b', b: 'a' }, living).out).toBeNull();
  });

  it('sends nobody out when "nobody" leads or ties, or no one votes', () => {
    expect(tally({ a: NOBODY, b: NOBODY, c: 'a' }, living).out).toBeNull();
    expect(tally({ a: NOBODY, b: 'c' }, living).out).toBeNull();
    expect(tally({}, living).out).toBeNull();
  });

  it('ignores the votes of the eliminated, and votes for them', () => {
    const fewer = new Set(['a', 'b', 'c']);
    const result = tally({ a: 'b', d: 'c', e: 'c', b: 'e', c: 'b' }, fewer);
    expect(result.out).toBe('b');
    expect([...result.counts]).toEqual([['b', 2]]);
  });

  it('lets the discussion grow with the room, up to a cap', () => {
    expect(discussMs(3, PACING)).toBe(PACING.discussBaseMs + 3 * PACING.discussPerPlayerMs);
    expect(discussMs(12, PACING)).toBeLessThanOrEqual(PACING.discussMaxMs);
  });
});

describe('Mafia wins', () => {
  const roles: Record<string, Role> = { m1: 'mafia', m2: 'mafia', d: 'doctor', v1: 'villager', v2: 'villager', v3: 'villager' };

  it('goes on while the Mafia are fewer than the town', () => {
    expect(winner(roles, Object.keys(roles))).toBeNull();
    expect(winner(roles, ['m1', 'd', 'v1'])).toBeNull();
  });

  it('gives the town the win when no Mafia are left', () => {
    expect(winner(roles, ['d', 'v1', 'v2'])).toBe('town');
  });

  it('gives the Mafia the win when they equal the town', () => {
    expect(winner(roles, ['m1', 'm2', 'v1', 'v2'])).toBe('mafia');
    expect(winner(roles, ['m1', 'v1'])).toBe('mafia');
    expect(winner(roles, ['m1', 'm2', 'v1'])).toBe('mafia');
  });
});

describe('Mafia script lines', () => {
  it('picks a variant and fills in the name or number', () => {
    const line = scriptLine('killed', createRandom(4), { name: 'Sam' });
    expect(NARRATION.killed.map((l) => l.say.replace('{name}', 'Sam'))).toContain(line.say);
    expect(line.show).toContain('Sam');
    expect(scriptLine('replayNight', createRandom(1), { n: 3 }).show).toBe('Night 3');
    const said = new Set<string>();
    for (let seed = 0; seed < 40; seed++) said.add(scriptLine('nightFalls', createRandom(seed)).say);
    expect(said.size).toBe(NARRATION.nightFalls.length);
  });
});

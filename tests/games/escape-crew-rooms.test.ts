// Escape Crew's rooms and puzzle rules: every lock opens from its clues and
// from nothing less, for every crew size and every crew's copy.

import { describe, expect, it } from 'vitest';
import { ICON_IDS } from '../../shared/controller.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import {
  IDENTITY,
  SYMBOLS,
  cardIcon,
  cardText,
  deal,
  dressLock,
  holds,
  ruleText,
  sameCode,
  solve,
  symbolMap,
} from '../../client/src/games/escape-crew/puzzle.ts';
import type { Lock, Rule } from '../../client/src/games/escape-crew/puzzle.ts';
import { ROOMS } from '../../client/src/games/escape-crew/rooms.ts';

const locks = ROOMS.flatMap((room) => room.locks.map((lock, i) => ({ room, lock, label: `${room.name} ${i + 1} (${lock.name})` })));
const key = (code: readonly string[]): string => code.join(' ');

/** Every way to pick `k` of `items`. */
function subsets<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [head, ...tail] = items;
  return [...subsets(tail, k - 1).map((rest) => [head!, ...rest]), ...subsets(tail, k)];
}

/**
 * Codes a single hand leaves at least: a keyholder guessing alone gets at least
 * this many minus one wrong, each jamming the keypad longer than the last.
 */
const MIN_CODES_PER_HAND = 3;

describe('Escape Crew rooms', () => {
  it('six rooms, easiest first, each with three locks ending at a way out', () => {
    expect(ROOMS).toHaveLength(6);
    expect(new Set(ROOMS.map((r) => r.id)).size).toBe(6);
    const minutes = ROOMS.map((r) => r.minutes);
    expect(minutes).toEqual([...minutes].sort((a, b) => a - b));
    for (const room of ROOMS) {
      expect(room.locks).toHaveLength(3);
      expect(room.locks[2].thing).toBe('door');
      expect(room.locks.slice(0, 2).every((l) => l.thing !== 'door')).toBe(true);
    }
  });

  it('mixes all three kinds of lock in every pair of rooms, and every kind in the game', () => {
    const kinds = new Set(locks.map((l) => l.lock.kind));
    expect([...kinds].sort()).toEqual(['code', 'dial', 'order']);
    for (const room of ROOMS) expect(new Set(room.locks.map((l) => l.kind)).size).toBeGreaterThanOrEqual(2);
  });

  describe.each(locks)('$label', ({ lock }) => {
    it('is well formed', () => {
      expect(lock.name.split(' ').length).toBeLessThanOrEqual(2);
      expect(lock.keys.length).toBeGreaterThanOrEqual(6);
      expect(lock.keys.length).toBeLessThanOrEqual(8);
      expect(new Set(lock.keys).size).toBe(lock.keys.length);
      expect([3, 4]).toContain(lock.answer.length);
      expect(new Set(lock.answer).size).toBe(lock.answer.length);
      for (const s of lock.answer) expect(lock.keys).toContain(s);
      for (const s of [...lock.keys, ...(lock.frames ?? []), ...(lock.message ?? []), ...(lock.wheel ?? [])]) {
        expect(SYMBOLS).toContain(s);
        expect(ICON_IDS).toContain(s);
      }
      expect(lock.clues.length).toBeGreaterThanOrEqual(4);
      expect(lock.clues.length).toBeLessThanOrEqual(5);
      if (lock.kind === 'code') {
        expect(lock.message).toHaveLength(lock.answer.length);
        expect(new Set(lock.message).size).toBe(lock.answer.length);
      }
      if (lock.kind === 'dial') {
        expect(lock.wheel).toBeDefined();
        expect([...lock.wheel!].sort()).toEqual([...lock.keys].sort());
        // A turn never stands still.
        for (const c of lock.clues) if (c.k === 'turn') expect(c.by % lock.wheel!.length).not.toBe(0);
      }
      if (lock.frames) expect(lock.kind).toBe('order');
    });

    it('the answer keeps every clue', () => {
      const start = lock.kind === 'dial' ? (lock.wheel ?? []).findIndex((s) => lock.clues.some((c) => c.k === 'start' && c.s === s)) : -1;
      for (const clue of lock.clues) expect(holds(clue, { start, ans: lock.answer }, lock), ruleText(clue, lock.answer.length)).toBe(true);
    });

    it('its clues allow exactly one code: the answer', () => {
      const found = solve(lock, lock.clues);
      expect(found.map(key)).toEqual([key(lock.answer)]);
    });

    it('every clue is needed: without any one of them, more than one code fits', () => {
      for (const clue of lock.clues) {
        const rest = lock.clues.filter((c) => c !== clue);
        expect(solve(lock, rest).length, `without "${ruleText(clue, lock.answer.length)}"`).toBeGreaterThan(1);
      }
    });

    it.each([2, 3, 4])('a crew of %i: everyone holds a clue, and no one, nor any crew short of one card, can open it', (n) => {
      const cards = deal(lock.clues, n);
      expect(cards).toHaveLength(n);
      for (const card of cards) expect(card.length).toBeGreaterThan(0);
      expect(cards.flat()).toHaveLength(lock.clues.length);
      for (let j = 0; j < n; j++) {
        expect(solve(lock, cards[j]!).length).toBeGreaterThan(1);
        const others = cards.filter((_, i) => i !== j).flat();
        expect(solve(lock, others).length).toBeGreaterThan(1);
      }
    });

    it('no hand any deal can give opens it: one player holds at most the bigger half, and that leaves several codes', () => {
      // Clues are dealt from a shuffle, and a kick hands its clues to whoever holds
      // fewest, so in a crew of two or more a hand is any set of clues up to the bigger half.
      const most = Math.ceil(lock.clues.length / 2);
      for (const hand of subsets(lock.clues, most)) {
        const left = solve(lock, hand).length;
        expect(left, hand.map((c) => ruleText(c, lock.answer.length)).join(' + ')).toBeGreaterThanOrEqual(MIN_CODES_PER_HAND);
      }
      // Fewer clues only leave more codes.
      for (const hand of subsets(lock.clues, most - 1)) expect(solve(lock, hand).length).toBeGreaterThanOrEqual(MIN_CODES_PER_HAND);
    });

    it('a crew of one (after kicks) holds every clue and can open it alone', () => {
      expect(deal(lock.clues, 1)).toEqual([lock.clues]);
    });

    it('every crew copy (symbols swapped) is the same puzzle with its own code', () => {
      for (const seed of [1, 2, 3]) {
        const map = symbolMap(createRandom(seed));
        const copy = dressLock(lock, map);
        expect(solve(copy, copy.clues).map(key)).toEqual([key(copy.answer)]);
        expect(copy.answer).toEqual(lock.answer.map((s) => map[s]));
      }
      expect(dressLock(lock, IDENTITY)).toEqual(lock);
    });

    it('every clue reads in a few words', () => {
      for (const clue of lock.clues) {
        const text = ruleText(clue, lock.answer.length);
        expect(text.split(' ').length, text).toBeLessThanOrEqual(4);
        expect(text.length, text).toBeLessThanOrEqual(18);
      }
    });
  });
});

describe('Escape Crew puzzle rules', () => {
  const order: Lock = {
    kind: 'order',
    thing: 'chest',
    name: 'Test',
    keys: ['moon', 'sun', 'star', 'heart'],
    frames: ['star', 'moon'],
    answer: ['sun', 'moon', 'star'],
    clues: [],
  };
  const c = (ans: Lock['answer']) => ({ start: -1, ans });

  it('reads each kind of clue', () => {
    const t = (r: Rule): string => ruleText(r, 3);
    expect(t({ k: 'at', s: 'moon', i: 0 })).toBe('Moon is 1st');
    expect(t({ k: 'at', s: 'moon', i: 2 })).toBe('Moon is last');
    expect(t({ k: 'notAt', s: 'sun', i: 1 })).toBe('Sun not 2nd');
    expect(t({ k: 'before', a: 'sun', b: 'eye' })).toBe('Sun before Eye');
    expect(t({ k: 'beside', a: 'sun', b: 'eye' })).toBe('Sun next to Eye');
    expect(t({ k: 'has', s: 'skull' })).toBe('Skull is in');
    expect(t({ k: 'lacks', s: ['star', 'eye'] })).toBe('No Star or Eye');
    expect(t({ k: 'frame', f: 1, i: 0 })).toBe('Frame 2 is 1st');
    expect(t({ k: 'pair', from: 'bolt', to: 'moon' })).toBe('Bolt = Moon');
    expect(t({ k: 'start', s: 'star' })).toBe('Start at Star');
    expect(t({ k: 'turn', n: 2, by: -3 })).toBe('Turn 2: 3 left');
    expect(t({ k: 'turn', n: 1, by: 4 })).toBe('Turn 1: 4 right');
    expect(cardText([{ k: 'has', s: 'skull' }, { k: 'at', s: 'moon', i: 0 }], 3)).toBe('Skull is in · Moon is 1st');
    expect(cardIcon([{ k: 'has', s: 'skull' }])).toBe('skull');
    expect(cardIcon([{ k: 'turn', n: 1, by: -2 }])).toBe('arrow-left');
    expect(cardIcon([{ k: 'has', s: 'skull' }, { k: 'at', s: 'moon', i: 0 }])).toBeUndefined();
  });

  it('checks order clues', () => {
    expect(holds({ k: 'before', a: 'sun', b: 'star' }, c(['sun', 'moon', 'star']), order)).toBe(true);
    expect(holds({ k: 'before', a: 'star', b: 'sun' }, c(['sun', 'moon', 'star']), order)).toBe(false);
    expect(holds({ k: 'before', a: 'sun', b: 'heart' }, c(['sun', 'moon', 'star']), order)).toBe(false);
    expect(holds({ k: 'beside', a: 'star', b: 'moon' }, c(['sun', 'moon', 'star']), order)).toBe(true);
    expect(holds({ k: 'beside', a: 'sun', b: 'star' }, c(['sun', 'moon', 'star']), order)).toBe(false);
    expect(holds({ k: 'notAt', s: 'heart', i: 0 }, c(['sun', 'moon', 'star']), order)).toBe(true);
    expect(holds({ k: 'lacks', s: ['heart'] }, c(['sun', 'moon', 'star']), order)).toBe(true);
    expect(holds({ k: 'lacks', s: ['heart', 'sun'] }, c(['sun', 'moon', 'star']), order)).toBe(false);
    expect(holds({ k: 'frame', f: 1, i: 1 }, c(['sun', 'moon', 'star']), order)).toBe(true);
    expect(holds({ k: 'frame', f: 5, i: 1 }, c(['sun', 'moon', 'star']), order)).toBe(false);
  });

  it('checks code and dial clues', () => {
    const code: Lock = { ...order, kind: 'code', message: ['bolt', 'fire', 'bolt'] };
    expect(holds({ k: 'pair', from: 'bolt', to: 'sun' }, c(['sun', 'moon', 'sun']), code)).toBe(true);
    expect(holds({ k: 'pair', from: 'bolt', to: 'sun' }, c(['sun', 'moon', 'star']), code)).toBe(false);
    const dial: Lock = { ...order, kind: 'dial', wheel: ['moon', 'sun', 'star', 'heart'] };
    // Start on sun (1): 2 right lands on heart (3), then 3 left lands on moon (0).
    expect(holds({ k: 'start', s: 'sun' }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 1, by: 2 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: -3 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: 1 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: 2 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(false);
  });

  it('deals round-robin and compares codes', () => {
    const rules: Rule[] = [1, 2, 3, 4, 5].map((n) => ({ k: 'turn', n, by: 1 }));
    expect(deal(rules, 2).map((card) => card.map((r) => (r as { n: number }).n))).toEqual([
      [1, 3, 5],
      [2, 4],
    ]);
    expect(deal(rules, 3).map((card) => card.length)).toEqual([2, 2, 1]);
    expect(sameCode(['sun', 'moon'], ['sun', 'moon'])).toBe(true);
    expect(sameCode(['sun', 'moon'], ['moon', 'sun'])).toBe(false);
    expect(sameCode(['sun'], ['sun', 'moon'])).toBe(false);
  });

  it('a symbol swap is a whole shuffle of the twelve', () => {
    const map = symbolMap(createRandom(9));
    expect(new Set(Object.values(map)).size).toBe(SYMBOLS.length);
    expect(Object.keys(map).sort()).toEqual([...SYMBOLS].sort());
  });
});

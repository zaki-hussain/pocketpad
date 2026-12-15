// Escape Crew's rooms and puzzle rules: every lock opens from its clues and
// from nothing less, no hand a player can hold leaves fewer than six codes, and
// the same holds for every crew's own draw of it; another crew's draw says
// nothing about yours; each clue says just what the solver checks.

import { describe, expect, it } from 'vitest';
import { ICON_IDS } from '../../shared/controller.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import {
  CLUE_MAX_CHARS,
  SYMBOLS,
  deal,
  dressLock,
  drawLock,
  drawOf,
  holds,
  promptText,
  ruleIcon,
  ruleText,
  sameCode,
  solve,
} from '../../client/src/games/escape-crew/puzzle.ts';
import type { Draw, Lock, Rule, Sym } from '../../client/src/games/escape-crew/puzzle.ts';
import { ROOMS } from '../../client/src/games/escape-crew/rooms.ts';

const locks = ROOMS.flatMap((room) => room.locks.map((lock, i) => ({ room, lock, label: `${room.name} ${i + 1} (${lock.name})` })));
const key = (code: readonly string[]): string => code.join(' ');
const words = (lock: Lock, rules: readonly Rule[]): string => rules.map((c) => ruleText(c, lock.answer.length)).join(' + ');

/** Every way to pick `k` of `items`. */
function subsets<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [head, ...tail] = items;
  return [...subsets(tail, k - 1).map((rest) => [head!, ...rest]), ...subsets(tail, k)];
}

/**
 * Codes any hand leaves at least. Clues are dealt from a shuffle and a kick
 * hands its clues to whoever holds fewest, so in a crew of two or more a hand
 * is any set of clues up to the bigger half: a keyholder guessing alone faces
 * at least this many codes, each wrong one jamming the keypad longer.
 */
const MIN_CODES_PER_HAND = 6;
const handMost = (lock: Lock): number => Math.ceil(lock.clues.length / 2);

/** Fewest codes any hand up to the bigger half leaves (fewer clues only leave more). */
function fewestPerHand(lock: Lock): { codes: number; hand: Rule[] } {
  let best = { codes: Infinity, hand: [] as Rule[] };
  for (const hand of subsets(lock.clues, handMost(lock))) {
    const codes = solve(lock, hand).length;
    if (codes < best.codes) best = { codes, hand };
  }
  return best;
}

/** Where the dial's pointer starts, from its start clue. */
const startOf = (lock: Lock): number => (lock.wheel ?? []).findIndex((s) => lock.clues.some((c) => c.k === 'start' && c.s === s));

/** A whole lock in order: its clues allow its answer and nothing else, and each is needed. */
function expectSound(lock: Lock): void {
  for (const clue of lock.clues) expect(holds(clue, { start: startOf(lock), ans: lock.answer }, lock), ruleText(clue, lock.answer.length)).toBe(true);
  expect(solve(lock, lock.clues).map(key)).toEqual([key(lock.answer)]);
  for (const clue of lock.clues) {
    const rest = lock.clues.filter((c) => c !== clue);
    expect(solve(lock, rest).length, `without "${ruleText(clue, lock.answer.length)}"`).toBeGreaterThan(1);
  }
}

/** The order of the keys that turns the example's code into `code`. */
function keysGiving(lock: Lock, code: readonly Sym[]): Sym[] {
  const spares = lock.keys.filter((s) => !code.includes(s));
  let next = 0;
  return lock.keys.map((s) => {
    const slot = lock.answer.indexOf(s);
    return slot >= 0 ? code[slot]! : spares[next++]!;
  });
}

/**
 * Ways to read another crew's lock as if it were yours, as a player would try:
 * its code; its code by place on the panel (the same frame numbers or wheel
 * places); its clues as words, read on your own panel (frame numbers, board
 * symbols, the start's place and the turns).
 */
function copies(mine: Lock, theirs: Lock): Sym[][] {
  const len = mine.answer.length;
  const out: Sym[][] = [[...theirs.answer]];
  const byPlace = (from: readonly Sym[] | undefined, to: readonly Sym[] | undefined): Sym[] | null =>
    from && to ? theirs.answer.map((s) => to[from.indexOf(s)] ?? s) : null;
  for (const guess of [byPlace(theirs.frames, mine.frames), byPlace(theirs.wheel, mine.wheel)]) if (guess) out.push(guess);
  const read: Sym[] = [...theirs.answer];
  for (const c of theirs.clues) {
    if (c.k === 'frame' && mine.frames) read[c.i] = mine.frames[c.f]!;
    if (c.k === 'pair' && mine.message?.includes(c.from)) read[mine.message.indexOf(c.from)] = c.to;
  }
  out.push(read);
  if (mine.wheel) {
    let at = startOf(theirs);
    const turned: Sym[] = [];
    for (const c of theirs.clues) {
      if (c.k !== 'turn') continue;
      at = (((at + c.by) % mine.wheel.length) + mine.wheel.length) % mine.wheel.length;
      turned.push(mine.wheel[at]!);
    }
    if (turned.length === len) out.push(turned);
  }
  return out;
}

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

  it('mixes kinds of lock in every room, and every kind in the game', () => {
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
      // A panel shows nothing of the code by itself: frames and wheels hold every key, a board none.
      if (lock.frames) {
        expect(lock.kind).toBe('order');
        expect([...lock.frames].sort()).toEqual([...lock.keys].sort());
      }
      if (lock.kind === 'code') {
        expect(lock.message).toHaveLength(lock.answer.length);
        expect(new Set(lock.message).size).toBe(lock.answer.length);
        for (const s of lock.message!) expect(lock.keys).not.toContain(s);
      }
      if (lock.kind === 'dial') {
        expect([...lock.wheel!].sort()).toEqual([...lock.keys].sort());
        // Where to start, then one turn to each slot of the code.
        expect(lock.clues.map((c) => (c.k === 'turn' ? `turn ${c.n}` : c.k))).toEqual(['start', ...lock.answer.map((_, i) => `turn ${i + 1}`)]);
        expect(lock.answer).not.toContain((lock.clues[0] as { s: Sym }).s);
      }
    });

    it('its clues allow exactly one code, the answer, and every clue is needed', () => {
      expectSound(lock);
    });

    it(`no hand a player can hold (up to the bigger half of the clues) leaves fewer than ${MIN_CODES_PER_HAND} codes`, () => {
      const { codes, hand } = fewestPerHand(lock);
      expect(codes, words(lock, hand)).toBeGreaterThanOrEqual(MIN_CODES_PER_HAND);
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

    it('a crew of one (after kicks) holds every clue and can open it alone', () => {
      expect(deal(lock.clues, 1)).toEqual([lock.clues]);
    });

    it('every crew draw is the same puzzle, just as hard, with its own code and panel', () => {
      const answers = new Set<string>();
      for (let seed = 1; seed <= 30; seed++) {
        const mine = drawLock(lock, createRandom(seed));
        expect(mine.clues.map((c) => c.k)).toEqual(lock.clues.map((c) => c.k));
        expect(mine.keys).toEqual(lock.keys);
        expectSound(mine);
        const { codes, hand } = fewestPerHand(mine);
        expect(codes, `seed ${seed}: ${words(mine, hand)}`).toBeGreaterThanOrEqual(MIN_CODES_PER_HAND);
        // Order and code locks are the example with its keys swapped: exactly as hard.
        if (lock.kind !== 'dial') expect(codes).toBe(fewestPerHand(lock).codes);
        if (lock.frames) expect([...mine.frames!].sort()).toEqual([...lock.keys].sort());
        if (lock.message) for (const s of mine.message!) expect(lock.keys).not.toContain(s);
        if (lock.wheel) expect([...mine.wheel!].sort()).toEqual([...lock.keys].sort());
        answers.add(key(mine.answer));
      }
      expect(answers.size).toBeGreaterThan(20);
    });

    it("knowing another crew's code, panel and clues leaves yours as many codes as knowing nothing", () => {
      for (let seed = 1; seed <= 4; seed++) {
        const theirs = drawLock(lock, createRandom(seed * 7919));
        const mine: Draw = drawOf(lock, createRandom(seed));
        const panel = { frames: mine.frames, message: mine.message, wheel: mine.wheel };
        const nothing = solve(dressLock(lock, mine), []);
        // Your code comes from your own draw alone, so with your panel as it is,
        // any order of the keys could be yours, whatever theirs is: every code
        // your panel allows can still be your answer, in a whole, sound lock.
        const possible = new Set<string>();
        for (const code of nothing) {
          const other = dressLock(lock, { ...panel, keys: keysGiving(lock, code) });
          expect(other.frames ?? other.message ?? other.wheel).toEqual(panel.frames ?? panel.message ?? panel.wheel);
          expect(solve(other, other.clues).map(key)).toEqual([key(code)]);
          possible.add(key(other.answer));
        }
        expect(possible.size).toBe(nothing.length);
        expect(possible.has(key(theirs.answer))).toBe(true);
      }
    });

    it("reading another crew's code, panel or clues onto yours finds your code no more often than a blind guess", () => {
      const tries = 300;
      let hits = 0;
      for (let seed = 1; seed <= tries; seed++) {
        const mine = drawLock(lock, createRandom(seed));
        const theirs = drawLock(lock, createRandom(seed + 100_000));
        if (copies(mine, theirs).some((guess) => sameCode(guess, mine.answer))) hits += 1;
      }
      // A few reads against at least 120 codes: blind guesses land about 2-4% of the time.
      expect(hits / tries).toBeLessThan(0.06);
    });

    it('every clue reads whole on one line of a small phone', () => {
      for (let seed = 0; seed <= 10; seed++) {
        const mine = seed === 0 ? lock : drawLock(lock, createRandom(seed));
        for (const clue of mine.clues) {
          const text = ruleText(clue, mine.answer.length);
          expect(text.split(' ').length, text).toBeLessThanOrEqual(5);
          expect(text.length, text).toBeLessThanOrEqual(CLUE_MAX_CHARS);
          expect(ICON_IDS).toContain(ruleIcon(clue));
        }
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
    frames: ['star', 'moon', 'heart', 'sun'],
    answer: ['sun', 'moon', 'star'],
    clues: [],
  };
  const keeps = (r: Rule, ans: Lock['answer'], lock: Lock = order): boolean => holds(r, { start: -1, ans }, lock);

  it('reads each kind of clue', () => {
    const t = (r: Rule): string => ruleText(r, 3);
    expect(t({ k: 'at', s: 'moon', i: 0 })).toBe('Moon is 1st');
    expect(t({ k: 'at', s: 'moon', i: 2 })).toBe('Moon is last');
    expect(t({ k: 'notAt', s: 'sun', i: 1 })).toBe('Sun is in, not 2nd');
    expect(t({ k: 'ends', s: 'sun' })).toBe('Sun is 1st or last');
    expect(t({ k: 'beside', a: 'sun', b: 'eye' })).toBe('Sun next to Eye');
    expect(t({ k: 'has', s: 'skull' })).toBe('Skull is in');
    expect(t({ k: 'frame', f: 1, i: 0 })).toBe('Frame 2 is 1st');
    expect(t({ k: 'pair', from: 'bolt', to: 'moon' })).toBe('Bolt means Moon');
    expect(t({ k: 'start', s: 'star' })).toBe('Start at Star');
    expect(t({ k: 'turn', n: 2, by: -3 })).toBe('Turn 2: 3 left');
    expect(t({ k: 'turn', n: 1, by: 4 })).toBe('Turn 1: 4 right');
    expect(ruleIcon({ k: 'has', s: 'skull' })).toBe('skull');
    expect(ruleIcon({ k: 'turn', n: 1, by: -2 })).toBe('arrow-left');
  });

  it("a keyholder's clues break only between clues, never inside one", () => {
    const text = promptText(
      [
        { k: 'turn', n: 1, by: 2 },
        { k: 'turn', n: 3, by: 3 },
      ],
      3,
    );
    expect(text).toBe('Turn 1: 2 right · Turn 3: 3 right');
    expect(text.replace(' · ', '')).not.toContain(' ');
  });

  // Each clue against its words, and against the ways the old words were
  // misread: "not last" as "in, but not last", "before" as "right before".
  it('"X is in, not 2nd": X is in the code, somewhere other than 2nd', () => {
    const r: Rule = { k: 'notAt', s: 'moon', i: 1 };
    expect(keeps(r, ['moon', 'sun', 'star'])).toBe(true);
    expect(keeps(r, ['sun', 'star', 'moon'])).toBe(true);
    expect(keeps(r, ['sun', 'moon', 'star'])).toBe(false);
    expect(keeps(r, ['sun', 'heart', 'star'])).toBe(false);
  });

  it('"X is 1st or last": X is in, at one end', () => {
    const r: Rule = { k: 'ends', s: 'moon' };
    expect(keeps(r, ['moon', 'sun', 'star'])).toBe(true);
    expect(keeps(r, ['sun', 'star', 'moon'])).toBe(true);
    expect(keeps(r, ['sun', 'moon', 'star'])).toBe(false);
    expect(keeps(r, ['sun', 'heart', 'star'])).toBe(false);
  });

  it('"X next to Y": both in, side by side, either way round', () => {
    const r: Rule = { k: 'beside', a: 'star', b: 'moon' };
    expect(keeps(r, ['sun', 'moon', 'star'])).toBe(true);
    expect(keeps(r, ['star', 'moon', 'sun'])).toBe(true);
    expect(keeps(r, ['star', 'sun', 'moon'])).toBe(false);
    expect(keeps(r, ['star', 'sun', 'heart'])).toBe(false);
  });

  it('"X is 2nd", "X is in", "Frame 2 is 2nd"', () => {
    expect(keeps({ k: 'at', s: 'moon', i: 1 }, ['sun', 'moon', 'star'])).toBe(true);
    expect(keeps({ k: 'at', s: 'moon', i: 1 }, ['moon', 'sun', 'star'])).toBe(false);
    expect(keeps({ k: 'has', s: 'star' }, ['sun', 'moon', 'star'])).toBe(true);
    expect(keeps({ k: 'has', s: 'heart' }, ['sun', 'moon', 'star'])).toBe(false);
    expect(keeps({ k: 'frame', f: 1, i: 1 }, ['sun', 'moon', 'star'])).toBe(true);
    expect(keeps({ k: 'frame', f: 1, i: 0 }, ['sun', 'moon', 'star'])).toBe(false);
    expect(keeps({ k: 'frame', f: 9, i: 1 }, ['sun', 'moon', 'star'])).toBe(false);
  });

  it('"Bolt means Sun": the slot under Bolt on the board is Sun', () => {
    const code: Lock = { ...order, kind: 'code', message: ['bolt', 'fire', 'ghost'] };
    expect(keeps({ k: 'pair', from: 'bolt', to: 'sun' }, ['sun', 'moon', 'star'], code)).toBe(true);
    expect(keeps({ k: 'pair', from: 'fire', to: 'sun' }, ['sun', 'moon', 'star'], code)).toBe(false);
  });

  it('dial clues: the start, then each turn from where the last one stopped', () => {
    const dial: Lock = { ...order, kind: 'dial', wheel: ['moon', 'sun', 'star', 'heart'] };
    // Start on sun (1): 2 right lands on heart (3), then 3 left lands on moon (0).
    expect(holds({ k: 'start', s: 'sun' }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 1, by: 2 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: -3 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: 1 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: 2 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(false);
  });

  it('a draw keeps each clue on its slot, and reads frames, the board and turns off its own panel', () => {
    const sundial = ROOMS[1]!.locks[1];
    // Keys reversed: sun<->heart, moon<->bolt, star<->eye. The example starts on
    // star and stops on bolt, moon, eye; this draw starts on eye and stops on moon, bolt, star.
    const mine = dressLock(sundial, { keys: [...sundial.keys].reverse(), wheel: ['heart', 'bolt', 'eye', 'star', 'moon', 'sun'] });
    expect(mine.answer).toEqual(['moon', 'bolt', 'star']);
    expect(mine.clues).toEqual([
      { k: 'start', s: 'eye' },
      { k: 'turn', n: 1, by: 2 },
      { k: 'turn', n: 2, by: 3 },
      { k: 'turn', n: 3, by: 2 },
    ]);
    expectSound(mine);
    const seeds = ROOMS[1]!.locks[0];
    const framed = dressLock(seeds, { keys: seeds.keys, frames: [...seeds.keys] });
    expect(framed.clues[1]).toEqual({ k: 'frame', f: seeds.keys.indexOf('shield'), i: 2 });
    const cupboard = ROOMS[0]!.locks[1];
    const coded = dressLock(cupboard, { keys: cupboard.keys, message: ['bomb', 'skull', 'ghost', 'fire'] });
    expect(coded.clues[0]).toEqual({ k: 'pair', from: 'bomb', to: 'star' });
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
});

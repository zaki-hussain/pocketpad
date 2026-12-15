// Escape Crew's rooms and puzzle rules. Every crew draws every lock for itself
// from the lock's plan: these tests check every family of clue patterns and
// many draws of every lock. All the clues allow one code, every clue is needed,
// any hand a player can hold leaves six codes or more, and knowing every
// pattern a lock can draw (as another crew's whole lock, or an earlier game of
// the room, might teach) leaves every hand exactly the codes its own words allow.

import { describe, expect, it } from 'vitest';
import { ICON_IDS } from '../../shared/controller.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import { CLUE_MAX_CHARS, PATTERNS, SYMBOLS, SYMBOL_NAMES, deal, drawLock, holds, patternClues, promptText, ruleIcon, ruleText, sameCode, solve } from '../../client/src/games/escape-crew/puzzle.ts';
import type { Lock, LockPlan, Place, Rule, Sym } from '../../client/src/games/escape-crew/puzzle.ts';
import { ROOMS } from '../../client/src/games/escape-crew/rooms.ts';

const plans = ROOMS.flatMap((room) => room.locks.map((plan, i) => ({ room, plan, label: `${room.name} ${i + 1} (${plan.name})` })));
const key = (code: readonly string[]): string => code.join(' ');
const words = (lock: Lock, rules: readonly Rule[]): string => rules.map((c) => ruleText(c, lock.answer.length)).join(' + ');
const draws = (plan: LockPlan, count: number, from = 1): Lock[] => Array.from({ length: count }, (_, i) => drawLock(plan, createRandom((from + i) * 7919 + 13)));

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
/** Every hand a player can hold, and none at all: any set of the clues up to the bigger half. */
const handsOf = (lock: Lock): Rule[][] => Array.from({ length: handMost(lock) + 1 }, (_, k) => subsets(lock.clues, k)).flat();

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

/** A whole lock: its clues allow its answer and nothing else, and each is needed. */
function expectSound(lock: Lock): void {
  for (const clue of lock.clues) expect(holds(clue, { start: startOf(lock), ans: lock.answer }, lock), ruleText(clue, lock.answer.length)).toBe(true);
  expect(solve(lock, lock.clues).map(key)).toEqual([key(lock.answer)]);
  for (const clue of lock.clues) {
    const rest = lock.clues.filter((c) => c !== clue);
    expect(solve(lock, rest).length, `without "${ruleText(clue, lock.answer.length)}"`).toBeGreaterThan(1);
  }
}

// --- Patterns, as roles on a code ---

/** How a plan's placing clues may read: the keypad's words, a frame's number or the board. */
function placings(plan: LockPlan, count: number): Place[][] {
  if (plan.kind === 'code') return [Array<Place>(count).fill('pair')];
  if (!plan.frames) return [Array<Place>(count).fill('at')];
  const all: Place[][] = [];
  for (let mask = 1; mask < 1 << count; mask++) all.push(Array.from({ length: count }, (_, i): Place => (mask & (1 << i) ? 'frame' : 'at')));
  return all;
}

interface Variant {
  pattern: string;
  places: Place[];
  /** Its clues as roles: which slot's symbol each is about, and how. */
  roles: string[];
}

/** Every pattern a plan can draw, with its placing clues read each way they can be. */
function variants(plan: LockPlan): Variant[] {
  if (plan.clues === 'dial') return [];
  return PATTERNS[plan.clues].flatMap((pattern) => {
    const tokens = pattern.split(' ');
    return placings(plan, tokens.filter((t) => t[0] === 'x').length).map((places) => {
      let p = 0;
      return { pattern, places, roles: tokens.map((t) => (t[0] === 'x' ? `${t}:${places[p++]}` : t)) };
    });
  });
}

/** The role a clue plays on code `x` of this lock's panel, or null if `x` breaks it. */
function roleOn(rule: Rule, x: readonly Sym[], lock: Lock): string | null {
  switch (rule.k) {
    case 'at':
      return x[rule.i] === rule.s ? `x${rule.i}:at` : null;
    case 'frame':
      return x[rule.i] === lock.frames?.[rule.f] ? `x${rule.i}:frame` : null;
    case 'pair': {
      const i = lock.message?.indexOf(rule.from) ?? -1;
      return i >= 0 && x[i] === rule.to ? `x${i}:pair` : null;
    }
    case 'notAt': {
      const j = x.indexOf(rule.s);
      return j >= 0 && j !== rule.i ? `n${j}${rule.i}` : null;
    }
    case 'ends': {
      const j = x.indexOf(rule.s);
      return j === 0 || j === x.length - 1 ? `e${j}` : null;
    }
    case 'has': {
      const j = x.indexOf(rule.s);
      return j >= 0 ? `h${j}` : null;
    }
    default:
      return null;
  }
}
const roleKey = (roles: readonly (string | null)[]): string => [...roles].sort().join(' ');
const rolesOf = (lock: Lock): string => roleKey(lock.clues.map((c) => roleOn(c, lock.answer, lock)));

/**
 * The codes a hand could still be, to someone who knows every pattern the lock
 * can draw: those that are the answer of some draw (any pattern, this panel)
 * dealing every clue of the hand. Draws are independent, so that is all
 * another crew's whole lock, or any number of earlier games, can teach.
 */
function knowingPatterns(lock: Lock, plan: LockPlan, hand: readonly Rule[]): string[] {
  const codes = solve(lock, hand);
  if (plan.clues === 'dial') {
    // Every start and every set of stops the dial can draw, read as clues on this wheel.
    const wheel = lock.wheel!;
    const n = wheel.length;
    const len = lock.answer.length;
    const texts = hand.map((r) => ruleText(r, len));
    const turnText = (k: number, from: number, to: number): string => {
      const steps = (((to - from) % n) + n) % n;
      return ruleText({ k: 'turn', n: k, by: steps * 2 > n ? steps - n : steps }, len);
    };
    const found = new Set<string>();
    const walk = (start: number, stops: number[]): void => {
      if (stops.length === len) {
        const all = new Set([ruleText({ k: 'start', s: wheel[start]! }, len), ...stops.map((p, k) => turnText(k + 1, k === 0 ? start : stops[k - 1]!, p))]);
        if (texts.every((t) => all.has(t))) found.add(key(stops.map((p) => wheel[p]!)));
        return;
      }
      for (let p = 0; p < n; p++) if (!stops.includes(p) && (stops.length > 0 || p !== start)) walk(start, [...stops, p]);
    };
    for (let start = 0; start < n; start++) walk(start, []);
    return codes.map(key).filter((c) => found.has(c));
  }
  const most = handMost(lock);
  const known = new Set<string>();
  for (const v of variants(plan)) for (let k = 0; k <= most; k++) for (const part of subsets(v.roles, k)) known.add(roleKey(part));
  return codes.filter((x) => known.has(roleKey(hand.map((r) => roleOn(r, x, lock))))).map(key);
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
    expect([...new Set(plans.map((l) => l.plan.kind))].sort()).toEqual(['code', 'dial', 'order']);
    for (const room of ROOMS) expect(new Set(room.locks.map((l) => l.kind)).size).toBeGreaterThanOrEqual(2);
  });

  describe.each(plans)('$label', ({ plan }) => {
    const sample = draws(plan, 40);

    it('is planned well', () => {
      expect(plan.name.split(' ').length).toBeLessThanOrEqual(2);
      expect(plan.keys.length).toBeGreaterThanOrEqual(6);
      expect(plan.keys.length).toBeLessThanOrEqual(8);
      expect(new Set(plan.keys).size).toBe(plan.keys.length);
      for (const s of plan.keys) {
        expect(SYMBOLS).toContain(s);
        expect(ICON_IDS).toContain(s);
      }
      const fits: Record<LockPlan['clues'], boolean> = {
        logic: plan.kind === 'order' && plan.len === 3,
        places: plan.kind !== 'dial' && plan.len === 4,
        pairs: plan.kind === 'code' && plan.len === 4,
        dial: plan.kind === 'dial',
      };
      expect(fits[plan.clues]).toBe(true);
      if (plan.frames) expect(plan.kind === 'order' && plan.clues === 'places').toBe(true);
      if (plan.kind === 'code') expect(SYMBOLS.length - plan.keys.length).toBeGreaterThanOrEqual(plan.len);
    });

    it('every draw is a whole lock: its own code and panel, four or five clues', () => {
      const variantKeys = new Set(variants(plan).map((v) => roleKey(v.roles)));
      for (const lock of sample) {
        expect(lock.keys).toEqual(plan.keys);
        expect(lock.answer).toHaveLength(plan.len);
        expect(new Set(lock.answer).size).toBe(plan.len);
        for (const s of lock.answer) expect(plan.keys).toContain(s);
        expect(lock.clues.length).toBeGreaterThanOrEqual(4);
        expect(lock.clues.length).toBeLessThanOrEqual(5);
        // A panel shows nothing of the code by itself: frames and wheels hold every key, a board none.
        if (plan.frames) expect([...lock.frames!].sort()).toEqual([...plan.keys].sort());
        else expect(lock.frames).toBeUndefined();
        if (plan.kind === 'code') {
          expect(new Set(lock.message).size).toBe(plan.len);
          for (const s of lock.message!) expect(plan.keys).not.toContain(s);
        }
        if (plan.kind === 'dial') {
          expect([...lock.wheel!].sort()).toEqual([...plan.keys].sort());
          expect(lock.clues.map((c) => (c.k === 'turn' ? `turn ${c.n}` : c.k))).toEqual(['start', ...lock.answer.map((_, i) => `turn ${i + 1}`)]);
          for (const c of lock.clues) if (c.k === 'turn') expect(c.by).not.toBe(0);
        } else {
          // Its clues are one pattern of the plan's family, read on its own code and panel.
          expect(variantKeys.has(rolesOf(lock)), words(lock, lock.clues)).toBe(true);
        }
      }
      expect(new Set(sample.map((l) => key(l.answer))).size).toBeGreaterThan(30);
    });

    it('every draw: all its clues allow exactly its code, and every clue is needed', () => {
      for (const lock of sample) expectSound(lock);
    });

    it(`every draw: no hand a player can hold (up to the bigger half of the clues) leaves fewer than ${MIN_CODES_PER_HAND} codes`, () => {
      for (const lock of sample) {
        const { codes, hand } = fewestPerHand(lock);
        expect(codes, words(lock, hand)).toBeGreaterThanOrEqual(MIN_CODES_PER_HAND);
      }
    });

    it.each([2, 3, 4])('a crew of %i: everyone holds a clue, and no one, nor any crew short of one card, can open it', (n) => {
      for (const lock of sample.slice(0, 10)) {
        const cards = deal(lock.clues, n);
        expect(cards).toHaveLength(n);
        for (const card of cards) expect(card.length).toBeGreaterThan(0);
        expect(cards.flat()).toHaveLength(lock.clues.length);
        for (let j = 0; j < n; j++) {
          expect(solve(lock, cards[j]!).length).toBeGreaterThan(1);
          expect(solve(lock, cards.filter((_, i) => i !== j).flat()).length).toBeGreaterThan(1);
        }
      }
    });

    it('a crew of one (after kicks) holds every clue and can open it alone', () => {
      expect(deal(sample[0]!.clues, 1)).toEqual([sample[0]!.clues]);
    });

    it("knowing every pattern it can draw (another crew's whole lock, earlier games) leaves any hand exactly the codes its own words allow", () => {
      for (const lock of sample.slice(0, plan.kind === 'dial' ? 3 : 6)) {
        for (const hand of handsOf(lock)) {
          const alone = solve(lock, hand).map(key).sort();
          const knowing = knowingPatterns(lock, plan, hand).sort();
          expect(knowing, words(lock, hand) || 'no clue').toEqual(alone);
          if (hand.length > 0) expect(knowing.length).toBeGreaterThanOrEqual(MIN_CODES_PER_HAND);
        }
      }
    });

    it("reading another crew's code, panel or clues onto yours finds your code no more often than a blind guess", () => {
      const tries = 300;
      let hits = 0;
      for (let seed = 1; seed <= tries; seed++) {
        const mine = drawLock(plan, createRandom(seed));
        const theirs = drawLock(plan, createRandom(seed + 100_000));
        // Their code; their code by place on the panel; their clues' frames and board places read on yours.
        const guesses: Sym[][] = [[...theirs.answer]];
        if (theirs.frames && mine.frames) guesses.push(theirs.answer.map((s) => mine.frames![theirs.frames!.indexOf(s)]!));
        if (theirs.wheel && mine.wheel) guesses.push(theirs.answer.map((s) => mine.wheel![theirs.wheel!.indexOf(s)]!));
        const read: Sym[] = [...theirs.answer];
        for (const c of theirs.clues) {
          if (c.k === 'frame' && mine.frames) read[c.i] = mine.frames[c.f]!;
          if (c.k === 'pair' && theirs.message) read[theirs.message.indexOf(c.from)] = c.to;
        }
        guesses.push(read);
        if (guesses.some((g) => sameCode(g, mine.answer))) hits += 1;
      }
      // A few guesses against at least 120 codes: blind ones land about 2-4% of the time.
      expect(hits / tries).toBeLessThan(0.06);
    });

    it('every clue reads whole on one line of a small phone, and names at most one symbol of the code', () => {
      const names = plan.keys.map((s) => SYMBOL_NAMES[s]);
      for (const lock of sample) {
        for (const clue of lock.clues) {
          const text = ruleText(clue, lock.answer.length);
          expect(text.split(' ').length, text).toBeLessThanOrEqual(5);
          expect(text.length, text).toBeLessThanOrEqual(CLUE_MAX_CHARS);
          expect(ICON_IDS).toContain(ruleIcon(clue));
          // So no clue has a "this one, then that one" to read into it.
          expect(names.filter((name) => text.split(/[ :,]+/).includes(name)).length, text).toBeLessThanOrEqual(1);
        }
      }
    });
  });
});

describe('Escape Crew clue families', () => {
  // Every pattern of every family, on every lock that draws from it, read every
  // way its placing clues can be: a sound lock, six codes or more for any hand.
  describe.each(plans.filter(({ plan }) => plan.clues !== 'dial'))('$label', ({ plan }) => {
    it('every pattern it can draw makes a sound lock that no hand opens', () => {
      const others = SYMBOLS.filter((s) => !plan.keys.includes(s));
      for (const v of variants(plan)) {
        const lock: Lock = { kind: plan.kind, thing: plan.thing, name: plan.name, keys: plan.keys, answer: plan.keys.slice(0, plan.len), clues: [] };
        if (plan.frames) lock.frames = [...plan.keys].reverse();
        if (plan.kind === 'code') lock.message = others.slice(0, plan.len);
        lock.clues = patternClues(v.pattern, v.places, lock);
        expectSound(lock);
        const { codes, hand } = fewestPerHand(lock);
        expect(codes, `${v.pattern}: ${words(lock, hand)}`).toBeGreaterThanOrEqual(MIN_CODES_PER_HAND);
      }
    });

    it('draws many different patterns', () => {
      const seen = new Set(draws(plan, 300).map(rolesOf));
      expect(seen.size).toBeGreaterThanOrEqual(Math.min(20, variants(plan).length));
    });
  });

  it('the families: 39 three-slot logic patterns, 28 four-slot place patterns, and the board key', () => {
    expect(PATTERNS.logic).toHaveLength(39);
    expect(PATTERNS.places).toHaveLength(28);
    expect(PATTERNS.pairs).toEqual(['x0 x1 x2 x3']);
    for (const family of Object.values(PATTERNS)) expect(new Set(family).size).toBe(family.length);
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

  it('dial clues: the start, then each turn from where the last one stopped; a turn always moves', () => {
    const dial: Lock = { ...order, kind: 'dial', wheel: ['moon', 'sun', 'star', 'heart'], answer: ['heart', 'moon'] };
    // Start on sun (1): 2 right lands on heart (3), then 3 left lands on moon (0).
    expect(holds({ k: 'start', s: 'sun' }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 1, by: 2 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: -3 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: 1 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(true);
    expect(holds({ k: 'turn', n: 2, by: 2 }, { start: 1, ans: ['heart', 'moon'] }, dial)).toBe(false);
    // Starting on Sun, the first stop is never Sun; a later one may come back to it.
    const fromSun = solve(dial, [{ k: 'start', s: 'sun' }]).map(key);
    expect(fromSun.some((c) => c.startsWith('sun'))).toBe(false);
    expect(fromSun).toContain('moon sun');
  });

  it('a pattern reads frames and the board off its own panel', () => {
    const lock = { answer: ['sun', 'moon', 'star', 'heart'] as Sym[], frames: ['heart', 'star', 'moon', 'sun'] as Sym[], message: ['bolt', 'fire', 'ghost', 'skull'] as Sym[] };
    expect(patternClues('x0 x1 n23 e3', ['frame', 'at'], lock)).toEqual([
      { k: 'frame', f: 3, i: 0 },
      { k: 'at', s: 'moon', i: 1 },
      { k: 'notAt', s: 'star', i: 3 },
      { k: 'ends', s: 'heart' },
    ]);
    expect(patternClues('x0 x2 x3 h1', ['pair', 'pair', 'pair'], lock)).toEqual([
      { k: 'pair', from: 'bolt', to: 'sun' },
      { k: 'pair', from: 'ghost', to: 'star' },
      { k: 'pair', from: 'skull', to: 'heart' },
      { k: 'has', s: 'moon' },
    ]);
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

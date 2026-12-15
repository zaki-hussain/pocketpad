// Escape Crew's puzzles, with no ctx so they can be tested directly: the
// symbols, the clue rules, a solver that finds every code a set of clues allows,
// the words a clue is shown in, dealing clues over a crew, and each crew's own
// draw of a lock.
//
// A lock's code is a row of 3 or 4 different symbols taken from its keys. Every
// clue is a rule a code either keeps or breaks; a lock's clues together allow
// exactly one code, dropping any one of them allows more, and no hand a player
// can hold allows fewer than six (tests/games/escape-crew-rooms.test.ts). So
// nobody holds enough to open a lock alone.
//
// rooms.ts plans each lock: its kind, keys, length and the set of clue patterns
// it draws from. Every crew draws every lock for itself (drawLock), from its own
// random numbers: its own code, frames, board or wheel, and its own pattern of
// clues, picked from a family wide enough that knowing the pattern tells you
// nothing. Whatever one player holds, every code those words allow is the
// answer of some draw with those words in it; so another crew's lock, or a
// memory of this room from an earlier game, adds nothing to a player's own hand.

import type { IconId } from '../../../../shared/controller.ts';
import type { Random } from '../../sdk/helpers.ts';

/** The symbols, all kit icons, so the phone draws them itself. Each has a name people say aloud. */
export const SYMBOLS = ['moon', 'sun', 'star', 'heart', 'crown', 'skull', 'bolt', 'fire', 'shield', 'eye', 'ghost', 'bomb'] as const satisfies readonly IconId[];
export type Sym = (typeof SYMBOLS)[number];

export const SYMBOL_NAMES: Record<Sym, string> = {
  moon: 'Moon',
  sun: 'Sun',
  star: 'Star',
  heart: 'Heart',
  crown: 'Crown',
  skull: 'Skull',
  bolt: 'Bolt',
  fire: 'Fire',
  shield: 'Shield',
  eye: 'Eye',
  ghost: 'Ghost',
  bomb: 'Bomb',
};

/**
 * One clue. Slots count from 0; frames and turns are shown counting from 1.
 * Each says whether its symbol is in the code, so none reads two ways.
 *
 *   at      `s` is in slot `i`                        "Moon is 1st"
 *   notAt   `s` is in, but not in slot `i`            "Moon is in, not 2nd"
 *   ends    `s` is in the first or the last slot      "Moon is 1st or last"
 *   has     `s` is in                                 "Moon is in"
 *   frame   the picture in frame `f` is in slot `i`   "Frame 2 is last"
 *   pair    code locks: `from` on the board stands for `to`  "Bolt means Moon"
 *   start   dial locks: the pointer starts on `s`     "Start at Moon"
 *   turn    dial locks: turn `n` (from 1) moves `by` steps, right (clockwise) when positive  "Turn 2: 3 left"
 *
 * No clue says two symbols are side by side: every way of drawing one kept
 * fewer than six codes for some hand when read as "this one, then that one".
 */
export type Rule =
  | { k: 'at'; s: Sym; i: number }
  | { k: 'notAt'; s: Sym; i: number }
  | { k: 'ends'; s: Sym }
  | { k: 'has'; s: Sym }
  | { k: 'frame'; f: number; i: number }
  | { k: 'pair'; from: Sym; to: Sym }
  | { k: 'start'; s: Sym }
  | { k: 'turn'; n: number; by: number };

/**
 * order: logic clues, some about the picture frames on the TV's wall.
 * code:  the TV shows a coded board; the clues are the key.
 * dial:  the TV shows a wheel; the clues are where to start and how to turn.
 */
export type LockKind = 'order' | 'code' | 'dial';

/** What the lock is on, as drawn on the TV. The last lock of a room is always the door. */
export type Thing = 'chest' | 'cabinet' | 'safe' | 'crate' | 'clock' | 'door';

/**
 * The clue patterns a lock draws from (PATTERNS below):
 *   logic   3 slots, four clues saying a symbol is in and where it is not, or that it is at an end
 *   places  4 slots, two or three clues each placing a symbol (on the keypad's
 *           words, a frame's number or the board) and one or two about the rest
 *   pairs   4 slots, the board's whole key: one "Bolt means Moon" for each
 *   dial    where the pointer starts and each turn, to places drawn on the wheel
 */
export type ClueSet = 'logic' | 'places' | 'pairs' | 'dial';

/** A lock as rooms.ts plans it. Every crew plays its own draw of it (drawLock). */
export interface LockPlan {
  kind: LockKind;
  thing: Thing;
  /** One word, shown on the phones: "Tin". */
  name: string;
  /** The keypad, 6 to 8 symbols. A dial's keys are its wheel. */
  keys: Sym[];
  /** How many symbols the code has. */
  len: 3 | 4;
  clues: ClueSet;
  /** order: pictures hung on the wall, numbered; some clues name a frame. */
  frames?: boolean;
}

/** A crew's draw of a lock: its code, its frames, board or wheel, and its clues. */
export interface Lock {
  kind: LockKind;
  thing: Thing;
  /** One word, shown on the phones: "Tin". */
  name: string;
  /** The keypad, 6 to 8 symbols. A dial's keys are its wheel. */
  keys: Sym[];
  /** 3 or 4 different symbols, all keys. */
  answer: Sym[];
  /** order: pictures hung on the wall, numbered left to right: every key, in a crew's own order. */
  frames?: Sym[];
  /** code: the board on the wall, as long as the answer, of symbols that are not keys. */
  message?: Sym[];
  /** dial: the wheel, clockwise from the top: every key, in a crew's own order. */
  wheel?: Sym[];
  /** 4 or 5, every one needed. */
  clues: Rule[];
}

export type WallLook = 'stripes' | 'bricks' | 'planks' | 'tiles' | 'dots' | 'panels';
export type WindowLook = 'none' | 'day' | 'night' | 'sea';

export interface Room {
  id: string;
  name: string;
  /** The room clock. */
  minutes: number;
  look: { wall: WallLook; window: WindowLook };
  locks: readonly [LockPlan, LockPlan, LockPlan];
}

// ---------------------------------------------------------------------------
// Solving
// ---------------------------------------------------------------------------

/** A possible state of the world: a code, and for a dial, where the pointer started. */
interface Candidate {
  start: number;
  ans: readonly Sym[];
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Whether a candidate keeps a rule. */
export function holds(rule: Rule, c: Candidate, lock: Lock): boolean {
  const { ans } = c;
  switch (rule.k) {
    case 'at':
      return ans[rule.i] === rule.s;
    case 'notAt':
      return ans.includes(rule.s) && ans[rule.i] !== rule.s;
    case 'ends':
      return ans[0] === rule.s || ans[ans.length - 1] === rule.s;
    case 'has':
      return ans.includes(rule.s);
    case 'frame': {
      const pic = lock.frames?.[rule.f];
      return pic !== undefined && ans[rule.i] === pic;
    }
    case 'pair': {
      const board = lock.message ?? [];
      return board.every((m, i) => m !== rule.from || ans[i] === rule.to);
    }
    case 'start':
      return c.start === (lock.wheel ?? []).indexOf(rule.s);
    case 'turn': {
      const wheel = lock.wheel ?? [];
      const from = rule.n === 1 ? c.start : wheel.indexOf(ans[rule.n - 2]!);
      if (from < 0 || wheel.length === 0) return false;
      return ans[rule.n - 1] === wheel[mod(from + rule.by, wheel.length)];
    }
  }
}

/** Every row of `len` different symbols from `keys`, in order. */
function arrangements(keys: readonly Sym[], len: number): Sym[][] {
  const out: Sym[][] = [];
  const row: Sym[] = [];
  const used = new Set<Sym>();
  const walk = (): void => {
    if (row.length === len) {
      out.push([...row]);
      return;
    }
    for (const k of keys) {
      if (used.has(k)) continue;
      used.add(k);
      row.push(k);
      walk();
      row.pop();
      used.delete(k);
    }
  };
  walk();
  return out;
}

/**
 * Every code the rules allow, each once. One code means the clues are enough.
 * On a dial every turn moves the pointer, so the first symbol is never where it starts.
 */
export function solve(lock: Lock, rules: readonly Rule[]): Sym[][] {
  const wheel = lock.wheel ?? [];
  const starts = lock.kind === 'dial' ? wheel.map((_, i) => i) : [-1];
  const found = new Map<string, Sym[]>();
  for (const ans of arrangements(lock.keys, lock.answer.length)) {
    if (found.has(ans.join())) continue;
    const fits = (start: number): boolean => (start < 0 || wheel[start] !== ans[0]) && rules.every((r) => holds(r, { start, ans }, lock));
    if (starts.some(fits)) found.set(ans.join(), ans);
  }
  return [...found.values()];
}

/** The same code: what the keyholder tapped against the answer. */
export function sameCode(a: readonly Sym[], b: readonly Sym[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const ORDINALS = ['1st', '2nd', '3rd', '4th'];

const slotWord = (i: number, len: number): string => (i === len - 1 ? 'last' : ORDINALS[i] ?? `${i + 1}th`);
const nameOf = (s: Sym): string => SYMBOL_NAMES[s];

/** The longest a clue reads, so it stays on one line of a 360 px phone. */
export const CLUE_MAX_CHARS = 22;

/** One clue in a few words. `len` is the code's length, so its last slot reads "last". */
export function ruleText(rule: Rule, len: number): string {
  switch (rule.k) {
    case 'at':
      return `${nameOf(rule.s)} is ${slotWord(rule.i, len)}`;
    case 'notAt':
      return `${nameOf(rule.s)} is in, not ${slotWord(rule.i, len)}`;
    case 'ends':
      return `${nameOf(rule.s)} is 1st or last`;
    case 'has':
      return `${nameOf(rule.s)} is in`;
    case 'frame':
      return `Frame ${rule.f + 1} is ${slotWord(rule.i, len)}`;
    case 'pair':
      return `${nameOf(rule.from)} means ${nameOf(rule.to)}`;
    case 'start':
      return `Start at ${nameOf(rule.s)}`;
    case 'turn':
      return `Turn ${rule.n}: ${Math.abs(rule.by)} ${rule.by > 0 ? 'right' : 'left'}`;
  }
}

/** The icon a clue shows beside it: the symbol it is about, an arrow for a turn, a picture for a frame. */
export function ruleIcon(rule: Rule): IconId {
  switch (rule.k) {
    case 'at':
    case 'notAt':
    case 'ends':
    case 'has':
    case 'start':
      return rule.s;
    case 'pair':
      return rule.from;
    case 'turn':
      return rule.by > 0 ? 'arrow-right' : 'arrow-left';
    case 'frame':
      return 'eye';
  }
}

/**
 * Clues as one line of text, for the keyholder's prompt above the keypad. A
 * clue's own spaces do not break, so a narrow phone wraps only between clues,
 * never inside one.
 */
export function promptText(rules: readonly Rule[], len: number): string {
  return rules.map((r) => ruleText(r, len).replace(/ /g, ' ')).join(' · ');
}

// ---------------------------------------------------------------------------
// Dealing
// ---------------------------------------------------------------------------

/** Clues dealt round-robin into `n` cards: card j holds clues j, j + n, j + 2n, … */
export function deal<T>(clues: readonly T[], n: number): T[][] {
  const cards: T[][] = Array.from({ length: Math.max(1, n) }, () => []);
  clues.forEach((rule, i) => cards[i % cards.length]!.push(rule));
  return cards;
}

// ---------------------------------------------------------------------------
// Each crew's own lock
// ---------------------------------------------------------------------------

/**
 * The clue patterns, on a code whose j-th symbol is A_j:
 *   xJ   A_J is placed in slot J: "Moon is 2nd", "Frame 5 is 2nd" or "Bolt means Moon"
 *   nJI  A_J is in, not in slot I
 *   eJ   A_J is 1st or last
 *   hJ   A_J is in
 * Each family is every pattern that allows one code, needs every clue and
 * leaves six codes or more to any hand of up to half its clues, kept to those
 * that hide which pattern a lock drew (tests/games/escape-crew-rooms.test.ts).
 */
export const PATTERNS: Record<Exclude<ClueSet, 'dial'>, readonly string[]> = {
  logic: [
    'n01 n02 n10 n21', 'n01 n02 n10 e2', 'n01 n02 n12 n20', 'n01 n02 n12 n21', 'n01 n02 n12 e2',
    'n01 n02 n12 h2', 'n01 n02 n21 h1', 'n01 n02 e2 h1', 'n01 n10 n12 n20', 'n01 n10 n20 n21',
    'n01 n10 n20 e2', 'n01 n12 n20 n21', 'n01 n12 n20 e2', 'n01 n20 n21 h1', 'n01 n20 e2 h1',
    'n02 n10 n12 n20', 'n02 n10 n12 n21', 'n02 n10 n12 e2', 'n02 n10 n12 h2', 'n02 n10 n20 n21',
    'n02 n10 n20 e2', 'n02 n10 n21 e0', 'n02 n10 e0 e2', 'n02 n12 n20 e0', 'n02 n12 n21 e0',
    'n02 n12 e0 e2', 'n02 n12 e0 h2', 'n02 n21 e0 h1', 'n02 e0 e2 h1', 'n10 n12 n20 e0',
    'n10 n12 n20 h0', 'n10 n20 n21 e0', 'n10 n20 n21 h0', 'n10 n20 e0 e2', 'n10 n20 e2 h0',
    'n12 n20 n21 e0', 'n12 n20 e0 e2', 'n20 n21 e0 h1', 'n20 e0 e2 h1',
  ],
  places: [
    'x0 x1 x2 n30', 'x0 x1 x2 n31', 'x0 x1 x2 n32', 'x0 x1 x2 e3', 'x0 x1 x2 h3', 'x0 x1 x3 n20',
    'x0 x1 x3 n21', 'x0 x1 x3 n23', 'x0 x1 x3 h2', 'x0 x1 n20 e3', 'x0 x1 n23 e3', 'x0 x2 x3 n10',
    'x0 x2 x3 n12', 'x0 x2 x3 n13', 'x0 x2 x3 h1', 'x0 x2 n10 e3', 'x0 x2 n13 e3', 'x1 x2 x3 n01',
    'x1 x2 x3 n02', 'x1 x2 x3 n03', 'x1 x2 x3 e0', 'x1 x2 x3 h0', 'x1 x2 n03 e3', 'x1 x2 n30 e0',
    'x1 x3 n20 e0', 'x1 x3 n23 e0', 'x2 x3 n10 e0', 'x2 x3 n13 e0',
  ],
  pairs: ['x0 x1 x2 x3'],
};

/**
 * How each placing clue of a pattern reads: on the keypad's words for an order
 * lock, as a frame (or the keypad's words, at least one a frame) on a wall of
 * frames, and as the board's key on a code lock.
 */
export type Place = 'at' | 'frame' | 'pair';

/** One pattern made into clues on a code, with its frames or board. */
export function patternClues(pattern: string, places: readonly Place[], lock: Pick<Lock, 'answer' | 'frames' | 'message'>): Rule[] {
  const { answer } = lock;
  let place = 0;
  return pattern.split(' ').map((token): Rule => {
    const j = Number(token[1]);
    const s = answer[j]!;
    switch (token[0]) {
      case 'x': {
        const how = places[place++] ?? 'at';
        if (how === 'frame') return { k: 'frame', f: lock.frames!.indexOf(s), i: j };
        if (how === 'pair') return { k: 'pair', from: lock.message![j]!, to: s };
        return { k: 'at', s, i: j };
      }
      case 'n':
        return { k: 'notAt', s, i: Number(token[2]) };
      case 'e':
        return { k: 'ends', s };
      default:
        return { k: 'has', s };
    }
  });
}

/**
 * Turn `n` of a dial: from where the pointer stands to the code's symbol, the
 * short way round (right when it is half the wheel).
 */
function turnOf(wheel: readonly Sym[], from: Sym, to: Sym): number {
  const steps = mod(wheel.indexOf(to) - wheel.indexOf(from), wheel.length);
  return steps * 2 > wheel.length ? steps - wheel.length : steps;
}

/**
 * A crew's own lock, drawn from its own random numbers: a code, the TV's
 * frames, board or wheel, and the clues of one pattern of the plan's family,
 * dealt in a shuffled order. Frames and wheels hold every key in a new order;
 * a board holds symbols that are not keys.
 */
export function drawLock(plan: LockPlan, random: Random): Lock {
  const lock: Lock = { kind: plan.kind, thing: plan.thing, name: plan.name, keys: [...plan.keys], answer: [], clues: [] };
  if (plan.clues === 'dial') {
    // The pointer starts anywhere; each turn goes somewhere new to the code
    // (back to the start is allowed, but never staying put).
    const wheel = random.shuffle(plan.keys);
    const start = random.int(0, wheel.length - 1);
    const stops: number[] = [];
    for (let k = 0; k < plan.len; k++) {
      const free = wheel.map((_, i) => i).filter((i) => !stops.includes(i) && (k > 0 || i !== start));
      stops.push(random.pick(free));
    }
    lock.wheel = wheel;
    lock.answer = stops.map((i) => wheel[i]!);
    lock.clues = [{ k: 'start', s: wheel[start]! }, ...lock.answer.map((s, k): Rule => ({ k: 'turn', n: k + 1, by: turnOf(wheel, k === 0 ? wheel[start]! : lock.answer[k - 1]!, s) }))];
    return lock;
  }
  lock.answer = random.shuffle(plan.keys).slice(0, plan.len);
  if (plan.frames) lock.frames = random.shuffle(plan.keys);
  if (plan.kind === 'code') lock.message = random.shuffle(SYMBOLS.filter((s) => !plan.keys.includes(s))).slice(0, plan.len);
  const pattern = random.pick(PATTERNS[plan.clues]);
  const count = pattern.split(' ').filter((t) => t[0] === 'x').length;
  let places: Place[] = Array.from({ length: count }, (): Place => (plan.kind === 'code' ? 'pair' : 'at'));
  // A wall of frames: each place is a frame or the keypad's words, at least one a frame.
  while (plan.frames && !places.includes('frame')) places = places.map((): Place => (random.chance(0.5) ? 'frame' : 'at'));
  lock.clues = random.shuffle(patternClues(pattern, places, lock));
  return lock;
}

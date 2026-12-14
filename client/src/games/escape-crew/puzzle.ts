// Escape Crew's puzzles, with no ctx so they can be tested directly: the
// symbols, the clue rules, a solver that finds every code a set of clues allows,
// the words a clue is shown in, dealing clues over a crew, and the swap of
// symbols that gives each crew its own copy of a room.
//
// A lock's code is a row of 3 or 4 different symbols taken from its keys. Every
// clue is a rule a code either keeps or breaks; a lock's clues together allow
// exactly one code, and dropping any one of them allows more (tests/games/
// escape-crew-rooms.test.ts). So however the clues are dealt, nobody holds
// enough to open a lock alone.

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
 *
 *   at      `s` is in slot `i`                       "Moon is 1st"
 *   notAt   `s` is not in slot `i` (it may be absent) "Moon not 1st"
 *   before  `a` and `b` are both in, `a` earlier      "Moon before Sun"
 *   beside  `a` and `b` are both in, side by side     "Moon next to Sun"
 *   has     `s` is in                                 "Moon is in"
 *   lacks   none of `s` are in                        "No Moon or Sun"
 *   frame   the picture in frame `f` is in slot `i`   "Frame 2 is last"
 *   pair    code locks: `from` on the board reads `to` "Bolt = Moon"
 *   start   dial locks: the pointer starts on `s`     "Start at Moon"
 *   turn    dial locks: turn `n` (from 1) moves `by` steps, right (clockwise) when positive  "Turn 2: 3 left"
 */
export type Rule =
  | { k: 'at'; s: Sym; i: number }
  | { k: 'notAt'; s: Sym; i: number }
  | { k: 'before'; a: Sym; b: Sym }
  | { k: 'beside'; a: Sym; b: Sym }
  | { k: 'has'; s: Sym }
  | { k: 'lacks'; s: Sym[] }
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

export interface Lock {
  kind: LockKind;
  thing: Thing;
  /** One word, shown on the phones: "Tin". */
  name: string;
  /** The keypad, 6 to 8 symbols. A dial's keys are its wheel. */
  keys: Sym[];
  /** 3 or 4 different symbols, all keys. */
  answer: Sym[];
  /** order: pictures hung on the wall, left to right. */
  frames?: Sym[];
  /** code: the board on the wall, as long as the answer. */
  message?: Sym[];
  /** dial: the wheel, clockwise from the top. */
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
  locks: readonly [Lock, Lock, Lock];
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
      return ans[rule.i] !== rule.s;
    case 'before': {
      const a = ans.indexOf(rule.a);
      const b = ans.indexOf(rule.b);
      return a >= 0 && b >= 0 && a < b;
    }
    case 'beside': {
      const a = ans.indexOf(rule.a);
      const b = ans.indexOf(rule.b);
      return a >= 0 && b >= 0 && Math.abs(a - b) === 1;
    }
    case 'has':
      return ans.includes(rule.s);
    case 'lacks':
      return rule.s.every((s) => !ans.includes(s));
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

/** Every code the rules allow, each once. One code means the clues are enough. */
export function solve(lock: Lock, rules: readonly Rule[]): Sym[][] {
  const starts = lock.kind === 'dial' ? (lock.wheel ?? []).map((_, i) => i) : [-1];
  const found = new Map<string, Sym[]>();
  for (const ans of arrangements(lock.keys, lock.answer.length)) {
    if (found.has(ans.join())) continue;
    if (starts.some((start) => rules.every((r) => holds(r, { start, ans }, lock)))) found.set(ans.join(), ans);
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

/** One clue in a few words. `len` is the code's length, so its last slot reads "last". */
export function ruleText(rule: Rule, len: number): string {
  switch (rule.k) {
    case 'at':
      return `${nameOf(rule.s)} is ${slotWord(rule.i, len)}`;
    case 'notAt':
      return `${nameOf(rule.s)} not ${slotWord(rule.i, len)}`;
    case 'before':
      return `${nameOf(rule.a)} before ${nameOf(rule.b)}`;
    case 'beside':
      return `${nameOf(rule.a)} next to ${nameOf(rule.b)}`;
    case 'has':
      return `${nameOf(rule.s)} is in`;
    case 'lacks':
      return `No ${rule.s.map(nameOf).join(' or ')}`;
    case 'frame':
      return `Frame ${rule.f + 1} is ${slotWord(rule.i, len)}`;
    case 'pair':
      return `${nameOf(rule.from)} = ${nameOf(rule.to)}`;
    case 'start':
      return `Start at ${nameOf(rule.s)}`;
    case 'turn':
      return `Turn ${rule.n}: ${Math.abs(rule.by)} ${rule.by > 0 ? 'right' : 'left'}`;
  }
}

/** The icon a clue card shows: the symbol it is about, or an arrow for a turn. */
export function ruleIcon(rule: Rule): IconId | undefined {
  switch (rule.k) {
    case 'at':
    case 'notAt':
    case 'has':
    case 'start':
      return rule.s;
    case 'before':
    case 'beside':
      return rule.a;
    case 'pair':
      return rule.from;
    case 'turn':
      return rule.by > 0 ? 'arrow-right' : 'arrow-left';
    case 'lacks':
      return 'cross';
    case 'frame':
      return undefined;
  }
}

/** A whole card: one clue, or several joined by a dot (small crews hold more than one). */
export function cardText(rules: readonly Rule[], len: number): string {
  return rules.map((r) => ruleText(r, len)).join(' · ');
}

/** A card's icon: only a card with one clue has one. */
export function cardIcon(rules: readonly Rule[]): IconId | undefined {
  return rules.length === 1 ? ruleIcon(rules[0]!) : undefined;
}

// ---------------------------------------------------------------------------
// Dealing and copies
// ---------------------------------------------------------------------------

/** Clues dealt round-robin into `n` cards: card j holds clues j, j + n, j + 2n, … */
export function deal(clues: readonly Rule[], n: number): Rule[][] {
  const cards: Rule[][] = Array.from({ length: Math.max(1, n) }, () => []);
  clues.forEach((rule, i) => cards[i % cards.length]!.push(rule));
  return cards;
}

/** A swap of every symbol for another: one per crew per room, so each copy has its own code. */
export type SymMap = Readonly<Record<Sym, Sym>>;

export function symbolMap(random: Random): SymMap {
  const shuffled = random.shuffle(SYMBOLS);
  return Object.fromEntries(SYMBOLS.map((s, i) => [s, shuffled[i]!])) as Record<Sym, Sym>;
}

export const IDENTITY: SymMap = Object.fromEntries(SYMBOLS.map((s) => [s, s])) as Record<Sym, Sym>;

function mapRule(rule: Rule, m: SymMap): Rule {
  switch (rule.k) {
    case 'at':
    case 'notAt':
      return { ...rule, s: m[rule.s] };
    case 'has':
    case 'start':
      return { ...rule, s: m[rule.s] };
    case 'before':
    case 'beside':
      return { ...rule, a: m[rule.a], b: m[rule.b] };
    case 'lacks':
      return { k: 'lacks', s: rule.s.map((s) => m[s]) };
    case 'pair':
      return { k: 'pair', from: m[rule.from], to: m[rule.to] };
    case 'frame':
    case 'turn':
      return { ...rule };
  }
}

/** A lock with every symbol swapped: the same puzzle, another code. */
export function dressLock(lock: Lock, m: SymMap): Lock {
  const map = (list: readonly Sym[] | undefined): Sym[] | undefined => list?.map((s) => m[s]);
  const dressed: Lock = {
    kind: lock.kind,
    thing: lock.thing,
    name: lock.name,
    keys: map(lock.keys)!,
    answer: map(lock.answer)!,
    clues: lock.clues.map((r) => mapRule(r, m)),
  };
  if (lock.frames) dressed.frames = map(lock.frames)!;
  if (lock.message) dressed.message = map(lock.message)!;
  if (lock.wheel) dressed.wheel = map(lock.wheel)!;
  return dressed;
}

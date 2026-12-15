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
// rooms.ts gives each lock as an example. Every crew plays its own draw of it
// (drawLock): the same kind, keys and clue pattern, with its own code and its
// own frames, board or wheel, drawn from that crew's own random numbers. So
// nothing one crew sees or hears says anything about another crew's code.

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
 *   beside  `a` and `b` are both in, side by side     "Moon next to Sun"
 *   has     `s` is in                                 "Moon is in"
 *   frame   the picture in frame `f` is in slot `i`   "Frame 2 is last"
 *   pair    code locks: `from` on the board stands for `to`  "Bolt means Moon"
 *   start   dial locks: the pointer starts on `s`     "Start at Moon"
 *   turn    dial locks: turn `n` (from 1) moves `by` steps, right (clockwise) when positive  "Turn 2: 3 left"
 */
export type Rule =
  | { k: 'at'; s: Sym; i: number }
  | { k: 'notAt'; s: Sym; i: number }
  | { k: 'ends'; s: Sym }
  | { k: 'beside'; a: Sym; b: Sym }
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
      return ans.includes(rule.s) && ans[rule.i] !== rule.s;
    case 'ends':
      return ans[0] === rule.s || ans[ans.length - 1] === rule.s;
    case 'beside': {
      const a = ans.indexOf(rule.a);
      const b = ans.indexOf(rule.b);
      return a >= 0 && b >= 0 && Math.abs(a - b) === 1;
    }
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
    case 'beside':
      return `${nameOf(rule.a)} next to ${nameOf(rule.b)}`;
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
    case 'beside':
      return rule.a;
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
 * What a crew's draw of a lock is made of: a new order of the keys (the
 * example's key at i becomes `keys[i]`, so its code becomes a new code), and
 * the TV's frames, board or wheel. Every part is drawn on its own, so a crew's
 * panel says nothing about its code: only its clues do.
 */
export interface Draw {
  keys: Sym[];
  frames?: Sym[];
  message?: Sym[];
  wheel?: Sym[];
}

/** A crew's draw, from that crew's own random numbers. */
export function drawOf(lock: Lock, random: Random): Draw {
  const draw: Draw = { keys: random.shuffle(lock.keys) };
  if (lock.frames) draw.frames = random.shuffle(lock.keys);
  if (lock.message) draw.message = random.shuffle(SYMBOLS.filter((s) => !lock.keys.includes(s))).slice(0, lock.message.length);
  if (lock.wheel) draw.wheel = random.shuffle(lock.keys);
  return draw;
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
 * The example lock as one crew plays it: the same kind, keys and clue pattern,
 * so it is just as hard, with the code and the TV's prop of `draw`. A clue
 * about a slot stays about that slot; frames, the board and turns are read off
 * the new prop.
 */
export function dressLock(lock: Lock, draw: Draw): Lock {
  const swap = new Map(lock.keys.map((s, i) => [s, draw.keys[i] ?? s]));
  const m = (s: Sym): Sym => swap.get(s) ?? s;
  const answer = lock.answer.map(m);
  const dressed: Lock = { kind: lock.kind, thing: lock.thing, name: lock.name, keys: [...lock.keys], answer, clues: [] };
  if (lock.frames) dressed.frames = [...(draw.frames ?? lock.keys)];
  if (lock.message) dressed.message = [...(draw.message ?? lock.message)];
  if (lock.wheel) dressed.wheel = [...(draw.wheel ?? lock.keys)];
  const startRule = lock.clues.find((r) => r.k === 'start');
  const start = startRule?.k === 'start' ? m(startRule.s) : undefined;
  dressed.clues = lock.clues.map((rule): Rule => {
    switch (rule.k) {
      case 'at':
      case 'notAt':
      case 'ends':
      case 'has':
      case 'start':
        return { ...rule, s: m(rule.s) };
      case 'beside':
        return { ...rule, a: m(rule.a), b: m(rule.b) };
      case 'frame':
        return { ...rule, f: dressed.frames!.indexOf(answer[rule.i]!) };
      case 'pair': {
        const slot = lock.message!.indexOf(rule.from);
        return { k: 'pair', from: dressed.message![slot]!, to: answer[slot]! };
      }
      case 'turn': {
        const from = rule.n === 1 ? start! : answer[rule.n - 2]!;
        return { ...rule, by: turnOf(dressed.wheel!, from, answer[rule.n - 1]!) };
      }
    }
  });
  return dressed;
}

/** A crew's own lock, drawn from its own random numbers. */
export function drawLock(lock: Lock, random: Random): Lock {
  return dressLock(lock, drawOf(lock, random));
}

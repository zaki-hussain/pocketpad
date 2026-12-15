// Words and prompts in play: dealing them out without repeats, comparing a
// guess with the word, and the hint letters. The lists themselves are in
// words.ts (a content file; read it, do not edit it from here).
//
// Used by: Sketch & Guess (WordDealer, guesses, hints), Copycat (dealFrom
// COPYCAT_PROMPTS for the first drawings), Doodle Telephone (dealFrom
// TELEPHONE_PROMPTS for players who write nothing).
//
// Guesses are compared without case, accents, spaces or punctuation:
// "Traffic-Light!" is "trafficlight", the same as "traffic light".
//
//   const dealer = new WordDealer(ctx.random, { used: resume?.usedWords });
//   const [easy, medium, hard] = dealer.deal();             // for the artist's pickWordScreen
//   ctx.checkpoint({ ..., usedWords: dealer.used() });
//
//   isCorrectGuess('Snow man', 'snowman');                   // true
//   isCloseGuess('snowmen', 'snowman');                      // true: one letter off
//
//   // Positions count characters as `[...word]` does.
//   const order = revealOrder(word, ctx.random);              // letters in the order to give them away
//   hintText('traffic light', order.slice(0, 2));             // e.g. "_ r _ _ _ _ _   _ _ _ _ _ t"
//   hintSlots('traffic light', order.slice(0, 2));            // per slot, for drawing letter tiles on the TV
//
//   const prompts = dealFrom(ctx.random, COPYCAT_PROMPTS, ctx.players.length);

import type { Random } from '../../sdk/helpers.ts';
import { SKETCH_WORDS } from './words.ts';

/** Word lists by level, the shape of SKETCH_WORDS. */
export interface WordLists {
  readonly easy: readonly string[];
  readonly medium: readonly string[];
  readonly hard: readonly string[];
}

/**
 * `count` different items from `list`, at random, avoiding those in `exclude`.
 * When there are not enough, excluded items come back first, and only past the
 * whole list does any item repeat. Never more than `count`; empty for an empty list.
 */
export function dealFrom<T>(random: Random, list: readonly T[], count: number, exclude: Iterable<T> = []): T[] {
  const want = Math.max(0, Math.floor(count));
  if (list.length === 0 || want === 0) return [];
  const avoid = new Set(exclude);
  const unique = [...new Set(list)];
  const out = [...random.shuffle(unique.filter((item) => !avoid.has(item))), ...random.shuffle(unique.filter((item) => avoid.has(item)))].slice(0, want);
  while (out.length < want) out.push(...random.shuffle(unique).slice(0, want - out.length));
  return out;
}

/**
 * Deals Sketch & Guess its three words a turn, never the same word twice in a
 * game while the lists last, nor one inside another ("pillow" and "pillow
 * fort", "snow" and "snowman"), in the same deal or this game, while there are
 * others.
 */
export class WordDealer {
  private readonly random: Random;
  private readonly words: WordLists;
  private readonly dealt: string[];

  /** `used`: words already dealt in this game, from a checkpoint. `words` default SKETCH_WORDS. */
  constructor(random: Random, options: { words?: WordLists; used?: readonly string[] } = {}) {
    this.random = random;
    this.words = options.words ?? SKETCH_WORDS;
    this.dealt = [...(options.used ?? [])];
  }

  /**
   * One easy, one medium and one hard word, none dealt before in this game. A
   * level that has run out starts over (still avoiding the words just dealt).
   */
  deal(): [easy: string, medium: string, hard: string] {
    const recent = new Set(this.dealt.slice(-3));
    const dealing: string[] = [];
    const pick = (list: readonly string[]): string => {
      const used = new Set(this.dealt);
      const fresh = list.filter((w) => !used.has(w));
      const near = [...this.dealt.slice(-RELATED_RECENT), ...dealing].map(normalizeGuess);
      const far = [...this.dealt, ...dealing].map(normalizeGuess);
      // Fresh words that share nothing with any dealt this game, then with the
      // last few turns, then any fresh word; when the level has run out,
      // anything but the last deal.
      const word =
        dealFrom(this.random, fresh.filter((w) => !related(w, far)), 1)[0] ??
        dealFrom(this.random, fresh.filter((w) => !related(w, near)), 1)[0] ??
        dealFrom(this.random, fresh, 1)[0] ??
        dealFrom(this.random, list.filter((w) => !related(w, dealing.map(normalizeGuess))), 1, recent)[0] ??
        dealFrom(this.random, list, 1, recent)[0] ??
        '';
      if (word !== '') dealing.push(word);
      return word;
    };
    const words: [string, string, string] = [pick(this.words.easy), pick(this.words.medium), pick(this.words.hard)];
    for (const word of words) if (word !== '') this.dealt.push(word);
    return words;
  }

  /** Every word dealt so far, oldest first: for the checkpoint. */
  used(): string[] {
    return [...this.dealt];
  }
}

/** The last this many words dealt are the ones a related word must not follow, once the game's lists are thin. */
const RELATED_RECENT = 12;

/** `word` contains, or is contained in, one of `others` (all compared with `normalizeGuess`). */
function related(word: string, others: readonly string[]): boolean {
  const w = normalizeGuess(word);
  return w !== '' && others.some((o) => o !== '' && (o.includes(w) || w.includes(o)));
}

/** A guess or word reduced for comparing: lower case, no accents, letters and digits only. */
export function normalizeGuess(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The guess is the word, compared with `normalizeGuess`. */
export function isCorrectGuess(guess: string, word: string): boolean {
  const w = normalizeGuess(word);
  return w !== '' && normalizeGuess(guess) === w;
}

/**
 * Nearly right but not right: one letter added, dropped, changed or two
 * swapped (two for words of eight letters or more). Never for words under four
 * letters, where one letter is a different word.
 */
export function isCloseGuess(guess: string, word: string): boolean {
  const g = [...normalizeGuess(guess)];
  const w = [...normalizeGuess(word)];
  if (w.length < 4 || g.length === 0 || g.join('') === w.join('')) return false;
  const limit = w.length >= 8 ? 2 : 1;
  if (Math.abs(g.length - w.length) > limit) return false;
  return editDistance(g, w) <= limit;
}

/** Edits between two strings: insertions, deletions, changes and swaps of neighbours. */
function editDistance(a: readonly string[], b: readonly string[]): number {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = d;
    }
  }
  return rows[a.length]![b.length]!;
}

const LETTER = /[\p{L}\p{N}]/u;
const GAP = /\s/u;

/**
 * The positions of its letters (character indexes, as in `[...word]`) in a
 * random order: the order to reveal them as hints. Spaces and punctuation are
 * not included; they always show.
 */
export function revealOrder(word: string, random: Random): number[] {
  const positions: number[] = [];
  [...word].forEach((ch, i) => {
    if (LETTER.test(ch)) positions.push(i);
  });
  return random.shuffle(positions);
}

/**
 * One slot per character of `word`: the character when it shows (a revealed
 * letter, or punctuation), null for a letter still hidden, and ' ' for a gap
 * between words.
 */
export function hintSlots(word: string, shown: Iterable<number>): (string | null)[] {
  const open = new Set(shown);
  return [...word].map((ch, i) => (GAP.test(ch) ? ' ' : LETTER.test(ch) ? (open.has(i) ? ch : null) : ch));
}

/** Between the slots of one word in `hintText`: a no-break space, so a word never wraps across lines. */
export const HINT_SLOT_GAP = '\u00a0';

/**
 * The hint as text, for the guess box on a phone (guessScreen, then guessPatch
 * as letters show): hidden letters are `_`, the slots of a word are separated
 * by a no-break space (HINT_SLOT_GAP) and words by three plain spaces, so a
 * narrow box wraps it between words only.
 */
export function hintText(word: string, shown: Iterable<number>): string {
  const words: string[][] = [[]];
  for (const slot of hintSlots(word, shown)) {
    if (slot === ' ') {
      if (words.at(-1)!.length > 0) words.push([]);
    } else {
      words.at(-1)!.push(slot ?? '_');
    }
  }
  return words
    .filter((w) => w.length > 0)
    .map((w) => w.join(HINT_SLOT_GAP))
    .join('   ');
}

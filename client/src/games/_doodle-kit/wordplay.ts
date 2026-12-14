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
  throw new Error('doodle-kit: not built yet');
}

/** Deals Sketch & Guess its three words a turn, never the same word twice in a game while the lists last. */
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
    throw new Error('doodle-kit: not built yet');
  }

  /** Every word dealt so far, oldest first: for the checkpoint. */
  used(): string[] {
    return [...this.dealt];
  }
}

/** A guess or word reduced for comparing: lower case, no accents, letters and digits only. */
export function normalizeGuess(text: string): string {
  throw new Error('doodle-kit: not built yet');
}

/** The guess is the word, compared with `normalizeGuess`. */
export function isCorrectGuess(guess: string, word: string): boolean {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Nearly right but not right: one letter added, dropped, changed or two
 * swapped (two for words of eight letters or more). Never for words under four
 * letters, where one letter is a different word.
 */
export function isCloseGuess(guess: string, word: string): boolean {
  throw new Error('doodle-kit: not built yet');
}

/**
 * The positions (indexes into `word`) of its letters in a random order: the
 * order to reveal them as hints. Spaces and punctuation are not included; they
 * always show.
 */
export function revealOrder(word: string, random: Random): number[] {
  throw new Error('doodle-kit: not built yet');
}

/**
 * One slot per character of `word`: the character when it shows (a revealed
 * letter, or punctuation), null for a letter still hidden, and ' ' for a gap
 * between words.
 */
export function hintSlots(word: string, shown: Iterable<number>): (string | null)[] {
  throw new Error('doodle-kit: not built yet');
}

/**
 * The hint as one line of text, for a phone's prompt: hidden letters are `_`,
 * slots are separated by a space and words by three.
 */
export function hintText(word: string, shown: Iterable<number>): string {
  throw new Error('doodle-kit: not built yet');
}

// The word lists of the drawing games (PLAN 6.7), checked against the rules in
// client/src/games/_doodle-kit/words.ts. Taste is checked by reading; this
// checks what a machine can: sizes, duplicates, case, characters and length.
import { describe, expect, it } from 'vitest';

import { COPYCAT_PROMPTS, SKETCH_WORDS, TELEPHONE_PROMPTS } from '../../client/src/games/_doodle-kit/words.ts';

const LEVELS = ['easy', 'medium', 'hard'] as const;

/** Lowercase letters in words joined by single spaces: nothing empty or padded. */
const WORDS = /^[a-z]+(?: [a-z]+)*$/;

const wordCount = (s: string): number => s.split(' ').length;
/** How the games compare guesses: no case, spaces or punctuation. */
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, '');

function repeats(list: readonly string[], key: (s: string) => string = (s) => s): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    const k = key(s);
    if (seen.has(k)) out.push(s);
    seen.add(k);
  }
  return out;
}

describe('Sketch & Guess words', () => {
  it('has about 200 easy, 200 medium and 120 hard words', () => {
    expect(SKETCH_WORDS.easy.length).toBeGreaterThanOrEqual(180);
    expect(SKETCH_WORDS.easy.length).toBeLessThanOrEqual(220);
    expect(SKETCH_WORDS.medium.length).toBeGreaterThanOrEqual(180);
    expect(SKETCH_WORDS.medium.length).toBeLessThanOrEqual(220);
    expect(SKETCH_WORDS.hard.length).toBeGreaterThanOrEqual(100);
    expect(SKETCH_WORDS.hard.length).toBeLessThanOrEqual(140);
  });

  it.each(LEVELS)('%s: one to three lowercase words of letters, at most 20 characters', (level) => {
    for (const w of SKETCH_WORDS[level]) {
      expect(w, w).toMatch(WORDS);
      expect(wordCount(w), w).toBeLessThanOrEqual(3);
      expect(w.length, w).toBeLessThanOrEqual(20);
    }
  });

  it.each(LEVELS)('%s: no article in front', (level) => {
    const withArticle = SKETCH_WORDS[level].filter((w) => /^(?:a|an|the) /.test(w));
    expect(withArticle).toEqual([]);
  });

  it.each(LEVELS)('%s: no duplicates, even ignoring spaces', (level) => {
    expect(repeats(SKETCH_WORDS[level])).toEqual([]);
    expect(repeats(SKETCH_WORDS[level], squash)).toEqual([]);
  });

  it('no word is in two levels, even ignoring spaces', () => {
    const all = LEVELS.flatMap((level) => SKETCH_WORDS[level]);
    expect(repeats(all, squash)).toEqual([]);
  });
});

describe.each([
  ['Copycat', COPYCAT_PROMPTS, 5],
  ['Doodle Telephone', TELEPHONE_PROMPTS, 6],
] as const)('%s prompts', (_name, prompts, maxWords) => {
  it('has about 150', () => {
    expect(prompts.length).toBeGreaterThanOrEqual(130);
    expect(prompts.length).toBeLessThanOrEqual(170);
  });

  it(`each is lowercase words of letters, at most ${maxWords} of them`, () => {
    for (const p of prompts) {
      expect(p, p).toMatch(WORDS);
      expect(wordCount(p), p).toBeLessThanOrEqual(maxWords);
    }
  });

  it('no duplicates', () => {
    expect(repeats(prompts)).toEqual([]);
    expect(repeats(prompts, squash)).toEqual([]);
  });
});

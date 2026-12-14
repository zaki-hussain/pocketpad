// Words and prompts for the drawing games (PLAN 6.7). Plain data, no logic.
//
// Every entry is family-friendly, drawable, and one to three words, written as
// it is shown on screen: lowercase, except names. Games compare guesses
// without case, spaces or punctuation, so spelling variants are not needed.
// No duplicates within a list.
//
// Filled in by the content writer; the seed values below show the shape.

/**
 * Sketch & Guess: the artist privately picks one of three words, one from each
 * level, then draws it while everyone guesses.
 *   easy:   one concrete thing anyone can draw in a minute (cat, house)
 *   medium: trickier things, or two words (traffic light, snowman)
 *   hard:   actions, places and scenes that still draw well (sleepwalking, campfire)
 */
export const SKETCH_WORDS: {
  readonly easy: readonly string[];
  readonly medium: readonly string[];
  readonly hard: readonly string[];
} = {
  easy: ['cat', 'house', 'sun'],
  medium: ['traffic light', 'snowman', 'lighthouse'],
  hard: ['sleepwalking', 'campfire', 'treasure hunt'],
};

/**
 * Copycat: what the first drawing of each chain shows. Things with a clear
 * shape and a few details, so the copies drift in funny ways.
 */
export const COPYCAT_PROMPTS: readonly string[] = ['a cat in a hat', 'a rocket', 'a dragon eating pizza'];

/**
 * Doodle Telephone: each player writes the first prompt of their own chain.
 * When someone writes nothing before time runs out, one of these is used.
 * Short, funny scenes.
 */
export const TELEPHONE_PROMPTS: readonly string[] = ['a dog on a skateboard', 'a snowman at the beach', 'a robot baking a cake'];

// Sketch & Guess's rules on their own: no platform and no doodle kit. The word
// helpers are small stand-ins here; the game tests use the kit's own.

import { describe, expect, it } from 'vitest';

import {
  ARTIST_AWAY_MS,
  ARTIST_MAX,
  CLOSE_NOTE_MS,
  FEED_SIZE,
  GRACE_MS,
  GUESS_MAX,
  GUESS_MIN,
  HINT_END,
  HINT_START,
  Match,
  PICK_MS,
  PICK_RESUME_MIN_MS,
  REVEAL_MS,
  artistPoints,
  commonRun,
  guessPoints,
  hintCount,
  hintTimes,
  judgeGuess,
  passesFor,
  turnOrder,
} from '../../client/src/games/sketch-and-guess/rules.ts';
import type { Judge, MatchEvents, MatchOptions, MatchSave, Phase, WordSource } from '../../client/src/games/sketch-and-guess/rules.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

// --- Stand-ins for the kit's wordplay ---------------------------------------------

const normalize = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Edits (insert, delete, change, swap two neighbours) between two strings. */
function edits(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

const judge: Judge = {
  normalize,
  correct: (g, w) => normalize(g) === normalize(w) && normalize(w) !== '',
  close: (g, w) => {
    const a = normalize(g);
    const b = normalize(w);
    if (b.length < 4 || a === b) return false;
    return edits(a, b) <= (b.length >= 8 ? 2 : 1);
  },
};

/** Deals the same three words every turn unless given a list of triples. */
function wordSource(triples: string[][] = [['giraffe', 'traffic light', 'sleepwalking']]): WordSource {
  let n = 0;
  return {
    deal: () => [...triples[n++ % triples.length]!],
    revealOrder: (word) => [...word].map((c, i) => (/[a-z0-9]/i.test(c) ? i : -1)).filter((i) => i >= 0),
  };
}

interface Log {
  phases: Phase[];
  /** The phases begun as a resume. */
  resumed: Phase[];
  hints: number[];
  got: [string, number, number][];
  close: string[];
  wrong: [string, string][];
  skipped: string[];
}

function match(o: Partial<MatchOptions> & { log?: Log } = {}): { m: Match; log: Log } {
  const log: Log = o.log ?? { phases: [], resumed: [], hints: [], got: [], close: [], wrong: [], skipped: [] };
  const events: MatchEvents = {
    phase: (p, resumed) => {
      log.phases.push(p);
      if (resumed) log.resumed.push(p);
    },
    hint: (n) => void log.hints.push(n),
    gotIt: (id, points, gain) => void log.got.push([id, points, gain]),
    close: (id) => void log.close.push(id),
    wrong: (id, text) => void log.wrong.push([id, text]),
    skipped: (id) => void log.skipped.push(id),
  };
  const m = new Match({
    players: ['p1', 'p2', 'p3', 'p4'],
    drawMs: 80_000,
    passes: 1,
    random: createRandom(3),
    words: wordSource(),
    judge,
    events,
    ...o,
  });
  return { m, log };
}

/** Runs the clock from `from` to `to` in steps, like the game's update. */
function run(m: Match, from: number, to: number, step = 100): number {
  for (let t = from; t <= to; t += step) m.tick(t);
  return to;
}

/** Starts a match and has the first artist pick `word` at time 1000. */
function drawing(word = 'giraffe', o: Partial<MatchOptions> = {}): { m: Match; log: Log; artist: string; guessers: string[] } {
  const { m, log } = match(o);
  m.begin(0);
  const artist = m.artist!;
  expect(m.choose(artist, word, 1000)).toBe(true);
  return { m, log, artist, guessers: m.guessers() };
}

// ---------------------------------------------------------------------------

describe('Sketch & Guess rules: numbers', () => {
  it('has everyone draw twice with four or fewer players, once with more', () => {
    expect([3, 4].map(passesFor)).toEqual([2, 2]);
    expect([5, 8, 12].map(passesFor)).toEqual([1, 1, 1]);
  });

  it('gives each player the same number of turns, never two in a row', () => {
    for (const n of [3, 4, 7, 12]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const passes = passesFor(n);
      const order = turnOrder(ids, passes, createRandom(n));
      expect(order).toHaveLength(n * passes);
      for (const id of ids) expect(order.filter((x) => x === id)).toHaveLength(passes);
      for (let i = 1; i < order.length; i++) expect(order[i]).not.toBe(order[i - 1]);
    }
  });

  it('gives away some letters as hints, never all of them', () => {
    for (let letters = 1; letters <= 24; letters++) {
      const n = hintCount(letters);
      expect(n).toBeLessThan(Math.max(letters, 1));
      if (letters >= 2) expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(Math.ceil(letters / 2));
    }
    expect(hintCount(3)).toBe(1); // cat: one letter
    expect(hintCount(1)).toBe(0);
  });

  it('spreads the hints from a third of the way in to near the end, in order', () => {
    for (const letters of [3, 7, 12, 20]) {
      const times = hintTimes(letters, 80_000);
      expect(times).toHaveLength(hintCount(letters));
      for (const t of times) {
        expect(t).toBeGreaterThanOrEqual(80_000 * HINT_START - 1);
        expect(t).toBeLessThanOrEqual(80_000 * HINT_END + 1);
      }
      expect([...times].sort((a, b) => a - b)).toEqual(times);
    }
  });

  it('scores faster guesses higher, from GUESS_MAX down to GUESS_MIN', () => {
    expect(guessPoints(0, 80_000)).toBe(GUESS_MAX);
    expect(guessPoints(80_000, 80_000)).toBe(GUESS_MIN);
    expect(guessPoints(90_000, 80_000)).toBe(GUESS_MIN);
    let last = Infinity;
    for (let t = 0; t <= 80_000; t += 4_000) {
      const p = guessPoints(t, 80_000);
      expect(p).toBeLessThanOrEqual(last);
      last = p;
    }
    expect(guessPoints(20_000, 80_000)).toBeGreaterThan(guessPoints(60_000, 80_000));
  });

  it('gives the artist a share for each guesser who gets it', () => {
    expect(artistPoints(0, 5)).toBe(0);
    expect(artistPoints(5, 5)).toBe(ARTIST_MAX);
    expect(artistPoints(1, 2)).toBe(ARTIST_MAX / 2);
    for (let got = 0; got < 11; got++) expect(artistPoints(got + 1, 11)).toBeGreaterThanOrEqual(artistPoints(got, 11));
    expect(artistPoints(3, 0)).toBe(0);
  });
});

describe('Sketch & Guess rules: judging guesses', () => {
  it('takes the word in any case, spacing or punctuation', () => {
    for (const g of ['Traffic Light', 'traffic-light!', 'TRAFFICLIGHT', '  traffic   light ']) expect(judgeGuess(g, 'traffic light', judge)).toBe('correct');
  });

  it('calls a letter off close', () => {
    expect(judgeGuess('giraf', 'giraffe', judge)).toBe('close');
    expect(judgeGuess('girafe', 'giraffe', judge)).toBe('close');
    expect(judgeGuess('snowmen', 'snowman', judge)).toBe('close');
  });

  it('calls most of the word inside the guess, the guess most of the word, or a word of it, close', () => {
    expect(judgeGuess('a giraffe', 'giraffe', judge)).toBe('close');
    expect(judgeGuess('giraffes', 'giraffe', judge)).toBe('close');
    expect(judgeGuess('light', 'traffic light', judge)).toBe('close');
    expect(judgeGuess('traffic cone', 'traffic light', judge)).toBe('close');
    expect(judgeGuess('snow', 'snowman', judge)).toBe('close');
    expect(judgeGuess('walking', 'sleepwalking', judge)).toBe('close');
    expect(judgeGuess('lighthouse keeper', 'lighthouse', judge)).toBe('close');
    expect(judgeGuess('teddy', 'teddy bear', judge)).toBe('close');
    expect(judgeGuess('dog', 'hot dog', judge)).toBe('close');
    expect(judgeGuess('is it a cat?', 'cat', judge)).toBe('close');
    expect(judgeGuess('jelly', 'jellyfish', judge)).toBe('close');
  });

  it('never says "Close!" for a short word that only happens to be inside the word', () => {
    // [guess, word]: near (kept off the TV), but nothing is said to the guesser.
    for (const [g, w] of [
      ['ant', 'elephant'],
      ['car', 'carrot'],
      ['bowl', 'owl'],
      ['pig', 'pigeon'],
      ['lion', 'dandelion'],
      ['sunflower', 'sun'],
      ['dino', 'dinosaur'],
    ] as const) {
      expect(judgeGuess(g, w, judge), `${g} on ${w}`).toBe('near');
    }
  });

  it('keeps two typos, or a long shared run, off the TV without calling them close', () => {
    expect(judgeGuess('snomen', 'snowman', judge)).toBe('near');
    expect(judgeGuess('tedy bare', 'teddy bear', judge)).toBe('near');
    expect(judgeGuess('jiraff', 'giraffe', judge)).toBe('near');
    expect(judgeGuess('sleeping', 'sleepwalking', judge)).toBe('near');
    // A short word: one letter off is another word, so not "Close!", but it stays off the TV.
    expect(judgeGuess('cot', 'cat', judge)).toBe('near');
  });

  it('calls a guess nowhere near the word wrong', () => {
    for (const g of ['horse', 'zebra', 'tree', 'banana', 'car', 'elephant']) expect(judgeGuess(g, 'giraffe', judge)).toBe('wrong');
    expect(judgeGuess('treat', 'treasure hunt', judge)).toBe('wrong');
    expect(judgeGuess('dog', 'cat', judge)).toBe('wrong');
    expect(judgeGuess('cow', 'cat', judge)).toBe('wrong');
  });

  it('ignores a guess with no letters or digits', () => {
    expect(judgeGuess('?!', 'giraffe', judge)).toBeNull();
    expect(judgeGuess('', 'giraffe', judge)).toBeNull();
  });

  it('measures the longest shared run of letters', () => {
    expect(commonRun('sleeping', 'sleepwalking')).toBe(5);
    expect(commonRun('abc', 'xyz')).toBe(0);
  });
});

describe('Sketch & Guess rules: a turn', () => {
  it('starts with the artist picking from three words nobody else sees', () => {
    const { m, log } = match();
    m.begin(0);
    expect(log.phases).toEqual(['pick']);
    const artist = m.artist!;
    expect(m.view(artist, 0)).toEqual({ kind: 'pick', words: ['giraffe', 'traffic light', 'sleepwalking'] });
    for (const id of m.guessers()) {
      expect(m.view(id, 0)).toEqual({ kind: 'watch', artist });
      expect(JSON.stringify(m.view(id, 0))).not.toMatch(/giraffe|traffic|sleepwalking/);
    }
    expect(m.tvWord()).toBeNull();
  });

  it('takes a pick only from the artist, and only one of their three', () => {
    const { m, log } = match();
    m.begin(0);
    const artist = m.artist!;
    const other = m.guessers()[0]!;
    expect(m.choose(other, 'giraffe', 500)).toBe(false);
    expect(m.choose(artist, 'banana', 500)).toBe(false);
    expect(m.phase).toBe('pick');
    expect(m.choose(artist, 'traffic light', 500)).toBe(true);
    expect(m.phase).toBe('draw');
    expect(m.word()).toBe('traffic light');
    expect(m.choose(artist, 'giraffe', 600)).toBe(false);
    expect(log.phases).toEqual(['pick', 'draw']);
  });

  it('picks one of the three when the time runs out', () => {
    const { m } = match();
    m.begin(0);
    run(m, 0, PICK_MS - 100);
    expect(m.phase).toBe('pick');
    run(m, PICK_MS - 100, PICK_MS + 100);
    expect(m.phase).toBe('draw');
    expect(['giraffe', 'traffic light', 'sleepwalking']).toContain(m.word());
  });

  it('shows the word to the artist only, and the hint letters to the guessers', () => {
    const { m, artist, guessers } = drawing();
    expect(m.view(artist, 2000)).toEqual({ kind: 'draw', word: 'giraffe' });
    for (const id of guessers) {
      expect(m.view(id, 2000)).toEqual({ kind: 'guess', shown: [], close: false });
    }
    expect(m.tvWord()).toBeNull();
    expect(m.letterCount()).toBe(7);
  });

  it('gives hint letters away on schedule', () => {
    const { m, log } = drawing('sleepwalking');
    const times = hintTimes(12, 80_000);
    run(m, 1000, 1000 + times[0]! - 100);
    expect(m.shownPositions()).toHaveLength(0);
    run(m, 1000 + times[0]! - 100, 1000 + times[0]! + 100);
    expect(m.shownPositions()).toHaveLength(1);
    run(m, 1000 + times[0]! + 100, 1000 + times.at(-1)! + 100);
    expect(m.shownPositions()).toHaveLength(times.length);
    expect(log.hints).toEqual(times.map((_, i) => i + 1));
    expect(new Set(m.shownPositions()).size).toBe(times.length);
  });

  it('scores a right guess by speed, gives the artist a share, and shows only who got it', () => {
    const { m, log, artist, guessers } = drawing();
    const [a, b] = guessers as [string, string];
    expect(m.guess(a, 'Giraffe', 1000 + 8_000)).toBe('correct');
    expect(m.guess(b, 'giraffe', 1000 + 60_000)).toBe('correct');
    const [, pa] = log.got[0]!;
    const [, pb] = log.got[1]!;
    expect(pa).toBe(guessPoints(8_000, 80_000));
    expect(pb).toBe(guessPoints(60_000, 80_000));
    expect(pa).toBeGreaterThan(pb);
    expect(m.points.get(a)).toBe(pa);
    expect(m.points.get(artist)).toBe(artistPoints(2, 3));
    expect(m.view(a, 70_000)).toEqual({ kind: 'got', points: pa });
    // The feed says who, never what.
    expect(m.feed.map((e) => e.kind)).toEqual(['got', 'got']);
    expect(JSON.stringify(m.feed)).not.toMatch(/giraffe/i);
    expect(log.wrong).toEqual([]);
  });

  it('keeps a near guess off the feed and says nothing about it', () => {
    const { m, log, guessers } = drawing();
    const a = guessers[0]!;
    expect(m.guess(a, 'jiraff', 2000)).toBe('near');
    expect(m.feed).toEqual([]);
    expect(log.wrong).toEqual([]);
    expect(log.close).toEqual([]);
    expect(m.view(a, 2100)).toMatchObject({ kind: 'guess', close: false });
  });

  it('gives the artist a share of the guessers still here: one who got it and left no longer counts', () => {
    const { m, artist, guessers } = drawing();
    const [a, b, c] = guessers as [string, string, string];
    m.guess(a, 'giraffe', 2000);
    expect(m.artistGain).toBe(artistPoints(1, 3));
    m.leave(a, 3000);
    m.guess(b, 'giraffe', 4000);
    // b of b and c: half, not two of three counted as everyone.
    expect(m.artistGain).toBe(artistPoints(1, 2));
    expect(m.phase).toBe('draw');
    // c leaves too: everyone still here has it, so the artist gets the whole share and the turn ends.
    m.leave(c, 5000);
    expect(m.artistGain).toBe(artistPoints(1, 1));
    expect(m.points.get(artist)).toBe(m.artistGain);
    expect(m.phase).toBe('reveal');
    expect(m.endReason).toBe('all');
  });

  it('lets nobody score twice, and never the artist', () => {
    const { m, artist, guessers } = drawing();
    const a = guessers[0]!;
    expect(m.guess(artist, 'giraffe', 2000)).toBeNull();
    expect(m.guess(a, 'giraffe', 3000)).toBe('correct');
    const points = m.points.get(a);
    expect(m.guess(a, 'giraffe', 4000)).toBeNull();
    expect(m.guess(a, 'zebra', 4000)).toBeNull();
    expect(m.points.get(a)).toBe(points);
    expect(m.feed.filter((e) => e.kind === 'wrong')).toHaveLength(0);
  });

  it('tells a close guess to that guesser alone, for a moment, and keeps it out of the feed', () => {
    const { m, log, guessers } = drawing();
    const [a, b] = guessers as [string, string];
    expect(m.guess(a, 'girafe', 5000)).toBe('close');
    expect(log.close).toEqual([a]);
    expect(m.view(a, 5000)).toMatchObject({ kind: 'guess', close: true });
    expect(m.view(b, 5000)).toMatchObject({ kind: 'guess', close: false });
    expect(m.view(a, 5000 + CLOSE_NOTE_MS + 1)).toMatchObject({ close: false });
    expect(m.feed).toEqual([]);
  });

  it('puts wrong guesses in the feed, once each in a row, the newest few', () => {
    const { m, guessers } = drawing();
    const [a, b] = guessers as [string, string];
    expect(m.guess(a, 'horse', 2000)).toBe('wrong');
    expect(m.guess(a, 'Horse!', 2100)).toBe('wrong');
    expect(m.feed).toHaveLength(1);
    for (let i = 0; i < FEED_SIZE + 3; i++) m.guess(b, `dog ${i}`, 3000 + i);
    expect(m.feed).toHaveLength(FEED_SIZE);
    expect(m.feed.at(-1)).toMatchObject({ kind: 'wrong', playerId: b, text: `dog ${FEED_SIZE + 2}` });
  });

  it('ends the turn when every guesser has it', () => {
    const { m, log, guessers } = drawing();
    for (const id of guessers) m.guess(id, 'giraffe', 5000);
    expect(m.phase).toBe('reveal');
    expect(m.endReason).toBe('all');
    expect(log.phases).toEqual(['pick', 'draw', 'reveal']);
    expect(m.tvWord()).toBe('giraffe');
  });

  it('ends the turn when the time is up, with a moment of grace for a last guess', () => {
    const { m, guessers } = drawing();
    const end = 1000 + 80_000;
    run(m, 1000, end + GRACE_MS - 100);
    expect(m.phase).toBe('draw');
    expect(m.guess(guessers[0]!, 'giraffe', end + 100)).toBe('correct');
    expect(m.points.get(guessers[0]!)).toBe(GUESS_MIN);
    run(m, end + GRACE_MS - 100, end + GRACE_MS + 100);
    expect(m.phase).toBe('reveal');
    expect(m.endReason).toBe('time');
    // After the end nothing counts and nothing reaches the feed.
    expect(m.guess(guessers[1]!, 'giraffe', end + 1000)).toBeNull();
    expect(m.guess(guessers[1]!, 'zebra', end + 1000)).toBeNull();
    expect(m.feed.every((e) => e.kind === 'got')).toBe(true);
  });

  it('shows each phone its own result at the end of a turn', () => {
    const { m, artist, guessers } = drawing();
    m.guess(guessers[0]!, 'giraffe', 5000);
    run(m, 1000, 1000 + 80_000 + GRACE_MS + 100, 500);
    expect(m.view(artist, 90_000)).toEqual({ kind: 'result', role: 'artist', points: artistPoints(1, 3) });
    expect(m.view(guessers[0]!, 90_000)).toMatchObject({ kind: 'result', role: 'got' });
    expect(m.view(guessers[1]!, 90_000)).toEqual({ kind: 'result', role: 'missed', points: 0 });
  });

  it('plays every turn and ends the game', () => {
    const { m, log } = match({ players: ['p1', 'p2', 'p3'], passes: 2 });
    m.begin(0);
    let now = 0;
    const artists: string[] = [];
    while (m.phase !== 'over' && now < 3_600_000) {
      if (m.phase === 'pick') {
        artists.push(m.artist!);
        m.choose(m.artist!, m.choices[0]!, now);
      }
      now += 250;
      m.tick(now);
    }
    expect(m.phase).toBe('over');
    expect(artists).toHaveLength(6);
    for (const id of ['p1', 'p2', 'p3']) expect(artists.filter((a) => a === id)).toHaveLength(2);
    expect(log.phases.at(-1)).toBe('over');
    expect(log.phases.filter((p) => p === 'reveal')).toHaveLength(6);
  });

  it('moves on to the next turn after the reveal', () => {
    const { m, guessers } = drawing();
    for (const id of guessers) m.guess(id, 'giraffe', 5000);
    const first = m.turnOf();
    run(m, 5000, 5000 + REVEAL_MS + 100);
    expect(m.phase).toBe('pick');
    expect(m.turnOf().number).toBe(first.number + 1);
    expect(m.feed).toEqual([]);
    expect(m.word()).toBe('');
  });
});

describe('Sketch & Guess rules: players coming and going', () => {
  it('ends the turn at once when the artist leaves while drawing', () => {
    const { m, artist } = drawing();
    m.leave(artist, 5000);
    expect(m.phase).toBe('reveal');
    expect(m.endReason).toBe('artist-left');
  });

  it('moves straight on when the artist leaves while picking', () => {
    const { m, log } = match();
    m.begin(0);
    const artist = m.artist!;
    m.leave(artist, 1000);
    expect(m.phase).toBe('pick');
    expect(m.artist).not.toBe(artist);
    expect(log.skipped).toEqual([]);
  });

  it('ends the turn when the last guesser without the word leaves', () => {
    const { m, guessers } = drawing();
    m.guess(guessers[0]!, 'giraffe', 2000);
    m.guess(guessers[1]!, 'giraffe', 2000);
    expect(m.phase).toBe('draw');
    m.leave(guessers[2]!, 3000);
    expect(m.phase).toBe('reveal');
    expect(m.endReason).toBe('all');
  });

  it('skips a leaver\'s later turns', () => {
    const { m } = match({ players: ['p1', 'p2', 'p3', 'p4'] });
    m.begin(0);
    const gone = m.order.find((id) => id !== m.artist)!;
    m.leave(gone, 100);
    const artists: string[] = [];
    let now = 100;
    while (m.phase !== 'over' && now < 3_600_000) {
      if (m.phase === 'pick' && artists.at(-1) !== m.artist) {
        artists.push(m.artist!);
        m.choose(m.artist!, m.choices[0]!, now);
      }
      now += 500;
      m.tick(now);
    }
    expect(artists).not.toContain(gone);
    expect(artists).toHaveLength(3);
  });

  it('waits a little for an artist whose phone dropped, then ends their turn', () => {
    const { m, artist } = drawing();
    m.setConnected(artist, false, 10_000);
    run(m, 10_000, 10_000 + ARTIST_AWAY_MS - 200);
    expect(m.phase).toBe('draw');
    run(m, 10_000 + ARTIST_AWAY_MS - 200, 10_000 + ARTIST_AWAY_MS + 200);
    expect(m.phase).toBe('reveal');
    expect(m.endReason).toBe('artist-away');
  });

  it('carries on when the artist is back in time', () => {
    const { m, artist } = drawing();
    m.setConnected(artist, false, 10_000);
    run(m, 10_000, 15_000);
    m.setConnected(artist, true, 15_000);
    run(m, 15_000, 40_000);
    expect(m.phase).toBe('draw');
  });

  it('skips the turn of an artist who is away when it is time to pick', () => {
    const { m, log } = match();
    m.begin(0);
    const artist = m.artist!;
    m.setConnected(artist, false, 1000);
    run(m, 0, PICK_MS + 200);
    expect(log.skipped).toEqual([artist]);
    expect(m.phase).toBe('pick');
    expect(m.artist).not.toBe(artist);
  });
});

describe('Sketch & Guess rules: checkpoints', () => {
  const resumeFrom = (save: MatchSave, now: number) => {
    const { m, log } = match({ resume: JSON.parse(JSON.stringify(save)) as MatchSave, random: createRandom(99) });
    m.begin(now);
    return { m, log };
  };

  it('picks up a drawing with the same word, hints, guesses, scores and time left', () => {
    const { m, artist, guessers } = drawing('sleepwalking');
    run(m, 1000, 50_000);
    m.guess(guessers[0]!, 'sleepwalking', 50_000);
    m.guess(guessers[1]!, 'zebra', 50_000);
    const save = m.save(50_000)!;
    expect(save.phase).toBe('draw');
    const back = resumeFrom(save, 5_000);
    expect(back.log.phases).toEqual(['draw']);
    expect(back.m.artist).toBe(artist);
    expect(back.m.word()).toBe('sleepwalking');
    expect(back.m.shownPositions()).toEqual(m.shownPositions());
    expect(back.m.hasGuessed(guessers[0]!)).toBe(true);
    expect(back.m.points.get(guessers[0]!)).toBe(m.points.get(guessers[0]!));
    expect(back.m.points.get(artist)).toBe(m.points.get(artist));
    expect(back.m.leftMs(5_000)).toBe(m.leftMs(50_000));
    // A second right guess scores as late as it really is.
    back.m.guess(guessers[1]!, 'sleepwalking', 5_000);
    expect(back.m.guessed.get(guessers[1]!)).toBe(guessPoints(49_000, 80_000));
    // The hints still to come come on time.
    run(back.m, 5_000, 5_000 + back.m.leftMs(5_000));
    expect(back.m.shownPositions()).toHaveLength(hintCount(12));
  });

  it('picks up a pick with the same three words and the time it had left', () => {
    const { m } = match({ words: wordSource([['cat', 'snowman', 'campfire'], ['sun', 'lighthouse', 'treasure hunt']]) });
    m.begin(0);
    const save = m.save(9000)!;
    const back = resumeFrom(save, 0);
    expect(back.m.phase).toBe('pick');
    expect(back.log.resumed).toEqual(['pick']);
    expect(back.m.artist).toBe(m.artist);
    expect(back.m.choices).toEqual(['cat', 'snowman', 'campfire']);
    expect(back.m.leftMs(0)).toBe(PICK_MS - 9000);
    // Nearly out of time: still a moment to choose.
    expect(resumeFrom(m.save(PICK_MS - 500)!, 0).m.leftMs(0)).toBe(PICK_RESUME_MIN_MS);
  });

  it('picks up the reveal with the time it had left, then goes on to the next turn', () => {
    const { m, guessers } = drawing();
    for (const id of guessers) m.guess(id, 'giraffe', 5000);
    const save = m.save(9000)!;
    const back = resumeFrom(save, 0);
    expect(back.m.phase).toBe('reveal');
    expect(back.log.resumed).toEqual(['reveal']);
    expect(back.m.tvWord()).toBe('giraffe');
    expect(back.m.leftMs(0)).toBe(REVEAL_MS - 4000);
    run(back.m, 0, REVEAL_MS - 4000 + 100);
    expect(back.m.phase).toBe('pick');
    // The next turn is a fresh one, not a resume.
    expect(back.log.resumed).toEqual(['reveal']);
    expect(back.m.turnOf().number).toBe(2);
  });
});

describe('Sketch & Guess rules: secrets, over a whole game of random guessing', () => {
  it('never lets the word or the choices reach anyone but the artist, nor a near guess reach the feed', () => {
    const words = [
      ['giraffe', 'traffic light', 'sleepwalking'],
      ['penguin', 'snowman', 'lighthouse'],
      ['rocket', 'waterfall', 'treasure hunt'],
    ];
    const players = Array.from({ length: 8 }, (_, i) => `p${i + 1}`);
    const random = createRandom(11);
    const { m } = match({ players, passes: 1, words: wordSource(words), random: createRandom(5) });
    m.begin(0);
    let now = 0;
    const tries = ['zebra', 'house', 'snowmen', 'a giraffe', 'light', 'rocket ship', 'water', 'pen', 'treasure', 'walking', 'dog', 'tree', 'Giraffe!', 'TRAFFIC-light', 'sleep walking'];
    while (m.phase !== 'over' && now < 3_600_000) {
      if (m.phase === 'pick' && random.chance(0.05)) m.choose(m.artist!, random.pick(m.choices), now);
      if (m.phase === 'draw' && random.chance(0.2)) {
        const who = random.pick(players);
        const text = random.chance(0.15) ? m.word() : random.pick(tries);
        m.guess(who, text, now);
      }
      const secrets = m.phase === 'pick' ? m.choices : m.phase === 'draw' || m.phase === 'reveal' ? [m.word()] : [];
      for (const id of players) {
        if (id === m.artist) continue;
        const seen = JSON.stringify(m.view(id, now)).toLowerCase();
        for (const s of secrets) expect(seen).not.toContain(`"${s.toLowerCase()}"`);
        for (const s of secrets) expect(seen).not.toContain(s.toLowerCase());
      }
      for (const entry of m.feed) {
        if (entry.kind === 'wrong') expect(judgeGuess(entry.text, m.word(), judge)).toBe('wrong');
        else expect(Object.keys(entry)).toEqual(['kind', 'playerId', 'at']);
      }
      if (m.phase !== 'reveal') expect(m.tvWord()).toBeNull();
      now += 100;
      m.tick(now);
    }
    expect(m.phase).toBe('over');
  });
});

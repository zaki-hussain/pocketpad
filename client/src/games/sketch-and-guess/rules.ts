// Sketch & Guess's rules (PLAN 6.7): who draws when, each turn's clock, the
// hint letters, judging guesses, the points, and what each phone may know. No
// platform or kit calls here: the host feeds in the game clock and what the
// players do, and hears back through `MatchEvents`. The word helpers (dealing,
// comparing, the reveal order) come in through `WordSource` and `Judge`, so
// these rules can be tested on their own.
//
// A turn:
//   pick    the artist picks one of three words on their phone (PICK_MS).
//           Nobody else sees the words. Time out: one is picked for them, or
//           the turn is skipped if their phone is away.
//   draw    the artist draws, everyone else guesses (the `seconds` option).
//           Letters are given away as hints over time (hintTimes). A right
//           guess scores by speed (guessPoints) and gives the artist a share
//           (artistPoints); the guesser is then done for the turn. A close
//           guess is told to that guesser alone. Wrong guesses go to the feed
//           on the TV, unless they come near the word in any way (judgeGuess).
//   reveal  the word is shown on the TV, with who got it (REVEAL_MS).
// The turn ends early when every guesser has it, when the artist leaves, or
// when the artist's phone has been away for ARTIST_AWAY_MS.
//
// Everyone draws once, twice with four or fewer players (`passesFor`).

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Random } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Tuning. Milliseconds and points.
// ---------------------------------------------------------------------------

/** How long the artist has to pick a word. */
export const PICK_MS = 15_000;
/** The drawing time, in seconds: the host's `seconds` option. */
export const DRAW_SECONDS = { min: 40, max: 120, step: 10, default: 80 } as const;
/** How long the word stays up on the TV after a turn. */
export const REVEAL_MS = 6_000;
/** A guess that lands this soon after the clock shows zero still counts. */
export const GRACE_MS = 400;
/** The artist's phone away this long ends their turn (or skips it while they pick). */
export const ARTIST_AWAY_MS = 12_000;
/** Hints start this far into the drawing time and end by HINT_END (shares of it). */
export const HINT_START = 0.35;
export const HINT_END = 0.8;
/** At most this share of the letters is given away, and never all of them. */
export const HINT_SHARE = 0.34;
export const MAX_HINTS = 5;
/** A guess at the very start scores GUESS_MAX, one as the clock runs out GUESS_MIN. */
export const GUESS_MAX = 10;
export const GUESS_MIN = 2;
/** The artist's points when every guesser gets it; a share of it for fewer. */
export const ARTIST_MAX = 10;
/** Wrong guesses kept in the TV's feed. */
export const FEED_SIZE = 6;
/** How long "Close!" stays on the guesser's phone. */
export const CLOSE_NOTE_MS = 2_500;
/** Back from a host refresh during a pick, the artist has at least this long to choose. */
export const PICK_RESUME_MIN_MS = 3_000;
/**
 * A guess inside the word, or the word inside a guess, is "Close!" only when
 * the shorter is at least this share of the longer and this many letters:
 * "snow" on snowman is, "car" on carrot, "ant" on elephant and "bowl" on owl are not.
 */
export const CLOSE_SHARE = 0.55;
export const CLOSE_MIN_LETTERS = 4;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Turns each player draws: twice with four or fewer players, once otherwise. */
export function passesFor(playerCount: number): number {
  return playerCount <= 4 ? 2 : 1;
}

/** Who draws in which turn: one shuffle of the players, repeated for each pass. */
export function turnOrder(players: readonly PlayerId[], passes: number, random: Random): PlayerId[] {
  const once = random.shuffle(players);
  const order: PlayerId[] = [];
  for (let i = 0; i < Math.max(1, passes); i += 1) order.push(...once);
  return order;
}

/** How many letters of a word with `letters` letters are given away as hints. */
export function hintCount(letters: number): number {
  if (letters < 2) return 0;
  return Math.max(1, Math.min(MAX_HINTS, letters - 1, Math.round(letters * HINT_SHARE)));
}

/** When each hint letter is given, in ms from the start of the drawing time. */
export function hintTimes(letters: number, drawMs: number): number[] {
  const n = hintCount(letters);
  if (n === 0) return [];
  if (n === 1) return [Math.round(drawMs * (HINT_START + HINT_END) / 2)];
  return Array.from({ length: n }, (_, i) => Math.round(drawMs * (HINT_START + ((HINT_END - HINT_START) * i) / (n - 1))));
}

/** Points for a right guess `elapsedMs` into a drawing time of `drawMs`: faster scores more. */
export function guessPoints(elapsedMs: number, drawMs: number): number {
  const left = Math.min(1, Math.max(0, 1 - elapsedMs / Math.max(1, drawMs)));
  return Math.round(GUESS_MIN + (GUESS_MAX - GUESS_MIN) * left);
}

/** The artist's points for a turn in which `got` of `guessers` got the word. */
export function artistPoints(got: number, guessers: number): number {
  if (guessers <= 0 || got <= 0) return 0;
  return Math.round((ARTIST_MAX * Math.min(got, guessers)) / guessers);
}

// ---------------------------------------------------------------------------
// Judging guesses
// ---------------------------------------------------------------------------

/** Edits between two strings: letters added, dropped or changed, and neighbours swapped. */
export function editDistance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const rows: number[][] = Array.from({ length: x.length + 1 }, (_, i) => Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= x.length; i += 1) {
    for (let j = 1; j <= y.length; j += 1) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d = Math.min(d, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = d;
    }
  }
  return rows[x.length]![y.length]!;
}

/**
 * Edits within which a guess is kept off the TV's feed: one for a word of up to
 * four letters, two up to eight, then three. Two typos in a long word still
 * read as the word on the TV ("snomen", "tedy bare").
 */
export function feedEdits(letters: number): number {
  if (letters <= 4) return 1;
  return letters <= 8 ? 2 : 3;
}

/** How guesses compare with the word: the doodle kit's wordplay, in the game. */
export interface Judge {
  /** Lower case, no accents, letters and digits only. */
  normalize(text: string): string;
  /** The guess is the word. */
  correct(guess: string, word: string): boolean;
  /** Nearly the word: a letter off. */
  close(guess: string, word: string): boolean;
}

/**
 * `correct`: it is the word.
 * `close`: nearly it, so "Close!" goes to the guesser (and nobody else): a
 *   letter off (two in a long word), most of the word inside the guess or the
 *   guess most of the word (CLOSE_SHARE), or a whole word of it.
 * `near`: not close enough to say so, but too near to show on the TV: within
 *   `feedEdits` of the word or of a word of it, inside it or holding it, or
 *   sharing a long run of letters (`nearRun`). The guesser hears nothing.
 * `wrong`: nowhere near, safe for the TV's feed.
 */
export type Verdict = 'correct' | 'close' | 'near' | 'wrong';

/** The longest run of letters two strings share. */
export function commonRun(a: string, b: string): number {
  let best = 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        row[j] = previous[j - 1]! + 1;
        if (row[j]! > best) best = row[j]!;
      }
    }
    previous = row;
  }
  return best;
}

/** A shared run this long makes a guess close: the whole of a short word, four or five letters of a longer one. */
export function nearRun(wordLength: number): number {
  if (wordLength <= 4) return wordLength;
  return wordLength <= 7 ? 4 : 5;
}

/** Judges a guess. Null when there is nothing to judge (no letters or digits). */
export function judgeGuess(guess: string, word: string, judge: Judge): Verdict | null {
  const g = judge.normalize(guess);
  if (!g) return null;
  if (judge.correct(guess, word)) return 'correct';
  const w = judge.normalize(word);
  if (judge.close(guess, word)) return 'close';
  const [shorter, longer] = g.length <= w.length ? [g, w] : [w, g];
  const inside = longer.includes(shorter);
  if (inside && shorter.length >= CLOSE_MIN_LETTERS && shorter.length >= CLOSE_SHARE * longer.length) return 'close';
  const parts = (text: string): string[] =>
    text
      .split(/[\s\-_/.,]+/)
      .map((p) => judge.normalize(p))
      .filter((p) => p.length >= 3);
  const wordParts = parts(word);
  const guessParts = parts(guess);
  if (guessParts.some((p) => wordParts.includes(p))) return 'close';
  // Not "Close!", but kept off the TV.
  if (inside && shorter.length >= 3) return 'near';
  if (editDistance(g, w) <= feedEdits(w.length)) return 'near';
  for (const q of wordParts) if (guessParts.some((p) => editDistance(p, q) <= feedEdits(q.length))) return 'near';
  if (commonRun(g, w) >= nearRun(w.length)) return 'near';
  return 'wrong';
}

// ---------------------------------------------------------------------------
// The match
// ---------------------------------------------------------------------------

export type Phase = 'idle' | 'pick' | 'draw' | 'reveal' | 'over';

/** Why a drawing turn ended. */
export type EndReason = 'time' | 'all' | 'artist-left' | 'artist-away';

/** One line in the TV's feed: a wrong guess, or someone who got it (never with their guess). */
export type FeedEntry = { kind: 'wrong'; playerId: PlayerId; text: string; at: number } | { kind: 'got'; playerId: PlayerId; at: number };

/** Where words come from: the doodle kit's WordDealer and revealOrder, in the game. */
export interface WordSource {
  /** Three words for the artist to pick from. */
  deal(): string[];
  /** The positions of the word's letters in the order to give them away. */
  revealOrder(word: string): number[];
}

export interface MatchEvents {
  /** A phase began; `resumed` when it is the one carried on after a host refresh. */
  phase?(phase: Phase, resumed: boolean): void;
  /** Another hint letter is out: `shown` letters now. */
  hint?(shown: number): void;
  /** A right guess: the guesser's points, and what the artist gained from it. */
  gotIt?(playerId: PlayerId, points: number, artistGain: number): void;
  /** A close guess: tell this guesser, and nobody else. */
  close?(playerId: PlayerId): void;
  /** A wrong guess went into the feed (a near one does not). */
  wrong?(playerId: PlayerId, text: string): void;
  /** The artist's turn was skipped: they were away while picking. */
  skipped?(playerId: PlayerId): void;
}

/** A match as plain JSON, for the checkpoint. */
export interface MatchSave {
  order: PlayerId[];
  turn: number;
  /** Turns played so far (skipped ones not counted), the current one included. */
  played: number;
  points: Record<PlayerId, number>;
  /** Points earned as the artist, and the quickest right guess in ms: for the awards. */
  drawn: Record<PlayerId, number>;
  fastest: Record<PlayerId, number>;
  phase: 'pick' | 'draw' | 'reveal';
  /** Game time left in the phase. */
  leftMs: number;
  choices: string[];
  /** '' while picking. */
  word: string;
  reveal: number[];
  shown: number;
  /** This turn's right guesses: points by player. */
  guessed: Record<PlayerId, number>;
  artistGain: number;
  endReason: EndReason | null;
}

export interface MatchOptions {
  /** Everyone taking part, in seat order. */
  players: readonly PlayerId[];
  drawMs: number;
  /** Times each player draws. */
  passes: number;
  random: Random;
  words: WordSource;
  judge: Judge;
  events?: MatchEvents;
  resume?: MatchSave;
}

/**
 * What one phone may know, in plain terms: the host turns it into a screen.
 * Only the artist's views carry words.
 */
export type PhoneView =
  | { kind: 'pick'; words: string[] }
  | { kind: 'draw'; word: string }
  | { kind: 'watch'; artist: PlayerId }
  | { kind: 'guess'; shown: number[]; close: boolean }
  | { kind: 'got'; points: number }
  | { kind: 'result'; role: 'artist' | 'got' | 'missed'; points: number }
  | { kind: 'none' };

export class Match {
  readonly drawMs: number;
  readonly order: PlayerId[];
  readonly points = new Map<PlayerId, number>();
  readonly drawn = new Map<PlayerId, number>();
  readonly fastest = new Map<PlayerId, number>();

  phase: Phase = 'idle';
  /** Index into `order` of the turn being played. */
  turn = -1;
  played = 0;
  /** Game time the phase began and when its clock runs out. */
  phaseStart = 0;
  phaseEnds = 0;
  choices: string[] = [];
  /** This turn's right guesses: points by player, in the order they came. */
  readonly guessed = new Map<PlayerId, number>();
  artistGain = 0;
  endReason: EndReason | null = null;
  /** The newest last, at most FEED_SIZE. */
  feed: FeedEntry[] = [];

  private readonly players: PlayerId[];
  private readonly random: Random;
  private readonly words: WordSource;
  private readonly judge: Judge;
  private readonly events: MatchEvents;
  private readonly resume: MatchSave | undefined;
  /** Disconnected players, since when (game time). */
  private readonly away = new Map<PlayerId, number>();
  private readonly closeUntil = new Map<PlayerId, number>();
  private secret = '';
  private reveal: number[] = [];
  private shown = 0;
  private hintAt: number[] = [];

  constructor(options: MatchOptions) {
    this.players = [...options.players];
    this.drawMs = options.drawMs;
    this.random = options.random;
    this.words = options.words;
    this.judge = options.judge;
    this.events = options.events ?? {};
    this.resume = options.resume;
    const saved = options.resume;
    this.order = saved ? [...saved.order] : turnOrder(this.players, options.passes, this.random);
    for (const id of this.players) {
      this.points.set(id, saved?.points[id] ?? 0);
      this.drawn.set(id, saved?.drawn[id] ?? 0);
      const fast = saved?.fastest[id];
      if (fast !== undefined) this.fastest.set(id, fast);
    }
  }

  // --- Reading ----------------------------------------------------------------

  /** Whoever draws this turn (null before the first and after the last). */
  get artist(): PlayerId | null {
    return this.phase === 'pick' || this.phase === 'draw' || this.phase === 'reveal' ? (this.order[this.turn] ?? null) : null;
  }

  /** Everyone still in but the artist. */
  guessers(): PlayerId[] {
    const artist = this.artist;
    return this.players.filter((id) => id !== artist);
  }

  /** The word, for the host and the artist's phone only. '' while picking. */
  word(): string {
    return this.secret;
  }

  /** The word as the TV may show it: only once the turn is over. */
  tvWord(): string | null {
    return this.phase === 'reveal' && this.secret ? this.secret : null;
  }

  /** Positions of the letters given away so far. */
  shownPositions(): number[] {
    return this.reveal.slice(0, this.shown);
  }

  /** Letters in the word (hint slots that start hidden). */
  letterCount(): number {
    return this.reveal.length;
  }

  hasGuessed(id: PlayerId): boolean {
    return this.guessed.has(id);
  }

  isPlaying(id: PlayerId): boolean {
    return this.players.includes(id);
  }

  /** Everyone still in, in seat order. */
  everyone(): PlayerId[] {
    return [...this.players];
  }

  /** Game time left on the phase's clock. */
  leftMs(now: number): number {
    return Math.max(0, this.phaseEnds - now);
  }

  /** The turn's number from 1, and how many turns the game will have. */
  turnOf(): { number: number; total: number } {
    const ahead = this.order.slice(this.turn + 1).filter((id) => this.players.includes(id)).length;
    return { number: this.played, total: this.played + ahead };
  }

  /** "Close!" is still showing on this guesser's phone. */
  closeNote(id: PlayerId, now: number): boolean {
    return (this.closeUntil.get(id) ?? -Infinity) > now;
  }

  /** What this player's phone may know right now. */
  view(id: PlayerId, now: number): PhoneView {
    if (!this.players.includes(id)) return { kind: 'none' };
    const artist = this.artist;
    switch (this.phase) {
      case 'pick':
        return id === artist ? { kind: 'pick', words: [...this.choices] } : { kind: 'watch', artist: artist! };
      case 'draw':
        if (id === artist) return { kind: 'draw', word: this.secret };
        if (this.guessed.has(id)) return { kind: 'got', points: this.guessed.get(id)! };
        return { kind: 'guess', shown: this.shownPositions(), close: this.closeNote(id, now) };
      case 'reveal':
        if (id === artist) return { kind: 'result', role: 'artist', points: this.artistGain };
        if (this.guessed.has(id)) return { kind: 'result', role: 'got', points: this.guessed.get(id)! };
        return { kind: 'result', role: 'missed', points: 0 };
      default:
        return { kind: 'none' };
    }
  }

  /** Points by player, for the end. */
  standings(): Map<PlayerId, number> {
    return new Map(this.players.map((id) => [id, this.points.get(id) ?? 0]));
  }

  // --- Driving ----------------------------------------------------------------

  /** GO: the first turn, or the saved one after a host refresh. */
  begin(now: number): void {
    const saved = this.resume;
    if (!saved || saved.turn < 0 || saved.turn >= this.order.length) {
      this.startTurn(0, now);
      return;
    }
    this.turn = saved.turn;
    this.played = saved.played;
    this.choices = [...saved.choices];
    this.secret = saved.word;
    this.reveal = [...saved.reveal];
    this.shown = saved.shown;
    this.artistGain = saved.artistGain;
    this.endReason = saved.endReason;
    for (const [id, points] of Object.entries(saved.guessed)) if (this.players.includes(id)) this.guessed.set(id, points);
    const artist = this.order[this.turn];
    if (!artist || !this.players.includes(artist) || (saved.phase !== 'pick' && !saved.word)) {
      // Their turn cannot go on (they left while the host was away): on to the next.
      if (saved.phase !== 'reveal') this.played -= 1;
      this.startTurn(this.turn + 1, now);
      return;
    }
    // Each phase carries on with the time it had left, not a fresh clock.
    if (saved.phase === 'pick') {
      // The same three words, with at least a moment to choose.
      this.enter('pick', now, Math.max(saved.leftMs, PICK_RESUME_MIN_MS), true);
    } else if (saved.phase === 'draw') {
      this.phaseStart = now - (this.drawMs - saved.leftMs);
      this.hintAt = hintTimes(this.reveal.length, this.drawMs).map((t) => this.phaseStart + t);
      this.enter('draw', now, saved.leftMs, true, this.phaseStart);
    } else {
      this.enter('reveal', now, saved.leftMs, true);
    }
  }

  /** Moves the clock on: picks that ran out, hints, the end of a drawing, the next turn. */
  tick(now: number): void {
    const artist = this.artist;
    const awayFor = artist === null ? 0 : now - (this.away.get(artist) ?? now);
    switch (this.phase) {
      case 'pick':
        if (awayFor >= ARTIST_AWAY_MS) this.skip(now);
        else if (now >= this.phaseEnds) {
          if (this.away.has(artist!)) this.skip(now);
          else this.startDraw(this.random.pick(this.choices), now);
        }
        return;
      case 'draw':
        while (this.shown < this.hintAt.length && now >= this.hintAt[this.shown]!) {
          this.shown += 1;
          this.events.hint?.(this.shown);
        }
        if (awayFor >= ARTIST_AWAY_MS) this.endTurn('artist-away', now);
        else if (now >= this.phaseEnds + GRACE_MS) this.endTurn('time', now);
        return;
      case 'reveal':
        if (now >= this.phaseEnds) this.startTurn(this.turn + 1, now);
        return;
      default:
        return;
    }
  }

  /** The artist picked a word. False when it is not theirs to pick, or not one of the three. */
  choose(id: PlayerId, word: string, now: number): boolean {
    if (this.phase !== 'pick' || id !== this.artist || !this.choices.includes(word)) return false;
    this.startDraw(word, now);
    return true;
  }

  /**
   * A guess from a phone (already tidied by the host). Null when it does not
   * count at all: not drawing, from the artist, from someone who has it already,
   * or empty.
   */
  guess(id: PlayerId, text: string, now: number): Verdict | null {
    if (this.phase !== 'draw' || id === this.artist || !this.players.includes(id) || this.guessed.has(id)) return null;
    const verdict = judgeGuess(text, this.secret, this.judge);
    if (verdict === null) return null;
    if (verdict === 'correct') {
      const elapsed = now - this.phaseStart;
      const points = guessPoints(elapsed, this.drawMs);
      this.guessed.set(id, points);
      this.add(this.points, id, points);
      if (!this.fastest.has(id) || elapsed < this.fastest.get(id)!) this.fastest.set(id, Math.max(0, Math.round(elapsed)));
      const gain = this.raiseShare();
      this.closeUntil.delete(id);
      this.pushFeed({ kind: 'got', playerId: id, at: now });
      this.events.gotIt?.(id, points, gain);
      if (this.everyoneHasIt()) this.endTurn('all', now);
    } else if (verdict === 'close') {
      this.closeUntil.set(id, now + CLOSE_NOTE_MS);
      this.events.close?.(id);
    } else if (verdict === 'wrong') {
      // The same wrong guess twice in a row from one player shows once.
      const last = this.feed.findLast((e) => e.playerId === id);
      if (last?.kind === 'wrong' && this.judge.normalize(last.text) === this.judge.normalize(text)) return verdict;
      this.pushFeed({ kind: 'wrong', playerId: id, text, at: now });
      this.events.wrong?.(id, text);
    }
    return verdict;
  }

  /** A player left for good: out of the turns, and the turn ends if it was theirs. */
  leave(id: PlayerId, now: number): void {
    if (!this.players.includes(id)) return;
    const wasArtist = id === this.artist;
    this.players.splice(this.players.indexOf(id), 1);
    this.away.delete(id);
    this.closeUntil.delete(id);
    this.points.delete(id);
    this.drawn.delete(id);
    this.fastest.delete(id);
    this.feed = this.feed.filter((e) => e.playerId !== id);
    if (this.phase === 'pick' && wasArtist) this.skip(now, false);
    else if (this.phase === 'draw') {
      if (wasArtist) this.endTurn('artist-left', now);
      else {
        // The artist's share is of the guessers still here: one fewer to get it.
        this.raiseShare();
        if (this.everyoneHasIt()) this.endTurn('all', now);
      }
    }
  }

  /** A phone dropped or came back. */
  setConnected(id: PlayerId, connected: boolean, now: number): void {
    if (connected) this.away.delete(id);
    else if (!this.away.has(id)) this.away.set(id, now);
  }

  /** The match as plain JSON, for the checkpoint. Null before GO and after the end. */
  save(now: number): MatchSave | null {
    if (this.phase !== 'pick' && this.phase !== 'draw' && this.phase !== 'reveal') return null;
    const record = (map: Map<PlayerId, number>): Record<PlayerId, number> => Object.fromEntries(map);
    return {
      order: [...this.order],
      turn: this.turn,
      played: this.played,
      points: record(this.points),
      drawn: record(this.drawn),
      fastest: record(this.fastest),
      phase: this.phase,
      leftMs: Math.round(this.leftMs(now)),
      choices: [...this.choices],
      word: this.secret,
      reveal: [...this.reveal],
      shown: this.shown,
      guessed: record(this.guessed),
      artistGain: this.artistGain,
      endReason: this.endReason,
    };
  }

  // --- Inside -----------------------------------------------------------------

  private everyoneHasIt(): boolean {
    return this.guessers().every((id) => this.guessed.has(id));
  }

  /**
   * The artist's share for this turn, counting only guessers still in the
   * game, both who got it and who could. It never goes down. Returns the gain.
   */
  private raiseShare(): number {
    const artist = this.artist;
    if (!artist) return 0;
    const guessers = this.guessers();
    const got = guessers.filter((id) => this.guessed.has(id)).length;
    const share = Math.max(this.artistGain, artistPoints(got, guessers.length));
    const gain = share - this.artistGain;
    this.artistGain = share;
    this.add(this.points, artist, gain);
    this.add(this.drawn, artist, gain);
    return gain;
  }

  private add(map: Map<PlayerId, number>, id: PlayerId, points: number): void {
    if (points !== 0 && this.players.includes(id)) map.set(id, (map.get(id) ?? 0) + points);
  }

  private pushFeed(entry: FeedEntry): void {
    this.feed.push(entry);
    if (this.feed.length > FEED_SIZE) this.feed.splice(0, this.feed.length - FEED_SIZE);
  }

  private enter(phase: Phase, now: number, durationMs: number, resumed = false, start = now): void {
    this.phase = phase;
    this.phaseStart = start;
    this.phaseEnds = now + durationMs;
    this.events.phase?.(phase, resumed);
  }

  private startTurn(from: number, now: number): void {
    let turn = from;
    while (turn < this.order.length && !this.players.includes(this.order[turn]!)) turn += 1;
    this.guessed.clear();
    this.closeUntil.clear();
    this.feed = [];
    this.secret = '';
    this.reveal = [];
    this.shown = 0;
    this.hintAt = [];
    this.artistGain = 0;
    this.endReason = null;
    this.choices = [];
    this.turn = turn;
    if (turn >= this.order.length || this.players.length < 2) {
      this.enter('over', now, 0);
      return;
    }
    this.played += 1;
    this.choices = this.words.deal();
    this.enter('pick', now, PICK_MS);
  }

  private startDraw(word: string, now: number): void {
    this.secret = word;
    this.reveal = this.words.revealOrder(word);
    this.shown = 0;
    this.hintAt = hintTimes(this.reveal.length, this.drawMs).map((t) => now + t);
    this.enter('draw', now, this.drawMs);
  }

  private skip(now: number, announce = true): void {
    const artist = this.artist;
    if (announce && artist) this.events.skipped?.(artist);
    this.played -= 1;
    this.startTurn(this.turn + 1, now);
  }

  private endTurn(reason: EndReason, now: number): void {
    if (this.phase !== 'draw') return;
    this.endReason = reason;
    this.closeUntil.clear();
    this.enter('reveal', now, REVEAL_MS);
  }
}

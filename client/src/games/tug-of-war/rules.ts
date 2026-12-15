// Tug of War's rules (PLAN 6.12): rhythm judging, fatigue, the two teams and
// the rope. No platform calls here: the host feeds in taps with their game-clock
// time and steps the rope, so every rule can be tested directly.
//
// How a pull is judged. Each player is judged only on the gaps between their
// own taps, compared with the beat's period, never on when a tap lands against
// the beat. A phone that always arrives 150 ms late has the same gaps as one
// that arrives on time, so lag does not matter; only a lag that changes from
// tap to tap (network jitter) does, and the judging forgives a little of that.
//
//   pace     how close the average of the last few gaps is to the period
//   steady   how even those gaps are
//   quality  pace × steady: 1 on the beat, falling off both ways
//
// Each tap adds quality × (its gap in beats) to the player's pull, which then
// fades. So the pull a player keeps up is simply their quality: tapping twice
// as fast does not pull twice as hard, it pulls with the quality of a double
// tempo, which is poor. Gaps much shorter than the beat also tire a player out
// (stamina), and everything they pull is scaled by what stamina they have left.

// ---------------------------------------------------------------------------
// Tuning. Milliseconds unless the name says otherwise.
// ---------------------------------------------------------------------------

/** The beat's period in each round: 100, 110 and 120 beats a minute. Later rounds keep the last. */
export const TEMPO_MS = [600, 545, 500] as const;
/** Round wins that take the match: best of three. */
export const WINS_NEEDED = 2;
/** A backstop for drawn rounds: no match goes past this many. */
export const MAX_ROUNDS = 5;
/** After this the team ahead takes the round. */
export const ROUND_MS = 45_000;

/** Gaps judged together, so one late packet does not spoil a tap. */
export const JUDGE_WINDOW = 4;
/** A gap longer than this many beats starts a fresh run of taps. */
export const CHAIN_BREAK = 2.2;
/** Pace: the average gap within this log-ratio of the period counts as on the beat (about ±10%). */
export const PACE_FREE = 0.1;
/** Pace: how fast it falls off beyond that, in log-ratio. Half pace at about ±37% of the period. */
export const PACE_WIDTH = 0.3;
/** Steadiness: gaps that wander this much (mean deviation, as a share of the period) cost nothing. */
export const STEADY_FREE = 0.06;
/** Steadiness: how fast it falls off beyond that. */
export const STEADY_WIDTH = 0.15;
/** Every tap of a run pulls at least this much. */
export const MIN_QUALITY = 0.08;
/** The first tap of a run, which has no gap to judge. */
export const START_QUALITY = 0.3;
/** At or above this a tap is "on the beat". */
export const GOOD_QUALITY = 0.75;

/** A gap shorter than this share of the period tires the player. */
export const FAST_RATIO = 0.7;
/** Stamina lost by a gap of zero; less for gaps nearer FAST_RATIO. */
export const DRAIN = 0.16;
/** Stamina regained each second. */
export const RECOVER_PER_S = 0.22;
export const MIN_STAMINA = 0.2;
/** Below this a player is tired, and shown so. */
export const TIRED_BELOW = 0.6;

/** How long a pull lasts after the tap that made it (time constant, seconds). */
export const FORCE_TAU_S = 0.45;
/**
 * The smaller team's pull per player is multiplied by (bigger ÷ smaller) to this
 * power. At 1 the numbers cancel out: equal players on uneven teams are an even
 * contest (tests/games/tug-of-war-fair.test.ts). 0.8 left the bigger team winning
 * 86–99% of matches, since the round goes to whoever is ahead at the bell.
 */
export const BOOST_EXPONENT = 1;
/** How far the rope moves each second, in line distances, when one side pulls perfectly and the other not at all. */
export const ROPE_SPEED = 0.2;
/**
 * The rope's pull is divided by (players on the bigger team) to this power. At 1
 * a full team moves it as fast as a lone player does; but a close contest between
 * big teams then barely moves it, and is settled on the clock by a small lead.
 * Lower (0.5) makes big teams' leads move the rope more: the knob to try at 10–12.
 */
export const CROWD_POWER = 1;
/** How quickly the rope's speed follows the pull (per second). */
export const ROPE_RESPONSE = 4;

export type Team = 1 | 2;
export const TEAMS: readonly Team[] = [1, 2];

/** The beat's period in a round (from 1). */
export function tempoFor(round: number): number {
  return TEMPO_MS[Math.min(TEMPO_MS.length, Math.max(1, round)) - 1]!;
}

// ---------------------------------------------------------------------------
// Judging
// ---------------------------------------------------------------------------

/**
 *   start   the first tap of a run: nothing to judge yet
 *   beat    on the beat
 *   fast    too fast: the gaps are too short
 *   slow    too slow
 *   uneven  the average is fine, the gaps are not
 */
export type Feel = 'start' | 'beat' | 'fast' | 'slow' | 'uneven';

export interface Judgement {
  /** 0..1: what this tap pulls with, before stamina. */
  quality: number;
  pace: number;
  steady: number;
  /** Average gap ÷ period: 1 is on the beat, 0.5 double time. 0 for a first tap. */
  ratio: number;
  feel: Feel;
}

/** 1 up to `free`, then a bell curve of the given width. */
function bell(x: number, free: number, width: number): number {
  const over = Math.max(0, x - free) / width;
  return Math.exp(-over * over);
}

/** Judges a run of gaps (newest last) against the beat's period. */
export function judge(gaps: readonly number[], periodMs: number): Judgement {
  const recent = gaps.slice(-JUDGE_WINDOW);
  if (recent.length === 0) return { quality: START_QUALITY, pace: 0, steady: 0, ratio: 0, feel: 'start' };
  const mean = recent.reduce((sum, g) => sum + g, 0) / recent.length;
  const ratio = mean / periodMs;
  const pace = bell(Math.abs(Math.log(Math.max(ratio, 1e-3))), PACE_FREE, PACE_WIDTH);
  const spread = recent.reduce((sum, g) => sum + Math.abs(g - mean), 0) / recent.length / periodMs;
  const steady = bell(spread, STEADY_FREE, STEADY_WIDTH);
  const quality = Math.max(MIN_QUALITY, pace * steady);
  let feel: Feel = 'beat';
  if (quality < GOOD_QUALITY) feel = pace <= steady ? (ratio < 1 ? 'fast' : 'slow') : 'uneven';
  return { quality, pace, steady, ratio, feel };
}

// ---------------------------------------------------------------------------
// One player on the rope
// ---------------------------------------------------------------------------

export class Puller {
  readonly id: string;
  team: Team;
  /** False while the phone is away: no pull, and the run of taps starts over. */
  active = true;
  /** Game time of the last tap, or null at the start of a run. */
  lastTapAt: number | null = null;
  /** The gaps of the current run, newest last, at most JUDGE_WINDOW. */
  gaps: number[] = [];
  /** The pull being applied now: 1 is a steady perfect pull. */
  force = 0;
  stamina = 1;
  /** How the last tap was judged. */
  last: Judgement | null = null;
  /** Taps in a row judged on the beat. */
  streak = 0;
  // For the awards, over the whole match.
  taps = 0;
  judged = 0;
  qualitySum = 0;

  constructor(id: string, team: Team) {
    this.id = id;
    this.team = team;
  }

  /** A tap at game time `at` while the beat's period is `periodMs`. */
  tap(at: number, periodMs: number): Judgement {
    const gap = this.lastTapAt === null ? Number.POSITIVE_INFINITY : Math.max(0, at - this.lastTapAt);
    this.lastTapAt = at;
    this.taps += 1;
    let beats: number;
    let j: Judgement;
    if (gap > CHAIN_BREAK * periodMs) {
      this.gaps = [];
      j = judge(this.gaps, periodMs);
      beats = 1;
    } else {
      this.gaps.push(gap);
      if (this.gaps.length > JUDGE_WINDOW) this.gaps.shift();
      j = judge(this.gaps, periodMs);
      const ratio = gap / periodMs;
      if (ratio < FAST_RATIO) this.stamina = Math.max(MIN_STAMINA, this.stamina - (DRAIN * (FAST_RATIO - ratio)) / FAST_RATIO);
      beats = ratio;
      this.judged += 1;
      this.qualitySum += j.quality;
    }
    this.last = j;
    this.streak = j.feel === 'beat' ? this.streak + 1 : 0;
    if (this.active) this.force += (j.quality * this.stamina * beats * (periodMs / 1000)) / FORCE_TAU_S;
    return j;
  }

  /** Moves time on by `dt` seconds: the pull fades and stamina comes back. */
  step(dt: number): void {
    this.force *= Math.exp(-dt / FORCE_TAU_S);
    this.stamina = Math.min(1, this.stamina + RECOVER_PER_S * dt);
  }

  /** Starts the run of taps over: after a pause, a drop, or between rounds. */
  breakRun(): void {
    this.lastTapAt = null;
    this.gaps = [];
    this.streak = 0;
  }

  /** Fresh for a new round. Match stats are kept. */
  resetRound(): void {
    this.breakRun();
    this.force = 0;
    this.stamina = 1;
    this.last = null;
  }

  get tired(): boolean {
    return this.stamina < TIRED_BELOW;
  }

  /** Average quality of the judged taps, 0 if none. */
  get rhythm(): number {
    return this.judged > 0 ? this.qualitySum / this.judged : 0;
  }

  /**
   * What to tell the player right now: their last tap's feel, `tired`, or
   * `idle` when they have not tapped for a while (or are away).
   */
  mood(now: number, periodMs: number): Feel | 'tired' | 'idle' {
    if (!this.active) return 'idle';
    if (this.tired) return 'tired';
    if (this.lastTapAt === null || now - this.lastTapAt > CHAIN_BREAK * periodMs || !this.last) return 'idle';
    return this.last.feel === 'start' ? 'idle' : this.last.feel;
  }
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

/** Anything with a shuffle: `ctx.random` or `createRandom(seed)`. */
export interface Shuffler {
  shuffle<T>(items: readonly T[]): T[];
}

/** Splits players into two teams whose sizes differ by at most one, at random. */
export function balanceTeams(ids: readonly string[], random: Shuffler): Map<string, Team> {
  const shuffled = random.shuffle(ids);
  // Which side gets the odd player out is random too.
  const first: Team = random.shuffle([1, 2] as const)[0]!;
  const teams = new Map<string, Team>();
  shuffled.forEach((id, i) => teams.set(id, i % 2 === 0 ? first : first === 1 ? 2 : 1));
  return teams;
}

export function teamSizes(teams: ReadonlyMap<string, Team>): Record<Team, number> {
  const sizes = { 1: 0, 2: 0 };
  for (const team of teams.values()) sizes[team] += 1;
  return sizes;
}

/**
 * After someone leaves: while one team has two or more players more than the
 * other, moves one across. `order` says who moves first (the last one in it on
 * the bigger team). Returns who moved, in order.
 */
export function rebalance(teams: Map<string, Team>, order: readonly string[]): string[] {
  const moved: string[] = [];
  for (;;) {
    const sizes = teamSizes(teams);
    if (Math.abs(sizes[1] - sizes[2]) <= 1) return moved;
    const big: Team = sizes[1] > sizes[2] ? 1 : 2;
    const who = [...order].reverse().find((id) => teams.get(id) === big);
    if (who === undefined) return moved;
    teams.set(who, big === 1 ? 2 : 1);
    moved.push(who);
  }
}

/**
 * How much harder each player on a team pulls: 1 for equal teams, more for
 * the smaller team, so 2 against 1 or 6 against 5 is an even contest.
 */
export function teamBoost(mine: number, theirs: number): number {
  if (mine <= 0 || theirs <= mine) return 1;
  return (theirs / mine) ** BOOST_EXPONENT;
}

// ---------------------------------------------------------------------------
// The rope
// ---------------------------------------------------------------------------

/**
 * The rope and everyone on it. The marker starts at 0; team 1 pulls it towards
 * -1 (its line, on the left) and team 2 towards +1. Crossing a line wins the
 * round for the team that pulled it there.
 */
export class Rope {
  readonly pullers = new Map<string, Puller>();
  marker = 0;
  /** Line distances per second; positive is towards team 2. */
  velocity = 0;
  periodMs: number;

  constructor(periodMs: number) {
    this.periodMs = periodMs;
  }

  add(id: string, team: Team): Puller {
    const puller = new Puller(id, team);
    this.pullers.set(id, puller);
    return puller;
  }

  remove(id: string): void {
    this.pullers.delete(id);
  }

  /** A tap from a player at game time `at`, or null if they are not on the rope. */
  tap(id: string, at: number): Judgement | null {
    const puller = this.pullers.get(id);
    if (!puller || !puller.active) return null;
    return puller.tap(at, this.periodMs);
  }

  setActive(id: string, active: boolean): void {
    const puller = this.pullers.get(id);
    if (!puller) return;
    puller.active = active;
    puller.breakRun();
    if (!active) puller.force = 0;
  }

  /** Back to the middle for a new round at a new tempo. */
  resetRound(periodMs: number): void {
    this.periodMs = periodMs;
    this.marker = 0;
    this.velocity = 0;
    for (const p of this.pullers.values()) p.resetRound();
  }

  breakRuns(): void {
    for (const p of this.pullers.values()) p.breakRun();
  }

  /**
   * Players on each team: everyone in the game, asleep or not. A phone that
   * drops still counts, so locking a phone only ever costs its team.
   */
  sizes(): Record<Team, number> {
    const sizes = { 1: 0, 2: 0 };
    for (const p of this.pullers.values()) sizes[p.team] += 1;
    return sizes;
  }

  /** Each team's pull: its awake players' pulls added up, with the smaller team's boost. */
  forces(): Record<Team, number> {
    const sizes = this.sizes();
    const sums = { 1: 0, 2: 0 };
    for (const p of this.pullers.values()) if (p.active) sums[p.team] += p.force;
    return { 1: sums[1] * teamBoost(sizes[1], sizes[2]), 2: sums[2] * teamBoost(sizes[2], sizes[1]) };
  }

  /**
   * Moves time on by `dt` seconds. Returns the team whose line the marker has
   * crossed, or null while the round goes on.
   */
  step(dt: number): Team | null {
    for (const p of this.pullers.values()) p.step(dt);
    const sizes = this.sizes();
    const forces = this.forces();
    // In units of one player's perfect pull per player, so a 6-a-side rope moves like a 1-a-side one.
    const width = Math.max(1, sizes[1], sizes[2]) ** CROWD_POWER;
    const target = (ROPE_SPEED * (forces[2] - forces[1])) / width;
    this.velocity += (target - this.velocity) * (1 - Math.exp(-ROPE_RESPONSE * dt));
    this.marker += this.velocity * dt;
    if (this.marker <= -1) return 1;
    if (this.marker >= 1) return 2;
    return null;
  }

  /** The team the marker is on the side of, or 0 dead centre. */
  leader(): Team | 0 {
    return this.marker < 0 ? 1 : this.marker > 0 ? 2 : 0;
  }
}

// ---------------------------------------------------------------------------
// The match
// ---------------------------------------------------------------------------

export type Wins = Record<Team, number>;

/** Best of three, with a backstop for drawn rounds. */
export function matchOver(wins: Wins, roundsPlayed: number): boolean {
  return wins[1] >= WINS_NEEDED || wins[2] >= WINS_NEEDED || roundsPlayed >= MAX_ROUNDS;
}

/** The team with more round wins, or 0 when level. */
export function matchWinner(wins: Wins): Team | 0 {
  return wins[1] > wins[2] ? 1 : wins[2] > wins[1] ? 2 : 0;
}

/** The winning team shares first place and the other team second; level, everyone shares first. */
export function placements(teams: ReadonlyMap<string, Team>, wins: Wins, order: readonly string[]): string[][] {
  const winner = matchWinner(wins);
  const ids = order.filter((id) => teams.has(id));
  if (winner === 0) return ids.length > 0 ? [ids] : [];
  const top = ids.filter((id) => teams.get(id) === winner);
  const rest = ids.filter((id) => teams.get(id) !== winner);
  return [top, rest].filter((group) => group.length > 0);
}

/** Judged taps a player needs before their rhythm can win an award. */
export const RHYTHM_AWARD_MIN = 12;

export interface PullStats {
  id: string;
  taps: number;
  judged: number;
  qualitySum: number;
}

/** "Best rhythm" (average quality, as a percentage) and "Most pulls", each only if earned. */
export function awards(stats: readonly PullStats[]): { playerId: string; title: string; value: string }[] {
  const result: { playerId: string; title: string; value: string }[] = [];
  let rhythm: PullStats | null = null;
  for (const s of stats) {
    if (s.judged < RHYTHM_AWARD_MIN) continue;
    if (!rhythm || s.qualitySum / s.judged > rhythm.qualitySum / rhythm.judged) rhythm = s;
  }
  if (rhythm && rhythm.qualitySum > 0) {
    result.push({ playerId: rhythm.id, title: 'Best rhythm', value: `${Math.round((100 * rhythm.qualitySum) / rhythm.judged)}%` });
  }
  let pulls: PullStats | null = null;
  for (const s of stats) if (!pulls || s.taps > pulls.taps) pulls = s;
  if (pulls && pulls.taps > 0) result.push({ playerId: pulls.id, title: 'Most pulls', value: String(pulls.taps) });
  return result;
}

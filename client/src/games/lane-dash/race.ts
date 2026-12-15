// Lane Dash's race: runners, lane hops, barging, boosts, crates, mud, the roller
// and the finish line. No platform calls here: the host feeds it stick readings,
// Boost presses and the game clock, and hears what happened through
// `RaceEvents`. That keeps the rules testable on their own.
//
// Positions run along the track in stage pixels, towards the finish. Lanes are
// 0 (the far one, at the top of the TV) to 2 (the near one).

import { clamp } from '../../sdk/helpers.ts';
import { GRID_X, LANES } from './track.ts';
import type { Track } from './track.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const RUN_SPEED = 480;
/**
 * A body length. Two runners in one lane never come closer than this, and a
 * rival within it in the lane you move into is alongside you: moving in barges them.
 */
export const BODY = 112;
/** Half a runner's length, for crates, boosts and the roller. */
export const HALF = 30;
export const HOP_MS = 140;
/** The stick past this, up or down, is a flick; it must come back under REARM before the next. */
export const FLICK = 0.55;
export const REARM = 0.3;
/** Held past FLICK, the stick moves another lane this often. */
export const REPEAT_MS = 320;
/** Pulled back past this (and more back than up or down), the runner eases off. */
export const EASE_STICK = 0.55;
export const EASE = 0.7;
export const DRAFT_RANGE = 300;
export const DRAFT = 1.1;
/**
 * Catch-up: a runner behind the leader runs a little faster, up to this much
 * more at a leash's length back, so a crash costs ground without ending the heat.
 */
export const CATCH_UP = 0.2;
export const MAX_BOOSTS = 3;
export const START_BOOSTS = 1;
export const BOOST_MS = 1000;
export const BOOST = 1.4;
/** Slow-downs after a knock: how long, and the speed meanwhile. */
export const BARGED = { ms: 400, speed: 0.7 } as const;
export const PINNED = { ms: 500, speed: 0.6 } as const;
export const CLASH = { ms: 300, speed: 0.7 } as const;
/** A barge that lands costs the barger a little too: this much speed for a moment. */
export const BARGE_COST = { ms: 250, speed: 0.9 } as const;
/** A barged runner can't be barged again for this long. */
export const IMMUNE_MS = 1000;
export const TUMBLE_MS = 700;
export const TUMBLE = 0.2;
/** After a tumble, crates pass through for this long. */
export const CRATE_SAFE_MS = 600;
export const MUD = 0.5;
/** A crash this soon after a barge is the barger's knock-in. */
export const KNOCK_IN_MS = 1500;
/** Grid rows, one behind the other. */
export const GRID_ROW = 120;
export const ROLLER_START_GAP = 450;
/** The roller's own pace as a share of running speed, at the start and at the finish. */
export const ROLLER_PACE: readonly [number, number] = [0.8, 0.94];
/**
 * How far the roller may fall behind the leader before the leader drags it on:
 * this long with up to LEASH_RUNNERS[0] runners, growing to the second with
 * LEASH_RUNNERS[1] or more, as a bigger field spreads out further.
 */
export const LEASH: readonly [number, number] = [1050, 1450];
export const LEASH_RUNNERS: readonly [number, number] = [4, 12];
/**
 * A leader drags the roller no faster than a runner's own pace, so a boost pulls
 * clear of it for a while; but never further ahead than this, so the leader
 * stays on the TV.
 */
export const MAX_GAP = 1620;
export const PICKUP_REACH = 50;

/** Where the roller's front edge sits on the TV, and where the finish line stops. */
export const ROLLER_SCREEN_X = 140;
export const FINISH_SCREEN_X = 1500;

export type RunnerState = 'running' | 'finished' | 'caught';

export interface Runner {
  id: string;
  lane: number;
  x: number;
  /** Where it was before the last step, for smooth drawing. */
  prevX: number;
  speed: number;
  state: RunnerState;
  /** When it finished or was caught. */
  doneAt: number;
  /** Place in the heat, once finished or caught. */
  place: number;
  // Lane hops
  fromLane: number;
  hopAt: number;
  /** A move that failed: when, and which way it leaned before springing back. */
  bounceAt: number;
  bounceDir: number;
  /** A lane move waiting for the current hop to land: -1 up, 1 down. */
  pending: number;
  armed: boolean;
  repeatAt: number;
  easing: boolean;
  // Boosts and knocks
  boosts: number;
  boostUntil: number;
  tumbleUntil: number;
  crateSafeUntil: number;
  stumbleUntil: number;
  stumbleSpeed: number;
  /** Slowed a little after landing a barge. */
  recoilUntil: number;
  immuneUntil: number;
  bargedBy: string | null;
  bargedAt: number;
  /** Passing straight through this runner after a boost knock that had nowhere to send them. */
  passing: string | null;
  drafting: boolean;
  inMud: boolean;
  // This heat's numbers
  barges: number;
  knockIns: number;
  grabs: number;
  crashes: number;
}

export type BurstKind = 'barge' | 'pin' | 'clash' | 'crash' | 'grab' | 'boost';

/** A short-lived effect for the renderer, at a point on the track. */
export interface Burst {
  kind: BurstKind;
  x: number;
  /** A lane, or between two (1.5 is the line between lanes 1 and 2). */
  lane: number;
  at: number;
}

export interface RaceEvents {
  /** A runner moved lane by itself (not knocked). */
  hop?(r: Runner): void;
  barge?(by: Runner, victim: Runner, how: 'side' | 'ram'): void;
  pinned?(victim: Runner, by: Runner): void;
  clash?(a: Runner, b: Runner): void;
  crash?(r: Runner, knockedBy: Runner | null): void;
  grab?(r: Runner): void;
  boost?(r: Runner): void;
  /** Runners across the line in one step: they share a place. */
  finish?(runners: Runner[]): void;
  /** Runners the roller took in one step, or everyone left when time ran out. */
  caught?(runners: Runner[]): void;
}

/** Where each runner starts: lanes filled across, rows behind; a short last row sits in the middle. */
export function gridSpots(n: number): { lane: number; x: number }[] {
  const spots: { lane: number; x: number }[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / LANES);
    const inRow = Math.min(LANES, n - row * LANES);
    const col = i % LANES;
    const lane = inRow === 3 ? col : inRow === 2 ? (col === 0 ? 0 : 2) : 1;
    spots.push({ lane, x: GRID_X - row * GRID_ROW });
  }
  return spots;
}

/** The leash for a field of this many runners. */
export function leashFor(runners: number): number {
  const k = clamp((runners - LEASH_RUNNERS[0]) / (LEASH_RUNNERS[1] - LEASH_RUNNERS[0]), 0, 1);
  return Math.round(LEASH[0] + (LEASH[1] - LEASH[0]) * k);
}

/** The left edge of the TV picture, in track pixels: the roller near the left, until the finish line stops it. */
export function cameraX(rollerX: number, finishX: number): number {
  return Math.min(rollerX - ROLLER_SCREEN_X, finishX - FINISH_SCREEN_X);
}

function newRunner(id: string, lane: number, x: number): Runner {
  return {
    id,
    lane,
    x,
    prevX: x,
    speed: 0,
    state: 'running',
    doneAt: 0,
    place: 0,
    fromLane: lane,
    hopAt: -1e9,
    bounceAt: -1e9,
    bounceDir: 0,
    pending: 0,
    armed: true,
    repeatAt: 0,
    easing: false,
    boosts: START_BOOSTS,
    boostUntil: 0,
    tumbleUntil: 0,
    crateSafeUntil: 0,
    stumbleUntil: 0,
    stumbleSpeed: 1,
    recoilUntil: 0,
    immuneUntil: 0,
    bargedBy: null,
    bargedAt: 0,
    passing: null,
    drafting: false,
    inMud: false,
    barges: 0,
    knockIns: 0,
    grabs: 0,
    crashes: 0,
  };
}

export class Race {
  readonly runners = new Map<string, Runner>();
  /** The roller's front edge. */
  rollerX: number;
  bursts: Burst[] = [];
  finishedCount = 0;
  /** How far behind the leader the roller may fall, set by the size of the field at the start. */
  readonly leash: number;
  private readonly track: Track;
  private readonly events: RaceEvents;

  /** `grid` is the starting order, front row first. */
  constructor(track: Track, grid: readonly string[], events: RaceEvents = {}) {
    this.track = track;
    this.events = events;
    const spots = gridSpots(grid.length);
    grid.forEach((id, i) => {
      const spot = spots[i]!;
      this.runners.set(id, newRunner(id, spot.lane, spot.x));
    });
    const back = Math.min(GRID_X, ...spots.map((s) => s.x));
    this.rollerX = back - ROLLER_START_GAP;
    this.leash = leashFor(grid.length);
  }

  get finishX(): number {
    return this.track.finishX;
  }

  get camera(): number {
    return cameraX(this.rollerX, this.track.finishX);
  }

  /** Everyone has finished or been caught. */
  get over(): boolean {
    return this.running().length === 0;
  }

  running(): Runner[] {
    return [...this.runners.values()].filter((r) => r.state === 'running');
  }

  /** The runner furthest along who is still racing. */
  leader(): Runner | null {
    let best: Runner | null = null;
    for (const r of this.runners.values()) if (r.state === 'running' && (!best || r.x > best.x)) best = r;
    return best;
  }

  /** Where everyone stands right now: finishers by place, then runners by distance, then the caught. */
  standings(): Map<string, number> {
    const places = new Map<string, number>();
    for (const r of this.runners.values()) if (r.state !== 'running') places.set(r.id, r.place);
    const going = this.running().sort((a, b) => b.x - a.x);
    going.forEach((r, i) => places.set(r.id, this.finishedCount + i + 1));
    return places;
  }

  boosting(r: Runner, now: number): boolean {
    return now < r.boostUntil;
  }

  tumbling(r: Runner, now: number): boolean {
    return now < r.tumbleUntil;
  }

  // --- Input ---------------------------------------------------------------

  /** One step's stick reading: flicks queue a lane move, pulled back eases off. */
  steer(id: string, x: number, y: number, now: number): void {
    const r = this.runners.get(id);
    if (!r || r.state !== 'running') return;
    if (Math.abs(y) < REARM) r.armed = true;
    const want = y <= -FLICK ? -1 : y >= FLICK ? 1 : 0;
    if (want !== 0 && (r.armed || now >= r.repeatAt)) {
      r.armed = false;
      r.pending = want;
      r.repeatAt = now + REPEAT_MS;
    }
    r.easing = x <= -EASE_STICK && Math.abs(x) > Math.abs(y);
  }

  /** Spends a boost. Ignored while one is running, so a double tap never wastes one. */
  useBoost(id: string, now: number): boolean {
    const r = this.runners.get(id);
    if (!r || r.state !== 'running' || r.boosts <= 0 || this.boosting(r, now) || this.tumbling(r, now)) return false;
    r.boosts -= 1;
    r.boostUntil = now + BOOST_MS;
    this.burst('boost', r.x, r.lane, now);
    this.events.boost?.(r);
    return true;
  }

  remove(id: string): void {
    this.runners.delete(id);
    for (const r of this.runners.values()) {
      if (r.passing === id) r.passing = null;
      if (r.bargedBy === id) r.bargedBy = null;
    }
  }

  /** Time is up: whoever is still running is placed by how far they got, behind every finisher. */
  forceEnd(now: number): void {
    const left = this.running().sort((a, b) => b.x - a.x);
    let place = this.finishedCount + 1;
    left.forEach((r, i) => {
      if (i > 0 && r.x !== left[i - 1]!.x) place = this.finishedCount + i + 1;
      r.state = 'caught';
      r.doneAt = now;
      r.place = place;
    });
    if (left.length > 0) this.events.caught?.(left);
  }

  // --- The step ------------------------------------------------------------

  step(dt: number, now: number): void {
    for (const r of this.runners.values()) r.prevX = r.x;
    this.moveLanes(now);
    this.run(dt, now);
    this.touch(now);
    this.crossLine(now);
    this.roll(dt, now);
    this.bursts = this.bursts.filter((b) => now - b.at < 1200);
  }

  /**
   * Lane moves, all together: clashes first, then the rest, each runner
   * furthest along its way first (of two moving down the TV, the lower one),
   * then from the front of the pack back. So a runner moving out of the way is gone
   * before the one behind it moves in, and nothing hangs on the order runners
   * joined in.
   */
  private moveLanes(now: number): void {
    const movers: { r: Runner; to: number; dir: number }[] = [];
    for (const r of this.runners.values()) {
      if (r.pending === 0) continue;
      if (r.state !== 'running' || this.tumbling(r, now)) {
        r.pending = 0;
        continue;
      }
      // Still in the air from the last hop: the move waits for it to land.
      if (now - r.hopAt < HOP_MS) continue;
      const dir = r.pending;
      r.pending = 0;
      const to = r.lane + dir;
      if (to < 0 || to >= LANES) {
        this.bounce(r, dir, now);
        continue;
      }
      movers.push({ r, to, dir });
    }

    // Two runners moving into the same spot, or into each other, bounce off each other.
    const clashed = new Set<Runner>();
    for (let i = 0; i < movers.length; i++) {
      for (let j = i + 1; j < movers.length; j++) {
        const a = movers[i]!;
        const b = movers[j]!;
        if (Math.abs(a.r.x - b.r.x) >= BODY) continue;
        const same = a.to === b.to;
        const swap = a.to === b.r.lane && b.to === a.r.lane;
        if (!same && !swap) continue;
        if (!clashed.has(a.r) && !clashed.has(b.r)) {
          this.burst('clash', (a.r.x + b.r.x) / 2, same ? a.to : (a.r.lane + b.r.lane) / 2, now);
          this.events.clash?.(a.r, b.r);
        }
        clashed.add(a.r);
        clashed.add(b.r);
      }
    }
    for (const m of movers) {
      if (!clashed.has(m.r)) continue;
      this.stumble(m.r, CLASH, now);
      this.bounce(m.r, m.dir, now);
    }

    const rest = movers
      .filter((m) => !clashed.has(m.r))
      .sort((a, b) => b.r.lane * b.dir - a.r.lane * a.dir || b.r.x - a.r.x || (a.r.id < b.r.id ? -1 : 1));
    /** Barged or pinned this step: their own move is lost. */
    const hit = new Set<Runner>();
    for (const m of rest) {
      const r = m.r;
      if (hit.has(r)) continue;
      const blockers = this.alongside(m.to, r.x, r);
      if (blockers.length === 0) {
        this.hop(r, m.to, now, false);
        continue;
      }
      const victim = blockers[0]!;
      if (blockers.length > 1 || now < victim.immuneUntil || this.tumbling(victim, now)) {
        // A wall of runners, someone just knocked, or someone down: no way in.
        this.bounce(r, m.dir, now);
        continue;
      }
      const further = m.to + m.dir;
      const room = further >= 0 && further < LANES && this.alongside(further, victim.x, victim).length === 0;
      r.barges += 1;
      this.knocked(victim, r, now);
      hit.add(victim);
      this.recoil(r, now);
      if (room) {
        this.hop(victim, further, now, true);
        this.stumble(victim, BARGED, now);
        this.hop(r, m.to, now, false);
        this.burst('barge', (r.x + victim.x) / 2, (r.lane + victim.lane) / 2, now);
        this.events.barge?.(r, victim, 'side');
      } else {
        // Against the rail or another runner: pinned where they are.
        this.stumble(victim, PINNED, now);
        this.bounce(r, m.dir, now);
        this.burst('pin', victim.x, victim.lane + m.dir * 0.5, now);
        this.events.pinned?.(victim, r);
      }
    }
  }

  /** Runners still racing in a lane within a body length of `x`, nearest first. */
  private alongside(lane: number, x: number, except: Runner): Runner[] {
    const list: Runner[] = [];
    for (const o of this.runners.values()) {
      if (o === except || o.lane !== lane || o.state !== 'running') continue;
      if (Math.abs(o.x - x) < BODY) list.push(o);
    }
    return list.sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
  }

  /** The nearest runner ahead in the same lane, leaving out the one being passed. */
  private ahead(r: Runner): Runner | null {
    let best: Runner | null = null;
    for (const o of this.runners.values()) {
      if (o === r || o.lane !== r.lane || o.id === r.passing || o.state !== 'running') continue;
      if (o.x > r.x && (!best || o.x < best.x)) best = o;
    }
    return best;
  }

  private hop(r: Runner, to: number, now: number, forced: boolean): void {
    r.fromLane = r.lane;
    r.lane = to;
    r.hopAt = now;
    if (forced) r.pending = 0;
    else this.events.hop?.(r);
  }

  private bounce(r: Runner, dir: number, now: number): void {
    r.bounceAt = now;
    r.bounceDir = dir;
  }

  private stumble(r: Runner, kind: { ms: number; speed: number }, now: number): void {
    r.stumbleUntil = now + kind.ms;
    r.stumbleSpeed = kind.speed;
  }

  /** The barger's small cost. */
  private recoil(r: Runner, now: number): void {
    r.recoilUntil = now + BARGE_COST.ms;
  }

  private knocked(victim: Runner, by: Runner, now: number): void {
    victim.bargedBy = by.id;
    victim.bargedAt = now;
    victim.immuneUntil = now + IMMUNE_MS;
  }

  private wantedSpeed(r: Runner, now: number): number {
    r.drafting = false;
    if (this.tumbling(r, now)) return RUN_SPEED * TUMBLE;
    let k = 1;
    // Boosting, or carried on through someone after a boost: either way at boost speed.
    if (this.boosting(r, now) || r.passing) {
      k *= BOOST;
    } else {
      if (r.easing) k *= EASE;
      const ahead = this.ahead(r);
      r.drafting = !r.easing && !!ahead && ahead.x - r.x < DRAFT_RANGE;
      if (r.drafting) k *= DRAFT;
    }
    if (r.inMud) k *= MUD;
    if (now < r.stumbleUntil) k *= r.stumbleSpeed;
    if (now < r.recoilUntil) k *= BARGE_COST.speed;
    const lead = this.leader();
    if (lead && lead !== r) k *= 1 + CATCH_UP * clamp((lead.x - r.x) / this.leash, 0, 1);
    return RUN_SPEED * k;
  }

  /** How much clear track a lane has ahead of `x` before its next crate. */
  private clearAhead(lane: number, x: number): number {
    let best = Infinity;
    for (const c of this.track.crates) if (!c.broken && c.lane === lane && c.x + c.w > x) best = Math.min(best, c.x - x);
    return best;
  }

  /** A boosting runner reaching someone's back knocks them aside, to the side with more clear track. */
  private ram(r: Runner, victim: Runner, now: number): void {
    const sides = [victim.lane - 1, victim.lane + 1].filter((l) => l >= 0 && l < LANES && this.alongside(l, victim.x, victim).length === 0);
    r.barges += 1;
    this.knocked(victim, r, now);
    if (sides.length > 0) {
      const to = sides.length === 1 || this.clearAhead(sides[0]!, victim.x) >= this.clearAhead(sides[1]!, victim.x) ? sides[0]! : sides[1]!;
      this.hop(victim, to, now, true);
      this.stumble(victim, BARGED, now);
      this.burst('barge', victim.x - HALF, (victim.fromLane + to) / 2, now);
      this.events.barge?.(r, victim, 'ram');
    } else {
      this.stumble(victim, PINNED, now);
      r.passing = victim.id;
      this.burst('pin', victim.x - HALF, victim.lane, now);
      this.events.pinned?.(victim, r);
    }
  }

  /** Moves everyone along. Nobody runs through the runner ahead in their lane. */
  private run(dt: number, now: number): void {
    // Over the line: ease down to a jog and run on off the screen, still a body
    // behind anyone ahead in the lane.
    const done = [...this.runners.values()].filter((r) => r.state === 'finished').sort((a, b) => b.x - a.x || (a.id < b.id ? -1 : 1));
    done.forEach((r, i) => {
      r.speed = Math.max(RUN_SPEED * 0.55, r.speed - RUN_SPEED * 0.8 * dt);
      let nx = r.x + r.speed * dt;
      for (let k = 0; k < i; k++) {
        const front = done[k]!;
        if (front.lane === r.lane && front.x >= r.x) nx = Math.max(r.x, Math.min(nx, front.x - BODY));
      }
      r.x = nx;
    });
    for (const r of this.runners.values()) {
      if (r.state !== 'running') continue;
      r.inMud = this.track.mud.some((m) => m.lane === r.lane && r.x >= m.x && r.x <= m.x + m.w);
      r.speed = this.wantedSpeed(r, now);
    }

    // Boosts that reach someone's back knock them aside.
    const boosters = this.running()
      .filter((r) => this.boosting(r, now))
      .sort((a, b) => b.x - a.x || (a.id < b.id ? -1 : 1));
    for (const r of boosters) {
      // Already going through someone: nobody else is knocked until clear of them.
      if (r.passing) continue;
      const victim = this.ahead(r);
      // Someone just knocked, down, or already going through someone: no ram, just a bump.
      if (!victim || now < victim.immuneUntil || this.tumbling(victim, now) || victim.passing) continue;
      if (victim.x - r.x > BODY + Math.max(0, r.speed - victim.speed) * dt + 1) continue;
      this.ram(r, victim, now);
    }

    // Each lane from the front back, every runner kept a body behind everyone
    // already moved, or dropping back if too close. A runner going through
    // someone counts as in front of them once half a body behind: they land
    // ahead, and the one passed drops back behind.
    for (let lane = 0; lane < LANES; lane++) {
      const list = this.running()
        .filter((r) => r.lane === lane)
        .sort((a, b) => b.x - a.x || (a.id < b.id ? -1 : 1));
      for (const p of list.slice()) {
        if (!this.passingInLane(p)) continue;
        const a = list.findIndex((o) => o.id === p.passing);
        const i = list.indexOf(p);
        if (a < i && p.x + BODY / 2 > list[a]!.x) {
          list.splice(i, 1);
          list.splice(a, 0, p);
        }
      }
      /** Where each was before this step. */
      const from: number[] = [];
      const over = done.filter((f) => f.lane === lane);
      list.forEach((r, i) => {
        let nx = r.x + r.speed * dt;
        // Anyone just over the line, jogging on.
        for (const f of over) if (f.x >= r.x) nx = Math.max(r.x, Math.min(nx, f.x - BODY));
        for (let k = 0; k < i; k++) {
          const front = list[k]!;
          if (front.id === r.passing) continue;
          const limit = front.x - BODY;
          if (nx <= limit) continue;
          // Close behind: keep pace. Too close (two landed in one spot): drop back until clear.
          nx = r.x <= limit ? limit : Math.min(nx, r.x + (front.x - from[k]!) * 0.6);
        }
        from[i] = r.x;
        r.x = Math.max(r.x, nx);
      });
    }

    for (const r of this.runners.values()) {
      if (r.passing) {
        const p = this.runners.get(r.passing);
        if (!p || p.lane !== r.lane || r.x - p.x >= BODY) r.passing = null;
      }
    }
  }

  /** Going through a runner in its own lane. */
  private passingInLane(r: Runner): boolean {
    if (!r.passing) return false;
    const p = this.runners.get(r.passing);
    return !!p && p.lane === r.lane && p.state === 'running';
  }

  /** Crates and boosts, front runners first. */
  private touch(now: number): void {
    const list = this.running().sort((a, b) => b.x - a.x);
    for (const r of list) {
      if (this.tumbling(r, now)) continue;
      // Leapfrogging someone: over the crates too.
      if (now >= r.crateSafeUntil && !this.passingInLane(r)) {
        const crate = this.track.crates.find((c) => !c.broken && c.lane === r.lane && r.x + HALF > c.x && r.x - HALF < c.x + c.w);
        if (crate) {
          crate.broken = true;
          this.crash(r, now);
          continue;
        }
      }
      if (r.boosts < MAX_BOOSTS) {
        const pad = this.track.boosts.find((p) => !p.taken && p.lane === r.lane && Math.abs(p.x - r.x) < PICKUP_REACH);
        if (pad) {
          pad.taken = true;
          r.boosts += 1;
          r.grabs += 1;
          this.burst('grab', pad.x, pad.lane, now);
          this.events.grab?.(r);
        }
      }
    }
  }

  private crash(r: Runner, now: number): void {
    r.tumbleUntil = now + TUMBLE_MS;
    r.crateSafeUntil = r.tumbleUntil + CRATE_SAFE_MS;
    r.boostUntil = Math.min(r.boostUntil, now);
    r.pending = 0;
    r.passing = null;
    r.crashes += 1;
    const by = r.bargedBy !== null && now - r.bargedAt <= KNOCK_IN_MS ? (this.runners.get(r.bargedBy) ?? null) : null;
    if (by) by.knockIns += 1;
    r.bargedBy = null;
    this.burst('crash', r.x + HALF + 20, r.lane, now);
    this.events.crash?.(r, by);
  }

  private crossLine(now: number): void {
    const crossed = this.running().filter((r) => r.x >= this.track.finishX);
    if (crossed.length === 0) return;
    const place = this.finishedCount + 1;
    for (const r of crossed) {
      r.state = 'finished';
      r.place = place;
      r.doneAt = now;
    }
    this.finishedCount += crossed.length;
    this.events.finish?.(crossed);
  }

  /** The roller: its own pace, rising through the heat, and dragged on by a leader a leash ahead. */
  private roll(dt: number, now: number): void {
    const progress = clamp(this.rollerX / this.track.finishX, 0, 1);
    const pace = RUN_SPEED * (ROLLER_PACE[0] + (ROLLER_PACE[1] - ROLLER_PACE[0]) * progress);
    let x = this.rollerX + pace * dt;
    const lead = this.leader();
    if (lead) {
      // Dragged on by a leader a leash ahead, no faster than a runner's own pace; never out of the picture.
      x = Math.max(x, Math.min(lead.x - this.leash, this.rollerX + RUN_SPEED * dt), lead.x - MAX_GAP);
    }
    this.rollerX = x;
    const caught = this.running().filter((r) => r.x - HALF <= this.rollerX);
    if (caught.length === 0) return;
    for (const r of caught) {
      r.state = 'caught';
      r.doneAt = now;
    }
    const place = this.finishedCount + this.running().length + 1;
    for (const r of caught) r.place = place;
    this.events.caught?.(caught);
  }

  private burst(kind: BurstKind, x: number, lane: number, at: number): void {
    this.bursts.push({ kind, x, lane, at });
  }
}

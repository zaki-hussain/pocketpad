// Dodgeball's rules on their own: the court, throws, hits, catches, the bench,
// and the catch window judged with phone presses that arrive 50–150 ms late.

import { describe, expect, it } from 'vitest';

import {
  AIM_ASSIST,
  BALL_RADIUS,
  CATCH_GAP_MS,
  CHARGE_MS,
  CLOSE_STEP_PX,
  COURT,
  CUE_FULL_MS,
  CUE_TAP_MS,
  EARLY_FULL_MS,
  EARLY_TAP_MS,
  HOLD_LIMIT_MS,
  LATE_FULL_MS,
  LATE_TAP_MS,
  MID_X,
  PLAYER_RADIUS,
  RETURN_MS,
  RUN_SPEED,
  SAFE_MS,
  STANCE_MS,
  STANCE_SLOW,
  TAP_MS,
  THROW_SPEED_FULL,
  THROW_SPEED_TAP,
  World,
  ballCount,
  chargeOf,
  earlyMs,
  lateMs,
} from '../../client/src/games/dodgeball/world.ts';
import type { Dodger, OutHow, Team, WorldEvents } from '../../client/src/games/dodgeball/world.ts';
import { STEP_MS, STEP_SECONDS, createRandom } from '../../client/src/sdk/helpers.ts';

// ---------------------------------------------------------------------------
// A world on a fake clock that steps like the host: 60 steps a second.
// ---------------------------------------------------------------------------

function makeWorld() {
  const log = {
    outs: [] as { id: string; by: string | null; how: OutHow }[],
    caught: [] as { catcher: string; thrower: string | null }[],
    back: [] as string[],
    misses: [] as string[],
    sounds: [] as string[],
  };
  const events: WorldEvents = {
    out: (d, by, how) => void log.outs.push({ id: d.id, by: by?.id ?? null, how }),
    caught: (catcher, thrower) => void log.caught.push({ catcher: catcher.id, thrower: thrower?.id ?? null }),
    back: (d) => void log.back.push(d.id),
    holding: () => {},
    miss: (d) => void log.misses.push(d.id),
    sound: (name) => void log.sounds.push(name),
  };
  const world = new World(events);
  // Steps are counted, not summed, so the clock never drifts.
  let k = 0;
  const clock = {
    get now(): number {
      return k * STEP_MS;
    },
    /** One host step. */
    tick(): void {
      k += 1;
      world.step(STEP_SECONDS, k * STEP_MS);
    },
    /** Steps for about `ms`. */
    wait(ms: number): void {
      for (let i = 0, n = Math.round(ms / STEP_MS); i < n; i++) this.tick();
    },
  };
  return { world, log, clock };
}

const midY = COURT.y + COURT.h / 2;
/** How long Throw is held for a given charge. */
const holdFor = (charge: number): number => TAP_MS + charge * (CHARGE_MS - TAP_MS);

/** Two players facing each other across the line; `a` holds a ball. */
function duel() {
  const h = makeWorld();
  const a = h.world.addDodger('a', 0, 640, midY);
  const b = h.world.addDodger('b', 1, 1240, midY);
  h.world.give(a, h.world.addBall(0, 0), 0);
  return { ...h, a, b };
}

// ---------------------------------------------------------------------------
// The catch, with late presses
// ---------------------------------------------------------------------------

/** The step at which a throw of this charge first touches `b`, when nobody presses. */
function impactStep(charge: number): number {
  const { world, clock, a, b } = duel();
  world.throwBall(a, holdFor(charge), clock.now);
  for (let i = 0; i < 300; i++) {
    clock.tick();
    if (world.balls.some((ball) => ball.state === 'stuck' && ball.stuckOn === b)) return clock.now;
  }
  throw new Error('the throw never landed');
}

/**
 * Plays one throw at `b`, who presses Catch `pressMs` after the moment of
 * impact (negative: before it) on a phone whose press takes `lagMs` to arrive.
 * As on the host, a press is handled between steps and stamped with the game
 * clock of the step before it arrives. Says whether `b` caught it.
 */
function tryCatch(charge: number, impact: number, pressMs: number, lagMs: number): 'caught' | 'out' {
  const { world, log, clock, a, b } = duel();
  world.throwBall(a, holdFor(charge), clock.now);
  const arrives = impact + pressMs + lagMs;
  let pressed = false;
  for (let i = 0; i < 400; i++) {
    if (!pressed && clock.now + STEP_MS > arrives) {
      world.press(b, clock.now);
      pressed = true;
    }
    clock.tick();
    if (log.caught.length > 0) return 'caught';
    if (log.outs.some((o) => o.id === 'b')) return 'out';
  }
  throw new Error('nothing happened');
}

/** The band of press times (from impact) that always counts, at any lag from 50 to 150 ms. */
const band = (charge: number): [number, number] => [-(earlyMs(charge) + 50), lateMs(charge) - 150];

describe('Dodgeball catch timing', () => {
  it('narrows the window from a tap to a full charge, and always counts a press at impact, at any lag', () => {
    expect(earlyMs(0)).toBe(EARLY_TAP_MS);
    expect(lateMs(0)).toBe(LATE_TAP_MS);
    expect(earlyMs(1)).toBe(EARLY_FULL_MS);
    expect(lateMs(1)).toBe(LATE_FULL_MS);
    expect(band(0)).toEqual([-110, 30]);
    expect(band(1)).toEqual([-90, 10]);
    for (let c = 0; c <= 1; c += 0.1) {
      const [from, to] = band(c);
      // At least 100 ms that counts whatever the lag, with the moment of impact inside it.
      expect(to - from).toBeGreaterThanOrEqual(100 - 1e-9);
      expect(from).toBeLessThan(0);
      expect(to).toBeGreaterThanOrEqual(10 - 1e-9);
    }
  });

  for (const [name, charge] of [
    ['a tap', 0],
    ['a half charge', 0.5],
    ['a full charge', 1],
  ] as const) {
    describe(name, () => {
      const impact = impactStep(charge);
      const [from, to] = band(charge);

      it('catches every press in the band, at every lag from 50 to 150 ms', () => {
        for (let lag = 50; lag <= 150; lag += 25) {
          for (let p = from; p <= to + 1e-9; p += 10) expect(tryCatch(charge, impact, p, lag), `press ${p} ms, lag ${lag} ms`).toBe('caught');
          expect(tryCatch(charge, impact, to, lag), `press ${to} ms, lag ${lag} ms`).toBe('caught');
        }
      });

      it('catches at both ends of the band, with the lag that makes each one hardest', () => {
        // Earliest: the quickest phone gets its press in soonest.
        expect(tryCatch(charge, impact, from, 50)).toBe('caught');
        // Latest: the slowest phone gets it in last.
        expect(tryCatch(charge, impact, to, 150)).toBe('caught');
      });

      it('catches presses in the band with seeded random lag', () => {
        const random = createRandom(42 + charge * 10);
        for (let i = 0; i < 120; i++) {
          const p = random.float(from, to);
          const lag = random.float(50, 150);
          expect(tryCatch(charge, impact, p, lag), `press ${p.toFixed(1)} ms, lag ${lag.toFixed(1)} ms`).toBe('caught');
        }
      });

      it('misses a press arriving just before the window opens, or just after it shuts', () => {
        for (const lag of [50, 100, 150]) {
          const tooEarly = -earlyMs(charge) - STEP_MS - 5 - lag;
          const tooLate = lateMs(charge) + STEP_MS + 5 - lag;
          expect(tryCatch(charge, impact, tooEarly, lag), `early, lag ${lag}`).toBe('out');
          expect(tryCatch(charge, impact, tooLate, lag), `late, lag ${lag}`).toBe('out');
        }
      });
    });
  }

  it('gives a full charge less time than a tap on both sides', () => {
    const tap = impactStep(0);
    const full = impactStep(1);
    // Arriving 55 ms early or 175 ms late catches a tap but not a full charge.
    expect(tryCatch(0, tap, -55 - 50, 50)).toBe('caught');
    expect(tryCatch(1, full, -55 - 50, 50)).toBe('out');
    expect(tryCatch(0, tap, 175 - 50, 50)).toBe('caught');
    expect(tryCatch(1, full, 175 - 50, 50)).toBe('out');
  });

  it('lets a press already waiting catch a ball the moment it lands', () => {
    const { world, log, clock, a, b } = duel();
    world.throwBall(a, 0, clock.now);
    for (let i = 0; i < 300 && world.cues(clock.now).every((c) => c.leftMs > EARLY_TAP_MS - 20); i++) clock.tick();
    expect(world.press(b, clock.now)).toBe(true);
    for (let i = 0; i < 60 && log.caught.length === 0; i++) clock.tick();
    expect(log.caught).toEqual([{ catcher: 'b', thrower: 'a' }]);
    // Caught as it landed: it never stuck.
    expect(b.ball?.state).toBe('held');
  });
});

// ---------------------------------------------------------------------------
// The rest of the rules
// ---------------------------------------------------------------------------

describe('Dodgeball world', () => {
  it('puts 3 balls on court for 2–4 players, rising to 6 for 10–12', () => {
    expect([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(ballCount)).toEqual([3, 3, 3, 4, 4, 5, 5, 6, 6, 6, 6]);
  });

  it('lines teams up at their back walls and spreads the balls on the centre line', () => {
    const { world } = makeWorld();
    for (let k = 0; k < 6; k++) {
      expect(world.lineUp(0, k, 6).x).toBeLessThan(COURT.x + 150);
      expect(world.lineUp(1, k, 6).x).toBeGreaterThan(COURT.x + COURT.w - 150);
      expect(world.lineUp(0, k, 6).y).toBe(world.lineUp(1, k, 6).y);
    }
    world.addCentreBalls(4);
    expect(world.balls.map((b) => b.x)).toEqual([MID_X, MID_X, MID_X, MID_X]);
  });

  it('keeps each team in its own half', () => {
    const { world, clock } = makeWorld();
    const a = world.addDodger('a', 0, 800, midY);
    const b = world.addDodger('b', 1, 1100, midY);
    for (let i = 0; i < 120; i++) {
      world.move(a, 1, 0, STEP_SECONDS, clock.now);
      world.move(b, -1, 0, STEP_SECONDS, clock.now);
      clock.tick();
    }
    expect(a.x).toBe(MID_X - PLAYER_RADIUS);
    expect(b.x).toBe(MID_X + PLAYER_RADIUS);
  });

  it('picks up a loose ball on your side, or on the line, one at a time; not one over the line', () => {
    const { world, clock } = makeWorld();
    const a = world.addDodger('a', 0, MID_X - PLAYER_RADIUS, midY);
    const line = world.addBall(MID_X, midY);
    const other = world.addBall(MID_X - PLAYER_RADIUS - 20, midY + 10);
    clock.tick();
    expect([line, other]).toContain(a.ball);
    expect(world.balls.filter((b) => b.state === 'held')).toHaveLength(1);

    const { world: w2, clock: c2 } = makeWorld();
    const right = w2.addDodger('r', 1, MID_X + PLAYER_RADIUS, midY);
    w2.addBall(MID_X - BALL_RADIUS - 10, midY);
    c2.tick();
    expect(right.ball).toBeNull();
  });

  it('throws at tap speed, faster when charged, the way you face', () => {
    expect(chargeOf(0)).toBe(0);
    expect(chargeOf(TAP_MS)).toBe(0);
    expect(chargeOf(CHARGE_MS)).toBe(1);
    expect(chargeOf(CHARGE_MS * 3)).toBe(1);
    for (const [held, speed] of [
      [0, THROW_SPEED_TAP],
      [CHARGE_MS, THROW_SPEED_FULL],
    ] as const) {
      const { world, clock } = makeWorld();
      const a = world.addDodger('a', 0, 700, midY);
      const ball = world.addBall(0, 0);
      world.give(a, ball, 0);
      world.move(a, 0, -1, STEP_SECONDS, 0);
      expect(world.throwBall(a, held, clock.now)).toBe(true);
      expect(ball.state).toBe('live');
      expect(Math.hypot(ball.vx, ball.vy)).toBeCloseTo(speed);
      expect(ball.vy).toBeLessThan(0);
      expect(a.ball).toBeNull();
      expect(world.throwBall(a, 0, clock.now)).toBe(false);
    }
  });

  it('bends a throw onto the nearest opponent within the aim angle, and not beyond it', () => {
    const { world } = makeWorld();
    const a = world.addDodger('a', 0, 700, midY);
    const near = world.addDodger('n', 1, 1200, midY + Math.tan(AIM_ASSIST * 0.8) * 500);
    world.addDodger('f', 1, 1500, midY + Math.tan(AIM_ASSIST * 0.5) * 800);
    expect(world.aim(a)).toBeCloseTo(Math.atan2(near.y - a.y, near.x - a.x));
    const { world: w2 } = makeWorld();
    const a2 = w2.addDodger('a', 0, 700, midY);
    w2.addDodger('wide', 1, 1200, midY + Math.tan(AIM_ASSIST * 1.3) * 500);
    expect(w2.aim(a2)).toBe(0);
  });

  it('turns a live ball dead at a wall: it rolls to a stop and hurts nobody', () => {
    const { world, log, clock } = makeWorld();
    const a = world.addDodger('a', 0, 700, midY);
    const ball = world.addBall(0, 0);
    world.give(a, ball, 0);
    world.move(a, 0, -1, STEP_SECONDS, 0);
    world.throwBall(a, 0, clock.now);
    clock.wait(1000);
    expect(ball.state).toBe('loose');
    expect(log.sounds).toContain('bounce');
    clock.wait(2000);
    expect(Math.hypot(ball.vx, ball.vy)).toBe(0);
    // Rolled into the open, it is still harmless.
    const b = world.addDodger('b', 1, ball.x + 2, ball.y);
    clock.tick();
    expect(b.status).toBe('in');
  });

  it('lets a live ball pass through the thrower’s teammates', () => {
    const { world, log, clock } = makeWorld();
    const a = world.addDodger('a', 0, 500, midY);
    world.addDodger('mate', 0, 800, midY);
    const b = world.addDodger('b', 1, 1240, midY);
    world.give(a, world.addBall(0, 0), 0);
    world.throwBall(a, 0, clock.now);
    clock.wait(1500);
    expect(log.outs).toEqual([{ id: 'b', by: 'a', how: 'hit' }]);
    expect(b.status).toBe('out');
  });

  it('knocks out a player who does not catch: the ball drops dead and they go to the bench', () => {
    const { world, log, clock, a, b } = duel();
    world.throwBall(a, 0, clock.now);
    clock.wait(1500);
    expect(log.outs).toEqual([{ id: 'b', by: 'a', how: 'hit' }]);
    expect(world.bench[1]).toEqual([b]);
    expect(world.standing(1)).toBe(0);
    expect(world.balls[0]!.state).toBe('loose');
    expect(log.sounds).toContain('hit');
  });

  it('on a catch: the thrower is out, the catcher keeps the ball and drops the one held, and the first benched teammate comes back', () => {
    const { world, log, clock } = makeWorld();
    const a = world.addDodger('a', 0, 640, midY);
    const b = world.addDodger('b', 1, 1240, midY);
    const benched = world.addDodger('c', 1, 1400, COURT.y + 100);
    const second = world.addDodger('d', 1, 1400, COURT.y + 600);
    // c and d are knocked out first, in that order.
    for (const [who, y] of [
      [benched, benched.y],
      [second, second.y],
    ] as const) {
      const ball = world.addBall(0, 0);
      const thrower = world.addDodger(`t${who.id}`, 0, 640, y);
      world.give(thrower, ball, clock.now);
      world.throwBall(thrower, 0, clock.now);
      clock.wait(1500);
      world.removeDodger(thrower.id);
    }
    expect(world.bench[1].map((d) => d.id)).toEqual(['c', 'd']);

    const held = world.addBall(0, 0);
    world.give(b, held, clock.now);
    const thrown = world.addBall(0, 0);
    world.give(a, thrown, clock.now);
    world.throwBall(a, 0, clock.now);
    for (let i = 0; i < 200 && !world.balls.some((x) => x.state === 'stuck'); i++) clock.tick();
    expect(world.press(b, clock.now)).toBe(true);
    expect(log.caught.at(-1)).toEqual({ catcher: 'b', thrower: 'a' });
    expect(a.status).toBe('out');
    expect(log.outs.at(-1)).toEqual({ id: 'a', by: 'b', how: 'caught' });
    expect(b.ball).toBe(thrown);
    expect(held.state).toBe('loose');
    expect(benched.status).toBe('due');
    expect(second.status).toBe('out');
    expect(world.standing(1)).toBe(2);

    clock.wait(RETURN_MS + 20);
    expect(benched.status).toBe('in');
    expect(log.back).toEqual(['c']);
    expect(world.bench[1].map((d) => d.id)).toEqual(['d']);
    expect(benched.x).toBeGreaterThan(MID_X);
    // Safe for a moment: a ball passes straight through.
    expect(benched.safeUntil).toBeCloseTo(clock.now - 20 + SAFE_MS, -2);
  });

  it('lets balls pass through a player just back from the bench', () => {
    const { world, log, clock } = makeWorld();
    const a = world.addDodger('a', 0, 640, midY);
    const b = world.addDodger('b', 1, 1240, midY);
    b.safeUntil = clock.now + SAFE_MS;
    world.give(a, world.addBall(0, 0), 0);
    world.throwBall(a, 0, clock.now);
    clock.wait(1000);
    expect(log.outs).toEqual([]);
    expect(b.status).toBe('in');
  });

  it('calls a press that catches nothing a miss, and refuses another until the gap has passed', () => {
    const { world, log, clock } = makeWorld();
    const b = world.addDodger('b', 1, 1240, midY);
    expect(world.press(b, clock.now)).toBe(true);
    expect(world.inStance(b, clock.now)).toBe(true);
    clock.wait(STANCE_MS + 50);
    expect(log.misses).toEqual(['b']);
    expect(world.inStance(b, clock.now)).toBe(false);
    clock.wait(CATCH_GAP_MS - STANCE_MS - 100);
    expect(world.press(b, clock.now)).toBe(false);
    clock.wait(100);
    expect(world.press(b, clock.now)).toBe(true);
  });

  it('slows a player while the mitts are up', () => {
    const { world, clock } = makeWorld();
    const b = world.addDodger('b', 1, 1300, midY);
    world.press(b, clock.now);
    const x = b.x;
    world.move(b, 0, -1, 0.1, clock.now);
    expect(midY - b.y).toBeCloseTo(RUN_SPEED * STANCE_SLOW * 0.1);
    expect(b.x).toBe(x);
  });

  it('catches only one ball with one press', () => {
    const { world, log, clock } = makeWorld();
    const a = world.addDodger('a', 0, 640, midY - 10);
    const a2 = world.addDodger('a2', 0, 640, midY + 10);
    const b = world.addDodger('b', 1, 1240, midY);
    world.give(a, world.addBall(0, 0), 0);
    world.give(a2, world.addBall(0, 0), 0);
    world.throwBall(a, 0, clock.now);
    world.throwBall(a2, 0, clock.now);
    for (let i = 0; i < 200 && world.balls.filter((x) => x.state === 'stuck').length < 2; i++) clock.tick();
    world.press(b, clock.now);
    clock.wait(500);
    expect(log.caught).toHaveLength(1);
    expect(b.status).toBe('out');
  });

  it('throws a ball held too long by itself', () => {
    const { world, clock } = makeWorld();
    const a = world.addDodger('a', 0, 640, midY);
    const ball = world.addBall(0, 0);
    world.give(a, ball, clock.now);
    clock.wait(HOLD_LIMIT_MS - 100);
    expect(ball.state).toBe('held');
    clock.wait(200);
    expect(ball.state === 'live' || ball.state === 'loose').toBe(true);
    expect(a.ball).toBeNull();
  });

  it('brings the smaller team’s first player out straight back, once', () => {
    const { world, log, clock } = makeWorld();
    world.spare = [0, 1];
    const a = world.addDodger('a', 0, 640, midY);
    const b = world.addDodger('b', 1, 1240, midY);
    for (let n = 0; n < 2; n++) {
      if (!a.ball) world.give(a, world.addBall(0, 0), clock.now);
      a.facing = Math.atan2(b.y - a.y, b.x - a.x);
      world.throwBall(a, 0, clock.now);
      clock.wait(1500);
      if (n === 0) {
        expect(b.status).toBe('due');
        expect(world.standing(1)).toBe(1);
        expect(world.spare).toEqual([0, 0]);
        clock.wait(RETURN_MS + SAFE_MS);
        expect(b.status).toBe('in');
      }
    }
    expect(b.status).toBe('out');
    expect(log.outs.map((o) => o.id)).toEqual(['b', 'b']);
  });

  it('closes the back walls in steps, pushing players and balls forward', () => {
    const { world } = makeWorld();
    const a = world.addDodger('a', 0, COURT.x + PLAYER_RADIUS, midY);
    const b = world.addDodger('b', 1, COURT.x + COURT.w - PLAYER_RADIUS, midY);
    const ball = world.addBall(COURT.x + BALL_RADIUS, midY + 100);
    world.closeStep();
    expect(world.backX(0)).toBe(COURT.x + CLOSE_STEP_PX);
    expect(a.x).toBe(COURT.x + CLOSE_STEP_PX + PLAYER_RADIUS);
    expect(b.x).toBe(COURT.x + COURT.w - CLOSE_STEP_PX - PLAYER_RADIUS);
    expect(ball.x).toBe(COURT.x + CLOSE_STEP_PX + BALL_RADIUS);
  });

  it('draws a cue ring that closes at impact, shorter for a full charge, and clears when you step aside', () => {
    for (const [held, total] of [
      [0, CUE_TAP_MS],
      [CHARGE_MS, CUE_FULL_MS],
    ] as const) {
      const { world, clock, a, b } = duel();
      world.throwBall(a, held, clock.now);
      let first: number | null = null;
      for (let i = 0; i < 200; i++) {
        clock.tick();
        const cue = world.cues(clock.now).find((c) => c.dodger === b && !c.stuck);
        if (cue && first === null) first = cue.leftMs;
        if (cue) expect(cue.totalMs).toBe(total);
        if (world.balls[0]!.state === 'stuck') break;
      }
      expect(first).not.toBeNull();
      expect(first!).toBeLessThanOrEqual(total);
      expect(first!).toBeGreaterThan(total - 40);
    }
    // Stepping out of the path clears it.
    const { world, clock, a, b } = duel();
    world.throwBall(a, 0, clock.now);
    for (let i = 0; i < 200 && !world.cues(clock.now).some((c) => c.dodger === b); i++) clock.tick();
    expect(world.cues(clock.now).some((c) => c.dodger === b)).toBe(true);
    b.y -= 150;
    expect(world.cues(clock.now).some((c) => c.dodger === b)).toBe(false);
  });

  it('drops a kicked player’s ball; catching their throw knocks out nobody', () => {
    const { world, log, clock, a, b } = duel();
    world.throwBall(a, 0, clock.now);
    clock.wait(100);
    world.removeDodger('a');
    for (let i = 0; i < 200 && !world.balls.some((x) => x.state === 'stuck'); i++) clock.tick();
    world.press(b, clock.now);
    expect(log.caught).toEqual([{ catcher: 'b', thrower: null }]);
    expect(log.outs).toEqual([]);
    const c = world.addDodger('c', 0, 640, midY);
    world.give(c, world.addBall(0, 0), clock.now);
    world.removeDodger('c');
    expect(world.balls.at(-1)!.state).toBe('loose');
  });

  it('plays the same from either side', () => {
    const results = ([0, 1] as Team[]).map((team) => {
      const { world, log, clock } = makeWorld();
      const sign = team === 0 ? 1 : -1;
      const a = world.addDodger('a', team, MID_X - sign * 320, midY);
      const b: Dodger = world.addDodger('b', (1 - team) as Team, MID_X + sign * 280, midY);
      world.give(a, world.addBall(0, 0), 0);
      world.throwBall(a, 0, clock.now);
      let t = 0;
      for (; t < 200 && log.outs.length === 0; t++) clock.tick();
      return { t, out: b.status };
    });
    expect(results[0]).toEqual(results[1]);
  });

  describe('a sleeping player (phone gone) with a ball', () => {
    const reach = PLAYER_RADIUS + BALL_RADIUS;
    /** Where to stand, facing which way: [name, x, y, facing], for a team on a court closed `closed` steps. */
    const spots = (team: Team, closed: number): [string, number, number, number][] => {
      const back = team === 0 ? COURT.x + closed * CLOSE_STEP_PX : COURT.x + COURT.w - closed * CLOSE_STEP_PX;
      const inward = team === 0 ? 1 : -1;
      const toBack = team === 0 ? Math.PI : 0;
      const toLine = team === 0 ? 0 : Math.PI;
      const top = COURT.y + PLAYER_RADIUS;
      const bottom = COURT.y + COURT.h - PLAYER_RADIUS;
      const mid = (back + MID_X) / 2;
      return [
        ['the start spot', back + inward * 90, top + 100, toLine],
        ['the bench-return spot', back + inward * (PLAYER_RADIUS + 24), midY, toLine],
        ['the back wall', back + inward * PLAYER_RADIUS, midY + 120, toLine],
        ['the top wall', mid, top, Math.PI / 2],
        ['the bottom wall', mid, bottom, -Math.PI / 2],
        ['the centre line', MID_X - inward * PLAYER_RADIUS, midY - 120, toBack],
        ['a back corner', back + inward * PLAYER_RADIUS, top, toLine + (team === 0 ? 1 : -1) * Math.PI / 4],
        ['the middle of the half', mid, midY, toLine],
      ];
    };

    for (const team of [0, 1] as Team[]) {
      for (const closed of [0, 4]) {
        for (const [name, x, y, facing] of spots(team, closed)) {
          it(`drops it out of reach and never picks it up again: ${team === 0 ? 'left' : 'right'}, at ${name}${closed ? ', walls closed in' : ''}`, () => {
            const { world, log, clock } = makeWorld();
            for (let k = 0; k < closed; k++) world.closeStep();
            const d = world.addDodger('d', team, x, y);
            d.facing = facing;
            const ball = world.addBall(0, 0);
            world.give(d, ball, clock.now);
            d.asleep = true;
            // As the host runs it: the stick at rest, the ball let go after 3 s.
            for (let i = 0; i < 10 * 60; i++) {
              world.move(d, 0, 0, STEP_SECONDS, clock.now);
              if (d.ball && clock.now >= 3000) world.dropBall(d);
              clock.tick();
            }
            expect(d.ball).toBeNull();
            expect(ball.state).toBe('loose');
            expect(log.sounds).not.toContain('pickup');
            expect(Math.hypot(ball.x - d.x, ball.y - d.y)).toBeGreaterThan(reach);
            // On their own side, inside the court.
            expect(team === 0 ? ball.x <= MID_X : ball.x >= MID_X).toBe(true);
            expect(ball.y).toBeGreaterThanOrEqual(COURT.y + BALL_RADIUS);
            expect(ball.y).toBeLessThanOrEqual(COURT.y + COURT.h - BALL_RADIUS);
            // Awake again, they can walk over and take it.
            d.asleep = false;
            d.x = ball.x;
            d.y = ball.y;
            clock.tick();
            expect(d.ball).toBe(ball);
          });
        }
      }
    }

    it('never picks one up in their sleep, even standing on it; a teammate can', () => {
      const { world, clock } = makeWorld();
      const d = world.addDodger('d', 0, 640, midY);
      d.asleep = true;
      const ball = world.addBall(640, midY);
      clock.wait(500);
      expect(d.ball).toBeNull();
      const mate = world.addDodger('m', 0, 640, midY + 20);
      clock.tick();
      expect(mate.ball).toBe(ball);
    });
  });
});

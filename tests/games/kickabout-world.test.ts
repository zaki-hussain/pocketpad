import { describe, expect, it } from 'vitest';

import { dealSides, evenSides, lineUp, sideCounts } from '../../client/src/games/kickabout/teams.ts';
import {
  BALL_R,
  BOARD_BOUNCE,
  CENTRE,
  CENTRE_CIRCLE,
  CHARGE_MS,
  CHARGE_SLOW,
  DASH_COOLDOWN_MS,
  DASH_MS,
  DASH_SPEED,
  GOAL_DEPTH,
  GOAL_HALF,
  KICK_BUFFER_MS,
  KICK_GAP_MS,
  KICK_MAX,
  KICK_MIN,
  KICK_REACH,
  AIM_LEAN,
  BODY_HIT_MAX,
  PITCH,
  PLAYER_R,
  PLAYER_SPEED,
  World,
} from '../../client/src/games/kickabout/world.ts';
import type { Kicker, Side, WorldEvents } from '../../client/src/games/kickabout/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

/** Kick held for `heldMs` as the world saw it, then let go now. */
function release(t: ReturnType<typeof world>, k: Kicker, heldMs: number): boolean {
  if (heldMs > 0) t.w.press(k, t.now - heldMs);
  return t.w.release(k, t.now);
}

const DT = 1 / 60;
const STEP = 1000 / 60;

function world() {
  const heard = {
    kicks: [] as { id: string; charge: number }[],
    dashes: [] as string[],
    shoves: [] as { id: string; by: string }[],
    bounces: [] as { speed: number; post: boolean }[],
    saves: [] as string[],
    goals: [] as { into: Side; by: string | null; own: boolean }[],
  };
  const events: WorldEvents = {
    kick: (k, charge) => void heard.kicks.push({ id: k.id, charge }),
    dash: (k) => void heard.dashes.push(k.id),
    shove: (k, by) => void heard.shoves.push({ id: k.id, by: by.id }),
    bounce: (speed, post) => void heard.bounces.push({ speed, post }),
    save: (k) => void heard.saves.push(k.id),
    goal: (into, by, own) => void heard.goals.push({ into, by: by?.id ?? null, own }),
  };
  const w = new World(events);
  let now = 0;
  return {
    w,
    heard,
    get now() {
      return now;
    },
    /** Moves time on, the sticks held as they are. */
    run(ms: number, each?: () => void): void {
      const steps = Math.round(ms / STEP);
      for (let i = 0; i < steps; i++) {
        now += STEP;
        each?.();
        w.step(DT, now);
      }
    },
    /** Puts the ball somewhere, moving or still. */
    ball(x: number, y: number, vx = 0, vy = 0): void {
      Object.assign(w.ball, { x, y, vx, vy });
    },
  };
}

const speedOf = (b: { vx: number; vy: number }): number => Math.hypot(b.vx, b.vy);
/** A player standing just behind the ball, facing it. */
function behind(t: ReturnType<typeof world>, id: string, side: Side, dir: 1 | -1 = 1): Kicker {
  const k = t.w.addKicker(id, side, t.w.ball.x - dir * (PLAYER_R + BALL_R + 8), t.w.ball.y);
  t.w.steer(k, dir * 0.01, 0);
  k.faceX = dir;
  k.faceY = 0;
  return k;
}

describe('Kickabout players', () => {
  it('run where the stick points, up to top speed, and stop when it rests', () => {
    const t = world();
    const k = t.w.addKicker('a', 'left', 600, 500);
    t.w.steer(k, 1, 0);
    t.run(1000);
    expect(k.vx).toBeCloseTo(PLAYER_SPEED, 0);
    expect(k.x).toBeGreaterThan(600 + PLAYER_SPEED * 0.8);
    t.w.steer(k, 0, 0);
    t.run(400);
    expect(speedOf(k)).toBe(0);
    // A stick pushed past its rim reads as full.
    t.w.steer(k, 0, 3);
    t.run(1000);
    expect(k.vy).toBeCloseTo(PLAYER_SPEED, 0);
  });

  it('stay inside the boards, corners too, and never enter a goal', () => {
    const t = world();
    const k = t.w.addKicker('a', 'left', CENTRE.x, CENTRE.y);
    for (const [x, y] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [-1, -1],
      [1, 1],
    ] as const) {
      t.w.steer(k, x, y);
      t.run(5000);
      expect(k.x).toBeGreaterThanOrEqual(PITCH.x + PLAYER_R - 0.01);
      expect(k.x).toBeLessThanOrEqual(PITCH.x + PITCH.w - PLAYER_R + 0.01);
      expect(k.y).toBeGreaterThanOrEqual(PITCH.y + PLAYER_R - 0.01);
      expect(k.y).toBeLessThanOrEqual(PITCH.y + PITCH.h - PLAYER_R + 0.01);
    }
    // A rounded corner: further from the corner itself than a square one would allow.
    expect(Math.hypot(k.x - (PITCH.x + PITCH.w), k.y - (PITCH.y + PITCH.h))).toBeGreaterThan(PLAYER_R * Math.SQRT2 + 10);
  });

  it('run slower while charging a kick', () => {
    const t = world();
    const k = t.w.addKicker('a', 'left', 600, 500);
    t.w.press(k, t.now);
    t.w.steer(k, 1, 0);
    t.run(1000);
    expect(k.vx).toBeCloseTo(PLAYER_SPEED * CHARGE_SLOW, 0);
    expect(t.w.charge(k, t.now)).toBe(1);
  });

  it('dash in a short burst, then wait for the cooldown', () => {
    const t = world();
    const k = t.w.addKicker('a', 'left', 400, 500);
    t.w.steer(k, 0, 1);
    expect(t.w.dash(k, t.now)).toBe(true);
    const y0 = k.y;
    t.run(DASH_MS);
    expect(k.y - y0).toBeCloseTo(DASH_SPEED * (DASH_MS / 1000), -1);
    expect(t.heard.dashes).toEqual(['a']);
    t.run(300);
    expect(speedOf(k)).toBeLessThanOrEqual(PLAYER_SPEED + 1);
    expect(t.w.dash(k, t.now)).toBe(false);
    t.run(DASH_COOLDOWN_MS - 300 - DASH_MS + 20);
    expect(t.w.dash(k, t.now)).toBe(true);
    expect(t.heard.dashes).toEqual(['a', 'a']);
  });

  it('dash the way they face when the stick rests', () => {
    const t = world();
    const k = t.w.addKicker('a', 'right', 1000, 500);
    t.w.steer(k, 0, 0);
    t.w.dash(k, t.now);
    t.run(DASH_MS);
    expect(k.x).toBeLessThan(1000 - 100);
  });

  it('shove whoever a dash runs into a short way, the dash spent on the hit, and push each other aside otherwise', () => {
    const t = world();
    const a = t.w.addKicker('a', 'left', 600, 500);
    const b = t.w.addKicker('b', 'right', 600 + PLAYER_R * 2 + 60, 500);
    const b0 = b.x;
    t.w.steer(a, 1, 0);
    t.w.dash(a, t.now);
    t.run(100);
    expect(t.heard.shoves).toEqual([{ id: 'b', by: 'a' }]);
    expect(b.vx).toBeGreaterThan(200);
    expect(a.vx).toBeLessThan(PLAYER_SPEED);
    t.w.steer(a, 0, 0);
    t.run(1500);
    // Knocked aside, not carried off.
    expect(b.x - b0).toBeGreaterThan(40);
    expect(b.x - b0).toBeLessThan(160);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(PLAYER_R * 2 - 0.5);
  });

  it('a lone dash goes a short way, then brakes back to running speed', () => {
    const t = world();
    const k = t.w.addKicker('a', 'left', 400, 500);
    k.faceX = 0;
    k.faceY = 1;
    t.w.dash(k, t.now);
    t.run(1500);
    expect(k.y - 500).toBeGreaterThan(150);
    expect(k.y - 500).toBeLessThan(240);
    // Stick held: a dash gains a little over running.
    const u = world();
    const j = u.w.addKicker('a', 'left', 400, 300);
    const r = u.w.addKicker('b', 'left', 800, 300);
    u.w.steer(j, 0, 1);
    u.w.steer(r, 0, 1);
    u.run(300);
    u.w.dash(j, u.now);
    u.run(600);
    expect(j.y - r.y).toBeGreaterThan(60);
    expect(j.y - r.y).toBeLessThan(140);
  });

  it('a dash or a run into a still ball sends it on slower than a tap kick', () => {
    const t = world();
    t.ball(800, 500);
    const k = t.w.addKicker('a', 'left', 800 - 200, 500);
    t.w.steer(k, 1, 0);
    t.w.dash(k, t.now);
    t.run(400);
    expect(t.w.ball.vx).toBeGreaterThan(300);
    expect(speedOf(t.w.ball)).toBeLessThanOrEqual(BODY_HIT_MAX + 1);
    expect(BODY_HIT_MAX).toBeLessThan(KICK_MIN);
    // A fast ball off a body keeps its pace, no more.
    const u = world();
    u.ball(800, 500, -1500, 0);
    u.w.addKicker('a', 'left', 800 - 200, 500);
    u.run(300);
    expect(u.w.ball.vx).toBeGreaterThan(0);
    expect(speedOf(u.w.ball)).toBeLessThanOrEqual(1500);
  });
});

describe('Kickabout kicks', () => {
  it('take their power from the charge the world saw, not from how long the phone held', () => {
    const t = world();
    t.ball(800, 500);
    const k = behind(t, 'a', 'left');
    // Let go with no press seen (held through a pause or a goal break): a tap.
    expect(t.w.release(k, t.now)).toBe(true);
    expect(speedOf(t.w.ball)).toBeCloseTo(KICK_MIN, 0);
    // A press seen, then a shove: the charge is knocked out.
    const u = world();
    u.ball(800, 500);
    const j = behind(u, 'a', 'left');
    const bully = u.w.addKicker('b', 'right', j.x, j.y - PLAYER_R * 2 - 50);
    u.w.press(j, u.now);
    u.run(CHARGE_MS / 2);
    expect(u.w.charge(j, u.now)).toBeGreaterThan(0.4);
    u.w.steer(bully, 0, 1);
    u.w.dash(bully, u.now);
    u.run(100);
    expect(u.heard.shoves).toEqual([{ id: 'a', by: 'b' }]);
    expect(j.chargeFrom).toBeNull();
    expect(u.w.charge(j, u.now)).toBe(0);
  });

  it('kick a tap softly and a full charge hard, in between in proportion', () => {
    for (const [held, power] of [
      [0, KICK_MIN],
      [CHARGE_MS / 2, (KICK_MIN + KICK_MAX) / 2],
      [CHARGE_MS, KICK_MAX],
      [CHARGE_MS * 3, KICK_MAX],
    ] as const) {
      const t = world();
      t.ball(800, 500);
      const k = behind(t, 'a', 'left');
      expect(release(t, k, held)).toBe(true);
      expect(speedOf(t.w.ball)).toBeCloseTo(power, 0);
      expect(t.w.ball.vx).toBeGreaterThan(0);
      expect(t.heard.kicks).toEqual([{ id: 'a', charge: Math.min(1, held / CHARGE_MS) }]);
    }
  });

  it('kicks mostly where the stick points, turned from the foot-to-ball line', () => {
    const t = world();
    t.ball(800, 500);
    // Ball straight ahead, stick up: it goes mostly up.
    const k = t.w.addKicker('a', 'left', 800 - KICK_REACH + 4, 500);
    k.faceX = 0;
    k.faceY = -1;
    release(t, k, 0);
    const angle = Math.atan2(t.w.ball.vy, t.w.ball.vx);
    expect(angle).toBeCloseTo(-(Math.PI / 2) * AIM_LEAN, 2);
    // A ball a little off to one side goes where the stick points, near enough.
    const v = world();
    v.ball(800, 520);
    const m = v.w.addKicker('a', 'left', 800 - KICK_REACH + 10, 500);
    m.faceX = 1;
    m.faceY = 0;
    release(v, m, 0);
    expect(Math.abs(Math.atan2(v.w.ball.vy, v.w.ball.vx))).toBeLessThan(0.1);
    // Ball behind, facing away: it still leaves the foot, never into the player.
    const u = world();
    u.ball(800, 500);
    const j = u.w.addKicker('a', 'left', 800 + PLAYER_R + BALL_R + 4, 500);
    j.faceX = 1;
    j.faceY = 0;
    release(u, j, 0);
    expect(u.w.ball.vx).toBeLessThan(0);
  });

  it('holds a loose ball at the foot while charging, so turning to aim keeps it in reach', () => {
    const t = world();
    t.ball(800, 500);
    const k = behind(t, 'a', 'left');
    t.w.press(k, t.now);
    // Turn round: down, then back the other way, then up.
    for (const [x, y] of [
      [0, 1],
      [-1, 0],
      [0, -1],
    ] as const) {
      t.w.steer(k, x, y);
      t.run(250, () => {
        expect(Math.hypot(t.w.ball.x - k.x, t.w.ball.y - k.y)).toBeLessThanOrEqual(KICK_REACH);
      });
    }
    expect(t.w.ball.heldBy).toBe('a');
    expect(t.w.release(k, t.now)).toBe(true);
    // Mostly the way the stick points (up).
    expect(t.w.ball.vy).toBeLessThan(-Math.abs(t.w.ball.vx));
    expect(t.w.ball.heldBy).toBeNull();
    expect(t.heard.kicks[0]!.charge).toBeCloseTo(750 / CHARGE_MS, 1);
  });

  it('lets a fast ball past a charger, and lets go of a held ball when Kick is let go without a kick', () => {
    const t = world();
    t.ball(800, 500, -1400, 0);
    const k = t.w.addKicker('a', 'left', 800 - 60, 560);
    t.w.press(k, t.now);
    t.run(50);
    expect(t.w.ball.heldBy).toBeNull();
    const u = world();
    u.ball(800, 500);
    const j = behind(u, 'a', 'left');
    u.w.press(j, u.now);
    u.run(100);
    expect(u.w.ball.heldBy).toBe('a');
    u.w.letGo(j);
    expect(u.w.ball.heldBy).toBeNull();
  });

  it('does nothing out of reach, but lands a kick let go just before the ball arrives', () => {
    const t = world();
    t.ball(800, 500);
    const k = t.w.addKicker('a', 'left', 800 - KICK_REACH - 60, 500);
    expect(release(t, k, 0)).toBe(false);
    t.run(KICK_BUFFER_MS + 50);
    expect(t.heard.kicks).toHaveLength(0);
    // Now let go early with the ball rolling in.
    t.run(KICK_GAP_MS);
    t.ball(k.x + KICK_REACH + 40, 500, -500, 0);
    expect(release(t, k, 0)).toBe(false);
    t.run(KICK_BUFFER_MS);
    expect(t.heard.kicks).toHaveLength(1);
    expect(t.w.ball.vx).toBeGreaterThan(0);
  });

  it('lets one player kick only so often', () => {
    const t = world();
    t.ball(800, 500);
    const k = behind(t, 'a', 'left');
    expect(release(t, k, 0)).toBe(true);
    t.ball(800, 500);
    k.x = 800 - KICK_REACH + 4;
    t.run(KICK_GAP_MS / 2);
    t.ball(800, 500);
    expect(release(t, k, 0)).toBe(false);
    t.run(KICK_GAP_MS);
    t.ball(800, 500);
    k.x = 800 - KICK_REACH + 4;
    k.y = 500;
    expect(release(t, k, 0)).toBe(true);
  });

  it('ignores kicks and dashes between a goal and the kick-off', () => {
    const t = world();
    t.ball(800, 500);
    const k = behind(t, 'a', 'left');
    t.w.live = false;
    expect(release(t, k, 0)).toBe(false);
    expect(t.w.dash(k, t.now)).toBe(false);
  });
});

describe('Kickabout ball', () => {
  it('slows down by itself and stops', () => {
    const t = world();
    t.ball(400, 300, KICK_MAX, 0);
    t.run(200);
    const early = speedOf(t.w.ball);
    expect(early).toBeLessThan(KICK_MAX);
    t.run(12_000);
    expect(speedOf(t.w.ball)).toBe(0);
  });

  it('bounces off the boards, keeping most of its speed', () => {
    const t = world();
    t.ball(CENTRE.x, PITCH.y + 100, 0, -800);
    t.run(200);
    expect(t.w.ball.vy).toBeGreaterThan(0);
    expect(t.w.ball.vy).toBeGreaterThan(800 * BOARD_BOUNCE * 0.75);
    expect(t.heard.bounces.length).toBeGreaterThan(0);
    // Beside a goal, the end boards bounce it back too.
    const u = world();
    u.ball(PITCH.x + 100, PITCH.y + 200, -900, 0);
    u.run(300);
    expect(u.w.ball.vx).toBeGreaterThan(0);
    expect(u.heard.goals).toHaveLength(0);
  });

  it('springs off a post', () => {
    const t = world();
    t.ball(PITCH.x + 120, CENTRE.y - GOAL_HALF, -900, 0);
    t.run(300);
    expect(t.heard.bounces.some((b) => b.post)).toBe(true);
    expect(t.w.ball.vx).toBeGreaterThan(0);
  });

  it('is pushed along by a running player', () => {
    const t = world();
    t.ball(800, 500);
    const k = t.w.addKicker('a', 'left', 650, 500);
    t.w.steer(k, 1, 0);
    t.run(1500);
    expect(t.w.ball.x).toBeGreaterThan(k.x);
    expect(t.w.ball.x).toBeGreaterThan(1100);
    expect(t.w.ball.lastId).toBe('a');
  });

  it('never leaves the pitch or the nets in a long scramble', () => {
    const t = world();
    const random = createRandom(11);
    const players = Array.from({ length: 12 }, (_, i) =>
      t.w.addKicker(`p${i}`, i % 2 === 0 ? 'left' : 'right', random.float(PITCH.x + 50, PITCH.x + PITCH.w - 50), random.float(PITCH.y + 50, PITCH.y + PITCH.h - 50)),
    );
    for (let s = 0; s < 120; s++) {
      for (const k of players) {
        const a = random.angle();
        t.w.steer(k, Math.cos(a), Math.sin(a));
        if (random.chance(0.3)) release(t, k, random.float(0, CHARGE_MS));
        if (random.chance(0.1)) t.w.dash(k, t.now);
      }
      // Now and then a hard shot somewhere, so the posts and nets are tested too.
      if (random.chance(0.4)) {
        const a = random.angle();
        Object.assign(t.w.ball, { vx: Math.cos(a) * KICK_MAX, vy: Math.sin(a) * KICK_MAX });
      }
      t.run(500, () => {
        const b = t.w.ball;
        expect(b.y).toBeGreaterThanOrEqual(PITCH.y + BALL_R - 0.5);
        expect(b.y).toBeLessThanOrEqual(PITCH.y + PITCH.h - BALL_R + 0.5);
        expect(b.x).toBeGreaterThanOrEqual(PITCH.x - GOAL_DEPTH + BALL_R - 0.5);
        expect(b.x).toBeLessThanOrEqual(PITCH.x + PITCH.w + GOAL_DEPTH - BALL_R + 0.5);
        if (b.x < PITCH.x || b.x > PITCH.x + PITCH.w) expect(Math.abs(b.y - CENTRE.y)).toBeLessThanOrEqual(GOAL_HALF);
      });
      if (t.w.ball.inGoal) t.w.resetBall();
    }
    expect(t.heard.goals.length).toBeGreaterThan(0);
  });
});

describe('Kickabout goals and saves', () => {
  it('scores when the whole ball crosses the line between the posts, and keeps it in the net', () => {
    const t = world();
    t.ball(PITCH.x + PITCH.w - 300, CENTRE.y);
    const k = behind(t, 'a', 'left');
    release(t, k, CHARGE_MS);
    t.run(1000);
    expect(t.heard.goals).toEqual([{ into: 'right', by: 'a', own: false }]);
    expect(t.w.ball.inGoal).toBe('right');
    expect(t.w.live).toBe(false);
    t.run(3000);
    expect(t.w.ball.x).toBeGreaterThan(PITCH.x + PITCH.w + BALL_R - 0.5);
    expect(t.heard.goals).toHaveLength(1);
  });

  it('counts an own goal against the side that put it in', () => {
    const t = world();
    t.ball(PITCH.x + 300, CENTRE.y);
    const k = behind(t, 'a', 'left', -1);
    release(t, k, CHARGE_MS);
    t.run(1000);
    expect(t.heard.goals).toEqual([{ into: 'left', by: 'a', own: true }]);
  });

  it('scores into either goal from any angle, the same', () => {
    for (const side of ['left', 'right'] as const) {
      for (const dy of [-GOAL_HALF + BALL_R + 12, 0, GOAL_HALF - BALL_R - 12]) {
        const t = world();
        const dir = side === 'right' ? 1 : -1;
        t.ball(CENTRE.x + dir * 500, CENTRE.y + dy, dir * 1500, 0);
        t.run(1500);
        expect(t.heard.goals.map((g) => g.into)).toEqual([side]);
      }
    }
  });

  it('counts a save when a defender stops a shot that was going in, and not a wide one', () => {
    const t = world();
    const shooter = t.w.addKicker('s', 'right', PITCH.x + 700, CENTRE.y);
    const keeper = t.w.addKicker('k', 'left', PITCH.x + 120, CENTRE.y);
    t.ball(PITCH.x + 640, CENTRE.y);
    shooter.faceX = -1;
    // The keeper steps up to it.
    t.w.steer(keeper, 1, 0);
    release(t, shooter, CHARGE_MS / 2);
    t.run(600);
    expect(t.heard.saves).toEqual(['k']);
    expect(t.heard.goals).toHaveLength(0);
    expect(t.w.ball.lastId).toBe('k');

    // Charging a kick as it comes counts too.
    const c = world();
    const s3 = c.w.addKicker('s', 'right', PITCH.x + 700, CENTRE.y);
    const k3 = c.w.addKicker('k', 'left', PITCH.x + 120, CENTRE.y);
    c.ball(PITCH.x + 640, CENTRE.y);
    s3.faceX = -1;
    c.w.press(k3, c.now);
    release(c, s3, CHARGE_MS / 2);
    c.run(600);
    expect(c.heard.saves).toEqual(['k']);

    // Standing still in the way is no save.
    const v = world();
    const s4 = v.w.addKicker('s', 'right', PITCH.x + 700, CENTRE.y);
    v.w.addKicker('k', 'left', PITCH.x + 120, CENTRE.y);
    v.ball(PITCH.x + 640, CENTRE.y);
    s4.faceX = -1;
    release(v, s4, CHARGE_MS / 2);
    v.run(600);
    expect(v.heard.saves).toHaveLength(0);
    expect(v.heard.goals).toHaveLength(0);

    // Well wide of the post: the same block is no save.
    const u = world();
    const s2 = u.w.addKicker('s', 'right', PITCH.x + 700, PITCH.y + 120);
    const k2 = u.w.addKicker('k', 'left', PITCH.x + 300, PITCH.y + 120);
    u.ball(PITCH.x + 640, PITCH.y + 120);
    s2.faceX = -1;
    u.w.steer(k2, 1, 0);
    release(u, s2, CHARGE_MS / 2);
    u.run(600);
    expect(u.heard.saves).toHaveLength(0);
  });
});

describe('Kickabout sides', () => {
  it('lines each side up with its nearest player the same distance from the ball, whatever the numbers', () => {
    const nearest = (side: Side, n: number): number => Math.min(...lineUp(side, n).map((p) => Math.hypot(p.x - CENTRE.x, p.y - CENTRE.y)));
    const d = nearest('left', 1);
    for (let n = 1; n <= 6; n++) {
      for (const side of ['left', 'right'] as const) {
        expect(nearest(side, n)).toBeCloseTo(d, -1);
        expect(nearest(side, n)).toBeGreaterThan(CENTRE_CIRCLE + PLAYER_R);
      }
    }
  });

  it('deals players into even sides, the odd one on the left', () => {
    expect(sideCounts(dealSides(['a', 'b', 'c', 'd']))).toEqual({ left: 2, right: 2 });
    expect(sideCounts(dealSides(['a', 'b', 'c']))).toEqual({ left: 2, right: 1 });
    expect(sideCounts(dealSides(Array.from({ length: 12 }, (_, i) => `p${i}`)))).toEqual({ left: 6, right: 6 });
  });

  it('evens out sides, moving the listed players first', () => {
    const sides = { a: 'left', b: 'left', c: 'left', d: 'left', e: 'right' } as Record<string, Side>;
    const moved = evenSides(sides, ['c', 'e', 'a']);
    expect(moved).toEqual(['c']);
    expect(sideCounts(sides)).toEqual({ left: 3, right: 2 });
    // Nobody listed: the last players move first.
    const all = { a: 'right', b: 'right', c: 'right', d: 'right' } as Record<string, Side>;
    expect(evenSides(all)).toEqual(['d', 'c']);
    expect(sideCounts(all)).toEqual({ left: 2, right: 2 });
    // Already even within one: nothing moves.
    expect(evenSides({ a: 'left', b: 'left', c: 'right' })).toEqual([]);
  });

  it('lines each side up on its own half, mirrored, clear of the centre circle and of each other', () => {
    for (let n = 1; n <= 12; n++) {
      const left = lineUp('left', n);
      const right = lineUp('right', n);
      expect(left).toHaveLength(n);
      left.forEach((p, i) => {
        expect(p.x).toBeGreaterThan(PITCH.x + PLAYER_R);
        expect(p.x).toBeLessThan(CENTRE.x - PLAYER_R);
        expect(p.y).toBeGreaterThan(PITCH.y + PLAYER_R);
        expect(p.y).toBeLessThan(PITCH.y + PITCH.h - PLAYER_R);
        expect(right[i]!.x).toBeCloseTo(2 * CENTRE.x - p.x, 6);
        expect(right[i]!.y).toBeCloseTo(p.y, 6);
        if (n <= 6) expect(Math.hypot(p.x - CENTRE.x, p.y - CENTRE.y)).toBeGreaterThan(CENTRE_CIRCLE + PLAYER_R);
        for (const q of left.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(PLAYER_R * 2);
      });
    }
  });
});

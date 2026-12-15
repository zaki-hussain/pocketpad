import { describe, expect, it } from 'vitest';

import { CROWN_SIZE } from '../../client/src/games/crown-grab/art.ts';
import { CENTRE, CLOCK, CORNER, COURTS, FLOOR, START_RADIUS, courtFor, startSpots } from '../../client/src/games/crown-grab/courts.ts';
import type { Court } from '../../client/src/games/crown-grab/courts.ts';
import game, { FINAL_STRETCH_MS, ROUNDS, ROUND_MS } from '../../client/src/games/crown-grab/host.ts';
import type { Saved } from '../../client/src/games/crown-grab/host.ts';
import {
  CROWN_LIFT,
  CROWN_ZONE_R,
  DAZE_MS,
  DROP_PX,
  FINAL_PACE,
  GRACE_BASE_MS,
  HEAVY_PACE,
  HOLD_PACE,
  LEADER_PACE,
  ROBBED_DAZE_MS,
  RUNNER_RADIUS,
  RUN_SPEED,
  SHOVE_COOLDOWN_MS,
  TRAIL_GRACE_FULL_MS,
  TRAIL_GRACE_MAX,
  World,
} from '../../client/src/games/crown-grab/world.ts';
import type { Runner } from '../../client/src/games/crown-grab/world.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const DT = 1 / 60;
const STEP = 1000 / 60;
const OPEN: Court = { id: 'hall', obstacles: [] };

// ---------------------------------------------------------------------------
// The courtyards
// ---------------------------------------------------------------------------

describe('Crown Grab courtyards', () => {
  it('has one per round, each mirrored both ways', () => {
    expect(COURTS.map((c) => c.id)).toEqual(['hall', 'garden', 'court']);
    expect(courtFor(1).id).toBe('hall');
    expect(courtFor(3).id).toBe('court');
    for (const court of COURTS) {
      const keys = new Set(court.obstacles.map((o) => (o.shape === 'circle' ? `c${o.x},${o.y}` : `r${o.x + o.w / 2},${o.y + o.h / 2}`)));
      for (const o of court.obstacles) {
        const cx = o.shape === 'circle' ? o.x : o.x + o.w / 2;
        const cy = o.shape === 'circle' ? o.y : o.y + o.h / 2;
        const tag = o.shape === 'circle' ? 'c' : 'r';
        expect(keys.has(`${tag}${2 * CENTRE.x - cx},${cy}`)).toBe(true);
        expect(keys.has(`${tag}${cx},${2 * CENTRE.y - cy}`)).toBe(true);
      }
    }
  });

  it('starts everyone the same distance from the crown, clear of every obstacle, at every count', () => {
    for (const court of COURTS) {
      const world = new World(court, { took() {}, shoved() {}, sound() {} });
      for (let n = 2; n <= 12; n++) {
        const spots = startSpots(n);
        for (const s of spots) {
          expect(Math.hypot(s.x - CENTRE.x, s.y - CENTRE.y)).toBeCloseTo(START_RADIUS, 6);
          expect(world.open(s, RUNNER_RADIUS + 20)).toBe(true);
        }
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(RUNNER_RADIUS * 4);
      }
      // The straight line from every start spot to the crown is clear.
      for (const s of startSpots(12)) {
        for (let k = 0; k <= 1; k += 0.05) {
          expect(world.open({ x: s.x + (CENTRE.x - s.x) * k, y: s.y + (CENTRE.y - s.y) * k }, RUNNER_RADIUS)).toBe(true);
        }
      }
    }
  });

  it('leaves room for a runner between every obstacle and the wall', () => {
    for (const court of COURTS) {
      for (const o of court.obstacles) {
        if (o.look === 'corner') continue;
        const box = o.shape === 'circle' ? { x: o.x - o.r, y: o.y - o.r, w: o.r * 2, h: o.r * 2 } : o;
        const gaps = [box.x - FLOOR.x, FLOOR.x + FLOOR.w - (box.x + box.w), box.y - FLOOR.y, FLOOR.y + FLOOR.h - (box.y + box.h)];
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(RUNNER_RADIUS * 2 + 12);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

function makeWorld(n = 2, court: Court = OPEN) {
  const took: { id: string; from: string | null }[] = [];
  const shoved: { id: string; by: string }[] = [];
  const sounds: string[] = [];
  const world = new World(court, {
    took: (r, from) => took.push({ id: r.id, from: from?.id ?? null }),
    shoved: (r, by) => shoved.push({ id: r.id, by: by.id }),
    sound: (name) => sounds.push(name),
  });
  const runners = Array.from({ length: n }, (_, i) => world.add(`p${i + 1}`));
  world.startRound(court, runners, 0);
  let now = 0;
  const clock = {
    get now() {
      return now;
    },
    /** Steps the world, calling `each` first in every frame. */
    run(ms: number, each?: () => void, live = true): void {
      for (let t = 0; t < ms - 1e-6; t += STEP) {
        each?.();
        now += STEP;
        world.step(DT, now, live);
      }
    },
  };
  return { world, runners, took, shoved, sounds, clock };
}

/** Puts a runner somewhere, standing still, facing `facing`. */
function put(r: Runner, x: number, y: number, facing = 0): void {
  r.x = x;
  r.y = y;
  r.vx = 0;
  r.vy = 0;
  r.facing = facing;
}

/** Gives the crown to `r`: stands it on the cushion for a step. */
function crownTo(w: ReturnType<typeof makeWorld>, r: Runner): void {
  put(r, CENTRE.x, CENTRE.y);
  w.clock.run(STEP);
  expect(w.world.crown.holder).toBe(r);
}

describe('Crown Grab world', () => {
  it('never lets a runner stand where its crown would reach under the HUD clock', () => {
    // The heaviest crown, with its band, bob and tilt: how far it reaches either side and above.
    const heavy = CROWN_SIZE * 1.6;
    const side = heavy / 2 + 14;
    const above = CROWN_LIFT + (heavy - CROWN_SIZE) * 0.35 + heavy * 0.35 + 3 + 14;
    for (const court of COURTS) {
      const ends: Runner[] = [];
      for (let k = 0; k <= 8; k++) {
        const w = makeWorld(2, court);
        const [a] = w.runners as [Runner];
        // From below and to the left of the corner, running up and right at every angle.
        put(a, FLOOR.x + FLOOR.w - 300 + k * 30, FLOOR.y + 300 - k * 25);
        const angle = -Math.PI / 2 + (k / 8) * (Math.PI / 2);
        w.world.steer(a, Math.cos(angle), Math.sin(angle));
        w.clock.run(3000, () => {
          const clear = a.x + side <= CLOCK.x || a.y - above >= CLOCK.y + CLOCK.h;
          expect(clear, `${court.id} ${a.x.toFixed(0)},${a.y.toFixed(0)}`).toBe(true);
        });
        ends.push(a);
      }
      // Runners did get right up to the corner: stopped by it along the top wall and along the side wall.
      expect(ends.some((r) => r.y < FLOOR.y + RUNNER_RADIUS + 1 && r.x > FLOOR.x + FLOOR.w - CORNER.w - RUNNER_RADIUS - 1)).toBe(true);
      expect(ends.some((r) => r.x > FLOOR.x + FLOOR.w - RUNNER_RADIUS - 1 && r.y < FLOOR.y + CORNER.h + RUNNER_RADIUS + 1)).toBe(true);
    }
  });

  it('runs where the stick points, at running speed, and stays put at rest', () => {
    const w = makeWorld();
    const [a, b] = w.runners as [Runner, Runner];
    put(a, 600, 400);
    put(b, 1400, 800);
    w.world.steer(a, 1, 0);
    w.clock.run(1000);
    expect(a.x - 600).toBeGreaterThan(RUN_SPEED * 0.85);
    expect(a.x - 600).toBeLessThan(RUN_SPEED * 1.01);
    expect(a.facing).toBeCloseTo(0);
    expect(b.x).toBe(1400);
    expect(b.y).toBe(800);
  });

  it('keeps runners on the floor and out of pillars', () => {
    const w = makeWorld(2, courtFor(1));
    const [a] = w.runners as [Runner];
    put(a, FLOOR.x + 100, CENTRE.y + 60);
    w.world.steer(a, -1, 0);
    w.clock.run(1000);
    expect(a.x).toBeCloseTo(FLOOR.x + RUNNER_RADIUS, 3);
    put(a, CENTRE.x + 100, FLOOR.y + 100);
    w.world.steer(a, 0, -1);
    w.clock.run(1000);
    expect(a.y).toBeCloseTo(FLOOR.y + RUNNER_RADIUS, 3);
    // And out of the walled-off corners.
    put(a, FLOOR.x + 200, FLOOR.y + 100);
    w.world.steer(a, -1, -1);
    w.clock.run(2000);
    expect(a.x > FLOOR.x + CORNER.w + RUNNER_RADIUS - 1 || a.y > FLOOR.y + CORNER.h + RUNNER_RADIUS - 1).toBe(true);
    const pillar = courtFor(1).obstacles[0]!;
    if (pillar.shape !== 'circle') throw new Error('hall starts with a pillar');
    put(a, pillar.x - 200, pillar.y);
    w.world.steer(a, 1, 0);
    w.clock.run(2000);
    expect(Math.hypot(a.x - pillar.x, a.y - pillar.y)).toBeGreaterThanOrEqual(pillar.r + RUNNER_RADIUS - 0.01);
  });

  it('gives the crown to the first to touch it, and a point a second while it counts', () => {
    const w = makeWorld();
    const [a, b] = w.runners as [Runner, Runner];
    expect(w.world.crown.holder).toBeNull();
    crownTo(w, a);
    expect(w.took).toEqual([{ id: 'p1', from: null }]);
    expect(w.sounds).toContain('pickup');
    w.clock.run(3000);
    expect(a.points).toBeGreaterThan(2990);
    expect(a.points).toBeLessThan(3040);
    expect(b.points).toBe(0);
    // Between rounds it does not count.
    w.clock.run(2000, undefined, false);
    expect(a.points).toBeLessThan(3040);
    expect(a.longest).toBeGreaterThan(2990);
  });

  it('passes the crown on a shove that lands on the holder; a bump without one takes nothing', () => {
    const w = makeWorld();
    const [a, b] = w.runners as [Runner, Runner];
    crownTo(w, a);
    w.clock.run(GRACE_BASE_MS + 100);
    // Walking into the holder.
    put(b, a.x - 200, a.y);
    w.world.steer(b, 1, 0);
    w.clock.run(1500);
    expect(w.world.crown.holder).toBe(a);
    w.world.steer(b, 0, 0);
    w.clock.run(300);
    // A shove.
    put(b, a.x - 90, a.y, 0);
    expect(w.world.shove(b, w.clock.now)).toBe(true);
    w.clock.run(200);
    expect(w.world.crown.holder).toBe(b);
    expect(w.took.at(-1)).toEqual({ id: 'p2', from: 'p1' });
    expect(b.steals).toBe(1);
    // The robbed holder is knocked back and dazed.
    expect(w.world.dazed(a, w.clock.now)).toBe(true);
    expect(a.dazedUntil - w.clock.now).toBeGreaterThan(ROBBED_DAZE_MS - 250);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(120);
    expect(w.world.shove(a, w.clock.now)).toBe(false);
  });

  it('protects a new holder for a grace, which grows with the player count', () => {
    const two = makeWorld(2);
    const [a, b] = two.runners as [Runner, Runner];
    expect(two.world.graceFor(a)).toBe(1000);
    expect(makeWorld(7).world.graceFor(a)).toBe(1500);
    expect(makeWorld(12).world.graceFor(a)).toBe(2000);

    crownTo(two, a);
    expect(two.world.inGrace(two.clock.now)).toBe(true);
    // The holder runs faster while it lasts.
    expect(two.world.paceOf(a, two.clock.now)).toBeGreaterThan(1.2);
    put(b, a.x - 80, a.y, 0);
    two.world.shove(b, two.clock.now);
    two.clock.run(200);
    expect(two.world.crown.holder).toBe(a);
    expect(two.sounds).toContain('bounce');
    expect(two.world.dazed(b, two.clock.now)).toBe(false);
    two.clock.run(1000);
    expect(two.world.inGrace(two.clock.now)).toBe(false);
    expect(two.world.paceOf(a, two.clock.now)).toBeLessThan(1);
  });

  it('grows the crown heavier the longer one runner keeps it, and resets it on a steal', () => {
    const w = makeWorld(3);
    const [a, b, c] = w.runners as [Runner, Runner, Runner];
    put(b, 300, 300);
    put(c, 1600, 900);
    crownTo(w, a);
    const t0 = w.world.crown.since;
    expect(w.world.holderPace(t0)).toBeCloseTo(HOLD_PACE);
    expect(w.world.holderPace(t0 + 5000)).toBeCloseTo(HOLD_PACE - 0.075);
    expect(w.world.holderPace(t0 + 10_000)).toBeCloseTo(HEAVY_PACE);
    expect(w.world.holderPace(t0 + 30_000)).toBeCloseTo(HEAVY_PACE);
    expect(w.world.weight(t0)).toBe(0);
    expect(w.world.weight(t0 + 10_000)).toBeGreaterThan(0.5);
    // Nobody leads yet with 2.9 s against 0 (the leader needs 3 s).
    w.clock.run(2900);
    expect(w.world.leader()).toBeNull();
    expect(w.world.holderPace(w.clock.now)).toBeGreaterThan(0.9);
    w.clock.run(400);
    expect(w.world.leader()).toBe(a);
  });

  it('makes the leader carry the crown at its heaviest, with half the grace', () => {
    const w = makeWorld(2);
    const [a, b] = w.runners as [Runner, Runner];
    a.points = 10_000;
    expect(w.world.leader()).toBe(a);
    expect(w.world.graceFor(a)).toBe(GRACE_BASE_MS / 2);
    expect(w.world.graceFor(b)).toBe(GRACE_BASE_MS);
    crownTo(w, a);
    expect(w.world.holderPace(w.clock.now)).toBeCloseTo(LEADER_PACE);
    expect(w.world.crown.graceMs).toBe(GRACE_BASE_MS / 2);
    // The final stretch: heavier still, a quarter of the grace.
    w.world.finalStretch = true;
    expect(w.world.holderPace(w.clock.now)).toBeCloseTo(FINAL_PACE);
    expect(w.world.weight(w.clock.now)).toBeCloseTo(1);
    expect(w.world.graceFor(a)).toBe(GRACE_BASE_MS / 4);
    // A trailing holder carries it as usual (and, far behind in the final stretch, gets a longer grace).
    w.clock.run(GRACE_BASE_MS);
    put(b, a.x - 80, a.y, 0);
    w.world.shove(b, w.clock.now);
    w.clock.run(100);
    expect(w.world.crown.holder).toBe(b);
    expect(w.world.holderPace(w.clock.now)).toBeCloseTo(HOLD_PACE, 1);
    expect(w.world.crown.graceMs).toBe(GRACE_BASE_MS * TRAIL_GRACE_MAX);
  });

  it('gives a holder behind the top score a longer grace in the final stretch, growing with the gap', () => {
    const w = makeWorld(3);
    const [a, b, c] = w.runners as [Runner, Runner, Runner];
    const grace = w.world.graceFor(b);
    a.points = 10_000;
    b.points = 0;
    c.points = 7_000;
    // Not before the final stretch.
    expect(w.world.trailBoost(b)).toBe(1);
    expect(w.world.graceFor(b)).toBe(grace);
    w.world.finalStretch = true;
    expect(w.world.trailBoost(b)).toBe(TRAIL_GRACE_MAX);
    expect(w.world.trailBoost(c)).toBeCloseTo(1 + ((TRAIL_GRACE_MAX - 1) * 3000) / TRAIL_GRACE_FULL_MS);
    expect(w.world.graceFor(b)).toBe(grace * TRAIL_GRACE_MAX);
    // The leader's own grace is cut, not lengthened.
    expect(w.world.graceFor(a)).toBe(grace / 4);
    // Taking it shows the boost, for the wider ring.
    crownTo(w, b);
    expect(w.world.crown.boost).toBe(TRAIL_GRACE_MAX);
    expect(w.world.crown.graceMs).toBe(grace * TRAIL_GRACE_MAX);
  });

  it('keeps everyone out from under the holder’s crown, and a shove that reaches the crown lands', () => {
    const w = makeWorld(2);
    const [a, b] = w.runners as [Runner, Runner];
    crownTo(w, a);
    w.clock.run(GRACE_BASE_MS + 100);
    // Walking down into the crown from above: kept off it, so it never sits over another face.
    put(b, a.x, a.y - 160);
    w.world.steer(b, 0, 1);
    w.clock.run(1000);
    expect(Math.hypot(b.x - a.x, b.y - (a.y - CROWN_LIFT))).toBeGreaterThanOrEqual(RUNNER_RADIUS + CROWN_ZONE_R - 1);
    expect(w.world.crown.holder).toBe(a);
    // A shove from above that reaches the crown before the body takes it.
    w.world.steer(b, 0, 0);
    put(b, a.x, a.y - CROWN_LIFT - CROWN_ZONE_R - RUNNER_RADIUS - 5, Math.PI / 2);
    expect(Math.hypot(b.x - a.x, b.y - a.y) - 2 * RUNNER_RADIUS).toBeGreaterThan(40);
    w.world.shove(b, w.clock.now);
    w.clock.run(STEP);
    expect(w.world.crown.holder).toBe(b);
  });

  it('bounces two shoves that meet head on: a clash, and the crown stays', () => {
    const w = makeWorld(2);
    const [a, b] = w.runners as [Runner, Runner];
    crownTo(w, a);
    w.clock.run(GRACE_BASE_MS + 100);
    put(a, 1000, 600, Math.PI);
    put(b, 900, 600, 0);
    w.world.shove(a, w.clock.now);
    w.world.shove(b, w.clock.now);
    w.clock.run(250);
    expect(w.world.crown.holder).toBe(a);
    expect(w.world.dazed(a, w.clock.now)).toBe(false);
    expect(w.world.dazed(b, w.clock.now)).toBe(false);
    expect(w.sounds).toContain('bounce');
    w.clock.run(300);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(80);
  });

  it('gives the crown to the closer of two shoves that land in the same step, whichever seat', () => {
    for (const closer of ['p2', 'p3']) {
      const w = makeWorld(3);
      const [a, b, c] = w.runners as [Runner, Runner, Runner];
      crownTo(w, a);
      w.clock.run(GRACE_BASE_MS + 100);
      put(a, CENTRE.x, CENTRE.y);
      put(b, CENTRE.x - (closer === 'p2' ? 58 : 65), CENTRE.y, 0);
      put(c, CENTRE.x + (closer === 'p3' ? 58 : 65), CENTRE.y, Math.PI);
      w.world.shove(b, w.clock.now);
      w.world.shove(c, w.clock.now);
      w.clock.run(STEP);
      expect(w.world.crown.holder?.id).toBe(closer);
      w.clock.run(300);
      expect(w.world.crown.holder?.id).toBe(closer);
    }
  });

  it('knocks back and dazes anyone else it lands on, and keeps a cooldown', () => {
    const w = makeWorld(2);
    const [a, b] = w.runners as [Runner, Runner];
    put(a, 600, 600, 0);
    put(b, 680, 600);
    expect(w.world.shove(a, w.clock.now)).toBe(true);
    w.clock.run(STEP * 2);
    expect(w.shoved).toEqual([{ id: 'p2', by: 'p1' }]);
    expect(w.sounds).toContain('push');
    expect(w.world.dazed(b, w.clock.now)).toBe(true);
    // Dazed: the stick does nothing.
    w.clock.run(300);
    const x = b.x;
    w.world.steer(b, -1, 0);
    w.clock.run(DAZE_MS - 350);
    expect(b.x).toBeGreaterThanOrEqual(x - 1);
    expect(b.x - 680).toBeGreaterThan(60);
    // Cooldown.
    expect(w.world.shove(a, w.clock.now)).toBe(false);
    w.clock.run(SHOVE_COOLDOWN_MS);
    expect(w.world.shove(a, w.clock.now)).toBe(true);
  });

  it('ignores a shove from behind', () => {
    const w = makeWorld(2);
    const [a, b] = w.runners as [Runner, Runner];
    put(a, 600, 600, 0);
    put(b, 545, 600);
    w.world.shove(a, w.clock.now);
    w.clock.run(200);
    expect(w.shoved).toEqual([]);
  });

  it('drops a sleeper’s crown beside them, where they cannot take it back', () => {
    const w = makeWorld(2);
    const [a, b] = w.runners as [Runner, Runner];
    put(b, 300, 300);
    crownTo(w, a);
    w.world.sleep(a, true, w.clock.now);
    const crown = w.world.crown;
    expect(crown.holder).toBeNull();
    expect(Math.hypot(crown.x - a.x, crown.y - a.y)).toBeCloseTo(DROP_PX, 0);
    put(a, crown.x, crown.y);
    w.clock.run(500);
    expect(crown.holder).toBeNull();
    // Back: it can be taken again.
    w.world.sleep(a, false, w.clock.now);
    w.clock.run(STEP);
    expect(crown.holder).toBe(a);
  });

  it('drops the crown where a removed holder stood', () => {
    const w = makeWorld(3);
    const [a] = w.runners as [Runner];
    crownTo(w, a);
    put(a, 700, 500);
    w.world.remove('p1', w.clock.now);
    expect(w.world.runners.map((r) => r.id)).toEqual(['p2', 'p3']);
    expect(w.world.crown.holder).toBeNull();
    expect(Math.hypot(w.world.crown.x - 700, w.world.crown.y - 500)).toBeLessThan(1);
  });
});

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

type Play = ReturnType<typeof playGame<Saved>>;

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(game, o);
  t.go();
  return t;
}

function status(t: Play, id: string): StatusPanelPart {
  const screen = t.screen(id)!;
  return (screen.template === 'gamepad' ? (screen as GamepadScreen).status : (screen as MessageScreen).status)!;
}

function shoveButton(t: Play, id: string): GamepadScreen['right'][number] {
  return (t.screen(id) as GamepadScreen).right[0]!;
}

const buzzes = (t: Play, id: string): unknown[] => t.link.to(id).filter((d) => d[0] === 'b').map((d) => d[1]);

/** Steers a player's stick towards a point, or lets go once there. */
function steerTo(t: Play, id: string, x: number, y: number): void {
  const a = t.avatarOf(id)!;
  const dx = x - a.x;
  const dy = y - a.y;
  const d = Math.hypot(dx, dy);
  if (d < 12) t.link.axis(id, 'move', 0, 0);
  else t.link.axis(id, 'move', dx / d, dy / d);
}

/** p1 runs for the crown and keeps it while nobody else moves. */
function p1Grabs(t: Play): void {
  if (status(t, 'p1').icon !== 'crown' && t.screen('p1')?.template === 'gamepad') steerTo(t, 'p1', CENTRE.x, CENTRE.y);
  else t.link.axis('p1', 'move', 0, 0);
}

describe('Crown Grab', () => {
  it('gives every phone a stick, Shove with its cooldown, and its points and place', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toHaveLength(1);
      expect(screen.right[0]).toMatchObject({ id: 'shove', label: 'Shove', icon: 'push', cooldownMs: SHOVE_COOLDOWN_MS });
      expect(screen.right[0]!.disabled).toBeUndefined();
      // Everyone level: nobody is first yet.
      expect(screen.status).toMatchObject({ score: 0 });
      expect(screen.status!.place).toBeUndefined();
      expect(screen.status!.icon).toBeUndefined();
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0 },
      { playerId: 'p2', value: 0 },
    ]);
    expect(t.hud.timers.at(-1)).toEqual({ endsAt: ROUND_MS, totalMs: ROUND_MS });
  });

  it('starts everyone the same distance from the crown, twelve of them too', () => {
    for (const n of [2, 12]) {
      const t = start({ players: n });
      t.run(50);
      for (let i = 1; i <= n; i++) {
        const a = t.avatarOf(`p${i}`)!;
        expect(Math.hypot(a.x - CENTRE.x, a.y - CENTRE.y)).toBeCloseTo(START_RADIUS, -1);
      }
    }
  });

  it('scores the holder a point a second, shown on the phone and the strip', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      p1Grabs(t);
      return status(t, 'p1').icon === 'crown';
    }, 5000);
    expect(status(t, 'p1')).toMatchObject({ icon: 'crown', tone: 'good' });
    expect(t.sfx).toContain('pickup');
    t.link.axis('p1', 'move', 0, 0);
    t.run(4000);
    expect(status(t, 'p1').score).toBeGreaterThanOrEqual(4);
    expect(status(t, 'p1').place).toBe(1);
    expect(status(t, 'p2')).toMatchObject({ score: 0, place: 2 });
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBeGreaterThanOrEqual(4);
  });

  it('passes the crown on a shove, and the phones follow', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      p1Grabs(t);
      return status(t, 'p1').icon === 'crown';
    }, 5000);
    t.link.axis('p1', 'move', 0, 0);
    t.run(1500);
    // p2 walks up to p1 and shoves.
    await t.runUntil(() => {
      const a = t.avatarOf('p1')!;
      const b = t.avatarOf('p2')!;
      steerTo(t, 'p2', a.x, a.y);
      if (Math.hypot(a.x - b.x, a.y - b.y) < 110) t.link.event('p2', 'shove', { n: 'down' });
      return status(t, 'p2').icon === 'crown';
    }, 8000);
    expect(status(t, 'p1').icon).toBeUndefined();
    expect(status(t, 'p1').tone).toBeUndefined();
    expect(t.sfx).toContain('hit');
    // The robbed holder is dazed: their Shove is off until the daze ends, so a press never spends it.
    expect(shoveButton(t, 'p1').disabled).toBe(true);
    expect(shoveButton(t, 'p2').disabled).toBeFalsy();
    t.run(ROBBED_DAZE_MS + 100);
    expect(shoveButton(t, 'p1').disabled).toBe(false);
  });

  it('draws the holder over everyone, and keeps name tags inside the TV-safe area', async () => {
    const t = start({ players: 4 });
    const tags: { y: number; scale: number }[] = [];
    (t.ctx.hud as { nameTag: unknown }).nameTag = (_g: unknown, _p: unknown, _x: number, y: number, o: { scale: number }) => void tags.push({ y, scale: o.scale });
    await t.runUntil(() => {
      p1Grabs(t);
      return status(t, 'p1').icon === 'crown';
    }, 5000);
    t.run(50);
    expect(t.drawn().at(-1)!.options.expression).toBe('happy');
    expect(t.drawn().at(-1)!.color).toBe(t.link.players[0]!.avatar.color);
    // Everyone runs down to the bottom wall.
    for (const id of ['p1', 'p2', 'p3', 'p4']) t.link.axis(id, 'move', 0, 1);
    t.run(3000);
    const safe = t.ctx.stage.safe;
    const last = tags.slice(-4);
    expect(last).toHaveLength(4);
    for (const tag of last) {
      expect(tag.scale).toBeGreaterThanOrEqual(0.72);
      expect(tag.y + 21 * tag.scale).toBeLessThanOrEqual(safe.y + safe.h);
    }
  });

  it('gives no place, crown or win buzz at a round end where everyone is level', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => t.hud.banners.includes('Time'), ROUND_MS + 1000);
    for (const id of ['p1', 'p2', 'p3']) {
      expect(t.screen(id)!.template).toBe('message');
      expect(status(t, id).place).toBeUndefined();
      expect(status(t, id).icon).toBeUndefined();
      expect(buzzes(t, id)).not.toContain('win');
    }
    expect(t.hud.interstitials).toEqual([]);
  });

  it('crowns the sole leader at a round end, with the win buzz', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      p1Grabs(t);
      return t.hud.banners.includes('Time');
    }, ROUND_MS + 1000);
    expect(status(t, 'p1')).toMatchObject({ place: 1, icon: 'crown', tone: 'good' });
    expect(buzzes(t, 'p1')).toContain('win');
    for (const id of ['p2', 'p3']) {
      expect(status(t, id)).toMatchObject({ place: 2, score: 0 });
      expect(status(t, id).icon).toBeUndefined();
      expect(buzzes(t, id)).not.toContain('win');
    }
  });

  it('plays three rounds in three courtyards, then ranks by crown time', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      p1Grabs(t);
      return t.session.state === 'ended';
    }, 4 * ROUND_MS);
    await settle();
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
    expect(t.hud.banners.filter((b) => b === 'Time')).toHaveLength(ROUNDS);
    // The leader's crown got heavier in the last stretch, and the music turned tense.
    expect(t.music).toContain('tense');
    expect(t.sfx).toContain('boost');
    expect(t.sfx).toContain('tick');
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2', 'p3']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Longest reign', value: expect.stringMatching(/^5\d s$/) }]);
  });

  it('turns the music tense only for the last stretch of the last round', async () => {
    const saved: Saved = { round: ROUNDS, points: { p1: 0, p2: 0 }, steals: { p1: 0, p2: 0 }, longest: { p1: 0, p2: 0 } };
    const t = start({ players: 2, resume: saved });
    t.run(ROUND_MS - FINAL_STRETCH_MS - 500);
    expect(t.music).not.toContain('tense');
    t.run(1000);
    expect(t.music).toContain('tense');
  });

  it('saves each round, and a refresh replays it with the points kept', async () => {
    const t = start({ players: 2 });
    expect(t.saved()).toEqual({ round: 1, points: { p1: 0, p2: 0 }, steals: { p1: 0, p2: 0 }, longest: { p1: 0, p2: 0 } });
    await t.runUntil(() => {
      p1Grabs(t);
      return t.saved()?.round === 2 && t.hud.interstitials.length > 0;
    }, ROUND_MS + 20_000);
    const saved = t.saved()!;
    expect(saved.points.p1).toBeGreaterThan(55_000);
    expect(saved.points.p2).toBe(0);
    expect(t.hud.interstitials.at(-1)).toBe('Round 2');

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1')).toMatchObject({ score: Math.floor(saved.points.p1! / 1000), place: 1 });
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(Math.floor(saved.points.p1! / 1000));
  });

  it('saves at each round end too, so a refresh in the break goes on to the next round, or to the results', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      p1Grabs(t);
      return t.hud.banners.includes('Time');
    }, ROUND_MS + 1000);
    const saved = t.saved()!;
    expect(saved.round).toBe(2);
    expect(saved.points.p1).toBeGreaterThan(55_000);
    // After the last round: a refresh ends the game as it is built (no GO, so no
    // countdown), with the points kept.
    const last: Saved = { round: ROUNDS + 1, points: { p1: 5000, p2: 9000 }, steals: { p1: 1, p2: 0 }, longest: { p1: 5000, p2: 9000 } };
    const back = playGame(game, { players: 2, resume: last });
    expect(back.session.state).toBe('ended');
    expect(back.session.outcome).toMatchObject({ type: 'finished' });
    await settle();
    expect(back.hud.timers).toEqual([]);
    const outcome = back.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
  });

  it('breaks a tie on crown time by steals, and shares a place when both match', async () => {
    const saved: Saved = { round: ROUNDS, points: { p1: 9000, p2: 9000, p3: 9000 }, steals: { p1: 2, p2: 3, p3: 2 }, longest: { p1: 0, p2: 0, p3: 0 } };
    const t = start({ players: 3, resume: saved });
    await t.runUntil(() => t.session.state === 'ended', ROUND_MS + 10_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p2'], ['p1', 'p3']]);
    expect((outcome.result.awards ?? [])[0]).toEqual({ playerId: 'p2', title: 'Most steals', value: '3' });
  });

  it('takes a kicked player out at once and drops their crown', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      p1Grabs(t);
      return status(t, 'p1').icon === 'crown';
    }, 5000);
    t.link.remove('p1');
    t.run(100);
    expect(t.avatarOf('p1')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p2', 'p3']);
    expect(t.session.state).toBe('running');
    // Loose again: p2 can take it.
    await t.runUntil(() => {
      steerTo(t, 'p2', CENTRE.x, CENTRE.y);
      return status(t, 'p2').icon === 'crown';
    }, 5000);
  });

  it('stops when fewer than two players are left', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone asleep, drops their crown, and lets them back in', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      p1Grabs(t);
      return status(t, 'p1').icon === 'crown';
    }, 5000);
    const before = status(t, 'p1').score!;
    t.link.disconnect('p1');
    t.run(2000);
    expect(t.avatarOf('p1')!.options.expression).toBe('asleep');
    t.link.reconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
    expect(status(t, 'p1').icon).toBeUndefined();
    expect(status(t, 'p1').score).toBe(before);
    expect(t.screen('p1')!.template).toBe('gamepad');
  });

  it('runs a busy game with twelve players to the end', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const id = `p${i}`;
        if (t.screen(id)?.template !== 'gamepad') continue;
        // Everyone chases the crown, wobbling a little, and shoves now and then.
        if (frame % 6 === i % 6) {
          const me = t.avatarOf(id);
          const holder = t.drawn().find((d) => d.options.expression === 'happy');
          if (me) {
            const tx = holder ? holder.x : CENTRE.x;
            const ty = holder ? holder.y : CENTRE.y;
            const a = Math.atan2(ty - me.y, tx - me.x) + Math.sin(frame / 30 + i) * 0.8;
            t.link.axis(id, 'move', Math.cos(a), Math.sin(a));
          }
        }
        if (frame % 40 === i) t.link.event(id, 'shove', { n: 'down' });
      }
      return t.session.state === 'ended';
    }, 4 * ROUND_MS);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    const placed = outcome.result.placements.flat();
    expect(placed.sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i + 1}`).sort());
    expect((outcome.result.awards ?? []).map((a) => a.title)).toContain('Most steals');
    expect(t.sfx).toContain('pickup');
    expect(t.sfx).toContain('push');
  });
});

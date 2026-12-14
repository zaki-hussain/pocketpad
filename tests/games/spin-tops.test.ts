import { afterEach, describe, expect, it } from 'vitest';

import { RING_RADIUS } from '../../client/src/games/spin-tops/art.ts';
import game, { ROUND_LIMIT_S, SPIN_PIPS, WIN_BONUS } from '../../client/src/games/spin-tops/host.ts';
import type { Saved } from '../../client/src/games/spin-tops/host.ts';
import { manifest } from '../../client/src/games/spin-tops/manifest.ts';
import {
  BOOST_COOLDOWN_MS,
  BOOST_SPIN,
  CREDIT_MS,
  CX,
  CY,
  DRAIN,
  LIP_SPEED,
  RIM_COST,
  SPIN_MAX,
  STEER_MAX,
  TOP_RADIUS,
  WIND_DRAIN,
  World,
  bowlRadius,
  spawnSpots,
} from '../../client/src/games/spin-tops/world.ts';
import type { Top } from '../../client/src/games/spin-tops/world.ts';
import { RIM_WIDTH } from '../../client/src/games/spin-tops/art.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const DT = 1 / 60;
const STEP_MS = 1000 / 60;

/** A world with a clock: `run(ms)` steps it, returning every top that went out. */
function bowl(players = 4) {
  const world = new World(bowlRadius(players));
  let now = 0;
  const gone: Top[][] = [];
  return {
    world,
    get now() {
      return now;
    },
    run(ms: number, each?: () => void): Top[] {
      const out: Top[] = [];
      for (let i = 0; i < Math.round(ms / STEP_MS); i++) {
        now += STEP_MS;
        each?.();
        const step = world.step(DT, now);
        if (step.length > 0) gone.push(step);
        out.push(...step);
      }
      return out;
    },
    gone,
  };
}

const fromMiddle = (top: Top): number => Math.hypot(top.x - CX, top.y - CY);
const speed = (top: Top): number => Math.hypot(top.vx, top.vy);

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

describe('Spin Tops world', () => {
  it('sizes the bowl by player count and keeps it, rim and all, inside the safe area under the score strip', () => {
    expect(bowlRadius(2)).toBe(320);
    expect(bowlRadius(12)).toBe(400);
    expect(bowlRadius(7)).toBeGreaterThan(bowlRadius(6));
    const safe = safeArea();
    const outer = bowlRadius(12) + RIM_WIDTH;
    expect(CY - outer).toBeGreaterThan(150);
    expect(CY + outer).toBeLessThan(safe.y + safe.h);
    expect(CX - outer).toBeGreaterThan(safe.x);
  });

  it('starts tops evenly round a ring, all the same distance from the middle', () => {
    for (const n of [2, 5, 12]) {
      const r = bowlRadius(n);
      const spots = spawnSpots(n, r, 0.3);
      for (const s of spots) expect(Math.hypot(s.x - CX, s.y - CY)).toBeCloseTo(r * 0.62, 6);
      const gaps = spots.map((s, i) => {
        const next = spots[(i + 1) % n]!;
        return Math.hypot(s.x - next.x, s.y - next.y);
      });
      for (const g of gaps) expect(g).toBeCloseTo(gaps[0]!, 6);
      expect(gaps[0]!).toBeGreaterThan(TOP_RADIUS * 2 + 20);
    }
  });

  it('never lets steering alone carry a top over the rim, or past its top speed, whichever way it pushes', () => {
    for (let d = 0; d < 16; d++) {
      const a = (d / 16) * Math.PI * 2;
      for (const start of [0, 0.5, 0.85]) {
        const b = bowl(2);
        const top = b.world.addTop('a', CX + Math.cos(a + 1) * start * b.world.reach, CY + Math.sin(a + 1) * start * b.world.reach);
        let fastest = 0;
        const out = b.run(20_000, () => {
          top.spin = SPIN_MAX;
          b.world.steer(top, Math.cos(a), Math.sin(a));
          fastest = Math.max(fastest, speed(top));
        });
        expect(out).toEqual([]);
        expect(fastest).toBeLessThanOrEqual(STEER_MAX + 1e-6);
        // Pushing outward, it stalls short of the rim: the last stretch is steep.
        expect(fromMiddle(top)).toBeLessThan(b.world.reach);
      }
    }
  });

  it('lets a slow, wobbling top steer about too, and still not out', () => {
    const b = bowl(2);
    const top = b.world.addTop('a', CX, CY);
    const out = b.run(20_000, () => {
      top.spin = 10;
      b.world.steer(top, 1, 0);
    });
    expect(out).toEqual([]);
    expect(top.x).toBeGreaterThan(CX + 100);
  });

  it('brings a still top back down to the middle', () => {
    const b = bowl(2);
    const top = b.world.addTop('a', CX + b.world.reach - 10, CY);
    b.run(6000);
    expect(fromMiddle(top)).toBeLessThan(60);
  });

  it('carries a top over the rim when it dashes at the rim from close by, but not from the middle', () => {
    const near = bowl(2);
    const a = near.world.addTop('a', CX + near.world.reach - 30, CY);
    near.world.steer(a, 1, 0);
    expect(near.world.boost(a, near.now)).toBe(true);
    const out = near.run(1000);
    expect(out).toEqual([a]);
    expect(a.out).toMatchObject({ how: 'rim', by: null });

    const middle = bowl(2);
    const b = middle.world.addTop('b', CX, CY);
    middle.world.steer(b, 1, 0);
    middle.world.boost(b, middle.now);
    middle.world.steer(b, 0, 0);
    expect(middle.run(3000)).toEqual([]);
  });

  it('bounces a top that meets the rim slowly, for a little spin', () => {
    const b = bowl(2);
    const top = b.world.addTop('a', CX + b.world.reach - 5, CY);
    top.vx = LIP_SPEED * 0.6;
    b.run(STEP_MS);
    expect(top.out).toBeNull();
    expect(top.vx).toBeLessThan(0);
    expect(top.spin).toBeCloseTo(SPIN_MAX - RIM_COST - DRAIN * DT, 6);
  });

  it('drains spin all the time, faster in wind down; at none the top stops and is out', () => {
    const b = bowl(2);
    const top = b.world.addTop('a', CX, CY);
    b.run(10_000);
    expect(top.spin).toBeCloseTo(SPIN_MAX - DRAIN * 10, 1);
    b.world.windDown = true;
    b.run(1000);
    expect(top.spin).toBeCloseTo(SPIN_MAX - DRAIN * 10 - WIND_DRAIN, 1);
    const out = b.run(30_000);
    expect(out).toEqual([top]);
    expect(top.out).toMatchObject({ how: 'stopped', by: null });
    expect(top.spin).toBe(0);
  });

  it('gives spin back on Boost, up to full, then cools down', () => {
    const b = bowl(2);
    const top = b.world.addTop('a', CX, CY);
    top.spin = 50;
    expect(b.world.boost(top, b.now)).toBe(true);
    expect(top.spin).toBe(50 + BOOST_SPIN);
    // With the stick at rest it only spins up.
    expect(speed(top)).toBe(0);
    b.run(1000);
    expect(b.world.boost(top, b.now)).toBe(false);
    b.run(BOOST_COOLDOWN_MS);
    top.spin = SPIN_MAX - 2;
    b.world.steer(top, 0, -1);
    expect(b.world.boost(top, b.now)).toBe(true);
    expect(top.spin).toBe(SPIN_MAX);
    expect(top.vy).toBeLessThan(-600);
  });

  it('costs the rammed top much more spin than the one ramming, and credits the rammer', () => {
    const b = bowl(2);
    const a = b.world.addTop('a', CX - 200, CY);
    const v = b.world.addTop('v', CX, CY);
    b.world.steer(a, 1, 0);
    b.world.boost(a, b.now);
    const spinA = a.spin;
    b.run(400);
    const lostA = spinA - a.spin;
    const lostV = SPIN_MAX - v.spin;
    expect(lostV).toBeGreaterThan(lostA * 2);
    expect(v.hitBy).toBe('a');
    expect(a.hitBy).toBeNull();
    // The rammed top is sent flying; the rammer barely recoils.
    expect(v.vx).toBeGreaterThan(400);
  });

  it('makes a top with fuller spin heavier: it knocks others further and is knocked less', () => {
    const knock = (attacker: number, target: number): number => {
      const b = bowl(2);
      const a = b.world.addTop('a', CX - 100, CY);
      const t = b.world.addTop('t', CX, CY);
      a.spin = attacker;
      t.spin = target;
      a.vx = 400;
      b.run(STEP_MS * 10);
      return t.vx;
    };
    expect(knock(100, 20)).toBeGreaterThan(knock(20, 100) * 1.5);
  });

  it('lets tops that only nudge each other part without losing spin', () => {
    const b = bowl(2);
    const a = b.world.addTop('a', CX - TOP_RADIUS - 1, CY);
    const c = b.world.addTop('c', CX + TOP_RADIUS + 1, CY);
    a.vx = 30;
    c.vx = -30;
    b.run(STEP_MS * 4);
    expect(a.spin).toBeCloseTo(SPIN_MAX - DRAIN * DT * 4, 6);
    expect(c.spin).toBeCloseTo(SPIN_MAX - DRAIN * DT * 4, 6);
    expect(a.hitBy).toBeNull();
  });

  it('knocks a top near the rim over with a dash, and the dasher gets the knock-out', () => {
    const b = bowl(2);
    const reach = b.world.reach;
    const v = b.world.addTop('v', CX + reach * 0.7, CY);
    const a = b.world.addTop('a', CX + reach * 0.7 - 150, CY);
    b.world.steer(a, 1, 0);
    b.world.boost(a, b.now);
    b.world.steer(a, -1, 0);
    const out = b.run(1500);
    expect(out).toEqual([v]);
    expect(v.out).toMatchObject({ how: 'rim', by: 'a' });
    expect(a.out).toBeNull();
  });

  it('forgets who hit a top after a while', () => {
    const b = bowl(2);
    const top = b.world.addTop('a', CX, CY);
    const other = b.world.addTop('b', CX + 300, CY);
    top.hitBy = 'b';
    top.hitAt = 0;
    top.spin = (CREDIT_MS / 1000 + 0.5) * DRAIN;
    const out = b.run(5000, () => {
      // Held apart, so they never meet again.
      Object.assign(other, { x: CX + 300, y: CY, vx: 0, vy: 0 });
      Object.assign(top, { x: CX, y: CY, vx: 0, vy: 0 });
    });
    expect(out).toContain(top);
    expect(top.out!.by).toBeNull();
  });

  it('returns tops that go out in the same step together', () => {
    const b = bowl(2);
    const a = b.world.addTop('a', CX - 200, CY);
    const c = b.world.addTop('c', CX + 200, CY);
    a.spin = 5;
    c.spin = 5;
    b.run(5000, () => {
      Object.assign(a, { x: CX - 200, y: CY, vx: 0, vy: 0 });
      Object.assign(c, { x: CX + 200, y: CY, vx: 0, vy: 0 });
    });
    expect(b.gone).toHaveLength(1);
    expect(b.gone[0]).toHaveLength(2);
  });

  it('costs nothing and puts nobody out between rounds', () => {
    const b = bowl(2);
    const a = b.world.addTop('a', CX + b.world.reach - 20, CY);
    b.world.calm = true;
    a.vx = LIP_SPEED * 2;
    a.spin = 1;
    expect(b.run(3000)).toEqual([]);
    expect(a.spin).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The game, on the platform
// ---------------------------------------------------------------------------

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(game, o);
  active.push(t);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};
const boost = (t: Play, id: string): void => t.link.event(id, 'boost', { n: 'down' });

/** Presses Boost for these players whenever it is ready, with the stick at rest. */
function keepBoosting(t: Play, ids: string[], every = BOOST_COOLDOWN_MS + 50) {
  const next = new Map<string, number>(ids.map((id) => [id, 0]));
  return (): void => {
    const now = t.ctx.time.now();
    for (const id of ids) {
      if (now < next.get(id)!) continue;
      boost(t, id);
      next.set(id, now + every);
    }
  };
}

describe('Spin Tops', () => {
  it('lists itself as a battle game for 2 to 12, with a Rounds option', () => {
    expect(manifest).toMatchObject({ id: 'spin-tops', category: 'battle', minPlayers: 2, maxPlayers: 12 });
    expect(manifest.options).toEqual([{ type: 'stepper', id: 'rounds', label: 'Rounds', min: 1, max: 5, step: 1, default: 3 }]);
    for (const line of manifest.howTo) expect(line.split(' ').length).toBeLessThanOrEqual(4);
  });

  it('gives every phone a stick, Boost with its cooldown, and its spin and points', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'steer' });
      expect(screen.right).toEqual([{ type: 'button', id: 'boost', label: 'Boost', icon: 'boost', cooldownMs: BOOST_COOLDOWN_MS }]);
      expect(screen.status).toMatchObject({ icon: 'rotate', pips: { filled: SPIN_PIPS, total: SPIN_PIPS }, score: 0, tone: 'neutral' });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 0, out: false },
    ]);
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: ROUND_LIMIT_S * 1000 });
  });

  it('gives phones their controls before GO, so they can try them during the how-to', () => {
    const t = playGame(game, { players: 3 });
    active.push(t);
    expect(t.screen('p1')!.template).toBe('gamepad');
    // The score strip waits for GO, so it never covers the how-to screen.
    expect(t.hud.scores).toEqual([]);
  });

  it('starts the tops evenly round the bowl, twelve of them too', () => {
    for (const n of [2, 12]) {
      const t = start({ players: n });
      t.run(1000);
      const spots = Array.from({ length: n }, (_, i) => t.avatarOf(`p${i + 1}`)!);
      for (const s of spots) expect(Math.hypot(s.x - CX, s.y + 6 - CY)).toBeLessThan(bowlRadius(n));
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(TOP_RADIUS);
    }
  });

  it('steers where the stick points', () => {
    const still = start({ players: 2 });
    const steered = start({ players: 2 });
    still.run(700);
    steered.run(700);
    steered.link.axis('p1', 'steer', 0, -1);
    still.run(500);
    steered.run(500);
    expect(steered.avatarOf('p1')!.y).toBeLessThan(still.avatarOf('p1')!.y - 40);
  });

  it('boosts on Boost, and not again until it has cooled down', () => {
    const t = start({ players: 2 });
    t.run(500);
    boost(t, 'p1');
    t.run(100);
    boost(t, 'p1');
    t.run(100);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(1);
    t.run(BOOST_COOLDOWN_MS);
    boost(t, 'p1');
    t.run(50);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(2);
  });

  it('shows spin draining on the phone, warning when it runs low', () => {
    const t = start({ players: 2 });
    t.run(15_000);
    const pips = status(t, 'p1').pips!.filled;
    expect(pips).toBeLessThan(SPIN_PIPS);
    expect(pips).toBeGreaterThan(0);
    expect(status(t, 'p1').tone).toBe('neutral');
    // Idle tops run low before wind down.
    t.run(37_000);
    expect(status(t, 'p1').tone).toBe('warn');
    expect(status(t, 'p1').pips!.filled).toBeLessThanOrEqual(2);
    t.run(9000);
    expect(t.hud.banners).toContain('Wind down');
    expect(t.music).toContain('tense');
  });

  it('gives the round to the last top spinning: a point for each top outlasted, two more for the win', async () => {
    const t = start({ players: 3 });
    const press = keepBoosting(t, ['p1']);
    await t.runUntil(() => {
      press();
      return t.hud.banners.some((b) => b.endsWith('wins'));
    }, 100_000);
    expect(t.hud.banners).toContain('P1 wins');
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown', tone: 'good', score: 2 + WIN_BONUS });
    for (const id of ['p2', 'p3']) expect(status(t, id)).toMatchObject({ title: 'Out', tone: 'bad', text: 'Stopped' });
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(2 + WIN_BONUS);
    expect(t.sfx).toContain('eliminated');
  });

  it('calls a round where the last tops stop together a draw', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.hud.banners.includes('Draw'), 100_000);
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw', place: 1, score: 0 });
  });

  it('ends every round by the bell: the most spin left takes it', async () => {
    const t = start({ players: 2 });
    // Both keep boosting; p2 misses one boost late on.
    const p1 = keepBoosting(t, ['p1']);
    let p2Next = 0;
    let skipped = false;
    let took = 0;
    await t.runUntil(() => {
      p1();
      const now = t.ctx.time.now();
      if (now >= p2Next) {
        if (!skipped && now > 75_000) skipped = true;
        else boost(t, 'p2');
        p2Next = now + BOOST_COOLDOWN_MS + 50;
      }
      took = now;
      return t.hud.banners.some((b) => b.endsWith('wins') || b === 'Draw');
    }, 100_000);
    expect(took).toBeGreaterThanOrEqual(ROUND_LIMIT_S * 1000 - 50);
    expect(t.hud.banners).toContain('P1 wins');
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', score: 1 + WIN_BONUS });
    expect(status(t, 'p2')).toMatchObject({ title: 'Time up', place: 2, score: 0 });
  });

  it('shares the bell between tops with the same spin', async () => {
    const t = start({ players: 2 });
    const press = keepBoosting(t, ['p1', 'p2']);
    await t.runUntil(() => {
      press();
      return t.hud.banners.some((b) => b.endsWith('wins') || b === 'Draw');
    }, 100_000);
    expect(t.hud.banners).toContain('Draw');
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw', place: 1, score: 0 });
  });

  it('credits a knock-out to the top that rammed, tells the phone who did it, and gives the awards', async () => {
    const t = start({ players: 2, options: { rounds: 1 } });
    let next = 0;
    await t.runUntil(() => {
      const me = t.avatarOf('p1');
      const them = t.avatarOf('p2');
      if (me && them) {
        const dx = them.x - me.x;
        const dy = them.y - me.y;
        const d = Math.hypot(dx, dy) || 1;
        t.link.axis('p1', 'steer', dx / d, dy / d);
        const now = t.ctx.time.now();
        if (d < 220 && now >= next) {
          boost(t, 'p1');
          next = now + BOOST_COOLDOWN_MS + 50;
        }
      }
      return status(t, 'p2').title === 'Out';
    }, 100_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', place: 2, text: 'by P1' });
    await t.runUntil(() => t.session.state === 'ended', 10_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toContainEqual({ playerId: 'p1', title: 'Most knock-outs', value: '1' });
    expect(outcome.result.awards!.find((a) => a.title === 'Hardest hit')).toMatchObject({ playerId: 'p1', value: expect.stringMatching(/^\d+%$/) });
  });

  it('saves each round, and a refresh replays it with the points kept', async () => {
    const t = start({ players: 3 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, points: { p1: 0, p2: 0, p3: 0 }, kos: { p1: 0, p2: 0, p3: 0 } });
    const press = keepBoosting(t, ['p1']);
    await t.runUntil(() => {
      press();
      return t.saved()?.round === 2;
    }, 120_000);
    const saved = t.saved()!;
    expect(saved.points.p1).toBe(2 + WIN_BONUS);
    expect(saved.seed).not.toBe(first.seed);

    const back = start({ players: 3, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1')).toMatchObject({ score: 2 + WIN_BONUS, pips: { filled: SPIN_PIPS, total: SPIN_PIPS } });
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(2 + WIN_BONUS);
  });

  it('plays the rounds the host chose, then ranks by points', async () => {
    const t = start({ players: 3, options: { rounds: 2 } });
    const press = keepBoosting(t, ['p1']);
    await t.runUntil(() => {
      press();
      return t.session.state === 'ended';
    }, 300_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements[0]).toEqual(['p1']);
    expect(outcome.result.placements.flat().sort()).toEqual(['p1', 'p2', 'p3']);
    expect(t.hud.interstitials).toEqual(['Round 2']);
  });

  it('takes a kicked player out at once, and plays on', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.screen('p1')!.template).toBe('gamepad');
    expect(t.session.state).toBe('running');
  });

  it('gives the round to the last one left when the only rival is kicked', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    // Below two players the platform stops the game itself.
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, still spinning, and back when they return', () => {
    const t = start({ players: 2 });
    t.run(200);
    t.link.disconnect('p2');
    t.run(1000);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(t.screen('p2')!.template).toBe('gamepad');
  });

  it('runs a busy round with twelve players, ending by the bell', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    const took = await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const a = (frame / 50 + i) * 1.7;
        if (frame % 12 === i % 12) t.link.axis(`p${i}`, 'steer', Math.cos(a), Math.sin(a));
        if (frame % 97 === i * 7) boost(t, `p${i}`);
      }
      return t.saved()?.round === 2;
    }, 120_000);
    expect(took).toBeLessThan((ROUND_LIMIT_S + 8) * 1000);
    expect(t.sfx).toContain('hit');
    expect(t.sfx).toContain('round-end');
    const points = Object.values(t.saved()!.points);
    expect(Math.max(...points)).toBeGreaterThan(0);
  });

  it('draws the spin ring outside the rider', () => {
    expect(RING_RADIUS).toBeGreaterThan(TOP_RADIUS);
  });
});

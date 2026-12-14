// Bounce Ball's rules on the platform kit, played directly: charging and
// leaping, slabs going whole and growing back, boings, the view's edges,
// falls, hearts, pads and sleep bubbles, and a scripted ball that crosses
// whole courses to the round's cap with the kit's real physics.

import { describe, expect, it } from 'vitest';

import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { TILE, getPlatform, teleport, tileAt } from '../../client/src/games/_platform-kit/index.ts';
import type { RoundEvent } from '../../client/src/games/bounce-ball/round.ts';
import { BounceRound } from '../../client/src/games/bounce-ball/round.ts';
import type { Block } from '../../client/src/games/bounce-ball/reach.ts';
import { aimFor } from '../../client/src/games/bounce-ball/reach.ts';
import {
  CRUMBLE_MS,
  FULL_CHARGE_MS,
  HEARTS,
  PAD_MS,
  REGROW_MS,
  RESPAWN_DELAY_MS,
  ROUND_CAP_MS,
  SCROLL_LEAD,
  START_CRUMBLE_MS,
  START_HOLD_MS,
  leapFor,
} from '../../client/src/games/bounce-ball/tuning.ts';

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

function run(round: BounceRound, ms: number, into: RoundEvent[] = []): RoundEvent[] {
  const steps = Math.round(ms / STEP_MS);
  for (let i = 0; i < steps; i++) into.push(...round.step(STEP_MS));
  return into;
}

/** Holds for `ms` (counted in steps) and lets go; returns the charge it leapt with. */
function leap(round: BounceRound, id: string, ms: number, into: RoundEvent[] = []): number | null {
  round.press(id);
  run(round, ms, into);
  return round.release(id, ms);
}

/** Steps until the ball stands on something again (or `limit` ms). */
function settle(round: BounceRound, id: string, into: RoundEvent[] = [], limit = 3000): RoundEvent[] {
  for (let t = 0; t < limit; t += STEP_MS) {
    into.push(...round.step(STEP_MS));
    const body = round.body(id);
    if (body?.active && body.ground) break;
  }
  return into;
}

/** The slabs still there near the ball, as blocks for reach.ts; the main slab ahead is the target. */
function plan(round: BounceRound, id: string): { blocks: Block[]; targets: number[] } {
  const body = round.body(id)!;
  const blocks: Block[] = [];
  const targets: number[] = [];
  const near = (x: number): boolean => x > body.x - 10 * TILE && x < body.x + 12 * TILE;
  for (const slab of round.slabs) {
    if (slab.kind === 'ledge' && round.ledgesGone) continue;
    if (!near(slab.col * TILE)) continue;
    // Only what is there now and is not about to go.
    let whole = true;
    for (let c = slab.col; c < slab.col + slab.cols; c++) if (tileAt(round.world, c, slab.row).name === 'empty') whole = false;
    if (!whole) continue;
    const shaking = round.world.state.crumbling.some((c) => c.row === slab.row && c.col >= slab.col && c.col < slab.col + slab.cols);
    const rect: Block = { x: slab.col * TILE, y: slab.row * TILE, w: slab.cols * TILE, h: TILE, oneway: slab.kind !== 'slab' };
    blocks.push(rect);
    if (!shaking && slab.kind === 'slab' && rect.x > body.x + TILE * 0.3) targets.push(blocks.length - 1);
  }
  for (const p of round.world.state.platforms) {
    if (p.tag !== 'slab' || p.kind === 'none' || !near(p.x)) continue;
    blocks.push({ x: p.x, y: p.y, w: p.w, h: p.h });
    if (p.x > body.x + TILE * 0.3 && !round.movers.has(p.id)) targets.push(blocks.length - 1);
  }
  targets.sort((a, b) => blocks[a]!.x - blocks[b]!.x);
  return { blocks, targets };
}

/** One careful leap towards the nearest main slab ahead that a leap can land on. */
function aimAndLeap(round: BounceRound, id: string, into: RoundEvent[]): void {
  const body = round.body(id)!;
  const { blocks, targets } = plan(round, id);
  let charge = 0;
  for (const target of targets) {
    const c = aimFor(body.x, body.y + body.h / 2, target, blocks);
    if (c !== null) {
      charge = c;
      break;
    }
  }
  leap(round, id, Math.max(STEP_MS, charge * FULL_CHARGE_MS), into);
}

describe('Bounce Ball round', () => {
  it('starts everyone standing on the start ledges, spread out, a crowd on both', () => {
    for (const n of [1, 4, 5, 12]) {
      const round = new BounceRound({ seed: 3, players: ids(n) });
      run(round, 200);
      const bodies = ids(n).map((id) => round.body(id)!);
      for (const b of bodies) expect(b.ground, `${n} players`).toBe(true);
      const rows = new Set(bodies.map((b) => Math.round(b.y)));
      expect(rows.size, `${n} players`).toBe(n >= 5 ? 2 : 1);
      // Nobody shares a spot.
      expect(new Set(bodies.map((b) => `${Math.round(b.x)},${Math.round(b.y)}`)).size).toBe(n);
    }
  });

  it('leaps further the longer it is held, and only from the ground', () => {
    const round = new BounceRound({ seed: 3, players: ids(2) });
    run(round, 200);
    const a0 = round.body('p1')!.x;
    const b0 = round.body('p2')!.x;
    const events: RoundEvent[] = [];
    expect(leap(round, 'p1', 100, events)).toBeCloseTo(100 / FULL_CHARGE_MS, 1);
    expect(leap(round, 'p2', 600, events)).toBeCloseTo(600 / FULL_CHARGE_MS, 1);
    // In the air: a release does nothing.
    run(round, 50);
    round.press('p2');
    expect(round.release('p2', 50)).toBeNull();
    settle(round, 'p1');
    settle(round, 'p2');
    const a = round.body('p1')!.x - a0;
    const b = round.body('p2')!.x - b0;
    expect(a).toBeGreaterThan(TILE * 0.6);
    expect(b).toBeGreaterThan(a * 2);
  });

  it('uses the phone\'s own hold time, and buzzes once when the charge is full', () => {
    const round = new BounceRound({ seed: 3, players: ids(1) });
    run(round, 200);
    round.press('p1');
    const events = run(round, FULL_CHARGE_MS + 300);
    expect(events.filter((e) => e.type === 'full')).toHaveLength(1);
    expect(round.charge('p1')).toBe(1);
    // The phone says it was held a quarter of a second (the rest was lag): a quarter-second leap.
    expect(round.release('p1', 250)).toBeCloseTo(250 / FULL_CHARGE_MS, 2);
  });

  it('charges from touchdown when pressed in the air', () => {
    const round = new BounceRound({ seed: 3, players: ids(1) });
    run(round, 200);
    leap(round, 'p1', 400);
    run(round, 100);
    round.press('p1');
    expect(round.balls.get('p1')!.chargeFrom).toBeNull();
    settle(round, 'p1');
    const ball = round.balls.get('p1')!;
    expect(ball.chargeFrom).not.toBeNull();
    const pressedAt = ball.downAt;
    run(round, 200);
    // Held 200 ms since landing; the phone counts from the press, earlier.
    const heldOnPhone = round.now - pressedAt;
    const charge = round.release('p1', heldOnPhone)!;
    expect(charge).toBeGreaterThan(150 / FULL_CHARGE_MS);
    expect(charge).toBeLessThan(260 / FULL_CHARGE_MS);
  });

  it('drops the start ledges after the hold, and a ball left there falls and loses a heart', () => {
    const round = new BounceRound({ seed: 3, players: ids(2) });
    const events = run(round, START_HOLD_MS + 50);
    expect(events.some((e) => e.type === 'ledge')).toBe(true);
    run(round, START_CRUMBLE_MS + 1200, events);
    const falls = events.filter((e) => e.type === 'fall');
    expect(falls.map((e) => (e as { id: string }).id).sort()).toEqual(['p1', 'p2']);
    expect(round.balls.get('p1')!.hearts).toBe(HEARTS - 1);
    expect(events.some((e) => e.type === 'crumble')).toBe(true);
  });

  it('drops a fallen ball back in on a bubble pad, see-through for a moment, and the pad pops', () => {
    const round = new BounceRound({ seed: 3, players: ids(1) });
    const events: RoundEvent[] = [];
    while (!events.some((e) => e.type === 'fall')) run(round, STEP_MS, events);
    expect(round.balls.get('p1')!.fellAt).not.toBeNull();
    expect(round.body('p1')!.active).toBe(false);
    run(round, RESPAWN_DELAY_MS + 100, events);
    expect(events.some((e) => e.type === 'back')).toBe(true);
    expect(round.pads.size).toBe(1);
    const body = round.body('p1')!;
    expect(body.active).toBe(true);
    // In the view, a third of the way across.
    const view = round.view();
    expect(body.x).toBeGreaterThan(view.x);
    expect(body.x).toBeLessThan(view.x + view.w / 2);
    run(round, 300);
    expect(body.ground).toBe(true);
    expect(round.now).toBeLessThan(round.balls.get('p1')!.safeUntil);
    run(round, PAD_MS);
    expect(round.pads.size).toBe(0);
  });

  it('goes out after its last heart, and never comes back that round', () => {
    const round = new BounceRound({ seed: 3, players: ids(1) });
    const events = run(round, 30_000);
    const ball = round.balls.get('p1')!;
    expect(ball.out).toBe(true);
    expect(ball.hearts).toBe(0);
    expect(events.filter((e) => e.type === 'fall')).toHaveLength(HEARTS);
    expect(round.inPlay()).toHaveLength(0);
    expect(round.body('p1')!.active).toBe(false);
  });

  it('crumbles a whole slab when anyone lands on it, then grows it back; a slab scores once', () => {
    const round = new BounceRound({ seed: 3, players: ids(1) });
    run(round, 200);
    const events: RoundEvent[] = [];
    aimAndLeap(round, 'p1', events);
    settle(round, 'p1', events);
    const land = events.find((e) => e.type === 'land' && e.fresh);
    expect(land).toBeDefined();
    expect(round.balls.get('p1')!.points).toBe(1);
    const body = round.body('p1')!;
    // The slab under the ball's box (it may stand on the very edge).
    const row = Math.round((body.y + body.h / 2) / TILE);
    const slab = round.slabs.find((s) => s.row === row && s.col * TILE < body.x + body.w / 2 && (s.col + s.cols) * TILE > body.x - body.w / 2)!;
    expect(slab.kind).toBe('slab');
    const shaking = round.world.state.crumbling.filter((c) => c.row === slab.row && c.col >= slab.col && c.col < slab.col + slab.cols);
    expect(shaking).toHaveLength(slab.cols);
    // Standing still: it drops under the ball after its tier's time.
    run(round, CRUMBLE_MS.a + 100, events);
    for (let c = slab.col; c < slab.col + slab.cols; c++) expect(tileAt(round.world, c, slab.row).name).toBe('empty');
    run(round, REGROW_MS + 1500, events);
    expect(events.some((e) => e.type === 'regrow')).toBe(true);
  });

  it('carries a ball on a moving slab, which shakes, lets it through, and comes back', () => {
    const round = new BounceRound({ seed: 3, players: ids(1) });
    run(round, 200);
    const mover = round.world.state.platforms.find((p) => p.tag === 'slab')!;
    expect(mover).toBeDefined();
    const body = round.body('p1')!;
    teleport(body, mover.x + mover.w / 2, mover.y - body.h / 2 - 20);
    const events = settle(round, 'p1');
    expect(body.support).toBe('platform');
    expect(body.supportId).toBe(mover.id);
    expect(round.movers.has(mover.id)).toBe(true);
    const x0 = mover.x;
    const y0 = mover.y;
    const on = body.y - mover.y;
    run(round, 600, events);
    expect(Math.hypot(mover.x - x0, mover.y - y0)).toBeGreaterThan(TILE / 4);
    expect(body.y - mover.y).toBeCloseTo(on, 0);
    run(round, CRUMBLE_MS.c - 600 + 50, events);
    expect(events.some((e) => e.type === 'crumble' && e.slab === mover.id && e.mover !== null)).toBe(true);
    expect(mover.kind).toBe('none');
    run(round, 300, events);
    expect(body.active && body.support === 'platform' && body.supportId === mover.id).toBe(false);
    run(round, REGROW_MS + 1500, events);
    expect(mover.kind).toBe('solid');
    expect(events.some((e) => e.type === 'regrow' && e.mover === mover.id)).toBe(true);
  });

  it('boings off a head from a real fall, squashing the one below', () => {
    const round = new BounceRound({ seed: 3, players: ids(2) });
    run(round, 200);
    const low = round.body('p2')!;
    const top = round.body('p1')!;
    teleport(top, low.x, low.y - 4 * TILE);
    const events: RoundEvent[] = [];
    for (let i = 0; i < 60 && !events.some((e) => e.type === 'boing'); i++) events.push(...round.step(STEP_MS));
    const boing = events.find((e) => e.type === 'boing');
    expect(boing).toMatchObject({ type: 'boing', id: 'p1', on: 'p2' });
    expect(top.vy).toBeLessThan(0);
    expect(round.balls.get('p1')!.boings).toBe(1);
    expect(round.balls.get('p2')!.squashedAt).toBeGreaterThan(0);
    // Straight back down onto the same head: through it, not a boing forever.
    settle(round, 'p1', events);
    expect(events.filter((e) => e.type === 'boing')).toHaveLength(1);
    expect(round.balls.get('p1')!.boingedOn).toBeNull();
  });

  it('lets balls pass through each other side by side', () => {
    const round = new BounceRound({ seed: 3, players: ids(2) });
    run(round, 200);
    const a = round.body('p1')!;
    const b = round.body('p2')!;
    teleport(b, a.x + 10, a.y);
    run(round, 300);
    expect(Math.abs(b.x - a.x)).toBeLessThan(20);
    expect(round.balls.get('p1')!.boings + round.balls.get('p2')!.boings).toBe(0);
  });

  it('keeps up with a ball out in front, so it never has to wait at the edge', () => {
    const round = new BounceRound({ seed: 3, players: ids(2) });
    run(round, 200);
    const body = round.body('p1')!;
    const before = round.view();
    teleport(body, before.x + before.w * 0.9, 5 * TILE);
    run(round, STEP_MS);
    const after = round.view();
    expect(after.x).toBeGreaterThan(before.x + before.w * 0.2);
    expect(body.x).toBeLessThan(after.x + after.w * (SCROLL_LEAD + 0.02));
    // A full leap from there still lands inside the view.
    expect(after.w * (1 - SCROLL_LEAD)).toBeGreaterThan(leapFor(1).range + TILE);
  });

  it('pushes balls along at the view\'s left edge', () => {
    const round = new BounceRound({ seed: 3, players: ids(1) });
    run(round, 200);
    run(round, 2500);
    const view = round.view();
    expect(view.x).toBeGreaterThan(150);
    const body = round.body('p1')!;
    if (body.active) expect(body.x - body.w / 2).toBeGreaterThanOrEqual(view.x - 1);
  });

  it('puts a sleeping ball in a bubble, losing nothing, and drops it back in when it wakes', () => {
    const round = new BounceRound({ seed: 3, players: ids(2) });
    run(round, 200);
    round.sleep('p2');
    expect(round.body('p2')!.active).toBe(false);
    expect(round.sleepers().map((b) => b.id)).toEqual(['p2']);
    expect(round.awake().map((b) => b.id)).toEqual(['p1']);
    run(round, 12_000);
    expect(round.balls.get('p2')!.hearts).toBe(HEARTS);
    // A press from a sleeper does nothing.
    round.press('p2');
    expect(round.balls.get('p2')!.holding).toBe(false);
    const back = round.wake('p2');
    expect(back).toEqual([{ type: 'back', id: 'p2' }]);
    expect(round.body('p2')!.active).toBe(true);
    expect(round.balls.get('p2')!.hearts).toBe(HEARTS);
  });

  it('removes a kicked ball at once, with its pad', () => {
    const round = new BounceRound({ seed: 3, players: ids(3) });
    run(round, START_HOLD_MS + START_CRUMBLE_MS + 1500 + RESPAWN_DELAY_MS + 100);
    expect(round.pads.size).toBeGreaterThan(0);
    round.remove('p2');
    expect(round.body('p2')).toBeUndefined();
    expect(round.balls.has('p2')).toBe(false);
    expect([...round.pads.values()].some((p) => p.owner === 'p2')).toBe(false);
    for (const pad of round.pads.values()) expect(getPlatform(round.world, pad.id)).toBeDefined();
  });

  it('can be crossed to the cap by a careful ball without a fall, for several courses, alone and in a crowd', () => {
    for (const [seed, n] of [
      [11, 1],
      [12, 1],
      [13, 6],
      [14, 1],
      [15, 12],
      [16, 1],
    ] as const) {
      const round = new BounceRound({ seed, players: ids(n) });
      const events: RoundEvent[] = [];
      run(round, 200, events);
      let leaps = 0;
      while (round.now < ROUND_CAP_MS && !round.balls.get('p1')!.out) {
        const body = round.body('p1')!;
        if (body.active && body.ground) {
          aimAndLeap(round, 'p1', events);
          leaps += 1;
        } else {
          events.push(...round.step(STEP_MS));
        }
      }
      const ball = round.balls.get('p1')!;
      expect(ball.out, `seed ${seed}`).toBe(false);
      // Alone, never a fall; in a crowd, other balls landing first can take a slab away once.
      expect(ball.hearts, `seed ${seed}`).toBeGreaterThanOrEqual(n === 1 ? HEARTS : HEARTS - 1);
      expect(ball.points, `seed ${seed}`).toBeGreaterThan(20);
      expect(leaps).toBeGreaterThan(20);
    }
  });
});

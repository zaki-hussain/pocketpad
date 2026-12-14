// Boom Toss on the platform: phones, rounds, checkpoints and players coming and
// going, through the game test harness. The rules on their own are in
// boom-toss-world.test.ts.

import { afterEach, describe, expect, it } from 'vitest';

import { ARENA, COLS, OPEN, ROWS, TILE, centreOf, index, inside, makeLayout, ringOf, tileOf } from '../../client/src/games/boom-toss/arena.ts';
import game, { MAX_ROUNDS, POWER_ICONS, RINGS_TO_CLOSE, ROUND_LIMIT_S, SHRINK_EVERY_S, SHRINK_START_S, WIN_ROUNDS } from '../../client/src/games/boom-toss/host.ts';
import type { Saved } from '../../client/src/games/boom-toss/host.ts';
import { CHARGE_MS, HEARTS, MIN_FLIGHT_MS } from '../../client/src/games/boom-toss/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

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
const throwButton = (t: Play, id: string) => (t.screen(id) as GamepadScreen).right[0]!;
/** Where a bomber stands: its avatar is drawn a little above its feet. */
const feet = (t: Play, id: string) => {
  const a = t.avatarOf(id)!;
  return { x: a.x, y: a.y + 8 };
};

/**
 * Steers a bomber one frame along the shortest open path to the middle strip
 * that stays open after the arena has closed in, and stops it there.
 */
const layouts = new Map<number, Uint8Array>();
function headForMiddle(t: Play, id: string): void {
  const at = t.avatarOf(id);
  const seed = t.saved()?.seed;
  if (!at || at.options.expression === 'hit' || seed === undefined) return;
  const count = Object.keys(t.saved()!.wins).length;
  let cells = layouts.get(seed * 100 + count);
  if (!cells) {
    cells = makeLayout(createRandom(seed), count).cells;
    layouts.set(seed * 100 + count, cells);
  }
  const { x, y } = feet(t, id);
  const here = tileOf(x, y);
  const goal = (c: number, r: number) => ringOf(c, r) >= RINGS_TO_CLOSE;
  // Breadth first from here, remembering the first step taken.
  const first = new Map<number, number>();
  const queue = [index(here.c, here.r)];
  first.set(index(here.c, here.r), -1);
  let step = -1;
  while (queue.length > 0) {
    const i = queue.shift()!;
    const c = i % COLS;
    const r = (i - c) / COLS;
    if (goal(c, r)) {
      step = first.get(i)! < 0 ? i : first.get(i)!;
      break;
    }
    for (const [nc, nr] of [
      [c + 1, r],
      [c - 1, r],
      [c, r + 1],
      [c, r - 1],
    ] as const) {
      const n = index(nc, nr);
      if (!inside(nc, nr) || first.has(n) || cells[n] !== OPEN) continue;
      first.set(n, first.get(i)! < 0 ? n : first.get(i)!);
      queue.push(n);
    }
  }
  if (step < 0) return;
  const target = centreOf(step % COLS, Math.floor(step / COLS));
  const dx = target.x - x;
  const dy = target.y - y;
  const d = Math.hypot(dx, dy);
  if (d < 8) t.link.axis(id, 'move', 0, 0);
  else t.link.axis(id, 'move', dx / d, dy / d);
}

/**
 * From a spawn, a step towards the nearer top or bottom edge and a tap of
 * Throw at it: the bomb comes down just in front, inside the thrower's own blast.
 */
function ownBomb(t: Play, id: string): void {
  const up = feet(t, id).y < ARENA.y + ARENA.h / 2;
  t.link.axis(id, 'move', 0, up ? -1 : 1);
  t.run(20);
  t.link.axis(id, 'move', 0, 0);
  t.link.event(id, 'throw', { n: 'down' });
  t.run(20);
  t.link.event(id, 'throw', { n: 'up', ms: 20 });
}

const buzzes = (t: Play, id: string) => t.link.to(id).filter((d) => d[0] === 'b').map((d) => d[1]);

/**
 * How far a bomber walks in a fifth of a second at full stick, towards the
 * middle row and back again, inside the open ground round its spawn.
 */
function stride(t: Play, id: string): number {
  const from = feet(t, id);
  const dir = from.y < ARENA.y + ARENA.h / 2 ? 1 : -1;
  t.link.axis(id, 'move', 0, dir);
  t.run(200);
  const to = feet(t, id);
  t.link.axis(id, 'move', 0, -dir);
  t.run(200);
  t.link.axis(id, 'move', 0, 0);
  t.run(20);
  return Math.hypot(to.x - from.x, to.y - from.y);
}

describe('Boom Toss', () => {
  it('gives every phone a stick, Throw with a charge meter and a bomb ready, hearts and round wins', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toHaveLength(1);
      expect(screen.right[0]).toMatchObject({ type: 'button', id: 'throw', label: 'Throw', icon: 'bomb', chargeMs: CHARGE_MS, pips: { filled: 1, total: 1 } });
      expect(screen.status).toMatchObject({ hearts: { filled: HEARTS, total: HEARTS }, pips: { filled: 0, total: WIN_ROUNDS } });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, hearts: { filled: HEARTS, total: HEARTS }, out: false },
      { playerId: 'p2', value: 0, hearts: { filled: HEARTS, total: HEARTS }, out: false },
    ]);
    expect(t.saved()).toMatchObject({ round: 1, wins: { p1: 0, p2: 0 } });
  });

  it('starts two players in opposite corners, and twelve well apart', () => {
    const two = start({ players: 2 });
    two.run(50);
    const a = feet(two, 'p1');
    const b = feet(two, 'p2');
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1300);
    expect(a.x + b.x).toBeCloseTo(ARENA.x * 2 + ARENA.w, 0);
    expect(a.y + b.y).toBeCloseTo(ARENA.y * 2 + ARENA.h, 0);

    const twelve = start({ players: 12 });
    twelve.run(50);
    const spots = Array.from({ length: 12 }, (_, i) => feet(twelve, `p${i + 1}`));
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThanOrEqual(5 * TILE - 1);
  });

  it('walks where the stick points', () => {
    const t = start({ players: 2 });
    t.run(50);
    const centre = { x: ARENA.x + ARENA.w / 2, y: ARENA.y + ARENA.h / 2 };
    const away = (p: { x: number; y: number }) => Math.hypot(p.x - centre.x, p.y - centre.y);
    const before = feet(t, 'p1');
    for (let i = 0; i < 40; i++) {
      headForMiddle(t, 'p1');
      t.run(1000 / 60);
    }
    expect(away(feet(t, 'p1'))).toBeLessThan(away(before) - 100);
    // At rest it stays put.
    t.link.axis('p1', 'move', 0, 0);
    t.run(100);
    const still = feet(t, 'p1');
    t.run(500);
    expect(feet(t, 'p1')).toEqual(still);
  });

  it('throws when Throw comes up, and the button shows the bomb gone until it bursts', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.link.event('p1', 'throw', { n: 'down' });
    t.run(300);
    expect(t.sfx).not.toContain('throw');
    t.link.event('p1', 'throw', { n: 'up', ms: 300 });
    t.run(50);
    expect(t.sfx).toContain('throw');
    expect(throwButton(t, 'p1').pips).toEqual({ filled: 0, total: 1 });
    // A second throw while the first is out does nothing, but says so: a thud and a tick.
    expect(t.sfx).not.toContain('error');
    t.link.event('p1', 'throw', { n: 'down' });
    t.link.event('p1', 'throw', { n: 'up', ms: 100 });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'throw')).toHaveLength(1);
    expect(t.sfx).toContain('error');
    expect(buzzes(t, 'p1')).toEqual(['tap']);
    t.run(MIN_FLIGHT_MS + 1200);
    expect(t.sfx).toContain('explode');
    expect(throwButton(t, 'p1').pips).toEqual({ filled: 1, total: 1 });
  });

  it('shows a heart lost on the phone and the score strip, and buzzes the thrower', () => {
    const t = start({ players: 2 });
    t.run(50);
    // p1 taps Throw at the arena edge from its spawn: the bomb drops just in front.
    ownBomb(t, 'p1');
    t.run(2000);
    expect(status(t, 'p1').hearts).toEqual({ filled: HEARTS - 1, total: HEARTS });
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.hearts).toEqual({ filled: HEARTS - 1, total: HEARTS });
    expect(t.sfx).toContain('hit');
  });

  it('closes the arena after 90 seconds: whoever is caught is out and told so, and the last one standing wins', async () => {
    const t = start({ players: 3 });
    const spent = await t.runUntil(() => {
      headForMiddle(t, 'p1');
      return status(t, 'p2').title === 'Out';
    }, 120_000);
    expect(spent).toBeGreaterThan(SHRINK_START_S * 1000);
    expect(t.hud.banners).toContain('Closing in');
    expect(t.hud.timers.some((x) => x !== null)).toBe(true);
    // The two left at the edge are caught together, and share the place.
    for (const id of ['p2', 'p3']) expect(status(t, id)).toMatchObject({ title: 'Out', text: 'Caught', place: 2, tone: 'bad', hearts: { filled: 0, total: HEARTS } });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown', tone: 'good', pips: { filled: 1, total: WIN_ROUNDS } });
    expect(t.hud.banners.at(-1)).toMatch(/wins$/);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(1);
  }, 120_000);

  it('keeps every round under two minutes: idle players are all caught, a draw', async () => {
    const t = start({ players: 2 });
    const spent = await t.runUntil(() => t.hud.banners.includes('Draw'), 120_000);
    expect(spent).toBeLessThan(120_000);
    expect(spent).toBeLessThan((SHRINK_START_S + 2 * SHRINK_EVERY_S + 1) * 1000);
    // Caught together: both phones say Draw, not "1st, Out".
    for (const id of ['p1', 'p2']) {
      expect(status(t, id)).toMatchObject({ title: 'Draw' });
      expect(status(t, id).tone).not.toBe('bad');
    }
  }, 120_000);

  it('drops a wind-up whose let-go was lost in a pause: no throw, no guide, full speed', () => {
    const t = start({ players: 2 });
    t.run(50);
    const full = stride(t, 'p1');
    expect(full).toBeGreaterThan(45);
    t.link.event('p1', 'throw', { n: 'down' });
    t.run(300);
    // Winding up, it walks slower.
    expect(stride(t, 'p1')).toBeLessThan(full * 0.7);
    t.session.setPaused(true);
    t.link.event('p1', 'throw', { n: 'up', ms: 900 });
    t.run(200);
    t.session.setPaused(false);
    t.run(100);
    expect(t.sfx).not.toContain('throw');
    // Back to full speed: the wind-up is gone.
    expect(stride(t, 'p1')).toBeGreaterThan(full * 0.9);
    // The next press winds up afresh and throws.
    t.link.event('p1', 'throw', { n: 'down' });
    t.run(100);
    t.link.event('p1', 'throw', { n: 'up', ms: 100 });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'throw')).toHaveLength(1);
  });

  it('winds up from a press made during a pause, and throws on the let-go', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.session.setPaused(true);
    t.link.event('p1', 'throw', { n: 'down' });
    t.run(200);
    t.session.setPaused(false);
    t.run(400);
    t.link.event('p1', 'throw', { n: 'up', ms: 4000 });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'throw')).toHaveLength(1);
  });

  it('holds a throw while the bomb is out, and lets it go once the bomb is back', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.link.event('p1', 'throw', { n: 'down' });
    t.run(100);
    t.link.event('p1', 'throw', { n: 'up', ms: 100 });
    t.run(20);
    // Held again at once: nothing ready, so it walks at full speed and waits.
    const full = stride(t, 'p2');
    t.link.event('p1', 'throw', { n: 'down' });
    t.run(20);
    expect(stride(t, 'p1')).toBeGreaterThan(full * 0.9);
    t.run(MIN_FLIGHT_MS + 1200);
    expect(t.sfx).toContain('explode');
    t.run(200);
    t.link.event('p1', 'throw', { n: 'up', ms: 2500 });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'throw')).toHaveLength(2);
    expect(t.sfx).not.toContain('error');
  });

  it('calls time at the limit when two are still standing with the same hearts: a draw', async () => {
    const t = start({ players: 2 });
    const spent = await t.runUntil(() => {
      headForMiddle(t, 'p1');
      headForMiddle(t, 'p2');
      return t.hud.banners.includes('Draw');
    }, 125_000);
    expect(spent).toBeGreaterThanOrEqual(ROUND_LIMIT_S * 1000 - 50);
    expect(spent).toBeLessThan(120_000);
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw' });
  }, 120_000);

  it('saves each round with its arena, and again as it ends, so a refresh keeps the wins', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, wins: { p1: 0, p2: 0 }, hits: { p1: 0, p2: 0 }, crates: { p1: 0, p2: 0 } });
    await t.runUntil(() => {
      headForMiddle(t, 'p1');
      return t.saved()?.round === 2;
    }, 130_000);
    // Saved in the break, with the win and the next arena.
    const saved = t.saved()!;
    expect(status(t, 'p1').title).toBe('Round win');
    expect(t.hud.interstitials).toEqual([]);
    expect(saved.wins).toEqual({ p1: 1, p2: 0 });
    expect(saved.seed).not.toBe(first.seed);
    await t.runUntil(() => t.screen('p1')?.template === 'gamepad', 10_000);
    expect(t.hud.interstitials).toEqual(['Round 2']);
    expect(t.saved()).toEqual(saved);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(1);
    expect(back.screen('p1')!.template).toBe('gamepad');
  }, 120_000);

  it('calls time with one on most hearts: the others still standing are told, and share second', async () => {
    const t = start({ players: 2 });
    t.run(50);
    // p2 costs itself a heart at the start.
    ownBomb(t, 'p2');
    t.run(2000);
    expect(status(t, 'p2').hearts).toEqual({ filled: HEARTS - 1, total: HEARTS });
    const spent = await t.runUntil(() => {
      headForMiddle(t, 'p1');
      headForMiddle(t, 'p2');
      return t.hud.banners.some((b) => b.endsWith('wins'));
    }, 125_000);
    expect(spent).toBeGreaterThanOrEqual(ROUND_LIMIT_S * 1000 - 2500);
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown' });
    expect(t.screen('p2')!.template).toBe('message');
    expect(status(t, 'p2')).toMatchObject({ title: 'Time', icon: 'clock', place: 2, hearts: { filled: HEARTS - 1, total: HEARTS } });
  }, 120_000);

  it('ends at once when the refresh comes in the break after the deciding round', async () => {
    const t = start({ players: 2, resume: { round: 3, seed: 5, wins: { p1: 0, p2: 2 }, hits: { p1: 1, p2: 0 }, crates: { p1: 0, p2: 0 } } });
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
  });

  it('plays best of three at two players, then ranks by wins', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      headForMiddle(t, 'p2');
      return t.session.state === 'ended';
    }, 300_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
    expect(t.hud.interstitials).toEqual(['Round 2']);
  }, 60_000);

  it('plays a whole game at twelve players and ends with sensible placements', async () => {
    const t = start({ players: 12 });
    await t.runUntil(() => {
      headForMiddle(t, 'p5');
      return t.session.state === 'ended';
    }, 300_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements[0]).toEqual(['p5']);
    expect(outcome.result.placements.flat().sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i + 1}`).sort());
  }, 120_000);

  it('runs a busy round with twelve players throwing and walking', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const a = (frame / 40 + i) * 1.3;
        if (frame % 10 === i % 10) t.link.axis(`p${i}`, 'move', Math.cos(a), Math.sin(a));
        if (frame % 50 === i) t.link.event(`p${i}`, 'throw', { n: 'down' });
        if (frame % 50 === (i + 20) % 50) t.link.event(`p${i}`, 'throw', { n: 'up', ms: (i * 97) % CHARGE_MS });
      }
      return t.saved()?.round === 2 || t.session.state === 'ended';
    }, 125_000);
    expect(t.sfx).toContain('throw');
    expect(t.sfx).toContain('explode');
    expect(t.sfx).toContain('round-end');
    // Someone was knocked out by a bomb, and their phone said by whom or how.
    const outs = Array.from({ length: 12 }, (_, i) => t.link.screensTo(`p${i + 1}`).map((s) => s.screen))
      .flat()
      .filter((s): s is MessageScreen => s?.template === 'message' && s.status.title === 'Out');
    expect(outs.length).toBeGreaterThan(0);
    for (const s of outs) expect(s.status.text).toMatch(/^(by .+|Own bomb|Caught)$/);
    // Only the last few knock-outs of a crowded round get a banner.
    const called = t.hud.banners.filter((b) => b.endsWith(' is out'));
    expect(called.length).toBeLessThanOrEqual(4);
  }, 120_000);

  it('shows powers held on the phone, with the same icons as the pickups', () => {
    expect(Object.keys(POWER_ICONS).sort()).toEqual(['blast', 'bouncy', 'double', 'shield', 'speed']);
    expect(new Set(Object.values(POWER_ICONS)).size).toBe(5);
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

  it('ends the round when a kick leaves one standing', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(t.hud.banners).not.toContain('Draw');
    t.link.remove('p2');
    t.run(100);
    // Below two players the platform stops the game itself.
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, and gives the controller back when it returns', () => {
    const t = start({ players: 2 });
    t.run(100);
    t.link.event('p2', 'throw', { n: 'down' });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    const sent = t.link.screensTo('p2').length;
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(t.link.screensTo('p2').length).toBe(sent + 1);
    expect(t.link.screensTo('p2').at(-1)!.screen!.template).toBe('gamepad');
    // The press from before the drop never turns into a throw.
    expect(t.sfx).not.toContain('throw');
  });

  it('leaves a late joiner out until the next game', () => {
    const t = start({ players: 2 });
    t.run(200);
    t.link.join(player('p9'));
    t.run(200);
    expect(t.screen('p9')).toBeNull();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.avatarOf('p9')).toBeUndefined();
  });

  it('stops after the last round even when every round is a draw', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.session.state === 'ended', MAX_ROUNDS * 125_000);
    await settle();
    expect(t.hud.interstitials).toHaveLength(MAX_ROUNDS - 1);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1', 'p2']]);
  }, 120_000);

  it('keeps the arena on the board after it has closed in', () => {
    // What is left open in the end: a strip in the middle, wide enough for a crowd.
    const open = (ROWS - 2 * RINGS_TO_CLOSE) * (COLS - 2 * RINGS_TO_CLOSE);
    expect(open).toBeGreaterThanOrEqual(3 * 17);
    expect(SHRINK_START_S + RINGS_TO_CLOSE * SHRINK_EVERY_S).toBeLessThan(ROUND_LIMIT_S);
    expect(ROUND_LIMIT_S).toBeLessThan(120);
  });
});

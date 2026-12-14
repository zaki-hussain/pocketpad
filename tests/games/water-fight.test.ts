import { afterEach, describe, expect, it } from 'vitest';

import { makeGarden } from '../../client/src/games/water-fight/garden.ts';
import game, { MAX_ROUNDS, RAIN_AT_S, WIN_ROUNDS } from '../../client/src/games/water-fight/host.ts';
import type { Saved } from '../../client/src/games/water-fight/host.ts';
import { HEARTS, PIPS } from '../../client/src/games/water-fight/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, PartPatch, StatusPanelPart } from '../../shared/controller.ts';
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
const squirt = (t: Play, id: string): ButtonPart => (t.screen(id) as GamepadScreen).right[0]!;
/** Where a player stands: the avatar is drawn a little above their feet. */
const at = (t: Play, id: string): { x: number; y: number } | null => {
  const a = t.avatarOf(id);
  return a ? { x: a.x, y: a.y + 6 } : null;
};

interface Hunt {
  trail: { x: number; y: number }[];
  detour: number;
  turn: number;
  holding: boolean;
}

/**
 * Walks `hunter` at `prey`, round hedges when stuck, and holds Squirt once in
 * range. A crude player, but enough to soak a rival who stands still.
 */
function hunt(t: Play, hunter: string, prey: string, h: Hunt): void {
  const a = at(t, hunter);
  const b = at(t, prey);
  if (!a || !b) return;
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const d = Math.hypot(dx, dy) || 1;
  h.trail.push(a);
  if (h.trail.length > 30) h.trail.shift();
  const moved = h.trail.length === 30 ? Math.hypot(a.x - h.trail[0]!.x, a.y - h.trail[0]!.y) : Infinity;
  if (h.detour > 0) {
    h.detour -= 1;
    [dx, dy] = [-dy * h.turn, dx * h.turn];
  } else if (moved < 20 && d > 120) {
    h.detour = 45;
    h.turn = -h.turn;
    h.trail = [];
  }
  t.link.axis(hunter, 'move', dx / d, dy / d);
  if (d < 280 && !h.holding) {
    t.link.event(hunter, 'squirt', { n: 'down' });
    h.holding = true;
  }
}
const newHunt = (): Hunt => ({ trail: [], detour: 0, turn: 1, holding: false });

describe('Water Fight', () => {
  it('gives every phone a stick, Squirt with a full tank, dry hearts and round wins', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toHaveLength(1);
      expect(screen.right[0]).toEqual({ type: 'button', id: 'squirt', label: 'Squirt', pips: { filled: PIPS, total: PIPS } });
      expect(screen.status).toMatchObject({ hearts: { filled: HEARTS, total: HEARTS }, pips: { filled: 0, total: WIN_ROUNDS }, tone: 'neutral' });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 0, out: false },
    ]);
    // The TV counts down to the rain.
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: RAIN_AT_S * 1000 });
  });

  it('starts players well apart, twelve of them too', () => {
    const two = start({ players: 2 });
    two.run(50);
    const a = at(two, 'p1')!;
    const b = at(two, 'p2')!;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(900);

    const twelve = start({ players: 12 });
    twelve.run(50);
    const spots = Array.from({ length: 12 }, (_, i) => at(twelve, `p${i + 1}`)!);
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(150);
  });

  it('walks where the stick points', () => {
    const t = start({ players: 2 });
    t.run(50);
    const before = at(t, 'p1')!;
    const other = at(t, 'p2')!;
    // Down if p1 starts at the top, up if at the bottom: away from the edge.
    const down = before.y < other.y ? 1 : -1;
    t.link.axis('p1', 'move', 0, down);
    t.run(500);
    const after = at(t, 'p1')!;
    expect((after.y - before.y) * down).toBeGreaterThan(100);
  });

  it('squirts on Squirt: the button counts the tank down, and reads Empty when it runs dry', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.link.event('p1', 'squirt', { n: 'down' });
    t.run(600);
    expect(t.sfx).toContain('throw');
    expect(squirt(t, 'p1').pips!.filled).toBeLessThan(PIPS);
    expect(squirt(t, 'p1').label).toBe('Squirt');
    t.run(2000);
    expect(squirt(t, 'p1')).toMatchObject({ label: 'Empty', pips: { filled: 0, total: PIPS } });
    t.link.event('p1', 'squirt', { n: 'up', ms: 2600 });
    t.run(100);
    t.link.event('p1', 'squirt', { n: 'down' });
    t.run(100);
    expect(t.sfx).toContain('error');
  });

  it('soaks a rival through: their hearts drain, they are out by the shooter, and the last one dry wins', async () => {
    const t = start({ players: 2 });
    const h = newHunt();
    await t.runUntil(() => {
      hunt(t, 'p1', 'p2', h);
      return status(t, 'p2').title === 'Out';
    }, RAIN_AT_S * 1000 - 1000);
    const hearts = t.link
      .patchesTo('p2')
      .filter((p) => p.partId === 'state')
      .map((p) => p.patch as PartPatch<StatusPanelPart>)
      .filter((p) => p.hearts);
    expect(hearts.map((p) => p.hearts!.filled)).toEqual([3, 2, 1]);
    expect(hearts.at(-1)!.tone).toBe('warn');
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'by P1', place: 2, tone: 'bad' });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown', pips: { filled: 1, total: WIN_ROUNDS }, tone: 'good' });
    expect(t.hud.banners.at(-1)).toBe('P1 wins');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(1);
  });

  it('rains at a minute and ends a round of idlers as a draw by about 95 s', async () => {
    const t = start({ players: 3 });
    t.run(RAIN_AT_S * 1000 - 500);
    expect(t.hud.banners).not.toContain('Rain');
    t.run(1000);
    expect(t.hud.banners).toContain('Rain');
    expect(t.hud.timers.at(-1)).toBeNull();
    expect(t.music).toContain('tense');
    const spent = await t.runUntil(() => t.hud.banners.includes('Draw'), 40_000);
    expect(RAIN_AT_S * 1000 - 500 + 1000 + spent).toBeLessThan(96_000);
    // Soaked together: one Draw, no "is soaked" on top of it.
    for (const id of ['p1', 'p2', 'p3']) expect(status(t, id)).toMatchObject({ title: 'Draw' });
    expect(t.hud.banners.filter((b) => b.endsWith('is soaked'))).toEqual([]);
  });

  it('saves each round with its garden, and a refresh replays it with the scores kept', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, wins: { p1: 0, p2: 0 }, outs: { p1: 0, p2: 0 }, landed: { p1: 0, p2: 0 } });
    const h = newHunt();
    await t.runUntil(() => {
      hunt(t, 'p1', 'p2', h);
      return t.saved()?.round === 2;
    }, 120_000);
    const saved = t.saved()!;
    expect(saved.wins).toEqual({ p1: 1, p2: 0 });
    expect(saved.outs).toEqual({ p1: 1, p2: 0 });
    expect(saved.landed.p1).toBeGreaterThanOrEqual(28);
    expect(saved.seed).not.toBe(first.seed);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
    // The same garden: the players start on its start spots.
    back.run(50);
    const spawns = makeGarden(createRandom(saved.seed), 2).spawns.slice(0, 2);
    for (const id of ['p1', 'p2']) {
      const p = at(back, id)!;
      expect(spawns.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < 2)).toBe(true);
    }
  });

  it('plays to two round wins, then ranks by wins, with the awards', async () => {
    const t = start({ players: 3 });
    let h = newHunt();
    let round = 1;
    const ended = (): boolean => t.session.state === 'ended';
    await t.runUntil(() => {
      if (ended()) return true;
      if ((t.saved()?.round ?? round) !== round) {
        round = t.saved()!.round;
        h = newHunt();
        t.link.event('p1', 'squirt', { n: 'up', ms: 1 });
      }
      const prey = status(t, 'p2').title === 'Out' ? 'p3' : 'p2';
      hunt(t, 'p1', prey, h);
      if (h.holding && t.screen('p1')?.template === 'gamepad' && squirt(t, 'p1').label === 'Empty') {
        t.link.event('p1', 'squirt', { n: 'up', ms: 1 });
        h.holding = false;
      }
      return ended();
    }, 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements[0]).toEqual(['p1']);
    expect(outcome.result.placements.flat().sort()).toEqual(['p1', 'p2', 'p3']);
    expect(outcome.result.awards?.map((a) => a.title)).toContain('Sharp shot');
    expect(outcome.result.awards?.every((a) => a.playerId === 'p1')).toBe(true);
  }, 60_000);

  it('ends a game of twelve after at most four rounds, everyone placed', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    let rounds = 1;
    await t.runUntil(() => {
      frame += 1;
      rounds = Math.max(rounds, t.saved()?.round ?? 0);
      for (let i = 1; i <= 12; i++) {
        const a = (frame / 50 + i) * 1.7;
        if (frame % 12 === i % 12) t.link.axis(`p${i}`, 'move', Math.cos(a), Math.sin(a));
        if (frame % 40 === i) t.link.event(`p${i}`, 'squirt', { n: 'down' });
        if (frame % 40 === (i + 15) % 40) t.link.event(`p${i}`, 'squirt', { n: 'up', ms: 250 });
      }
      return t.session.state === 'ended';
    }, MAX_ROUNDS * 120_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat()).toHaveLength(12);
    expect(rounds).toBeLessThanOrEqual(MAX_ROUNDS);
    expect(t.sfx).toContain('throw');
    expect(t.sfx).toContain('hit');
  }, 60_000);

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

  it('gives the round to the last one dry when a kick leaves one', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    // Below two players the platform stops the game itself.
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, standing still', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.link.axis('p2', 'move', 1, 0);
    t.link.event('p2', 'squirt', { n: 'down' });
    t.link.disconnect('p2');
    t.run(100);
    const here = at(t, 'p2')!;
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.run(1000);
    expect(at(t, 'p2')!.x).toBeCloseTo(here.x, 0);
    const pips = squirt(t, 'p2').pips!.filled;
    t.run(1000);
    expect(squirt(t, 'p2').pips!.filled).toBe(pips);
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });
});

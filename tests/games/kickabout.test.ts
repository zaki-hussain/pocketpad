import { describe, expect, it } from 'vitest';

import game, { END_MS, GOAL_BREAK_MS, GOLDEN_MS, KICKOFF_MS, SAVE_EVERY_MS, TEAMS_EARLY_MS, TEAMS_MS } from '../../client/src/games/kickabout/host.ts';
import type { Saved } from '../../client/src/games/kickabout/host.ts';
import { CHARGE_MS, DASH_COOLDOWN_MS, PITCH } from '../../client/src/games/kickabout/world.ts';
import type { ChoiceListPart, FormScreen, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

type Game = ReturnType<typeof playGame<Saved>>;

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Game {
  const t = playGame(game, o);
  t.go();
  return t;
}

/** A game picked up at a kick-off with these sides (p1, p2, … in order) and score. */
function fromKickOff(sides: ('left' | 'right')[], extra: Partial<Saved> = {}, options: Record<string, number> = {}): Game {
  const ids = sides.map((_, i) => `p${i + 1}`);
  const resume: Saved = {
    phase: 'play',
    sides: Object.fromEntries(ids.map((id, i) => [id, sides[i]!])),
    score: { left: 0, right: 0 },
    leftMs: 180_000,
    golden: false,
    goals: {},
    saves: {},
    ...extra,
  };
  return start({ players: sides.length, resume, options });
}

const status = (t: Game, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  if (screen.template === 'gamepad' || screen.template === 'message') return screen.status!;
  throw new Error(`${id} has a ${screen.template} screen`);
};
const teamPart = (t: Game, id: string): ChoiceListPart => (t.screen(id) as FormScreen).content as ChoiceListPart;
const sideOf = (t: Game, id: string): string => {
  const screen = t.screen(id)!;
  if (screen.template === 'form') return teamPart(t, id).selected![0]!;
  return status(t, id).text!;
};
const choose = (t: Game, id: string, side: 'left' | 'right'): void => t.link.event(id, 'team', { n: 'choose', ids: [side] });

/** p1 on the left runs straight at the ball and on into the right goal, while p2 steps out of the way. */
async function p1Scores(t: Game): Promise<void> {
  const before = t.hud.banners.length;
  await t.runUntil(() => {
    t.link.axis('p1', 'move', 1, 0);
    t.link.axis('p2', 'move', 0, -1);
    return t.hud.banners.slice(before).some((b) => /scores$/.test(b));
  }, 15_000);
  t.link.axis('p1', 'move', 0, 0);
  t.link.axis('p2', 'move', 0, 0);
}

describe('Kickabout', () => {
  it('gives every phone a stick, Kick that charges and Dash on a cooldown, ready before GO', () => {
    const t = playGame(game, { players: 4 });
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toEqual([
        { type: 'button', id: 'kick', label: 'Kick', icon: 'kick', chargeMs: CHARGE_MS },
        { type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', cooldownMs: DASH_COOLDOWN_MS },
      ]);
      expect(screen.status).toMatchObject({ id: 'state', title: '0 – 0' });
      expect(['Left', 'Right']).toContain(screen.status!.text);
    }
  });

  it('shows even sides at GO and lets anyone swap on their phone', () => {
    for (const n of [2, 3, 4, 7, 12]) {
      const t = start({ players: n });
      const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const left = ids.filter((id) => sideOf(t, id) === 'left');
      expect(left.length).toBe(Math.ceil(n / 2));
      for (const id of ids) {
        const screen = t.screen(id) as FormScreen;
        expect(screen.template).toBe('form');
        expect(screen.timer).toMatchObject({ type: 'timer', durationMs: TEAMS_MS });
        const part = teamPart(t, id);
        expect(part.options.map((o) => o.id)).toEqual(['left', 'right']);
        // Everyone else, by side.
        expect([...part.peerPicks!.left!, ...part.peerPicks!.right!].sort()).toEqual(ids.filter((x) => x !== id).sort());
      }
      expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: TEAMS_MS });
      expect(t.saved()).toMatchObject({ phase: 'teams' });
    }

    const t = fromTeams(['left', 'right', 'left', 'right']);
    choose(t, 'p1', 'right');
    t.run(50);
    expect(sideOf(t, 'p1')).toBe('right');
    expect(teamPart(t, 'p2').peerPicks).toEqual({ left: ['p3'], right: ['p1', 'p4'] });
    expect(t.sfx).toContain('select');
  });

  it('kicks off early once everyone has picked, evening the sides out with the latest pick moving', () => {
    const t = fromTeams(['left', 'right', 'left', 'right']);
    choose(t, 'p1', 'right');
    t.run(100);
    choose(t, 'p3', 'left');
    t.run(100);
    choose(t, 'p2', 'right');
    t.run(100);
    choose(t, 'p4', 'right');
    t.run(TEAMS_EARLY_MS + 50);
    expect(t.screen('p1')!.template).toBe('gamepad');
    expect(['p1', 'p2', 'p3', 'p4'].map((id) => sideOf(t, id))).toEqual(['Right', 'Right', 'Left', 'Left']);
    expect(t.hud.banners).toContain('P4 swaps');
    expect(t.saved()).toMatchObject({ phase: 'play', sides: { p1: 'right', p2: 'right', p3: 'left', p4: 'left' } });
  });

  it('runs the clocks on the TV and the phones down to the early kick-off once everyone has picked', () => {
    const t = fromTeams(['left', 'right']);
    const fullBar = (t.screen('p1') as FormScreen).timer!.endsAt;
    t.run(1000);
    choose(t, 'p1', 'left');
    choose(t, 'p2', 'right');
    t.run(50);
    const left = t.hud.timers.at(-1)!.endsAt - t.ctx.time.now();
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(TEAMS_EARLY_MS);
    const bar = (t.screen('p1') as FormScreen).timer!;
    expect(bar.durationMs).toBe(TEAMS_MS);
    expect(fullBar - bar.endsAt).toBeGreaterThan(TEAMS_MS - 1050 - TEAMS_EARLY_MS - 100);
  });

  it('kicks off when time to pick runs out, moving those who never picked first', () => {
    const t = fromTeams(['left', 'right', 'left', 'right', 'left']);
    choose(t, 'p1', 'right');
    choose(t, 'p3', 'right');
    t.run(TEAMS_MS - 500);
    expect(t.screen('p1')!.template).toBe('form');
    t.run(600);
    // 1 v 4: two move back, the never-pickers from the last seat up.
    expect(['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => sideOf(t, id))).toEqual(['Right', 'Right', 'Right', 'Left', 'Left']);
    expect(t.hud.banners).toEqual(['P4 swaps']);
  });

  it('starts the clock at the first kick-off and plays on it', () => {
    const t = fromKickOff(['left', 'right'], {}, { minutes: 2 });
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: 120_000 });
    t.run(KICKOFF_MS + 100);
    expect(t.hud.timers.at(-1)!.endsAt - t.ctx.time.now()).toBeGreaterThan(119_000);
    expect(t.sfx).toContain('countdown-go');
  });

  it('kicks on Kick and dashes on Dash, each with its sound', () => {
    const t = fromKickOff(['left', 'right']);
    t.run(KICKOFF_MS + 100);
    // p1 runs up to the ball, then kicks.
    t.link.axis('p1', 'move', 1, 0);
    t.run(400);
    t.link.event('p1', 'kick', { n: 'down' });
    t.run(200);
    t.link.event('p1', 'kick', { n: 'up', ms: 200 });
    t.run(50);
    expect(t.sfx).toContain('kick');
    t.link.event('p2', 'dash', { n: 'down' });
    t.run(50);
    t.link.event('p2', 'dash', { n: 'down' });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'whoosh')).toHaveLength(1);
  });

  it('scores a goal: the score, the banner, the phones, then a kick-off saved with the score', async () => {
    const t = fromKickOff(['left', 'right']);
    t.run(KICKOFF_MS + 50);
    await p1Scores(t);
    expect(t.hud.banners).toContain('P1 scores');
    expect(t.sfx).toContain('goal');
    expect(status(t, 'p1')).toMatchObject({ title: '1 – 0', text: 'Left' });
    expect(status(t, 'p2')).toMatchObject({ title: '1 – 0', text: 'Right' });
    // The phones keep their gamepad through the break: a fresh screen would drop a held Kick.
    const screens = t.link.screensTo('p1').length;
    t.run(GOAL_BREAK_MS + 100);
    expect(t.link.screensTo('p1')).toHaveLength(screens);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ phase: 'play', score: { left: 1, right: 0 }, goals: { p1: 1, p2: 0 } });
    expect(saved.leftMs).toBeLessThan(180_000 - GOAL_BREAK_MS);
  });

  it('comes back from a refresh at the last kick-off, with the score and the clock as they were', () => {
    const t = fromKickOff(['left', 'right', 'right'], { score: { left: 2, right: 1 }, leftMs: 50_000, goals: { p1: 2, p2: 1 } });
    // No picking sides again.
    expect(t.screen('p1')!.template).toBe('gamepad');
    expect(status(t, 'p1')).toMatchObject({ title: '2 – 1', text: 'Left' });
    expect(status(t, 'p3')).toMatchObject({ title: '2 – 1', text: 'Right' });
    t.run(KICKOFF_MS + 100);
    expect(t.hud.timers.at(-1)!.endsAt - t.ctx.time.now()).toBeGreaterThan(49_000);
    expect(t.hud.timers.at(-1)!.endsAt - t.ctx.time.now()).toBeLessThanOrEqual(50_000);
    expect(t.saved()).toMatchObject({ phase: 'play', score: { left: 2, right: 1 }, leftMs: 50_000 });
  });

  it('saves the clock now and then during play, so a refresh in a goalless spell loses little', () => {
    const t = fromKickOff(['left', 'right'], { leftMs: 100_000 });
    t.run(KICKOFF_MS + SAVE_EVERY_MS);
    const saved = t.saved()!;
    expect(saved.phase).toBe('play');
    expect(saved.leftMs).toBeGreaterThan(100_000 - SAVE_EVERY_MS - 500);
    expect(saved.leftMs).toBeLessThan(100_000 - SAVE_EVERY_MS + KICKOFF_MS + 500);
    const back = start({ players: 2, resume: saved });
    back.run(KICKOFF_MS + 100);
    expect(back.hud.timers.at(-1)!.endsAt - back.ctx.time.now()).toBeLessThanOrEqual(saved.leftMs);
  });

  it('comes back to picking sides if the refresh came then', () => {
    const t = fromTeams(['right', 'left', 'left']);
    expect(t.screen('p1')!.template).toBe('form');
    expect(teamPart(t, 'p1').selected).toEqual(['right']);
  });

  it('ends a match with a lead at full time: the winning side shares first place', async () => {
    const t = fromKickOff(['left', 'right', 'left', 'right'], { score: { left: 1, right: 0 }, leftMs: 3000, goals: { p3: 1 } });
    await t.runUntil(() => t.session.state === 'ended', 20_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([
      ['p1', 'p3'],
      ['p2', 'p4'],
    ]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p3', title: 'Most goals', value: '1' }]);
    expect(t.hud.banners).toContain('Full time');
    expect((t.screen('p1') as MessageScreen).status).toMatchObject({ title: 'Win', tone: 'good' });
    expect((t.screen('p2') as MessageScreen).status).toMatchObject({ title: 'Beaten', tone: 'bad' });
  });

  it('goes to golden goal when level, and the next goal wins it', async () => {
    const t = fromKickOff(['left', 'right'], { leftMs: 2000 });
    await t.runUntil(() => t.hud.banners.includes('Golden goal'), 10_000);
    expect(t.music).toContain('tense');
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: GOLDEN_MS });
    expect(t.saved()).toMatchObject({ golden: true });
    // Back to the kick-off spots is not needed: play runs on.
    await p1Scores(t);
    await t.runUntil(() => t.session.state === 'ended', GOAL_BREAK_MS + END_MS + 1000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Most goals', value: '1' }]);
  });

  it('calls it a draw when the golden goal never comes', async () => {
    const t = fromKickOff(['left', 'right', 'left'], { golden: true, leftMs: 3000 });
    await t.runUntil(() => t.session.state === 'ended', 20_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1', 'p2', 'p3']]);
    expect(t.hud.banners).toContain('Draw');
    expect((t.screen('p1') as MessageScreen).status).toMatchObject({ title: 'Draw' });
  });

  it('takes a kicked player out at once, and keeps the sides playable', () => {
    const t = fromKickOff(['left', 'right', 'left']);
    t.run(KICKOFF_MS + 500);
    t.link.remove('p2');
    t.run(100);
    expect(t.drawn().length).toBe(2);
    // Two against none: the one nearer the halfway line crosses over.
    expect(['p1', 'p3'].map((id) => sideOf(t, id)).sort()).toEqual(['Left', 'Right']);
    expect(t.hud.banners.some((b) => /swaps$/.test(b))).toBe(true);
    expect(t.session.state).toBe('running');

    const u = fromKickOff(['left', 'right', 'left', 'right']);
    u.run(KICKOFF_MS + 500);
    u.link.remove('p4');
    u.run(100);
    expect(['p1', 'p2', 'p3'].map((id) => sideOf(u, id))).toEqual(['Left', 'Right', 'Left']);
    expect(u.hud.banners).toEqual([]);
  });

  it('takes a kicked player off the side picker too', () => {
    const t = fromTeams(['left', 'right', 'left', 'right']);
    t.link.remove('p3');
    t.run(50);
    expect(teamPart(t, 'p1').peerPicks).toEqual({ left: [], right: ['p2', 'p4'] });
  });

  it('shows a player whose phone has gone as asleep, and gives the controller back', () => {
    const t = fromKickOff(['left', 'right']);
    t.run(KICKOFF_MS + 100);
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(t.link.screensTo('p2').at(-1)!.screen!.template).toBe('gamepad');
  });

  it('plays a whole match at two players and ends with sensible placements', async () => {
    const t = start({ players: 2, options: { minutes: 1 } });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      chase(t, ['p1', 'p2'], frame);
      return t.session.state === 'ended';
    }, 200_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    const placed = outcome.result.placements.flat().sort();
    expect(placed).toEqual(['p1', 'p2']);
    expect(outcome.result.placements.length).toBeGreaterThanOrEqual(1);
  });

  it('plays a whole match with twelve players', async () => {
    const t = start({ players: 12, options: { minutes: 1 } });
    const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      chase(t, ids, frame);
      return t.session.state === 'ended';
    }, 200_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.flat().sort()).toEqual(ids.sort());
    expect(t.sfx).toContain('kick');
    // Everyone was drawn on the pitch.
    for (const d of t.drawn()) {
      expect(d.x).toBeGreaterThan(PITCH.x);
      expect(d.x).toBeLessThan(PITCH.x + PITCH.w);
    }
  });
});

/** A game picked up while sides were being picked. */
function fromTeams(sides: ('left' | 'right')[]): Game {
  const ids = sides.map((_, i) => `p${i + 1}`);
  return start({
    players: sides.length,
    resume: { phase: 'teams', sides: Object.fromEntries(ids.map((id, i) => [id, sides[i]!])), score: { left: 0, right: 0 }, leftMs: 180_000, golden: false, goals: {}, saves: {} },
  });
}

/** Everyone wanders, kicks and dashes now and then, each at their own pace. */
function chase(t: Game, ids: string[], frame: number): void {
  ids.forEach((id, i) => {
    if (frame % 20 === i % 20) {
      const a = frame / 30 + i * 1.7;
      t.link.axis(id, 'move', Math.cos(a), Math.sin(a));
    }
    if (frame % 40 === (i * 3) % 40) t.link.event(id, 'kick', { n: 'down' });
    if (frame % 40 === (i * 3 + 10) % 40) t.link.event(id, 'kick', { n: 'up', ms: (i * 97) % 900 });
    if (frame % 150 === (i * 11) % 150) t.link.event(id, 'dash', { n: 'down' });
    if (frame % 200 === i) t.link.event(id, 'team', { n: 'choose', ids: [i % 3 === 0 ? 'left' : 'right'] });
  });
}

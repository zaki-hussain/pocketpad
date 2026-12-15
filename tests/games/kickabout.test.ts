import { describe, expect, it } from 'vitest';

import game, { END_MS, GOAL_BREAK_MS, GOLDEN_MS, KICKOFF_MS, SAVE_EVERY_MS, TEAMS_EARLY_MS, TEAMS_MS } from '../../client/src/games/kickabout/host.ts';
import type { Saved } from '../../client/src/games/kickabout/host.ts';
import { CHARGE_MS, DASH_COOLDOWN_MS, PITCH, PLAYER_SPEED } from '../../client/src/games/kickabout/world.ts';
import type { ChoiceListPart, FormScreen, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

type Game = ReturnType<typeof playGame<Saved>> & {
  /** Every piece of text drawn on the TV so far (messages under the scoreboard, the scoreboard). */
  captions: Set<string>;
  /** The charge rings drawn in the last frame: where, and how full (0..1). */
  rings: { x: number; charge: number }[];
};

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Game {
  const t = playGame(game, o) as Game;
  t.captions = new Set();
  t.rings = [];
  const g = t.stage.g as unknown as Record<string, unknown>;
  g.fillText = (text: string) => void t.captions.add(text);
  // A charge ring is the only part-ellipse drawn: from the top, round by the charge.
  g.ellipse = (x: number, _y: number, _rx: number, _ry: number, _r: number, from: number, to: number) => {
    if (from !== 0) t.rings.push({ x, charge: (to - from) / (Math.PI * 2) });
  };
  const before = t.stage.onBegin;
  t.stage.onBegin = () => {
    before?.();
    t.rings = [];
  };
  t.go();
  return t;
}

/** How full p's charge ring is now (0 for none). */
function ringOf(t: Game, id: string): number {
  const at = t.avatarOf(id)!;
  return t.rings.find((r) => Math.abs(r.x - at.x) < 0.5)?.charge ?? 0;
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
  t.captions.clear();
  await t.runUntil(() => {
    t.link.axis('p1', 'move', 1, 0);
    t.link.axis('p2', 'move', 0, -1);
    return [...t.captions].some((b) => /scores$/.test(b));
  }, 15_000);
  t.link.axis('p1', 'move', 0, 0);
  t.link.axis('p2', 'move', 0, 0);
}

describe('Kickabout', () => {
  it('gives every phone a stick, Kick that charges and Dash, ready before GO, naming no side yet', () => {
    const t = playGame(game, { players: 4 });
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toEqual([
        { type: 'button', id: 'kick', label: 'Kick', icon: 'kick', chargeMs: CHARGE_MS },
        // Dash's lock comes from the game alone: one already over, so the ring shows empty.
        { type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', cooldownUntil: t.link.now },
      ]);
      // The sides are dealt again if the host changes an option, so none is shown before GO.
      expect(screen.status).toBeUndefined();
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

  it('kicks off early once everyone has picked, evening the sides out by moving a swapper back', () => {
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
    // 1 v 3: p1 swapped, so p1 goes back; the others kept the side they were dealt.
    expect(['p1', 'p2', 'p3', 'p4'].map((id) => sideOf(t, id))).toEqual(['Left', 'Right', 'Left', 'Right']);
    expect(t.captions).toContain('P1 swaps');
    expect(t.saved()).toMatchObject({ phase: 'play', sides: { p1: 'left', p2: 'right', p3: 'left', p4: 'right' } });
    expect(t.hud.banners).toEqual([]);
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

  it('kicks off when time to pick runs out, moving the latest swapper back first', () => {
    const t = fromTeams(['left', 'right', 'left', 'right', 'left']);
    choose(t, 'p1', 'right');
    t.run(300);
    choose(t, 'p3', 'right');
    t.run(TEAMS_MS - 800);
    expect(t.screen('p1')!.template).toBe('form');
    t.run(600);
    // 1 v 4: one goes back, the latest swapper; the untapped keep the side they were shown.
    expect(['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => sideOf(t, id))).toEqual(['Right', 'Right', 'Left', 'Right', 'Left']);
    expect([...t.captions].filter((c) => /swaps?$/.test(c))).toEqual(['P3 swaps']);
  });

  it('counts a swap back to the side dealt as no swap', () => {
    const t = fromTeams(['left', 'right', 'left', 'right']);
    choose(t, 'p1', 'right');
    t.run(100);
    choose(t, 'p1', 'left');
    t.run(100);
    choose(t, 'p4', 'left');
    t.run(TEAMS_MS);
    // 3 v 1: p4 is the only one off their dealt side.
    expect(['p1', 'p2', 'p3', 'p4'].map((id) => sideOf(t, id))).toEqual(['Left', 'Right', 'Left', 'Right']);
  });

  it('comes back from a refresh while picking sides with the picks and the time left', () => {
    const t = fromTeams(['left', 'right', 'left', 'right']);
    choose(t, 'p1', 'right');
    t.run(200);
    choose(t, 'p2', 'right');
    t.run(3000);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ phase: 'teams', sides: { p1: 'right', p2: 'right', p3: 'left', p4: 'right' } });
    // Saved at each pick and every 2 s.
    expect(saved.teamsLeftMs).toBeGreaterThanOrEqual(TEAMS_MS - 3200 - 50);
    expect(saved.teamsLeftMs).toBeLessThanOrEqual(TEAMS_MS - 3200 + 2050);

    const back = start({ players: 4, resume: saved });
    // Not dealt again, nor evened out yet.
    expect(['p1', 'p2', 'p3', 'p4'].map((id) => sideOf(back, id))).toEqual(['right', 'right', 'left', 'right']);
    const left = back.hud.timers.at(-1)!.endsAt - back.ctx.time.now();
    expect(left).toBeLessThanOrEqual(saved.teamsLeftMs!);
    expect(left).toBeGreaterThan(saved.teamsLeftMs! - 100);
    expect((back.screen('p3') as FormScreen).timer!.endsAt - back.link.now).toBeLessThanOrEqual(saved.teamsLeftMs! + 50);
    // p3 and p4 tap: everyone has, so it kicks off early, and p1 (who swapped) goes back.
    choose(back, 'p3', 'left');
    choose(back, 'p4', 'right');
    back.run(TEAMS_EARLY_MS + 50);
    expect(['p1', 'p2', 'p3', 'p4'].map((id) => sideOf(back, id))).toEqual(['Left', 'Right', 'Left', 'Right']);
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
    expect(t.captions).toContain('P1 scores');
    expect(t.hud.banners).toEqual([]);
    expect(t.sfx).toContain('goal');
    // Each phone puts its own side's goals first.
    expect(status(t, 'p1')).toMatchObject({ title: '1 – 0', text: 'Left', tone: 'good' });
    expect(status(t, 'p2')).toMatchObject({ title: '0 – 1', text: 'Right', tone: 'bad' });
    // Saved at once: a refresh in the break keeps the goal.
    expect(t.saved()).toMatchObject({ phase: 'play', score: { left: 1, right: 0 }, goals: { p1: 1 } });
    // The phones keep their gamepad through the break: a fresh screen would drop a held Kick.
    const screens = t.link.screensTo('p1').length;
    t.run(GOAL_BREAK_MS + 100);
    expect(t.link.screensTo('p1')).toHaveLength(screens);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ phase: 'play', score: { left: 1, right: 0 }, goals: { p1: 1, p2: 0 } });
    expect(saved.leftMs).toBeLessThan(180_000 - GOAL_BREAK_MS);
  });

  it('drops a charge whose Kick came up during a pause, and keeps one still held', () => {
    const t = fromKickOff(['left', 'right']);
    t.run(KICKOFF_MS + 100);
    t.link.event('p1', 'kick', { n: 'down' });
    t.run(300);
    expect(ringOf(t, 'p1')).toBeGreaterThan(0.25);
    t.session.setPaused(true);
    t.link.event('p1', 'kick', { n: 'up', ms: 3000 });
    t.run(500);
    t.session.setPaused(false);
    t.run(50);
    expect(ringOf(t, 'p1')).toBe(0);
    // No phantom slow run: full speed down the pitch.
    t.link.axis('p1', 'move', 0, 1);
    t.run(300);
    const y0 = t.avatarOf('p1')!.y;
    t.run(200);
    expect(t.avatarOf('p1')!.y - y0).toBeGreaterThan(PLAYER_SPEED * 0.2 * 0.9);

    // Held through the pause: the charge carries on from where it was.
    const u = fromKickOff(['left', 'right']);
    u.run(KICKOFF_MS + 100);
    u.link.event('p1', 'kick', { n: 'down' });
    u.run(300);
    u.session.setPaused(true);
    u.run(2000);
    u.session.setPaused(false);
    u.run(50);
    expect(ringOf(u, 'p1')).toBeGreaterThan(0.3);
    expect(ringOf(u, 'p1')).toBeLessThan(0.5);
  });

  it('starts a Kick held through a goal break charging from nothing at the kick-off', async () => {
    const t = fromKickOff(['left', 'right']);
    t.run(KICKOFF_MS + 50);
    t.link.event('p2', 'kick', { n: 'down' });
    await p1Scores(t);
    t.run(GOAL_BREAK_MS);
    expect(ringOf(t, 'p2')).toBe(0);
    await t.runUntil(() => ringOf(t, 'p2') > 0, KICKOFF_MS + 500);
    t.run(200);
    expect(ringOf(t, 'p2')).toBeLessThan(0.4);
  });

  it('knocks the charge out of a shoved player, and starts it again from nothing if Kick stays down', async () => {
    const t = fromKickOff(['left', 'right']);
    t.run(KICKOFF_MS + 50);
    // p1 goes up the pitch, away from the ball, and holds Kick.
    t.link.axis('p1', 'move', 0, -1);
    t.run(500);
    t.link.axis('p1', 'move', 0, 0);
    t.link.event('p1', 'kick', { n: 'down' });
    // p2 runs at p1 and dashes into them.
    await t.runUntil(() => {
      const a = t.avatarOf('p1')!;
      const b = t.avatarOf('p2')!;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      t.link.axis('p2', 'move', (a.x - b.x) / d, (a.y - b.y) / d);
      return d < 150;
    }, 3000);
    const before = ringOf(t, 'p1');
    expect(before).toBeGreaterThan(0.3);
    t.link.event('p2', 'dash', { n: 'down' });
    await t.runUntil(() => t.sfx.includes('push'), 500);
    t.link.axis('p2', 'move', 0, 0);
    t.run(50);
    expect(ringOf(t, 'p1')).toBe(0);
    t.run(600);
    expect(ringOf(t, 'p1')).toBeGreaterThan(0);
    expect(ringOf(t, 'p1')).toBeLessThan(0.7);
  });

  it('keeps a goal through a refresh straight after it, and the scorer keeps it in the awards', async () => {
    const t = fromKickOff(['left', 'right'], { leftMs: 6000 });
    t.run(KICKOFF_MS + 50);
    await p1Scores(t);
    t.run(600);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ phase: 'play', score: { left: 1, right: 0 }, goals: { p1: 1 } });
    const back = start({ players: 2, resume: saved });
    expect(status(back, 'p1')).toMatchObject({ title: '1 – 0' });
    await back.runUntil(() => back.session.state === 'ended', 20_000);
    await settle();
    const outcome = back.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Most goals', value: '1' }]);
  });

  it('goes straight to the results after a refresh in a goal break that runs the clock out, with the goal kept', async () => {
    // p1 scores about 2.5 s into play, so the clock runs out during the break.
    const t = fromKickOff(['left', 'right'], { leftMs: 4000, goals: { p1: 2 }, score: { left: 2, right: 2 } });
    t.run(KICKOFF_MS + 50);
    await p1Scores(t);
    t.run(600);
    const saved = t.saved()!;
    // Saved as the clock will stand at the next kick-off: none left.
    expect(saved).toMatchObject({ phase: 'play', score: { left: 3, right: 2 }, goals: { p1: 3 }, leftMs: 0 });
    const back = start({ players: 2, resume: saved });
    back.run(100);
    // No kick-off, no more play: the final whistle at once.
    expect((back.screen('p1') as MessageScreen).status).toMatchObject({ title: 'Win', text: '3 – 2' });
    expect(back.saved()).toMatchObject({ phase: 'over', winner: 'left' });
    await back.runUntil(() => back.session.state === 'ended', END_MS + 500);
    await settle();
    const outcome = back.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Most goals', value: '3' }]);
  });

  it('keeps the result through a refresh after the final whistle', async () => {
    const t = fromKickOff(['left', 'right', 'left'], { score: { left: 0, right: 2 }, leftMs: 1000, goals: { p2: 2 } });
    await t.runUntil(() => t.saved()?.phase === 'over', 5000);
    expect(t.saved()).toMatchObject({ phase: 'over', winner: 'right', score: { left: 0, right: 2 } });
    // Under the countdown that runs again, the phones already show the result.
    const counting = playGame(game, { players: 3, resume: t.saved()! });
    expect((counting.screen('p2') as MessageScreen).status).toMatchObject({ title: 'Win' });
    expect((counting.screen('p1') as MessageScreen).status).toMatchObject({ title: 'Beaten' });
    const back = start({ players: 3, resume: t.saved()! });
    expect((back.screen('p2') as MessageScreen).status).toMatchObject({ title: 'Win' });
    await back.runUntil(() => back.session.state === 'ended', END_MS + 1000);
    await settle();
    const outcome = back.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p2'], ['p1', 'p3']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p2', title: 'Most goals', value: '2' }]);
    // A golden goal is the final whistle too.
    const g = fromKickOff(['left', 'right'], { golden: true, leftMs: 30_000 });
    g.run(KICKOFF_MS + 50);
    await p1Scores(g);
    expect(g.saved()).toMatchObject({ phase: 'over', winner: 'left', score: { left: 1, right: 0 } });
  });

  it('locks Dash on the phone only when the game dashes, and dashes on the resume for a press made in a pause', () => {
    const lockLeft = (t: Game, id: string): number => {
      const dash = (t.screen(id) as GamepadScreen).right!.find((p) => p.id === 'dash') as { cooldownUntil?: number };
      return (dash.cooldownUntil ?? 0) - t.link.now;
    };
    const t = fromKickOff(['left', 'right']);
    // Pressed while the players walk to their places: ignored, and the button stays free.
    t.link.event('p2', 'dash', { n: 'down' });
    t.run(50);
    t.link.event('p2', 'dash', { n: 'up', ms: 50 });
    expect(t.sfx).not.toContain('whoosh');
    expect(lockLeft(t, 'p2')).toBeLessThanOrEqual(0);
    t.run(KICKOFF_MS + 100);
    // A dash locks the phone's button for the game's own cooldown, on the server clock.
    t.link.event('p2', 'dash', { n: 'down' });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'whoosh')).toHaveLength(1);
    expect(lockLeft(t, 'p2')).toBeGreaterThan(DASH_COOLDOWN_MS - 100);
    expect(lockLeft(t, 'p2')).toBeLessThanOrEqual(DASH_COOLDOWN_MS);
    // Pressed during a pause: nothing while frozen, a dash as play resumes.
    t.session.setPaused(true);
    t.link.event('p1', 'dash', { n: 'down' });
    t.link.event('p1', 'dash', { n: 'up', ms: 80 });
    t.run(1000);
    expect(t.sfx.filter((s) => s === 'whoosh')).toHaveLength(1);
    expect(lockLeft(t, 'p1')).toBeLessThanOrEqual(0);
    t.session.setPaused(false);
    t.run(50);
    expect(t.sfx.filter((s) => s === 'whoosh')).toHaveLength(2);
    expect(lockLeft(t, 'p1')).toBeGreaterThan(DASH_COOLDOWN_MS - 100);
  });

  it('comes back from a refresh at the last kick-off, with the score and the clock as they were', () => {
    const t = fromKickOff(['left', 'right', 'right'], { score: { left: 2, right: 1 }, leftMs: 50_000, goals: { p1: 2, p2: 1 } });
    // No picking sides again.
    expect(t.screen('p1')!.template).toBe('gamepad');
    expect(status(t, 'p1')).toMatchObject({ title: '2 – 1', text: 'Left' });
    expect(status(t, 'p3')).toMatchObject({ title: '1 – 2', text: 'Right' });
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
    expect(t.captions).toContain('Full time');
    expect((t.screen('p1') as MessageScreen).status).toMatchObject({ title: 'Win', tone: 'good' });
    expect((t.screen('p2') as MessageScreen).status).toMatchObject({ title: 'Beaten', tone: 'bad' });
  });

  it('goes to golden goal when level, and the next goal wins it', async () => {
    const t = fromKickOff(['left', 'right'], { leftMs: 2000 });
    await t.runUntil(() => t.captions.has('Golden goal'), 10_000);
    // Said once, on the scoreboard, not again as a banner.
    expect(t.hud.banners).toEqual([]);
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
    expect(t.captions).toContain('Draw');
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
    expect([...t.captions].some((b) => /swaps$/.test(b))).toBe(true);
    expect(t.session.state).toBe('running');

    const u = fromKickOff(['left', 'right', 'left', 'right']);
    u.run(KICKOFF_MS + 500);
    u.link.remove('p4');
    u.run(100);
    expect(['p1', 'p2', 'p3'].map((id) => sideOf(u, id))).toEqual(['Left', 'Right', 'Left']);
    expect([...u.captions].some((b) => /swaps?$/.test(b))).toBe(false);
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

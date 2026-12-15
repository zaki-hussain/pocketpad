// Tug of War played through the SDK with fake phones (tests/games/harness.ts).
// The rules themselves are tested in tug-of-war-rules.test.ts.

import { afterEach, describe, expect, it } from 'vitest';

import { BEAT_Y, CENTRE_X, DRUM_R, GROUND_Y, MUD_DROP, PIT_HALF } from '../../client/src/games/tug-of-war/art.ts';
import game, { BREAK_MS } from '../../client/src/games/tug-of-war/host.ts';
import type { Saved } from '../../client/src/games/tug-of-war/host.ts';
import { BACK_REACH, FACE_LOW, TAG_FONT, tagWidth } from '../../client/src/games/tug-of-war/layout.ts';
import { ROUND_MS, TEMPO_MS, WINS_NEEDED } from '../../client/src/games/tug-of-war/rules.ts';
import type { Team } from '../../client/src/games/tug-of-war/rules.ts';
import { STEP_MS, safeArea } from '../../client/src/sdk/helpers.ts';
import type { MessageScreen, StatusPanelPart, TapScreen } from '../../shared/controller.ts';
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

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const zone = (t: Play, id: string): TapScreen['zone'] => (t.screen(id) as TapScreen).zone;
const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'tap' ? screen.status! : (screen as MessageScreen).status;
};
const teamOf = (t: Play, id: string): Team => zone(t, id).team!;
const members = (t: Play, team: Team, n: number): string[] => ids(n).filter((id) => t.screen(id)?.template === 'tap' && teamOf(t, id) === team);
const side = (team: Team): string => (team === 1 ? 'Left' : 'Right');
const kicks = (t: Play): number => t.sfx.filter((s) => s === 'kick').length;

/**
 * Taps for the named players: `beat` taps every beat of the current round,
 * a number taps every that many ms, `null` does nothing.
 */
type Style = 'beat' | number | null;
function tapper(t: Play, styles: Record<string, Style>): () => void {
  const next: Record<string, number> = {};
  return () => {
    const now = t.ctx.time.now();
    for (const [id, style] of Object.entries(styles)) {
      const screen = t.screen(id);
      if (style === null || screen?.template !== 'tap') {
        delete next[id];
        continue;
      }
      const gap = style === 'beat' ? screen.zone.beat!.everyMs : style;
      next[id] ??= now;
      if (now >= next[id]!) {
        t.link.event(id, 'pull', { n: 'down' });
        t.link.event(id, 'pull', { n: 'up', ms: 60 });
        next[id]! += gap;
      }
    }
  };
}

/** Runs with these players tapping until `done`, letting promises (round cards) through. */
async function play(t: Play, styles: Record<string, Style> | (() => Record<string, Style>), done: () => boolean, limitMs = 200_000): Promise<number> {
  let current = typeof styles === 'function' ? styles() : styles;
  let tick = tapper(t, current);
  return t.runUntil(() => {
    if (typeof styles === 'function') {
      const want = styles();
      if (JSON.stringify(want) !== JSON.stringify(current)) {
        current = want;
        tick = tapper(t, current);
      }
    }
    tick();
    return done();
  }, limitMs);
}

const roundOver = (t: Play): boolean => t.hud.banners.some((b) => b.endsWith('wins') || b === 'Draw');

describe('Tug of War', () => {
  it('gives every phone the pull zone in its team colour, on the beat', () => {
    const t = start({ players: 4 });
    for (const id of ids(4)) {
      const screen = t.screen(id) as TapScreen;
      expect(screen.template).toBe('tap');
      expect(screen.zone).toMatchObject({ type: 'tap', id: 'pull', label: 'Pull' });
      expect([1, 2]).toContain(screen.zone.team);
      expect(screen.zone.beat?.everyMs).toBe(TEMPO_MS[0]);
      expect(screen.status).toMatchObject({ id: 'state', pips: { filled: 0, total: WINS_NEEDED } });
    }
    expect(members(t, 1, 4)).toHaveLength(2);
    expect(members(t, 2, 4)).toHaveLength(2);
  });

  it('balances the teams for every head count from 2 to 12', () => {
    for (let n = 2; n <= 12; n++) {
      const t = playGame(game, { players: n, seed: n });
      active.push(t);
      const ones = ids(n).filter((id) => (t.screen(id) as TapScreen).zone.team === 1).length;
      expect(Math.abs(ones - (n - ones))).toBeLessThanOrEqual(1);
    }
  });

  it('gives phones a beat before GO, to practise on', () => {
    const t = playGame(game, { players: 2 });
    active.push(t);
    expect(zone(t, 'p1').beat).toEqual({ at: t.link.now, everyMs: TEMPO_MS[0] });
  });

  it('drums on the TV exactly when the phones pulse', () => {
    const t = start({ players: 2 });
    const go = t.link.now;
    // Lined up at the first step, once the game clock moves.
    t.run(STEP_MS * 2);
    const beat = zone(t, 'p1').beat!;
    // The first beat is a period after GO, on both clocks.
    expect(Math.abs(beat.at - (go + beat.everyMs))).toBeLessThan(STEP_MS + 1);
    const heard: number[] = [];
    for (let i = 0; i < 300; i++) {
      const before = kicks(t);
      t.run(STEP_MS);
      if (kicks(t) > before) heard.push(t.link.now);
    }
    expect(heard.length).toBeGreaterThanOrEqual(7);
    for (const at of heard) {
      const beats = (at - beat.at) / beat.everyMs;
      expect(Math.abs(beats - Math.round(beats)) * beat.everyMs).toBeLessThan(1);
    }
  });

  it('lets a steady puller beat a masher, and tells each phone how they pull', async () => {
    const t = start({ players: 2 });
    const steady = members(t, 1, 2)[0] ?? 'p1';
    const masher = steady === 'p1' ? 'p2' : 'p1';
    let sawOnBeat = false;
    let sawTired = false;
    const took = await play(t, { [steady]: 'beat', [masher]: 110 }, () => {
      if (t.screen(steady)?.template === 'tap' && status(t, steady).text === 'On beat') sawOnBeat = sawOnBeat || status(t, steady).tone === 'good';
      if (t.screen(masher)?.template === 'tap' && status(t, masher).text === 'Tired') sawTired = sawTired || status(t, masher).tone === 'bad';
      return roundOver(t);
    });
    expect(took).toBeLessThan(ROUND_MS);
    expect(t.hud.banners).toContain(`${side(teamOf2(t, steady))} wins`);
    expect(sawOnBeat).toBe(true);
    expect(sawTired).toBe(true);
    expect(status(t, steady)).toMatchObject({ title: 'Round won', tone: 'good', pips: { filled: 1, total: WINS_NEEDED } });
    expect(status(t, masher)).toMatchObject({ title: 'Round lost', tone: 'bad' });
    expect(t.link.to(steady)).toContainEqual(['b', 'win']);
    expect(t.link.to(masher)).toContainEqual(['b', 'lose']);
    expect(t.sfx).toContain('round-end');
  });

  it('lets a steady puller beat a slow one', async () => {
    const t = start({ players: 2 });
    await play(t, { p1: 'beat', p2: Math.round(TEMPO_MS[0] * 1.7) }, () => roundOver(t));
    expect(t.hud.banners).toContain(`${side(teamOf2(t, 'p1'))} wins`);
  });

  it('gives the round to the team ahead after 45 seconds', async () => {
    const t = start({ players: 2 });
    const team = teamOf(t, 'p1');
    // p1 pulls for a few seconds, then everyone stops: nobody reaches a line.
    const took = await play(t, () => ({ p1: t.ctx.time.now() < 4000 ? 'beat' : null }), () => roundOver(t), 60_000);
    expect(took).toBeGreaterThanOrEqual(ROUND_MS - 50);
    expect(took).toBeLessThan(ROUND_MS + 500);
    expect(t.hud.banners).toContain(`${side(team)} wins`);
    expect(status(t, 'p1').title).toBe('Round won');
  });

  it('calls a round nobody pulls in a draw, and plays on', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => roundOver(t), 60_000);
    expect(t.hud.banners).toContain('Draw');
    expect(status(t, 'p1')).toMatchObject({ title: 'Draw', pips: { filled: 0 } });
    await t.runUntil(() => t.screen('p1')?.template === 'tap', 20_000);
    expect(t.hud.interstitials).toEqual(['Round 2']);
  });

  it('is best of three: two round wins take it, and the winning team shares first place', async () => {
    const t = start({ players: 4 });
    const good = members(t, 2, 4);
    const bad = members(t, 1, 4);
    const styles = Object.fromEntries([...good.map((id) => [id, 'beat' as Style]), ...bad.map((id) => [id, 120 as Style])]);
    await play(t, styles, () => t.session.state === 'ended', 200_000);
    await settle();
    expect(t.hud.interstitials).toEqual(['Round 2']);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([good, bad]);
    const titles = Object.fromEntries((outcome.result.awards ?? []).map((a) => [a.title, a.playerId]));
    expect(good).toContain(titles['Best rhythm']);
    expect(bad).toContain(titles['Most pulls']);
  });

  it('goes to a faster third round at one round all', async () => {
    const t = start({ players: 2 });
    const one = members(t, 1, 2)[0]!;
    const two = members(t, 2, 2)[0]!;
    // Team 1 takes round 1, team 2 round 2, team 1 round 3.
    const round = (): number => t.hud.interstitials.length + 1;
    await play(t, () => (round() === 2 ? { [two]: 'beat' } : { [one]: 'beat' }), () => t.session.state === 'ended', 200_000);
    await settle();
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
    expect(t.hud.banners.filter((b) => b.endsWith('wins'))).toEqual(['Left wins', 'Right wins', 'Left wins']);
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [[one], [two]] } });
  });

  it('speeds the beat up for each round', async () => {
    const t = start({ players: 2 });
    const one = members(t, 1, 2)[0]!;
    await play(t, { [one]: 'beat' }, () => t.hud.interstitials.length === 1 && t.screen(one)?.template === 'tap');
    expect(zone(t, one).beat?.everyMs).toBe(TEMPO_MS[1]);
  });

  it('gives the smaller team a boost: a steady solo beats a pair with a slacker', async () => {
    const t = start({ players: 3 });
    const solo = ([1, 2] as Team[]).map((team) => members(t, team, 3)).find((list) => list.length === 1)![0]!;
    const pair = ids(3).filter((id) => id !== solo);
    await play(t, { [solo]: 'beat', [pair[0]!]: 'beat' }, () => roundOver(t));
    expect(status(t, solo).title).toBe('Round won');
  });

  it('takes a kicked player off the rope at once and evens the teams up', () => {
    const t = start({ players: 5 });
    const big = members(t, 1, 5).length === 3 ? 1 : 2;
    const small = members(t, big === 1 ? 2 : 1, 5);
    t.run(500);
    const gone = small[0]!;
    t.link.remove(gone);
    t.run(100);
    expect(t.avatarOf(gone)).toBeUndefined();
    const left = ids(5).filter((id) => id !== gone);
    const ones = left.filter((id) => teamOf(t, id) === 1).length;
    expect(ones).toBe(2);
    expect(left.length - ones).toBe(2);
    const moved = t.hud.banners.find((b) => b.endsWith('swaps sides'));
    expect(moved).toBeDefined();
    const mover = left.find((id) => moved!.startsWith(t.ctx.player(id)!.name))!;
    expect(teamOf(t, mover)).not.toBe(big);
    expect(t.link.to(mover)).toContainEqual(['b', 'turn']);
    expect(t.drawn()).toHaveLength(4);
  });

  it('shows a dropped phone asleep, and gives it back its team when it returns', () => {
    const t = start({ players: 4 });
    const team = teamOf(t, 'p3');
    t.run(300);
    t.link.disconnect('p3');
    t.run(100);
    expect(t.avatarOf('p3')!.options.expression).toBe('asleep');
    // Taps from a phone that is away do not pull.
    t.link.reconnect('p3');
    t.run(100);
    expect(t.avatarOf('p3')!.options.expression).not.toBe('asleep');
    expect(t.screen('p3')?.template).toBe('tap');
    expect(teamOf(t, 'p3')).toBe(team);
    // The phone got its controller again, beat and team included.
    const last = t.link.screensTo('p3').at(-1)!.screen as TapScreen;
    expect(last.zone.team).toBe(team);
    expect(last.zone.beat).toEqual(zone(t, 'p3').beat);
  });

  it('keeps a late joiner out of the game', () => {
    const t = start({ players: 2 });
    t.run(300);
    t.link.join(player('p9'));
    t.run(300);
    expect(t.screen('p9')).toBeNull();
    expect(t.drawn()).toHaveLength(2);
  });

  it('saves each round, and a refresh picks up with the teams and round wins kept', async () => {
    const t = start({ players: 4 });
    const winners = members(t, 1, 4);
    const teams = Object.fromEntries(ids(4).map((id) => [id, teamOf(t, id)]));
    expect(t.saved()).toMatchObject({ round: 1, wins: { 1: 0, 2: 0 }, teams });
    await play(t, Object.fromEntries(winners.map((id) => [id, 'beat' as Style])), () => roundOver(t));
    // The break is saved too, as the next round with this one counted.
    const saved = t.saved()!;
    expect(saved).toMatchObject({ round: 2, wins: { 1: 1, 2: 0 }, teams });
    expect(saved.stats[winners[0]!]![0]).toBeGreaterThan(5);

    const back = start({ players: 4, resume: saved });
    expect(Object.fromEntries(ids(4).map((id) => [id, teamOf(back, id)]))).toEqual(teams);
    expect(zone(back, 'p1').beat?.everyMs).toBe(TEMPO_MS[1]);
    expect(status(back, winners[0]!).pips).toEqual({ filled: 1, total: WINS_NEEDED });
    expect(back.saved()).toMatchObject({ round: 2, wins: { 1: 1, 2: 0 } });
  });

  it('goes straight to the results after a refresh once the match is decided', async () => {
    const t = start({ players: 2, resume: { round: 3, wins: { 1: 2, 2: 0 }, teams: { p1: 2, p2: 1 }, stats: {} } });
    await settle();
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p2'], ['p1']] } });
  });

  it('sends the phones a fresh beat after a pause, lined up with the TV again', () => {
    const t = start({ players: 2 });
    t.run(2000);
    t.session.setPaused(true);
    // Seven seconds pass on the server clock while the game clock stands still.
    t.run(7000);
    t.session.setPaused(false);
    t.run(STEP_MS * 3);
    const beat = zone(t, 'p1').beat!;
    const heard: number[] = [];
    for (let i = 0; i < 200; i++) {
      const before = kicks(t);
      t.run(STEP_MS);
      if (kicks(t) > before) heard.push(t.link.now);
    }
    expect(heard.length).toBeGreaterThanOrEqual(4);
    for (const at of heard) {
      const beats = (at - beat.at) / beat.everyMs;
      expect(Math.abs(beats - Math.round(beats)) * beat.everyMs).toBeLessThan(1);
    }
  });

  it('sends the beat again when the host clock falls behind the server', () => {
    const t = start({ players: 2 });
    t.run(1500);
    const before = zone(t, 'p1').beat!;
    // The host tab stalls: the server clock runs on without the game.
    t.link.now += 400;
    t.run(1200);
    const after = zone(t, 'p1').beat!;
    expect(after.at).not.toBe(before.at);
    expect(Math.abs((((after.at - before.at) % before.everyMs) + before.everyMs) % before.everyMs - 400 % before.everyMs)).toBeLessThan(STEP_MS * 2);
  });

  it('does not count a gap across a pause as mashing', () => {
    const t = start({ players: 2 });
    const tick = tapper(t, { p1: 'beat' });
    for (let i = 0; i < 300; i++) {
      tick();
      t.run(STEP_MS);
    }
    expect(status(t, 'p1').text).toBe('On beat');
    // A tap, the pause, and a tap just after it: close together on the game clock.
    t.link.event('p1', 'pull', { n: 'down' });
    t.session.setPaused(true);
    t.run(3000);
    t.session.setPaused(false);
    t.run(100);
    t.link.event('p1', 'pull', { n: 'down' });
    t.run(STEP_MS);
    expect(status(t, 'p1').text).not.toBe('Too fast');
    expect(status(t, 'p1').text).not.toBe('Tired');
  });

  it('plays a whole match at twelve players', async () => {
    const t = start({ players: 12 });
    const styles = Object.fromEntries(ids(12).map((id, i) => [id, (i % 3 === 0 ? 'beat' : i % 3 === 1 ? 300 : 900) as Style]));
    await play(t, styles, () => t.session.state === 'ended', 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(ids(12).sort());
  });

  it('waits out the break between rounds on the game clock', async () => {
    const t = start({ players: 2 });
    await play(t, { p1: 'beat' }, () => roundOver(t));
    const at = t.ctx.time.now();
    await t.runUntil(() => t.hud.interstitials.length === 1, 20_000);
    expect(t.ctx.time.now() - at).toBeGreaterThanOrEqual(BREAK_MS - STEP_MS);
  });
});

describe('Tug of War on the TV', () => {
  const safe = safeArea();

  /** Every frame from now on: the name tags drawn (as boxes) and the avatars, checked by `check`. */
  function watch(t: Play, check: (tags: { name: string; left: number; right: number; top: number; bottom: number }[], avatars: ReturnType<Play['drawn']>) => void): void {
    let tags: { name: string; left: number; right: number; top: number; bottom: number }[] = [];
    t.ctx.hud.nameTag = (_g, p, x, y, o = {}) => {
      const scale = o.scale ?? 1;
      // The test canvas measures every letter 10 wide.
      const w = tagWidth(p.name.length * 10) * scale;
      const h = TAG_FONT * 1.5 * scale;
      tags.push({ name: p.name, left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 });
    };
    const begin = t.stage.onBegin;
    t.stage.onBegin = () => {
      if (tags.length > 0) check(tags, t.drawn());
      tags = [];
      begin?.();
    };
  }

  for (const n of [2, 3, 5, 10, 11, 12]) {
    it(`keeps everyone and every tag inside the safe area at ${n} players, tags apart, faces out of the mud`, async () => {
      // Twelve-letter names, as long as the platform allows.
      const people = ids(n).map((id, i) => player(id, { name: `Player${String(i + 1).padStart(2, '0')}abcd` }));
      const t = start({ players: people, seed: n });
      let frames = 0;
      let sunk = 0;
      watch(t, (tags, avatars) => {
        frames += 1;
        expect(tags).toHaveLength(n);
        for (const tag of tags) {
          expect(tag.left, tag.name).toBeGreaterThanOrEqual(safe.x);
          expect(tag.right, tag.name).toBeLessThanOrEqual(safe.x + safe.w);
          expect(tag.bottom, tag.name).toBeLessThanOrEqual(safe.y + safe.h);
        }
        for (let i = 0; i < tags.length; i++) {
          for (let j = i + 1; j < tags.length; j++) {
            const [p, q] = [tags[i]!, tags[j]!];
            const apart = p.right + 1 <= q.left || q.right + 1 <= p.left || p.bottom + 1 <= q.top || q.bottom + 1 <= p.top;
            expect(apart, `${p.name} and ${q.name}`).toBe(true);
          }
        }
        for (const a of avatars) {
          expect(a.x - a.size * BACK_REACH).toBeGreaterThanOrEqual(safe.x);
          expect(a.x + a.size * BACK_REACH).toBeLessThanOrEqual(safe.x + safe.w);
          if (Math.abs(a.x - CENTRE_X) < PIT_HALF - 20) {
            sunk += 1;
            expect(a.y + a.size * FACE_LOW).toBeLessThanOrEqual(GROUND_Y + MUD_DROP + 0.01);
          }
        }
      });
      // One team pulls the rope over its line; then the heave, through the break.
      const winners = members(t, 1, n);
      await play(t, Object.fromEntries(winners.map((id) => [id, 'beat' as Style])), () => roundOver(t));
      t.run(BREAK_MS - 200);
      expect(frames).toBeGreaterThan(200);
      // Someone went into the mud, and was checked.
      expect(sunk).toBeGreaterThan(0);
    });
  }

  it('keeps the drum below where the banners go', () => {
    // The HUD's banners start 196 px down and two of them, 14 apart, reach about 415.
    expect(BEAT_Y - DRUM_R * 1.16).toBeGreaterThan(415);
  });
});

describe('Tug of War when someone swaps sides', () => {
  it('turns the phone of someone who swaps sides before GO the new colour at once', () => {
    const t = playGame(game, { players: 5 });
    active.push(t);
    const big = members(t, 1, 5).length === 3 ? 1 : 2;
    const small = members(t, big === 1 ? 2 : 1, 5);
    t.link.remove(small[0]!);
    t.run(100);
    const moved = t.hud.banners.find((b) => b.endsWith('swaps sides'))!;
    const mover = ids(5).find((id) => moved.startsWith(t.ctx.player(id)?.name ?? '?'))!;
    expect(teamOf(t, mover)).not.toBe(big);
    expect(zone(t, mover).beat?.everyMs).toBe(TEMPO_MS[0]);
    const left = ids(5).filter((id) => id !== small[0]);
    expect(left.filter((id) => teamOf(t, id) === 1)).toHaveLength(2);
    // And keeps it at GO.
    t.go();
    t.run(100);
    expect(teamOf(t, mover)).not.toBe(big);
  });

  it('leaves the result of the team they pulled for on the phone of someone who swaps in a break', async () => {
    const t = start({ players: 5 });
    const big: Team = members(t, 1, 5).length === 3 ? 1 : 2;
    const bigs = members(t, big, 5);
    const smalls = members(t, big === 1 ? 2 : 1, 5);
    await play(t, Object.fromEntries(bigs.map((id) => [id, 'beat' as Style])), () => roundOver(t));
    t.run(500);
    t.link.remove(smalls[0]!);
    t.run(100);
    const moved = t.hud.banners.find((b) => b.endsWith('swaps sides'))!;
    const mover = bigs.find((id) => moved.startsWith(t.ctx.player(id)!.name))!;
    // They pulled for the winners: their phone still says so, with that team's win.
    expect(status(t, mover)).toMatchObject({ title: 'Round won', tone: 'good', pips: { filled: 1, total: WINS_NEEDED } });
    expect(t.link.to(mover)).toContainEqual(['b', 'turn']);
    // The TV shows them cheering with the team they won with.
    expect(t.avatarOf(mover)!.options.expression).toBe('cheer');
    // The next round puts them on the new side.
    await t.runUntil(() => t.screen(mover)?.template === 'tap', 20_000);
    expect(teamOf(t, mover)).not.toBe(big);
    expect(status(t, mover).pips).toEqual({ filled: 0, total: WINS_NEEDED });
  });
});

describe('Tug of War after a host refresh', () => {
  /** Starts from a checkpoint and records each card with its subtitle. */
  function resumeAt(saved: Saved, n = 2): { t: Play; cards: [string, string | undefined][] } {
    const t = playGame(game, { players: n, resume: saved });
    active.push(t);
    const cards: [string, string | undefined][] = [];
    const card = t.ctx.hud.interstitial;
    t.ctx.hud.interstitial = (title, o) => {
      cards.push([title, o?.subtitle]);
      return card(title, o);
    };
    t.go();
    return { t, cards };
  }

  it('shows the next round\'s card before it starts, as between rounds', async () => {
    const { t, cards } = resumeAt({ round: 2, wins: { 1: 1, 2: 0 }, teams: { p1: 1, p2: 2 }, stats: {} });
    // Before the card has gone, the round has not started.
    expect(t.hud.timers.filter((x) => x !== null)).toHaveLength(0);
    await settle();
    t.run(STEP_MS);
    expect(cards).toEqual([['Round 2', 'Faster beat']]);
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: ROUND_MS });
    expect(zone(t, 'p1').beat?.everyMs).toBe(TEMPO_MS[1]);
    expect(status(t, 'p1').pips).toEqual({ filled: 1, total: WINS_NEEDED });
  });

  it('shows the third round\'s card too, and none for the first', async () => {
    const third = resumeAt({ round: 3, wins: { 1: 1, 2: 1 }, teams: { p1: 1, p2: 2 }, stats: {} });
    await settle();
    expect(third.cards).toEqual([['Round 3', 'Faster beat']]);
    const first = resumeAt({ round: 1, wins: { 1: 0, 2: 0 }, teams: { p1: 1, p2: 2 }, stats: {} });
    await settle();
    first.t.run(STEP_MS);
    expect(first.cards).toEqual([]);
    expect(first.t.hud.timers.at(-1)).toMatchObject({ totalMs: ROUND_MS });
  });
});

/** The team a player is on, from whatever screen they have (tap or result). */
function teamOf2(t: Play, id: string): Team {
  const sent = t.link.screensTo(id).map((s) => s.screen).filter((s): s is TapScreen => s?.template === 'tap');
  return sent.at(-1)!.zone.team!;
}

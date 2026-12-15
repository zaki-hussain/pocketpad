// Kart Dash on the real session with a fake room (tests/games/harness.ts).
// The race rules themselves are in kart-dash-race.test.ts.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import game, { GRACE_MS, raceLimitMs } from '../../client/src/games/kart-dash/host.ts';
import type { Saved } from '../../client/src/games/kart-dash/host.ts';
import { manifest } from '../../client/src/games/kart-dash/manifest.ts';
import { pilot } from '../../client/src/games/kart-dash/pilot.ts';
import { MAX_BOOSTS } from '../../client/src/games/kart-dash/race.ts';
import type { Kart, Race } from '../../client/src/games/kart-dash/race.ts';
import { TRACK_IDS, nearest, pointAt, trackById } from '../../client/src/games/kart-dash/tracks.ts';
import { CLOCK_BOTTOM, CLOCK_LEFT, STRIP_BOTTOM, STRIP_TWO_ROWS, TAG_ROOM, layoutFor, wholeCamera } from '../../client/src/games/kart-dash/views.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, safeArea, worldToStage } from '../../client/src/sdk/helpers.ts';
import type { GameDefinition, GameInstance } from '../../client/src/sdk/types.ts';
import type { ButtonPart, GamepadScreen, MessageScreen } from '../../shared/controller.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

const STEP_MS = 1000 / 60;

/** The game, keeping hold of the race each instance runs (the instance shows it for tests). */
function catching() {
  const instances: (GameInstance & { readonly race: Race; readonly notices: readonly string[] })[] = [];
  const def: GameDefinition<Saved> = {
    manifest: game.manifest,
    create(ctx, resume) {
      const instance = game.create(ctx, resume) as (typeof instances)[number];
      instances.push(instance);
      return instance;
    },
  };
  return { def, race: (): Race => instances.at(-1)!.race, notices: (): readonly string[] => instances.at(-1)!.notices };
}

type Harness = ReturnType<typeof playGame<Saved>>;

/** Phones that drive well: tilt, Go, Brake and Boost as a good player would. */
function drivers(t: Harness, race: () => Race, ids: string[]) {
  const held = new Map<string, { go: boolean; brake: boolean }>();
  const lanes = [0, -0.5, 0.5, -0.25, 0.25, -0.6, 0.6, 0.1];
  return (): void => {
    for (const [i, id] of ids.entries()) {
      const kart = race().karts.get(id);
      if (!kart || kart.finished) continue;
      const c = pilot(race(), kart, { lane: lanes[i % lanes.length] });
      t.link.axis(id, 'steer', c.steer, 0);
      const was = held.get(id) ?? { go: false, brake: false };
      if (c.go !== was.go) t.link.event(id, 'go', c.go ? { n: 'down' } : { n: 'up', ms: 100 });
      if (c.brake !== was.brake) t.link.event(id, 'brake', c.brake ? { n: 'down' } : { n: 'up', ms: 100 });
      held.set(id, { go: c.go, brake: c.brake });
      if (c.boost && kart.boosts > 0) {
        t.link.event(id, 'boost', { n: 'down' });
        t.link.event(id, 'boost', { n: 'up', ms: 60 });
      }
    }
  };
}

/** Steps the game, letting each phone act before every step, until `done` (at most `limitMs`). */
async function driveUntil(t: Harness, act: () => void, done: () => boolean, limitMs: number): Promise<number> {
  let spent = 0;
  while (!done() && spent < limitMs) {
    act();
    t.run(STEP_MS);
    spent += STEP_MS;
    if (Math.round(spent / STEP_MS) % 30 === 0) await settle();
  }
  await settle();
  return spent;
}

const isGamepad = (s: unknown): s is GamepadScreen => (s as GamepadScreen | null)?.template === 'gamepad';
const button = (s: GamepadScreen, id: string): ButtonPart => s.right.find((b) => b.id === id)!;

describe('Kart Dash: the phones', () => {
  it('gives every racer a steering tilt, Go, Brake and Boost, with their place and lap', () => {
    const { def } = catching();
    const t = playGame(def, { players: 3 });
    for (const id of ['p1', 'p2', 'p3']) {
      const s = t.screen(id);
      if (!isGamepad(s)) throw new Error('not a gamepad');
      expect(s.left).toEqual({ type: 'tilt', id: 'steer', axes: 'x' });
      expect(s.right.map((b) => b.id)).toEqual(['go', 'brake', 'boost']);
      expect(button(s, 'go').label).toBe('Go');
      expect(button(s, 'boost')).toMatchObject({ disabled: true, pips: { filled: 0, total: MAX_BOOSTS } });
      expect(s.status).toMatchObject({ id: 'state', text: 'Lap 1/3' });
      expect(s.status!.place).toBeGreaterThanOrEqual(1);
    }
    // The manifest says the same as the screens.
    expect(manifest.parts).toEqual(expect.arrayContaining(['tilt', 'button', 'status']));
    t.session.destroy();
  });

  it('steers with the tilt and drives on Go', () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 1 });
    t.go();
    const k = race().karts.get('p1')!;
    const start = { x: k.x, y: k.y, heading: k.heading };
    t.run(500);
    expect(Math.hypot(k.x - start.x, k.y - start.y)).toBeLessThan(1);
    t.link.event('p1', 'go', { n: 'down' });
    t.run(1000);
    expect(Math.hypot(k.x - start.x, k.y - start.y)).toBeGreaterThan(150);
    t.link.axis('p1', 'steer', 1, 0);
    t.run(300);
    expect(Math.sin(k.heading - start.heading)).toBeGreaterThan(0.3);
    t.session.destroy();
  });

  it('fills the Boost button from a box and empties it when fired', async () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 1 });
    t.go();
    const r = race();
    const k = r.karts.get('p1')!;
    // Drive to the first box row with the autopilot, aiming down the middle.
    const box = r.boxes[1]!;
    const act = drivers(t, race, ['p1']);
    await driveUntil(t, act, () => k.boosts > 0, 20_000);
    expect(k.boosts).toBeGreaterThan(0);
    t.run(100);
    const s = t.screen('p1') as GamepadScreen;
    expect(button(s, 'boost')).toMatchObject({ disabled: false, pips: { filled: k.boosts } });
    expect(t.sfx).toContain('pickup');
    expect(box).toBeDefined();
    const before = k.boosts;
    t.link.event('p1', 'boost', { n: 'down' });
    t.run(100);
    expect(k.boosts).toBe(before - 1);
    expect(r.boosting(k, k.boostUntil - 1)).toBe(true);
    expect(t.sfx).toContain('boost');
    expect(button(t.screen('p1') as GamepadScreen, 'boost').pips).toMatchObject({ filled: before - 1 });
    t.session.destroy();
  });

  it('tells a phone driving the wrong way', () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 1 });
    t.go();
    const r = race();
    const k = r.karts.get('p1')!;
    // Past the start line and turned round.
    const at = pointAt(r.track, 600);
    k.x = at.x;
    k.y = at.y;
    k.heading = Math.atan2(-at.ty, -at.tx);
    k.gates = 1;
    t.link.event('p1', 'go', { n: 'down' });
    t.run(2500);
    expect(r.wrongWay(k)).toBe(true);
    expect((t.screen('p1') as GamepadScreen).status).toMatchObject({ text: 'Wrong way', tone: 'warn' });
    t.session.destroy();
  });

  it('tells a phone that missed a gate, with a buzz, until it goes back for it', () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 1 });
    t.go();
    const r = race();
    const k = r.karts.get('p1')!;
    const gate = r.track.gates[3]!;
    // Past gate 3 without going through it, as if across the grass.
    k.gates = 3;
    const place = (s: number): void => {
      const at = pointAt(r.track, s);
      k.x = at.x;
      k.y = at.y;
      k.s = s;
      k.vx = 0;
      k.vy = 0;
    };
    place(gate.s + 300);
    t.run(600);
    expect(k.missed).toBe(true);
    expect((t.screen('p1') as GamepadScreen).status).toMatchObject({ text: 'Missed', tone: 'warn' });
    expect(t.link.to('p1').filter((d) => d[0] === 'b' && d[1] === 'hit')).toHaveLength(1);
    // Much later, further on: still missed, and no more buzzing.
    place(gate.s + 900);
    t.run(5000);
    expect((t.screen('p1') as GamepadScreen).status).toMatchObject({ text: 'Missed', tone: 'warn' });
    expect(t.link.to('p1').filter((d) => d[0] === 'b' && d[1] === 'hit')).toHaveLength(1);
    // Back behind it: the lap again.
    place(gate.s - 150);
    t.run(600);
    expect(k.missed).toBe(false);
    expect((t.screen('p1') as GamepadScreen).status).toMatchObject({ text: 'Lap 1/3' });
    t.session.destroy();
  });
});

describe('Kart Dash: whole races', () => {
  it('runs a one-kart race to the finish, with lap sounds and a fastest lap', { timeout: 60_000 }, async () => {
    const { def, race, notices } = catching();
    const t = playGame(def, { players: 1, options: { track: 'snake', laps: 3 } });
    t.go();
    expect(race().track.spec.id).toBe('snake');
    const took = await driveUntil(t, drivers(t, race, ['p1']), () => t.session.state === 'ended', 120_000);
    expect(t.session.state).toBe('ended');
    expect(took).toBeLessThan(60_000);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    expect(outcome.result.placements).toEqual([['p1']]);
    expect(outcome.result.awards?.map((a) => a.title)).toContain('Fastest lap');
    expect(t.sfx.filter((s) => s === 'lap')).toHaveLength(2);
    // One kart: the whole-track view, so "Final lap" is the game's own notice, not the banner over the start line.
    expect(t.hud.banners).not.toContain('Final lap');
    expect(notices()).toEqual(['Final lap']);
    expect(t.sfx).toContain('win');
    expect(t.music).toContain('tense');
    // One kart: no "wins" news, and the phone shows it finished first.
    expect(t.hud.banners.some((b) => b.endsWith('wins'))).toBe(false);
    expect(t.screen('p1')).toMatchObject({ template: 'message', status: { title: 'Finished', place: 1, tone: 'good' } });
  });

  it.each(TRACK_IDS)('runs an eight-kart race on %s with everyone home, in finishing order', { timeout: 60_000 }, async (trackId) => {
    const { def, race, notices } = catching();
    const ids = Array.from({ length: 8 }, (_, i) => `p${i + 1}`);
    const t = playGame(def, { players: 8, options: { track: trackId, laps: 2 } });
    t.go();
    await driveUntil(t, drivers(t, race, ids), () => t.session.state === 'ended', 150_000);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    const placements = outcome.result.placements;
    expect(placements.flat().sort()).toEqual([...ids].sort());
    // In the order they crossed the line (karts crossing together share a place).
    const r = race();
    const placeOf = (id: string): number => r.karts.get(id)!.place;
    expect(new Set(placements.flat())).toEqual(new Set(r.finishers));
    for (const [i, group] of placements.entries()) {
      for (const id of group) expect(placeOf(id)).toBe(placements.slice(0, i).flat().length + 1);
    }
    const winner = placements[0]![0]!;
    // One view for eight: news goes in a quiet part of the picture, not the banner over the start line.
    expect(notices()).toContain(`P${winner.slice(1)} wins`);
    expect(notices()).toContain('Final lap');
    expect(t.hud.banners).toEqual([]);
    for (const [i, group] of placements.entries()) {
      for (const id of group) expect(t.screen(id)).toMatchObject({ status: { title: 'Finished', place: placements.slice(0, i).flat().length + 1 } });
    }
    // The score strip ends in finishing order, places shown.
    const strip = t.hud.scores.filter((s) => s !== null).at(-1)!;
    expect(strip.map((e) => e.playerId)).toEqual(placements.flat());
    expect(strip[0]!.value).toBe('1st');
    expect(t.sfx).toContain('bounce');
  });

  it('ends on the time limit when nobody gets round, placing everyone by how far they got', { timeout: 60_000 }, async () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 4, options: { laps: 3 } });
    t.go();
    // p1 drives well for a while and then stops; p2 goes a little way; the rest never move.
    const act = drivers(t, race, ['p1']);
    await driveUntil(t, act, () => race().karts.get('p1')!.gates >= 6, 30_000);
    t.link.event('p1', 'go', { n: 'up', ms: 1 });
    t.link.event('p2', 'go', { n: 'down' });
    t.run(1500);
    t.link.event('p2', 'go', { n: 'up', ms: 1 });
    const spent = await driveUntil(t, () => {}, () => t.session.state === 'ended', raceLimitMs(3) + 10_000);
    expect(spent).toBeLessThan(raceLimitMs(3));
    expect(t.hud.banners).toContain('Time');
    expect(t.hud.timers.some((x) => x !== null && x.totalMs === 20_000)).toBe(true);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    // p3 and p4 never moved from the grid: they share last place unless one sat further forward.
    const placements = outcome.result.placements;
    expect(placements[0]).toEqual(['p1']);
    expect(placements[1]).toEqual(['p2']);
    expect(placements.slice(2).flat().sort()).toEqual(['p3', 'p4']);
    expect(t.screen('p4')).toMatchObject({ template: 'message', status: { title: 'Time', icon: 'clock' } });
  });

  it('gives the rest a short while once the first kart is home, then places them by progress', { timeout: 60_000 }, async () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 3, options: { laps: 1 } });
    t.go();
    await driveUntil(t, drivers(t, race, ['p2']), () => race().karts.get('p2')!.finished, 40_000);
    expect(t.hud.banners).toContain('P2 wins');
    const timer = t.hud.timers.at(-1);
    expect(timer?.totalMs).toBe(GRACE_MS);
    const spent = await driveUntil(t, () => {}, () => t.session.state === 'ended', GRACE_MS + 10_000);
    expect(spent).toBeGreaterThan(GRACE_MS - 500);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    expect(outcome.result.placements[0]).toEqual(['p2']);
    expect(outcome.result.placements.flat().sort()).toEqual(['p1', 'p2', 'p3']);
  });
});

describe('Kart Dash: refresh, leaving and joining', () => {
  it('saves at GO and as the race goes, and picks up from the checkpoint after a refresh', { timeout: 60_000 }, async () => {
    const { def, race } = catching();
    const ids = ['p1', 'p2', 'p3'];
    const t = playGame(def, { players: 3, options: { track: 'hairpin', laps: 2 } });
    t.go();
    expect(t.saved()).toMatchObject({ track: 'hairpin', laps: 2, elapsedMs: 0, gates: { p1: 0, p2: 0, p3: 0 } });
    // p1 drives a lap and a bit; the others wait on the grid.
    const act = drivers(t, race, ['p1']);
    const G = race().track.gates.length;
    await driveUntil(t, act, () => race().karts.get('p1')!.gates >= G + 4, 60_000);
    t.run(2100); // past the next regular save (karts coast on, unsteered)
    const saved = t.saved()!;
    const before = race();
    expect(saved.gates.p1).toBeGreaterThanOrEqual(G + 4);
    expect(saved.elapsedMs).toBeGreaterThan(15_000);
    expect(saved.bestLap.p1).toBeGreaterThan(0);
    // Split screen: "Final lap" is the HUD's banner, between the views.
    expect(t.hud.banners).toContain('Final lap');
    const order = before.standings().map((k) => k.id);
    t.session.destroy();

    // The host refreshes: a new session from that checkpoint.
    const back = catching();
    const t2 = playGame(back.def, { players: 3, options: { track: 'ring', laps: 3 }, resume: saved });
    const r2 = back.race();
    expect(r2.track.spec.id).toBe('hairpin');
    expect(r2.laps).toBe(2);
    for (const id of ids) {
      const k = r2.karts.get(id)!;
      expect(k.gates).toBe(saved.gates[id]);
      expect(nearest(r2.track, k.x, k.y).d).toBeLessThan(r2.track.halfWidth);
    }
    expect(r2.karts.get('p1')!.bestLapMs).toBe(saved.bestLap.p1);
    expect(r2.standings().map((k) => k.id)[0]).toBe(order[0]);
    // Lap 2 of 2: the phone says so.
    expect((t2.screen('p1') as GamepadScreen).status).toMatchObject({ text: 'Lap 2/2' });
    // The race goes on, and the clock carries on from the save: it still ends in time.
    t2.go();
    await driveUntil(t2, drivers(t2, back.race, ids), () => t2.session.state === 'ended', raceLimitMs(2));
    const outcome = t2.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    expect(outcome.result.placements[0]).toEqual(['p1']);
  });

  it.each([
    ['the time runs out', 3],
    ['the last kart is home', 1],
] as const)('goes straight to the same results after a refresh once %s, with nothing raced again', { timeout: 60_000 }, async (_how, players) => {
    const { def, race } = catching();
    const t = playGame(def, { players, options: { track: 'ring', laps: 1 } });
    t.go();
    // p1 drives home; anyone else sits on the grid until the grace period runs out.
    await driveUntil(t, drivers(t, race, ['p1']), () => race().karts.get('p1')!.finished, 40_000);
    await driveUntil(t, () => {}, () => t.saved()?.result !== undefined, GRACE_MS + 2000);
    // The race is over and the results not up yet: the host refreshes now.
    const saved = t.saved()!;
    expect(t.session.state).not.toBe('ended');
    expect(saved.result!.placements[0]).toEqual(['p1']);
    // Without the refresh it would have ended like this.
    await driveUntil(t, () => {}, () => t.session.state === 'ended', 10_000);
    const first = t.ended[0]!;
    if (first.type !== 'finished') throw new Error(first.type);
    // Over and scored: nothing left to come back to.
    expect(t.saved()).toBeNull();

    const back = catching();
    const t2 = playGame(back.def, { players, options: { track: 'snake', laps: 3 }, resume: saved });
    // The phones keep their results under the countdown.
    expect(t2.screen('p1')).toMatchObject({ template: 'message', status: { title: 'Finished', place: 1 } });
    if (players > 1) expect(t2.screen('p2')).toMatchObject({ template: 'message', status: { title: 'Time' } });
    t2.go();
    await settle();
    expect(t2.session.state).toBe('ended');
    const again = t2.ended[0]!;
    if (again.type !== 'finished') throw new Error(again.type);
    // The same places, awards and points: nothing raced again, nothing lost or counted twice.
    expect(again.result).toEqual(first.result);
    expect(again.deltas).toEqual(first.deltas);
    expect(t2.sfx).not.toContain('lap');
    expect(t2.sfx).not.toContain('win');
    expect(back.race().karts.get('p1')!.finished).toBe(true);
  });

  it('gives no fastest lap for backing over the line and driving over it again', { timeout: 60_000 }, async () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 1, options: { track: 'hairpin', laps: 2 } });
    t.go();
    const G = race().track.gates.length;
    const k = (): Kart => race().karts.get('p1')!;
    const act = drivers(t, race, ['p1']);
    await driveUntil(t, act, () => k().gates === G + 1, 40_000);
    t.link.event('p1', 'go', { n: 'up', ms: 1 });
    t.link.axis('p1', 'steer', 0, 0);
    const best = k().bestLapMs;
    expect(best).toBeGreaterThan(8000);
    // As the checker did: back over the line on Brake, then over it again on Go, three times.
    for (let i = 0; i < 3; i++) {
      t.link.event('p1', 'brake', { n: 'down' });
      await driveUntil(t, () => {}, () => k().gates === G, 6000);
      expect(k().gates).toBe(G);
      t.link.event('p1', 'brake', { n: 'up', ms: 1 });
      t.link.event('p1', 'go', { n: 'down' });
      await driveUntil(t, () => {}, () => k().gates === G + 1, 6000);
      expect(k().gates).toBe(G + 1);
      t.link.event('p1', 'go', { n: 'up', ms: 1 });
    }
    expect(k().bestLapMs).toBe(best);
    expect(t.sfx.filter((x) => x === 'lap')).toHaveLength(1);
    // On to the finish: the fastest lap is a real one.
    await driveUntil(t, drivers(t, race, ['p1']), () => t.session.state === 'ended', 60_000);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    const fastest = outcome.result.awards!.find((a) => a.title === 'Fastest lap')!;
    expect(Number.parseFloat(fastest.value!)).toBeGreaterThan(8);
    expect(t.sfx.filter((x) => x === 'lap')).toHaveLength(1);
  });

  it('lines karts that had passed the same gate up again in running order, not grid order', () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 4, options: { track: 'snake', laps: 3 } });
    t.go();
    const r = race();
    const grid = t.saved()!.grid;
    const gate = r.track.gates[2]!;
    const gap = r.track.length / r.track.gates.length;
    // All past gate 2; the back of the grid furthest on.
    grid.forEach((id, i) => {
      const k = r.karts.get(id)!;
      const at = pointAt(r.track, gate.s + gap * (0.2 + i * 0.18));
      k.x = at.x;
      k.y = at.y;
      k.s = gate.s + gap * (0.2 + i * 0.18);
      k.gates = 3;
    });
    t.run(2100);
    const saved = t.saved()!;
    const ahead = [...grid].reverse();
    expect(saved.order).toEqual(ahead);
    t.session.destroy();

    const back = catching();
    playGame(back.def, { players: 4, resume: saved });
    expect(back.race().standings().map((k) => k.id)).toEqual(ahead);
  });

  it('keeps a finished kart finished, in its place, after a refresh', () => {
    const { def, race } = catching();
    const resume: Saved = {
      track: 'ring',
      laps: 1,
      elapsedMs: 30_000,
      grid: ['p2', 'p1'],
      gates: { p1: trackById('ring').gates.length + 1, p2: 5 },
      places: { p1: 1, p2: 0 },
      bestLap: { p1: 0, p2: 0 },
      bumps: { p1: 2, p2: 0 },
      boosts: { p1: 1, p2: 0 },
      firstFinishMs: 28_000,
    };
    const t = playGame(def, { players: 2, resume });
    const r = race();
    expect(r.karts.get('p1')).toMatchObject({ finished: true, place: 1, bumps: 2 });
    expect(r.finishers).toEqual(['p1']);
    expect(t.screen('p1')).toMatchObject({ template: 'message', status: { title: 'Finished', place: 1 } });
    expect(isGamepad(t.screen('p2'))).toBe(true);
    // The grace period carries on from when p1 finished.
    t.go();
    expect(t.hud.timers.at(-1)?.totalMs).toBe(GRACE_MS);
    t.session.destroy();
  });

  it('takes a kicked player out of the race at once, and the views close up', { timeout: 60_000 }, async () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 3 });
    t.go();
    t.run(500);
    expect(t.drawn().length).toBeGreaterThan(0);
    t.link.remove('p2');
    t.run(STEP_MS);
    expect(race().karts.has('p2')).toBe(false);
    expect(race().karts.size).toBe(2);
    expect(t.hud.scores.at(-1)!.map((e) => e.playerId).sort()).toEqual(['p1', 'p3']);
    expect(t.drawn().some((d) => d.color === t.link.players.find((p) => p.id === 'p1')!.avatar.color)).toBe(true);
    // Everyone else gets home and it ends without them.
    await driveUntil(t, drivers(t, race, ['p1', 'p3']), () => t.session.state === 'ended', 150_000);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    expect(outcome.result.placements.flat().sort()).toEqual(['p1', 'p3']);
  });

  it('lets a disconnected kart roll to a stop, draws its driver asleep, and gives the phone back its controller', () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 2 });
    t.go();
    const k = race().karts.get('p2')!;
    t.link.event('p2', 'go', { n: 'down' });
    t.run(1000);
    expect(Math.hypot(k.vx, k.vy)).toBeGreaterThan(200);
    t.link.disconnect('p2');
    t.run(3000);
    expect(Math.hypot(k.vx, k.vy)).toBeLessThan(5);
    expect(t.avatarOf('p2')?.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')?.options.expression).not.toBe('asleep');
    const s = t.link.screensTo('p2').at(-1)!.screen;
    expect(isGamepad(s)).toBe(true);
    // And it drives again.
    t.link.event('p2', 'go', { n: 'down' });
    t.run(800);
    expect(Math.hypot(k.vx, k.vy)).toBeGreaterThan(200);
    t.session.destroy();
  });

  it('drives on after the host link drops and comes back, with Go still held on the phone', () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 2 });
    t.go();
    const k = race().karts.get('p1')!;
    t.link.event('p1', 'go', { n: 'down' });
    t.run(1000);
    expect(Math.hypot(k.vx, k.vy)).toBeGreaterThan(200);
    t.link.hostDown();
    t.run(500);
    t.link.hostUp();
    // The phone gets its screen again and says Go is still down.
    t.link.event('p1', 'go', { n: 'down', again: true });
    t.run(1500);
    expect(Math.hypot(k.vx, k.vy)).toBeGreaterThan(300);
    t.session.destroy();
  });

  it('leaves a late joiner out of the race, watching', () => {
    const { def, race } = catching();
    const t = playGame(def, { players: 2 });
    t.go();
    t.run(1000);
    t.link.join(player('p5'));
    t.run(1000);
    expect(race().karts.has('p5')).toBe(false);
    expect(race().karts.size).toBe(2);
    expect(t.link.screensTo('p5').some((s) => isGamepad(s.screen))).toBe(false);
    t.session.destroy();
  });
});

describe('Kart Dash: views', () => {
  const safe = safeArea();

  /** The HUD clock, as measured on the wall. */
  const clock = { x: CLOCK_LEFT, y: 0, w: STAGE_WIDTH - CLOCK_LEFT, h: CLOCK_BOTTOM };
  const meets = (a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it.each(TRACK_IDS)('shows the whole track of %s for one kart and five to eight, clear of the strip and the clock, tags included', (id) => {
    const track = trackById(id);
    for (const n of [1, 5, 6, 7, 8]) {
      const layout = layoutFor(n, track);
      expect(layout.mode).toBe('whole');
      expect(layout.views).toHaveLength(1);
      const v = layout.views[0]!;
      // The road's box on the stage, as the camera frames it.
      const cam = wholeCamera(track, v);
      const a = worldToStage(cam, v, { x: track.box.x, y: track.box.y });
      const b = worldToStage(cam, v, { x: track.box.x + track.box.w, y: track.box.y + track.box.h });
      const box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
      // From six karts the strip may wrap to a second row; above the road there is still room for a driver's name tag.
      const strip = n >= 6 ? STRIP_TWO_ROWS : STRIP_BOTTOM;
      expect(box.y - TAG_ROOM).toBeGreaterThanOrEqual(strip);
      expect(meets({ ...box, y: box.y - TAG_ROOM, h: box.h + TAG_ROOM }, clock)).toBe(false);
      expect(box.x).toBeGreaterThanOrEqual(safe.x);
      expect(box.x + box.w).toBeLessThanOrEqual(safe.x + safe.w + 0.5);
      expect(box.y + box.h).toBeLessThanOrEqual(safe.y + safe.h + 0.5);
    }
  });

  it('keeps the whole-track view still when karts leave: it is laid out for the karts at the start', () => {
    const track = trackById('snake');
    const eight = layoutFor(8, track).views[0]!;
    for (const n of [5, 6, 7]) expect(layoutFor(n, track, 8).views[0]).toEqual(eight);
    const six = layoutFor(6, track).views[0]!;
    expect(layoutFor(5, track, 6).views[0]).toEqual(six);
    // In the game: a kart sitting still is drawn in the same place before and after someone is kicked.
    const { def } = catching();
    const t = playGame(def, { players: 6 });
    t.go();
    t.run(200);
    const before = t.avatarOf('p1')!;
    t.link.remove('p6');
    t.run(200);
    const after = t.avatarOf('p1')!;
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.5);
    t.session.destroy();
  });

  it('splits the screen for two to four, below the score strip and the clock, with a minimap clear of the safe edge', () => {
    const track = trackById('ring');
    for (const n of [2, 3, 4]) {
      const layout = layoutFor(n, track);
      expect(layout.mode).toBe('split');
      expect(layout.views).toHaveLength(n);
      for (const [i, v] of layout.views.entries()) {
        expect(v.y).toBeGreaterThanOrEqual(STRIP_BOTTOM);
        expect(meets(v, clock)).toBe(false);
        expect(v.x + v.w).toBeLessThanOrEqual(STAGE_WIDTH);
        expect(v.y + v.h).toBeLessThanOrEqual(STAGE_HEIGHT);
        for (const w of layout.views.slice(i + 1)) {
          const apart = v.x + v.w <= w.x || w.x + w.w <= v.x || v.y + v.h <= w.y || w.y + w.h <= v.y;
          expect(apart).toBe(true);
        }
      }
      const m = layout.minimap!;
      expect(m.x).toBeGreaterThanOrEqual(safe.x);
      expect(m.y).toBeGreaterThanOrEqual(STRIP_BOTTOM);
      expect(m.x + m.w).toBeLessThanOrEqual(safe.x + safe.w);
      expect(m.y + m.h).toBeLessThanOrEqual(safe.y + safe.h);
    }
  });

  it('draws every view without trouble, from one kart to eight', () => {
    for (const n of [1, 2, 3, 4, 5, 8]) {
      const { def } = catching();
      const t = playGame(def, { players: n });
      t.go();
      t.link.event('p1', 'go', { n: 'down' });
      t.run(800);
      // Every driver drawn with their own avatar.
      for (let i = 1; i <= n; i++) expect(t.avatarOf(`p${i}`)).toBeDefined();
      t.session.destroy();
    }
  });
});

describe('Kart Dash: colours', () => {
  it('takes every colour from the theme or the players: no colour values in the game', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../client/src/games/kart-dash');
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), 'utf8');
      expect(text, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
    }
  });
});

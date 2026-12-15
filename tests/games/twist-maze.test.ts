// Twist Maze on the real session with fake phones: controllers, turning from a
// switch, the gate, teams and the race, votes to start over, the clock, kicks,
// sleepers, checkpoints, and whole games played through by scripted phones.

import { describe, expect, it } from 'vitest';

import { framePad } from '../../client/src/games/twist-maze/art.ts';
import game, { CLOCK_BOX, HEAD, HURRY_MS, RESET_HOLD_MS, TURN_EARLY_MS, VOTE_MS, dealTeams, peek, stripBottom } from '../../client/src/games/twist-maze/host.ts';
import type { Saved } from '../../client/src/games/twist-maze/host.ts';
import { LEVELS } from '../../client/src/games/twist-maze/levels.ts';
import { REST_MS, TURN_MS, WALK, WIND_MS } from '../../client/src/games/twist-maze/maze.ts';
import type { Maze } from '../../client/src/games/twist-maze/maze.ts';
import { ScriptedTeam, solve } from '../../client/src/games/twist-maze/solver.ts';
import { STEP_MS, createRandom } from '../../client/src/sdk/helpers.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';
import type { PlayOptions } from './harness.ts';

const start = (o: PlayOptions<Saved> = {}) => {
  const t = playGame(game, o);
  t.go();
  return t;
};
type Run = ReturnType<typeof start>;

const now = (): ReturnType<NonNullable<typeof peek.current>['teams']> => peek.current!.teams();
const team0 = (): Maze => now()[0]!.maze;
const button = (t: Run, id: string, part: string): ButtonPart => (t.screen(id) as GamepadScreen).right.find((b) => b.id === part)!;
const status = (t: Run, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};
/** Puts a seat's walker on a tile of its team's maze. */
const put = (maze: Maze, seat: number, c: number, r: number): void => {
  maze.walkers[seat]!.x = c + 0.5;
  maze.walkers[seat]!.y = r + 0.5;
};
const gateTile = (maze: Maze): { c: number; r: number } => {
  const i = maze.cells.findIndex((v) => v === 2);
  return { c: i % maze.cols, r: Math.floor(i / maze.cols) };
};

/**
 * Plays on with scripted phones: every team not left idle solves its maze and
 * walks it through, sending sticks and Turn presses like a phone would.
 */
async function playOn(t: Run, o: { idle?: (team: number, level: number) => boolean; until?: () => boolean; limitMs?: number } = {}): Promise<void> {
  const scripts = new WeakMap<Maze, ScriptedTeam>();
  const limit = (o.limitMs ?? 15 * 60_000) / STEP_MS;
  for (let frame = 0; frame < limit; frame++) {
    if (t.session.state === 'ended' || o.until?.()) return;
    const running = peek.current;
    if (running && running.stage() === 'playing') {
      const level = running.level();
      running.teams().forEach((team, i) => {
        if (team.escapedAt !== null || o.idle?.(i, level)) return;
        let script = scripts.get(team.maze);
        if (!script) {
          script = new ScriptedTeam(team.maze, solve(team.maze.layout)!);
          scripts.set(team.maze, script);
        }
        const move = script.next(t.ctx.time.now());
        if (move.failed) throw new Error(`level ${level + 1}, team ${i + 1}: ${move.failed}`);
        team.ids.forEach((id, seat) => {
          const [x, y] = move.sticks[seat] ?? [0, 0];
          t.link.axis(id, 'move', x, y);
        });
        for (const seat of move.press) t.link.event(team.ids[seat]!, 'turn', { n: 'down' });
      });
    }
    t.run(STEP_MS);
    if (frame % 4 === 0) await settle();
  }
  throw new Error('the game did not finish in time');
}

describe('Twist Maze teams', () => {
  it('keeps 2–4 players as one team and splits bigger groups into even teams of 2–4', () => {
    const random = createRandom(3);
    const sizes = (n: number): number[] => dealTeams(Array.from({ length: n }, (_, i) => i), (xs) => random.shuffle(xs)).map((g) => g.length);
    expect(sizes(2)).toEqual([2]);
    expect(sizes(4)).toEqual([4]);
    expect(sizes(5)).toEqual([3, 2]);
    expect(sizes(8)).toEqual([4, 4]);
    expect(sizes(9)).toEqual([3, 3, 3]);
    expect(sizes(11)).toEqual([4, 4, 3]);
    expect(sizes(12)).toEqual([4, 4, 4]);
  });
});

describe('Twist Maze', () => {
  it('gives every phone a stick, Turn (grey until on a switch), a hold-to-vote Reset, and its levels escaped', () => {
    const t = start({ players: 2 });
    const screen = t.screen('p1') as GamepadScreen;
    expect(screen.template).toBe('gamepad');
    expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
    expect(screen.right).toHaveLength(2);
    expect(screen.right[0]).toMatchObject({ id: 'turn', label: 'Turn', icon: 'rotate', disabled: true });
    expect(screen.right[1]).toMatchObject({ id: 'reset', label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS });
    // The score draws its own star: no second one as the status icon.
    expect(screen.status).toMatchObject({ score: 0 });
    expect(screen.status!.icon).toBeUndefined();
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: LEVELS[0]!.seconds * 1000 });
    expect(t.hud.banners).toContain(LEVELS[0]!.name);
  });

  it('lights Turn on your own switch; a press winds the plate up and turns it a quarter', () => {
    const t = start({ players: 2 });
    // Hello Turn for two: p1 starts at (1, 2), its switch for plate B at (3, 2).
    t.link.axis('p1', 'move', 1, 0);
    t.run(500);
    t.link.axis('p1', 'move', 0, 0);
    t.run(100);
    expect(button(t, 'p1', 'turn').disabled).toBe(false);
    expect(button(t, 'p2', 'turn').disabled).toBe(true);
    t.link.event('p1', 'turn', { n: 'down' });
    t.run(50);
    const plate = team0().plates[1]!;
    expect(plate.state).toBe('wind');
    expect(t.sfx).toContain('tick');
    t.run(WIND_MS + TURN_MS + 50);
    expect(plate.rot).toBe(1);
    expect(t.sfx).toContain('whoosh');
    expect(t.sfx).toContain('bounce');
    // Pressing someone else's switch does nothing.
    put(team0(), 1, 3, 2);
    t.run(50);
    expect(button(t, 'p2', 'turn').disabled).toBe(true);
  });

  it('shows Safe in the gate, and the team escapes when everyone stands in it', () => {
    const t = start({ players: 2 });
    const maze = team0();
    const gate = gateTile(maze);
    put(maze, 0, gate.c, gate.r);
    t.run(100);
    expect(status(t, 'p1')).toMatchObject({ icon: 'check', title: 'Safe', tone: 'good' });
    expect(t.sfx).toContain('pickup');
    put(maze, 0, 1, 2);
    t.run(100);
    expect(status(t, 'p1').icon).toBeUndefined();
    expect(status(t, 'p1').title).toBeUndefined();
    put(maze, 0, gate.c, gate.r);
    put(maze, 1, gate.c + 1, gate.r);
    t.run(100);
    expect(now()[0]!.escapedAt).not.toBeNull();
    expect(t.screen('p1')!.template).toBe('message');
    expect(status(t, 'p1')).toMatchObject({ title: 'Escaped', tone: 'good', score: 1 });
    expect(t.hud.banners).toContain('Escaped');
    expect(t.sfx).toContain('goal');
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 1 },
      { playerId: 'p2', value: 1 },
    ]);
  });

  it('moves on when the clock runs out: Time on the phones, then the next level', async () => {
    const t = start({ players: 3 });
    t.run(LEVELS[0]!.seconds * 1000 + 100);
    expect(status(t, 'p1')).toMatchObject({ title: 'Time', tone: 'bad' });
    expect(t.hud.banners).toContain('Time');
    expect(t.sfx).toContain('timer-end');
    await t.runUntil(() => peek.current?.level() === 1 && peek.current.stage() === 'playing', 10_000);
    expect(t.hud.interstitials).toContain('Level 2');
    expect(t.screen('p1')!.template).toBe('gamepad');
    expect(t.saved()).toMatchObject({ level: 1, escaped: { p1: 0, p2: 0, p3: 0 } });
  });

  it('starts a team over when more than half its players hold Reset', () => {
    const t = start({ players: 3 });
    const maze = team0();
    put(maze, 0, 2, 2);
    t.link.event('p1', 'reset', { n: 'up', ms: 400 }); // a tap is not a vote
    t.run(50);
    expect(button(t, 'p1', 'reset').pips).toBeUndefined();
    t.link.event('p1', 'reset', { n: 'up', ms: RESET_HOLD_MS + 20 });
    t.run(50);
    expect(button(t, 'p3', 'reset').pips).toEqual({ filled: 1, total: 2 });
    // A vote runs out.
    t.run(VOTE_MS + 100);
    expect(button(t, 'p3', 'reset').pips).toBeUndefined();
    t.link.event('p1', 'reset', { n: 'up', ms: RESET_HOLD_MS + 20 });
    t.link.event('p2', 'reset', { n: 'up', ms: RESET_HOLD_MS + 20 });
    t.run(50);
    const startTile = maze.layout.starts[0]!;
    expect([maze.walkers[0]!.x, maze.walkers[0]!.y]).toEqual([startTile.c + 0.5, startTile.r + 0.5]);
    expect(button(t, 'p1', 'reset').pips).toBeUndefined();
    expect(t.hud.banners).toContain('Reset');
    expect(t.sfx).toContain('crumble');
  });

  it('plays a whole game for two as one team; they share first place', async () => {
    const t = start({ players: 2 });
    await playOn(t);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1', 'p2']]);
    expect(outcome.result.awards!.map((a) => a.title)).toEqual(expect.arrayContaining(['Most turns', 'First out', 'Most rides']));
    expect(t.hud.interstitials).toEqual(['Level 2', 'Level 3', 'Level 4', 'Level 5', 'Level 6']);
    expect(t.hud.scores.at(-1)!.every((s) => s.value === 6)).toBe(true);
  }, 60_000);

  it('plays the number of levels the host chose', async () => {
    const t = start({ players: 2, options: { levels: 3 } });
    await playOn(t);
    await settle();
    expect(t.ended[0]!.type).toBe('finished');
    expect(t.hud.interstitials).toEqual(['Level 2', 'Level 3']);
  }, 60_000);

  it('races twelve players as three teams of four, side by side, placed by levels escaped', async () => {
    const t = start({ players: 12, options: { levels: 3 } });
    const teams = now();
    expect(teams.map((team) => team.ids.length)).toEqual([4, 4, 4]);
    expect(new Set(teams.flatMap((team) => team.ids)).size).toBe(12);
    // The first team escapes every level, the second sits out level 2, the third never moves.
    await playOn(t, { idle: (team, level) => team === 2 || (team === 1 && level === 1) });
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    const sorted = (ids: readonly string[]): string[] => ids.slice().sort();
    expect(outcome.result.placements.map(sorted)).toEqual(teams.map((team) => sorted(team.ids)));
    expect(t.hud.banners).toContain('1st out');
    expect(t.hud.banners).toContain('2nd out');
  }, 120_000);

  it('gives the others twenty seconds once the first team is out', async () => {
    const t = start({ players: 5 });
    expect(now().map((team) => team.ids.length)).toEqual([3, 2]);
    await playOn(t, { idle: (team) => team === 1, until: () => now()[0]!.escapedAt !== null });
    const at = t.ctx.time.now();
    expect(t.hud.timers.at(-1)!.endsAt).toBeCloseTo(at + HURRY_MS, -2);
    const lagging = now()[1]!.ids;
    t.run(HURRY_MS + 200);
    expect(status(t, lagging[0]!)).toMatchObject({ title: 'Time' });
    expect(t.hud.banners).toContain('Hurry');
  }, 60_000);

  it('saves each level, and a refresh replays the level with the earlier results kept', async () => {
    const t = start({ players: 3 });
    await playOn(t, { until: () => peek.current?.level() === 1 && peek.current.stage() === 'playing' });
    const saved = t.saved()!;
    expect(saved).toMatchObject({ level: 1, race: false, escaped: { p1: 1, p2: 1, p3: 1 } });
    expect(saved.teams).toHaveLength(1);
    expect(saved.teams[0]!.slice().sort()).toEqual(['p1', 'p2', 'p3']);

    const again = start({ players: 3, resume: saved });
    expect(peek.current!.level()).toBe(1);
    expect(again.hud.scores.at(-1)!.map((s) => s.value)).toEqual([1, 1, 1]);
    expect(status(again, 'p1').score).toBe(1);
    expect(again.hud.banners).toContain(LEVELS[1]!.name);
    expect(now()[0]!.maze.cols).toBe(LEVELS[1]!.sizes[3].map[0]!.length);
  }, 60_000);

  it('goes on to the next level after a refresh between levels, with the finished level kept', async () => {
    const t = start({ players: 3 });
    await playOn(t, { until: () => peek.current?.stage() === 'break' });
    expect(peek.current!.level()).toBe(0);
    // Saved the moment the level ended: the next level, with this one's escape.
    const saved = t.saved()!;
    expect(saved).toMatchObject({ level: 1, escaped: { p1: 1, p2: 1, p3: 1 } });
    expect(saved.timeMs.p1).toBeGreaterThan(0);

    const again = start({ players: 3, resume: saved });
    expect(peek.current!.level()).toBe(1);
    expect(peek.current!.stage()).toBe('playing');
    expect(now()[0]!.maze.cols).toBe(LEVELS[1]!.sizes[3].map[0]!.length);
    expect(again.hud.scores.at(-1)!.map((s) => s.value)).toEqual([1, 1, 1]);
    expect(again.saved()).toMatchObject({ level: 1, escaped: { p1: 1, p2: 1, p3: 1 } });
  }, 60_000);

  it('goes straight to the results after a refresh once the last level has ended', async () => {
    const t = start({ players: 2, options: { levels: 3 } });
    await playOn(t, { until: () => peek.current?.level() === 2 && peek.current.stage() === 'playing' });
    await playOn(t, { until: () => peek.current?.stage() === 'break' });
    const saved = t.saved()!;
    expect(saved).toMatchObject({ level: 3, escaped: { p1: 3, p2: 3 } });
    const again = start({ players: 2, options: { levels: 3 }, resume: saved });
    await settle();
    expect(again.ended[0]).toMatchObject({ type: 'finished' });
    expect(again.hud.interstitials).toEqual([]);
  }, 60_000);

  it('lights Turn a step before your switch, and a press that early waits for you to arrive', () => {
    const t = start({ players: 2 });
    const maze = team0();
    const plate = maze.plates[1]!;
    // Hello Turn for two: p1's switch for plate B is at (3, 2).
    maze.walkers[0]!.x = 2.0;
    maze.walkers[0]!.y = 2.5;
    t.run(50);
    expect(button(t, 'p1', 'turn').disabled).toBe(true);
    const reach = (WALK * TURN_EARLY_MS) / 1000;
    maze.walkers[0]!.x = 3 - reach + 0.05;
    t.run(STEP_MS);
    expect(button(t, 'p1', 'turn').disabled).toBe(false);
    // Pressed a step out, walking on: the plate starts when p1 arrives.
    maze.walkers[0]!.x = 3 - reach * 0.8;
    t.link.axis('p1', 'move', 1, 0);
    t.link.event('p1', 'turn', { n: 'down' });
    t.run(STEP_MS * 2);
    expect(plate.state).toBe('idle');
    t.run(TURN_EARLY_MS - STEP_MS * 2);
    expect(plate.state).toBe('wind');
    t.link.axis('p1', 'move', 0, 0);
    t.run(WIND_MS + TURN_MS + REST_MS + 50);
    // Too early: a press that waits longer than that is dropped.
    maze.walkers[0]!.x = 3 - reach + 0.05;
    t.run(50);
    t.link.event('p1', 'turn', { n: 'down' });
    t.run(TURN_EARLY_MS + 50);
    put(maze, 0, 3, 2);
    t.run(50);
    expect(plate.state).toBe('idle');
    expect(plate.rot).toBe(1);
  });

  it('turns the race off once kicks leave a single team, but still places by levels escaped', async () => {
    const t = start({ players: 5, options: { levels: 2 } });
    const [big, small] = now();
    expect([big!.ids.length, small!.ids.length]).toEqual([3, 2]);
    expect(peek.current!.race()).toBe(true);
    const lone = small!.ids[0]!;
    t.link.remove(small!.ids[1]!);
    // The pair is down to one, who waits out the level; the three escape.
    await playOn(t, { idle: (team, level) => level === 0 && team === 1, until: () => peek.current?.level() === 1 && peek.current.stage() === 'playing' });
    expect(now()).toHaveLength(1);
    expect(now()[0]!.ids.slice().sort()).toEqual([...big!.ids, lone].sort());
    expect(peek.current!.race()).toBe(false);
    t.run(50);
    expect(t.drawn()).toHaveLength(4); // no row of avatars over the maze
    const banners = t.hud.banners.length;
    await playOn(t);
    await settle();
    expect(t.hud.banners.slice(banners)).toContain('Escaped');
    expect(t.hud.banners.slice(banners)).not.toContain('1st out');
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.map((g) => g.slice().sort())).toEqual([big!.ids.slice().sort(), [lone]]);
  }, 120_000);

  it('keeps every copy under the score strip, clear of the clock and inside the safe area, in the same place each level', () => {
    for (const n of [2, 4, 5, 8, 9, 10, 11, 12]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const groups = dealTeams(ids, (xs) => xs.slice());
      let views: string | null = null;
      for (let level = 0; level < LEVELS.length; level++) {
        const saved: Saved = { level, race: groups.length > 1, teams: groups, escaped: {}, timeMs: {}, turns: {}, firsts: {}, rides: {} };
        const t = start({ players: n, resume: saved });
        const safe = t.ctx.stage.safe;
        const head = peek.current!.race() ? HEAD : 0;
        const at = now().map((team) => JSON.stringify(team.view));
        views ??= at.join();
        expect(at.join(), `${n} players, level ${level + 1}: the views moved`).toBe(views);
        for (const team of now()) {
          const f = team.frame;
          const pad = framePad(f.tile);
          const box = { x: f.ox - pad, y: f.oy - pad - head, w: team.maze.cols * f.tile + pad * 2, h: team.maze.rows * f.tile + pad * 2 + head };
          const where = `${n} players, level ${level + 1}`;
          // A pixel of slack for rounding.
          expect(box.y, `${where}: under the strip`).toBeGreaterThanOrEqual(stripBottom(n));
          expect(box.x).toBeGreaterThanOrEqual(safe.x - 1);
          expect(box.x + box.w).toBeLessThanOrEqual(safe.x + safe.w + 1);
          expect(box.y + box.h, `${where}: inside the safe area`).toBeLessThanOrEqual(safe.y + safe.h + 1);
          const clear = box.x >= CLOCK_BOX.x + CLOCK_BOX.w || box.x + box.w <= CLOCK_BOX.x || box.y >= CLOCK_BOX.y + CLOCK_BOX.h;
          expect(clear, `${where}: clear of the clock`).toBe(true);
          expect(f.tile, where).toBeGreaterThanOrEqual(n > 8 ? 36 : n > 4 ? 52 : 76);
        }
        t.session.destroy();
      }
    }
  });

  it('draws name tags at 0.72 or more, bigger on bigger tiles', () => {
    for (const n of [2, 12]) {
      const t = start({ players: n });
      const scales: number[] = [];
      (t.ctx.hud as { nameTag: (...args: unknown[]) => void }).nameTag = (_g, _p, _x, _y, o) => void scales.push((o as { scale: number }).scale);
      t.run(STEP_MS);
      expect(scales).toHaveLength(n);
      for (const s of scales) expect(s).toBeGreaterThanOrEqual(0.72);
      if (n === 2) expect(Math.min(...scales)).toBeGreaterThan(0.9);
      t.session.destroy();
    }
  });

  it('takes a kicked player out at once; their switches open to the team, and play goes on', () => {
    const t = start({ players: 3 });
    t.run(200);
    t.link.remove('p3');
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    const maze = team0();
    expect(maze.walkers[2]!.gone).toBe(true);
    expect(maze.ownerAbsent(2)).toBe(true);
    // Seat 3 owned plate B (it frees pen 2); its switch is in pen 3, now open to seat 1.
    const sw = maze.switches.find((s) => maze.plates[s.plate]!.def.owner === 2)!;
    put(maze, 0, sw.c, sw.r);
    t.run(50);
    expect(button(t, 'p1', 'turn').disabled).toBe(false);
    expect(t.session.state).toBe('running');
  });

  it('ends cleanly when kicks leave one player in the whole game', async () => {
    const t = start({ players: 2 });
    t.run(500);
    t.link.remove('p2');
    t.run(100);
    await settle();
    expect(t.session.state).toBe('ended');
    expect(t.ended[0]).toMatchObject({ type: 'aborted', reason: 'too-few-players' });
    // Nothing runs on: no clock, no sounds, no next level.
    const sounds = t.sfx.length;
    t.run(LEVELS[0]!.seconds * 1000 + 5000);
    await settle();
    expect(t.sfx.length).toBe(sounds);
    expect(t.hud.interstitials).toEqual([]);
    // The runner tears it down after; the game lets go of everything.
    t.session.destroy();
    expect(peek.current).toBeNull();
  });

  it('shows a sleeper asleep, opens their switches, and the gate stops waiting for them', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    const maze = team0();
    expect(maze.ownerAbsent(1)).toBe(true);
    const gate = gateTile(maze);
    put(maze, 0, gate.c, gate.r);
    t.run(100);
    expect(now()[0]!.escapedAt).not.toBeNull();
    t.link.reconnect('p2');
    t.run(100);
    expect(maze.ownerAbsent(1)).toBe(false);
  });

  it('draws every player with a name tag-sized avatar, in every level, at the largest count', () => {
    const t = start({ players: 12 });
    t.run(100);
    expect(t.drawn()).toHaveLength(12 + 12); // in the maze, and in each team's row above it
    for (const d of t.drawn()) expect(Number.isFinite(d.x) && Number.isFinite(d.y)).toBe(true);
  });
});

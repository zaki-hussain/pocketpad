// Light & Shadow on the real session with a fake room: the phones it sends,
// whole games played from the phones by a script that follows the solver's
// solutions (at 2 and at 12 players), the clock, hurry, reset votes, a
// checkpoint and a resume, kicks, and sleeping phones.

import { afterEach, describe, expect, it } from 'vitest';

import game, { avatarSize } from '../../client/src/games/light-and-shadow/host.ts';
import type { Saved } from '../../client/src/games/light-and-shadow/host.ts';
import { LEVELS, LIGHT_TILES } from '../../client/src/games/light-and-shadow/levels.ts';
import { buildRig } from '../../client/src/games/light-and-shadow/light.ts';
import type { Role } from '../../client/src/games/light-and-shadow/light.ts';
import { solveLevel } from '../../client/src/games/light-and-shadow/solve.ts';
import type { SolveStep } from '../../client/src/games/light-and-shadow/solve.ts';
import { BREAK_MS, HURRY_MS, LEVEL_MS, MIN_AVATAR_PX, RESET_HOLD_MS } from '../../client/src/games/light-and-shadow/rules.ts';
import { parseLevel } from '../../client/src/games/_platform-kit/level.ts';
import { makeTileset } from '../../client/src/games/_platform-kit/tiles.ts';
import { BODY_SIZE } from '../../client/src/games/_platform-kit/tuning.ts';
import { PLAY_AREA, splitViews } from '../../client/src/games/_platform-kit/camera.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import type { ButtonPart, GamepadScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

type T = ReturnType<typeof playGame<Saved>>;
const active: T[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): T {
  const t = playGame(game, o);
  active.push(t);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

const TILES = makeTileset(LIGHT_TILES);
const SOLUTIONS: SolveStep[][] = LEVELS.map((source) => {
  const level = parseLevel(source, TILES);
  return solveLevel(level, buildRig(level))!;
});
const COLS = 24;
const TILE = 64;

const pad = (t: T, id: string): GamepadScreen | null => {
  const s = t.screen(id);
  return s?.template === 'gamepad' ? s : null;
};
const statusOf = (t: T, id: string): StatusPanelPart => (t.screen(id) as { status?: StatusPanelPart }).status!;
const roleOf = (t: T, id: string): Role => (statusOf(t, id).icon === 'sun' ? 'light' : 'shadow');
const buttonOf = (t: T, id: string, part: string): ButtonPart => pad(t, id)!.right!.find((p) => p.id === part) as ButtonPart;
const ids = (t: T): string[] => t.link.players.map((p) => p.id);

/** A body's centre in world units, read back from where its avatar was drawn (feet on the box's floor). */
const bodyAt = (t: T, id: string): { x: number; y: number } | null => {
  const d = t.avatarOf(id);
  if (!d) return null;
  const sy = d.options.scaleY ?? 1;
  return { x: d.x, y: d.y - BODY_SIZE / 2 + (d.size * sy) / 2 };
};
const cellAt = (p: { x: number; y: number }): number => Math.floor(p.y / TILE) * COLS + Math.floor(p.x / TILE);

const holdReset = (t: T, id: string, ms = RESET_HOLD_MS + 100): void => {
  t.link.event(id, 'reset', { n: 'down' });
  t.link.event(id, 'reset', { n: 'up', ms });
};

/**
 * Plays from the phones: every team follows its level's solution, each member
 * of the side whose turn it is walking, jumping and flipping as the step says,
 * and the next step starting once everyone has come to rest where the solver
 * expects. Call `frame()` before every update.
 */
class Script {
  private level = -1;
  private teams: { members: string[]; roles: Map<string, Role>; step: number; jumped: Set<string>; flippedAt: number }[] = [];
  private still = new Map<string, number>();
  private last = new Map<string, { x: number; y: number }>();
  /** How far each body moved down since the frame before. */
  private vy = new Map<string, number>();
  private frameNo = 0;
  private t: T;
  /** Which teams play; the rest stand still. */
  private plays: (team: readonly string[]) => boolean;

  constructor(t: T, plays: (team: readonly string[]) => boolean = () => true) {
    this.t = t;
    this.plays = plays;
  }

  frame(): void {
    const t = this.t;
    this.frameNo += 1;
    for (const id of ids(t)) {
      const p = bodyAt(t, id);
      const was = this.last.get(id);
      this.still.set(id, p && was && Math.abs(p.x - was.x) < 0.5 && Math.abs(p.y - was.y) < 0.5 ? (this.still.get(id) ?? 0) + 1 : 0);
      this.vy.set(id, p && was ? p.y - was.y : 0);
      if (p) this.last.set(id, p);
    }
    const level = t.saved()?.level ?? -1;
    if (level !== this.level) {
      if (!ids(t).every((id) => pad(t, id))) return;
      this.level = level;
      this.teams = t.saved()!.teams.map((members) => ({
        members,
        roles: new Map(members.map((id) => [id, roleOf(t, id)])),
        step: 0,
        jumped: new Set(),
        flippedAt: -1,
      }));
    }
    const steps = SOLUTIONS[this.level]!;
    for (const team of this.teams) {
      if (!this.plays(team.members) || !team.members.every((id) => pad(t, id))) continue;
      const step = steps[team.step];
      if (!step) {
        for (const id of team.members) t.link.axis(id, 'move', 0, 0);
        continue;
      }
      const actors = team.members.filter((id) => team.roles.get(id) === step.who);
      const targetX = ((step.cell % COLS) + 0.5) * TILE;
      const floorY = (Math.floor(step.cell / COLS) + 1) * TILE;
      for (const id of team.members) {
        const p = bodyAt(t, id);
        let x = 0;
        if (p && step.kind === 'move' && actors.includes(id)) {
          if (step.jump && !team.jumped.has(id) && (this.still.get(id) ?? 0) >= 3) {
            t.link.event(id, 'jump', { n: 'down' });
            team.jumped.add(id);
          }
          // A high jump goes up first, then across.
          const below = p.y + BODY_SIZE / 2 > floorY + 2;
          const hold = step.jump !== undefined && step.jump[0] >= 2 && below && (this.vy.get(id) ?? 0) <= 0;
          const dx = targetX - p.x;
          // The stick has a dead zone: never push it gently.
          x = hold || Math.abs(dx) < 4 ? 0 : Math.sign(dx) * Math.max(0.5, Math.min(1, Math.abs(dx) / 24));
        }
        t.link.axis(id, 'move', x, 0);
      }
      if (step.kind === 'flip' && team.flippedAt < 0) {
        const thrower = actors.find((id) => (this.still.get(id) ?? 0) >= 3 && !buttonOf(t, id, 'flip').disabled);
        if (thrower) {
          t.link.event(thrower, 'flip', { n: 'down' });
          t.link.event(thrower, 'flip', { n: 'up', ms: 80 });
          team.flippedAt = this.frameNo;
        }
      }
      const rested = team.members.every((id) => {
        const p = bodyAt(t, id);
        const want = team.roles.get(id) === 'light' ? step.light : step.shadow;
        return p !== null && (this.still.get(id) ?? 0) >= 4 && cellAt(p) === want;
      });
      const done =
        step.kind === 'flip'
          ? team.flippedAt >= 0 && this.frameNo - team.flippedAt >= 8
          : actors.every((id) => Math.abs((bodyAt(t, id)?.x ?? -1e9) - targetX) < 6);
      if (rested && done) {
        for (const id of team.jumped) t.link.event(id, 'jump', { n: 'up', ms: 300 });
        team.jumped.clear();
        team.flippedAt = -1;
        team.step += 1;
      }
    }
  }

  /** Where each team has got to: level and step. */
  where(): string {
    return this.teams.map((team) => `level ${this.level + 1} step ${team.step}/${SOLUTIONS[this.level]?.length}`).join(', ');
  }
}

/** Runs the script until the game ends or `until` holds. */
async function play(t: T, script: Script, limitMs: number, until: () => boolean = () => t.session.state === 'ended'): Promise<number> {
  let spent = 0;
  while (!until() && spent < limitMs) {
    script.frame();
    t.run(STEP_MS);
    spent += STEP_MS;
    await settle();
  }
  if (!until()) throw new Error(`still going after ${limitMs} ms: ${script.where()}`);
  return spent;
}

describe('Light & Shadow', () => {
  it('sends a gamepad: stick, Jump, Flip only near a lever, Reset held with pips, and the side', () => {
    const t = start({ players: 2 });
    const roles = ids(t).map((id) => roleOf(t, id));
    expect(roles.sort()).toEqual(['light', 'shadow']);
    for (const id of ids(t)) {
      const screen = pad(t, id)!;
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move', mode: 'horizontal' });
      expect(screen.right!.map((p) => p.id)).toEqual(['jump', 'flip', 'reset']);
      expect(buttonOf(t, id, 'jump').label).toBe('Jump');
      expect(buttonOf(t, id, 'flip')).toMatchObject({ label: 'Flip', icon: 'bolt', disabled: true });
      expect(buttonOf(t, id, 'reset')).toMatchObject({ label: 'Reset', chargeMs: RESET_HOLD_MS, pips: { filled: 0, total: 2 } });
      expect(statusOf(t, id).title).toBe(roleOf(t, id) === 'light' ? 'Light' : 'Shadow');
    }
    expect(t.hud.banners[0]).toBe(LEVELS[0]!.name);
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: LEVEL_MS });
  });

  it('keeps avatars at least MIN_AVATAR_PX on screen, even in three split views', () => {
    const level = parseLevel(LEVELS[0]!, TILES);
    for (const count of [1, 2, 3]) {
      for (const view of splitViews(count, level.width / level.height, PLAY_AREA)) {
        const zoom = Math.min(view.w / level.width, view.h / level.height);
        expect(avatarSize(zoom) * zoom).toBeGreaterThanOrEqual(MIN_AVATAR_PX - 0.01);
      }
    }
  });

  it('plays all six levels from the phones at 2 players, and ends with both on six stars', async () => {
    const t = start({ players: 2 });
    await play(t, new Script(t), 6 * LEVEL_MS);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    // Cleared together: one place, shared.
    expect(outcome.result.placements).toEqual([['p1', 'p2']]);
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 6 },
      { playerId: 'p2', value: 6 },
    ]);
    expect(t.hud.interstitials).toEqual(['Level 2', 'Level 3', 'Level 4', 'Level 5', 'Level 6']);
    expect(outcome.result.awards!.map((a) => a.title)).toContain('Most flips');
    expect(t.sfx).toContain('goal');
  }, 120_000);

  it('plays all six levels at 12 players in three teams of four, racing', async () => {
    const t = start({ players: 12 });
    const teams = t.saved()!.teams;
    expect(teams.map((team) => team.length)).toEqual([4, 4, 4]);
    for (const team of teams) expect(team.map((id) => roleOf(t, id)).sort()).toEqual(['light', 'light', 'shadow', 'shadow']);
    await play(t, new Script(t), 6 * LEVEL_MS);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    const placed = outcome.result.placements.flat();
    expect(placed.sort()).toEqual(ids(t).sort());
    // Everyone cleared all six; the first team home on each level took a bonus.
    const stars = new Map(t.hud.scores.at(-1)!.map((s) => [s.playerId, Number(s.value)]));
    for (const id of ids(t)) expect(stars.get(id)).toBeGreaterThanOrEqual(6);
    expect([...stars.values()].reduce((a, b) => a + b, 0)).toBe(12 * 6 + 4 * 6);
    // Teammates share their place; the best team is first.
    const best = Math.max(...stars.values());
    for (const id of outcome.result.placements[0]!) expect(stars.get(id)).toBe(best);
    for (const team of teams) expect(new Set(team.map((id) => stars.get(id))).size).toBe(1);
    expect(t.hud.banners.some((b) => b.endsWith(' clears'))).toBe(true);
  }, 300_000);

  it('gives the other teams HURRY_MS once one team clears, then times them out', async () => {
    const t = start({ players: 5 });
    const teams = t.saved()!.teams;
    expect(teams.map((team) => team.length).sort()).toEqual([2, 3]);
    const racer = teams[0]!;
    const script = new Script(t, (team) => team[0] === racer[0]);
    await play(t, script, LEVEL_MS, () => t.hud.banners.includes('Hurry'));
    const cleared = t.link.now;
    expect(t.hud.timers.at(-1)!.endsAt).toBeLessThanOrEqual(t.ctx.time.now() + HURRY_MS);
    for (const id of racer) expect(t.screen(id)!.template).toBe('message');
    await play(t, script, HURRY_MS + BREAK_MS + 1000, () => t.hud.interstitials.length === 1);
    expect(t.link.now - cleared).toBeGreaterThan(HURRY_MS - 1000);
    const others = teams[1]!;
    const stars = new Map(t.hud.scores.at(-1)!.map((s) => [s.playerId, Number(s.value)]));
    for (const id of racer) expect(stars.get(id)).toBe(2);
    for (const id of others) expect(stars.get(id)).toBe(0);
    expect(t.sfx).toContain('timer-end');
  }, 120_000);

  it('times a level out after LEVEL_MS, with no stars, and moves on', async () => {
    const t = start({ players: 2 });
    t.run(LEVEL_MS - 1000);
    expect(t.hud.interstitials).toEqual([]);
    t.run(1500);
    expect(t.screen('p1')!.template).toBe('message');
    expect(statusOf(t, 'p1').title).toBe('Time');
    expect(t.hud.banners).toContain('Time');
    await t.runUntil(() => t.hud.interstitials.length === 1, 10_000);
    await t.runUntil(() => pad(t, 'p1') !== null, 10_000);
    expect(t.saved()!.level).toBe(1);
    expect(t.saved()!.tallies.p1).toMatchObject({ stars: 0, ms: LEVEL_MS });
  });

  it('resets the level when two teammates hold Reset within ten seconds', () => {
    const t = start({ players: 2 });
    t.run(300);
    const home = bodyAt(t, 'p1')!;
    t.link.axis('p1', 'move', roleOf(t, 'p1') === 'light' ? 1 : -1, 0);
    t.run(400);
    t.link.axis('p1', 'move', 0, 0);
    t.run(300);
    expect(Math.abs(bodyAt(t, 'p1')!.x - home.x)).toBeGreaterThan(40);

    // A short press does nothing.
    holdReset(t, 'p1', 300);
    t.run(100);
    expect(buttonOf(t, 'p1', 'reset').pips).toEqual({ filled: 0, total: 2 });
    holdReset(t, 'p1');
    t.run(100);
    expect(buttonOf(t, 'p2', 'reset').pips).toEqual({ filled: 1, total: 2 });
    expect(Math.abs(bodyAt(t, 'p1')!.x - home.x)).toBeGreaterThan(40);
    holdReset(t, 'p2');
    t.run(1500);
    expect(t.sfx).toContain('crumble');
    expect(bodyAt(t, 'p1')!.x).toBeCloseTo(home.x, 0);
    expect(buttonOf(t, 'p1', 'reset').pips).toEqual({ filled: 0, total: 2 });
  });

  it('lets a reset vote go stale after ten seconds', () => {
    const t = start({ players: 2 });
    holdReset(t, 'p1');
    t.run(100);
    expect(buttonOf(t, 'p1', 'reset').pips).toEqual({ filled: 1, total: 2 });
    t.run(10_500);
    expect(buttonOf(t, 'p1', 'reset').pips).toEqual({ filled: 0, total: 2 });
    holdReset(t, 'p2');
    t.run(100);
    expect(t.sfx).not.toContain('crumble');
  });

  it('saves at each level start and resumes there with the stars kept', async () => {
    const t = start({ players: 2 });
    expect(t.saved()!.level).toBe(0);
    const team = t.saved()!.teams[0]!;
    expect([...team].sort()).toEqual(['p1', 'p2']);
    const firstSide = roleOf(t, 'p1');
    await play(t, new Script(t), LEVEL_MS, () => t.saved()!.level === 1);
    const saved = t.saved()!;
    expect(saved.tallies.p1!.stars).toBe(1);
    expect(saved.tallies.p2!.stars).toBe(1);

    const again = start({ players: 2, resume: saved });
    expect(again.hud.banners[0]).toBe(LEVELS[1]!.name);
    expect(statusOf(again, 'p1').score).toBe(1);
    expect(again.saved()).toMatchObject({ level: 1, teams: [team] });
    // Sides take turns: level 2 swaps them.
    expect(roleOf(again, 'p1')).not.toBe(firstSide);
    await play(again, new Script(again), LEVEL_MS, () => again.saved()!.level === 2);
    expect(again.saved()!.tallies.p1!.stars).toBe(2);
  }, 60_000);

  it('switches a teammate over when a kick leaves one side empty', () => {
    const t = start({ players: 3 });
    const roles = ids(t).map((id) => [id, roleOf(t, id)] as const);
    const lone = roles.find(([, r]) => roles.filter(([, s]) => s === r).length === 1)![0];
    t.link.remove(lone);
    t.run(100);
    const left = ids(t).filter((id) => id !== lone);
    expect(left.map((id) => roleOf(t, id)).sort()).toEqual(['light', 'shadow']);
    expect(t.avatarOf(lone)).toBeUndefined();
    expect(buttonOf(t, left[0]!, 'reset').pips).toEqual({ filled: 0, total: 2 });
  });

  it('moves a player left alone into the smallest other team', async () => {
    const t = start({ players: 5 });
    const teams = t.saved()!.teams;
    const pair = teams.find((team) => team.length === 2)!;
    const trio = teams.find((team) => team.length === 3)!;
    t.link.remove(pair[0]!);
    t.run(100);
    const moved = pair[1]!;
    expect(pad(t, moved)).not.toBeNull();
    // The trio had two of one side: the newcomer takes the other.
    const sides = [...trio, moved].map((id) => roleOf(t, id));
    expect(sides.filter((r) => r === 'light')).toHaveLength(2);
    // The next level starts with one team of four, and the kicked player is gone from the scores.
    t.run(LEVEL_MS);
    await t.runUntil(() => t.saved()!.level === 1, 20_000);
    expect(t.saved()!.teams).toEqual([[...trio, moved]]);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).not.toContain(pair[0]);
  }, 60_000);

  it('draws a disconnected player asleep and stops needing their vote', () => {
    const t = start({ players: 3 });
    t.run(200);
    t.link.disconnect('p2');
    t.run(200);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
    expect(buttonOf(t, 'p1', 'reset').pips).toEqual({ filled: 0, total: 2 });
    t.link.reconnect('p2');
    t.run(200);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });

  it('does not need a sleeping player at the door', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(600);
    // One awake player cannot clear alone, but their vote alone now resets.
    expect(buttonOf(t, 'p1', 'reset').pips).toEqual({ filled: 0, total: 1 });
    holdReset(t, 'p1');
    t.run(100);
    expect(t.sfx).toContain('crumble');
  });
});

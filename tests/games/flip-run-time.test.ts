// Flip Run at the round's time limit. The course is swapped for plain
// corridor of the same length and gates, so runners who never tap live until
// the time runs out.

import { afterEach, describe, expect, it, vi } from 'vitest';

import game from '../../client/src/games/flip-run/host.ts';
import type { Saved } from '../../client/src/games/flip-run/host.ts';
import { ROUND_LIMIT_S, WIN_BONUS } from '../../client/src/games/flip-run/rules.ts';
import type { MessageScreen } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

vi.mock('../../client/src/games/flip-run/course.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../client/src/games/flip-run/course.ts')>();
  const { plainGrid } = await import('../../client/src/games/flip-run/sections.ts');
  return {
    ...actual,
    buildCourse: (seed: number, length?: number) => {
      const picks = actual.pickCourse(seed, length).map((p) => ({ ...p, section: { ...p.section, grid: plainGrid(actual.columnsOf(p.section)) } }));
      return { picks, level: actual.stitchPicks(picks), gates: actual.gatesOf(picks) };
    },
  };
});

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function start(players: number): Play {
  const t = playGame(game, { players });
  active.push(t);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

const message = (t: Play, id: string): MessageScreen | null => {
  const screen = t.screen(id);
  return screen?.template === 'message' ? screen : null;
};

describe('Flip Run at the time limit', () => {
  it('alone, ends the round on the score: no win, no win points', async () => {
    const t = start(1);
    const ms = await t.runUntil(() => t.saved()!.round === 2, (ROUND_LIMIT_S + 20) * 1000);
    await settle();
    expect(ms).toBeGreaterThanOrEqual(ROUND_LIMIT_S * 1000);
    expect(t.hud.banners).toContain('Time');
    expect(t.hud.banners.some((b) => b.endsWith('wins'))).toBe(false);
    const s = t.saved()!;
    expect(s.gates.p1).toBeGreaterThan(10);
    expect(s.points.p1).toBe(s.gates.p1);
    expect(message(t, 'p1')?.status).toMatchObject({ icon: 'clock', title: 'Time', score: s.points.p1 });
  });

  it('together, everyone still running shares the win', async () => {
    const t = start(2);
    await t.runUntil(() => t.saved()!.round === 2, (ROUND_LIMIT_S + 20) * 1000);
    await settle();
    expect(t.hud.banners).toContain('Shared win');
    const s = t.saved()!;
    for (const id of ['p1', 'p2']) {
      expect(s.points[id]).toBe(s.gates[id]! + WIN_BONUS);
      expect(message(t, id)?.status).toMatchObject({ title: 'Round win', tone: 'good' });
    }
  });
});

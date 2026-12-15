// Magnet Mates: the parts that need no platform kit to run: the magnet rule,
// teams and results, the phone screens, and the levels as plain grids.

import { describe, expect, it } from 'vitest';

import { KIT_LEGEND, TILE } from '../../client/src/games/_platform-kit/index.ts';
import { LEGEND, LEVELS, LEVEL_COUNT, THING_TYPES, TILES, poleOfTag } from '../../client/src/games/magnet-mates/levels.ts';
import { computeField, findStrips, flipped, nearestOnStrip, startPoles } from '../../client/src/games/magnet-mates/magnets.ts';
import type { Magnet, Strip } from '../../client/src/games/magnet-mates/magnets.ts';
import { manifest } from '../../client/src/games/magnet-mates/manifest.ts';
import { clearedScreen, doneScreen, playScreen, poleButton, timeUpScreen, votePips, waitScreen } from '../../client/src/games/magnet-mates/phone.ts';
import {
  awards,
  clearedCount,
  creditClear,
  dealInto,
  finishLevel,
  isThrough,
  leaveTeam,
  mergeLoners,
  newStats,
  newTeam,
  placeOf,
  placements,
  standings,
  teamFromWaiting,
  votesNeeded,
} from '../../client/src/games/magnet-mates/race.ts';
import type { Stats, TeamProgress } from '../../client/src/games/magnet-mates/race.ts';
import { GRAVITY, HOP_HEIGHT, HOP_SPEED, LEVEL_COLS, LEVEL_ROWS, MAGNET_FORCE, MAGNET_RANGE, RUN_SPEED } from '../../client/src/games/magnet-mates/tuning.ts';
import { avatarScale, copyLayout } from '../../client/src/games/magnet-mates/host.ts';

const player = (id: string, x: number, y: number, pole: 1 | -1, free = true): Magnet => ({ id, x, y, pole, mass: 1, free });

// ---------------------------------------------------------------------------
// The magnet rule
// ---------------------------------------------------------------------------

describe('Magnet Mates: the magnet rule', () => {
  it('pushes like poles apart and pulls opposite poles together, both sides alike', () => {
    const push = computeField([player('a', 0, 0, 1), player('b', 100, 0, 1)], []);
    expect(push.accel.get('a')!.x).toBeCloseTo(-MAGNET_FORCE);
    expect(push.accel.get('b')!.x).toBeCloseTo(MAGNET_FORCE);
    expect(push.links).toEqual([expect.objectContaining({ kind: 'push', a: 'a', b: 'b' })]);

    const pull = computeField([player('a', 0, 0, 1), player('b', 0, 100, -1)], []);
    expect(pull.accel.get('a')!.y).toBeCloseTo(MAGNET_FORCE);
    expect(pull.accel.get('b')!.y).toBeCloseTo(-MAGNET_FORCE);
    expect(pull.links[0]!.kind).toBe('pull');
  });

  it('is the same force anywhere inside the range and nothing outside it', () => {
    const near = computeField([player('a', 0, 0, 1), player('b', 30, 0, 1)], []);
    const far = computeField([player('a', 0, 0, 1), player('b', MAGNET_RANGE - 1, 0, 1)], []);
    expect(near.accel.get('b')!.x).toBeCloseTo(far.accel.get('b')!.x);
    const out = computeField([player('a', 0, 0, 1), player('b', MAGNET_RANGE + 1, 0, 1)], []);
    expect(out.accel.size).toBe(0);
    expect(out.links).toEqual([]);
  });

  it('moves a heavier body less, and never a rooted one', () => {
    const crate: Magnet = { id: 'c', x: 100, y: 0, pole: 1, mass: 2, free: true };
    const r = computeField([player('a', 0, 0, 1, false), crate], []);
    expect(r.accel.has('a')).toBe(false);
    expect(r.accel.get('c')!.x).toBeCloseTo(MAGNET_FORCE / 2);
    // A rooted magnet still pushes: its field line is there.
    expect(r.links).toHaveLength(1);
  });

  it('adds up several magnets', () => {
    const crate: Magnet = { id: 'c', x: 0, y: 0, pole: -1, mass: 2, free: true };
    const r = computeField([crate, player('a', 0, -100, 1, false), player('b', 0, -120, 1, false)], []);
    // Two pulls from above lift a crate that one pull cannot.
    expect(-r.accel.get('c')!.y).toBeCloseTo(MAGNET_FORCE);
    expect(MAGNET_FORCE).toBeGreaterThan(GRAVITY);
    expect(MAGNET_FORCE / 2).toBeLessThan(GRAVITY);
  });

  it('treats a run of plates as one magnet, measured to its nearest point', () => {
    const strip: Strip = {
      id: 's',
      pole: -1,
      rects: [0, 1, 2, 3].map((i) => ({ x: i * TILE, y: 0, w: TILE, h: TILE })),
    };
    const near = nearestOnStrip({ x: 2.5 * TILE, y: 3 * TILE }, strip);
    expect(near.x).toBeCloseTo(2.5 * TILE);
    expect(near.y).toBeCloseTo(TILE);
    const r = computeField([player('a', 2.5 * TILE, 3 * TILE, 1)], [strip]);
    // Opposite: pulled straight up, once, however many plates there are.
    expect(r.accel.get('a')!.x).toBeCloseTo(0);
    expect(r.accel.get('a')!.y).toBeCloseTo(-MAGNET_FORCE);
    const like = computeField([player('a', 2.5 * TILE, 3 * TILE, -1)], [strip]);
    expect(like.accel.get('a')!.y).toBeCloseTo(MAGNET_FORCE);
  });

  it('finds strips of touching plates of one pole', () => {
    const grid = ['.++.-', '.+..-', '....+'];
    const strips = findStrips(5, 3, TILE, (c, r) => (grid[r]![c] === '+' ? 1 : grid[r]![c] === '-' ? -1 : 0));
    expect(strips.map((s) => [s.pole, s.rects.length])).toEqual([
      [1, 3],
      [-1, 2],
      [1, 1],
    ]);
  });

  it('flips, and starts poles alternating along the team', () => {
    expect(flipped(1)).toBe(-1);
    expect(flipped(-1)).toBe(1);
    expect(startPoles(['a', 'b', 'c', 'd'])).toEqual({ a: 1, b: -1, c: 1, d: -1 });
  });

  it('keeps a hop short of a wall and a gap, and a boost well over one', () => {
    expect(HOP_HEIGHT).toBeGreaterThan(TILE);
    expect(HOP_HEIGHT).toBeLessThan(2 * TILE);
    // Across a gap at a run, coyote time included: not 4 tiles.
    const airtime = (2 * HOP_SPEED) / GRAVITY;
    expect(RUN_SPEED * (airtime + 0.09) + 48).toBeLessThan(4 * TILE);
    // A boost off a mate's head: the hop plus the push while in range.
    const net = MAGNET_FORCE - GRAVITY;
    const span = MAGNET_RANGE - 48;
    const exit = Math.sqrt(HOP_SPEED ** 2 + 2 * net * span);
    expect(span + exit ** 2 / (2 * GRAVITY)).toBeGreaterThan(4.5 * TILE);
  });
});

// ---------------------------------------------------------------------------
// Teams and results
// ---------------------------------------------------------------------------

describe('Magnet Mates: teams and results', () => {
  const team = (members: string[], cleared: number, at: number): TeamProgress => {
    const t = newTeam(members);
    for (let i = 0; i < cleared; i++) finishLevel(t, true, at);
    return t;
  };

  it('moves through the levels, cleared or not', () => {
    const t = newTeam(['a', 'b']);
    expect(finishLevel(t, true, 1000)).toBe(false);
    expect(finishLevel(t, false, 2000)).toBe(false);
    expect(t.lastClearAt).toBe(1000);
    expect(clearedCount(t)).toBe(1);
    for (let i = 2; i < LEVEL_COUNT - 1; i++) finishLevel(t, true, 3000 + i);
    expect(isThrough(t)).toBe(false);
    expect(finishLevel(t, true, 9000)).toBe(true);
    expect(clearedCount(t)).toBe(LEVEL_COUNT - 1);
  });

  it('puts one team first together', () => {
    expect(placements([team(['a', 'b', 'c'], 2, 500)])).toEqual([['a', 'b', 'c']]);
  });

  it('ranks teams by levels cleared, then by who got there first, sharing equal places', () => {
    const a = team(['a1', 'a2'], 3, 9000);
    const b = team(['b1', 'b2'], 4, 12_000);
    const c = team(['c1', 'c2'], 3, 7000);
    const d = team(['d1', 'd2'], 3, 7000);
    expect(placements([a, b, c, d])).toEqual([['b1', 'b2'], ['c1', 'c2', 'd1', 'd2'], ['a1', 'a2']]);
    expect(placeOf([a, b, c, d], a)).toBe(3);
    // Nobody cleared anything: a shared place, whatever the clock said.
    expect(placements([team(['x'], 0, 0), team(['y'], 0, 0)])).toEqual([['x', 'y']]);
  });

  it('gives Launcher and Anchor only when earned, ties to the earlier seat', () => {
    const s = (launches: number, tows: number): Stats => ({ launches, tows, flips: 9, levels: 0, lastClearAt: -1 });
    expect(awards({ a: s(2, 0), b: s(2, 1), c: s(0, 0) }, ['a', 'b', 'c'])).toEqual([
      { playerId: 'a', title: 'Launcher', value: '2' },
      { playerId: 'b', title: 'Anchor', value: '1' },
    ]);
    expect(awards({ a: s(0, 0) }, ['a'])).toEqual([]);
  });

  it('needs more than half the awake team to reset', () => {
    expect([1, 2, 3, 4].map(votesNeeded)).toEqual([1, 2, 2, 3]);
  });

  it('moves a lone player left by a kick to the smallest other team, and closes an empty one', () => {
    const teams = [newTeam(['a', 'b']), newTeam(['c', 'd', 'e']), newTeam(['f', 'g'])];
    const out = leaveTeam(teams, 'a');
    expect(out).toEqual({ from: 0, moved: { id: 'b', to: 1 }, waiting: null, closed: 0 });
    expect(teams.map((t) => t.members)).toEqual([
      ['c', 'd', 'e'],
      ['f', 'g', 'b'],
    ]);
    // One team of two loses one: the platform ends the game; the team just shrinks.
    const one = [newTeam(['a', 'b'])];
    expect(leaveTeam(one, 'a')).toEqual({ from: 0, moved: null, waiting: null, closed: null });
    expect(one[0]!.members).toEqual(['b']);
  });

  it('never makes a team of five: a lone player with no team to join waits', () => {
    const teams = [newTeam(['a', 'b']), newTeam(['c', 'd', 'e', 'f']), newTeam(['g', 'h', 'i', 'j'])];
    teams[0]!.level = 2;
    const out = leaveTeam(teams, 'a');
    expect(out).toEqual({ from: 0, moved: null, waiting: { id: 'b', level: 2 }, closed: 0 });
    expect(teams.map((t) => t.members.length)).toEqual([4, 4]);
  });

  it('never moves a lone player into a team that is through, and leaves a finished team as it is', () => {
    const done = newTeam(['c', 'd']);
    done.level = LEVEL_COUNT;
    const teams = [newTeam(['a', 'b']), done];
    expect(leaveTeam(teams, 'a').waiting).toEqual({ id: 'b', level: 0 });
    expect(teams).toEqual([done]);
    // A finished team that loses one: its last player stays, done.
    const again = [done, newTeam(['e', 'f'])];
    expect(leaveTeam(again, 'c')).toEqual({ from: 0, moved: null, waiting: null, closed: null });
    expect(again[0]!.members).toEqual(['d']);
  });

  it('deals waiting players into a team with room, and makes a team of two or more waiting', () => {
    const waiting = [
      { id: 'w1', level: 1 },
      { id: 'w2', level: 3 },
    ];
    const team = newTeam(['a', 'b', 'c']);
    expect(dealInto(team, waiting)).toEqual(['w1']);
    expect(team.members).toEqual(['a', 'b', 'c', 'w1']);
    expect(dealInto(team, waiting)).toEqual([]);
    waiting.push({ id: 'w3', level: 2 });
    const fresh = teamFromWaiting(waiting)!;
    expect(fresh.members).toEqual(['w2', 'w3']);
    // At the furthest level either had reached: nobody plays a level twice.
    expect(fresh.level).toBe(3);
    expect(waiting).toEqual([]);
    expect(teamFromWaiting([{ id: 'x', level: 0 }])).toBeNull();
  });

  it('ranks players by their own levels cleared: one who joins a finished team takes none of its place', () => {
    const stats: Record<string, Stats> = { s1: newStats(), s2: newStats(), s3: newStats(), bot: newStats() };
    const sam = newTeam(['s1', 's2', 's3']);
    const bots = newTeam(['bot']);
    // As the host does it: credit the level, then move on.
    const clear = (team: TeamProgress, at: number): void => {
      creditClear(stats, team, at);
      finishLevel(team, true, at);
    };
    clear(bots, 20_000);
    clear(bots, 40_000);
    for (let i = 0; i < LEVEL_COUNT; i++) clear(sam, 10_000 * (i + 1));
    sam.members.push('bot');
    expect(standings(['s1', 's2', 's3', 'bot'], stats)).toEqual([['s1', 's2', 's3'], ['bot']]);
    // Team-mates all game long share a place; nobody cleared anything: one shared place.
    expect(standings(['x', 'y'], { x: newStats(), y: newStats() })).toEqual([['x', 'y']]);
  });

  it('credits each level once: one merged into a team behind them gains nothing for levels they replay', () => {
    const stats: Record<string, Stats> = {};
    const clear = (team: TeamProgress, at: number): void => {
      creditClear(stats, team, at);
      finishLevel(team, true, at);
    };
    // A pair ahead clears levels 1 to 4; a trio behind clears level 1.
    const pair = newTeam(['p1', 'p2']);
    const trio = newTeam(['p3', 'p4', 'p5']);
    for (let i = 0; i < 4; i++) clear(pair, 50_000 * (i + 1));
    clear(trio, 90_000);
    // p2 leaves; p1 is merged into the trio, back at level 2, which then clears the rest.
    const left = leaveTeam([pair, trio], 'p2');
    expect(left.moved?.id).toBe('p1');
    expect(trio.members).toContain('p1');
    let at = 300_000;
    while (!isThrough(trio)) clear(trio, (at += 60_000));
    // p1 cleared levels 1 to 4 with the pair and only 5 and 6 with the trio: six, never more.
    expect(stats.p1!.levels).toBe(LEVEL_COUNT);
    expect(stats.p3!.levels).toBe(LEVEL_COUNT);
    expect(Object.values(stats).every((s) => s.levels <= LEVEL_COUNT)).toBe(true);
    // p1 finished level 6 with the trio, so shares their place.
    expect(standings(['p1', 'p3', 'p4', 'p5'], stats)).toEqual([['p1', 'p3', 'p4', 'p5']]);
    // A replayed level leaves the last-clear time alone: a merged player who had
    // cleared all six already keeps the earlier time, and so the place they had.
    const solo: Record<string, Stats> = {};
    const ahead = newTeam(['a', 'b']);
    for (let i = 0; i < LEVEL_COUNT; i++) {
      creditClear(solo, ahead, 1000 * (i + 1));
      finishLevel(ahead, true, 1000 * (i + 1));
    }
    const behind = newTeam(['a', 'c']);
    creditClear(solo, behind, 99_000);
    expect(solo.a).toMatchObject({ levels: LEVEL_COUNT, lastClearAt: LEVEL_COUNT * 1000 });
    expect(solo.c).toMatchObject({ levels: 1, lastClearAt: 99_000 });
  });

  it('merges teams left with one player after a refresh, never past four', () => {
    const teams = [newTeam(['a']), newTeam(['c', 'd', 'e']), newTeam(['f', 'g'])];
    expect(mergeLoners(teams)).toEqual([]);
    expect(teams.map((t) => t.members)).toEqual([
      ['c', 'd', 'e'],
      ['f', 'g', 'a'],
    ]);
    const full = [newTeam(['a']), newTeam(['c', 'd', 'e', 'f'])];
    expect(mergeLoners(full)).toEqual([{ id: 'a', level: 0 }]);
    expect(full.map((t) => t.members.length)).toEqual([4]);
  });
});

// ---------------------------------------------------------------------------
// Phones
// ---------------------------------------------------------------------------

describe('Magnet Mates: phones', () => {
  it('labels the flip button with the pole in a word, Plus filled and Minus plain, with no cooldown ring', () => {
    expect(poleButton(1)).toEqual({ label: 'Plus', variant: 'primary' });
    expect(poleButton(-1)).toEqual({ label: 'Minus', variant: 'secondary' });
    expect(playScreen({ pole: 1, cleared: 0, votes: 0, needed: 2, home: false }).right[0]!.cooldownMs).toBeUndefined();
  });

  it('gives a gamepad with the stick, the flip button and a held Reset', () => {
    const s = playScreen({ pole: -1, cleared: 2, votes: 1, needed: 2, home: true });
    expect(s.template).toBe('gamepad');
    expect(s.left).toEqual({ type: 'joystick', id: 'move', mode: 'analog' });
    expect(s.right.map((b) => b.id)).toEqual(['pole', 'reset']);
    expect(s.right[0]!.label).toBe('Minus');
    expect(s.right[1]).toMatchObject({ label: 'Reset', icon: 'undo', variant: 'secondary', pips: { filled: 1, total: 2 } });
    expect(s.right[1]!.chargeMs).toBeGreaterThan(0);
    expect(s.status).toMatchObject({ pips: { filled: 2, total: LEVEL_COUNT }, title: 'Home', tone: 'good' });
    const quiet = playScreen({ pole: 1, cleared: 0, votes: 0, needed: 2, home: false });
    expect(quiet.right[1]!.pips).toBeUndefined();
    expect(quiet.status!.title).toBeUndefined();
    expect(votePips(0, 2)).toBeUndefined();
  });

  it('keeps every word on the phones to a word or two', () => {
    const words = [
      ...playScreen({ pole: 1, cleared: 0, votes: 0, needed: 2, home: true }).right.map((b) => b.label),
      clearedScreen(1).status.title,
      timeUpScreen(1).status.title,
      doneScreen(6, null).status.title,
      waitScreen(1).status.title,
      ...manifest.howTo,
    ];
    for (const w of words) expect(String(w).split(' ').length).toBeLessThanOrEqual(4);
    expect(manifest.howTo).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Levels as grids
// ---------------------------------------------------------------------------

describe('Magnet Mates: levels as data', () => {
  const known = new Set([...Object.keys(KIT_LEGEND), ...Object.keys(LEGEND ?? {})]);

  it('has six levels, each 24 x 12 with a solid ceiling and walls', () => {
    expect(LEVELS).toHaveLength(6);
    for (const lv of LEVELS) {
      expect(lv.grid, lv.name).toHaveLength(LEVEL_ROWS);
      for (const row of lv.grid) expect(row.length, `${lv.name}: ${row}`).toBe(LEVEL_COLS);
      expect(lv.grid[0]).toBe('#'.repeat(LEVEL_COLS));
      for (const row of lv.grid.slice(0, -1)) {
        expect(row[0], lv.name).not.toBe('.');
        expect(row[LEVEL_COLS - 1], lv.name).not.toBe('.');
      }
    }
  });

  it('uses only characters it knows, four spawns and one 3 x 2 exit (room for four)', () => {
    for (const lv of LEVELS) {
      const counts = new Map<string, number>();
      for (const row of lv.grid) for (const ch of row) counts.set(ch, (counts.get(ch) ?? 0) + 1);
      for (const ch of counts.keys()) expect(known.has(ch), `${lv.name}: '${ch}'`).toBe(true);
      expect(counts.get('S'), lv.name).toBe(4);
      expect(counts.get('E'), lv.name).toBe(6);
    }
  });

  it('links each pad to a gate, and only uses thing types it handles', () => {
    for (const lv of LEVELS) {
      const pads = lv.grid.join('').split('_').length - 1;
      const gates = lv.grid.some((r) => r.includes('G'));
      expect(pads > 0, lv.name).toBe(gates);
      expect(lv.links ?? [], lv.name).toHaveLength(pads > 0 ? 1 : 0);
      for (const entry of Object.values(LEGEND ?? {})) {
        if (typeof entry === 'object' && entry.thing) expect(THING_TYPES).toContain(entry.thing);
      }
    }
  });

  it('stands spawns, crates, pads and flags on something solid', () => {
    const solid = new Set(['#', 'H', '+', '-', 'G']);
    for (const lv of LEVELS) {
      lv.grid.forEach((row, r) => {
        [...row].forEach((ch, c) => {
          if ('Spm_F'.includes(ch)) expect(solid.has(lv.grid[r + 1]![c]!), `${lv.name} ${ch} at ${c},${r}`).toBe(true);
        });
      });
    }
  });

  it('gives plates and crates a pole', () => {
    expect(poleOfTag(TILES.types[TILES.byName['plate-plus']!]!.tag)).toBe(1);
    expect(poleOfTag(TILES.types[TILES.byName['plate-minus']!]!.tag)).toBe(-1);
    expect(poleOfTag('plus')).toBe(1);
    expect(poleOfTag('minus')).toBe(-1);
    expect(poleOfTag(undefined)).toBe(0);
  });
});

describe('Magnet Mates: sizes on the TV', () => {
  it('never draws an avatar under about 56 px, and keeps the usual size when there is room', () => {
    for (const zoom of [0.4, 0.555, 0.7, 1, 1.125]) expect(48 * zoom * avatarScale(zoom)).toBeGreaterThanOrEqual(56);
    expect(avatarScale(1.125)).toBeCloseTo(1.3);
  });

  it('keeps every copy clear of the round clock and of the score strip, at every count', () => {
    // The clock ends about y 198 at the top right (x from 1682); the strip wraps to two rows at 12 (about y 202).
    const one = copyLayout(4, 1).views[0]!;
    expect(one.y > 198 || one.x + one.w < 1682).toBe(true);
    expect(one.w / LEVEL_COLS).toBeGreaterThan(64);
    for (const [players, copies] of [
      [5, 2],
      [8, 2],
      [9, 3],
      [12, 3],
    ] as const) {
      const layout = copyLayout(players, copies);
      expect(layout.views).toHaveLength(copies);
      // Each header band sits above its level, inside the play area, off every level.
      layout.headers.forEach((hd, i) => {
        const v = layout.views[i]!;
        expect(hd).not.toBeNull();
        expect(hd!.h).toBeGreaterThanOrEqual(40);
        expect(hd!.y + hd!.h).toBeLessThanOrEqual(v.y);
        expect(hd!.y).toBeGreaterThanOrEqual(layout.area.y);
        for (const other of layout.views) expect(hd!.y + hd!.h <= other.y || hd!.y >= other.y + other.h || hd!.x >= other.x + other.w || hd!.x + hd!.w <= other.x).toBe(true);
      });
      expect(layout.spare !== null).toBe(copies === 3);
      for (const v of [...layout.views, ...(layout.spare ? [layout.spare] : [])]) {
        expect(v.y, `${players}`).toBeGreaterThan(players > 8 ? 202 : 198);
        expect(v.y + v.h).toBeLessThanOrEqual(1026);
        // Small copies still draw avatars at about 56 px or more.
        const zoom = v.w / (LEVEL_COLS * TILE);
        expect(48 * zoom * avatarScale(zoom)).toBeGreaterThanOrEqual(56);
      }
    }
  });
});

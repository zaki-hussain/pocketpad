// Light & Shadow's rules that need no world: lights, sides, votes, scoring and
// the colours picked from each theme.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { MIN_CONTRAST, contrast, lightColors, luminance, parseColor } from '../../client/src/games/light-and-shadow/art.ts';
import { LIGHT_TILES } from '../../client/src/games/light-and-shadow/levels.ts';
import { buildRig, glowSolid, lampsOn, litCells } from '../../client/src/games/light-and-shadow/light.ts';
import type { Tally } from '../../client/src/games/light-and-shadow/rules.ts';
import {
  RESET_WINDOW_MS,
  awardsFor,
  clearStars,
  emptyTally,
  liveVotes,
  placements,
  rebalance,
  rolesFor,
  sideToJoin,
  votesNeeded,
} from '../../client/src/games/light-and-shadow/rules.ts';
import type { Level, Thing } from '../../client/src/games/_platform-kit/level.ts';
import { DEFAULT_EDGES } from '../../client/src/games/_platform-kit/level.ts';
import { makeTileset, tileIndex } from '../../client/src/games/_platform-kit/tiles.ts';
import { THEME_TOKENS } from '../../shared/theme.ts';
import type { ThemeTokens } from '../../shared/theme.ts';

// A small level built by hand (no parser needed): stone, glow, lamps, a lever and a plate.
//   0123456789
// 0 ##########
// 1 #.A..B...#      A: down, width 3, on;  B: down, width 1, off
// 2 #........#
// 3 #.+#..+..#      the stone at (3,3) stops A's right lane
// 4 #.++.++..#
// 5 ##########
function handLevel(): Level {
  const tiles = makeTileset(LIGHT_TILES);
  const grid = ['##########', '#........#', '#........#', '#.+#..+..#', '#.++.++..#', '##########'];
  const cells = grid.flatMap((row) => [...row].map((ch) => tileIndex(tiles, ch === '#' ? 'ground' : ch === '+' ? 'glow' : 'empty')));
  const thing = (id: string, type: string, col: number, row: number, props: Thing['props'] = {}): Thing => ({
    id,
    type,
    col,
    row,
    cols: 1,
    rows: 1,
    x: col * 64 + 32,
    y: row * 64 + 32,
    w: 64,
    h: 64,
    props,
  });
  return {
    name: 'hand',
    cols: 10,
    rows: 6,
    tile: 64,
    width: 640,
    height: 384,
    tiles,
    cells,
    things: [
      thing('A', 'lamp', 2, 1, { dir: 'down', width: 3, on: true }),
      thing('B', 'lamp', 5, 1, { dir: 'down', width: 1, on: false }),
      thing('a', 'lever', 8, 4),
      thing('p1', 'plate', 7, 4),
      thing('sun-start', 'sun-start', 1, 4),
      thing('moon-start', 'moon-start', 1, 4),
      thing('sun-door', 'sun-door', 8, 4),
      thing('moon-door', 'moon-door', 8, 4),
    ],
    links: [
      { from: 'a', to: 'B' },
      { from: 'p1', to: 'A' },
      { from: 'p1', to: 'B' },
    ],
    props: {},
    edges: { ...DEFAULT_EDGES },
  };
}

const cell = (c: number, r: number): number => r * 10 + c;

describe('Light & Shadow lights', () => {
  it('throws beams straight down through glow until stone stops them', () => {
    const rig = buildRig(handLevel());
    const a = rig.lamps[0]!;
    expect(a.cells).toContain(cell(1, 2));
    expect(a.cells).toContain(cell(2, 3)); // glow lets light through...
    expect(a.cells).toContain(cell(2, 4)); // ...to the block under it
    expect(a.cells).not.toContain(cell(3, 3)); // stone stops it
    expect(a.cells).not.toContain(cell(3, 4)); // and everything past it
    expect(a.cells).not.toContain(cell(2, 5)); // the floor is stone
    expect(a.lanes).toHaveLength(3);
    expect(rig.lamps[1]!.cells).toEqual([cell(5, 2), cell(5, 3), cell(5, 4)]);
  });

  it('flips lamps with levers and with plates while held', () => {
    const rig = buildRig(handLevel());
    expect(lampsOn(rig, [false], [false])).toEqual([true, false]);
    expect(lampsOn(rig, [true], [false])).toEqual([true, true]);
    expect(lampsOn(rig, [false], [true])).toEqual([false, true]);
    // Two things wired to one lamp cancel out.
    expect(lampsOn(rig, [true], [true])).toEqual([false, false]);
  });

  it('marks the wired lamps, and the lamps nothing switches as fixed', () => {
    const level = handLevel();
    level.links.splice(0);
    const rig = buildRig(level);
    expect(rig.lamps.every((l) => l.fixed)).toBe(true);
    expect(buildRig(handLevel()).lamps.some((l) => l.fixed)).toBe(false);
  });

  it('lights only the cells under a shining lamp', () => {
    const rig = buildRig(handLevel());
    const lit = litCells(rig, [true, false]);
    expect(lit[cell(2, 4)]).toBe(1);
    expect(lit[cell(5, 4)]).toBe(0);
    expect(lit[cell(6, 4)]).toBe(0);
    const both = litCells(rig, [false, true]);
    expect(both[cell(5, 4)]).toBe(1);
    expect(both[cell(2, 4)]).toBe(0);
  });

  it('holds Light on lit blocks and Shadow on dark ones', () => {
    expect(glowSolid('light', true)).toBe(true);
    expect(glowSolid('light', false)).toBe(false);
    expect(glowSolid('shadow', true)).toBe(false);
    expect(glowSolid('shadow', false)).toBe(true);
  });
});

describe('Light & Shadow sides', () => {
  it('splits every team so both sides are there, and swaps them every level', () => {
    for (const n of [2, 3, 4]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const played = new Map(ids.map((id) => [id, new Set<string>()]));
      for (let level = 0; level < 6; level += 1) {
        const roles = rolesFor(ids, level);
        const light = ids.filter((id) => roles.get(id) === 'light').length;
        expect(light).toBeGreaterThanOrEqual(1);
        expect(n - light).toBeGreaterThanOrEqual(1);
        expect(Math.abs(light - (n - light))).toBeLessThanOrEqual(1);
        for (const id of ids) played.get(id)!.add(roles.get(id)!);
      }
      for (const id of ids) expect(played.get(id)!.size).toBe(2);
    }
    const a = rolesFor(['p1', 'p2'], 0);
    const b = rolesFor(['p1', 'p2'], 1);
    expect(a.get('p1')).not.toBe(b.get('p1'));
  });

  it('passes the lone side round a team of three', () => {
    const lone = [0, 1, 2].map((level) => {
      const roles = rolesFor(['p1', 'p2', 'p3'], level);
      const light = ['p1', 'p2', 'p3'].filter((id) => roles.get(id) === 'light');
      const shadow = ['p1', 'p2', 'p3'].filter((id) => roles.get(id) === 'shadow');
      return (light.length === 1 ? light : shadow)[0];
    });
    expect(new Set(lone).size).toBe(3);
  });

  it('switches a teammate when a side is left empty', () => {
    const roles = new Map([
      ['p1', 'light' as const],
      ['p2', 'light' as const],
    ]);
    expect(rebalance(['p1', 'p2'], roles)).toBe('p2');
    expect(roles.get('p2')).toBe('shadow');
    expect(rebalance(['p1', 'p2'], roles)).toBeNull();
    expect(rebalance(['p1'], new Map([['p1', 'light' as const]]))).toBeNull();
  });

  it('puts a newcomer on the side the team has fewer of', () => {
    const roles = new Map([
      ['p1', 'light' as const],
      ['p2', 'light' as const],
      ['p3', 'shadow' as const],
    ]);
    expect(sideToJoin(['p1', 'p2', 'p3'], roles)).toBe('shadow');
    expect(sideToJoin(['p1', 'p3'], roles)).toBe('light');
  });
});

describe('Light & Shadow reset votes', () => {
  it('needs two votes, or everyone if fewer are connected', () => {
    expect(votesNeeded(4)).toBe(2);
    expect(votesNeeded(2)).toBe(2);
    expect(votesNeeded(1)).toBe(1);
    expect(votesNeeded(0)).toBe(1);
  });

  it('forgets old votes and votes from players who left', () => {
    const votes = new Map([
      ['p1', 1000],
      ['p2', 5000],
      ['gone', 5000],
    ]);
    expect(liveVotes(votes, ['p1', 'p2'], 5000)).toEqual(['p1', 'p2']);
    expect(liveVotes(votes, ['p1', 'p2'], 1000 + RESET_WINDOW_MS + 1)).toEqual(['p2']);
  });
});

describe('Light & Shadow scoring', () => {
  const tally = (stars: number, ms: number, flips = 0, firstHome = 0): Tally => ({ stars, ms, flips, firstHome });

  it('gives a star a clear and one more to the first team, only when teams race', () => {
    expect(clearStars(1, true)).toBe(1);
    expect(clearStars(2, true)).toBe(2);
    expect(clearStars(3, false)).toBe(1);
  });

  it('places by stars, then the least time, with ties shared', () => {
    const tallies = new Map([
      ['p1', tally(4, 300_000)],
      ['p2', tally(4, 300_000)],
      ['p3', tally(4, 250_000)],
      ['p4', tally(2, 100_000)],
    ]);
    expect(placements(['p1', 'p2', 'p3', 'p4'], tallies)).toEqual([['p3'], ['p1', 'p2'], ['p4']]);
  });

  it('puts a lone team in a shared first place', () => {
    const tallies = new Map([
      ['p1', tally(3, 400_000)],
      ['p2', tally(3, 400_000)],
    ]);
    expect(placements(['p1', 'p2'], tallies)).toEqual([['p1', 'p2']]);
    expect(placements(['p1', 'p2'], new Map())).toEqual([['p1', 'p2']]);
  });

  it('gives awards only when earned, to everyone on top', () => {
    const tallies = new Map([
      ['p1', tally(1, 0, 5, 0)],
      ['p2', tally(1, 0, 5, 2)],
      ['p3', tally(1, 0, 1, 0)],
    ]);
    const awards = awardsFor(['p1', 'p2', 'p3'], tallies);
    expect(awards).toEqual([
      { playerId: 'p1', title: 'Most flips', value: '5' },
      { playerId: 'p2', title: 'Most flips', value: '5' },
      { playerId: 'p2', title: 'First home', value: '2' },
    ]);
    expect(awardsFor(['p1'], new Map([['p1', emptyTally()]]))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Colours: lit and dark must read apart under every theme.
// ---------------------------------------------------------------------------

/** Token values for each theme, read from the CSS (Cute from tokens.css, the rest from themes/). */
function themeTokens(): Map<string, ThemeTokens> {
  const dir = join(__dirname, '../../client/src/design');
  const parse = (css: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const m of css.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]!] ??= m[2]!.trim();
    return out;
  };
  const base = parse(readFileSync(join(dir, 'tokens.css'), 'utf8'));
  const themes = new Map<string, ThemeTokens>();
  const build = (values: Record<string, string>): ThemeTokens => {
    const t: Record<string, string | number> = {};
    for (const name of Object.keys(THEME_TOKENS)) {
      const v = values[name] ?? base[name] ?? '';
      const kind = THEME_TOKENS[name as keyof typeof THEME_TOKENS];
      t[name] = kind === 'color' || kind === 'font' || kind === 'easing' || kind === 'shadow' ? v : Number.parseFloat(v) || 0;
    }
    return t as ThemeTokens;
  };
  themes.set('cute', build(base));
  for (const file of readdirSync(join(dir, 'themes'))) {
    if (!file.endsWith('.css')) continue;
    themes.set(file.replace('.css', ''), build(parse(readFileSync(join(dir, 'themes', file), 'utf8'))));
  }
  return themes;
}

describe('Light & Shadow colours', () => {
  it('reads hex and rgb colours', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255, 1]);
    expect(parseColor('#2a1f4e')).toEqual([42, 31, 78, 1]);
    expect(parseColor('rgba(0, 0, 0, 0.45)')).toEqual([0, 0, 0, 0.45]);
    expect(parseColor('papayawhip')).toBeNull();
    expect(luminance('#ffffff')).toBeCloseTo(1);
    expect(luminance('#000000')).toBeCloseTo(0);
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21);
  });

  it('picks the brightest and darkest world tokens', () => {
    const t = { 'world-item': '#eef1f6', 'world-ground': '#1f2430', 'world-ground-2': '#252b38', 'world-void': '#030406', 'world-wall-edge': '#2a303c', 'world-bg': '#08090d', surface: '#141821', ink: '#e7eaf1' } as unknown as ThemeTokens;
    expect(lightColors(t)).toEqual({ light: '#eef1f6', dark: '#030406', fallback: false });
  });

  it('falls back to surface and ink when the world tokens are too close', () => {
    const grey = '#777777';
    const t = { 'world-item': grey, 'world-ground': grey, 'world-ground-2': grey, 'world-void': '#707070', 'world-wall-edge': grey, 'world-bg': grey, surface: '#141821', ink: '#e7eaf1' } as unknown as ThemeTokens;
    expect(lightColors(t)).toEqual({ light: '#e7eaf1', dark: '#141821', fallback: true });
  });

  it('keeps lit and dark at least 3:1 apart under every theme', () => {
    const themes = themeTokens();
    expect(themes.size).toBeGreaterThanOrEqual(4);
    for (const [name, t] of themes) {
      const c = lightColors(t);
      expect(contrast(c.light, c.dark), name).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });
});

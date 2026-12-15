// Rope Pals without the platform: scoring, votes, phone screens, the level
// data, and the climbing rules on the kit's world (holds, hops, pulling up,
// brittle pegs, pits, the summit and camps, the crew changing).

import { describe, expect, it } from 'vitest';

import {
  BODY_SIZE,
  TILE,
  getBody,
  getLink,
  makeTileset,
  parseLevel,
  teleport,
  thingRect,
  thingsOf,
  validateLevel,
} from '../../client/src/games/_platform-kit/index.ts';
import type { Level, LevelSource } from '../../client/src/games/_platform-kit/index.ts';
import {
  createClimb,
  crewIsUp,
  passedCamp,
  placeCrew,
  removeClimber,
  ropeId,
  setAwake,
  spotsIn,
  stepClimb,
} from '../../client/src/games/rope-pals/climb.ts';
import type { Climb, ClimbEvent, Pad } from '../../client/src/games/rope-pals/climb.ts';
import { LEVELS, LEVEL_COLS, ROPE_TILES, THING_TYPES } from '../../client/src/games/rope-pals/levels.ts';
import { climbScreen, levelScreen, timeScreen, upScreen, waitScreen } from '../../client/src/games/rope-pals/phone.ts';
import { awards, levelPlaces, levelPoints, liveVotes, placements, starsFor, votesNeeded } from '../../client/src/games/rope-pals/scoring.ts';
import type { Tally } from '../../client/src/games/rope-pals/scoring.ts';
import { BRITTLE_BACK_MS, BRITTLE_MS, LEAN_MAX, PEG_HANG, ROPE_REST } from '../../client/src/games/rope-pals/tuning.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { MAX_ACTION_BUTTONS } from '../../shared/controller.ts';

const tiles = makeTileset(ROPE_TILES);
const T = TILE;

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

describe('scoring', () => {
  it('gives 3, 2 and 1 points in the order crews got up, 0 for not up', () => {
    expect(levelPoints([9000, null, 4000])).toEqual([2, 0, 3]);
    expect(levelPoints([null, null])).toEqual([0, 0]);
    expect(levelPoints([1000, 2000, 3000])).toEqual([3, 2, 1]);
  });

  it('shares the higher points between crews up at the same moment', () => {
    expect(levelPoints([5000, 5000, 7000])).toEqual([3, 3, 1]);
    expect(levelPlaces([5000, 5000, 7000])).toEqual([1, 1, 3]);
    expect(levelPlaces([null, 3000])).toEqual([0, 1]);
  });

  it('gives stars against par', () => {
    expect(starsFor(40_000, 45)).toBe(3);
    expect(starsFor(45_000, 45)).toBe(3);
    expect(starsFor(60_000, 45)).toBe(2);
    expect(starsFor(100_000, 45)).toBe(1);
    expect(starsFor(null, 45)).toBe(0);
  });

  const tally = (id: string, points: number, timeMs: number, more: Partial<Tally> = {}): Tally => ({
    id,
    points,
    timeMs,
    catches: 0,
    anchorMs: 0,
    climbed: 0,
    ...more,
  });

  it('places one crew together, first', () => {
    expect(placements([tally('a', 6, 100), tally('b', 6, 100), tally('c', 6, 100)], true)).toEqual([['a', 'b', 'c']]);
  });

  it('places a race by points, then time, sharing true ties', () => {
    const groups = placements([tally('a', 5, 300_000), tally('b', 7, 400_000), tally('c', 5, 250_000), tally('d', 5, 250_000)], false);
    expect(groups).toEqual([['b'], ['c', 'd'], ['a']]);
  });

  it('gives each award to the best, only when earned', () => {
    const list = [tally('a', 0, 0, { catches: 2, anchorMs: 12_500 }), tally('b', 0, 0, { catches: 3, climbed: 5 * T + 10 })];
    expect(awards(list, T)).toEqual([
      { playerId: 'b', title: 'Safe hands', value: '3' },
      { playerId: 'a', title: 'Top anchor', value: '12 s' },
      { playerId: 'b', title: 'Rope climber', value: '5 m' },
    ]);
    expect(awards([tally('a', 0, 0, { anchorMs: 900, climbed: T / 2 })], T)).toEqual([]);
  });

  it('needs a majority of the awake crew to reset, at least two', () => {
    expect([0, 1, 2, 3, 4].map(votesNeeded)).toEqual([1, 1, 2, 2, 3]);
  });

  it('counts votes for a while, only from the awake', () => {
    const votes = new Map([
      ['a', 1000],
      ['b', 5000],
      ['c', 8500],
    ]);
    expect(liveVotes(votes, ['a', 'b', 'c'], 9500, 8000)).toEqual(['b', 'c']);
    expect(liveVotes(votes, ['a', 'c'], 9500, 8000)).toEqual(['c']);
  });
});

// ---------------------------------------------------------------------------
// Phones
// ---------------------------------------------------------------------------

describe('phone screens', () => {
  const s = { points: 4, level: 2, levels: 6 };

  it('climbs with a stick, Grab and Reset (hold), and shows points and the level', () => {
    const screen = climbScreen(s);
    expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
    expect(screen.right.length).toBeLessThanOrEqual(MAX_ACTION_BUTTONS);
    expect(screen.right.map((b) => [b.id, b.label])).toEqual([
      ['grab', 'Grab'],
      ['reset', 'Reset'],
    ]);
    expect(screen.right[1]).toMatchObject({ variant: 'secondary', chargeMs: 1000 });
    expect(screen.status).toMatchObject({ score: 4, pips: { filled: 2, total: 6 } });
    expect(climbScreen(s, { filled: 1, total: 2 }).right[1]!.pips).toEqual({ filled: 1, total: 2 });
  });

  it('says Top with a place in a race, stars alone; Time, Level n and Wait otherwise', () => {
    expect(upScreen(s, 1, null).status).toMatchObject({ title: 'Top', icon: 'crown', place: 1, tone: 'good' });
    expect(upScreen(s, 2, null).status).toMatchObject({ icon: 'check', place: 2 });
    expect(upScreen(s, null, 2).status).toMatchObject({ icon: 'star', pips: { filled: 2, total: 3 } });
    expect(timeScreen(s).status).toMatchObject({ title: 'Time', tone: 'warn' });
    expect(levelScreen(s).status).toMatchObject({ title: 'Level 2', busy: true });
    expect(waitScreen(s).status).toMatchObject({ title: 'Wait', busy: true });
  });

  it('keeps every word on the phone to two at most', () => {
    const words: string[] = [];
    for (const screen of [climbScreen(s), upScreen(s, 1, null), timeScreen(s), levelScreen(s), waitScreen(s)]) {
      const json = JSON.stringify(screen);
      for (const m of json.matchAll(/"(?:label|title|text)":"([^"]*)"/g)) words.push(m[1]!);
    }
    for (const w of words) expect(w.split(' ').length, w).toBeLessThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Levels as data
// ---------------------------------------------------------------------------

describe('levels', () => {
  it('has six levels, each valid, 12 wide, with four spawns and a summit', () => {
    expect(LEVELS).toHaveLength(6);
    for (const source of LEVELS) {
      expect(validateLevel(source, { tiles, spawns: 4, require: ['summit'], types: THING_TYPES }), source.name).toEqual([]);
      const level = parseLevel(source, tiles);
      expect(level.cols, source.name).toBe(LEVEL_COLS);
      expect(thingsOf(level, 'summit'), source.name).toHaveLength(1);
      expect(source.par, source.name).toBeGreaterThan(0);
    }
  });

  it('has no rock to hold above the spikes: cliffs are slick, so nobody climbs one alone', () => {
    for (const source of LEVELS) {
      const level = parseLevel(source, tiles);
      const spikesRow = Math.min(...level.cells.map((cell, i) => (level.tiles.types[cell]!.name === 'spikes' ? Math.floor(i / level.cols) : Infinity)));
      level.cells.forEach((cell, i) => {
        if (level.tiles.types[cell]!.tag !== 'rock') return;
        expect(Math.floor(i / level.cols), `${source.name}: rock at ${i % level.cols}`).toBeGreaterThan(spikesRow);
      });
    }
  });

  it('starts every crew spread along its plank, nobody hidden behind a teammate', () => {
    for (const source of LEVELS) {
      for (const size of [2, 3, 4]) {
        const climb = createClimb(parseLevel(source, tiles), Array.from({ length: size }, (_, i) => `p${i + 1}`));
        steps(climb, 500);
        const xs = climb.order.map((id) => getBody(climb.world, id)!.x).sort((a, b) => a - b);
        for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!, `${source.name}, crew of ${size}`).toBeGreaterThanOrEqual(BODY_SIZE * 0.9);
        for (const id of climb.order) expect(getBody(climb.world, id)!.ground, `${source.name} ${id}`).toBe(true);
      }
    }
  });

  it('keeps spikes far below any hold, so a dangling crew of four is safe', () => {
    for (const source of LEVELS) {
      const level = parseLevel(source, tiles);
      const holds = [...thingsOf(level, 'peg'), ...thingsOf(level, 'platform')];
      level.cells.forEach((cell, i) => {
        if (level.tiles.types[cell]!.name !== 'spikes') return;
        const col = i % level.cols;
        const row = Math.floor(i / level.cols);
        for (const h of holds) {
          if (Math.abs(h.col - col) > 4 || h.row > row) continue;
          // Three links at their hard stop, plus the hang and a body.
          expect(row - h.row, `${source.name} ${h.id}`).toBeGreaterThanOrEqual(13);
        }
      });
    }
  });

  it('never puts a plank within a hop of a lower surface: planks are reached by swinging', () => {
    for (const source of LEVELS) {
      const level = parseLevel(source, tiles);
      const at = (col: number, row: number): string =>
        col < 0 || col >= level.cols || row < 0 || row >= level.rows ? 'out' : level.tiles.types[level.cells[row * level.cols + col]!]!.name;
      const open = (col: number, row: number): boolean => row < 0 || at(col, row) === 'empty';
      const standable = (col: number, row: number): boolean => ['ground', 'slick', 'platform'].includes(at(col, row)) && open(col, row - 1);
      for (let row = 0; row < level.rows; row++) {
        for (let col = 0; col < level.cols; col++) {
          if (at(col, row) !== 'platform' || !standable(col, row)) continue;
          // A hop rises 1.5 tiles and carries about 3 across: a surface one row lower and that close reaches it.
          for (let c = col - 3; c <= col + 3; c++) {
            expect(standable(c, row + 1), `${source.name}: plank ${col},${row} from ${c},${row + 1}`).toBe(false);
          }
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Climbing on the kit's world
// ---------------------------------------------------------------------------

const PLAY: LevelSource = {
  name: 'Test wall',
  grid: [
    '............',
    '..TTTT......',
    '..TTTT......',
    '######......',
    '........|...',
    '.CCC....|.x.',
    '####....|...',
    '.....o..|...',
    '........|...',
    '.SSSS..##...',
    '############',
  ],
  legend: {
    '#': 'ground',
    '|': 'slick',
    o: { thing: 'peg' },
    x: { thing: 'peg', props: { brittle: true } },
    C: { thing: 'camp', merge: true },
    T: { thing: 'summit', merge: true },
  },
};

const playLevel = (): Level => parseLevel(PLAY, tiles);

const pads = (entries: Record<string, Partial<Pad>>): Map<string, Pad> =>
  new Map(Object.entries(entries).map(([id, p]) => [id, { x: 0, y: 0, grab: false, ...p }]));

function steps(climb: Climb, ms: number, each: (i: number) => Map<string, Pad> = () => new Map()): ClimbEvent[] {
  const events: ClimbEvent[] = [];
  for (let i = 0; i < Math.round(ms / STEP_MS); i++) events.push(...stepClimb(climb, each(i), STEP_MS));
  return events;
}

describe('a crew on the world', () => {
  it('stands on the spawns, tied in rope order', () => {
    const climb = createClimb(playLevel(), ['p1', 'p2', 'p3']);
    steps(climb, 300);
    for (const id of ['p1', 'p2', 'p3']) expect(getBody(climb.world, id)!.ground, id).toBe(true);
    expect(climb.ropes.map((r) => r.id)).toEqual([ropeId('p1', 'p2'), ropeId('p2', 'p3')]);
    expect(getLink(climb.world, ropeId('p1', 'p2'))).toMatchObject({ length: ROPE_REST, mode: 'rope' });
  });

  it('braces on the ground with Grab: pinned, and lets go again', () => {
    const climb = createClimb(playLevel(), ['p1', 'p2']);
    steps(climb, 200);
    const events = steps(climb, 100, () => pads({ p1: { grab: true } }));
    expect(events).toContainEqual({ type: 'grab', id: 'p1', kind: 'ground' });
    expect(getBody(climb.world, 'p1')!.pinned).toBe(true);
    steps(climb, 50);
    expect(getBody(climb.world, 'p1')!.pinned).toBe(false);
    expect(climb.climbers.get('p1')!.hold).toBeNull();
  });

  // One-player crews from here: each tests one move, with no rope pulling.

  it('hops with the stick pushed up, and catches a peg with Grab held', () => {
    const climb = createClimb(playLevel(), ['p1']);
    const body = getBody(climb.world, 'p1')!;
    const peg = climb.pegs.find((p) => !p.brittle)!;
    // Stand on the floor under the peg (2.5 tiles below it), then hop up into it.
    teleport(body, peg.x, 10 * T - BODY_SIZE / 2 - 1);
    steps(climb, 200);
    const events = steps(climb, 600, (i) => pads({ p1: { y: i < 3 ? -1 : 0, grab: true } }));
    expect(events.some((e) => e.type === 'hop' && e.id === 'p1')).toBe(true);
    expect(climb.climbers.get('p1')!.hold).toMatchObject({ kind: 'peg', id: peg.id });
    expect(body.pinned).toBe(true);
    expect(body.x).toBeCloseTo(peg.x, 0);
    expect(body.y).toBeCloseTo(peg.y + PEG_HANG, 0);
  });

  it('holds rock but never slick tiles', () => {
    const climb = createClimb(playLevel(), ['p1']);
    const body = getBody(climb.world, 'p1')!;
    // In the air just left of the slick column (col 8), then just left of the rock step (cols 7-8, row 9).
    teleport(body, 8 * T - BODY_SIZE / 2 - 4, 5.5 * T);
    steps(climb, STEP_MS, () => pads({ p1: { grab: true } }));
    expect(climb.climbers.get('p1')!.hold).toBeNull();
    teleport(body, 7 * T - BODY_SIZE / 2 - 6, 9.3 * T);
    steps(climb, STEP_MS, () => pads({ p1: { grab: true } }));
    expect(climb.climbers.get('p1')!.hold).toMatchObject({ kind: 'rock', side: 1 });
  });

  it('pulls up over a rock lip in reach with the stick up', () => {
    const climb = createClimb(playLevel(), ['p1']);
    const body = getBody(climb.world, 'p1')!;
    // Beside the ledge (cols 0-3, row 6), head just under its top.
    teleport(body, 4 * T + BODY_SIZE / 2 + 2, 6 * T + BODY_SIZE / 2 + 10);
    steps(climb, STEP_MS, () => pads({ p1: { grab: true } }));
    expect(climb.climbers.get('p1')!.hold).toMatchObject({ kind: 'rock', side: -1 });
    const events = steps(climb, 400, () => pads({ p1: { grab: true, y: -1 } }));
    expect(events).toContainEqual({ type: 'pull-up', id: 'p1' });
    steps(climb, 300);
    expect(body.y).toBeLessThan(6 * T);
    expect(body.ground).toBe(true);
  });

  it('drops a brittle peg after a while, and brings it back', () => {
    const climb = createClimb(playLevel(), ['p1']);
    const body = getBody(climb.world, 'p1')!;
    const peg = climb.pegs.find((p) => p.brittle)!;
    teleport(body, peg.x, peg.y + PEG_HANG);
    let events = steps(climb, BRITTLE_MS + 200, () => pads({ p1: { grab: true } }));
    expect(events).toContainEqual({ type: 'brittle', peg: peg.id });
    expect(events).toContainEqual({ type: 'let-go', id: 'p1', torn: true });
    expect(climb.climbers.get('p1')!.hold).toBeNull();
    events = steps(climb, BRITTLE_BACK_MS + 100);
    expect(events).toContainEqual({ type: 'peg-back', peg: peg.id });
  });

  it('knows when the whole awake crew is at the summit, and which camps it has passed', () => {
    const level = playLevel();
    const climb = createClimb(level, ['p1', 'p2', 'p3']);
    expect(passedCamp(climb)).toBe(-1);
    placeCrew(climb, spotsIn(thingRect(thingsOf(level, 'camp')[0]!), 3));
    steps(climb, 100);
    expect(passedCamp(climb)).toBe(0);
    const summit = thingRect(thingsOf(level, 'summit')[0]!);
    placeCrew(climb, spotsIn(summit, 3));
    steps(climb, 100);
    expect(crewIsUp(climb)).toBe(true);
    // One steps off the summit onto the ledge beside it (in rope reach of the others).
    teleport(getBody(climb.world, 'p3')!, 0.5 * T, 3 * T - BODY_SIZE / 2 - 1);
    steps(climb, 100);
    expect(crewIsUp(climb)).toBe(false);
    // Asleep members don't hold the crew back.
    setAwake(climb, 'p3', false);
    expect(crewIsUp(climb)).toBe(true);
    expect(getBody(climb.world, 'p3')!.mass).toBe(0.5);
  });

  it('climbs the rope to a teammate standing above, and tops out beside them', () => {
    const climb = createClimb(playLevel(), ['p1', 'p2']);
    const top = getBody(climb.world, 'p1')!;
    const low = getBody(climb.world, 'p2')!;
    // p1 braced at the right end of the ledge (top at row 3); p2 hanging past its edge.
    teleport(top, 5.5 * T, 3 * T - BODY_SIZE / 2 - 1);
    teleport(low, 6.6 * T, 5.5 * T);
    steps(climb, 100, () => pads({ p1: { grab: true } }));
    expect(climb.climbers.get('p1')!.hold?.kind).toBe('ground');
    const events = steps(climb, 1500, () => pads({ p1: { grab: true }, p2: { y: -1 } }));
    expect(events).toContainEqual({ type: 'pull-up', id: 'p2' });
    steps(climb, 300, () => pads({ p1: { grab: true } }));
    expect(low.ground).toBe(true);
    expect(low.y).toBeCloseTo(top.y, 0);
    expect(climb.climbers.get('p2')!.climbed).toBeGreaterThan(T);
    // The rope is slack again, at its rest length.
    expect(getLink(climb.world, ropeId('p1', 'p2'))!.length).toBe(ROPE_REST);
  });

  it('leans a hanger along their rope, and stands them upright again on the ground', () => {
    const source: LevelSource = {
      grid: ['............', '.....o......', ...Array.from({ length: 8 }, () => '............'), 'SS..........', '############'],
      legend: { '#': 'ground', o: { thing: 'peg' } },
    };
    const climb = createClimb(parseLevel(source, tiles), ['p1', 'p2']);
    const peg = climb.pegs[0]!;
    const top = getBody(climb.world, 'p1')!;
    const low = getBody(climb.world, 'p2')!;
    teleport(top, peg.x, peg.y + PEG_HANG);
    // Out to the right of the holder, the rope nearly taut: it swings in from there.
    teleport(low, peg.x + 2.4 * T, peg.y + 1.8 * T);
    steps(climb, 150, () => pads({ p1: { grab: true } }));
    expect(climb.climbers.get('p1')!.hold?.kind).toBe('peg');
    expect(low.x).toBeGreaterThan(top.x + T);
    // Head towards the holder: tipped left (negative), never past the limit.
    expect(low.angle).toBeLessThan(-0.2);
    expect(low.angle).toBeGreaterThanOrEqual(-LEAN_MAX);
    // Let go: both fall to the floor and the kit stands them upright.
    steps(climb, 2500);
    expect(low.ground).toBe(true);
    expect(Math.abs(low.angle)).toBeLessThan(0.02);
  });

  it('closes the rope round a kicked player', () => {
    const climb = createClimb(playLevel(), ['p1', 'p2', 'p3']);
    removeClimber(climb, 'p2');
    expect(getBody(climb.world, 'p2')).toBeUndefined();
    expect(climb.order).toEqual(['p1', 'p3']);
    expect(climb.ropes.map((r) => r.id)).toEqual([ropeId('p1', 'p3')]);
    expect(getLink(climb.world, ropeId('p1', 'p3'))!.length).toBeGreaterThanOrEqual(ROPE_REST);
  });

  it('reports a pit when a body falls onto spikes', () => {
    const source: LevelSource = {
      grid: ['.T..', '.T..', 'SS..', '##..', '##..', '##^^', '####'],
      legend: { '#': 'ground', T: { thing: 'summit', merge: true } },
    };
    const climb = createClimb(parseLevel(source, tiles), ['p1']);
    teleport(getBody(climb.world, 'p1')!, 3 * T, 3.5 * T);
    const events = steps(climb, 1500);
    expect(events).toContainEqual({ type: 'pit', id: 'p1' });
  });
});

// Colour Gates' levels, as data in the platform kit's format. Five levels, each
// hand-built three times: for crews of 2, 3 and 4. Every crew plays the version
// for the size it started with.
//
// The legend (the kit's own characters still work: '#' ground, 'H' brick):
//   1 2 3 4   a gate tile of that crew slot: solid for everyone but its owner
//   a b c d   a plate of slot 1..4, standing on the floor of its cell
//   A B C D   where slot 1..4 starts
//   E         the exit (one rectangle)
//   L M       lifts, per level: a mover tied to one slot's plates, `dy` tiles of travel
//
// Every version is solved by a scripted run in tests/games/colour-gates-levels.test.ts,
// which also checks that each member had to hold the way open for someone.

import type { LegendEntry, LevelSource, TileType } from '../_platform-kit/index.ts';

/** Crew sizes a level is built for. */
export const CREW_SIZES = [2, 3, 4] as const;
export type CrewSize = (typeof CREW_SIZES)[number];

export const COLS = 24;
export const ROWS = 12;

/** One gate tile type per crew slot. Drawn by the game (look 'custom'), opened by its solidFor hook. */
export const GATE_TILES: readonly TileType[] = [1, 2, 3, 4].map((slot) => ({
  name: `gate-${slot}`,
  kind: 'solid' as const,
  look: 'custom' as const,
  tag: String(slot),
}));

/** Thing types a level may hold. */
export const THING_TYPES = ['spawn', 'plate', 'exit', 'platform'] as const;

const plate = (slot: number): LegendEntry => ({ thing: 'plate', props: { slot } });
const spawn = (slot: number): LegendEntry => ({ thing: 'spawn', id: `spawn${slot}`, props: { slot } });

export const LEGEND: Readonly<Record<string, LegendEntry>> = {
  '1': 'gate-1',
  '2': 'gate-2',
  '3': 'gate-3',
  '4': 'gate-4',
  a: plate(1),
  b: plate(2),
  c: plate(3),
  d: plate(4),
  A: spawn(1),
  B: spawn(2),
  C: spawn(3),
  D: spawn(4),
  E: { thing: 'exit', merge: true },
};

/** A lift tied to a slot's plates: it rises `rows` tiles while one is pressed. Stops rather than crush. */
export function lift(slot: number, rows: number): LegendEntry {
  return { thing: 'platform', merge: true, props: { tag: String(slot), dy: -rows, running: false } };
}

export interface LevelSet {
  name: string;
  sizes: Record<CrewSize, LevelSource>;
}

const version = (name: string, crew: CrewSize, grid: string[], lifts: Record<string, LegendEntry> = {}): LevelSource => ({
  name: `${name} ${crew}`,
  grid,
  legend: { ...LEGEND, ...lifts },
  props: { crew },
  edges: { left: 'solid', right: 'solid', top: 'solid', bottom: 'solid' },
});

const WALL = '########################';

// ---------------------------------------------------------------------------
// 1. Leapfrog: a row of gates, one per member, each member's plate just past
// the next member's gate. Teaches gates and plates.
// ---------------------------------------------------------------------------

const leapfrog: LevelSet = {
  name: 'Leapfrog',
  sizes: {
    2: version('Leapfrog', 2, [
      WALL,
      '#.......1...2..........#',
      '#.......1...2..........#',
      '#.......1...2..........#',
      '#.......1...2..........#',
      '#.......1...2..........#',
      '#.......1...2..........#',
      '#.......1...2..........#',
      '#.......1...2......EE..#',
      '#.AB.b..1.H.2..a...EE..#',
      WALL,
      WALL,
    ]),
    3: version('Leapfrog', 3, [
      WALL,
      '#......1.2......3......#',
      '#......1.2......3......#',
      '#......1.2......3......#',
      '#......1.2......3......#',
      '#......1.2......3......#',
      '#......1.2......3......#',
      '#......1.2......3......#',
      '#......1.2......3...EE.#',
      '#ABC.b.1.2.a.b..3.c.EE.#',
      WALL,
      WALL,
    ]),
    4: version('Leapfrog', 4, [
      WALL,
      '#.....1.2.....3...4....#',
      '#.....1.2.....3...4....#',
      '#.....1.2.....3...4....#',
      '#.....1.2.....3...4....#',
      '#.....1.2.....3...4....#',
      '#.....1.2.....3...4....#',
      '#.....1.2.....3...4....#',
      '#.....1.2.....3...4..EE#',
      '#ABCDb1.2.a.b.3.c.4.dEE#',
      WALL,
      WALL,
    ]),
  },
};

// ---------------------------------------------------------------------------
// 2. Lift: the exit is on a high shelf. A plate on the floor lifts the others
// up; a plate on the shelf brings the last one up.
// ---------------------------------------------------------------------------

const liftLevel: LevelSet = {
  name: 'Lift',
  sizes: {
    2: version(
      'Lift',
      2,
      [
        WALL,
        '#......................#',
        '#.....EE...............#',
        '#.....EE...b...........#',
        '#...HHHHHHHHH..........#',
        '#...HHHHHHHHH..........#',
        '#......................#',
        '#......................#',
        '#......................#',
        '#LLL.AB......MMM...a...#',
        WALL,
        WALL,
      ],
      { L: lift(1, 5), M: lift(2, 5) },
    ),
    3: version(
      'Lift',
      3,
      [
        WALL,
        '#.....3...3............#',
        '#.....3EE.3............#',
        '#....b3EEc3............#',
        '#...HHHHHHHHH..........#',
        '#...HHHHHHHHH..........#',
        '#......................#',
        '#......................#',
        '#......................#',
        '#LLL.ABC.....MMM...a...#',
        WALL,
        WALL,
      ],
      { L: lift(1, 5), M: lift(2, 5) },
    ),
    4: version(
      'Lift',
      4,
      [
        WALL,
        '#.....3...3.....4......#',
        '#.....3EE.3.....4......#',
        '#....b3EEc3.....4......#',
        '#...HHHHHHHHH...4......#',
        '#...HHHHHHHHH...4......#',
        '#...............4......#',
        '#...............4......#',
        '#...............4......#',
        '#LLL.ABCD..d.MMM4...a..#',
        WALL,
        WALL,
      ],
      { L: lift(1, 5), M: lift(2, 5) },
    ),
  },
};

// ---------------------------------------------------------------------------
// 3. Trapdoors: floors made of gates. Each owner drops through their own floor
// into the hall below while the others cross on top; a lift brings them back.
// Every stretch is too wide to jump (7 tiles), or 3 wide under a roof one
// tile up (2 could be crossed on a hop that bumps the roof), so its owner
// cannot help dropping.
// ---------------------------------------------------------------------------

const trapdoors: LevelSet = {
  name: 'Trapdoors',
  sizes: {
    2: version(
      'Trapdoors',
      2,
      [
        WALL,
        '#...............2......#',
        '#...............2......#',
        '#...............2EE....#',
        '#.AB..........a.2EEb...#',
        '######2222222########..#',
        '######.................#',
        '######.................#',
        '######.................#',
        '######...............LL#',
        WALL,
        WALL,
      ],
      { L: lift(1, 4) },
    ),
    3: version(
      'Trapdoors',
      3,
      [
        WALL,
        '#....HHHHHHHH...3......#',
        '#....HHHHHHHH...3......#',
        '#....HHHHHHHH...3EE....#',
        '#.ABC........a..3EEc...#',
        '######222333#########..#',
        '######.........2.......#',
        '######.........2.......#',
        '######.........2.......#',
        '######.......b.2.....LL#',
        WALL,
        WALL,
      ],
      { L: lift(1, 4) },
    ),
    4: version(
      'Trapdoors',
      4,
      [
        WALL,
        '#....HHHHHHHHHH3..4....#',
        '#....HHHHHHHHHH3..4....#',
        '#....HHHHHHHHHH3EE4....#',
        '#ABCD.........a3EE4cd..#',
        '#####222333444#######..#',
        '#####..........2.......#',
        '#####..........2.......#',
        '#####..........2.......#',
        '#####........b.2.....LL#',
        WALL,
        WALL,
      ],
      { L: lift(1, 4) },
    ),
  },
};

// ---------------------------------------------------------------------------
// 4. Swap: the crew starts split between two rooms whose doors are each
// other's colours, and meets at the exit in the middle. The way up to the
// last plate is a lift that only the far room can work.
// ---------------------------------------------------------------------------

const swap: LevelSet = {
  name: 'Swap',
  sizes: {
    2: version(
      'Swap',
      2,
      [
        WALL,
        '#.....2..........1.....#',
        '#.....2..........1.....#',
        '#.....2...b......1.....#',
        '#.....2..HHH.....1.....#',
        '#.....2..HHH.....1.....#',
        '#.....2..........1.....#',
        '#.....2..........1.....#',
        '#.....2EE........1.....#',
        '#.A.a.2EE...LLL..1..B..#',
        WALL,
        WALL,
      ],
      { L: lift(1, 5) },
    ),
    3: version(
      'Swap',
      3,
      [
        WALL,
        '#....23..........1.....#',
        '#....23..........1.....#',
        '#....23...b......1.....#',
        '#....23..HHH.....1.....#',
        '#....23..HHH.....1.....#',
        '#....23..........1.....#',
        '#....23..........1.....#',
        '#....23EE........1.....#',
        '#.A.a23EE...LLL.c1.BC..#',
        WALL,
        WALL,
      ],
      { L: lift(1, 5) },
    ),
    4: version(
      'Swap',
      4,
      [
        WALL,
        '#....23....4.....1.....#',
        '#....23....4.....1.....#',
        '#....23...b4.....1.....#',
        '#....23..HHH.....1.....#',
        '#....23..HHH.....1.....#',
        '#....23..........1.....#',
        '#....23..........1.....#',
        '#....23EE........1.....#',
        '#ADad23EE...LLL.c1.BC..#',
        WALL,
        WALL,
      ],
      { L: lift(1, 5) },
    ),
  },
};

// ---------------------------------------------------------------------------
// 5. Tower: three floors and a relay up both sides. Each pair of lifts takes
// one member up while another holds the plate; at the top the exit is caged.
// ---------------------------------------------------------------------------

const TOWER_LIFTS = { L: lift(1, 3), M: lift(2, 3), N: lift(1, 3), O: lift(2, 3) };

const tower: LevelSet = {
  name: 'Tower',
  sizes: {
    2: version(
      'Tower',
      2,
      [
        WALL,
        '#..........EE..........#',
        '#.......b..EE..........#',
        '#......HHHHHHHHHH......#',
        '#......................#',
        '#........b....a........#',
        '#..HHNNHHHHHHHHHHOOHH..#',
        '#......................#',
        '#......................#',
        '#LL..aAB.............MM#',
        WALL,
        WALL,
      ],
      TOWER_LIFTS,
    ),
    3: version(
      'Tower',
      3,
      [
        WALL,
        '#.........3EE.3........#',
        '#.......b.3EEc3........#',
        '#......HHHHHHHHHH......#',
        '#......................#',
        '#........b....a........#',
        '#..HHNNHHHHHHHHHHOOHH..#',
        '#......................#',
        '#......................#',
        '#LL..aABC............MM#',
        WALL,
        WALL,
      ],
      TOWER_LIFTS,
    ),
    4: version(
      'Tower',
      4,
      [
        WALL,
        '#.........3EE.3........#',
        '#.......b.3EEc3........#',
        '#......HHHHHHHHHH......#',
        '#......................#',
        '#........b....a........#',
        '#..HHNNHHHHHHHHHHOOHH..#',
        '#...................4..#',
        '#...................4..#',
        '#LL..aABCD.......d..4MM#',
        WALL,
        WALL,
      ],
      TOWER_LIFTS,
    ),
  },
};

/** The five levels, in the order they are played. */
export const LEVELS: readonly LevelSet[] = [leapfrog, liftLevel, trapdoors, swap, tower];

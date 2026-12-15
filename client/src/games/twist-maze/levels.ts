// Twist Maze's levels, hand-built for teams of 2, 3 and 4 (DESIGN.md, Levels).
//
// Each level has a map per team size, on the same idea. In a map:
//   #  wall          .  floor        E  the gate
//   A–D, F–H  a plate's middle tile; the tiles round it give its arms at the start
//   a–d, f–h  a switch for that plate (on the floor, or riding on a plate)
//   1–4       where each seat starts
// A plate is 3×3 with wall corners. `owner` is the seat (from 1) that can turn
// it; `dir` is 1 for clockwise (the default) or -1 for anticlockwise.
//
// The tests solve every map: escapable by the team, never by one player while
// the rest watch, sleep or are gone (tests/games/twist-maze-levels.test.ts).

export type TeamSize = 2 | 3 | 4;

export interface LevelSize {
  map: readonly string[];
  plates: Readonly<Record<string, { owner: number; dir?: 1 | -1 }>>;
}

export interface Level {
  name: string;
  /** The level's clock. */
  seconds: number;
  sizes: Readonly<Record<TeamSize, LevelSize>>;
}

export const LEVELS: readonly Level[] = [
  {
    // Everyone starts shut in a pen; your switch is in your pen and turns the
    // plate that frees a teammate.
    name: 'Hello Turn',
    seconds: 60,
    sizes: {
      2: {
        map: [
          '#############',
          '#...#####...#',
          '#1.b#####a.2#',
          '#...#####...#',
          '#############',
          '#.A.#####.B.#',
          '#############',
          '#...........#',
          '#####EEE#####',
        ],
        plates: { A: { owner: 2 }, B: { owner: 1 } },
      },
      3: {
        map: [
          '#############',
          '#...#...#...#',
          '#1.c#2.a#3.b#',
          '#...#...#...#',
          '#############',
          '#.A.#.B.#.C.#',
          '#############',
          '#...........#',
          '#####EEE#####',
        ],
        plates: { A: { owner: 2 }, B: { owner: 3 }, C: { owner: 1 } },
      },
      4: {
        map: [
          '##############',
          '#..#..#..#..##',
          '#1d#2a#3b#4c##',
          '#..#..#..#..##',
          '##############',
          '#.A..B..C..D.#',
          '##############',
          '#............#',
          '#####EEEE#####',
        ],
        plates: { A: { owner: 2 }, B: { owner: 3 }, C: { owner: 4 }, D: { owner: 1 } },
      },
    },
  },
  {
    // Cup plates carry riders through walls. No owner can ride their own, so
    // owners take turns ferrying each other.
    name: 'Ferry',
    seconds: 75,
    sizes: {
      2: {
        map: [
          '###############',
          '#...###..###..#',
          '#1a..A#c..C#.d#',
          '#...###..###..#',
          '#...###..###..#',
          '#...###..###..#',
          '#2...B#b..D#..#',
          '#...###..###EE#',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 1 }, D: { owner: 2 } },
      },
      3: {
        map: [
          '###############',
          '#...###..###..#',
          '#1a..A#c..C#.d#',
          '#...###..###..#',
          '#3..###..###..#',
          '#...###..###..#',
          '#2...B#b..D#..#',
          '#...###..###EE#',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 3 }, D: { owner: 1 } },
      },
      4: {
        map: [
          '###############',
          '#...###..###..#',
          '#1a..A#c..C#.d#',
          '#...###..###..#',
          '#3.4###..###..#',
          '#...###..###..#',
          '#2...B#b..D#..#',
          '#...###..###EE#',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 3 }, D: { owner: 4 } },
      },
    },
  },
  {
    // A straight plate at a crossroads lets teammates down from the side pens
    // and then across, and its owner turns it while they stand on it.
    name: 'Crossing',
    seconds: 90,
    sizes: {
      2: {
        map: [
          '#############',
          '####2.b######',
          '#####.#######',
          '########.#..E',
          '#1a..A.#B#..E',
          '########.#..E',
          '#############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 } },
      },
      3: {
        map: [
          '###############',
          '###2.b#########',
          '####.##########',
          '#######.##.##.E',
          '#1a.A.#B##C#..E',
          '#######.##.##.E',
          '####.##########',
          '###3.c#########',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 3 } },
      },
      4: {
        map: [
          '###############',
          '####2.b########',
          '#####.#########',
          '#...####.##.#.E',
          '#1a..A.#B##C#.E',
          '#4d.####.##.#.E',
          '###############',
          '####.D.########',
          '###############',
          '####3.c########',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 3 }, D: { owner: 4 } },
      },
    },
  },
  {
    // A chain of bend plates with their switches on board: everyone climbs on,
    // the owner turns it, and the next plate's owner takes over. The last drop
    // is a cup turned from the bank, so its owner sends the rest down and stays;
    // a ferry turned from below fetches them.
    name: 'Relay',
    seconds: 90,
    sizes: {
      2: {
        map: [
          '#############',
          '#..#a##b#####',
          '#12.A#.B#.###',
          '#..######c###',
          '#######.#.###',
          '###...#C#.###',
          '###...###.###',
          '###..d###.###',
          '###...#D..###',
          '###...#######',
          '###EEE#######',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 1, dir: -1 }, D: { owner: 2 } },
      },
      3: {
        map: [
          '#############',
          '#..#a##b#####',
          '#12.A#.B#.###',
          '#3.######c###',
          '#######.#.###',
          '###...#C#.###',
          '###...###.###',
          '###..d###.###',
          '###...#D..###',
          '###...#######',
          '###EEE#######',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 3, dir: -1 }, D: { owner: 1 } },
      },
      4: {
        map: [
          '#############',
          '#..#a##b#####',
          '#12.A#.B#.###',
          '#34######c###',
          '#######.#.###',
          '###...#C#.###',
          '###...###.###',
          '###..d###.###',
          '###...#D..###',
          '###...#######',
          '###EEE#######',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2 }, C: { owner: 3, dir: -1 }, D: { owner: 4 } },
      },
    },
  },
  {
    // Two bend plates in one wall turn opposite ways: one crossing takes a
    // single press, the other two. Doors on the upper room and the gate first.
    name: 'Two Ways',
    seconds: 100,
    sizes: {
      2: {
        map: [
          '###############',
          '#.d#.####..####',
          '#2c#D#.A#.b####',
          '#..#.##.#..#.##',
          '#########..#C#E',
          '#.....###..#.##',
          '#1a....B#..####',
          '#.....#.#..####',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 2, dir: -1 }, C: { owner: 2 }, D: { owner: 2 } },
      },
      3: {
        map: [
          '###############',
          '#.d#.####..####',
          '#2c#D#.A#.b####',
          '#..#.##.#..#.##',
          '#########3.#C#E',
          '#.....###..#.##',
          '#1a....B#..####',
          '#.....#.#..####',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 3, dir: -1 }, C: { owner: 2 }, D: { owner: 2 } },
      },
      4: {
        map: [
          '###############',
          '#.d#.####..####',
          '#2c#D#.A#.b####',
          '#4.#.##.#..#.##',
          '#########3.#C#E',
          '#.....###..#.##',
          '#1a....B#..####',
          '#.....#.#..####',
          '###############',
        ],
        plates: { A: { owner: 1 }, B: { owner: 3, dir: -1 }, C: { owner: 2 }, D: { owner: 4 } },
      },
    },
  },
  {
    // The gate's own ferry is turned from inside the gate room, so its owner
    // must be carried in first and then bring the rest through.
    name: 'Last Out',
    seconds: 120,
    sizes: {
      2: {
        map: [
          '###############',
          '#...#.#..###..#',
          '#1.b#A#...C#..#',
          '#...#.#..###..E',
          '#######.c###..E',
          '#...#.#..###..E',
          '#2.a#B#...D#d.#',
          '#...#.#..###..#',
          '###############',
        ],
        plates: { A: { owner: 2 }, B: { owner: 1 }, C: { owner: 2 }, D: { owner: 1 } },
      },
      3: {
        map: [
          '###############',
          '#...#.#..###..#',
          '#1.b#A#...C#..#',
          '#...#.#..###..E',
          '#######3c###..E',
          '#...#.#a.###..E',
          '#2..#B#...D#d.#',
          '#...#.#..###..#',
          '###############',
        ],
        plates: { A: { owner: 3 }, B: { owner: 1 }, C: { owner: 2 }, D: { owner: 1 } },
      },
      4: {
        map: [
          '###############',
          '#...#.#..###..#',
          '#1..#A#...C#..#',
          '#...#.#b4###..E',
          '#######3c###..E',
          '#...#.#a.###..E',
          '#2..#B#...D#d.#',
          '#...#.#..###..#',
          '###############',
        ],
        plates: { A: { owner: 3 }, B: { owner: 4 }, C: { owner: 2 }, D: { owner: 1 } },
      },
    },
  },
];

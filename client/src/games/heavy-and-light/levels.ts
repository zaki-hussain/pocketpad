// Heavy & Light's six rooms, as platform-kit level data. Each room is one
// screen, 20 by 10 tiles, played by a crew of 2, 3 or 4.
//
// One map per room serves every crew size: a legend entry can carry
// `crews` (the sizes it appears for, such as '34') and `else` (the grid
// character to put there for other sizes). levelFor() makes the version for
// one crew size, so crews of 3 and 4 get the extra switches, plates and lamps
// that make every member hold something down at least once.
//
// The pieces, and how they are wired (links run source -> lamp -> piece):
//   plate   pressed while a heavy thing (a Heavy, a crate) stands on it
//   switch  pressed while anything stands on it; always where only Lights reach
//   lamp    lit while any source wired to it is pressed
//   gate    open while all of its lamps are lit (doors, vents and hatches)
//   bridge  solid while all of its lamps are lit
//   platform (a lift)  at its far stop while all of its lamps are lit
//   zone (a fan)       blows Lights upwards while all of its lamps are lit
//   crack   a floor tile that breaks under a heavy thing, never under a Light
//
// Sizes, in tiles: a Heavy is 1.4 x 1.6 and jumps 1.3; a Light is 0.7 x 0.7
// and jumps 3.4 (a three-tile ledge, never four; five from a Heavy's head).
// Plates sit at least two cells apart, so one Heavy never presses two.

import type { LegendEntry, LevelSource } from '../_platform-kit/index.ts';
import type { TileType } from '../_platform-kit/index.ts';

export const ROOM_COLS = 20;
export const ROOM_ROWS = 10;

/** How long a crack shakes under a heavy thing before it gives way, ms. */
export const CRACK_MS = 120;

/** The tile types the rooms add to the kit's. */
export const HL_TILES: readonly TileType[] = [
  // A cracked floor: solid for everyone until a heavy thing touches it.
  { name: 'crack', kind: 'solid', look: 'crumble' },
  // The same crack once a heavy thing has touched it: it shakes, then goes.
  { name: 'crack-going', kind: 'solid', look: 'crumble', crumble: { ms: CRACK_MS } },
  // Bars, opened by the rules (the world's solidFor hook). Drawn by the game.
  { name: 'gate', kind: 'solid', look: 'custom', tag: 'gate' },
  // A walkway that is only there while powered. Drawn by the game.
  { name: 'bridge', kind: 'solid', look: 'custom', tag: 'bridge' },
];

/** Thing types the rooms use, for validateLevel. */
export const HL_THING_TYPES: readonly string[] = ['spawn', 'exit', 'box', 'platform', 'zone', 'plate', 'switch', 'lamp', 'gate', 'bridge'];

/** Grid characters every room shares. */
const COMMON: Readonly<Record<string, LegendEntry>> = {
  x: 'crack',
  E: { thing: 'exit', id: 'door', merge: true },
};

type Entry = Exclude<LegendEntry, string>;

const only = (crews: string, entry: Entry, otherwise = '.'): Entry => ({
  ...entry,
  props: { ...(entry.props ?? {}), crews, else: otherwise },
});

const plate = (id: string): Entry => ({ thing: 'plate', id });
const button = (id: string): Entry => ({ thing: 'switch', id });
const lamp = (id: string): Entry => ({ tile: 'brick', thing: 'lamp', id });
const gate = (id: string): Entry => ({ tile: 'gate', thing: 'gate', id, merge: true });

export interface Room {
  /** Shown on the card before the room. */
  name: string;
  source: LevelSource;
}

// ---------------------------------------------------------------------------
// 1. Hold Open: a gate wired to a plate on the near side and a high switch on
// the far side. H holds the plate, L runs through and holds the switch, then
// H follows. One-way steps, two tiles up, lead to the ledges: easy for L, out
// of H's reach. 3: a second lamp, fed by a high switch on either side. 4: a third
// lamp, fed by a plate on either side.
// ---------------------------------------------------------------------------

const HOLD_OPEN: Room = {
  name: 'Hold Open',
  source: {
    name: 'Hold Open',
    grid: [
      '####################',
      '#........H.........#',
      '#........H.........#',
      '#........3.........#',
      '#........2.........#',
      '#..m.....1..k...n..#',
      '#.HHH....G.HHH.HHH.#',
      '#=.......G=.....EE.#',
      '#SSSSa..bG...c..EE.#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      a: plate('a'),
      b: only('4', plate('b')),
      c: only('4', plate('c')),
      k: button('k'),
      m: only('34', button('m')),
      n: only('34', button('n')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), 'H'),
      '3': only('4', lamp('l3'), 'H'),
    },
    links: [
      ['a', 'l1'],
      ['k', 'l1'],
      ['m', 'l2'],
      ['n', 'l2'],
      ['b', 'l3'],
      ['c', 'l3'],
      ['l1', 'g1'],
      ['l2', 'g1'],
      ['l3', 'g1'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 2. Crack Down: L crosses a cracked bridge over spikes and holds the switch
// for the gate below. H breaks through the cracked floor by the start, walks
// through the gate and holds the plate that opens the hatch over the door, and
// L drops in. 3: a second switch on the gate. 4: a second plate on the hatch.
// ---------------------------------------------------------------------------

const CRACK_DOWN: Room = {
  name: 'Crack Down',
  source: {
    name: 'Crack Down',
    grid: [
      '####################',
      '#..................#',
      '#..................#',
      '#SSSS........k..n..#',
      '#####xx#xxxx####3O4#',
      '#.......^^^^G......#',
      '#.......HH21G......#',
      '#...........G....EE#',
      '#...........G.a.bEE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      O: gate('hatch'),
      a: plate('a'),
      b: only('4', plate('b')),
      k: button('k'),
      n: only('34', button('n')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), 'H'),
      '3': lamp('l3'),
      '4': only('4', lamp('l4'), '#'),
    },
    links: [
      ['k', 'l1'],
      ['n', 'l2'],
      ['a', 'l3'],
      ['b', 'l4'],
      ['l1', 'g1'],
      ['l2', 'g1'],
      ['l3', 'hatch'],
      ['l4', 'hatch'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 3. Lift Off: a plate raises a lift. L rides it up to the top shelf and holds
// the switch for a bridge over the pit; H crosses, and L leaps off the end of
// the shelf to join (too far from the floor, for anyone).
// 3: a second switch on the bridge. 4: a second plate on the lift.
// ---------------------------------------------------------------------------

const LIFT_OFF: Room = {
  name: 'Lift Off',
  source: {
    name: 'Lift Off',
    grid: [
      '####################',
      '#.....43...........#',
      '#........k.n.......#',
      '#.......HHH21H.....#',
      '#..................#',
      '#..................#',
      '#..................#',
      '#................EE#',
      '#SSSSaLLb........EE#',
      '############RRRRR###',
    ],
    legend: {
      ...COMMON,
      L: { thing: 'platform', id: 'lift', merge: true, props: { dy: -5, running: false, speed: 160, wait: 0, look: 'block' } },
      R: { tile: 'bridge', thing: 'bridge', id: 'r1', merge: true },
      a: plate('a'),
      b: only('4', plate('b')),
      k: button('k'),
      n: only('34', button('n')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), 'H'),
      // The lift's lamps hang on the back wall above it, clear of its path.
      '3': { thing: 'lamp', id: 'l3' },
      '4': only('4', { thing: 'lamp', id: 'l4' }),
    },
    links: [
      ['k', 'l1'],
      ['n', 'l2'],
      ['a', 'l3'],
      ['b', 'l4'],
      ['l1', 'r1'],
      ['l2', 'r1'],
      ['l3', 'lift'],
      ['l4', 'lift'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 4. Vent Run: a relay. H's plate opens the vent; L climbs the ledge, crawls in
// and holds the switch for H's gate; from the far side H holds the plate that
// opens the hatch, and L drops out. 3: a second switch on the gate. 4: a
// second plate on the vent and on the hatch.
// ---------------------------------------------------------------------------

const VENT_RUN: Room = {
  name: 'Vent Run',
  source: {
    name: 'Vent Run',
    grid: [
      '####################',
      '#.......HHHHHHHHH..#',
      '#.......HHHHHHHHH..#',
      '#.......4.......H..#',
      '#.......3.......H..#',
      '#.......V.k..n..H..#',
      '#.....==12HHHH5O6..#',
      '#.......G........EE#',
      '#SSSSa.cG..b..d..EE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      V: gate('vent'),
      O: gate('hatch'),
      a: plate('a'),
      c: only('4', plate('c')),
      b: plate('b'),
      d: only('4', plate('d')),
      k: button('k'),
      n: only('34', button('n')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), 'H'),
      '3': lamp('l3'),
      '4': only('4', lamp('l4'), 'H'),
      '5': lamp('l5'),
      '6': only('4', lamp('l6'), 'H'),
    },
    links: [
      ['k', 'l1'],
      ['n', 'l2'],
      ['a', 'l3'],
      ['c', 'l4'],
      ['b', 'l5'],
      ['d', 'l6'],
      ['l1', 'g1'],
      ['l2', 'g1'],
      ['l3', 'vent'],
      ['l4', 'vent'],
      ['l5', 'hatch'],
      ['l6', 'hatch'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 5. Piggyback: a ledge too high to jump to. L rides up on H's head to hold
// the switch for H's gate. Past the gate, the hatch that lets L down needs two
// plates held: H pushes the crate through onto one and stands on the other.
// 3: a second switch on the gate. 4: no crate, a Heavy on each plate.
// ---------------------------------------------------------------------------

const PIGGYBACK: Room = {
  name: 'Piggyback',
  source: {
    name: 'Piggyback',
    grid: [
      '####################',
      '#..................#',
      '#..................#',
      '#..................#',
      '#..........k..n....#',
      '#....HHHH2HHHH3O4###',
      '#.........1........#',
      '#.........G........#',
      '#SSSS.B...G.p.q..EE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      O: gate('hatch'),
      B: only('23', { thing: 'box' }),
      p: plate('p'),
      q: plate('q'),
      k: button('k'),
      n: only('34', button('n')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), 'H'),
      '3': lamp('l3'),
      '4': lamp('l4'),
    },
    links: [
      ['k', 'l1'],
      ['n', 'l2'],
      ['p', 'l3'],
      ['q', 'l4'],
      ['l1', 'g1'],
      ['l2', 'g1'],
      ['l3', 'hatch'],
      ['l4', 'hatch'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 6. Top Floor: H holds the plate that runs the fan; L rides it to the top
// floor and holds the switch that brings the lift down. H steps on, L lets
// go, the lift carries H up, and H breaks the cracked floor over the door.
// 3: a second switch on the lift. 4: a second plate on the fan.
// ---------------------------------------------------------------------------

const TOP_FLOOR: Room = {
  name: 'Top Floor',
  source: {
    name: 'Top Floor',
    grid: [
      '####################',
      '#....FF............#',
      '#....FF.k...n......#',
      '#HH21FFHHHLL34xxHHH#',
      '#....FF.....H......#',
      '#....FF.....H......#',
      '#....FF.....H......#',
      '#....FF.....H....EE#',
      '#SSSSFFa.b..H....EE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      F: { thing: 'zone', id: 'fan', merge: true, props: { look: 'none' } },
      L: { thing: 'platform', id: 'lift', merge: true, props: { dy: 5, running: false, speed: 160, wait: 0, look: 'block' } },
      a: plate('a'),
      b: only('4', plate('b')),
      k: button('k'),
      n: only('34', button('n')),
      '1': lamp('l1'),
      '2': only('4', lamp('l2'), 'H'),
      '3': lamp('l3'),
      '4': only('34', lamp('l4'), 'H'),
    },
    links: [
      ['a', 'l1'],
      ['b', 'l2'],
      ['k', 'l3'],
      ['n', 'l4'],
      ['l1', 'fan'],
      ['l2', 'fan'],
      ['l3', 'lift'],
      ['l4', 'lift'],
    ],
  },
};

/** The rooms, in the order they are played. */
export const ROOMS: readonly Room[] = [HOLD_OPEN, CRACK_DOWN, LIFT_OFF, VENT_RUN, PIGGYBACK, TOP_FLOOR];

/**
 * The version of a room for a crew of `size` (2 to 4): pieces tagged for other
 * sizes become their `else` character (empty floor by default), links to them
 * go, and the crew tags are taken off.
 */
export function levelFor(source: LevelSource, size: number): LevelSource {
  const legend: Record<string, LegendEntry> = {};
  const swap = new Map<string, string>();
  const gone = new Set<string>();
  for (const [char, entry] of Object.entries(source.legend ?? {})) {
    if (typeof entry === 'string' || !entry.props || entry.props.crews === undefined) {
      legend[char] = entry;
      continue;
    }
    const { crews, else: otherwise, ...rest } = entry.props;
    if (String(crews).includes(String(size))) {
      legend[char] = Object.keys(rest).length > 0 ? { ...entry, props: rest } : withoutProps(entry);
    } else {
      swap.set(char, typeof otherwise === 'string' ? otherwise : '.');
      if (entry.id) gone.add(entry.id);
    }
  }
  const grid = source.grid.map((row) => [...row].map((c) => swap.get(c) ?? c).join(''));
  const links = (source.links ?? []).filter(([from, to]) => !gone.has(from) && !gone.has(to));
  return { ...source, grid, legend, links };
}

function withoutProps(entry: Entry): LegendEntry {
  const { props: _props, ...rest } = entry;
  return rest;
}

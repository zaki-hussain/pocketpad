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
// 1. Hold Open: two gates, and the second gate's switch (m) is back by the
// start, on a high perch beside a vent. H holds a, L goes through the first
// gate and holds k for H. H holds c so L can go back to m, which opens the
// second gate for H. On the far side H holds d, which opens the vent, and L
// crawls the tunnel over the middle room to the door. 3: a second lamp on the
// first gate, fed by a high switch on either side of it (n, p). 4: a second
// lamp on the second gate, fed by a plate on either side of it (f, g).
// ---------------------------------------------------------------------------

const HOLD_OPEN: Room = {
  name: 'Hold Open',
  source: {
    name: 'Hold Open',
    grid: [
      '####################',
      '#.......HHHHHH.....#',
      '#.......2HHHHH.....#',
      '#.......vHHHH4.....#',
      '#.....m.V..........#',
      '#.....==1HHHH3.....#',
      '#...n...Gp.k.O.....#',
      '#..==...G=.=.O...EE#',
      '#SSSSa..Gc.f.Od.gEE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      O: gate('g2'),
      V: gate('vent'),
      a: plate('a'),
      c: plate('c'),
      d: plate('d'),
      f: only('4', plate('f')),
      g: only('4', plate('g')),
      k: button('k'),
      m: button('m'),
      n: only('34', button('n')),
      p: only('34', button('p')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), 'H'),
      '3': lamp('l3'),
      '4': only('4', lamp('l4'), 'H'),
      v: lamp('lv'),
    },
    links: [
      ['a', 'l1'],
      ['c', 'l1'],
      ['k', 'l1'],
      ['n', 'l2'],
      ['p', 'l2'],
      ['m', 'l3'],
      ['f', 'l4'],
      ['g', 'l4'],
      ['d', 'lv'],
      ['l1', 'g1'],
      ['l2', 'g1'],
      ['l3', 'g2'],
      ['l4', 'g2'],
      ['lv', 'vent'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 2. Crack Down: a cracked bridge over the room below. L must cross first (a
// Heavy, or the crate, breaks it) and hold k for the gate below. H pushes the
// crate onto the bridge so it drops onto a, which holds the hatch over the
// door open, and drops after it; H goes through the gate, and L drops through
// the hatch. H dropping without the crate leaves L no way down. 3: a second
// lamp on the gate, fed by a switch up top (n) or a high one by the door (q).
// 4: a second plate on the hatch (e), and a plate by the door (g) for the gate.
// ---------------------------------------------------------------------------

const CRACK_DOWN: Room = {
  name: 'Crack Down',
  source: {
    name: 'Crack Down',
    grid: [
      '####################',
      '#..................#',
      '#..................#',
      '#SSSSB.......k...n.#',
      '######xxxxxx12#Oh4##',
      '#...........G.q....#',
      '#...........G.=....#',
      '#...........G....EE#',
      '#..e..a.....G.g..EE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      O: gate('hatch'),
      a: plate('a'),
      e: only('4', plate('e')),
      g: only('4', plate('g')),
      k: button('k'),
      n: only('34', button('n')),
      q: only('34', button('q')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), '#'),
      h: lamp('lh'),
      '4': only('4', lamp('le'), '#'),
    },
    links: [
      ['k', 'l1'],
      ['g', 'l1'],
      ['n', 'l2'],
      ['q', 'l2'],
      ['a', 'lh'],
      ['e', 'le'],
      ['l1', 'g1'],
      ['l2', 'g1'],
      ['lh', 'hatch'],
      ['le', 'hatch'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 3. Lift Off: the door is on the top shelf, past a gate. H holds a to send
// L up on the lift, then holds b, under the shelf, to open the gate for L.
// Now the lift must carry H: H boards, and L, past the gate, holds k to send
// it up. Last, L holds m to open the gate for H. 3: a second lamp on the gate,
// fed by a switch on either side of it (n, p). 4: a third lamp on the gate,
// fed by a plate under the shelf (c) or on either side of it (d, e).
// ---------------------------------------------------------------------------

const LIFT_OFF: Room = {
  name: 'Lift Off',
  source: {
    name: 'Lift Off',
    grid: [
      '####################',
      '#...........G......#',
      '#...........G....EE#',
      '#........nd.GpekmEE#',
      '#.......1#5#g3######',
      '#..................#',
      '#..................#',
      '#..................#',
      '#SSSSaLL..b..c.....#',
      '####################',
    ],
    legend: {
      ...COMMON,
      L: { thing: 'platform', id: 'lift', merge: true, props: { dy: -4, running: false, speed: 160, wait: 0, look: 'none' } },
      G: gate('g1'),
      a: plate('a'),
      b: plate('b'),
      c: only('4', plate('c')),
      d: only('4', plate('d')),
      e: only('4', plate('e')),
      k: button('k'),
      m: button('m'),
      n: only('34', button('n')),
      p: only('34', button('p')),
      '1': lamp('l1'),
      g: lamp('lg'),
      '3': only('34', lamp('l3'), '#'),
      '5': only('4', lamp('l5'), '#'),
    },
    links: [
      ['a', 'l1'],
      ['k', 'l1'],
      ['b', 'lg'],
      ['m', 'lg'],
      ['n', 'l3'],
      ['p', 'l3'],
      ['c', 'l5'],
      ['d', 'l5'],
      ['e', 'l5'],
      ['l1', 'lift'],
      ['lg', 'g1'],
      ['l3', 'g1'],
      ['l5', 'g1'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 4. Vent Run: a relay. L climbs into the tunnel over the rooms; H, below,
// opens its vents one by one (a, b, c) and L, in the tunnel, opens H's gates
// (k, m). Both of the first vents' plates are by the start, so H has to stay
// there until L is past the second; the switch in the first stretch (j) opens
// the first gate too early, and L can't get on without b. L drops out by the
// door. 3: a second lamp on the second gate (n, in the tunnel), and a plate by
// the door (d) for the last vent, so H can let the second Light through. 4: a
// second lamp on the first gate, fed by a plate on either side (q, r).
// ---------------------------------------------------------------------------

const VENT_RUN: Room = {
  name: 'Vent Run',
  source: {
    name: 'Vent Run',
    grid: [
      '####################',
      '####1#####2####3####',
      '#...U..j..W.kn.Ym..#',
      '##=#####56##87###.##',
      '#.......G....O.....#',
      '#.==....G....O.....#',
      '#.......G....O.....#',
      '#=......G....O...EE#',
      '#SSqSaSbG.c.rO.d.EE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      O: gate('g2'),
      U: gate('v1'),
      W: gate('v2'),
      Y: gate('v3'),
      a: plate('a'),
      b: plate('b'),
      c: plate('c'),
      d: only('34', plate('d')),
      q: only('4', plate('q')),
      r: only('4', plate('r')),
      j: button('j'),
      k: button('k'),
      m: button('m'),
      n: only('34', button('n')),
      '1': lamp('lv1'),
      '2': lamp('lv2'),
      '3': lamp('lv3'),
      '5': lamp('lg1'),
      '6': only('4', lamp('lg1b'), '#'),
      '7': lamp('lg2'),
      '8': only('34', lamp('lg2b'), '#'),
    },
    links: [
      ['a', 'lv1'],
      ['b', 'lv2'],
      ['c', 'lv3'],
      ['d', 'lv3'],
      ['j', 'lg1'],
      ['k', 'lg1'],
      ['q', 'lg1b'],
      ['r', 'lg1b'],
      ['m', 'lg2'],
      ['n', 'lg2b'],
      ['lv1', 'v1'],
      ['lv2', 'v2'],
      ['lv3', 'v3'],
      ['lg1', 'g1'],
      ['lg1b', 'g1'],
      ['lg2', 'g2'],
      ['lg2b', 'g2'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 5. Piggyback: two switches on ledges too high even from a Heavy's head, so
// the crate goes under: H stands on it and L jumps from H's head. Up the
// first, L holds k and H pushes the crate through the gate onto p, which keeps
// it open for L to come down and follow. Then the crate goes on under the
// second ledge, and from it L holds m, which opens the gate by the door for H.
// L walks along the ledge and drops in by the door. 3: second switches by
// both (n, o) and a perch past the first gate (s). 4: a plate on either side
// of the second gate (r, t).
// ---------------------------------------------------------------------------

const PIGGYBACK: Room = {
  name: 'Piggyback',
  source: {
    name: 'Piggyback',
    grid: [
      '####################',
      '#........#.........#',
      '#........#.........#',
      '#......kn#...mo....#',
      '#......21#...##345.#',
      '#.......Gs.....O...#',
      '#.......G=.....O...#',
      '#.......G......O.EE#',
      '#SSSSB..G.p..r.OtEE#',
      '####################',
    ],
    legend: {
      ...COMMON,
      G: gate('g1'),
      O: gate('g2'),
      p: plate('p'),
      r: only('4', plate('r')),
      t: only('4', plate('t')),
      k: button('k'),
      m: button('m'),
      n: only('34', button('n')),
      o: only('34', button('o')),
      s: only('34', button('s')),
      '1': lamp('l1'),
      '2': only('34', lamp('l2'), '#'),
      '3': lamp('l3'),
      '4': only('34', lamp('l4'), '#'),
      '5': only('4', lamp('l5'), '#'),
    },
    links: [
      ['k', 'l1'],
      ['p', 'l1'],
      ['n', 'l2'],
      ['s', 'l2'],
      ['m', 'l3'],
      ['o', 'l4'],
      ['r', 'l5'],
      ['t', 'l5'],
      ['l1', 'g1'],
      ['l2', 'g1'],
      ['l3', 'g2'],
      ['l4', 'g2'],
      ['l5', 'g2'],
    ],
  },
};

// ---------------------------------------------------------------------------
// 6. Top Floor: H holds b to run the fan, and L rides it up. H pushes the
// crate onto the lift and boards with it; L holds k to bring them up. Up top,
// a gate needs two plates (c, d): H pushes the crate along against the gate,
// onto d, and stands on c; those plates hold the lift up too, as a bridge. L
// crosses, jumps the crate and holds m past the gate, which opens it by
// itself. H pushes the crate through onto the cracked floor, and everyone
// drops in after it, to the door. Push the crate the wrong way and it falls
// back down the shaft. 3: a second lamp on the lift (n, or the crate on d).
// 4: a second plate on the fan (e), and two Heavies can hold c and d
// themselves.
// ---------------------------------------------------------------------------

const TOP_FLOOR: Room = {
  name: 'Top Floor',
  source: {
    name: 'Top Floor',
    grid: [
      '####################',
      '#....FF........G...#',
      '#....FFnk...c.dG.m.#',
      '#1234FFHH...H56HxxH#',
      '#....FF........#...#',
      '#....FF........#...#',
      '#....FF........#.EE#',
      '#SSSSFFbB...e..#.EE#',
      '#########LLL########',
      '####################',
    ],
    legend: {
      ...COMMON,
      F: { thing: 'zone', id: 'fan', merge: true, props: { look: 'none' } },
      L: { thing: 'platform', id: 'lift', merge: true, props: { dy: -5, running: false, speed: 160, wait: 0, look: 'none' } },
      G: gate('g1'),
      b: plate('b'),
      c: plate('c'),
      d: plate('d'),
      e: only('4', plate('e')),
      k: button('k'),
      m: button('m'),
      n: only('34', button('n')),
      '1': lamp('lf1'),
      '2': only('4', lamp('lf2'), 'H'),
      '3': lamp('ll1'),
      '4': only('34', lamp('ll2'), 'H'),
      '5': lamp('lgA'),
      '6': lamp('lgB'),
    },
    links: [
      ['b', 'lf1'],
      ['e', 'lf2'],
      ['k', 'll1'],
      ['c', 'll1'],
      ['n', 'll2'],
      ['d', 'll2'],
      ['c', 'lgA'],
      ['m', 'lgA'],
      ['d', 'lgB'],
      ['m', 'lgB'],
      ['lf1', 'fan'],
      ['lf2', 'fan'],
      ['ll1', 'lift'],
      ['ll2', 'lift'],
      ['lgA', 'g1'],
      ['lgB', 'g1'],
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

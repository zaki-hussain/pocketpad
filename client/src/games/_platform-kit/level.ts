// Levels as hand-writable data: a grid of characters, a legend that says what
// each character is, things with ids and properties, and links between them.
// Parsing gives a `Level`: tile indices, things placed in world units, links.
//
// Used by: every group P game; the puzzle games hand-build theirs, the runners
// and climbers stitch hand-made chunks into one long level.
//
//   export const LEVEL_1: LevelSource = {
//     name: 'Two doors',
//     grid: [
//       '####################',
//       '#..................#',
//       '#.S.S....K.....GG.E#',
//       '#######====####GG###',
//       '#^^^^^^^^^^^^^^^^^^#',
//     ],
//     legend: {
//       K: { thing: 'switch', id: 'lever' },                     // one character, one id
//       G: { tile: 'door', thing: 'gate', merge: true },         // the 2x2 run becomes one thing, 'gate1'
//     },
//     links: [['lever', 'gate1']],
//   };
//   const level = parseLevel(LEVEL_1, makeTileset([{ name: 'door', kind: 'solid', look: 'gate' }]));
//   thingsOf(level, 'spawn');      // two spawns, ids 'spawn1' and 'spawn2', in reading order
//   linksFrom(level, 'lever');     // ['gate1']
//   validateLevel(LEVEL_1, { tiles, spawns: [2, 4], require: ['exit'] });   // [] when fine
//
// Grid characters come from KIT_LEGEND unless the level's legend says otherwise.
// A thing placed in the grid sits on the tile its legend entry names (empty by
// default). Things made from the grid are numbered by type in reading order
// (`spawn1`, `spawn2`, `gate1`), unless the entry gives an `id`, which is then
// allowed on one cell (or one merged area) only.
//
// The world builds some things itself (createWorld, `things: true`):
//   box       a pushable box the size of its area.        props: mass, tag
//   platform  a moving platform the size of its area.     props: dx, dy (tiles to its far stop) or
//             path ("dx,dy dx,dy ..." in tiles, from the start), speed, wait (ms), loop, running,
//             kind ('solid', 'oneway', 'none'), hazard, onBlock ('stop', 'crush'), look, tag
//   zone      water, lava, current or wind over its area. props: look, flowX, flowY, pull, gravity,
//             drag, liquid, hazard, rise, riseTo (row)
// Every other type (spawn, exit, switch, plate, gate, pickup, anchor, lamp, ...) is the game's to use.
//
// Long levels (runners, climbers) are built whole at the start of a round:
// stitchLevels joins chunks the game picked with its seed, a few hundred tiles
// long or tall. The world collides and draws only near the bodies and the view,
// so length costs little.

import { makeTileset } from './tiles.ts';
import type { Tileset } from './tiles.ts';
import { TILE } from './tuning.ts';

/** A property value: plain JSON. */
export type Prop = string | number | boolean;
export type Props = Readonly<Record<string, Prop>>;

/**
 * What a grid character stands for: a tile type's name, or a thing (on a tile).
 * `merge` joins touching cells with the same character into one rectangular
 * thing (a 3-wide platform, a pool of water); an area that is not a rectangle
 * becomes several, numbered in reading order. Without it each cell is its own thing.
 */
export type LegendEntry =
  | string
  | {
      tile?: string;
      thing?: string;
      id?: string;
      merge?: boolean;
      props?: Props;
    };

/** A thing given by position instead of in the grid. `at` and `size` are in cells. */
export interface ThingSource {
  id: string;
  type: string;
  at: readonly [col: number, row: number];
  size?: readonly [cols: number, rows: number];
  props?: Props;
}

/** What happens past the grid's edge: `solid` acts as a wall, `open` is empty (a pit, open sky). */
export type EdgeKind = 'solid' | 'open';
export interface Edges {
  left: EdgeKind;
  right: EdgeKind;
  top: EdgeKind;
  bottom: EdgeKind;
}
/** Walls at the sides, open above and below. */
export const DEFAULT_EDGES: Readonly<Edges> = { left: 'solid', right: 'solid', top: 'open', bottom: 'open' };

export interface LevelSource {
  name?: string;
  /** Tile size in world units. Default TILE (tuning.ts). */
  tile?: number;
  /** Rows of characters, top row first, all the same length. */
  grid: readonly string[];
  /** Laid over KIT_LEGEND. */
  legend?: Readonly<Record<string, LegendEntry>>;
  things?: readonly ThingSource[];
  /** `[from, to]` thing ids: a switch and the gate it opens, a plate and its lift. */
  links?: readonly (readonly [string, string])[];
  /** Level-wide settings for the game: players, par time, theme of the backdrop. */
  props?: Props;
  edges?: Partial<Edges>;
}

export interface Thing {
  id: string;
  type: string;
  /** Top-left cell, and size in cells. */
  col: number;
  row: number;
  cols: number;
  rows: number;
  /** Centre of its area, in world units. */
  x: number;
  y: number;
  /** Size of its area, in world units. */
  w: number;
  h: number;
  props: Props;
}

export interface LevelLink {
  from: string;
  to: string;
}

/** A parsed level. Static: what changes at run time is in the world's state. */
export interface Level {
  name: string;
  cols: number;
  rows: number;
  tile: number;
  /** cols * tile and rows * tile. */
  width: number;
  height: number;
  tiles: Tileset;
  /** Tile index per cell, row by row from the top-left. The world starts from a copy. */
  cells: readonly number[];
  /** In reading order of their top-left cell; explicit things after grid things. */
  things: readonly Thing[];
  links: readonly LevelLink[];
  props: Props;
  edges: Edges;
}

/** Characters every level understands; a level's own legend can replace any of them. */
export const KIT_LEGEND: Readonly<Record<string, LegendEntry>> = {
  '.': 'empty',
  ' ': 'empty',
  '#': 'ground',
  H: 'brick',
  '=': 'platform',
  '^': 'spikes',
  v: 'spikes-down',
  '<': 'spikes-left',
  '>': 'spikes-right',
  '%': 'crumble',
  o: 'block',
  S: { thing: 'spawn' },
  E: { thing: 'exit' },
  B: { thing: 'box' },
};

/** Thing types the world builds itself (see the header). */
export const KIT_THING_TYPES: readonly string[] = ['box', 'platform', 'zone'];

/**
 * Builds a level. Throws an Error listing every problem validateLevel finds,
 * so a broken level fails at once; tests call validateLevel to see them.
 */
export function parseLevel(source: LevelSource, tiles: Tileset): Level {
  const { level, issues } = buildLevel(source, tiles);
  if (issues.length > 0 || !level) {
    throw new Error(`platform-kit: level '${source.name ?? 'untitled'}': ${issues.join('; ')}`);
  }
  return level;
}

export interface ValidateOptions {
  /** Default: the kit's tiles only. */
  tiles?: Tileset;
  /** How many spawn things there must be: exactly, or [min, max]. */
  spawns?: number | readonly [number, number];
  /** Thing types that must appear at least once, e.g. ['exit']. */
  require?: readonly string[];
  /** If given, any other thing type is a problem (catches typos). */
  types?: readonly string[];
}

/**
 * Every problem with a level, in words; empty when it is fine. Checks: rows of
 * one length, known characters and tile names, unique thing ids, things inside
 * the grid, links between ids that exist, spawns and exits not inside a solid
 * or hazard tile, kit thing props of the right kind, and the options above.
 * It does not check that a level can be finished: the games test that with
 * scripted runs.
 */
export function validateLevel(source: LevelSource, options: ValidateOptions = {}): string[] {
  const tiles = options.tiles ?? makeTileset();
  const { level, issues } = buildLevel(source, tiles);
  if (!level) return issues;
  const spawns = level.things.filter((t) => t.type === 'spawn').length;
  if (options.spawns !== undefined) {
    const [min, max] = typeof options.spawns === 'number' ? [options.spawns, options.spawns] : options.spawns;
    if (spawns < min || spawns > max) issues.push(`${spawns} spawns, wanted ${min === max ? min : `${min} to ${max}`}`);
  }
  for (const type of options.require ?? []) {
    if (!level.things.some((t) => t.type === type)) issues.push(`no '${type}'`);
  }
  if (options.types) {
    const known = new Set([...options.types, ...KIT_THING_TYPES]);
    for (const t of level.things) if (!known.has(t.type)) issues.push(`thing '${t.id}' has an unknown type '${t.type}'`);
  }
  return issues;
}

/**
 * One long level from hand-made parts: side by side along x (all the same
 * height), or stacked along y (all the same width, the first part at the top).
 * Legends must agree on shared characters; things given by position move with
 * their part, and their ids get the part's number in front (`3:anchor`).
 * Links between such things move with them; a link that names a thing made
 * from the grid is kept as written (grid things are numbered over the whole
 * stitched level).
 */
export function stitchLevels(parts: readonly LevelSource[], axis: 'x' | 'y' = 'x', name?: string): LevelSource {
  if (parts.length === 0) throw new Error('platform-kit: stitchLevels needs at least one part');
  const first = parts[0]!;
  const tile = first.tile;
  const legend: Record<string, LegendEntry> = {};
  const things: ThingSource[] = [];
  const links: (readonly [string, string])[] = [];
  const props: Record<string, Prop> = {};
  let grid: string[] = axis === 'x' ? first.grid.map(() => '') : [];
  let offset = 0;
  parts.forEach((part, index) => {
    if (part.tile !== tile) throw new Error(`platform-kit: stitchLevels part ${index + 1} has another tile size`);
    const rows = part.grid.length;
    const cols = rows > 0 ? part.grid[0]!.length : 0;
    if (axis === 'x') {
      if (rows !== grid.length) throw new Error(`platform-kit: stitchLevels part ${index + 1} has ${rows} rows, not ${grid.length}`);
      grid = grid.map((row, r) => row + part.grid[r]!);
    } else {
      if (grid.length > 0 && cols !== grid[0]!.length) throw new Error(`platform-kit: stitchLevels part ${index + 1} is ${cols} wide, not ${grid[0]!.length}`);
      grid = grid.concat(part.grid);
    }
    for (const [ch, entry] of Object.entries(part.legend ?? {})) {
      const had = legend[ch];
      if (had !== undefined && JSON.stringify(had) !== JSON.stringify(entry)) {
        throw new Error(`platform-kit: stitchLevels parts disagree on '${ch}'`);
      }
      legend[ch] = entry;
    }
    const prefix = `${index + 1}:`;
    const own = new Set((part.things ?? []).map((t) => t.id));
    for (const t of part.things ?? []) {
      const at: [number, number] = axis === 'x' ? [t.at[0] + offset, t.at[1]] : [t.at[0], t.at[1] + offset];
      things.push({ ...t, id: prefix + t.id, at });
    }
    for (const [from, to] of part.links ?? []) {
      links.push([own.has(from) ? prefix + from : from, own.has(to) ? prefix + to : to]);
    }
    Object.assign(props, part.props ?? {});
    offset += axis === 'x' ? cols : rows;
  });
  const out: LevelSource = { name: name ?? first.name ?? 'stitched', grid, legend, things, links, props };
  if (tile !== undefined) out.tile = tile;
  if (first.edges) out.edges = { ...first.edges };
  return out;
}

// ---------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------

interface Entry {
  tile: string;
  thing?: string;
  id?: string;
  merge: boolean;
  props: Props;
}

function entryOf(raw: LegendEntry): Entry {
  if (typeof raw === 'string') return { tile: raw, merge: false, props: {} };
  const e: Entry = { tile: raw.tile ?? 'empty', merge: raw.merge === true, props: raw.props ?? {} };
  if (raw.thing !== undefined) e.thing = raw.thing;
  if (raw.id !== undefined) e.id = raw.id;
  return e;
}

type PropKind = 'number' | 'boolean' | 'string' | readonly string[];
const KIT_PROPS: Readonly<Record<string, Readonly<Record<string, PropKind>>>> = {
  box: { mass: 'number', tag: 'string' },
  platform: {
    dx: 'number',
    dy: 'number',
    path: 'string',
    speed: 'number',
    wait: 'number',
    loop: 'boolean',
    running: 'boolean',
    kind: ['solid', 'oneway', 'none'],
    hazard: 'boolean',
    onBlock: ['stop', 'crush'],
    look: ['platform', 'block', 'none'],
    tag: 'string',
  },
  zone: {
    look: ['none', 'water', 'lava', 'current', 'wind'],
    flowX: 'number',
    flowY: 'number',
    pull: 'number',
    gravity: 'number',
    drag: 'number',
    liquid: 'boolean',
    hazard: 'boolean',
    rise: 'number',
    riseTo: 'number',
    tag: 'string',
  },
};

/** A platform's `path` prop: "dx,dy dx,dy ..." in tiles. Null when it does not read. */
export function parsePath(text: string): { x: number; y: number }[] | null {
  const out: { x: number; y: number }[] = [];
  for (const pair of text.trim().split(/\s+/)) {
    if (pair === '') continue;
    const bits = pair.split(',');
    if (bits.length !== 2) return null;
    const x = Number(bits[0]);
    const y = Number(bits[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    out.push({ x, y });
  }
  return out;
}

function checkProps(thing: Thing, issues: string[]): void {
  const schema = KIT_PROPS[thing.type];
  if (!schema) return;
  for (const [key, value] of Object.entries(thing.props)) {
    const kind = schema[key];
    if (kind === undefined) continue;
    if (typeof kind === 'string') {
      if (typeof value !== kind) issues.push(`${thing.id}: '${key}' should be a ${kind}`);
    } else if (typeof value !== 'string' || !kind.includes(value)) {
      issues.push(`${thing.id}: '${key}' should be one of ${kind.join(', ')}`);
    }
  }
  if (thing.type === 'platform' && typeof thing.props.path === 'string' && parsePath(thing.props.path) === null) {
    issues.push(`${thing.id}: 'path' should read like "4,0 4,-3"`);
  }
}

/** Splits the cells of one character into rectangles, in reading order. */
function rectanglesOf(cells: boolean[][], rows: number, cols: number): { col: number; row: number; cols: number; rows: number }[] {
  const used = cells.map((r) => r.map(() => false));
  const out: { col: number; row: number; cols: number; rows: number }[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (!cells[r]![c] || used[r]![c]) continue;
      let w = 1;
      while (c + w < cols && cells[r]![c + w] && !used[r]![c + w]) w += 1;
      let h = 1;
      grow: while (r + h < rows) {
        for (let k = 0; k < w; k += 1) if (!cells[r + h]![c + k] || used[r + h]![c + k]) break grow;
        h += 1;
      }
      for (let dr = 0; dr < h; dr += 1) for (let k = 0; k < w; k += 1) used[r + dr]![c + k] = true;
      out.push({ col: c, row: r, cols: w, rows: h });
    }
  }
  return out;
}

function buildLevel(source: LevelSource, tiles: Tileset): { level: Level | null; issues: string[] } {
  const issues: string[] = [];
  const grid = source.grid;
  const rows = grid.length;
  const cols = rows > 0 ? grid[0]!.length : 0;
  const tile = source.tile ?? TILE;
  if (rows === 0 || cols === 0) return { level: null, issues: ['the grid is empty'] };
  if (!(tile > 0)) issues.push('the tile size must be above 0');
  grid.forEach((row, r) => {
    if (row.length !== cols) issues.push(`row ${r} is ${row.length} long, not ${cols}`);
  });
  if (issues.length > 0) return { level: null, issues };

  const legend: Record<string, LegendEntry> = { ...KIT_LEGEND, ...(source.legend ?? {}) };
  const entries = new Map<string, Entry>();
  const cells: number[] = new Array<number>(rows * cols).fill(0);
  const thingCells = new Map<string, boolean[][]>();
  const unknown = new Set<string>();
  const empty = tiles.byName.empty ?? 0;
  for (let r = 0; r < rows; r += 1) {
    const row = grid[r]!;
    for (let c = 0; c < cols; c += 1) {
      const ch = row[c]!;
      let entry = entries.get(ch);
      if (!entry) {
        const raw = legend[ch];
        if (raw === undefined) {
          if (!unknown.has(ch)) issues.push(`unknown character '${ch}' (row ${r}, column ${c})`);
          unknown.add(ch);
          cells[r * cols + c] = empty;
          continue;
        }
        entry = entryOf(raw);
        entries.set(ch, entry);
        if (tiles.byName[entry.tile] === undefined) issues.push(`'${ch}' names an unknown tile type '${entry.tile}'`);
      }
      cells[r * cols + c] = tiles.byName[entry.tile] ?? empty;
      if (entry.thing !== undefined) {
        let mask = thingCells.get(ch);
        if (!mask) {
          mask = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
          thingCells.set(ch, mask);
        }
        mask[r]![c] = true;
      }
    }
  }

  // Things from the grid: rectangles (merged) or single cells, in reading order.
  interface Placed {
    ch: string;
    entry: Entry;
    area: { col: number; row: number; cols: number; rows: number };
  }
  const placed: Placed[] = [];
  for (const [ch, mask] of thingCells) {
    const entry = entries.get(ch)!;
    if (entry.merge) {
      for (const area of rectanglesOf(mask, rows, cols)) placed.push({ ch, entry, area });
    } else {
      for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) if (mask[r]![c]) placed.push({ ch, entry, area: { col: c, row: r, cols: 1, rows: 1 } });
    }
  }
  placed.sort((a, b) => a.area.row - b.area.row || a.area.col - b.area.col);

  const things: Thing[] = [];
  const counts = new Map<string, number>();
  const make = (id: string, type: string, area: { col: number; row: number; cols: number; rows: number }, props: Props): Thing => ({
    id,
    type,
    col: area.col,
    row: area.row,
    cols: area.cols,
    rows: area.rows,
    x: (area.col + area.cols / 2) * tile,
    y: (area.row + area.rows / 2) * tile,
    w: area.cols * tile,
    h: area.rows * tile,
    props: { ...props },
  });
  const idUses = new Map<string, number>();
  for (const p of placed) {
    const type = p.entry.thing!;
    let id = p.entry.id;
    if (id !== undefined) {
      idUses.set(p.ch, (idUses.get(p.ch) ?? 0) + 1);
      if (idUses.get(p.ch) === 2) issues.push(`'${p.ch}' gives the id '${id}' but appears in more than one place`);
    } else {
      const n = (counts.get(type) ?? 0) + 1;
      counts.set(type, n);
      id = `${type}${n}`;
    }
    things.push(make(id, type, p.area, p.entry.props));
  }
  for (const t of source.things ?? []) {
    const [col, row] = t.at;
    const [w, h] = t.size ?? [1, 1];
    if (!(w >= 1 && h >= 1) || col < 0 || row < 0 || col + w > cols || row + h > rows) {
      issues.push(`thing '${t.id}' is outside the grid`);
    }
    things.push(make(t.id, t.type, { col, row, cols: w, rows: h }, t.props ?? {}));
  }

  const ids = new Set<string>();
  for (const t of things) {
    if (ids.has(t.id)) issues.push(`two things have the id '${t.id}'`);
    ids.add(t.id);
    checkProps(t, issues);
    if (t.type === 'spawn' || t.type === 'exit') {
      for (let r = t.row; r < t.row + t.rows; r += 1) {
        for (let c = t.col; c < t.col + t.cols; c += 1) {
          if (r < 0 || c < 0 || r >= rows || c >= cols) continue;
          const kind = tiles.types[cells[r * cols + c]!]?.kind;
          if (kind === 'solid' || kind === 'hazard') issues.push(`${t.type} '${t.id}' is inside a ${kind} tile`);
        }
      }
    }
  }
  const links: LevelLink[] = [];
  for (const [from, to] of source.links ?? []) {
    if (!ids.has(from)) issues.push(`a link starts at '${from}', which is not a thing`);
    if (!ids.has(to)) issues.push(`a link ends at '${to}', which is not a thing`);
    links.push({ from, to });
  }

  const level: Level = {
    name: source.name ?? 'untitled',
    cols,
    rows,
    tile,
    width: cols * tile,
    height: rows * tile,
    tiles,
    cells,
    things,
    links,
    props: { ...(source.props ?? {}) },
    edges: { ...DEFAULT_EDGES, ...(source.edges ?? {}) },
  };
  return { level, issues };
}

/** A thing's area, top-left based: for bodiesIn (who is on a plate, at the exit, in a gate's way). */
export function thingRect(thing: Thing): { x: number; y: number; w: number; h: number } {
  return { x: thing.x - thing.w / 2, y: thing.y - thing.h / 2, w: thing.w, h: thing.h };
}

/** Things of one type, in reading order. */
export function thingsOf(level: Level, type: string): Thing[] {
  return level.things.filter((t) => t.type === type);
}

export function thingById(level: Level, id: string): Thing | undefined {
  return level.things.find((t) => t.id === id);
}

/** Ids a thing links to (a switch: its gates). */
export function linksFrom(level: Level, id: string): string[] {
  return level.links.filter((l) => l.from === id).map((l) => l.to);
}

/** Ids that link to a thing (a gate: its switches). */
export function linksTo(level: Level, id: string): string[] {
  return level.links.filter((l) => l.to === id).map((l) => l.from);
}

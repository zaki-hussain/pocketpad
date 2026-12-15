// Water Fight's gardens: a lawn of tiles with hedges, stone fountains and the
// spots where players start, generated fresh each round from a seed.
//
// Hedge pieces go into the top-left quarter and are mirrored into the other
// three, so every corner is the same. A piece stays only if every open tile can
// still be reached from every other, so nobody is ever boxed in. The lawn round
// each fountain and each start spot is kept clear.
//
// Everything here is in garden units: a tile is always TILE across, and the
// garden's top-left corner is (0, 0). The host scales the whole garden to fill
// the screen, so a small garden for a duel is simply drawn closer.

import type { Random, Vec2 } from '../../sdk/helpers.ts';

export const TILE = 64;
/** The stone bowl in the middle of a fountain: solid, and it blocks drops. */
export const BASIN_R = 48;
/** The wet paving round a basin, from its centre: stand on it to refill. */
export const PAVING_R = 1.6 * TILE;
/** Lawn kept clear round the paving, so players can walk all the way round. */
export const WALK_ROOM = 56;

export const OPEN = 0;
export const HEDGE = 1;

export interface GardenSize {
  cols: number;
  rows: number;
}

/** The garden grows with the number of players. Rows are odd, so there is a middle row. */
export function sizeFor(players: number): GardenSize {
  if (players <= 4) return { cols: 18, rows: 9 };
  if (players <= 8) return { cols: 22, rows: 11 };
  return { cols: 26, rows: 13 };
}

export function fountainCount(players: number): number {
  if (players <= 6) return 2;
  if (players <= 9) return 3;
  return 4;
}

export interface Garden {
  cols: number;
  rows: number;
  /** Width and height in garden units. */
  w: number;
  h: number;
  /** Row by row, `cols * rows` cells: OPEN or HEDGE. */
  cells: Uint8Array;
  /** Fountain centres. */
  fountains: Vec2[];
  /** Where players start, one each (one more for an odd count), in mirrored pairs: opposite corners first. */
  spawns: Vec2[];
}

/** Where the fountains stand, mirrored both ways. */
export function fountainSpots(size: GardenSize, count: number): Vec2[] {
  const w = size.cols * TILE;
  const h = size.rows * TILE;
  if (count <= 2) {
    return [
      { x: w * 0.25, y: h / 2 },
      { x: w * 0.75, y: h / 2 },
    ];
  }
  if (count === 3) {
    return [
      { x: w * 0.25, y: h / 2 },
      { x: w / 2, y: h / 2 },
      { x: w * 0.75, y: h / 2 },
    ];
  }
  const top = (Math.round((size.rows - 1) / 4) + 0.5) * TILE;
  return [
    { x: w * 0.25, y: top },
    { x: w * 0.75, y: top },
    { x: w * 0.25, y: h - top },
    { x: w * 0.75, y: h - top },
  ];
}

const spawnCache = new Map<string, Vec2[]>();

/**
 * Start spots for this many players, as far apart as the lawn allows: opposite
 * corners first, then each further pair (mirrored through the middle, so every
 * seat is as good as its twin) on the half-tile spot furthest from the rest,
 * nudged until no pair can move further out. Off the paving, 1.5 tiles in from
 * the edge. The same for every garden of a size, so it is worked out once.
 */
export function spawnSpots(size: GardenSize, players: number, fountains: readonly Vec2[]): Vec2[] {
  const key = `${size.cols}x${size.rows}:${players}:${fountains.length}`;
  const known = spawnCache.get(key);
  if (known) return known.map((p) => ({ ...p }));
  const w = size.cols * TILE;
  const h = size.rows * TILE;
  const inset = TILE * 1.5;
  const step = TILE / 2;
  const spots: Vec2[] = [];
  for (let x = inset; x <= w - inset + 1e-6; x += step) {
    for (let y = inset; y <= h - inset + 1e-6; y += step) {
      if (fountains.some((f) => Math.hypot(f.x - x, f.y - y) < PAVING_R + TILE * 0.75)) continue;
      spots.push({ x, y });
    }
  }
  const twin = (p: Vec2): Vec2 => ({ x: w - p.x, y: h - p.y });
  const gap = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
  /** How close a pair at `p` would come to itself and to the other pairs. */
  const room = (p: Vec2, others: Vec2[]): number => {
    let least = gap(p, twin(p));
    for (const o of others) least = Math.min(least, gap(p, o), gap(p, twin(o)));
    return least;
  };
  /** The spot with the most room from `others`; `now` (where a pair stands) unless another has more. */
  const furthest = (others: Vec2[], now: Vec2 | null): Vec2 => {
    let best = now ?? spots[0]!;
    let most = now ? room(now, others) : -1;
    for (const p of spots) {
      const r = room(p, others);
      if (r > most + 1e-6) {
        most = r;
        best = p;
      }
    }
    return best;
  };
  const pairs: Vec2[] = [{ x: inset, y: inset }];
  while (pairs.length < Math.ceil(players / 2)) pairs.push(furthest(pairs, null));
  for (let pass = 0; pass < 20; pass++) {
    let moved = false;
    for (let k = 1; k < pairs.length; k++) {
      const next = furthest(
        pairs.filter((_, j) => j !== k),
        pairs[k]!,
      );
      if (next !== pairs[k]) moved = true;
      pairs[k] = next;
    }
    if (!moved) break;
  }
  const out = pairs.flatMap((p) => [p, twin(p)]);
  spawnCache.set(key, out);
  return out.map((p) => ({ ...p }));
}

/** Shapes of hedge, as tile offsets: short runs, corners and a square bush. */
const SHAPES: readonly (readonly [number, number][])[] = [
  [[0, 0], [1, 0]],
  [[0, 0], [0, 1]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [0, 1]],
  [[0, 0], [1, 0], [1, 1]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [2, 0], [3, 0]],
];

export const index = (cols: number, c: number, r: number): number => r * cols + c;

/** What a tile is. Outside the garden counts as hedge. */
export function cellAt(garden: Pick<Garden, 'cols' | 'rows' | 'cells'>, c: number, r: number): number {
  return c >= 0 && c < garden.cols && r >= 0 && r < garden.rows ? garden.cells[r * garden.cols + c]! : HEDGE;
}

/** The tile under a garden point, which may be outside the garden. */
export function tileOf(x: number, y: number): { c: number; r: number } {
  return { c: Math.floor(x / TILE), r: Math.floor(y / TILE) };
}

const centreOf = (c: number, r: number): Vec2 => ({ x: (c + 0.5) * TILE, y: (r + 0.5) * TILE });

/** Tiles a player cannot stand on the middle of: hedges, and the tiles a basin covers. */
function blocked(garden: Garden, c: number, r: number): boolean {
  if (cellAt(garden, c, r) !== OPEN) return true;
  const p = centreOf(c, r);
  return garden.fountains.some((f) => Math.hypot(f.x - p.x, f.y - p.y) < BASIN_R);
}

/** True when every open tile can be reached from every other, walking tile to tile. */
export function isConnected(garden: Garden): boolean {
  const { cols, rows } = garden;
  let start = -1;
  let open = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (blocked(garden, c, r)) continue;
      open += 1;
      if (start < 0) start = index(cols, c, r);
    }
  }
  if (start < 0) return false;
  const seen = new Uint8Array(cols * rows);
  seen[start] = 1;
  const queue = [start];
  let reached = 0;
  while (queue.length > 0) {
    const i = queue.pop()!;
    reached += 1;
    const c = i % cols;
    const r = (i - c) / cols;
    for (const [nc, nr] of [
      [c + 1, r],
      [c - 1, r],
      [c, r + 1],
      [c, r - 1],
    ] as const) {
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const n = index(cols, nc, nr);
      if (seen[n] || blocked(garden, nc, nr)) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  return reached === open;
}

function mirrorsOf(size: GardenSize, c: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [mc, mr] of [
    [c, r],
    [size.cols - 1 - c, r],
    [c, size.rows - 1 - r],
    [size.cols - 1 - c, size.rows - 1 - r],
  ] as const) {
    if (!out.some(([oc, or]) => oc === mc && or === mr)) out.push([mc, mr]);
  }
  return out;
}

/** A fresh garden for this many players. The same random sequence gives the same garden. */
export function makeGarden(random: Random, players: number): Garden {
  const size = sizeFor(players);
  const { cols, rows } = size;
  const garden: Garden = {
    cols,
    rows,
    w: cols * TILE,
    h: rows * TILE,
    cells: new Uint8Array(cols * rows),
    fountains: fountainSpots(size, fountainCount(players)),
    spawns: [],
  };
  garden.spawns = spawnSpots(size, players, garden.fountains);

  // Lawn kept clear: round every fountain (the paving, and room to walk round it) and every start spot.
  const keep = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = centreOf(c, r);
      const nearFountain = garden.fountains.some((f) => {
        const nx = Math.max(c * TILE, Math.min(f.x, (c + 1) * TILE));
        const ny = Math.max(r * TILE, Math.min(f.y, (r + 1) * TILE));
        return Math.hypot(f.x - nx, f.y - ny) < PAVING_R + WALK_ROOM;
      });
      const nearSpawn = garden.spawns.some((s) => Math.abs(s.x - p.x) < TILE * 1.2 && Math.abs(s.y - p.y) < TILE * 1.2);
      if (nearFountain || nearSpawn) keep[index(cols, c, r)] = 1;
    }
  }

  const place = (tiles: readonly [number, number][]): boolean => {
    const all = tiles.flatMap(([c, r]) => mirrorsOf(size, c, r));
    if (all.some(([c, r]) => c < 0 || r < 0 || c >= cols || r >= rows || garden.cells[index(cols, c, r)] !== OPEN || keep[index(cols, c, r)])) return false;
    for (const [c, r] of all) garden.cells[index(cols, c, r)] = HEDGE;
    if (isConnected(garden)) return true;
    for (const [c, r] of all) garden.cells[index(cols, c, r)] = OPEN;
    return false;
  };

  // The quarter includes the middle row, which mirrors onto itself.
  const qc = cols / 2;
  const qr = (rows + 1) / 2;
  const pieces = players <= 4 ? random.int(3, 4) : players <= 8 ? random.int(4, 5) : random.int(5, 6);
  let placed = 0;
  for (let tries = 0; tries < 120 && placed < pieces; tries++) {
    const shape = random.pick(SHAPES);
    const w = Math.max(...shape.map(([dx]) => dx)) + 1;
    const h = Math.max(...shape.map(([, dy]) => dy)) + 1;
    const c = random.int(0, qc - w);
    const r = random.int(0, qr - h);
    if (place(shape.map(([dx, dy]) => [c + dx, r + dy] as [number, number]))) placed += 1;
  }
  return garden;
}

// Twist Maze's rules, with no platform in them: the maze, its turning plates,
// the switches, the walkers and the gate. The host feeds it sticks, presses and
// the game clock; tests step it directly.
//
// Units: positions are in tiles (tile (c, r) covers c..c+1, r..r+1), speeds in
// tiles per second, times in game-clock ms.
//
// A plate is a 3×3 piece of the maze that turns a quarter at a time about its
// middle tile. Its corners are always wall and its middle always floor; each of
// its four arms is open or walled. A turn seals the plate first: from then until
// it has finished nobody steps on or off, anyone across the rim is nudged fully
// on or off by where their middle is, and the riders turn with the walls. So a
// turn can never leave anyone inside a wall.

import type { Level, LevelSize, TeamSize } from './levels.ts';

export const FLOOR = 0;
export const WALL = 1;
export const GATE = 2;

/** Walking speed, tiles per second. */
export const WALK = 3.4;
/** Half the width of a walker's square footprint, in tiles. */
export const RADIUS = 0.3;
/** How far a walker blocked by a wall corner is slid sideways into an opening, in tiles. */
export const CORNER_HELP = 0.35;
/** From the press until the plate starts to move: it is sealed and shakes. */
export const WIND_MS = 400;
export const TURN_MS = 600;
/** After a turn, before the same plate can turn again. */
export const REST_MS = 200;

const EPS = 1e-6;

/** Letters that mark a plate's middle in a map. `E` is the gate. */
const PLATE_LETTERS = 'ABCDFGH';

/** Arm directions, clockwise from north. */
export const DIRS: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export interface PlateDef {
  /** The letter in the map. */
  id: string;
  /** The middle tile. */
  c: number;
  r: number;
  /** Which arms are open at the start: north, east, south, west. */
  arms: readonly [boolean, boolean, boolean, boolean];
  /** 1 turns clockwise, -1 anticlockwise. */
  dir: 1 | -1;
  /** The seat (0-based, within the team) that owns it. */
  owner: number;
}

export interface SwitchDef {
  /** Index into the layout's plates. */
  plate: number;
  /** The tile at the start. A switch on a plate rides round with it. */
  c: number;
  r: number;
}

export interface Layout {
  cols: number;
  rows: number;
  /** FLOOR, WALL or GATE for every tile, row by row. A plate's tiles are FLOOR here. */
  cells: Uint8Array;
  plates: PlateDef[];
  switches: SwitchDef[];
  /** Start tiles, by seat. */
  starts: { c: number; r: number }[];
}

/**
 * Reads a map: `#` wall, `.` floor, `E` gate, a capital (A–D, F–H) a plate's
 * middle, the same letter in lower case a switch for that plate, `1`–`4` a seat's
 * start. A plate's arms are read from the tiles round its letter.
 */
export function parseLayout(size: LevelSize): Layout {
  const rows = size.map.length;
  const cols = size.map[0]!.length;
  const cells = new Uint8Array(cols * rows);
  const centres = new Map<string, { c: number; r: number }>();
  const pads: { id: string; c: number; r: number }[] = [];
  const starts: { c: number; r: number }[] = [];
  for (let r = 0; r < rows; r++) {
    const line = size.map[r]!;
    if (line.length !== cols) throw new Error(`map row ${r} is ${line.length} wide, not ${cols}`);
    for (let c = 0; c < cols; c++) {
      const ch = line[c]!;
      cells[r * cols + c] = ch === '#' ? WALL : ch === 'E' ? GATE : FLOOR;
      if (PLATE_LETTERS.includes(ch)) centres.set(ch, { c, r });
      else if (PLATE_LETTERS.toLowerCase().includes(ch)) pads.push({ id: ch.toUpperCase(), c, r });
      else if (ch >= '1' && ch <= '4') starts[Number(ch) - 1] = { c, r };
      else if (!'#.E'.includes(ch)) throw new Error(`unknown map character "${ch}"`);
    }
  }
  const ids = [...centres.keys()].sort();
  const plates: PlateDef[] = ids.map((id) => {
    const { c, r } = centres.get(id)!;
    const spec = size.plates[id];
    if (!spec) throw new Error(`plate ${id} has no owner`);
    for (const [dc, dr] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      if (cells[(r + dr) * cols + c + dc] !== WALL) throw new Error(`plate ${id} needs wall corners`);
    }
    const open = DIRS.map(([dc, dr]) => cells[(r + dr) * cols + c + dc] !== WALL) as unknown as [boolean, boolean, boolean, boolean];
    return { id, c, r, arms: open, dir: spec.dir ?? 1, owner: spec.owner - 1 };
  });
  // The plates' tiles are drawn and solved from the plates themselves.
  for (const p of plates) for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) cells[(p.r + dr) * cols + p.c + dc] = FLOOR;
  const switches = pads.map((pad) => {
    const plate = ids.indexOf(pad.id);
    if (plate < 0) throw new Error(`switch ${pad.id.toLowerCase()} has no plate`);
    return { plate, c: pad.c, r: pad.r };
  });
  if (starts.some((s) => !s)) throw new Error('a start is missing');
  return { cols, rows, cells, plates, switches, starts };
}

/** The layout a team of this size plays. */
export function layoutFor(level: Level, size: TeamSize): Layout {
  return parseLayout(level.sizes[size]);
}

// ---------------------------------------------------------------------------
// Geometry of a plate
// ---------------------------------------------------------------------------

/** Turns an offset from a plate's middle a number of quarters clockwise (negative: anticlockwise). */
export function turnOffset(dc: number, dr: number, quarters: number): [number, number] {
  let x = dc;
  let y = dr;
  const q = ((quarters % 4) + 4) % 4;
  for (let i = 0; i < q; i++) {
    const nx = -y;
    y = x;
    x = nx;
  }
  return [x, y];
}

/** Whether a plate tile, as an offset from the middle, is wall with the plate turned `rot` quarters clockwise. */
export function plateTileSolid(def: PlateDef, rot: number, dc: number, dr: number): boolean {
  if (dc !== 0 && dr !== 0) return true;
  if (dc === 0 && dr === 0) return false;
  const k = dr === -1 ? 0 : dc === 1 ? 1 : dr === 1 ? 2 : 3;
  return !def.arms[(((k - rot) % 4) + 4) % 4];
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

export type PlateState = 'idle' | 'wind' | 'turn';

export interface Plate {
  readonly def: PlateDef;
  readonly index: number;
  /** Quarters turned clockwise from the start, 0–3. */
  rot: number;
  state: PlateState;
  /** When the current wind-up or turn started and ends. */
  since: number;
  until: number;
  /** Ready to turn again from here. */
  readyAt: number;
  /** Who pressed for the current turn. */
  by: Walker | null;
  riders: Walker[];
  /** Each rider's offset from the middle when the turn began. */
  offsets: [number, number][];
}

export interface Walker {
  readonly seat: number;
  x: number;
  y: number;
  /** The plate this walker is sealed on, or -1. */
  riding: number;
  /** Kicked: no longer in the maze. */
  gone: boolean;
  /** Phone gone for now: still in the maze, idle, and their switches are open to the team. */
  away: boolean;
  /** Times carried round on a plate. */
  rides: number;
  /** Turns started at a switch. */
  turns: number;
  /** Last stick direction, for drawing. */
  faceX: number;
}

export interface MazeEvents {
  /** A press started a turn. */
  wind?(plate: Plate, by: Walker): void;
  /** A plate began to move. */
  turn?(plate: Plate): void;
  /** A plate has finished its turn and locked. */
  locked?(plate: Plate, riders: Walker[]): void;
}

export class Maze {
  readonly cols: number;
  readonly rows: number;
  readonly cells: Uint8Array;
  readonly plates: Plate[];
  readonly switches: readonly SwitchDef[];
  readonly walkers: Walker[];
  readonly layout: Layout;
  /** The plate each tile belongs to, or -1. */
  private readonly plateOf: Int8Array;
  private readonly events: MazeEvents;

  constructor(layout: Layout, events: MazeEvents = {}) {
    this.layout = layout;
    this.events = events;
    this.cols = layout.cols;
    this.rows = layout.rows;
    this.cells = layout.cells;
    this.switches = layout.switches;
    this.plateOf = new Int8Array(this.cols * this.rows).fill(-1);
    this.plates = layout.plates.map((def, index) => {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) this.plateOf[(def.r + dr) * this.cols + def.c + dc] = index;
      return { def, index, rot: 0, state: 'idle' as PlateState, since: 0, until: 0, readyAt: 0, by: null, riders: [], offsets: [] };
    });
    this.walkers = layout.starts.map((s, seat) => ({ seat, x: s.c + 0.5, y: s.r + 0.5, riding: -1, gone: false, away: false, rides: 0, turns: 0, faceX: 1 }));
  }

  /** Back to the start: walkers on their starts, plates as they began. Counts are kept. */
  reset(): void {
    for (const p of this.plates) {
      p.rot = 0;
      p.state = 'idle';
      p.by = null;
      p.riders = [];
      p.offsets = [];
      p.readyAt = 0;
    }
    for (const w of this.walkers) {
      const s = this.layout.starts[w.seat]!;
      w.x = s.c + 0.5;
      w.y = s.r + 0.5;
      w.riding = -1;
    }
  }

  plateAt(c: number, r: number): number {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return this.plateOf[r * this.cols + c]!;
  }

  /** Wall or floor as things stand, with every plate at rest where it is. */
  solidAt(c: number, r: number): boolean {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return true;
    const p = this.plateOf[r * this.cols + c]!;
    if (p >= 0) {
      const plate = this.plates[p]!;
      return plateTileSolid(plate.def, plate.rot, c - plate.def.c, r - plate.def.r);
    }
    return this.cells[r * this.cols + c] === WALL;
  }

  /** Wall for this walker: a sealed plate is solid to everyone not on it, and its riders cannot leave. */
  solidFor(w: Walker, c: number, r: number): boolean {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return true;
    const p = this.plateOf[r * this.cols + c]!;
    if (w.riding >= 0 && p !== w.riding) return true;
    if (p >= 0 && p !== w.riding && this.plates[p]!.state !== 'idle') return true;
    return this.solidAt(c, r);
  }

  isGate(c: number, r: number): boolean {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return false;
    return this.cells[r * this.cols + c] === GATE;
  }

  inGate(w: Walker): boolean {
    return !w.gone && this.isGate(Math.floor(w.x), Math.floor(w.y));
  }

  /** Where a switch is now: one on a plate has turned with it. */
  switchTile(sw: SwitchDef): { c: number; r: number } {
    const plate = this.plates.find((p) => this.plateOf[sw.r * this.cols + sw.c] === p.index);
    if (!plate) return { c: sw.c, r: sw.r };
    const [dc, dr] = turnOffset(sw.c - plate.def.c, sw.r - plate.def.r, plate.rot);
    return { c: plate.def.c + dc, r: plate.def.r + dr };
  }

  /** Whether this switch rides on a plate, and which. */
  switchHost(sw: SwitchDef): number {
    return this.plateOf[sw.r * this.cols + sw.c]!;
  }

  /** The seat is missing or its phone is away, so its plates are open to the team. */
  ownerAbsent(seat: number): boolean {
    const w = this.walkers[seat];
    return !w || w.gone || w.away;
  }

  /** Whether this walker may use this switch: their own, or one whose owner is absent. */
  mayUse(w: Walker, sw: SwitchDef): boolean {
    if (w.gone) return false;
    const owner = this.plates[sw.plate]!.def.owner;
    return owner === w.seat || this.ownerAbsent(owner);
  }

  /** The switch this walker stands on and may use, if any. */
  usableSwitch(w: Walker): SwitchDef | null {
    if (w.gone || w.riding >= 0) return null;
    const c = Math.floor(w.x);
    const r = Math.floor(w.y);
    for (const sw of this.switches) {
      const at = this.switchTile(sw);
      if (at.c === c && at.r === r && this.mayUse(w, sw)) return sw;
    }
    return null;
  }

  /**
   * Whether this walker stands on a switch it may use, or is about to: one on
   * the next tile, with nothing in between, its edge within `reach` tiles.
   */
  nearSwitch(w: Walker, reach: number): boolean {
    if (this.usableSwitch(w)) return true;
    if (w.gone || w.riding >= 0) return false;
    const c = Math.floor(w.x);
    const r = Math.floor(w.y);
    for (const sw of this.switches) {
      if (!this.mayUse(w, sw)) continue;
      const at = this.switchTile(sw);
      if (Math.abs(at.c - c) + Math.abs(at.r - r) !== 1 || this.solidFor(w, at.c, at.r)) continue;
      const dx = Math.max(at.c - w.x, 0, w.x - (at.c + 1));
      const dy = Math.max(at.r - w.y, 0, w.y - (at.r + 1));
      if (Math.hypot(dx, dy) <= reach) return true;
    }
    return false;
  }

  /** Turn: starts the plate of the switch this walker stands on. Returns the plate, or null if nothing happened. */
  press(w: Walker, now: number): Plate | null {
    const sw = this.usableSwitch(w);
    if (!sw) return null;
    const plate = this.plates[sw.plate]!;
    if (plate.state !== 'idle' || now < plate.readyAt) return null;
    this.seal(plate);
    plate.state = 'wind';
    plate.since = now;
    plate.until = now + WIND_MS;
    plate.by = w;
    w.turns += 1;
    this.events.wind?.(plate, w);
    return plate;
  }

  /** Riders are everyone whose middle is on the plate; everyone across the rim is nudged fully on or off. */
  private seal(plate: Plate): void {
    const x0 = plate.def.c - 1;
    const y0 = plate.def.r - 1;
    const x1 = x0 + 3;
    const y1 = y0 + 3;
    plate.riders = [];
    for (const w of this.walkers) {
      if (w.gone || w.riding >= 0) continue;
      const inside = w.x >= x0 && w.x < x1 && w.y >= y0 && w.y < y1;
      if (inside) {
        w.x = Math.min(Math.max(w.x, x0 + RADIUS), x1 - RADIUS);
        w.y = Math.min(Math.max(w.y, y0 + RADIUS), y1 - RADIUS);
        w.riding = plate.index;
        plate.riders.push(w);
        continue;
      }
      const overlaps = w.x + RADIUS > x0 && w.x - RADIUS < x1 && w.y + RADIUS > y0 && w.y - RADIUS < y1;
      if (!overlaps) continue;
      if (w.x < x0) w.x = x0 - RADIUS;
      else if (w.x >= x1) w.x = x1 + RADIUS;
      else if (w.y < y0) w.y = y0 - RADIUS;
      else w.y = y1 + RADIUS;
    }
  }

  /** How far round a plate is right now, in radians, clockwise. */
  angle(plate: Plate, now: number): number {
    const base = (plate.rot * Math.PI) / 2;
    if (plate.state !== 'turn') return base;
    const t = Math.min(1, Math.max(0, (now - plate.since) / TURN_MS));
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    return base + plate.def.dir * eased * (Math.PI / 2);
  }

  /** Moves the plates on: wind-ups become turns, turns lock. Call once per step, before moving walkers. */
  step(now: number): void {
    for (const plate of this.plates) {
      if (plate.state === 'wind' && now >= plate.until) {
        plate.state = 'turn';
        plate.since = now;
        plate.until = now + TURN_MS;
        const cx = plate.def.c + 0.5;
        const cy = plate.def.r + 0.5;
        plate.offsets = plate.riders.map((w) => [w.x - cx, w.y - cy]);
        this.events.turn?.(plate);
      }
      if (plate.state === 'turn') {
        const cx = plate.def.c + 0.5;
        const cy = plate.def.r + 0.5;
        if (now >= plate.until) {
          plate.rot = (((plate.rot + plate.def.dir) % 4) + 4) % 4;
          plate.riders.forEach((w, i) => {
            const [ox, oy] = plate.offsets[i]!;
            const [nx, ny] = turnOffset(ox, oy, plate.def.dir);
            w.x = cx + nx;
            w.y = cy + ny;
            w.riding = -1;
            w.rides += 1;
          });
          const riders = plate.riders;
          plate.state = 'idle';
          plate.riders = [];
          plate.offsets = [];
          plate.by = null;
          plate.readyAt = now + REST_MS;
          this.events.locked?.(plate, riders);
        } else {
          const a = this.angle(plate, now) - (plate.rot * Math.PI) / 2;
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          plate.riders.forEach((w, i) => {
            const [ox, oy] = plate.offsets[i]!;
            w.x = cx + ox * cos - oy * sin;
            w.y = cy + ox * sin + oy * cos;
          });
        }
      }
    }
  }

  /** Walks one step with a stick reading (each -1..1). Riders of a turning plate stand still. */
  move(w: Walker, sx: number, sy: number, dt: number): void {
    if (w.gone) return;
    if (w.riding >= 0 && this.plates[w.riding]!.state === 'turn') return;
    const len = Math.hypot(sx, sy);
    if (len < 1e-3) return;
    const k = len > 1 ? 1 / len : 1;
    const dx = sx * k * WALK * dt;
    const dy = sy * k * WALK * dt;
    if (Math.abs(sx) > 0.2) w.faceX = Math.sign(sx);
    const xMain = Math.abs(dx) >= Math.abs(dy);
    if (xMain) {
      if (!this.slide(w, 'x', dx)) this.help(w, 'x', dx, dy);
      this.slide(w, 'y', dy);
    } else {
      if (!this.slide(w, 'y', dy)) this.help(w, 'y', dy, dx);
      this.slide(w, 'x', dx);
    }
  }

  /** Moves along one axis until a wall. Returns false if a wall stopped it. */
  private slide(w: Walker, axis: 'x' | 'y', d: number): boolean {
    if (d === 0) return true;
    const along = axis === 'x' ? w.x : w.y;
    const across = axis === 'x' ? w.y : w.x;
    const lo = Math.floor(across - RADIUS + EPS);
    const hi = Math.floor(across + RADIUS - EPS);
    const next = along + d;
    const edge = d > 0 ? Math.floor(next + RADIUS - EPS) : Math.floor(next - RADIUS + EPS);
    let blocked = false;
    for (let k = lo; k <= hi; k++) {
      const solid = axis === 'x' ? this.solidFor(w, edge, k) : this.solidFor(w, k, edge);
      if (solid) blocked = true;
    }
    let value = next;
    if (blocked) value = d > 0 ? Math.max(along, edge - RADIUS) : Math.min(along, edge + 1 + RADIUS);
    if (axis === 'x') w.x = value;
    else w.y = value;
    return !blocked;
  }

  /**
   * Blocked head-on by a corner while straddling two lanes: slide sideways into
   * the lane that is open ahead, if the walker is close enough to it.
   */
  private help(w: Walker, axis: 'x' | 'y', d: number, side: number): void {
    const along = axis === 'x' ? w.x : w.y;
    const across = axis === 'x' ? w.y : w.x;
    const ahead = d > 0 ? Math.floor(along + RADIUS + 0.5) : Math.floor(along - RADIUS - 0.5);
    const solid = (lane: number): boolean => (axis === 'x' ? this.solidFor(w, ahead, lane) : this.solidFor(w, lane, ahead));
    const here = Math.floor(across);
    let best: number | null = null;
    for (const lane of [here - 1, here, here + 1]) {
      if (solid(lane)) continue;
      const gap = lane + 0.5 - across;
      if (Math.abs(gap) > 0.5 - RADIUS + CORNER_HELP) continue;
      // Only lanes the stick does not point away from.
      if (Math.abs(side) > 0.05 && Math.sign(side) !== Math.sign(gap) && Math.abs(gap) > 0.02) continue;
      if (best === null || Math.abs(gap) < Math.abs(best)) best = gap;
    }
    if (best === null || Math.abs(best) < 1e-4) return;
    const step = Math.sign(best) * Math.min(Math.abs(best), Math.abs(d));
    this.slide(w, axis === 'x' ? 'y' : 'x', step);
  }
}

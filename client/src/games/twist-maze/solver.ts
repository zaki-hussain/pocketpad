// A solver for Twist Maze levels, and a scripted player that plays a solution
// through the real rules. Used by the tests (every level escapable for teams of
// 2, 3 and 4, and never by one player's turns alone) and when designing levels.
// The game itself never imports this file.
//
// The solver thinks in rooms: with the plates where they are, every walker can
// reach any tile of the room (connected floor) it is in, and walkers pass
// through each other. A state is the plates' turns plus each walker's room. A
// move is one owner, standing on one of their switches, turning that plate a
// quarter, while every other walker stands wherever it likes in its room: on
// the plate (and rides) or off it.

import { GATE, Maze, WALL, plateTileSolid, turnOffset } from './maze.ts';
import type { Layout, Walker } from './maze.ts';

export interface SolveStep {
  /** The plate that turns. */
  plate: number;
  /** The seat that presses. */
  by: number;
  /** Each seat's room after the turn (the room's first tile, row by row). */
  after: number[];
}

export interface Solution {
  steps: SolveStep[];
  /** States looked at. */
  explored: number;
}

export interface SolveOptions {
  /** A seat that never presses. */
  banned?: number;
  /** Give up after this many states. Default 400 000. */
  maxStates?: number;
}

/** The tools the solver and the scripted player share for one layout. */
export function mazeGraph(layout: Layout) {
  const { cols, rows, cells, plates } = layout;
  const n = cols * rows;
  const plateOf = new Int8Array(n).fill(-1);
  plates.forEach((p, i) => {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) plateOf[(p.r + dr) * cols + p.c + dc] = i;
  });
  const solid = (rots: readonly number[], i: number): boolean => {
    const p = plateOf[i]!;
    if (p >= 0) {
      const def = plates[p]!;
      return plateTileSolid(def, rots[p]!, (i % cols) - def.c, Math.floor(i / cols) - def.r);
    }
    return cells[i] === WALL;
  };
  const cache = new Map<string, Int32Array>();
  /** Each tile's room: the index of the room's first tile, or -1 for wall. */
  const rooms = (rots: readonly number[]): Int32Array => {
    const key = rots.join('');
    const hit = cache.get(key);
    if (hit) return hit;
    const label = new Int32Array(n).fill(-1);
    const stack: number[] = [];
    for (let i = 0; i < n; i++) {
      if (label[i] !== -1 || solid(rots, i)) continue;
      label[i] = i;
      stack.push(i);
      while (stack.length > 0) {
        const j = stack.pop()!;
        const c = j % cols;
        const r = Math.floor(j / cols);
        for (const [dc, dr] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nc = c + dc;
          const nr = r + dr;
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
          const k = nr * cols + nc;
          if (label[k] !== -1 || solid(rots, k)) continue;
          label[k] = i;
          stack.push(k);
        }
      }
    }
    cache.set(key, label);
    return label;
  };
  /** Where tile `i` of plate `p` goes when the plate turns `quarters`. Tiles off the plate stay. */
  const carry = (p: number, i: number, quarters: number): number => {
    if (plateOf[i] !== p) return i;
    const def = plates[p]!;
    const [dc, dr] = turnOffset((i % cols) - def.c, Math.floor(i / cols) - def.r, quarters);
    return (def.r + dr) * cols + def.c + dc;
  };
  /** Where a switch is with the plates at `rots`. */
  const switchAt = (s: number, rots: readonly number[]): number => {
    const sw = layout.switches[s]!;
    const i = sw.r * cols + sw.c;
    const host = plateOf[i]!;
    return host >= 0 ? carry(host, i, rots[host]!) : i;
  };
  const gateRooms = (label: Int32Array): Set<number> => {
    const set = new Set<number>();
    for (let i = 0; i < n; i++) if (cells[i] === GATE && label[i]! >= 0) set.add(label[i]!);
    return set;
  };
  return { n, cols, rows, plateOf, solid, rooms, carry, switchAt, gateRooms };
}

/** The shortest list of turns that gets every seat into the gate, or null if there is none. */
export function solve(layout: Layout, options: SolveOptions = {}): Solution | null {
  const graph = mazeGraph(layout);
  const { n, cols, rooms, carry, switchAt, gateRooms } = graph;
  const seats = layout.starts.length;
  const maxStates = options.maxStates ?? 400_000;
  const start = layout.plates.map(() => 0);
  const startRooms = rooms(start);
  const startAt = layout.starts.map((s) => startRooms[s.r * cols + s.c]!);

  interface Node {
    rots: number[];
    at: number[];
    prev: Node | null;
    step: SolveStep | null;
  }
  const keyOf = (rots: readonly number[], at: readonly number[]): string => `${rots.join('')}|${at.join(',')}`;
  const done = (node: Node): boolean => {
    const gates = gateRooms(rooms(node.rots));
    return node.at.every((room) => gates.has(room));
  };
  const first: Node = { rots: start, at: startAt, prev: null, step: null };
  const seen = new Set<string>([keyOf(start, startAt)]);
  const queue: Node[] = [first];
  const tilesOf = (label: Int32Array, room: number): number[] => {
    const list: number[] = [];
    for (let i = 0; i < n; i++) if (label[i] === room) list.push(i);
    return list;
  };

  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!;
    if (done(node)) {
      const steps: SolveStep[] = [];
      for (let k: Node | null = node; k && k.step; k = k.prev) steps.unshift(k.step);
      return { steps, explored: seen.size };
    }
    if (seen.size > maxStates) return null;
    const label = rooms(node.rots);
    layout.switches.forEach((sw, s) => {
      const p = sw.plate;
      const by = layout.plates[p]!.owner;
      if (by === options.banned || by >= seats) return;
      const pad = switchAt(s, node.rots);
      if (label[pad] !== node.at[by]) return;
      const dir = layout.plates[p]!.dir;
      const rots = node.rots.slice();
      rots[p] = (((rots[p]! + dir) % 4) + 4) % 4;
      const next = rooms(rots);
      // Every seat's choices: the rooms it can end up in.
      const choices: number[][] = node.at.map((room, seat) => {
        if (seat === by) return [next[carry(p, pad, dir)]!];
        const set = new Set<number>();
        for (const i of tilesOf(label, room)) set.add(next[carry(p, i, dir)]!);
        return [...set];
      });
      const pick = (seat: number, at: number[]): void => {
        if (seat === seats) {
          const key = keyOf(rots, at);
          if (seen.has(key)) return;
          seen.add(key);
          queue.push({ rots, at: at.slice(), prev: node, step: { plate: p, by, after: at.slice() } });
          return;
        }
        for (const room of choices[seat]!) {
          at[seat] = room;
          pick(seat + 1, at);
        }
      };
      pick(0, new Array<number>(seats).fill(0));
    });
  }
  return null;
}

// ---------------------------------------------------------------------------
// The scripted player
// ---------------------------------------------------------------------------

export interface ScriptResult {
  ok: boolean;
  /** Game time it took, ms. */
  ms: number;
  /** Why it failed. */
  why?: string;
  /** Times a walker was found overlapping a wall. */
  inWall: number;
}

/** Whether a walker's square overlaps a tile that is wall for it. */
export function overlapsWall(maze: Maze, w: Walker): boolean {
  const r = 0.3 - 1e-4;
  for (const [x, y] of [
    [w.x - r, w.y - r],
    [w.x + r, w.y - r],
    [w.x - r, w.y + r],
    [w.x + r, w.y + r],
  ] as const) {
    if (maze.solidFor(w, Math.floor(x), Math.floor(y))) return true;
  }
  return false;
}

/** What a scripted team wants this step: a stick per seat, and who presses Turn. */
export interface ScriptMove {
  sticks: [number, number][];
  press: number[];
  done: boolean;
  failed?: string;
}

/**
 * Plays a solution one step at a time, for any maze it can read: the bare rules
 * in a test, or the game's own maze while phones do the moving. Each step it
 * says where every stick points and who presses Turn.
 */
export class ScriptedTeam {
  private readonly maze: Maze;
  private readonly solution: Solution;
  private readonly graph: ReturnType<typeof mazeGraph>;
  private readonly tileOf: (w: Walker) => number;
  private step = 0;
  private phase: 'plan' | 'walk' | 'press' | 'started' | 'settle' | 'gate' | 'out' | 'done' = 'plan';
  private routes = new Map<Walker, number[]>();
  private waitUntil = 0;
  private plate = -1;
  failed: string | null = null;

  constructor(maze: Maze, solution: Solution) {
    this.maze = maze;
    this.solution = solution;
    this.graph = mazeGraph(maze.layout);
    const cols = maze.cols;
    this.tileOf = (w) => Math.floor(w.y) * cols + Math.floor(w.x);
  }

  /** Tiles to walk through to the nearest goal tile, or null. */
  private route(w: Walker, goal: (i: number) => boolean): number[] | null {
    const { cols } = this.maze;
    const from = this.tileOf(w);
    const prev = new Map<number, number>([[from, -1]]);
    const queue = [from];
    for (let h = 0; h < queue.length; h++) {
      const i = queue[h]!;
      if (goal(i)) {
        const path: number[] = [];
        for (let k = i; k !== -1; k = prev.get(k)!) path.unshift(k);
        return path;
      }
      const c = i % cols;
      const r = Math.floor(i / cols);
      for (const [dc, dr] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const k = (r + dr) * cols + c + dc;
        if (prev.has(k) || this.maze.solidFor(w, c + dc, r + dr)) continue;
        prev.set(k, i);
        queue.push(k);
      }
    }
    return null;
  }

  private walkers(): Walker[] {
    return this.maze.walkers.filter((w) => !w.gone);
  }

  private fail(why: string): ScriptMove {
    this.failed = why;
    this.phase = 'done';
    return { sticks: [], press: [], done: true, failed: why };
  }

  /** Sticks that walk everyone along their routes; null when all have arrived. */
  private walkSticks(): [number, number][] | null {
    const { cols } = this.maze;
    const sticks: [number, number][] = this.maze.walkers.map(() => [0, 0]);
    let moving = false;
    for (const [w, path] of this.routes) {
      const i = path[0] ?? this.tileOf(w);
      const tx = (i % cols) + 0.5;
      const ty = Math.floor(i / cols) + 0.5;
      let dx = tx - w.x;
      let dy = ty - w.y;
      let d = Math.hypot(dx, dy);
      if (d < 0.06) {
        if (path.length > 0) path.shift();
        if (path.length === 0) continue;
        const j = path[0]!;
        dx = (j % cols) + 0.5 - w.x;
        dy = Math.floor(j / cols) + 0.5 - w.y;
        d = Math.hypot(dx, dy);
      }
      moving = true;
      sticks[w.seat] = d < 1e-6 ? [0, 0] : [dx / d, dy / d];
    }
    return moving ? sticks : null;
  }

  next(now: number): ScriptMove {
    const idle: [number, number][] = this.maze.walkers.map(() => [0, 0]);
    const { layout } = this.maze;
    const graph = this.graph;
    switch (this.phase) {
      case 'done':
        return { sticks: idle, press: [], done: true, ...(this.failed ? { failed: this.failed } : {}) };
      case 'plan': {
        if (this.step >= this.solution.steps.length) {
          this.routes.clear();
          for (const w of this.walkers()) {
            const path = this.route(w, (i) => layout.cells[i] === GATE);
            if (!path) return this.fail(`seat ${w.seat + 1} cannot reach the gate`);
            this.routes.set(w, path.slice(1));
          }
          this.phase = 'gate';
          return this.next(now);
        }
        const step = this.solution.steps[this.step]!;
        const before = this.maze.plates.map((p) => p.rot);
        const label = graph.rooms(before);
        const p = step.plate;
        const dir = layout.plates[p]!.dir;
        const after = before.slice();
        after[p] = (((after[p]! + dir) % 4) + 4) % 4;
        const next = graph.rooms(after);
        this.routes.clear();
        for (const w of this.walkers()) {
          const want = step.after[w.seat]!;
          const room = label[this.tileOf(w)];
          let goal: (i: number) => boolean;
          if (w.seat === step.by) {
            const pads = layout.switches.map((sw, s) => ({ sw, s })).filter(({ sw }) => sw.plate === p);
            const ok = pads.map(({ s }) => graph.switchAt(s, before)).filter((i) => label[i] === room && next[graph.carry(p, i, dir)] === want);
            goal = (i) => ok.includes(i);
          } else {
            // On the plate it rides; off it, it stays.
            goal = (i) => label[i] === room && next[graph.carry(p, i, dir)] === want;
          }
          const path = this.route(w, goal);
          if (!path) return this.fail(`seat ${w.seat + 1} cannot get into place for plate ${layout.plates[p]!.id}`);
          this.routes.set(w, path.slice(1));
        }
        this.plate = p;
        this.phase = 'walk';
        return this.next(now);
      }
      case 'walk': {
        const sticks = this.walkSticks();
        if (sticks) return { sticks, press: [], done: false };
        this.phase = 'press';
        this.waitUntil = now + 500;
        return this.next(now);
      }
      case 'press': {
        const plate = this.maze.plates[this.plate]!;
        if (plate.state !== 'idle') {
          this.phase = 'started';
          return { sticks: idle, press: [], done: false };
        }
        if (now > this.waitUntil) return this.fail(`seat ${this.solution.steps[this.step]!.by + 1} could not turn ${plate.def.id}`);
        return { sticks: idle, press: [this.solution.steps[this.step]!.by], done: false };
      }
      case 'started': {
        const plate = this.maze.plates[this.plate]!;
        if (plate.state === 'idle') {
          this.phase = 'settle';
          this.waitUntil = plate.readyAt;
        }
        return { sticks: idle, press: [], done: false };
      }
      case 'settle': {
        if (now < this.waitUntil) return { sticks: idle, press: [], done: false };
        const step = this.solution.steps[this.step]!;
        const label = graph.rooms(this.maze.plates.map((p) => p.rot));
        for (const w of this.walkers()) {
          if (label[this.tileOf(w)] !== step.after[w.seat]) return this.fail(`seat ${w.seat + 1} ended in the wrong room after ${layout.plates[step.plate]!.id}`);
        }
        this.step += 1;
        this.phase = 'plan';
        return this.next(now);
      }
      case 'gate': {
        const sticks = this.walkSticks();
        if (sticks) return { sticks, press: [], done: false };
        this.phase = 'out';
        return { sticks: idle, press: [], done: true };
      }
      case 'out':
        return { sticks: idle, press: [], done: true };
    }
  }
}

const STEP = 1000 / 60;

/** Plays a solution through the bare rules, walking every walker with a stick. */
export function playSolution(layout: Layout, solution: Solution, limitMs = 600_000): ScriptResult {
  const maze = new Maze(layout);
  const script = new ScriptedTeam(maze, solution);
  let now = 0;
  let inWall = 0;
  while (now < limitMs) {
    const move = script.next(now);
    if (move.failed) return { ok: false, ms: now, why: move.failed, inWall };
    if (move.done) break;
    for (const seat of move.press) maze.press(maze.walkers[seat]!, now);
    now += STEP;
    maze.step(now);
    for (const w of maze.walkers) {
      const s = move.sticks[w.seat] ?? [0, 0];
      maze.move(w, s[0], s[1], STEP / 1000);
      if (!(w.riding >= 0 && maze.plates[w.riding]!.state === 'turn') && overlapsWall(maze, w)) inWall += 1;
    }
  }
  if (now >= limitMs) return { ok: false, ms: now, why: 'too slow', inWall };
  const out = maze.walkers.every((w) => maze.inGate(w));
  return out ? { ok: true, ms: now, inWall } : { ok: false, ms: now, why: 'not everyone is in the gate', inWall };
}

// A level solver for the tests: one Light and one Shadow on a coarse grid, a
// breadth-first search over where each stands and which levers are thrown.
// Plates are held by whoever stands on them; a lamp change drops anyone whose
// floor goes and sends anyone caught inside a block back to their start.
//
// The movement model is cautious next to the real one (tuning in play.ts): a
// walk is one cell, a jump rises one cell and carries up to three across, or
// rises two and carries one. Real jumps go further, above all off a ledge and
// down, so a solution found here is one a team can really play (the level
// tests play it with the kit's physics), but `forbid` finding nothing does not
// prove one side cannot finish alone: tests/games/light-and-shadow-solo.test.ts
// searches that with the real physics.
//
//   solveLevel(level, rig)                      // the shortest solution, or null
//   solveLevel(level, rig, { forbid: 'light' })  // null if, in this model, Light's levers and plates are needed
//
// Not used by the game itself.

import type { Level } from '../_platform-kit/level.ts';
import type { Rig, Role } from './light.ts';
import { glowSolid, lampKey, lampsOn, litCells } from './light.ts';

export interface SolveStep {
  who: Role;
  /** `move`: walked or jumped to a cell; `flip`: threw a lever. */
  kind: 'move' | 'flip';
  /** Where it stands afterwards (a cell index). */
  cell: number;
  /** The lever's index, for a flip. */
  lever?: number;
  /** For a jump: cells risen, then carried across (negative: leftwards). */
  jump?: readonly [rise: number, across: number];
  /** Where both stand once everything has settled. */
  light: number;
  shadow: number;
}

export interface SolveOptions {
  /** This side throws no lever and holds no plate. */
  forbid?: Role;
  /** Gives up past this many states. Default 2 million. */
  maxStates?: number;
}

/** Jumps the model allows: rise this many cells, then carry this many across. */
const JUMPS: readonly (readonly [number, number])[] = [
  [1, 1],
  [1, 2],
  [1, 3],
  [2, 1],
];

/** Lever reach in the model: the lever's own cell or the next one along, on the same row. */
export const MODEL_REACH = 1;

export function solveLevel(level: Level, rig: Rig, options: SolveOptions = {}): SolveStep[] | null {
  const { cols, rows } = level;
  const n = cols * rows;
  const leverCount = rig.levers.length;
  const states = 1 << leverCount;
  const types = level.tiles.types;
  const stone = new Uint8Array(n);
  level.cells.forEach((t, i) => {
    const type = types[t]!;
    if (!rig.glow[i] && type.kind === 'solid') stone[i] = 1;
  });
  const edgeSolid = level.edges;

  // Solidity per role per lamp state, cached.
  const solidCache = new Map<number, [Uint8Array, Uint8Array]>();
  const solidFor = (on: boolean[]): [Uint8Array, Uint8Array] => {
    const key = lampKey(on);
    let found = solidCache.get(key);
    if (!found) {
      const lit = litCells(rig, on);
      const light = new Uint8Array(n);
      const shadow = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) {
        if (stone[i]) {
          light[i] = 1;
          shadow[i] = 1;
        } else if (rig.glow[i]) {
          light[i] = glowSolid('light', lit[i] === 1) ? 1 : 0;
          shadow[i] = glowSolid('shadow', lit[i] === 1) ? 1 : 0;
        }
      }
      found = [light, shadow];
      solidCache.set(key, found);
    }
    return found;
  };

  /** Solid at (c, r), past the grid by the level's edges. */
  const at = (solid: Uint8Array, c: number, r: number): boolean => {
    if (c < 0) return edgeSolid.left === 'solid';
    if (c >= cols) return edgeSolid.right === 'solid';
    if (r < 0) return edgeSolid.top === 'solid';
    if (r >= rows) return edgeSolid.bottom === 'solid';
    return solid[r * cols + c] === 1;
  };

  const startCell = (role: Role): number => rig.starts[role].row * cols + rig.starts[role].col;
  const doorCell = (role: Role): number => rig.doors[role].row * cols + rig.doors[role].col;
  const platesHeldBy = (role: Role): boolean => role !== options.forbid;

  /** Falls straight down from (c, r) to where it stands, or -1 out of the bottom. */
  const fall = (solid: Uint8Array, c: number, r: number): number => {
    let row = r;
    for (;;) {
      if (at(solid, c, row + 1)) return row * cols + c;
      row += 1;
      if (row >= rows) return -1;
    }
  };

  /** Lamps for these positions and levers. */
  const lampsFor = (light: number, shadow: number, bits: number): boolean[] => {
    const levers = rig.levers.map((_, i) => (bits & (1 << i)) !== 0);
    const pressed = rig.plates.map((p) => {
      const cell = p.thing.row * cols + p.thing.col;
      return (light === cell && platesHeldBy('light')) || (shadow === cell && platesHeldBy('shadow'));
    });
    return lampsOn(rig, levers, pressed);
  };

  /** After anything changes: bodies caught in a block go home, bodies with no floor fall, until it holds still. */
  const settle = (light: number, shadow: number, bits: number): [number, number] => {
    let pos: [number, number] = [light, shadow];
    for (let pass = 0; pass < 8; pass += 1) {
      const solids = solidFor(lampsFor(pos[0], pos[1], bits));
      const next: [number, number] = [pos[0], pos[1]];
      (['light', 'shadow'] as const).forEach((role, k) => {
        const solid = solids[k]!;
        let cell = next[k]!;
        if (cell < 0) cell = startCell(role);
        const c = cell % cols;
        const r = Math.floor(cell / cols);
        let to = solid[cell] ? startCell(role) : fall(solid, c, r);
        if (to < 0) to = startCell(role);
        // The start itself may be over a gap for now: fall from there.
        if (to === startCell(role)) {
          const s = fall(solid, to % cols, Math.floor(to / cols));
          to = s < 0 ? startCell(role) : s;
        }
        next[k] = to;
      });
      if (next[0] === pos[0] && next[1] === pos[1]) return next;
      pos = next;
    }
    return pos;
  };

  const encode = (light: number, shadow: number, bits: number): number => (light * n + shadow) * states + bits;
  const first = settle(startCell('light'), startCell('shadow'), 0);
  const start = encode(first[0], first[1], 0);
  const parent = new Map<number, { from: number; step: SolveStep } | null>([[start, null]]);
  const queue: number[] = [start];
  const goal = (light: number, shadow: number): boolean => light === doorCell('light') && shadow === doorCell('shadow');
  const limit = options.maxStates ?? 2_000_000;

  for (let head = 0; head < queue.length; head += 1) {
    if (parent.size > limit) return null;
    const key = queue[head]!;
    const bits = key % states;
    const pair = Math.floor(key / states);
    const light = Math.floor(pair / n);
    const shadow = pair % n;
    if (goal(light, shadow)) {
      const steps: SolveStep[] = [];
      let k: number | undefined = key;
      while (k !== undefined) {
        const p = parent.get(k);
        if (!p) break;
        steps.push(p.step);
        k = p.from;
      }
      return steps.reverse();
    }
    const solids = solidFor(lampsFor(light, shadow, bits));
    const push = (step: Omit<SolveStep, 'light' | 'shadow'>, l: number, s: number, b: number): void => {
      const [sl, ss] = settle(l, s, b);
      const next = encode(sl, ss, b);
      if (parent.has(next)) return;
      parent.set(next, { from: key, step: { ...step, light: sl, shadow: ss } });
      queue.push(next);
    };
    (['light', 'shadow'] as const).forEach((role, k) => {
      const solid = solids[k]!;
      const cell = k === 0 ? light : shadow;
      const c = cell % cols;
      const r = Math.floor(cell / cols);
      const moveTo = (to: number, jump?: readonly [number, number]): void => {
        if (to === cell) return;
        const dest = to < 0 ? startCell(role) : to;
        const step = { who: role, kind: 'move' as const, cell: dest, ...(jump ? { jump } : {}) };
        if (k === 0) push(step, dest, shadow, bits);
        else push(step, light, dest, bits);
      };
      for (const dir of [-1, 1]) {
        // Walk one cell, then fall.
        if (!at(solid, c + dir, r)) moveTo(fall(solid, c + dir, r));
        // Jump: rise, carry across, then fall.
        for (const [rise, across] of JUMPS) {
          let ok = true;
          for (let up = 1; up <= rise && ok; up += 1) if (at(solid, c, r - up)) ok = false;
          for (let side = 1; side <= across && ok; side += 1) if (at(solid, c + dir * side, r - rise)) ok = false;
          if (ok) moveTo(fall(solid, c + dir * across, r - rise), [rise, dir * across]);
        }
      }
      if (role === options.forbid) return;
      rig.levers.forEach((lever, i) => {
        if (lever.thing.row !== r || Math.abs(lever.thing.col - c) > MODEL_REACH) return;
        push({ who: role, kind: 'flip', cell, lever: i }, light, shadow, bits ^ (1 << i));
      });
    });
  }
  return null;
}

// Light & Shadow: no level can be finished with one side doing no puzzle work
// (DESIGN.md "Levels"). The solver in solve.ts moves on a cautious grid model,
// so it cannot prove that; this search uses the kit's real physics instead.
//
// One side is active (throws levers, holds plates); the other, barred, only
// walks and jumps. A state is where each stands (a cell) and which levers are
// thrown. From a cell, the moves are found by playing many stick-and-Jump
// scripts with the real world under the lamps of the moment: walks of every
// length, jumps after every run-up, held long or tapped, steered all the way
// or let go mid-air, and jumps that go up first and across after. Each body
// then settles as the game would (lifted, sent home, or falling) once the
// lamps change. The search is breadth-first over every state it reaches, and
// a level passes when no state it reaches clears by the game's own rule
// (play.ts `clears`). A barred player standing on a plate does not hold it
// down. About a minute in all: the scripts share their common starts, and a
// level's two searches share the moves they find.
//
// Phones that sleep are part of it. The active side may sleep and wake where
// it stands (a sleeper's body holds no plate down), and the barred side may
// sleep at any time, so the goal covers "the other side asleep": one side
// home while the other sleeps, which the clear rule must refuse.
//
// It is shown to be strong enough to trust: on the old Hold On, it finds the
// route a checker found by hand (Shadow jumps late off the wall's top, in the
// coyote window, across the lit gap Light was meant to darken); and under the
// old sleep rule (a sleeper keeps its plate down and is not needed at a door)
// it finds the routes a checker played on the wall: Shadow holds plate 1 and
// sleeps while Light crosses Hold On; Light throws First Light's lever a and
// sleeps while Shadow walks home.

import { describe, expect, it } from 'vitest';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import type { Level, LevelSource } from '../../client/src/games/_platform-kit/level.ts';
import { parseLevel } from '../../client/src/games/_platform-kit/level.ts';
import { makeTileset } from '../../client/src/games/_platform-kit/tiles.ts';
import { overlapsSolid, stepWorld } from '../../client/src/games/_platform-kit/world.ts';
import type { Body } from '../../client/src/games/_platform-kit/bodies.ts';
import { bodyRect, requestJump, teleport } from '../../client/src/games/_platform-kit/bodies.ts';
import { BODY_SIZE } from '../../client/src/games/_platform-kit/tuning.ts';
import { FIRST_LIGHT, HOLD_ON, LEVELS, LIGHT_TILES } from '../../client/src/games/light-and-shadow/levels.ts';
import type { Rig, Role } from '../../client/src/games/light-and-shadow/light.ts';
import { lampsOn, litCells } from '../../client/src/games/light-and-shadow/light.ts';
import type { Play } from '../../client/src/games/light-and-shadow/play.ts';
import { bodyOf, clears, createPlay } from '../../client/src/games/light-and-shadow/play.ts';
import { NUDGE, REACH_X, REACH_Y } from '../../client/src/games/light-and-shadow/rules.ts';

const TILES = makeTileset(LIGHT_TILES);
const HALF = BODY_SIZE / 2;

/** Hold On as it was: a wall three wide whose top ran right up to the second gap. */
const OLD_HOLD_ON: LevelSource = {
  ...HOLD_ON,
  grid: HOLD_ON.grid.map((row, r) => (r === 7 ? '#...........###........#' : r === 8 ? '#s.m.1......###.....2UM#' : row)),
};

interface Script {
  /** Steps the stick is pushed (either way): from moveFrom up to moveUntil. */
  moveFrom: number;
  moveUntil: number;
  /** Step Jump is pressed at (-1: no jump), and how many steps it is held. */
  jumpAt: number;
  hold: number;
}

/**
 * Scripts that play the same as their parent up to step `at`, then differ:
 * the search plays the parent once and each branch on from a copy of the body,
 * instead of every script from the start.
 */
interface Tree {
  script: Script;
  branches: { at: number; tree: Tree }[];
}

const leaf = (script: Script): Tree => ({ script, branches: [] });

/** Every script a body tries from where it stands, both ways (about 560 of them). */
const TREES: readonly Tree[] = (() => {
  // Walks of every length up to 40 steps.
  const walk = (k: number): Script => ({ moveFrom: 0, moveUntil: k, jumpAt: -1, hold: 0 });
  const walks: Tree = leaf(walk(40));
  for (let k = 1; k < 40; k += 1) walks.branches.push({ at: k, tree: leaf(walk(k)) });
  // A run-up of j steps, a jump held long, medium or tapped, and the stick let go after a while.
  for (let j = 0; j <= 30; j += 2) {
    for (const hold of [60, 10, 4]) {
      const jump = (run: number): Script => ({ moveFrom: 0, moveUntil: j + run, jumpAt: j, hold });
      const tree = leaf(jump(60));
      for (const run of [1, 4, 8, 12, 16, 20, 25, 30, 40]) tree.branches.push({ at: j + run, tree: leaf(jump(run)) });
      walks.branches.push({ at: j, tree });
    }
  }
  walks.branches.sort((a, b) => a.at - b.at);
  // Straight up first, then across from step m.
  const up: Tree = leaf({ moveFrom: 0, moveUntil: 0, jumpAt: 0, hold: 60 });
  for (const m of [2, 4, 6, 8, 10, 12, 14, 16, 20]) {
    const across = (run: number): Script => ({ moveFrom: m, moveUntil: m + run, jumpAt: 0, hold: 60 });
    const tree = leaf(across(40));
    for (const run of [6, 12, 20]) tree.branches.push({ at: m + run, tree: leaf(across(run)) });
    up.branches.push({ at: m, tree });
  }
  return [walks, up];
})();

interface Rest {
  x: number;
  y: number;
}

/** Standing still. */
const STILL = leaf({ moveFrom: 0, moveUntil: 0, jumpAt: -1, hold: 0 });
/** A script that has not come to rest after this many steps is dropped. */
const MAX_STEPS = 200;

/** One body of one side alone in its own copy of the level, lamps set by hand. */
class Sim {
  readonly play: Play;
  readonly body: Body;
  constructor(level: Level, role: Role) {
    this.play = createPlay(level, 1, [{ id: 'B', role }]);
    this.body = bodyOf(this.play, 'B')!;
  }

  lamps(on: readonly boolean[], lit: Uint8Array): void {
    this.play.on = on.slice();
    this.play.lit = lit;
  }

  private still(x: number, y: number): void {
    const b = this.body;
    teleport(b, x, y);
    b.active = true;
    b.move = 0;
    b.jumpHeld = false;
    b.jumpBuffer = 0;
  }

  /** Stands the body at x on the floor of row r; false if it cannot stand there. */
  place(x: number, r: number): boolean {
    const y = (r + 1) * this.play.rig.tile - HALF - 0.5;
    this.still(x, y);
    if (overlapsSolid(this.play.world, this.body)) return false;
    for (let i = 0; i < 2; i += 1) stepWorld(this.play.world, STEP_MS);
    return this.body.ground && Math.abs(this.body.y - y) < 2;
  }

  /**
   * Plays a script tree from where the body stands, pushing the stick `d`:
   * `end` hears where each script comes to rest, 'out' if it fell out of the
   * level, or null if it never rests within MAX_STEPS.
   */
  runTree(tree: Tree, d: -1 | 1, end: (rest: Rest | 'out' | null) => void, from = 0): void {
    const b = this.body;
    const world = this.play.world;
    const bottom = world.level.height + 64;
    const s = tree.script;
    let next = 0;
    let rested = 0;
    let rest: Rest | null = null;
    for (let i = from; i < MAX_STEPS; i += 1) {
      for (; next < tree.branches.length && tree.branches[next]!.at === i; next += 1) {
        const saved = { body: { ...b }, time: world.state.time };
        this.runTree(tree.branches[next]!.tree, d, end, i);
        Object.assign(b, saved.body);
        world.state.time = saved.time;
      }
      // At rest with no branches still to come: done.
      if (rest && next >= tree.branches.length) return;
      b.move = i >= s.moveFrom && i < s.moveUntil ? d : 0;
      if (i === s.jumpAt) requestJump(b);
      b.jumpHeld = s.jumpAt >= 0 && i >= s.jumpAt && i < s.jumpAt + s.hold;
      let out = b.y > bottom;
      for (const e of stepWorld(world, STEP_MS)) if (e.type === 'out' && e.side === 'bottom') out = true;
      // Out: so is every branch still to come, as they play the same until then.
      if (out || b.y > bottom) return end('out');
      if (rest) continue;
      const done = i >= s.moveUntil && (s.jumpAt < 0 || i > s.jumpAt + 2);
      if (done && b.ground && Math.abs(b.vx) < 1) {
        rested += 1;
        if (rested >= 2) {
          rest = { x: b.x, y: b.y };
          end(rest);
        }
      } else rested = 0;
    }
    if (!rest) end(null);
  }

  /** Stands still until it rests: where, or null. */
  private rest(): Rest | null {
    let found: Rest | 'out' | null = null;
    this.runTree(STILL, 1, (r) => (found = r));
    return found && found !== 'out' ? found : null;
  }

  /** Stands still at x in row r after the lamps changed: lifted out of a block, sent home, or falling. */
  settle(x: number, r: number): Rest {
    const y = (r + 1) * this.play.rig.tile - HALF - 0.5;
    this.still(x, y);
    const world = this.play.world;
    const b = this.body;
    if (overlapsSolid(world, b)) {
      let lifted = false;
      for (let d = 4; d <= NUDGE; d += 4) {
        const rect = bodyRect(b);
        if (!overlapsSolid(world, b, { ...rect, y: rect.y - d })) {
          teleport(b, b.x, b.y - d);
          lifted = true;
          break;
        }
      }
      if (!lifted) return this.home();
    }
    return this.rest() ?? this.home();
  }

  /** Back at the side's start, settled. */
  home(): Rest {
    const s = this.play.rig.starts[this.body.tag as Role];
    this.still(s.x, s.y + s.h / 2 - HALF - 1);
    return this.rest() ?? { x: s.x, y: s.y };
  }
}

interface State {
  a: number;
  ax: number;
  w: number;
  wx: number;
  bits: number;
  /** 1 while the active side's phone sleeps. */
  z: number;
}

/**
 * 'now': the game's rule (a sleeper holds nothing down; `clears` decides).
 * 'old': the rule before, to show the search finds what it closed: a sleeper's
 * body keeps its plate down and one side home is enough while the other sleeps.
 */
type SleepRule = 'now' | 'old';
type Search = (barred: Role, rule?: SleepRule) => string[] | null;

/** What the searches of one level share: its bodies, and the moves found from each place under each light. */
const searchers = new Map<LevelSource, Search>();

/**
 * Searches a level with one side barred from puzzle work. The route as lines
 * of text if it reaches a state that clears, else null.
 */
function soloRoute(source: LevelSource, barred: Role, rule: SleepRule = 'now'): string[] | null {
  let search = searchers.get(source);
  if (!search) {
    search = searcher(source);
    searchers.set(source, search);
  }
  return search(barred, rule);
}

function searcher(source: LevelSource): Search {
  const level = parseLevel(source, TILES);
  const sims: Record<Role, Sim> = { light: new Sim(level, 'light'), shadow: new Sim(level, 'shadow') };
  const rig: Rig = sims.light.play.rig;
  const { cols, rows, tile } = rig;
  const n = cols * rows;
  const cellOf = (x: number, y: number): number => Math.floor(y / tile) * cols + Math.floor(x / tile);
  const plateCells = rig.plates.map((p) => p.thing.row * cols + p.thing.col);

  // Lamps for these levers with the active side standing in `held` (the barred side holds nothing).
  const lampCache = new Map<string, { on: boolean[]; lit: Uint8Array; sig: Record<Role, number> }>();
  const sigs = new Map<string, number>();
  const lampsFor = (bits: number, held: number): { on: boolean[]; lit: Uint8Array; sig: Record<Role, number> } => {
    const levers = rig.levers.map((_, i) => (bits & (1 << i)) !== 0);
    const pressed = plateCells.map((c) => c === held);
    const on = lampsOn(rig, levers, pressed);
    const key = on.map((v) => (v ? 1 : 0)).join('');
    let found = lampCache.get(key);
    if (!found) {
      const lit = litCells(rig, on);
      // Moves depend only on what is solid for that side: lamp states that agree share them.
      const sig = {} as Record<Role, number>;
      for (const role of ['light', 'shadow'] as const) {
        let s = role;
        for (let i = 0; i < n; i += 1) if (rig.glow[i]) s += (role === 'light') === (lit[i] === 1) ? '1' : '0';
        if (!sigs.has(s)) sigs.set(s, sigs.size);
        sig[role] = sigs.get(s)!;
      }
      found = { on, lit, sig };
      lampCache.set(key, found);
    }
    return found;
  };

  const standCache = new Map<string, number[]>();
  const standable = (role: Role, cell: number, lamps: ReturnType<typeof lampsFor>): number[] => {
    const key = `${role}|${cell}|${lamps.sig[role]}`;
    let xs = standCache.get(key);
    if (!xs) {
      xs = [];
      const sim = sims[role];
      sim.lamps(lamps.on, lamps.lit);
      const c = cell % cols;
      const r = Math.floor(cell / cols);
      for (let x = c * tile; x < (c + 1) * tile; x += 1) if (sim.place(x + 0.5, r)) xs.push(x + 0.5);
      standCache.set(key, xs);
    }
    return xs;
  };

  const moveCache = new Map<string, Map<number, number>>();
  /** Where a body standing in `cell` can get to in one script: cell to the x it rests at. */
  const moves = (role: Role, cell: number, lamps: ReturnType<typeof lampsFor>): Map<number, number> => {
    const key = `${role}|${cell}|${lamps.sig[role]}`;
    let found = moveCache.get(key);
    if (found) return found;
    found = new Map();
    const xs = standable(role, cell, lamps);
    const sim = sims[role];
    sim.lamps(lamps.on, lamps.lit);
    const r = Math.floor(cell / cols);
    if (xs.length > 0) {
      const starts = [...new Set([xs[0]!, xs[xs.length - 1]!, xs[Math.floor(xs.length / 2)]!])];
      for (const d of [-1, 1] as const) {
        for (const x0 of starts) {
          for (const tree of TREES) {
            if (!sim.place(x0, r)) continue;
            const ends: Rest[] = [];
            let fell = false;
            sim.runTree(tree, d, (res) => {
              if (res === 'out') fell = true;
              else if (res) ends.push(res);
            });
            if (fell) ends.push(sim.home());
            for (const rest of ends) {
              const k = cellOf(rest.x, rest.y);
              if (k !== cell && !found.has(k)) found.set(k, rest.x);
            }
          }
        }
      }
    }
    moveCache.set(key, found);
    return found;
  };

  /** Levers a body standing in `cell` can reach. */
  const flips = (role: Role, cell: number, lamps: ReturnType<typeof lampsFor>): number[] => {
    const xs = standable(role, cell, lamps);
    const y = (Math.floor(cell / cols) + 1) * tile - HALF;
    const list: number[] = [];
    rig.levers.forEach((lever, i) => {
      if (Math.abs(y - lever.thing.y) > REACH_Y) return;
      if (xs.some((x) => Math.abs(x - lever.thing.x) <= REACH_X)) list.push(i);
    });
    return list;
  };

  const atDoor = (role: Role, cell: number): boolean => {
    const d = rig.doors[role];
    return Math.floor(cell / cols) === d.row && Math.abs((cell % cols) - d.col) <= 1;
  };

  return (barred, rule = 'now') => {
    const active: Role = barred === 'light' ? 'shadow' : 'light';
    /** Both settle once the levers are `bits` and they stand where they moved to (an asleep active side holds no plate). */
    const settleBoth = (bits: number, a: number, ax: number, w: number, wx: number, z: number): State => {
      let A = { cell: a, x: ax };
      let B = { cell: w, x: wx };
      for (let pass = 0; pass < 4; pass += 1) {
        const lamps = lampsFor(bits, z ? -1 : A.cell);
        sims[active].lamps(lamps.on, lamps.lit);
        const ra = sims[active].settle(A.x, Math.floor(A.cell / cols));
        sims[barred].lamps(lamps.on, lamps.lit);
        const rw = sims[barred].settle(B.x, Math.floor(B.cell / cols));
        const na = { cell: cellOf(ra.x, ra.y), x: ra.x };
        const nw = { cell: cellOf(rw.x, rw.y), x: rw.x };
        const still = na.cell === A.cell && nw.cell === B.cell;
        A = na;
        B = nw;
        if (still) break;
      }
      return { a: A.cell, ax: A.x, w: B.cell, wx: B.x, bits, z };
    };

    const states = 1 << rig.levers.length;
    const enc = (s: State): number => ((s.a * n + s.w) * states + s.bits) * 2 + s.z;
    // Does this state clear? The barred side may be awake or asleep, as it likes.
    const won = (s: State): boolean => {
      const a = atDoor(active, s.a);
      const w = atDoor(barred, s.w);
      if (rule === 'old') return a || w;
      return [true, false].some((awake) =>
        clears([
          { role: active, awake: s.z === 0, home: a },
          { role: barred, awake, home: w },
        ]),
      );
    };
    const fmt = (cell: number): string => `(${cell % cols},${Math.floor(cell / cols)})`;
    const startLamps = lampsFor(0, -1);
    sims[active].lamps(startLamps.on, startLamps.lit);
    const sa = sims[active].home();
    sims[barred].lamps(startLamps.on, startLamps.lit);
    const sw = sims[barred].home();
    const first: State = { a: cellOf(sa.x, sa.y), ax: sa.x, w: cellOf(sw.x, sw.y), wx: sw.x, bits: 0, z: 0 };
    const seen = new Map<number, { from: number; how: string } | null>([[enc(first), null]]);
    const queue: State[] = [first];
    let goal = -1;
    const push = (from: number, next: State, how: string): void => {
      const k = enc(next);
      if (seen.has(k)) return;
      seen.set(k, { from, how: `${how} -> ${active} ${fmt(next.a)}${next.z ? ' asleep' : ''}, ${barred} ${fmt(next.w)}, levers ${next.bits}` });
      queue.push(next);
      if (goal < 0 && won(next)) goal = k;
    };

    for (let h = 0; h < queue.length && goal < 0; h += 1) {
      const st = queue[h]!;
      const from = enc(st);
      if (st.z) {
        // Asleep where it stands: its plate is up. The barred side moves; the active side may wake.
        for (const [cell, x] of moves(barred, st.w, lampsFor(st.bits, -1))) push(from, settleBoth(st.bits, st.a, st.ax, cell, x, 1), `${barred} to ${fmt(cell)}`);
        push(from, settleBoth(st.bits, st.a, st.ax, st.w, st.wx, 0), `${active} wakes`);
        continue;
      }
      // The active side moves: any plate it stood on comes up.
      for (const [cell, x] of moves(active, st.a, lampsFor(st.bits, -1))) push(from, settleBoth(st.bits, cell, x, st.w, st.wx, 0), `${active} to ${fmt(cell)}`);
      // The barred side moves while the active side holds still (on a plate, if it stands on one).
      // Under the old rule a sleeper did the same, so only the rule of now needs the sleeping states.
      const held = lampsFor(st.bits, st.a);
      for (const [cell, x] of moves(barred, st.w, held)) push(from, settleBoth(st.bits, st.a, st.ax, cell, x, 0), `${barred} to ${fmt(cell)}`);
      for (const i of flips(active, st.a, held)) push(from, settleBoth(st.bits ^ (1 << i), st.a, st.ax, st.w, st.wx, 0), `${active} flips ${rig.levers[i]!.thing.id}`);
      if (rule === 'now') push(from, settleBoth(st.bits, st.a, st.ax, st.w, st.wx, 1), `${active} sleeps`);
    }
    if (goal < 0) return null;
    const route: string[] = [];
    for (let k = goal; seen.get(k); k = seen.get(k)!.from) route.push(seen.get(k)!.how);
    return route.reverse();
  };
}

describe('Light & Shadow: no level is finished by one side alone (real physics)', () => {
  it('finds the old Hold On route, so a pass means the way is shut', { timeout: 120_000 }, () => {
    const route = soloRoute(OLD_HOLD_ON, 'light');
    expect(route).not.toBeNull();
  });

  it('finds the routes the old sleep rule let through', { timeout: 120_000 }, () => {
    // Shadow holds plate 1 (5,8) and sleeps; Light crosses.
    expect(soloRoute(HOLD_ON, 'light', 'old')).toContainEqual(expect.stringMatching(/^shadow to \(5,8\)/));
    // Light throws lever a and sleeps; Shadow walks home.
    expect(soloRoute(FIRST_LIGHT, 'shadow', 'old')).toContainEqual(expect.stringMatching(/^light flips a/));
  });

  for (const source of LEVELS) {
    for (const barred of ['light', 'shadow'] as const) {
      it(`${source.name}: no way through with ${barred === 'light' ? 'Light' : 'Shadow'} doing no puzzle work, awake or asleep`, { timeout: 180_000 }, () => {
        expect(soloRoute(source, barred)).toBeNull();
      });
    }
  }
});

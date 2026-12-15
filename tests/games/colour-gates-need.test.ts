// Does every level version need every member? A search on the real rules and
// the platform kit's physics, run for each version (crews of 2, 3 and 4) and
// each member m:
//
//   reach(k, holdable, goal)  where can member k get on their own, if each slot
//                             in `holdable` may have its plates held by someone
//                             at any moment? k's own plates work only under k's
//                             feet; m's plates are never held. Nodes are the
//                             moments k stands still with every lift at rest
//                             (riding one, k may jump or step off on the way);
//                             edges are canned moves: walks, jumps with and
//                             without a run-up and steering, and someone
//                             pressing or letting go of a plate.
//   needs(m)                  without m, a slot can only be held if its owner
//                             can reach one of its plates; repeated until
//                             nothing changes. m is needed when some other
//                             member then cannot reach the exit, the search
//                             having run out of places to go (not out of time).
//
// Over-approximating what the rest of the crew can do keeps "cannot" honest.
// HINTS names, per version and member, who gets stuck and which slots drop
// out first, so the run tries those first; a wrong hint only costs time.
//
// A second search checks that a member left alone (everyone else kicked or
// gone: their colours neutral, lifts rising under a rider) can still finish.

import { describe, expect, it } from 'vitest';

import { LEVELS } from '../../client/src/games/colour-gates/levels.ts';
import type { CrewSize } from '../../client/src/games/colour-gates/levels.ts';
import { createCopy, isHome, removeMember, stepCopy } from '../../client/src/games/colour-gates/rules.ts';
import type { Copy } from '../../client/src/games/colour-gates/rules.ts';
import { getBody, overlaps, requestJump } from '../../client/src/games/_platform-kit/index.ts';
import type { Body, Platform } from '../../client/src/games/_platform-kit/index.ts';
import type { Rect } from '../../client/src/sdk/helpers.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

type Goal = { kind: 'exit' } | { kind: 'plate'; slot: number };

interface Move {
  kind: 'walk' | 'jump';
  dir: number;
  ticks: number;
  runup: number;
  air: number;
  hold: number;
}

const walk = (dir: number, ticks: number): Move => ({ kind: 'walk', dir, ticks, runup: 0, air: 0, hold: 0 });
const jump = (dir: number, runup: number, air: number, hold = 60): Move => ({ kind: 'jump', dir, ticks: 0, runup, air, hold });

/** From standing still. */
const MOVES: readonly Move[] = [
  ...[-1, 1].flatMap((dir) => [4, 10, 24, 60].map((ticks) => walk(dir, ticks))),
  ...[-1, 1].flatMap((dir) => [jump(dir, 0, dir), jump(dir, 0, 0), jump(dir, 14, dir), jump(dir, 14, 0), jump(dir, 0, dir, 5), jump(dir, 0, -dir)]),
  jump(0, 0, 0),
];
/** Off a lift on its way. */
const OFF: readonly Move[] = [walk(-1, 10), walk(1, 10), jump(-1, 0, -1), jump(1, 0, 1), jump(0, 0, 0)];

const label = (m: Move): string =>
  m.kind === 'walk' ? `walk${m.dir > 0 ? 'R' : 'L'}${m.ticks}` : `jump${'L0R'[m.dir + 1]}${m.runup}a${'L0R'[m.air + 1]}${m.hold < 60 ? 's' : ''}`;

function shallow<T extends object>(o: T): T {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) out[k] = Array.isArray(v) ? v.slice() : v && typeof v === 'object' ? { ...v } : v;
  return out as T;
}

interface Reach {
  found: boolean;
  /** Every place was tried: "not found" is a proof, not a time-out. */
  exhausted: boolean;
  nodes: number;
  path: string[] | null;
}

const MAX_NODES = 6000;

function reach(levelIndex: number, size: CrewSize, k: number, holdable: readonly number[], goal: Goal, gone: readonly number[] = []): Reach {
  const crew = ['p1', 'p2', 'p3', 'p4'].slice(0, size);
  const copy: Copy = createCopy(crew, levelIndex, size);
  let now = 0;
  for (let i = 0; i < 30; i += 1) stepCopy(copy, STEP_MS, (now += STEP_MS));
  for (const slot of gone) removeMember(copy, `p${slot}`);
  for (const b of copy.world.state.bodies) if (b.id !== `p${k}`) b.active = false;
  const body = getBody(copy.world, `p${k}`)!;
  const help = holdable.filter((s) => s !== k);
  const targets: Rect[] = goal.kind === 'plate' ? copy.plates.flatMap((p, i) => (Number(p.props['slot']) === goal.slot ? [copy.plateRects[i]!] : [])) : [];
  let force = 0;
  let hit = false;

  const snap = () => ({
    body: shallow(body),
    platforms: copy.world.state.platforms.map((p) => shallow(p)),
    time: copy.world.state.time,
    steps: copy.world.state.steps,
    now,
    open: copy.open.slice(),
    openness: copy.openness.slice(),
    held: copy.held.slice(),
    pressedAt: copy.pressedAt.slice(),
    lifting: copy.lifting.slice(),
    riddenAt: new Map(copy.riddenAt),
    force,
  });
  type Snap = ReturnType<typeof snap>;
  const restore = (s: Snap): void => {
    Object.assign(body, shallow(s.body));
    copy.world.state.platforms = s.platforms.map((p) => shallow(p));
    copy.world.state.time = s.time;
    copy.world.state.steps = s.steps;
    now = s.now;
    copy.open = s.open.slice();
    copy.openness = s.openness.slice();
    copy.held = s.held.slice();
    copy.pressedAt = s.pressedAt.slice();
    copy.lifting = s.lifting.slice();
    copy.riddenAt = new Map(s.riddenAt);
    copy.home = new Set();
    copy.homeMs = 0;
    copy.cleared = false;
    copy.inGates = new Map();
    force = s.force;
  };
  const tick = (): void => {
    for (const slot of help) if (force & (1 << slot)) copy.pressedAt[slot] = now + STEP_MS;
    stepCopy(copy, STEP_MS, (now += STEP_MS));
    if (goal.kind === 'exit' ? isHome(copy, body) : targets.some((r) => overlaps(body, r))) hit = true;
  };
  const moving = (p: Platform): boolean => !!p.target && (Math.abs(p.target.x - p.x) > 0.01 || Math.abs(p.target.y - p.y) > 0.01);
  const anyMoving = (): boolean => copy.world.state.platforms.some(moving);
  const onLift = (): boolean => body.support === 'platform';
  /** A lift's whole way to where it is going, grown a little. */
  const sweep = (p: Platform): Rect => {
    const t = p.target!;
    const x = Math.min(p.x, t.x) - 4;
    const y = Math.min(p.y, t.y) - 4;
    return { x, y, w: Math.max(p.x, t.x) + p.w + 4 - x, h: Math.max(p.y, t.y) + p.h + 4 - y };
  };
  const still = (b: Body): boolean => b.ground && Math.abs(b.vx) < 2;
  const own = copy.plates.flatMap((p, i) => (Number(p.props['slot']) === k ? [copy.plateRects[i]!] : []));
  /** Every plate is held just when someone stands on it. */
  const steady = (): boolean => help.every((s) => copy.held[s] === ((force & (1 << s)) !== 0)) && copy.held[k] === own.some((r) => overlaps(body, r));
  /**
   * Lets go of the controls and waits until k stands still and every lift is
   * at rest. A lift nowhere near k is put where it is going at once (the same
   * as waiting for it, only quicker); one k rides or stands in the way of moves.
   */
  const settle = (): boolean => {
    body.move = 0;
    body.jumpHeld = false;
    for (let i = 0; i < 150 && !still(body); i += 1) tick();
    if (!still(body)) return false;
    // A plate lets go a moment after it is left.
    for (let i = 0; i < 8 && !steady(); i += 1) tick();
    for (let i = 0; i < 400 && anyMoving(); i += 1) {
      for (const p of copy.world.state.platforms) {
        if (!moving(p) || (body.support === 'platform' && body.supportId === p.id) || overlaps(body, sweep(p))) continue;
        p.x = p.px = p.target!.x;
        p.y = p.py = p.target!.y;
        p.vx = p.vy = 0;
      }
      if (anyMoving()) tick();
    }
    for (let i = 0; i < 150 && !still(body); i += 1) tick();
    return still(body);
  };
  const run = (m: Move): boolean => {
    body.drop = false;
    body.move = m.dir;
    body.jumpHeld = false;
    if (m.kind === 'walk') {
      for (let i = 0; i < m.ticks; i += 1) tick();
      return settle();
    }
    for (let i = 0; i < m.runup; i += 1) tick();
    requestJump(body);
    body.jumpHeld = true;
    for (let i = 0; i < 120; i += 1) {
      tick();
      if (i >= m.hold) body.jumpHeld = false;
      if (i >= 1) body.move = m.air;
      if (i > 2 && body.ground) break;
    }
    return settle();
  };
  const key = (): string => {
    const lifts = copy.world.state.platforms.map((p) => Math.round(p.y / 8)).join(',');
    let held = 0;
    copy.held.forEach((h, i) => (held |= h ? 1 << i : 0));
    return `${Math.round(body.x / 8)},${Math.round(body.y / 8)}|${lifts}|${held}|${force}`;
  };

  const seen = new Set<string>();
  const queue: { s: Snap; path: string[] }[] = [];
  const push = (path: string[]): void => {
    const kk = key();
    if (seen.has(kk)) return;
    seen.add(kk);
    queue.push({ s: snap(), path });
  };
  settle();
  push([]);
  let found: string[] | null = null;
  let head = 0;
  outer: while (head < queue.length && seen.size < MAX_NODES) {
    const { s, path } = queue[head++]!;
    // Someone presses or lets go of a plate: k waits, or gets off a lift on its way.
    for (const slot of help) {
      restore(s);
      force ^= 1 << slot;
      hit = false;
      const step = `[${force & (1 << slot) ? 'hold' : 'free'} ${slot}]`;
      if (onLift()) {
        for (let i = 0; i < 40 && anyMoving(); i += 1) {
          for (let j = 0; j < 8; j += 1) tick();
          if (hit) {
            found = [...path, step];
            break outer;
          }
          if (!onLift() || !anyMoving()) continue;
          const mid = snap();
          for (const m of OFF) {
            restore(mid);
            hit = false;
            const ok = run(m);
            const at = [...path, `${step} ride${(i + 1) * 8} ${label(m)}`];
            if (hit) {
              found = at;
              break outer;
            }
            if (ok) push(at);
          }
          restore(mid);
        }
      }
      const ok = settle();
      if (hit) {
        found = [...path, step];
        break outer;
      }
      if (ok) push([...path, step]);
    }
    for (const m of MOVES) {
      restore(s);
      hit = false;
      const ok = run(m);
      if (hit) {
        found = [...path, label(m)];
        break outer;
      }
      if (ok) push([...path, label(m)]);
    }
  }
  return { found: !!found, exhausted: !found && head >= queue.length, nodes: seen.size, path: found };
}

interface Need {
  needed: boolean;
  /** Someone who cannot reach the exit without m. */
  witness: number | null;
  /** Slots that can never be held without m, in the order they dropped out. */
  dropped: number[];
  log: string[];
}

interface Hint {
  witness: number;
  dropped?: number[];
}

function needs(levelIndex: number, size: CrewSize, m: number, hint?: Hint): Need {
  const log: string[] = [];
  const slots = [1, 2, 3, 4].slice(0, size);
  let holdable = slots.filter((s) => s !== m);
  const dropped: number[] = [];
  const tryWitness = (k: number): boolean => {
    const t0 = performance.now();
    const r = reach(levelIndex, size, k, holdable, { kind: 'exit' });
    log.push(`p${k} to the exit, plates [${holdable}]: ${r.found ? `yes (${r.path!.join(' ')})` : r.exhausted ? 'no' : 'gave up'}, ${r.nodes} places, ${Math.round(performance.now() - t0)} ms`);
    return !r.found && r.exhausted;
  };
  const tryDrop = (s: number): boolean => {
    const t0 = performance.now();
    const r = reach(levelIndex, size, s, holdable, { kind: 'plate', slot: s });
    log.push(`p${s} to a plate of theirs, plates [${holdable}]: ${r.found ? 'yes' : r.exhausted ? 'no' : 'gave up'}, ${r.nodes} places, ${Math.round(performance.now() - t0)} ms`);
    if (r.found || !r.exhausted) return false;
    holdable = holdable.filter((x) => x !== s);
    dropped.push(s);
    return true;
  };
  if (hint) {
    for (const s of hint.dropped ?? []) if (!tryDrop(s)) break;
    if (tryWitness(hint.witness)) return { needed: true, witness: hint.witness, dropped, log };
  }
  for (;;) {
    for (const k of slots) if (k !== m && tryWitness(k)) return { needed: true, witness: k, dropped, log };
    if (!holdable.some((s) => tryDrop(s))) return { needed: false, witness: null, dropped, log };
  }
}

/** Per level, crew size and member: who is stuck without them, and the slots that drop out first. */
const HINTS: Record<string, Record<CrewSize, Record<number, Hint>>> = {
  Leapfrog: {
    2: { 1: { witness: 2 }, 2: { witness: 1 } },
    3: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 } },
    4: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 }, 4: { witness: 1 } },
  },
  Lift: {
    2: { 1: { witness: 2 }, 2: { witness: 1 } },
    3: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 } },
    4: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 }, 4: { witness: 2, dropped: [1] } },
  },
  Trapdoors: {
    2: { 1: { witness: 2 }, 2: { witness: 1 } },
    3: { 1: { witness: 2 }, 2: { witness: 3 }, 3: { witness: 1 } },
    4: { 1: { witness: 2 }, 2: { witness: 3 }, 3: { witness: 1 }, 4: { witness: 2 } },
  },
  Swap: {
    2: { 1: { witness: 2 }, 2: { witness: 1 } },
    3: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 } },
    4: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 }, 4: { witness: 1, dropped: [2] } },
  },
  Tower: {
    2: { 1: { witness: 2 }, 2: { witness: 1 } },
    3: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 } },
    4: { 1: { witness: 2 }, 2: { witness: 1 }, 3: { witness: 1 }, 4: { witness: 1 } },
  },
};

const SIZES = [2, 3, 4] as const;

// CG_NEED_SURVEY=1: time every candidate witness, to pick the quickest hints.
if (process.env['CG_NEED_SURVEY']) {
  it('surveys the witnesses', () => {
    LEVELS.forEach((set, levelIndex) => {
      for (const size of SIZES) {
        for (let m = 1; m <= size; m += 1) {
          const hint = HINTS[set.name]?.[size]?.[m];
          const line: string[] = [];
          for (let k = 1; k <= size; k += 1) {
            if (k === m) continue;
            const t0 = performance.now();
            const need = needs(levelIndex, size, m, { witness: k, ...(hint?.dropped ? { dropped: hint.dropped } : {}) });
            line.push(`p${k}:${need.witness === k ? 'stuck' : 'free'} ${Math.round(performance.now() - t0)}ms`);
          }
          console.log(`${set.name} ${size} without p${m}: ${line.join('  ')}`);
        }
      }
    });
  }, 3_600_000);
}

describe('Colour Gates: every member must hold the way open for someone', () => {
  LEVELS.forEach((set, levelIndex) => {
    for (const size of SIZES) {
      it(`${set.name} for ${size}`, () => {
        for (let m = 1; m <= size; m += 1) {
          const need = needs(levelIndex, size, m, HINTS[set.name]?.[size]?.[m]);
          if (process.env['CG_NEED_LOG']) console.log(`${set.name} ${size}, without p${m}:\n  ${need.log.join('\n  ')}`);
          expect(need.needed, `${set.name} for ${size} can be finished without p${m} ever helping:\n  ${need.log.join('\n  ')}`).toBe(true);
        }
      }, 120_000);
    }
  });
});

describe('Colour Gates: a member left alone can still finish', () => {
  LEVELS.forEach((set, levelIndex) => {
    for (const size of SIZES) {
      it(`${set.name} for ${size}`, () => {
        for (let k = 1; k <= size; k += 1) {
          const gone = [1, 2, 3, 4].slice(0, size).filter((s) => s !== k);
          const r = reach(levelIndex, size, k, [], { kind: 'exit' }, gone);
          expect(r.found, `p${k} alone in ${set.name} for ${size}: ${r.exhausted ? 'stuck' : 'gave up'} after ${r.nodes} places`).toBe(true);
        }
      }, 60_000);
    }
  });
});

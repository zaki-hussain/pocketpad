// Magnet Mates: every level can be solved. Scripted players walk, stand,
// flip and hop through each level on a real room (and so on the real platform
// kit), with teams of 2, 3 and 4. The scripts use a tiny language:
//
//   const run = pilot(room);
//   run.beat({ 0: [walkTo(12), stand()], 1: [walkTo(10)] });   // both at once; the others stand still
//   run.beat({ 1: [hop(1), ride(1)] });

import { describe, expect, it } from 'vitest';

import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import type { Body } from '../../client/src/games/_platform-kit/index.ts';
import { TILE } from '../../client/src/games/_platform-kit/index.ts';
import type { Pole } from '../../client/src/games/magnet-mates/levels.ts';
import { Room } from '../../client/src/games/magnet-mates/room.ts';
import type { RoomEvent } from '../../client/src/games/magnet-mates/room.ts';
import { LEVELS, TILES } from '../../client/src/games/magnet-mates/levels.ts';
import { parseLevel } from '../../client/src/games/_platform-kit/index.ts';

interface Stick {
  x: number;
  y: number;
}

interface ActContext {
  room: Room;
  id: string;
  body: Body | undefined;
  /** Ms this act has run. */
  ms: number;
  /** Scratch space for the act, kept between steps. */
  memo: Record<string, unknown>;
}

/** One instruction: what the stick does this step, and whether the act is over. */
interface Act {
  name: string;
  step(c: ActContext): { stick?: Stick; done: boolean };
}

const REST: Stick = { x: 0, y: 0 };

/**
 * Walk until the body's centre is within `tol` tiles of column `x` (in tiles,
 * from the left), standing. Hops when blocked for a moment (a dip, a crate).
 */
function walkTo(x: number, tol = 0.2): Act {
  return {
    name: `walkTo(${x})`,
    step: ({ body, memo }) => {
      if (!body) return { stick: REST, done: false };
      const dx = x * TILE - body.x;
      if (Math.abs(dx) < tol * TILE && body.ground) return { stick: REST, done: true };
      const k = Math.max(0.35, Math.min(1, Math.abs(dx) / TILE));
      const stick = { x: Math.sign(dx) * k, y: 0 };
      const blocked = body.ground && Math.abs(body.vx) < 5;
      memo.blocked = blocked ? ((memo.blocked as number | undefined) ?? 0) + 1 : 0;
      if ((memo.blocked as number) > 15) {
        memo.blocked = 0;
        return { stick: { x: stick.x, y: -1 }, done: false };
      }
      return { stick, done: false };
    },
  };
}

/** Stand still (once on something) for `ms`. */
function stand(ms = 120): Act {
  return { name: `stand(${ms})`, step: ({ body, ms: t }) => ({ stick: REST, done: t >= ms && !!body?.ground }) };
}

/** Set the pole: flips if it is the other one. */
function pole(p: Pole): Act {
  return {
    name: `pole(${p})`,
    step: ({ room, id }) => {
      if (room.poles[id] !== p) room.flip(id);
      return { stick: REST, done: room.poles[id] === p };
    },
  };
}

/** Hop with the stick pushed up and `dir` sideways; keep `dir` held until standing again. */
function hop(dir = 0, sideways = dir): Act {
  return {
    name: `hop(${dir})`,
    step: ({ body, memo, ms }) => {
      if (!body) return { stick: REST, done: false };
      if (!memo.up) {
        memo.up = true;
        return { stick: { x: dir, y: -1 }, done: false };
      }
      if (!body.ground) memo.flew = true;
      if (memo.flew && body.ground) return { stick: REST, done: true };
      // A hop that never left the ground (blocked) is over after a moment.
      if (!memo.flew && ms > 300) return { stick: REST, done: true };
      return { stick: { x: sideways, y: 0 }, done: false };
    },
  };
}

/** Push the stick up once with `dir` sideways; over as soon as the body is off the ground. */
function leap(dir = 0): Act {
  return {
    name: `leap(${dir})`,
    step: ({ body, memo, ms }) => {
      if (!body) return { stick: REST, done: false };
      if (!memo.up) {
        memo.up = true;
        return { stick: { x: dir, y: -1 }, done: false };
      }
      return { stick: { x: dir, y: 0 }, done: !body.ground || ms > 400 };
    },
  };
}

/** Steer toward column `x` (in the air or not) until the body's centre is past it. */
function steerTo(x: number): Act {
  return {
    name: `steerTo(${x})`,
    step: ({ body, memo }) => {
      if (!body) return { stick: REST, done: false };
      if (memo.dir === undefined) memo.dir = Math.sign(x * TILE - body.x) || 1;
      const dir = memo.dir as number;
      return { stick: { x: dir, y: 0 }, done: (body.x - x * TILE) * dir >= 0 };
    },
  };
}

/** Do nothing with the stick until standing on something. */
function land(): Act {
  return { name: 'land', step: ({ body, ms }) => ({ stick: REST, done: !!body?.ground && ms > 50 }) };
}

/** Hold the stick for `ms`. */
function hold(stick: Stick, ms: number): Act {
  return { name: `hold(${stick.x},${stick.y})`, step: ({ ms: t }) => ({ stick, done: t >= ms }) };
}

/** Steer with `dir` until standing (after being carried by a force). */
function ride(dir: number, minMs = 100): Act {
  return {
    name: `ride(${dir})`,
    step: ({ body, ms, memo }) => {
      if (!body) return { stick: REST, done: false };
      if (!body.ground) memo.flew = true;
      return { stick: { x: dir, y: 0 }, done: ms >= minMs && !!memo.flew && body.ground };
    },
  };
}

/** Stand still until something is true. */
function until(name: string, test: (room: Room) => boolean): Act {
  return { name, step: ({ room }) => ({ stick: REST, done: test(room) }) };
}

class PilotError extends Error {}

/** Drives a room's members with scripted acts. */
function pilot(room: Room, options: { beatLimitMs?: number; log?: boolean; falls?: boolean } = {}) {
  const sticks = new Map<string, Stick>();
  const events: RoomEvent[] = [];
  const reader = { stick: (id: string) => sticks.get(id) ?? REST, awake: () => true };
  let time = 0;
  const trace: string[] = [];
  const where = (): string =>
    [
      ...room.members.map((id) => {
        const b = room.body(id);
        const at = b ? `${(b.x / TILE).toFixed(1)},${(b.y / TILE).toFixed(1)}${b.ground ? 'g' : 'a'}` : 'gone';
        return `${id}@${at}(${room.poles[id]})`;
      }),
      ...room.crates().map(({ body: b }) => `${b.id}@${(b.x / TILE).toFixed(1)},${(b.y / TILE).toFixed(1)}${b.ground ? 'g' : 'a'}`),
    ].join(' ');
  let label = '';
  const step = (): void => {
    const got = room.update(reader, STEP_MS);
    events.push(...got);
    time += STEP_MS;
    for (const e of got) if (e.type !== 'sound') trace.push(`${Math.round(time)} ${JSON.stringify(e)}`);
    // A scripted solve never drops anyone: a fall means the script or the tuning is off.
    const fell = got.find((e) => e.type === 'fell');
    if (fell && options.falls !== true) throw new PilotError(`${label}: ${JSON.stringify(fell)} | ${where()}\n${trace.join('\n')}`);
    if (Math.round(time) % 250 < STEP_MS) trace.push(`${Math.round(time)} ${where()}`);
    if (trace.length > 160) trace.splice(0, trace.length - 160);
  };
  return {
    room,
    events,
    get time() {
      return time;
    },
    /** Runs one beat: each listed member works through their acts; the others stand. */
    beat(acts: Record<number, Act[]>, name = ''): void {
      label = name;
      const queues = new Map<string, { list: Act[]; ms: number; memo: Record<string, unknown> }>();
      for (const [i, list] of Object.entries(acts)) {
        const id = room.members[Number(i)];
        if (id !== undefined && list.length > 0) queues.set(id, { list: [...list], ms: 0, memo: {} });
      }
      const limit = options.beatLimitMs ?? 12_000;
      let spent = 0;
      while ([...queues.values()].some((q) => q.list.length > 0)) {
        if (room.cleared) return;
        if (spent > limit) {
          const stuck = [...queues.entries()].filter(([, q]) => q.list.length > 0).map(([id, q]) => `${id}:${q.list[0]!.name}`);
          const tail = options.log ? `\n${trace.join('\n')}` : '';
          throw new PilotError(`beat ${label} stuck after ${limit} ms: ${stuck.join(' ')} | ${where()}${tail}`);
        }
        for (const id of room.members) {
          const q = queues.get(id);
          const act = q?.list[0];
          if (!q || !act) {
            sticks.set(id, REST);
            continue;
          }
          const r = act.step({ room, id, body: room.body(id), ms: q.ms, memo: q.memo });
          sticks.set(id, r.stick ?? REST);
          q.ms += STEP_MS;
          if (r.done) {
            q.list.shift();
            q.ms = 0;
            q.memo = {};
          }
        }
        step();
        spent += STEP_MS;
      }
    },
    /** Lets the room run with everyone standing. */
    wait(ms: number): void {
      for (const id of room.members) sticks.set(id, REST);
      for (let t = 0; t < ms && !room.cleared; t += STEP_MS) step();
    },
  };
}

/** The kit's core is merged: its levels parse. Until then these tests wait. */
const kitReady = (() => {
  try {
    parseLevel(LEVELS[0]!, TILES);
    return true;
  } catch {
    return false;
  }
})();

type Run = ReturnType<typeof pilot>;
type Solve = (run: Run, room: Room, n: number) => void;

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
const other = (p: Pole): Pole => (p === 1 ? -1 : 1);

/** Everyone walks into the exit (centred on column `exitX`), side by side in the order they stand. */
function allHome(run: Run, n: number, exitX: number): void {
  const byX = range(0, n).sort((a, b) => run.room.body(run.room.members[a]!)!.x - run.room.body(run.room.members[b]!)!.x);
  const acts: Record<number, Act[]> = {};
  byX.forEach((i, k) => {
    const x = Math.min(exitX + 1.1, Math.max(exitX - 1.1, exitX + (k - (n - 1) / 2) * 0.8));
    acts[i] = [walkTo(x, 0.25), stand(200)];
  });
  run.beat(acts, 'home');
  run.wait(1500);
}

/** Sets members' poles: `who` gets `p`; everyone else listed in `rest` gets the other one. */
function poles(run: Run, who: number[], p: Pole, rest: number[] = []): void {
  const acts: Record<number, Act[]> = {};
  for (const i of who) acts[i] = [pole(p), stand(60)];
  for (const i of rest) acts[i] = [pole(other(p)), stand(60)];
  run.beat(acts, 'poles');
}

/**
 * Wall boost: everyone on `team` shares a pole; `who` stands against a wall
 * on its right at `wallX`, the `booster` just behind; `who` hops and rides the
 * push up the wall onto the top, then walks to `landX`.
 */
function wallBoost(run: Run, team: number[], booster: number, who: number, wallX: number, landX: number): void {
  poles(run, team, 1);
  run.beat({ [who]: [walkTo(wallX - 0.4, 0.05), stand()], [booster]: [walkTo(wallX - 1.2, 0.1), stand()] }, `boost ${who} lines up`);
  run.beat({ [who]: [hop(1), walkTo(landX), stand()] }, `boost ${who}`);
}

/**
 * Tow: the mates already across (`across`, the first of them at the lip as
 * the anchor) take one pole, the rest of the team the other; `who` walks to
 * `fromX` and hops toward the anchor, the mates behind pushing and the mates
 * across pulling. Then `who` stays at the lip as the next anchor and the old
 * anchor steps back to `parkX`.
 */
function tow(run: Run, across: number[], rest: number[], who: number, fromX: number, dir: number, parkX: number, anchorPole: Pole = -1, match = false): void {
  poles(run, across, anchorPole, rest);
  // The rest stand back a body or more, so the one towed doesn't carry a mate up on its shoulder.
  const back: Record<number, Act[]> = {};
  rest
    .filter((j) => j !== who)
    .forEach((j, k) => {
      back[j] = [walkTo(fromX - dir * (1.8 + k * 0.8), 0.15), stand()];
    });
  run.beat(back, `tow ${who}: the rest stand back`);
  run.beat({ [who]: [walkTo(fromX, 0.1), stand()] }, `tow ${who} lines up`);
  const anchor = across[0]!;
  const lip = run.room.body(run.room.members[anchor]!)!.x / TILE;
  run.beat({ [who]: [hop(dir), stand()] }, `tow ${who}`);
  // Landed: maybe take the anchors' pole, so an anchor that hops stepping back is not pulled off its feet.
  if (match) run.beat({ [who]: [pole(anchorPole), stand(60)] }, `tow ${who}: lands`);
  run.beat({ [anchor]: [walkTo(parkX, 0.1), stand()] }, `tow ${who}: anchor steps back`);
  run.beat({ [who]: [walkTo(lip, 0.15), stand()] }, `tow ${who}: new anchor`);
  across.unshift(who);
}

/** Fling: the team shares a pole; `flinger` stands behind `who` at the ledge; `who` hops off. */
function fling(run: Run, team: number[], flinger: number, who: number, edgeX: number, dir: number, landX: number): void {
  poles(run, team, 1);
  run.beat({ [who]: [walkTo(edgeX, 0.05), stand()], [flinger]: [walkTo(edgeX - dir * 0.8, 0.05), stand()] }, `fling ${who} lines up`);
  run.beat({ [who]: [hop(dir * 0.5), walkTo(landX), stand()] }, `fling ${who}`);
}

/**
 * The lifters (taking `pull`) stand back from the lip at `atX` and on, and
 * lift the crate up onto the pad at the lip, which clamps it and opens the gate.
 */
function lift(run: Run, room: Room, lifters: number[], pull: Pole, atX: number): void {
  poles(run, lifters, pull);
  const acts: Record<number, Act[]> = {};
  const x = (i: number): number => room.body(room.members[i]!)!.x;
  [...lifters].sort((a, b) => x(a) - x(b)).forEach((i, k) => {
    acts[i] = [walkTo(atX + k * 0.8, 0.1), stand()];
  });
  run.beat(acts, 'lifters');
  run.beat({ [lifters[0]!]: [until('crate clamped', () => room.crates()[0]!.body.pinned)] }, 'lift');
}

/** Member indexes from the right-most spawn to the left-most. */
const fromRight = (n: number): number[] => range(0, n).reverse();

/**
 * Hang: `who` takes the pole opposite the ceiling plates, hops under their
 * start at `fromX`, shuffles along to `toX`, then flips to drop, walks to
 * `parkX` and flips back there (so the next one across is pulled down to
 * them, not pushed back).
 */
function hang(run: Run, who: number, platePole: Pole, fromX: number, toX: number, parkX: number, flipBack = true): void {
  run.beat({ [who]: [pole(other(platePole)), walkTo(fromX, 0.1), stand()] }, `hang ${who} lines up`);
  const after = flipBack ? [pole(other(platePole))] : [];
  run.beat({ [who]: [leap(0), steerTo(toX), pole(platePole), land(), walkTo(parkX, 0.15), ...after, stand()] }, `hang ${who}`);
}

const SOLVES: Solve[] = [
  // 1 Step Up: wall boost the first up, who tows the rest.
  (run, _room, n) => {
    const order = fromRight(n);
    wallBoost(run, order, order[1]!, order[0]!, 13, 13.9);
    const up = [order[0]!];
    order.slice(1).forEach((i, k) => tow(run, up, order.filter((j) => !up.includes(j)), i, 12.6, 1, 16 + (n - k) * 0.9));
    allHome(run, n, 20.5);
  },
  // 2 Wide Gap: fling the first over; they tow the rest across.
  (run, _room, n) => {
    const order = fromRight(n);
    fling(run, order, order[1]!, order[0]!, 8.6, 1, 13.8);
    const over = [order[0]!];
    order.slice(1).forEach((i, k) => tow(run, over, order.filter((j) => !over.includes(j)), i, 8.6, 1, 15 + (n - k) * 0.9));
    allHome(run, n, 20.5);
  },
  // 3 Monkey Bars: hang along the - plates one at a time; at the shelf, wall boost and tow.
  (run, _room, n) => {
    const order = fromRight(n);
    order.forEach((i, k) => hang(run, i, -1, 4.4, 13.8, 17.6 - k * 0.8));
    wallBoost(run, order, order[1]!, order[0]!, 19, 19.9);
    const up = [order[0]!];
    order.slice(1).forEach((i, k) => tow(run, up, order.filter((j) => !up.includes(j)), i, 18.6, 1, 22.4 - k * 0.8));
    allHome(run, n, 21.5);
  },
  // 4 Crate Lift: be + and the + crate slides to the foot of the shelf; each one steps up off it
  // (those up top -, pulling them in); then two up top lift the crate onto the pad.
  (run, room, n) => {
    const order = fromRight(n);
    const crate = (): Body => room.crates()[0]!.body;
    poles(run, order, 1);
    run.beat({ [order[0]!]: [walkTo(9, 0.3), stand(), until('crate at the wall', () => crate().x > 10.3 * TILE)] }, 'crate to the wall');
    const up: number[] = [];
    order.forEach((i) => {
      poles(run, up, -1, order.filter((j) => !up.includes(j)));
      if (up.length > 0) run.beat({ [up[0]!]: [walkTo(14.8 + (up.length - 1) * 0.8, 0.15), stand()] }, 'step along');
      run.beat({ [i]: [walkTo(9.5, 0.15), stand()] }, `${i} to the crate`);
      run.beat({ [i]: [hop(1), walkTo(13.2, 0.15), stand()] }, `${i} boosted up`);
      up.unshift(i);
    });
    lift(run, room, up.slice(0, 2), -1, 12);
    allHome(run, n, 21.5);
  },
  // 5 Heavy Lift: the shelf's + face holds a - mate in front of it, but lets go at the lip, and a
  // crate never moves a mate: so a mate behind boosts the first one up (all -). Up top (+), they and
  // the face lift the - crate onto the pad; then they tow the rest up, the face holding each on the way.
  (run, room, n) => {
    const order = fromRight(n);
    poles(run, order, -1);
    run.beat({ [order[0]!]: [walkTo(9.6, 0.05), stand()], [order[1]!]: [walkTo(8.8, 0.05), stand()] }, 'boost lines up');
    run.beat({ [order[0]!]: [hop(1), walkTo(13.7, 0.15), stand()] }, 'boost');
    lift(run, room, [order[0]!], 1, 12.4);
    const up = [order[0]!];
    order.slice(1).forEach((i, k) => tow(run, up, order.filter((j) => !up.includes(j)), i, 9.6, 1, 15 + (n - k) * 0.9, 1, true));
    poles(run, up, -1);
    allHome(run, n, 21.5);
  },
  // 6 Tower: wall boost and tow onto the first shelf; hang under the + plates across the gap
  // (be -), drop off the end onto the pillar (be +); then wall boost and tow onto the top.
  (run, room, n) => {
    const order = fromRight(n);
    wallBoost(run, order, order[1]!, order[0]!, 6, 6.9);
    const up = [order[0]!];
    order.slice(1).forEach((i, k) => tow(run, up, order.filter((j) => !up.includes(j)), i, 5.6, 1, 9.6 - k * 0.8));
    // Across, right-most first.
    const x = (i: number): number => room.body(room.members[i]!)!.x;
    const onA = [...up].sort((a, b) => x(b) - x(a));
    // All - like the one hanging, so those still on the ledge push them on, never pull them back.
    poles(run, onA, -1);
    onA.forEach((i, k) => hang(run, i, 1, 10.5, 14.9, 18.4 - k * 0.8));
    const onB = [...onA];
    wallBoost(run, onB, onB[1]!, onB[0]!, 19, 19.9);
    const top = [onB[0]!];
    onB.slice(1).forEach((i, k) => tow(run, top, onB.filter((j) => !top.includes(j)), i, 18.6, 1, 22.6 - k * 0.8));
    allHome(run, n, 21.5);
  },
];

describe.skipIf(!kitReady)('Magnet Mates: every level can be solved', () => {
  for (const [li, solve] of SOLVES.entries()) {
    for (const n of [2, 3, 4]) {
      it(`level ${li + 1} with ${n}`, () => {
        const room = new Room(li, ids(n), 7);
        const run = pilot(room, { log: !!process.env.MM_TRACE });
        solve(run, room, n);
        expect(room.cleared, `not cleared: ${room.members.map((id) => `${id}@${((room.body(id)?.x ?? NaN) / TILE).toFixed(2)}${room.inside.has(id) ? ' in' : ''}`).join(' ')}`).toBe(true);
      });
    }
  }
});

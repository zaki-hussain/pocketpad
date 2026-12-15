// One round of Balloon Drift as a world, with no ctx: the shaft, the balloons,
// birds and stars, the climbing view, and everything that happens to a
// balloon. The host feeds it the sticks and Puffs and turns what comes back
// (pops, stars, sections, the sky, bumps) into sound, phones and points. The
// tests build and step it directly.
//
// The platform kit does the moving: balloons are free bodies with no gravity
// whose velocity this sets each step; the kit moves them against rock, sliding
// blocks, gusts and each other, and reports spikes, spike balls and birds as
// hazards. The camera is the kit's scroll camera, climbing at this round's pace.

import { STAGE_HEIGHT, TAU, clamp, createRandom } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import {
  addBody,
  addPlatform,
  aimPlatform,
  cameraBounds,
  createCamera,
  createWorld,
  getBody,
  getPlatform,
  holdInView,
  makeTileset,
  overlaps,
  parseLevel,
  playArea,
  removeBody,
  stepWorld,
  thingRect,
  thingsOf,
  tileAt,
  updateCamera,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, Level, Thing, World } from '../_platform-kit/index.ts';
import type { Scrap } from './art.ts';
import { COLS, WALL_COLS, planShaft, shaftSource, tierAt } from './levels.ts';
import type { ShaftPlan } from './levels.ts';
import {
  BIRD_SPEED,
  BODY_H,
  BODY_W,
  CEILING,
  CRUISE_Y,
  FINISH_STOP_Y,
  SKY_RISE,
  THORN_REACH,
  birdAt,
  bumpPush,
  canPuff,
  floatVelocity,
  paceAt,
  puffVelocity,
} from './rules.ts';
import type { PopCause } from './screens.ts';

/** The kit's own tiles are all this game needs. */
const TILES = makeTileset();
/** A bird's hazard box: smaller than its drawing, so a near miss is a miss. */
export const BIRD_W = 50;
export const BIRD_H = 30;
/** A star is taken by touching this square around its centre. */
export const STAR_BOX = 48;

export type BalloonPhase = 'up' | 'popped' | 'made';

export interface Balloon {
  readonly id: string;
  phase: BalloonPhase;
  /** Round time of the last Puff, and whether it still has to be applied. */
  lastPuff: number;
  puffQueued: boolean;
  /** Round time of the last star, for a happy face. */
  happyAt: number;
  poppedAt: number;
  cause: PopCause | null;
  /** A popped basket tumbling, or a balloon that made it rising away. */
  drift: { x: number; y: number; vx: number; vy: number; spin: number } | null;
  scraps: Scrap[];
  /** Spreads the bobs apart. */
  bob: number;
}

export interface Bird {
  id: string;
  x0: number;
  y0: number;
  min: number;
  max: number;
  dir: 1 | -1;
  speed: number;
  swoop: boolean;
  /** Which way it faces now, for drawing. */
  facing: 1 | -1;
}

export interface Star {
  thing: Thing;
  /** Round time it was taken; null while it is there. */
  takenAt: number | null;
}

export type DriftEvent =
  | { type: 'pop'; id: string; cause: PopCause }
  | { type: 'star'; id: string }
  /** A section climbed: these balloons were still up. */
  | { type: 'section'; ids: string[] }
  /** The view reached the sky: these balloons made it. */
  | { type: 'sky'; ids: string[] }
  | { type: 'bump'; closing: number };

export interface Drift {
  readonly round: number;
  readonly plan: ShaftPlan;
  readonly level: Level;
  readonly world: World;
  readonly cam: CameraState;
  readonly balloons: Map<string, Balloon>;
  readonly birds: Bird[];
  readonly stars: Star[];
  /** How many started: with one, nobody is waited for. */
  readonly size: number;
  /** Stage y balloons are held under: CEILING, or lower to clear a score strip of more rows. */
  readonly ceiling: number;
  /** The view's top at the start, and where it stops for the sky. */
  readonly startTop: number;
  readonly stopTop: number;
  sectionsDone: number;
  /** Round time, ms since GO. */
  ms: number;
  /** The view has reached the sky. */
  sky: boolean;
  readonly random: ReturnType<typeof createRandom>;
}

/** Stage pixels per world unit: the shaft fills the stage's width, so 1. */
function scaleOf(cam: CameraState): number {
  return cameraBounds(cam).h / STAGE_HEIGHT;
}

/**
 * Round `round` of a game with seed `seed`, for these players in seat order,
 * spread across the pad at cruising height. `plan` replaces the round's own
 * shaft (tests use chosen sections).
 */
export function createDrift(round: number, seed: number, ids: readonly string[], plan: ShaftPlan = planShaft(round, seed)): Drift {
  const level = parseLevel(shaftSource(plan, round), TILES);
  const world = createWorld(level, {
    seed: (seed + round * 7919) >>> 0 || 1,
    tuning: { gravity: 0, drag: 0, maxSpeed: 0, maxFall: 2400, bodyContact: 'soft' },
  });
  const cam = createCamera(world, { mode: 'scroll', axis: 'y', dir: -1, speed: 0, accel: 0 });
  const view = cameraBounds(cam);
  const k = scaleOf(cam);
  const left = WALL_COLS * level.tile;
  const width = (COLS - 2 * WALL_COLS) * level.tile;
  const balloons = new Map<string, Balloon>();
  ids.forEach((id, i) => {
    addBody(world, {
      id,
      x: left + ((i + 0.5) * width) / ids.length,
      y: view.y + CRUISE_Y * k,
      w: BODY_W,
      h: BODY_H,
      kind: 'other',
      control: 'free',
      tune: { gravity: 0 },
    });
    balloons.set(id, {
      id,
      phase: 'up',
      lastPuff: Number.NEGATIVE_INFINITY,
      puffQueued: false,
      happyAt: Number.NEGATIVE_INFINITY,
      poppedAt: 0,
      cause: null,
      drift: null,
      scraps: [],
      bob: i * 1.7,
    });
  });
  const drift: Drift = {
    round,
    plan,
    level,
    world,
    cam,
    balloons,
    birds: [],
    stars: thingsOf(level, 'star').map((thing) => ({ thing, takenAt: null })),
    size: ids.length,
    ceiling: ceilingFor(ids.length),
    startTop: view.y,
    stopTop: plan.finishY - FINISH_STOP_Y * k,
    sectionsDone: 0,
    ms: 0,
    sky: false,
    random: createRandom((seed * 31 + round) >>> 0),
  };
  for (const thing of thingsOf(level, 'bird')) drift.birds.push(makeBird(drift, thing));
  return drift;
}

/** Where balloons are held for `players` on the score strip, stage y. */
export function ceilingFor(players: number): number {
  return Math.max(CEILING, playArea({ players }).y);
}

/** A bird flies back and forth between the rock either side of it, at its tier's speed. */
function makeBird(d: Drift, thing: Thing): Bird {
  const blocks = (col: number): boolean => {
    const kind = tileAt(d.world, col, thing.row).kind;
    return kind === 'solid' || kind === 'hazard';
  };
  let lo = thing.col;
  while (lo > 0 && !blocks(lo - 1)) lo--;
  let hi = thing.col;
  while (hi < d.level.cols - 1 && !blocks(hi + 1)) hi++;
  const tile = d.level.tile;
  const min = lo * tile + BIRD_W / 2 + 8;
  const max = (hi + 1) * tile - BIRD_W / 2 - 8;
  const dir: 1 | -1 = Number(thing.props.dir) < 0 ? -1 : 1;
  const id = `bird:${thing.id}`;
  addPlatform(d.world, {
    id,
    x: thing.x - BIRD_W / 2,
    y: thing.y - BIRD_H / 2,
    w: BIRD_W,
    h: BIRD_H,
    kind: 'none',
    hazard: true,
    look: 'none',
    tag: 'bird',
    speed: 6000,
    waitMs: 0,
    running: false,
  });
  return {
    id,
    x0: clamp(thing.x, min, max),
    y0: thing.y,
    min,
    max,
    dir,
    speed: BIRD_SPEED[tierAt(d.plan, thing.y) - 1]!,
    swoop: thing.props.swoop === true,
    facing: dir,
  };
}

export function balloonBody(d: Drift, id: string): Body | undefined {
  return getBody(d.world, id);
}

/** Ids of the balloons still up, in the order they were given. */
export function upIds(d: Drift): string[] {
  return [...d.balloons.values()].filter((b) => b.phase === 'up').map((b) => b.id);
}

/** A Puff, if its cooldown allows: it bursts at the next step. */
export function puff(d: Drift, id: string): boolean {
  const b = d.balloons.get(id);
  if (!b || b.phase !== 'up' || d.sky || !canPuff(d.ms, b.lastPuff)) return false;
  b.lastPuff = d.ms;
  b.puffQueued = true;
  return true;
}

/** A kicked player: their balloon is gone at once. */
export function removeBalloon(d: Drift, id: string): void {
  if (!d.balloons.delete(id)) return;
  if (getBody(d.world, id)) removeBody(d.world, id);
}

/** How fast the view climbs now. */
export function paceOf(d: Drift): number {
  if (d.sky) return 0;
  return paceAt(d.round, d.ms, d.size >= 2 && upIds(d).length === 1);
}

/** The world rectangle the thorns cover: anything below its top is caught. */
export function thornLine(d: Drift): number {
  const view = cameraBounds(d.cam);
  return view.y + view.h - THORN_REACH * scaleOf(d.cam);
}

/** How far up the shaft the view is, 0 at the pad to 1 at the sky. */
export function progressOf(d: Drift): number {
  return clamp((d.startTop - cameraBounds(d.cam).y) / (d.startTop - d.stopTop || 1), 0, 1);
}

/** Where each section's line sits on the same 0..1 scale. */
export function sectionMarks(d: Drift): number[] {
  const k = scaleOf(d.cam);
  return d.plan.sections.map((s) => clamp((d.startTop + CRUISE_Y * k - s.top) / (d.startTop - d.stopTop || 1), 0, 1));
}

function pop(d: Drift, b: Balloon, cause: PopCause, out: DriftEvent[]): void {
  if (b.phase !== 'up') return;
  const body = getBody(d.world, b.id);
  b.phase = 'popped';
  b.poppedAt = d.ms;
  b.cause = cause;
  if (body) {
    b.drift = { x: body.x, y: body.y, vx: body.vx * 0.3, vy: -160, spin: 0 };
    b.scraps = Array.from({ length: 9 }, (_, i) => {
      const a = (i / 9) * TAU + d.random.float(-0.3, 0.3);
      const v = d.random.float(260, 520);
      return { x: body.x, y: body.y - 27, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, spin: d.random.float(-9, 9), size: d.random.float(9, 15) };
    });
    body.active = false;
  }
  out.push({ type: 'pop', id: b.id, cause });
}

/** Two balloons met: push them apart along the line between them. */
function bump(a: Body, b: Body, out: DriftEvent[]): void {
  const dx = b.x - a.x;
  const dy = (b.y - a.y) * 0.5;
  const len = Math.hypot(dx, dy) || 1;
  const nx = dx / len;
  const ny = dy / len;
  const { push, closing } = bumpPush(a, b, nx, ny);
  a.vx -= nx * push;
  a.vy -= ny * push * 0.5;
  b.vx += nx * push;
  b.vy += ny * push * 0.5;
  out.push({ type: 'bump', closing });
}

/**
 * One step of `dtMs`: float, steer and puff every balloon still up (`stick`
 * gives each one's stick, -1..1), fly the birds, step the kit's world and
 * camera, then pops, stars, sections and the sky, in that order.
 */
export function stepDrift(d: Drift, stick: (id: string) => number, dtMs: number): DriftEvent[] {
  const out: DriftEvent[] = [];
  if (d.sky) {
    idleDrift(d, dtMs);
    return out;
  }
  animateDrift(d, dtMs);
  const dt = dtMs / 1000;
  d.cam.speed = paceOf(d);
  const view = cameraBounds(d.cam);
  const k = scaleOf(d.cam);

  for (const b of d.balloons.values()) {
    if (b.phase !== 'up') continue;
    const body = getBody(d.world, b.id);
    if (!body) continue;
    const x = stick(b.id);
    let v = floatVelocity({ vx: body.vx, vy: body.vy }, x, (body.y - view.y) / k, d.cam.speed, d.ms, b.bob, dt);
    if (b.puffQueued) {
      v = puffVelocity(v, x);
      b.puffQueued = false;
    }
    body.vx = v.vx;
    body.vy = v.vy;
  }

  aimBirds(d);
  const events = stepWorld(d.world, dtMs);
  updateCamera(d.cam, d.world, [], dtMs);
  d.ms += dtMs;
  const floating = upIds(d)
    .map((id) => getBody(d.world, id))
    .filter((b): b is Body => b !== undefined && b.active);
  holdInView(d.cam, d.world, floating, { hold: true, margin: d.ceiling * k });

  for (const e of events) {
    if (e.type === 'hazard') {
      const b = d.balloons.get(e.body);
      if (!b) continue;
      const by = e.platform ? getPlatform(d.world, e.platform) : undefined;
      pop(d, b, by?.tag === 'bird' ? 'bird' : 'spikes', out);
    } else if (e.type === 'touch') {
      if (d.balloons.get(e.a)?.phase !== 'up' || d.balloons.get(e.b)?.phase !== 'up') continue;
      const a = getBody(d.world, e.a);
      const b = getBody(d.world, e.b);
      if (a && b) bump(a, b, out);
    }
  }

  // The thorns along the bottom of the view.
  const thorns = thornLine(d);
  for (const b of d.balloons.values()) {
    const body = getBody(d.world, b.id);
    if (b.phase === 'up' && body && body.y + body.h / 2 > thorns) pop(d, b, 'thorns', out);
  }

  // Stars: the first balloon (in seat order) to touch one takes it.
  for (const star of d.stars) {
    if (star.takenAt !== null) continue;
    const box = starBox(star);
    const taker = [...d.balloons.values()].find((b) => {
      const body = getBody(d.world, b.id);
      return b.phase === 'up' && body !== undefined && overlaps(body, box);
    });
    if (!taker) continue;
    star.takenAt = d.ms;
    taker.happyAt = d.ms;
    out.push({ type: 'star', id: taker.id });
  }

  // A section is climbed once cruising height passes its top.
  const cruise = cameraBounds(d.cam).y + CRUISE_Y * k;
  while (d.sectionsDone < d.plan.sections.length && cruise < d.plan.sections[d.sectionsDone]!.top) {
    d.sectionsDone += 1;
    out.push({ type: 'section', ids: upIds(d) });
  }

  // The sky: the view stops, and everyone still up has made it.
  if (cameraBounds(d.cam).y <= d.stopTop && upIds(d).length > 0) {
    d.sky = true;
    d.cam.speed = 0;
    const ids = upIds(d);
    for (const id of ids) {
      const b = d.balloons.get(id)!;
      const body = getBody(d.world, id);
      b.phase = 'made';
      b.happyAt = d.ms;
      if (body) {
        b.drift = { x: body.x, y: body.y, vx: body.vx * 0.5, vy: Math.min(body.vy, -200), spin: 0 };
        body.active = false;
      }
    }
    out.push({ type: 'sky', ids });
  }
  return out;
}

/** The square a balloon must touch to take a star. */
export function starBox(star: Star): Rect {
  const r = thingRect(star.thing);
  return { x: r.x + (r.w - STAR_BOX) / 2, y: r.y + (r.h - STAR_BOX) / 2, w: STAR_BOX, h: STAR_BOX };
}

function aimBirds(d: Drift): void {
  for (const bird of d.birds) {
    const at = birdAt(bird, d.ms);
    bird.facing = at.dir;
    const platform = getPlatform(d.world, bird.id);
    if (platform) aimPlatform(platform, at.x - BIRD_W / 2, at.y - BIRD_H / 2);
  }
}

/**
 * A step once the round is over (every balloon popped, or the sky): the view
 * stands still, but birds, spike balls and sliders keep going, and baskets
 * keep tumbling, until the next round.
 */
export function idleDrift(d: Drift, dtMs: number): void {
  animateDrift(d, dtMs);
  aimBirds(d);
  stepWorld(d.world, dtMs);
  d.ms += dtMs;
}

/** Moves tumbling baskets, scraps and balloons rising away. */
export function animateDrift(d: Drift, dtMs: number): void {
  const dt = dtMs / 1000;
  for (const b of d.balloons.values()) {
    const m = b.drift;
    if (m && b.phase === 'popped') {
      m.vy = Math.min(m.vy + 2200 * dt, 1600);
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.spin += dt * 3 * (m.vx < 0 ? -1 : 1);
    } else if (m && b.phase === 'made') {
      m.vy = Math.max(m.vy - 900 * dt, -SKY_RISE * 1.6);
      m.vx *= Math.exp(-2 * dt);
      m.x += m.vx * dt;
      m.y += m.vy * dt;
    }
    for (const sc of b.scraps) {
      sc.vy += 900 * dt;
      sc.vx *= Math.exp(-1.5 * dt);
      sc.x += sc.vx * dt;
      sc.y += sc.vy * dt;
    }
  }
}

// One cave being dived. The platform kit runs the world (rock, currents,
// jellies, the divers' bodies) and the scrolling camera; this adds Bubble
// Dive's own rules on top: buoyancy from holding, divers swimming at the
// cave's pace, streams that follow the pace, pops (stings and pins), spilled
// pearls, pickups, clams and sleeping bubbles.
//
// No ctx: the host says who is holding, steps it once per update, and hears
// back through the events each step returns. Tests build and step it directly.
//
// The cave is drawn into caveViewport(): its water starts under the kit's play
// area (clear of the score strip however it wraps, and of the clock), so it is
// drawn a little smaller than 1:1, and its rock reaches up behind the strip.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, clamp } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { addBody, addForce, getBody, removeBody, teleport } from '../_platform-kit/bodies.ts';
import type { Body } from '../_platform-kit/bodies.ts';
import { cameraBounds, createCamera, holdInView, playArea, shakeCamera, updateCamera } from '../_platform-kit/camera.ts';
import type { CameraState } from '../_platform-kit/camera.ts';
import { parseLevel, thingsOf } from '../_platform-kit/level.ts';
import type { Level } from '../_platform-kit/level.ts';
import { createWorld, overlapsSolid, stepWorld, tileAt, worldRandom } from '../_platform-kit/world.ts';
import type { World, WorldEvent } from '../_platform-kit/world.ts';
import type { CurrentKind } from './caves.ts';
import { caveSource, caveTileset } from './caves.ts';
import {
  BIG_PEARL_VALUE,
  CEILING_ROOM,
  DIVER_BOX,
  EDGE_BACK,
  EDGE_FRONT,
  HOLD_LIFT,
  HOME_MAX,
  HOME_PULL,
  HOVER_MS,
  MAX_VERTICAL,
  PACE_ACCEL,
  PEARL_VALUE,
  POP_KNOCK_X,
  POP_KNOCK_Y,
  ROCK_BOTTOM_ROWS,
  SAFE_MS,
  SINK,
  SPILL,
  TILE_SIZE,
  TUMBLE_MS,
  WAKE_SAFE_MS,
  WATER_BOTTOM,
  WATER_DRAG,
  WATER_ROWS,
  WATER_TOP,
  clamOpen,
  inCrowd,
  mayTake,
  paceStart,
  spillPearls,
  startSlots,
  stepSpill,
  streamFlow,
  swimForce,
  taker,
} from './rules.ts';
import type { Clam, Pearl, PopReason, Reach } from './rules.ts';

/** What a diver brings into a cave. */
export interface DiverStart {
  id: PlayerId;
  /** Seat: order on screen and in dead heats. */
  index: number;
  pearls: number;
  clams: number;
  thefts: number;
  /** Disconnected at the start: it starts asleep. */
  asleep?: boolean;
}

export interface Diver {
  readonly id: PlayerId;
  readonly index: number;
  /** Total pearls, earlier caves included. */
  pearls: number;
  /** Gained in this cave, net of spills: the haul shown at its end. */
  cavePearls: number;
  clams: number;
  thefts: number;
  pops: number;
  /** Holding the zone this step. */
  holding: boolean;
  /** Waiting at GO for a first hold. */
  hovering: boolean;
  /** Where it hovers (at GO, and once the cave has ended), and its column on screen (world units from the view's left) it drifts back to. */
  homeY: number;
  homeX: number;
  asleep: boolean;
  /** Cave ms until which it has no control, and until which it cannot pop. */
  tumbleUntil: number;
  safeUntil: number;
  poppedAt: number;
  /** Ids of the zones it was in after the last step, to notice entering one. */
  zones: string[];
}

export type DiveEvent =
  | { type: 'pearl'; diver: PlayerId; value: number; big: boolean; from: PlayerId | null; x: number; y: number }
  | { type: 'pop'; diver: PlayerId; reason: PopReason; spilled: number; x: number; y: number }
  | { type: 'current'; diver: PlayerId; kind: CurrentKind }
  | { type: 'end' };

/** Hovering at GO: a spring to its starting height. */
const HOVER_SPRING = 30;
const HOVER_DAMP = 9;
/** Asleep bubbles drift towards the middle of the water at this rate, per second. */
const SLEEP_DRIFT = 1.2;
/** Spilled pearls this far behind the view are gone. */
const LOST_BEHIND = 200;
/** How long the camera shakes, in world units, when someone pops. */
const POP_SHAKE = 5;

/**
 * The stage rectangle a cave with `players` divers is drawn into, as wide as
 * the stage: the water starts CEILING_ROOM under the kit's play area (below the
 * score strip, however many rows it wraps to, and the round clock), and the
 * floor's last row ends at the bottom of the stage. The scroll camera fits the
 * level's height into it, so the rock above the water reaches up behind the
 * strip to the top of the stage (or past it).
 */
export function caveViewport(players: number): Rect {
  const water = playArea({ players, clock: true }).y + CEILING_ROOM;
  const zoom = (STAGE_HEIGHT - water) / ((WATER_ROWS + ROCK_BOTTOM_ROWS) * TILE_SIZE);
  const y = water - WATER_TOP * zoom;
  return { x: 0, y, w: STAGE_WIDTH, h: STAGE_HEIGHT - y };
}

const isCurrent = (tag: string): tag is CurrentKind => tag === 'forward' || tag === 'back' || tag === 'vent' || tag === 'draft';

export class Dive {
  readonly cave: number;
  readonly level: Level;
  readonly world: World;
  readonly camera: CameraState;
  /** Pearls that were always there (crowd pearls only with a crowd), then spilled ones. */
  readonly pearls: Pearl[] = [];
  readonly clams: Clam[] = [];
  private readonly divers = new Map<PlayerId, Diver>();
  /** World units inside the screen's trailing and leading edges where they push and hold divers. */
  readonly margin: { back: number; front: number };
  private nextPearl = 1;
  private ended = false;
  private resting = false;

  /** `viewport`: the stage rectangle it is drawn into; caveViewport() for this many divers by default. */
  constructor(cave: number, seed: number, starts: readonly DiverStart[], viewport: Rect = caveViewport(starts.length)) {
    this.cave = cave;
    this.level = parseLevel(caveSource(cave, seed), caveTileset());
    this.world = createWorld(this.level, { seed, tuning: { bodyContact: 'soft' } });
    this.camera = createCamera(this.world, { mode: 'scroll', axis: 'x', dir: 1, speed: paceStart(cave), accel: PACE_ACCEL, lead: 1, viewport });
    this.margin = { back: EDGE_BACK / this.camera.zoom, front: EDGE_FRONT / this.camera.zoom };

    for (const thing of thingsOf(this.level, 'pearl')) {
      if (!inCrowd(thing.props, starts.length)) continue;
      this.pearls.push({ id: this.nextPearl++, x: thing.x, y: thing.y, vx: 0, vy: 0, spilledBy: null, spilledAt: 0, resting: true, taken: false });
    }
    thingsOf(this.level, 'clam').forEach((thing, i) => {
      // Side by side, clams open in turn.
      this.clams.push({ id: i + 1, x: thing.x, y: thing.y + thing.h / 2, phase: (i * 1333) % 4000, taken: false });
    });

    const order = starts.slice().sort((a, b) => a.index - b.index);
    const slots = startSlots(order.length);
    order.forEach((s, i) => {
      const slot = slots[i]!;
      addBody(this.world, {
        id: s.id,
        x: slot.x,
        y: slot.y,
        w: DIVER_BOX,
        h: DIVER_BOX,
        kind: 'player',
        control: 'free',
        tune: { gravity: SINK, fallGravity: 1, maxFall: MAX_VERTICAL, maxRise: MAX_VERTICAL, drag: WATER_DRAG, maxSpeed: 0 },
      });
      this.divers.set(s.id, {
        id: s.id,
        index: s.index,
        pearls: s.pearls,
        cavePearls: 0,
        clams: s.clams,
        thefts: s.thefts,
        pops: 0,
        holding: false,
        hovering: true,
        homeY: slot.y,
        homeX: slot.x,
        asleep: false,
        tumbleUntil: 0,
        safeUntil: 0,
        poppedAt: -1e9,
        zones: [],
      });
      if (s.asleep) this.setAsleep(s.id, true);
    });
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /** Cave ms since GO. */
  get time(): number {
    return this.world.state.time;
  }

  /** The cave's pace now, units/s. */
  get pace(): number {
    return this.camera.speed;
  }

  get over(): boolean {
    return this.ended;
  }

  /** The cave has ended and its divers are resting: nothing more is taken or lost. */
  get rested(): boolean {
    return this.resting;
  }

  /** Stage px per world unit. */
  get zoom(): number {
    return this.camera.zoom;
  }

  /** How far the camera scrolls before the cave ends: all of it but the last view. */
  get travel(): number {
    return this.level.width - cameraBounds(this.camera).w;
  }

  diver(id: PlayerId): Diver | undefined {
    return this.divers.get(id);
  }

  /** In seat order. */
  list(): Diver[] {
    return [...this.divers.values()].sort((a, b) => a.index - b.index);
  }

  body(id: PlayerId): Body | undefined {
    return getBody(this.world, id);
  }

  /** The world rectangle on screen. */
  view(): Rect {
    return cameraBounds(this.camera);
  }

  // -------------------------------------------------------------------------
  // Players coming and going
  // -------------------------------------------------------------------------

  /** Kicked: gone at once, pearls and all. */
  remove(id: PlayerId): void {
    if (!this.divers.delete(id)) return;
    removeBody(this.world, id);
  }

  /**
   * Asleep: the bubble floats mid-water with the cave, through rock, and can
   * neither pop nor take pearls. Awake again: it carries on where it is, safe
   * for a moment, moved out to open water if rock is in the way; at GO or once
   * the cave has ended it hovers there like everyone else.
   */
  setAsleep(id: PlayerId, asleep: boolean): void {
    const d = this.divers.get(id);
    const body = getBody(this.world, id);
    if (!d || !body || d.asleep === asleep) return;
    d.asleep = asleep;
    d.holding = false;
    if (asleep) {
      body.active = false;
      body.vx = 0;
      body.vy = 0;
      return;
    }
    body.active = true;
    body.vx = this.pace;
    body.vy = 0;
    d.safeUntil = this.time + WAKE_SAFE_MS;
    if (overlapsSolid(this.world, body)) this.floatOut(body);
    d.hovering = this.resting || this.time < HOVER_MS;
    d.homeY = body.y;
  }

  /** The cave is over: the camera stops, everyone bobs where they are, and nobody takes or spills a pearl. */
  rest(): void {
    this.resting = true;
    this.camera.speed = 0;
    this.camera.accel = 0;
    for (const d of this.divers.values()) {
      d.hovering = true;
      d.homeY = getBody(this.world, d.id)?.y ?? d.homeY;
    }
  }

  // -------------------------------------------------------------------------
  // The step
  // -------------------------------------------------------------------------

  /** One fixed step. `holding(id)`: is that player's finger down? */
  step(holding: (id: PlayerId) => boolean, dtMs = STEP_MS): DiveEvent[] {
    const out: DiveEvent[] = [];
    const now = this.time;
    const dt = dtMs / 1000;
    const pace = this.pace;

    // Streams flow so a diver in one settles a set amount ahead of or behind the cave.
    for (const zone of this.world.state.zones) {
      if (zone.tag === 'forward') zone.flowX = streamFlow(pace, 1, dtMs);
      else if (zone.tag === 'back') zone.flowX = streamFlow(pace, -1, dtMs);
    }

    const left = cameraBounds(this.camera).x;
    for (const d of this.divers.values()) {
      const body = getBody(this.world, d.id);
      if (!body || d.asleep) continue;
      d.holding = !this.resting && holding(d.id);
      if (d.hovering && !this.resting && (d.holding || now >= HOVER_MS)) d.hovering = false;
      // Every diver swims along at the cave's pace by itself (making up for the
      // water's drag), easing back towards its own column on screen.
      const homing = this.resting ? 0 : clamp(HOME_PULL * (d.homeX - (body.x - left)), -HOME_MAX, HOME_MAX);
      addForce(body, swimForce(pace + homing, body.vx, dtMs), 0);
      if (d.hovering) addForce(body, 0, -SINK + HOVER_SPRING * (d.homeY - body.y) - HOVER_DAMP * body.vy);
      else if (d.holding && now >= d.tumbleUntil) addForce(body, 0, -HOLD_LIFT);
    }

    const events = stepWorld(this.world, dtMs);
    updateCamera(this.camera, this.world, [], dtMs);
    const awake = this.list()
      .filter((d) => !d.asleep)
      .map((d) => getBody(this.world, d.id))
      .filter((b): b is Body => !!b);
    const pinned = holdInView(this.camera, this.world, awake, { push: true, hold: true, margin: this.margin });
    const later = this.time;

    this.drift(dt);
    // Once the cave has ended its totals are kept: nothing more is taken or lost.
    if (!this.resting) {
      this.noticeCurrents(out);
      this.pops(events, pinned, later, out);
    }
    this.moveSpills(dt);
    if (!this.resting) this.pickups(later, out);

    const view = cameraBounds(this.camera);
    if (!this.ended && !this.resting && view.x + view.w >= this.level.width) {
      this.ended = true;
      out.push({ type: 'end' });
    }
    return out;
  }

  /** Sleeping bubbles keep their place on screen and drift to the middle of the water. */
  private drift(dt: number): void {
    const view = cameraBounds(this.camera);
    const mid = (WATER_TOP + WATER_BOTTOM) / 2;
    for (const d of this.divers.values()) {
      if (!d.asleep) continue;
      const body = getBody(this.world, d.id);
      if (!body) continue;
      body.px = body.x;
      body.py = body.y;
      body.x = clamp(body.x + this.pace * dt, view.x + this.margin.back, view.x + view.w - this.margin.front);
      body.y += (mid - body.y) * Math.min(1, SLEEP_DRIFT * dt);
    }
  }

  private noticeCurrents(out: DiveEvent[]): void {
    for (const d of this.divers.values()) {
      const body = getBody(this.world, d.id);
      if (!body || d.asleep) continue;
      for (const id of body.zones) {
        if (d.zones.includes(id)) continue;
        const tag = this.world.state.zones.find((z) => z.id === id)?.tag ?? '';
        if (isCurrent(tag)) out.push({ type: 'current', diver: d.id, kind: tag });
      }
      d.zones = body.zones.slice();
    }
  }

  private pops(events: readonly WorldEvent[], pinned: readonly string[], now: number, out: DiveEvent[]): void {
    // A sting is anything hazardous touched this step: urchins and jellies.
    const stung = new Set<string>();
    for (const e of events) if (e.type === 'hazard') stung.add(e.body);
    for (const d of this.divers.values()) {
      const body = getBody(this.world, d.id);
      if (!body || d.asleep) continue;
      if (body.hazard) stung.add(d.id);
    }
    for (const id of pinned) {
      const d = this.divers.get(id);
      const body = getBody(this.world, id);
      if (!d || !body || d.asleep) continue;
      if (now >= d.safeUntil) this.pop(d, body, 'pinned', now, out);
      this.floatOut(body);
      stung.delete(id);
    }
    for (const id of stung) {
      const d = this.divers.get(id);
      const body = getBody(this.world, id);
      if (!d || !body || d.asleep || now < d.safeUntil) continue;
      this.pop(d, body, 'sting', now, out);
      body.vx = this.pace + POP_KNOCK_X;
      body.vy = POP_KNOCK_Y;
    }
  }

  private pop(d: Diver, body: Body, reason: PopReason, now: number, out: DiveEvent[]): void {
    const n = Math.min(SPILL, d.pearls);
    d.pearls -= n;
    d.cavePearls -= n;
    d.pops += 1;
    d.poppedAt = now;
    d.tumbleUntil = now + TUMBLE_MS;
    d.safeUntil = now + SAFE_MS;
    d.hovering = false;
    if (n > 0) {
      this.pearls.push(...spillPearls(n, body.x, body.y, d.id, now, this.nextPearl, worldRandom(this.world)));
      this.nextPearl += n;
    }
    shakeCamera(this.camera, POP_SHAKE);
    out.push({ type: 'pop', diver: d.id, reason, spilled: n, x: body.x, y: body.y });
  }

  /**
   * Moves a body pinned against rock (or woken inside it) to the nearest open
   * water ahead of it with room to go on: the fresh bubble floats it out.
   */
  private floatOut(body: Body): void {
    const view = cameraBounds(this.camera);
    const half = body.w / 2;
    const fits = (x: number, y: number): boolean =>
      y - half >= WATER_TOP &&
      y + half <= WATER_BOTTOM &&
      !overlapsSolid(this.world, body, { x: x - half, y: y - half, w: body.w, h: body.h }) &&
      !overlapsSolid(this.world, body, { x: x + TILE_SIZE - half, y: y - half, w: body.w, h: body.h });
    const baseX = Math.max(body.x, view.x + this.margin.back + half);
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (let dx = 0; dx <= 8; dx++) {
      for (let dy = -10; dy <= 10; dy++) {
        const x = baseX + dx * TILE_SIZE;
        const y = Math.round((body.y - TILE_SIZE / 2) / TILE_SIZE) * TILE_SIZE + TILE_SIZE / 2 + dy * TILE_SIZE;
        const dist = Math.hypot(dx * 1.5, dy);
        if (dist < bestD && fits(x, y)) {
          best = { x, y };
          bestD = dist;
        }
      }
    }
    if (best) teleport(body, best.x, best.y);
    body.vx = this.pace;
    body.vy = 0;
  }

  private moveSpills(dt: number): void {
    const view = cameraBounds(this.camera);
    const solid = (x: number, y: number): boolean => {
      const t = this.level.tile;
      return y < WATER_TOP || y > WATER_BOTTOM || tileAt(this.world, Math.floor(x / t), Math.floor(y / t)).kind === 'solid';
    };
    for (let i = this.pearls.length - 1; i >= 0; i--) {
      const p = this.pearls[i]!;
      if (p.spilledBy === null) continue;
      if (p.taken || p.x < view.x - LOST_BEHIND) {
        this.pearls.splice(i, 1);
        continue;
      }
      stepSpill(p, dt, solid);
    }
  }

  private pickups(now: number, out: DiveEvent[]): void {
    const reach: Reach[] = [];
    for (const d of this.divers.values()) {
      const body = getBody(this.world, d.id);
      if (body && !d.asleep) reach.push({ id: d.id, index: d.index, x: body.x, y: body.y, canTake: true });
    }
    if (reach.length === 0) return;
    const view = cameraBounds(this.camera);
    const near = (x: number): boolean => x > view.x - TILE_SIZE && x < view.x + view.w + TILE_SIZE;
    for (const p of this.pearls) {
      if (p.taken || !near(p.x)) continue;
      const who = taker(p.x, p.y, reach, (r) => mayTake(p, r.id, now));
      if (!who) continue;
      p.taken = true;
      const d = this.divers.get(who.id)!;
      d.pearls += PEARL_VALUE;
      d.cavePearls += PEARL_VALUE;
      const from = p.spilledBy !== null && p.spilledBy !== who.id ? p.spilledBy : null;
      if (from !== null) d.thefts += 1;
      out.push({ type: 'pearl', diver: who.id, value: PEARL_VALUE, big: false, from, x: p.x, y: p.y });
    }
    for (const c of this.clams) {
      if (c.taken || !near(c.x) || !clamOpen(c, now)) continue;
      const y = clamPearlY(c);
      const who = taker(c.x, y, reach);
      if (!who) continue;
      c.taken = true;
      const d = this.divers.get(who.id)!;
      d.pearls += BIG_PEARL_VALUE;
      d.cavePearls += BIG_PEARL_VALUE;
      d.clams += 1;
      out.push({ type: 'pearl', diver: who.id, value: BIG_PEARL_VALUE, big: true, from: null, x: c.x, y });
    }
  }
}

/** Where a clam's big pearl sits: just above the floor it rests on. */
export function clamPearlY(clam: Clam): number {
  return clam.y - TILE_SIZE / 2;
}

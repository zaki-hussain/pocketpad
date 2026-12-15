// One round of Bounce Ball: the course, the balls on it, and the rules the
// game adds on top of the platform kit. No ctx: the host feeds it presses,
// releases and steps, and hears back through the events step() returns, so
// tests can play a round directly.
//
// What the kit does: gravity, collisions with slabs and shelves, crumbling and
// regrowing tiles (by tile type), moving slabs, the scrolling camera and its
// trailing edge, catching up with a leader. What this adds: charging and leaping, a whole slab going at
// once, moving slabs crumbling too, boings off heads, bouncing off the view's
// right edge and off slab sides, falls and hearts, bubble pads to drop back in
// on, and sleep bubbles for phones that dropped out.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { STEP_MS } from '../../sdk/helpers.ts';
import type { Body, CameraState, Cell, ContactMode, Level, Thing, World } from '../_platform-kit/index.ts';
import {
  TILE,
  addBody,
  addPlatform,
  bodiesIn,
  cameraBounds,
  createCamera,
  createWorld,
  crumbleTile,
  fillTiles,
  getBody,
  getPlatform,
  holdInView,
  launch,
  makeTileset,
  moveBody,
  overlapsSolid,
  parseLevel,
  playArea,
  removeBody,
  removePlatform,
  stepWorld,
  teleport,
  thingsOf,
  tileAt,
  updateCamera,
} from '../_platform-kit/index.ts';
import type { Slab } from './course.ts';
import { LEDGE_GOES, TILES, courseSource, findSlabs } from './course.ts';
import {
  BALL_SIZE,
  BOING_KEEP,
  BOING_LEAST,
  BOING_MIN,
  BUMPER_KEEP,
  CATCH_UP_MAX,
  CRUMBLE_MS,
  EDGE_BACK,
  FULL_CHARGE_MS,
  GRAVITY,
  HEARTS,
  LATE_RELEASE_MS,
  MAX_FALL,
  PAD_ACROSS,
  PAD_GAP,
  PAD_MS,
  PAD_ROWS,
  PAD_SPOTS,
  PAD_TILES,
  REGROW_MS,
  RESPAWN_DELAY_MS,
  SAFE_MS,
  SCROLL_ACCEL,
  SCROLL_LEAD,
  SCROLL_MAX,
  SCROLL_START,
  SIDE_KEEP,
  START_HOLD_MS,
  STRIP_CELL,
  UPPER_TIER_FROM,
  chargeOf,
  leapFor,
} from './tuning.ts';

export interface Ball {
  readonly id: PlayerId;
  hearts: number;
  /** Out of the round: no hearts left. */
  out: boolean;
  /** Round ms it went out. */
  outAt: number;
  /** Its phone dropped out: it floats in a bubble, losing nothing. */
  sleeping: boolean;
  /** Where across the view (0..1) its bubble floats. */
  sleepAcross: number;
  /** Round ms it fell out of sight; null while in play. */
  fellAt: number | null;
  /** See-through until then, after dropping back in. */
  safeUntil: number;

  // --- The charge ---
  /** The phone's zone is held down. */
  holding: boolean;
  /** Round ms the hold began. */
  downAt: number;
  /** Round ms the charge began: at the press on the ground, or at touchdown. Null: not charging. */
  chargeFrom: number | null;
  /** The full-charge buzz has gone for this charge. */
  fullSent: boolean;

  // --- For the drawing ---
  /** Round ms of its last leap, and how charged it was. */
  leapAt: number;
  leapCharge: number;
  /** Round ms someone boinged off its head. */
  squashedAt: number;
  /** The head it last boinged off: once per head until it lands on something else. */
  boingedOn: string | null;
  /** Round ms it hit the bumper. */
  bumpedAt: number;

  // --- This round's score and stats ---
  /** Slabs (and moving slabs) it has landed on. */
  readonly landed: Set<string>;
  points: number;
  boings: number;
  /** Longest leap this round, in tiles. */
  longest: number;
  /** Where its current leap left from; null when not leaping. */
  leapFromX: number | null;
  /** How far the view's edges have moved it since then: not its own leap. */
  shoved: number;
}

export type RoundEvent =
  /** The charge is full: buzz the phone. */
  | { type: 'full'; id: PlayerId }
  /** Landed on a slab, a shelf, a moving slab or a pad. `fresh`: leapt onto a slab it had not landed on before, a point. */
  | { type: 'land'; id: PlayerId; speed: number; fresh: boolean; leap: number }
  /** Bounced off `on`'s head. */
  | { type: 'boing'; id: PlayerId; on: PlayerId; speed: number }
  | { type: 'bumper'; id: PlayerId }
  /** A slab (or moving slab, `mover`) dropped: crumbs fall from its cells. */
  | { type: 'crumble'; slab: string; cells: Cell[]; mover: Rect | null }
  | { type: 'regrow'; cells: Cell[]; mover: string | null }
  /** Fell out of sight; `hearts` left, 0 is out. */
  | { type: 'fall'; id: PlayerId; hearts: number }
  /** Dropped back in on a bubble pad. */
  | { type: 'back'; id: PlayerId }
  /** The start ledges began to shake. */
  | { type: 'ledge' };

/** A bubble pad: a one-way kit platform drawn by the game. */
export interface Pad {
  id: string;
  owner: PlayerId;
  /** Round ms it was made and when it pops. */
  at: number;
  until: number;
  rect: Rect;
}

/** A moving slab's crumble, run by the game (the kit crumbles tiles, not movers). */
export interface MoverCrumble {
  at: number;
  goneAt: number | null;
}

export interface RoundOptions {
  /** The course seed. */
  seed: number;
  /** Who plays, in seat order. */
  players: readonly PlayerId[];
  /** Turns which spawn each seat gets, so a different seat starts at the back each round. */
  shift?: number;
  /** The stage rectangle the course is shown in. Default: courseArea for this many players. */
  viewport?: Rect;
}

/**
 * Where the course is shown on the TV: inside the TV-safe margin, clear of the
 * score strip however many rows it wraps to (cells with three hearts, and
 * points of `digits` characters) and of the round clock. The course's full
 * height fits it, so the zoom follows from its height.
 */
export function courseArea(players: number, digits = 2): Rect {
  const small = players > 8;
  const extra = Math.max(0, digits - 2) * (small ? STRIP_CELL.digitSmall : STRIP_CELL.digitFull);
  return playArea({ players, clock: true, cellWidth: (small ? STRIP_CELL.small : STRIP_CELL.full) + extra });
}

/** A bubble pad's thickness, and the air kept round a pad and the ball on it. */
const PAD_HEIGHT = TILE / 4;
const PAD_AIR = 8;

/** The kit tuning for every ball: a plain arc in the air, no running, a stop on landing. */
export const BALL_TUNING = {
  gravity: GRAVITY,
  fallGravity: 1,
  maxFall: MAX_FALL,
  runSpeed: 0,
  airAccel: 0,
  airDecel: 0,
  bounce: 0,
  bodyContact: 'none' as ContactMode,
};

/** Spawn indices for `count` players picked evenly from `of` spawns. */
export function spreadSpawns(count: number, of: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [Math.floor((of - 1) / 2)];
  return Array.from({ length: count }, (_, i) => Math.round((i * (of - 1)) / (count - 1)));
}

export class BounceRound {
  readonly world: World;
  readonly level: Level;
  readonly camera: CameraState;
  readonly balls = new Map<PlayerId, Ball>();
  readonly slabs: readonly Slab[];
  readonly pads = new Map<string, Pad>();
  readonly movers = new Map<string, MoverCrumble>();
  /** Cells that grew back, by cell index, and when: for the pop. */
  readonly regrownAt = new Map<number, number>();
  ledgesGone = false;
  private readonly slabByCell = new Map<number, Slab>();
  private padCount = 0;

  constructor(options: RoundOptions) {
    const players = options.players;
    this.level = parseLevel(courseSource(options.seed, players.length), makeTileset(TILES));
    this.world = createWorld(this.level, {
      seed: options.seed,
      tuning: BALL_TUNING,
      hooks: { contact: (a, b) => this.contact(a, b) },
    });
    const { cols, rows, cells, tiles } = this.level;
    this.slabs = findSlabs(cols, rows, (col, row) => {
      const tile = cells[row * cols + col]!;
      return { tile, tag: tiles.types[tile]?.tag };
    });
    for (const slab of this.slabs) {
      for (let c = 0; c < slab.cols; c++) this.slabByCell.set(slab.row * cols + slab.col + c, slab);
    }

    // Spawns: the lower ledge only for a small group; both ledges, lower first, for a crowd.
    const lower = thingsOf(this.level, 'spawn');
    const upper = thingsOf(this.level, 'spawn-up');
    const n = players.length;
    let spots: Thing[];
    if (n < UPPER_TIER_FROM || upper.length === 0) {
      spots = spreadSpawns(n, lower.length).map((i) => lower[i]!);
    } else {
      const low = Math.ceil(n / 2);
      spots = [...spreadSpawns(low, lower.length).map((i) => lower[i]!), ...spreadSpawns(n - low, upper.length).map((i) => upper[i]!)];
    }
    const shift = options.shift ?? 0;
    players.forEach((id, i) => {
      const spot = spots[(i + shift) % spots.length]!;
      addBody(this.world, { id, x: spot.x, y: spot.y + spot.h / 2 - BALL_SIZE / 2 - 1, w: BALL_SIZE, h: BALL_SIZE });
      this.balls.set(id, {
        id,
        hearts: HEARTS,
        out: false,
        outAt: 0,
        sleeping: false,
        sleepAcross: 0.5,
        fellAt: null,
        safeUntil: 0,
        holding: false,
        downAt: 0,
        chargeFrom: null,
        fullSent: false,
        leapAt: -1e9,
        leapCharge: 0,
        squashedAt: -1e9,
        boingedOn: null,
        bumpedAt: -1e9,
        landed: new Set(),
        points: 0,
        boings: 0,
        longest: 0,
        leapFromX: null,
        shoved: 0,
      });
    });

    this.camera = createCamera(this.world, {
      mode: 'scroll',
      viewport: options.viewport ?? courseArea(n),
      axis: 'x',
      dir: 1,
      speed: SCROLL_START,
      accel: SCROLL_ACCEL,
      maxSpeed: SCROLL_MAX,
      lead: SCROLL_LEAD,
    });
  }

  /** Round ms: the world's own clock. */
  get now(): number {
    return this.world.state.time;
  }

  body(id: PlayerId): Body | undefined {
    return getBody(this.world, id);
  }

  /** The slab a cell belongs to. */
  slabAt(col: number, row: number): Slab | undefined {
    return this.slabByCell.get(row * this.level.cols + col);
  }

  /** The world rectangle the view shows now. */
  view(): Rect {
    return cameraBounds(this.camera);
  }

  /** Still in the round: not out. Asleep or waiting to drop back in counts. */
  inPlay(): Ball[] {
    return [...this.balls.values()].filter((b) => !b.out);
  }

  awake(): Ball[] {
    return this.inPlay().filter((b) => !b.sleeping);
  }

  sleepers(): Ball[] {
    return this.inPlay().filter((b) => b.sleeping);
  }

  /** 0..1: how charged a ball is now, for the squash. */
  charge(id: PlayerId): number {
    const ball = this.balls.get(id);
    if (!ball || ball.chargeFrom === null) return 0;
    return chargeOf(this.now - ball.chargeFrom);
  }

  // --- The phone ------------------------------------------------------------------

  /** The zone went down. On the ground the charge starts now; in the air, at touchdown. */
  press(id: PlayerId): void {
    const ball = this.balls.get(id);
    if (!ball || ball.holding || ball.out || ball.sleeping) return;
    ball.holding = true;
    ball.downAt = this.now;
    ball.fullSent = false;
    const body = this.body(id);
    ball.chargeFrom = body?.active && body.ground ? this.now : null;
  }

  /**
   * The zone came up after `ms` held (the phone's own measure, so lag does not
   * change the leap). Returns the leap's charge, or null when nothing leapt.
   */
  release(id: PlayerId, ms: number): number | null {
    const ball = this.balls.get(id);
    if (!ball || !ball.holding) return null;
    ball.holding = false;
    const from = ball.chargeFrom;
    ball.chargeFrom = null;
    ball.fullSent = false;
    if (from === null || ball.out || ball.sleeping || ball.fellAt !== null) return null;
    const body = this.body(id);
    if (!body?.active) return null;
    if (!body.ground && body.airMs > LATE_RELEASE_MS) return null;
    // The part of the hold before the charge began (pressed in the air) does not count.
    const held = Number.isFinite(ms) && ms >= 0 ? ms - Math.max(0, from - ball.downAt) : this.now - from;
    const charge = chargeOf(held);
    const leap = leapFor(charge);
    launch(body, leap.vy, leap.vx);
    ball.leapFromX = body.x;
    ball.shoved = 0;
    ball.leapAt = this.now;
    ball.leapCharge = charge;
    return charge;
  }

  // --- Players coming and going ---------------------------------------------------

  /** The phone dropped out: into a sleep bubble where it is, losing nothing. */
  sleep(id: PlayerId): void {
    const ball = this.balls.get(id);
    if (!ball || ball.sleeping) return;
    ball.sleeping = true;
    ball.holding = false;
    ball.chargeFrom = null;
    const body = this.body(id);
    if (body?.active) {
      const view = this.view();
      ball.sleepAcross = Math.min(0.85, Math.max(0.15, (body.x - view.x) / view.w));
      body.active = false;
    }
  }

  /** Back: the bubble pops onto a bubble pad, or waits its turn for one like a fallen ball. */
  wake(id: PlayerId): RoundEvent[] {
    const ball = this.balls.get(id);
    if (!ball || !ball.sleeping) return [];
    ball.sleeping = false;
    if (ball.out) return [];
    ball.fellAt = this.now - RESPAWN_DELAY_MS;
    const back = this.dropIn(ball);
    return back ? [back] : [];
  }

  /** Kicked: gone at once. */
  remove(id: PlayerId): void {
    if (!this.balls.delete(id)) return;
    removeBody(this.world, id);
    for (const pad of [...this.pads.values()]) if (pad.owner === id) this.popPad(pad);
  }

  // --- The step ------------------------------------------------------------------

  step(dtMs = STEP_MS): RoundEvent[] {
    const events: RoundEvent[] = [];
    const now = this.now;

    if (!this.ledgesGone && now >= START_HOLD_MS) {
      this.ledgesGone = true;
      this.dropLedges();
      events.push({ type: 'ledge' });
    }

    for (const ball of this.balls.values()) {
      if (ball.fellAt === null || ball.sleeping || ball.out || now - ball.fellAt < RESPAWN_DELAY_MS) continue;
      const back = this.dropIn(ball);
      if (back) events.push(back);
    }
    for (const pad of [...this.pads.values()]) if (now >= pad.until) this.popPad(pad);
    this.tickMovers(now, events);

    // Charging: begins at touchdown if held in the air; lost if the ground went too long ago.
    for (const ball of this.balls.values()) {
      const body = this.body(ball.id);
      if (!body?.active) continue;
      body.tag = now < ball.safeUntil ? 'ghost' : '';
      if (ball.holding && ball.chargeFrom === null && body.ground) {
        ball.chargeFrom = now;
        ball.fullSent = false;
      }
      if (ball.chargeFrom !== null && !body.ground && body.airMs > LATE_RELEASE_MS) ball.chargeFrom = null;
      if (ball.chargeFrom !== null && !ball.fullSent && now - ball.chargeFrom >= FULL_CHARGE_MS) {
        ball.fullSent = true;
        events.push({ type: 'full', id: ball.id });
      }
    }

    const before = new Map<string, number>();
    for (const b of this.world.state.bodies) before.set(b.id, b.vx);

    const crumbled = new Map<string, Cell[]>();
    for (const e of stepWorld(this.world, dtMs)) {
      if (e.type === 'land') {
        const ball = this.balls.get(e.body);
        const body = this.body(e.body);
        if (!ball || !body) continue;
        if (e.on === 'body') {
          const other = e.id ? this.balls.get(e.id) : undefined;
          launch(body, Math.max(BOING_LEAST, e.speed * BOING_KEEP), before.get(e.body) ?? 0);
          ball.boings += 1;
          ball.boingedOn = e.id ?? null;
          if (other) other.squashedAt = this.now;
          events.push({ type: 'boing', id: ball.id, on: e.id ?? '', speed: e.speed });
          continue;
        }
        body.vx = 0;
        ball.boingedOn = null;
        if (e.on === 'platform' && e.id && this.pads.has(e.id)) {
          ball.leapFromX = null;
          events.push({ type: 'land', id: ball.id, speed: e.speed, fresh: false, leap: 0 });
          continue;
        }
        const ids: string[] = [];
        if (e.on === 'platform' && e.id) {
          if (!this.movers.has(e.id)) this.movers.set(e.id, { at: this.now, goneAt: null });
          ids.push(e.id);
        } else {
          for (const cell of e.cells) {
            const slab = this.slabAt(cell.col, cell.row);
            if (!slab || ids.includes(slab.id)) continue;
            if (slab.kind !== 'ledge') this.crumbleSlab(slab);
            ids.push(slab.id);
          }
        }
        // Only a leap scores: dropping off a popped pad or a fallen slab onto one below does not.
        const leapt = ball.leapFromX !== null;
        const fresh = leapt ? ids.filter((id) => !this.isLedge(id) && !ball.landed.has(id)) : [];
        for (const id of fresh) ball.landed.add(id);
        if (fresh.length > 0) ball.points += 1;
        // Its own flight only: what the view's edges pushed it does not count.
        const leap = ball.leapFromX === null ? 0 : Math.abs(body.x - ball.leapFromX - ball.shoved) / TILE;
        ball.leapFromX = null;
        if (leap > ball.longest) ball.longest = leap;
        events.push({ type: 'land', id: ball.id, speed: e.speed, fresh: fresh.length > 0, leap });
      } else if (e.type === 'crumbled') {
        const slab = this.slabAt(e.cell.col, e.cell.row);
        const key = slab?.id ?? `r${e.cell.row}c${e.cell.col}`;
        const list = crumbled.get(key) ?? [];
        list.push(e.cell);
        crumbled.set(key, list);
      } else if (e.type === 'restored') {
        this.regrownAt.set(e.cell.row * this.level.cols + e.cell.col, this.now);
        events.push({ type: 'regrow', cells: [e.cell], mover: null });
      } else if (e.type === 'out') {
        const ball = this.balls.get(e.body);
        if (ball && !ball.out && ball.fellAt === null && !ball.sleeping) events.push(this.fall(ball));
      }
    }
    for (const [slab, cells] of crumbled) events.push({ type: 'crumble', slab, cells, mover: null });

    // Held through a landing: the charge starts at touchdown.
    for (const ball of this.balls.values()) {
      if (!ball.holding || ball.chargeFrom !== null) continue;
      const body = this.body(ball.id);
      if (body?.active && body.ground) {
        ball.chargeFrom = this.now;
        ball.fullSent = false;
      }
    }

    // The view moves on; its trailing edge pushes balls along, its leading edge is a bumper.
    const live = this.world.state.bodies.filter((b) => b.active && this.balls.has(b.id));
    const xs = new Map(live.map((b) => [b.id, b.x]));
    updateCamera(this.camera, this.world, live, dtMs);
    // Never a jump: it glides after a ball out in front.
    const most = (CATCH_UP_MAX * dtMs) / 1000;
    if (this.camera.x - this.camera.px > most) this.camera.x = this.camera.px + most;
    for (const id of holdInView(this.camera, this.world, live, { push: true, margin: { back: EDGE_BACK } })) {
      const ball = this.balls.get(id);
      if (ball && !ball.out && ball.fellAt === null) events.push(this.fall(ball));
    }
    const view = this.view();
    const right = view.x + view.w;
    for (const body of live) {
      if (!body.active) continue;
      const ball = this.balls.get(body.id)!;
      const vx = before.get(body.id) ?? 0;
      if (body.x + body.w / 2 > right - 2) {
        moveBody(this.world, body, right - 2 - body.w / 2 - body.x, 0);
        if (!body.ground) {
          body.vx = -Math.abs(vx || body.vx) * BUMPER_KEEP;
          if (this.now - ball.bumpedAt > 200) events.push({ type: 'bumper', id: body.id });
          ball.bumpedAt = this.now;
        }
        continue;
      }
      // A slab's side bounces a ball in the air back the way it came.
      if (!body.ground && vx !== 0) {
        const side = vx > 0 ? 'right' : 'left';
        if (body.touches.some((t) => t.what !== 'body' && t.side === side)) body.vx = -vx * SIDE_KEEP;
      }
    }
    for (const body of live) {
      const ball = this.balls.get(body.id);
      if (ball && ball.leapFromX !== null) ball.shoved += body.x - (xs.get(body.id) ?? body.x);
    }
    return events;
  }

  // --- Inside ------------------------------------------------------------------

  /** How two balls meet: pass through, unless one drops onto the other's head from a real fall. */
  private contact(a: Body, b: Body): ContactMode {
    if (a.tag === 'ghost' || b.tag === 'ghost') return 'none';
    const top = a.y < b.y ? a : b;
    const low = top === a ? b : a;
    if (top.vy - low.vy < BOING_MIN) return 'none';
    // Once per head: dropping straight back onto it passes through.
    if (this.balls.get(top.id)?.boingedOn === low.id) return 'none';
    // Feet near the head, not side by side.
    if (top.y + top.h / 2 > low.y - low.h / 2 + top.h * 0.5) return 'none';
    return 'stand';
  }

  private isLedge(id: string): boolean {
    return this.slabs.some((s) => s.id === id && s.kind === 'ledge');
  }

  /** The whole slab starts to go when anyone lands on any of it. */
  private crumbleSlab(slab: Slab): void {
    const shaking = new Set(this.world.state.crumbling.map((c) => c.row * this.level.cols + c.col));
    for (let c = slab.col; c < slab.col + slab.cols; c++) {
      if (shaking.has(slab.row * this.level.cols + c)) continue;
      if (!tileAt(this.world, c, slab.row).crumble) continue;
      crumbleTile(this.world, c, slab.row);
    }
  }

  /** START_HOLD_MS after GO, both start ledges start to shake. */
  private dropLedges(): void {
    const { cols, cells, tiles } = this.level;
    for (const slab of this.slabs) {
      if (slab.kind !== 'ledge') continue;
      const name = tiles.types[cells[slab.row * cols + slab.col]!]!.name;
      const goes = LEDGE_GOES[name];
      if (!goes) continue;
      fillTiles(this.world, { col: slab.col, row: slab.row, cols: slab.cols, rows: 1 }, goes);
      for (let c = slab.col; c < slab.col + slab.cols; c++) crumbleTile(this.world, c, slab.row);
    }
  }

  /** Moving slabs shake, go see-through and pass everyone down, then come back. */
  private tickMovers(now: number, events: RoundEvent[]): void {
    for (const [id, m] of [...this.movers]) {
      const mover = getPlatform(this.world, id);
      if (!mover) {
        this.movers.delete(id);
        continue;
      }
      const rect = { x: mover.x, y: mover.y, w: mover.w, h: mover.h };
      if (m.goneAt === null && now - m.at >= CRUMBLE_MS.c) {
        m.goneAt = now;
        mover.kind = 'none';
        events.push({ type: 'crumble', slab: id, cells: [], mover: rect });
      } else if (m.goneAt !== null && now - m.goneAt >= REGROW_MS && bodiesIn(this.world, rect).length === 0) {
        mover.kind = 'solid';
        this.movers.delete(id);
        events.push({ type: 'regrow', cells: [], mover: id });
      }
    }
  }

  private fall(ball: Ball): RoundEvent {
    const body = this.body(ball.id);
    if (body) body.active = false;
    ball.chargeFrom = null;
    ball.leapFromX = null;
    ball.boingedOn = null;
    ball.hearts = Math.max(0, ball.hearts - 1);
    if (ball.hearts === 0) {
      ball.out = true;
      ball.outAt = this.now;
      ball.holding = false;
    } else {
      ball.fellAt = this.now;
    }
    return { type: 'fall', id: ball.id, hearts: ball.hearts };
  }

  /** Back in on a bubble pad in the left third of the view; null while every spot is taken (it tries again next step). */
  private dropIn(ball: Ball): RoundEvent | null {
    const body = this.body(ball.id);
    if (!body) return null;
    for (const pad of [...this.pads.values()]) if (pad.owner === ball.id) this.popPad(pad);
    const spot = this.padSpot(body);
    if (!spot) return null;
    const { x, top } = spot;
    const w = PAD_TILES * TILE;
    const h = PAD_HEIGHT;
    this.padCount += 1;
    const rect = { x: x - w / 2, y: top, w, h };
    const id = `pad-${this.padCount}`;
    addPlatform(this.world, { id, x: rect.x, y: rect.y, w, h, kind: 'oneway', look: 'none', tag: 'pad' });
    this.pads.set(id, { id, owner: ball.id, at: this.now, until: this.now + PAD_MS, rect });
    teleport(body, x, top - BALL_SIZE / 2 - 1);
    body.active = true;
    ball.fellAt = null;
    ball.safeUntil = this.now + SAFE_MS;
    ball.chargeFrom = null;
    ball.leapFromX = null;
    return { type: 'back', id: ball.id };
  }

  /**
   * The first free spot for a pad, by its centre and top: the lowest row first,
   * from a third of the way across back towards the trailing edge. Free: no
   * other pad, tile or solid moving slab where the pad and a ball on it go.
   */
  private padSpot(body: Body): { x: number; top: number } | null {
    const view = this.view();
    const w = PAD_TILES * TILE;
    for (const row of PAD_ROWS) {
      const top = row * TILE;
      for (let i = 0; i < PAD_SPOTS; i++) {
        const x = view.x + view.w * PAD_ACROSS - i * w * PAD_GAP;
        if (x - w / 2 < view.x + EDGE_BACK + BALL_SIZE) break;
        const room = { x: x - w / 2 - PAD_AIR, y: top - BALL_SIZE - PAD_AIR, w: w + 2 * PAD_AIR, h: BALL_SIZE + PAD_HEIGHT + 2 * PAD_AIR };
        if (this.padClear(body, room)) return { x, top };
      }
    }
    return null;
  }

  private padClear(body: Body, room: Rect): boolean {
    for (const p of this.pads.values()) {
      const r = p.rect;
      if (room.x < r.x + r.w + PAD_AIR && room.x + room.w > r.x - PAD_AIR && room.y < r.y + r.h && room.y + room.h > r.y - BALL_SIZE) return false;
    }
    const { tile } = this.level;
    for (let row = Math.floor(room.y / tile); row <= Math.floor((room.y + room.h) / tile); row++) {
      for (let col = Math.floor(room.x / tile); col <= Math.floor((room.x + room.w) / tile); col++) {
        if (tileAt(this.world, col, row).name !== 'empty') return false;
      }
    }
    return !overlapsSolid(this.world, body, room);
  }

  private popPad(pad: Pad): void {
    this.pads.delete(pad.id);
    removePlatform(this.world, pad.id);
  }
}

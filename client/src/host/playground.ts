// The lobby playground's world (PLAN 5.4): avatars that wander the lobby floor
// on their phone's little stick, bump softly into each other and knock a ball
// about. No scoring, no rules: something to do while everyone gathers.
//
// Pure: no DOM, no clock, no randomness. The floor view (floor.ts) feeds it
// sticks and the roster, steps it at 60 Hz and draws what it holds. Units are
// the floor's own pixels, x to the right and y down.
//
// A player who never touches the stick stands where they appeared. A player
// who stops drives no more and stands where they stopped; bumped out of place,
// they spring back to it, so nobody can be shoved around the room.

import type { PlayerId } from '../../../shared/protocol.ts';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** The avatar's drawing size (the side of its design box, as `drawAvatar` takes it). */
export const AVATAR_SIZE = 150;
/** Collision radius: a little inside the drawn body, so bumps look soft. */
export const BODY_RADIUS = 46;
export const BALL_RADIUS = 30;
/** Full stick, in floor pixels a second. */
export const MAX_SPEED = 380;
/** How quickly a body reaches the speed its stick asks for (per second). */
const RESPONSE = 9;
/** The pull back to where a body stands, and its damping (a soft spring). */
const HOME_PULL = 34;
const HOME_DAMP = 9;
/** Bumps keep a little of the closing speed, as a soft bounce. */
const BUMP_BOUNCE = 0.45;
/** An idle body is heavier than a driven one, so it only wobbles when bumped. */
const DRIVEN_MASS = 1;
const IDLE_MASS = 2.5;
const BALL_MASS = 0.32;
/** The ball rolls a while: its speed falls by this factor every second. */
const BALL_ROLL = 0.42;
const BALL_WALL_BOUNCE = 0.78;
const BALL_KICK_BOUNCE = 0.85;
/** A body walking into the ball adds this much, so even a slow touch moves it. */
const KICK_LIFT = 110;
const BALL_MAX_SPEED = 1150;
/** Closing speeds below these make no sound and no squash. */
const BUMP_MIN_SPEED = 70;
const KICK_MIN_SPEED = 90;
/** The same pair, or the same kicker, is heard at most this often (seconds). */
const EVENT_GAP = 0.28;
/** Below this speed a body that has stopped driving counts as standing. */
const REST_SPEED = 12;

/** Space kept clear around the walkable area: room for hats above and the name tag below. */
const MARGIN = { left: BODY_RADIUS + 26, right: BODY_RADIUS + 26, top: AVATAR_SIZE * 0.64, bottom: AVATAR_SIZE * 0.78 } as const;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface Body {
  readonly id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where it stands when nobody drives it: where it appeared, or where it last stopped. */
  homeX: number;
  homeY: number;
  /** The latest stick, each axis -1 to 1. */
  stickX: number;
  stickY: number;
  /** Being steered right now, or still gliding to a stop after it. */
  driven: boolean;
  /** False while the phone is away: no stick, and drawn asleep. */
  connected: boolean;
  /** Which way it faces: 1 right, -1 left. */
  facing: 1 | -1;
  /** Distance walked, for the bob of its step. */
  stride: number;
  /** Seconds since it appeared (it drops in), last bumped, and last kicked the ball. */
  age: number;
  sinceBump: number;
  sinceKick: number;
  /** The spawn spot it appeared at. */
  readonly spot: number;
}

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Distance rolled, for drawing it turning. */
  roll: number;
}

export type PlaygroundEvent =
  /** Two avatars bumped. `speed` is how fast they closed. */
  | { type: 'bump'; a: PlayerId; b: PlayerId; speed: number }
  /** An avatar knocked the ball. */
  | { type: 'kick'; id: PlayerId; speed: number };

export interface RosterEntry {
  id: PlayerId;
  connected: boolean;
}

export interface SyncResult {
  joined: PlayerId[];
  /** Who left, and where they were, so the floor can see them off. */
  left: Body[];
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Spawn spots in the order they are handed out: the middle first, then outwards, two rows. */
const SPOT_ORDER: ReadonlyArray<readonly [row: number, col: number]> = [
  [0, 2], [0, 3], [1, 2], [1, 3],
  [0, 1], [0, 4], [1, 1], [1, 4],
  [0, 0], [0, 5], [1, 0], [1, 5],
];

const pairKey = (a: PlayerId, b: PlayerId): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

export class Playground {
  width: number;
  height: number;
  readonly ball: Ball;
  private readonly list: Body[] = [];
  private readonly byId = new Map<PlayerId, Body>();
  /** Pairs touching after the last step, so a bump sounds once, when it starts. */
  private touching = new Set<string>();
  private readonly lastPair = new Map<string, number>();
  private clock = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.ball = { x: width / 2, y: this.walk().top + (this.walk().bottom - this.walk().top) * 0.5, vx: 0, vy: 0, roll: 0 };
  }

  /** Everyone on the floor, in the order they arrived. */
  get bodies(): readonly Body[] {
    return this.list;
  }

  body(id: PlayerId): Body | undefined {
    return this.byId.get(id);
  }

  /** Where a body's centre may go. */
  walk(): Bounds {
    return { left: MARGIN.left, top: MARGIN.top, right: this.width - MARGIN.right, bottom: this.height - MARGIN.bottom };
  }

  /** The floor changed size: keep everyone (and their homes) on it. */
  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const sx = width / this.width;
    const sy = height / this.height;
    this.width = width;
    this.height = height;
    for (const body of this.list) {
      body.x *= sx;
      body.y *= sy;
      body.homeX *= sx;
      body.homeY *= sy;
      this.keepIn(body);
    }
    this.ball.x *= sx;
    this.ball.y *= sy;
  }

  /** The centre of spawn spot `index` (0–11). */
  spot(index: number): { x: number; y: number } {
    const [row, col] = SPOT_ORDER[index % SPOT_ORDER.length]!;
    const walk = this.walk();
    const across = walk.right - walk.left;
    const down = walk.bottom - walk.top;
    return { x: walk.left + (across * (col + 0.5)) / 6, y: walk.top + down * (row === 0 ? 0.2 : 0.8) };
  }

  /**
   * Brings the floor in line with the room: newcomers appear at the first free
   * spot, in join order; players no longer in the room leave at once. Order is
   * kept as given, so the drawing order is stable.
   */
  sync(players: readonly RosterEntry[]): SyncResult {
    const present = new Set(players.map((p) => p.id));
    const left: Body[] = [];
    for (let i = this.list.length - 1; i >= 0; i--) {
      const body = this.list[i]!;
      if (present.has(body.id)) continue;
      this.list.splice(i, 1);
      this.byId.delete(body.id);
      left.push(body);
    }
    const joined: PlayerId[] = [];
    for (const player of players) {
      let body = this.byId.get(player.id);
      if (!body) {
        body = this.spawn(player.id);
        joined.push(player.id);
      }
      if (body.connected !== player.connected) {
        body.connected = player.connected;
        // A phone that went away can no longer let go of its stick.
        if (!player.connected) this.setStick(player.id, 0, 0);
      }
    }
    return { joined, left };
  }

  private spawn(id: PlayerId): Body {
    const at = this.freeSpot();
    const body: Body = {
      id,
      x: at.x,
      y: at.y,
      vx: 0,
      vy: 0,
      homeX: at.x,
      homeY: at.y,
      stickX: 0,
      stickY: 0,
      driven: false,
      connected: true,
      facing: at.x > this.width / 2 ? -1 : 1,
      stride: 0,
      age: 0,
      sinceBump: Infinity,
      sinceKick: Infinity,
      spot: at.spot,
    };
    this.list.push(body);
    this.byId.set(id, body);
    return body;
  }

  /** The first spawn spot with nobody near it; failing that, the clearest place on the floor. */
  private freeSpot(): { x: number; y: number; spot: number } {
    const clear = (x: number, y: number): number => {
      let nearest = Math.hypot(x - this.ball.x, y - this.ball.y) - BALL_RADIUS + BODY_RADIUS;
      for (const body of this.list) nearest = Math.min(nearest, Math.hypot(x - body.x, y - body.y), Math.hypot(x - body.homeX, y - body.homeY));
      return nearest;
    };
    for (let i = 0; i < SPOT_ORDER.length; i++) {
      const at = this.spot(i);
      if (clear(at.x, at.y) >= BODY_RADIUS * 2.2) return { ...at, spot: i };
    }
    const walk = this.walk();
    let best = { x: this.width / 2, y: (walk.top + walk.bottom) / 2, spot: -1 };
    let bestClear = -Infinity;
    const step = BODY_RADIUS;
    for (let y = walk.top; y <= walk.bottom; y += step) {
      for (let x = walk.left; x <= walk.right; x += step) {
        const c = clear(x, y);
        if (c > bestClear) {
          bestClear = c;
          best = { x, y, spot: -1 };
        }
      }
    }
    return best;
  }

  /** The latest stick for a player. Values are clamped to the unit circle. */
  setStick(id: PlayerId, x: number, y: number): void {
    const body = this.byId.get(id);
    if (!body) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) x = y = 0;
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    if (!body.connected) x = y = 0;
    body.stickX = x;
    body.stickY = y;
  }

  /** Every stick back to the middle. */
  clearSticks(): void {
    for (const body of this.list) {
      body.stickX = 0;
      body.stickY = 0;
    }
  }

  /** Everything stops where it is, at once: the floor is going away for a while. */
  halt(): void {
    for (const body of this.list) {
      body.vx = 0;
      body.vy = 0;
      if (!body.driven) continue;
      body.driven = false;
      body.homeX = body.x;
      body.homeY = body.y;
      this.settleHome(body);
    }
    this.ball.vx = 0;
    this.ball.vy = 0;
  }

  /** Moves the world on by `dt` seconds. Call with a fixed step (1/60). */
  step(dt: number): PlaygroundEvent[] {
    const events: PlaygroundEvent[] = [];
    if (!(dt > 0)) return events;
    this.clock += dt;
    const ease = 1 - Math.exp(-RESPONSE * dt);

    // Each body: steer toward its stick, or settle at home.
    for (const body of this.list) {
      body.age += dt;
      body.sinceBump += dt;
      body.sinceKick += dt;
      const steering = body.stickX !== 0 || body.stickY !== 0;
      if (steering) body.driven = true;
      if (body.driven) {
        body.vx += (body.stickX * MAX_SPEED - body.vx) * ease;
        body.vy += (body.stickY * MAX_SPEED - body.vy) * ease;
        body.homeX = body.x;
        body.homeY = body.y;
        // Let go and slowed to a stand: this is home now.
        if (!steering && Math.hypot(body.vx, body.vy) < REST_SPEED) {
          body.driven = false;
          body.vx = 0;
          body.vy = 0;
          this.settleHome(body);
        }
      } else {
        const ax = (body.homeX - body.x) * HOME_PULL - body.vx * HOME_DAMP;
        const ay = (body.homeY - body.y) * HOME_PULL - body.vy * HOME_DAMP;
        body.vx += ax * dt;
        body.vy += ay * dt;
        // Close enough and slow enough: at rest, exactly, so a still floor is truly still.
        if (Math.hypot(body.homeX - body.x, body.homeY - body.y) < 0.3 && Math.hypot(body.vx, body.vy) < 3) {
          body.x = body.homeX;
          body.y = body.homeY;
          body.vx = 0;
          body.vy = 0;
        }
      }
      const moved = Math.hypot(body.vx, body.vy) * dt;
      body.x += body.vx * dt;
      body.y += body.vy * dt;
      if (body.driven) body.stride += moved;
      if (body.driven && Math.abs(body.vx) > 20) body.facing = body.vx > 0 ? 1 : -1;
      this.keepIn(body);
    }

    this.collideBodies(events);
    this.moveBall(dt, events);
    return events;
  }

  /**
   * A body that stopped against someone standing still makes its home beside
   * them, not inside them, so neither has to lean on the other for ever.
   */
  private settleHome(body: Body): void {
    const reach = BODY_RADIUS * 2 + 0.5;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const other of this.list) {
        if (other === body || other.driven) continue;
        let dx = body.homeX - other.homeX;
        let dy = body.homeY - other.homeY;
        let d = Math.hypot(dx, dy);
        if (d >= reach) continue;
        if (d < 1e-6) {
          dx = body.x - other.x || 1;
          dy = body.y - other.y;
          d = Math.hypot(dx, dy);
        }
        body.homeX = other.homeX + (dx / d) * reach;
        body.homeY = other.homeY + (dy / d) * reach;
        moved = true;
      }
      const walk = this.walk();
      body.homeX = Math.min(walk.right, Math.max(walk.left, body.homeX));
      body.homeY = Math.min(walk.bottom, Math.max(walk.top, body.homeY));
      if (!moved) break;
    }
  }

  private keepIn(body: Body): void {
    const walk = this.walk();
    if (body.x < walk.left) {
      body.x = walk.left;
      if (body.vx < 0) body.vx = 0;
    } else if (body.x > walk.right) {
      body.x = walk.right;
      if (body.vx > 0) body.vx = 0;
    }
    if (body.y < walk.top) {
      body.y = walk.top;
      if (body.vy < 0) body.vy = 0;
    } else if (body.y > walk.bottom) {
      body.y = walk.bottom;
      if (body.vy > 0) body.vy = 0;
    }
    body.homeX = Math.min(walk.right, Math.max(walk.left, body.homeX));
    body.homeY = Math.min(walk.bottom, Math.max(walk.top, body.homeY));
  }

  private collideBodies(events: PlaygroundEvent[]): void {
    const now = new Set<string>();
    const reach = BODY_RADIUS * 2;
    for (let i = 0; i < this.list.length; i++) {
      const a = this.list[i]!;
      for (let j = i + 1; j < this.list.length; j++) {
        const b = this.list[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= reach) continue;
        if (d < 1e-6) {
          // Exactly on top of each other: part them along the line of arrival.
          dx = a.spot <= b.spot ? 1 : -1;
          dy = 0;
          d = 1e-6;
        }
        const nx = dx / d;
        const ny = dy / d;
        const ma = a.driven ? DRIVEN_MASS : IDLE_MASS;
        const mb = b.driven ? DRIVEN_MASS : IDLE_MASS;
        const wa = 1 / ma;
        const wb = 1 / mb;
        // Part them, the lighter one more.
        const overlap = reach - Math.min(d, reach);
        a.x -= nx * overlap * (wa / (wa + wb));
        a.y -= ny * overlap * (wa / (wa + wb));
        b.x += nx * overlap * (wb / (wa + wb));
        b.y += ny * overlap * (wb / (wa + wb));
        this.keepIn(a);
        this.keepIn(b);
        // A soft bounce on the closing speed.
        const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (closing > 0) {
          const impulse = ((1 + BUMP_BOUNCE) * closing) / (wa + wb);
          a.vx -= impulse * wa * nx;
          a.vy -= impulse * wa * ny;
          b.vx += impulse * wb * nx;
          b.vy += impulse * wb * ny;
        }
        const key = pairKey(a.id, b.id);
        now.add(key);
        if (!this.touching.has(key) && closing >= BUMP_MIN_SPEED && this.clock - (this.lastPair.get(key) ?? -Infinity) >= EVENT_GAP) {
          this.lastPair.set(key, this.clock);
          a.sinceBump = 0;
          b.sinceBump = 0;
          events.push({ type: 'bump', a: a.id, b: b.id, speed: closing });
        }
      }
    }
    this.touching = now;
    if (this.lastPair.size > 200) {
      for (const [key, at] of this.lastPair) if (this.clock - at > EVENT_GAP) this.lastPair.delete(key);
    }
  }

  private moveBall(dt: number, events: PlaygroundEvent[]): void {
    const ball = this.ball;
    // Avatars knock it.
    for (const body of this.list) {
      let dx = ball.x - body.x;
      let dy = ball.y - body.y;
      const reach = BODY_RADIUS + BALL_RADIUS;
      let d = Math.hypot(dx, dy);
      if (d >= reach) continue;
      if (d < 1e-6) {
        dx = 0;
        dy = 1;
        d = 1;
      }
      const nx = dx / d;
      const ny = dy / d;
      // The ball gives way, the avatar barely notices.
      ball.x = body.x + nx * reach;
      ball.y = body.y + ny * reach;
      const mb = body.driven ? DRIVEN_MASS : IDLE_MASS;
      const closing = (body.vx - ball.vx) * nx + (body.vy - ball.vy) * ny;
      if (closing <= 0) continue;
      const impulse = ((1 + BALL_KICK_BOUNCE) * closing) / (1 / mb + 1 / BALL_MASS);
      ball.vx += (impulse / BALL_MASS) * nx;
      ball.vy += (impulse / BALL_MASS) * ny;
      body.vx -= (impulse / mb) * nx;
      body.vy -= (impulse / mb) * ny;
      // Walking into it is a kick: a little extra, so a gentle touch still sends it.
      const pushing = body.stickX * nx + body.stickY * ny;
      if (pushing > 0) {
        ball.vx += nx * KICK_LIFT * pushing;
        ball.vy += ny * KICK_LIFT * pushing;
      }
      if (closing >= KICK_MIN_SPEED && body.sinceKick >= EVENT_GAP) {
        body.sinceKick = 0;
        events.push({ type: 'kick', id: body.id, speed: Math.hypot(ball.vx, ball.vy) });
      }
    }

    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > BALL_MAX_SPEED) {
      ball.vx *= BALL_MAX_SPEED / speed;
      ball.vy *= BALL_MAX_SPEED / speed;
    }
    const roll = Math.pow(BALL_ROLL, dt);
    ball.vx *= roll;
    ball.vy *= roll;
    if (Math.hypot(ball.vx, ball.vy) < 4) {
      ball.vx = 0;
      ball.vy = 0;
    }
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.roll += Math.hypot(ball.vx, ball.vy) * dt;

    // The walls: the ball keeps to the same floor the avatars walk on, with a
    // little more room at the top, where it rolls behind their feet.
    const walk = this.walk();
    const left = BALL_RADIUS + 8;
    const right = this.width - BALL_RADIUS - 8;
    const top = walk.top - AVATAR_SIZE * 0.2;
    const bottom = walk.bottom + BODY_RADIUS * 0.6;
    if (ball.x < left) {
      ball.x = left;
      ball.vx = Math.abs(ball.vx) * BALL_WALL_BOUNCE;
    } else if (ball.x > right) {
      ball.x = right;
      ball.vx = -Math.abs(ball.vx) * BALL_WALL_BOUNCE;
    }
    if (ball.y < top) {
      ball.y = top;
      ball.vy = Math.abs(ball.vy) * BALL_WALL_BOUNCE;
    } else if (ball.y > bottom) {
      ball.y = bottom;
      ball.vy = -Math.abs(ball.vy) * BALL_WALL_BOUNCE;
    }
  }

  /** The avatar under a floor point, if any (the topmost, as drawn). */
  hit(x: number, y: number): Body | undefined {
    let found: Body | undefined;
    for (const body of this.list) {
      // The drawn avatar: its body, and a little above for the hat.
      const dx = x - body.x;
      const dy = y - (body.y - AVATAR_SIZE * 0.08);
      if (Math.hypot(dx, dy * 0.85) > AVATAR_SIZE * 0.4) continue;
      if (!found || body.y > found.y) found = body;
    }
    return found;
  }
}

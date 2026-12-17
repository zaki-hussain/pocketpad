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
//
// The ball goes right up to the walls, as far as the avatars do; left resting
// against a wall it drifts back out onto the open floor, where someone can get
// behind it.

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
/** How far the ball's centre keeps inside the avatars' ground: negative, so its edge meets the same walls as theirs. */
const BALL_INSET = BALL_RADIUS - BODY_RADIUS;
/** A slow ball this close to a wall drifts back out (px, px/s², and below this speed, px/s). */
const WALL_BAND = 40;
const WALL_DRIFT = 90;
const DRIFT_BELOW = 40;
/** The ball's room has rounded corners of this radius, so a ball pushed into one rolls out along a wall. */
const CORNER_ROUND = BODY_RADIUS * 2;
/** Left against a wall by an avatar who has stopped there, the ball slips out along it at this speed (px/s). */
const SQUEEZE_SPEED = 220;
/** Closing speeds below these make no sound and no squash. */
const BUMP_MIN_SPEED = 70;
const KICK_MIN_SPEED = 90;
/** A kick is heard only when the ball really leaves faster: this much more speed away from the kicker. */
const KICK_GAIN = 120;
/** The same pair, or the same kicker, is heard at most this often (seconds). */
const EVENT_GAP = 0.28;
/** Below this speed a body that has stopped driving counts as standing. */
const REST_SPEED = 12;

/** Space kept clear around the walkable area: room for hats above and the name tag below. */
const MARGIN = { left: BODY_RADIUS + 26, right: BODY_RADIUS + 26, top: AVATAR_SIZE * 0.64, bottom: AVATAR_SIZE * 0.78 } as const;

/** A name tag's height (28 px type), and the least space kept between two tags side by side. */
export const TAG_HEIGHT = 42;
const TAG_GAP = 8;
/** How wide an avatar reads on the floor: the least room a spot gives, however short the name. */
const AVATAR_SPAN = AVATAR_SIZE * 0.8;
/** How far apart two newcomers' bodies must be. */
const SPAWN_CLEAR = BODY_RADIUS * 2.2;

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
  /** The spawn spot it appeared at (see `spot`), or -1 for the clearest place left. */
  readonly spot: number;
  /** How wide its name tag is drawn, in floor pixels (0 if unknown). */
  tag: number;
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
  /** How wide the player's name tag is drawn, so newcomers are placed where both tags can be read. */
  tag?: number;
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

/**
 * Spawn spots in the order they are tried: two rows of six, the middle first,
 * then outwards. Long names that would not fit side by side there take the
 * half-columns between, then a middle row. Rows are a fraction of the ground's
 * height; columns count sixths of its width (2.5 is the middle).
 */
const ROWS = [0.2, 0.8, 0.5] as const;
const SPOT_ORDER: ReadonlyArray<readonly [row: number, col: number]> = [
  [0, 2], [0, 3], [1, 2], [1, 3],
  [0, 1], [0, 4], [1, 1], [1, 4],
  [0, 0], [0, 5], [1, 0], [1, 5],
  [0, 2.5], [1, 2.5], [0, 1.5], [0, 3.5], [1, 1.5], [1, 3.5],
  [0, 0.5], [0, 4.5], [1, 0.5], [1, 4.5],
  [2, 2], [2, 3], [2, 1], [2, 4], [2, 0], [2, 5],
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

  /** Where the ball's centre may go: as far out as an avatar's body reaches. */
  ballRoom(): Bounds {
    const walk = this.walk();
    return { left: walk.left + BALL_INSET, top: walk.top + BALL_INSET, right: walk.right - BALL_INSET, bottom: walk.bottom - BALL_INSET };
  }

  /** Where a tag for a body at `x` is drawn: slid inward by a wall so it is never cut off. */
  tagCentre(x: number, tag: number): number {
    const half = tag / 2 + 6;
    if (half * 2 >= this.width) return this.width / 2;
    return Math.max(half, Math.min(this.width - half, x));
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
    this.keepBallIn();
  }

  /** The centre of spawn spot `index`: 0–11 are the two rows of six, the rest the spots between. */
  spot(index: number): { x: number; y: number } {
    const [row, col] = SPOT_ORDER[index % SPOT_ORDER.length]!;
    const walk = this.walk();
    const across = walk.right - walk.left;
    const down = walk.bottom - walk.top;
    return { x: walk.left + (across * (col + 0.5)) / 6, y: walk.top + down * ROWS[row as 0 | 1 | 2] };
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
        body = this.spawn(player.id, player.tag ?? 0);
        joined.push(player.id);
      } else if (player.tag !== undefined) {
        body.tag = player.tag;
      }
      if (body.connected !== player.connected) {
        body.connected = player.connected;
        // A phone that went away can no longer let go of its stick.
        if (!player.connected) this.setStick(player.id, 0, 0);
      }
    }
    return { joined, left };
  }

  private spawn(id: PlayerId, tag: number): Body {
    const at = this.freeSpot(tag);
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
      tag,
    };
    this.list.push(body);
    this.byId.set(id, body);
    return body;
  }

  /**
   * How well a newcomer with a `tag`-wide name tag fits at (x, y): 1 or more is
   * a clean fit, clear of everyone's body and the ball, and with its tag clear
   * of the tags beside it; less is a squeeze.
   */
  private fit(x: number, y: number, tag: number): number {
    let fit = (Math.hypot(x - this.ball.x, y - this.ball.y) - BALL_RADIUS + BODY_RADIUS) / SPAWN_CLEAR;
    const mine = Math.max(tag, AVATAR_SPAN);
    const tagX = this.tagCentre(x, mine);
    for (const body of this.list) {
      const theirs = Math.max(body.tag, AVATAR_SPAN);
      const need = (mine + theirs) / 2 + TAG_GAP;
      for (const [bx, by] of [
        [body.x, body.y],
        [body.homeX, body.homeY],
      ] as const) {
        fit = Math.min(fit, Math.hypot(x - bx, y - by) / SPAWN_CLEAR);
        if (Math.abs(y - by) < TAG_HEIGHT + TAG_GAP) fit = Math.min(fit, Math.abs(tagX - this.tagCentre(bx, theirs)) / need);
      }
    }
    return fit;
  }

  /** The first spawn spot where the newcomer fits cleanly; failing that, the roomiest place on the floor. */
  private freeSpot(tag: number): { x: number; y: number; spot: number } {
    for (let i = 0; i < SPOT_ORDER.length; i++) {
      const at = this.spot(i);
      if (this.fit(at.x, at.y, tag) >= 1) return { ...at, spot: i };
    }
    const walk = this.walk();
    let best = { x: this.width / 2, y: (walk.top + walk.bottom) / 2, spot: -1 };
    let bestFit = -Infinity;
    const step = BODY_RADIUS / 2;
    for (let y = walk.top; y <= walk.bottom; y += step) {
      for (let x = walk.left; x <= walk.right; x += step) {
        const fit = this.fit(x, y, tag);
        if (fit > bestFit) {
          bestFit = fit;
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
    const reach = BODY_RADIUS + BALL_RADIUS;
    /** Who touched it this step, and how fast it was already going away from them. */
    const touches: Array<{ body: Body; nx: number; ny: number; before: number }> = [];
    // Avatars knock it.
    for (const body of this.list) {
      let dx = ball.x - body.x;
      let dy = ball.y - body.y;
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
      const before = ball.vx * nx + ball.vy * ny;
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
      touches.push({ body, nx, ny, before });
    }

    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > BALL_MAX_SPEED) {
      ball.vx *= BALL_MAX_SPEED / speed;
      ball.vy *= BALL_MAX_SPEED / speed;
    }
    const roll = Math.pow(BALL_ROLL, dt);
    ball.vx *= roll;
    ball.vy *= roll;
    // Come to rest against a wall, it drifts back out to where it can be played.
    const room = this.ballRoom();
    let driftX = 0;
    let driftY = 0;
    if (ball.x - room.left < WALL_BAND) driftX += 1;
    if (room.right - ball.x < WALL_BAND) driftX -= 1;
    if (ball.y - room.top < WALL_BAND) driftY += 1;
    if (room.bottom - ball.y < WALL_BAND) driftY -= 1;
    const drifting = (driftX !== 0 || driftY !== 0) && Math.hypot(ball.vx, ball.vy) < DRIFT_BELOW && touches.length === 0;
    if (drifting) {
      ball.vx += driftX * WALL_DRIFT * dt;
      ball.vy += driftY * WALL_DRIFT * dt;
    } else if (Math.hypot(ball.vx, ball.vy) < 4) {
      ball.vx = 0;
      ball.vy = 0;
    }
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.roll += Math.hypot(ball.vx, ball.vy) * dt;
    this.keepBallIn();

    // Against a wall the ball does not give: an avatar leaning on it is the one held back.
    for (const body of this.list) {
      const dx = ball.x - body.x;
      const dy = ball.y - body.y;
      const d = Math.hypot(dx, dy);
      if (d >= reach - 0.01 || d < 1e-6) continue;
      const nx = dx / d;
      const ny = dy / d;
      body.x -= nx * (reach - d);
      body.y -= ny * (reach - d);
      const into = body.vx * nx + body.vy * ny;
      if (into > 0) {
        body.vx -= into * nx;
        body.vy -= into * ny;
      }
      // Pressed together, the ball does not bounce back at them either.
      const back = ball.vx * nx + ball.vy * ny;
      if (back < 0) {
        ball.vx -= back * nx;
        ball.vy -= back * ny;
      }
      this.keepIn(body);
    }
    // Someone leaning on it holds it there; someone just standing against it does not.
    const standing = this.list.find((body) => !body.driven && Math.hypot(ball.x - body.x, ball.y - body.y) < reach + 1);
    if (standing) this.squeezeOut(standing);

    // A kick is the ball knocked free: leaving faster than it was, after the walls had their say.
    for (const touch of touches) {
      const after = ball.vx * touch.nx + ball.vy * touch.ny;
      if (after < KICK_MIN_SPEED || after - touch.before < KICK_GAIN || touch.body.sinceKick < EVENT_GAP) continue;
      touch.body.sinceKick = 0;
      events.push({ type: 'kick', id: touch.body.id, speed: Math.hypot(ball.vx, ball.vy) });
    }
    // Pushed into a corner, it rolls out round the curve instead of being pinned there.
    const pusher = this.list.find((body) => Math.hypot(ball.x - body.x, ball.y - body.y) < reach + 1);
    if (pusher) this.slipFromCorner(pusher);
  }

  /** In a corner with someone against it, the ball slides round the corner's curve, away from them. */
  private slipFromCorner(body: Body): void {
    const ball = this.ball;
    const room = this.ballRoom();
    const r = CORNER_ROUND;
    const cx = ball.x < room.left + r ? room.left + r : ball.x > room.right - r ? room.right - r : Number.NaN;
    const cy = ball.y < room.top + r ? room.top + r : ball.y > room.bottom - r ? room.bottom - r : Number.NaN;
    if (Number.isNaN(cx) || Number.isNaN(cy)) return;
    const dx = ball.x - cx;
    const dy = ball.y - cy;
    const d = Math.hypot(dx, dy);
    if (d < r - BALL_RADIUS / 3) return;
    // Along the curve, whichever way leads away from the one pushing (one way if dead on).
    let tx = -dy / d;
    let ty = dx / d;
    if (tx * (ball.x - body.x) + ty * (ball.y - body.y) < 0) {
      tx = -tx;
      ty = -ty;
    }
    if (ball.vx * tx + ball.vy * ty < SQUEEZE_SPEED) {
      ball.vx = tx * SQUEEZE_SPEED;
      ball.vy = ty * SQUEEZE_SPEED;
    }
  }

  /**
   * Against a wall with someone standing on it, the ball slips out along the
   * wall, away from them (or out of the corner it is in), so a player who has
   * stopped cannot leave it pinned there.
   */
  private squeezeOut(body: Body): void {
    const ball = this.ball;
    const room = this.ballRoom();
    const atLeft = ball.x - room.left < WALL_BAND;
    const atRight = room.right - ball.x < WALL_BAND;
    const atTop = ball.y - room.top < WALL_BAND;
    const atBottom = room.bottom - ball.y < WALL_BAND;
    if (atLeft || atRight) {
      let dir = Math.sign(ball.y - body.y) || 1;
      if ((dir < 0 && atTop) || (dir > 0 && atBottom)) dir = -dir;
      if (ball.vy * dir < SQUEEZE_SPEED) ball.vy = dir * SQUEEZE_SPEED;
    }
    if (atTop || atBottom) {
      let dir = Math.sign(ball.x - body.x) || 1;
      if ((dir < 0 && atLeft) || (dir > 0 && atRight)) dir = -dir;
      if (ball.vx * dir < SQUEEZE_SPEED) ball.vx = dir * SQUEEZE_SPEED;
    }
  }

  /** Holds the ball in its room, bouncing it off the walls and round its corners. */
  private keepBallIn(): void {
    const ball = this.ball;
    const room = this.ballRoom();
    this.keepBallInBox(room);
    const r = CORNER_ROUND;
    const cx = ball.x < room.left + r ? room.left + r : ball.x > room.right - r ? room.right - r : Number.NaN;
    const cy = ball.y < room.top + r ? room.top + r : ball.y > room.bottom - r ? room.bottom - r : Number.NaN;
    if (Number.isNaN(cx) || Number.isNaN(cy)) return;
    const dx = ball.x - cx;
    const dy = ball.y - cy;
    const d = Math.hypot(dx, dy);
    if (d <= r) return;
    const nx = dx / d;
    const ny = dy / d;
    ball.x = cx + nx * r;
    ball.y = cy + ny * r;
    const out = ball.vx * nx + ball.vy * ny;
    if (out > 0) {
      ball.vx -= (1 + BALL_WALL_BOUNCE) * out * nx;
      ball.vy -= (1 + BALL_WALL_BOUNCE) * out * ny;
    }
  }

  private keepBallInBox(room: Bounds): void {
    const ball = this.ball;
    if (ball.x < room.left) {
      ball.x = room.left;
      ball.vx = Math.abs(ball.vx) * BALL_WALL_BOUNCE;
    } else if (ball.x > room.right) {
      ball.x = room.right;
      ball.vx = -Math.abs(ball.vx) * BALL_WALL_BOUNCE;
    }
    if (ball.y < room.top) {
      ball.y = room.top;
      ball.vy = Math.abs(ball.vy) * BALL_WALL_BOUNCE;
    } else if (ball.y > room.bottom) {
      ball.y = room.bottom;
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

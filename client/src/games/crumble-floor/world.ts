// Crumble Floor's rules: walking, the floor dropping behind whoever leaves a
// tile, Shove, falls and the closing edge. No platform calls here: the host
// feeds in sticks, button presses and the game clock, and hears back through
// `WorldEvents`. Distances are in tiles, speeds in tiles a second, times in ms.

import type { SfxName } from '../../audio/index.ts';
import type { Floor } from './floors.ts';
import { ringOf } from './floors.ts';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

export const WALK_SPEED = 3.4;
/** Tiles a second, a second: full speed in about 0.08 s. Crisp, no slide. */
export const WALK_ACCEL = 42;
export const BODY_RADIUS = 0.28;
/** You have left a tile once your centre is this far past its border. */
export const LEAVE_MARGIN = 0.1;
/** From leaving a tile to it dropping. */
export const CRUMBLE_MS = 650;
/** How long a dropped tile takes to fall out of sight (drawing only). */
export const DROP_MS = 250;
export const LUNGE_SPEED = 9;
export const LUNGE_MS = 120;
/** Contact during a lunge reaches this much past touching. */
export const LUNGE_REACH = 0.1;
export const FLING_SPEED = 9.5;
/** Tiles a second, a second: a fling of 9.5 runs about 2.5 tiles. */
export const FLING_DECEL = 18;
export const STUN_MS = 300;
/** Two lunges meeting fling both back at this share: about half a tile. */
export const CLASH_SHARE = 0.45;
/**
 * A clash never carries anyone off the tile they stand on (the one they lunged
 * onto): the recoil stops this far inside its edge.
 */
export const RECOIL_INSET = 0.02;
export const SHOVE_COOLDOWN_MS = 1200;
/** A fall this soon after a shove is the shover's knock-out. */
export const CREDIT_MS = 2000;
/** A shover whose lunge reached the victim's tile is put back this far outside it. */
export const STOP_SHORT = 0.02;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export const WHOLE = 0;
export const CRUMBLING = 1;
export const GONE = 2;

/** Why someone fell: shoved in, a tile someone else left, their own step, or the edge. */
export type FallCause = 'shove' | 'trap' | 'fell' | 'edge';

export interface Runner {
  id: string;
  x: number;
  y: number;
  /** Walking velocity. */
  vx: number;
  vy: number;
  /** Fling velocity from a shove, slowing on its own. */
  fx: number;
  fy: number;
  /** The fling is a clash's recoil, which stops at the edge of their tile. */
  recoil: boolean;
  /** A shove's fling moved them this step: a tile they leave now is nobody's trap. */
  carried: boolean;
  /** Radians, 0 is right, clockwise: where a still Shove goes. */
  facing: number;
  /** The tile they stand on, `r * cols + c`. */
  tile: number;
  /** When they came onto it: a tile is the first one's, and only they drop it by leaving. */
  tileSince: number;
  lungeUntil: number;
  lungeX: number;
  lungeY: number;
  /** When they last lunged, for drawing. */
  lungedAt: number;
  /** The tile they lunged from, and since when it was theirs. */
  lungeFrom: number;
  lungeFromSince: number;
  /** Who this lunge has already hit. */
  hit: Set<string>;
  readyAt: number;
  stunUntil: number;
  shovedBy: string | null;
  shovedAt: number;
  out: boolean;
  outAt: number;
  /** Tiles that dropped after they left them. */
  eaten: number;
}

export interface Fall {
  runner: Runner;
  cause: FallCause;
  /** Who gets the knock-out, for a shove or a trap. */
  by: string | null;
}

/** A short-lived effect for the renderer. */
export interface Puff {
  x: number;
  y: number;
  at: number;
  kind: 'shove' | 'clash';
}

export interface WorldEvents {
  fall(fall: Fall): void;
  shoved(victim: Runner, by: Runner): void;
  sound(name: SfxName, runner?: Runner, gain?: number): void;
}

export class World {
  readonly cols: number;
  readonly rows: number;
  readonly state: Uint8Array;
  /** When a crumbling tile drops, or when a gone one dropped (-Infinity: a hole from the start). */
  readonly at: Float64Array;
  /** Who left a crumbling or dropped tile, or null (the edge, or a hole from the start). */
  readonly leaver: (string | null)[];
  /**
   * Who gets the knock-out if the tile drops with a rival on it: the leaver,
   * unless a shove flung them off it (then nobody).
   */
  readonly credit: (string | null)[];
  readonly runners = new Map<string, Runner>();
  readonly puffs: Puff[] = [];
  /** The ring blinking before it falls, or -1. */
  warning = -1;
  /** Rings fallen so far. */
  closed = 0;
  private readonly events: WorldEvents;

  constructor(floor: Floor, events: WorldEvents) {
    this.cols = floor.cols;
    this.rows = floor.rows;
    this.events = events;
    const n = floor.cols * floor.rows;
    this.state = new Uint8Array(n);
    this.at = new Float64Array(n);
    this.leaver = new Array<string | null>(n).fill(null);
    this.credit = new Array<string | null>(n).fill(null);
    for (let k = 0; k < n; k++) {
      if (!floor.tiles[k]) {
        this.state[k] = GONE;
        this.at[k] = -Infinity;
      }
    }
  }

  // --- Tiles ---

  index(c: number, r: number): number {
    return c >= 0 && c < this.cols && r >= 0 && r < this.rows ? r * this.cols + c : -1;
  }

  /** The tile under a point, or -1 off the board. */
  tileAt(x: number, y: number): number {
    return this.index(Math.floor(x), Math.floor(y));
  }

  /** Whole or crumbling: something to stand on, for now. */
  standable(k: number): boolean {
    return k >= 0 && this.state[k] !== GONE;
  }

  /**
   * Starts a tile crumbling as someone leaves it, if it is whole and theirs: a
   * tile is the first one's on it, so walking over someone's tile leaves it be.
   */
  private leave(k: number, who: Runner, now: number, credited = true): void {
    if (k < 0 || this.state[k] !== WHOLE || !this.owns(who, k)) return;
    this.state[k] = CRUMBLING;
    this.at[k] = now + CRUMBLE_MS;
    this.leaver[k] = who.id;
    this.credit[k] = credited && !who.carried ? who.id : null;
  }

  /** Tiles left by this runner still crumbling, which will count as theirs when they drop. */
  crumblingBy(id: string): number {
    let n = 0;
    for (let k = 0; k < this.state.length; k++) if (this.state[k] === CRUMBLING && this.credit[k] === id) n += 1;
    return n;
  }

  /** The tile is theirs: nobody still standing on it came onto it before them. */
  owns(who: Runner, k = who.tile): boolean {
    if (k < 0) return false;
    for (const r of this.runners.values()) {
      if (r !== who && !r.out && r.tile === k && r.tileSince < who.tileSince) return false;
    }
    return true;
  }

  // --- Runners ---

  addRunner(id: string, x: number, y: number, facing = 0): Runner {
    const runner: Runner = {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      fx: 0,
      fy: 0,
      recoil: false,
      carried: false,
      facing,
      tile: this.tileAt(x, y),
      // Before the round, in the order they were put on the board.
      tileSince: -1e9 + this.runners.size,
      lungeUntil: -Infinity,
      lungeX: 0,
      lungeY: 0,
      lungedAt: -Infinity,
      lungeFrom: -1,
      lungeFromSince: 0,
      hit: new Set(),
      readyAt: 0,
      stunUntil: -Infinity,
      shovedBy: null,
      shovedAt: -Infinity,
      out: false,
      outAt: 0,
      eaten: 0,
    };
    this.runners.set(id, runner);
    return runner;
  }

  /** Kicked: gone at once, and nothing falls with them. */
  removeRunner(id: string): void {
    this.runners.delete(id);
  }

  standing(): Runner[] {
    return [...this.runners.values()].filter((r) => !r.out);
  }

  /** The stick, -1 to 1 each way. Read every step; a stunned runner can't steer. */
  walk(runner: Runner, sx: number, sy: number, dt: number, now: number): void {
    if (runner.out) return;
    const len = Math.hypot(sx, sy);
    if (len > 1) {
      sx /= len;
      sy /= len;
    }
    if (now < runner.stunUntil) {
      sx = 0;
      sy = 0;
    }
    if (len > 0.2 && now >= runner.stunUntil) runner.facing = Math.atan2(sy, sx);
    const tx = sx * WALK_SPEED;
    const ty = sy * WALK_SPEED;
    const dx = tx - runner.vx;
    const dy = ty - runner.vy;
    const d = Math.hypot(dx, dy);
    const most = WALK_ACCEL * dt;
    if (d <= most) {
      runner.vx = tx;
      runner.vy = ty;
    } else {
      runner.vx += (dx / d) * most;
      runner.vy += (dy / d) * most;
    }
  }

  canShove(runner: Runner, now: number): boolean {
    return !runner.out && now >= runner.readyAt && now >= runner.stunUntil;
  }

  /** Shove: a short lunge where the stick points, or where they face. False if not ready. */
  shove(runner: Runner, sx: number, sy: number, now: number): boolean {
    if (!this.canShove(runner, now)) return false;
    const len = Math.hypot(sx, sy);
    const angle = len > 0.2 ? Math.atan2(sy, sx) : runner.facing;
    runner.facing = angle;
    runner.lungeX = Math.cos(angle);
    runner.lungeY = Math.sin(angle);
    runner.lungeUntil = now + LUNGE_MS;
    runner.lungedAt = now;
    runner.lungeFrom = runner.tile;
    runner.lungeFromSince = runner.tileSince;
    runner.readyAt = now + SHOVE_COOLDOWN_MS;
    runner.hit.clear();
    this.events.sound('push', runner);
    return true;
  }

  lunging(runner: Runner, now: number): boolean {
    return now < runner.lungeUntil;
  }

  // --- The edge ---

  /** The next ring falls at once, with anyone on it. */
  closeRing(now: number): void {
    const ring = this.closed;
    this.closed += 1;
    if (this.warning === ring) this.warning = -1;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const k = r * this.cols + c;
        if (ringOf(c, r, this.cols, this.rows) !== ring || this.state[k] === GONE) continue;
        this.state[k] = GONE;
        this.at[k] = now;
        this.leaver[k] = null;
        this.credit[k] = null;
      }
    }
    this.events.sound('crumble');
    this.checkFalls(now, new Set(), 'edge');
  }

  // --- The step ---

  /**
   * One step. `live` false (between rounds): tiles still drop, nobody moves or falls.
   * Order: move, bump and shove, tiles drop, tiles left, falls.
   */
  step(dt: number, now: number, live = true): void {
    const list = this.standing();
    if (live) {
      for (const r of list) {
        let vx = r.vx;
        let vy = r.vy;
        if (now < r.lungeUntil) {
          vx = r.lungeX * LUNGE_SPEED;
          vy = r.lungeY * LUNGE_SPEED;
        }
        r.x += (vx + r.fx) * dt;
        r.y += (vy + r.fy) * dt;
        r.carried = !r.recoil && (r.fx !== 0 || r.fy !== 0);
        const f = Math.hypot(r.fx, r.fy);
        if (f > 0) {
          const k = Math.max(0, f - FLING_DECEL * dt) / f;
          r.fx *= k;
          r.fy *= k;
        }
        if (r.recoil) this.holdOnTile(r);
      }
      this.contacts(list, now);
    }

    // Tiles whose moment has come drop, with anyone on them. Between rounds
    // nobody falls, so a tile with someone on it waits.
    const held = live ? null : new Set(this.standing().map((r) => this.tileAt(r.x, r.y)));
    const dropped = new Set<number>();
    for (let k = 0; k < this.state.length; k++) {
      if (this.state[k] !== CRUMBLING || this.at[k] > now || held?.has(k)) continue;
      this.state[k] = GONE;
      dropped.add(k);
      // Floor eater counts the tiles dropped by your own steps, not by a shove.
      const who = this.credit[k];
      const owner = who ? this.runners.get(who) : undefined;
      if (owner) owner.eaten += 1;
    }
    if (dropped.size > 0) this.events.sound('crumble', undefined, 0.3);
    if (!live) return;

    // Tiles left behind start to crumble.
    for (const r of this.standing()) {
      const k = this.tileAt(r.x, r.y);
      if (k === r.tile) continue;
      if (r.tile >= 0 && this.pastBorder(r, r.tile)) {
        this.leave(r.tile, r, now);
        r.tile = k;
        r.tileSince = now;
      }
    }

    this.checkFalls(now, dropped, 'fell');
  }

  /** How far a runner's centre is outside a tile, the larger of the two ways. */
  private pastBorder(r: Runner, k: number): boolean {
    const c = k % this.cols;
    const row = Math.floor(k / this.cols);
    const out = Math.max(c - r.x, r.x - (c + 1), row - r.y, r.y - (row + 1));
    return out > LEAVE_MARGIN;
  }

  /** Anyone whose centre is over a hole or off the board falls. */
  private checkFalls(now: number, dropped: Set<number>, otherwise: FallCause): void {
    const falls: Fall[] = [];
    for (const r of this.standing()) {
      const k = this.tileAt(r.x, r.y);
      if (this.standable(k)) continue;
      let cause: FallCause = otherwise;
      let by: string | null = null;
      if (r.shovedBy && now - r.shovedAt <= CREDIT_MS && this.runners.has(r.shovedBy)) {
        cause = 'shove';
        by = r.shovedBy;
      } else if (k >= 0 && dropped.has(k) && this.credit[k] && this.credit[k] !== r.id && this.runners.has(this.credit[k]!)) {
        cause = 'trap';
        by = this.credit[k];
      }
      falls.push({ runner: r, cause, by });
    }
    // Everyone falls first, then the news goes out, so falls in one step are together.
    for (const f of falls) {
      const r = f.runner;
      // Falling is leaving: the tile they stood on goes too, if it was theirs,
      // but whoever it takes is nobody's knock-out.
      if (r.tile !== this.tileAt(r.x, r.y)) this.leave(r.tile, r, now, false);
      r.out = true;
      r.outAt = now;
      r.vx = r.vy = r.fx = r.fy = 0;
      r.lungeUntil = -Infinity;
    }
    for (const f of falls) {
      this.events.sound('fall', f.runner);
      this.events.fall(f);
    }
  }

  /** Bumps, shoves and clashes between everyone standing. */
  private contacts(list: Runner[], now: number): void {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d < 1e-6) {
          dx = 1;
          dy = 0;
          d = 1e-6;
        }
        const nx = dx / d;
        const ny = dy / d;
        const aL = now < a.lungeUntil && !a.hit.has(b.id);
        const bL = now < b.lungeUntil && !b.hit.has(a.id);
        if ((aL || bL) && d < BODY_RADIUS * 2 + LUNGE_REACH) {
          if (aL && bL) {
            // Two lunges meet: both bounce back.
            this.fling(a, b, -nx, -ny, CLASH_SHARE, now, true);
            this.fling(b, a, nx, ny, CLASH_SHARE, now, true);
            this.puffs.push({ x: a.x + dx / 2, y: a.y + dy / 2, at: now, kind: 'clash' });
            this.events.sound('bounce', a);
          } else {
            const [from, to, sx, sy] = aL ? [a, b, nx, ny] : [b, a, -nx, -ny];
            // Away from the shover, leaning the way the lunge went.
            let fx = sx + from.lungeX;
            let fy = sy + from.lungeY;
            const fl = Math.hypot(fx, fy) || 1;
            fx /= fl;
            fy /= fl;
            const struck = to.tile;
            this.fling(to, from, fx, fy, 1, now);
            // The shover stops where they hit, never on the tile they knocked the victim off.
            from.lungeUntil = now;
            from.vx = from.vy = 0;
            this.stopShort(from, struck, now);
            this.puffs.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, at: now, kind: 'shove' });
            this.events.sound('hit', to);
            this.events.shoved(to, from);
          }
          continue;
        }
        // Plain bumping: the one moving more gives way, so standing still holds firm.
        const overlap = BODY_RADIUS * 2 - d;
        if (overlap <= 0) continue;
        const sa = Math.hypot(a.vx + a.fx, a.vy + a.fy);
        const sb = Math.hypot(b.vx + b.fx, b.vy + b.fy);
        const shareA = sa + sb < 1e-6 ? 0.5 : sa / (sa + sb);
        a.x -= nx * overlap * shareA;
        a.y -= ny * overlap * shareA;
        b.x += nx * overlap * (1 - shareA);
        b.y += ny * overlap * (1 - shareA);
      }
    }
  }

  private fling(victim: Runner, by: Runner, dx: number, dy: number, share: number, now: number, recoil = false): void {
    by.hit.add(victim.id);
    victim.fx = dx * FLING_SPEED * share;
    victim.fy = dy * FLING_SPEED * share;
    victim.recoil = recoil;
    victim.vx = victim.vy = 0;
    victim.lungeUntil = Math.min(victim.lungeUntil, now);
    victim.stunUntil = now + STUN_MS;
    // A clash is nobody's shove: only a real one is credited.
    if (recoil) return;
    victim.shovedBy = by.id;
    victim.shovedAt = now;
  }

  /**
   * A lunge that carried the shover onto the victim's tile ends at its near
   * edge instead: they are put back the way they came, just outside it, and
   * the tile they lunged through is theirs again. Not when they lunged from
   * that very tile (sharing it), or if the edge is not there to stand on.
   */
  private stopShort(r: Runner, k: number, now: number): void {
    if (k < 0 || r.lungeFrom === k || this.tileAt(r.x, r.y) !== k) return;
    const c = k % this.cols;
    const row = Math.floor(k / this.cols);
    // How far back along the lunge to leave the tile: the nearer of the two sides behind.
    const back = (pos: number, dir: number, lo: number): number =>
      dir > 1e-9 ? (pos - lo + STOP_SHORT) / dir : dir < -1e-9 ? (lo + 1 + STOP_SHORT - pos) / -dir : Infinity;
    const s = Math.min(back(r.x, r.lungeX, c), back(r.y, r.lungeY, row));
    if (!Number.isFinite(s)) return;
    const x = r.x - r.lungeX * s;
    const y = r.y - r.lungeY * s;
    const to = this.tileAt(x, y);
    if (!this.standable(to)) return;
    r.x = x;
    r.y = y;
    if (r.tile === to) return;
    // The lunge took them over that tile's border a moment ago, starting it
    // crumbling behind them: they never really left it.
    if (this.state[to] === CRUMBLING && this.leaver[to] === r.id && this.at[to] - CRUMBLE_MS >= r.lungedAt) {
      this.state[to] = WHOLE;
      this.leaver[to] = null;
      this.credit[to] = null;
    }
    r.tile = to;
    r.tileSince = to === r.lungeFrom ? r.lungeFromSince : now;
  }

  /** A clash's recoil stops at the edge of the runner's own tile; it ends when they come to rest. */
  private holdOnTile(r: Runner): void {
    if (r.tile >= 0) {
      const c = r.tile % this.cols;
      const row = Math.floor(r.tile / this.cols);
      if (r.x < c + RECOIL_INSET || r.x > c + 1 - RECOIL_INSET) {
        r.x = Math.min(c + 1 - RECOIL_INSET, Math.max(c + RECOIL_INSET, r.x));
        r.fx = 0;
      }
      if (r.y < row + RECOIL_INSET || r.y > row + 1 - RECOIL_INSET) {
        r.y = Math.min(row + 1 - RECOIL_INSET, Math.max(row + RECOIL_INSET, r.y));
        r.fy = 0;
      }
    }
    if (r.fx === 0 && r.fy === 0) r.recoil = false;
  }

  /** Forgets old puffs. */
  tidy(now: number): void {
    while (this.puffs.length > 0 && now - this.puffs[0]!.at > 400) this.puffs.shift();
  }
}

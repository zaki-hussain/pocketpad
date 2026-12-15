// Cannon Islands' rules, with no platform in them: the islands as a height map,
// the cannons on them, shots under gravity and wind, bursts that carve craters
// and cost hearts, and the edges that crumble after each volley. The host feeds
// it aims and steps, and hears back through WorldEvents. See DESIGN.md.

import type { Random } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Tuning. Pixels and seconds; sizes marked "× k" grow with the islands.
// ---------------------------------------------------------------------------

export const STAGE_W = 1920;
export const STAGE_H = 1080;
/** The sea's surface. Land is whatever rises above it. */
export const SEA_Y = 930;
/** Width of one height-map column. */
export const COL_W = 4;
export const COLS = STAGE_W / COL_W;
/** The row of islands stays inside the TV's safe area. */
export const FIELD_W = 1728;
export const MAX_SPACING = 560;
/** An island's width at the waterline, as a share of the spacing. */
export const ISLAND_SHARE = 0.8;
export const MAX_HALF = 150;
/** Island heights: from 1.1 to 2 times the half-width, but always within these. */
export const HEIGHT_RANGE: readonly [number, number] = [70, 230];

export const GRAVITY = 380;
/** Shot speed at full power. */
export const TOP_SPEED = 820;
/** Wind accelerates shots sideways by this much per level. */
export const WIND_STEP = 32;
export const MAX_WIND = 3;
export const MIN_POWER = 10;
export const MAX_POWER = 100;
export const HEARTS = 3;

export const SHOT_R = 9;
/** Cannons whose middle is this close to a burst lose a heart (× k). */
export const BLAST_R = 46;
export const CRATER_R = 34;
/** A shot touching this circle round a cannon bursts on it (× k). */
export const HIT_R = 22;
/** How far the cannon's middle and its barrel's pivot sit above the ground (× k). */
export const BODY_H = 22;
export const PIVOT_H = 30;
/** Pivot to muzzle (× k). */
export const BARREL = 50;
/** Half the width a cannon stands on (× k). */
export const FOOT = 16;
/** A shot cannot hit its own cannon this soon after leaving it. */
export const ARM_S = 0.25;
export const FLIGHT_CAP_S = 5.5;

/** After this volley and every one after, a slice falls off both edges of every island. */
export const CRUMBLE_FROM = 3;
/** Slices per edge: after the last, nothing is left. */
export const CRUMBLE_SLICES = 6;
/** The volley after which nothing is left. */
export const LAST_VOLLEY = CRUMBLE_FROM + CRUMBLE_SLICES - 1;

/** Avatars (and with them the cannons and islands' details) shrink as the row fills. */
export function avatarSize(count: number): number {
  return Math.max(64, Math.min(96, 96 - (count - 4) * 4));
}

// ---------------------------------------------------------------------------
// The islands
// ---------------------------------------------------------------------------

export interface Island {
  /** Middle, at the waterline. */
  cx: number;
  /** Half the width at the waterline, before any crumbling. */
  half: number;
  height: number;
}

export interface Layout {
  islands: Island[];
  /** Avatar size in pixels, and the scale of everything round a cannon (avatar / 64). */
  avatar: number;
  k: number;
  /** The ground's top, per column; SEA_Y where there is no land. */
  top: number[];
}

/** The x of a column's middle. */
export const colX = (i: number): number => i * COL_W + COL_W / 2;
export const colOf = (x: number): number => Math.floor(x / COL_W);

/** The flat top of an island, as a share of its half-width. */
const PLATEAU = 0.36;

/** One island per seat, evenly along the row, of seeded heights. */
export function makeLayout(count: number, random: Random): Layout {
  const spacing = Math.min(FIELD_W / count, MAX_SPACING);
  const first = STAGE_W / 2 - (spacing * count) / 2 + spacing / 2;
  const half = Math.min(MAX_HALF, (spacing * ISLAND_SHARE) / 2);
  const low = Math.max(HEIGHT_RANGE[0], Math.round(half * 1.1));
  const high = Math.min(HEIGHT_RANGE[1], Math.round(half * 2));
  const islands: Island[] = [];
  for (let i = 0; i < count; i++) {
    islands.push({ cx: first + i * spacing, half, height: random.int(low, high) });
  }
  const top = new Array<number>(COLS).fill(SEA_Y);
  for (const island of islands) {
    const bumps = random.fork();
    for (let i = colOf(island.cx - island.half); i <= colOf(island.cx + island.half); i++) {
      const u = Math.abs(colX(i) - island.cx) / island.half;
      if (u >= 1) continue;
      // A flat top for the cannon, rounded shoulders, and a few rocks on the slopes.
      const shape = u <= PLATEAU ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (u - PLATEAU)) / (1 - PLATEAU));
      const rough = u <= PLATEAU ? 0 : bumps.float(-4, 4) * shape;
      top[i] = Math.min(SEA_Y, Math.round(SEA_Y - island.height * shape + rough));
    }
  }
  const avatar = avatarSize(count);
  return { islands, avatar, k: avatar / 64, top };
}

/** What is left of an island after `crumbled` slices: its land runs from `left` to `right`. */
export function islandSpan(island: Island, crumbled: number): { left: number; right: number } {
  const slice = island.half / CRUMBLE_SLICES;
  const cut = Math.min(CRUMBLE_SLICES, crumbled) * slice;
  return { left: island.cx - island.half + cut, right: island.cx + island.half - cut };
}

// ---------------------------------------------------------------------------
// Cannons and shots
// ---------------------------------------------------------------------------

export type OutHow = 'wrecked' | 'sunk';

/** A slice of an island due to fall: from x0 to x1, breaking off at `inner`; `top` is the island's height. */
export interface Slice {
  x0: number;
  x1: number;
  inner: number;
  top: number;
}

export interface Cannon {
  id: string;
  island: number;
  x: number;
  /** The ground's top under it. */
  ground: number;
  hearts: number;
  out: boolean;
  how: OutHow | null;
  /** Whose shot took the last heart. */
  by: string | null;
  /** Degrees: 0 points right, 90 straight up, 180 left. Whole numbers. */
  angle: number;
  /** Percent of top speed, MIN_POWER to MAX_POWER. Whole numbers. */
  power: number;
}

export interface Shot {
  owner: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  /** Every few steps, where it was: x0, y0, x1, y1, … */
  path: number[];
}

export interface WorldEvents {
  /** A shot burst at (x, y). */
  burst(shot: Shot, x: number, y: number): void;
  /** A shot fell in the sea at x. */
  splash(shot: Shot, x: number): void;
  /** A burst cost a cannon a heart. */
  hit(cannon: Cannon, shooter: string): void;
  /** A cannon is out: no hearts left, or no ground under it. */
  out(cannon: Cannon): void;
  /** Land fell away into the sea between these x, e.g. a crumbled edge. */
  fell(x0: number, x1: number, top: number): void;
}

/** A unit vector along an aim, with y down. */
export function aimDir(angle: number): { x: number; y: number } {
  const a = (angle * Math.PI) / 180;
  return { x: Math.cos(a), y: -Math.sin(a) };
}

export class World {
  readonly islands: Island[];
  readonly top: number[];
  readonly k: number;
  readonly cannons = new Map<string, Cannon>();
  shots: Shot[] = [];
  /** -MAX_WIND to MAX_WIND; positive blows right. */
  wind = 0;
  /** Slices crumbled off each edge so far. */
  crumbled = 0;
  private readonly events: WorldEvents;
  private steps = 0;

  constructor(layout: Layout, events: WorldEvents, crumbled = 0) {
    this.islands = layout.islands;
    this.top = layout.top.slice();
    this.k = layout.k;
    this.events = events;
    this.crumbled = crumbled;
  }

  addCannon(id: string, island: number, angle: number, power: number, hearts = HEARTS): Cannon {
    const x = this.islands[island]!.cx;
    const cannon: Cannon = { id, island, x, ground: SEA_Y, hearts, out: false, how: null, by: null, angle, power };
    cannon.ground = this.groundUnder(x);
    this.cannons.set(id, cannon);
    return cannon;
  }

  /** Gone from the game at once, with any shot it has in the air. */
  removeCannon(id: string): void {
    this.cannons.delete(id);
    this.shots = this.shots.filter((s) => s.owner !== id);
  }

  standing(): Cannon[] {
    return [...this.cannons.values()].filter((c) => !c.out);
  }

  /** The highest ground under a cannon at x, or SEA_Y when there is none. */
  groundUnder(x: number): number {
    const foot = FOOT * this.k;
    let best = SEA_Y;
    for (let i = colOf(x - foot); i <= colOf(x + foot); i++) {
      const top = this.top[i];
      if (top !== undefined && top < best) best = top;
    }
    return best;
  }

  pivot(c: Cannon): { x: number; y: number } {
    return { x: c.x, y: c.ground - PIVOT_H * this.k };
  }

  /** The middle of a cannon, for hits and blasts. */
  body(c: Cannon): { x: number; y: number } {
    return { x: c.x, y: c.ground - BODY_H * this.k };
  }

  muzzle(c: Cannon, angle = c.angle): { x: number; y: number } {
    const p = this.pivot(c);
    const d = aimDir(angle);
    return { x: p.x + d.x * BARREL * this.k, y: p.y + d.y * BARREL * this.k };
  }

  /** Every listed cannon still standing fires its aim, all on the same step. */
  fire(ids: readonly string[]): Shot[] {
    const fired: Shot[] = [];
    for (const id of ids) {
      const c = this.cannons.get(id);
      if (!c || c.out) continue;
      const m = this.muzzle(c);
      const d = aimDir(c.angle);
      const speed = (TOP_SPEED * c.power) / 100;
      const shot: Shot = { owner: id, x: m.x, y: m.y, vx: d.x * speed, vy: d.y * speed, age: 0, path: [m.x, m.y] };
      this.shots.push(shot);
      fired.push(shot);
    }
    return fired;
  }

  /** Moves every shot one step; bursts, splashes and knock-outs happen here. */
  step(dt: number): void {
    this.steps += 1;
    const wind = this.wind * WIND_STEP;
    for (const shot of [...this.shots]) {
      if (!this.shots.includes(shot)) continue;
      shot.vx += wind * dt;
      shot.vy += GRAVITY * dt;
      const dx = shot.vx * dt;
      const dy = shot.vy * dt;
      // Small sub-steps, so a fast shot never slips through a thin column or a cannon.
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 3));
      let ended = false;
      for (let i = 0; i < n && !ended; i++) {
        shot.x += dx / n;
        shot.y += dy / n;
        ended = this.touch(shot);
      }
      shot.age += dt;
      if (ended) continue;
      if (this.steps % 3 === 0) shot.path.push(shot.x, shot.y);
      if (shot.age >= FLIGHT_CAP_S || shot.x < -60 || shot.x > STAGE_W + 60) this.drop(shot);
    }
  }

  /** Whether the shot ended where it is now. */
  private touch(shot: Shot): boolean {
    for (const c of this.cannons.values()) {
      if (c.out || (c.id === shot.owner && shot.age < ARM_S)) continue;
      const b = this.body(c);
      if (Math.hypot(shot.x - b.x, shot.y - b.y) <= HIT_R * this.k + SHOT_R) {
        this.burst(shot, shot.x, shot.y);
        return true;
      }
    }
    const top = this.top[colOf(shot.x)];
    if (top !== undefined && top < SEA_Y && shot.y >= top) {
      this.burst(shot, shot.x, top);
      return true;
    }
    if (shot.y >= SEA_Y) {
      this.drop(shot);
      if (shot.x >= 0 && shot.x <= STAGE_W) this.events.splash(shot, shot.x);
      return true;
    }
    return false;
  }

  private drop(shot: Shot): void {
    shot.path.push(shot.x, shot.y);
    this.shots = this.shots.filter((s) => s !== shot);
  }

  private burst(shot: Shot, x: number, y: number): void {
    this.drop(shot);
    shot.path[shot.path.length - 2] = x;
    shot.path[shot.path.length - 1] = y;
    this.events.burst(shot, x, y);
    this.carve(x, y, CRATER_R * this.k);
    for (const c of this.cannons.values()) {
      if (c.out) continue;
      const b = this.body(c);
      if (Math.hypot(x - b.x, y - b.y) > BLAST_R * this.k) continue;
      c.hearts -= 1;
      this.events.hit(c, shot.owner);
      if (c.hearts <= 0) {
        c.hearts = 0;
        c.by = shot.owner;
        this.knockOut(c, 'wrecked');
      }
    }
    this.settle();
  }

  /** Lowers the ground inside a circle: a crater. */
  carve(x: number, y: number, r: number): void {
    for (let i = colOf(x - r); i <= colOf(x + r); i++) {
      const top = this.top[i];
      if (top === undefined || top >= SEA_Y) continue;
      const dx = colX(i) - x;
      if (Math.abs(dx) > r) continue;
      const floor = y + Math.sqrt(r * r - dx * dx);
      if (top < floor) this.top[i] = Math.min(SEA_Y, Math.round(floor));
    }
  }

  /** Every cannon rests on whatever ground is left under it; with none, it sinks. */
  settle(): void {
    for (const c of this.cannons.values()) {
      if (c.out) continue;
      c.ground = this.groundUnder(c.x);
      if (c.ground >= SEA_Y - 1) this.knockOut(c, 'sunk');
    }
  }

  private knockOut(c: Cannon, how: OutHow): void {
    if (c.out) return;
    c.out = true;
    c.how = how;
    this.events.out(c);
  }

  /** Where the next slice of each island will fall from, for the warning flash. */
  nextSlices(): Slice[] {
    if (this.crumbled >= CRUMBLE_SLICES) return [];
    const out: Slice[] = [];
    for (const island of this.islands) {
      const now = islandSpan(island, this.crumbled);
      const next = islandSpan(island, this.crumbled + 1);
      const top = SEA_Y - island.height;
      out.push({ x0: now.left, x1: next.left, inner: next.left, top }, { x0: next.right, x1: now.right, inner: next.right, top });
    }
    return out;
  }

  /** A slice falls off both edges of every island, and anyone left without ground sinks. */
  crumble(): void {
    if (this.crumbled >= CRUMBLE_SLICES) return;
    this.crumbled += 1;
    for (const island of this.islands) {
      const { left, right } = islandSpan(island, this.crumbled);
      const fallen: number[] = [];
      for (let i = colOf(island.cx - island.half); i <= colOf(island.cx + island.half); i++) {
        const x = colX(i);
        const top = this.top[i];
        if (top === undefined || top >= SEA_Y) continue;
        if (x >= left && x <= right) continue;
        fallen.push(i);
        this.top[i] = SEA_Y;
      }
      // One event per side, for the falling chunks.
      const leftSide = fallen.filter((i) => colX(i) < island.cx);
      const rightSide = fallen.filter((i) => colX(i) >= island.cx);
      for (const side of [leftSide, rightSide]) {
        if (side.length > 0) this.events.fell(colX(side[0]!) - COL_W / 2, colX(side[side.length - 1]!) + COL_W / 2, SEA_Y - island.height / 3);
      }
    }
    this.settle();
  }

  /** Land left on an island, in columns. */
  landOf(island: number): number {
    const it = this.islands[island]!;
    let n = 0;
    for (let i = colOf(it.cx - it.half); i <= colOf(it.cx + it.half); i++) if ((this.top[i] ?? SEA_Y) < SEA_Y) n++;
    return n;
  }
}

// ---------------------------------------------------------------------------
// Aims
// ---------------------------------------------------------------------------

export function clampAngle(angle: number): number {
  return Math.max(0, Math.min(180, Math.round(angle)));
}

export function clampPower(power: number): number {
  return Math.max(MIN_POWER, Math.min(MAX_POWER, Math.round(power)));
}

/** The aim a round starts with: 45° towards the middle of the row, 60%. */
export function startAim(x: number): { angle: number; power: number } {
  return { angle: x <= STAGE_W / 2 ? 45 : 135, power: 60 };
}

/** How the phone shows an aim: the side the barrel leans, and its height above level. */
export function aimLabel(angle: number): { side: 'left' | 'right' | null; elevation: number } {
  return { side: angle < 90 ? 'right' : angle > 90 ? 'left' : null, elevation: angle <= 90 ? angle : 180 - angle };
}

/** A fresh wind level, never the same as the last. */
export function nextWind(random: Random, last: number | null): number {
  const levels: number[] = [];
  for (let w = -MAX_WIND; w <= MAX_WIND; w++) if (w !== last) levels.push(w);
  return random.pick(levels);
}

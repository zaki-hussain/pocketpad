// Cameras for side-view worlds, and split views for level copies. A camera is
// plain data: where it looks, how far in, and the stage rectangle it draws into.
//
// Used by: every group P game.
//
//   fit     the whole level in the view: single-screen puzzle rooms, team copies
//   follow  keeps a group of bodies in view, easing, zooming out as they
//           spread (down to minZoom), never past the level's edge
//   scroll  moves on its own along one axis and speeds up: runners (axis x,
//           dir 1) and climbers (axis y, dir -1). It never goes back, and
//           catches up with a leader who gets more than `lead` of the way
//           across the view. isBehind() is the "fell behind the edge" test;
//           holdInView() pushes bodies along at the trailing edge (and says
//           who is pinned there against rock) and holds them back at the
//           leading edge. A game that drives the camera itself (locked to
//           rising lava) sets `speed` 0, passes no targets, and sets x or y.
//
//   const cam = createCamera(world, { mode: 'scroll', axis: 'x', speed: 320, accel: 6, maxSpeed: 720 });
//   // update:
//   updateCamera(cam, world, runners, STEP_MS);
//   const pinned = holdInView(cam, world, runners, { push: true, hold: true });
//   holdInView(cam, world, divers, { push: true, hold: true, margin: { back: 120, front: 300 } });
//   for (const b of runners) if (isBehind(cam, b)) knockOut(b);
//   cam.speed = 400;                         // the game sets the pace whenever it likes
//   shakeCamera(cam, 14);                    // a fall, a pop
//   // render:
//   drawScene(g, ctx, world, viewOf(cam, alpha), alpha);
//   worldToStage(view.camera, view.viewport, point);   // from the SDK helpers
//
//   // puzzle teams racing on copies of a level, side by side:
//   const views = splitViews(teams.length, level.width / level.height);
//   const cams = teams.map((_, i) => createCamera(worlds[i]!, { mode: 'fit', viewport: views[i] }));
//   // one world shown in several viewports at one camera height (wall-hop): viewOf(cam, alpha, views[i])

import { STAGE_HEIGHT, STAGE_WIDTH, clamp, damp, lerp } from '../../sdk/helpers.ts';
import type { Camera, Rect } from '../../sdk/helpers.ts';
import type { Body } from './bodies.ts';
import { moveWithCollision } from './physics.ts';
import type { World } from './world.ts';

/** The whole stage. The default viewport: the world runs under the score strip. */
export const FULL_VIEW: Readonly<Rect> = { x: 0, y: 0, w: STAGE_WIDTH, h: STAGE_HEIGHT };
/**
 * Inside the TV-safe margin and below a one-row score strip: where split views
 * go by default. Its top-right corner is under the round clock: a game that
 * shows the clock, or whose strip wraps to more rows, needs playArea().
 */
export const PLAY_AREA: Readonly<Rect> = { x: 96, y: 150, w: 1728, h: 876 };

/**
 * The score strip and the round clock, as the host lays them out (runner.css),
 * measured on the TV under every theme. The strip starts 54 down and runs from
 * x 96 to 290 short of the right edge (1534 wide), wrapping its cells into rows
 * 12 apart; cells are 80 tall, or 68 when it shows more than 8 players, and
 * grow with the characters of their value. Widths are the widest theme's
 * (Arcade's pixel font, then Sketchbook's and Midnight's), so a row here never
 * holds more cells than on the TV.
 */
const STRIP = { top: 54, left: 96, width: 1534, gap: 12, tall: 80, short: 68, many: 8 } as const;
/** A cell's width: a face and padding, plus so much per character of its value; full size and small. */
const CELL = { base: 118, char: 27, baseSmall: 98, charSmall: 22 } as const;
/** Under the strip's last row: its cells' drop shadow (up to 8) and a little air. */
const STRIP_CLEAR = 16;
/** The round clock in the top-right corner (ctx.hud.timer): its left edge, and its bottom with the drop shadow. */
const CLOCK = { left: 1682, bottom: 198 } as const;
/** Room kept between the clock and the play area. */
const CLOCK_CLEAR = 12;

export interface PlayAreaOptions {
  /** Cells in the strip (usually ctx.players.length): works out how many rows it wraps to. */
  players?: number;
  /** Characters in the longest value a cell shows: 2 for scores up to 99 (the default), 3 up to 999. */
  digits?: number;
  /** Width of one cell, if it is wider than its digits make it (hearts): wins over `digits`. */
  cellWidth?: number;
  /** Rows in the strip, if the game knows them (0: no strip shown); wins over `players`. */
  rows?: number;
  /** The round clock shows (ctx.hud.timer): keep clear of it too. */
  clock?: boolean;
  /**
   * With `clock`: the shape that will be fitted into the area (width / height).
   * The area then stops short of the clock instead of going under it, if that
   * shows this shape bigger. Without it the area goes under the clock.
   */
  aspect?: number;
}

/**
 * Inside the TV-safe margin and clear of the score strip, however many rows it
 * wraps to, and of the round clock if it shows: pass it to splitViews, or use
 * it as a viewport. Up to 8 players with scores below 100 and no clock gives
 * PLAY_AREA; 12 players wrap to two rows.
 *
 *   splitViews(teams.length, level.width / level.height, playArea({ players: ctx.players.length, clock: true }))
 *   createCamera(world, { mode: 'fit', viewport: playArea({ players: n, clock: true, aspect: level.width / level.height }) })
 *   playArea({ players: n, cellWidth: 260 })   // cells with three hearts each
 */
export function playArea(options: PlayAreaOptions = {}): Rect {
  const players = Math.max(0, Math.floor(options.players ?? 1));
  const small = players > STRIP.many;
  let rows = options.rows;
  if (rows === undefined) {
    const chars = Math.max(1, Math.floor(options.digits ?? 2));
    const cell = options.cellWidth ?? (small ? CELL.baseSmall + CELL.charSmall * chars : CELL.base + CELL.char * chars);
    const perRow = Math.max(1, Math.floor((STRIP.width + STRIP.gap) / (cell + STRIP.gap)));
    rows = Math.ceil(players / perRow);
  }
  rows = Math.max(0, Math.floor(rows));
  const bottom = PLAY_AREA.y + PLAY_AREA.h;
  const tall = small ? STRIP.short : STRIP.tall;
  const top = rows === 0 ? STRIP.top : Math.max(PLAY_AREA.y, STRIP.top + rows * tall + (rows - 1) * STRIP.gap + STRIP_CLEAR);
  const area = { x: PLAY_AREA.x, y: top, w: PLAY_AREA.w, h: bottom - top };
  const underClock = CLOCK.bottom + CLOCK_CLEAR;
  if (!options.clock || top >= underClock) return area;
  const under = { ...area, y: underClock, h: bottom - underClock };
  const aspect = options.aspect;
  if (aspect === undefined || !(aspect > 0)) return under;
  const beside = { ...area, w: CLOCK.left - CLOCK_CLEAR - area.x };
  const shows = (r: Rect): number => Math.min(r.w / aspect, r.h);
  return shows(beside) > shows(under) + 1e-6 ? beside : under;
}

export type CameraMode = 'fit' | 'follow' | 'scroll';

export interface CameraOptions {
  mode: CameraMode;
  /** Stage rectangle it draws into. Default FULL_VIEW. */
  viewport?: Rect;
  /**
   * Screen pixels per world unit. Default: fit shows the whole level; follow
   * starts at maxZoom; scroll fits the level across the other axis (a runner's
   * level height fills the view's height).
   */
  zoom?: number;
  /** follow: the zoom range as the group spreads. Default 0.5 and 1. */
  minZoom?: number;
  maxZoom?: number;
  /** follow: world units kept clear around the group. Default 2 tiles. */
  margin?: number;
  /** follow: how fast it closes the gap, per second. Default 5. */
  rate?: number;
  /** scroll: the axis and the way it moves. Default x and 1 (rightwards). */
  axis?: 'x' | 'y';
  dir?: 1 | -1;
  /** scroll: starting speed (units/s), gained per second, and the most. Defaults 300, 0, no limit. */
  speed?: number;
  accel?: number;
  maxSpeed?: number;
  /** scroll: how far across the view (0..1, from the trailing edge) a leader may get before the camera catches up. Default 0.7. */
  lead?: number;
  /** Keep the view inside the level. Default true (scroll: on the other axis only). */
  clamp?: boolean;
}

/** A camera: plain data. x, y is the world point at the centre of its viewport. */
export interface CameraState {
  mode: CameraMode;
  viewport: Rect;
  x: number;
  y: number;
  zoom: number;
  /** At the start of the last update, for drawing between steps. */
  px: number;
  py: number;
  pzoom: number;
  /** scroll: speed now, units/s. */
  speed: number;
  minZoom: number;
  maxZoom: number;
  margin: number;
  rate: number;
  axis: 'x' | 'y';
  dir: 1 | -1;
  accel: number;
  maxSpeed: number;
  lead: number;
  clamp: boolean;
  /** Shake strength now (world units), fading; and its phase in ms. */
  shake: number;
  shakeMs: number;
}

/** What drawing needs: the stage rectangle, and an SDK camera for withCamera. */
export interface View {
  viewport: Rect;
  camera: Camera;
}

/** A camera on a world, placed at once (fit: the whole level; follow and scroll: the level's start). */
export function createCamera(world: World, options: CameraOptions): CameraState {
  const viewport = { ...(options.viewport ?? FULL_VIEW) };
  const { level } = world;
  const t = level.tile;
  const mode = options.mode;
  const axis = options.axis ?? 'x';
  const dir = options.dir ?? 1;
  let zoom: number;
  if (options.zoom !== undefined) zoom = options.zoom;
  else if (mode === 'fit') zoom = fitZoom(viewport, level.width, level.height);
  else if (mode === 'scroll') zoom = axis === 'x' ? viewport.h / level.height : viewport.w / level.width;
  else zoom = options.maxZoom ?? 1;
  const cam: CameraState = {
    mode,
    viewport,
    x: level.width / 2,
    y: level.height / 2,
    zoom,
    px: 0,
    py: 0,
    pzoom: zoom,
    speed: options.speed ?? 300,
    minZoom: options.zoom ?? options.minZoom ?? 0.5,
    maxZoom: options.zoom ?? options.maxZoom ?? 1,
    margin: options.margin ?? 2 * t,
    rate: options.rate ?? 5,
    axis,
    dir,
    accel: options.accel ?? 0,
    maxSpeed: options.maxSpeed ?? 0,
    lead: options.lead ?? 0.7,
    clamp: options.clamp ?? true,
    shake: 0,
    shakeMs: 0,
  };
  if (mode === 'scroll') {
    // Start with the level's beginning at the trailing edge.
    const hw = viewport.w / 2 / zoom;
    const hh = viewport.h / 2 / zoom;
    if (axis === 'x') cam.x = dir > 0 ? hw : level.width - hw;
    else cam.y = dir > 0 ? hh : level.height - hh;
  }
  clampCamera(cam, world, mode === 'scroll' ? (axis === 'x' ? 'y' : 'x') : 'both');
  cam.px = cam.x;
  cam.py = cam.y;
  cam.pzoom = cam.zoom;
  return cam;
}

/** Moves the camera one step. `targets`: the bodies to follow or lead the scroll (inactive ones are ignored). */
export function updateCamera(camera: CameraState, world: World, targets: readonly Body[], dtMs: number): void {
  camera.px = camera.x;
  camera.py = camera.y;
  camera.pzoom = camera.zoom;
  const dt = dtMs / 1000;
  moveCamera(camera, world, targets, dt, false);
  if (camera.shake > 0) {
    camera.shakeMs += dtMs;
    camera.shake *= Math.exp(-10 * dt);
    if (camera.shake < 0.3) camera.shake = 0;
  }
}

/** Puts a camera straight on its targets, no easing (a new round, a respawn). */
export function snapCamera(camera: CameraState, world: World, targets: readonly Body[]): void {
  moveCamera(camera, world, targets, 0, true);
  camera.px = camera.x;
  camera.py = camera.y;
  camera.pzoom = camera.zoom;
}

/**
 * The view to draw with, between the last two updates by `alpha` (render's
 * alpha), shake included. `viewport` draws the same view into another
 * rectangle (one world shown in several viewports).
 */
export function viewOf(camera: CameraState, alpha = 1, viewport?: Rect): View {
  let x = lerp(camera.px, camera.x, alpha);
  let y = lerp(camera.py, camera.y, alpha);
  const zoom = lerp(camera.pzoom, camera.zoom, alpha);
  if (camera.shake > 0) {
    x += camera.shake * Math.sin(camera.shakeMs * 0.091);
    y += camera.shake * Math.cos(camera.shakeMs * 0.077);
  }
  return { viewport: viewport ?? camera.viewport, camera: { x, y, zoom } };
}

/** Shakes the view by up to `strength` world units, fading over about 300 ms. Never moves the world. */
export function shakeCamera(camera: CameraState, strength: number): void {
  camera.shake = Math.max(camera.shake, strength);
}

/** The world rectangle the camera shows now. */
export function cameraBounds(camera: CameraState): Rect {
  const hw = camera.viewport.w / 2 / camera.zoom;
  const hh = camera.viewport.h / 2 / camera.zoom;
  return { x: camera.x - hw, y: camera.y - hh, w: hw * 2, h: hh * 2 };
}

/**
 * The body has fallen wholly behind the trailing edge of a scrolling camera
 * (left of the view for a runner, below it for a climber), by more than
 * `margin` world units. Always false for fit and follow cameras.
 */
export function isBehind(camera: CameraState, body: Body, margin = 0): boolean {
  if (camera.mode !== 'scroll') return false;
  const b = cameraBounds(camera);
  if (camera.axis === 'x') {
    return camera.dir > 0 ? body.x + body.w / 2 < b.x - margin : body.x - body.w / 2 > b.x + b.w + margin;
  }
  return camera.dir > 0 ? body.y + body.h / 2 < b.y - margin : body.y - body.h / 2 > b.y + b.h + margin;
}

export interface EdgeOptions {
  /** Bodies behind the trailing edge are pushed along to it (through moveBody, so never into rock). */
  push?: boolean;
  /** Bodies past the leading edge are held back at it. */
  hold?: boolean;
  /**
   * World units inside the edges where this starts. Default 0. One number for
   * both edges, or each its own: `{ back: 120, front: 300 }` (back is the
   * trailing edge, front the leading one; a side left out is 0).
   */
  margin?: number | { back?: number; front?: number };
}

/**
 * Edge rules for a scrolling camera, run after updateCamera. Returns the ids
 * of bodies the trailing edge is pushing that cannot move because rock is in
 * the way: pinned between the edge and a wall (the game decides what that
 * costs). Does nothing for fit and follow cameras.
 */
export function holdInView(camera: CameraState, world: World, bodies: readonly Body[], options: EdgeOptions = {}): string[] {
  if (camera.mode !== 'scroll') return [];
  const m = options.margin ?? 0;
  const back = typeof m === 'number' ? m : (m.back ?? 0);
  const front = typeof m === 'number' ? m : (m.front ?? 0);
  const b = cameraBounds(camera);
  const ax = camera.axis;
  const d = camera.dir;
  const lo = ax === 'x' ? b.x : b.y;
  const hi = lo + (ax === 'x' ? b.w : b.h);
  const trailing = d > 0 ? lo + back : hi - back;
  const leading = d > 0 ? hi - front : lo + front;
  const pinned: string[] = [];
  for (const body of bodies) {
    if (!body.active) continue;
    const half = (ax === 'x' ? body.w : body.h) / 2;
    const p = ax === 'x' ? body.x : body.y;
    if (options.push) {
      const back = p - d * half;
      const need = d * (trailing - back);
      if (need > 0) {
        const moved = moveWithCollision(world, body, ax === 'x' ? d * need : 0, ax === 'y' ? d * need : 0);
        const got = Math.abs(ax === 'x' ? moved.x : moved.y);
        if (got < need - 0.5) pinned.push(body.id);
        if (ax === 'x' ? body.vx * d < 0 : body.vy * d < 0) {
          if (ax === 'x') body.vx = 0;
          else body.vy = 0;
        }
      }
    }
    if (options.hold) {
      const front = (ax === 'x' ? body.x : body.y) + d * half;
      const over = d * (front - leading);
      if (over > 0) {
        moveWithCollision(world, body, ax === 'x' ? -d * over : 0, ax === 'y' ? -d * over : 0);
        const v = ax === 'x' ? body.vx : body.vy;
        const cap = camera.speed;
        if (v * d > cap) {
          if (ax === 'x') body.vx = d * cap;
          else body.vy = d * cap;
        }
      }
    }
  }
  return pinned;
}

/** Any of the rectangle is on screen, with `margin` world units to spare. */
export function inView(camera: CameraState, rect: Rect, margin = 0): boolean {
  const b = cameraBounds(camera);
  return rect.x < b.x + b.w + margin && rect.x + rect.w > b.x - margin && rect.y < b.y + b.h + margin && rect.y + rect.h > b.y - margin;
}

/**
 * Viewports for 2, 3 or 4 copies of a level on the TV, side by side as a race
 * (1 gives the whole area). Picks columns, rows or a 2x2 grid, whichever shows
 * a level of this `aspect` (width / height) biggest. In reading order.
 */
export function splitViews(count: number, aspect: number, area: Rect = PLAY_AREA, gap = 24): Rect[] {
  const n = Math.max(1, Math.floor(count));
  const a = aspect > 0 ? aspect : 16 / 9;
  if (n === 1) return [fitRect(area, a)];
  const layouts: { cols: number; rows: number }[] = [
    { cols: n, rows: 1 },
    { cols: 1, rows: n },
  ];
  if (n === 3 || n === 4) layouts.push({ cols: 2, rows: 2 });
  if (n > 4) layouts.push({ cols: Math.ceil(Math.sqrt(n)), rows: Math.ceil(n / Math.ceil(Math.sqrt(n))) });
  let best = layouts[0]!;
  let bestScale = -1;
  for (const l of layouts) {
    const w = (area.w - gap * (l.cols - 1)) / l.cols;
    const h = (area.h - gap * (l.rows - 1)) / l.rows;
    const scale = Math.min(w / a, h);
    if (scale > bestScale + 1e-6) {
      best = l;
      bestScale = scale;
    }
  }
  const w = (area.w - gap * (best.cols - 1)) / best.cols;
  const h = (area.h - gap * (best.rows - 1)) / best.rows;
  const views: Rect[] = [];
  for (let i = 0; i < n; i += 1) {
    const row = Math.floor(i / best.cols);
    const inRow = Math.min(best.cols, n - row * best.cols);
    const col = i % best.cols;
    // A short last row is centred.
    const rowLeft = area.x + ((best.cols - inRow) * (w + gap)) / 2;
    const cell = { x: rowLeft + col * (w + gap), y: area.y + row * (h + gap), w, h };
    views.push(fitRect(cell, a));
  }
  return views;
}

// ---------------------------------------------------------------------------
// Inside
// ---------------------------------------------------------------------------

function fitZoom(viewport: Rect, width: number, height: number): number {
  return Math.min(viewport.w / Math.max(1, width), viewport.h / Math.max(1, height));
}

/** The biggest rectangle of this aspect inside `cell`, centred. */
function fitRect(cell: Rect, aspect: number): Rect {
  let w = cell.w;
  let h = w / aspect;
  if (h > cell.h) {
    h = cell.h;
    w = h * aspect;
  }
  return { x: cell.x + (cell.w - w) / 2, y: cell.y + (cell.h - h) / 2, w, h };
}

/** Keeps the view inside the level on the given axes; a level smaller than the view is centred. */
function clampCamera(cam: CameraState, world: World, axes: 'x' | 'y' | 'both'): void {
  if (!cam.clamp) return;
  const { width, height } = world.level;
  const hw = cam.viewport.w / 2 / cam.zoom;
  const hh = cam.viewport.h / 2 / cam.zoom;
  if (axes !== 'y') cam.x = width <= hw * 2 ? width / 2 : clamp(cam.x, hw, width - hw);
  if (axes !== 'x') cam.y = height <= hh * 2 ? height / 2 : clamp(cam.y, hh, height - hh);
}

function moveCamera(cam: CameraState, world: World, targets: readonly Body[], dt: number, snap: boolean): void {
  const { level } = world;
  const active = targets.filter((b) => b.active);
  if (cam.mode === 'fit') {
    cam.zoom = fitZoom(cam.viewport, level.width, level.height);
    cam.x = level.width / 2;
    cam.y = level.height / 2;
    return;
  }
  if (cam.mode === 'follow') {
    if (active.length === 0) return;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const b of active) {
      x0 = Math.min(x0, b.x - b.w / 2);
      y0 = Math.min(y0, b.y - b.h / 2);
      x1 = Math.max(x1, b.x + b.w / 2);
      y1 = Math.max(y1, b.y + b.h / 2);
    }
    const want = clamp(Math.min(cam.viewport.w / (x1 - x0 + cam.margin * 2), cam.viewport.h / (y1 - y0 + cam.margin * 2)), cam.minZoom, cam.maxZoom);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    if (snap) {
      cam.zoom = want;
      cam.x = cx;
      cam.y = cy;
    } else {
      cam.zoom = damp(cam.zoom, want, cam.rate, dt);
      cam.x = damp(cam.x, cx, cam.rate, dt);
      cam.y = damp(cam.y, cy, cam.rate, dt);
    }
    clampCamera(cam, world, 'both');
    return;
  }
  // Scroll: on at its own pace, never back, catching up with a leader past `lead`.
  const ax = cam.axis;
  const d = cam.dir;
  if (!snap) {
    cam.speed += cam.accel * dt;
    if (cam.maxSpeed > 0) cam.speed = Math.min(cam.speed, cam.maxSpeed);
    if (ax === 'x') cam.x += d * cam.speed * dt;
    else cam.y += d * cam.speed * dt;
  }
  const half = ax === 'x' ? cam.viewport.w / 2 / cam.zoom : cam.viewport.h / 2 / cam.zoom;
  if (active.length > 0) {
    let leader = -Infinity;
    for (const b of active) leader = Math.max(leader, d * (ax === 'x' ? b.x : b.y));
    const centre = ax === 'x' ? cam.x : cam.y;
    const leadPoint = d * centre - half + cam.lead * half * 2;
    if (leader > leadPoint) {
      const push = leader - leadPoint;
      if (ax === 'x') cam.x += d * push;
      else cam.y += d * push;
    }
    // Across the scroll: follow the group if the level is bigger than the view that way.
    const across = ax === 'x' ? 'y' : 'x';
    const crossHalf = across === 'x' ? cam.viewport.w / 2 / cam.zoom : cam.viewport.h / 2 / cam.zoom;
    const crossSize = across === 'x' ? level.width : level.height;
    if (crossSize > crossHalf * 2) {
      let sum = 0;
      for (const b of active) sum += across === 'x' ? b.x : b.y;
      const want = sum / active.length;
      if (across === 'x') cam.x = snap ? want : damp(cam.x, want, cam.rate, dt);
      else cam.y = snap ? want : damp(cam.y, want, cam.rate, dt);
    }
  }
  clampCamera(cam, world, ax === 'x' ? 'y' : 'x');
}

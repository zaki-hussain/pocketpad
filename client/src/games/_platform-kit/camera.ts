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

import { STAGE_HEIGHT, STAGE_WIDTH } from '../../sdk/helpers.ts';
import type { Camera, Rect } from '../../sdk/helpers.ts';
import type { Body } from './bodies.ts';
import type { World } from './world.ts';

/** The whole stage. The default viewport: the world runs under the score strip. */
export const FULL_VIEW: Readonly<Rect> = { x: 0, y: 0, w: STAGE_WIDTH, h: STAGE_HEIGHT };
/** Inside the TV-safe margin and below the score strip: where split views go by default. */
export const PLAY_AREA: Readonly<Rect> = { x: 96, y: 150, w: 1728, h: 876 };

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
  throw new Error('platform-kit: not built yet');
}

/** Moves the camera one step. `targets`: the bodies to follow or lead the scroll (inactive ones are ignored). */
export function updateCamera(camera: CameraState, world: World, targets: readonly Body[], dtMs: number): void {
  throw new Error('platform-kit: not built yet');
}

/** Puts a camera straight on its targets, no easing (a new round, a respawn). */
export function snapCamera(camera: CameraState, world: World, targets: readonly Body[]): void {
  throw new Error('platform-kit: not built yet');
}

/**
 * The view to draw with, between the last two updates by `alpha` (render's
 * alpha), shake included. `viewport` draws the same view into another
 * rectangle (one world shown in several viewports).
 */
export function viewOf(camera: CameraState, alpha = 1, viewport?: Rect): View {
  throw new Error('platform-kit: not built yet');
}

/** Shakes the view by up to `strength` world units, fading over about 300 ms. Never moves the world. */
export function shakeCamera(camera: CameraState, strength: number): void {
  camera.shake = Math.max(camera.shake, strength);
}

/** The world rectangle the camera shows now. */
export function cameraBounds(camera: CameraState): Rect {
  throw new Error('platform-kit: not built yet');
}

/**
 * The body has fallen wholly behind the trailing edge of a scrolling camera
 * (left of the view for a runner, below it for a climber), by more than
 * `margin` world units. Always false for fit and follow cameras.
 */
export function isBehind(camera: CameraState, body: Body, margin = 0): boolean {
  throw new Error('platform-kit: not built yet');
}

export interface EdgeOptions {
  /** Bodies behind the trailing edge are pushed along to it (through moveBody, so never into rock). */
  push?: boolean;
  /** Bodies past the leading edge are held back at it. */
  hold?: boolean;
  /** World units inside the edges where this starts. Default 0. */
  margin?: number;
}

/**
 * Edge rules for a scrolling camera, run after updateCamera. Returns the ids
 * of bodies the trailing edge is pushing that cannot move because rock is in
 * the way: pinned between the edge and a wall (the game decides what that
 * costs). Does nothing for fit and follow cameras.
 */
export function holdInView(camera: CameraState, world: World, bodies: readonly Body[], options: EdgeOptions = {}): string[] {
  throw new Error('platform-kit: not built yet');
}

/** Any of the rectangle is on screen, with `margin` world units to spare. */
export function inView(camera: CameraState, rect: Rect, margin = 0): boolean {
  throw new Error('platform-kit: not built yet');
}

/**
 * Viewports for 2, 3 or 4 copies of a level on the TV, side by side as a race
 * (1 gives the whole area). Picks columns, rows or a 2x2 grid, whichever shows
 * a level of this `aspect` (width / height) biggest. In reading order.
 */
export function splitViews(count: number, aspect: number, area: Rect = PLAY_AREA, gap = 24): Rect[] {
  throw new Error('platform-kit: not built yet');
}

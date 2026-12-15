// How Kart Dash lays out the TV (PLAN 6.5): split screen for two to four karts,
// each view following one kart, with a shared minimap; one whole-track view for
// a single kart and for five or more. Plain geometry, no drawing.

import { STAGE_HEIGHT, STAGE_WIDTH, clamp, damp, frameCamera, lerpAngle, safeArea, splitViewports } from '../../sdk/helpers.ts';
import type { Camera, Rect } from '../../sdk/helpers.ts';
import type { Kart } from './race.ts';
import { nearest, pointAt } from './tracks.ts';
import type { Track } from './tracks.ts';

/**
 * The HUD over the top of the stage, measured on the wall in all four themes
 * (runner.css): the score strip's cells end at y 134 in one row and y 226 in
 * two, plus their shadow; the clock spans x 1682 to 1824 and y 44 to 186.
 */
export const STRIP_BOTTOM = 150;
export const STRIP_TWO_ROWS = 232;
/** Karts from which the strip may wrap to a second row (six fit one row in every theme, eight never do). */
export const STRIP_WRAPS_AT = 6;
/** The HUD clock's corner, top right: labels keep left of it and views start below it. */
export const CLOCK_LEFT = 1664;
export const CLOCK_BOTTOM = 196;
/** Room above the road in the whole-track view for the drivers and name tags of karts on its top edge. */
export const TAG_ROOM = 64;
/** Most karts that still get a view each. */
export const MAX_SPLIT = 4;

export type ViewMode = 'whole' | 'split';

export interface Layout {
  mode: ViewMode;
  /** One rectangle per kart in split screen (in seat order), or the one whole-track view. */
  views: Rect[];
  /** The shared minimap in split screen. */
  minimap: Rect | null;
}

export function viewMode(karts: number): ViewMode {
  return karts >= 2 && karts <= MAX_SPLIT ? 'split' : 'whole';
}

/** A rectangle with the track's shape, as large as fits in `room`, centred in it. */
export function fitTrack(track: Track, room: Rect, padding = 0): Rect {
  const w = room.w - padding * 2;
  const h = room.h - padding * 2;
  const k = Math.min(w / track.box.w, h / track.box.h);
  const fw = track.box.w * k;
  const fh = track.box.h * k;
  return { x: room.x + (room.w - fw) / 2, y: room.y + (room.h - fh) / 2, w: fw, h: fh };
}

/**
 * Where the HUD ends at the top: below the strip (two rows when `field` karts
 * may wrap it) and below the clock. `field` is the karts at the start: there
 * are never more, so the picture never moves for the strip or the clock.
 */
export function hudBottom(field: number): number {
  return Math.max(field >= STRIP_WRAPS_AT ? STRIP_TWO_ROWS : STRIP_BOTTOM, CLOCK_BOTTOM);
}

/** The layout for `karts` racing now, in a race that started with `field`. */
export function layoutFor(karts: number, track: Track, field = karts): Layout {
  const safe = safeArea();
  const top = hudBottom(Math.max(field, karts));
  if (viewMode(karts) === 'whole') {
    // The track is framed in this; the drivers and name tags of karts on its top edge reach up into TAG_ROOM.
    const y = top + TAG_ROOM;
    return { mode: 'whole', views: [{ x: safe.x, y, w: safe.w, h: safe.y + safe.h - y }], minimap: null };
  }
  const area = { x: 0, y: top, w: STAGE_WIDTH, h: STAGE_HEIGHT - top };
  const { views, spare } = splitViewports(karts, area, 12);
  let minimap: Rect;
  if (spare) {
    // Three karts: the fourth quarter holds a big minimap.
    minimap = fitTrack(track, { x: spare.x, y: spare.y, w: Math.min(spare.w, safe.x + safe.w - spare.x), h: Math.min(spare.h, safe.y + safe.h - spare.y) }, 36);
  } else {
    const w = 400;
    const h = (w * track.box.h) / track.box.w;
    // Two side by side: at the bottom, between them. Four: in the middle, where the views meet.
    const y = karts === 2 ? safe.y + safe.h - h - 16 : area.y + area.h / 2 - h / 2;
    minimap = { x: STAGE_WIDTH / 2 - w / 2, y, w, h };
  }
  return { mode: 'split', views, minimap };
}

// ---------------------------------------------------------------------------
// Cameras
// ---------------------------------------------------------------------------

/** How magnified a split view is: views of any size show about the same stretch of road across. */
export function splitZoom(view: Rect): number {
  return clamp(Math.min(view.w * 1.2, view.h * 1.9) / 1000, 0.6, 1.2);
}

/** Where the followed kart sits in its view, from the top: the rest of the view is the road ahead. */
export const KART_AT = 0.7;

/** A camera behind one kart, turned so the kart always points up the screen. */
export interface ChaseCamera extends Camera {
  /** The kart's heading the camera is turned to, smoothed. */
  heading: number;
}

export function chaseCamera(kart: Kart, view: Rect): ChaseCamera {
  const cam: ChaseCamera = { x: kart.x, y: kart.y, zoom: splitZoom(view), rotation: kart.heading + Math.PI / 2, heading: kart.heading };
  placeChase(cam, kart.x, kart.y, view);
  return cam;
}

/** Puts the camera's centre ahead of the kart, so the kart sits low in the view. */
function placeChase(cam: ChaseCamera, x: number, y: number, view: Rect): void {
  const ahead = ((KART_AT - 0.5) * view.h) / cam.zoom;
  cam.x = x + Math.cos(cam.heading) * ahead;
  cam.y = y + Math.sin(cam.heading) * ahead;
}

/** Follows the kart: turns with it smoothly, so bumps and spins do not throw the view about. */
export function followChase(cam: ChaseCamera, kart: Kart, view: Rect, dt: number): void {
  cam.zoom = splitZoom(view);
  cam.heading = lerpAngle(cam.heading, kart.heading, 1 - Math.exp(-4.5 * dt));
  cam.rotation = cam.heading + Math.PI / 2;
  const ahead = ((KART_AT - 0.5) * view.h) / cam.zoom;
  const wantX = kart.x + Math.cos(cam.heading) * ahead;
  const wantY = kart.y + Math.sin(cam.heading) * ahead;
  cam.x = damp(cam.x, wantX, 14, dt);
  cam.y = damp(cam.y, wantY, 14, dt);
}

/** The camera for the whole track inside `view`. */
export function wholeCamera(track: Track, view: Rect): Camera {
  return frameCamera(track.box, view, 8);
}

const quiet = new Map<Track, { x: number; y: number }>();

/**
 * A spot in the world for news in the whole-track view: as far from the road
 * as the track allows, and away from the start line where the leader is.
 */
export function quietSpot(track: Track): { x: number; y: number } {
  const known = quiet.get(track);
  if (known) return known;
  const start = pointAt(track, 0);
  const b = track.box;
  let best = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  let bestScore = -Infinity;
  for (let i = 1; i < 16; i++) {
    for (let j = 1; j < 10; j++) {
      const x = b.x + (b.w * i) / 16;
      const y = b.y + (b.h * j) / 10;
      const clear = nearest(track, x, y).d - track.halfWidth;
      const fromStart = Math.hypot(x - start.x, y - start.y);
      const score = Math.min(clear, 320) + 0.35 * Math.min(fromStart, 1400);
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  quiet.set(track, best);
  return best;
}

// Wall Hop's rules on the platform kit's world, stepped directly: hops, the
// wall slide, slick stone, knocks, gems, markers and the lava. Then a search
// over hop timings that climbs every piece, both ways round, without a hit.

import { describe, expect, it } from 'vitest';

import {
  DAZED_MS,
  GEM_REACH,
  LAVA_GRACE,
  LAVA_REACH,
  LAVA_WAIT_MS,
  SLICK_SLIDE,
  STICK_MS,
  TAP_BUFFER_MS,
  WALL_SLIDE,
  bodyOf,
  cloneClimb,
  createClimb,
  lavaTop,
  removeClimber,
  stepClimb,
  tap,
} from '../../client/src/games/wall-hop/climb.ts';
import type { Climb, ClimbEvent, Seat } from '../../client/src/games/wall-hop/climb.ts';
import { PIECES, PIECE_ROWS, TILE_PX } from '../../client/src/games/wall-hop/pieces.ts';
import type { Piece } from '../../client/src/games/wall-hop/pieces.ts';
import { MARKER_PX, shaftSource } from '../../client/src/games/wall-hop/shaft.ts';

const STEP = 1000 / 60;
const PLAIN = '#.......#';
const plainPiece = (id = 'plain'): Piece => ({ id, tier: 1, grid: Array.from({ length: PIECE_ROWS }, () => PLAIN) });
const custom = (rows: Record<number, string>): Piece => ({ id: 'custom', tier: 1, grid: Array.from({ length: PIECE_ROWS }, (_, r) => rows[r] ?? PLAIN) });

/** A shaft of the given pieces (bottom first) over the floor. */
function climbOf(pieces: readonly Piece[], seats: readonly Seat[] = [{ id: 'a', copy: 0, slot: 0 }], lava = false): Climb {
  return createClimb(shaftSource(pieces.map((piece) => ({ piece, mirrored: false }))), seats, { lava });
}

function run(climb: Climb, ms: number, each?: (events: ClimbEvent[]) => void): ClimbEvent[] {
  const all: ClimbEvent[] = [];
  for (let t = 0; t < ms; t += STEP) {
    const events = stepClimb(climb, STEP);
    each?.(events);
    all.push(...events);
  }
  return all;
}

/** Steps until an event of `type` for `id`, at most `ms`. Returns it, or null. */
function until(climb: Climb, type: ClimbEvent['type'], ms = 3000, id = 'a'): ClimbEvent | null {
  for (let t = 0; t < ms; t += STEP) {
    const hit = stepClimb(climb, STEP).find((e) => e.type === type && (!('id' in e) || e.id === id));
    if (hit) return hit;
  }
  return null;
}

const body = (climb: Climb, id = 'a') => bodyOf(climb, id)!;
const climber = (climb: Climb, id = 'a') => climb.climbers.get(id)!;

describe('Wall Hop climbing', () => {
  it('stands everyone on the floor at their start spot: left wall, right wall, middle', () => {
    const c = climbOf([plainPiece()], [
      { id: 'a', copy: 0, slot: 0 },
      { id: 'b', copy: 0, slot: 1 },
      { id: 'c', copy: 0, slot: 2 },
    ]);
    run(c, 300);
    const w = c.level.width;
    expect(body(c, 'a').x).toBeLessThan(w / 3);
    expect(body(c, 'b').x).toBeGreaterThan((2 * w) / 3);
    expect(Math.abs(body(c, 'c').x - w / 2)).toBeLessThan(TILE_PX);
    for (const id of ['a', 'b', 'c']) {
      expect(body(c, id).ground).toBe(true);
      expect(climber(c, id).height).toBeCloseTo(0, 0);
    }
  });

  it('hops across the shaft to the far wall, higher than it started', () => {
    const c = climbOf([plainPiece()]);
    run(c, 200);
    const x0 = body(c).x;
    tap(c, 'a');
    expect(until(c, 'hop', 200)).not.toBeNull();
    const held = until(c, 'hold', 800);
    expect(held).toMatchObject({ on: 'wall' });
    expect(body(c).x).toBeGreaterThan(x0 + 5 * TILE_PX);
    expect(body(c).wall).toBe(1);
    // About 2.7 tiles a hop from a wall; a little less from the floor.
    expect(climber(c).height).toBeGreaterThan(1.5 * TILE_PX);
    expect(climber(c).height).toBeLessThan(4 * TILE_PX);
  });

  it('slides down rock slowly while it waits', () => {
    const c = climbOf([plainPiece()]);
    run(c, 200);
    tap(c, 'a');
    until(c, 'hold', 1000);
    run(c, 400); // past the top of the arc
    const h0 = climber(c).height;
    run(c, 1000);
    const slid = h0 - climber(c).height;
    expect(slid).toBeGreaterThan(WALL_SLIDE * 0.6);
    expect(slid).toBeLessThan(WALL_SLIDE * 1.4);
  });

  it('slides fast down slick stone', () => {
    const c = climbOf([custom({ ...Object.fromEntries(Array.from({ length: 18 }, (_, r) => [r + 1, '#.......w'])) })]);
    run(c, 200);
    // Hop up out of the floor piece's plain rows until a landing on the slick right wall.
    for (let i = 0; i < 20; i++) {
      tap(c, 'a');
      until(c, 'hold', 1000);
      if (body(c).wall === 1 && climber(c).height > PIECE_ROWS * TILE_PX) break;
    }
    expect(climber(c).height).toBeGreaterThan(PIECE_ROWS * TILE_PX - 2 * TILE_PX);
    run(c, 150);
    const h0 = climber(c).height;
    run(c, 250);
    expect(h0 - climber(c).height).toBeGreaterThan(SLICK_SLIDE * 0.25 * 0.6);
  });

  it('holds the wall a moment, then hops back the other way', () => {
    const c = climbOf([plainPiece(), plainPiece()]);
    run(c, 200);
    tap(c, 'a');
    until(c, 'hold', 1000);
    const heights: number[] = [climber(c).height];
    for (let i = 0; i < 6; i++) {
      tap(c, 'a');
      const hop = until(c, 'hop', 400);
      expect(hop).not.toBeNull();
      expect(until(c, 'hold', 1000)).not.toBeNull();
      heights.push(climber(c).height);
    }
    for (let i = 1; i < heights.length; i++) expect(heights[i]!).toBeGreaterThan(heights[i - 1]! + 1.8 * TILE_PX);
    expect(climber(c).hops).toBe(7);
  });

  it('keeps a tap made just before landing, and drops one made too early', () => {
    const c = climbOf([plainPiece(), plainPiece()]);
    run(c, 200);
    tap(c, 'a');
    until(c, 'hop', 300);
    // Straight after take-off: far too early, forgotten by the time it lands.
    tap(c, 'a');
    until(c, 'hold', 1000);
    expect(until(c, 'hop', STICK_MS + TAP_BUFFER_MS + 100)).toBeNull();
    // Now hop, and tap again just before the landing.
    tap(c, 'a');
    until(c, 'hop', 300);
    run(c, 200);
    tap(c, 'a');
    until(c, 'hold', 1000);
    expect(until(c, 'hop', STICK_MS + 50)).not.toBeNull();
  });

  it('knocks a climber back across the shaft off spikes, dazed, then safe for a moment', () => {
    // Spikes all the way up the right wall of the piece over the floor: hop up until one lands there.
    const s = climbOf([custom(Object.fromEntries(Array.from({ length: PIECE_ROWS - 2 }, (_, r) => [r + 1, '#......<#'])))]);
    run(s, 200);
    let hurt: ClimbEvent | null = null;
    for (let i = 0; i < 20 && !hurt; i++) {
      tap(s, 'a');
      const events = run(s, 450);
      hurt = events.find((e) => e.type === 'hurt') ?? null;
    }
    expect(hurt).not.toBeNull();
    const k = climber(s);
    expect(k.hits).toBe(1);
    expect(body(s).vx).toBeLessThan(0);
    // Dazed: taps do nothing.
    tap(s, 'a');
    expect(run(s, DAZED_MS - 50).some((e) => e.type === 'hop')).toBe(false);
  });

  it('runs sliders up and down their stretch of wall, and they knock a climber who touches one', () => {
    const c = climbOf([custom({ 12: '#u......#' })]);
    const slider = c.world.state.platforms.find((p) => p.tag === 'slider')!;
    expect(slider).toBeDefined();
    expect(slider.hazard).toBe(true);
    const y0 = slider.y;
    const ys: number[] = [];
    run(c, 6000, () => ys.push(slider.y));
    expect(Math.min(...ys)).toBeLessThan(y0 - 4 * TILE_PX);
    expect(Math.max(...ys)).toBeGreaterThan(y0 - TILE_PX);
    // Put the climber in its way.
    const b = body(c);
    b.x = slider.x + slider.w / 2;
    b.y = slider.y + slider.h / 2;
    const events = run(c, 100);
    expect(events.some((e) => e.type === 'hurt')).toBe(true);
  });

  it('gives a gem to the first climber through it, once', () => {
    const c = climbOf([plainPiece()], [
      { id: 'a', copy: 0, slot: 0 },
      { id: 'b', copy: 1, slot: 0 },
    ]);
    const gem = { id: 'g', x: body(c).x, y: body(c).y - 1, takenBy: null, takenAt: 0 };
    c.gems.push(gem);
    const events = run(c, 100);
    expect(events.filter((e) => e.type === 'gem')).toEqual([{ type: 'gem', id: 'a', gem: 'g' }]);
    expect(climber(c, 'a').gems).toBe(1);
    expect(climber(c, 'b').gems).toBe(0);
    expect(GEM_REACH).toBeGreaterThan(0);
  });

  it('counts a marker every 10 m climbed', () => {
    const c = climbOf([plainPiece(), plainPiece(), plainPiece()]);
    run(c, 200);
    const markers: number[] = [];
    for (let i = 0; i < 30; i++) {
      tap(c, 'a');
      for (const e of run(c, 420)) if (e.type === 'marker') markers.push(e.markers);
    }
    expect(climber(c).best).toBeGreaterThan(2 * MARKER_PX);
    expect(markers.slice(0, 2)).toEqual([1, 2]);
    expect(climber(c).markers).toBe(Math.floor(climber(c).best / MARKER_PX));
  });

  it('lets the lava take a climber who stops, and only then', () => {
    const c = climbOf([plainPiece()], [{ id: 'a', copy: 0, slot: 0 }], true);
    const start = lavaTop(c);
    run(c, 1500);
    expect(lavaTop(c)).toBe(start);
    const out = until(c, 'out', 20_000);
    expect(out).toMatchObject({ type: 'out', id: 'a' });
    expect(climber(c).out).toBe(true);
    expect(body(c).y + body(c).h / 2).toBeGreaterThan(lavaTop(c) + LAVA_GRACE - 30);
    expect(body(c).active).toBe(false);
  });

  it('waits out its 2 s even behind a leader far ahead, then surges after them', () => {
    const c = climbOf([plainPiece(), plainPiece(), plainPiece()], [{ id: 'a', copy: 0, slot: 0 }], true);
    run(c, 100);
    const start = lavaTop(c);
    // Lift the leader far above the lava at once.
    body(c).y -= 3 * LAVA_REACH;
    expect(run(c, LAVA_WAIT_MS - 200)).not.toContainEqual({ type: 'surge', on: true });
    expect(lavaTop(c)).toBe(start);
    expect(run(c, 200)).toContainEqual({ type: 'surge', on: true });
    expect(c.surging).toBe(true);
    run(c, 2500);
    expect(lavaTop(c) - (body(c).y + body(c).h / 2)).toBeLessThan(LAVA_REACH * 1.2);
  });

  it('removes a kicked climber from the world at once', () => {
    const c = climbOf([plainPiece()], [
      { id: 'a', copy: 0, slot: 0 },
      { id: 'b', copy: 0, slot: 1 },
    ]);
    removeClimber(c, 'b');
    expect(c.climbers.has('b')).toBe(false);
    expect(bodyOf(c, 'b')).toBeUndefined();
    run(c, 100);
  });
});

// ---------------------------------------------------------------------------
// Every piece can be climbed without a hit
// ---------------------------------------------------------------------------

/** From a moment the climber holds on: wait `ms`, tap, and follow the hop to its next hold. Null on a hit or a fall. */
function tryHop(from: Climb, ms: number): Climb | null {
  const c = cloneClimb(from);
  const k = climber(c);
  for (let t = 0; t < ms; t += STEP) {
    const events = stepClimb(c, STEP);
    if (events.some((e) => e.type === 'hurt' || e.type === 'out')) return null;
    if (k.holdAt === null) return null; // slid off the end of a wall
  }
  tap(c, 'a');
  let hopped = false;
  for (let t = 0; t < 2500; t += STEP) {
    const events = stepClimb(c, STEP);
    if (events.some((e) => e.type === 'hurt' || e.type === 'out')) return null;
    if (events.some((e) => e.type === 'hop')) hopped = true;
    if (hopped && events.some((e) => e.type === 'hold')) return c;
  }
  return null;
}

const WAITS = Array.from({ length: 19 }, (_, i) => i * 100);

/** Depth-first over waits, shortest first, remembering where it has been. True once past the piece. */
function climbable(piece: Piece, mirrored: boolean): boolean {
  const source = shaftSource([
    { piece, mirrored },
    { piece: plainPiece(), mirrored: false },
  ]);
  const start = createClimb(source, [{ id: 'a', copy: 0, slot: 0 }], { lava: false });
  // Past the top of the piece (the second from the top of the shaft) with the whole body.
  const goal = start.floorTop - (start.level.height - 2 * PIECE_ROWS * TILE_PX) + 60;
  const moving = start.world.state.platforms.length > 0;
  const seen = new Set<string>();
  let budget = 6000;
  const search = (c: Climb): boolean => {
    if (climber(c).height >= goal) return true;
    const key = `${body(c).wall}:${Math.round(climber(c).height / 6)}:${moving ? Math.floor(c.world.state.time / 120) % 200 : 0}`;
    if (seen.has(key) || budget-- <= 0) return false;
    seen.add(key);
    for (const ms of WAITS) {
      const next = tryHop(c, ms);
      if (next && search(next)) return true;
    }
    return false;
  };
  run(start, 200);
  return search(start);
}

describe('Wall Hop pieces can all be climbed without a hit', () => {
  for (const piece of PIECES) {
    for (const mirrored of [false, true]) {
      it(`${piece.id}${mirrored ? ', mirrored' : ''}`, () => {
        expect(climbable(piece, mirrored)).toBe(true);
      }, 60_000);
    }
  }
});

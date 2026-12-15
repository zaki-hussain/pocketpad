// One cave on the platform kit, stepped directly: buoyancy, streams, stings,
// pins, spills, clams and sleeping bubbles.

import { describe, expect, it } from 'vitest';

import { teleport } from '../../client/src/games/_platform-kit/bodies.ts';
import { cameraBounds, playArea, viewOf } from '../../client/src/games/_platform-kit/camera.ts';
import { Dive, caveViewport, clamPearlY } from '../../client/src/games/bubble-dive/dive.ts';
import type { DiveEvent, DiverStart } from '../../client/src/games/bubble-dive/dive.ts';
import { TAG_LIFT, tagScale } from '../../client/src/games/bubble-dive/host.ts';
import {
  CLAM_CYCLE_MS,
  DIVER_BOX,
  DIVER_DRAWN,
  EDGE_BACK,
  EDGE_FRONT,
  HOVER_MS,
  MAX_VERTICAL,
  SAFE_MS,
  SPILL,
  SPILL_GRAB_MS,
  STREAM_SHIFT,
  TILE_SIZE,
  WATER_BOTTOM,
  WATER_TOP,
  caveSeconds,
  clamOpen,
  streamFlow,
} from '../../client/src/games/bubble-dive/rules.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, worldToStage } from '../../client/src/sdk/helpers.ts';

const SEED = 4242;
const starts = (n: number, pearls = 0): DiverStart[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, index: i, pearls, clams: 0, thefts: 0 }));

/** Steps for `ms`, collecting events. */
function run(dive: Dive, ms: number, holding: (id: string) => boolean = () => false): DiveEvent[] {
  const out: DiveEvent[] = [];
  for (let t = 0; t < ms; t += STEP_MS) out.push(...dive.step(holding));
  return out;
}

/** Where a world point is drawn on the stage. */
function onStage(dive: Dive, x: number, y: number): { x: number; y: number } {
  const view = viewOf(dive.camera);
  return worldToStage(view.camera, view.viewport, { x, y });
}

/** World centre of the first cell holding this tile type. */
function firstTile(dive: Dive, name: string): { x: number; y: number } | null {
  const index = dive.level.tiles.byName[name];
  const at = dive.world.state.cells.indexOf(index!);
  if (at < 0) return null;
  const col = at % dive.level.cols;
  const row = Math.floor(at / dive.level.cols);
  return { x: col * TILE_SIZE + TILE_SIZE / 2, y: row * TILE_SIZE + TILE_SIZE / 2 };
}

describe('Bubble Dive: a cave', () => {
  it('hovers everyone at GO, then holding rises and letting go sinks', () => {
    const dive = new Dive(1, SEED, starts(3));
    const y0 = dive.body('p2')!.y;
    run(dive, HOVER_MS - 200);
    expect(Math.abs(dive.body('p2')!.y - y0)).toBeLessThan(20);
    run(dive, 600, (id) => id === 'p2');
    const up = dive.body('p2')!.y;
    expect(up).toBeLessThan(y0 - 60);
    // Rising at full speed, it turns round in a moment, then sinks.
    run(dive, 1300);
    expect(dive.body('p2')!.y).toBeGreaterThan(up + 60);
  });

  it('keeps divers swimming at the cave pace, so they hold their place on screen', () => {
    const dive = new Dive(1, SEED, starts(1));
    const screenX = (): number => dive.body('p1')!.x - cameraBounds(dive.camera).x;
    run(dive, 1000);
    const before = screenX();
    run(dive, 1500, () => true);
    expect(Math.abs(screenX() - before)).toBeLessThan(60);
    // Over a long stretch of the opening (open water, no currents) it hardly slides at all.
    const settled = screenX();
    let n = 0;
    run(dive, 9000, () => n++ % 100 < 45);
    expect(Math.abs(screenX() - settled)).toBeLessThan(15);
  });

  it('drifts a diver back to its own column after a knock, so the trailing edge is no trap', () => {
    const dive = new Dive(1, SEED, starts(1));
    const screenX = (): number => dive.body('p1')!.x - cameraBounds(dive.camera).x;
    let n = 0;
    const rhythm = (): boolean => n++ % 100 < 45;
    run(dive, 1000, rhythm);
    const home = screenX();
    const body = dive.body('p1')!;
    teleport(body, cameraBounds(dive.camera).x + dive.margin.back + 40, body.y);
    run(dive, 6000, rhythm);
    expect(Math.abs(screenX() - home)).toBeLessThan(30);
  });

  it('runs its streams at the pace plus or minus a set amount, and they carry divers', () => {
    const dive = new Dive(1, SEED, starts(1));
    run(dive, 100);
    const forward = dive.world.state.zones.find((z) => z.tag === 'forward')!;
    expect(forward).toBeDefined();
    // Set from the pace before the step; the camera has sped up a hair since.
    expect(forward.flowX).toBeCloseTo(streamFlow(dive.pace, 1), 0);
    const body = dive.body('p1')!;
    // Bring the camera to the stream, so the screen's edges leave the diver in it.
    dive.camera.x = forward.x + 2 * TILE_SIZE + 600;
    dive.camera.px = dive.camera.x;
    teleport(body, forward.x + 2 * TILE_SIZE, forward.y + TILE_SIZE / 2);
    body.vx = dive.pace;
    // Hold lightly to stay in the stream: tap the button on and off.
    let n = 0;
    run(dive, 600, () => n++ % 3 === 0);
    expect(body.vx).toBeGreaterThan(dive.pace + STREAM_SHIFT * 0.5);
  });

  it('pops a diver on an urchin: it spills pearls, tumbles, and is safe for a moment', () => {
    const dive = new Dive(2, SEED, starts(2, 5));
    const urchin = firstTile(dive, 'urchin')!;
    expect(urchin).not.toBeNull();
    run(dive, HOVER_MS + 100);
    const body = dive.body('p1')!;
    teleport(body, urchin.x, urchin.y);
    const events = run(dive, STEP_MS * 2);
    const pop = events.find((e) => e.type === 'pop');
    expect(pop).toMatchObject({ type: 'pop', diver: 'p1', reason: 'sting', spilled: SPILL });
    // Less what it spilled, plus any pearl it touched by the urchin.
    const took = events.filter((e) => e.type === 'pearl' && e.diver === 'p1').length;
    expect(dive.diver('p1')!.pearls).toBe(5 - SPILL + took);
    expect(dive.pearls.filter((p) => p.spilledBy === 'p1')).toHaveLength(SPILL);
    // Still touching it: no second pop while safe.
    teleport(body, urchin.x, urchin.y);
    expect(run(dive, SAFE_MS - 200).filter((e) => e.type === 'pop')).toHaveLength(0);
  });

  it('bobs its jellies up and down, and a jelly stings without blocking', () => {
    const dive = new Dive(3, SEED, starts(2, 4));
    const jellies = dive.world.state.platforms.filter((p) => p.tag === 'jelly');
    expect(jellies.length).toBeGreaterThan(0);
    const jelly = jellies[0]!;
    const y0 = jelly.y;
    const ys: number[] = [];
    for (let i = 0; i < 6; i++) {
      run(dive, 500);
      ys.push(jelly.y);
    }
    // It travels the full bob and comes back.
    expect(Math.max(...ys.map((y) => Math.abs(y - y0)))).toBeGreaterThan(TILE_SIZE * 2);
    expect(new Set(ys.map(Math.round)).size).toBeGreaterThan(3);

    const body = dive.body('p1')!;
    teleport(body, jelly.x + jelly.w / 2, jelly.y + jelly.h / 2);
    const events = run(dive, STEP_MS * 2);
    expect(events.find((e) => e.type === 'pop')).toMatchObject({ type: 'pop', diver: 'p1', reason: 'sting' });
    // It passed through rather than resting on the jelly.
    expect(body.support).toBeNull();
  });

  it('lets another diver grab spilled pearls, counted as a theft; the owner only later', () => {
    const dive = new Dive(2, SEED, starts(2, 3));
    const urchin = firstTile(dive, 'urchin')!;
    run(dive, HOVER_MS + 100);
    teleport(dive.body('p1')!, urchin.x, urchin.y);
    run(dive, STEP_MS * 2);
    const spill = dive.pearls.find((p) => p.spilledBy === 'p1' && !p.taken)!;
    run(dive, SPILL_GRAB_MS + 50);
    teleport(dive.body('p2')!, spill.x, spill.y);
    const events = run(dive, STEP_MS * 2);
    expect(events).toContainEqual(expect.objectContaining({ type: 'pearl', diver: 'p2', from: 'p1' }));
    expect(dive.diver('p2')!.thefts).toBeGreaterThanOrEqual(1);
  });

  it('gives a big pearl from a clam only while it is open', () => {
    const dive = new Dive(2, SEED, starts(1));
    const clam = dive.clams[0]!;
    expect(clam).toBeDefined();
    run(dive, HOVER_MS + 100);
    const body = dive.body('p1')!;
    // Wait for a shut moment, sit by the pearl: nothing. Then it opens: taken.
    while (clamOpen(clam, dive.time)) dive.step(() => false);
    teleport(body, clam.x, clamPearlY(clam));
    expect(dive.step(() => false).some((e) => e.type === 'pearl' && e.big)).toBe(false);
    let got = false;
    for (let t = 0; t < CLAM_CYCLE_MS && !got; t += STEP_MS) {
      teleport(body, clam.x, clamPearlY(clam));
      got = dive.step(() => false).some((e) => e.type === 'pearl' && e.big);
    }
    expect(got).toBe(true);
    expect(dive.diver('p1')!.clams).toBe(1);
    expect(clam.taken).toBe(true);
  });

  it('pops a diver the screen edge pins against rock, and floats it out ahead', () => {
    const dive = new Dive(1, SEED, starts(1, 4));
    // Never holding, it sinks to the floor and the opening's floor bump catches it.
    const events = run(dive, 12_000);
    const pinned = events.find((e) => e.type === 'pop' && e.reason === 'pinned');
    expect(pinned).toBeDefined();
    const body = dive.body('p1')!;
    const view = cameraBounds(dive.camera);
    expect(body.x).toBeGreaterThanOrEqual(view.x + dive.margin.back - TILE_SIZE);
  });

  it('never lets anyone fall behind, and ends when the cave has scrolled by', () => {
    const dive = new Dive(1, SEED, starts(4));
    let flip = 0;
    let ended = 0;
    const ms = caveSeconds(1, dive.travel) * 1000;
    for (let t = 0; t < ms + 3000 && !ended; t += STEP_MS) {
      flip += 1;
      const events = dive.step((id) => (flip + Number(id.slice(1)) * 40) % 160 < 70);
      if (events.some((e) => e.type === 'end')) ended = t;
      const view = cameraBounds(dive.camera);
      for (const d of dive.list()) {
        const b = dive.body(d.id)!;
        expect(b.x).toBeGreaterThan(view.x);
        expect(b.y).toBeGreaterThan(WATER_TOP - 1);
        expect(b.y).toBeLessThan(WATER_BOTTOM + 1);
      }
    }
    expect(ended).toBeGreaterThan(ms - 2000);
    expect(ended).toBeLessThan(ms + 2000);
  });

  it('floats a sleeping diver mid-water through the rock, taking nothing, and wakes it safe', () => {
    const dive = new Dive(1, SEED, starts(2));
    dive.setAsleep('p1', true);
    const pearlsBefore = dive.diver('p1')!.pearls;
    const events = run(dive, 8000);
    expect(events.filter((e) => e.type !== 'current' && 'diver' in e && e.diver === 'p1')).toHaveLength(0);
    expect(dive.diver('p1')!.pearls).toBe(pearlsBefore);
    const body = dive.body('p1')!;
    expect(Math.abs(body.y - (WATER_TOP + WATER_BOTTOM) / 2)).toBeLessThan(TILE_SIZE);
    dive.setAsleep('p1', false);
    expect(dive.diver('p1')!.safeUntil).toBeGreaterThan(dive.time);
    expect(body.active).toBe(true);
  });

  it('bumps divers softly apart, and a sleeping one passes through the rest', () => {
    const dive = new Dive(1, SEED, starts(3));
    run(dive, 500);
    const a = dive.body('p1')!;
    const b = dive.body('p2')!;
    const left = cameraBounds(dive.camera).x;
    teleport(a, left + 700, 600);
    teleport(b, left + 704, 600);
    run(dive, 300, () => true);
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(a.w * 0.9);

    dive.setAsleep('p3', true);
    const c = dive.body('p3')!;
    teleport(c, a.x, a.y);
    const ax = a.x - cameraBounds(dive.camera).x;
    run(dive, 100, () => true);
    expect(Math.abs(a.x - cameraBounds(dive.camera).x - ax)).toBeLessThan(10);
  });

  it('removes a kicked diver at once', () => {
    const dive = new Dive(1, SEED, starts(3));
    dive.remove('p2');
    expect(dive.diver('p2')).toBeUndefined();
    expect(dive.body('p2')).toBeUndefined();
    run(dive, 500);
  });

  it('pushes at x 100 on screen and holds divers back at x 1720', () => {
    for (const n of [1, 12]) {
      const dive = new Dive(1, SEED, starts(n));
      run(dive, HOVER_MS + 100);
      const ahead = dive.body('p1')!;
      const behind = dive.body(n === 1 ? 'p1' : 'p2')!;
      const view = cameraBounds(dive.camera);
      teleport(ahead, view.x + view.w - 10, 700);
      run(dive, STEP_MS);
      expect(onStage(dive, ahead.x + ahead.w / 2, ahead.y).x).toBeCloseTo(STAGE_WIDTH - EDGE_FRONT, 0);
      if (n > 1) {
        teleport(behind, cameraBounds(dive.camera).x + 5, 820);
        run(dive, STEP_MS);
        expect(onStage(dive, behind.x - behind.w / 2, behind.y).x).toBeCloseTo(EDGE_BACK, 0);
      }
    }
  });

  it('draws the cave under the score strip and the clock at every count, ceiling divers and their tags included', () => {
    for (let n = 1; n <= 12; n++) {
      const area = playArea({ players: n, clock: true });
      const viewport = caveViewport(n);
      // Its rock reaches the top of the stage, and its floor the bottom.
      expect(viewport.y).toBeLessThanOrEqual(0);
      expect(viewport.y + viewport.h).toBeCloseTo(STAGE_HEIGHT, 6);
      expect(viewport.w).toBe(STAGE_WIDTH);
      const dive = new Dive(1, SEED, starts(n));
      expect(dive.camera.viewport).toEqual(viewport);
      // Everyone holds and rises to the ceiling of the opening.
      run(dive, 3000, () => true);
      const zoom = dive.zoom;
      expect(zoom).toBeGreaterThan(0.85);
      expect(zoom).toBeLessThan(1);
      let top = Infinity;
      for (const d of dive.list()) {
        const body = dive.body(d.id)!;
        top = Math.min(top, body.y);
        const at = onStage(dive, body.x, body.y);
        // The bubble at its most swollen, and the name tag over it (its pill is 1.5 times its 28 px text, plus its edge).
        expect(at.y - (DIVER_DRAWN / 2) * 1.06 * zoom).toBeGreaterThanOrEqual(area.y);
        const tagTop = at.y - TAG_LIFT * zoom - (28 * tagScale(zoom) * 1.5) / 2 - 2;
        expect(tagTop).toBeGreaterThanOrEqual(area.y);
        // Name tags keep the kit's 20 px floor.
        expect(28 * tagScale(zoom)).toBeGreaterThanOrEqual(20);
      }
      expect(top).toBeCloseTo(WATER_TOP + DIVER_BOX / 2, 0);
    }
  });

  it('takes and spills nothing once the cave has ended, though divers drift on', () => {
    const dive = new Dive(2, SEED, starts(2, 5));
    const urchin = firstTile(dive, 'urchin')!;
    run(dive, HOVER_MS + 100);
    dive.rest();
    expect(dive.rested).toBe(true);
    teleport(dive.body('p1')!, urchin.x, urchin.y);
    const pearl = dive.pearls.find((p) => !p.taken)!;
    teleport(dive.body('p2')!, pearl.x, pearl.y);
    const events = run(dive, 1000);
    expect(events.filter((e) => e.type === 'pop' || e.type === 'pearl')).toEqual([]);
    expect(pearl.taken).toBe(false);
    expect(dive.diver('p1')!.pearls).toBe(5);
    expect(dive.diver('p2')!.pearls).toBe(5);
    expect(dive.over).toBe(false);
  });

  it('wakes a diver hovering where it is, like everyone else, once the cave has ended', () => {
    const dive = new Dive(1, SEED, starts(2));
    run(dive, HOVER_MS + 500);
    dive.setAsleep('p1', true);
    run(dive, 2000);
    dive.rest();
    run(dive, 500);
    dive.setAsleep('p1', false);
    const body = dive.body('p1')!;
    const y = body.y;
    expect(dive.diver('p1')!.hovering).toBe(true);
    run(dive, 2500);
    expect(Math.abs(body.y - y)).toBeLessThan(15);
    expect(Math.abs(dive.body('p2')!.vy)).toBeLessThan(30);
    // Woken mid-cave instead, it sinks unless held.
    const mid = new Dive(1, SEED, starts(2));
    run(mid, HOVER_MS + 500);
    mid.setAsleep('p1', true);
    run(mid, 1000);
    mid.setAsleep('p1', false);
    expect(mid.diver('p1')!.hovering).toBe(false);
  });

  it('caps a rise at the most a diver may rise, even holding in a vent', () => {
    const dive = new Dive(2, SEED, starts(1));
    const vent = dive.world.state.zones.find((z) => z.tag === 'vent')!;
    expect(vent).toBeDefined();
    run(dive, HOVER_MS + 100);
    // Bring the camera to the vent, so the screen's edges leave the diver in it.
    dive.camera.x = vent.x + vent.w / 2;
    dive.camera.px = dive.camera.x;
    const body = dive.body('p1')!;
    let fastest = 0;
    teleport(body, vent.x + vent.w / 2, vent.y + vent.h - TILE_SIZE / 2);
    for (let i = 0; i < 90 && body.y > vent.y + TILE_SIZE; i++) {
      // Kept in the vent's column while it rises.
      body.x = vent.x + vent.w / 2;
      body.px = body.x;
      dive.step(() => true);
      fastest = Math.max(fastest, -body.vy);
    }
    expect(fastest).toBeGreaterThan(400);
    expect(fastest).toBeLessThanOrEqual(MAX_VERTICAL + 1e-6);
  });

  it('leaves crowd pearls out for a small group', () => {
    const small = new Dive(1, SEED, starts(2)).pearls.length;
    const some = new Dive(1, SEED, starts(5)).pearls.length;
    const many = new Dive(1, SEED, starts(9)).pearls.length;
    expect(some).toBeGreaterThan(small);
    expect(many).toBeGreaterThan(some);
  });
});

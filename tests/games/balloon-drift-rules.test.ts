// Balloon Drift's rules that need no world: the pace, floating, steering and
// Puff, bumps, birds' flight, scoring, and the phone screens.

import { describe, expect, it } from 'vitest';
import { partsOf, screenProblems } from '../../shared/controller.ts';
import {
  BOB_PX,
  BUMP_MIN,
  CRUISE_Y,
  LAST_ONE_PACE,
  PACE,
  PUFF_ACCEPT_MS,
  PUFF_COOLDOWN_MS,
  RECOVER_DOWN,
  RECOVER_UP,
  STEER_SPEED,
  SWOOP_PX,
  awardsFor,
  birdAt,
  bumpPush,
  canPuff,
  floatVelocity,
  paceAt,
  placementsByPoints,
  puffVelocity,
} from '../../client/src/games/balloon-drift/rules.ts';
import { flyScreen, madeItScreen, poppedScreen } from '../../client/src/games/balloon-drift/screens.ts';
import { manifest } from '../../client/src/games/balloon-drift/manifest.ts';

const DT = 1 / 60;

/**
 * A balloon in a view climbing at `pace`: its stage y over `seconds`, with the
 * stick at `stick` and a Puff at each time in `puffs` (seconds).
 */
function fly(options: { pace: number; seconds: number; y?: number; stick?: number; puffs?: number[] }): { ys: number[]; vxs: number[] } {
  let v = { vx: 0, vy: -options.pace };
  let y = options.y ?? CRUISE_Y;
  const ys: number[] = [];
  const vxs: number[] = [];
  const puffs = new Set((options.puffs ?? []).map((s) => Math.round(s * 60)));
  for (let i = 0; i < options.seconds * 60; i++) {
    v = floatVelocity(v, options.stick ?? 0, y, options.pace, i * DT * 1000, 0, DT);
    if (puffs.has(i)) v = puffVelocity(v, options.stick ?? 0);
    // On the stage: the world moves by vy, the view climbs by pace.
    y += (v.vy + options.pace) * DT;
    ys.push(y);
    vxs.push(v.vx);
  }
  return { ys, vxs };
}

describe('balloon drift pace', () => {
  it('eases in after GO, then holds each round’s pace', () => {
    expect(paceAt(1, 0, false)).toBe(0);
    expect(paceAt(1, 700, false)).toBeGreaterThan(0);
    expect(paceAt(1, 700, false)).toBeLessThan(PACE[0]);
    expect(paceAt(1, 1500, false)).toBe(PACE[0]);
    expect(paceAt(2, 20_000, false)).toBe(PACE[1]);
    expect(paceAt(3, 20_000, false)).toBe(PACE[2]);
  });

  it('climbs faster with one balloon left', () => {
    expect(paceAt(2, 20_000, true)).toBeCloseTo(PACE[1] * LAST_ONE_PACE);
  });
});

describe('balloon drift floating', () => {
  it('holds a balloon left alone at cruising height, bobbing gently', () => {
    const { ys } = fly({ pace: 175, seconds: 12 });
    for (const y of ys) expect(Math.abs(y - CRUISE_Y)).toBeLessThan(BOB_PX * 2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(BOB_PX / 2);
  });

  it('rises back up after being pushed down, never faster than RECOVER_UP over the view', () => {
    const { ys } = fly({ pace: 150, seconds: 6, y: CRUISE_Y + 300 });
    for (let i = 1; i < ys.length; i++) expect(ys[i - 1]! - ys[i]!).toBeLessThanOrEqual((RECOVER_UP + 40) * DT);
    expect(Math.abs(ys.at(-1)! - CRUISE_Y)).toBeLessThan(30);
  });

  it('sinks back down after a Puff, never faster than RECOVER_DOWN over the view', () => {
    const { ys } = fly({ pace: 200, seconds: 8, puffs: [0.5] });
    const top = Math.min(...ys);
    // A Puff climbs about three tiles.
    expect(CRUISE_Y - top).toBeGreaterThan(120);
    expect(CRUISE_Y - top).toBeLessThan(260);
    const at = ys.indexOf(top);
    for (let i = at + 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!).toBeLessThanOrEqual((RECOVER_DOWN + 40) * DT);
    expect(Math.abs(ys.at(-1)! - CRUISE_Y)).toBeLessThan(30);
  });

  it('steers to full speed in about a second, with a floaty drift after letting go', () => {
    const { vxs } = fly({ pace: 150, seconds: 1.2, stick: 1 });
    expect(vxs[9]!).toBeLessThan(STEER_SPEED * 0.5);
    expect(vxs.at(-1)!).toBeGreaterThan(STEER_SPEED * 0.95);
    let v = { vx: STEER_SPEED, vy: -150 };
    for (let i = 0; i < 15; i++) v = floatVelocity(v, 0, CRUISE_Y, 150, 0, 0, DT);
    expect(v.vx).toBeGreaterThan(STEER_SPEED * 0.3);
  });

  it('puffs up and along the stick', () => {
    const v = puffVelocity({ vx: 0, vy: -150 }, -1);
    expect(v.vy).toBeLessThan(-150 - 400);
    expect(v.vx).toBeLessThan(-200);
  });

  it('lets a Puff through only after its cooldown, a little before the phone’s ring ends', () => {
    expect(canPuff(1000, Number.NEGATIVE_INFINITY)).toBe(true);
    expect(canPuff(1000 + PUFF_ACCEPT_MS - 1, 1000)).toBe(false);
    expect(canPuff(1000 + PUFF_ACCEPT_MS, 1000)).toBe(true);
    expect(PUFF_ACCEPT_MS).toBeLessThan(PUFF_COOLDOWN_MS);
  });

  it('pushes bumping balloons apart, harder the faster they meet', () => {
    expect(bumpPush({ vx: 0, vy: 0 }, { vx: 0, vy: 0 }, 1, 0).push).toBe(BUMP_MIN);
    const hard = bumpPush({ vx: 400, vy: 0 }, { vx: -400, vy: 0 }, 1, 0);
    expect(hard.closing).toBe(800);
    expect(hard.push).toBeGreaterThan(BUMP_MIN);
    // Moving apart already: only the least push.
    expect(bumpPush({ vx: -300, vy: 0 }, { vx: 300, vy: 0 }, 1, 0).push).toBe(BUMP_MIN);
  });
});

describe('balloon drift birds', () => {
  const bird = { x0: 300, y0: 500, min: 200, max: 800, dir: 1 as const, speed: 200, swoop: false };

  it('sets off from its spot the way it faces and turns at each end', () => {
    expect(birdAt(bird, 0)).toEqual({ x: 300, y: 500, dir: 1 });
    expect(birdAt(bird, 1000).x).toBeCloseTo(500);
    expect(birdAt(bird, 2500)).toMatchObject({ x: 800, dir: 1 });
    expect(birdAt(bird, 3000)).toMatchObject({ dir: -1 });
    expect(birdAt(bird, 3000).x).toBeCloseTo(700);
    expect(birdAt({ ...bird, dir: -1 }, 250).x).toBeCloseTo(250);
    expect(birdAt({ ...bird, dir: -1 }, 1000)).toMatchObject({ dir: 1 });
  });

  it('never leaves its span, and a swooper rises and falls', () => {
    const swooper = { ...bird, swoop: true };
    let lowest = Infinity;
    let highest = -Infinity;
    for (let ms = 0; ms < 20_000; ms += 37) {
      const at = birdAt(swooper, ms);
      expect(at.x).toBeGreaterThanOrEqual(bird.min - 1e-6);
      expect(at.x).toBeLessThanOrEqual(bird.max + 1e-6);
      lowest = Math.min(lowest, at.y);
      highest = Math.max(highest, at.y);
    }
    expect(highest - lowest).toBeGreaterThan(SWOOP_PX * 1.8);
  });
});

describe('balloon drift scoring', () => {
  it('places by points, sharing equal points', () => {
    const placements = placementsByPoints([
      { id: 'p1', points: 5, seat: 0 },
      { id: 'p2', points: 9, seat: 1 },
      { id: 'p3', points: 5, seat: 2 },
      { id: 'p4', points: 0, seat: 3 },
    ]);
    expect(placements).toEqual([['p2'], ['p1', 'p3'], ['p4']]);
  });

  it('gives each award to its leader, only when earned', () => {
    expect(
      awardsFor([
        { id: 'p1', seat: 0, stars: 2, summits: 0 },
        { id: 'p2', seat: 1, stars: 4, summits: 0 },
      ]),
    ).toEqual([{ playerId: 'p2', title: 'Most stars', value: '4' }]);
    expect(
      awardsFor([
        { id: 'p1', seat: 0, stars: 1, summits: 2 },
        { id: 'p2', seat: 1, stars: 1, summits: 2 },
      ]),
    ).toEqual([
      { playerId: 'p1', title: 'Most stars', value: '1' },
      { playerId: 'p1', title: 'Most summits', value: '2' },
    ]);
    expect(awardsFor([{ id: 'p1', seat: 0, stars: 0, summits: 0 }])).toEqual([]);
  });
});

describe('balloon drift phone and card', () => {
  it('flies with a horizontal stick and one Puff button with its cooldown ring', () => {
    const screen = flyScreen(4);
    expect(screenProblems(screen)).toEqual([]);
    expect(screen).toMatchObject({
      template: 'gamepad',
      left: { type: 'joystick', mode: 'horizontal' },
      right: [{ type: 'button', label: 'Puff', icon: 'fire', cooldownMs: PUFF_COOLDOWN_MS }],
      status: { score: 4 },
    });
  });

  it('says what popped you and where you placed, or that you made it', () => {
    const popped = poppedScreen(3, 'bird', 6);
    expect(screenProblems(popped)).toEqual([]);
    expect(popped).toMatchObject({ template: 'message', status: { title: 'Popped', text: 'Bird', place: 3, tone: 'bad' } });
    const made = madeItScreen(11);
    expect(screenProblems(made)).toEqual([]);
    expect(made).toMatchObject({ template: 'message', status: { title: 'Made it', icon: 'sun', score: 11, tone: 'good' } });
  });

  it('keeps every word on the phone and the card to a few', () => {
    const words = (s: string | undefined): number => (s ? s.split(/\s+/).length : 0);
    for (const screen of [flyScreen(0), poppedScreen(1, 'thorns', 0), madeItScreen(0)]) {
      for (const part of partsOf(screen)) {
        const p = part as { label?: string; title?: string; text?: string };
        expect(words(p.label)).toBeLessThanOrEqual(2);
        expect(words(p.title)).toBeLessThanOrEqual(2);
        expect(words(p.text)).toBeLessThanOrEqual(2);
      }
    }
    expect(manifest.howTo).toHaveLength(3);
    for (const line of manifest.howTo) expect(words(line)).toBeLessThanOrEqual(5);
    expect(manifest).toMatchObject({ id: 'balloon-drift', category: 'arcade', minPlayers: 1, maxPlayers: 12 });
  });
});

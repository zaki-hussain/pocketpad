// Light & Shadow's six levels: each parses cleanly, the solver finds a way
// through that needs both sides, and the solver's way plays out for real with
// the kit's physics (play.ts), a scripted Light and Shadow walking, jumping
// and flipping until both stand at their doors.

import { describe, expect, it } from 'vitest';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { parseLevel, validateLevel } from '../../client/src/games/_platform-kit/level.ts';
import { makeTileset } from '../../client/src/games/_platform-kit/tiles.ts';
import { overlapsSolid } from '../../client/src/games/_platform-kit/world.ts';
import { requestJump, teleport } from '../../client/src/games/_platform-kit/bodies.ts';
import type { Body } from '../../client/src/games/_platform-kit/bodies.ts';
import { FIRST_LIGHT, LEVELS, LIGHT_TILES, THING_TYPES } from '../../client/src/games/light-and-shadow/levels.ts';
import { buildRig } from '../../client/src/games/light-and-shadow/light.ts';
import type { Role } from '../../client/src/games/light-and-shadow/light.ts';
import { solveLevel } from '../../client/src/games/light-and-shadow/solve.ts';
import type { SolveStep } from '../../client/src/games/light-and-shadow/solve.ts';
import { bodyOf, createPlay, everyoneHome, memberOf, now, stepPlay } from '../../client/src/games/light-and-shadow/play.ts';
import type { Play, PlayEvent } from '../../client/src/games/light-and-shadow/play.ts';
import { GHOST_MS } from '../../client/src/games/light-and-shadow/rules.ts';

const TILES = makeTileset(LIGHT_TILES);
const ID: Record<Role, string> = { light: 'sun', shadow: 'moon' };
/** The longest a single step of a solution may take, in world time. */
const STEP_LIMIT_MS = 5000;

const cellOf = (play: Play, body: Body): number => {
  const tile = play.rig.tile;
  return Math.floor(body.y / tile) * play.rig.cols + Math.floor(body.x / tile);
};

const at = (play: Play, cell: number): string => `(${cell % play.rig.cols},${Math.floor(cell / play.rig.cols)})`;

/** Stick towards an x, easing off close to it. */
const steer = (body: Body, x: number): number => {
  const dx = x - body.x;
  return Math.abs(dx) < 2 ? 0 : Math.max(-1, Math.min(1, dx / 24));
};

/** Plays one solver step: runs the world until both stand where the solver says. Returns a problem, or null. */
function playStep(play: Play, step: SolveStep): string | null {
  const id = ID[step.who];
  const tile = play.rig.tile;
  const cols = play.rig.cols;
  const targetX = ((step.cell % cols) + 0.5) * tile;
  let jumped = false;
  let flipped = false;
  for (let t = 0; t < STEP_LIMIT_MS; t += STEP_MS) {
    for (const role of ['light', 'shadow'] as const) {
      const body = bodyOf(play, ID[role])!;
      body.move = 0;
      body.jumpHeld = false;
    }
    const body = bodyOf(play, id)!;
    const flips: string[] = [];
    if (step.kind === 'flip') {
      if (!flipped && body.ground) {
        flips.push(id);
        flipped = true;
      }
    } else if (memberOf(play, id)!.respawnAt === null) {
      if (step.jump && !jumped && body.ground) {
        requestJump(body);
        jumped = true;
      }
      body.jumpHeld = jumped;
      // A high jump goes up first, then across, as a player would beside a ledge with room under it.
      const floorY = (Math.floor(step.cell / cols) + 1) * tile;
      const below = body.y + body.h / 2 > floorY - 2 && body.vy < 0;
      body.move = step.jump && step.jump[0] >= 2 && below ? 0 : steer(body, targetX);
    }
    stepPlay(play, flips, STEP_MS);
    const settled = (['light', 'shadow'] as const).every((role) => {
      const b = bodyOf(play, ID[role])!;
      const want = role === 'light' ? step.light : step.shadow;
      return memberOf(play, ID[role])!.respawnAt === null && b.active && b.ground && Math.abs(b.vx) < 1 && cellOf(play, b) === want;
    });
    if (settled && (step.kind === 'flip' ? flipped : Math.abs(body.x - targetX) < 4)) return null;
  }
  const where = (role: Role): string => at(play, cellOf(play, bodyOf(play, ID[role])!));
  return `${step.who} ${step.kind}${step.jump ? ` jump ${step.jump.join('/')}` : ''} to ${at(play, step.cell)}: light at ${where('light')} (want ${at(play, step.light)}), shadow at ${where('shadow')} (want ${at(play, step.shadow)})`;
}

describe('Light & Shadow levels', () => {
  it('has six levels with distinct names', () => {
    expect(LEVELS).toHaveLength(6);
    expect(new Set(LEVELS.map((l) => l.name)).size).toBe(6);
  });

  for (const source of LEVELS) {
    describe(source.name ?? '?', () => {
      it('is a valid level', () => {
        expect(validateLevel(source, { tiles: TILES, types: THING_TYPES })).toEqual([]);
        const level = parseLevel(source, TILES);
        const rig = buildRig(level);
        expect(rig.lamps.length).toBeGreaterThan(0);
        expect(rig.levers.length + rig.plates.length).toBeGreaterThan(0);
        // Every lever and plate drives a lamp.
        for (const s of [...rig.levers, ...rig.plates]) expect(s.lamps.length).toBeGreaterThan(0);
      });

      it('needs both sides in the solver\'s model (light-and-shadow-solo.test.ts checks it with real physics)', () => {
        const level = parseLevel(source, TILES);
        const rig = buildRig(level);
        expect(solveLevel(level, rig)).not.toBeNull();
        expect(solveLevel(level, rig, { forbid: 'light' })).toBeNull();
        expect(solveLevel(level, rig, { forbid: 'shadow' })).toBeNull();
      });

      it('plays through with the kit physics', () => {
        const level = parseLevel(source, TILES);
        const rig = buildRig(level);
        const steps = solveLevel(level, rig)!;
        const play = createPlay(level, 7, [
          { id: ID.light, role: 'light' },
          { id: ID.shadow, role: 'shadow' },
        ]);
        // Settle at the start.
        for (let t = 0; t < 500; t += STEP_MS) stepPlay(play, [], STEP_MS);
        const problems: string[] = [];
        for (const [i, step] of steps.entries()) {
          const problem = playStep(play, step);
          if (problem) {
            problems.push(`step ${i + 1}/${steps.length}: ${problem}`);
            break;
          }
        }
        expect(problems).toEqual([]);
        expect(everyoneHome(play, () => true)).toBe(true);
      });
    });
  }
});

describe('Light & Shadow squish', () => {
  /** Shadow deep inside First Light's lit bridge (air to Shadow) when lever a puts its lamp out. */
  const caught = (ghostMs: number): { play: Play; events: PlayEvent[] } => {
    const play = createPlay(parseLevel(FIRST_LIGHT, TILES), 7, [
      { id: ID.light, role: 'light' },
      { id: ID.shadow, role: 'shadow' },
    ]);
    for (let t = 0; t < GHOST_MS + 200; t += STEP_MS) stepPlay(play, [], STEP_MS);
    const moon = bodyOf(play, ID.shadow)!;
    teleport(moon, 8.5 * play.rig.tile, 9.5 * play.rig.tile);
    memberOf(play, ID.shadow)!.ghostUntil = now(play) + ghostMs;
    play.levers[0] = true;
    const events: PlayEvent[] = [];
    for (let t = 0; t < 120; t += STEP_MS) events.push(...stepPlay(play, [], STEP_MS));
    return { play, events };
  };

  it('sends home a player caught inside a block that turns solid for them', () => {
    expect(caught(0).events).toContainEqual(expect.objectContaining({ type: 'fall', id: ID.shadow, squish: true }));
  });

  it('spares a player still see-through after coming back: the world eases them out instead', () => {
    const { play, events } = caught(60);
    expect(events.some((e) => e.type === 'fall')).toBe(false);
    const moon = bodyOf(play, ID.shadow)!;
    expect(moon.active).toBe(true);
    expect(overlapsSolid(play.world, moon)).toBe(false);
    expect(memberOf(play, ID.shadow)!.caught).toBe(false);
  });
});

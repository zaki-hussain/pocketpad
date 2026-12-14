// A round's course: the run-up, then sections picked with the round's seed,
// each the right way up or upside down, a breather now and then, until the
// course is long enough for the round's time limit. Picking is plain data and
// repeatable from the seed (so a host refresh replays the same course); the
// kit stitches the picks into one long level.

import { createRandom } from '../../sdk/helpers.ts';
import { TILE, makeTileset, parseLevel, stitchLevels } from '../_platform-kit/index.ts';
import type { Edges, Level, LevelSource, Tileset } from '../_platform-kit/index.ts';
import { BREATHER_EVERY, RUN_UP_COLS, courseLength, spacerAt, tiersAt } from './rules.ts';
import { BREATHER, COURSE_LEGEND, MIRROR_CHARS, SECTIONS, plainGrid } from './sections.ts';
import type { Section } from './sections.ts';

export const RUN_UP: Section = { name: 'Run-up', tier: 0, grid: plainGrid(RUN_UP_COLS) };

export interface Pick {
  section: Section;
  /** Upside down: floor and ceiling swapped. */
  mirrored: boolean;
  /** Plain columns before it (spacerAt). Default none. */
  pad?: number;
}

/** Rock walls at the ends; open above and below, so a runner who drops through a gap leaves the level. */
export const COURSE_EDGES: Readonly<Edges> = { left: 'solid', right: 'solid', top: 'open', bottom: 'open' };

/** The section upside down: rows in reverse, spikes and shutters turned over. */
export function mirrorGrid(grid: readonly string[]): string[] {
  return grid
    .slice()
    .reverse()
    .map((row) => [...row].map((c) => MIRROR_CHARS[c] ?? c).join(''));
}

/** The kit's level source for one pick. */
export function pickSource(pick: Pick): LevelSource {
  const grid = pick.mirrored ? mirrorGrid(pick.section.grid) : pick.section.grid.slice();
  const pad = plainGrid(pick.pad ?? 0);
  return {
    name: pick.section.name,
    grid: grid.map((row, r) => pad[r]! + row),
    legend: COURSE_LEGEND,
    edges: { ...COURSE_EDGES },
  };
}

export function columnsOf(section: Section): number {
  return section.grid[0]!.length;
}

/** A pick's width in columns, its spacer included. */
export function pickColumns(pick: Pick): number {
  return (pick.pad ?? 0) + columnsOf(pick.section);
}

/**
 * The picks for a round, from its seed: the run-up, then sections from the
 * tiers due at each point of the course, never the same one twice running, a
 * breather after every BREATHER_EVERY, until `length` world units are covered.
 */
export function pickCourse(seed: number, length = courseLength()): Pick[] {
  const random = createRandom(seed);
  const picks: Pick[] = [{ section: RUN_UP, mirrored: false }];
  let x = columnsOf(RUN_UP) * TILE;
  let since = 0;
  let last: Section | null = null;
  while (x < length) {
    let section: Section;
    if (since >= BREATHER_EVERY) {
      section = BREATHER;
      since = 0;
    } else {
      const tiers = tiersAt(x);
      const total = tiers.reduce((sum, t) => sum + t.weight, 0);
      let roll = random.float(0, total);
      let tier = tiers[tiers.length - 1]!.tier;
      for (const t of tiers) {
        if (roll < t.weight) {
          tier = t.tier;
          break;
        }
        roll -= t.weight;
      }
      const choices = SECTIONS.filter((s) => s.tier === tier && s !== last);
      section = random.pick(choices.length > 0 ? choices : SECTIONS.filter((s) => s.tier === tier));
      since += 1;
    }
    const pick: Pick = { section, mirrored: section.tier > 0 && random.chance(0.5), pad: spacerAt(x) };
    picks.push(pick);
    last = section;
    x += pickColumns(pick) * TILE;
  }
  return picks;
}

/** World x of the gate at the end of each pick. */
export function gatesOf(picks: readonly Pick[]): number[] {
  const gates: number[] = [];
  let cols = 0;
  for (const p of picks) {
    cols += pickColumns(p);
    gates.push(cols * TILE);
  }
  return gates;
}

/** The game's tiles over the kit's: none of its own yet, but one place to add them. */
export function courseTiles(): Tileset {
  return makeTileset();
}

export interface Course {
  picks: Pick[];
  level: Level;
  /** World x of each gate, in order. */
  gates: number[];
}

/** Picks stitched into one level, parsed and ready for createWorld. */
export function stitchPicks(picks: readonly Pick[], name = 'Flip Run'): Level {
  const source = stitchLevels(picks.map(pickSource), 'x', name);
  return parseLevel({ ...source, legend: { ...source.legend, ...COURSE_LEGEND }, edges: { ...COURSE_EDGES } }, courseTiles());
}

/** The whole course for a seed. */
export function buildCourse(seed: number, length = courseLength()): Course {
  const picks = pickCourse(seed, length);
  return { picks, level: stitchPicks(picks), gates: gatesOf(picks) };
}

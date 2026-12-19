// Rope Pals' numbers: the feel of the climb, the rope, the clock and the TV
// layout. World units are the platform kit's (a tile is TILE units, 64); the
// design talks in metres, and one metre is one tile.

import { TILE } from '../_platform-kit/index.ts';
import type { Tuning } from '../_platform-kit/index.ts';

/** One metre: a tile. */
export const M = TILE;

/** Moving about. Units a second (or a second squared). */
export const GRAVITY = 28 * M;
export const WALK = 5 * M;
/** How high a hop rises, and the take-off speed that gives it. */
export const HOP_HEIGHT = 1.5 * M;
export const HOP_SPEED = Math.sqrt(2 * GRAVITY * HOP_HEIGHT);
/** Letting go of a hold with the stick pushed: a push that way. */
export const PUSH_OFF = 5 * M;
/** Steering in the air, off the rope. */
export const AIR_CONTROL = 6 * M;
/**
 * Pumping a swing: a push along the swing while hanging on a taut rope. Full
 * strength with the swing's motion (or from still), this much of it against
 * it, so even a stick held one way builds a swing.
 */
export const PUMP = 15 * M;
export const PUMP_AGAINST = 0.35;
/** Pumping adds nothing once the swing would carry you this high above the one holding you: no loops over the top. */
export const SWING_CEILING = 1.5 * M;
export const MAX_SPEED = 20 * M;

/** The stick counts as pushed up (hop, pull up) past this. */
export const STICK_UP = 0.55;
/** And as pushed for a push-off when letting go. */
export const STICK_PUSH = 0.4;

/** The rope between two crew mates: a fixed length, nobody climbs or lets it out. */
export const ROPE_REST = 3 * M;
export const ROPE_LIMIT = 4 * M;
/** How much of its stretch the rope takes back each step (the kit's `stiffness`). */
export const ROPE_STIFFNESS = 0.03;
/** A rope re-tied longer than rest (after a kick) shrinks back this fast, units a second. */
export const RETIE_SHRINK = 1 * M;
/** A rope this close to its length counts as taut (holding someone). */
export const TAUT = 0.96;

/**
 * Hauled up: in the air, rising (or at the top of a swing), between these two
 * heights below a teammate standing on something, you are pulled up beside
 * them. A swing up level with them does it; so does a hop from a plank just
 * under them.
 */
export const HAUL_REACH = 1.2 * M;
export const HAUL_MIN = 0.2 * M;
/** Rising, or falling slower than this (units a second): a fall past a teammate is caught by the rope, not hauled. */
export const HAUL_FALL = 2 * M;
export const HAUL_MS = 260;

/** A hold is in reach within this much of the body's box. */
export const GRAB_REACH = 0.35 * M;
/** Grab held in the air catches a plank or rock top your feet have just risen over, this far above it at most. */
export const LEDGE_REACH = 0.6 * M;
export const LEDGE_AFTER_MS = 150;
/** Pegs a little more: they are small. */
export const PEG_REACH = 0.5 * M;
/** A player hanging from a peg hangs this far below it. */
export const PEG_HANG = 0.5 * M;
/** A lip this far above the body's top (or less) can be pulled up onto. */
export const PULL_UP_REACH = 0.75 * M;
export const PULL_UP_MS = 180;
/** Asleep players weigh this much. */
export const ASLEEP_MASS = 0.5;

/** A fall faster than this (units a second) that a rope stops counts as a catch. */
export const CATCH_SPEED = 9 * M;

/** Brittle pegs drop this long after being grabbed (time for one swing), and come back after this. */
export const BRITTLE_MS = 6000;
export const BRITTLE_BACK_MS = 5000;

/** The clock. */
export const LEVEL_MS = 120_000;
/** Once the first crew is up, the others have this much left at most. */
export const HURRY_MS = 30_000;
/** Music turns tense for the last stretch of a level. */
export const TENSE_MS = 30_000;
/** Between levels: the result on screen, then the card. */
export const BREAK_MS = 2600;

/** Reset: hold the button this long to vote; a vote lasts this long. */
export const RESET_HOLD_MS = 1000;
export const VOTE_MS = 8000;

/** Stars with one crew: at par, within this many times par, or up at all. */
export const STAR_SLACK = 1.5;

/** Level points for the first, second and third crew up. */
export const LEVEL_POINTS: readonly number[] = [3, 2, 1];

/** The kit's world tuning for every Rope Pals world. */
export const WORLD_TUNING: Partial<Tuning> = {
  gravity: GRAVITY,
  // The same gravity on the way down as up, or every swing would gain height by itself.
  fallGravity: 1,
  jumpSpeed: HOP_SPEED,
  jumpCut: 1,
  runSpeed: WALK,
  airAccel: AIR_CONTROL,
  maxSpeed: MAX_SPEED,
  maxFall: MAX_SPEED,
  stepUp: 12,
  wallJump: false,
  bodyContact: 'none',
  linkIterations: 10,
};

/**
 * On the TV: each copy of the level is a column that follows its crew. The
 * camera's zoom is fixed per layout so an avatar is never under about 56 px
 * (the body's box times the avatar's size, times the zoom).
 */
export const AVATAR_SIZE = 1.35;
export const MIN_AVATAR_PX = 56;
/** One crew: the level's width shown at this many pixels a tile. */
export const SOLO_TILE_PX = 72;
/** Room on the right of the play area for the race bar, and the gap before it. */
export const RACE_BAR_W = 76;
export const RACE_BAR_GAP = 16;
/**
 * Name tags at this scale (the shared tag's text is 28 px at 1), shrinking with
 * a zoomed-out camera to no less than the second: 21 px text with three crews.
 */
export const TAG_SCALE = 0.8;
export const TAG_MIN_SCALE = 0.75;
/** The race bar starts this far below the clock (or the strip, if lower). */
export const RACE_BAR_DROP = 12;
/** A hanger leans along their rope, up to this much (radians), easing this much of the way each step (against the kit easing it upright: about 80% of the rope's angle). */
export const LEAN_MAX = 0.6;
export const LEAN_RATE = 0.5;
/** Mid-level checkpoints this often, so a refresh keeps the level clock about right. */
export const SAVE_EVERY_MS = 10_000;

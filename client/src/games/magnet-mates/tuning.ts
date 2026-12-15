// Magnet Mates: the numbers that decide the feel (DESIGN.md "Tuning"). World
// units are the platform kit's: a tile is TILE (64) units, speeds are units a
// second, accelerations units a second squared, times milliseconds.

import type { Tuning } from '../_platform-kit/index.ts';
import { TILE } from '../_platform-kit/index.ts';

/** Levels are this many tiles across and down. */
export const LEVEL_COLS = 24;
export const LEVEL_ROWS = 12;

/** Gravity: about 40 tiles/s². Strong enough that a hop is short and snappy. */
export const GRAVITY = 2600;
/** A hop rises this far: a one-tile step, never a wall. */
export const HOP_HEIGHT = 1.2 * TILE;
export const HOP_SPEED = Math.sqrt(2 * GRAVITY * HOP_HEIGHT);
export const RUN_SPEED = 300;

/** The world's tuning on top of the kit's defaults. */
export const WORLD_TUNING: Partial<Tuning> = {
  gravity: GRAVITY,
  // Falling is no heavier than rising and every hop is a full hop, so a push or
  // a pull always does the same thing: the forces stay plannable.
  fallGravity: 1,
  jumpCut: 1,
  jumpSpeed: HOP_SPEED,
  runSpeed: RUN_SPEED,
  airAccel: 2400,
  // Little braking in the air, so a fling carries.
  airDecel: 250,
  maxFall: 1150,
  maxSpeed: 1050,
  wallJump: false,
  // Ledge mercy: a glide that ends a hair under a lip steps up onto it.
  stepUp: 16,
  // Mates stand on heads and ride them, and slide apart from the side, so a
  // tow that glides into its anchor ends beside them, never stuck mid-air.
  bodyContact: 'stand',
};

// --- The magnet ---

/** Two magnets feel each other inside this distance: centre to centre, or centre to a plate's surface. */
export const MAGNET_RANGE = 4 * TILE;
/** The force between two magnets, as the acceleration it gives a body of mass 1 (a player): 1.5 g. */
export const MAGNET_FORCE = 1.5 * GRAVITY;
/** A crate weighs two players: one magnet slides it, two lift it. */
export const CRATE_MASS = 2;
/**
 * A held player (pulled by a standing mate or a plate, off the ground) has no
 * gravity and this much drag, per second: a tow glides in at about
 * MAGNET_FORCE / HOLD_DRAG (490 px/s) and settles instead of swinging.
 */
export const HOLD_DRAG = 8;
export const HELD_TUNE: Partial<Tuning> = { gravity: 0, drag: HOLD_DRAG };
/**
 * Crates brake like a sliding block: this much on the ground (one magnet,
 * 0.75 g = 1950, still slides one; it stops within a step or two once let
 * go), a little in the air. A held crate also glides like a held player,
 * and a crate pulled against a lip steps up over the last half tile.
 */
export const CRATE_TUNE: Partial<Tuning> = { runDecel: 1000, airDecel: 100, stepUp: TILE / 2 };
export const HELD_CRATE_TUNE: Partial<Tuning> = { ...CRATE_TUNE, ...HELD_TUNE };

/** Stick travel that still counts as at rest. */
export const STICK_DEAD_ZONE = 0.2;
/** Stick pushed up this far hops. */
export const HOP_STICK = 0.55;
/** At least this long between two flips. */
export const FLIP_COOLDOWN_MS = 250;

// --- Levels and the game ---

export const EXIT_HOLD_MS = 600;
export const CLEARED_MS = 2000;
/** A level's name card at its start, while the copy waits. */
export const LEVEL_CARD_MS = 1500;
export const LEVEL_MS = 120_000;
export const LAST_CALL_MS = 60_000;
export const RESET_HOLD_MS = 1000;
export const VOTE_MS = 10_000;
export const RESPAWN_MS = 1000;
export const CRATE_RESPAWN_MS = 2000;
/**
 * In the air, a player is in the field for this long after a touch: steering
 * (stick past the dead zone), a hop, a flip, or waking. After that, one in a
 * flight of their own feels plates only (a hands-off hang holds; no mate moves
 * them), and anyone else falls like a stone. Votes and a held stick don't count.
 */
export const PLAYING_MS = 1500;
/** The ring a flip sends out lasts this long. */
export const FLIP_RING_MS = 600;
/** A kicked player's puff lasts this long. */
export const PUFF_MS = 500;
/** A level in play is checkpointed this often, besides at every level's start and end. */
export const SAVE_EVERY_MS = 10_000;
/** During the last call: a refresh takes back at most this much of its clock. */
export const SAVE_LAST_CALL_MS = 1000;

/** A mate carried this far by one push counts as a launch, by one pull as a tow (for the awards). */
export const CREDIT_DISTANCE = 2 * TILE;

// --- The TV ---

/** On screen, in stage pixels: no avatar smaller than this, so a copy reads across a room. */
export const MIN_AVATAR_PX = 58;
/** The kit's avatar size as a multiple of the body's box, at full size. */
export const AVATAR_SCALE = 1.3;

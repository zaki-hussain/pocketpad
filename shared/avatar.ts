// What an avatar is (PLAN 7.4). Ids only: the SVG and canvas renderers live in
// client/src/avatar and must draw every id listed here.

import { isColorId } from './palette.ts';
import type { ColorId } from './palette.ts';

/** Body silhouettes. */
export const AVATAR_BODIES = [
  'round', // a plain circle-ish blob
  'square', // rounded square
  'bean', // tall, slightly bent
  'drop', // pointed top, wide base
  'star', // soft five-point star
  'ghost', // rounded top, wavy hem
] as const;

/** Resting face styles (eyes and mouth). Expressions are layered on top of these. */
export const AVATAR_FACES = [
  'dots', // dot eyes, small smile
  'beam', // dot eyes, big open smile
  'wide', // large round eyes
  'wink', // one eye closed
  'lashes', // eyes with lashes
  'cheeky', // tongue out
  'chill', // half-closed eyes
  'fangs', // toothy grin
] as const;

/** Things worn on or around the head. `none` is a valid choice. */
export const AVATAR_ACCESSORIES = [
  'none',
  'bow',
  'cap',
  'glasses',
  'antenna',
  'headphones',
  'flower',
  'horns',
  'propeller',
  'tophat',
] as const;

/** Temporary states a renderer can show on any face. */
export const AVATAR_EXPRESSIONS = [
  'idle', // the resting face
  'happy',
  'hit', // just got knocked, squashed eyes
  'asleep', // disconnected player
  'cheer', // celebrating
] as const;

export type AvatarBody = (typeof AVATAR_BODIES)[number];
export type AvatarFace = (typeof AVATAR_FACES)[number];
export type AvatarAccessory = (typeof AVATAR_ACCESSORIES)[number];
export type AvatarExpression = (typeof AVATAR_EXPRESSIONS)[number];

export interface AvatarSpec {
  /** Unique per room; the server decides who holds it. */
  color: ColorId;
  body: AvatarBody;
  face: AvatarFace;
  accessory: AvatarAccessory;
}

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

export function isAvatarSpec(value: unknown): value is AvatarSpec {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    isColorId(v.color) &&
    oneOf(AVATAR_BODIES, v.body) &&
    oneOf(AVATAR_FACES, v.face) &&
    oneOf(AVATAR_ACCESSORIES, v.accessory)
  );
}

/**
 * Keeps only the valid fields of an untrusted partial avatar, for `player:join`
 * and `player:update`. Unknown or malformed fields are dropped, not rejected.
 */
export function cleanAvatarPatch(value: unknown): Partial<AvatarSpec> {
  const out: Partial<AvatarSpec> = {};
  if (typeof value !== 'object' || value === null) return out;
  const v = value as Record<string, unknown>;
  if (isColorId(v.color)) out.color = v.color;
  if (oneOf(AVATAR_BODIES, v.body)) out.body = v.body;
  if (oneOf(AVATAR_FACES, v.face)) out.face = v.face;
  if (oneOf(AVATAR_ACCESSORIES, v.accessory)) out.accessory = v.accessory;
  return out;
}

/**
 * A random look in the given colour. `random` returns a number in [0, 1), like
 * Math.random, so callers can pass a seeded generator.
 */
export function randomAvatar(color: ColorId, random: () => number = Math.random): AvatarSpec {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  return {
    color,
    body: pick(AVATAR_BODIES),
    face: pick(AVATAR_FACES),
    accessory: pick(AVATAR_ACCESSORIES),
  };
}

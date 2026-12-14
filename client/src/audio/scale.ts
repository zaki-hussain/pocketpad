// The one scale everything pitched uses (PLAN 7.5): C major pentatonic.
//
// A note is a "degree": a whole number of scale steps from middle C. Degree 0 is
// C4, 1 is D4, 2 is E4, 3 is G4, 4 is A4, 5 is C5, and -5 is C3. Because every
// sound and every bar of music is written in degrees, nothing can be out of key.
// Centring a phrase on A instead of C gives the minor colour of the same notes.

import { COLOR_IDS } from '../../../shared/palette.ts';

export const SCALE_SEMITONES = [0, 2, 4, 7, 9] as const;
export const SCALE_SIZE = SCALE_SEMITONES.length;
/** Frequency of degree 0 (C4), in equal temperament with A4 = 440 Hz. */
export const ROOT_HZ = 261.6255653005986;

/** Semitones above (or below) C4 for a scale degree. */
export function degreeToSemitones(degree: number): number {
  const d = Math.round(degree);
  const octave = Math.floor(d / SCALE_SIZE);
  const step = d - octave * SCALE_SIZE;
  return octave * 12 + SCALE_SEMITONES[step]!;
}

export function degreeToHz(degree: number): number {
  return ROOT_HZ * 2 ** (degreeToSemitones(degree) / 12);
}

/** True when a frequency is a note of the scale, within a few cents. */
export function isInScale(hz: number): boolean {
  const semis = 12 * Math.log2(hz / ROOT_HZ);
  const nearest = Math.round(semis);
  if (Math.abs(semis - nearest) > 0.05) return false;
  const pitchClass = ((nearest % 12) + 12) % 12;
  return (SCALE_SEMITONES as readonly number[]).includes(pitchClass);
}

/** Lowest signature note: G3. Fourteen colours run from here up to D6. */
export const SIGNATURE_LOW = -2;

/**
 * The signature note of a player colour, by its index in `COLOR_IDS`. Each of
 * the fourteen colours gets its own scale note, so a full lobby stacks into a
 * chord rather than a cluster of repeats.
 */
export function signatureDegree(colorIndex: number): number {
  const count = COLOR_IDS.length;
  const i = ((Math.round(colorIndex) % count) + count) % count;
  return SIGNATURE_LOW + i;
}

/** Small seeded random generator, so sound and music are repeatable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mixes whole numbers into one seed. */
export function hashSeed(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h ^= p | 0;
    h = Math.imul(h, 0x01000193);
    h ^= h >>> 13;
  }
  return h >>> 0;
}

/**
 * A melody that wanders the scale: each call moves a step or two and stays
 * inside `lo..hi`. After `restAfter` seconds of silence it starts again from
 * `home`, so a single tap always sounds the same and a run of taps is a tune.
 */
export class Wander {
  private degree: number;
  private last = -Infinity;
  private readonly rnd: () => number;
  private readonly lo: number;
  private readonly hi: number;
  private readonly home: number;
  private readonly restAfter: number;

  constructor(lo: number, hi: number, home: number, seed: number, restAfter = 1.2) {
    this.lo = lo;
    this.hi = hi;
    this.home = home;
    this.restAfter = restAfter;
    this.degree = home;
    this.rnd = mulberry32(seed);
  }

  next(now: number): number {
    if (now - this.last > this.restAfter) {
      this.degree = this.home;
    } else {
      const steps = [-2, -1, 1, 1, 2];
      let d = this.degree + steps[Math.floor(this.rnd() * steps.length)]!;
      if (d > this.hi) d = this.hi - (d - this.hi);
      if (d < this.lo) d = this.lo + (this.lo - d);
      this.degree = Math.min(this.hi, Math.max(this.lo, d));
    }
    this.last = now;
    return this.degree;
  }
}

// The sound palette (PLAN 7.5): every named sound either screen can play.
//
// Each sound is a few voices written in scale degrees (scale.ts), so any two
// sounds played together are in tune with each other and with the music. Pops
// and bloops only: the error sound is a low soft thud, nothing buzzes.

import type { AudioEngine } from './engine.ts';
import { Wander, degreeToHz as hz, hashSeed, signatureDegree } from './scale.ts';

export const SFX_NAMES = [
  // Interface
  'tap',
  'select',
  'confirm',
  'error',
  'your-turn',
  'toast',
  'chime',
  // Room
  'join',
  'leave',
  'ready',
  // Flow
  'countdown-3',
  'countdown-2',
  'countdown-1',
  'countdown-go',
  'tick',
  'timer-end',
  'round-end',
  'win',
  'eliminated',
  'pause',
  'resume',
  'whoosh',
  'reveal',
  'night',
  'day',
  // Games
  'hit',
  'pickup',
  'score',
  'jump',
  'shoot',
  'bounce',
  'explode',
  'kick',
  'goal',
  'push',
  'throw',
  'fall',
  'crumble',
  'boost',
  'lap',
] as const;

export type SfxName = (typeof SFX_NAMES)[number];

export function isSfxName(value: unknown): value is SfxName {
  return typeof value === 'string' && (SFX_NAMES as readonly string[]).includes(value);
}

export interface SfxOptions {
  /**
   * A player's colour index (`colorIndex` in shared/palette.ts). `join`, `leave`
   * and `ready` play that player's signature note.
   */
  color?: number;
  /** Loudness multiplier, 0 to 1. */
  gain?: number;
  /** Audio-clock time to play at. Default: now. */
  at?: number;
}

/** The voices a sound is built from, with the sound's own level applied. */
class Voices {
  level = 1;
  private readonly engine: AudioEngine;
  private readonly wanders = new Map<string, Wander>();
  private flip = false;

  constructor(engine: AudioEngine) {
    this.engine = engine;
  }

  /** A bloop in the sound set's effect timbre. */
  note(at: number, degree: number, dur: number, gain: number, slideTo?: number): void {
    this.engine.tone({
      at,
      hz: hz(degree),
      dur,
      gain: gain * this.level,
      timbre: this.engine.set.tone,
      slideToHz: slideTo === undefined ? undefined : hz(slideTo),
    });
  }

  /** A plucked note in the sound set's music timbre. */
  pluck(at: number, degree: number, dur: number, gain: number): void {
    this.engine.tone({ at, hz: hz(degree), dur, gain: gain * this.level, timbre: this.engine.set.pluck });
  }

  /** A sine that glides between two frequencies: pops, thuds, chirps, falls. */
  glide(at: number, fromHz: number, toHz: number, dur: number, gain: number, glide?: number): void {
    this.engine.sweep({ at, fromHz, toHz, dur, gain: gain * this.level, glide });
  }

  /** A round pop that lands on a scale note. */
  pop(at: number, degree: number, gain: number): void {
    const f = hz(degree);
    this.engine.sweep({ at, fromHz: f * 1.5, toHz: f, dur: 0.075, glide: 0.025, gain: gain * this.level });
  }

  /** A soft low thump. */
  thud(at: number, fromHz: number, toHz: number, dur: number, gain: number): void {
    this.engine.sweep({ at, fromHz, toHz, dur, gain: gain * this.level, glide: dur * 0.6 });
  }

  noise(
    at: number,
    type: BiquadFilterType,
    fromHz: number,
    toHz: number | undefined,
    dur: number,
    gain: number,
    attack?: number,
    q?: number,
  ): void {
    this.engine.noise({ at, type, hz: fromHz, toHz, dur, gain: gain * this.level, attack, q });
  }

  /** The next note of a wandering melody for a repeated sound. */
  wander(key: string, lo: number, hi: number, home: number, now: number): number {
    let w = this.wanders.get(key);
    if (!w) {
      w = new Wander(lo, hi, home, hashSeed(key.length, key.charCodeAt(0), lo, hi));
      this.wanders.set(key, w);
    }
    return w.next(now);
  }

  /** Alternates true and false: tick, tock. */
  toggle(): boolean {
    this.flip = !this.flip;
    return this.flip;
  }
}

interface SfxDef {
  /** Minimum seconds between two plays of this sound; closer repeats are dropped. */
  gap: number;
  /** Level trim, set from measurement so the palette is even. */
  gain: number;
  /** Dips the music: [level 0 to 1, seconds]. */
  duck?: readonly [number, number];
  play(v: Voices, at: number, o: SfxOptions): void;
}

const DEFAULT_GAP = 0.04;
/** Seconds between the notes of a strummed chord. */
const STRUM = 0.014;

function def(play: SfxDef['play'], gain = 1, gap = DEFAULT_GAP, duck?: readonly [number, number]): SfxDef {
  return { play, gain, gap, duck };
}

/** One beat of the countdown: the number slams in. */
function slam(v: Voices, at: number, degree: number): void {
  v.thud(at, 150, 55, 0.22, 0.55);
  v.pluck(at, degree, 0.45, 0.7);
  v.note(at, degree - 5, 0.3, 0.25);
}

/** Notes one after another. */
function run(v: Voices, at: number, degrees: readonly number[], step: number, dur: number, gain: number, lastDur = dur): void {
  degrees.forEach((d, i) => v.note(at + i * step, d, i === degrees.length - 1 ? lastDur : dur, gain));
}

/** Notes together, strummed upwards a hair apart so their attacks do not stack into one spike. */
function chord(v: Voices, at: number, degrees: readonly number[], dur: number, gain: number): void {
  degrees.forEach((d, i) => v.pluck(at + i * STRUM, d, dur, gain));
}

export const SFX: Record<SfxName, SfxDef> = {
  // --- Interface ---
  tap: def((v, at) => v.pop(at, v.wander('tap', 5, 10, 7, at), 0.6), 1.25),
  select: def((v, at) => v.note(at, v.wander('select', 3, 8, 5, at), 0.1, 0.55), 1.2),
  confirm: def((v, at) => {
    v.note(at, 5, 0.12, 0.6);
    v.note(at + 0.09, 8, 0.24, 0.7);
  }),
  error: def(
    (v, at) => {
      v.thud(at, 150, 72, 0.2, 0.9);
      v.thud(at + 0.14, 132, 62, 0.24, 0.75);
    },
    0.95,
    0.25,
  ),
  'your-turn': def(
    (v, at) => {
      v.note(at, 8, 0.3, 0.65);
      v.note(at + 0.14, 10, 0.6, 0.75);
    },
    0.8,
    0.4,
  ),
  toast: def((v, at) => v.note(at, 7, 0.16, 0.5), 1.1, 0.15),
  chime: def(
    (v, at) => {
      v.note(at, 5, 0.7, 0.5);
      v.note(at + 0.03, 8, 0.8, 0.45);
    },
    1,
    0.3,
    [0.4, 0.9],
  ),

  // --- Room ---
  join: def((v, at, o) => {
    const d = signatureDegree(o.color ?? 0);
    v.pluck(at, d, 0.6, 0.8);
    v.note(at + 0.07, d + 5, 0.35, 0.28);
  }, 1),
  leave: def((v, at, o) => {
    const d = signatureDegree(o.color ?? 0);
    v.note(at, d, 0.16, 0.5);
    v.note(at + 0.1, d - 2, 0.32, 0.45);
  }, 1.1),
  ready: def((v, at, o) => {
    const d = signatureDegree(o.color ?? 0);
    v.pluck(at, d, 0.25, 0.7);
    v.note(at + 0.06, d + 3, 0.22, 0.4);
  }, 1.3),

  // --- Flow ---
  'countdown-3': def((v, at) => slam(v, at, 5), 1, 0.3, [0.6, 0.5]),
  'countdown-2': def((v, at) => slam(v, at, 6), 1, 0.3, [0.6, 0.5]),
  'countdown-1': def((v, at) => slam(v, at, 7), 1, 0.3, [0.6, 0.5]),
  'countdown-go': def(
    (v, at) => {
      v.thud(at, 160, 50, 0.3, 0.7);
      chord(v, at, [0, 3, 5, 7, 8], 0.95, 0.42);
      v.note(at + 0.06, 10, 0.7, 0.4);
      v.note(at + 0.14, 12, 0.6, 0.3);
      v.noise(at, 'highpass', 5000, undefined, 0.5, 0.16, 0.02);
    },
    0.9,
    0.3,
    [0.5, 1],
  ),
  tick: def(
    (v, at) => {
      const f = hz(v.toggle() ? 10 : 8);
      v.glide(at, f, f, 0.045, 0.4);
    },
    1.8,
    0.08,
  ),
  'timer-end': def(
    (v, at) => {
      v.note(at, 8, 0.75, 0.62);
      v.note(at + 0.24, 7, 0.75, 0.62);
      v.note(at + 0.48, 5, 1.1, 0.68);
    },
    1,
    1,
    [0.45, 1.5],
  ),
  'round-end': def((v, at) => run(v, at, [5, 7, 8, 10], 0.09, 0.3, 0.6, 0.85), 1, 0.5, [0.5, 1.1]),
  win: def(
    (v, at) => {
      run(v, at, [5, 7, 8, 10, 12], 0.1, 0.3, 0.55, 0.5);
      chord(v, at + 0.55, [0, 3, 7, 10], 1.3, 0.4);
      v.noise(at + 0.5, 'highpass', 6000, undefined, 0.9, 0.12, 0.05);
      v.note(at + 0.72, 12, 0.3, 0.28);
      v.note(at + 0.84, 13, 0.3, 0.26);
      v.note(at + 0.96, 15, 0.6, 0.26);
    },
    1,
    1,
    [0.4, 2],
  ),
  eliminated: def(
    (v, at) => {
      v.note(at, 5, 0.42, 0.65, 0);
      v.thud(at + 0.3, 110, 50, 0.26, 0.6);
    },
    1.1,
    0.2,
  ),
  pause: def((v, at) => {
    v.note(at, 7, 0.14, 0.5);
    v.note(at + 0.1, 5, 0.28, 0.5);
  }, 1.1, 0.2),
  resume: def((v, at) => {
    v.note(at, 5, 0.14, 0.5);
    v.note(at + 0.1, 7, 0.28, 0.5);
  }, 1.1, 0.2),
  whoosh: def((v, at) => v.noise(at, 'bandpass', 400, 3000, 0.36, 0.6, 0.18), 1.6, 0.1),
  reveal: def((v, at) => run(v, at, [3, 5, 7, 8], 0.06, 0.16, 0.48, 0.45), 1.1, 0.15),
  night: def(
    (v, at) => {
      v.note(at, -1, 1.7, 0.32);
      v.note(at, 9, 1, 0.5);
      v.note(at + 0.28, 7, 1, 0.5);
      v.note(at + 0.56, 4, 1.3, 0.55);
    },
    1,
    1,
    [0.45, 1.9],
  ),
  day: def((v, at) => run(v, at, [5, 7, 8, 10], 0.2, 0.8, 0.5, 1.1), 1.15, 1, [0.45, 1.7]),

  // --- Games ---
  hit: def((v, at) => {
    v.thud(at, 190, 60, 0.17, 0.9);
    v.noise(at, 'lowpass', 900, undefined, 0.08, 0.45);
    v.note(at, 2, 0.09, 0.28);
  }, 1.05, 0.05),
  pickup: def((v, at) => {
    v.note(at, 7, 0.08, 0.5);
    v.note(at + 0.05, 10, 0.1, 0.52);
    v.note(at + 0.1, 12, 0.22, 0.5);
  }, 1.35),
  score: def((v, at) => {
    v.note(at, 10, 0.12, 0.55);
    v.note(at + 0.07, 12, 0.32, 0.6);
  }),
  jump: def((v, at) => {
    const d = v.wander('jump', 3, 8, 5, at);
    v.glide(at, hz(d), hz(d + 2), 0.11, 0.55, 0.07);
  }, 1.25, 0.05),
  shoot: def((v, at) => {
    v.glide(at, hz(12), hz(5), 0.12, 0.5, 0.09);
    v.noise(at, 'highpass', 3000, undefined, 0.04, 0.16);
  }, 1.2, 0.05),
  bounce: def((v, at) => {
    const f = hz(v.wander('bounce', 2, 7, 4, at));
    v.glide(at, f * 0.7, f, 0.09, 0.6, 0.03);
  }, 1.2),
  explode: def(
    (v, at) => {
      v.noise(at, 'lowpass', 1400, 140, 0.55, 0.9);
      v.noise(at, 'bandpass', 300, undefined, 0.2, 0.35);
      v.thud(at, 110, 38, 0.45, 0.9);
    },
    1,
    0.08,
    [0.65, 0.45],
  ),
  kick: def((v, at) => {
    v.thud(at, 170, 70, 0.12, 0.85);
    v.noise(at, 'bandpass', 1500, undefined, 0.03, 0.3, undefined, 1);
  }, 1.1, 0.05),
  goal: def(
    (v, at) => {
      run(v, at, [5, 8, 10], 0.08, 0.3, 0.55, 0.5);
      chord(v, at + 0.3, [0, 3, 7], 1, 0.42);
      v.noise(at, 'bandpass', 1200, 1800, 1.1, 0.2, 0.35, 0.5);
    },
    1,
    0.5,
    [0.5, 1.4],
  ),
  push: def((v, at) => {
    v.noise(at, 'bandpass', 500, 1600, 0.13, 0.55, 0.03);
    v.thud(at, 130, 80, 0.09, 0.55);
  }, 1.3, 0.06),
  throw: def((v, at) => {
    v.noise(at, 'bandpass', 700, 2600, 0.2, 0.5, 0.08);
    v.glide(at, hz(3), hz(7), 0.16, 0.25);
  }, 1.95, 0.06),
  fall: def((v, at) => v.glide(at, hz(10), hz(-3), 0.6, 0.5), 1.1, 0.1),
  crumble: def((v, at) => {
    [0, 0.06, 0.11, 0.19, 0.26].forEach((offset, i) => {
      v.noise(at + offset, 'lowpass', 700, 300, 0.1, 0.55);
      if (i % 2 === 0) v.thud(at + offset, 105, 52, 0.12, 0.5);
    });
  }, 1.8, 0.1),
  boost: def((v, at) => {
    v.glide(at, hz(0), hz(10), 0.36, 0.42);
    v.noise(at, 'bandpass', 800, 4000, 0.36, 0.32, 0.15);
  }, 1.55, 0.1),
  lap: def((v, at) => run(v, at, [8, 10, 12], 0.1, 0.14, 0.55, 0.4), 1, 0.3),
};

/**
 * Plays sounds from the palette. Applies each sound's level, drops repeats that
 * come faster than its minimum gap, and dips the music under the big ones.
 */
export class SfxPlayer {
  private readonly engine: AudioEngine;
  private readonly voices: Voices;
  private readonly last = new Map<SfxName, number>();

  constructor(engine: AudioEngine) {
    this.engine = engine;
    this.voices = new Voices(engine);
  }

  /** Returns false when the sound was dropped (too soon after the last one, or no audio). */
  play(name: SfxName, options: SfxOptions = {}): boolean {
    const d = SFX[name];
    if (!d || !this.engine.context) return false;
    const now = this.engine.now;
    const at = Math.max(options.at ?? now, now);
    const last = this.last.get(name);
    if (last !== undefined && at - last < d.gap - 1e-6) return false;
    this.last.set(name, at);
    this.voices.level = d.gain * Math.min(1, Math.max(0, options.gain ?? 1));
    d.play(this.voices, at, options);
    if (d.duck) this.engine.duck(d.duck[0], d.duck[1] + (at - now));
    return true;
  }
}

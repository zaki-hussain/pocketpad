// Generated music for the host screen (PLAN 7.5): plucked notes, soft bass and
// brushed percussion in four moods, all in the palette's key.
//
// A bar is 16 steps. `barEvents` is a pure function from (mood, bar number) to
// the notes of that bar, so the music is the same every time and can be tested
// without sound. `Music` turns those events into voices a little ahead of the
// audio clock, and crossfades between moods on a beat.

import type { AudioEngine } from './engine.ts';
import { SCALE_SIZE, degreeToHz, hashSeed, mulberry32 } from './scale.ts';

export const MUSIC_MOODS = ['bouncy', 'action', 'chill', 'tense'] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];

export function isMusicMood(value: unknown): value is MusicMood {
  return typeof value === 'string' && (MUSIC_MOODS as readonly string[]).includes(value);
}

export const STEPS_PER_BAR = 16;
export const LOOP_BARS = 8;

export type Layer = 'lead' | 'bass' | 'pad' | 'kick' | 'brush' | 'shaker';

export interface StepEvent {
  /** 0 to 15 within the bar. */
  step: number;
  layer: Layer;
  /** Scale degree; unused by percussion. */
  degree: number;
  /** Length in steps; unused by percussion. */
  steps: number;
  /** 0 to 1. */
  vel: number;
}

/** [step, velocity, KEEP if the hit still plays in a sparse sound set] */
type Hit = readonly [number, number, typeof KEEP?];
/** [step, degrees above the bar's root, length in steps, velocity] */
type BassNote = readonly [number, number, number, number];

interface MoodSpec {
  bpm: number;
  /** How late the off 16ths land, as a fraction of a step. */
  swing: number;
  /** Bass root of each bar of the loop, as a scale degree. */
  roots: readonly number[];
  /** Degree the lead hovers around. */
  centre: number;
  lead: {
    /** Chance of a note on each beat-side 8th, and each off-beat 8th. */
    on: number;
    off: number;
    /** Chance of an extra 16th after a note. */
    sixteenth: number;
    /** Note length in seconds. */
    dur: number;
    gain: number;
    /** A fixed 8th-note figure instead of a generated melody. */
    ostinato?: readonly number[];
  };
  bass: { notes: readonly BassNote[]; gain: number };
  kick: readonly Hit[];
  brush: readonly Hit[];
  shaker: readonly Hit[];
  /** Level of the sustained chord under the bar; 0 for none. */
  pad: number;
  /** Overall level of the mood, set from measurement so all four match. */
  level: number;
}

const EIGHTHS = [0, 2, 4, 6, 8, 10, 12, 14] as const;

/**
 * Marks a percussion hit that a sparse sound set (SoundSet.sparse) still
 * plays. Unmarked hits are left out there, and so are the lead's quick 16ths.
 */
const KEEP = true;

export const MOODS: Record<MusicMood, MoodSpec> = {
  // Lobby: mid-tempo, swung, syncopated bass.
  bouncy: {
    bpm: 104,
    swing: 0.14,
    roots: [-10, -10, -6, -6, -7, -7, -9, -7],
    centre: 6,
    lead: { on: 0.85, off: 0.5, sixteenth: 0.08, dur: 0.4, gain: 0.5 },
    bass: { notes: [[0, 0, 3, 1], [6, 0, 2, 0.7], [8, 3, 3, 0.85], [14, 0, 2, 0.6]], gain: 0.5 },
    kick: [[0, 1, KEEP], [8, 0.9, KEEP], [11, 0.5]],
    brush: [[4, 0.8, KEEP], [12, 0.9, KEEP]],
    shaker: [[2, 0.5], [6, 0.6, KEEP], [10, 0.5], [14, 0.7, KEEP]],
    pad: 0,
    level: 1.4,
  },
  // Arcade games: faster, straight, driving 8th-note bass.
  action: {
    bpm: 132,
    swing: 0,
    roots: [-10, -10, -7, -7, -6, -6, -7, -7],
    centre: 7,
    lead: { on: 0.9, off: 0.7, sixteenth: 0.3, dur: 0.22, gain: 0.45 },
    bass: { notes: EIGHTHS.map((s): BassNote => [s, s % 8 === 6 ? 3 : 0, 2, s % 4 === 0 ? 1 : 0.7]), gain: 0.45 },
    kick: [[0, 1, KEEP], [4, 0.8], [8, 1, KEEP], [12, 0.8]],
    brush: [[4, 0.9, KEEP], [12, 0.9, KEEP]],
    shaker: Array.from({ length: 16 }, (_, s): Hit => (s % 4 === 2 ? [s, 0.7, KEEP] : [s, 0.35])),
    pad: 0,
    level: 1.4,
  },
  // Mafia and drawing: slow, sparse, long notes over a held chord.
  chill: {
    bpm: 76,
    swing: 0.08,
    roots: [-5, -5, -6, -6, -5, -5, -7, -7],
    centre: 6,
    lead: { on: 0.55, off: 0.25, sixteenth: 0, dur: 1.3, gain: 0.42 },
    bass: { notes: [[0, 0, 8, 0.9], [10, 3, 4, 0.5]], gain: 0.45 },
    kick: [[0, 0.5, KEEP]],
    brush: [[8, 0.5, KEEP]],
    shaker: [[4, 0.25, KEEP], [12, 0.25, KEEP]],
    pad: 0.3,
    level: 1.15,
  },
  // Final seconds: centred on A for a minor colour, a ticking figure, a heartbeat.
  tense: {
    bpm: 126,
    swing: 0,
    roots: [-6, -6, -6, -6, -6, -6, -7, -8],
    centre: 4,
    lead: { on: 1, off: 1, sixteenth: 0, dur: 0.14, gain: 0.4, ostinato: [4, 7, 5, 7, 4, 7, 9, 7] },
    bass: { notes: [[0, 0, 4, 1], [8, 0, 4, 0.8]], gain: 0.5 },
    // The heartbeat stays whole, even when sparse.
    kick: [[0, 0.9, KEEP], [3, 0.5, KEEP], [8, 0.9, KEEP], [11, 0.5, KEEP]],
    brush: [],
    shaker: EIGHTHS.map((s, i): Hit => (i % 2 === 1 ? [s, 0.3 + 0.05 * i, KEEP] : [s, 0.3 + 0.05 * i])),
    pad: 0.16,
    level: 1.4,
  },
};

/** Which melody each bar of the loop plays: A A' A B, A A' C D. */
const MOTIF_OF_BAR = [0, 1, 0, 2, 0, 1, 3, 4] as const;

/** Chord tones above a root, by the root's place in the scale, so chords stay in key. */
const CHORD_STEPS: readonly (readonly number[])[] = [
  [0, 2, 3],
  [0, 2, 3],
  [0, 1, 3],
  [0, 1, 3],
  [0, 1, 3],
];

function scaleClass(degree: number): number {
  return ((degree % SCALE_SIZE) + SCALE_SIZE) % SCALE_SIZE;
}

/**
 * The notes of one bar. Pure: the same mood and bar always give the same events.
 * `sparse` (SoundSet.sparse) leaves out the lead's quick 16ths and every
 * percussion hit not marked KEEP; the notes that remain are unchanged.
 */
export function barEvents(mood: MusicMood, bar: number, sparse = false): StepEvent[] {
  const spec = MOODS[mood];
  const moodIndex = MUSIC_MOODS.indexOf(mood);
  const loopBar = ((bar % LOOP_BARS) + LOOP_BARS) % LOOP_BARS;
  const pass = Math.floor(bar / LOOP_BARS);
  const root = spec.roots[loopBar % spec.roots.length]!;
  const rootClass = scaleClass(root);
  const events: StepEvent[] = [];

  // Lead.
  if (spec.lead.ostinato) {
    spec.lead.ostinato.forEach((degree, i) => {
      events.push({ step: i * 2, layer: 'lead', degree, steps: 1, vel: 0.6 + 0.05 * i });
    });
  } else {
    // The last bar of every second pass through the loop gets a fresh fill.
    const fill = loopBar === LOOP_BARS - 1 && pass % 2 === 1;
    const motif = fill ? 5 + (pass % 3) : MOTIF_OF_BAR[loopBar]!;
    const rnd = mulberry32(hashSeed(moodIndex, motif, 17));
    // The lead follows the bass: shift the melody to sit on the bar's root.
    const shift = rootClass <= 2 ? rootClass : rootClass - SCALE_SIZE;
    let contour = Math.floor(rnd() * 4) - 1;
    const moves = [-2, -1, -1, 1, 1, 2];
    EIGHTHS.forEach((step, i) => {
      const chance = i === 0 ? Math.max(0.9, spec.lead.on) : i % 2 === 0 ? spec.lead.on : spec.lead.off;
      const roll = rnd();
      const move = moves[Math.floor(rnd() * moves.length)]!;
      const extra = rnd();
      if (roll >= chance) return;
      contour = Math.max(-4, Math.min(5, contour + move));
      const accent = step % 8 === 0 ? 1 : step % 4 === 0 ? 0.85 : 0.7;
      events.push({ step, layer: 'lead', degree: spec.centre + shift + contour, steps: 2, vel: accent });
      if (extra < spec.lead.sixteenth && !sparse) {
        events.push({ step: step + 1, layer: 'lead', degree: spec.centre + shift + contour + (move > 0 ? 1 : -1), steps: 1, vel: 0.55 });
      }
    });
  }

  // Bass.
  for (const [step, above, steps, vel] of spec.bass.notes) {
    events.push({ step, layer: 'bass', degree: root + above, steps, vel });
  }

  // Held chord, two octaves above the bass.
  if (spec.pad > 0) {
    for (const above of CHORD_STEPS[rootClass]!) {
      events.push({ step: 0, layer: 'pad', degree: root + 2 * SCALE_SIZE + above, steps: STEPS_PER_BAR, vel: 1 });
    }
  }

  // Percussion.
  const plays = (hit: Hit): boolean => !sparse || hit[2] === KEEP;
  for (const [step, vel] of spec.kick.filter(plays)) events.push({ step, layer: 'kick', degree: 0, steps: 0, vel });
  for (const [step, vel] of spec.brush.filter(plays)) events.push({ step, layer: 'brush', degree: 0, steps: 0, vel });
  for (const [step, vel] of spec.shaker.filter(plays)) events.push({ step, layer: 'shaker', degree: 0, steps: 0, vel });

  return events;
}

/** Seconds per 16th-note step. */
export function stepSeconds(mood: MusicMood): number {
  return 60 / MOODS[mood].bpm / 4;
}

interface Lane {
  mood: MusicMood;
  out: GainNode;
  /** Audio-clock time of step 0. */
  start: number;
  stepDur: number;
  /** Next step to schedule, counted from the start of the lane. */
  next: number;
  /** When this lane stops being scheduled; null while it is the current mood. */
  end: number | null;
  bar: number;
  events: StepEvent[];
}

/** How far ahead of the clock notes are scheduled, in seconds. */
const LOOKAHEAD = 0.3;
/** Background tabs run timers about once a second, so look further ahead there. */
const LOOKAHEAD_HIDDEN = 1.6;
const PUMP_MS = 50;

export class Music {
  private readonly engine: AudioEngine;
  private lanes: Lane[] = [];
  private current: MusicMood | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(engine: AudioEngine) {
    this.engine = engine;
  }

  /** The mood playing now, or null. */
  get mood(): MusicMood | null {
    return this.current;
  }

  /** Changes mood on the next beat, or fades the music out with `null`. */
  set(mood: MusicMood | null): void {
    if (mood === this.current) return;
    const ctx = this.engine.context;
    const bus = this.engine.musicBus;
    if (!ctx || !bus) return;
    this.current = mood;
    const now = ctx.currentTime;
    const playing = this.lanes.find((l) => l.end === null);

    // Change on the old mood's next beat so the handover lands in time.
    let at = now + 0.08;
    if (playing) {
      const beat = playing.stepDur * 4;
      at = playing.start + Math.ceil((now + 0.06 - playing.start) / beat) * beat;
      playing.end = at;
      holdParam(playing.out.gain, now);
      playing.out.gain.setTargetAtTime(0, at, mood ? 0.12 : 0.25);
    }

    if (mood) {
      const out = ctx.createGain();
      const level = MOODS[mood].level;
      out.gain.setValueAtTime(0, now);
      out.gain.setValueAtTime(0, at);
      out.gain.linearRampToValueAtTime(level, at + (playing ? 0.1 : 0.5));
      out.connect(bus);
      this.lanes.push({ mood, out, start: at, stepDur: stepSeconds(mood), next: 0, end: null, bar: -1, events: [] });
    }

    this.pump(now + this.lookahead());
    if (this.engine.realtime && this.timer === null) {
      this.timer = setInterval(() => this.pump(this.engine.now + this.lookahead()), PUMP_MS);
    }
  }

  /**
   * Schedules every note that starts before `until` (audio-clock seconds). The
   * timer calls this while playing live; call it directly to render offline.
   */
  pump(until: number): void {
    const now = this.engine.now;
    for (const lane of this.lanes) {
      const limit = lane.end === null ? until : Math.min(until, lane.end - 1e-6);
      for (;;) {
        const at = this.stepTime(lane, lane.next);
        if (at >= limit) break;
        // A step that is already in the past (a stalled timer) is skipped, not bunched up.
        if (at >= now - 0.02) this.playStep(lane, lane.next, at);
        lane.next++;
      }
    }
    // Drop lanes that have faded out.
    this.lanes = this.lanes.filter((lane) => {
      if (lane.end === null || now < lane.end + 2) return true;
      lane.out.disconnect();
      return false;
    });
    if (this.lanes.length === 0 && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Stops at once and releases the timer. */
  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const lane of this.lanes) lane.out.disconnect();
    this.lanes = [];
    this.current = null;
  }

  private lookahead(): number {
    return globalThis.document?.hidden ? LOOKAHEAD_HIDDEN : LOOKAHEAD;
  }

  private stepTime(lane: Lane, n: number): number {
    const swing = n % 2 === 1 ? MOODS[lane.mood].swing * lane.stepDur : 0;
    return lane.start + n * lane.stepDur + swing;
  }

  private playStep(lane: Lane, n: number, at: number): void {
    const bar = Math.floor(n / STEPS_PER_BAR);
    if (bar !== lane.bar) {
      lane.bar = bar;
      lane.events = barEvents(lane.mood, bar, this.engine.set.sparse === true);
    }
    const step = n % STEPS_PER_BAR;
    const spec = MOODS[lane.mood];
    const set = this.engine.set;
    const dest = lane.out;
    for (const e of lane.events) {
      if (e.step !== step) continue;
      switch (e.layer) {
        case 'lead':
          this.engine.tone({ at, hz: degreeToHz(e.degree), dur: spec.lead.dur, gain: e.vel * spec.lead.gain, timbre: set.pluck, dest });
          break;
        case 'bass':
          this.engine.tone({ at, hz: degreeToHz(e.degree), dur: e.steps * lane.stepDur * 1.1, gain: e.vel * spec.bass.gain, timbre: set.bass, dest });
          break;
        case 'pad':
          this.engine.tone({ at, hz: degreeToHz(e.degree), dur: e.steps * lane.stepDur * 1.15, gain: e.vel * spec.pad, timbre: set.pad, dest });
          break;
        case 'kick':
          this.engine.sweep({ at, fromHz: set.kickHz, toHz: 42, dur: 0.16, glide: 0.09, gain: e.vel * set.kickGain * 0.4, dest });
          break;
        case 'brush':
          this.engine.noise({ at, type: set.brush.type, hz: set.brush.hz, q: set.brush.q, dur: set.brush.dur, gain: e.vel * set.brush.gain * 0.5, dest });
          break;
        case 'shaker':
          this.engine.noise({ at, type: set.shaker.type, hz: set.shaker.hz, q: set.shaker.q, dur: set.shaker.dur, gain: e.vel * set.shaker.gain * 0.5, dest });
          break;
      }
    }
  }
}

function holdParam(param: AudioParam, now: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
}

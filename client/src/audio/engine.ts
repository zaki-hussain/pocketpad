// The synth engine (PLAN 7.5): one Web Audio graph, three voice primitives and
// the sound sets. No audio files anywhere.
//
//   sfx bus ───────────────┐
//   music bus ── duck ─────┴─ master ── limiter ── trim ── soft clip ── speakers
//
// The engine works on any BaseAudioContext, so the same code plays live and
// renders through an OfflineAudioContext for measurement.

import type { SoundSetId } from '../../../shared/theme.ts';
import { mulberry32 } from './scale.ts';

// --- Sound sets: timbre per theme. Key and notes never change. ---

/** How a pitched voice sounds. */
export interface Timbre {
  wave: OscillatorType;
  /** An overtone that rings briefly at the start of the note. */
  partial?: { ratio: number; gain: number; decay: number; wave?: OscillatorType };
  /** Seconds to reach full level. */
  attack: number;
  /** Multiplier on the requested note length. */
  decay: number;
  /** Lowpass cutoff in Hz, plus `cutoffTrack` times the note frequency. 0 and 0 = no filter. */
  cutoff: number;
  cutoffTrack: number;
  /** Loudness compensation so every timbre lands at the same level. */
  gain: number;
}

/** A burst of filtered noise: brushes, shakers, taps. */
export interface NoiseShape {
  type: BiquadFilterType;
  hz: number;
  q: number;
  dur: number;
  gain: number;
}

export interface SoundSet {
  id: SoundSetId;
  /** Sound effects: bloops and chimes. */
  tone: Timbre;
  /** Music lead. */
  pluck: Timbre;
  bass: Timbre;
  pad: Timbre;
  brush: NoiseShape;
  shaker: NoiseShape;
  /** Starting pitch and level of the soft kick. */
  kickHz: number;
  kickGain: number;
}

export const SOUND_SETS: Record<SoundSetId, SoundSet> = {
  // Cute: kalimba and marimba plucks, round bloops, brushed percussion.
  pluck: {
    id: 'pluck',
    tone: { wave: 'sine', partial: { ratio: 2, gain: 0.22, decay: 0.45 }, attack: 0.004, decay: 1, cutoff: 0, cutoffTrack: 0, gain: 1 },
    pluck: { wave: 'triangle', partial: { ratio: 4, gain: 0.2, decay: 0.2 }, attack: 0.002, decay: 1, cutoff: 600, cutoffTrack: 5, gain: 1.05 },
    bass: { wave: 'triangle', attack: 0.006, decay: 1, cutoff: 420, cutoffTrack: 1.5, gain: 1.2 },
    pad: { wave: 'sine', attack: 0.25, decay: 1, cutoff: 0, cutoffTrack: 0, gain: 0.8 },
    brush: { type: 'bandpass', hz: 4200, q: 0.7, dur: 0.09, gain: 0.5 },
    shaker: { type: 'highpass', hz: 7000, q: 0.5, dur: 0.035, gain: 0.3 },
    kickHz: 120,
    kickGain: 1,
  },
  // Midnight: pure sines, slower attacks, longer tails, quieter percussion.
  soft: {
    id: 'soft',
    tone: { wave: 'sine', attack: 0.012, decay: 1.4, cutoff: 0, cutoffTrack: 0, gain: 0.85 },
    pluck: { wave: 'sine', partial: { ratio: 2, gain: 0.1, decay: 0.5 }, attack: 0.01, decay: 1.6, cutoff: 0, cutoffTrack: 0, gain: 0.8 },
    bass: { wave: 'sine', attack: 0.012, decay: 1.2, cutoff: 0, cutoffTrack: 0, gain: 1.05 },
    pad: { wave: 'sine', attack: 0.4, decay: 1.2, cutoff: 0, cutoffTrack: 0, gain: 0.75 },
    brush: { type: 'bandpass', hz: 3000, q: 0.6, dur: 0.12, gain: 0.3 },
    shaker: { type: 'highpass', hz: 6000, q: 0.5, dur: 0.04, gain: 0.16 },
    kickHz: 100,
    kickGain: 0.7,
  },
  // Arcade: square-wave chips, short and bright, kept soft by a lowpass.
  chip: {
    id: 'chip',
    tone: { wave: 'square', attack: 0.001, decay: 0.8, cutoff: 2600, cutoffTrack: 2, gain: 0.95 },
    pluck: { wave: 'square', attack: 0.001, decay: 0.7, cutoff: 2200, cutoffTrack: 3, gain: 0.8 },
    bass: { wave: 'triangle', attack: 0.002, decay: 0.9, cutoff: 900, cutoffTrack: 2, gain: 1.2 },
    pad: { wave: 'triangle', attack: 0.15, decay: 1, cutoff: 1200, cutoffTrack: 1, gain: 0.7 },
    brush: { type: 'bandpass', hz: 5200, q: 1.2, dur: 0.06, gain: 0.45 },
    shaker: { type: 'highpass', hz: 8000, q: 0.5, dur: 0.02, gain: 0.3 },
    kickHz: 150,
    kickGain: 0.9,
  },
  // Sketchbook: woody taps, short notes with a bar-like overtone.
  wood: {
    id: 'wood',
    tone: { wave: 'triangle', partial: { ratio: 2.76, gain: 0.2, decay: 0.15, wave: 'sine' }, attack: 0.002, decay: 0.7, cutoff: 900, cutoffTrack: 4, gain: 1.4 },
    pluck: { wave: 'sine', partial: { ratio: 3.9, gain: 0.25, decay: 0.12 }, attack: 0.001, decay: 0.6, cutoff: 0, cutoffTrack: 0, gain: 1.1 },
    bass: { wave: 'sine', partial: { ratio: 2, gain: 0.2, decay: 0.3 }, attack: 0.004, decay: 0.7, cutoff: 0, cutoffTrack: 0, gain: 1.3 },
    pad: { wave: 'sine', attack: 0.3, decay: 1, cutoff: 0, cutoffTrack: 0, gain: 0.7 },
    brush: { type: 'bandpass', hz: 1800, q: 3.5, dur: 0.05, gain: 0.8 },
    shaker: { type: 'bandpass', hz: 3200, q: 4, dur: 0.025, gain: 0.5 },
    kickHz: 140,
    kickGain: 0.9,
  },
};

// --- Levels. Tuned by offline measurement (client/audio-test.html). ---

/**
 * Gain into the limiter. Low enough that a single sound stays under the
 * limiter's threshold, so the limiter only works when many sounds pile up.
 */
export const MASTER_LEVEL = 0.225;
/** Gain after the limiter, set with the make-up gain a DynamicsCompressorNode adds in mind. */
export const LIMITER_TRIM = 1;
/** The output can never exceed this, whatever piles up: about -1.4 dBFS. */
export const CEILING = 0.85;
/** Below this the soft clip leaves the signal untouched. */
const CLIP_KNEE = 0.6;

/** Transfer curve for the last stage: straight up to the knee, then eased into the ceiling. */
export function softClipCurve(samples = 2049): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(samples);
  const half = (samples - 1) / 2;
  for (let i = 0; i < samples; i++) {
    const x = (i - half) / half;
    const a = Math.abs(x);
    const y = a <= CLIP_KNEE ? a : CLIP_KNEE + (CEILING - CLIP_KNEE) * Math.tanh((a - CLIP_KNEE) / (CEILING - CLIP_KNEE));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}
const SILENT = 0.0001;

// --- Voice options ---

export interface ToneOptions {
  at: number;
  hz: number;
  dur: number;
  timbre: Timbre;
  gain?: number;
  /** Glide the pitch to this frequency over `slideTime` seconds (default: the whole note). */
  slideToHz?: number;
  slideTime?: number;
  /** Overrides the timbre's attack. */
  attack?: number;
  dest?: AudioNode;
}

/** A plain oscillator with a pitch glide: pops, thuds, chirps, falls. */
export interface SweepOptions {
  at: number;
  fromHz: number;
  toHz: number;
  dur: number;
  gain?: number;
  wave?: OscillatorType;
  /** Seconds the glide takes (default: the whole sound). */
  glide?: number;
  attack?: number;
  dest?: AudioNode;
}

export interface NoiseOptions {
  at: number;
  dur: number;
  hz: number;
  /** Sweep the filter to this frequency over the sound. */
  toHz?: number;
  type?: BiquadFilterType;
  q?: number;
  gain?: number;
  attack?: number;
  dest?: AudioNode;
}

export interface EngineOptions {
  /** Use this context instead of creating one (offline rendering, tests). */
  context?: BaseAudioContext;
  soundSet?: SoundSetId;
  seed?: number;
}

type ContextCtor = new (options?: AudioContextOptions) => AudioContext;

function contextCtor(): ContextCtor | undefined {
  const g = globalThis as { AudioContext?: ContextCtor; webkitAudioContext?: ContextCtor };
  return g.AudioContext ?? g.webkitAudioContext;
}

interface Graph {
  ctx: BaseAudioContext;
  sfx: GainNode;
  music: GainNode;
  duck: GainNode;
  master: GainNode;
  noise: AudioBuffer;
}

export class AudioEngine {
  set: SoundSet;
  private graph: Graph | null = null;
  private readonly given: BaseAudioContext | undefined;
  private readonly rnd: () => number;
  private sfxVolume = 1;
  private musicVolume = 0.7;
  private mute = false;
  private held: number[] = [];
  private timedLevel = 1;
  private timedUntil = -Infinity;
  private stopGestures: (() => void) | null = null;

  constructor(options: EngineOptions = {}) {
    this.given = options.context;
    this.set = SOUND_SETS[options.soundSet ?? 'pluck'];
    this.rnd = mulberry32(options.seed ?? 7);
  }

  // --- Context and graph ---

  /** The audio context, created on first use. Null where Web Audio is missing. */
  get context(): BaseAudioContext | null {
    return this.ensure()?.ctx ?? null;
  }

  get now(): number {
    return this.ensure()?.ctx.currentTime ?? 0;
  }

  /** True for a live context; false when rendering offline. */
  get realtime(): boolean {
    const ctx = this.context;
    return ctx !== null && typeof (ctx as Partial<OfflineAudioContext>).startRendering !== 'function';
  }

  get running(): boolean {
    return this.context?.state === 'running';
  }

  get sfxBus(): AudioNode | null {
    return this.ensure()?.sfx ?? null;
  }

  get musicBus(): AudioNode | null {
    return this.ensure()?.music ?? null;
  }

  private ensure(): Graph | null {
    if (this.graph) return this.graph;
    let ctx = this.given;
    if (!ctx) {
      const Ctor = contextCtor();
      if (!Ctor) return null;
      try {
        ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        return null;
      }
    }
    const sfx = ctx.createGain();
    const music = ctx.createGain();
    const duck = ctx.createGain();
    const master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    const trim = ctx.createGain();
    sfx.gain.value = volumeCurve(this.sfxVolume);
    music.gain.value = volumeCurve(this.musicVolume);
    master.gain.value = this.mute ? 0 : MASTER_LEVEL;
    trim.gain.value = LIMITER_TRIM;
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    sfx.connect(master);
    music.connect(duck);
    duck.connect(master);
    master.connect(limiter);
    limiter.connect(trim);
    // A soft clip as the backstop: the limiter's attack lets the first instant of a pile-up through.
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = '2x';
    trim.connect(clip);
    clip.connect(ctx.destination);

    const length = Math.floor(ctx.sampleRate * 2);
    const noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noise.getChannelData(0);
    const rnd = mulberry32(99);
    for (let i = 0; i < length; i++) data[i] = rnd() * 2 - 1;

    this.graph = { ctx, sfx, music, duck, master, noise };
    return this.graph;
  }

  /**
   * Starts audio. Browsers only allow this inside a tap, click or key press.
   * Resolves true once sound can play.
   */
  async unlock(): Promise<boolean> {
    const g = this.ensure();
    if (!g) return false;
    const ctx = g.ctx as Partial<AudioContext> & BaseAudioContext;
    if (ctx.state !== 'running' && typeof ctx.resume === 'function') {
      try {
        await ctx.resume();
      } catch {
        /* not inside a gesture: the next one will try again */
      }
    }
    if (ctx.state === 'running') {
      // A silent blip: some phones only open the output once a source has started.
      const blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      blip.connect(ctx.destination);
      blip.start();
    }
    return ctx.state === 'running';
  }

  /**
   * Unlocks on the first gesture, and again on any later gesture or return to
   * the page if the browser has suspended audio in between (a locked phone).
   * Returns a function that removes the listeners.
   */
  unlockOnGesture(target: EventTarget = globalThis.document): () => void {
    if (!target || this.stopGestures) return this.stopGestures ?? (() => {});
    const events = ['pointerdown', 'touchend', 'keydown', 'click'];
    const onGesture = (): void => {
      if (!this.running) void this.unlock();
    };
    const onVisible = (): void => {
      const doc = globalThis.document;
      if (doc && doc.visibilityState === 'visible' && this.graph && !this.running) void this.unlock();
    };
    for (const e of events) target.addEventListener(e, onGesture, { capture: true, passive: true });
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    this.stopGestures = () => {
      for (const e of events) target.removeEventListener(e, onGesture, { capture: true });
      globalThis.document?.removeEventListener('visibilitychange', onVisible);
      this.stopGestures = null;
    };
    return this.stopGestures;
  }

  // --- Volume ---

  get sfxLevel(): number {
    return this.sfxVolume;
  }

  get musicLevel(): number {
    return this.musicVolume;
  }

  get muted(): boolean {
    return this.mute;
  }

  /** 0 to 1. */
  setSfxVolume(volume: number): void {
    this.sfxVolume = clamp01(volume);
    if (this.graph) glide(this.graph.sfx.gain, volumeCurve(this.sfxVolume), this.graph.ctx.currentTime);
  }

  /** 0 to 1. */
  setMusicVolume(volume: number): void {
    this.musicVolume = clamp01(volume);
    if (this.graph) glide(this.graph.music.gain, volumeCurve(this.musicVolume), this.graph.ctx.currentTime);
  }

  setMuted(muted: boolean): void {
    this.mute = muted;
    if (this.graph) glide(this.graph.master.gain, muted ? 0 : MASTER_LEVEL, this.graph.ctx.currentTime);
  }

  setSoundSet(id: SoundSetId): void {
    this.set = SOUND_SETS[id] ?? this.set;
  }

  // --- Voices ---

  /** A pitched note in a timbre. */
  tone(o: ToneOptions): void {
    const g = this.ensure();
    if (!g) return;
    const { ctx } = g;
    const t = o.timbre;
    const at = Math.max(o.at, ctx.currentTime);
    const len = Math.max(0.02, o.dur * t.decay);
    const attack = Math.min(o.attack ?? t.attack, len * 0.5);
    const peak = Math.max(SILENT, (o.gain ?? 1) * t.gain);
    const end = at + len;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + attack);
    env.gain.exponentialRampToValueAtTime(SILENT, end);
    env.connect(o.dest ?? g.sfx);

    let input: AudioNode = env;
    if (t.cutoff > 0 || t.cutoffTrack > 0) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.5;
      filter.frequency.value = Math.min(t.cutoff + t.cutoffTrack * o.hz, ctx.sampleRate * 0.45);
      filter.connect(env);
      input = filter;
    }

    const osc = ctx.createOscillator();
    osc.type = t.wave;
    osc.frequency.setValueAtTime(o.hz, at);
    if (o.slideToHz !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideToHz), at + (o.slideTime ?? len));
    }
    osc.connect(input);
    osc.start(at);
    osc.stop(end + 0.03);
    osc.onended = () => env.disconnect();

    if (t.partial) {
      const p = t.partial;
      const pOsc = ctx.createOscillator();
      const pEnv = ctx.createGain();
      pOsc.type = p.wave ?? 'sine';
      pOsc.frequency.setValueAtTime(o.hz * p.ratio, at);
      if (o.slideToHz !== undefined) {
        pOsc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideToHz * p.ratio), at + (o.slideTime ?? len));
      }
      pEnv.gain.setValueAtTime(p.gain, at);
      pEnv.gain.exponentialRampToValueAtTime(SILENT, at + Math.max(0.01, len * p.decay));
      pOsc.connect(pEnv);
      pEnv.connect(input);
      pOsc.start(at);
      pOsc.stop(end + 0.03);
    }
  }

  /** A plain oscillator with a pitch glide. */
  sweep(o: SweepOptions): void {
    const g = this.ensure();
    if (!g) return;
    const { ctx } = g;
    const at = Math.max(o.at, ctx.currentTime);
    const dur = Math.max(0.02, o.dur);
    const end = at + dur;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(Math.max(SILENT, o.gain ?? 1), at + Math.min(o.attack ?? 0.004, dur * 0.5));
    env.gain.exponentialRampToValueAtTime(SILENT, end);
    env.connect(o.dest ?? g.sfx);
    const osc = ctx.createOscillator();
    osc.type = o.wave ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(20, o.fromHz), at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.toHz), at + (o.glide ?? dur));
    osc.connect(env);
    osc.start(at);
    osc.stop(end + 0.03);
    osc.onended = () => env.disconnect();
  }

  /** A burst of filtered noise. */
  noise(o: NoiseOptions): void {
    const g = this.ensure();
    if (!g) return;
    const { ctx } = g;
    const at = Math.max(o.at, ctx.currentTime);
    const dur = Math.max(0.01, o.dur);
    const end = at + dur;
    const top = ctx.sampleRate * 0.45;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(Math.max(SILENT, o.gain ?? 1), at + Math.min(o.attack ?? 0.004, dur * 0.8));
    env.gain.exponentialRampToValueAtTime(SILENT, end);
    env.connect(o.dest ?? g.sfx);
    const filter = ctx.createBiquadFilter();
    filter.type = o.type ?? 'bandpass';
    filter.Q.value = o.q ?? 0.8;
    filter.frequency.setValueAtTime(Math.min(top, o.hz), at);
    if (o.toHz !== undefined) filter.frequency.exponentialRampToValueAtTime(Math.min(top, Math.max(20, o.toHz)), end);
    filter.connect(env);
    const src = ctx.createBufferSource();
    src.buffer = g.noise;
    src.loop = true;
    src.connect(filter);
    src.start(at, this.rnd() * 1.5);
    src.stop(end + 0.03);
    src.onended = () => env.disconnect();
  }

  // --- Ducking: music dips under important sounds and under narration. ---

  /** Dips the music to `level` (0 to 1) for `hold` seconds. */
  duck(level: number, hold: number): void {
    const g = this.ensure();
    if (!g) return;
    const now = g.ctx.currentTime;
    const active = this.timedUntil > now;
    this.timedLevel = active ? Math.min(this.timedLevel, level) : level;
    this.timedUntil = Math.max(active ? this.timedUntil : -Infinity, now + hold);
    this.applyDuck();
  }

  /** Dips the music until the returned function is called. */
  holdDuck(level: number): () => void {
    this.held.push(level);
    this.applyDuck();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const i = this.held.indexOf(level);
      if (i >= 0) this.held.splice(i, 1);
      this.applyDuck();
    };
  }

  private applyDuck(): void {
    const g = this.ensure();
    if (!g) return;
    const now = g.ctx.currentTime;
    const param = g.duck.gain;
    const heldLevel = this.held.length ? Math.min(...this.held) : 1;
    const timed = this.timedUntil > now;
    const target = timed ? Math.min(heldLevel, this.timedLevel) : heldLevel;
    hold(param, now);
    param.setTargetAtTime(target, now, target < 1 ? 0.03 : 0.2);
    if (timed && heldLevel > target) param.setTargetAtTime(heldLevel, this.timedUntil, 0.2);
  }

  /** Stops listening for gestures and closes a context this engine created. */
  dispose(): void {
    this.stopGestures?.();
    const g = this.graph;
    this.graph = null;
    if (g && !this.given) void (g.ctx as Partial<AudioContext>).close?.();
  }
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** A slider position to a gain: squared, so the middle of the slider sounds like half. */
export function volumeCurve(volume: number): number {
  const v = clamp01(volume);
  return v * v;
}

function hold(param: AudioParam, now: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
}

function glide(param: AudioParam, value: number, now: number): void {
  hold(param, now);
  param.setTargetAtTime(value, now, 0.02);
}

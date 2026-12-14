import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLOR_IDS } from '../../shared/palette.ts';
import { THEME_IDS } from '../../shared/theme.ts';
import { AudioEngine, CEILING, MASTER_LEVEL, SOUND_SETS, softClipCurve, volumeCurve } from '../../client/src/audio/engine.ts';
import type { NoiseOptions, SweepOptions, ToneOptions } from '../../client/src/audio/engine.ts';
import { createHostAudio, pickVoice } from '../../client/src/audio/index.ts';
import { LOOP_BARS, MOODS, MUSIC_MOODS, Music, STEPS_PER_BAR, barEvents, stepSeconds } from '../../client/src/audio/music.ts';
import { SFX, SFX_NAMES, SfxPlayer } from '../../client/src/audio/palette.ts';
import type { SfxName } from '../../client/src/audio/palette.ts';
import { createPhoneAudio } from '../../client/src/audio/phone.ts';
import { ROOT_HZ, Wander, degreeToHz, degreeToSemitones, isInScale, signatureDegree } from '../../client/src/audio/scale.ts';

// --- A fake audio context: records what was scheduled, plays nothing. ---

interface ParamEvent {
  kind: 'set' | 'linear' | 'exp' | 'target' | 'cancel';
  value: number;
  time: number;
}

class FakeParam {
  value: number;
  events: ParamEvent[] = [];
  constructor(value: number) {
    this.value = value;
  }
  setValueAtTime(value: number, time: number): this {
    this.events.push({ kind: 'set', value, time });
    return this;
  }
  linearRampToValueAtTime(value: number, time: number): this {
    this.events.push({ kind: 'linear', value, time });
    return this;
  }
  exponentialRampToValueAtTime(value: number, time: number): this {
    if (value <= 0) throw new RangeError('exponential ramp to zero');
    this.events.push({ kind: 'exp', value, time });
    return this;
  }
  setTargetAtTime(value: number, time: number): this {
    this.events.push({ kind: 'target', value, time });
    return this;
  }
  cancelAndHoldAtTime(time: number): this {
    this.events.push({ kind: 'cancel', value: 0, time });
    return this;
  }
  cancelScheduledValues(time: number): this {
    return this.cancelAndHoldAtTime(time);
  }
  /** The last value this parameter was told to head for. */
  get target(): number {
    const last = [...this.events].reverse().find((e) => e.kind !== 'cancel');
    return last ? last.value : this.value;
  }
}

class FakeNode {
  outputs: FakeNode[] = [];
  connect(node: FakeNode): FakeNode {
    this.outputs.push(node);
    return node;
  }
  disconnect(): void {
    this.outputs = [];
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam(1);
}

class FakeSource extends FakeNode {
  type = 'sine';
  frequency = new FakeParam(440);
  buffer: unknown = null;
  loop = false;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  start(time = 0): void {
    this.startedAt = time;
  }
  stop(time = 0): void {
    this.stoppedAt = time;
  }
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam(-24);
  knee = new FakeParam(30);
  ratio = new FakeParam(12);
  attack = new FakeParam(0.003);
  release = new FakeParam(0.25);
}

class FakeContext {
  currentTime = 0;
  sampleRate = 8000;
  state = 'running';
  destination = new FakeNode();
  gains: FakeGain[] = [];
  sources: FakeSource[] = [];
  createGain(): FakeGain {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createOscillator(): FakeSource {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
  createBufferSource(): FakeSource {
    return this.createOscillator();
  }
  createBiquadFilter(): FakeFilter {
    return new FakeFilter();
  }
  createDynamicsCompressor(): FakeCompressor {
    return new FakeCompressor();
  }
  createWaveShaper(): FakeNode & { curve: Float32Array | null; oversample: string } {
    return Object.assign(new FakeNode(), { curve: null, oversample: 'none' });
  }
  createBuffer(_channels: number, length: number): { getChannelData(): Float32Array } {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  async resume(): Promise<void> {
    this.state = 'running';
  }
  async close(): Promise<void> {
    this.state = 'closed';
  }
}

function fakeEngine(): { ctx: FakeContext; engine: AudioEngine } {
  const ctx = new FakeContext();
  const engine = new AudioEngine({ context: ctx as unknown as BaseAudioContext });
  return { ctx, engine };
}

/** The graph's own gain nodes, in the order the engine creates them. */
function buses(ctx: FakeContext): { sfx: FakeGain; music: FakeGain; duck: FakeGain; master: FakeGain } {
  const [sfx, music, duck, master] = ctx.gains;
  return { sfx: sfx!, music: music!, duck: duck!, master: master! };
}

interface Voice {
  kind: 'tone' | 'sweep' | 'noise';
  at: number;
  hz: number;
  gain: number;
  dest: unknown;
}

/** Records every voice the engine is asked for. */
function record(engine: AudioEngine): Voice[] {
  const voices: Voice[] = [];
  const tone = engine.tone.bind(engine);
  const sweep = engine.sweep.bind(engine);
  const noise = engine.noise.bind(engine);
  engine.tone = (o: ToneOptions) => {
    voices.push({ kind: 'tone', at: o.at, hz: o.hz, gain: o.gain ?? 1, dest: o.dest });
    tone(o);
  };
  engine.sweep = (o: SweepOptions) => {
    voices.push({ kind: 'sweep', at: o.at, hz: o.fromHz, gain: o.gain ?? 1, dest: o.dest });
    sweep(o);
  };
  engine.noise = (o: NoiseOptions) => {
    voices.push({ kind: 'noise', at: o.at, hz: o.hz, gain: o.gain ?? 1, dest: o.dest });
    noise(o);
  };
  return voices;
}

const key = (v: Voice): string => `${v.at.toFixed(5)} ${v.kind} ${v.hz.toFixed(3)}`;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// --- Scale ---

describe('scale', () => {
  it('maps degrees onto C major pentatonic', () => {
    expect(degreeToHz(0)).toBeCloseTo(ROOT_HZ, 6);
    expect(degreeToHz(4)).toBeCloseTo(440, 6);
    expect(degreeToHz(5)).toBeCloseTo(ROOT_HZ * 2, 6);
    expect(degreeToHz(-5)).toBeCloseTo(ROOT_HZ / 2, 6);
    expect([0, 1, 2, 3, 4, 5, -1, -2].map(degreeToSemitones)).toEqual([0, 2, 4, 7, 9, 12, -3, -5]);
  });

  it('knows which frequencies are in key', () => {
    for (let d = -15; d <= 20; d++) expect(isInScale(degreeToHz(d))).toBe(true);
    expect(isInScale(349.23)).toBe(false); // F
    expect(isInScale(493.88)).toBe(false); // B
    expect(isInScale(450)).toBe(false); // between notes
  });

  it('gives every player colour its own signature note', () => {
    const degrees = COLOR_IDS.map((_, i) => signatureDegree(i));
    expect(new Set(degrees).size).toBe(COLOR_IDS.length);
    expect(signatureDegree(COLOR_IDS.length)).toBe(signatureDegree(0));
    expect(signatureDegree(-1)).toBe(signatureDegree(COLOR_IDS.length - 1));
  });

  it('wanders inside its range and goes home after a rest', () => {
    const w = new Wander(5, 10, 7, 1);
    expect(w.next(0)).toBe(7);
    const run = Array.from({ length: 200 }, (_, i) => w.next(0.1 * (i + 1)));
    expect(Math.min(...run)).toBeGreaterThanOrEqual(5);
    expect(Math.max(...run)).toBeLessThanOrEqual(10);
    expect(new Set(run).size).toBeGreaterThan(3);
    expect(w.next(100)).toBe(7);
  });
});

// --- Palette ---

describe('sound palette', () => {
  it('defines every named sound', () => {
    expect(Object.keys(SFX).sort()).toEqual([...SFX_NAMES].sort());
    for (const name of SFX_NAMES) {
      expect(SFX[name].gain).toBeGreaterThan(0);
      expect(SFX[name].gap).toBeGreaterThan(0);
    }
  });

  it('plays every sound in every sound set, with every pitched note in key', () => {
    for (const set of Object.values(SOUND_SETS)) {
      for (const name of SFX_NAMES) {
        const { ctx, engine } = fakeEngine();
        engine.setSoundSet(set.id);
        const voices = record(engine);
        expect(new SfxPlayer(engine).play(name), name).toBe(true);
        expect(voices.length, name).toBeGreaterThan(0);
        expect(ctx.sources.length, name).toBeGreaterThan(0);
        for (const v of voices) {
          if (v.kind === 'tone') expect(isInScale(v.hz), `${name} ${v.hz}`).toBe(true);
          expect(v.at).toBeGreaterThanOrEqual(0);
          expect(v.gain).toBeGreaterThan(0);
          expect(v.gain).toBeLessThanOrEqual(1.6);
        }
        for (const s of ctx.sources) expect(s.stoppedAt, name).toBeGreaterThan(s.startedAt!);
      }
    }
  });

  it('drops a repeat that comes sooner than the minimum gap', () => {
    const { ctx, engine } = fakeEngine();
    const player = new SfxPlayer(engine);
    expect(player.play('tap')).toBe(true);
    expect(player.play('tap')).toBe(false);
    ctx.currentTime = SFX.tap.gap / 2;
    expect(player.play('tap')).toBe(false);
    expect(player.play('confirm')).toBe(true); // a different sound is not held back
    ctx.currentTime = SFX.tap.gap + 0.001;
    expect(player.play('tap')).toBe(true);
  });

  it('varies the pitch of rapid repeats within the scale, and resets after a pause', () => {
    for (const name of ['tap', 'select', 'jump', 'bounce'] as SfxName[]) {
      const { ctx, engine } = fakeEngine();
      const voices = record(engine);
      const player = new SfxPlayer(engine);
      const pitches: number[] = [];
      for (let i = 0; i < 12; i++) {
        ctx.currentTime = i * 0.12;
        voices.length = 0;
        player.play(name);
        pitches.push(voices[0]!.hz);
      }
      expect(new Set(pitches.map((p) => p.toFixed(2))).size, name).toBeGreaterThanOrEqual(3);
      ctx.currentTime += 5;
      voices.length = 0;
      player.play(name);
      expect(voices[0]!.hz, name).toBeCloseTo(pitches[0]!, 6);
    }
  });

  it('plays a different note for each player colour on join', () => {
    const notes = COLOR_IDS.map((_, color) => {
      const { engine } = fakeEngine();
      const voices = record(engine);
      new SfxPlayer(engine).play('join', { color });
      return voices[0]!.hz;
    });
    expect(new Set(notes.map((n) => n.toFixed(2))).size).toBe(COLOR_IDS.length);
    expect(notes[0]).toBeCloseTo(degreeToHz(signatureDegree(0)), 6);
    expect([...notes].sort((a, b) => a - b)).toEqual(notes);
  });

  it('rises through the countdown and lands on a chord', () => {
    const lead = (name: SfxName): Voice[] => {
      const { engine } = fakeEngine();
      const voices = record(engine);
      new SfxPlayer(engine).play(name);
      return voices.filter((v) => v.kind === 'tone');
    };
    const top = (name: SfxName): number => Math.max(...lead(name).map((v) => v.hz));
    expect(top('countdown-3')).toBeLessThan(top('countdown-2'));
    expect(top('countdown-2')).toBeLessThan(top('countdown-1'));
    expect(top('countdown-1')).toBeLessThan(top('countdown-go'));
    const together = lead('countdown-go').filter((v) => v.at < 0.08);
    expect(new Set(together.map((v) => v.hz.toFixed(2))).size).toBeGreaterThanOrEqual(4);
  });

  it('plays the three notes of the timer chime downwards', () => {
    const { engine } = fakeEngine();
    const voices = record(engine);
    new SfxPlayer(engine).play('timer-end');
    expect(voices).toHaveLength(3);
    expect(voices[0]!.at).toBeLessThan(voices[1]!.at);
    expect(voices[1]!.at).toBeLessThan(voices[2]!.at);
    expect(voices[0]!.hz).toBeGreaterThan(voices[1]!.hz);
    expect(voices[1]!.hz).toBeGreaterThan(voices[2]!.hz);
  });

  it('scales loudness with the gain option and schedules at a given time', () => {
    const { engine } = fakeEngine();
    const voices = record(engine);
    const player = new SfxPlayer(engine);
    player.play('confirm');
    const full = voices[0]!.gain;
    voices.length = 0;
    player.play('confirm', { gain: 0.5, at: 2 });
    expect(voices[0]!.gain).toBeCloseTo(full / 2, 6);
    expect(voices[0]!.at).toBe(2);
  });
});

// --- Engine ---

describe('engine', () => {
  it('stays silent and does not throw where there is no Web Audio', () => {
    const audio = createPhoneAudio();
    expect(audio.engine.context).toBeNull();
    expect(audio.sfx('tap')).toBe(false);
    const host = createHostAudio();
    expect(() => host.music('bouncy')).not.toThrow();
    expect(host.mood).toBeNull();
    host.dispose();
  });

  it('unlocks a suspended context', async () => {
    const { ctx, engine } = fakeEngine();
    ctx.state = 'suspended';
    expect(engine.running).toBe(false);
    expect(await engine.unlock()).toBe(true);
    expect(engine.running).toBe(true);
  });

  it('applies volumes and mute to the right bus', () => {
    const { ctx, engine } = fakeEngine();
    engine.sfxBus; // build the graph
    const b = buses(ctx);
    expect(b.master.gain.value).toBe(MASTER_LEVEL);
    engine.setMusicVolume(0.5);
    expect(b.music.gain.target).toBeCloseTo(volumeCurve(0.5), 6);
    expect(b.sfx.gain.target).toBe(b.sfx.gain.value); // untouched
    engine.setSfxVolume(2);
    expect(b.sfx.gain.target).toBe(1);
    engine.setMuted(true);
    expect(b.master.gain.target).toBe(0);
    engine.setMuted(false);
    expect(b.master.gain.target).toBe(MASTER_LEVEL);
  });

  it('routes sounds to the sound bus and music to the music bus', () => {
    const { ctx, engine } = fakeEngine();
    const voices = record(engine);
    new SfxPlayer(engine).play('tap');
    const music = new Music(engine);
    music.set('bouncy');
    music.pump(2);
    const b = buses(ctx);
    const sfxVoices = voices.filter((v) => v.dest === undefined);
    const musicVoices = voices.filter((v) => v.dest !== undefined);
    expect(sfxVoices.length).toBe(1);
    expect(musicVoices.length).toBeGreaterThan(10);
    const lane = musicVoices[0]!.dest as FakeGain;
    expect(lane.outputs).toEqual([b.music]);
    expect(b.music.outputs).toEqual([b.duck]);
    expect(b.duck.outputs).toEqual([b.master]);
    expect(b.sfx.outputs).toEqual([b.master]);
  });

  it('ends in a soft clip that leaves normal levels alone and never passes the ceiling', () => {
    const curve = softClipCurve(2001);
    const at = (x: number): number => curve[Math.round((x + 1) * 1000)]!;
    for (const x of [0, 0.1, 0.3, 0.5, 0.6]) {
      expect(at(x)).toBeCloseTo(x, 5);
      expect(at(-x)).toBeCloseTo(-x, 5);
    }
    for (let i = 1; i < curve.length; i++) expect(curve[i]!).toBeGreaterThanOrEqual(curve[i - 1]!);
    expect(Math.max(...curve)).toBeLessThanOrEqual(CEILING);
    expect(Math.min(...curve)).toBeGreaterThanOrEqual(-CEILING);
    expect(at(1)).toBeGreaterThan(0.8);
  });

  it('has a sound set for every theme', () => {
    const audio = createPhoneAudio({ context: new FakeContext() as unknown as BaseAudioContext });
    for (const theme of THEME_IDS) {
      audio.setTheme(theme);
      expect(Object.values(SOUND_SETS)).toContain(audio.engine.set);
    }
    audio.setTheme('arcade');
    expect(audio.engine.set.id).toBe('chip');
  });
});

// --- Ducking ---

describe('ducking', () => {
  it('dips the music under an important sound and brings it back', () => {
    const { ctx, engine } = fakeEngine();
    const player = new SfxPlayer(engine);
    player.play('tap');
    const duck = buses(ctx).duck.gain;
    expect(duck.events).toHaveLength(0);

    ctx.currentTime = 1;
    player.play('win');
    const [level, hold] = SFX.win.duck!;
    const targets = duck.events.filter((e) => e.kind === 'target');
    expect(targets[0]).toMatchObject({ value: level, time: 1 });
    expect(targets[1]!.value).toBe(1);
    expect(targets[1]!.time).toBeCloseTo(1 + hold, 6);
  });

  it('keeps the deeper dip when two overlap', () => {
    const { ctx, engine } = fakeEngine();
    engine.duck(0.6, 1);
    ctx.currentTime = 0.5;
    engine.duck(0.3, 0.2);
    const duck = buses(ctx).duck.gain;
    const after = duck.events.slice(duck.events.findLastIndex((e) => e.kind === 'cancel'));
    expect(after[1]).toMatchObject({ kind: 'target', value: 0.3, time: 0.5 });
    expect(after[2]).toMatchObject({ kind: 'target', value: 1, time: 1 });
  });

  it('holds the music down until released', () => {
    const { ctx, engine } = fakeEngine();
    const release = engine.holdDuck(0.2);
    const duck = buses(ctx).duck.gain;
    expect(duck.target).toBe(0.2);
    engine.duck(0.5, 0.3); // a sound during speech must not lift the music
    expect(duck.target).toBe(0.2);
    ctx.currentTime = 3;
    release();
    expect(duck.target).toBe(1);
    release();
    expect(duck.target).toBe(1);
  });
});

// --- Music ---

describe('music', () => {
  it('writes the same bar every time', () => {
    for (const mood of MUSIC_MOODS) {
      for (let bar = 0; bar < 20; bar++) expect(barEvents(mood, bar)).toEqual(barEvents(mood, bar));
    }
  });

  it('gives every mood a lead, a bass and percussion, inside the bar', () => {
    for (const mood of MUSIC_MOODS) {
      const layers = new Set<string>();
      for (let bar = 0; bar < LOOP_BARS; bar++) {
        const events = barEvents(mood, bar);
        expect(events.some((e) => e.layer === 'lead'), `${mood} bar ${bar}`).toBe(true);
        for (const e of events) {
          layers.add(e.layer);
          expect(Number.isInteger(e.step)).toBe(true);
          expect(e.step).toBeGreaterThanOrEqual(0);
          expect(e.step).toBeLessThan(STEPS_PER_BAR);
          expect(Number.isInteger(e.degree)).toBe(true);
          expect(e.vel).toBeGreaterThan(0);
          expect(e.vel).toBeLessThanOrEqual(1);
        }
      }
      expect(layers.has('bass')).toBe(true);
      expect(layers.has('kick')).toBe(true);
      expect(layers.has('shaker')).toBe(true);
    }
  });

  it('loops, with a fresh fill at the end of every second pass', () => {
    expect(barEvents('bouncy', 0)).toEqual(barEvents('bouncy', LOOP_BARS));
    expect(barEvents('bouncy', 3)).toEqual(barEvents('bouncy', 3 + LOOP_BARS));
    expect(barEvents('bouncy', 7)).toEqual(barEvents('bouncy', 7 + 2 * LOOP_BARS));
    expect(barEvents('bouncy', 7)).not.toEqual(barEvents('bouncy', 7 + LOOP_BARS));
  });

  it('keeps the moods distinct', () => {
    const tempos = MUSIC_MOODS.map((m) => MOODS[m].bpm);
    expect(new Set(tempos).size).toBe(MUSIC_MOODS.length);
    expect(MOODS.chill.bpm).toBeLessThan(MOODS.bouncy.bpm);
    expect(MOODS.bouncy.bpm).toBeLessThan(MOODS.action.bpm);
    const notes = (mood: (typeof MUSIC_MOODS)[number]): number =>
      Array.from({ length: LOOP_BARS }, (_, b) => barEvents(mood, b).length).reduce((a, b) => a + b, 0);
    expect(notes('chill')).toBeLessThan(notes('bouncy'));
    expect(notes('bouncy')).toBeLessThan(notes('action'));
  });

  it('schedules the same notes whether pumped in small windows or all at once', () => {
    for (const mood of MUSIC_MOODS) {
      const all = fakeEngine();
      const allVoices = record(all.engine);
      const whole = new Music(all.engine);
      whole.set(mood);
      whole.pump(8);

      const live = fakeEngine();
      const liveVoices = record(live.engine);
      const stepped = new Music(live.engine);
      stepped.set(mood);
      for (let t = 0; t < 8; t += 0.05) {
        live.ctx.currentTime = t;
        stepped.pump(Math.min(8, t + 0.3));
      }

      expect(liveVoices.length, mood).toBeGreaterThan(20);
      expect(liveVoices.map(key).sort()).toEqual(allVoices.map(key).sort());
      expect(new Set(liveVoices.map((v) => `${key(v)} ${v.gain}`)).size, 'no note twice').toBe(
        new Set(allVoices.map((v) => `${key(v)} ${v.gain}`)).size,
      );
      for (const v of liveVoices) if (v.kind === 'tone') expect(isInScale(v.hz)).toBe(true);
      stepped.dispose();
    }
  });

  it('lands notes on the step grid, swung where the mood swings', () => {
    const { engine } = fakeEngine();
    const voices = record(engine);
    const music = new Music(engine);
    music.set('bouncy');
    music.pump(6);
    const start = Math.min(...voices.map((v) => v.at));
    const step = stepSeconds('bouncy');
    for (const v of voices) {
      const n = (v.at - start) / step;
      const whole = Math.floor(n + 1e-6);
      const late = n - whole;
      expect(late < 1e-6 || Math.abs(late - MOODS.bouncy.swing) < 1e-6, `${n}`).toBe(true);
      if (late > 1e-6) expect(whole % 2).toBe(1);
    }
  });

  it('skips notes that are already in the past instead of bunching them up', () => {
    const { ctx, engine } = fakeEngine();
    const voices = record(engine);
    const music = new Music(engine);
    music.set('action');
    ctx.currentTime = 5; // a stalled timer
    voices.length = 0;
    music.pump(5.3);
    expect(voices.length).toBeGreaterThan(0);
    for (const v of voices) expect(v.at).toBeGreaterThanOrEqual(5 - 0.02);
  });

  it('changes mood on a beat and fades the old one out', () => {
    const { ctx, engine } = fakeEngine();
    const voices = record(engine);
    const music = new Music(engine);
    music.set('bouncy');
    music.pump(1.3);
    const bouncyLane = voices[0]!.dest as FakeGain;
    const start = Math.min(...voices.map((v) => v.at));

    ctx.currentTime = 1;
    voices.length = 0;
    music.set('action');
    expect(music.mood).toBe('action');
    music.pump(4);

    const actionVoices = voices.filter((v) => v.dest !== bouncyLane);
    const handover = Math.min(...actionVoices.map((v) => v.at));
    const beats = (handover - start) / (stepSeconds('bouncy') * 4);
    expect(handover).toBeGreaterThan(1);
    expect(handover).toBeLessThan(1 + stepSeconds('bouncy') * 4 + 0.07);
    expect(beats).toBeCloseTo(Math.round(beats), 6);
    for (const v of voices.filter((x) => x.dest === bouncyLane)) expect(v.at).toBeLessThan(handover);
    expect(bouncyLane.gain.events.at(-1)).toMatchObject({ kind: 'target', value: 0, time: handover });

    // Asking for the same mood again changes nothing.
    voices.length = 0;
    music.set('action');
    expect(voices).toHaveLength(0);
  });

  it('fades out on null and lets go of finished moods', () => {
    const { ctx, engine } = fakeEngine();
    const voices = record(engine);
    const music = new Music(engine);
    music.set('chill');
    music.pump(1);
    const lane = voices[0]!.dest as FakeGain;
    music.set(null);
    expect(music.mood).toBeNull();
    expect(lane.gain.target).toBe(0);
    voices.length = 0;
    ctx.currentTime = 10;
    music.pump(20);
    expect(voices).toHaveLength(0);
    expect(lane.outputs).toEqual([]);
  });
});

// --- Narration ---

class FakeUtterance {
  text: string;
  voice: unknown = null;
  lang = '';
  rate = 1;
  pitch = 1;
  volume = 1;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function fakeSpeech(voices: { name: string; lang: string }[]) {
  const spoken: FakeUtterance[] = [];
  const synth = {
    getVoices: () => voices,
    speak: (u: FakeUtterance) => spoken.push(u),
    cancel: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return { spoken, synth };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe('narration', () => {
  it('picks the most natural voice for the language', () => {
    const voices = [
      { name: 'eSpeak English', lang: 'en-GB' },
      { name: 'Google Deutsch', lang: 'de-DE' },
      { name: 'Google US English', lang: 'en-US' },
      { name: 'Google UK English Female', lang: 'en-GB' },
      { name: 'Microsoft Sonia Online (Natural) - English (United Kingdom)', lang: 'en-GB' },
    ];
    expect(pickVoice(voices, 'en-GB')!.name).toContain('Natural');
    expect(pickVoice(voices.slice(0, 4), 'en-GB')!.name).toBe('Google UK English Female');
    expect(pickVoice(voices.slice(0, 3), 'en-GB')!.name).toBe('Google US English');
    expect(pickVoice(voices, 'de')!.name).toBe('Google Deutsch');
    expect(pickVoice([])).toBeNull();
  });

  it('speaks lines in order with the music held down, then lets it back up', async () => {
    const { spoken } = fakeSpeech([{ name: 'Google UK English Female', lang: 'en-GB' }]);
    const ctx = new FakeContext();
    const audio = createHostAudio({ context: ctx as unknown as BaseAudioContext });
    audio.engine.sfxBus;
    const duck = buses(ctx).duck.gain;

    let firstDone = false;
    let secondDone = false;
    void audio.say('Everyone, close your eyes.').then(() => (firstDone = true));
    void audio.say('Mafia, open your eyes.').then(() => (secondDone = true));
    await flush();
    expect(spoken.map((u) => u.text)).toEqual(['Everyone, close your eyes.']);
    expect((spoken[0]!.voice as { name: string }).name).toBe('Google UK English Female');
    expect(duck.target).toBeLessThan(0.5);
    expect(firstDone).toBe(false);

    spoken[0]!.onend!();
    await flush();
    expect(firstDone).toBe(true);
    expect(spoken.map((u) => u.text)).toEqual(['Everyone, close your eyes.', 'Mafia, open your eyes.']);
    expect(duck.target).toBeLessThan(0.5);
    expect(secondDone).toBe(false);

    spoken[1]!.onend!();
    await flush();
    expect(secondDone).toBe(true);
    expect(duck.target).toBe(1);
  });

  it('plays a chime instead when the browser cannot speak', async () => {
    vi.useFakeTimers();
    const ctx = new FakeContext();
    const audio = createHostAudio({ context: ctx as unknown as BaseAudioContext });
    const voices = record(audio.engine);
    expect(await audio.canSpeak()).toBe(false);
    let done = false;
    void audio.say('Night falls.').then(() => (done = true));
    await vi.advanceTimersByTimeAsync(10);
    expect(voices.length).toBeGreaterThan(0); // the chime
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(true);
  });

  it('falls back to the chime when speech fails, and never hangs on a silent browser', async () => {
    vi.useFakeTimers();
    const { spoken } = fakeSpeech([{ name: 'Google UK English Female', lang: 'en-GB' }]);
    const ctx = new FakeContext();
    const audio = createHostAudio({ context: ctx as unknown as BaseAudioContext });
    const voices = record(audio.engine);

    let failed = false;
    void audio.say('Doctor, open your eyes.').then(() => (failed = true));
    await vi.advanceTimersByTimeAsync(1);
    spoken[0]!.onerror!({ error: 'synthesis-failed' });
    await vi.advanceTimersByTimeAsync(1);
    expect(voices.length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(failed).toBe(true);

    let silent = false;
    void audio.say('Day breaks.').then(() => (silent = true)); // `end` never fires
    await vi.advanceTimersByTimeAsync(3000);
    expect(silent).toBe(false);
    await vi.advanceTimersByTimeAsync(4000);
    expect(silent).toBe(true);
    expect(buses(ctx).duck.gain.target).toBe(1);
  });

  it('drops queued lines when speech is stopped', async () => {
    const { spoken, synth } = fakeSpeech([{ name: 'Google UK English Female', lang: 'en-GB' }]);
    const audio = createHostAudio({ context: new FakeContext() as unknown as BaseAudioContext });
    void audio.say('One.');
    void audio.say('Two.');
    await flush();
    audio.stopSpeech();
    expect(synth.cancel).toHaveBeenCalled();
    spoken[0]!.onerror!({ error: 'interrupted' });
    await flush();
    expect(spoken.map((u) => u.text)).toEqual(['One.']);
    void audio.say('Three.');
    await flush();
    expect(spoken.map((u) => u.text)).toEqual(['One.', 'Three.']);
  });
});

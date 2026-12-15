// A sparse sound set (SoundSet.sparse, Midnight's) plays the same music with
// fewer notes: no quick lead 16ths, and only the percussion each mood marks.

import { describe, expect, it } from 'vitest';
import { SOUND_SETS } from '../../client/src/audio/engine.ts';
import type { AudioEngine, SoundSet } from '../../client/src/audio/engine.ts';
import { LOOP_BARS, MUSIC_MOODS, Music, barEvents } from '../../client/src/audio/music.ts';
import type { MusicMood, StepEvent } from '../../client/src/audio/music.ts';

const key = (e: StepEvent): string => `${e.layer}:${e.step}:${e.degree}:${e.steps}:${e.vel}`;
/** Two passes of the loop, so the fills are in too. */
const BARS = Array.from({ length: LOOP_BARS * 2 }, (_, i) => i);
const all = (mood: MusicMood, sparse: boolean): StepEvent[] => BARS.flatMap((bar) => barEvents(mood, bar, sparse));
const count = (events: StepEvent[], layer: StepEvent['layer']): number => events.filter((e) => e.layer === layer).length;
const steps = (events: StepEvent[], layer: StepEvent['layer']): number[] => [...new Set(events.filter((e) => e.layer === layer).map((e) => e.step))].sort((a, b) => a - b);

describe('sparse music', () => {
  it('plays every note when not sparse, as before', () => {
    for (const mood of MUSIC_MOODS) for (const bar of BARS) expect(barEvents(mood, bar, false)).toEqual(barEvents(mood, bar));
  });

  it('only leaves notes out: what remains is the same notes', () => {
    for (const mood of MUSIC_MOODS) {
      for (const bar of BARS) {
        const full = new Set(barEvents(mood, bar).map(key));
        for (const e of barEvents(mood, bar, true)) expect(full.has(key(e)), `${mood} bar ${bar} ${key(e)}`).toBe(true);
      }
    }
  });

  it('keeps every mood whole: lead, bass, chord and percussion, and the moods still distinct', () => {
    for (const mood of MUSIC_MOODS) {
      const full = all(mood, false);
      const thin = all(mood, true);
      for (const layer of ['lead', 'bass', 'pad'] as const) {
        if (count(full, layer) > 0) expect(count(thin, layer), `${mood} ${layer}`).toBeGreaterThan(0);
      }
      expect(count(thin, 'bass'), mood).toBe(count(full, 'bass'));
      expect(count(thin, 'pad'), mood).toBe(count(full, 'pad'));
      expect(count(thin, 'kick') + count(thin, 'brush') + count(thin, 'shaker'), mood).toBeGreaterThan(0);
      // Chill is already sparse and keeps everything; the others lose notes.
      if (mood === 'chill') expect(thin.length).toBe(full.length);
      else expect(thin.length, mood).toBeLessThan(full.length);
    }
    const perBar = (mood: MusicMood): number => all(mood, true).length;
    expect(perBar('chill')).toBeLessThan(perBar('bouncy'));
    expect(perBar('bouncy')).toBeLessThan(perBar('action'));
  });

  it('drops the lead\'s quick 16ths and nothing else of the lead', () => {
    for (const mood of MUSIC_MOODS) {
      const full = all(mood, false).filter((e) => e.layer === 'lead');
      const thin = all(mood, true).filter((e) => e.layer === 'lead');
      expect(thin.every((e) => e.step % 2 === 0), mood).toBe(true);
      expect(thin.map(key)).toEqual(full.filter((e) => e.step % 2 === 0).map(key));
    }
  });

  it('thins the busy moods most', () => {
    expect(count(all('action', true), 'shaker')).toBe(count(all('action', false), 'shaker') / 4);
    expect(count(all('action', true), 'kick')).toBe(count(all('action', false), 'kick') / 2);
  });

  it('keeps the quiet moods\' marked hits: the tense heartbeat and the chill shaker', () => {
    expect(steps(all('tense', true), 'kick')).toEqual([0, 3, 8, 11]);
    expect(steps(all('chill', true), 'shaker')).toEqual(steps(all('chill', false), 'shaker'));
    expect(count(all('chill', true), 'shaker')).toBeGreaterThan(0);
  });

  it('is what the scheduler plays for a sparse sound set, and only for one', () => {
    const played = (set: SoundSet, mood: MusicMood): { tone: number; sweep: number; noise: number } => {
      const out = { tone: 0, sweep: 0, noise: 0 };
      const param = { setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} };
      const gain = { gain: param, connect() {}, disconnect() {} };
      const engine = {
        context: { currentTime: 0, createGain: () => gain },
        musicBus: gain,
        now: 0,
        realtime: false,
        set,
        tone: () => out.tone++,
        sweep: () => out.sweep++,
        noise: () => out.noise++,
      } as unknown as AudioEngine;
      const music = new Music(engine);
      music.set(mood);
      music.pump(12);
      return out;
    };
    expect(SOUND_SETS.soft.sparse).toBe(true);
    for (const set of Object.values(SOUND_SETS)) if (set.id !== 'soft') expect(set.sparse, set.id).toBeUndefined();
    const full = played(SOUND_SETS.pluck, 'action');
    const thin = played(SOUND_SETS.soft, 'action');
    expect(thin.sweep).toBeLessThan(full.sweep);
    expect(thin.noise).toBeLessThan(full.noise);
    expect(played(SOUND_SETS.soft, 'tense').sweep).toBe(played(SOUND_SETS.pluck, 'tense').sweep);
  });
});

// The Sketchbook theme's sound set (PLAN 7.5, 7.6): woody taps. Marimba notes, a
// woodblock and claves for the beat, a log drum for the kick.
// Timbre only: the key and the notes are the same in every set. Levels are
// checked by tests/audio/audio.test.ts and measured on client/audio-test.html.

import type { SoundSet } from '../engine.ts';

export const wood: SoundSet = {
  id: 'wood',
  // Marimba bars: a pure fundamental with the bar's knock two octaves up, gone in a blink.
  tone: { wave: 'sine', partial: { ratio: 4, gain: 0.5, decay: 0.07, wave: 'sine' }, attack: 0.001, decay: 0.6, cutoff: 0, cutoffTrack: 0, gain: 1.35 },
  pluck: { wave: 'sine', partial: { ratio: 4, gain: 0.4, decay: 0.07, wave: 'sine' }, attack: 0.001, decay: 0.5, cutoff: 0, cutoffTrack: 0, gain: 1.1 },
  // A bass marimba: rounder, with a softer knock.
  bass: { wave: 'sine', partial: { ratio: 4, gain: 0.22, decay: 0.08, wave: 'sine' }, attack: 0.003, decay: 0.6, cutoff: 0, cutoffTrack: 0, gain: 1.3 },
  // Bowed wood: slow to sound, soft.
  pad: { wave: 'triangle', attack: 0.3, decay: 1, cutoff: 500, cutoffTrack: 1, gain: 0.85 },
  // A woodblock and a pair of claves: noise rung through a narrow band, so it knocks at a pitch.
  brush: { type: 'bandpass', hz: 1250, q: 7, dur: 0.045, gain: 1.5 },
  shaker: { type: 'bandpass', hz: 2500, q: 9, dur: 0.022, gain: 1.1 },
  // A log drum.
  kickHz: 120,
  kickGain: 1,
};

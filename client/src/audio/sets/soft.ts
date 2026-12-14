// The Midnight theme's sound set (PLAN 7.5, 7.6): pure sines, slower attacks, longer tails, quieter percussion.
// Timbre only: the key and the notes are the same in every set. Levels are
// checked by tests/audio/audio.test.ts and measured on client/audio-test.html.

import type { SoundSet } from '../engine.ts';

export const soft: SoundSet = {
  id: 'soft',
  tone: { wave: 'sine', attack: 0.012, decay: 1.4, cutoff: 0, cutoffTrack: 0, gain: 0.85 },
  pluck: { wave: 'sine', partial: { ratio: 2, gain: 0.1, decay: 0.5 }, attack: 0.01, decay: 1.6, cutoff: 0, cutoffTrack: 0, gain: 0.8 },
  bass: { wave: 'sine', attack: 0.012, decay: 1.2, cutoff: 0, cutoffTrack: 0, gain: 1.05 },
  pad: { wave: 'sine', attack: 0.4, decay: 1.2, cutoff: 0, cutoffTrack: 0, gain: 0.75 },
  brush: { type: 'bandpass', hz: 3000, q: 0.6, dur: 0.12, gain: 0.3 },
  shaker: { type: 'highpass', hz: 6000, q: 0.5, dur: 0.04, gain: 0.16 },
  kickHz: 100,
  kickGain: 0.7,
};

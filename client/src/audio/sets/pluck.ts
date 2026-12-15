// The Cute theme's sound set (PLAN 7.5, 7.6): kalimba and marimba plucks, round bloops, brushed percussion.
// Timbre only: the key and the notes are the same in every set. Levels are
// checked by tests/audio/audio.test.ts and measured on client/audio-test.html.

import type { SoundSet } from '../engine.ts';

export const pluck: SoundSet = {
  id: 'pluck',
  tone: { wave: 'sine', partial: { ratio: 2, gain: 0.22, decay: 0.45 }, attack: 0.004, decay: 1, cutoff: 0, cutoffTrack: 0, gain: 1 },
  pluck: { wave: 'triangle', partial: { ratio: 4, gain: 0.2, decay: 0.2 }, attack: 0.002, decay: 1, cutoff: 600, cutoffTrack: 5, gain: 1.05 },
  bass: { wave: 'triangle', attack: 0.006, decay: 1, cutoff: 420, cutoffTrack: 1.5, gain: 1.2 },
  pad: { wave: 'sine', attack: 0.25, decay: 1, cutoff: 0, cutoffTrack: 0, gain: 0.8 },
  brush: { type: 'bandpass', hz: 4200, q: 0.7, dur: 0.09, gain: 0.5 },
  shaker: { type: 'highpass', hz: 7000, q: 0.5, dur: 0.035, gain: 0.3 },
  kickHz: 120,
  kickGain: 1,
};

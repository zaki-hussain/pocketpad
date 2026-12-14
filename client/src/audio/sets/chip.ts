// The Arcade theme's sound set (PLAN 7.5, 7.6): square-wave chips, short and bright, kept soft by a lowpass.
// Timbre only: the key and the notes are the same in every set. Levels are
// checked by tests/audio/audio.test.ts and measured on client/audio-test.html.

import type { SoundSet } from '../engine.ts';

export const chip: SoundSet = {
  id: 'chip',
  tone: { wave: 'square', attack: 0.001, decay: 0.8, cutoff: 2600, cutoffTrack: 2, gain: 0.95 },
  pluck: { wave: 'square', attack: 0.001, decay: 0.7, cutoff: 2200, cutoffTrack: 3, gain: 0.8 },
  bass: { wave: 'triangle', attack: 0.002, decay: 0.9, cutoff: 900, cutoffTrack: 2, gain: 1.2 },
  pad: { wave: 'triangle', attack: 0.15, decay: 1, cutoff: 1200, cutoffTrack: 1, gain: 0.7 },
  brush: { type: 'bandpass', hz: 5200, q: 1.2, dur: 0.06, gain: 0.45 },
  shaker: { type: 'highpass', hz: 8000, q: 0.5, dur: 0.02, gain: 0.3 },
  kickHz: 150,
  kickGain: 0.9,
};

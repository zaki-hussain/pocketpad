// The Midnight theme's sound set (PLAN 7.5, 7.6): pure sines with gentle
// attacks and long tails, low muffled percussion, and a sparser arrangement
// of the music. Timbre only: the key and the notes are the same in every set.
// Levels are checked by tests/audio/audio.test.ts and measured on
// client/audio-test.html.

import type { SoundSet } from '../engine.ts';

export const soft: SoundSet = {
  id: 'soft',
  tone: { wave: 'sine', attack: 0.016, decay: 1.5, cutoff: 0, cutoffTrack: 0, gain: 0.85 },
  pluck: { wave: 'sine', partial: { ratio: 2, gain: 0.06, decay: 0.35 }, attack: 0.02, decay: 1.8, cutoff: 0, cutoffTrack: 0, gain: 0.7 },
  // A faint octave so the bass still carries on small TV speakers.
  bass: { wave: 'sine', partial: { ratio: 2, gain: 0.16, decay: 0.5 }, attack: 0.02, decay: 1.2, cutoff: 0, cutoffTrack: 0, gain: 1 },
  pad: { wave: 'sine', attack: 0.7, decay: 1.25, cutoff: 0, cutoffTrack: 0, gain: 0.62 },
  brush: { type: 'bandpass', hz: 2200, q: 0.7, dur: 0.16, gain: 0.26 },
  shaker: { type: 'bandpass', hz: 5200, q: 0.9, dur: 0.05, gain: 0.14 },
  kickHz: 90,
  kickGain: 0.6,
  sparse: true,
};

// The Sketchbook theme's sound set (PLAN 7.5, 7.6): woody taps, short notes with a bar-like overtone.
// Timbre only: the key and the notes are the same in every set. Levels are
// checked by tests/audio/audio.test.ts and measured on client/audio-test.html.

import type { SoundSet } from '../engine.ts';

export const wood: SoundSet = {
  id: 'wood',
  tone: { wave: 'triangle', partial: { ratio: 2.76, gain: 0.2, decay: 0.15, wave: 'sine' }, attack: 0.002, decay: 0.7, cutoff: 900, cutoffTrack: 4, gain: 1.4 },
  pluck: { wave: 'sine', partial: { ratio: 3.9, gain: 0.25, decay: 0.12 }, attack: 0.001, decay: 0.6, cutoff: 0, cutoffTrack: 0, gain: 1.1 },
  bass: { wave: 'sine', partial: { ratio: 2, gain: 0.2, decay: 0.3 }, attack: 0.004, decay: 0.7, cutoff: 0, cutoffTrack: 0, gain: 1.3 },
  pad: { wave: 'sine', attack: 0.3, decay: 1, cutoff: 0, cutoffTrack: 0, gain: 0.7 },
  brush: { type: 'bandpass', hz: 1800, q: 3.5, dur: 0.05, gain: 0.8 },
  shaker: { type: 'bandpass', hz: 3200, q: 4, dur: 0.025, gain: 0.5 },
  kickHz: 140,
  kickGain: 0.9,
};

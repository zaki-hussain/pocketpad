// Playground: the smallest real game, kept as a test card for the platform.
// The manifest is on its own so the library can show the card without loading
// the game's code.

import type { GameManifest } from '../../sdk/types.ts';

export const manifest: GameManifest = {
  id: 'playground',
  name: 'Playground',
  pitch: 'Grab the most stars',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 1,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Run to the stars', 'Hop over the others', 'Most stars wins'],
  options: [
    { type: 'stepper', id: 'seconds', label: 'Seconds', min: 20, max: 90, step: 10, default: 30 },
    { type: 'toggle', id: 'turbo', label: 'Turbo', default: false },
  ],
  music: 'action',
};

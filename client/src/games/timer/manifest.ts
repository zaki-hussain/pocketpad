// Timer: a countdown for the room. The manifest is on its own so the library can
// show the card without loading the code.

import type { GameManifest } from '../../sdk/types.ts';

export const manifest: GameManifest = {
  id: 'timer',
  name: 'Timer',
  pitch: 'A countdown for the room',
  category: 'utility',
  minPlayers: 0,
  maxPlayers: 12,
  parts: ['timer'],
  howTo: [],
  utility: true,
};

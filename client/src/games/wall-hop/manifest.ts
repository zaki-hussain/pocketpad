// Wall Hop: hop from wall to wall up a shaft while the lava rises. The
// manifest is on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'wall-hop',
  name: 'Wall Hop',
  pitch: 'Bounce up, the lava rises',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Tap to hop across', 'Spikes knock you back', 'Stay above the lava'],
  music: 'action',
  thumbnail: drawCard,
};

// Swing Rush: hold to grab the ring above, let go to fly. The manifest is on
// its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'swing-rush',
  name: 'Swing Rush',
  pitch: 'Grab, swing, let go',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Hold to grab, let go to fly', 'Fly through stars', 'Last one swinging wins'],
  music: 'action',
  thumbnail: drawCard,
};

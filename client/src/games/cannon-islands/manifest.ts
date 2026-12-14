// Cannon Islands: everyone aims in secret, then every cannon fires at once. The
// manifest is on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'cannon-islands',
  name: 'Cannon Islands',
  pitch: 'Aim, fire, mind the wind',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 6,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Stick: angle and power', 'All fire at once', 'Mind the wind'],
  music: 'action',
  thumbnail: drawCard,
};

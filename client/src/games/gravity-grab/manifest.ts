// Gravity Grab: a side-view arena where everyone walks the floor or the
// ceiling, and a flip takes anyone touching you along. The manifest is on its
// own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'gravity-grab',
  name: 'Gravity Grab',
  pitch: 'Flip gravity, drop rivals',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Flip to switch sides', 'Touching rivals flip too', 'Drop them for points'],
  music: 'action',
  thumbnail: drawCard,
};

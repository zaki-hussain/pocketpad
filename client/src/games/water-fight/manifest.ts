// Water Fight: toy squirters in a back garden. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'water-fight',
  name: 'Water Fight',
  pitch: 'Squirt, refill, stay dry',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Steer to walk and aim', 'Refill at fountains', 'Soaked through is out'],
  music: 'action',
  thumbnail: drawCard,
};

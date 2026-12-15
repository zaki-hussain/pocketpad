// Light & Shadow: Light players walk on lit floor, Shadow players on dark
// floor, and anyone can flip the lamps. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'light-and-shadow',
  name: 'Light & Shadow',
  pitch: 'Flip the lamps, find the path',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 10,
  parts: ['joystick', 'button'],
  howTo: ['Light walks on lit floor', 'Shadow walks on dark floor', 'Flip lamps for each other'],
  music: 'chill',
  thumbnail: drawCard,
};

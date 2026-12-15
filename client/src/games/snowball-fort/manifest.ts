// Snowball Fort: two sides, two snow forts. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'snowball-fort',
  name: 'Snowball Fort',
  pitch: 'Lob snow, hide behind walls',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 5,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Hold Throw to lob further', 'Hug a wall for cover', 'Bury the other side'],
  music: 'action',
  thumbnail: drawCard,
};

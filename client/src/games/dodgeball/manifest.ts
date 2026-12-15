// Dodgeball: two teams on a split court. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'dodgeball',
  name: 'Dodgeball',
  pitch: 'Throw, dodge, catch',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 5,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Throw at them', 'Catch on impact', 'Catch: thrower out'],
  music: 'action',
  thumbnail: drawCard,
};

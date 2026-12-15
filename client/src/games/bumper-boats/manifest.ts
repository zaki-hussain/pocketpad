// Bumper Boats: round boats in a pool with a whirlpool in the middle. The
// manifest is on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'bumper-boats',
  name: 'Bumper Boats',
  pitch: 'Ram rivals into the whirlpool',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Steer, boost to ram', 'The middle sucks you in', 'Outlast, dunk'],
  music: 'action',
  thumbnail: drawCard,
};

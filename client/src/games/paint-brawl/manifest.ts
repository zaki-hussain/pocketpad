// Paint Brawl: two sides paint one floor with paint blasters. The manifest is on
// its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'paint-brawl',
  name: 'Paint Brawl',
  pitch: 'Two teams, paint blasters',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 5,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Walk and shoot to paint', 'Get hit, back to base', 'Most floor wins the round'],
  music: 'action',
  thumbnail: drawCard,
};

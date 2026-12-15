// Paint Grab: paint the floor in your colour, steal it back. The manifest is on
// its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'paint-grab',
  name: 'Paint Grab',
  pitch: 'Paint the floor, steal it back',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Run to paint the floor', 'Dash into rivals to stun', 'Most floor wins the round'],
  music: 'action',
  thumbnail: drawCard,
};

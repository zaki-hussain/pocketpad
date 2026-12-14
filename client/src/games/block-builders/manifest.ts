// Block Builders: the manifest, on its own so the library can show the card
// without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'block-builders',
  name: 'Block Builders',
  pitch: 'Build it before the flood',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 8,
  parts: ['joystick', 'button'],
  howTo: ['Drop blocks to build', 'Everyone to the door', 'Beat the flood'],
  music: 'bouncy',
  thumbnail: drawCard,
};

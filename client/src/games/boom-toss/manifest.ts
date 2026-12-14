// Boom Toss: lob bombs round a walled arena. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'boom-toss',
  name: 'Boom Toss',
  pitch: 'Lob bombs, grab power-ups',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 5,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Hold Throw to lob further', 'Three hearts each', 'Best of three rounds'],
  music: 'action',
  thumbnail: drawCard,
};

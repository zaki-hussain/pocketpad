// Rope Pals: crews tied together on a stretchy rope climb to the top. One
// holds on while the others swing. The manifest is on its own so the library
// can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';
import { LEVELS } from './levels.ts';

export const manifest: GameManifest = {
  id: 'rope-pals',
  name: 'Rope Pals',
  pitch: 'Tied together, climb together',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 10,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Hold Grab to anchor', 'Swing high, Grab to land', 'Everyone to the top'],
  options: [{ type: 'stepper', id: 'levels', label: 'Levels', min: 3, max: LEVELS.length, default: LEVELS.length }],
  music: 'chill',
  thumbnail: drawCard,
};

// Colour Gates: gates in each player's colour that only they can pass, plates
// that open them for the crew. The manifest is on its own so the library can
// show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCardArt } from './art.ts';

export const manifest: GameManifest = {
  id: 'colour-gates',
  name: 'Colour Gates',
  pitch: 'Open the way for each other',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 10,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Your colour lets you through', 'Plates open gates', 'All reach the exit'],
  music: 'chill',
  thumbnail: drawCardArt,
};

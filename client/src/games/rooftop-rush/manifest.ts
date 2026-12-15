// Rooftop Rush: auto-run the rooftops, tap to hop, hold to leap. The manifest
// is on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'rooftop-rush',
  name: 'Rooftop Rush',
  pitch: 'Hop the roofs, keep up',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Tap to hop', 'Hold to leap', 'Land in a row: x3'],
  music: 'action',
  thumbnail: drawCard,
};

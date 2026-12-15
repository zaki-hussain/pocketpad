// Flip Run: tap to flip gravity, keep up with the screen. The manifest is on
// its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'flip-run',
  name: 'Flip Run',
  pitch: 'Flip gravity, keep up',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Tap to flip gravity', 'Dodge gaps and spikes', 'Keep up with the screen'],
  music: 'action',
  thumbnail: drawCard,
};

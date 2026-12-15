// Bubble Dive: hold to rise, let go to sink, ride the currents, grab pearls.
// The manifest is on its own so the library can show the card without
// loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'bubble-dive',
  name: 'Bubble Dive',
  pitch: 'Rise, sink, grab pearls',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Hold to rise, let go to sink', 'Ride the currents', 'Most pearls wins'],
  music: 'action',
  thumbnail: drawCard,
};

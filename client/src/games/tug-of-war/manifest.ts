// Tug of War: two teams on one rope, pulling in time with a drum. The manifest
// is on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'tug-of-war',
  name: 'Tug of War',
  pitch: 'Pull in rhythm, not in a rush',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Tap with the drum', 'Mashing tires you', 'Best of three'],
  // No music: the drum is the music. Any loop would fight its tempo.
  thumbnail: drawCard,
};

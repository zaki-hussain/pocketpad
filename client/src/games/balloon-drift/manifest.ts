// Balloon Drift: float up the shaft, steer past spikes and birds. The manifest
// is on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'balloon-drift',
  name: 'Balloon Drift',
  pitch: 'Float up, dodge the spikes',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Steer left and right', 'Puff for a burst up', 'Pop and you’re out'],
  music: 'action',
  thumbnail: drawCard,
};

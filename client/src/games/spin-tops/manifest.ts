// Spin Tops: battling tops in a bowl. The manifest is on its own so the library
// can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'spin-tops',
  name: 'Spin Tops',
  pitch: 'Keep spinning, stay in',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Steer to ram', 'Boost to spin up', 'Last top spinning wins'],
  options: [{ type: 'stepper', id: 'rounds', label: 'Rounds', min: 1, max: 5, step: 1, default: 3 }],
  music: 'action',
  thumbnail: drawCard,
};

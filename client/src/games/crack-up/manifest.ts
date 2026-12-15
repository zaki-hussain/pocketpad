// Crack Up: every step cracks the floor. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'crack-up',
  name: 'Crack Up',
  pitch: 'Every step cracks the floor',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Each step cracks a tile', 'Cracked tiles break', 'Shove, stay up'],
  options: [{ type: 'stepper', id: 'rounds', label: 'Rounds', min: 1, max: 5, default: 3 }],
  music: 'action',
  thumbnail: drawCard,
};

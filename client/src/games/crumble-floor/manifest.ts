// Crumble Floor: the floor falls behind you. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'crumble-floor',
  name: 'Crumble Floor',
  pitch: 'The floor falls behind you',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Floor falls behind you', 'Shove rivals into holes', 'Last one standing'],
  options: [{ type: 'stepper', id: 'rounds', label: 'Rounds', min: 1, max: 5, default: 3 }],
  music: 'action',
  thumbnail: drawCard,
};

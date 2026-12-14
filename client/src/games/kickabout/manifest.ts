// Kickabout: two teams, one bouncy ball. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'kickabout',
  name: 'Kickabout',
  pitch: 'Two teams, one bouncy ball',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'button', 'status'], // Kick and Dash: the intro draws one button per entry
  howTo: ['Hold Kick for power', 'Dash to barge', 'Most goals wins'],
  music: 'action',
  thumbnail: drawCard,
  options: [{ type: 'stepper', id: 'minutes', label: 'Minutes', min: 1, max: 5, default: 3 }],
};

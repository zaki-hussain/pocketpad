// Lane Dash: a three-lane sprint ahead of a rolling drum. The manifest is on its
// own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'lane-dash',
  name: 'Lane Dash',
  pitch: 'Switch lanes, barge rivals',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Flick to switch lanes', 'Grab boosts, tap Boost', 'Barge rivals into crates'],
  music: 'action',
  thumbnail: drawCard,
  options: [{ type: 'stepper', id: 'heats', label: 'Heats', min: 1, max: 5, step: 1, default: 3 }],
};

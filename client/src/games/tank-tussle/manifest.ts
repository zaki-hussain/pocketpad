// Tank Tussle: little tanks in a walled arena. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'tank-tussle',
  name: 'Tank Tussle',
  pitch: 'Bounce shots, last tank wins',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 8,
  minutes: 5,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Steer to drive and aim', 'Shots bounce 3 times', 'First to 3 rounds'],
  music: 'action',
  thumbnail: drawCard,
};

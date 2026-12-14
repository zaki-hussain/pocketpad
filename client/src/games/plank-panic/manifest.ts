// Plank Panic: stay on the beams, push others off. The manifest is on its own
// so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'plank-panic',
  name: 'Plank Panic',
  pitch: 'Shove rivals off the beams',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Stay on the planks', 'Push shoves ahead', 'Last one standing wins'],
  music: 'action',
  thumbnail: drawCard,
};

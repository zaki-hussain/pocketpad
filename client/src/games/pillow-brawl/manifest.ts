// Pillow Brawl: pillow fights on a raft. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'pillow-brawl',
  name: 'Pillow Brawl',
  pitch: 'Knock them off the raft',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Tap bop, hold wallop', 'Dizzy flies further', 'Most splashes wins'],
  music: 'action',
  thumbnail: drawCard,
};

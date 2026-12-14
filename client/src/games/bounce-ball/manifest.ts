// Bounce Ball: hold to squash, let go to leap, and keep moving across slabs
// that crumble once landed on. The manifest is on its own so the library can
// show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'bounce-ball',
  name: 'Bounce Ball',
  pitch: 'Squash, spring, keep moving',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Hold to squash', 'Let go to leap', 'Slabs crumble'],
  music: 'action',
  thumbnail: drawCard,
};

// Flutter Rush: tap to fly through the gaps. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'flutter-rush',
  name: 'Flutter Rush',
  pitch: 'Tap to fly through the gaps',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['tap', 'status'],
  howTo: ['Tap to flap', 'Fly through the gaps', 'Last one flying wins'],
  music: 'action',
  thumbnail: drawCard,
};

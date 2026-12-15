// Crown Grab: one crown, everyone after it. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'crown-grab',
  name: 'Crown Grab',
  pitch: 'Keep the crown the longest',
  category: 'battle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 4,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Hold the crown to score', 'Shove the holder to steal', 'Most crown time wins'],
  music: 'action',
  thumbnail: drawCard,
};

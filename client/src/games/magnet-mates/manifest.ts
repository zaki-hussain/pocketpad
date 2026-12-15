// Magnet Mates: everyone is a magnet; flip your pole to pull or push mates and
// crates across gaps. The manifest is on its own so the library can show the
// card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'magnet-mates',
  name: 'Magnet Mates',
  pitch: 'Pull, push, cross together',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 10,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Same poles push', 'Opposites pull', 'All reach the door'],
  music: 'bouncy',
  thumbnail: drawCard,
};

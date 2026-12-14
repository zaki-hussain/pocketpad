// Heavy & Light: big and small players working together through side-view
// puzzle rooms. The manifest is on its own so the library can show the card
// without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './card.ts';

export const manifest: GameManifest = {
  id: 'heavy-and-light',
  name: 'Heavy & Light',
  pitch: 'Big and small, both needed',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 10,
  parts: ['joystick', 'button'],
  howTo: ['Heavy: plates and cracks', 'Light: high jumps, small gaps', 'Whole crew to the door'],
  // A short game plays the first three rooms.
  options: [
    {
      type: 'choice',
      id: 'rooms',
      label: 'Rooms',
      choices: [
        { id: '3', label: '3' },
        { id: '6', label: '6' },
      ],
      default: '6',
    },
  ],
  music: 'chill',
  thumbnail: drawCard,
};

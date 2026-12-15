// Copycat: draw a prompt, then copy the copy, faster each time. The manifest is
// on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'copycat',
  name: 'Copycat',
  pitch: 'Copy the copy, faster',
  category: 'drawing',
  minPlayers: 3,
  maxPlayers: 12,
  minutes: 6,
  parts: ['draw', 'choice', 'status', 'timer'],
  howTo: ['Draw your prompt', 'Copy what you get', 'Vote the best chain'],
  music: 'chill',
  thumbnail: drawCard,
  options: [
    {
      type: 'choice',
      id: 'pace',
      label: 'Pace',
      choices: [
        { id: 'relaxed', label: 'Relaxed' },
        { id: 'normal', label: 'Normal' },
        { id: 'quick', label: 'Quick' },
      ],
      default: 'normal',
    },
  ],
};

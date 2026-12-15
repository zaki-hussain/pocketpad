// Sketch & Guess (PLAN 6.7): one player draws a secret word live on the TV while
// everyone else guesses on their phone. The manifest is on its own so the
// library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';
import { DRAW_SECONDS, passesFor } from './rules.ts';

export const manifest: GameManifest = {
  id: 'sketch-and-guess',
  name: 'Sketch & Guess',
  pitch: 'One draws, everyone guesses',
  category: 'drawing',
  minPlayers: 3,
  maxPlayers: 12,
  minutes: 10,
  parts: ['draw', 'text', 'choice'],
  howTo: ['Pick a word, draw it', 'Type your guesses', 'Quick guesses score more'],
  options: [
    { type: 'stepper', id: 'seconds', label: 'Seconds', min: DRAW_SECONDS.min, max: DRAW_SECONDS.max, step: DRAW_SECONDS.step, default: DRAW_SECONDS.default },
    { type: 'stepper', id: 'rounds', label: 'Rounds', min: 1, max: 3, default: passesFor },
  ],
  music: 'chill',
  thumbnail: drawCard,
};

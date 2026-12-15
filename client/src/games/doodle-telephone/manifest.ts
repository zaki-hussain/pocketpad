// Doodle Telephone (PLAN 6.7): write, draw, describe, draw... The manifest is on
// its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';
import { DRAW_SECONDS, DRAW_SECONDS_MAX, DRAW_SECONDS_MIN, DRAW_SECONDS_STEP, MAX_STEPS, MIN_STEPS } from './rules.ts';

/** Steps the host can choose with this many players: at most one per player. */
const mostSteps = (players: number): number => Math.max(MIN_STEPS, Math.min(players, MAX_STEPS));

export const manifest: GameManifest = {
  id: 'doodle-telephone',
  name: 'Doodle Telephone',
  pitch: 'Draw it, describe it, repeat',
  category: 'drawing',
  minPlayers: 4,
  maxPlayers: 12,
  minutes: 10,
  parts: ['draw', 'text', 'choice'],
  howTo: ['Write a prompt', 'Draw it, describe it', 'Like the best bits'],
  options: [
    { type: 'stepper', id: 'steps', label: 'Steps', min: MIN_STEPS, max: mostSteps, default: mostSteps },
    { type: 'stepper', id: 'draw', label: 'Draw time', min: DRAW_SECONDS_MIN, max: DRAW_SECONDS_MAX, step: DRAW_SECONDS_STEP, default: DRAW_SECONDS },
  ],
  music: 'chill',
  thumbnail: drawCard,
};

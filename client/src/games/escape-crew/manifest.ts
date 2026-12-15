// Escape Crew: a timed escape room, every phone a different clue. The manifest
// is on its own so the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';
import { fewestCrews, mostCrews } from './crews.ts';

export const manifest: GameManifest = {
  id: 'escape-crew',
  name: 'Escape Crew',
  pitch: 'Share clues, beat the clock',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 15,
  parts: ['card', 'choice', 'button', 'timer'],
  howTo: ['Read your clue out', 'Keyholder taps the code', 'Escape before time'],
  music: 'chill',
  thumbnail: drawCard,
  options: [
    { type: 'stepper', id: 'rooms', label: 'Rooms', min: 1, max: 6, default: 3 },
    { type: 'stepper', id: 'crews', label: 'Crews', min: fewestCrews, max: mostCrews, default: fewestCrews },
  ],
};

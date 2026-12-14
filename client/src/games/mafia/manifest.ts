// Mafia: the TV narrates, phones hold the secrets. The manifest is on its own so
// the library can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';
import { defaultMafia, maxMafia } from './rules.ts';

export const manifest: GameManifest = {
  id: 'mafia',
  name: 'Mafia',
  pitch: 'Find them before nightfall',
  category: 'party',
  minPlayers: 5,
  maxPlayers: 12,
  minutes: 20,
  parts: ['card', 'choice', 'timer'],
  howTo: ['The TV tells the story', 'Keep your role secret', 'Vote out the Mafia'],
  options: [
    { type: 'stepper', id: 'mafia', label: 'Mafia', min: 1, max: maxMafia, default: defaultMafia },
    { type: 'toggle', id: 'doctor', label: 'Doctor', default: true },
    { type: 'toggle', id: 'detective', label: 'Detective', default: true },
  ],
  music: 'chill',
  thumbnail: drawCard,
};

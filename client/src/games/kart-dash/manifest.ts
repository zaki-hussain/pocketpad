// Kart Dash: top-down kart racing. The manifest is on its own so the library
// can show the card without loading the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';
import { TRACKS, TRACK_IDS } from './tracks.ts';

export const manifest: GameManifest = {
  id: 'kart-dash',
  name: 'Kart Dash',
  pitch: 'Tilt to steer, three laps',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 8,
  minutes: 3,
  parts: ['tilt', 'button', 'status'],
  howTo: ['Tilt to steer', 'Hold Go, grab boosts', 'First home wins'],
  options: [
    { type: 'choice', id: 'track', label: 'Track', choices: TRACK_IDS.map((id) => ({ id, label: TRACKS[id].name })), default: 'ring' },
    { type: 'stepper', id: 'laps', label: 'Laps', min: 1, max: 5, default: 3 },
  ],
  music: 'action',
  thumbnail: drawCard,
};

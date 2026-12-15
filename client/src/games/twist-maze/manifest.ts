// Twist Maze: a top-down maze whose plates turn, each in one player's colour.
// The manifest is on its own so the library can show the card without loading
// the game.

import type { GameManifest } from '../../sdk/types.ts';
import { drawCard } from './art.ts';

export const manifest: GameManifest = {
  id: 'twist-maze',
  name: 'Twist Maze',
  pitch: 'Turn the maze, get out',
  category: 'puzzle',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 8,
  parts: ['joystick', 'button', 'status'],
  howTo: ['Stand on your switch', 'Turn your colour', 'All out together'],
  options: [{ type: 'stepper', id: 'levels', label: 'Levels', min: 3, max: 6, default: 6 }],
  music: 'bouncy',
  thumbnail: drawCard,
};

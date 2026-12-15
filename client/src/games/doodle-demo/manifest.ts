// Doodle Demo: the doodle kit end to end, for the dev wall only (registered
// behind `import.meta.env.DEV`, like Playground). Not a library game.

import type { GameManifest } from '../../sdk/types.ts';

export const manifest: GameManifest = {
  id: 'doodle-demo',
  name: 'Doodle Demo',
  pitch: 'The doodle kit, end to end',
  category: 'drawing',
  minPlayers: 2,
  maxPlayers: 12,
  minutes: 3,
  parts: ['draw', 'text', 'choice', 'timer'],
  howTo: ['Draw the prompt', 'Copy, then describe', 'Vote the best'],
  options: [{ type: 'stepper', id: 'seconds', label: 'Seconds', min: 10, max: 60, step: 5, default: 25 }],
  music: 'chill',
};

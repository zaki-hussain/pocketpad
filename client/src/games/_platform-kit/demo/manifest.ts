// Kit Demo: the platform kit's own test game, for looking at the kit on the
// dev wall. Never in the library: register it only as a local, uncommitted
// line in games/index.ts while looking.

import type { GameManifest } from '../../../sdk/types.ts';

export const manifest: GameManifest = {
  id: 'kit-demo',
  name: 'Kit Demo',
  pitch: 'Run, jump, reach the exit',
  category: 'arcade',
  minPlayers: 1,
  maxPlayers: 12,
  minutes: 3,
  parts: ['joystick', 'button'],
  howTo: ['Run and jump', 'Grab gems', 'Reach the exit'],
  options: [
    {
      type: 'choice',
      id: 'view',
      label: 'View',
      choices: [
        { id: 'all', label: 'All' },
        { id: 'shared', label: 'Shared' },
        { id: 'teams', label: 'Teams' },
        { id: 'run', label: 'Run' },
      ],
      default: 'all',
    },
  ],
  music: 'action',
};

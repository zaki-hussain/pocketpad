// The library: every game Pocketpad ships, in the order the cards are shown.
//
// A game adds one entry here: its manifest (small, loaded with the lobby) and a
// lazy import of its host code, which is only fetched when the game is picked.

import { createRegistry } from '../sdk/game.ts';
import { manifest as playground } from './playground/manifest.ts';

export const games = createRegistry([{ manifest: playground, load: () => import('./playground/host.ts') }]);

// The library: every game Pocketpad ships, in the order the cards are shown.
//
// A game adds one entry here: its manifest (small, loaded with the lobby) and a
// lazy import of its host code, which is only fetched when the game is picked.

import { createRegistry } from '../sdk/game.ts';
import { manifest as flutterRush } from './flutter-rush/manifest.ts';
import { manifest as playground } from './playground/manifest.ts';
import { manifest as tankTussle } from './tank-tussle/manifest.ts';
import { manifest as timer } from './timer/manifest.ts';

export const games = createRegistry([
  { manifest: timer, load: () => import('./timer/host.ts') },
  { manifest: flutterRush, load: () => import('./flutter-rush/host.ts') },
  { manifest: tankTussle, load: () => import('./tank-tussle/host.ts') },
  { manifest: playground, load: () => import('./playground/host.ts') },
]);

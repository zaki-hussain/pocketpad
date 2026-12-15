// The library: every game Pocketpad ships, in the order the cards are shown.
//
// A game adds one entry here: its manifest (small, loaded with the lobby) and a
// lazy import of its host code, which is only fetched when the game is picked.

import { createRegistry } from '../sdk/game.ts';
import { manifest as doodleDemo } from './doodle-demo/manifest.ts';
import { manifest as boomToss } from './boom-toss/manifest.ts';
import { manifest as flutterRush } from './flutter-rush/manifest.ts';
import { manifest as playground } from './playground/manifest.ts';
import { manifest as tankTussle } from './tank-tussle/manifest.ts';
import { manifest as timer } from './timer/manifest.ts';
import { manifest as sketchAndGuess } from './sketch-and-guess/manifest.ts';

export const games = createRegistry([
  { manifest: timer, load: () => import('./timer/host.ts') },
  { manifest: flutterRush, load: () => import('./flutter-rush/host.ts') },
  { manifest: tankTussle, load: () => import('./tank-tussle/host.ts') },
  { manifest: boomToss, load: () => import('./boom-toss/host.ts') },
  // The SDK's worked example (docs/game-builder-guide.md): kept for development,
  // left out of the library in a real build.
  ...(import.meta.env?.DEV ? [{ manifest: playground, load: () => import('./playground/host.ts') }] : []),
  { manifest: sketchAndGuess, load: () => import('./sketch-and-guess/host.ts') },
  // The doodle kit's demo (client/src/games/_doodle-kit/): development only.
  ...(import.meta.env?.DEV ? [{ manifest: doodleDemo, load: () => import('./doodle-demo/host.ts') }] : []),
]);

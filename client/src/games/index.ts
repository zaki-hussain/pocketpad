// The library: every game Pocketpad ships, in the order the cards are shown.
//
// A game adds one entry here: its manifest (small, loaded with the lobby) and a
// lazy import of its host code, which is only fetched when the game is picked.

import { createRegistry } from '../sdk/game.ts';
import { manifest as colourGates } from './colour-gates/manifest.ts';
import { manifest as escapeCrew } from './escape-crew/manifest.ts';
import { manifest as crumbleFloor } from './crumble-floor/manifest.ts';
import { manifest as doodleDemo } from './doodle-demo/manifest.ts';
import { manifest as flipRun } from './flip-run/manifest.ts';
import { manifest as bumperBoats } from './bumper-boats/manifest.ts';
import { manifest as boomToss } from './boom-toss/manifest.ts';
import { manifest as flutterRush } from './flutter-rush/manifest.ts';
import { manifest as paintBrawl } from './paint-brawl/manifest.ts';
import { manifest as mafia } from './mafia/manifest.ts';
import { manifest as kartDash } from './kart-dash/manifest.ts';
import { manifest as kickabout } from './kickabout/manifest.ts';
import { manifest as plankPanic } from './plank-panic/manifest.ts';
import { manifest as paintGrab } from './paint-grab/manifest.ts';
import { manifest as heavyAndLight } from './heavy-and-light/manifest.ts';
import { manifest as magnetMates } from './magnet-mates/manifest.ts';
import { manifest as playground } from './playground/manifest.ts';
import { manifest as snowballFort } from './snowball-fort/manifest.ts';
import { manifest as rooftopRush } from './rooftop-rush/manifest.ts';
import { manifest as tankTussle } from './tank-tussle/manifest.ts';
import { manifest as pillowBrawl } from './pillow-brawl/manifest.ts';
import { manifest as timer } from './timer/manifest.ts';
import { manifest as doodleTelephone } from './doodle-telephone/manifest.ts';
import { manifest as sketchAndGuess } from './sketch-and-guess/manifest.ts';
import { manifest as tugOfWar } from './tug-of-war/manifest.ts';
import { manifest as copycat } from './copycat/manifest.ts';
import { manifest as dodgeball } from './dodgeball/manifest.ts';
import { manifest as lightAndShadow } from './light-and-shadow/manifest.ts';
import { manifest as blockBuilders } from './block-builders/manifest.ts';
import { manifest as wallHop } from './wall-hop/manifest.ts';
import { manifest as crackUp } from './crack-up/manifest.ts';
import { manifest as crownGrab } from './crown-grab/manifest.ts';
import { manifest as waterFight } from './water-fight/manifest.ts';
import { manifest as bubbleDive } from './bubble-dive/manifest.ts';
import { manifest as cannonIslands } from './cannon-islands/manifest.ts';
import { manifest as gravityGrab } from './gravity-grab/manifest.ts';
import { manifest as bounceBall } from './bounce-ball/manifest.ts';
import { manifest as spinTops } from './spin-tops/manifest.ts';
import { manifest as laneDash } from './lane-dash/manifest.ts';
import { manifest as twistMaze } from './twist-maze/manifest.ts';
import { manifest as ropePals } from './rope-pals/manifest.ts';
import { manifest as swingRush } from './swing-rush/manifest.ts';
import { manifest as balloonDrift } from './balloon-drift/manifest.ts';

export const games = createRegistry([
  { manifest: timer, load: () => import('./timer/host.ts') },
  { manifest: flutterRush, load: () => import('./flutter-rush/host.ts') },
  { manifest: tankTussle, load: () => import('./tank-tussle/host.ts') },
  { manifest: tugOfWar, load: () => import('./tug-of-war/host.ts') },
  { manifest: paintBrawl, load: () => import('./paint-brawl/host.ts') },
  { manifest: mafia, load: () => import('./mafia/host.ts') },
  { manifest: kartDash, load: () => import('./kart-dash/host.ts') },
  { manifest: kickabout, load: () => import('./kickabout/host.ts') },
  { manifest: plankPanic, load: () => import('./plank-panic/host.ts') },
  { manifest: paintGrab, load: () => import('./paint-grab/host.ts') },
  { manifest: dodgeball, load: () => import('./dodgeball/host.ts') },
  { manifest: heavyAndLight, load: () => import('./heavy-and-light/host.ts') },
  { manifest: boomToss, load: () => import('./boom-toss/host.ts') },
  // The SDK's worked example (docs/game-builder-guide.md): kept for development,
  // left out of the library in a real build.
  ...(import.meta.env?.DEV ? [{ manifest: playground, load: () => import('./playground/host.ts') }] : []),
  { manifest: escapeCrew, load: () => import('./escape-crew/host.ts') },
  { manifest: doodleTelephone, load: () => import('./doodle-telephone/host.ts') },
  { manifest: colourGates, load: () => import('./colour-gates/host.ts') },
  { manifest: sketchAndGuess, load: () => import('./sketch-and-guess/host.ts') },
  { manifest: crumbleFloor, load: () => import('./crumble-floor/host.ts') },
  { manifest: copycat, load: () => import('./copycat/host.ts') },
  // The doodle kit's demo (client/src/games/_doodle-kit/): development only.
  ...(import.meta.env?.DEV ? [{ manifest: doodleDemo, load: () => import('./doodle-demo/host.ts') }] : []),
  { manifest: lightAndShadow, load: () => import('./light-and-shadow/host.ts') },
  { manifest: blockBuilders, load: () => import('./block-builders/host.ts') },
  { manifest: wallHop, load: () => import('./wall-hop/host.ts') },
  { manifest: crackUp, load: () => import('./crack-up/host.ts') },
  { manifest: crownGrab, load: () => import('./crown-grab/host.ts') },
  { manifest: bumperBoats, load: () => import('./bumper-boats/host.ts') },
  { manifest: pillowBrawl, load: () => import('./pillow-brawl/host.ts') },
  { manifest: waterFight, load: () => import('./water-fight/host.ts') },
  { manifest: bubbleDive, load: () => import('./bubble-dive/host.ts') },
  { manifest: cannonIslands, load: () => import('./cannon-islands/host.ts') },
  { manifest: gravityGrab, load: () => import('./gravity-grab/host.ts') },
  { manifest: bounceBall, load: () => import('./bounce-ball/host.ts') },
  { manifest: spinTops, load: () => import('./spin-tops/host.ts') },
  { manifest: snowballFort, load: () => import('./snowball-fort/host.ts') },
  { manifest: laneDash, load: () => import('./lane-dash/host.ts') },
  { manifest: twistMaze, load: () => import('./twist-maze/host.ts') },
  { manifest: rooftopRush, load: () => import('./rooftop-rush/host.ts') },
  { manifest: ropePals, load: () => import('./rope-pals/host.ts') },
  { manifest: swingRush, load: () => import('./swing-rush/host.ts') },
  { manifest: balloonDrift, load: () => import('./balloon-drift/host.ts') },
  { manifest: flipRun, load: () => import('./flip-run/host.ts') },
  { manifest: magnetMates, load: () => import('./magnet-mates/host.ts') },
]);

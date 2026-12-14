// The seam between the lobby and the game runner (PLAN 3.3). The lobby shell in
// index.ts uses the three exports below and nothing else; the runner step fills
// them in. There is no runner logic here yet: the library is empty, picking a
// game only names it, and a refresh mid-game goes back to the lobby.
//
// The runner is written against the SDK's `GameSession` (sdk/session.ts) and
// owns everything from the pick to the leaderboard: room phases, Ready, the
// countdown, pause, results, `client.addScores(deltas)`, and the `GameServices`
// a session needs (`theme`, `drawAvatar`, `audio`, `hud`).
//
// What it is given is a `HostShell` (see index.ts):
//   shell.client       the room: phase, scores, relay to phones, roster events
//   shell.audio        sounds, music, narration
//   shell.registry     the library the lobby is showing; `registry.load(id)` fetches a game
//   shell.stage        the host stage: `stage.gameMount` is where `createStage()` from the
//                      SDK goes (full window, under the host stage, same fit);
//                      `stage.el` is the parent for modals, toasts and confetti
//   shell.screen       an empty 1920 x 1080 layer above the game for the runner's own
//                      screens (how to play, countdown, pause, results, leaderboard);
//                      only its children take clicks, so the game's overlay stays usable
//   shell.opened       how this page got its room (`resumed`, `resumeFailed`)
//   shell.room()       the latest room snapshot
//   shell.leaveLobby()   hide the lobby, show `screen`
//   shell.backToLobby()  empty `screen` and `stage.gameMount`, show the lobby, set the
//                        lobby phase, start the lobby music

import type { GameRef } from '../../../shared/protocol.ts';
import { createRegistry } from '../sdk/game.ts';
import type { GameManifest, GameRegistry } from '../sdk/types.ts';
import type { HostShell } from './index.ts';

/** The library, in the order the cards are shown. To become the registry exported by games/index.ts. */
export const registry: GameRegistry = createRegistry([]);

/**
 * A card that fits the room was picked. The runner hides the lobby
 * (`shell.leaveLobby()`), runs the game, and finishes with `shell.backToLobby()`.
 */
export function startGame(manifest: GameManifest, shell: HostShell): void {
  shell.toast(manifest.name, { icon: 'clock', ms: 1600 });
}

/**
 * The page was refreshed while the room was in a game (PLAN 3.5). Return true
 * after taking over (restoring from the checkpoint); false sends the room back
 * to the lobby. `shell.opened.resumeFailed` never reaches here: a new room
 * starts in the lobby.
 */
export function resumeGame(_game: GameRef, _shell: HostShell): boolean {
  return false;
}

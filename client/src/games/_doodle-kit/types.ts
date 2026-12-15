// Types the doodle kit shares between its pieces and with the drawing games
// (PLAN 6.7): the slice of the game context the kit works with, and chains.
//
// Used by: all three games (KitContext); Copycat and Doodle Telephone (chains).
//
// A chain is one strand of a passing game: the work handed from player to
// player, oldest first. Copycat's chain is a prompt and then drawings; Doodle
// Telephone's alternates text and drawings. Chains are plain JSON, so a game
// can put them straight into its checkpoint.
//
//   const chain: Chain = {
//     id: 'p1',
//     owner: 'p1',
//     entries: [
//       { kind: 'text', author: null, text: 'a rocket' },   // dealt by the game
//       { kind: 'drawing', author: 'p1', drawing },         // the owner's drawing
//       { kind: 'drawing', author: 'p3', drawing: copy },   // p3's copy of it
//     ],
//   };

import type { Drawing } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { GameContext } from '../../sdk/types.ts';

/**
 * What the kit's TV pieces need from the game: pass the game's own `ctx`. The
 * checkpoint and the end stay with the game, so the kit never saves or ends
 * anything itself.
 */
export type KitContext = Pick<
  GameContext,
  'players' | 'player' | 'theme' | 'stage' | 'controller' | 'input' | 'time' | 'audio' | 'hud' | 'random' | 'drawAvatar' | 'on'
>;

/** Words in a chain: a prompt, a description. `author` null: dealt by the game, not written by a player. */
export interface TextEntry {
  kind: 'text';
  author: PlayerId | null;
  text: string;
}

/** A picture in a chain. `author` null: none of the players drew it. */
export interface DrawingEntry {
  kind: 'drawing';
  author: PlayerId | null;
  drawing: Drawing;
}

export type ChainEntry = TextEntry | DrawingEntry;

export interface Chain {
  /** Unique within the game. Also the option id when players vote for a chain. */
  id: string;
  /** Who started it, if anyone: their chain is the one they never see again. */
  owner: PlayerId | null;
  /** Oldest first. */
  entries: ChainEntry[];
}

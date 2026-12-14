// The "who has finished" panel: what the TV shows during a private phase,
// when everyone is drawing or writing on their phone. A title of a word or two,
// a big clock, and every player's avatar; a tick lands on an avatar when that
// player is done. Never the drawings or the words themselves (PLAN 6.7).
//
// Used by: Copycat and Doodle Telephone in every drawing and writing phase
// (through `PrivatePhase`, which keeps it up to date), and Sketch & Guess for
// its feed of who has guessed (the `row` layout, ticks for correct guesses).
//
// It draws on the canvas with the theme, `ctx.drawAvatar` and the shared name
// tags. Players who are disconnected are drawn asleep; finished ones happy,
// with a tick that pops in. The clock runs on the game clock, so it stops while
// paused. It does not touch the HUD: do not also show `ctx.hud.timer` with it.
//
//   const panel = new DonePanel(ctx, { title: 'Draw!' });
//   panel.timer({ endsAt: ctx.time.now() + 60_000, totalMs: 60_000 });
//   ctx.input.on(PAD_ID, 'drawing', (player) => panel.finish(player.id));
//   render(g) { panel.render(g); }
//
//   // Sketch & Guess: a strip of guessers along the bottom of the board.
//   panel.render(g, { x: 96, y: 900, w: 1728, h: 120 }, 'row');

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import type { KitContext } from './types.ts';

/** Where the score strip ends: the default area starts below it. */
export const BELOW_HUD = 170;

/**
 * `full`: title, clock and a grid of avatars with names, filling the area.
 * `row`: just the avatars with their ticks, in one line, no title or clock.
 */
export type PanelLayout = 'full' | 'row';

export interface DonePanelOptions {
  /** A word or two over the avatars, e.g. "Draw!". */
  title?: string;
  /** Who takes part. Default: everyone in `ctx.players` when it is created. */
  players?: readonly Player[];
}

export class DonePanel {
  private readonly ctx: KitContext;

  constructor(ctx: KitContext, options: DonePanelOptions = {}) {
    this.ctx = ctx;
    throw new Error('doodle-kit: not built yet');
  }

  /** Who takes part, in the order to show them. Ticks of players still listed are kept. */
  setPlayers(players: readonly Player[]): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** The words over the avatars; null for none. */
  setTitle(title: string | null): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Shows the big clock running out at `endsAt` (game clock); null hides it. */
  timer(spec: { endsAt: number; totalMs: number } | null): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Ticks a player (or takes the tick away with `false`). */
  finish(playerId: PlayerId, finished = true): void {
    throw new Error('doodle-kit: not built yet');
  }

  isFinished(playerId: PlayerId): boolean {
    throw new Error('doodle-kit: not built yet');
  }

  /** Everyone listed is ticked (true for nobody listed). */
  allFinished(): boolean {
    throw new Error('doodle-kit: not built yet');
  }

  /** Takes a player off the panel (they left). */
  remove(playerId: PlayerId): void {
    throw new Error('doodle-kit: not built yet');
  }

  /**
   * Draws the panel inside `area`: by default the safe area below the score
   * strip (from y = BELOW_HUD). Call it from the game's `render`.
   */
  render(g: CanvasRenderingContext2D, area?: Rect, layout: PanelLayout = 'full'): void {
    throw new Error('doodle-kit: not built yet');
  }
}

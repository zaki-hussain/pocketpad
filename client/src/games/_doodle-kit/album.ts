// The album: the end-of-game show of every chain on the TV, entry by entry,
// each with its author's avatar and name. It runs on the game clock (pause
// stops it), plays the shared sounds, and calls the game back as it goes, so
// the game can put voting or liking on the phones at the right moments.
//
// Used by: Copycat (`flipbook`) and Doodle Telephone (`reveal`).
//
// Two styles:
//   flipbook  one page at a time in the same place, quickly, like a flipbook,
//             from the first entry to the wreck, with the pages so far in a
//             strip underneath. When the chain is done, the whole chain is
//             laid out side by side, first to last, for the hold.
//   reveal    entries appear one after another and stay, in a grid that fills
//             the area; each drawing redraws itself stroke by stroke as it
//             appears. Likes (`mark`) show on each entry as hearts with a count.
//
// The timeline of one chain (see `chainTimeline`): entry k appears at the sum
// of the times of the entries before it; once the last one has had its time the
// chain is shown in full (`onChainShown`) and holds for `holdMs`, or until
// `next()` when `holdMs` is null; then the next chain starts. After the last
// chain's hold, `onDone`. `overview()` instead shows every chain at once,
// small, with its marks: the board to vote from.
//
// Authors are looked up with `options.player` (default `ctx.player`). A game
// that wants players who left to keep their name and face passes its own
// lookup that still knows them; an author nobody knows, or `null` (dealt by the
// game), is shown without an avatar.
//
//   // Doodle Telephone: reveal chain by chain, likes after each chain.
//   const album = new Album(ctx, chains, {
//     style: 'reveal',
//     holdMs: null,                                   // wait for the likes
//     onChainShown: (i) => {
//       for (const p of ctx.players) ctx.controller.set(p, likeScreen({ options: entryOptions(chains[i]!, p.id), timer }));
//       ctx.time.after(12_000, () => album.next());
//     },
//     onDone: finish,
//   });
//   ctx.input.on(PICK_ID, 'pick', (player, e) => { ...; album.mark(i, Number(id), likers); });
//   album.play();
//
//   // Copycat: flipbooks, then the vote board.
//   const album = new Album(ctx, chains, { style: 'flipbook', onDone: () => { album.overview(); startVote(); } });
//
//   render(g) { album.render(g); }
//   destroy() { album.destroy(); }

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import type { Chain, ChainEntry, KitContext } from './types.ts';

export type AlbumStyle = 'flipbook' | 'reveal';

/** Default timings, ms. */
export const FLIP_MS = 1100;
export const FLIP_TEXT_MS = 1800;
export const REVEAL_TEXT_MS = 2400;
export const REVEAL_DRAWING_MS = 4200;
export const HOLD_MS = 3500;

export interface AlbumOptions {
  style: AlbumStyle;
  /**
   * How long each entry has before the next appears, ms: one number for all,
   * or per entry. Defaults: flipbook FLIP_MS (FLIP_TEXT_MS for text), reveal
   * REVEAL_DRAWING_MS for drawings and REVEAL_TEXT_MS for text.
   */
  entryMs?: number | ((entry: ChainEntry, index: number, chain: Chain) => number);
  /** Drawings redraw stroke by stroke as they appear, over most of their time. Default: true for reveal, false for flipbook. */
  replay?: boolean;
  /** How long a finished chain stays before the next, ms; null waits for `next()`. Default HOLD_MS. */
  holdMs?: number | null;
  /** The chain's title (`chainTitle`) over it. Default true. */
  titles?: boolean;
  /** Who an author is. Default `ctx.player`. */
  player?(id: PlayerId): Player | undefined;
  /** Play `reveal` / `whoosh` as entries appear. Default true. */
  sounds?: boolean;
  /** A chain starts (index into `chains`). */
  onChainStart?(chain: number): void;
  /** An entry appears. */
  onEntry?(chain: number, entry: number): void;
  /** Every entry of the chain is showing: the hold starts. */
  onChainShown?(chain: number): void;
  /** The last chain's hold is over. */
  onDone?(): void;
}

/**
 * idle      before `play` or `overview`
 * playing   entries of `chain` are appearing
 * holding   `chain` is complete and holding
 * overview  every chain at once
 * done      after the last chain
 */
export type AlbumPhase = 'idle' | 'playing' | 'holding' | 'overview' | 'done';

export interface AlbumState {
  phase: AlbumPhase;
  /** The chain on screen while playing or holding; -1 otherwise. */
  chain: number;
  /** How many of its entries are showing. */
  shown: number;
}

/** When each entry of a chain appears, ms from the chain's start, and when its last entry's time is up. */
export interface ChainTimeline {
  at: number[];
  endsAt: number;
}

/** The schedule of one chain under these options (pure: what `Album` follows). */
export function chainTimeline(chain: Chain, options: Pick<AlbumOptions, 'style' | 'entryMs'>): ChainTimeline {
  throw new Error('doodle-kit: not built yet');
}

export interface EntryStyle {
  /** Drawing replay progress, 0..1. Default 1. */
  progress?: number;
  /** The author, drawn with their avatar and name tag; null or undefined for none. */
  author?: Player | null;
  /** Likes to show on it: who gave them. */
  marks?: readonly PlayerId[];
  tilt?: number;
  scale?: number;
  alpha?: number;
  seed?: number;
}

/**
 * Draws one entry as the album does, inside `area`: a drawing as a sheet
 * (drawSheet) or words as a card (drawTextCard), its author's avatar and name
 * tag at the bottom corner, and a heart with a count when it has marks.
 * Returns the sheet or card's rectangle. For layouts of your own.
 */
export function drawEntry(ctx: KitContext, g: CanvasRenderingContext2D, entry: ChainEntry, area: Rect, style: EntryStyle = {}): Rect {
  throw new Error('doodle-kit: not built yet');
}

export class Album {
  readonly chains: readonly Chain[];
  private readonly ctx: KitContext;
  private readonly options: AlbumOptions;

  /** `chains` are shown in this order. Nothing happens until `play` or `overview`. */
  constructor(ctx: KitContext, chains: readonly Chain[], options: AlbumOptions) {
    this.ctx = ctx;
    this.chains = chains;
    this.options = options;
    throw new Error('doodle-kit: not built yet');
  }

  /** Plays from chain `from` (default 0): also how to carry on after a host refresh. */
  play(from = 0): void {
    throw new Error('doodle-kit: not built yet');
  }

  /**
   * Moves on now: while entries are still appearing, shows the rest of the
   * chain at once and starts the hold; while holding, starts the next chain
   * (or finishes). Does nothing in other phases.
   */
  next(): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Stops playing and shows every chain at once, small, with its chain marks: the board to vote from. */
  overview(): void {
    throw new Error('doodle-kit: not built yet');
  }

  state(): AlbumState {
    throw new Error('doodle-kit: not built yet');
  }

  /**
   * Shows likes or votes: on entry `entry` of chain `chain`, or on the whole
   * chain when `entry` is null (votes, shown in the overview and the hold).
   * `by` replaces what was there; an empty list clears it.
   */
  mark(chain: number, entry: number | null, by: readonly PlayerId[]): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** The likes or votes last given to `mark` there. */
  marks(chain: number, entry: number | null): readonly PlayerId[] {
    throw new Error('doodle-kit: not built yet');
  }

  /** Draws the album inside `area`: by default the safe area below the score strip. */
  render(g: CanvasRenderingContext2D, area?: Rect): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Cancels its timers. Call it from the game's `destroy`. */
  destroy(): void {
    throw new Error('doodle-kit: not built yet');
  }
}

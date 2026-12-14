// A private phase: everyone answers on their own phone at once (draws, copies,
// writes, describes, votes) against one clock, while the TV shows only who has
// finished. This runs one such phase from start to end, the same way in every
// game: it hands out the screens with the timer, collects one answer from each
// player, ticks them on the "who has finished" panel, ends early once
// everyone is in, and when the time is up takes a fallback for whoever is
// missing (for drawings: the picture so far, from the live strokes).
//
// Used by: Copycat (the first drawing, every copy, the vote) and Doodle
// Telephone (the first prompt, every drawing and description); Sketch & Guess
// can use it for the artist's word pick.
//
// Rules it keeps:
//   - one answer per player: the first one counts and the phone moves to the
//     waiting screen (`doneScreen` unless you give `waiting`);
//   - everything runs on the game clock: pausing stops the phase and the
//     phones' timer bars together;
//   - a player who leaves is dropped at once (no answer from them); a player who
//     is disconnected is drawn asleep and gets the fallback if not back in time;
//   - a short grace (GRACE_MS) after the clock runs out lets a last-moment
//     answer land before the fallbacks are taken;
//   - `onEnd` runs once, from the game clock, with every answer by player id.
//     Set the next screens there: the phase leaves the phones as they are.
// Sounds (unless `sounds: false`): `ready` in the player's own note for each
// answer, `tick` for each of the last five seconds, `timer-end` when time runs out.
//
// The phase does not checkpoint (the game does). For a host refresh in the
// middle of a phase, save `phase.snapshot()` from `onAnswer` and pass it back as
// `resume`: answers already in are kept and the clock goes on from where it was.
//
//   const phase = drawingPhase(ctx, {
//     title: 'Copy!',
//     durationMs: 25_000,
//     screen: (player, timer) => copyScreen({ drawing: previousOf(player), timer }),
//     onAnswer: () => ctx.checkpoint({ ...saved, phase: phase.snapshot() }),
//     onEnd: (drawings) => { for (const [id, d] of drawings) chainOf(id).entries.push({ kind: 'drawing', author: id, drawing: compactDrawing(d) }); nextStep(); },
//   });
//   phase.start();
//   render(g) { phase.render(g); }
//   destroy() { phase.destroy(); }

import type { ControllerScreen, Drawing, PartEvent, PartId, TimerBarPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import type { LiveDrawings } from './live.ts';
import { DonePanel } from './panel.ts';
import type { KitContext } from './types.ts';

/** How long after the clock runs out answers are still taken, ms. */
export const GRACE_MS = 600;

/** A phase part-way through, as plain JSON for a checkpoint. */
export interface PhaseSnapshot<T> {
  /** Game-clock time the phase still had, ms. */
  leftMs: number;
  /** Answers already in, by player id. */
  answers: Record<PlayerId, T>;
}

export interface PrivatePhaseOptions<T> {
  /** Who answers. Default: everyone in `ctx.players` at `start`. */
  players?: readonly Player[];
  /** How long the phase lasts, ms of game time. */
  durationMs: number;
  /** A word or two on the TV over the avatars, e.g. "Draw!". */
  title?: string;
  /** The id of the part that answers, on the screens `screen` builds. */
  partId: PartId;
  /** The form a player answers. Put `timer` on it (it is the phase's own clock). */
  screen(player: Player, timer: TimerBarPart): ControllerScreen;
  /**
   * Reads an answer from one event of that part; undefined when the event is
   * not an answer (a live stroke, a pick that is not final). The first answer counts.
   */
  answer(player: Player, event: PartEvent): T | undefined;
  /** What a player who has not answered by the end gives; undefined: nothing (left out of the answers). */
  fallback?(player: Player): T | undefined;
  /** The screen after answering. Default `doneScreen({ timer })`. */
  waiting?(player: Player, timer: TimerBarPart): ControllerScreen;
  /** End as soon as everyone still in has answered. Default true. */
  endEarly?: boolean;
  /** Play the phase's sounds (see the header). Default true. */
  sounds?: boolean;
  /** Carry on a phase saved with `snapshot()`, after a host refresh. */
  resume?: PhaseSnapshot<T>;
  /** Each answer as it comes in, e.g. to checkpoint `snapshot()`. */
  onAnswer?(player: Player, answer: T): void;
  /** Once, at the end: every answer, fallbacks included, by player id. */
  onEnd(answers: Map<PlayerId, T>): void;
}

export class PrivatePhase<T> {
  /** The TV's "who has finished" panel for this phase. `render` draws it. */
  readonly panel: DonePanel;
  private readonly ctx: KitContext;
  private readonly options: PrivatePhaseOptions<T>;

  constructor(ctx: KitContext, options: PrivatePhaseOptions<T>) {
    this.ctx = ctx;
    this.options = options;
    this.panel = new DonePanel(ctx, { title: options.title });
    throw new Error('doodle-kit: not built yet');
  }

  /** Hands out the screens and starts the clock. Call it once, after GO. */
  start(): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Started and not yet ended. */
  get running(): boolean {
    throw new Error('doodle-kit: not built yet');
  }

  /** Who is answering (players who left are gone from it). */
  players(): Player[] {
    throw new Error('doodle-kit: not built yet');
  }

  /** Whether this player's answer is in. */
  has(playerId: PlayerId): boolean {
    throw new Error('doodle-kit: not built yet');
  }

  /** The answers in so far (a copy). */
  answers(): Map<PlayerId, T> {
    throw new Error('doodle-kit: not built yet');
  }

  /** Game-clock time left, ms (0 once over). */
  leftMs(): number {
    throw new Error('doodle-kit: not built yet');
  }

  /** The phase as it stands, for a checkpoint: pass it back as `resume`. */
  snapshot(): PhaseSnapshot<T> {
    throw new Error('doodle-kit: not built yet');
  }

  /** Ends now: fallbacks for whoever has not answered, then `onEnd`. Does nothing once ended. */
  finish(): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Draws the panel (title, clock, who has finished) in `area`, as `DonePanel.render`. */
  render(g: CanvasRenderingContext2D, area?: Rect): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Stops listening and cancels the clock, without calling `onEnd`. Call it from the game's `destroy`. */
  destroy(): void {
    throw new Error('doodle-kit: not built yet');
  }
}

// ---------------------------------------------------------------------------
// Ready-made phases
// ---------------------------------------------------------------------------

export interface DrawingPhaseOptions extends Omit<PrivatePhaseOptions<Drawing>, 'partId' | 'answer' | 'fallback'> {
  /** The draw pad's id. Default PAD_ID. */
  partId?: PartId;
  /**
   * Builds the pictures from the live strokes, for the fallback. Default: a
   * new `LiveDrawings` with `aspect` and `bg`. Pass your own to show them too.
   */
  live?: LiveDrawings;
  /** The pad's aspect and paper, as on the screens. Defaults as in `LiveOptions`. */
  aspect?: number;
  bg?: string;
  /**
   * When a player who has not finished comes back after a disconnect, put the
   * picture so far back on their pad (its `value`), so a refreshed phone
   * carries on where it was. Default true.
   */
  restore?: boolean;
}

/**
 * A phase where everyone draws. The answer is the drawing sent with Done,
 * sanitised. The fallback is the picture so far from the live strokes, so
 * every player still in at the end gives a drawing: a blank one if they drew
 * nothing (check with `isBlankDrawing` if that matters).
 */
export function drawingPhase(ctx: KitContext, options: DrawingPhaseOptions): PrivatePhase<Drawing> {
  throw new Error('doodle-kit: not built yet');
}

export interface TextPhaseOptions extends Omit<PrivatePhaseOptions<string>, 'partId' | 'answer'> {
  /** The text input's id. Default TEXT_ID. */
  partId?: PartId;
  /** Longest answer kept, in characters. Default PROMPT_LENGTH. */
  maxLength?: number;
}

/**
 * A phase where everyone writes: a prompt, a description. The answer is the
 * sent text, sanitised. Text that was typed but never sent does not reach the
 * host, so give a `fallback` (Doodle Telephone: a prompt from TELEPHONE_PROMPTS).
 */
export function textPhase(ctx: KitContext, options: TextPhaseOptions): PrivatePhase<string> {
  throw new Error('doodle-kit: not built yet');
}

export interface ChoicePhaseOptions extends Omit<PrivatePhaseOptions<string[]>, 'partId' | 'answer'> {
  /** The choice list's id. Default PICK_ID. */
  partId?: PartId;
}

/** A phase where everyone picks (a vote, a word): the answer is the confirmed option ids (`choose`). */
export function choicePhase(ctx: KitContext, options: ChoicePhaseOptions): PrivatePhase<string[]> {
  throw new Error('doodle-kit: not built yet');
}

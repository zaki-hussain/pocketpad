// Phone screens the drawing games share: plain `ControllerScreen` values built
// from kit parts (shared/controller.ts), so the three games ask the same
// questions the same way. Hand one to `ctx.controller.set`.
//
// Used by: all three games.
//
//   screen           asks                                   content       game
//   drawScreen       draw this prompt (or the secret word)  draw pad      all three
//   copyScreen       copy this drawing                      draw pad      Copycat
//   describeScreen   what is this drawing?                  text          Doodle Telephone
//   writeScreen      write a prompt                         text          Doodle Telephone
//   guessScreen      guess (stays open, hint letters)       text, repeat  Sketch & Guess
//   pickWordScreen   pick one of three words                choice        Sketch & Guess
//   voteScreen       your favourite (one tap)               choice        Copycat
//   likeScreen       like any number of entries (live)      choice        Doodle Telephone
//   doneScreen       sent, wait for the others              message       all three
//   watchScreen      look at the TV                         message       all three
//
// Every content part has a fixed id (PAD_ID, TEXT_ID, PICK_ID), so a game
// listens once: `ctx.input.on(PAD_ID, 'drawing', ...)`. Timers are the game's
// own `ctx.time.timerBar(TIMER_ID, ms)`, passed in, so they pause with the game.
// Labels are a word or two, as the plan asks; each can be replaced.
//
// Draw pads stream their strokes (`live: true`) unless told not to, so the host
// always has the picture so far (see live.ts), even from a player who runs out
// of time before pressing Done.
//
//   const timer = ctx.time.timerBar(TIMER_ID, 40_000);
//   ctx.controller.set(player, copyScreen({ drawing: previous, timer }));
//   ctx.controller.set(player, describeScreen({ drawing: previous, timer }));
//   ctx.controller.set(artist, drawScreen({ prompt: word, timer, pad: { aspect: 4 / 3 } }));
//   ctx.controller.set(guesser, guessScreen({ timer, hint: hintText(word, shown) }));
//   ctx.controller.set(player, voteScreen({ options: chainOptions(chains, player.id), timer }));
//   ctx.controller.set(player, likeScreen({ options: entryOptions(chain, player.id) }));

import type { ChoiceOption, Drawing, FormScreen, IconId, MessageScreen, PartId, TimerBarPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Chain } from './types.ts';

/** Part ids used by every screen here. */
export const PAD_ID: PartId = 'pad';
export const TEXT_ID: PartId = 'text';
export const PICK_ID: PartId = 'pick';
export const TIMER_ID: PartId = 'timer';
export const STATUS_ID: PartId = 'state';

/** Longest prompt or description, in characters: it must fit a card on the TV. */
export const PROMPT_LENGTH = 40;
/** Longest guess, in characters. */
export const GUESS_LENGTH = 24;

/** How the draw pad is set up. Everything but `live` goes straight onto the `DrawPadPart`. */
export interface PadOptions {
  /** Stream strokes as they are drawn (see live.ts). Default true. */
  live?: boolean;
  /** Width / height. Default 1 (copyScreen: the aspect of the drawing to copy). */
  aspect?: number;
  /** Inks and brush widths; omit for the pad's own set. */
  colors?: string[];
  sizes?: number[];
  /** Paper; omit for the pad's own. */
  bg?: string;
  /** What the pad starts with, e.g. the picture so far after a host refresh. */
  value?: Drawing;
  /** Default the pad's own ("Done"). */
  submitLabel?: string;
}

/** Draw `prompt` (private to this phone: the secret word is safe here). */
export function drawScreen(options: { prompt: string; timer?: TimerBarPart; pad?: PadOptions; icon?: IconId }): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/** Copy `drawing`, shown above the pad. The pad takes the drawing's aspect unless `pad.aspect` says otherwise. */
export function copyScreen(options: { drawing: Drawing; timer?: TimerBarPart; label?: string; pad?: PadOptions }): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/** Say what `drawing` shows, in at most `maxLength` (PROMPT_LENGTH) characters. `value`: text to show again. */
export function describeScreen(options: { drawing: Drawing; timer?: TimerBarPart; label?: string; maxLength?: number; value?: string }): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/** Write a prompt for others to draw, in at most `maxLength` (PROMPT_LENGTH) characters. */
export function writeScreen(options: { timer?: TimerBarPart; label?: string; maxLength?: number; value?: string } = {}): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Guess what is being drawn. The box clears and stays open after each send
 * (`repeat`), so a player can guess again. `hint` (e.g. `hintText(word, shown)`)
 * replaces the label; `locked` closes the box (guessed right, or the turn is over).
 */
export function guessScreen(options: { timer?: TimerBarPart; hint?: string; maxLength?: number; locked?: boolean } = {}): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/** Pick one of `words` (one tap): the option ids are the words themselves. */
export function pickWordScreen(options: { words: readonly string[]; timer?: TimerBarPart; label?: string }): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/** Tap your favourite of `options` (one tap confirms). See `chainOptions`. */
export function voteScreen(options: { options: ChoiceOption[]; timer?: TimerBarPart; label?: string; selected?: string[] }): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Like any number of `options`, none included. Every tap is reported at once
 * (`live`: a `pick` event with the whole current selection), so likes show on
 * the TV as they are given. See `entryOptions`.
 */
export function likeScreen(options: { options: ChoiceOption[]; timer?: TimerBarPart; label?: string; selected?: string[] }): FormScreen {
  throw new Error('doodle-kit: not built yet');
}

/** Sent: a tick and "Done" while the others finish, with the phase's timer. */
export function doneScreen(options: { timer?: TimerBarPart; title?: string; icon?: IconId } = {}): MessageScreen {
  throw new Error('doodle-kit: not built yet');
}

/** Nothing to do but look at the TV ("Watch"); `text` a second short line, e.g. "Sam draws". */
export function watchScreen(options: { timer?: TimerBarPart; title?: string; text?: string; icon?: IconId } = {}): MessageScreen {
  throw new Error('doodle-kit: not built yet');
}

/**
 * The words a chain is known by: its first text entry (Copycat's dealt prompt,
 * Doodle Telephone's first prompt), or `''` if it has none.
 */
export function chainTitle(chain: Chain): string {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Options for voting on chains: one per chain, `id` the chain's id, labelled
 * with `chainTitle` (or the owner's avatar and name when it has no title).
 * The viewer's own chain (they own it) is left out.
 */
export function chainOptions(chains: readonly Chain[], viewer?: PlayerId): ChoiceOption[] {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Options for liking the entries of one chain: one per entry written or drawn
 * by a player, shown as that player (avatar and name), `id` the entry's index
 * as a string. The viewer's own entries and the game's (author null) are left out.
 */
export function entryOptions(chain: Chain, viewer?: PlayerId): ChoiceOption[] {
  throw new Error('doodle-kit: not built yet');
}

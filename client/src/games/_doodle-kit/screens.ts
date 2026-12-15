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
//     guessPatch     new hint letters or a note, as a patch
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
// SET ONCE, THEN PATCH. While a player is answering (drawing, typing, picking),
// anything that changes on their phone must go through `ctx.controller.patch`,
// never `ctx.controller.set`. Every `set` starts a new screen revision, and the
// SDK drops every event sent from the old one: a guess typed a moment earlier,
// the strokes of a drawing in progress, a like. So:
//   - Sketch & Guess hints: `guessPatch` (below) on TEXT_ID, never a new guessScreen.
//   - Anything else that moves mid-answer (a pad's `value` after a reconnect,
//     `locked`, a vote's `selected`) is a patch on PAD_ID, TEXT_ID or PICK_ID.
//   - Timers pause and resume by themselves (`ctx.time.timerBar`); never re-set
//     a screen to change its timer.
// `set` a new screen only when the question itself changes: the next turn, or
// once the player has answered (doneScreen, watchScreen).
//
//   const timer = ctx.time.timerBar(TIMER_ID, 40_000);
//   ctx.controller.set(player, copyScreen({ drawing: previous, timer }));
//   ctx.controller.set(player, describeScreen({ drawing: previous, timer }));
//   ctx.controller.set(artist, drawScreen({ prompt: word, timer, pad: { aspect: 4 / 3 } }));
//   ctx.controller.set(guesser, guessScreen({ timer, hint: hintText(word, shown) }));
//   // A letter is revealed: patch, so no guess in flight is lost.
//   ctx.controller.patch(guesser, TEXT_ID, guessPatch({ hint: hintText(word, shown) }));
//   // A near miss: "Close!" shows in the field until the next patch.
//   ctx.controller.patch(guesser, TEXT_ID, guessPatch({ hint: hintText(word, shown), note: 'Close!' }));
//   ctx.controller.set(player, voteScreen({ options: chainOptions(chains, player.id), timer }));
//   ctx.controller.set(player, likeScreen({ options: entryOptions(chain, player.id) }));

import type {
  ChoiceOption,
  DrawPadPart,
  Drawing,
  FormPrompt,
  FormScreen,
  IconId,
  MessageScreen,
  PartId,
  PartPatch,
  TextInputPart,
  TimerBarPart,
} from '../../../../shared/controller.ts';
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

/**
 * A pad id of its own for each drawing step (`pad-0`, `pad-1`, ...): give it to
 * the screens (`pad.id`) and to `drawingPhase` (`partId`). The phone keeps a
 * pad when the next screen looks the same (same template, a prompt, the same
 * part ids), so with one id for every step a phone that drops across the
 * change sends the last step's picture, or its Done, into the next.
 */
export function stepPadId(step: number): PartId {
  return `${PAD_ID}-${step}`;
}

/** How the draw pad is set up. Everything but `live` goes straight onto the `DrawPadPart`. */
export interface PadOptions {
  /** The pad's part id. Default PAD_ID; in games with drawing steps one after another, `stepPadId(step)`. */
  id?: PartId;
  /** Stream strokes as they are drawn (see live.ts). Default true. */
  live?: boolean;
  /** Width / height. Default 1 (copyScreen: the aspect of the drawing to copy). */
  aspect?: number;
  /** Inks and brush widths; omit for the pad's own set. */
  colors?: string[];
  sizes?: number[];
  /** Paper; omit for the pad's own. */
  bg?: string;
  /**
   * What the pad starts with: only for a phone that comes back (a reload, a new
   * phone) to the picture it had, as the host has it, whole and never thinned
   * (`compactDrawing`). Never on a host refresh: the pad still has its own
   * picture and sends it again at GO, and a value with strokes it never drew
   * replaces that picture, newer strokes and all. `drawingPhase` does this for
   * you (its `restore`).
   */
  value?: Drawing;
  /** Default the pad's own ("Done"). */
  submitLabel?: string;
}

/** Draw `prompt` (private to this phone: the secret word is safe here). */
export function drawScreen(options: { prompt: string; timer?: TimerBarPart; pad?: PadOptions; icon?: IconId }): FormScreen {
  return form({ text: options.prompt, icon: options.icon ?? 'pencil' }, padPart(options.pad), options.timer);
}

/** Copy `drawing`, shown above the pad. The pad takes the drawing's aspect unless `pad.aspect` says otherwise. */
export function copyScreen(options: { drawing: Drawing; timer?: TimerBarPart; label?: string; pad?: PadOptions }): FormScreen {
  const pad = { ...options.pad, aspect: options.pad?.aspect ?? options.drawing.aspect };
  return form({ text: options.label ?? 'Copy it', icon: 'eye', drawing: options.drawing }, padPart(pad), options.timer);
}

/** Say what `drawing` shows, in at most `maxLength` (PROMPT_LENGTH) characters. `value`: text to show again. */
export function describeScreen(options: { drawing: Drawing; timer?: TimerBarPart; label?: string; maxLength?: number; value?: string }): FormScreen {
  return form(
    { text: options.label ?? 'Describe it', drawing: options.drawing },
    textPart({ maxLength: options.maxLength ?? PROMPT_LENGTH, value: options.value }),
    options.timer,
  );
}

/** Write a prompt for others to draw, in at most `maxLength` (PROMPT_LENGTH) characters. */
export function writeScreen(options: { timer?: TimerBarPart; label?: string; maxLength?: number; value?: string } = {}): FormScreen {
  return form({ text: options.label ?? 'Your prompt', icon: 'pencil' }, textPart({ maxLength: options.maxLength ?? PROMPT_LENGTH, value: options.value }), options.timer);
}

/**
 * Guess what is being drawn. The box clears and stays open after each send
 * (`repeat`), so a player can guess again. The prompt stays "Guess" (or
 * `label`) for the whole turn; `hint` (e.g. `hintText(word, shown)`) shows in
 * the empty box, `note` in its place. Change either mid-turn with `guessPatch`,
 * never with a new guessScreen (see the header). `locked` closes the box.
 */
export function guessScreen(
  options: { timer?: TimerBarPart; hint?: string; note?: string; maxLength?: number; locked?: boolean; label?: string } = {},
): FormScreen {
  // The prompt never changes; the hint lives on the field's placeholder, which
  // `guessPatch` updates without a new screen revision.
  return form(
    { text: options.label ?? 'Guess' },
    textPart({
      maxLength: options.maxLength ?? GUESS_LENGTH,
      repeat: true,
      submitLabel: 'Guess',
      placeholder: options.note ?? options.hint,
      locked: options.locked,
    }),
    options.timer,
  );
}

/**
 * The props to patch onto a guessScreen's text field (TEXT_ID) while the player
 * is guessing: `ctx.controller.patch(player, TEXT_ID, guessPatch({ hint }))`.
 *
 * - `hint`: the hint letters (see `hintText`), shown in the empty field,
 *   including after each repeat send.
 * - `note`: a word in place of the hint (e.g. "Close!") until the next patch.
 *   Only ever about this player's own guess, on their own phone.
 * - `locked`: lock or unlock the field (e.g. while the word is being picked).
 *
 * Leaving out both `hint` and `note` clears the placeholder. The patch never
 * touches `value`, so what the player is typing stays.
 */
export function guessPatch(options: { hint?: string; note?: string; locked?: boolean } = {}): PartPatch<TextInputPart> {
  const patch: PartPatch<TextInputPart> = { placeholder: options.note ?? options.hint ?? null };
  if (options.locked !== undefined) patch.locked = options.locked;
  return patch;
}

/** Pick one of `words` (one tap): the option ids are the words themselves. */
export function pickWordScreen(options: { words: readonly string[]; timer?: TimerBarPart; label?: string }): FormScreen {
  return form(
    { text: options.label ?? 'Pick one', icon: 'pencil' },
    { type: 'choice', id: PICK_ID, options: options.words.map((word) => ({ id: word, label: word })), layout: 'list' },
    options.timer,
  );
}

/** Tap your favourite of `options` (one tap confirms). See `chainOptions`. */
export function voteScreen(options: { options: ChoiceOption[]; timer?: TimerBarPart; label?: string; selected?: string[] }): FormScreen {
  return form(
    { text: options.label ?? 'Favourite', icon: 'star' },
    clean({ type: 'choice', id: PICK_ID, options: options.options, layout: options.options.length > 6 ? 'grid' : 'list', selected: options.selected }),
    options.timer,
  );
}

/**
 * Like any number of `options`, none included. Every tap is reported at once
 * (`live`: a `pick` event with the whole current selection), so likes show on
 * the TV as they are given. See `entryOptions`.
 */
export function likeScreen(options: { options: ChoiceOption[]; timer?: TimerBarPart; label?: string; selected?: string[] }): FormScreen {
  return form(
    { text: options.label ?? 'Likes', icon: 'heart' },
    clean({
      type: 'choice',
      id: PICK_ID,
      options: options.options,
      min: 0,
      max: Math.max(1, options.options.length),
      live: true,
      layout: 'list',
      selected: options.selected,
    }),
    options.timer,
  );
}

/** Sent: a tick and "Done" while the others finish, with the phase's timer. */
export function doneScreen(options: { timer?: TimerBarPart; title?: string; icon?: IconId } = {}): MessageScreen {
  return clean({
    template: 'message',
    status: { type: 'status', id: STATUS_ID, icon: options.icon ?? 'check', title: options.title ?? 'Done', tone: 'good' },
    timer: options.timer,
  });
}

/** Nothing to do but look at the TV ("Watch"); `text` a second short line, e.g. "Sam draws". */
export function watchScreen(options: { timer?: TimerBarPart; title?: string; text?: string; icon?: IconId } = {}): MessageScreen {
  return clean({
    template: 'message',
    status: clean({ type: 'status', id: STATUS_ID, icon: options.icon ?? 'tv', title: options.title ?? 'Watch', text: options.text, tone: 'neutral' }),
    timer: options.timer,
  });
}

/**
 * The words a chain is known by: its first text entry (Copycat's dealt prompt,
 * Doodle Telephone's first prompt), or `''` if it has none.
 */
export function chainTitle(chain: Chain): string {
  for (const entry of chain.entries) if (entry.kind === 'text') return entry.text;
  return '';
}

/**
 * Who the players in a choice list are, for `chainOptions` and `entryOptions`.
 * The phones draw a player by face and name only while they are in the room; a
 * player who has left is gone from every phone, and their option would be a
 * blank row. Pass this and such a player is shown by name instead, with
 * GONE_ICON for a face.
 */
export interface OptionPlayers {
  /** The room now: pass `ctx`. A player it does not have has left. */
  ctx: { player(id: PlayerId): unknown };
  /** Everyone who played, gone or not (the game's saved cast, as the album's `player`): the name of one who left. Default "?". */
  known?: (id: PlayerId) => { name: string } | null | undefined;
}

/** The face of a player who has left, in a choice list: asleep, as the TV draws them. */
export const GONE_ICON: IconId = 'zzz';

/** An option showing `author`: their face and name, or, gone from the room, the name `players` knows. */
function authorOption(id: string, author: PlayerId, players: OptionPlayers | undefined, extra: Partial<ChoiceOption> = {}): ChoiceOption {
  if (!players || players.ctx.player(author)) return { id, playerId: author, ...extra };
  return { id, label: players.known?.(author)?.name || '?', icon: GONE_ICON };
}

/**
 * Options for voting on chains: one per chain, `id` the chain's id, labelled
 * with `chainTitle` (or the owner's avatar and name when it has no title).
 * The viewer's own chain (they own it) is left out. Pass `players` so an owner
 * who has left is shown by name (see OptionPlayers).
 */
export function chainOptions(chains: readonly Chain[], viewer?: PlayerId, players?: OptionPlayers): ChoiceOption[] {
  return chains
    .filter((chain) => viewer === undefined || chain.owner !== viewer)
    .map((chain) => {
      const title = chainTitle(chain);
      if (title) return { id: chain.id, label: title };
      return chain.owner ? authorOption(chain.id, chain.owner, players) : { id: chain.id, label: chain.id };
    });
}

/**
 * Options for liking the entries of one chain: one per entry written or drawn
 * by a player, shown as that player (avatar and name), `id` the entry's index
 * as a string. The viewer's own entries and the game's (author null) are left
 * out. Pass `players` so an author who has left is shown by name (see OptionPlayers):
 *
 *   entryOptions(chain, p.id, { ctx, known: (id) => everyone.get(id) })
 */
export function entryOptions(chain: Chain, viewer?: PlayerId, players?: OptionPlayers): ChoiceOption[] {
  const options: ChoiceOption[] = [];
  chain.entries.forEach((entry, index) => {
    if (entry.author === null || entry.author === viewer) return;
    options.push(authorOption(String(index), entry.author, players, entry.kind === 'drawing' ? { icon: 'pencil' } : {}));
  });
  return options;
}

// ---------------------------------------------------------------------------

/** Removes keys whose value is undefined, so a screen is the same JSON however it was built. */
function clean<T extends object>(value: T): T {
  const out = { ...value } as Record<string, unknown>;
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out as T;
}

function form(prompt: FormPrompt, content: FormScreen['content'], timer: TimerBarPart | undefined): FormScreen {
  return clean({ template: 'form', prompt: clean(prompt), timer, content });
}

function padPart(options: PadOptions = {}): DrawPadPart {
  return clean({
    type: 'draw',
    id: options.id ?? PAD_ID,
    live: options.live ?? true,
    aspect: options.aspect,
    colors: options.colors,
    sizes: options.sizes,
    bg: options.bg,
    value: options.value,
    submitLabel: options.submitLabel,
  });
}

function textPart(options: Omit<TextInputPart, 'type' | 'id'>): TextInputPart {
  return clean({ type: 'text', id: TEXT_ID, ...options });
}

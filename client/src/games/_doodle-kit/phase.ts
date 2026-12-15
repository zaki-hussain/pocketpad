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
//   - a player who leaves is dropped at once from the phase and the panel; what
//     they gave is dropped too unless `leaver` keeps it (drawingPhase keeps a
//     finished drawing, or a picture so far that is not blank); a player who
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
// With `leaver`, the answers kept from players who left are in the snapshot too,
// and kept again on resume, though those players are no longer in the room.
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

import { findPart } from '../../../../shared/controller.ts';
import type { ControllerScreen, Drawing, PartEvent, PartId, TimerBarPart } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { cloneDrawing, isBlankDrawing } from './drawing.ts';
import { LiveDrawings } from './live.ts';
import { DonePanel } from './panel.ts';
import { sanitizeText } from './sanitize.ts';
import { PAD_ID, PICK_ID, PROMPT_LENGTH, TEXT_ID, TIMER_ID, doneScreen } from './screens.ts';
import type { KitContext } from './types.ts';

/** How long after the clock runs out answers are still taken, ms. */
export const GRACE_MS = 600;

/** After the last answer is in, the phase waits this long so its tick can land on the TV. */
export const LAST_TICK_MS = 700;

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
  /**
   * What to keep of a player who leaves before the end, given their answer if
   * it is in: an answer `onEnd` gets with the rest, or undefined to drop them.
   * Default: dropped.
   */
  leaver?(player: Player, answer: T | undefined): T | undefined;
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
  /** A player who has not answered is back after a disconnect; their screen is already restored. */
  onReturn?(player: Player): void;
  /** Once, at the end: every answer, fallbacks included, by player id. */
  onEnd(answers: Map<PlayerId, T>): void;
}

type PhaseState = 'new' | 'running' | 'grace' | 'ended';

export class PrivatePhase<T> {
  /** The TV's "who has finished" panel for this phase. `render` draws it. */
  readonly panel: DonePanel;
  private readonly ctx: KitContext;
  private readonly options: PrivatePhaseOptions<T>;
  private state: PhaseState = 'new';
  private members: Player[] = [];
  private readonly got = new Map<PlayerId, T>();
  /** Answers kept (`leaver`) from players who have left. */
  private readonly left = new Map<PlayerId, T>();
  private endsAt = 0;
  private timerBar: TimerBarPart | null = null;
  /** Things to undo at the end: listeners and game-clock timers. */
  private stops: (() => void)[] = [];
  private closing: (() => void) | null = null;

  constructor(ctx: KitContext, options: PrivatePhaseOptions<T>) {
    this.ctx = ctx;
    this.options = options;
    this.panel = new DonePanel(ctx, { title: options.title, players: [] });
  }

  /** Hands out the screens and starts the clock. Call it once, after GO. */
  start(): void {
    if (this.state !== 'new') return;
    const ctx = this.ctx;
    const o = this.options;
    this.state = 'running';
    this.members = (o.players ?? ctx.players).filter((p) => ctx.player(p.id) !== undefined);
    const total = Math.max(0, o.durationMs);
    const left = Math.max(0, Math.min(total, o.resume?.leftMs ?? total));
    for (const [id, saved] of Object.entries(o.resume?.answers ?? {})) {
      if (saved === undefined) continue;
      if (this.members.some((p) => p.id === id)) this.got.set(id, saved);
      // Kept from a player who had left by then (or left while the host was away).
      else if (o.leaver) this.left.set(id, saved);
    }
    this.endsAt = ctx.time.now() + left;
    this.panel.setPlayers(this.members);
    this.panel.timer({ endsAt: this.endsAt, totalMs: total });
    for (const id of this.got.keys()) this.panel.finish(id);

    const timer = ctx.time.timerBar(TIMER_ID, total, left);
    this.timerBar = timer;
    for (const p of this.members) ctx.controller.set(p, this.got.has(p.id) ? this.waitingScreen(p, timer) : o.screen(p, timer));

    this.stops.push(
      ctx.input.on(o.partId, (player, event) => this.receive(player, event)),
      ctx.on('playerLeft', (player) => this.leave(player.id)),
      ctx.on('playerReconnected', (player) => {
        if (this.running && !this.got.has(player.id) && this.members.some((p) => p.id === player.id)) o.onReturn?.(player);
      }),
    );
    if (o.sounds !== false) {
      for (let s = 5; s >= 1; s--) {
        if (left > s * 1000) this.stops.push(ctx.time.after(left - s * 1000, () => ctx.audio.sfx('tick')));
      }
    }
    this.stops.push(ctx.time.after(left, () => this.timeUp()));
    if (this.members.length === 0 || (o.endEarly !== false && this.everyoneIn())) this.closeSoon();
  }

  /** Started and not yet ended. */
  get running(): boolean {
    return this.state === 'running' || this.state === 'grace';
  }

  /** Who is answering (players who left are gone from it). */
  players(): Player[] {
    return [...this.members];
  }

  /** Whether this player's answer is in (or was kept when they left). */
  has(playerId: PlayerId): boolean {
    return this.got.has(playerId) || this.left.has(playerId);
  }

  /** The answers in so far, those kept from players who left included (a copy). */
  answers(): Map<PlayerId, T> {
    return new Map([...this.left, ...this.got]);
  }

  /** Game-clock time left, ms (0 once over). */
  leftMs(): number {
    if (this.state === 'new') return Math.max(0, Math.min(this.options.durationMs, this.options.resume?.leftMs ?? this.options.durationMs));
    if (this.state === 'ended') return 0;
    return Math.max(0, this.endsAt - this.ctx.time.now());
  }

  /** The phase as it stands, for a checkpoint: pass it back as `resume`. */
  snapshot(): PhaseSnapshot<T> {
    return { leftMs: this.leftMs(), answers: Object.fromEntries(this.answers()) };
  }

  /** Ends now: fallbacks for whoever has not answered, then `onEnd`. Does nothing once ended. */
  finish(): void {
    if (this.state === 'ended') return;
    this.state = 'ended';
    this.stopAll();
    const answers = new Map<PlayerId, T>();
    for (const p of this.members) {
      let answer = this.got.get(p.id);
      if (answer === undefined) answer = this.options.fallback?.(p);
      if (answer !== undefined) answers.set(p.id, answer);
    }
    for (const [id, answer] of this.left) if (!answers.has(id)) answers.set(id, answer);
    this.options.onEnd(answers);
  }

  /** Draws the panel (title, clock, who has finished) in `area`, as `DonePanel.render`. */
  render(g: CanvasRenderingContext2D, area?: Rect): void {
    this.panel.render(g, area, 'full');
  }

  /** Stops listening and cancels the clock, without calling `onEnd`. Call it from the game's `destroy`. */
  destroy(): void {
    this.state = 'ended';
    this.stopAll();
  }

  // -------------------------------------------------------------------------

  private stopAll(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
    this.closing?.();
    this.closing = null;
  }

  private waitingScreen(player: Player, timer: TimerBarPart): ControllerScreen {
    return this.options.waiting ? this.options.waiting(player, timer) : doneScreen({ timer });
  }

  private everyoneIn(): boolean {
    return this.members.every((p) => this.got.has(p.id));
  }

  private receive(player: Player, event: PartEvent): void {
    if (!this.running || this.got.has(player.id) || !this.members.some((p) => p.id === player.id)) return;
    const answer = this.options.answer(player, event);
    if (answer === undefined || !this.running) return;
    this.got.set(player.id, answer);
    this.panel.finish(player.id);
    if (this.options.sounds !== false) this.ctx.audio.sfx('ready', { color: colorIndex(player.color.id) });
    if (this.timerBar) this.ctx.controller.set(player, this.waitingScreen(player, this.timerBar));
    this.options.onAnswer?.(player, answer);
    if (this.state === 'running' && this.options.endEarly !== false && this.everyoneIn()) this.closeSoon();
  }

  private leave(playerId: PlayerId): void {
    if (!this.running) return;
    const player = this.members.find((p) => p.id === playerId);
    if (!player) return;
    this.members = this.members.filter((p) => p.id !== playerId);
    const kept = this.options.leaver?.(player, this.got.get(playerId));
    if (kept !== undefined) this.left.set(playerId, kept);
    this.got.delete(playerId);
    this.panel.remove(playerId);
    if (this.members.length === 0 || (this.state === 'running' && this.options.endEarly !== false && this.everyoneIn())) this.closeSoon();
  }

  private timeUp(): void {
    if (this.state !== 'running') return;
    this.state = 'grace';
    if (this.options.sounds !== false) this.ctx.audio.sfx('timer-end');
    this.closing?.();
    this.closing = this.ctx.time.after(GRACE_MS, () => this.finish());
  }

  /** Everyone is in: end after a beat, so the last tick is seen. */
  private closeSoon(): void {
    if (this.closing) return;
    this.closing = this.ctx.time.after(this.members.length === 0 ? 0 : LAST_TICK_MS, () => this.finish());
  }
}

// ---------------------------------------------------------------------------
// Ready-made phases
// ---------------------------------------------------------------------------

export interface DrawingPhaseOptions extends Omit<PrivatePhaseOptions<Drawing>, 'partId' | 'answer' | 'fallback'> {
  /**
   * The draw pad's id, as on the screens. Default PAD_ID. Only this pad's
   * events count. When drawing steps follow one another, give each its own
   * (`stepPadId(step)`, the same on its screens' `pad.id`), so a phone that
   * drops across the change cannot send the last step's picture into this one.
   */
  partId?: PartId;
  /**
   * Builds the pictures from the live strokes, for the fallback. Default: a
   * new `LiveDrawings` on the game clock. Pass your own (with `time: ctx.time`)
   * to read them too; the phase feeds it (do not also `listen` with it) and
   * starts each player's page afresh, the shape and paper of the pad on their
   * screen, when it hands the screen out.
   */
  live?: LiveDrawings;
  /** The pad's aspect and paper. Default: each player's screen's pad (its `aspect` and `bg`), as the pad itself does. */
  aspect?: number;
  bg?: string;
  /**
   * When a player who has not finished comes back after a disconnect, put the
   * picture so far back on their pad (its `value`), so a refreshed phone
   * carries on where it was. Default true.
   */
  restore?: boolean;
  /**
   * What to keep of a player who leaves before the end. Default: their
   * finished drawing, or else their picture so far unless it is blank, so a
   * player kicked or gone after drawing still has their drawing in `onEnd`.
   * `() => undefined` drops them.
   */
  leaver?(player: Player, answer: Drawing | undefined): Drawing | undefined;
}

/**
 * A phase where everyone draws. The answer is the drawing sent with Done,
 * sanitised. The fallback is the picture so far from the live strokes, so
 * every player still in at the end gives a drawing: a blank one if they drew
 * nothing (check with `isBlankDrawing` if that matters). A player who leaves
 * keeps their drawing (see `leaver`): `onEnd` may have answers from players
 * no longer in the room.
 */
export function drawingPhase(ctx: KitContext, options: DrawingPhaseOptions): PrivatePhase<Drawing> {
  const live = options.live ?? new LiveDrawings({ aspect: options.aspect, bg: options.bg, time: ctx.time });
  const partId = options.partId ?? PAD_ID;
  const resumed = new Set(Object.keys(options.resume?.answers ?? {}));
  let warned = false;
  const phase = new PrivatePhase<Drawing>(ctx, {
    ...options,
    partId,
    screen: (player, timer) => {
      const screen = options.screen(player, timer);
      if (!warned && screen.template === 'form' && screen.content.type === 'draw' && screen.content.id !== partId) {
        warned = true;
        console.warn(`drawingPhase: the screen's pad is "${screen.content.id}" but the phase listens to "${partId}"; pass the same id as partId.`);
      }
      // A fresh page for everyone who still has to draw, the shape and paper of their pad.
      if (!resumed.has(player.id)) {
        const pad = findPart(screen, partId);
        const fromPad = pad?.type === 'draw' ? pad : null;
        live.reset(player.id, {
          aspect: options.aspect ?? fromPad?.aspect ?? fromPad?.value?.aspect,
          bg: options.bg ?? (fromPad?.bg || fromPad?.value?.bg || undefined),
        });
      }
      return screen;
    },
    answer: (player, event) => {
      live.apply(player.id, event);
      return event.n === 'drawing' && live.finished(player.id) ? cloneDrawing(live.drawing(player.id)) : undefined;
    },
    fallback: (player) => cloneDrawing(live.drawing(player.id)),
    leaver: (player, answer) => {
      if (options.leaver) return options.leaver(player, answer);
      if (answer !== undefined) return answer;
      const picture = live.drawing(player.id);
      return isBlankDrawing(picture) ? undefined : cloneDrawing(picture);
    },
    onReturn: (player) => {
      options.onReturn?.(player);
      if (options.restore === false) return;
      const picture = live.drawing(player.id);
      const screen = ctx.controller.get(player);
      if (isBlankDrawing(picture) || !screen || findPart(screen, partId)?.type !== 'draw') return;
      ctx.controller.patch(player, partId, { value: cloneDrawing(picture) });
    },
  });
  return phase;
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
  const maxLength = options.maxLength ?? PROMPT_LENGTH;
  return new PrivatePhase<string>(ctx, {
    ...options,
    partId: options.partId ?? TEXT_ID,
    answer: (_player, event) => (event.n === 'text' ? (sanitizeText(event.text, maxLength) ?? undefined) : undefined),
  });
}

export interface ChoicePhaseOptions extends Omit<PrivatePhaseOptions<string[]>, 'partId' | 'answer'> {
  /** The choice list's id. Default PICK_ID. */
  partId?: PartId;
}

/** A phase where everyone picks (a vote, a word): the answer is the confirmed option ids (`choose`). */
export function choicePhase(ctx: KitContext, options: ChoicePhaseOptions): PrivatePhase<string[]> {
  return new PrivatePhase<string[]>(ctx, {
    ...options,
    partId: options.partId ?? PICK_ID,
    answer: (_player, event) => (event.n === 'choose' ? [...event.ids] : undefined),
  });
}

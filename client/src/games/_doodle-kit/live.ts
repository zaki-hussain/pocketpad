// Live drawings: one picture per player, built up on the host from the draw
// pad's live events, so the TV can show a drawing while it is being drawn and a
// game always has the latest picture, even from a player who never pressed Done.
//
// Used by: Sketch & Guess (the live whiteboard), and every drawing phase of
// Copycat and Doodle Telephone (through `drawingPhase`, so a time-out keeps
// what was drawn). The kit's draw screens turn `live` on for this.
//
// The pad (DrawPadPart with `live: true`, controller-kit/draw.ts) sends, in order:
//   stroke-start {c, w, x, y}   pen down: a new stroke with this ink and width
//   stroke-add {p}              more points for the open stroke
//   stroke-end                  pen up
//   undo                        the last stroke goes
//   clear                       every stroke goes
//   drawing {drawing}           Done: the whole picture
//
// A resend. When the host may have missed part of the stream (the phone's link
// dropped, the screen came again at GO, after a reconnect or when the host came
// back), the pad sends its whole picture again as live events: `clear`, then
// every stroke (stroke-start, its points in one or more stroke-adds, stroke-end),
// the one under the finger last and left open, so the next stroke-adds carry
// on with it. It is paced (80 events at once, then 100 a second), so a big
// picture takes a second or two. It never sends `drawing` for this: that is
// Done, and only Done marks a player finished.
//
// Given the game clock (`time`, as `drawingPhase` does), the board keeps
// showing the picture it had through a resend, rather than blinking to a blank
// page and filling in again, and a time-out in the middle of one keeps the whole
// picture: after a `clear`, while the strokes coming in are the ones it had, in
// order, `drawing()` is what it had, with whatever has come in since. It lets go
// as soon as the resend has caught up, when a stroke comes in that it did not
// have (a new picture), on an undo or Done, or when the player has sent nothing
// for RESEND_QUIET_MS (the resend stopped short: strokes undone offline). A
// `clear` with no strokes after it is the player clearing: the page is blank at once.
//
// How it copes when the stream is not perfect:
//   - a stroke-add with no open stroke (its start was lost, say to a screen
//     change or a dropped connection) opens a new stroke with the player's last
//     ink and width, or `options.ink` (default the pad's first ink,
//     DRAW_PAD_INKS) and the pad's middle width;
//   - a stroke-start while a stroke is open closes that stroke first, so a lost
//     stroke-end loses nothing;
//   - a repeated stroke-start (same ink, width and point on a stroke that has
//     nothing else yet), a repeated stroke-add (the same points as the last
//     batch), a repeated stroke-end and a repeated clear change nothing;
//   - every value is checked like `sanitizeDrawing` does: a bad ink is the last
//     good one, widths are clamped and points are kept on the page;
//   - the caps in shared/limits.ts hold: past MAX_DRAWING_STROKES strokes or
//     MAX_DRAWING_POINTS points, further ink is ignored;
//   - the final `drawing` (Done) is sanitised and replaces everything. The
//     player is then finished: later live events are ignored until `reset`.
// An `undo` that arrives twice cannot be told from two undos; the next resend,
// or the final `drawing`, puts that right.
//
//   const live = new LiveDrawings({ aspect: 4 / 3, time: ctx.time });
//   live.listen(ctx.input, PAD_ID, (player) => { if (live.finished(player.id)) artistDone(); });
//   ctx.on('playerLeft', (p) => live.remove(p.id));
//   ...
//   render(g) { drawSheet(g, ctx.theme, live.drawing(artist.id), board, { tip: true }); }
//
//   // Without ctx.input (tests, or your own listener):
//   live.apply('p1', { n: 'stroke-start', c: '#2b2140', w: 12, x: 100, y: 100 });

import { DRAW_PAD_INKS, DRAW_PAD_PAPER } from '../../../../shared/controller.ts';
import type { Drawing, PartEvent, PartId, Stroke } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { MAX_DRAWING_POINTS, MAX_DRAWING_STROKES } from '../../../../shared/limits.ts';
import type { GameInput, GameTime, Player } from '../../sdk/types.ts';
import { blankDrawing, countPoints, drawingHeight } from './drawing.ts';
import { clampAspect, clampWidth, cleanPoints, isHexColor, sanitizeDrawing } from './sanitize.ts';

/**
 * A resend that has gone this long (ms of game time) without an event from the
 * player is over: the picture is what has come in. The pad sends a resend's
 * events 10 ms apart, so this only has to outlast a slow link.
 */
export const RESEND_QUIET_MS = 1000;

export interface LiveOptions {
  /** The pad's aspect, as given to the draw pad. Default 1. */
  aspect?: number;
  /** The pad's paper, as given to the draw pad. Default DRAW_PAD_PAPER. */
  bg?: string;
  /** Ink for a stroke whose start was lost before any ink was seen. Default the pad's first, DRAW_PAD_INKS[0]. */
  ink?: string;
  /**
   * The game clock, `ctx.time`. With it the board holds a picture through a
   * resend (see the header); without it a resend blanks the page and fills it
   * in again.
   */
  time?: Pick<GameTime, 'now'>;
}

/** Where the pen is on a stroke that is still being drawn. */
export interface PenTip {
  x: number;
  y: number;
  /** Ink and width of the open stroke. */
  c: string;
  w: number;
}

/** One player's pad, as the host knows it. */
interface Pad {
  /** What has come in since the last clear: the strokes, the open one last. */
  drawing: Drawing;
  /** The stroke the pen is on, which is also the last of `drawing.strokes`. */
  open: Stroke | null;
  /** The last batch of points added, to spot a repeat. */
  lastAdd: number[] | null;
  /** The last good ink and width this player used. */
  ink: string | null;
  width: number | null;
  points: number;
  finished: boolean;
  version: number;
  /** The picture before a `clear` that may start a resend (see the header); null when not holding. */
  held: Stroke[] | null;
  /** A stroke has come in that `held` has, in its place: a resend is under way and `held` is on show. */
  resending: boolean;
  /** Game time of the player's last event. */
  heardAt: number;
  /** What `drawing()` gives: `drawing`, or while resending, `drawing` with what `held` still adds. */
  shown: Drawing;
}

/** Every player's picture so far, fed by draw-pad events. */
export class LiveDrawings {
  private readonly options: LiveOptions;
  private readonly pads = new Map<PlayerId, Pad>();
  /** Versions outlive `remove` and `reset`, so a cache keyed on them never sees one go back. */
  private readonly versions = new Map<PlayerId, number>();

  constructor(options: LiveOptions = {}) {
    this.options = options;
  }

  /**
   * Feeds one event from a player's draw pad. Events that are not draw-pad
   * events are ignored. Returns true when that player's picture changed.
   */
  apply(playerId: PlayerId, event: PartEvent): boolean {
    const pad = this.pad(playerId);
    const quiet = this.settle(playerId, pad);
    pad.heardAt = this.now();
    if (event.n === 'drawing') {
      const drawing = sanitizeDrawing(event.drawing, { bg: this.paper() });
      if (!drawing) return quiet;
      this.letGo(pad);
      pad.drawing = drawing;
      pad.shown = drawing;
      pad.open = null;
      pad.lastAdd = null;
      pad.points = countPoints(drawing);
      const last = drawing.strokes.at(-1);
      if (last) {
        pad.ink = last.c;
        pad.width = last.w;
      }
      pad.finished = true;
      return this.changed(playerId, pad);
    }
    if (pad.finished) return quiet;
    switch (event.n) {
      case 'stroke-start':
        return this.start(playerId, pad, event.c, event.w, event.x, event.y) || quiet;
      case 'stroke-add':
        return this.add(playerId, pad, event.p) || quiet;
      case 'stroke-end':
        pad.open = null;
        pad.lastAdd = null;
        return quiet;
      case 'undo': {
        pad.open = null;
        pad.lastAdd = null;
        // Never part of a resend: the player's own undo, on what has come in.
        const wasShowing = pad.resending;
        this.letGo(pad);
        const gone = pad.drawing.strokes.pop();
        if (!gone) return wasShowing ? this.changed(playerId, pad) : quiet;
        pad.points -= Math.floor(gone.p.length / 2);
        return this.changed(playerId, pad);
      }
      case 'clear': {
        pad.open = null;
        pad.lastAdd = null;
        // What is on show may be what a resend is about to send again: hold it.
        const before = pad.held !== null && !pad.resending ? pad.held : pad.shown.strokes;
        this.letGo(pad);
        if (before.length > 0 && this.options.time) pad.held = [...before];
        // Resending always has strokes in, so an empty page here was already on show.
        if (pad.drawing.strokes.length === 0) return quiet;
        pad.drawing.strokes = [];
        pad.points = 0;
        return this.changed(playerId, pad);
      }
      default:
        return quiet;
    }
  }

  /**
   * Feeds every event of part `partId` through `ctx.input` (pass `ctx.input`).
   * `onChange` runs after each event that changed a picture, the final drawing
   * included. Returns a function that stops listening.
   */
  listen(input: GameInput, partId: PartId, onChange?: (player: Player, event: PartEvent) => void): () => void {
    return input.on(partId, (player, event) => {
      if (this.apply(player.id, event)) onChange?.(player, event);
    });
  }

  /**
   * The player's picture so far, the open stroke included; a blank page if they
   * have drawn nothing. Draw it each frame, as it may be a new object after any
   * event (and it may change in place), and `cloneDrawing` it to keep it.
   */
  drawing(playerId: PlayerId): Drawing {
    const pad = this.pad(playerId);
    this.settle(playerId, pad);
    return pad.shown;
  }

  /** True once the player's whole picture has arrived (Done). */
  finished(playerId: PlayerId): boolean {
    return this.pads.get(playerId)?.finished ?? false;
  }

  /** Goes up by one on every change to the player's picture: for caching a rendering. */
  version(playerId: PlayerId): number {
    const pad = this.pads.get(playerId);
    if (pad) this.settle(playerId, pad);
    return this.versions.get(playerId) ?? 0;
  }

  /** The pen on the stroke being drawn, or null while the pen is up (or a resend is coming in). */
  tip(playerId: PlayerId): PenTip | null {
    const pad = this.pads.get(playerId);
    if (!pad) return null;
    this.settle(playerId, pad);
    const open = pad.open;
    if (!open || open.p.length < 2 || pad.resending) return null;
    return { x: open.p[open.p.length - 2]!, y: open.p[open.p.length - 1]!, c: open.c, w: open.w };
  }

  /** Replaces a player's picture, e.g. to put back a saved one after a host refresh. Not finished. */
  set(playerId: PlayerId, drawing: Drawing): void {
    const pad = this.pad(playerId);
    this.letGo(pad);
    pad.drawing = sanitizeDrawing(drawing, { bg: this.paper() }) ?? this.blank();
    pad.shown = pad.drawing;
    pad.open = null;
    pad.lastAdd = null;
    pad.points = countPoints(pad.drawing);
    pad.finished = false;
    this.changed(playerId, pad);
  }

  /** A blank page for one player, or for everyone: the next drawing starts. */
  reset(playerId?: PlayerId): void {
    const ids = playerId === undefined ? [...this.pads.keys()] : [playerId];
    for (const id of ids) {
      this.pads.delete(id);
      this.changed(id, this.pad(id));
    }
  }

  /** Forgets a player who left the game. */
  remove(playerId: PlayerId): void {
    this.pads.delete(playerId);
  }

  // -------------------------------------------------------------------------

  private now(): number {
    return this.options.time?.now() ?? 0;
  }

  private paper(): string {
    return isHexColor(this.options.bg) ? this.options.bg : DRAW_PAD_PAPER;
  }

  private blank(): Drawing {
    return blankDrawing(clampAspect(this.options.aspect ?? 1), this.paper());
  }

  private pad(playerId: PlayerId): Pad {
    let pad = this.pads.get(playerId);
    if (!pad) {
      const drawing = this.blank();
      pad = {
        drawing,
        open: null,
        lastAdd: null,
        ink: null,
        width: null,
        points: 0,
        finished: false,
        version: 0,
        held: null,
        resending: false,
        heardAt: this.now(),
        shown: drawing,
      };
      this.pads.set(playerId, pad);
    }
    return pad;
  }

  private changed(playerId: PlayerId, pad: Pad): true {
    const version = (this.versions.get(playerId) ?? 0) + 1;
    this.versions.set(playerId, version);
    pad.version = version;
    return true;
  }

  /** Stops holding: what has come in is the picture. */
  private letGo(pad: Pad): void {
    pad.held = null;
    pad.resending = false;
    pad.shown = pad.drawing;
  }

  /** A hold the player has gone quiet on is over. True when that changed the picture. */
  private settle(playerId: PlayerId, pad: Pad): boolean {
    if (pad.held === null || this.now() - pad.heardAt < RESEND_QUIET_MS) return false;
    const was = pad.resending;
    this.letGo(pad);
    return was ? this.changed(playerId, pad) : false;
  }

  /**
   * After a stroke came in while holding: carries on holding while the strokes
   * since the clear are the held ones in order (the last may still be coming),
   * and lets go once they are all in or one differs.
   */
  private follow(pad: Pad): void {
    const held = pad.held;
    if (held === null) return;
    const got = pad.drawing.strokes;
    const i = got.length - 1;
    if (i < 0) return;
    // A new stroke closes the one before it: that one must be the held one too.
    const agree = i < held.length && sameSoFar(got[i]!, held[i]!) && (i === 0 || sameSoFar(got[i - 1]!, held[i - 1]!));
    if (!agree || (i === held.length - 1 && got[i]!.p.length >= held[i]!.p.length)) {
      this.letGo(pad);
      return;
    }
    pad.resending = true;
    // On show: each stroke at its longest, then the held strokes still to come.
    const strokes = held.map((h, k) => (k < got.length && got[k]!.p.length >= h.p.length ? got[k]! : h));
    pad.shown = { v: 1, aspect: pad.drawing.aspect, bg: pad.drawing.bg, strokes };
  }

  private fallbackInk(pad: Pad): string {
    if (pad.ink) return pad.ink;
    if (isHexColor(this.options.ink)) return this.options.ink;
    return DRAW_PAD_INKS[0]!;
  }

  private start(playerId: PlayerId, pad: Pad, c: string, w: number, x: number, y: number): boolean {
    const ink = isHexColor(c) ? c : this.fallbackInk(pad);
    const width = clampWidth(w);
    const point = cleanPoints([x, y], drawingHeight(pad.drawing), 1);
    const open = pad.open;
    // The same start twice: nothing has been added since, so it is a repeat.
    if (open && open.p.length === 2 && open.c === ink && open.w === width && open.p[0] === point[0] && open.p[1] === point[1]) return false;
    pad.open = null;
    pad.lastAdd = null;
    pad.ink = ink;
    pad.width = width;
    if (point.length < 2 || pad.drawing.strokes.length >= MAX_DRAWING_STROKES || pad.points >= MAX_DRAWING_POINTS) return false;
    const stroke: Stroke = { c: ink, w: width, p: point };
    pad.drawing.strokes.push(stroke);
    pad.open = stroke;
    pad.points += 1;
    this.follow(pad);
    return this.changed(playerId, pad);
  }

  private add(playerId: PlayerId, pad: Pad, raw: readonly number[]): boolean {
    const room = MAX_DRAWING_POINTS - pad.points;
    const points = cleanPoints(raw, drawingHeight(pad.drawing));
    if (points.length === 0) return false;
    const last = pad.lastAdd;
    if (pad.open && last && last.length === points.length && last.every((v, i) => v === points[i])) return false;
    pad.lastAdd = points;
    if (room <= 0) return false;
    const kept = points.slice(0, room * 2);
    if (!pad.open) {
      // The stroke's start never came: carry on in the last ink and width.
      if (pad.drawing.strokes.length >= MAX_DRAWING_STROKES) return false;
      const stroke: Stroke = { c: this.fallbackInk(pad), w: pad.width ?? clampWidth(undefined), p: [] };
      pad.drawing.strokes.push(stroke);
      pad.open = stroke;
    }
    for (const v of kept) pad.open.p.push(v);
    pad.points += kept.length / 2;
    this.follow(pad);
    return this.changed(playerId, pad);
  }
}

/** Same ink and width, and the same points as far as the shorter of the two goes. */
function sameSoFar(a: Stroke, b: Stroke): boolean {
  if (a.c !== b.c || a.w !== b.w) return false;
  const n = Math.min(a.p.length, b.p.length);
  for (let k = 0; k < n; k++) if (a.p[k] !== b.p[k]) return false;
  return true;
}

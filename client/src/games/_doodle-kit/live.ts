// Live drawings: one picture per player, built up on the host from the draw
// pad's live events, so the TV can show a drawing while it is being drawn and a
// game always has the latest picture, even from a player who never pressed Done.
//
// Used by: Sketch & Guess (the live whiteboard), and every drawing phase of
// Copycat and Doodle Telephone (through `drawingPhase`, so a time-out keeps
// what was drawn). The kit's draw screens turn `live` on for this.
//
// The pad (DrawPadPart with `live: true`) sends, in order:
//   stroke-start {c, w, x, y}   pen down: a new stroke with this ink and width
//   stroke-add {p}              more points for the open stroke
//   stroke-end                  pen up
//   undo                        the last stroke goes
//   clear                       every stroke goes
//   drawing {drawing}           Done: the whole picture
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
//   - the final `drawing` (Done, or a phone sending its whole picture after a
//     reconnect) is sanitised and replaces everything. The player is then
//     finished: later live events are ignored until `reset`.
// An `undo` that arrives twice cannot be told from two undos; the final
// `drawing` puts that right.
//
//   const live = new LiveDrawings({ aspect: 4 / 3 });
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
import type { GameInput, Player } from '../../sdk/types.ts';
import { blankDrawing, countPoints, drawingHeight } from './drawing.ts';
import { clampAspect, clampWidth, cleanPoints, isHexColor, sanitizeDrawing } from './sanitize.ts';

export interface LiveOptions {
  /** The pad's aspect, as given to the draw pad. Default 1. */
  aspect?: number;
  /** The pad's paper, as given to the draw pad. Default DRAW_PAD_PAPER. */
  bg?: string;
  /** Ink for a stroke whose start was lost before any ink was seen. Default the pad's first, DRAW_PAD_INKS[0]. */
  ink?: string;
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
    if (event.n === 'drawing') {
      const drawing = sanitizeDrawing(event.drawing, { bg: this.paper() });
      if (!drawing) return false;
      pad.drawing = drawing;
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
    if (pad.finished) return false;
    switch (event.n) {
      case 'stroke-start':
        return this.start(playerId, pad, event.c, event.w, event.x, event.y);
      case 'stroke-add':
        return this.add(playerId, pad, event.p);
      case 'stroke-end':
        pad.open = null;
        pad.lastAdd = null;
        return false;
      case 'undo': {
        pad.open = null;
        pad.lastAdd = null;
        const gone = pad.drawing.strokes.pop();
        if (!gone) return false;
        pad.points -= Math.floor(gone.p.length / 2);
        return this.changed(playerId, pad);
      }
      case 'clear':
        pad.open = null;
        pad.lastAdd = null;
        if (pad.drawing.strokes.length === 0) return false;
        pad.drawing.strokes = [];
        pad.points = 0;
        return this.changed(playerId, pad);
      default:
        return false;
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
   * have drawn nothing. This is the live object: it changes as events arrive,
   * so draw it each frame but `cloneDrawing` it to keep it.
   */
  drawing(playerId: PlayerId): Drawing {
    return this.pad(playerId).drawing;
  }

  /** True once the player's whole picture has arrived (Done). */
  finished(playerId: PlayerId): boolean {
    return this.pads.get(playerId)?.finished ?? false;
  }

  /** Goes up by one on every change to the player's picture: for caching a rendering. */
  version(playerId: PlayerId): number {
    return this.versions.get(playerId) ?? 0;
  }

  /** The pen on the stroke being drawn, or null while the pen is up. */
  tip(playerId: PlayerId): PenTip | null {
    const open = this.pads.get(playerId)?.open;
    if (!open || open.p.length < 2) return null;
    return { x: open.p[open.p.length - 2]!, y: open.p[open.p.length - 1]!, c: open.c, w: open.w };
  }

  /** Replaces a player's picture, e.g. to put back a saved one after a host refresh. Not finished. */
  set(playerId: PlayerId, drawing: Drawing): void {
    const pad = this.pad(playerId);
    pad.drawing = sanitizeDrawing(drawing, { bg: this.paper() }) ?? this.blank();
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

  private paper(): string {
    return isHexColor(this.options.bg) ? this.options.bg : DRAW_PAD_PAPER;
  }

  private blank(): Drawing {
    return blankDrawing(clampAspect(this.options.aspect ?? 1), this.paper());
  }

  private pad(playerId: PlayerId): Pad {
    let pad = this.pads.get(playerId);
    if (!pad) {
      pad = { drawing: this.blank(), open: null, lastAdd: null, ink: null, width: null, points: 0, finished: false, version: 0 };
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
    return this.changed(playerId, pad);
  }
}

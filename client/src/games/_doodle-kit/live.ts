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
//     ink and width (or `options.ink` and the median width); with no ink known
//     at all the points are dropped;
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

import type { Drawing, PartEvent, PartId } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { GameInput, Player } from '../../sdk/types.ts';

export interface LiveOptions {
  /** The pad's aspect, as given to the draw pad. Default 1. */
  aspect?: number;
  /**
   * The pad's paper, as given to the draw pad. Default: the paper of the first
   * finished drawing anyone sends, `''` until then (see drawing.ts).
   */
  bg?: string;
  /** Ink for a stroke whose start was lost before any ink was seen. Default: none (its points are dropped). */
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

/** Every player's picture so far, fed by draw-pad events. */
export class LiveDrawings {
  private readonly options: LiveOptions;

  constructor(options: LiveOptions = {}) {
    this.options = options;
  }

  /**
   * Feeds one event from a player's draw pad. Events that are not draw-pad
   * events are ignored. Returns true when that player's picture changed.
   */
  apply(playerId: PlayerId, event: PartEvent): boolean {
    throw new Error('doodle-kit: not built yet');
  }

  /**
   * Feeds every event of part `partId` through `ctx.input` (pass `ctx.input`).
   * `onChange` runs after each event that changed a picture, the final drawing
   * included. Returns a function that stops listening.
   */
  listen(input: GameInput, partId: PartId, onChange?: (player: Player, event: PartEvent) => void): () => void {
    throw new Error('doodle-kit: not built yet');
  }

  /**
   * The player's picture so far, the open stroke included; a blank page if they
   * have drawn nothing. This is the live object: it changes as events arrive,
   * so draw it each frame but `cloneDrawing` it to keep it.
   */
  drawing(playerId: PlayerId): Drawing {
    throw new Error('doodle-kit: not built yet');
  }

  /** True once the player's whole picture has arrived (Done). */
  finished(playerId: PlayerId): boolean {
    throw new Error('doodle-kit: not built yet');
  }

  /** Goes up by one on every change to the player's picture: for caching a rendering. */
  version(playerId: PlayerId): number {
    throw new Error('doodle-kit: not built yet');
  }

  /** The pen on the stroke being drawn, or null while the pen is up. */
  tip(playerId: PlayerId): PenTip | null {
    throw new Error('doodle-kit: not built yet');
  }

  /** Replaces a player's picture, e.g. to put back a saved one after a host refresh. Not finished. */
  set(playerId: PlayerId, drawing: Drawing): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** A blank page for one player, or for everyone: the next drawing starts. */
  reset(playerId?: PlayerId): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Forgets a player who left the game. */
  remove(playerId: PlayerId): void {
    throw new Error('doodle-kit: not built yet');
  }
}

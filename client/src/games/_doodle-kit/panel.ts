// The "who has finished" panel: what the TV shows during a private phase,
// when everyone is drawing or writing on their phone. A title of a word or two,
// a big clock, and every player's avatar; a tick lands on an avatar when that
// player is done. Never the drawings or the words themselves (PLAN 6.7).
//
// Used by: Copycat and Doodle Telephone in every drawing and writing phase
// (through `PrivatePhase`, which keeps it up to date), and Sketch & Guess for
// its feed of who has guessed (the `row` layout, ticks for correct guesses).
//
// Secrecy: it draws names, faces and ticks only, never a guess, a word or a
// picture, so it is safe for Sketch & Guess's feed of who got it.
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
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { clamp, ease, pulse } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player, Stage } from '../../sdk/types.ts';
import { playArea } from '../_platform-kit/camera.ts';
import { TAG_MIN, fitTagName, fontOf } from './sheet.ts';
import type { KitContext } from './types.ts';

/** Where a score strip of one row ends, with room to spare: no kit area starts above it. */
export const BELOW_HUD = 170;

/** How big the score strip gets: its cells, and the characters in its longest score (default 2, up to 99). */
export interface StripSize {
  players?: number;
  digits?: number;
}

/**
 * The safe area below the score strip, however many rows it wraps to for
 * `strip` (the platform kit's `playArea`): one row up to 10 players, two for
 * 11 and 12. Without `strip`, one row.
 */
export function belowHud(stage: Pick<Stage, 'safe'>, strip: StripSize = {}): Rect {
  const wrapped = strip.players === undefined ? 0 : playArea({ players: strip.players, digits: strip.digits }).y;
  const top = Math.max(stage.safe.y, BELOW_HUD, wrapped);
  return { x: stage.safe.x, y: top, w: stage.safe.w, h: stage.safe.y + stage.safe.h - top };
}

/** Each game's strip, fixed the first time the kit lays out under it. */
const strips = new WeakMap<object, StripSize>();

/**
 * The score strip the kit keeps clear of in this game. Default: as many cells
 * as `ctx.players` the first time it is asked, two digits. Set it before the
 * first frame when scores run to three digits, or the strip shows players who
 * have left. It stays the same for the whole game, so nothing jumps when a
 * player leaves.
 */
export function stripSize(ctx: Pick<KitContext, 'players'>, size?: StripSize): StripSize {
  if (size) strips.set(ctx, { players: size.players ?? ctx.players.length, digits: size.digits });
  let known = strips.get(ctx);
  if (!known) {
    known = { players: ctx.players.length };
    strips.set(ctx, known);
  }
  return known;
}

/**
 * Where the kit draws when not told otherwise: the safe area below this
 * game's score strip (`stripSize`). Pass it to anything you lay out yourself
 * so it lines up with the kit's own.
 */
export function boardArea(ctx: Pick<KitContext, 'players' | 'stage'>): Rect {
  return belowHud(ctx.stage, stripSize(ctx));
}

/** How long a tick takes to pop in, ms of game time. */
const TICK_MS = 320;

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
  private list: Player[];
  /** When each finished player was ticked, on the game clock. */
  private readonly done = new Map<PlayerId, number>();
  private title: string | null;
  private clock: { endsAt: number; totalMs: number } | null = null;

  constructor(ctx: KitContext, options: DonePanelOptions = {}) {
    this.ctx = ctx;
    this.list = [...(options.players ?? ctx.players)];
    this.title = options.title ?? null;
  }

  /** Who takes part, in the order to show them. Ticks of players still listed are kept. */
  setPlayers(players: readonly Player[]): void {
    this.list = [...players];
    for (const id of [...this.done.keys()]) if (!this.list.some((p) => p.id === id)) this.done.delete(id);
  }

  /** The words over the avatars; null for none. */
  setTitle(title: string | null): void {
    this.title = title;
  }

  /** Shows the big clock running out at `endsAt` (game clock); null hides it. */
  timer(spec: { endsAt: number; totalMs: number } | null): void {
    this.clock = spec ? { endsAt: spec.endsAt, totalMs: spec.totalMs } : null;
  }

  /** Ticks a player (or takes the tick away with `false`). */
  finish(playerId: PlayerId, finished = true): void {
    if (!finished) this.done.delete(playerId);
    else if (!this.done.has(playerId)) this.done.set(playerId, this.ctx.time.now());
  }

  isFinished(playerId: PlayerId): boolean {
    return this.done.has(playerId);
  }

  /** Everyone listed is ticked (true for nobody listed). */
  allFinished(): boolean {
    return this.list.every((p) => this.done.has(p.id));
  }

  /** Takes a player off the panel (they left). */
  remove(playerId: PlayerId): void {
    this.list = this.list.filter((p) => p.id !== playerId);
    this.done.delete(playerId);
  }

  /**
   * Draws the panel inside `area`: by default the safe area below the score
   * strip (`boardArea`). Call it from the game's `render`.
   */
  render(g: CanvasRenderingContext2D, area?: Rect, layout: PanelLayout = 'full'): void {
    const box = area ?? boardArea(this.ctx);
    if (layout === 'row') {
      this.drawRow(g, box);
      return;
    }
    const t = this.ctx.theme;
    let top = box.y;
    if (this.title) {
      const size = Math.min(84, box.h * 0.1);
      g.save();
      g.font = fontOf(t, size);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = t['on-bg'];
      g.fillText(this.title, box.x + box.w / 2, top + size * 0.62);
      g.restore();
      top += size * 1.3;
    }
    if (this.clock) {
      const radius = Math.min(118, box.h * 0.14);
      drawClock(g, t, box.x + box.w / 2, top + radius + 6, radius, this.clock, this.ctx.time.now());
      top += radius * 2 + 34;
    }
    this.drawGrid(g, { x: box.x, y: top, w: box.w, h: box.y + box.h - top });
  }

  // -------------------------------------------------------------------------

  private drawGrid(g: CanvasRenderingContext2D, box: Rect): void {
    const n = this.list.length;
    if (n === 0 || box.w <= 0 || box.h <= 0) return;
    let best = { size: 0, cols: 1 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const size = Math.min(box.w / cols / 1.3, box.h / rows / 1.62, 190);
      if (size > best.size) best = { size, cols };
    }
    const { size, cols } = best;
    const rows = Math.ceil(n / cols);
    const cellW = size * 1.3;
    const cellH = size * 1.62;
    const y0 = box.y + (box.h - rows * cellH) / 2;
    this.list.forEach((player, i) => {
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, n - row * cols);
      const col = i - row * cols;
      const x0 = box.x + (box.w - inRow * cellW) / 2;
      this.drawSeat(g, player, i, x0 + (col + 0.5) * cellW, y0 + row * cellH + size * 0.6, size, cellW);
    });
  }

  private drawRow(g: CanvasRenderingContext2D, box: Rect): void {
    const n = this.list.length;
    if (n === 0 || box.w <= 0 || box.h <= 0) return;
    const names = box.h >= 110;
    const size = Math.min(box.h * (names ? 0.6 : 0.84), box.w / n / 1.25, 140);
    // Spread along the box, up to a little air either side, so the names have room.
    const cellW = Math.max(size * 1.25, Math.min(box.w / n, size * 2.6));
    const x0 = box.x + (box.w - n * cellW) / 2;
    const cy = names ? box.y + size * 0.58 : box.y + box.h / 2;
    this.list.forEach((player, i) => this.drawSeat(g, player, i, x0 + (i + 0.5) * cellW, cy, size, names ? cellW : 0));
  }

  /**
   * One avatar: asleep while away, happy and ticked when done, bobbing gently
   * while at work. Its name tag under it, kept inside `room` (its seat's
   * width; 0 for no tag), the name cut short if it must be.
   */
  private drawSeat(g: CanvasRenderingContext2D, player: Player, index: number, x: number, y: number, size: number, room: number): void {
    const now = this.ctx.time.now();
    const doneAt = this.done.get(player.id);
    const done = doneAt !== undefined;
    const t = done ? clamp((now - doneAt) / TICK_MS, 0, 1) : 0;
    const bob = !done && player.connected ? Math.sin(now / 260 + index * 1.7) * size * 0.025 : 0;
    const squash = done ? pulse(t) * 0.12 : 0;
    this.ctx.drawAvatar(g, player, x, y + bob, size, {
      expression: !player.connected ? 'asleep' : done ? 'happy' : 'idle',
      scaleX: 1 + squash,
      scaleY: 1 - squash * 0.6,
      shadow: this.ctx.theme['world-shadow'],
    });
    if (done) drawTick(g, this.ctx.theme, x + size * 0.38, y - size * 0.3, size * 0.21 * ease.outBack(t));
    if (room <= 0) return;
    const scale = clamp(size / 150, TAG_MIN, 1.1);
    // A little air between neighbours' tags.
    const name = fitTagName(g, this.ctx.theme, player.name, scale, room - 10);
    if (name) this.ctx.hud.nameTag(g, name === player.name ? player : { ...player, name }, x, y + size * 0.68, { scale });
  }
}

/** A round badge with a check mark. */
export function drawTick(g: CanvasRenderingContext2D, theme: ThemeTokens, x: number, y: number, r: number): void {
  if (r <= 0.5) return;
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = theme.good;
  g.fill();
  g.lineWidth = Math.max(2, theme['outline-width']);
  g.strokeStyle = theme.outline;
  g.stroke();
  g.beginPath();
  g.moveTo(x - r * 0.45, y + r * 0.02);
  g.lineTo(x - r * 0.12, y + r * 0.34);
  g.lineTo(x + r * 0.46, y - r * 0.3);
  g.lineWidth = Math.max(2, r * 0.3);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = theme.surface;
  g.stroke();
  g.restore();
}

/** The big clock: a ring that drains, and the whole seconds left in the middle. */
function drawClock(g: CanvasRenderingContext2D, theme: ThemeTokens, x: number, y: number, r: number, clock: { endsAt: number; totalMs: number }, now: number): void {
  const left = Math.max(0, clock.endsAt - now);
  const share = clock.totalMs > 0 ? clamp(left / clock.totalMs, 0, 1) : 0;
  const seconds = Math.ceil(left / 1000);
  const ring = r * 0.2;
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = theme.surface;
  g.fill();
  g.lineWidth = Math.max(2, theme['outline-width']);
  g.strokeStyle = theme.outline;
  if (theme.glow > 0) {
    g.shadowBlur = theme.glow;
    g.shadowColor = theme.outline;
  }
  g.stroke();
  g.shadowBlur = 0;
  g.beginPath();
  g.arc(x, y, r - ring * 0.9, 0, Math.PI * 2);
  g.lineWidth = ring;
  g.strokeStyle = theme['surface-2'];
  g.stroke();
  if (share > 0) {
    g.beginPath();
    g.arc(x, y, r - ring * 0.9, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
    g.lineCap = 'round';
    g.strokeStyle = seconds <= 5 ? theme.bad : share <= 0.25 ? theme.warn : theme.good;
    g.stroke();
  }
  g.font = fontOf(theme, r * 0.78);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = theme.ink;
  g.fillText(String(seconds), x, y + r * 0.04);
  g.restore();
}

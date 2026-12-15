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
// A host refresh: the album keeps nothing. It is a new object with no place in
// the show and no likes or votes, so checkpoint what it needs and set it again:
// the chain it was on (`state().chain`, then `play(from)`) and every like and
// vote (`mark` each again; for a likes list, `likeScreen`'s `selected` too).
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
//       for (const p of ctx.players) ctx.controller.set(p, likeScreen({ options: entryOptions(chains[i]!, p.id, { ctx, known: (id) => everyone.get(id) }), timer }));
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
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { clamp, ease } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { boardArea } from './panel.ts';
import { replayDuration } from './replay.ts';
import { chainTitle } from './screens.ts';
import { TAG_MIN, drawSheet, drawTextCard, fitSheet, fitTagName, fontOf, tagWidth } from './sheet.ts';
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
  /**
   * The chain's title (`chainTitle`) where its first entry is out of sight:
   * over the flipbook's pages, and on each chain in the overview. Default true.
   */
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
  const at: number[] = [];
  let t = 0;
  chain.entries.forEach((entry, i) => {
    at.push(t);
    t += entryTime(entry, i, chain, options);
  });
  return { at, endsAt: t };
}

function entryTime(entry: ChainEntry, index: number, chain: Chain, options: Pick<AlbumOptions, 'style' | 'entryMs'>): number {
  const given = typeof options.entryMs === 'function' ? options.entryMs(entry, index, chain) : options.entryMs;
  if (typeof given === 'number' && Number.isFinite(given) && given >= 0) return given;
  if (options.style === 'flipbook') return entry.kind === 'text' ? FLIP_TEXT_MS : FLIP_MS;
  return entry.kind === 'text' ? REVEAL_TEXT_MS : REVEAL_DRAWING_MS;
}

export interface EntryStyle {
  /** Drawing replay progress, 0..1. Default 1. */
  progress?: number;
  /**
   * The author, drawn with their avatar and name tag; null for none. Default:
   * the entry's author, looked up with `ctx.player` (so nobody once they have left).
   */
  author?: Player | null;
  /**
   * Keep the band for the author's row under the sheet, drawn or not. Default:
   * when there is an author to draw or `marks`. In a grid of your own, pass
   * `entry.author !== null` so every sheet is the same size whether or not its
   * author is still known.
   */
  row?: boolean;
  /** Likes to show on it: who gave them. */
  marks?: readonly PlayerId[];
  tilt?: number;
  scale?: number;
  alpha?: number;
  seed?: number;
}

/**
 * Draws one entry as the album does, inside `area`: a drawing as a sheet
 * (drawSheet) or words as a card (drawTextCard), and under it, never over it, a
 * row with its author's avatar and name tag and, when it has marks, a heart
 * with a count. Returns the sheet or card's rectangle. For layouts of your own
 * (see `EntryStyle.row` for a grid).
 */
export function drawEntry(ctx: KitContext, g: CanvasRenderingContext2D, entry: ChainEntry, area: Rect, style: EntryStyle = {}): Rect {
  const t = ctx.theme;
  const author = style.author !== undefined ? style.author : entry.author !== null ? (ctx.player(entry.author) ?? null) : null;
  const marks = style.marks?.length ?? 0;
  const row = entryRow(area);
  const band = (style.row ?? (author !== null || marks > 0)) ? row.band : 0;
  const inner = { x: area.x, y: area.y, w: area.w, h: Math.max(1, area.h - band) };
  const scale = style.scale ?? 1;
  const alpha = clamp(style.alpha ?? 1, 0, 1);
  const look = { tilt: style.tilt, scale, alpha, seed: style.seed };
  const rect =
    entry.kind === 'drawing'
      ? drawSheet(g, t, entry.drawing, inner, { ...look, progress: style.progress ?? 1 })
      : drawTextCard(g, t, entry.text, fitSheet(TEXT_ASPECT, inner), { ...look, maxFont: clamp(inner.h * 0.2, 28, 84), minFont: 28 });
  if (band > 0 && alpha > 0.01 && (author || marks > 0)) drawEntryRow(ctx, g, rect, area, row, author, marks, scale, alpha);
  return rect;
}

/** Text cards are this shape (width / height), whatever space they are given. */
const TEXT_ASPECT = 4 / 3;

/** The row under an entry: the avatar's size, the band it needs, and the gap between the sheet and it. */
interface EntryRow {
  avatar: number;
  gap: number;
  band: number;
  tagScale: number;
}

function entryRow(area: Rect): EntryRow {
  const avatar = clamp(Math.min(area.w, area.h) * 0.2, 44, 120);
  // Clear of the sheet's drop shadow (drawSheet's: 2.5% of its shorter side).
  const gap = Math.max(6, Math.min(area.w, area.h) * 0.025) + 4;
  const tagScale = clamp(avatar / 80, TAG_MIN, 1);
  // The avatar's hat to its feet is about 0.9 of its size; a small avatar's tag
  // (42 tall at scale 1) or the likes (BADGE_MIN tall at least) can reach lower.
  return { avatar, gap, band: gap + Math.max(avatar * 0.92, avatar * 0.62 + 21 * tagScale, avatar * 0.62 + BADGE_MIN / 2 + 2), tagScale };
}

/** The smallest height of a likes or votes badge: its count is then 28 px. */
const BADGE_MIN = 46;

/**
 * The author's avatar, their name tag beside it and the likes after that, in a
 * row centred under `rect` and kept inside `area`. It grows in about the
 * sheet's centre with `scale`, as the sheet does.
 */
function drawEntryRow(
  ctx: KitContext,
  g: CanvasRenderingContext2D,
  rect: Rect,
  area: Rect,
  row: EntryRow,
  author: Player | null,
  marks: number,
  scale: number,
  alpha: number,
): void {
  const t = ctx.theme;
  const space = row.avatar * 0.1;
  const body = author ? row.avatar * 0.68 : 0;
  const badge = clamp(row.avatar * 0.62, BADGE_MIN, 64);
  const tagAt = (scale: number, name: string): number => tagWidth(g, t, name, scale);
  const parts = [body, author ? tagAt(row.tagScale, author.name) : 0, marks > 0 ? badgeWidth(g, t, badge, marks) : 0].filter((w) => w > 0);
  const natural = parts.reduce((sum, w) => sum + w, 0) + space * (parts.length - 1);
  // A row too wide for its cell shrinks rather than spill onto a neighbour, the
  // avatar and gaps first; the tag and the count stop at sizes that still read,
  // and the name gives way (an ellipsis) to whatever room is left.
  const fit = Math.min(1, area.w / Math.max(1, natural));
  const tagScale = Math.max(TAG_MIN, row.tagScale * fit);
  const badgeH = Math.max(BADGE_MIN, badge * fit);
  const badgeW = marks > 0 ? badgeWidth(g, t, badgeH, marks) : 0;
  const fixed = body * fit + badgeW + space * fit * (parts.length - 1);
  const name = author ? fitTagName(g, t, author.name, tagScale, area.w - fixed) : '';
  const tagW = name ? tagAt(tagScale, name) : 0;
  const width = fixed + tagW;
  const left = clamp(rect.x + rect.w / 2 - width / 2, area.x, Math.max(area.x, area.x + area.w - width));
  const mid = rect.y + rect.h + row.gap + row.avatar * 0.56 * fit;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const at = (x: number, y: number): [number, number] => [cx + (x - cx) * scale, cy + (y - cy) * scale];
  let x = left;
  if (author) {
    const [ax, ay] = at(x + (body * fit) / 2, mid);
    ctx.drawAvatar(g, author, ax, ay, row.avatar * fit * scale, { alpha, expression: author.connected ? 'happy' : 'asleep' });
    x += (body + space) * fit;
    if (name) {
      // The tag sits level with the avatar's body, a little below its centre.
      const [tx, ty] = at(x + tagW / 2, mid + row.avatar * 0.06 * fit);
      ctx.hud.nameTag(g, name === author.name ? author : { ...author, name }, tx, ty, { scale: tagScale * scale, alpha });
      x += tagW + space * fit;
    }
  }
  if (marks > 0) {
    const [bx, by] = at(x + badgeW, mid + row.avatar * 0.06 * fit - badgeH / 2);
    drawBadge(g, t, bx, by, badgeH * scale, marks, 'heart', alpha);
  }
}


/** How wide drawBadge draws a badge of height `h` with this count. */
function badgeWidth(g: CanvasRenderingContext2D, t: ThemeTokens, h: number, count: number): number {
  g.save();
  g.font = fontOf(t, h * 0.62);
  const w = h * 1.15 + g.measureText(String(count)).width + h * 0.35;
  g.restore();
  return w;
}
/** A new flipbook page slides in over this long, ms of game time. */
const FLIP_ANIM_MS = 260;
/** An entry pops in over this long. */
const POP_MS = 320;
/** The share of an entry's time its drawing takes to redraw, at most. */
const REPLAY_SHARE = 0.72;

/** A pill with a heart (likes) or a star (votes) and a count, its right edge at x and its top at y. */
function drawBadge(g: CanvasRenderingContext2D, t: ThemeTokens, right: number, top: number, h: number, count: number, kind: 'heart' | 'star', alpha = 1): void {
  const label = String(count);
  g.save();
  g.globalAlpha *= alpha;
  g.font = fontOf(t, h * 0.62);
  const w = h * 1.15 + g.measureText(label).width + h * 0.35;
  const x = right - w;
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, top, w, h, h / 2);
  else g.rect(x, top, w, h);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  const ix = x + h * 0.6;
  const iy = top + h / 2;
  if (kind === 'heart') heartPath(g, ix, iy, h * 0.58);
  else starPath(g, ix, iy, h * 0.34);
  g.fillStyle = kind === 'heart' ? t.bad : t.warn;
  g.fill();
  g.lineWidth = Math.max(1.5, t['outline-width'] * 0.6);
  g.stroke();
  g.fillStyle = t.ink;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(label, x + h * 1.05, iy + h * 0.03);
  g.restore();
}

function heartPath(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const s = size / 2;
  g.beginPath();
  g.moveTo(x, y + s * 0.85);
  g.bezierCurveTo(x - s * 1.25, y + s * 0.05, x - s * 0.95, y - s * 0.95, x, y - s * 0.35);
  g.bezierCurveTo(x + s * 0.95, y - s * 0.95, x + s * 1.25, y + s * 0.05, x, y + s * 0.85);
  g.closePath();
}

function starPath(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const d = i % 2 === 0 ? r : r * 0.48;
    g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  g.closePath();
}

/** Cells for `n` items in a box, as large as possible at roughly this shape (width / height). */
function gridCells(n: number, box: Rect, shape: number, gap: number): Rect[] {
  if (n <= 0) return [];
  let best = { size: 0, cols: 1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = (box.w - gap * (cols - 1)) / cols;
    const h = (box.h - gap * (rows - 1)) / rows;
    const size = Math.min(w / shape, h);
    if (size > best.size) best = { size, cols };
  }
  const cols = best.cols;
  const rows = Math.ceil(n / cols);
  const h = best.size;
  const w = h * shape;
  const top = box.y + (box.h - rows * h - (rows - 1) * gap) / 2;
  const cells: Rect[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, n - row * cols);
    const left = box.x + (box.w - inRow * w - (inRow - 1) * gap) / 2;
    cells.push({ x: left + (i - row * cols) * (w + gap), y: top + row * (h + gap), w, h });
  }
  return cells;
}

/** `r` with `d` taken off every side. */
function inset(r: Rect, d: number): Rect {
  return { x: r.x + d, y: r.y + d, w: Math.max(1, r.w - d * 2), h: Math.max(1, r.h - d * 2) };
}

/** A small steady turn for each page, so a spread looks laid out by hand. */
function tiltOf(chain: number, entry: number): number {
  const h = Math.sin((chain + 1) * 12.9898 + (entry + 1) * 78.233) * 43758.5453;
  return ((h - Math.floor(h)) - 0.5) * 0.05;
}

export class Album {
  readonly chains: readonly Chain[];
  private readonly ctx: KitContext;
  private readonly options: AlbumOptions;
  private phase: AlbumPhase = 'idle';
  /** The chain shown (kept in `done`, which goes on showing the last one). */
  private chain = -1;
  private shown = 0;
  /** When each entry of the chain appeared, game clock. */
  private appeared: number[] = [];
  private overviewAt = 0;
  /** When the chain started holding. */
  private heldAt = 0;
  /** Goes up whenever the album moves on, so timers from before can tell they are stale. */
  private epoch = 0;
  private cancels: (() => void)[] = [];
  private readonly markMap = new Map<string, PlayerId[]>();

  /**
   * `chains` are shown in this order. Nothing happens until `play` or
   * `overview`. Nothing is kept over a host refresh: see the header.
   */
  constructor(ctx: KitContext, chains: readonly Chain[], options: AlbumOptions) {
    this.ctx = ctx;
    this.chains = chains;
    this.options = options;
  }

  /** Plays from chain `from` (default 0): also how to carry on after a host refresh. */
  play(from = 0): void {
    const start = Math.max(0, Math.floor(from));
    if (start >= this.chains.length) {
      this.finishAll();
      return;
    }
    this.startChain(start);
  }

  /**
   * Moves on now: while entries are still appearing, shows the rest of the
   * chain at once and starts the hold; while holding, starts the next chain
   * (or finishes). Does nothing in other phases.
   */
  next(): void {
    if (this.phase === 'playing') {
      this.clearTimers();
      const epoch = ++this.epoch;
      const chain = this.chains[this.chain]!;
      const already = this.ctx.time.now() - 60_000;
      const first = this.shown;
      for (let k = first; k < chain.entries.length; k++) {
        this.reveal(k, k !== first, already);
        if (epoch !== this.epoch) return;
      }
      this.chainShown();
    } else if (this.phase === 'holding') {
      this.clearTimers();
      this.epoch += 1;
      this.advance();
    }
  }

  /** Stops playing and shows every chain at once, small, with its chain marks: the board to vote from. */
  overview(): void {
    this.clearTimers();
    this.epoch += 1;
    this.phase = 'overview';
    this.overviewAt = this.ctx.time.now();
  }

  state(): AlbumState {
    const on = this.phase === 'playing' || this.phase === 'holding';
    return { phase: this.phase, chain: on ? this.chain : -1, shown: on ? this.shown : 0 };
  }

  /**
   * Shows likes or votes: on entry `entry` of chain `chain`, or on the whole
   * chain when `entry` is null (votes, shown in the overview and the hold).
   * `by` replaces what was there; an empty list clears it.
   */
  mark(chain: number, entry: number | null, by: readonly PlayerId[]): void {
    const key = markKey(chain, entry);
    const unique = [...new Set(by)];
    if (unique.length === 0) this.markMap.delete(key);
    else this.markMap.set(key, unique);
  }

  /** The likes or votes last given to `mark` there. */
  marks(chain: number, entry: number | null): readonly PlayerId[] {
    return this.markMap.get(markKey(chain, entry)) ?? [];
  }

  /** Draws the album inside `area`: by default the safe area below the score strip. */
  render(g: CanvasRenderingContext2D, area?: Rect): void {
    const box = area ?? boardArea(this.ctx);
    switch (this.phase) {
      case 'idle':
        return;
      case 'overview':
        this.drawOverview(g, box);
        return;
      case 'playing':
        if (this.options.style === 'flipbook') this.drawFlipbook(g, box);
        else this.drawSpread(g, box, false);
        return;
      case 'holding':
      case 'done':
        if (this.chain >= 0) this.drawSpread(g, box, true);
        return;
    }
  }

  /** Cancels its timers. Call it from the game's `destroy`. */
  destroy(): void {
    this.clearTimers();
    this.epoch += 1;
  }

  // -------------------------------------------------------------------------
  // Sequencing
  // -------------------------------------------------------------------------

  private clearTimers(): void {
    for (const cancel of this.cancels) cancel();
    this.cancels = [];
  }

  private later(ms: number, fn: () => void): void {
    const epoch = this.epoch;
    this.cancels.push(
      this.ctx.time.after(ms, () => {
        if (epoch === this.epoch) fn();
      }),
    );
  }

  private startChain(index: number): void {
    this.clearTimers();
    const epoch = ++this.epoch;
    const chain = this.chains[index]!;
    this.phase = 'playing';
    this.chain = index;
    this.shown = 0;
    this.appeared = [];
    this.options.onChainStart?.(index);
    if (epoch !== this.epoch) return;
    const timeline = chainTimeline(chain, this.options);
    for (let k = 0; k < chain.entries.length; k++) {
      const at = timeline.at[k]!;
      if (at > 0) {
        this.later(at, () => this.reveal(k));
        continue;
      }
      this.reveal(k);
      if (epoch !== this.epoch) return;
    }
    if (timeline.endsAt > 0) this.later(timeline.endsAt, () => this.chainShown());
    else this.chainShown();
  }

  private reveal(k: number, quiet = false, at = this.ctx.time.now()): void {
    if (this.phase !== 'playing' || k < this.shown) return;
    for (let j = this.shown; j <= k; j++) this.appeared[j] = at;
    this.shown = k + 1;
    if (!quiet && this.options.sounds !== false) this.ctx.audio.sfx(this.options.style === 'flipbook' ? 'whoosh' : 'reveal');
    this.options.onEntry?.(this.chain, k);
  }

  private chainShown(): void {
    if (this.phase !== 'playing') return;
    const epoch = this.epoch;
    const chain = this.chains[this.chain]!;
    const now = this.ctx.time.now();
    for (let j = this.shown; j < chain.entries.length; j++) this.appeared[j] = now;
    this.shown = chain.entries.length;
    this.phase = 'holding';
    this.heldAt = now;
    if (this.options.style === 'flipbook' && this.options.sounds !== false) this.ctx.audio.sfx('reveal');
    this.options.onChainShown?.(this.chain);
    if (epoch !== this.epoch || this.phase !== 'holding') return;
    const hold = this.options.holdMs === undefined ? HOLD_MS : this.options.holdMs;
    if (hold !== null) this.later(Math.max(0, hold), () => this.advance());
  }

  private advance(): void {
    if (this.chain + 1 < this.chains.length) this.startChain(this.chain + 1);
    else this.finishAll();
  }

  private finishAll(): void {
    this.clearTimers();
    this.epoch += 1;
    this.phase = 'done';
    this.options.onDone?.();
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  private author(entry: ChainEntry): Player | null {
    if (entry.author === null) return null;
    return (this.options.player ? this.options.player(entry.author) : this.ctx.player(entry.author)) ?? null;
  }

  /** How far a drawing that appeared at `since` has been redrawn, given its entry's time. */
  private progressOf(entry: ChainEntry, index: number, since: number): number {
    if (entry.kind !== 'drawing') return 1;
    const replay = this.options.replay ?? this.options.style === 'reveal';
    if (!replay) return 1;
    const chain = this.chains[this.chain]!;
    const ms = Math.min(entryTime(entry, index, chain, this.options) * REPLAY_SHARE, replayDuration(entry.drawing));
    return ms <= 0 ? 1 : clamp((this.ctx.time.now() - since) / ms, 0, 1);
  }

  /** Every entry of the chain in a grid, in order: the reveal, and every hold. */
  private drawSpread(g: CanvasRenderingContext2D, box: Rect, complete: boolean): void {
    // `complete`: every entry is in (holding or done), so no empty slots.
    const chain = this.chains[this.chain];
    if (!chain) return;
    const t = this.ctx.theme;
    const now = this.ctx.time.now();
    const votes = this.marks(this.chain, null);
    let area = box;
    if (votes.length > 0) {
      drawBadge(g, t, box.x + box.w, box.y, 52, votes.length, 'star');
      area = { x: box.x, y: box.y + 64, w: box.w, h: box.h - 64 };
    }
    const cells = gridCells(chain.entries.length, area, 1.15, 28);
    chain.entries.forEach((entry, k) => {
      const cell = cells[k]!;
      if (!complete && k >= this.shown) {
        drawSlot(g, t, fitSheet(1, { x: cell.x, y: cell.y, w: cell.w, h: cell.h * 0.8 }));
        return;
      }
      const since = this.appeared[k] ?? now;
      // The flipbook's pages are laid out together when it ends, one after another.
      const popFrom = this.options.style === 'flipbook' ? this.heldAt + k * 70 : since;
      const pop = this.phase === 'done' ? 1 : clamp((now - popFrom) / POP_MS, 0, 1);
      drawEntry(this.ctx, g, entry, cell, {
        author: this.author(entry),
        row: entry.author !== null,
        progress: this.phase === 'done' ? 1 : this.progressOf(entry, k, since),
        marks: this.marks(this.chain, k),
        scale: 0.6 + 0.4 * ease.outBack(pop),
        alpha: Math.min(1, pop * 2),
        tilt: tiltOf(this.chain, k),
        seed: this.chain * 100 + k,
      });
    });
  }

  /** The flipbook: the newest page big, the one before it leaving, the pages so far in a strip. */
  private drawFlipbook(g: CanvasRenderingContext2D, box: Rect): void {
    const chain = this.chains[this.chain];
    if (!chain || this.shown === 0) return;
    const t = this.ctx.theme;
    const now = this.ctx.time.now();
    let top = box.y;
    const title = this.options.titles === false ? '' : chainTitle(chain);
    if (title && chain.entries[this.shown - 1]?.kind !== 'text') {
      const size = Math.min(56, box.h * 0.07);
      g.save();
      g.font = fontOf(t, size);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = t['on-bg'];
      g.fillText(title, box.x + box.w / 2, top + size * 0.6, box.w);
      g.restore();
      top += size * 1.35;
    }
    const stripH = Math.min(150, box.h * 0.19);
    const page = { x: box.x, y: top, w: box.w, h: box.y + box.h - stripH - 24 - top };

    // The strip: every page so far, the current one raised.
    const thumbs = gridCells(chain.entries.length, { x: box.x, y: box.y + box.h - stripH, w: box.w, h: stripH }, 1, 18);
    for (let k = 0; k < this.shown; k++) {
      const entry = chain.entries[k]!;
      const cell = thumbs[k]!;
      const current = k === this.shown - 1;
      // The others a little smaller, by their box rather than a scale, so their words stay 28 px.
      const box = current ? cell : inset(cell, cell.w * 0.04);
      if (entry.kind === 'drawing') drawSheet(g, t, entry.drawing, box, { scale: current ? 1.08 : 1, shadow: current, seed: k });
      else drawTextCard(g, t, entry.text, fitSheet(1, box), { scale: current ? 1.08 : 1, shadow: current, maxFont: 28, minFont: 28, seed: k });
    }

    const k = this.shown - 1;
    const since = this.appeared[k] ?? now;
    const flip = clamp((now - since) / FLIP_ANIM_MS, 0, 1);
    if (flip < 1 && k > 0) {
      const old = chain.entries[k - 1]!;
      drawEntry(this.ctx, g, old, { ...page, x: page.x - page.w * 0.14 * ease.inQuad(flip) }, {
        author: this.author(old),
        row: old.author !== null,
        alpha: 1 - flip,
        tilt: -0.1 * flip,
        seed: this.chain * 100 + k - 1,
      });
    }
    const entry = chain.entries[k]!;
    drawEntry(this.ctx, g, entry, { ...page, x: page.x + page.w * 0.16 * (1 - ease.outCubic(flip)) }, {
      author: this.author(entry),
      row: entry.author !== null,
      progress: this.progressOf(entry, k, since),
      marks: this.marks(this.chain, k),
      // Solid almost at once: a page landing on the pile, not a see-through one.
      alpha: Math.min(1, 0.35 + flip * 2.6),
      tilt: 0.12 * (1 - ease.outCubic(flip)),
      seed: this.chain * 100 + k,
    });
  }

  /** Every chain at once: its title, its first drawing and how it ended, and its votes. */
  private drawOverview(g: CanvasRenderingContext2D, box: Rect): void {
    const t = this.ctx.theme;
    const now = this.ctx.time.now();
    const cells = gridCells(this.chains.length, box, 1.5, 28);
    this.chains.forEach((chain, i) => {
      const cell = cells[i]!;
      const pop = clamp((now - this.overviewAt - i * 70) / POP_MS, 0, 1);
      if (pop <= 0) return;
      g.save();
      const cx = cell.x + cell.w / 2;
      const cy = cell.y + cell.h / 2;
      const scale = 0.6 + 0.4 * ease.outBack(pop);
      g.translate(cx, cy);
      g.scale(scale, scale);
      g.translate(-cx, -cy);
      g.globalAlpha *= Math.min(1, pop * 2);
      const title = this.options.titles === false ? '' : chainTitle(chain);
      // Room for two lines of 28 px words.
      const titleH = title ? clamp(cell.h * 0.34, 56, 100) : 0;
      if (title) drawTextCard(g, t, title, { x: cell.x, y: cell.y, w: cell.w, h: titleH }, { maxFont: 40, minFont: 28, shadow: false, seed: i });
      const body = { x: cell.x, y: cell.y + titleH + 12, w: cell.w, h: cell.h - titleH - 12 };
      const firstDrawing = chain.entries.findIndex((e) => e.kind === 'drawing');
      const last = chain.entries.length - 1;
      const shown = firstDrawing >= 0 && firstDrawing < last ? [firstDrawing, last] : last >= 0 ? [last] : [];
      const halves = gridCells(shown.length, body, 1, 20);
      shown.forEach((k, j) => {
        const entry = chain.entries[k]!;
        const cellK = halves[j]!;
        if (entry.kind === 'drawing') drawSheet(g, t, entry.drawing, cellK, { tilt: tiltOf(i, k), seed: i * 100 + k });
        else drawTextCard(g, t, entry.text, fitSheet(1, cellK), { tilt: tiltOf(i, k), maxFont: 32, minFont: 28, seed: i * 100 + k });
      });
      if (shown.length === 2) {
        const a = halves[0]!;
        const b = halves[1]!;
        drawArrow(g, t, (a.x + a.w + b.x) / 2, a.y + a.h / 2, Math.min(18, (b.x - a.x - a.w) * 0.45));
      }
      const votes = this.marks(i, null);
      if (votes.length > 0) drawBadge(g, t, cell.x + cell.w + 6, cell.y + titleH - 18, 48, votes.length, 'star');
      g.restore();
    });
  }
}

function markKey(chain: number, entry: number | null): string {
  return entry === null ? `${chain}:*` : `${chain}:${entry}`;
}

/** Where an entry is still to come: a faint dashed outline. */
function drawSlot(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect): void {
  g.save();
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(r.x, r.y, r.w, r.h, t['radius-m']);
  else g.rect(r.x, r.y, r.w, r.h);
  g.setLineDash?.([14, 12]);
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t['on-bg-soft'];
  g.globalAlpha *= 0.45;
  g.stroke();
  g.restore();
}

/** A small chevron pointing right: "became". */
function drawArrow(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number): void {
  if (size <= 2) return;
  g.save();
  g.beginPath();
  g.moveTo(x - size * 0.4, y - size * 0.8);
  g.lineTo(x + size * 0.45, y);
  g.lineTo(x - size * 0.4, y + size * 0.8);
  g.lineWidth = Math.max(3, size * 0.35);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = t['on-bg'];
  g.stroke();
  g.restore();
}

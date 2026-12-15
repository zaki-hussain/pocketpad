// Copycat's boards on the TV after the album: every chain at once to vote from
// (its prompt on a card, its first drawing and how it ended), then the same
// board with the votes each chain got. And the row of voters under the vote
// board: who has voted, never for what.
//
// Laid out here rather than by the doodle kit's overview so that every word is
// at least MIN_TEXT on the stage (PLAN 5.2) at twelve chains: each prompt
// card is measured in the theme's own font, wide enough for the longest word
// at that size and tall enough for the lines its prompt needs, and the
// drawings get what is left. Of every column count, and two shapes of cell
// (the card over the drawings, or beside them at one of a few widths), the one
// with the biggest drawings wins.
//
// Theme colours only; the drawings keep their own inks and paper (the
// players' art). Players are drawn with `ctx.drawAvatar` and the shared name
// tag, which is left off (faces only, with a count) when the tags would not
// fit side by side at MIN_TAG_SCALE.

import type { Drawing } from '../../../../shared/controller.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { clamp, ease } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawSheet, drawTextCard, drawTick, fontOf } from '../_doodle-kit/index.ts';
import type { KitContext } from '../_doodle-kit/index.ts';

/** Smallest type on the TV, stage px (PLAN 5.2). */
export const MIN_TEXT = 28;
/** The card's line height and padding, as the kit's text card has them (sheet.ts). */
const LINE_HEIGHT = 1.16;
/** Padding each side, at most (a tenth of the card's shorter side, for cards up to three lines). */
const CARD_PAD = 13;
/** A prompt may take this many lines on its card. */
const MAX_LINES = 3;

const GAP_X = 24;
const GAP_Y = 20;
/** Between a card and its drawings. */
const GAP_IN = 14;
/** Between the first drawing and the last, with the arrow in it. */
const ARROW_W = 34;
/** The votes badge, beside its card on the results board: its height, and the width kept for it (two digits). */
const BADGE_H = 52;
export const BADGE_W = 118;
/** Room over the top row for a badge taller than its card. */
export const BADGE_ROOM = 6;
/** Shares of its cell a card beside the drawings may take: a wider card needs fewer lines. */
const SIDE_CARD = [0.3, 0.36, 0.44, 0.52];
/** A board's chains pop in one after another. */
const POP_MS = 320;
const POP_STAGGER_MS = 60;

/** Width of a text at MIN_TEXT in the theme's display font. */
export type MeasureText = (text: string) => number;

export interface BoardCell {
  /** The whole cell. */
  cell: Rect;
  /** The prompt card. */
  card: Rect;
  /** Beside the card, on its right: room for the votes badge (results), or null. */
  badge: Rect | null;
  /** The first drawing, and the last. A chain of one drawing has both slots. */
  first: Rect;
  last: Rect;
}

/**
 * How many lines a prompt takes at MIN_TEXT in a line `width` wide (greedy,
 * between words, as the kit's card wraps), or null if a word is too long.
 */
export function linesFor(prompt: string, width: number, measure: MeasureText): number | null {
  let lines = 0;
  let line = '';
  for (const word of prompt.split(' ').filter((w) => w !== '')) {
    if (measure(word) > width) return null;
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > width) {
      lines += 1;
      line = word;
    } else line = next;
  }
  return lines + (line ? 1 : 0);
}

/** The height of a card with this many lines at MIN_TEXT (its padding is a tenth of its height each side). */
export function cardHeight(lines: number): number {
  return Math.ceil((Math.max(1, lines) * MIN_TEXT * LINE_HEIGHT) / 0.8) + 2;
}

/**
 * Cells for these prompts' chains in `area`, row by row, each row centred.
 * `aspect` is the drawings' width / height. `badge`: width kept on each card's
 * right for its votes (BADGE_W on the results board), so the badge never
 * covers the prompt. Empty if no layout keeps every prompt at MIN_TEXT within
 * MAX_LINES.
 */
export function boardLayout(prompts: readonly string[], area: Rect, aspect: number, measure: MeasureText, badge = 0): BoardCell[] {
  const n = prompts.length;
  if (n === 0) return [];
  const linesAt = new Map<number, number | null>();
  const maxLines = (cardW: number): number | null => {
    const key = Math.round(cardW);
    if (!linesAt.has(key)) {
      let most = 0;
      for (const p of prompts) {
        const lines = linesFor(p, cardW - badge - CARD_PAD * 2, measure);
        if (lines === null || lines > MAX_LINES) {
          most = -1;
          break;
        }
        most = Math.max(most, lines);
      }
      linesAt.set(key, most < 0 ? null : most);
    }
    return linesAt.get(key)!;
  };

  let best: { sheetH: number; cols: number; share: number; cardH: number } | null = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = (area.w - GAP_X * (cols - 1)) / cols;
    const h = (area.h - GAP_Y * (rows - 1)) / rows;
    // Share 1: the card over the drawings, as wide as the cell.
    for (const share of [1, ...SIDE_CARD]) {
      const side = share < 1;
      const cardW = w * share;
      const lines = maxLines(cardW);
      if (lines === null) continue;
      const cardH = cardHeight(lines);
      const sheetW = ((side ? w - cardW - GAP_IN : w) - ARROW_W) / 2;
      const sheetH = side ? (cardH > h ? 0 : Math.min(h, sheetW / aspect)) : Math.min(h - cardH - GAP_IN, sheetW / aspect);
      if (sheetH > 0 && (!best || sheetH > best.sheetH + 0.5)) best = { sheetH, cols, share, cardH };
    }
  }
  if (!best) return [];
  const { cols, share, cardH, sheetH } = best;
  const side = share < 1;
  const rows = Math.ceil(n / cols);
  const w = (area.w - GAP_X * (cols - 1)) / cols;
  const h = side ? Math.max(cardH, sheetH) : cardH + GAP_IN + sheetH;
  const top = area.y + (area.h - rows * h - (rows - 1) * GAP_Y) / 2;
  const cells: BoardCell[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, n - row * cols);
    const left = area.x + (area.w - inRow * w - (inRow - 1) * GAP_X) / 2;
    const cell = { x: left + (i - row * cols) * (w + GAP_X), y: top + row * (h + GAP_Y), w, h };
    const c = side ? sideCell(cell, cell.w * share, cardH, sheetH, aspect) : stackedCell(cell, cardH, sheetH, aspect);
    cells.push(badge > 0 ? withBadge(c, badge) : c);
  }
  return cells;
}

/** Takes `width` off the card's right for the votes badge. */
function withBadge(c: BoardCell, width: number): BoardCell {
  const card = { ...c.card, w: c.card.w - width };
  return { ...c, card, badge: { x: card.x + card.w, y: c.card.y, w: width, h: c.card.h } };
}

function stackedCell(cell: Rect, cardH: number, sheetH: number, aspect: number): BoardCell {
  const card = { x: cell.x, y: cell.y, w: cell.w, h: cardH };
  const sheetW = sheetH * aspect;
  const x = cell.x + (cell.w - sheetW * 2 - ARROW_W) / 2;
  const y = cell.y + cardH + GAP_IN;
  return { cell, card, badge: null, first: { x, y, w: sheetW, h: sheetH }, last: { x: x + sheetW + ARROW_W, y, w: sheetW, h: sheetH } };
}

function sideCell(cell: Rect, cardW: number, cardH: number, sheetH: number, aspect: number): BoardCell {
  const card = { x: cell.x, y: cell.y + (cell.h - cardH) / 2, w: cardW, h: cardH };
  const sheetW = sheetH * aspect;
  const x = cell.x + cardW + GAP_IN + (cell.w - cardW - GAP_IN - sheetW * 2 - ARROW_W) / 2;
  const y = cell.y + (cell.h - sheetH) / 2;
  return { cell, card, badge: null, first: { x, y, w: sheetW, h: sheetH }, last: { x: x + sheetW + ARROW_W, y, w: sheetW, h: sheetH } };
}

/** One chain on the board, as drawn. */
export interface BoardChain {
  prompt: string;
  first: Drawing | null;
  last: Drawing | null;
  /** Votes, once counted; null while voting. */
  votes: number | null;
}

/** Draws the board: each chain in its cell (see `boardLayout`), popping in one after another from `since` (game clock). */
export function drawBoard(g: CanvasRenderingContext2D, t: ThemeTokens, chains: readonly BoardChain[], cells: readonly BoardCell[], now: number, since: number): void {
  chains.forEach((chain, i) => {
    const c = cells[i];
    if (!c) return;
    const pop = clamp((now - since - i * POP_STAGGER_MS) / POP_MS, 0, 1);
    if (pop <= 0) return;
    g.save();
    const cx = c.cell.x + c.cell.w / 2;
    const cy = c.cell.y + c.cell.h / 2;
    const scale = 0.6 + 0.4 * ease.outBack(pop);
    g.translate(cx, cy);
    g.scale(scale, scale);
    g.translate(-cx, -cy);
    g.globalAlpha *= Math.min(1, pop * 2);
    drawTextCard(g, t, chain.prompt, c.card, { maxFont: 44, minFont: MIN_TEXT, shadow: false, seed: i });
    if (chain.first && chain.last && chain.first !== chain.last) {
      drawSheet(g, t, chain.first, c.first, { tilt: tilt(i, 0), seed: i * 100 });
      drawArrow(g, t, c.first.x + c.first.w + ARROW_W / 2, c.first.y + c.first.h / 2, ARROW_W * 0.5);
      drawSheet(g, t, chain.last, c.last, { tilt: tilt(i, 1), seed: i * 100 + 1 });
    } else {
      // One drawing: it takes both slots.
      const both = { x: c.first.x, y: c.first.y, w: c.last.x + c.last.w - c.first.x, h: c.first.h };
      drawSheet(g, t, chain.last ?? chain.first, both, { tilt: tilt(i, 1), seed: i * 100 + 1 });
    }
    if (chain.votes !== null && c.badge) drawVotes(g, t, c.badge, chain.votes);
    g.restore();
  });
}

/** A star with the number of votes, in the room beside the card, at its right. */
function drawVotes(g: CanvasRenderingContext2D, t: ThemeTokens, box: Rect, votes: number): void {
  const h = BADGE_H;
  const label = String(votes);
  g.save();
  g.font = fontOf(t, 36);
  const w = Math.min(box.w - 6, h * 1.02 + g.measureText(label).width + h * 0.38);
  const x = box.x + box.w - w;
  const y = box.y + box.h / 2 - h / 2;
  g.beginPath();
  g.roundRect(x, y, w, h, h / 2);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  starPath(g, x + h * 0.52, y + h / 2, h * 0.32);
  g.fillStyle = votes > 0 ? t.warn : t['surface-2'];
  g.fill();
  g.lineWidth = Math.max(1.5, t['outline-width'] * 0.6);
  g.stroke();
  g.fillStyle = t.ink;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(label, x + h * 1.02, y + h / 2 + 2);
  g.restore();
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

/** A chevron between the first drawing and the last: "became". */
function drawArrow(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number): void {
  g.save();
  g.beginPath();
  g.moveTo(x - size * 0.3, y - size * 0.6);
  g.lineTo(x + size * 0.3, y);
  g.lineTo(x - size * 0.3, y + size * 0.6);
  g.lineWidth = Math.max(3, size * 0.22);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = t['on-bg'];
  g.stroke();
  g.restore();
}

/** A small steady turn for each sheet, so the board looks laid out by hand. */
function tilt(chain: number, k: number): number {
  const h = Math.sin((chain + 1) * 12.9898 + (k + 1) * 78.233) * 43758.5453;
  return (h - Math.floor(h) - 0.5) * 0.05;
}

// ---------------------------------------------------------------------------
// The voters
// ---------------------------------------------------------------------------

/** Name tags no smaller than this: about 20 px type. */
export const MIN_TAG_SCALE = 0.72;
/** Largest tag tried. */
const MAX_TAG_SCALE = 0.9;
/** The shared name tag's type at scale 1, stage px, and its width over the text's (host/hud.ts). */
const TAG_FONT = 28;
const TAG_EXTRA = TAG_FONT * 1.1;
/** Between two tags. */
const TAG_GAP = 16;
/** The row's height: avatars with tags under them, or faces only. */
export const VOTERS_H = 150;
export const FACES_H = 120;
/** Room for the count after the faces. */
const COUNT_W = 170;

export interface VoterRowLayout {
  /** Centre of each avatar. */
  at: { x: number; y: number }[];
  size: number;
  /** Name tags under the avatars at this scale; null: faces only, with a count after them. */
  tagScale: number | null;
  count: { x: number; y: number } | null;
}

/**
 * The voters in one row across `area`: with their name tags when every tag
 * fits beside the others at MIN_TAG_SCALE or more (as large as fits, up to
 * MAX_TAG_SCALE), otherwise faces only and the number who have voted after
 * them. `nameWidth` measures a name at TAG_FONT.
 */
export function voterRowLayout(names: readonly string[], area: Rect, nameWidth: (name: string) => number): VoterRowLayout {
  const n = names.length;
  if (n === 0) return { at: [], size: 0, tagScale: null, count: null };
  const scale = tagScaleFor(names, area.w, nameWidth);
  if (scale !== null) {
    // The avatar's top is about 0.58 of its size over its centre; the tag's centre 0.68 under it.
    const tagH = TAG_FONT * 1.5 * scale;
    const size = Math.min(110, (area.h - tagH / 2 - 4) / 1.26);
    const widest = Math.max(...names.map(nameWidth));
    const cellW = Math.max(size * 1.2, (widest + TAG_EXTRA) * scale + TAG_GAP);
    const x0 = area.x + (area.w - cellW * n) / 2;
    const y = area.y + size * 0.58;
    return { at: names.map((_, i) => ({ x: x0 + (i + 0.5) * cellW, y })), size, tagScale: scale, count: null };
  }
  const size = Math.min(area.h * 0.84, (area.w - COUNT_W) / n / 1.15, 110);
  const cell = size * 1.15;
  const x0 = area.x + (area.w - COUNT_W - cell * n) / 2;
  const y = area.y + area.h / 2;
  return { at: names.map((_, i) => ({ x: x0 + (i + 0.5) * cell, y })), size, tagScale: null, count: { x: x0 + cell * n + COUNT_W / 2, y } };
}

/** The tag scale at which every tag fits side by side across `width`, or null below MIN_TAG_SCALE. */
function tagScaleFor(names: readonly string[], width: number, nameWidth: (name: string) => number): number | null {
  const widest = Math.max(...names.map(nameWidth));
  const fits = (width / names.length - TAG_GAP) / (widest + TAG_EXTRA);
  return fits >= MIN_TAG_SCALE ? Math.min(MAX_TAG_SCALE, fits) : null;
}

/** Whether these voters get name tags across `width` (the row needs VOTERS_H), or faces only (FACES_H). */
export function voterTagsFit(names: readonly string[], width: number, nameWidth: (name: string) => number): boolean {
  return names.length > 0 && tagScaleFor(names, width, nameWidth) !== null;
}

/** A name's width at TAG_FONT in the theme's display font, as the shared name tag sets it. */
export function nameMeasure(g: CanvasRenderingContext2D, t: ThemeTokens): (name: string) => number {
  return (name) => {
    g.save();
    g.font = fontOf(t, TAG_FONT);
    const w = g.measureText(name).width;
    g.restore();
    return w;
  };
}

/** Draws the voters: asleep while away, happy with a tick once voted. */
export function drawVoters(ctx: KitContext, g: CanvasRenderingContext2D, voters: readonly Player[], voted: (player: Player) => boolean, area: Rect): void {
  const t = ctx.theme;
  const layout = voterRowLayout(
    voters.map((p) => p.name),
    area,
    nameMeasure(g, t),
  );
  let votes = 0;
  voters.forEach((player, i) => {
    const at = layout.at[i]!;
    const done = voted(player);
    if (done) votes += 1;
    ctx.drawAvatar(g, player, at.x, at.y, layout.size, {
      expression: !player.connected ? 'asleep' : done ? 'happy' : 'idle',
      shadow: t['world-shadow'],
    });
    if (done) drawTick(g, t, at.x + layout.size * 0.38, at.y - layout.size * 0.3, layout.size * 0.21);
    if (layout.tagScale !== null) ctx.hud.nameTag(g, player, at.x, at.y + layout.size * 0.68, { scale: layout.tagScale });
  });
  if (layout.count) {
    g.save();
    g.font = fontOf(t, 52);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = t['on-bg'];
    g.fillText(`${votes}/${voters.length}`, layout.count.x, layout.count.y);
    g.restore();
  }
}

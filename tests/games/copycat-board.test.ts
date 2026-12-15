// Copycat's boards on the TV (board.ts): the vote and results boards keep every
// prompt at 28 px or more, whole words, at any number of chains and in a wide
// font too, with no two chains overlapping; the voters' row has name tags no
// smaller than 0.72 that never overlap, or faces only with a count.

import { describe, expect, it } from 'vitest';
import {
  BADGE_ROOM,
  BADGE_W,
  FACES_H,
  MIN_TAG_SCALE,
  MIN_TEXT,
  VOTERS_H,
  boardLayout,
  cardHeight,
  linesFor,
  voterRowLayout,
  voterTagsFit,
} from '../../client/src/games/copycat/board.ts';
import { BELOW_BANNER, PAD_ASPECT } from '../../client/src/games/copycat/host.ts';
import { COPYCAT_PROMPTS } from '../../client/src/games/_doodle-kit/words.ts';
import type { Rect } from '../../client/src/sdk/helpers.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';

const safe = safeArea();
const bottom = safe.y + safe.h;
/** The vote board over a row of faces, and the results board. */
const VOTE: Rect = { x: safe.x, y: BELOW_BANNER, w: safe.w, h: bottom - FACES_H - 14 - BELOW_BANNER };
const VOTE_TAGS: Rect = { x: safe.x, y: BELOW_BANNER, w: safe.w, h: bottom - VOTERS_H - 14 - BELOW_BANNER };
const RESULTS: Rect = { x: safe.x, y: BELOW_BANNER + BADGE_ROOM, w: safe.w, h: bottom - BELOW_BANNER - BADGE_ROOM };

/**
 * Type at MIN_TEXT. The themes' display fonts set the prompts at 0.45 to 0.6 em
 * a letter (Fredoka, Outfit, Kalam, the Arcade pixel font): a narrow one, and
 * one wider than any of them.
 */
const ROUND = (text: string): number => text.length * MIN_TEXT * 0.5;
const WIDE = (text: string): number => text.length * MIN_TEXT * 0.65;

/** The longest prompts first: the worst case for the cards. */
const longest = [...COPYCAT_PROMPTS].sort((a, b) => b.length - a.length || a.localeCompare(b));

const inside = (r: Rect, area: Rect): boolean => r.x >= area.x - 0.5 && r.y >= area.y - 0.5 && r.x + r.w <= area.x + area.w + 0.5 && r.y + r.h <= area.y + area.h + 0.5;
const apart = (a: Rect, b: Rect): boolean => a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5;

describe('Copycat board: prompts at 28 px', () => {
  for (const [font, measure] of [
    ['a rounded font', ROUND],
    ['a wide font', WIDE],
  ] as const) {
    for (const [name, area, badge] of [
      ['vote', VOTE, 0],
      ['vote over name tags', VOTE_TAGS, 0],
      ['results', RESULTS, BADGE_W],
    ] as const) {
      it(`fits every prompt whole on the ${name} board in ${font}, 3 to 12 chains`, () => {
        for (let n = 3; n <= 12; n++) {
          const prompts = longest.slice(0, n);
          const cells = boardLayout(prompts, area, PAD_ASPECT, measure, badge);
          expect(cells).toHaveLength(n);
          cells.forEach((c, i) => {
            expect(inside(c.cell, area)).toBe(true);
            for (const part of [c.card, c.first, c.last]) expect(inside(part, c.cell)).toBe(true);
            // The votes have room of their own beside the card, never over the prompt.
            if (badge) {
              expect(c.badge).toMatchObject({ w: BADGE_W, x: c.card.x + c.card.w });
              expect(inside(c.badge!, c.cell)).toBe(true);
            } else expect(c.badge).toBeNull();
            // The card holds its prompt at MIN_TEXT, between words, in at most three lines.
            const lines = linesFor(prompts[i]!, c.card.w - 26, measure);
            expect(lines).not.toBeNull();
            expect(lines!).toBeLessThanOrEqual(3);
            expect(c.card.h).toBeGreaterThanOrEqual(cardHeight(lines!) - 0.5);
            // Drawings big enough to read, in the pad's shape.
            expect(c.first.h).toBeGreaterThan(measure === ROUND ? 85 : 75);
            expect(c.first.w / c.first.h).toBeCloseTo(PAD_ASPECT, 3);
            for (let j = 0; j < i; j++) expect(apart(c.cell, cells[j]!.cell)).toBe(true);
          });
        }
      });
    }
  }

  it('gives a few chains big drawings', () => {
    const cells = boardLayout(longest.slice(0, 3), VOTE_TAGS, PAD_ASPECT, ROUND);
    expect(cells[0]!.first.h).toBeGreaterThan(200);
  });

  it('stays clear of the banners: the boards start below them', () => {
    // The HUD's banners: from y 196, at least 92 tall, plus their lift.
    expect(BELOW_BANNER).toBeGreaterThanOrEqual(196 + 92 + 12);
    for (const area of [VOTE, RESULTS]) for (const c of boardLayout(longest.slice(0, 12), area, PAD_ASPECT, ROUND)) expect(c.cell.y).toBeGreaterThanOrEqual(BELOW_BANNER);
  });
});

describe('Copycat board: the voters', () => {
  const nameWidth = (name: string): number => name.length * 28 * 0.62;
  const tagRect = (x: number, y: number, name: string, scale: number): Rect => {
    const w = (nameWidth(name) + 28 * 1.1) * scale;
    const h = 28 * 1.5 * scale;
    return { x: x - w / 2, y: y - h / 2, w, h };
  };
  const ROW: Rect = { x: safe.x, y: bottom - VOTERS_H, w: safe.w, h: VOTERS_H };

  it('names a few voters with tags of 0.72 or more that never overlap', () => {
    for (const names of [
      ['Ana', 'Ben', 'MMMMMMMMMMMM'],
      ['Wilhelmina W', 'Christopher', 'Bartholomew', 'Gwendolyn M', 'Maximilian'],
    ]) {
      expect(voterTagsFit(names, ROW.w, nameWidth)).toBe(true);
      const row = voterRowLayout(names, ROW, nameWidth);
      expect(row.tagScale).not.toBeNull();
      expect(row.tagScale!).toBeGreaterThanOrEqual(MIN_TAG_SCALE);
      const tags = names.map((name, i) => tagRect(row.at[i]!.x, row.at[i]!.y + row.size * 0.68, name, row.tagScale!));
      tags.forEach((tag, i) => {
        expect(inside(tag, ROW)).toBe(true);
        for (let j = 0; j < i; j++) expect(apart(tag, tags[j]!)).toBe(true);
      });
    }
  });

  it('shows a full room as faces only, with a count, none overlapping', () => {
    const names = ['Ana', 'Ben', 'MMMMMMMMMMMM', 'Wilhelmina W', 'Christopher', 'Bartholomew', 'Jo', 'Gwendolyn M', 'Kit', 'Maximilian', 'Anastasia', 'Zed'];
    expect(voterTagsFit(names, ROW.w, nameWidth)).toBe(false);
    const area = { x: safe.x, y: bottom - FACES_H, w: safe.w, h: FACES_H };
    const row = voterRowLayout(names, area, nameWidth);
    expect(row.tagScale).toBeNull();
    expect(row.count).not.toBeNull();
    for (let i = 1; i < row.at.length; i++) expect(row.at[i]!.x - row.at[i - 1]!.x).toBeGreaterThanOrEqual(row.size);
    expect(row.count!.x - row.at.at(-1)!.x).toBeGreaterThan(row.size / 2 + 60);
    expect(row.count!.x + 80).toBeLessThanOrEqual(area.x + area.w);
  });
});

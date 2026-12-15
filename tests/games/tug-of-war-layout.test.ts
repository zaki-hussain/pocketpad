// Tug of War's TV layout (client/src/games/tug-of-war/layout.ts): at every head
// count and wherever the marker is, out to the victory heave, everyone and every
// name tag stays inside the safe area, no two tags touch, and a sunk player's
// face stays out of the mud. The game's own frames are checked in tug-of-war.test.ts.

import { describe, expect, it } from 'vitest';

import { CENTRE_X, GROUND_Y, MUD_DROP, PIT_HALF } from '../../client/src/games/tug-of-war/art.ts';
import {
  FACE_LOW,
  HEAVE_TO,
  TAG_SCALES,
  avatarSize,
  backReach,
  planTags,
  sinkDepth,
  spacing,
  standX,
  tagHeight,
  tagWidth,
  tagX,
  tagY,
} from '../../client/src/games/tug-of-war/layout.ts';
import type { Side, TagSpot } from '../../client/src/games/tug-of-war/layout.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';

const safe = safeArea();
const right = safe.x + safe.w;
const bottom = safe.y + safe.h;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Every tag's box with the marker at `marker`, for teams of `a` and `b` with these tag widths. */
function tagBoxes(a: number, b: number, widths: (side: Side, rank: number) => number, marker: number): Box[] {
  const per = Math.max(a, b);
  const size = avatarSize(per);
  const spots: TagSpot[] = [];
  for (const [side, n] of [
    [1, a],
    [2, b],
  ] as const) {
    for (let rank = 0; rank < n; rank++) spots.push({ side, rank, width: widths(side, rank) });
  }
  const backTag = Math.max(...spots.filter((s) => s.rank === (s.side === 1 ? a : b) - 1).map((s) => s.width / 2));
  const gap = spacing(per, safe, backTag);
  const { rows, scale } = planTags(spots, size, gap, safe);
  return spots.map((s) => {
    const w = s.width * scale;
    const x = tagX(standX(s.side, s.rank, marker, size, gap), s.width, scale, safe);
    const y = tagY(s.rank % rows, scale);
    const h = tagHeight(scale);
    return { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
  });
}

const touch = (p: Box, q: Box): boolean => p.left < q.right + 1 && q.left < p.right + 1 && p.top < q.bottom + 1 && q.top < p.bottom + 1;

/** The marker from one heave to the other. */
const markers = Array.from({ length: 119 }, (_, i) => -HEAVE_TO + (i * 2 * HEAVE_TO) / 118);
const teams: [number, number][] = [];
for (let n = 2; n <= 12; n++) teams.push([Math.floor(n / 2), Math.ceil(n / 2)]);

/** Tag widths at scale 1: short names, twelve wide letters (Fredoka's 28 px "W" is about 22 px), and a mix. */
const NAMES: [string, (side: Side, rank: number) => number][] = [
  ['short names', () => tagWidth(3 * 16)],
  ['twelve letters each', () => tagWidth(12 * 15)],
  ['twelve wide letters each', () => tagWidth(12 * 22)],
  ['mixed', (side, rank) => tagWidth(((rank * 7 + side * 3) % 12) * 16 + 32)],
];

describe('Tug of War layout', () => {
  it('keeps every player inside the safe area, out to the victory heave', () => {
    for (let per = 1; per <= 6; per++) {
      const size = avatarSize(per);
      for (const backTag of [0, tagWidth(12 * 22) / 2]) {
        const gap = spacing(per, safe, backTag);
        expect(gap).toBeGreaterThan(per > 1 ? size * 0.4 : -1);
        for (const marker of [-HEAVE_TO, HEAVE_TO]) {
          const back = per - 1;
          expect(standX(1, back, marker, size, gap) - Math.max(backReach(size), backTag)).toBeGreaterThanOrEqual(safe.x);
          expect(standX(2, back, marker, size, gap) + Math.max(backReach(size), backTag)).toBeLessThanOrEqual(right);
        }
      }
    }
  });

  for (const [label, widths] of NAMES) {
    it(`keeps every tag inside the safe area and clear of the others, with ${label}`, () => {
      for (const [a, b] of teams) {
        for (const marker of markers) {
          const boxes = tagBoxes(a, b, widths, marker);
          for (const box of boxes) {
            expect(box.left, `${a}v${b} at ${marker.toFixed(2)}`).toBeGreaterThanOrEqual(safe.x);
            expect(box.right, `${a}v${b} at ${marker.toFixed(2)}`).toBeLessThanOrEqual(right);
            expect(box.top).toBeGreaterThan(GROUND_Y + MUD_DROP);
            expect(box.bottom, `${a}v${b}`).toBeLessThanOrEqual(bottom);
          }
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) expect(touch(boxes[i]!, boxes[j]!), `${a}v${b} at ${marker.toFixed(2)}: tags ${i} and ${j}`).toBe(false);
          }
        }
      }
    });
  }

  it('shrinks tags only when long names crowd them, never below the smallest size', () => {
    const size = avatarSize(6);
    const gap = spacing(6, safe, 0);
    const spots = (width: number): TagSpot[] => [1, 2].flatMap((side) => Array.from({ length: 6 }, (_, rank) => ({ side: side as Side, rank, width })));
    expect(planTags(spots(tagWidth(48)), size, gap, safe).scale).toBe(1);
    expect(planTags(spots(tagWidth(12 * 22)), size, gap, safe).scale).toBeGreaterThanOrEqual(TAG_SCALES.at(-1)!);
    // Two short names a side fit on one row.
    expect(planTags([1, 2].flatMap((side) => [0, 1].map((rank) => ({ side: side as Side, rank, width: tagWidth(48) }))), avatarSize(2), spacing(2, safe), safe).rows).toBe(1);
  });

  it('sinks a player in the mud up to their face, never over it', () => {
    for (let per = 1; per <= 6; per++) {
      const size = avatarSize(per);
      const ropeY = GROUND_Y - size * 0.33;
      const deepest = sinkDepth(1, size, ropeY);
      // Deep enough to read as stuck: at least a quarter of their size.
      expect(deepest).toBeGreaterThan(size * 0.25);
      expect(ropeY + deepest + FACE_LOW * size).toBeLessThanOrEqual(GROUND_Y + MUD_DROP + 1e-9);
      expect(sinkDepth(0, size, ropeY)).toBe(0);
    }
    // The first row of tags starts under the mud's surface, so it never covers a face.
    expect(tagY(0, 1) - tagHeight(1) / 2).toBeGreaterThan(GROUND_Y + MUD_DROP);
    expect(PIT_HALF).toBeLessThan(CENTRE_X);
  });
});

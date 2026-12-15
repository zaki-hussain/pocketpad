// Mafia's TV scenery: the town square by day and by night, where the players
// sit, and the library card. Theme tokens only.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';

/** The circle of players: an ellipse round the middle of the stage, clear of the top corners. */
export const RING = { x: 960, y: 582, rx: 700, ry: 318 } as const;

export interface Seat {
  x: number;
  y: number;
}

/** Where `count` players sit, clockwise from the top. */
export function seatPositions(count: number): Seat[] {
  return Array.from({ length: count }, (_, i) => {
    const a = -Math.PI / 2 + (TAU * i) / Math.max(1, count);
    return { x: RING.x + Math.cos(a) * RING.rx, y: RING.y + Math.sin(a) * RING.ry };
  });
}

/** Avatar size for a circle of `count`: big in a small room, smaller when it is full. */
export function seatSize(count: number): number {
  return count <= 6 ? 150 : count <= 9 ? 132 : 116;
}

/** The cast in a row along the bottom, for the end replay. */
const LINEUP_Y = 900;
const lineupSpacing = (count: number): number => Math.min(200, 1680 / Math.max(1, count));

export function lineupPositions(count: number): Seat[] {
  const spacing = lineupSpacing(count);
  return Array.from({ length: count }, (_, i) => ({ x: RING.x + (i - (count - 1) / 2) * spacing, y: LINEUP_Y }));
}

export function lineupSize(count: number): number {
  return Math.min(seatSize(count), lineupSpacing(count) * 0.72);
}

/** A spot a fraction `k` of the way from a seat towards the middle. */
export function towardsMiddle(seat: Seat, k: number): Seat {
  return { x: seat.x + (RING.x - seat.x) * k, y: seat.y + (RING.y - seat.y) * k };
}

// --- The vote reveal ---

/** A rectangle on the stage, by its centre and size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A voter's face in the reveal, and the spacing of a group's faces. */
export const MINI = 54;
const FACE_STEP = MINI + 4;
const ROW_STEP = MINI + 2;
/** Seats whose place on the ring is at least this far round to the top or bottom (the sine of its angle) push groups up or down; the rest push across. */
const UPRIGHT = 0.75;
const PER_ROW = 4;
/** Between a group's faces and its count. */
const GAP = 10;
/** The cross that marks the Nobody group, a badge's size. */
const CROSS = 60;
const COUNT_H = 64;
/** The count's pill: 44 px digits with 16 px either side, never narrower than it is tall. */
export function countWidth(n: number): number {
  return Math.max(COUNT_H, 32 + String(n).length * 28);
}
/** How far apart two groups, or a group and a seat, are kept. */
const CLEAR = 14;
/** Where the reveal may draw: inside the TV's safe area. */
const BOUNDS = { left: 110, right: 1810, top: 70, bottom: 1010 } as const;

/** A name tag's width, near enough (the shared tag: 28 px display type), for keeping the reveal off it. */
export function tagWidth(name: string, scale: number): number {
  return (31 + name.length * 17) * scale;
}

/**
 * Everything drawn at a seat while the votes show: the avatar, the badge on its
 * corner, and the name tag under it (`tagWidth` wide).
 */
export function seatBox(seat: Seat, size: number, tagWidth: number): Box {
  const left = seat.x - Math.max(size / 2, tagWidth / 2);
  const right = seat.x + Math.max(size * 0.38 + 32, tagWidth / 2);
  const top = seat.y - size / 2 - 8;
  const bottom = seat.y + size * 0.66 + 24;
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
}

/** The votes for one choice: a player's seat, or null for Nobody. */
export interface VoteGroup {
  choice: string;
  seat: Seat | null;
  voters: number;
}

/** Where one group goes: its faces in rows, its count right after them, and Nobody's cross before them. */
export interface VoteSpot {
  choice: string;
  box: Box;
  faces: Seat[];
  count: Seat;
  cross: Seat | null;
}

function overlap(a: Box, b: Box, clear: number): { x: number; y: number } | null {
  const x = (a.w + b.w) / 2 + clear - Math.abs(a.x - b.x);
  const y = (a.h + b.h) / 2 + clear - Math.abs(a.y - b.y);
  return x > 0 && y > 0 ? { x, y } : null;
}

/**
 * Lays out the day's votes: each group of faces in front of whoever they were
 * for (Nobody's in the middle), the count right beside its own faces, and every
 * group clear of the others and of every seat (`seats`, from seatBox).
 */
export function voteLayout(groups: readonly VoteGroup[], seats: readonly Box[]): VoteSpot[] {
  const boxes = groups.map((group) => {
    const cols = Math.min(PER_ROW, group.voters);
    const rows = Math.ceil(group.voters / PER_ROW);
    const facesW = cols * FACE_STEP - 4;
    const w = (group.seat ? 0 : CROSS + GAP) + facesW + GAP + countWidth(group.voters);
    const h = Math.max(COUNT_H, rows * ROW_STEP - 2);
    const at = group.seat ? towardsMiddle(group.seat, 0.25) : { x: RING.x, y: RING.y };
    return { x: at.x, y: at.y, w, h };
  });
  // Push apart whatever overlaps, a little at a time, until nothing does.
  for (let round = 0; round < 200; round++) {
    let moved = false;
    for (const box of boxes) {
      for (const seat of seats) {
        const o = overlap(box, seat, CLEAR);
        if (!o) continue;
        moved = true;
        // Off a seat towards the middle of the square, straight down from a seat along
        // the top, straight up from one along the bottom, straight across from one at
        // the sides: a slanting push would slide a group along the ring towards a
        // neighbour. Every such push is towards the middle, so seats never trade a
        // group back and forth. A group on a seat's far side slants towards the middle.
        const dx = RING.x - seat.x;
        const dy = RING.y - seat.y;
        const upright = Math.abs(dy / RING.ry) > UPRIGHT * Math.hypot(dx / RING.rx, dy / RING.ry);
        if (upright && Math.sign(box.y - seat.y) !== -Math.sign(dy)) {
          box.y += Math.sign(dy) * (Math.min(o.y, 240) + 0.5);
        } else if (!upright && Math.sign(box.x - seat.x) !== -Math.sign(dx)) {
          box.x += Math.sign(dx) * (Math.min(o.x, 240) + 0.5);
        } else {
          const length = Math.hypot(dx, dy) || 1;
          const d = Math.min(Math.max(o.x, o.y), 240) + 0.5;
          box.x += (dx / length) * d;
          box.y += (dy / length) * d;
        }
      }
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const o = overlap(a, b, CLEAR);
        if (!o) continue;
        moved = true;
        if (o.x < o.y) {
          const d = (a.x === b.x ? (i < j ? -1 : 1) : Math.sign(a.x - b.x)) * (o.x / 2 + 0.5);
          a.x += d;
          b.x -= d;
        } else {
          const d = (a.y === b.y ? (i < j ? -1 : 1) : Math.sign(a.y - b.y)) * (o.y / 2 + 0.5);
          a.y += d;
          b.y -= d;
        }
      }
    }
    for (const box of boxes) {
      box.x = Math.min(BOUNDS.right - box.w / 2, Math.max(BOUNDS.left + box.w / 2, box.x));
      box.y = Math.min(BOUNDS.bottom - box.h / 2, Math.max(BOUNDS.top + box.h / 2, box.y));
    }
    if (!moved) break;
  }
  return groups.map((group, i) => {
    const box = boxes[i]!;
    const left = box.x - box.w / 2;
    const cross = group.seat ? null : { x: left + CROSS / 2, y: box.y };
    const facesLeft = left + (group.seat ? 0 : CROSS + GAP);
    const cols = Math.min(PER_ROW, group.voters);
    const rows = Math.ceil(group.voters / PER_ROW);
    const top = box.y - ((rows - 1) * ROW_STEP) / 2;
    const faces = Array.from({ length: group.voters }, (_, k) => {
      const row = Math.floor(k / PER_ROW);
      const inRow = Math.min(PER_ROW, group.voters - row * PER_ROW);
      // A short last row sits in the middle of the block.
      const shift = ((cols - inRow) * FACE_STEP) / 2;
      return { x: facesLeft + MINI / 2 + shift + (k % PER_ROW) * FACE_STEP, y: top + row * ROW_STEP };
    });
    const count = { x: facesLeft + cols * FACE_STEP - 4 + GAP + countWidth(group.voters) / 2, y: box.y };
    return { choice: group.choice, box: { ...box }, faces, count, cross };
  });
}

/** Fixed star positions, the same every frame. */
const STARS = Array.from({ length: 46 }, (_, i) => {
  const a = Math.sin(i * 12.9898) * 43758.5453;
  const b = Math.sin(i * 78.233) * 12543.123;
  return { x: (a - Math.floor(a)) * 1920, y: (b - Math.floor(b)) * 1080, r: 2 + (i % 3), phase: i * 0.7 };
});

const MOON = { x: 230, y: 190, r: 62 };

/**
 * The square by day (`night` 0) or by night (1), or a blend while the sun goes
 * down or comes up. `time` (ms) makes the stars twinkle.
 */
export function drawScene(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, height: number, night: number, time: number): void {
  // Day: a warm square under a sun.
  if (night < 1) {
    g.fillStyle = t['world-ground'];
    g.fillRect(0, 0, width, height);
    drawSun(g, t, MOON.x, MOON.y, MOON.r, time);
  }
  // Night: the dark sky over it, with stars and the moon where the sun was.
  if (night > 0) {
    g.save();
    g.globalAlpha = night;
    const sky = g.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, t.bg);
    sky.addColorStop(1, t['bg-2']);
    g.fillStyle = sky;
    g.fillRect(0, 0, width, height);
    g.fillStyle = t['on-bg'];
    for (const s of STARS) {
      g.globalAlpha = night * (0.35 + 0.35 * Math.sin(time / 900 + s.phase));
      g.beginPath();
      g.arc(s.x, s.y, s.r, 0, TAU);
      g.fill();
    }
    g.globalAlpha = night;
    drawMoon(g, t, MOON.x, MOON.y, MOON.r);
    g.restore();
  }
  drawSquare(g, t, night);
}

/** The round square the players stand around. */
function drawSquare(g: CanvasRenderingContext2D, t: ThemeTokens, night: number): void {
  g.save();
  g.beginPath();
  g.ellipse(RING.x, RING.y + 12, RING.rx - 110, RING.ry - 70, 0, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 1 - night * 0.82;
  g.fill();
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t['world-line'];
  g.globalAlpha = 0.6 * (1 - night) + 0.18 * night;
  g.stroke();
  g.restore();
}

function drawSun(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, time: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(time / 12_000);
  g.strokeStyle = t.warn;
  g.lineWidth = r * 0.16;
  g.lineCap = 'round';
  for (let i = 0; i < 10; i++) {
    const a = (TAU * i) / 10;
    g.beginPath();
    g.moveTo(Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.3);
    g.lineTo(Math.cos(a) * r * 1.62, Math.sin(a) * r * 1.62);
    g.stroke();
  }
  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

function drawMoon(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number): void {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['on-bg'];
  g.fill();
  // The shadow side, in the sky's own colour, makes the crescent.
  g.beginPath();
  g.arc(x + r * 0.42, y - r * 0.22, r * 0.86, 0, TAU);
  g.fillStyle = t.bg;
  g.fill();
}

/** The library card (a wide strip): a sleeping town under the moon, and one pair of eyes open. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  const sky = g.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, t.bg);
  sky.addColorStop(1, t['bg-2']);
  g.fillStyle = sky;
  g.fillRect(0, 0, width, height);
  g.save();
  g.fillStyle = t['on-bg'];
  for (const s of STARS) {
    g.globalAlpha = 0.25 + 0.4 * ((s.phase * 7) % 1);
    g.beginPath();
    g.arc((s.x / 1920) * width, (s.y / 1080) * height, s.r * 0.6, 0, TAU);
    g.fill();
  }
  g.restore();
  drawMoon(g, t, height * 0.62, height * 0.42, height * 0.2);
  g.save();
  g.beginPath();
  g.ellipse(width * 0.6, height * 1.08, width * 0.38, height * 0.42, 0, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 0.22;
  g.fill();
  g.restore();
  const sleepers = [
    { color: 'sky', body: 'round', face: 'dots', extra: 'none', open: false },
    { color: 'tangerine', body: 'bean', face: 'beam', extra: 'cap', open: false },
    { color: 'cherry', body: 'drop', face: 'cheeky', extra: 'none', open: true },
    { color: 'lime', body: 'round', face: 'wide', extra: 'none', open: false },
    { color: 'grape', body: 'bean', face: 'dots', extra: 'none', open: false },
  ] as const;
  const size = height * 0.6;
  sleepers.forEach((s, i) => {
    const x = width * (0.34 + i * 0.13);
    const y = height * (0.6 + (i % 2) * 0.06);
    drawAvatar(g, { color: s.color, body: s.body, face: s.face, extra: s.extra }, x, y, size, { expression: s.open ? 'idle' : 'asleep' });
  });
}

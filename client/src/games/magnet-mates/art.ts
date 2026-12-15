// Magnet Mates' own drawing, from theme tokens only (DESIGN.md "TV"). Every
// magnet shows its pole the same way: + in the theme's `team-1` tint with a
// plus, − in `team-2` with a minus. Those two are the theme's side colours,
// never a player's. The kit draws the level, the avatars and the name tags;
// this file adds the poles, the field lines, plates, pads, flags, the exit's
// lights, the per-copy cards and headers, and the library card.
//
// Sizes that must read across a room are given in stage pixels and divided by
// the camera's zoom, so a copy drawn small still shows its marks.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import type { AvatarSpec } from '../../../../shared/avatar.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Pole } from './levels.ts';
import type { FieldLink } from './magnets.ts';

export function poleColor(t: ThemeTokens, pole: Pole): string {
  return pole === 1 ? t['team-1'] : t['team-2'];
}

/** The + or − itself, as rounded bars `r` from the centre to each tip. */
export function drawPoleSymbol(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, pole: Pole): void {
  const w = Math.max(r * 0.42, 1);
  g.fillStyle = t['on-accent'];
  g.beginPath();
  g.roundRect(x - r, y - w / 2, r * 2, w, w / 2);
  if (pole === 1) g.roundRect(x - w / 2, y - r, w, r * 2, w / 2);
  g.fill();
}

/** A round pole badge: a disc in the pole's tint with its symbol. */
export function drawPoleBadge(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, pole: Pole, alpha = 1): void {
  g.save();
  g.globalAlpha *= alpha;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = poleColor(t, pole);
  g.fill();
  g.lineWidth = Math.max(r * 0.2, 1);
  g.strokeStyle = t.outline;
  g.stroke();
  drawPoleSymbol(g, t, x, y, r * 0.58, pole);
  g.restore();
}

/** The ring a player wears in their pole's tint. */
export function drawPoleRing(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, width: number, pole: Pole, alpha = 1): void {
  g.save();
  g.globalAlpha *= alpha;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.lineWidth = width + Math.max(width * 0.5, 1);
  g.strokeStyle = t.outline;
  g.stroke();
  g.lineWidth = width;
  g.strokeStyle = poleColor(t, pole);
  g.stroke();
  g.restore();
}

/** A flip: a ring in the new pole's tint sent out to the magnet's range. `k` runs 0..1. */
export function drawFlipRing(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, range: number, k: number, pole: Pole, px: number): void {
  if (k < 0 || k >= 1) return;
  const ease = 1 - (1 - k) * (1 - k);
  g.save();
  g.globalAlpha *= (1 - k) * 0.85;
  g.beginPath();
  g.arc(x, y, Math.max(range * ease, 1), 0, Math.PI * 2);
  g.lineWidth = 5 * px;
  g.strokeStyle = poleColor(t, pole);
  g.stroke();
  g.restore();
}

/** A reset vote over a voter: a disc with a curled-back arrow. */
export function drawVoteMark(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number): void {
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = Math.max(r * 0.2, 1);
  g.strokeStyle = t.outline;
  g.stroke();
  // The arrow: most of a ring, with its head at the top-left end.
  const a = r * 0.5;
  g.lineWidth = Math.max(r * 0.2, 1);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = t['on-accent'];
  g.beginPath();
  g.arc(x, y + r * 0.05, a, Math.PI * 1.15, Math.PI * 0.85 + Math.PI * 2 - Math.PI * 0.3);
  g.stroke();
  const hx = x + Math.cos(Math.PI * 1.15) * a;
  const hy = y + r * 0.05 + Math.sin(Math.PI * 1.15) * a;
  g.beginPath();
  g.moveTo(hx - r * 0.32, hy - r * 0.05);
  g.lineTo(hx, hy);
  g.lineTo(hx + r * 0.08, hy - r * 0.34);
  g.stroke();
  g.restore();
}

/** A kicked player's puff: a ring of little clouds spreading and fading. `k` runs 0..1. */
export function drawPuff(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, k: number): void {
  if (k < 0 || k >= 1) return;
  const ease = 1 - (1 - k) * (1 - k);
  g.save();
  g.globalAlpha *= 1 - k;
  g.fillStyle = t['world-item'];
  g.strokeStyle = t.outline;
  g.lineWidth = Math.max(r * 0.06, 1);
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2;
    const d = r * (0.3 + ease * 0.9);
    const s = r * (0.34 - 0.18 * k);
    g.beginPath();
    g.arc(x + Math.cos(angle) * d, y + Math.sin(angle) * d, s, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }
  g.restore();
}

/** A fixed plate tile: a slab in its tint with the symbol, so a run of them reads as one magnet. */
export function drawPlate(g: CanvasRenderingContext2D, t: ThemeTokens, cell: Rect, pole: Pole): void {
  const inset = cell.w * 0.04;
  g.beginPath();
  g.roundRect(cell.x + inset, cell.y + inset, cell.w - inset * 2, cell.h - inset * 2, Math.min(t['radius-s'], cell.w * 0.2));
  g.fillStyle = poleColor(t, pole);
  g.fill();
  g.lineWidth = Math.max(t['outline-width'], cell.w * 0.06);
  g.strokeStyle = t.outline;
  g.stroke();
  drawPoleSymbol(g, t, cell.x + cell.w / 2, cell.y + cell.h / 2, cell.w * 0.26, pole);
}

/** An open gate: the frame of where it stands, faint. */
export function drawOpenGate(g: CanvasRenderingContext2D, t: ThemeTokens, cell: Rect): void {
  g.save();
  g.globalAlpha *= 0.45;
  g.setLineDash([cell.w * 0.16, cell.w * 0.12]);
  g.lineWidth = Math.max(t['outline-width'], cell.w * 0.05);
  g.strokeStyle = t['world-line'];
  g.strokeRect(cell.x + cell.w * 0.18, cell.y + 2, cell.w * 0.64, cell.h - 4);
  g.restore();
}

/**
 * A field line between two magnets in range. A pull is a row of dots flowing
 * in from both ends; a push is chevrons at both ends pointing away. `px` is one
 * stage pixel in world units.
 */
export function drawFieldLine(g: CanvasRenderingContext2D, t: ThemeTokens, link: FieldLink, timeMs: number, px: number): void {
  const dx = link.bx - link.ax;
  const dy = link.by - link.ay;
  const d = Math.hypot(dx, dy);
  if (d < 1) return;
  const ux = dx / d;
  const uy = dy / d;
  g.save();
  // Light marks ringed in ink: they read on a dark level and on a cream or paper one alike.
  g.fillStyle = t['world-item'];
  g.strokeStyle = t.outline;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (link.kind === 'pull') {
    // Dots ride from each end to the middle, over and over.
    const spacing = 22 * px;
    const r = 4.5 * px;
    g.lineWidth = 2 * px;
    const phase = ((timeMs / 1000) * 70 * px) % spacing;
    g.globalAlpha *= 0.85;
    for (let s = phase; s < d / 2; s += spacing) {
      const fade = Math.min(1, s / (spacing * 1.5));
      for (const [ox, oy, sx, sy] of [
        [link.ax, link.ay, ux, uy],
        [link.bx, link.by, -ux, -uy],
      ] as const) {
        g.globalAlpha = 0.85 * fade;
        g.beginPath();
        g.arc(ox + sx * s, oy + sy * s, r, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    }
  } else {
    // Chevrons at both ends, pointing outwards, bobbing.
    const bob = Math.sin(timeMs / 90) * 3 * px;
    const size = 11 * px;
    g.lineWidth = 5 * px;
    g.globalAlpha *= 0.9;
    for (const [ox, oy, sx, sy] of [
      [link.ax, link.ay, -ux, -uy],
      [link.bx, link.by, ux, uy],
    ] as const) {
      for (const step of [0, 1]) {
        // Placed a little in from each end towards the other, then pointing away.
        const back = d * 0.28 - step * size * 1.1 - bob;
        const cx = ox - sx * back;
        const cy = oy - sy * back;
        const nx = -sy;
        const ny = sx;
        g.beginPath();
        g.moveTo(cx - sx * size * 0.5 + nx * size, cy - sy * size * 0.5 + ny * size);
        g.lineTo(cx + sx * size * 0.5, cy + sy * size * 0.5);
        g.lineTo(cx - sx * size * 0.5 - nx * size, cy - sy * size * 0.5 - ny * size);
        g.strokeStyle = t.outline;
        g.lineWidth = 9 * px;
        g.stroke();
        g.strokeStyle = t['world-item'];
        g.lineWidth = 5 * px;
        g.stroke();
      }
    }
  }
  g.restore();
}

/** A flag: a pole with a pennant, raised and lit once a mate has reached it. */
export function drawFlag(g: CanvasRenderingContext2D, t: ThemeTokens, cell: Rect, raised: boolean, px: number): void {
  const x = cell.x + cell.w * 0.35;
  const foot = cell.y + cell.h;
  const top = cell.y + cell.h * 0.05;
  g.save();
  g.lineCap = 'round';
  // An ink pole with a pale core: it reads on light and dark floors alike.
  const w = Math.max(4 * px, cell.w * 0.07);
  for (const [width, colour] of [
    [w + Math.max(3 * px, w * 0.6), t.outline],
    [w, t['world-item']],
  ] as const) {
    g.lineWidth = width;
    g.strokeStyle = colour;
    g.beginPath();
    g.moveTo(x, foot);
    g.lineTo(x, top);
    g.stroke();
  }
  const fy = raised ? top : cell.y + cell.h * 0.55;
  g.beginPath();
  g.moveTo(x, fy);
  g.lineTo(x + cell.w * 0.5, fy + cell.h * 0.16);
  g.lineTo(x, fy + cell.h * 0.32);
  g.closePath();
  g.fillStyle = raised ? t.good : t['world-item'];
  g.fill();
  g.lineWidth = Math.max(2 * px, cell.w * 0.04);
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/** One light per member over the exit, filled in their colour while they stand in it. */
export function drawExitLights(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  exit: Rect,
  lights: readonly { color: string; dark: string; on: boolean }[],
  px: number,
): void {
  const r = Math.max(9 * px, exit.w * 0.07);
  const gap = r * 2.6;
  const y = exit.y - r * 1.8;
  const x0 = exit.x + exit.w / 2 - ((lights.length - 1) * gap) / 2;
  lights.forEach((l, i) => {
    g.beginPath();
    g.arc(x0 + i * gap, y, r, 0, Math.PI * 2);
    g.fillStyle = l.on ? l.color : t['world-void'];
    g.fill();
    g.lineWidth = Math.max(3 * px, r * 0.3);
    g.strokeStyle = l.on ? l.dark : t['world-line'];
    g.stroke();
  });
}

/**
 * A row of level pips: cleared filled, the current one bright, the rest dark
 * with a soft ring, so they read on a wall and on the stage's background alike.
 * Stage coordinates.
 */
export function drawLevelPips(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  x: number,
  y: number,
  r: number,
  cleared: readonly boolean[],
  current: number,
  edge: string = t['on-bg-soft'],
): number {
  const gap = r * 2.7;
  cleared.forEach((done, i) => {
    const cx = x + r + i * gap;
    g.beginPath();
    g.arc(cx, y, r, 0, Math.PI * 2);
    // Cleared: good. The level being played: bright, so it reads on a wall and on the stage alike.
    g.fillStyle = done ? t.good : i === current ? t['world-item'] : t['world-void'];
    g.fill();
    g.lineWidth = Math.max(2, r * 0.28);
    g.strokeStyle = i === current ? t.outline : edge;
    g.stroke();
  });
  return cleared.length > 0 ? r * 2 + (cleared.length - 1) * gap : 0;
}

/** A thin draining bar: the level's clock, in a copy's header. Stage coordinates. */
export function drawClockBar(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect, left: number): void {
  const k = Math.max(0, Math.min(1, left));
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, r.h / 2);
  g.fillStyle = t['world-void'];
  g.fill();
  if (k > 0) {
    g.beginPath();
    g.roundRect(r.x, r.y, Math.max(r.h, r.w * k), r.h, r.h / 2);
    g.fillStyle = k < 0.15 ? t.bad : k < 0.35 ? t.warn : t['world-line'];
    g.fill();
  }
  g.lineWidth = 2;
  g.strokeStyle = t.outline;
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, r.h / 2);
  g.stroke();
}

function font(t: ThemeTokens, px: number): string {
  return `${t['weight-display']} ${Math.round(px)}px ${t['font-display']}`;
}

/**
 * A card over one copy of the level: its number and name at the start, or a
 * star for a clear, a clock for time up, a trophy when through. Stage
 * coordinates; `k` (0..1) fades it in and out.
 */
export function drawCopyCard(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  area: Rect,
  kind: 'level' | 'cleared' | 'time' | 'done',
  title: string,
  subtitle: string,
  k: number,
): void {
  const fade = Math.min(1, k * 5, (1 - k) * 5);
  if (fade <= 0) return;
  g.save();
  g.globalAlpha *= fade;
  g.fillStyle = t.overlay;
  g.fillRect(area.x, area.y, area.w, area.h);
  const size = Math.min(area.h * 0.24, area.w * 0.12, 120);
  const cx = area.x + area.w / 2;
  const cy = area.y + area.h * 0.46;
  const pop = 1 + 0.15 * Math.max(0, 1 - k * 6);
  if (kind !== 'level') drawCardIcon(g, t, cx, cy - size * 0.55, size * 0.5 * pop, kind);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = t['on-bg'];
  g.font = font(t, size * 0.62 * pop);
  g.fillText(title, cx, kind === 'level' ? cy - size * 0.2 : cy + size * 0.35);
  if (subtitle) {
    g.font = font(t, size * 0.36);
    g.globalAlpha *= 0.85;
    g.fillText(subtitle, cx, kind === 'level' ? cy + size * 0.45 : cy + size * 0.85);
  }
  g.restore();
}

function drawCardIcon(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, kind: 'cleared' | 'time' | 'done'): void {
  g.save();
  g.lineJoin = 'round';
  g.lineWidth = Math.max(3, r * 0.12);
  g.strokeStyle = t.outline;
  if (kind === 'cleared') {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.closePath();
    g.fillStyle = t.good;
    g.fill();
    g.stroke();
  } else if (kind === 'time') {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = t.warn;
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x, y - r * 0.65);
    g.moveTo(x, y);
    g.lineTo(x + r * 0.45, y + r * 0.2);
    g.strokeStyle = t['on-accent'];
    g.lineCap = 'round';
    g.lineWidth = Math.max(3, r * 0.14);
    g.stroke();
  } else {
    // A cup on a stand.
    g.beginPath();
    g.moveTo(x - r * 0.7, y - r * 0.8);
    g.lineTo(x + r * 0.7, y - r * 0.8);
    g.quadraticCurveTo(x + r * 0.65, y + r * 0.15, x, y + r * 0.25);
    g.quadraticCurveTo(x - r * 0.65, y + r * 0.15, x - r * 0.7, y - r * 0.8);
    g.closePath();
    g.fillStyle = t.warn;
    g.fill();
    g.stroke();
    g.beginPath();
    g.roundRect(x - r * 0.45, y + r * 0.55, r * 0.9, r * 0.3, r * 0.08);
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(x, y + r * 0.25);
    g.lineTo(x, y + r * 0.55);
    g.stroke();
  }
  g.restore();
}

/** The library card: two mates, + and −, pulled together over a gap with a crate between. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  g.save();
  const k = height / 640;
  g.scale(k, k);
  const W = width / k;
  const floor = 470;
  // Two ledges with a gap.
  for (const [x, w] of [
    [-20, W * 0.38],
    [W * 0.62, W * 0.4],
  ] as const) {
    g.beginPath();
    g.roundRect(x, floor, w, 200, 18);
    g.fillStyle = t['world-wall'];
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
    g.fillStyle = t['world-ground'];
    g.fillRect(x + 6, floor + 4, w - 12, 18);
  }
  // A plate overhead.
  const plate = { x: W * 0.3, y: 40, w: W * 0.4, h: 70 };
  for (let i = 0; i < 4; i++) drawPlate(g, t, { x: plate.x + (i * plate.w) / 4, y: plate.y, w: plate.w / 4, h: plate.h }, -1);
  // The field: dots from both mates to the middle.
  const left = { x: W * 0.22, y: floor - 95 };
  const right = { x: W * 0.74, y: floor - 95 };
  drawFieldLine(g, t, { kind: 'pull', a: 'a', b: 'b', strip: false, ax: left.x, ay: left.y, bx: right.x, by: right.y }, 260, 1.6);
  const mates: readonly [AvatarSpec, number, number, Pole][] = [
    [{ color: 'tangerine', body: 'round', face: 'beam', extra: 'none' }, left.x, left.y, 1],
    [{ color: 'sky', body: 'bean', face: 'cheeky', extra: 'cap' }, right.x, right.y, -1],
  ];
  for (const [spec, x, y, pole] of mates) {
    drawPoleRing(g, t, x, y, 112, 12, pole);
    drawAvatar(g, spec, x, y, 190, { expression: 'happy' });
    drawPoleBadge(g, t, x + 92, y - 88, 40, pole);
  }
  g.restore();
}

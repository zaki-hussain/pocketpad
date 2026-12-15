// Heavy & Light's own drawing, on top of the platform kit's scene: wires and
// lamps, plates, switches, gates, bridges, the fan's grille, the door with a
// lamp per crew member, role words, crew panels and the race board (the
// badges and the library card are in card.ts, which the lobby loads). Theme tokens only; player colours only for players' things.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { GameContext, Player } from '../../sdk/types.ts';
import { drawMarker, getZone, thingById, thingRect } from '../_platform-kit/index.ts';
import type { Platform } from '../_platform-kit/index.ts';
import type { TileType } from '../_platform-kit/index.ts';
import type { Role } from './crews.ts';
import { drawBadge, TAU } from './card.ts';
import { ROLE_NAME } from './screens.ts';
import type { CrewRoom } from './room.ts';
import { pressRect } from './room.ts';

type G = CanvasRenderingContext2D;
type Art = Pick<GameContext, 'theme' | 'drawAvatar' | 'hud'>;

export function font(t: ThemeTokens, size: number): string {
  return `${t['weight-display']} ${size}px ${t['font-display']}`;
}

/** Relative luminance of a '#rgb' or '#rrggbb' colour; null for anything else. */
function luminance(color: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Of the theme's own colours, the one that reads best on `bg`. */
export function legibleOn(bg: string, choices: readonly string[]): string {
  const lb = luminance(bg);
  if (lb === null) return choices[0]!;
  let best = choices[0]!;
  let bestRatio = 0;
  for (const c of choices) {
    const lc = luminance(c);
    if (lc === null) continue;
    const ratio = (Math.max(lb, lc) + 0.05) / (Math.min(lb, lc) + 0.05);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = c;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// The room's furniture, in world coordinates (the kit's `under` layer)
// ---------------------------------------------------------------------------

/** A wire: up from `a`, then across to `b`, so it runs along the back wall. */
function wire(g: G, t: ThemeTokens, ax: number, ay: number, bx: number, by: number, live: boolean): void {
  g.beginPath();
  g.moveTo(ax, ay);
  g.lineTo(ax, by);
  g.lineTo(bx, by);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (live) {
    g.strokeStyle = t.good;
    g.globalAlpha = 0.35;
    g.lineWidth = 16;
    g.stroke();
    g.globalAlpha = 1;
  }
  g.strokeStyle = live ? t.good : t['world-line'];
  g.lineWidth = live ? 7 : 5;
  g.globalAlpha = live ? 1 : 0.7;
  g.stroke();
  g.globalAlpha = 1;
}

/** The nearest point of a rectangle to (x, y). */
function nearest(r: Rect, x: number, y: number): { x: number; y: number } {
  return { x: Math.max(r.x, Math.min(x, r.x + r.w)), y: Math.max(r.y, Math.min(y, r.y + r.h)) };
}

/**
 * A plate set in the floor, `floor` being the floor's top: raised and amber
 * while free, flush and lit when pressed. Wider than its cell, so the edges
 * still show under a Heavy.
 */
function drawPlate(g: G, t: ThemeTokens, x: number, floor: number, tile: number, on: boolean): void {
  const w = tile * 1.2;
  const line = Math.max(3, t['outline-width'] * 2);
  g.save();
  // The slot it sinks into.
  g.beginPath();
  g.roundRect(x - w / 2 - 6, floor - 3, w + 12, tile * 0.2, 5);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  const h = tile * (on ? 0.12 : 0.3);
  const top = floor - h + tile * (on ? 0.08 : 0.06);
  if (on) {
    g.beginPath();
    g.roundRect(x - w / 2 - 8, top - 8, w + 16, h + 12, 10);
    g.fillStyle = t.good;
    g.globalAlpha = 0.35;
    g.fill();
    g.globalAlpha = 1;
  }
  g.beginPath();
  g.roundRect(x - w / 2, top, w, h, Math.min(h / 2, 8));
  g.fillStyle = on ? t.good : t.warn;
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // A ridge along the top, so it reads as a plate and not a plank.
  if (!on) {
    g.beginPath();
    g.moveTo(x - w / 2 + 10, top + h * 0.38);
    g.lineTo(x + w / 2 - 10, top + h * 0.38);
    g.strokeStyle = t['world-item'];
    g.globalAlpha = 0.6;
    g.lineWidth = line;
    g.stroke();
    g.globalAlpha = 1;
  }
  g.restore();
}

/** A lever on a base standing on `floor`: thrown right and lit when pressed. Outlined, so it reads on light and dark rooms. */
function drawSwitch(g: G, t: ThemeTokens, x: number, floor: number, tile: number, on: boolean): void {
  const size = tile * 0.85;
  const line = Math.max(3, t['outline-width'] * 2);
  const baseW = size * 0.8;
  const baseH = size * 0.26;
  const angle = on ? 0.6 : -0.6;
  const pivotY = floor - baseH;
  const tipX = x + Math.sin(angle) * size * 0.6;
  const tipY = pivotY - Math.cos(angle) * size * 0.6;
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x, pivotY);
  g.lineTo(tipX, tipY);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = line * 3.2;
  g.stroke();
  g.strokeStyle = t['world-wall'];
  g.lineWidth = line * 1.4;
  g.stroke();
  g.beginPath();
  g.arc(tipX, tipY, size * 0.16, 0, TAU);
  g.fillStyle = on ? t.good : t.warn;
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.beginPath();
  g.roundRect(x - baseW / 2, pivotY, baseW, baseH, baseH / 2);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.stroke();
  g.restore();
}

/** A lift: guide rails up the whole of its run, a pulley at the top with its cable down to the car, and an arrow on the car for the way it goes. */
function drawLift(g: G, t: ThemeTokens, p: Platform, alpha: number, on: boolean): void {
  const ys = p.stops.map((s) => s.y);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys) + p.h;
  const line = Math.max(3, t['outline-width'] * 2);
  g.save();
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = line * 1.5;
  g.globalAlpha = 0.45;
  g.lineCap = 'round';
  for (const rx of [p.x + p.w * 0.12, p.x + p.w * 0.88]) {
    g.beginPath();
    g.moveTo(rx, top);
    g.lineTo(rx, bottom);
    g.stroke();
  }
  g.globalAlpha = 1;
  const x = p.px + (p.x - p.px) * alpha;
  const y = p.py + (p.y - p.py) * alpha;
  // The pulley over the run, and the cable down to the car.
  const px = p.x + p.w / 2;
  const py = top - p.h * 0.45;
  const pr = p.h * 0.26;
  g.beginPath();
  g.moveTo(px, py);
  g.lineTo(x + p.w / 2, y);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = line;
  g.stroke();
  g.beginPath();
  g.arc(px, py, pr, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line;
  g.stroke();
  g.beginPath();
  g.arc(px, py, pr * 0.3, 0, TAU);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  // The car: a deck on a frame.
  g.beginPath();
  g.roundRect(x + line / 2, y + line / 2, p.w - line, p.h - line, t['radius-s']);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  const deck = Math.max(14, p.h * 0.26);
  g.beginPath();
  g.roundRect(x + line / 2, y + line / 2, p.w - line, deck, Math.min(t['radius-s'], deck / 2));
  g.fillStyle = t['world-line'];
  g.fill();
  g.stroke();
  // An arrow on its face, towards the stop it is not at, lit while it runs.
  const first = p.stops[0];
  const last = p.stops[p.stops.length - 1];
  const up = !!first && !!last && last.y < first.y;
  const atEnd = !!last && Math.abs(p.y - last.y) < 1;
  const pointsUp = atEnd ? !up : up;
  const cx = x + p.w / 2;
  const cy = y + deck + (p.h - deck) / 2;
  const a = (p.h - deck) * 0.32;
  g.beginPath();
  g.moveTo(cx - a * 1.3, cy + (pointsUp ? a * 0.6 : -a * 0.6));
  g.lineTo(cx, cy + (pointsUp ? -a * 0.6 : a * 0.6));
  g.lineTo(cx + a * 1.3, cy + (pointsUp ? a * 0.6 : -a * 0.6));
  g.strokeStyle = on ? t.good : t['world-wall-edge'];
  g.lineWidth = line * 1.6;
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
}

/** Wires, lamps, lifts, plates, switches, the fan's grille and the door. */
export function drawFurniture(g: G, t: ThemeTokens, room: CrewRoom, colorOf: (id: string) => string | undefined, now: number, alpha: number): void {
  const level = room.level;
  const tile = level.tile;
  // Lifts under their wires.
  for (const p of room.world.state.platforms) {
    if (room.wiring.pieces.has(p.id)) drawLift(g, t, p, alpha, room.on.has(p.id));
  }
  // Wires first, under everything else.
  for (const [lampId, sources] of room.wiring.lamps) {
    const lamp = thingById(level, lampId);
    if (!lamp) continue;
    for (const s of sources) {
      const src = thingById(level, s);
      if (src) wire(g, t, src.x, src.y + src.h / 2 - 10, lamp.x, lamp.y, room.pressed.has(s));
    }
  }
  for (const [pieceId, piece] of room.wiring.pieces) {
    const area = pieceArea(room, pieceId);
    if (!area) continue;
    for (const l of piece.lamps) {
      const lamp = thingById(level, l);
      if (!lamp) continue;
      const end = nearest(area, lamp.x, lamp.y);
      g.beginPath();
      g.moveTo(lamp.x, lamp.y);
      g.lineTo(end.x, end.y);
      g.strokeStyle = room.lit.has(l) ? t.good : t['world-line'];
      g.lineWidth = 5;
      g.stroke();
    }
  }

  // Fans: a grille at the bottom of the shaft.
  for (const [id, piece] of room.wiring.pieces) {
    if (piece.kind !== 'fan') continue;
    const area = pieceArea(room, id);
    if (!area) continue;
    const on = room.on.has(id);
    const y = area.y + area.h - 18;
    g.fillStyle = t['world-wall-edge'];
    g.fillRect(area.x + 4, y, area.w - 8, 18);
    g.strokeStyle = on ? t.good : t['world-line'];
    g.lineWidth = 4;
    const spin = on ? (now / 60) % 16 : 0;
    for (let x = area.x + 12 + spin; x < area.x + area.w - 8; x += 16) {
      g.beginPath();
      g.moveTo(x, y + 3);
      g.lineTo(x - 6, y + 15);
      g.stroke();
    }
  }

  for (const lampId of room.wiring.lamps.keys()) {
    const lamp = thingById(level, lampId);
    if (lamp) drawMarker(g, t, 'lamp', lamp.x, lamp.y, tile * 0.62, { on: room.lit.has(lampId) });
  }
  for (const s of room.sources) {
    const r = pressRect(s);
    const on = room.pressed.has(s.id);
    if (s.type === 'plate') drawPlate(g, t, s.x, r.y + r.h, tile, on);
    else drawSwitch(g, t, s.x, r.y + r.h, tile, on);
  }

  // The door, with a lamp per member that lights in their colour once they are in.
  const door = thingRect(room.door);
  drawMarker(g, t, 'exit', door.x + door.w / 2, door.y + door.h / 2, Math.min(door.w, door.h) * 0.95, { on: room.cleared });
  const n = room.members.length;
  const gap = Math.min(30, (door.w - 16) / Math.max(1, n));
  room.members.forEach((m, i) => {
    const x = door.x + door.w / 2 + (i - (n - 1) / 2) * gap;
    const y = door.y - 18;
    g.beginPath();
    g.arc(x, y, 10, 0, TAU);
    const inside = room.inside.has(m.id);
    g.fillStyle = inside ? (colorOf(m.id) ?? t.good) : t['world-shadow'];
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t.outline;
    g.stroke();
  });
}

function pieceArea(room: CrewRoom, id: string): Rect | null {
  const area = room.pieceArea.get(id);
  if (area) return area;
  const lift = room.world.state.platforms.find((p) => p.id === id);
  if (lift) return { x: lift.x, y: lift.y, w: lift.w, h: lift.h };
  const zone = getZone(room.world, id);
  if (zone) return { x: zone.x, y: zone.y, w: zone.w, h: zone.h };
  return null;
}

/** Gates (bars that slide up, or aside for a hatch) and bridges (planks that slide out). The kit's `drawTile`. */
export function drawPieceTile(g: G, t: ThemeTokens, room: CrewRoom, tile: TileType, col: number, row: number, cell: Rect): void {
  const id = room.cellPiece.get(row * room.level.cols + col);
  const area = id ? room.pieceArea.get(id) : undefined;
  if (!id || !area) return;
  const shown = room.shown.get(id) ?? 0;
  const across = area.w > area.h;
  g.save();
  g.beginPath();
  g.rect(cell.x, cell.y, cell.w, cell.h);
  g.clip();
  if (tile.tag === 'gate') {
    const left = 1 - shown;
    const vis: Rect = across ? { x: area.x, y: area.y, w: area.w * left, h: area.h } : { x: area.x, y: area.y, w: area.w, h: area.h * left };
    // The slot it slides into, always visible.
    g.strokeStyle = t['world-wall-edge'];
    g.lineWidth = 4;
    g.globalAlpha = 0.5;
    g.strokeRect(area.x + 2, area.y + 2, area.w - 4, area.h - 4);
    g.globalAlpha = 1;
    if (vis.w > 1 && vis.h > 1) {
      g.fillStyle = t['world-item'];
      g.globalAlpha = 0.35;
      g.fillRect(vis.x, vis.y, vis.w, vis.h);
      g.globalAlpha = 1;
      g.fillStyle = t['world-wall-edge'];
      const bars = across ? Math.max(2, Math.round(area.h / 20)) : Math.max(2, Math.round(area.w / 20));
      for (let i = 0; i < bars; i++) {
        if (across) g.fillRect(vis.x, vis.y + ((i + 0.5) * vis.h) / bars - 4, vis.w, 8);
        else g.fillRect(vis.x + ((i + 0.5) * vis.w) / bars - 4, vis.y, 8, vis.h);
      }
      // The bar along the leading edge.
      g.fillStyle = t['world-wall'];
      if (across) g.fillRect(vis.x + vis.w - 10, vis.y, 10, vis.h);
      else g.fillRect(vis.x, vis.y + vis.h - 10, vis.w, 10);
    }
  } else {
    const w = area.w * shown;
    if (w > 1) {
      g.fillStyle = t['world-ground'];
      g.fillRect(area.x, area.y, w, area.h * 0.45);
      g.strokeStyle = t['world-wall-edge'];
      g.lineWidth = 4;
      g.strokeRect(area.x + 2, area.y + 2, w - 4, area.h * 0.45 - 4);
      g.beginPath();
      for (let x = area.x + 32; x < area.x + w; x += 32) {
        g.moveTo(x, area.y + 4);
        g.lineTo(x, area.y + area.h * 0.45 - 4);
      }
      g.stroke();
    }
    if (shown < 1) {
      // Where it will be: a faint dashed edge.
      g.setLineDash([10, 10]);
      g.strokeStyle = t['world-line'];
      g.globalAlpha = 0.6;
      g.lineWidth = 4;
      g.strokeRect(area.x + 4, area.y + 4, area.w - 8, area.h * 0.45 - 8);
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Roles, in stage coordinates
// ---------------------------------------------------------------------------

/** A role pill's parts: the badge on the left, then a gap, then the word. */
function pill(g: G, t: ThemeTokens, role: Role, size: number, h: number): { w: number; pad: number; badge: number; gap: number; text: number } {
  g.save();
  g.font = font(t, size);
  const text = g.measureText(ROLE_NAME[role]).width;
  g.restore();
  const pad = h * 0.1;
  const badge = h - pad * 2;
  const gap = size * 0.22;
  return { w: pad + badge + gap + text + h * 0.42, pad, badge, gap, text };
}

/** How wide drawRoleWord's pill is. */
export function roleWordWidth(g: G, t: ThemeTokens, role: Role, size: number, h = size * 1.4): number {
  return pill(g, t, role, size, h).w;
}

/** The role's word in a pill, `h` tall, for the start of a room: the badge, then the word beside it. */
export function drawRoleWord(g: G, t: ThemeTokens, role: Role, x: number, y: number, size: number, alpha: number, h = size * 1.4): void {
  const p = pill(g, t, role, size, h);
  const left = x - p.w / 2;
  g.save();
  g.globalAlpha = alpha;
  g.beginPath();
  g.roundRect(left, y - h / 2, p.w, h, h / 2);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = t.outline;
  g.stroke();
  drawBadge(g, t, role, left + p.pad + p.badge / 2, y, p.badge);
  g.font = font(t, size);
  g.fillStyle = t.ink;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(ROLE_NAME[role], left + p.pad + p.badge + p.gap, y + 1);
  g.restore();
}

// ---------------------------------------------------------------------------
// Frames, panels and the race board, in stage coordinates
// ---------------------------------------------------------------------------

export function ordinal(n: number): string {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

/** The frame round a crew's room: `good` once it is through, with its place stamped on it; a Hurry sign while the others are through and it is not. */
export function drawRoomFrame(g: G, t: ThemeTokens, r: Rect, label: string | null, cleared: boolean, place: number | null, hurry = 0): void {
  g.save();
  g.lineWidth = cleared ? 8 : 4;
  g.strokeStyle = cleared ? t.good : t.outline;
  g.beginPath();
  g.roundRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8, t['radius-m']);
  g.stroke();
  if (label) {
    g.font = font(t, 28);
    const w = g.measureText(label).width + 28;
    g.beginPath();
    g.roundRect(r.x + 12, r.y + 10, w, 42, 21);
    g.fillStyle = t.surface;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t.outline;
    g.stroke();
    g.fillStyle = t.ink;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(label, r.x + 26, r.y + 32);
  }
  if (cleared && place) {
    const cx = r.x + r.w - 70;
    const cy = r.y + 70;
    g.beginPath();
    g.arc(cx, cy, 50, 0, TAU);
    g.fillStyle = t.good;
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = t.outline;
    g.stroke();
    g.fillStyle = t['on-accent'];
    g.font = font(t, 40);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(ordinal(place), cx, cy + 2);
  }
  if (hurry > 0 && !cleared) {
    // Top right, on the frame: the label is top left and stamps only go on rooms that are through.
    g.font = font(t, 30);
    const w = g.measureText('Hurry').width + 36;
    const h = 46;
    const x = r.x + r.w - 12 - w;
    const y = r.y + 8;
    g.globalAlpha = hurry;
    g.beginPath();
    g.roundRect(x, y, w, h, h / 2);
    g.fillStyle = t.warn;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t.outline;
    g.stroke();
    g.fillStyle = legibleOn(t.warn, [t.outline, t.surface, t['on-accent'], t.ink]);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('Hurry', x + w / 2, y + h / 2 + 1);
  }
  g.restore();
}

/** A small star, for points. */
function star(g: G, t: ThemeTokens, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = t.outline;
  g.stroke();
}

export interface CrewCard {
  label: string;
  members: { player: Player; role: Role }[];
  points: number;
  /** Rooms so far: true for cleared. */
  rooms: boolean[];
  total: number;
  /** Reset votes standing now, of those needed; null when there are none. */
  votes: { filled: number; total: number } | null;
}

/** Left column of a crew panel: the label, points and rooms. */
const PANEL_SIDE = 260;

/** A crew under its room (two crews): the label, points and rooms on the left, big avatars with their role badges and names on the right. */
export function drawCrewPanel(g: G, art: Art, r: Rect, card: CrewCard): void {
  const t = art.theme;
  g.save();
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, t['radius-l']);
  g.fillStyle = t['surface-2'];
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.ink;
  g.font = font(t, 40);
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const top = r.y + r.h / 2 - 90;
  g.fillText(card.label, r.x + 32, top);
  star(g, t, r.x + 56, top + 74, 24);
  g.fillText(String(card.points), r.x + 92, top + 76);
  drawRoomDots(g, t, r.x + 32, top + 150, card);
  if (card.votes) drawVotes(g, t, r.x + 32, top + 206, card.votes);
  const n = card.members.length;
  const slot = (r.w - PANEL_SIDE - 20) / Math.max(1, n);
  const foot = r.y + r.h - 72;
  card.members.forEach((m, i) => {
    const x = r.x + PANEL_SIDE + slot * (i + 0.5);
    const size = m.role === 'heavy' ? 132 : 92;
    art.drawAvatar(g, m.player, x, foot - size / 2, size, { expression: m.player.connected ? 'idle' : 'asleep' });
    drawBadge(g, t, m.role, x - size / 2 + 4, foot - size + 10, 38);
    art.hud.nameTag(g, m.player, x, foot + 32, { scale: 0.8 });
  });
  g.restore();
}

/** A crew's reset votes: a back-arrow and a pip per vote needed, filled for those cast. */
function drawVotes(g: G, t: ThemeTokens, x: number, y: number, votes: { filled: number; total: number }): void {
  g.save();
  g.strokeStyle = t.ink;
  g.fillStyle = t.ink;
  g.lineWidth = 5;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(x + 16, y, 13, Math.PI * 1.15, Math.PI * 0.85, false);
  g.stroke();
  // The arrowhead, on the arc's start.
  const ax = x + 16 + Math.cos(Math.PI * 1.15) * 13;
  const ay = y + Math.sin(Math.PI * 1.15) * 13;
  g.beginPath();
  g.moveTo(ax - 9, ay - 2);
  g.lineTo(ax + 3, ay - 9);
  g.lineTo(ax + 4, ay + 5);
  g.closePath();
  g.fill();
  for (let i = 0; i < votes.total; i++) {
    g.beginPath();
    g.arc(x + 54 + i * 30, y, 10, 0, TAU);
    dot(g, t, i < votes.filled ? t.warn : null);
  }
  g.restore();
}

function drawRoomDots(g: G, t: ThemeTokens, x: number, y: number, card: CrewCard): void {
  for (let i = 0; i < card.total; i++) {
    g.beginPath();
    g.arc(x + 10 + i * 30, y, 10, 0, TAU);
    dot(g, t, card.rooms[i] ? t.good : null);
  }
}

/** Fills and edges the path just made: a filled dot, or an empty one whose soft-ink ring reads on light and dark panels. */
function dot(g: G, t: ThemeTokens, fill: string | null): void {
  if (fill) {
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t.outline;
  } else {
    g.fillStyle = t.surface;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t['ink-soft'];
  }
  g.stroke();
}

/** The race board (three crews): one row per crew. */
export function drawBoard(g: G, art: Art, r: Rect, cards: readonly CrewCard[]): void {
  const t = art.theme;
  g.save();
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, t['radius-l']);
  g.fillStyle = t['surface-2'];
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = t.outline;
  g.stroke();
  const rowH = r.h / Math.max(1, cards.length);
  cards.forEach((card, i) => {
    const y = r.y + rowH * (i + 0.5);
    g.fillStyle = t.ink;
    g.font = font(t, 32);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(card.label, r.x + 24, y - 26);
    drawRoomDots(g, t, r.x + 24, y + 26, card);
    card.members.forEach((m, j) => {
      const x = r.x + 300 + j * 96;
      const size = m.role === 'heavy' ? 84 : 60;
      art.drawAvatar(g, m.player, x, y + 30 - size / 2, size, { expression: m.player.connected ? 'idle' : 'asleep' });
      drawBadge(g, t, m.role, x - 30, y - 34, 30);
    });
    star(g, t, r.x + r.w - 100, y, 20);
    g.fillStyle = t.ink;
    g.font = font(t, 40);
    g.fillText(String(card.points), r.x + r.w - 70, y + 2);
  });
  g.restore();
}

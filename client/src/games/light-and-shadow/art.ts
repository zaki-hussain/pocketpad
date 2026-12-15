// Light & Shadow's drawing: beams, glow blocks, lamps, levers, plates, wires,
// doors, role badges and the library card. Every colour comes from the theme:
// the light and dark of the floor are picked from the world tokens by how
// bright they are (lightColors), so lit and dark read apart in every theme,
// Midnight included, and colour is never the only cue (beams, rims, ray marks
// on lit blocks, outlines and star specks on dark ones).

import type { ThemeTokens } from '../../../../shared/theme.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { TAU } from '../../sdk/helpers.ts';
import type { Lamp, Role } from './light.ts';

type G = CanvasRenderingContext2D;

// ---------------------------------------------------------------------------
// Picking the light and the dark from the tokens
// ---------------------------------------------------------------------------

/** A CSS colour as [r, g, b, a] (0-255, alpha 0-1), for hex and rgb() forms; null for anything else. */
export function parseColor(css: string): [number, number, number, number] | null {
  const s = css.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let hex = m[1]!;
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((ch) => ch + ch).join('');
    if (hex.length !== 6 && hex.length !== 8) return null;
    const n = (i: number): number => Number.parseInt(hex.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), hex.length === 8 ? n(6) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const parts = m[1]!.split(/[\s,/]+/).filter(Boolean).map((p) => Number.parseFloat(p));
    if (parts.length < 3 || parts.slice(0, 3).some((v) => !Number.isFinite(v))) return null;
    return [parts[0]!, parts[1]!, parts[2]!, parts.length > 3 && Number.isFinite(parts[3]) ? parts[3]! : 1];
  }
  return null;
}

/** WCAG relative luminance, 0 (black) to 1 (white); NaN for a colour it cannot read or a see-through one. */
export function luminance(css: string): number {
  const c = parseColor(css);
  if (!c || c[3] < 0.95) return Number.NaN;
  const lin = (v: number): number => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  if (!Number.isFinite(la) || !Number.isFinite(lb)) return 1;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Lit floor against dark floor must be at least this far apart, or the pair falls back to surface and ink. */
export const MIN_CONTRAST = 3;

export interface LightColors {
  /** Lit floor, beams, the sun. */
  light: string;
  /** Dark floor, the moon. */
  dark: string;
  /** True when the world tokens were too close and surface and ink stand in. */
  fallback: boolean;
}

const LIGHT_FROM = ['world-item', 'world-ground', 'world-ground-2'] as const;
const DARK_FROM = ['world-void', 'world-wall-edge', 'world-bg'] as const;

const pick = (t: ThemeTokens, names: readonly (keyof ThemeTokens)[], brightest: boolean): string => {
  let best = String(t[names[0]!]);
  let bestLum = brightest ? -1 : 2;
  for (const name of names) {
    const value = String(t[name]);
    const lum = luminance(value);
    if (!Number.isFinite(lum)) continue;
    if (brightest ? lum > bestLum : lum < bestLum) {
      best = value;
      bestLum = lum;
    }
  }
  return best;
};

let cacheKey = '';
let cached: LightColors | null = null;

/** The light and the dark of this theme (cached until a token it reads changes). */
export function lightColors(t: ThemeTokens): LightColors {
  const key = [...LIGHT_FROM, ...DARK_FROM, 'surface', 'ink'].map((n) => t[n as keyof ThemeTokens]).join('|');
  if (cached && key === cacheKey) return cached;
  const light = pick(t, LIGHT_FROM, true);
  const dark = pick(t, DARK_FROM, false);
  let out: LightColors = { light, dark, fallback: false };
  if (contrast(light, dark) < MIN_CONTRAST) {
    const a = t.surface;
    const b = t.ink;
    out = luminance(a) >= luminance(b) ? { light: a, dark: b, fallback: true } : { light: b, dark: a, fallback: true };
  }
  cacheKey = key;
  cached = out;
  return out;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** A steady pseudo-random 0..1 for a cell, so specks and wobble stay put. */
function hash(a: number, b: number, salt = 0): number {
  let h = (a * 374761393 + b * 668265263 + salt * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A rectangle's outline, its corners nudged by the theme's wobble (Sketchbook's pencil). */
function wobblyRect(g: G, x: number, y: number, w: number, h: number, wobble: number, seed: number): void {
  const j = (k: number): number => (hash(seed, k) - 0.5) * wobble * 6;
  g.beginPath();
  g.moveTo(x + j(1), y + j(2));
  g.lineTo(x + w + j(3), y + j(4));
  g.lineTo(x + w + j(5), y + h + j(6));
  g.lineTo(x + j(7), y + h + j(8));
  g.closePath();
}

function star(g: G, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * TAU - TAU / 4;
    const k = i % 2 === 0 ? r : r * 0.38;
    g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  g.closePath();
  g.fill();
}

/** A sun: a disc and rays, in `fill`, outlined in `line`. */
export function drawSun(g: G, x: number, y: number, r: number, fill: string, line: string, lineWidth: number): void {
  g.save();
  g.strokeStyle = line;
  g.lineWidth = lineWidth;
  g.lineCap = 'round';
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * TAU;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * r * 1.25, y + Math.sin(a) * r * 1.25);
    g.lineTo(x + Math.cos(a) * r * 1.7, y + Math.sin(a) * r * 1.7);
    g.stroke();
  }
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = fill;
  g.fill();
  g.stroke();
  g.restore();
}

/** A crescent moon in `fill` on a disc of `back`, outlined in `line`. */
export function drawMoon(g: G, x: number, y: number, r: number, fill: string, back: string, line: string, lineWidth: number): void {
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = back;
  g.fill();
  g.strokeStyle = line;
  g.lineWidth = lineWidth;
  g.stroke();
  // The crescent: a disc with a bite taken out of it.
  g.beginPath();
  g.arc(x - r * 0.08, y, r * 0.66, 0, TAU);
  g.arc(x + r * 0.22, y - r * 0.16, r * 0.54, 0, TAU, true);
  g.fillStyle = fill;
  g.fill('evenodd');
  g.restore();
}

// ---------------------------------------------------------------------------
// The level
// ---------------------------------------------------------------------------

/**
 * A lamp's beam, in world units: a fan from the shade over its first cells,
 * then straight lanes to where stone stops each one. `flash` (0..1) brightens
 * it just after it comes on.
 */
export function drawBeam(g: G, t: ThemeTokens, c: LightColors, lamp: Lamp, cols: number, tile: number, flash: number): void {
  if (lamp.lanes.length === 0) return;
  const cell = (i: number): { x: number; y: number } => ({ x: (i % cols) * tile, y: Math.floor(i / cols) * tile });
  const lx = lamp.thing.col * tile;
  const ly = lamp.thing.row * tile;
  const half = tile / 2;
  g.save();
  const vertical = lamp.dir === 'down' || lamp.dir === 'up';
  // Brightest at the lamp, fading along the beam.
  const ends = lamp.lanes.flatMap((l) => [cell(l.from), cell(l.to)]);
  const reach =
    lamp.dir === 'down'
      ? Math.max(...ends.map((p) => p.y)) + tile
      : lamp.dir === 'up'
        ? Math.min(...ends.map((p) => p.y))
        : lamp.dir === 'right'
          ? Math.max(...ends.map((p) => p.x)) + tile
          : Math.min(...ends.map((p) => p.x));
  // On a pale backdrop (Sketchbook's paper) the light barely shows: the beam is denser there, and edged.
  const pale = contrast(c.light, t['world-bg']) < MIN_CONTRAST;
  const near = (pale ? 0.62 : 0.42) + 0.3 * flash;
  const far = (pale ? 0.3 : 0.1) + 0.2 * flash;
  const rgb = parseColor(c.light);
  if (rgb) {
    const fade = vertical ? g.createLinearGradient(0, ly + half, 0, reach) : g.createLinearGradient(lx + half, 0, reach, 0);
    const rgba = (a: number): string => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.min(1, a)})`;
    fade.addColorStop(0, rgba(near));
    fade.addColorStop(1, rgba(far));
    g.fillStyle = fade;
  } else {
    // A colour it cannot take apart: the token itself, see-through, without the fade.
    g.fillStyle = c.light;
    g.globalAlpha = (near + far) / 2;
  }
  if (t.glow > 0) {
    g.shadowColor = c.light;
    g.shadowBlur = t.glow * 2;
  }
  g.beginPath();
  for (const lane of lamp.lanes) {
    const a = cell(lane.from);
    const b = cell(lane.to);
    if (vertical) {
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y) + tile;
      // The first cell is the fan's: lanes start one cell further out.
      if (lamp.dir === 'down') g.rect(a.x, top + tile, tile, Math.max(0, bottom - top - tile));
      else g.rect(a.x, top, tile, Math.max(0, bottom - top - tile));
    } else {
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x) + tile;
      if (lamp.dir === 'right') g.rect(left + tile, a.y, Math.max(0, right - left - tile), tile);
      else g.rect(left, a.y, Math.max(0, right - left - tile), tile);
    }
  }
  // The fan: from the shade's mouth to the full width one cell out.
  const first = lamp.lanes.map((l) => cell(l.from));
  if (vertical) {
    const x0 = Math.min(...first.map((p) => p.x));
    const x1 = Math.max(...first.map((p) => p.x)) + tile;
    const mouth = lamp.dir === 'down' ? ly + tile * 0.82 : ly + tile * 0.18;
    const far = lamp.dir === 'down' ? first[0]!.y + tile : first[0]!.y;
    g.moveTo(lx + half - tile * 0.28, mouth);
    g.lineTo(lx + half + tile * 0.28, mouth);
    g.lineTo(x1, far);
    g.lineTo(x0, far);
    g.closePath();
  } else {
    const y0 = Math.min(...first.map((p) => p.y));
    const y1 = Math.max(...first.map((p) => p.y)) + tile;
    const mouth = lamp.dir === 'right' ? lx + tile * 0.82 : lx + tile * 0.18;
    const far = lamp.dir === 'right' ? first[0]!.x + tile : first[0]!.x;
    g.moveTo(mouth, ly + half - tile * 0.28);
    g.lineTo(mouth, ly + half + tile * 0.28);
    g.lineTo(far, y1);
    g.lineTo(far, y0);
    g.closePath();
  }
  g.fill();
  if (pale) {
    // Pencil hatching in the dark colour, so the beam reads on paper.
    const xs = [lx, lx + tile, ...ends.map((p) => p.x), ...ends.map((p) => p.x + tile)];
    const ys = [ly, ly + tile, ...ends.map((p) => p.y), ...ends.map((p) => p.y + tile)];
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    g.clip();
    g.shadowBlur = 0;
    g.globalAlpha = 0.2 + 0.2 * flash;
    g.strokeStyle = c.dark;
    g.lineWidth = Math.max(1.5, t['outline-width'] * 0.75);
    const step = tile * 0.24;
    g.beginPath();
    for (let d = x0 - (y1 - y0); d < x1; d += step) {
      g.moveTo(d, y1);
      g.lineTo(d + (y1 - y0), y0);
    }
    g.stroke();
  }
  g.restore();
}

/**
 * The burst over a door when its team clears: rays and a ring flying out from
 * (x, y), `k` from 0 (the clear) to 1 (gone). Dark under light, so it reads
 * on any backdrop.
 */
export function drawBurst(g: G, t: ThemeTokens, c: LightColors, x: number, y: number, tile: number, k: number): void {
  const fade = 1 - k * k;
  const r0 = tile * (0.5 + 1.2 * k);
  const r1 = r0 + tile * (0.3 + 0.6 * (1 - k));
  g.save();
  g.lineCap = 'round';
  g.globalAlpha = fade;
  for (const [color, width] of [
    [c.dark, tile * 0.22],
    [c.light, tile * 0.12],
  ] as const) {
    g.strokeStyle = color;
    g.lineWidth = width;
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU + 0.26;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
      g.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
      g.stroke();
    }
  }
  g.beginPath();
  g.arc(x, y, tile * (0.4 + 2 * k), 0, TAU);
  g.strokeStyle = t.good;
  g.lineWidth = tile * 0.12 * fade + 1;
  g.stroke();
  g.restore();
}

/** One glow block, lit or dark. `pop` (0..1) swells it a little just after it changes. */
export function drawGlowBlock(g: G, t: ThemeTokens, c: LightColors, r: Rect, lit: boolean, col: number, row: number, pop: number): void {
  const inset = r.w * 0.04 - pop * r.w * 0.04;
  const x = r.x + inset;
  const y = r.y + inset;
  const w = r.w - inset * 2;
  const h = r.h - inset * 2;
  const line = Math.max(2, t['outline-width']);
  g.save();
  if (lit) {
    if (t.glow > 0) {
      g.shadowColor = c.light;
      g.shadowBlur = t.glow * 1.5;
    }
    g.fillStyle = c.light;
    wobblyRect(g, x, y, w, h, t.wobble, col * 31 + row);
    g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = c.dark;
    g.globalAlpha = 0.45;
    g.lineWidth = line;
    g.stroke();
    // A bright top rim and a small sun mark.
    g.globalAlpha = 0.5;
    g.fillStyle = c.dark;
    g.fillRect(x + w * 0.12, y + h * 0.1, w * 0.76, Math.max(2, h * 0.06));
    g.globalAlpha = 0.55;
    const cx = x + w / 2;
    const cy = y + h * 0.56;
    g.beginPath();
    g.arc(cx, cy, w * 0.09, 0, TAU);
    g.fill();
    g.strokeStyle = c.dark;
    g.lineWidth = Math.max(1.5, w * 0.04);
    g.lineCap = 'round';
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * w * 0.15, cy + Math.sin(a) * w * 0.15);
      g.lineTo(cx + Math.cos(a) * w * 0.23, cy + Math.sin(a) * w * 0.23);
      g.stroke();
    }
  } else {
    g.fillStyle = c.dark;
    wobblyRect(g, x, y, w, h, t.wobble, col * 31 + row);
    g.fill();
    // A hard rim, half way between the dark and the light, so dark blocks
    // stand off an already dark backdrop.
    g.strokeStyle = c.light;
    g.globalAlpha = 0.55;
    g.lineWidth = line;
    wobblyRect(g, x + line, y + line, w - line * 2, h - line * 2, t.wobble, col * 17 + row);
    g.stroke();
    // Star specks.
    g.globalAlpha = 0.85;
    g.fillStyle = c.light;
    star(g, x + w * (0.25 + hash(col, row, 1) * 0.2), y + h * (0.28 + hash(col, row, 2) * 0.2), w * 0.09);
    star(g, x + w * (0.6 + hash(col, row, 3) * 0.15), y + h * (0.6 + hash(col, row, 4) * 0.15), w * 0.06);
  }
  g.restore();
}

/** A lamp: a cord or bracket, a shade, and a bulb that shines when it is on. */
export function drawLamp(g: G, t: ThemeTokens, c: LightColors, lamp: Lamp, tile: number, on: boolean, mount: 'ceiling' | 'wall' | 'none'): void {
  const x = lamp.thing.col * tile + tile / 2;
  const y = lamp.thing.row * tile + tile / 2;
  const line = Math.max(2, t['outline-width']);
  const angle = lamp.dir === 'down' ? 0 : lamp.dir === 'up' ? Math.PI : lamp.dir === 'right' ? -Math.PI / 2 : Math.PI / 2;
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  if (mount !== 'none') {
    // Cord (or bracket) back to whatever it hangs from.
    g.beginPath();
    g.moveTo(0, -tile * 0.5);
    g.lineTo(0, -tile * 0.12);
    g.stroke();
  }
  // Bulb.
  g.beginPath();
  g.arc(0, tile * 0.2, tile * 0.16, 0, TAU);
  if (on) {
    if (t.glow > 0) {
      g.shadowColor = c.light;
      g.shadowBlur = t.glow * 2;
    }
    g.fillStyle = c.light;
    g.fill();
    g.shadowBlur = 0;
  } else {
    g.fillStyle = c.dark;
    g.fill();
  }
  g.stroke();
  // Shade: a dome over the bulb.
  g.beginPath();
  g.moveTo(-tile * 0.36, tile * 0.22);
  g.quadraticCurveTo(-tile * 0.3, -tile * 0.18, 0, -tile * 0.18);
  g.quadraticCurveTo(tile * 0.3, -tile * 0.18, tile * 0.36, tile * 0.22);
  g.closePath();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.stroke();
  g.restore();
}

/** A lever on the floor: a base and a stick tipped left (at rest) or right (thrown). `swing` eases the stick between. */
export function drawLever(g: G, t: ThemeTokens, c: LightColors, x: number, floorY: number, tile: number, swing: number, ready: boolean): void {
  const line = Math.max(2, t['outline-width']);
  const angle = -0.65 + 1.3 * swing;
  const pivotY = floorY - tile * 0.2;
  const tipX = x + Math.sin(angle) * tile * 0.55;
  const tipY = pivotY - Math.cos(angle) * tile * 0.55;
  const knob = tile * 0.16;
  g.save();
  g.lineCap = 'round';
  // Someone can throw it: a ring of light round the knob.
  if (ready) {
    g.beginPath();
    g.arc(tipX, tipY, knob * 2, 0, TAU);
    g.fillStyle = c.light;
    g.globalAlpha = 0.28;
    g.fill();
    g.globalAlpha = 1;
  }
  // Stick: a light bar in a dark outline, readable on lit and dark ground alike.
  g.beginPath();
  g.moveTo(x, pivotY);
  g.lineTo(tipX, tipY);
  g.strokeStyle = c.dark;
  g.lineWidth = tile * 0.13 + line * 2;
  g.stroke();
  g.strokeStyle = t['world-item'];
  g.lineWidth = tile * 0.13;
  g.stroke();
  g.beginPath();
  g.arc(tipX, tipY, knob, 0, TAU);
  g.fillStyle = ready ? c.light : t['world-item'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = c.dark;
  g.stroke();
  // Base.
  g.beginPath();
  g.roundRect(x - tile * 0.36, floorY - tile * 0.24, tile * 0.72, tile * 0.24, Math.min(t['radius-s'], tile * 0.12));
  g.fillStyle = t['world-wall'];
  g.fill();
  g.strokeStyle = c.dark;
  g.stroke();
  g.restore();
}

/** A plate on the floor; it sinks when held (`press` 0..1). */
export function drawPlate(g: G, t: ThemeTokens, c: LightColors, x: number, floorY: number, tile: number, press: number): void {
  const line = Math.max(2, t['outline-width']);
  const h = tile * (0.18 - 0.1 * press);
  g.save();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.beginPath();
  g.roundRect(x - tile * 0.42, floorY - h, tile * 0.84, h, Math.min(t['radius-s'], h / 2));
  g.fillStyle = press > 0.5 ? c.light : t['world-line'];
  g.fill();
  g.stroke();
  g.restore();
}

/** A dashed wire from a lever or plate to a lamp: up (or down) to the lamp's height, then across. */
export function drawWire(g: G, t: ThemeTokens, from: { x: number; y: number }, to: { x: number; y: number }, tile: number, live: number): void {
  g.save();
  g.strokeStyle = t['world-line'];
  g.globalAlpha = 0.45 + 0.4 * live;
  g.lineWidth = Math.max(2, tile * 0.05);
  g.setLineDash([tile * 0.14, tile * 0.12]);
  g.beginPath();
  g.moveTo(from.x, from.y);
  g.lineTo(from.x, to.y);
  g.lineTo(to.x, to.y);
  g.stroke();
  g.restore();
}

/**
 * A door standing on the floor at (x, floorY): an arch with a sun or a moon,
 * and a pip above it for each member of its side, filled when they are home.
 */
export function drawDoor(g: G, t: ThemeTokens, c: LightColors, role: Role, x: number, floorY: number, tile: number, home: number, total: number, glow: number): void {
  const line = Math.max(2, t['outline-width']);
  const w = tile * 0.84;
  const h = tile * 1.3;
  const fill = role === 'light' ? c.light : c.dark;
  const mark = role === 'light' ? c.dark : c.light;
  g.save();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  if (glow > 0 && t.glow > 0) {
    g.shadowColor = c.light;
    g.shadowBlur = t.glow * 2 * glow;
  }
  g.beginPath();
  g.moveTo(x - w / 2, floorY);
  g.lineTo(x - w / 2, floorY - h + w / 2);
  g.arc(x, floorY - h + w / 2, w / 2, Math.PI, 0);
  g.lineTo(x + w / 2, floorY);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.shadowBlur = 0;
  g.stroke();
  // The rim in the other colour, so both doors read on any backdrop.
  g.strokeStyle = mark;
  g.globalAlpha = 0.6;
  g.lineWidth = line * 0.8;
  g.beginPath();
  g.moveTo(x - w / 2 + line * 1.6, floorY);
  g.lineTo(x - w / 2 + line * 1.6, floorY - h + w / 2);
  g.arc(x, floorY - h + w / 2, w / 2 - line * 1.6, Math.PI, 0);
  g.lineTo(x + w / 2 - line * 1.6, floorY);
  g.stroke();
  g.globalAlpha = 1;
  const ey = floorY - h * 0.55;
  if (role === 'light') drawSun(g, x, ey, tile * 0.13, mark, mark, Math.max(1.5, tile * 0.04));
  else drawMoon(g, x, ey, tile * 0.2, mark, fill, fill, 1);
  // Pips: one per member of this side.
  const gap = tile * 0.26;
  const left = x - ((total - 1) * gap) / 2;
  for (let i = 0; i < total; i += 1) {
    g.beginPath();
    g.arc(left + i * gap, floorY - h - tile * 0.2, tile * 0.09, 0, TAU);
    g.fillStyle = i < home ? fill : t['world-bg'];
    g.fill();
    g.lineWidth = Math.max(1.5, line * 0.7);
    g.strokeStyle = i < home ? mark : c.light;
    g.stroke();
  }
  g.restore();
}

/**
 * A role badge, `size` across (stage or world units, whatever `g` is in): a
 * sun for Light, a crescent for Shadow. Each carries both colours, so it reads
 * on lit floor, dark floor and any backdrop.
 */
export function drawBadge(g: G, t: ThemeTokens, c: LightColors, role: Role, x: number, y: number, size: number): void {
  const r = size / 2;
  const line = Math.max(1.5, size * 0.08);
  g.save();
  if (role === 'light') {
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fillStyle = c.dark;
    g.fill();
    drawSun(g, x, y, r * 0.42, c.light, c.light, line);
  } else {
    drawMoon(g, x, y, r, c.light, c.dark, c.light, line);
  }
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.lineWidth = line * 0.7;
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/** A soft glow behind a Light player, or a soft shade behind a Shadow player. */
export function drawAura(g: G, c: LightColors, role: Role, x: number, y: number, size: number): void {
  g.save();
  g.globalAlpha = role === 'light' ? 0.35 : 0.5;
  g.fillStyle = role === 'light' ? c.light : c.dark;
  g.beginPath();
  g.arc(x, y, size * 0.62, 0, TAU);
  g.fill();
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

/** The thumbnail: a lamp lighting a bridge of glow blocks, dark blocks beside it, a sun and a moon. */
export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  const c = lightColors(t);
  const tile = height / 5;
  g.save();
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  const cols = Math.ceil(width / tile);
  const floorRow = 3.4;
  const beamCols = [Math.floor(cols / 2) - 1, Math.floor(cols / 2), Math.floor(cols / 2) + 1];
  // The beam.
  g.globalAlpha = 0.25;
  g.fillStyle = c.light;
  g.beginPath();
  const bx = beamCols[0]! * tile;
  g.moveTo(bx + tile * 1.2, tile * 0.9);
  g.lineTo(bx + tile * 1.8, tile * 0.9);
  g.lineTo(bx + tile * 3, floorRow * tile);
  g.lineTo(bx, floorRow * tile);
  g.closePath();
  g.fill();
  g.globalAlpha = 1;
  for (let col = 0; col < cols; col += 1) {
    const lit = beamCols.includes(col);
    drawGlowBlock(g, t, c, { x: col * tile, y: floorRow * tile, w: tile, h: tile }, lit, col, 0, 0);
  }
  g.fillStyle = t['world-wall'];
  g.fillRect(0, (floorRow + 1) * tile, width, height);
  // The lamp, hanging from the top.
  const fake = { thing: { col: beamCols[1]!, row: 0 }, dir: 'down' } as unknown as Lamp;
  drawLamp(g, t, c, fake, tile, true, 'ceiling');
  drawBadge(g, t, c, 'light', beamCols[1]! * tile + tile / 2, (floorRow - 0.6) * tile, tile * 0.9);
  drawBadge(g, t, c, 'shadow', tile * 1.5, (floorRow - 0.6) * tile, tile * 0.9);
  drawBadge(g, t, c, 'shadow', width - tile * 1.5, (floorRow - 0.6) * tile, tile * 0.9);
  g.restore();
}

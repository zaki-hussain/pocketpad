// Pillow Brawl's drawing: the water, swells, the raft and what stands on it,
// pillows, wind-up wedges, dizzy stars, feathers and splashes. Every colour that
// is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, createRandom } from '../../sdk/helpers.ts';
import type { Vec2 } from '../../sdk/helpers.ts';
import { CENTRE, reach } from './rafts.ts';
import type { Post, Raft } from './rafts.ts';
import type { Effect, Swell } from './world.ts';

type G = CanvasRenderingContext2D;
type Ink = Pick<PlayerColor, 'base' | 'dark' | 'light'>;

const line = (t: ThemeTokens, k = 1): number => Math.max(2, t['outline-width'] * k);
/** A thick stroke (foam, rings, beams), in step with the theme's outline. */
const thick = (t: ThemeTokens, k: number): number => Math.max(1, t['outline-width'] * k);

/**
 * The open water. No theme has a water colour, so it is the muted team blue
 * laid over the scene's back colour: blue in every theme, never a player's.
 */
function fillWater(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(x, y, w, h);
  g.globalAlpha = 0.6;
  g.fillStyle = t['team-2'];
  g.fillRect(x, y, w, h);
  g.globalAlpha = 1;
}

function outlinePath(g: G, points: readonly Vec2[], dx = 0, dy = 0): void {
  g.beginPath();
  points.forEach((p, i) => (i === 0 ? g.moveTo(p.x + dx, p.y + dy) : g.lineTo(p.x + dx, p.y + dy)));
  g.closePath();
}

// ---------------------------------------------------------------------------
// Water
// ---------------------------------------------------------------------------

/** Open water: deep at the edges, lighter round the raft, with ripples drifting by. `storm` (0 to 1) darkens it and makes it choppy. */
export function drawWater(g: G, t: ThemeTokens, width: number, height: number, now: number, storm = 0): void {
  fillWater(g, t, 0, 0, width, height);
  // Deeper towards the edges: one soft oval gradient, from the blue to the void.
  g.save();
  g.translate(CENTRE.x, CENTRE.y);
  g.scale(1, 0.58);
  const deep = g.createRadialGradient(0, 0, 0, 0, 0, 1100);
  deep.addColorStop(0, t['team-2']);
  deep.addColorStop(0.45, t['team-2']);
  deep.addColorStop(1, t['world-void']);
  g.fillStyle = deep;
  g.globalAlpha = 0.35;
  g.fillRect(-CENTRE.x, -CENTRE.y / 0.58, width, height / 0.58);
  g.restore();
  if (storm > 0) {
    g.globalAlpha = 0.25 * storm;
    g.fillStyle = t['world-void'];
    g.fillRect(0, 0, width, height);
    g.globalAlpha = 1;
  }

  // Ripples: little wave marks on a loose grid, bobbing and drifting.
  g.strokeStyle = t['world-item'];
  g.lineWidth = line(t, 1);
  g.lineCap = 'round';
  const drift = (now / 1000) * (14 + 40 * storm);
  const chop = 1 + 0.7 * storm;
  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 14; col++) {
      const seed = (row * 31 + col * 17) % 23;
      const x = ((col * 150 + (row % 2) * 75 + seed * 5 + drift) % (width + 150)) - 75;
      const y = 40 + row * 92 + seed * 2 + Math.sin(now / (900 - 500 * storm) + seed) * 4 * chop;
      g.globalAlpha = (0.14 + 0.08 * Math.sin(now / 700 + seed * 1.3)) * (1 + storm);
      g.beginPath();
      g.moveTo(x - 18 * chop, y);
      g.quadraticCurveTo(x - 9 * chop, y - 7 * chop, x, y);
      g.quadraticCurveTo(x + 9 * chop, y + 7 * chop, x + 18 * chop, y);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
}

/** A swell's crest sweeping across the water: a long foamy line with a trailing band. */
export function drawSwell(g: G, t: ThemeTokens, swell: Swell, crest: number, now: number): void {
  const fade = Math.min(1, (now - swell.at) / 300);
  g.save();
  g.translate(CENTRE.x, CENTRE.y);
  g.rotate(swell.angle);
  g.lineCap = 'round';
  // The back of the wave: a wide soft band behind the crest.
  g.globalAlpha = 0.1 * fade;
  g.fillStyle = t['world-item'];
  g.fillRect(crest - 120, -1400, 120, 2800);
  // The crest itself, wavy, with foam on its front.
  const wavy = (offset: number): void => {
    g.beginPath();
    for (let s = -1400; s <= 1400; s += 40) {
      const x = crest + offset + Math.sin(s / 70 + now / 160) * 9;
      if (s === -1400) g.moveTo(x, s);
      else g.lineTo(x, s);
    }
    g.stroke();
  };
  g.strokeStyle = t['world-item'];
  g.globalAlpha = 0.3 * fade;
  g.lineWidth = thick(t, 5.3);
  wavy(0);
  g.globalAlpha = 0.85 * fade;
  g.lineWidth = thick(t, 1.7);
  wavy(6);
  g.fillStyle = t['world-item'];
  for (let s = -1380; s <= 1380; s += 55) {
    const x = crest + 16 + Math.sin(s / 33 + now / 120) * 7;
    g.globalAlpha = 0.6 * fade;
    g.beginPath();
    g.arc(x, s + Math.sin(s) * 10, thick(t, 1.3) + (Math.abs(s) % 3), 0, TAU);
    g.fill();
  }
  g.restore();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The raft
// ---------------------------------------------------------------------------

/**
 * The raft: foam round its edge, lashed logs, rope ties, and the water washing
 * over its low side as it tips. `lift` (0 to 1) is a swell passing under it.
 */
export function drawRaft(g: G, t: ThemeTokens, raft: Raft, tilt: Vec2, lift: number, now: number): void {
  const steep = Math.hypot(tilt.x, tilt.y);
  g.save();
  // A swell passing under lifts the raft a touch.
  const grow = 1 + 0.012 * lift;
  g.translate(CENTRE.x, CENTRE.y);
  g.scale(grow, grow);
  g.translate(-CENTRE.x, -CENTRE.y);

  // Foam lapping round the edge, heavier on the low side.
  g.lineJoin = 'round';
  g.strokeStyle = t['world-item'];
  g.globalAlpha = 0.3;
  g.lineWidth = thick(t, 7.3 + 1.3 * Math.sin(now / 400));
  outlinePath(g, raft.points);
  g.stroke();
  g.globalAlpha = 0.6;
  g.lineWidth = thick(t, 2.7 + Math.sin(now / 300 + 1));
  g.setLineDash([18, 22]);
  g.lineDashOffset = -now / 40;
  outlinePath(g, raft.points);
  g.stroke();
  g.setLineDash([]);
  g.globalAlpha = 1;

  // The deck: logs side by side, every other one a shade darker.
  outlinePath(g, raft.points);
  g.fillStyle = t['world-ground'];
  g.fill();
  g.save();
  outlinePath(g, raft.points);
  g.clip();
  const LOG = 58;
  const across = raft.logs === 'y';
  const span = across ? raft.hw : raft.hh;
  const length = across ? raft.hh : raft.hw;
  const count = Math.ceil((span * 2) / LOG) + 1;
  const first = -count * LOG * 0.5;
  for (let i = 0; i < count; i++) {
    const from = first + i * LOG;
    if (i % 2 === 1) {
      g.fillStyle = t['world-ground-2'];
      if (across) g.fillRect(CENTRE.x + from, CENTRE.y - length - 10, LOG, length * 2 + 20);
      else g.fillRect(CENTRE.x - length - 10, CENTRE.y + from, length * 2 + 20, LOG);
    }
    // Grain: a couple of short streaks on each log.
    g.strokeStyle = t['world-line'];
    g.lineWidth = line(t, 0.8);
    g.globalAlpha = 0.55;
    const r = createRandom(i * 977 + 13);
    for (let k = 0; k < 3; k++) {
      const along = r.float(-length * 0.85, length * 0.7);
      const off = from + r.float(LOG * 0.3, LOG * 0.7);
      const len = r.float(40, 110);
      g.beginPath();
      if (across) {
        g.moveTo(CENTRE.x + off, CENTRE.y + along);
        g.lineTo(CENTRE.x + off, CENTRE.y + along + len);
      } else {
        g.moveTo(CENTRE.x + along, CENTRE.y + off);
        g.lineTo(CENTRE.x + along + len, CENTRE.y + off);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    // The gap between two logs.
    g.strokeStyle = t['world-wall-edge'];
    g.globalAlpha = 0.45;
    g.lineWidth = line(t, 1);
    g.beginPath();
    if (across) {
      g.moveTo(CENTRE.x + from, CENTRE.y - length - 10);
      g.lineTo(CENTRE.x + from, CENTRE.y + length + 10);
    } else {
      g.moveTo(CENTRE.x - length - 10, CENTRE.y + from);
      g.lineTo(CENTRE.x + length + 10, CENTRE.y + from);
    }
    g.stroke();
    g.globalAlpha = 1;
  }

  // Two rope ties across the logs.
  for (const side of [-1, 1]) {
    const at = side * length * 0.62;
    g.fillStyle = t['world-wall-edge'];
    if (across) g.fillRect(CENTRE.x - span - 10, CENTRE.y + at - 8, span * 2 + 20, 16);
    else g.fillRect(CENTRE.x + at - 8, CENTRE.y - span - 10, 16, span * 2 + 20);
    g.strokeStyle = t['world-line'];
    g.lineWidth = line(t, 0.8);
    g.beginPath();
    for (let s = -span; s <= span; s += 14) {
      if (across) {
        g.moveTo(CENTRE.x + s, CENTRE.y + at - 7);
        g.lineTo(CENTRE.x + s + 8, CENTRE.y + at + 7);
      } else {
        g.moveTo(CENTRE.x + at - 7, CENTRE.y + s);
        g.lineTo(CENTRE.x + at + 7, CENTRE.y + s + 8);
      }
    }
    g.stroke();
  }

  // Water washing over the low side, deeper the more it tips.
  if (steep > 0.03) {
    const dx = tilt.x / steep;
    const dy = tilt.y / steep;
    const e = reach(raft, dx, dy);
    g.fillStyle = t['team-2'];
    g.translate(CENTRE.x, CENTRE.y);
    g.rotate(Math.atan2(dy, dx));
    const depth = Math.min(1, steep * 3);
    for (let k = 0; k < 4; k++) {
      g.globalAlpha = 0.12 * depth;
      g.fillRect(e - (k + 1) * 26 * depth - 4, -2000, 400, 4000);
    }
    g.globalAlpha = 1;
  }
  g.restore();

  // The rim.
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = line(t, 2.5);
  outlinePath(g, raft.points);
  g.stroke();
  g.restore();
}

/** The mast or a barrel, seen from above. */
export function drawPost(g: G, t: ThemeTokens, post: Post, now: number): void {
  g.beginPath();
  g.ellipse(post.x + 6, post.y + 9, post.r, post.r * 0.9, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  if (post.kind === 'barrel') {
    g.beginPath();
    g.arc(post.x, post.y, post.r, 0, TAU);
    g.fillStyle = t['world-wall'];
    g.fill();
    g.lineWidth = line(t, 1.5);
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
    g.beginPath();
    g.arc(post.x, post.y, post.r * 0.7, 0, TAU);
    g.fillStyle = t['world-ground-2'];
    g.fill();
    g.stroke();
    g.lineWidth = line(t, 0.8);
    g.beginPath();
    for (const k of [-0.3, 0, 0.3]) {
      g.moveTo(post.x - post.r * 0.6, post.y + k * post.r);
      g.lineTo(post.x + post.r * 0.6, post.y + k * post.r);
    }
    g.stroke();
    return;
  }
  // The mast: a cross-beam, the pole's top, and a little flag that flutters.
  g.lineCap = 'round';
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = thick(t, 6);
  g.beginPath();
  g.moveTo(post.x - post.r * 2.2, post.y - 4);
  g.lineTo(post.x + post.r * 2.2, post.y - 4);
  g.stroke();
  g.strokeStyle = t['world-wall'];
  g.lineWidth = thick(t, 3.7);
  g.stroke();
  const wave = Math.sin(now / 180) * 6;
  g.beginPath();
  g.moveTo(post.x + 6, post.y - post.r * 0.4);
  g.quadraticCurveTo(post.x + 40, post.y - post.r * 0.9 + wave, post.x + 70, post.y - post.r * 0.6 + wave);
  g.lineTo(post.x + 6, post.y + post.r * 0.2);
  g.closePath();
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = line(t, 1);
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.arc(post.x, post.y, post.r, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line(t, 1.5);
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.beginPath();
  g.arc(post.x, post.y, post.r * 0.45, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.fill();
  g.stroke();
}

// ---------------------------------------------------------------------------
// Pillows and swings
// ---------------------------------------------------------------------------

/** A pillow in the player's colour, `angle` along its long side. */
export function drawPillow(g: G, t: ThemeTokens, x: number, y: number, angle: number, ink: Ink, size = 1): void {
  const w = 50 * size;
  const h = 34 * size;
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.lineWidth = line(t, 1);
  g.strokeStyle = ink.dark;
  // Corner tufts first, so the body sits over them.
  g.fillStyle = ink.light;
  for (const [cx, cy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    g.beginPath();
    g.arc((cx * w) / 2, (cy * h) / 2, 6 * size, 0, TAU);
    g.fill();
    g.stroke();
  }
  // A plump body: the sides bow out a little.
  g.beginPath();
  g.moveTo(-w / 2, -h / 2);
  g.quadraticCurveTo(0, -h / 2 - 6 * size, w / 2, -h / 2);
  g.quadraticCurveTo(w / 2 + 5 * size, 0, w / 2, h / 2);
  g.quadraticCurveTo(0, h / 2 + 6 * size, -w / 2, h / 2);
  g.quadraticCurveTo(-w / 2 - 5 * size, 0, -w / 2, -h / 2);
  g.closePath();
  g.fill();
  g.stroke();
  // The seam.
  g.globalAlpha = 0.5;
  g.lineWidth = line(t, 0.7);
  g.setLineDash([5 * size, 5 * size]);
  g.beginPath();
  g.moveTo(-w / 2 + 8 * size, 0);
  g.lineTo(w / 2 - 8 * size, 0);
  g.stroke();
  g.setLineDash([]);
  g.globalAlpha = 1;
  g.restore();
}

/** The floor wedge of a wallop being wound: as far as it will reach, filling as it charges. */
export function drawWedge(g: G, t: ThemeTokens, x: number, y: number, facing: number, arc: number, radius: number, charge: number, ink: Ink, now: number): void {
  const r = radius * (0.45 + 0.55 * charge);
  const full = charge >= 1;
  g.save();
  g.beginPath();
  g.moveTo(x, y);
  g.arc(x, y, r, facing - arc, facing + arc);
  g.closePath();
  g.fillStyle = ink.base;
  g.globalAlpha = full ? 0.3 + 0.12 * Math.sin(now / 60) : 0.22;
  g.fill();
  g.globalAlpha = full ? 1 : 0.75;
  g.lineWidth = line(t, full ? 1.6 : 1.1);
  g.lineJoin = 'round';
  g.strokeStyle = ink.dark;
  g.stroke();
  // The full reach, faintly, so the wedge shows how far it has left to grow.
  if (!full) {
    g.globalAlpha = 0.35;
    g.setLineDash([8, 10]);
    g.beginPath();
    g.arc(x, y, radius, facing - arc, facing + arc);
    g.stroke();
    g.setLineDash([]);
  }
  g.restore();
}

/** A swing sweeping round: a smear in the swinger's colour that fades as it goes. */
export function drawSmear(g: G, t: ThemeTokens, x: number, y: number, facing: number, arc: number, radius: number, u: number, big: boolean, ink: Ink): void {
  const from = facing + arc;
  const to = facing + arc - 2 * arc * Math.min(1, u * 1.6);
  g.save();
  g.lineCap = 'round';
  g.globalAlpha = 0.65 * (1 - u);
  g.strokeStyle = ink.light;
  g.lineWidth = thick(t, big ? 10 : 6);
  g.beginPath();
  g.arc(x, y, radius * 0.72, to, from);
  g.stroke();
  g.globalAlpha = 0.5 * (1 - u);
  g.strokeStyle = ink.base;
  g.lineWidth = thick(t, big ? 2.7 : 1.7);
  g.beginPath();
  g.arc(x, y, radius * 0.72 + (big ? 16 : 10), to, from);
  g.stroke();
  g.restore();
}

/** Dizzy stars circling above a head. */
export function drawStars(g: G, t: ThemeTokens, x: number, y: number, count: number, now: number): void {
  if (count <= 0) return;
  g.save();
  g.lineJoin = 'round';
  g.lineWidth = line(t, 1);
  g.strokeStyle = t.outline;
  g.fillStyle = t.warn;
  for (let i = 0; i < count; i++) {
    const a = now / 330 + (i / count) * TAU;
    const sx = x + Math.cos(a) * 50;
    const sy = y + Math.sin(a) * 16;
    const r = 18 + (Math.sin(a) + 1) * 2.5;
    g.beginPath();
    for (let k = 0; k < 10; k++) {
      const rr = k % 2 === 0 ? r : r * 0.45;
      const ka = -Math.PI / 2 + (k / 10) * TAU + now / 500;
      if (k === 0) g.moveTo(sx + Math.cos(ka) * rr, sy + Math.sin(ka) * rr);
      else g.lineTo(sx + Math.cos(ka) * rr, sy + Math.sin(ka) * rr);
    }
    g.closePath();
    g.fill();
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// In the water
// ---------------------------------------------------------------------------

/** Rings round a swimmer's head where it meets the water. */
export function drawRipple(g: G, t: ThemeTokens, x: number, y: number, now: number, size = 1): void {
  g.save();
  g.strokeStyle = t['world-item'];
  g.lineWidth = line(t, 1);
  for (let k = 0; k < 2; k++) {
    const u = ((now / 900 + k * 0.5) % 1 + 1) % 1;
    g.globalAlpha = 0.7 * (1 - u);
    g.beginPath();
    g.ellipse(x, y, (30 + u * 26) * size, (11 + u * 9) * size, 0, 0, TAU);
    g.stroke();
  }
  g.restore();
}

/** A rubber ring for a player whose phone is away, striped in the theme's alarm colour. */
export function drawRubberRing(g: G, t: ThemeTokens, x: number, y: number): void {
  g.save();
  g.lineWidth = thick(t, 5.3);
  g.strokeStyle = t['world-item'];
  g.beginPath();
  g.ellipse(x, y, 38, 20, 0, 0, TAU);
  g.stroke();
  g.strokeStyle = t.bad;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + Math.PI / 4;
    g.beginPath();
    g.ellipse(x, y, 38, 20, 0, a - 0.22, a + 0.22);
    g.stroke();
  }
  g.lineWidth = line(t, 0.8);
  g.strokeStyle = t.outline;
  g.beginPath();
  g.ellipse(x, y, 46, 28, 0, 0, TAU);
  g.stroke();
  g.beginPath();
  g.ellipse(x, y, 30, 12, 0, 0, TAU);
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

/** Feathers, splashes, puffs, ripples and "+1"s, over `lifeMs`. `inkOf` gives a player's colours, or null if gone. */
export function drawEffect(g: G, t: ThemeTokens, e: Effect, now: number, lifeMs: number, inkOf: (id: string) => Ink | null): void {
  const age = now - e.at;
  const u = age / lifeMs;
  if (u < 0 || u >= 1) return;
  g.save();
  if (e.kind === 'feathers') {
    const ink = inkOf(e.owner);
    const r = createRandom(e.seed);
    const n = e.big ? 12 : 7;
    const s = age / 1000;
    for (let i = 0; i < n; i++) {
      const a = e.angle + r.float(-1.3, 1.3);
      const speed = r.float(120, e.big ? 420 : 260);
      const travel = (speed * (1 - Math.exp(-s * 4))) / 4;
      const fx = e.x + Math.cos(a) * travel + Math.sin(s * 5 + i) * 8;
      const fy = e.y + Math.sin(a) * travel + s * 30 - 20;
      const spin = r.float(-6, 6);
      g.save();
      g.globalAlpha = 1 - u;
      g.translate(fx, fy);
      g.rotate(a + s * spin);
      g.beginPath();
      g.ellipse(0, 0, 11, 4.5, 0, 0, TAU);
      g.fillStyle = ink?.light ?? t['world-item'];
      g.fill();
      g.lineWidth = line(t, 0.6);
      g.strokeStyle = ink?.dark ?? t.outline;
      g.stroke();
      g.beginPath();
      g.moveTo(-11, 0);
      g.lineTo(9, 0);
      g.stroke();
      g.restore();
    }
  } else if (e.kind === 'splash') {
    // A crown of water: rings going out, drops going up and falling back.
    g.strokeStyle = t['world-item'];
    for (let k = 0; k < 2; k++) {
      const v = Math.min(1, u * 1.6 - k * 0.25);
      if (v <= 0) continue;
      g.globalAlpha = 0.8 * (1 - v);
      g.lineWidth = thick(t, 2.7) * (1 - v) + line(t, 0.7);
      g.beginPath();
      g.ellipse(e.x, e.y, 30 + v * 90, 12 + v * 36, 0, 0, TAU);
      g.stroke();
    }
    g.fillStyle = t['world-item'];
    const s = age / 1000;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      const out = 30 + s * 160;
      const up = 260 * s - 600 * s * s;
      if (up < -10) continue;
      g.globalAlpha = 1 - u;
      g.beginPath();
      g.arc(e.x + Math.cos(a) * out, e.y + Math.sin(a) * out * 0.4 - up, 7 - u * 4, 0, TAU);
      g.fill();
    }
  } else if (e.kind === 'ripple') {
    g.strokeStyle = t['world-item'];
    g.lineWidth = line(t, 1.2);
    g.globalAlpha = 1 - u;
    g.beginPath();
    g.ellipse(e.x, e.y, 20 + u * 80, 8 + u * 30, 0, 0, TAU);
    g.stroke();
  } else if (e.kind === 'puff') {
    // A swing or a bump that found someone still safe.
    if (u < 0.4) {
      const v = u / 0.4;
      g.globalAlpha = 1 - v;
      g.strokeStyle = t['world-item'];
      g.lineWidth = line(t, 1.2);
      g.beginPath();
      g.arc(e.x, e.y, 34 + v * 24, 0, TAU);
      g.stroke();
    }
  } else if (e.kind === 'pop') {
    // "+1" rising over the scorer, in their colour.
    const ink = inkOf(e.owner);
    if (ink && u < 0.75) {
      const v = u / 0.75;
      const y = e.y - 70 - v * 60;
      const size = 54 * (v < 0.15 ? 0.6 + (v / 0.15) * 0.5 : 1.1 - (v - 0.15) * 0.15);
      g.globalAlpha = v > 0.7 ? 1 - (v - 0.7) / 0.3 : 1;
      g.font = `${t['weight-display']} ${Math.round(size)}px ${t['font-display']}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = thick(t, 3.3);
      g.strokeStyle = ink.dark;
      g.strokeText('+1', e.x, y);
      g.fillStyle = ink.light;
      g.fillText('+1', e.x, y);
    }
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  // Drawn in units where the card is 640 tall, whatever its width (the library's is about 4:1).
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const H = 640;
  // Card units are about 3.5 stage pixels, so strokes are thicker by as much.
  const ow = (k2: number): number => thick(t, k2 * 3.5);
  fillWater(g, t, 0, 0, W, H);
  // Ripples.
  g.strokeStyle = t['world-item'];
  g.lineWidth = ow(1);
  g.lineCap = 'round';
  g.globalAlpha = 0.4;
  for (const [fx, fy] of [
    [0.04, 0.2],
    [0.1, 0.75],
    [0.9, 0.25],
    [0.95, 0.7],
    [0.16, 0.45],
  ] as const) {
    const x = W * fx;
    const y = H * fy;
    g.beginPath();
    g.moveTo(x - 40, y);
    g.quadraticCurveTo(x - 20, y - 16, x, y);
    g.quadraticCurveTo(x + 20, y + 16, x + 40, y);
    g.stroke();
  }
  g.globalAlpha = 1;

  // The raft across the middle, with foam round it.
  const rx = W * 0.24;
  const rw = W * 0.6;
  const ry = 70;
  const rh = H - 140;
  g.strokeStyle = t['world-item'];
  g.globalAlpha = 0.45;
  g.lineWidth = ow(3.5);
  g.beginPath();
  g.roundRect(rx, ry, rw, rh, 50);
  g.stroke();
  g.globalAlpha = 1;
  g.save();
  g.beginPath();
  g.roundRect(rx, ry, rw, rh, 50);
  g.fillStyle = t['world-ground'];
  g.fill();
  g.clip();
  g.fillStyle = t['world-ground-2'];
  for (let x = rx + 90; x < rx + rw; x += 180) g.fillRect(x, ry, 90, rh);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(rx, ry + 90, rw, 26);
  g.fillRect(rx, ry + rh - 116, rw, 26);
  g.restore();
  g.beginPath();
  g.roundRect(rx, ry, rw, rh, 50);
  g.lineWidth = ow(1.6);
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();

  // Red wallops blue towards the edge; feathers fly; green has already gone in.
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  const ax = rx + rw * 0.36;
  const bx = rx + rw * 0.7;
  drawSmear(g, t, ax, 330, 0, 1.1, 380, 0.2, true, red);
  drawPillow(g, t, ax + 200, 250, 1.5, red, 3.4);
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, ax, 340, 300, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, bx, 330, 290, { expression: 'hit', rotation: 0.35 });
  g.save();
  g.translate(bx, 130);
  g.scale(3, 3);
  drawStars(g, t, 0, 0, 3, 900);
  g.restore();
  const feathers: [number, number, number][] = [
    [bx - 160, 160, 0.4],
    [bx - 120, 520, -0.6],
    [bx + 190, 200, 1.1],
    [bx - 210, 440, 2.2],
    [bx + 170, 480, -1.2],
  ];
  for (const [x, y, a] of feathers) {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.ellipse(0, 0, 40, 15, 0, 0, TAU);
    g.fillStyle = red.light;
    g.fill();
    g.lineWidth = ow(0.7);
    g.strokeStyle = red.dark;
    g.stroke();
    g.restore();
  }
  // A swimmer by the raft, head above the water.
  const sx = W * 0.12;
  const sy = 400;
  g.save();
  g.beginPath();
  g.rect(sx - 200, 0, 400, sy + 20);
  g.clip();
  drawAvatar(g, { color: 'clover', body: 'round', face: 'wide', extra: 'none' }, sx, sy - 20, 230, { expression: 'hit' });
  g.restore();
  g.strokeStyle = t['world-item'];
  g.lineWidth = ow(1.2);
  g.globalAlpha = 0.8;
  g.beginPath();
  g.ellipse(sx, sy + 22, 150, 40, 0, 0, TAU);
  g.stroke();
  g.globalAlpha = 1;
  g.restore();
}

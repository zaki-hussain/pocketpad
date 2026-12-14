// Avatar on a canvas, for games. Draws the same layers as svg.ts.

import { playerColor } from '../../../shared/palette.ts';
import type { AvatarExpression, AvatarSpec } from '../../../shared/avatar.ts';
import { AVATAR_BODY_CENTER, AVATAR_BOX, avatarLayers, resolvePaint } from './model.ts';
import type { AvatarInk, AvatarLayer } from './model.ts';

export interface DrawAvatarOptions {
  expression?: AvatarExpression;
  /** Paper-coloured sticker ring around the silhouette, for dark or busy backgrounds. */
  ring?: boolean;
  /** Radians, clockwise, about the body centre. */
  rotation?: number;
  /** Squash and stretch about the body centre. Default 1. */
  scaleX?: number;
  scaleY?: number;
  /** Mirror left to right. */
  flip?: boolean;
  /** 0 to 1. */
  alpha?: number;
  /** A soft oval under the avatar, in this colour (pass the `world-shadow` token). */
  shadow?: string;
  /** Theme colours. Defaults to the current theme's `outline` and `surface`. */
  ink?: AvatarInk;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const paths = new Map<string, Path2D>();
function path(d: string): Path2D {
  let p = paths.get(d);
  if (!p) {
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
}

let themeInk: AvatarInk | null = null;
let themeInkFor: string | undefined;
/** The theme's `glow` token in pixels, read with the ink. 0 draws no glow. */
let themeGlow = 0;

/**
 * The current theme's avatar colours, read from the CSS variables once per theme.
 * A theme whose surface is dark sets `--avatar-paper`, so eye whites stay light.
 */
export function avatarInk(): AvatarInk {
  const theme = typeof document === 'undefined' ? undefined : document.documentElement.dataset.theme;
  if (themeInk && themeInkFor === theme) return themeInk;
  let outline = '#2b2140';
  let paper = '#fff7e8';
  themeGlow = 0;
  if (typeof document !== 'undefined') {
    const style = getComputedStyle(document.documentElement);
    outline = style.getPropertyValue('--outline').trim() || outline;
    paper = style.getPropertyValue('--avatar-paper').trim() || style.getPropertyValue('--surface').trim() || paper;
    themeGlow = Math.max(0, Number.parseFloat(style.getPropertyValue('--glow')) || 0);
  }
  themeInk = { outline, paper };
  themeInkFor = theme;
  return themeInk;
}

/** How far the glow's pale rim reaches past the outline, in avatar units. */
const RIM = 2.4;

/**
 * The theme's glow: a pale rim round the silhouette in the player's light tint,
 * casting a soft halo in their colour, so every colour stands out on a dark floor.
 */
function drawGlow(ctx: Ctx, layers: AvatarLayer[], spec: AvatarSpec, glow: number, alpha: number): void {
  const color = playerColor(spec.color);
  const m = ctx.getTransform();
  // Shadows ignore the transform: size the blur in device pixels, `glow` per 100 avatar units.
  const blur = glow * Math.hypot(m.a, m.b) * (AVATAR_BOX / 100);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color.light;
  ctx.shadowColor = color.base;
  ctx.shadowBlur = blur;
  for (const layer of layers) {
    if (!layer.sil) continue;
    ctx.lineWidth = (layer.stroke ? (layer.width ?? 0) : 0) + RIM * 2;
    ctx.stroke(path(layer.d));
  }
  ctx.restore();
}

function drawLayer(ctx: Ctx, layer: AvatarLayer, spec: AvatarSpec, ink: AvatarInk, alpha: number): void {
  const color = playerColor(spec.color);
  const clipped = layer.clip !== undefined;
  if (clipped) {
    ctx.save();
    ctx.clip(path(layer.clip!));
  }
  ctx.globalAlpha = alpha * (layer.opacity ?? 1);
  const p = path(layer.d);
  if (layer.fill) {
    ctx.fillStyle = resolvePaint(layer.fill, color, ink);
    ctx.fill(p, layer.evenodd ? 'evenodd' : 'nonzero');
  }
  if (layer.stroke) {
    ctx.strokeStyle = resolvePaint(layer.stroke, color, ink);
    ctx.lineWidth = layer.width ?? 1;
    ctx.stroke(p);
  }
  if (clipped) ctx.restore();
}

/**
 * Draws an avatar with the middle of its body at (x, y).
 *
 * `size` is the side of the square the avatar is designed in, the same number
 * you would give the SVG version; the body itself is about 0.68 x size wide
 * (AVATAR_BODY_SCALE), and hats reach above it.
 */
export function drawAvatar(ctx: Ctx, spec: AvatarSpec, x: number, y: number, size: number, options: DrawAvatarOptions = {}): void {
  const themed = avatarInk();
  const ink = options.ink ?? themed;
  const alpha = options.alpha ?? 1;
  const k = size / AVATAR_BOX;
  const layers = avatarLayers(spec, options.expression ?? 'idle');

  ctx.save();
  if (options.shadow) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = options.shadow;
    ctx.beginPath();
    ctx.ellipse(x, y + 35 * k, 30 * k, 8 * k, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.translate(x, y);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(k * (options.scaleX ?? 1) * (options.flip ? -1 : 1), k * (options.scaleY ?? 1));
  ctx.translate(-AVATAR_BODY_CENTER.x, -AVATAR_BODY_CENTER.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (themeGlow > 0) drawGlow(ctx, layers, spec, themeGlow, alpha);
  if (options.ring) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ink.paper;
    for (const layer of layers) {
      if (!layer.sil) continue;
      ctx.lineWidth = (layer.stroke ? (layer.width ?? 0) : 0) + 7;
      ctx.stroke(path(layer.d));
    }
  }
  for (const layer of layers) drawLayer(ctx, layer, spec, ink, alpha);
  ctx.restore();
}

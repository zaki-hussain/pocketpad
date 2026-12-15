// Avatar on a canvas, for games. Draws the same layers as svg.ts.

import { playerColor } from '../../../shared/palette.ts';
import type { AvatarExpression, AvatarSpec } from '../../../shared/avatar.ts';
import { AVATAR_BODY_CENTER, AVATAR_BOX, avatarLayers, resolvePaint } from './model.ts';
import type { AvatarInk, AvatarLayer } from './model.ts';

export interface DrawAvatarOptions {
  expression?: AvatarExpression;
  /**
   * Sticker ring around the silhouette, for dark or busy backgrounds, in the
   * theme's `--avatar-ring` colour, or the paper colour when the theme sets
   * none. Left out, the theme decides: a ring only where it sets
   * `--avatar-ring`. `false`: never.
   */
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
/** A dark theme can ring every avatar in a game so dark colours stand off a dark floor. */
let themeRing: string | null = null;

/** The current theme's avatar colours, read from the CSS variables once per theme. */
export function avatarInk(): AvatarInk {
  const theme = typeof document === 'undefined' ? undefined : document.documentElement.dataset.theme;
  if (themeInk && themeInkFor === theme) return themeInk;
  let outline = '#2b2140';
  let paper = '#fff7e8';
  if (typeof document !== 'undefined') {
    const style = getComputedStyle(document.documentElement);
    outline = style.getPropertyValue('--outline').trim() || outline;
    // A dark theme sets --avatar-paper so eye whites stay pale (see svg.ts).
    paper = style.getPropertyValue('--avatar-paper').trim() || style.getPropertyValue('--surface').trim() || paper;
    const ring = style.getPropertyValue('--avatar-ring').trim();
    themeRing = ring && ring !== 'none' ? ring : null;
  }
  themeInk = { outline, paper };
  themeInkFor = theme;
  return themeInk;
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
  // One ring colour per theme: --avatar-ring when set, else the paper.
  const ring = options.ring === undefined ? themeRing : options.ring ? (themeRing ?? ink.paper) : null;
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

  if (ring) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ring;
    for (const layer of layers) {
      if (!layer.sil) continue;
      ctx.lineWidth = (layer.stroke ? (layer.width ?? 0) : 0) + 7;
      ctx.stroke(path(layer.d));
    }
  }
  for (const layer of layers) drawLayer(ctx, layer, spec, ink, alpha);
  ctx.restore();
}

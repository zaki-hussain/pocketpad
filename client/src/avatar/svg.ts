// Avatar as inline SVG, for menus, chips and phones.

import { playerColor } from '../../../shared/palette.ts';
import type { AvatarExpression, AvatarSpec } from '../../../shared/avatar.ts';
import { AVATAR_BOX, avatarLayers, resolvePaint } from './model.ts';
import type { AvatarInk, AvatarLayer } from './model.ts';

export interface AvatarSvgOptions {
  /** Width and height. A number is pixels; a string is any CSS length. Default `1em`. */
  size?: number | string;
  expression?: AvatarExpression;
  /** A sticker ring around the silhouette, for dark backgrounds: the theme's `--avatar-ring`, else the paper colour. */
  ring?: boolean;
  /** Accessible name. Without one the avatar is hidden from screen readers. */
  label?: string;
}

/**
 * In the DOM the theme colours come straight from the CSS variables. A dark
 * theme sets `--avatar-paper` so eye whites stay pale; otherwise it is the surface.
 */
const CSS_INK: AvatarInk = { outline: 'var(--outline, #2b2140)', paper: 'var(--avatar-paper, var(--surface, #fff7e8))' };
/** The sticker ring: a theme's `--avatar-ring` (as on the canvas), else the paper. */
const CSS_RING = `var(--avatar-ring, ${CSS_INK.paper})`;

/**
 * A clip id unique in the page. Random rather than counted, so the ids on a
 * phone never tell how many avatars it has drawn (a held card shows partners).
 */
function clipId(): string {
  return `ppav-${Math.random().toString(36).slice(2, 10)}`;
}

function layerMarkup(layer: AvatarLayer, spec: AvatarSpec, clips: string[]): string {
  const color = playerColor(spec.color);
  let attrs = `d="${layer.d}"`;
  attrs += layer.fill ? ` fill="${resolvePaint(layer.fill, color, CSS_INK)}"` : ' fill="none"';
  if (layer.stroke) {
    attrs += ` stroke="${resolvePaint(layer.stroke, color, CSS_INK)}" stroke-width="${layer.width ?? 1}"`;
  }
  if (layer.opacity !== undefined) attrs += ` opacity="${layer.opacity}"`;
  if (layer.evenodd) attrs += ' fill-rule="evenodd"';
  if (layer.clip) {
    const id = clipId();
    clips.push(`<clipPath id="${id}"><path d="${layer.clip}"/></clipPath>`);
    attrs += ` clip-path="url(#${id})"`;
  }
  return `<path ${attrs}/>`;
}

/** The inside of the `<svg>` element. */
function inner(spec: AvatarSpec, options: AvatarSvgOptions): string {
  const layers = avatarLayers(spec, options.expression ?? 'idle');
  const clips: string[] = [];
  let body = '';
  if (options.ring) {
    for (const layer of layers) {
      if (!layer.sil) continue;
      body += `<path d="${layer.d}" fill="none" stroke="${CSS_RING}" stroke-width="${(layer.stroke ? (layer.width ?? 0) : 0) + 7}"/>`;
    }
  }
  for (const layer of layers) body += layerMarkup(layer, spec, clips);
  return (clips.length ? `<defs>${clips.join('')}</defs>` : '') + body;
}

function sizeText(size: number | string | undefined): string {
  if (size === undefined) return '1em';
  return typeof size === 'number' ? `${size}px` : size;
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** The avatar as an SVG string, for `innerHTML` or an image source. */
export function avatarMarkup(spec: AvatarSpec, options: AvatarSvgOptions = {}): string {
  const size = sizeText(options.size);
  const a11y = options.label ? `role="img" aria-label="${escapeAttr(options.label)}"` : 'aria-hidden="true"';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="pp-avatar" viewBox="0 0 ${AVATAR_BOX} ${AVATAR_BOX}" ` +
    `width="${size}" height="${size}" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${inner(spec, options)}</svg>`
  );
}

/** The avatar as an `<svg>` element. */
export function avatarSvg(spec: AvatarSpec, options: AvatarSvgOptions = {}): SVGSVGElement {
  const holder = document.createElement('div');
  holder.innerHTML = avatarMarkup(spec, options);
  return holder.firstElementChild as SVGSVGElement;
}

/** Redraws an existing avatar element in place, e.g. while customising or changing expression. */
export function updateAvatar(svg: SVGSVGElement, spec: AvatarSpec, options: AvatarSvgOptions = {}): void {
  svg.innerHTML = inner(spec, options);
  if (options.size !== undefined) {
    const size = sizeText(options.size);
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
  }
}

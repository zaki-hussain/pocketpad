// Every icon the platform uses, drawn on a 24 x 24 grid in one style: chunky
// round strokes, with solid shapes filled in the same colour. They take their
// colour from the surrounding text (`currentColor`).

import { ICON_IDS } from '../../../shared/controller.ts';
import type { IconId } from '../../../shared/controller.ts';

const F = 'fill="currentColor"';
/** Solid shape whose corners are softened by a thin stroke of the same colour. */
const S = `${F} stroke-width="1.6"`;
const EO = `${S} fill-rule="evenodd"`;
const dot = (cx: number, cy: number, r: number): string => `<circle cx="${cx}" cy="${cy}" r="${r}" ${F} stroke="none"/>`;

const ICONS: Record<IconId, string> = {
  // actions
  bolt: `<path ${S} d="M13.6 2.8 5.2 13.4h5.2l-1.1 7.8 8.5-10.8h-5.2z"/>`,
  fire: `<path ${S} d="M12.4 2.6c.3 3.6 5.4 5.6 5.4 11a5.8 5.8 0 0 1-11.6 0c0-2.3 1-4 2.3-5.2.2 1.7.9 2.8 2 3.2.3-3-.3-6 1.9-9z"/>`,
  kick: `<circle cx="14.5" cy="13" r="6.7"/><path ${S} d="m14.5 10.4 2.5 1.8-1 2.9h-3l-1-2.9z"/><path d="M2.5 8.5h4M2 13h3M3 17.5h3.5"/>`,
  dash: `<path d="M2.5 7.5h5M2 12h7M3.5 16.5h4.5"/><path stroke-width="3" d="m12 6.5 5 5.5-5 5.5M17.5 6.5l4 5.5-4 5.5"/>`,
  push: `<path ${S} d="M8 12.6V7.2a1.4 1.4 0 0 1 2.8 0V5.4a1.4 1.4 0 0 1 2.8 0v1.2a1.4 1.4 0 0 1 2.8 0v2a1.4 1.4 0 0 1 2.8 0v6.2a6.2 6.2 0 0 1-6.2 6.2h-.8a6.2 6.2 0 0 1-4.9-2.4l-3.4-4.4a1.5 1.5 0 0 1 2.3-2z"/>`,
  throw: `<path d="M5.5 16.5C7 9.5 12 6 18.5 7.5"/><path d="m15 4 4 3.5-3.2 4"/>${dot(4.5, 19.5, 2.4)}`,
  bomb: `<circle cx="10.5" cy="14" r="7" ${S}/><path d="m15.6 8.9 2.2-2.2"/><path stroke-width="1.9" d="M19.8 2.2v2.2M22.4 6.2h-2.2M22 3l-1.4 1.4"/>`,
  go: `<path stroke-width="3.2" d="M12 20.5V5M5.5 11.5 12 5l6.5 6.5"/>`,
  brake: `<rect x="4.5" y="4.5" width="15" height="15" rx="4" ${S}/>`,
  boost: `<path ${EO} d="M12 2.4c3.6 2.6 5.2 6.6 4.6 11.4H7.4C6.8 9 8.4 5 12 2.4zM10.2 9a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0z"/><path ${S} d="m7.4 12.5-3.2 4.3 3.6-.6zM16.6 12.5l3.2 4.3-3.6-.6z"/><path d="M10 17.2c0 1.8.9 3 2 4.2 1.1-1.2 2-2.4 2-4.2"/>`,
  flap: `<path ${S} d="M3 8.5C3 5.5 6 4 9.5 4c4.5 0 9 .5 12-.5-.5 3.5-2 5.5-5 6.5l2.5.3c-1 2.5-3 4-6 4.5l1.8.8c-1.5 2.7-4.5 3.7-7 3.2C5 18.3 3 14.5 3 8.5z"/>`,
  steer: `<circle cx="12" cy="12" r="9"/>${dot(12, 12, 2.6)}<path d="m3.4 10.2 6.2 1.3M20.6 10.2l-6.2 1.3M12 14.6V21"/>`,
  // status
  heart: `<path ${S} d="M12 20.4C5.4 15.6 3 12.3 3 8.9a4.5 4.5 0 0 1 9-1.1 4.5 4.5 0 0 1 9 1.1c0 3.4-2.4 6.7-9 11.5z"/>`,
  star: `<path ${S} stroke-width="2" d="M12 3.2 14.5 9.1 21 9.6 16 13.8 17.6 20.2 12 16.7 6.4 20.2 8 13.8 3 9.6 9.5 9.1z"/>`,
  shield: `<path ${S} d="M12 2.8 4.8 5.6v5.8c0 4.8 3 8.2 7.2 9.8 4.2-1.6 7.2-5 7.2-9.8V5.6z"/>`,
  skull: `<path ${EO} d="M12 2.8c-4.9 0-8.4 3.4-8.4 7.8 0 2.7 1.3 4.9 3.4 6.2v2a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-2c2.1-1.3 3.4-3.5 3.4-6.2 0-4.4-3.5-7.8-8.4-7.8zM6.4 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0zM13.2 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0zM12 14.2l-1.2 2.2h2.4z"/>`,
  ghost: `<path ${EO} d="M12 2.8c-4.3 0-7.4 3.2-7.4 7.6v10.2l2.5-1.9 2.4 1.9 2.5-1.9 2.5 1.9 2.4-1.9 2.5 1.9V10.4c0-4.4-3.1-7.6-7.4-7.6zM7.6 10.4a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0zM13 10.4a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z"/>`,
  crown: `<path ${S} stroke-width="2" d="M3.2 8.2 7.6 12 12 5l4.4 7 4.4-3.8L19 18.6H5z"/>`,
  trophy: `<path ${S} d="M7.2 3.6h9.6v5.2a4.8 4.8 0 0 1-9.6 0z"/><path d="M7.2 5.6H4.4c0 2.9 1.2 4.6 3.3 4.9M16.8 5.6h2.8c0 2.9-1.2 4.6-3.3 4.9M12 13.8v3.4"/><path stroke-width="3.2" d="M8.2 20.2h7.6"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2"/>`,
  zzz: `<path d="M3.5 4.5h7.5l-7.5 8.5h7.5"/><path stroke-width="2.2" d="M14.5 12.5h6l-6 7h6"/>`,
  // choices and forms
  check: `<path stroke-width="3.4" d="m4.5 12.8 5 5L19.5 6.5"/>`,
  cross: `<path stroke-width="3.4" d="m6 6 12 12M18 6 6 18"/>`,
  pencil: `<path d="m4 20 1-4.6L16.4 4a2.1 2.1 0 0 1 3 0l.6.6a2.1 2.1 0 0 1 0 3L8.6 19zM14.4 6l3.6 3.6"/>`,
  eraser: `<path d="M9 20.5h11M4.5 14.5 13 6a2 2 0 0 1 2.8 0l3.7 3.7a2 2 0 0 1 0 2.8l-8 8H8l-3.5-3.6a1.7 1.7 0 0 1 0-2.4zM9.5 9.5l5.5 5.5"/>`,
  undo: `<path d="M8.5 4.5 4 9l4.5 4.5"/><path d="M4 9h10.2a5.6 5.6 0 0 1 0 11.2H11"/>`,
  trash: `<path d="M4 6.5h16M9.5 6.5v-2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6 6.5l.9 12.6a1.6 1.6 0 0 0 1.6 1.4h7a1.6 1.6 0 0 0 1.6-1.4L18 6.5M10 10.5v6M14 10.5v6"/>`,
  send: `<path ${S} d="M21 3 2.8 10.4l7.2 3.1 3.1 7.2z"/>`,
  dice: `<rect x="3.5" y="3.5" width="17" height="17" rx="4.2"/>${dot(8.4, 8.4, 1.5)}${dot(15.6, 8.4, 1.5)}${dot(12, 12, 1.5)}${dot(8.4, 15.6, 1.5)}${dot(15.6, 15.6, 1.5)}`,
  // night and day
  moon: `<path ${S} d="M20 14.3A8.5 8.5 0 0 1 9.7 4 8.5 8.5 0 1 0 20 14.3z"/>`,
  sun: `<circle cx="12" cy="12" r="4.4" ${S}/><path d="M12 2.2v2M12 19.8v2M2.2 12h2M19.8 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>`,
  eye: `<path d="M2.2 12c2.5-4.4 5.9-6.8 9.8-6.8s7.3 2.4 9.8 6.8c-2.5 4.4-5.9 6.8-9.8 6.8S4.7 16.4 2.2 12z"/>${dot(12, 12, 3.2)}`,
  'eye-closed': `<path d="M3 9.5c2.4 3.5 5.4 5.2 9 5.2s6.6-1.7 9-5.2M12 14.7v3.5M7 13.6l-1.6 3M17 13.6l1.6 3"/>`,
  // misc
  tv: `<rect x="2.5" y="4.5" width="19" height="12.5" rx="2.8"/><path d="M8 20.8h8M12 17v3.8"/>`,
  phone: `<rect x="6.8" y="2.5" width="10.4" height="19" rx="2.8"/><path d="M11 17.8h2"/>`,
  rotate: `<path d="M19.8 13a8 8 0 0 1-14.3 4M4.2 11a8 8 0 0 1 14.3-4"/><path d="M19 2.8v4.4h-4.4M5 21.2v-4.4h4.4"/>`,
  lock: `<rect x="5" y="10.5" width="14" height="10.5" rx="3" ${S}/><path d="M8 10.5V7.6a4 4 0 0 1 8 0v2.9"/>`,
  sound: `<path ${S} d="M3.5 9.5h3.3l4.7-3.9v12.8l-4.7-3.9H3.5z"/><path d="M15.2 9.2a4 4 0 0 1 0 5.6M18 6.4a8 8 0 0 1 0 11.2"/>`,
  mute: `<path ${S} d="M3.5 9.5h3.3l4.7-3.9v12.8l-4.7-3.9H3.5z"/><path d="m15.8 9.5 5 5M20.8 9.5l-5 5"/>`,
  'arrow-left': `<path stroke-width="3.2" d="M19.5 12H5M11 5.5 4.5 12l6.5 6.5"/>`,
  'arrow-right': `<path stroke-width="3.2" d="M4.5 12H19M13 5.5l6.5 6.5-6.5 6.5"/>`,
  // three shots at once, as the triple-shot pickup shows them
  triple: `${dot(12, 6.6, 3.7)}${dot(6.4, 16, 3.7)}${dot(17.6, 16, 3.7)}`,
  // a ball's hops, getting smaller, ending in the ball
  bounce: `<path d="M2.6 20c1.6-11 5.8-11 7.4 0 1.2-6.6 4.4-6.6 5.6 0"/><path stroke-width="2" d="M2.5 21.4h19"/>${dot(19.4, 16.6, 2.8)}`,
  // a stick on its base
  joystick: `<path d="M12 17V9.6"/>${dot(12, 7, 4)}<rect x="3.5" y="16.6" width="17" height="4.6" rx="2.3" ${S}/>`,
  // the middle: a ring with a dot and four ticks
  centre: `<circle cx="12" cy="12" r="7"/>${dot(12, 12, 2.6)}<path d="M12 1.8v3.2M12 19v3.2M1.8 12H5M19 12h3.2"/>`,
  // a puffy cushion with pinched corners
  pillow: `<path ${S} d="M3.8 6.2C7 4.8 17 4.8 20.2 6.2c1.4 3.9 1.4 7.7 0 11.6-3.2 1.4-13.2 1.4-16.4 0-1.4-3.9-1.4-7.7 0-11.6z"/>`,
  drop: `<path ${S} d="M12 2.8c3.8 4.6 6.4 8.2 6.4 11.6a6.4 6.4 0 0 1-12.8 0c0-3.4 2.6-7 6.4-11.6z"/>`,
  // three jets and their drops, off a water line
  splash: `<path d="M8.4 20.2c0-2.6-1.1-4.6-3.3-6.6M15.6 20.2c0-2.6 1.1-4.6 3.3-6.6M12 20.2v-7.4"/><path stroke-width="2" d="M2.8 20.6h18.4"/>${dot(3.6, 10, 1.7)}${dot(20.4, 10, 1.7)}${dot(12, 8.2, 1.9)}`,
  // a spiral that winds in: a pull to the middle
  whirlpool: `<path d="M10.5 12.8a1.5 1.5 0 0 1 3 0 3 3 0 0 1-6 0 4.5 4.5 0 0 1 9 0 6 6 0 0 1-12 0 7.5 7.5 0 0 1 15 0"/>`,
  // a ball dropping into a cupped hand
  catch: `${dot(12, 6.4, 3.4)}<path d="M3.6 11.8c0 5.4 3.6 8.8 8.4 8.8s8.4-3.4 8.4-8.8"/><path stroke-width="2" d="M3.6 11.8h2.6M17.8 11.8h2.6"/>`,
  // a claw closing on something
  grab: `<rect x="5" y="2.6" width="14" height="5.4" rx="2.2" ${S}/><path d="M7.4 8c-2.6 3.4-2.6 7 .2 10.4M16.6 8c2.6 3.4 2.6 7-.2 10.4M12 8v5.2"/>${dot(12, 18, 2.6)}`,
};

export interface IconOptions {
  /** Width and height. A number is pixels; a string is any CSS length. Default 1.25em via `.pp-icon`. */
  size?: number | string;
  /** Accessible name. Without one the icon is decorative. */
  label?: string;
}

/** An icon as an SVG string. */
export function iconMarkup(id: IconId, options: IconOptions = {}): string {
  const size = options.size === undefined ? '' : typeof options.size === 'number' ? `${options.size}px` : options.size;
  const style = size ? ` style="width:${size};height:${size}"` : '';
  const a11y = options.label ? `role="img" aria-label="${options.label.replace(/"/g, '&quot;')}"` : 'aria-hidden="true"';
  return (
    `<svg class="pp-icon" data-icon="${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ` +
    `stroke-linecap="round" stroke-linejoin="round"${style} ${a11y}>${ICONS[id]}</svg>`
  );
}

/** An icon as an `<svg>` element. */
export function icon(id: IconId, options: IconOptions = {}): SVGSVGElement {
  const holder = document.createElement('div');
  holder.innerHTML = iconMarkup(id, options);
  return holder.firstElementChild as SVGSVGElement;
}

/** Every icon id, in the order of shared/controller.ts. */
export const ALL_ICONS: readonly IconId[] = ICON_IDS;

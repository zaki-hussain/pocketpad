// The design system entry. Importing this module loads the fonts, the theme
// tokens (Cute in tokens.css, each other theme in themes/) and the base
// styles, and gives the helpers for themes, player colour and the phone
// lock-down.

import '@fontsource/fredoka/latin-500.css';
import '@fontsource/fredoka/latin-600.css';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-800.css';
import './tokens.css';
import './themes/midnight.css';
import './themes/arcade.css';
import './themes/sketchbook.css';
import './base.css';

import { playerColor } from '../../../shared/palette.ts';
import type { ColorId } from '../../../shared/palette.ts';
import { DEFAULT_THEME, PLAYER_VARS, isThemeId, readThemeTokens } from '../../../shared/theme.ts';
import type { ThemeId, ThemeTokens } from '../../../shared/theme.ts';

export { icon, iconMarkup } from './icons.ts';
export type { IconOptions } from './icons.ts';

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

/** Switches the whole page to a theme and keeps the browser chrome colour in step. */
export function applyTheme(theme: ThemeId, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim();
}

export function currentTheme(root: HTMLElement = document.documentElement): ThemeId {
  const value = root.dataset.theme;
  return isThemeId(value) ? value : DEFAULT_THEME;
}

/** The current theme's values for canvas code, numbers already parsed. */
export function themeTokens(root: HTMLElement = document.documentElement): ThemeTokens {
  const style = getComputedStyle(root);
  return readThemeTokens((cssVar) => style.getPropertyValue(cssVar));
}

// ---------------------------------------------------------------------------
// Player colour
// ---------------------------------------------------------------------------

/**
 * Gives an element (and everything inside it) a player's colour, or takes it
 * away with `null`. Only parts that read the player variables change: the main
 * action button, the chip, the joystick knob, a selected choice, a timer fill.
 * The page itself stays neutral.
 */
export function setPlayerColor(el: HTMLElement | SVGElement, color: ColorId | null): void {
  if (color === null) {
    for (const cssVar of Object.values(PLAYER_VARS)) el.style.removeProperty(cssVar);
    return;
  }
  const c = playerColor(color);
  el.style.setProperty(PLAYER_VARS.base, c.base);
  el.style.setProperty(PLAYER_VARS.dark, c.dark);
  el.style.setProperty(PLAYER_VARS.light, c.light);
  el.style.setProperty(PLAYER_VARS.on, c.on);
}

/** The same four variables as inline style text, for markup built as a string. */
export function playerColorStyle(color: ColorId): string {
  const c = playerColor(color);
  return `${PLAYER_VARS.base}:${c.base};${PLAYER_VARS.dark}:${c.dark};${PLAYER_VARS.light}:${c.light};${PLAYER_VARS.on}:${c.on}`;
}

// ---------------------------------------------------------------------------
// Phone lock-down (PLAN 4.3)
// ---------------------------------------------------------------------------

/**
 * Stops the page behaving like a document: no scroll, bounce, pinch or
 * double-tap zoom, text selection or long-press menu. Adds `.pp-phone` to
 * `<html>` for the CSS half and blocks the gestures CSS cannot. Text fields
 * keep working. Returns a function that undoes it.
 */
export function lockPhone(): () => void {
  const root = document.documentElement;
  root.classList.add('pp-phone');

  const editable = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));
  const block = (event: Event): void => {
    if (event.cancelable) event.preventDefault();
  };
  const blockUnlessEditing = (event: Event): void => {
    if (!editable(event.target)) block(event);
  };
  const opts: AddEventListenerOptions = { passive: false };
  const listeners: [string, EventListener][] = [
    ['touchmove', blockUnlessEditing],
    ['gesturestart', block],
    ['gesturechange', block],
    ['contextmenu', blockUnlessEditing],
    ['selectstart', blockUnlessEditing],
    ['dragstart', block],
    ['dblclick', blockUnlessEditing],
  ];
  for (const [type, fn] of listeners) document.addEventListener(type, fn, opts);

  return () => {
    root.classList.remove('pp-phone');
    for (const [type, fn] of listeners) document.removeEventListener(type, fn, opts);
  };
}

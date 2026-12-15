// Themes (PLAN 7.6). A theme is a set of token values; nothing else changes.
//
// Every token below is a CSS custom property of the same name with a leading
// `--` (token `surface-edge` is `--surface-edge`). Values live in
// client/src/design/tokens.css, one block per theme, selected by
// `data-theme="<id>"` on the root element. tests/contracts.test.ts fails if a
// token here has no value there.
//
// DOM code uses the CSS variables directly. Canvas code gets the same values as
// a `ThemeTokens` object from the SDK (`ctx.theme`).
//
// Optional hooks, not tokens: a theme may set them in its block, and leaves
// them out to keep the default. They are not in THEME_TOKENS or ThemeTokens.
//   --avatar-paper  the avatar's eye whites and face lines (default: --surface).
//                   A dark theme sets it pale. Read by client/src/avatar/.
//   --avatar-ring   a colour: every canvas avatar gets a sticker ring in it
//                   unless drawn with `ring: false`, and `ring: true` uses it
//                   (default: no theme ring; `ring: true` rings in the paper).
// And one on a theme's sound set (client/src/audio/engine.ts, SoundSet):
//   sparse          true plays the music thinner: no quick lead 16ths, and only
//                   the percussion hits each mood marks KEEP (audio/music.ts).

export const THEME_IDS = ['cute', 'midnight', 'arcade', 'sketchbook'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const DEFAULT_THEME: ThemeId = 'cute';

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/** Which instrument set the synth uses. The key and the notes never change. */
export type SoundSetId = 'pluck' | 'soft' | 'chip' | 'wood';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  soundSet: SoundSetId;
}

export const THEMES: Record<ThemeId, ThemeInfo> = {
  cute: { id: 'cute', name: 'Cute', soundSet: 'pluck' },
  midnight: { id: 'midnight', name: 'Midnight', soundSet: 'soft' },
  arcade: { id: 'arcade', name: 'Arcade', soundSet: 'chip' },
  sketchbook: { id: 'sketchbook', name: 'Sketchbook', soundSet: 'wood' },
};

/**
 * How a token's CSS value is read.
 *   color   any CSS colour                       -> string
 *   length  pixels, written `12px`               -> number (px)
 *   number  unitless, written `0.5`              -> number
 *   time    milliseconds, written `150ms`        -> number (ms)
 *   font    a font-family list                   -> string
 *   easing  a CSS easing function                -> string
 *   shadow  a box-shadow value, or `none`        -> string
 */
export type TokenKind = 'color' | 'length' | 'number' | 'time' | 'font' | 'easing' | 'shadow';

export const THEME_TOKENS = {
  // --- Platform neutrals. The platform never uses a vivid colour for itself. ---
  /** The big backdrop: host screen background. */
  bg: 'color',
  /** Second stop of the backdrop gradient. */
  'bg-2': 'color',
  /** Text and icons drawn straight on the backdrop. */
  'on-bg': 'color',
  /** Secondary text on the backdrop; also disabled states. */
  'on-bg-soft': 'color',
  /** Cards, and the phone's page background. */
  surface: 'color',
  /** Wells and insets inside a surface. */
  'surface-2': 'color',
  /** The solid edge under a raised neutral surface or neutral button. */
  'surface-edge': 'color',
  /** Text and icons on a surface. */
  ink: 'color',
  /** Secondary text on a surface. */
  'ink-soft': 'color',
  /** Outline colour for chunky borders. */
  outline: 'color',
  /** Neutral call-to-action fill (platform buttons). */
  accent: 'color',
  /** The solid edge under an accent button. */
  'accent-edge': 'color',
  /** Text and icons on accent. */
  'on-accent': 'color',
  /** Status colours, kept muted so they never read as a player colour. */
  good: 'color',
  bad: 'color',
  warn: 'color',
  /**
   * The two sides of a team game (Kickabout, Tug of War): rings, ropes, the
   * phone's team-coloured controls. Clearly apart from each other, and muted
   * like the status colours so they never read as a player's colour. Added
   * after the freeze.
   */
  'team-1': 'color',
  'team-2': 'color',
  /** Scrim behind modals and the pause screen. */
  overlay: 'color',

  // --- Game worlds. Every non-player colour a game draws comes from these. ---
  /** Furthest-back fill of a game scene. */
  'world-bg': 'color',
  /** Playable floor: pitch, arena, track. */
  'world-ground': 'color',
  /** Alternate floor: stripes, off-track, second team half. */
  'world-ground-2': 'color',
  /** Solid obstacles: walls, towers, crates. */
  'world-wall': 'color',
  /** The darker side or outline of an obstacle. */
  'world-wall-edge': 'color',
  /** Where you fall or die: pits, lava, out of bounds. */
  'world-void': 'color',
  /** Markings: pitch lines, lane lines, grid. */
  'world-line': 'color',
  /** Neutral pickups, balls, bombs. */
  'world-item': 'color',
  /** Drop shadows under things. */
  'world-shadow': 'color',

  // --- Shape ---
  'radius-s': 'length',
  'radius-m': 'length',
  'radius-l': 'length',
  'radius-pill': 'length',
  /** Chunky border thickness. */
  'outline-width': 'length',
  /** Depth of the solid edge under a button; the distance it sinks when pressed. */
  lip: 'length',
  /** 0 = clean lines, 1 = very hand-drawn. Canvas helpers jitter strokes by this. */
  wobble: 'number',
  /** Blur radius of the glow around outlines; `0px` for none. */
  glow: 'length',
  /** Soft drop shadow under cards. */
  'shadow-soft': 'shadow',

  // --- Type ---
  'font-display': 'font',
  'font-body': 'font',
  'weight-display': 'number',
  'weight-body': 'number',
  'weight-bold': 'number',

  // --- Motion ---
  'dur-fast': 'time',
  dur: 'time',
  'dur-slow': 'time',
  /** Overshooting ease for pops and presses. */
  'ease-spring': 'easing',
  'ease-out': 'easing',
} as const satisfies Record<string, TokenKind>;

export type ThemeTokenName = keyof typeof THEME_TOKENS;
export const THEME_TOKEN_NAMES = Object.keys(THEME_TOKENS) as ThemeTokenName[];

type NumericKind = 'length' | 'number' | 'time';

/** Token values as canvas code receives them: numbers already parsed. */
export type ThemeTokens = {
  [K in ThemeTokenName]: (typeof THEME_TOKENS)[K] extends NumericKind ? number : string;
};

/** The CSS custom property for a token. */
export function tokenVar(name: ThemeTokenName): string {
  return `--${name}`;
}

/** Per-player CSS custom properties, set on the phone root and on player-owned elements. */
export const PLAYER_VARS = {
  base: '--player',
  dark: '--player-dark',
  light: '--player-light',
  on: '--on-player',
} as const;

/** Turns the raw CSS text of a token into the value `ThemeTokens` holds. */
export function parseTokenValue(kind: TokenKind, raw: string): string | number {
  const text = raw.trim();
  if (kind === 'length' || kind === 'number' || kind === 'time') {
    const n = Number.parseFloat(text);
    return Number.isFinite(n) ? n : 0;
  }
  return text;
}

/**
 * Builds a `ThemeTokens` object. `read` returns the raw CSS text of a custom
 * property, e.g. `(v) => getComputedStyle(root).getPropertyValue(v)`.
 */
export function readThemeTokens(read: (cssVar: string) => string): ThemeTokens {
  const out: Record<string, string | number> = {};
  for (const name of THEME_TOKEN_NAMES) {
    out[name] = parseTokenValue(THEME_TOKENS[name], read(tokenVar(name)));
  }
  return out as ThemeTokens;
}

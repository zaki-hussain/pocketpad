// The player colours (PLAN 7.2). Fourteen swatches for twelve players, the same in
// every theme. Order matters: it is the swatch order in the customiser, the order
// colours are handed out in, and the index of each player's signature note.

export const COLOR_IDS = [
  'cherry',
  'tangerine',
  'honey',
  'lime',
  'clover',
  'teal',
  'sky',
  'cobalt',
  'grape',
  'orchid',
  'bubblegum',
  'cocoa',
  'slate',
  'snow',
] as const;

export type ColorId = (typeof COLOR_IDS)[number];

export interface PlayerColor {
  id: ColorId;
  /** Display name, for accessibility labels. */
  name: string;
  /** The colour itself. */
  base: string;
  /** Outline and the edge under a button. */
  dark: string;
  /** A pale tint for backgrounds. */
  light: string;
  /** Text and icons drawn on top of `base`. */
  on: string;
}

export const PLAYER_COLORS: readonly PlayerColor[] = [
  { id: 'cherry', name: 'Cherry', base: '#FF4D5E', dark: '#AE3C53', light: '#FFCDD2', on: '#2B2140' },
  { id: 'tangerine', name: 'Tangerine', base: '#FF8A1F', dark: '#AE622C', light: '#FFDEC0', on: '#2B2140' },
  { id: 'honey', name: 'Honey', base: '#FFC71F', dark: '#AE882C', light: '#FFEFC0', on: '#2B2140' },
  { id: 'lime', name: 'Lime', base: '#A5DC2F', dark: '#779535', light: '#E6F5C5', on: '#2B2140' },
  { id: 'clover', name: 'Clover', base: '#2FBF5B', dark: '#2D8351', light: '#C5EDD1', on: '#2B2140' },
  { id: 'teal', name: 'Teal', base: '#12A5A5', dark: '#1C737F', light: '#BDE6E6', on: '#2B2140' },
  { id: 'sky', name: 'Sky', base: '#45B8FF', dark: '#3B7FB6', light: '#CBEBFF', on: '#2B2140' },
  { id: 'cobalt', name: 'Cobalt', base: '#3D5BF5', dark: '#3645B0', light: '#C9D1FC', on: '#FFFFFF' },
  { id: 'grape', name: 'Grape', base: '#8E54E9', dark: '#6841A9', light: '#DFCFF9', on: '#FFFFFF' },
  { id: 'orchid', name: 'Orchid', base: '#D36BFF', dark: '#934FB6', light: '#F3D6FF', on: '#2B2140' },
  { id: 'bubblegum', name: 'Bubblegum', base: '#FF6FB5', dark: '#AE5189', light: '#FFD7EA', on: '#2B2140' },
  { id: 'cocoa', name: 'Cocoa', base: '#9C6B4A', dark: '#714F46', light: '#E3D6CC', on: '#FFFFFF' },
  { id: 'slate', name: 'Slate', base: '#6F7F99', dark: '#555B77', light: '#D7DBE2', on: '#FFFFFF' },
  { id: 'snow', name: 'Snow', base: '#F4F1EA', dark: '#A8A2A9', light: '#FCFBF9', on: '#2B2140' },
];

const BY_ID = new Map<ColorId, PlayerColor>(PLAYER_COLORS.map((c) => [c.id, c]));

export function isColorId(value: unknown): value is ColorId {
  return typeof value === 'string' && BY_ID.has(value as ColorId);
}

export function playerColor(id: ColorId): PlayerColor {
  return BY_ID.get(id)!;
}

/** Position in the palette, 0-based. Used for signature notes and stable ordering. */
export function colorIndex(id: ColorId): number {
  return COLOR_IDS.indexOf(id);
}

/** The first colour nobody holds, or null when every swatch is taken. */
export function firstFreeColor(taken: Iterable<ColorId>): ColorId | null {
  const used = new Set(taken);
  return COLOR_IDS.find((id) => !used.has(id)) ?? null;
}

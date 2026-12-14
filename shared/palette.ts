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
  { id: 'cherry', name: 'Cherry', base: '#F0353D', dark: '#AA001B', light: '#FFE4E1', on: '#FFFFFF' },
  { id: 'tangerine', name: 'Tangerine', base: '#FF8510', dark: '#B95E00', light: '#FFE6D5', on: '#2B2140' },
  { id: 'honey', name: 'Honey', base: '#FFCB3D', dark: '#B08700', light: '#F8EACA', on: '#2B2140' },
  { id: 'lime', name: 'Lime', base: '#97E03A', dark: '#5E9500', light: '#DEF4CD', on: '#2B2140' },
  { id: 'clover', name: 'Clover', base: '#12A446', dark: '#006E2A', light: '#D6F5D9', on: '#FFFFFF' },
  { id: 'teal', name: 'Teal', base: '#0BAAB0', dark: '#007579', light: '#D4F2F3', on: '#2B2140' },
  { id: 'sky', name: 'Sky', base: '#63CFFF', dark: '#0089B5', light: '#D5F0FE', on: '#2B2140' },
  { id: 'cobalt', name: 'Cobalt', base: '#2456EC', dark: '#0515B4', light: '#E2EBFF', on: '#FFFFFF' },
  { id: 'grape', name: 'Grape', base: '#8B3DDB', dark: '#5B009B', light: '#EFE6FF', on: '#FFFFFF' },
  { id: 'orchid', name: 'Orchid', base: '#F29CFF', dark: '#A958B6', light: '#FAE2FE', on: '#2B2140' },
  { id: 'bubblegum', name: 'Bubblegum', base: '#F95CAE', dark: '#C0207D', light: '#FFE2EE', on: '#2B2140' },
  { id: 'cocoa', name: 'Cocoa', base: '#8A5522', dark: '#542C00', light: '#F9E8DA', on: '#FFFFFF' },
  { id: 'slate', name: 'Slate', base: '#6D7693', dark: '#414964', light: '#E8EBF4', on: '#FFFFFF' },
  { id: 'snow', name: 'Snow', base: '#F4F1EA', dark: '#B8AFA6', light: '#FFFFFF', on: '#2B2140' },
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

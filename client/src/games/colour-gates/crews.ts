// Crews and marks. Two to four players share one copy of the level; bigger
// groups split into crews that race copies side by side. Inside a crew each
// member has a slot (1..4, by seat), and the slot gives their mark: the shape
// on their gates, plates and badge, so gates never rely on colour alone.

import type { IconId } from '../../../../shared/controller.ts';
import type { ColorId } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Random } from '../../sdk/helpers.ts';
import { formTeams } from '../_platform-kit/index.ts';

/** Marks by slot - 1. All four are kit icons, so the phone shows the same shape. */
export const MARKS: readonly IconId[] = ['star', 'heart', 'moon', 'bolt'];
export type Mark = 'star' | 'heart' | 'moon' | 'bolt';

export function markOf(slot: number): Mark {
  return (MARKS[(slot - 1) % MARKS.length] ?? 'star') as Mark;
}

/** Most players on one copy of a level. */
export const MAX_CREW = 4;

/**
 * Pairs of player colours that are easy to mix up, on a TV or for colour-blind
 * eyes. Crews are arranged so a pair lands in different crews where it can.
 */
export const CLOSE_COLOURS: readonly (readonly [ColorId, ColorId])[] = [
  ['grape', 'orchid'],
  ['orchid', 'bubblegum'],
  ['cherry', 'bubblegum'],
  ['cherry', 'tangerine'],
  ['tangerine', 'honey'],
  ['tangerine', 'cocoa'],
  ['honey', 'lime'],
  ['lime', 'clover'],
  ['clover', 'teal'],
  ['teal', 'sky'],
  ['sky', 'cobalt'],
  ['cobalt', 'grape'],
  ['slate', 'cobalt'],
  ['snow', 'honey'],
];

const closeKey = (a: ColorId, b: ColorId): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
const CLOSE = new Set(CLOSE_COLOURS.map(([a, b]) => closeKey(a, b)));

export function areClose(a: ColorId, b: ColorId): boolean {
  return CLOSE.has(closeKey(a, b));
}

/** Close pairs inside one crew. */
export function clashes<T>(crew: readonly T[], colourOf: (id: T) => ColorId): number {
  let n = 0;
  for (let i = 0; i < crew.length; i += 1) {
    for (let j = i + 1; j < crew.length; j += 1) if (areClose(colourOf(crew[i]!), colourOf(crew[j]!))) n += 1;
  }
  return n;
}

/**
 * Swaps members between crews while that lowers the number of close colour
 * pairs sharing a crew. Crew sizes never change. Deterministic: the same crews
 * in give the same crews out.
 */
export function spreadColours<T>(crews: readonly (readonly T[])[], colourOf: (id: T) => ColorId): T[][] {
  const out = crews.map((c) => [...c]);
  const total = (): number => out.reduce((sum, c) => sum + clashes(c, colourOf), 0);
  let best = total();
  for (let pass = 0; pass < 20 && best > 0; pass += 1) {
    let improved = false;
    for (let a = 0; a < out.length; a += 1) {
      for (let b = a + 1; b < out.length; b += 1) {
        for (let i = 0; i < out[a]!.length; i += 1) {
          for (let j = 0; j < out[b]!.length; j += 1) {
            const x = out[a]![i]!;
            const y = out[b]![j]!;
            out[a]![i] = y;
            out[b]![j] = x;
            const now = total();
            if (now < best) {
              best = now;
              improved = true;
            } else {
              out[a]![i] = x;
              out[b]![j] = y;
            }
          }
        }
      }
    }
    if (!improved) break;
  }
  return out;
}

export interface CrewPlayer {
  id: PlayerId;
  /** Seat order: slots inside a crew follow it. */
  index: number;
  color: { id: ColorId };
}

/**
 * The crews for a game: as few as fit four each, sizes within one of each
 * other (the kit's formTeams, shuffled by `random`), close colours spread
 * apart, and each crew in seat order so slot 1 is its first seat.
 */
export function formCrews(players: readonly CrewPlayer[], random?: Random): PlayerId[][] {
  const byId = new Map(players.map((p) => [p.id, p]));
  const teams = formTeams(
    players.map((p) => p.id),
    { max: MAX_CREW, ...(random ? { random } : {}) },
  );
  const spread = spreadColours(teams, (id) => byId.get(id)!.color.id);
  return spread.map((crew) => crew.slice().sort((a, b) => byId.get(a)!.index - byId.get(b)!.index));
}

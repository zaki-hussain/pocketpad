// Block Builders: the four kinds of block, and where a dropped block lands.
//
// A block goes into the column in front of its placer. It starts level with the
// placer's feet, or up to REACH rows higher when something is in the way, and
// falls straight down until any of its cells rests on something. All grid
// logic, no kit: the host asks the world which cells are free, tests ask a
// plain grid. The ghost on the TV is this same landing, drawn before Place.

export type KindId = 'brick' | 'plank' | 'post' | 'steps';

export const KIND_IDS: readonly KindId[] = ['brick', 'plank', 'post', 'steps'];

export interface Kind {
  id: KindId;
  /** The phone button's label. */
  label: string;
  /**
   * Cells as [dx, dy] for a placer facing right: dx from the column in front,
   * dy upwards as negative rows. Facing left mirrors dx.
   */
  cells: readonly (readonly [number, number])[];
}

export const KINDS: Readonly<Record<KindId, Kind>> = {
  brick: { id: 'brick', label: 'Brick', cells: [[0, 0]] },
  plank: { id: 'plank', label: 'Plank', cells: [[0, 0], [1, 0], [2, 0]] },
  post: { id: 'post', label: 'Post', cells: [[0, 0], [0, -1], [0, -2]] },
  // An L of three: low near the placer, two high beyond.
  steps: { id: 'steps', label: 'Steps', cells: [[0, 0], [1, 0], [1, -1]] },
};

/** How many rows above the placer's feet a block may start, when something is in the way. */
export const REACH = 2;

const MAX_FALL = 256;

export interface GridCell {
  col: number;
  row: number;
}

export interface Landing {
  /** Where the block comes to rest. */
  cells: GridCell[];
  /** Rows it fell from where it started: for the drop animation. */
  fell: number;
}

/** A kind's cells with its anchor at (col, row), facing `facing`. */
export function cellsAt(kind: KindId, facing: 1 | -1, col: number, row: number): GridCell[] {
  return KINDS[kind].cells.map(([dx, dy]) => ({ col: col + dx * facing, row: row + dy }));
}

/**
 * Where a block placed by someone standing in `col` with their feet in
 * `feetRow`, facing `facing`, comes to rest; null when there is no room.
 * `free(col, row)` is false for anything solid, reserved or outside the grid,
 * so a block never falls out of the bottom.
 */
export function landing(
  kind: KindId,
  facing: 1 | -1,
  col: number,
  feetRow: number,
  free: (col: number, row: number) => boolean,
): Landing | null {
  const front = col + facing;
  const fits = (row: number): boolean => cellsAt(kind, facing, front, row).every((c) => free(c.col, c.row));
  for (let lift = 0; lift <= REACH; lift += 1) {
    const start = feetRow - lift;
    if (!fits(start)) continue;
    let row = start;
    // `free` is false past the grid, so this stops; the cap is a guard for a careless `free`.
    while (row - start < MAX_FALL && fits(row + 1)) row += 1;
    return { cells: cellsAt(kind, facing, front, row), fell: row - start };
  }
  return null;
}

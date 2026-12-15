// Crumble Floor's boards: the size for a player count, the three floors (Slab,
// Isles, Pocked), the rings the edge closes in, and where everyone starts.
// Everything is in tiles: tile (c, r) covers x c..c+1 and y r..r+1. Every floor
// is mirrored both ways, so no side of the board is better than another.

export type FloorKind = 'slab' | 'isles' | 'pocked';
export const FLOOR_KINDS: readonly FloorKind[] = ['slab', 'isles', 'pocked'];

export interface Floor {
  kind: FloorKind;
  cols: number;
  rows: number;
  /** 1 where there is a tile at the start, 0 for a hole. Index `r * cols + c`. */
  tiles: Uint8Array;
  /** Tile centres to start on, spread evenly round the board, one per player. */
  spawns: { x: number; y: number }[];
}

/** The board for a player count: 13×7 for 2–3, 17×9 for 4–6, 21×11 for 7–9, 25×13 for 10–12. */
export function boardSize(players: number): { cols: number; rows: number } {
  if (players <= 3) return { cols: 13, rows: 7 };
  if (players <= 6) return { cols: 17, rows: 9 };
  if (players <= 9) return { cols: 21, rows: 11 };
  return { cols: 25, rows: 13 };
}

/** Which ring a tile is in, counted from the edge in: the edge is ring 0. */
export function ringOf(c: number, r: number, cols: number, rows: number): number {
  return Math.min(c, r, cols - 1 - c, rows - 1 - r);
}

/** How many rings the edge closes before nothing is left. Boards are wider than tall. */
export function ringCount(cols: number, rows: number): number {
  return Math.ceil(Math.min(cols, rows) / 2);
}

export function makeFloor(kind: FloorKind, players: number): Floor {
  const { cols, rows } = boardSize(players);
  const tiles = new Uint8Array(cols * rows);
  const set = (c: number, r: number, v: number): void => {
    if (c >= 0 && c < cols && r >= 0 && r < rows) tiles[r * cols + c] = v;
  };
  const cx = (cols - 1) / 2;
  const cy = (rows - 1) / 2;

  if (kind === 'isles') {
    // Six islands, three across and two down, parted by channels: two tiles wide
    // between the columns, one tile along the middle row. Bridges cross them.
    const side = Math.floor((cols - 4) / 3);
    const mid = cols - 4 - side * 2;
    const islandCols = [
      [0, side - 1],
      [side + 2, side + 1 + mid],
      [cols - side, cols - 1],
    ] as const;
    for (const [from, to] of islandCols) {
      for (let c = from; c <= to; c++) for (let r = 0; r < rows; r++) if (r !== cy) set(c, r, 1);
    }
    // Across each column channel: a bridge two tiles tall in each island row.
    const bridgeRow = Math.floor((cy - 1) / 2);
    for (const channel of [side, cols - side - 2]) {
      for (const r of [bridgeRow, bridgeRow + 1, rows - 1 - bridgeRow, rows - 2 - bridgeRow]) {
        set(channel, r, 1);
        set(channel + 1, r, 1);
      }
    }
    // Across the middle row: two wide on the side islands, three in the middle.
    const sideBridge = Math.ceil((side - 2) / 2);
    for (const c of [sideBridge, sideBridge + 1]) {
      set(c, cy, 1);
      set(cols - 1 - c, cy, 1);
    }
    for (let c = cx - Math.min(1, (mid - 1) / 2); c <= cx + Math.min(1, (mid - 1) / 2); c++) set(c, cy, 1);
  } else {
    tiles.fill(1);
    if (kind === 'slab') {
      // The corners trimmed, so it reads as a slab rather than the whole screen.
      for (const [c, r] of [
        [0, 0],
        [cols - 1, 0],
        [0, rows - 1],
        [cols - 1, rows - 1],
      ] as const) {
        set(c, r, 0);
      }
    } else {
      // Pocked: single holes on a diamond lattice, never on the edge or in the middle.
      for (let r = 1; r < rows - 1; r++) {
        for (let c = 1; c < cols - 1; c++) {
          const dc = Math.abs(c - cx) % 4;
          const dr = Math.abs(r - cy) % 4;
          const centre = c === cx && r === cy;
          if ((dc === 2 && dr === 2) || (dc === 0 && dr === 0 && !centre)) set(c, r, 0);
        }
      }
    }
  }

  return { kind, cols, rows, tiles, spawns: spawnSpots(tiles, cols, rows, players) };
}

/** How far across the board the starts are spread: the ellipse's width as a share of the board's. */
const SPREAD = 0.36;
const DUEL_SPREAD = 0.315;

/**
 * One start per player, evenly round an ellipse about the middle, each on the
 * nearest free tile, with whole floor all round it where there is any (so the
 * first step is never into a hole). The first player starts on the left; the
 * angles are symmetric about the middle row, so a two-player board is a mirror image.
 */
function spawnSpots(tiles: Uint8Array, cols: number, rows: number, players: number): { x: number; y: number }[] {
  const mx = cols / 2;
  const my = rows / 2;
  // A duel's ellipse is drawn in, so neither starts a step from the side edge.
  const rx = cols * (players === 2 ? DUEL_SPREAD : SPREAD);
  const ry = rows * 0.32;
  const taken = new Set<number>();
  const spots: { x: number; y: number }[] = [];
  const whole = (c: number, r: number): boolean => c >= 0 && c < cols && r >= 0 && r < rows && tiles[r * cols + c] === 1;
  const clear = (c: number, r: number): boolean => {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (!whole(c + dc, r + dr)) return false;
    return true;
  };
  // Every tile, nearest first, is searched for each spot: boards are small.
  const nearest = (want: { x: number; y: number }, roomy: boolean): number => {
    let best = -1;
    let bestD = Infinity;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = r * cols + c;
        if (!tiles[k] || taken.has(k) || (roomy && !clear(c, r))) continue;
        // Keep a tile's room: never right next to another start.
        if (spots.some((s) => Math.abs(s.x - (c + 0.5)) < 1.5 && Math.abs(s.y - (r + 0.5)) < 1.5)) continue;
        const d = (c + 0.5 - want.x) ** 2 + (r + 0.5 - want.y) ** 2;
        if (d < bestD - 1e-9) {
          bestD = d;
          best = k;
        }
      }
    }
    return best;
  };
  for (let i = 0; i < players; i++) {
    const a = Math.PI + (i * Math.PI * 2) / players + (players % 2 === 0 && players > 2 ? Math.PI / players : 0);
    const want = { x: mx + Math.cos(a) * rx, y: my + Math.sin(a) * ry };
    let best = nearest(want, true);
    if (best < 0) best = nearest(want, false);
    if (best < 0) throw new Error('no room to start');
    taken.add(best);
    spots.push({ x: (best % cols) + 0.5, y: Math.floor(best / cols) + 0.5 });
  }
  return spots;
}

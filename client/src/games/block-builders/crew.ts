// Block Builders: who carries what. Each level uses two kinds of block and gives
// the crew a fixed stock of each; the awake members are dealt the kinds in
// turn (A, B, A, B), and each kind's stock is split between its holders. The
// kinds rotate every level, so everyone plays both roles. A member who sleeps
// or leaves passes what they hold to the crewmate holding the fewest.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { KindId } from './blocks.ts';

export interface Hand {
  kind: KindId;
  /** Blocks left. */
  left: number;
  /** Blocks dealt, plus any passed on: the pips' total. */
  total: number;
}

export type Stock = Partial<Record<KindId, number>>;

/** The kind a member deals to, by their place among the awake members and the level. */
export function kindFor(position: number, level: number, kinds: readonly [KindId, KindId]): KindId {
  return kinds[(position + level) % 2]!;
}

/**
 * Deals a level's stock to the awake members, in crew order. One member holds
 * both kinds; two or more alternate. A kind's stock is split evenly between its
 * holders, the odd block to the earlier ones.
 */
export function dealHands(awake: readonly PlayerId[], kinds: readonly [KindId, KindId], stock: Stock, level: number): Map<PlayerId, Hand[]> {
  const out = new Map<PlayerId, Hand[]>();
  if (awake.length === 0) return out;
  if (awake.length === 1) {
    out.set(
      awake[0]!,
      kinds.map((kind) => ({ kind, left: stock[kind] ?? 0, total: stock[kind] ?? 0 })),
    );
    return out;
  }
  for (const kind of kinds) {
    const holders = awake.filter((_, i) => kindFor(i, level, kinds) === kind);
    const total = stock[kind] ?? 0;
    const base = Math.floor(total / holders.length);
    const extra = total % holders.length;
    holders.forEach((id, i) => {
      const n = base + (i < extra ? 1 : 0);
      out.set(id, [{ kind, left: n, total: n }]);
    });
  }
  return out;
}

export function blocksLeft(hands: readonly Hand[]): number {
  return hands.reduce((n, h) => n + h.left, 0);
}

/**
 * Who gets a sleeping or leaving member's blocks: the candidate holding the
 * fewest, the earliest in crew order on a tie. Null when there is nobody.
 */
export function heirOf(candidates: readonly PlayerId[], hands: ReadonlyMap<PlayerId, readonly Hand[]>): PlayerId | null {
  let best: PlayerId | null = null;
  let fewest = Number.POSITIVE_INFINITY;
  for (const id of candidates) {
    const n = blocksLeft(hands.get(id) ?? []);
    if (n < fewest) {
      fewest = n;
      best = id;
    }
  }
  return best;
}

/** Adds blocks to a hand list: onto the hand of the same kind, or as a new hand. */
export function receive(hands: Hand[], given: readonly Hand[]): Hand[] {
  for (const g of given) {
    if (g.left <= 0) continue;
    const same = hands.find((h) => h.kind === g.kind);
    if (same) {
      same.left += g.left;
      same.total += g.left;
    } else {
      hands.push({ kind: g.kind, left: g.left, total: g.left });
    }
  }
  return hands;
}

/** Votes needed to reset a try: more than half the awake crew. */
export function votesNeeded(awake: number): number {
  return Math.floor(Math.max(1, awake) / 2) + 1;
}

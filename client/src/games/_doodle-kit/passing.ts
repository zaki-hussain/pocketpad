// Passing order: who works on which chain at each step of a passing game, so
// every player gets someone else's work and nobody ever sees their own chain,
// or any chain, twice.
//
// Used by: Copycat (draw, then copy, copy, ...) and Doodle Telephone (write,
// draw, describe, draw, ...).
//
// There is one chain per player, owned by the player who starts it at step 0.
// At step s, chain c is worked on by player (c + offset[s]) mod n, where
// offset[0] is 0 and the other offsets are different numbers from 1 to n - 1.
// So at every step each player has exactly one chain, and the players on any
// one chain are all different: at most n steps. With a `random`, the offsets are
// shuffled, so you do not always receive your work from the same neighbour.
//
// A player who leaves keeps their chain (it goes on without them) and their
// entries, but is given nothing from then on: at each later step the one chain
// that would have been theirs sits that step out (`idle`) and gets no entry. It
// is picked up again at the next step by a player who has not seen it. A
// passing game must therefore look at a chain's last entry, not the step
// number, to know what comes next (Doodle Telephone: a drawing to describe, or
// words to draw).
//
//   const order = new PassingOrder(ctx.players.map((p) => p.id), Math.min(ctx.players.length, 8), ctx.random);
//   const chains = order.players.map((owner) => ({ id: owner, owner, entries: [] }));
//   for (const { player, chain } of order.assignments(step)) {
//     const last = chains[chain]!.entries.at(-1);   // what this player works from
//     ...
//   }
//   ctx.on('playerLeft', (p) => order.remove(p.id));
//   ctx.checkpoint({ order: order.save(), chains, step });
//   // after a host refresh:
//   const order = PassingOrder.load(resume.order);

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Random } from '../../sdk/helpers.ts';

/** Everything a passing order needs to be rebuilt after a host refresh. Plain JSON. */
export interface PassingState {
  players: PlayerId[];
  offsets: number[];
  removed: PlayerId[];
}

export interface Assignment {
  player: PlayerId;
  /** Index into `players`: chain c is owned by players[c]. */
  chain: number;
}

export class PassingOrder {
  /** Seat order of the game: chain c is owned by players[c]. Players who left stay listed. */
  readonly players: readonly PlayerId[];
  /** How many steps there are, the owner's own first step included. */
  readonly steps: number;
  private readonly offsets: readonly number[];
  private readonly removed: Set<PlayerId>;

  /**
   * `players` in the order chains are numbered (pass seat order). `steps` is cut
   * to the number of players. Without `random` the offsets are 0, 1, 2, ...: a
   * plain hand-to-the-left rotation.
   */
  constructor(players: readonly PlayerId[], steps: number, random?: Random) {
    this.players = [...players];
    this.steps = Math.max(0, Math.min(Math.floor(steps), players.length));
    this.offsets = [];
    this.removed = new Set();
    throw new Error('doodle-kit: not built yet');
  }

  /** Rebuilds an order saved with `save()`. */
  static load(state: PassingState): PassingOrder {
    throw new Error('doodle-kit: not built yet');
  }

  /** Plain JSON for a checkpoint. */
  save(): PassingState {
    throw new Error('doodle-kit: not built yet');
  }

  /** How many chains there are: one per starting player. */
  get chains(): number {
    return this.players.length;
  }

  /** Who started chain `chain`. */
  owner(chain: number): PlayerId {
    throw new Error('doodle-kit: not built yet');
  }

  /** Who works on `chain` at `step`; null if that player has left (the chain sits the step out) or out of range. */
  handler(chain: number, step: number): PlayerId | null {
    throw new Error('doodle-kit: not built yet');
  }

  /** The chain this player works on at `step`; null if they have left or out of range. */
  chainOf(player: PlayerId, step: number): number | null {
    throw new Error('doodle-kit: not built yet');
  }

  /** Every player still in, with the chain they work on at `step`, in seat order. */
  assignments(step: number): Assignment[] {
    throw new Error('doodle-kit: not built yet');
  }

  /** Chains that nobody works on at `step`, because their player has left. */
  idle(step: number): number[] {
    throw new Error('doodle-kit: not built yet');
  }

  /** A player has left the game: from now on they are given nothing. */
  remove(player: PlayerId): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Whether the player is still being given work. */
  has(player: PlayerId): boolean {
    throw new Error('doodle-kit: not built yet');
  }
}

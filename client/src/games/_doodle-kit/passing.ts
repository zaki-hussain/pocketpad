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
  private offsets: readonly number[];
  private readonly removed: Set<PlayerId>;

  /**
   * `players` in the order chains are numbered (pass seat order). `steps` is cut
   * to the number of players. Without `random` the offsets are 0, 1, 2, ...: a
   * plain hand-to-the-left rotation.
   */
  constructor(players: readonly PlayerId[], steps: number, random?: Random) {
    this.players = [...players];
    this.steps = Math.max(0, Math.min(Number.isFinite(steps) ? Math.floor(steps) : 0, players.length));
    const others = Array.from({ length: Math.max(0, players.length - 1) }, (_, i) => i + 1);
    this.offsets = [0, ...(random ? random.shuffle(others) : others)].slice(0, this.steps);
    this.removed = new Set();
  }

  /** Rebuilds an order saved with `save()`. */
  static load(state: PassingState): PassingOrder {
    const order = new PassingOrder(state.players, state.offsets.length);
    const n = state.players.length;
    const seen = new Set<number>();
    const good =
      state.offsets[0] === 0 &&
      state.offsets.every((o) => Number.isInteger(o) && o >= 0 && o < n && !seen.has(o) && (seen.add(o), true));
    // A damaged save falls back to the plain rotation rather than breaking the rule.
    if (good) order.offsets = [...state.offsets];
    for (const id of state.removed) order.remove(id);
    return order;
  }

  /** Plain JSON for a checkpoint. */
  save(): PassingState {
    return { players: [...this.players], offsets: [...this.offsets], removed: [...this.removed] };
  }

  /** How many chains there are: one per starting player. */
  get chains(): number {
    return this.players.length;
  }

  /** Who started chain `chain`. */
  owner(chain: number): PlayerId {
    const id = this.players[chain];
    if (id === undefined) throw new RangeError(`no chain ${chain}`);
    return id;
  }

  /** Who works on `chain` at `step`; null if that player has left (the chain sits the step out) or out of range. */
  handler(chain: number, step: number): PlayerId | null {
    const n = this.players.length;
    const offset = this.offsets[step];
    if (offset === undefined || !Number.isInteger(chain) || chain < 0 || chain >= n) return null;
    const id = this.players[(chain + offset) % n]!;
    return this.removed.has(id) ? null : id;
  }

  /** The chain this player works on at `step`; null if they have left or out of range. */
  chainOf(player: PlayerId, step: number): number | null {
    const n = this.players.length;
    const seat = this.players.indexOf(player);
    const offset = this.offsets[step];
    if (seat < 0 || offset === undefined || this.removed.has(player)) return null;
    return (seat - offset + n) % n;
  }

  /** Every player still in, with the chain they work on at `step`, in seat order. */
  assignments(step: number): Assignment[] {
    const out: Assignment[] = [];
    for (const player of this.players) {
      const chain = this.chainOf(player, step);
      if (chain !== null) out.push({ player, chain });
    }
    return out;
  }

  /** Chains that nobody works on at `step`, because their player has left. */
  idle(step: number): number[] {
    if (this.offsets[step] === undefined) return [];
    const out: number[] = [];
    for (let chain = 0; chain < this.players.length; chain++) if (this.handler(chain, step) === null) out.push(chain);
    return out;
  }

  /** A player has left the game: from now on they are given nothing. */
  remove(player: PlayerId): void {
    if (this.players.includes(player)) this.removed.add(player);
  }

  /** Whether the player is still being given work. */
  has(player: PlayerId): boolean {
    return this.players.includes(player) && !this.removed.has(player);
  }
}

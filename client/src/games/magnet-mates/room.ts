// One team's copy of one level: a platform-kit world plus the game's own rules
// on top (DESIGN.md "Rules"): poles and the magnet rule, rooting, hops on the
// stick, falls and flags, crates that come back, pads and gates, the exit and
// the reset vote. No ctx: the host feeds it sticks and who is awake, and hears
// back through the events `update` returns. Tests drive it the same way.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { STEP_MS } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Body, ContactMode, Level, Thing, World, WorldEvent } from '../_platform-kit/index.ts';
import {
  BODY_SIZE,
  addBody,
  addForce,
  bodiesIn,
  createWorld,
  fillTiles,
  getBody,
  linksTo,
  overlaps,
  parseLevel,
  removeBody,
  requestJump,
  stepWorld,
  teleport,
  thingRect,
  thingsOf,
} from '../_platform-kit/index.ts';
import { LEVELS, TILES, poleOfTag } from './levels.ts';
import type { Pole } from './levels.ts';
import { computeField, findStrips, flipped, startPoles } from './magnets.ts';
import type { FieldLink, FieldOptions, Magnet, Strip } from './magnets.ts';
import { votesNeeded } from './race.ts';
import {
  CRATE_RESPAWN_MS,
  CRATE_TUNE,
  CREDIT_DISTANCE,
  EXIT_HOLD_MS,
  FLIP_COOLDOWN_MS,
  HELD_CRATE_TUNE,
  HELD_TUNE,
  HOP_STICK,
  MAGNET_FORCE,
  MAGNET_RANGE,
  PLAYING_MS,
  RESPAWN_MS,
  STICK_DEAD_ZONE,
  VOTE_MS,
  WORLD_TUNING,
} from './tuning.ts';

/** Sounds the room asks for; `who` plays that player's own note. */
export type RoomSound = 'select' | 'fall' | 'whoosh' | 'tick' | 'reveal' | 'pickup' | 'score' | 'bounce' | 'push';

export type RoomEvent =
  | { type: 'sound'; name: RoomSound; who?: PlayerId }
  | { type: 'home'; id: PlayerId; inside: boolean }
  | { type: 'fell'; id: PlayerId }
  | { type: 'launch'; by: PlayerId; who: PlayerId }
  | { type: 'tow'; by: PlayerId; who: PlayerId }
  | { type: 'votes'; votes: number; needed: number }
  | { type: 'reset' }
  | { type: 'cleared' };

export interface StickReader {
  /** The member's stick now, x right and y down, -1..1. */
  stick(id: PlayerId): { x: number; y: number };
  /** Connected: counted for the exit and the vote. */
  awake(id: PlayerId): boolean;
}

/** Where a mate is while in the air: what pushed and pulled them, for the awards. */
interface Flight {
  x0: number;
  y0: number;
  /** They took off on their own stick (a hop or a step off): not shoved off while standing idle. */
  own: boolean;
  /** Every source by id, mates and plates alike, as summed pushes and pulls, so a mate is credited only for doing most of it. */
  push: Map<string, { x: number; y: number }>;
  pull: Map<string, { x: number; y: number }>;
}

const parsed = new Map<number, Level>();

/** The level's parsed form, made once. */
export function levelAt(index: number): Level {
  let level = parsed.get(index);
  if (!level) {
    level = parseLevel(LEVELS[index]!, TILES);
    parsed.set(index, level);
  }
  return level;
}

/** The level's plate strips: touching plate tiles of one pole. */
export function stripsOf(level: Level): Strip[] {
  return findStrips(level.cols, level.rows, level.tile, (col, row) => {
    const idx = level.cells[row * level.cols + col] ?? 0;
    return poleOfTag(level.tiles.types[idx]?.tag);
  });
}

export class Room {
  readonly levelIndex: number;
  readonly level: Level;
  readonly strips: Strip[];
  members: PlayerId[];
  world: World;
  /** Every player's pole now. */
  poles: Record<PlayerId, Pole>;
  /** Field lines from the last step. */
  links: FieldLink[] = [];
  /** World ms of each player's last flip, for the ring it sends out. */
  flippedAt: Record<PlayerId, number> = {};
  /** Players on their feet this step: magnets do not move them (DESIGN.md "Rules"). */
  standing = new Set<PlayerId>();
  /** Bodies just put down with their feet on the floor: standing until the kit has seen them land. */
  private landing = new Set<string>();
  /** Players held by an anchor's pull this step (DESIGN.md "Rules"). */
  held = new Set<string>();
  /**
   * Members asleep (disconnected): out of play where they were. Their bodies
   * are switched off: no magnet, nothing to stand on, shove or carry, no fall
   * and so no respawn anywhere. Drawn ghosted.
   */
  asleep = new Set<PlayerId>();
  /** Standing in the exit now. */
  inside = new Set<PlayerId>();
  /** Reset votes: who, and the world ms the vote runs out. */
  votes = new Map<PlayerId, number>();
  /** The furthest flag a mate has touched, as an index into `flags`; -1 for the start. */
  flag = -1;
  cleared = false;
  /** The magnet's reach and strength; tests may try other numbers. */
  field: FieldOptions = { range: MAGNET_RANGE, force: MAGNET_FORCE };

  private readonly seed: number;
  private readonly spawns: Thing[];
  readonly flags: Thing[];
  readonly pads: Thing[];
  readonly gates: Thing[];
  readonly exit: Thing | undefined;
  private gateOpen = new Map<string, boolean>();
  private padDown = new Map<string, boolean>();
  private hopHeld = new Map<PlayerId, boolean>();
  /** When each member last touched the phone (steered, hopped, flipped, woke), in world ms. */
  private touchedAt = new Map<PlayerId, number>();
  /** When each member last pushed the stick up (a hop's up edge), in world ms. */
  private hoppedAt = new Map<PlayerId, number>();
  private respawnAt = new Map<string, number>();
  private crateStart = new Map<string, { x: number; y: number }>();
  private flights = new Map<PlayerId, Flight>();
  private homeSince: number | null = null;

  constructor(levelIndex: number, members: readonly PlayerId[], seed: number) {
    this.levelIndex = levelIndex;
    this.level = levelAt(levelIndex);
    this.strips = stripsOf(this.level);
    this.members = [...members];
    this.seed = seed;
    this.spawns = thingsOf(this.level, 'spawn');
    this.flags = thingsOf(this.level, 'flag');
    this.pads = thingsOf(this.level, 'pad');
    this.gates = thingsOf(this.level, 'gate');
    this.exit = thingsOf(this.level, 'exit')[0];
    this.poles = startPoles(this.members);
    this.world = this.build();
  }

  private build(): World {
    const world = createWorld(this.level, {
      seed: this.seed,
      tuning: WORLD_TUNING,
      hooks: { forces: (w) => this.forces(w), contact: (a, b) => this.contact(a, b) },
    });
    this.crateStart.clear();
    for (const b of world.state.bodies) {
      if (b.kind !== 'box') continue;
      this.crateStart.set(b.id, { x: b.x, y: b.y });
      // Magnets slide crates: a sliding block's brake, not a runner's.
      b.tune = { ...CRATE_TUNE };
    }
    this.members.forEach((id, i) => {
      const at = this.startSpot(i);
      addBody(world, { id, x: at.x, y: at.y });
      this.landing.add(id);
    });
    this.gateOpen.clear();
    this.padDown.clear();
    for (const g of this.gates) this.gateOpen.set(g.id, false);
    return world;
  }

  /** Where a member stands at the start: their spawn, feet on the floor. */
  private startSpot(i: number): { x: number; y: number } {
    const s = this.spawns[i % Math.max(this.spawns.length, 1)];
    if (!s) return { x: this.level.tile * 1.5, y: this.level.tile * 1.5 };
    return { x: s.x, y: s.y + s.h / 2 - BODY_SIZE / 2 };
  }

  /** Where a fallen member pops back: the furthest flag reached, or their spawn. */
  private respawnSpot(id: PlayerId): { x: number; y: number } {
    const flag = this.flag >= 0 ? this.flags[this.flag] : undefined;
    if (!flag) return this.startSpot(Math.max(0, this.members.indexOf(id)));
    return { x: flag.x, y: flag.y + flag.h / 2 - BODY_SIZE / 2 };
  }

  /** The time inside the world, in ms. */
  get now(): number {
    return this.world.state.time;
  }

  /** Flips a member's pole, unless they flipped a moment ago. */
  flip(id: PlayerId): boolean {
    if (!(id in this.poles) || this.cleared) return false;
    const last = this.flippedAt[id];
    if (last !== undefined && this.now - last < FLIP_COOLDOWN_MS) return false;
    this.poles[id] = flipped(this.poles[id]!);
    this.flippedAt[id] = this.now;
    this.touchedAt.set(id, this.now);
    return true;
  }

  /** A member's reset vote. Returns true when it carries and the level starts over. */
  vote(id: PlayerId, reader: StickReader): RoomEvent[] {
    if (!this.members.includes(id) || this.cleared) return [];
    this.votes.set(id, this.now + VOTE_MS);
    return this.countVotes(reader);
  }

  /** Counts the votes again: someone fell asleep or woke, so the votes needed changed. */
  recount(reader: StickReader): RoomEvent[] {
    if (this.cleared) return [];
    return this.countVotes(reader);
  }

  private countVotes(reader: StickReader): RoomEvent[] {
    const awake = this.members.filter((m) => reader.awake(m));
    const needed = votesNeeded(awake.length);
    const votes = awake.filter((m) => this.votes.has(m)).length;
    if (votes >= needed) {
      this.reset();
      return [{ type: 'reset' }, { type: 'votes', votes: 0, needed }];
    }
    return [{ type: 'votes', votes, needed }];
  }

  /** A copy that carries on from here on its own: the tests search a level with it. */
  clone(): Room {
    const copy = Object.create(Room.prototype) as Room;
    Object.assign(copy, this);
    copy.members = [...this.members];
    copy.world = createWorld(this.level, { state: this.world.state, hooks: { forces: (w) => copy.forces(w), contact: (a, b) => copy.contact(a, b) } });
    copy.poles = { ...this.poles };
    copy.links = [...this.links];
    copy.flippedAt = { ...this.flippedAt };
    copy.standing = new Set(this.standing);
    copy.landing = new Set(this.landing);
    copy.held = new Set(this.held);
    copy.asleep = new Set(this.asleep);
    copy.inside = new Set(this.inside);
    copy.votes = new Map(this.votes);
    copy.field = { ...this.field };
    copy.gateOpen = new Map(this.gateOpen);
    copy.padDown = new Map(this.padDown);
    copy.hopHeld = new Map(this.hopHeld);
    copy.touchedAt = new Map(this.touchedAt);
    copy.hoppedAt = new Map(this.hoppedAt);
    copy.respawnAt = new Map(this.respawnAt);
    copy.crateStart = new Map(this.crateStart);
    const sums = (m: Map<string, { x: number; y: number }>) => new Map([...m].map(([k, v]) => [k, { ...v }]));
    copy.flights = new Map([...this.flights].map(([id, f]) => [id, { ...f, push: sums(f.push), pull: sums(f.pull) }]));
    return copy;
  }

  /** Back to the level's start: the same level built again. */
  reset(): void {
    this.votes.clear();
    this.flag = -1;
    this.poles = startPoles(this.members);
    this.flippedAt = {};
    this.standing.clear();
    this.inside.clear();
    this.respawnAt.clear();
    this.flights.clear();
    this.hopHeld.clear();
    this.touchedAt.clear();
    this.hoppedAt.clear();
    // The new world has everyone awake at the start: sleepers drop off again on the next step.
    this.asleep.clear();
    this.homeSince = null;
    this.links = [];
    this.world = this.build();
  }

  /** A kicked member: gone at once. */
  remove(id: PlayerId): void {
    this.members = this.members.filter((m) => m !== id);
    delete this.poles[id];
    this.votes.delete(id);
    this.inside.delete(id);
    this.standing.delete(id);
    this.flights.delete(id);
    this.asleep.delete(id);
    removeBody(this.world, id);
  }

  /** A player moved in from a closed team: they appear at the furthest flag. */
  join(id: PlayerId): void {
    if (this.members.includes(id)) return;
    this.members.push(id);
    this.poles[id] = this.members.length % 2 === 1 ? 1 : -1;
    const at = this.respawnSpot(id);
    addBody(this.world, { id, x: at.x, y: at.y });
    this.landing.add(id);
  }

  /** One fixed step. */
  update(reader: StickReader, dtMs = STEP_MS): RoomEvent[] {
    const out: RoomEvent[] = [];
    if (this.cleared) return out;
    this.sleepAndWake(reader, out);

    // Sticks onto bodies: walk, and hop on the stick's up edge.
    for (const id of this.members) {
      const body = getBody(this.world, id);
      if (!body || !body.active) continue;
      const stick = reader.awake(id) ? reader.stick(id) : { x: 0, y: 0 };
      const up = stick.y < -HOP_STICK;
      body.move = Math.abs(stick.x) > STICK_DEAD_ZONE ? stick.x : 0;
      // A touch is real steering or a hop's up edge (and a flip, or waking): not a held stick or a vote.
      if (up && !this.hopHeld.get(id)) this.hoppedAt.set(id, this.now);
      if (body.move !== 0 || this.hoppedAt.get(id) === this.now) this.touchedAt.set(id, this.now);
      body.jumpHeld = up;
      if (up && !this.hopHeld.get(id)) requestJump(body);
      this.hopHeld.set(id, up);
    }

    const events = stepWorld(this.world, dtMs);
    this.landing.clear();
    this.onWorldEvents(events, out);
    this.respawns(out);
    this.trackFlights(out);
    this.flagsReached(out);
    this.padsAndGates(out);
    this.checkExit(reader, out);

    // Votes run out.
    let expired = false;
    for (const [id, until] of this.votes) {
      if (this.now >= until || !this.members.includes(id)) {
        this.votes.delete(id);
        expired = true;
      }
    }
    if (expired) out.push(...this.countVotes(reader));
    return out;
  }

  /** Members who dropped go out of play where they are; members back come in again there. */
  private sleepAndWake(reader: StickReader, out: RoomEvent[]): void {
    for (const id of this.members) {
      const awake = reader.awake(id);
      if (awake === !this.asleep.has(id)) continue;
      const body = getBody(this.world, id);
      if (!awake) {
        this.asleep.add(id);
        // The flight is kept: one who drops mid-hang and comes back is still in it.
        this.standing.delete(id);
        this.hopHeld.delete(id);
        if (body) {
          body.vx = 0;
          body.vy = 0;
          body.move = 0;
          body.jumpHeld = false;
          body.active = false;
        }
        if (this.inside.delete(id)) out.push({ type: 'home', id, inside: false });
      } else {
        this.asleep.delete(id);
        this.touchedAt.set(id, this.now);
        // Back where they dropped (or still waiting to pop back after a fall).
        if (body && !this.respawnAt.has(id)) body.active = true;
      }
    }
  }

  /** Left their feet on their own stick: walking off, or a hop pressed just now (the kit buffers a hop a moment). */
  private ownTakeOff(id: PlayerId, body: Body): boolean {
    const hop = this.hoppedAt.get(id);
    return body.move !== 0 || (hop !== undefined && this.now - hop <= this.world.state.tuning.jumpBufferMs + STEP_MS);
  }

  /** Steered, hopped, flipped or woke a moment ago. */
  private touched(id: PlayerId): boolean {
    const at = this.touchedAt.get(id);
    return at !== undefined && this.now - at < PLAYING_MS;
  }

  private ghostIn(rect: Rect): boolean {
    return [...this.asleep].some((id) => {
      const b = getBody(this.world, id);
      return !!b && overlaps(b, rect);
    });
  }

  /** A sleeping member's body, where they dropped: drawn ghosted, out of play. */
  ghost(id: PlayerId): Body | undefined {
    return this.asleep.has(id) ? getBody(this.world, id) : undefined;
  }

  /**
   * The kit's contact hook. Players stand on each other as usual, but one who
   * has not touched the phone a while is not carried (DESIGN.md "Idle"): while
   * the mate under them walks or is in the air, they slide off. Waiting on a
   * still mate's head is fine. The same answer either way round.
   */
  private contact(a: Body, b: Body): ContactMode | undefined {
    if (a.kind !== 'player' || b.kind !== 'player') return undefined;
    const [top, under] = a.y < b.y ? [a, b] : [b, a];
    if (under.y - top.y < BODY_SIZE / 2) return undefined;
    if (this.touched(top.id) || (under.move === 0 && under.ground)) return undefined;
    return 'soft';
  }

  /** The kit's forces hook: every magnet pushes and pulls, by the one rule. */
  private forces(world: World): void {
    const magnets: Magnet[] = [];
    this.standing.clear();
    for (const b of world.state.bodies) {
      if (!b.active) continue;
      if (b.kind === 'player') {
        const pole = this.poles[b.id];
        if (!pole) continue;
        const standing = b.ground || this.landing.has(b.id);
        if (standing) this.standing.add(b.id);
        // In the air (DESIGN.md "Idle"): one who touched the phone a moment ago is in the field.
        // One in a flight of their own who has not is held or pushed by plates only: no mate
        // moves them or leans on them. Anyone else is out of the field and falls like a stone.
        // So a mate is never carried home, but a hands-off hang still holds.
        let plates = false;
        if (!standing && !this.touched(b.id)) {
          if (this.flights.get(b.id)?.own !== true) continue;
          plates = true;
        }
        magnets.push({ id: b.id, x: b.x, y: b.y, pole, mass: b.mass, free: !standing, on: b.support === 'body' ? b.supportId : null, ...(plates ? { plates } : {}) });
      } else if (b.kind === 'box') {
        const pole = poleOfTag(b.tag);
        if (pole === 0) continue;
        // A crate clamped on a pad is fixed: an anchor, like a plate.
        magnets.push({ id: b.id, x: b.x, y: b.y, pole, mass: b.mass, free: !b.pinned, cargo: true, on: b.support === 'body' ? b.supportId : null });
      }
    }
    const field = computeField(magnets, this.strips, this.field);
    this.links = field.links;
    this.held = field.held;
    for (const [id, a] of field.accel) {
      const body = world.state.bodies.find((b) => b.id === id);
      if (body) addForce(body, a.x, a.y);
    }
    // Held bodies glide: no gravity, some drag, until they land or let go.
    for (const b of world.state.bodies) {
      // A held crate floats even from the floor (a plate beside it pulls sideways, yet counts);
      // a player on their feet is never moved by magnets, so never held.
      const held = b.active && field.held.has(b.id) && (b.kind === 'box' || !b.ground);
      const want = b.kind === 'box' ? (held ? HELD_CRATE_TUNE : CRATE_TUNE) : held ? HELD_TUNE : null;
      if (want === null) b.tune = null;
      else if (b.tune?.gravity !== want.gravity) b.tune = { ...want };
    }
    // For the awards: what each airborne mate felt, and from whom.
    for (const [id, list] of field.sources) {
      const flight = this.flights.get(id);
      if (!flight) continue;
      for (const c of list) {
        const map = c.kind === 'push' ? flight.push : flight.pull;
        const v = map.get(c.from) ?? { x: 0, y: 0 };
        map.set(c.from, { x: v.x + c.ax, y: v.y + c.ay });
      }
    }
  }

  private onWorldEvents(events: readonly WorldEvent[], out: RoomEvent[]): void {
    for (const e of events) {
      if (e.type === 'out') {
        const body = getBody(this.world, e.body);
        if (!body || !body.active) continue;
        body.active = false;
        if (body.kind === 'player') {
          this.respawnAt.set(body.id, this.now + RESPAWN_MS);
          this.flights.delete(body.id);
          this.inside.delete(body.id);
          out.push({ type: 'fell', id: body.id }, { type: 'sound', name: 'fall', who: body.id });
        } else {
          this.respawnAt.set(body.id, this.now + CRATE_RESPAWN_MS);
        }
      } else if (e.type === 'land' && e.speed > 900) {
        out.push({ type: 'sound', name: 'bounce' });
      }
    }
  }

  private respawns(out: RoomEvent[]): void {
    for (const [id, at] of this.respawnAt) {
      if (this.now < at) continue;
      this.respawnAt.delete(id);
      const body = getBody(this.world, id);
      if (!body) continue;
      const spot = body.kind === 'box' ? this.crateStart.get(id) : this.respawnSpot(id);
      if (!spot) continue;
      teleport(body, spot.x, spot.y);
      this.landing.add(id);
      // A sleeper who fell just before dropping waits at the flag, still out of play.
      body.active = !this.asleep.has(id);
      out.push({ type: 'sound', name: 'whoosh', ...(body.kind === 'player' ? { who: id } : {}) });
    }
  }

  /** Who is airborne, what carried them, and the credit when they come down. */
  private trackFlights(out: RoomEvent[]): void {
    for (const id of this.members) {
      const body = getBody(this.world, id);
      if (!body || !body.active) continue;
      const flight = this.flights.get(id);
      if (!body.ground) {
        if (!flight) this.flights.set(id, { x0: body.x, y0: body.y, own: this.ownTakeOff(id, body), push: new Map(), pull: new Map() });
        continue;
      }
      if (!flight) continue;
      this.flights.delete(id);
      if (!flight.own || Math.hypot(body.x - flight.x0, body.y - flight.y0) < CREDIT_DISTANCE) continue;
      // Whatever carried them furthest the way they went: a mate's push is a launch, a mate's pull a
      // tow; plates earn nobody anything.
      const d = Math.hypot(body.x - flight.x0, body.y - flight.y0);
      const ux = (body.x - flight.x0) / d;
      const uy = (body.y - flight.y0) / d;
      let best: { by: string; kind: 'launch' | 'tow'; amount: number } | null = null;
      for (const [kind, map] of [
        ['launch', flight.push],
        ['tow', flight.pull],
      ] as const) {
        for (const [by, v] of map) {
          const amount = v.x * ux + v.y * uy;
          if (amount > 0 && (!best || amount > best.amount)) best = { by, kind, amount };
        }
      }
      if (best && best.by !== id && best.by in this.poles) out.push({ type: best.kind, by: best.by, who: id });
    }
  }

  private flagsReached(out: RoomEvent[]): void {
    for (let i = this.flags.length - 1; i > this.flag; i--) {
      const rect = thingRect(this.flags[i]!);
      const by = this.members.find((id) => {
        const b = getBody(this.world, id);
        return !!b && b.active && overlaps(b, rect);
      });
      if (by) {
        this.flag = i;
        out.push({ type: 'sound', name: 'pickup', who: by });
        break;
      }
    }
  }

  /** A pad is down while anything stands on it. A gate opens while any of its pads is down, and shuts once nothing is in it. */
  private padsAndGates(out: RoomEvent[]): void {
    for (const pad of this.pads) {
      const r = thingRect(pad);
      const on = bodiesIn(this.world, { x: r.x + 4, y: r.y + r.h / 2, w: r.w - 8, h: r.h / 2 });
      const down = on.length > 0;
      // A pad clamps a crate that lands on it: it stays, and holds the gate open for good.
      for (const b of on) {
        if (b.kind !== 'box' || b.pinned || !b.ground) continue;
        b.pinned = true;
        b.vx = 0;
        b.vy = 0;
        out.push({ type: 'sound', name: 'push' });
      }
      if (down !== (this.padDown.get(pad.id) ?? false)) {
        this.padDown.set(pad.id, down);
        if (down) out.push({ type: 'sound', name: 'tick' });
      }
    }
    for (const gate of this.gates) {
      const open = linksTo(this.level, gate.id).some((p) => this.padDown.get(p) === true);
      const was = this.gateOpen.get(gate.id) ?? false;
      if (open === was) continue;
      // Nor on a sleeper's ghost: they would wake inside it.
      if (!open && (bodiesIn(this.world, thingRect(gate)).length > 0 || this.ghostIn(thingRect(gate)))) continue;
      fillTiles(this.world, gate, open ? 'gate-open' : 'gate');
      this.gateOpen.set(gate.id, open);
      if (open) out.push({ type: 'sound', name: 'reveal' });
    }
  }

  isPadDown(id: string): boolean {
    return this.padDown.get(id) === true;
  }

  isGateOpen(id: string): boolean {
    return this.gateOpen.get(id) === true;
  }

  private checkExit(reader: StickReader, out: RoomEvent[]): void {
    if (!this.exit) return;
    const rect = thingRect(this.exit);
    for (const id of this.members) {
      const b = getBody(this.world, id);
      const now = !!b && b.active && overlaps(b, rect);
      if (now === this.inside.has(id)) continue;
      if (now) {
        this.inside.add(id);
        out.push({ type: 'sound', name: 'score', who: id });
      } else this.inside.delete(id);
      out.push({ type: 'home', id, inside: now });
    }
    // Every awake member home; and a team never clears on one player while the rest sleep: it waits for them.
    const awake = this.members.filter((m) => reader.awake(m));
    const all = awake.length >= Math.min(2, this.members.length) && awake.every((m) => this.inside.has(m));
    if (!all) {
      this.homeSince = null;
      return;
    }
    this.homeSince ??= this.now;
    if (this.now - this.homeSince >= EXIT_HOLD_MS) {
      this.cleared = true;
      out.push({ type: 'cleared' });
    }
  }

  /** A member's body, if it is in play now. */
  body(id: PlayerId): Body | undefined {
    const b = getBody(this.world, id);
    return b && b.active ? b : undefined;
  }

  /** Crates in play: their bodies and poles. */
  crates(): { body: Body; pole: Pole }[] {
    const out: { body: Body; pole: Pole }[] = [];
    for (const b of this.world.state.bodies) {
      if (b.kind !== 'box' || !b.active) continue;
      const pole = poleOfTag(b.tag);
      if (pole !== 0) out.push({ body: b, pole });
    }
    return out;
  }
}

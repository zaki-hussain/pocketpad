// One game being played (PLAN 3.2 – 3.5). The runner creates a session when a
// game is picked, calls start() at GO, and destroy() when it leaves the game.
// The session builds the GameContext the game is written against and keeps it
// honest: who is playing, what every phone shows, what input has arrived, and
// a clock that only moves while the game can actually be played.
//
//   const session = new GameSession({ game, link: host, stage, frames, services, options, onEnd });
//   …intro, ready, countdown…
//   session.start();                 // GO
//   session.setPaused(true | false); // the host's pause screen
//   onEnd(outcome)                   // the game called ctx.end(), or could not go on
//   session.destroy();               // leaving results, or quitting to the lobby

import { findPart, partsOf } from '../../../shared/controller.ts';
import type { PartEvent, PartEventName, PartId } from '../../../shared/controller.ts';
import { playerColor } from '../../../shared/palette.ts';
import { decodeAxis } from '../../../shared/protocol.ts';
import type { PhoneToHost, PlayerId, PlayerPublic, RoomCode, RoomSnapshot } from '../../../shared/protocol.ts';
import { scoreDeltas } from '../../../shared/scoring.ts';
import type { GameResult } from '../../../shared/scoring.ts';
import type { RosterChange } from '../net/clients.ts';
import { CheckpointStore, resolveOptions } from './game.ts';
import { STEP_MS, STEP_SECONDS, createRandom } from './helpers.ts';
import { ControllerDeck, FixedLoop, GameClock, InputStore, cleanEvent } from './runtime.ts';
import type {
  FrameSource,
  GameContext,
  GameController,
  GameDefinition,
  GameInput,
  GameInstance,
  GameManifest,
  GameOptions,
  GameServices,
  GameTime,
  HostLink,
  HudKit,
  HudScore,
  InputHandler,
  Player,
  PlayerEvent,
  PlayerRef,
  PlayerTarget,
  SavedCheckpoint,
  SessionOutcome,
  Stage,
} from './types.ts';

export interface SessionOptions<C = unknown> {
  game: GameDefinition<C>;
  /** The net layer's HostClient, already in a room. */
  link: HostLink;
  stage: Stage;
  frames: FrameSource;
  services: GameServices;
  /** What the host chose on the how-to-play screen. Ignored when resuming. */
  options?: Readonly<GameOptions>;
  /** The saved checkpoint when coming back from a host refresh (`CheckpointStore.load`). */
  resume?: SavedCheckpoint | null;
  /** Defaults to local storage. */
  checkpoints?: CheckpointStore;
  /** Seed for `ctx.random`. Defaults to the clock. */
  seed?: number;
  /**
   * Throw on mistakes in game code (a malformed screen, a patch for a missing
   * part, a checkpoint that is not JSON). On by default; with it off they are
   * logged and skipped.
   */
  strict?: boolean;
  /** The game finished or had to stop. Called once, shortly after it happens. */
  onEnd(outcome: SessionOutcome): void;
}

/**
 *   ready      created; phones have their controllers; the clock has not started
 *   running    being played
 *   frozen     started, but paused by the host or waiting for the host's connection
 *   ended      the game finished or was aborted; `outcome` says which
 *   destroyed  torn down
 */
export type SessionState = 'ready' | 'running' | 'frozen' | 'ended' | 'destroyed';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Events that arrive while frozen are held, up to this many, and delivered on resume. */
const HELD_EVENT_LIMIT = 256;

function idOf(who: PlayerRef): PlayerId {
  return typeof who === 'string' ? who : who.id;
}

function isOne(who: Player | readonly PlayerRef[]): who is Player {
  return !Array.isArray(who);
}

export class GameSession<C = unknown> {
  readonly manifest: GameManifest;
  /** The option values the game is running with. */
  readonly options: Readonly<GameOptions>;
  /** True when this session picked up from a saved checkpoint. */
  readonly resumed: boolean;
  readonly ctx: GameContext<C>;
  /** Set once the session has ended. */
  outcome: SessionOutcome | null = null;

  private readonly o: SessionOptions<C>;
  private readonly code: RoomCode;
  private readonly strict: boolean;
  private readonly checkpoints: CheckpointStore;
  private readonly clock = new GameClock();
  private readonly input = new InputStore();
  private readonly deck: ControllerDeck;
  private readonly loop: FixedLoop;
  private readonly hud: HudKit;
  private lastScores: HudScore[] | null = null;
  private instance: GameInstance | null = null;

  /** Everyone who took part, in seat order, including players who have since left. */
  private readonly seats: PlayerId[];
  private readonly list: Mutable<Player>[] = [];
  private readonly byId = new Map<PlayerId, Mutable<Player>>();
  /** The phone session each player's controller was last sent to. */
  private readonly sentTo = new Map<PlayerId, number>();

  private readonly inputHandlers = new Map<PartId, Set<{ name: PartEventName | null; fn: InputHandler }>>();
  private readonly playerHandlers = new Map<PlayerEvent, Set<(player: Player) => void>>();
  private heldEvents: { playerId: PlayerId; partId: PartId; event: PartEvent }[] = [];
  private readonly unsubscribe: (() => void)[] = [];

  /** The game's last checkpoint data, saved again when the phones turn quiet or loud. */
  private lastState: unknown = null;
  private savedQuiet = false;
  private started = false;
  private pausedByHost = false;
  private linkUp: boolean;
  private over = false;
  private destroyed = false;
  private toldPaused = false;
  private lastAlpha = 0;

  constructor(options: SessionOptions<C>) {
    this.o = options;
    const { game, link, stage, services } = options;
    this.manifest = game.manifest;
    this.strict = options.strict ?? true;
    this.checkpoints = options.checkpoints ?? new CheckpointStore();

    const room = link.room.get();
    if (!room) throw new Error('A game session needs an open room');
    this.code = room.code;

    const saved = options.resume;
    const resume = saved && saved.code === room.code && saved.gameId === game.manifest.id ? saved : null;
    this.resumed = resume !== null;

    // Who takes part: everyone not spectating, or after a refresh the same people as before.
    // A utility has no fairness to protect, so everyone in the room is in it.
    this.seats = game.manifest.utility
      ? room.players.map((p) => p.id)
      : resume
        ? [...resume.players]
        : room.players.filter((p) => !p.spectating).map((p) => p.id);
    for (const p of room.players) {
      const index = this.seats.indexOf(p.id);
      if (index < 0) continue;
      const player: Mutable<Player> = { id: p.id, index, name: p.name, avatar: p.avatar, color: playerColor(p.avatar.color), connected: p.connected };
      this.list.push(player);
      this.byId.set(p.id, player);
      this.sentTo.set(p.id, p.session);
    }
    this.list.sort((a, b) => a.index - b.index);

    this.options = resume ? resolveOptions(game.manifest, this.seats.length, resume.options) : resolveOptions(game.manifest, this.seats.length, options.options);

    const now = link.serverNow();
    // Revisions start somewhere new on every page load, so an event from a
    // screen sent before a refresh can never match one sent after it.
    this.deck = new ControllerDeck(link, (Math.floor(now / 1000) % 10_000_000) * 100, this.strict);
    this.loop = new FixedLoop(
      options.frames,
      () => this.step(),
      (alpha) => this.frame(alpha),
    );
    this.linkUp = link.connection.get().status === 'open';

    const time = this.buildTime();
    // The strip is drawn from what the game last sent; remember it, so a phone
    // dropping or coming back shows asleep or awake without the game resending.
    const hud = services.hud({ stage, time, players: this.list, theme: () => services.theme() });
    this.hud = {
      ...hud,
      scores: (entries) => {
        this.lastScores = entries;
        hud.scores(entries);
      },
    };
    this.ctx = this.buildContext(time, options.seed ?? Math.floor(now) % 4294967296);

    this.unsubscribe.push(
      link.onRoster((change) => this.onRoster(change)),
      link.onPlayerMessage((from, payload) => this.onMessage(from, payload)),
      link.room.subscribe((snapshot) => this.onRoom(snapshot)),
      link.connection.subscribe((state) => this.onLink(state.status === 'open')),
      // Whatever phones sent while the host was away was lost: every screen again reopens an unanswered answer.
      link.onReconnected(() => this.deck.resendAll()),
      stage.onResize(() => this.renderNow()),
    );

    // From here a refresh can bring this game back, even before its first checkpoint.
    this.save(resume ? resume.state : null);

    try {
      this.instance = game.create(this.ctx, resume && resume.state !== null ? (resume.state as C) : undefined);
    } catch (error) {
      this.destroy({ keepCheckpoint: false });
      throw error;
    }
    if (resume) this.coverStale(resume.quiet === true);
  }

  /**
   * After a refresh the phones still show what the page before sent them: a
   * score from before, a question already answered. Anyone the game gave no
   * screen in `create` is cleared until the game sends one (at GO, usually),
   * or shown a blank quiet screen if the game was quiet when it saved, so the
   * countdown makes no sound on their phones (Mafia's night).
   */
  private coverStale(quiet: boolean): void {
    if (this.over) return;
    const bare = this.list.filter((p) => this.deck.revOf(p.id) === undefined).map((p) => p.id);
    if (bare.length === 0) return;
    this.deck.set(bare, quiet ? { template: 'message', status: { type: 'status', id: 'wait', icon: 'tv' }, quiet: true } : null);
    if (this.deck.quiet() !== this.savedQuiet) this.save(this.lastState);
  }

  get state(): SessionState {
    if (this.destroyed) return 'destroyed';
    if (this.over) return 'ended';
    if (!this.started) return 'ready';
    return this.loop.running ? 'running' : 'frozen';
  }

  /** Everyone taking part and still in the room, in seat order. */
  get players(): readonly Player[] {
    return this.list;
  }

  get paused(): boolean {
    return this.pausedByHost;
  }

  /** GO. The clock starts and input begins to count. */
  start(): void {
    if (this.started || this.over) return;
    this.started = true;
    this.input.endStep(); // presses made while practising are not presses in the game
    if (this.manifest.music) this.o.services.audio.music(this.manifest.music);
    this.sync();
    // An answer sent while practising did not count: every screen again reopens it on the phone.
    this.deck.resendAll();
    this.guard(() => this.instance?.start?.());
  }

  /** The host's pause. The clock, the loop and every phone's timer bar stop and start together. */
  setPaused(paused: boolean): void {
    if (this.pausedByHost === paused) return;
    this.pausedByHost = paused;
    this.sync();
  }

  /** Draws one frame now. Used after a resize while frozen; the loop draws by itself otherwise. */
  renderNow(): void {
    if (this.destroyed || !this.instance) return;
    this.draw(this.lastAlpha);
  }

  /**
   * Tears the game down: stops everything, calls the game's destroy, clears the
   * stage, takes the controllers off the phones, and forgets the checkpoint.
   *
   * `keepControllers` leaves the phones showing what they have: for the runner
   * when it replaces this session with another of the same game (the host
   * changed an option before GO), whose `create` sends the screens afresh.
   */
  destroy(options: { keepCheckpoint?: boolean; keepControllers?: boolean } = {}): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.over = true;
    this.loop.stop();
    this.clock.clear();
    this.heldEvents = [];
    for (const off of this.unsubscribe.splice(0)) off();
    this.inputHandlers.clear();
    this.playerHandlers.clear();
    try {
      this.instance?.destroy();
    } catch (error) {
      console.error(`Game "${this.manifest.id}" failed in destroy`, error);
    }
    try {
      this.hud.destroy?.();
    } catch (error) {
      console.error('HUD failed in destroy', error);
    }
    if (!options.keepControllers) {
      try {
        this.deck.clearAll();
      } catch {
        // nothing more to do for the phones
      }
    }
    this.o.stage.reset();
    if (!options.keepCheckpoint) this.checkpoints.clear();
  }

  // -------------------------------------------------------------------------
  // The context
  // -------------------------------------------------------------------------

  private buildTime(): GameTime {
    const { link } = this.o;
    return {
      now: () => this.clock.now(),
      after: (ms, fn) => this.clock.after(ms, fn),
      every: (ms, fn) => this.clock.every(ms, fn),
      timerBar: (id, durationMs, leftMs = durationMs) => ({ type: 'timer', id, endsAt: link.serverNow() + leftMs, durationMs }),
      beat: (everyMs, nextInMs = 0) => ({ at: link.serverNow() + nextInMs, everyMs }),
      serverNow: () => link.serverNow(),
    };
  }

  private buildContext(time: GameTime, seed: number): GameContext<C> {
    const { services, stage } = this.o;

    const controller: GameController = {
      set: (who, screen) => {
        const ids = this.targets(who);
        // Sticks and buttons that are not on the new screen stop counting.
        const kept = new Set(screen ? partsOf(screen).map((p) => `${p.type}:${p.id}`) : []);
        for (const id of ids) {
          const before = this.deck.screen(id);
          if (!before) continue;
          this.input.zero(id, new Set(partsOf(before).filter((p) => kept.has(`${p.type}:${p.id}`)).map((p) => p.id)));
        }
        this.deck.set(ids, screen);
        // The saved record says whether the phones are quiet, so a resume keeps them so.
        if (!this.over && this.deck.quiet() !== this.savedQuiet) this.save(this.lastState);
      },
      patch: (who, partId, props) => this.deck.patch(this.targets(who), partId, props),
      buzz: (who, pattern) => this.deck.buzz(this.targets(who), pattern),
      get: (who) => this.deck.screen(idOf(who)),
    };

    const on = ((partId: PartId, a: PartEventName | InputHandler, b?: InputHandler): (() => void) => {
      const entry = typeof a === 'string' ? { name: a, fn: b as InputHandler } : { name: null, fn: a };
      const handlers = this.inputHandlers.get(partId) ?? new Set();
      this.inputHandlers.set(partId, handlers);
      handlers.add(entry);
      return () => {
        handlers.delete(entry);
      };
    }) as GameInput['on'];

    const input: GameInput = {
      axis: (who, partId) => this.input.axis(idOf(who), partId),
      held: (who, partId) => this.input.held(idOf(who), partId),
      pressed: (who, partId) => this.input.pressed(idOf(who), partId),
      released: (who, partId) => this.input.released(idOf(who), partId),
      on,
    };

    return {
      players: this.list,
      player: (id) => this.byId.get(id),
      options: this.options,
      get theme() {
        return services.theme();
      },
      stage,
      controller,
      input,
      time,
      audio: services.audio,
      hud: this.hud,
      random: createRandom(seed),
      drawAvatar: (g, player, x, y, size, options) => services.drawAvatar(g, player.avatar, x, y, size, options),
      on: (event, handler) => {
        const handlers = this.playerHandlers.get(event) ?? new Set();
        this.playerHandlers.set(event, handlers);
        handlers.add(handler);
        return () => {
          handlers.delete(handler);
        };
      },
      checkpoint: (state) => {
        if (!this.over) this.save(state);
      },
      end: (result) => this.end(result),
    };
  }

  private targets(who: PlayerTarget): PlayerId[] {
    if (who === 'all') return this.list.map((p) => p.id);
    const refs = typeof who === 'string' ? [who] : isOne(who) ? [who] : who;
    const ids: PlayerId[] = [];
    for (const ref of refs) {
      const id = idOf(ref);
      // Someone who has left the room is skipped: there is no phone to send to.
      if (this.byId.has(id) && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  // -------------------------------------------------------------------------
  // Running and freezing
  // -------------------------------------------------------------------------

  private sync(): void {
    const run = this.started && !this.pausedByHost && this.linkUp && !this.over;
    if (run === this.loop.running) return;
    if (run) {
      this.deck.setFrozen(false);
      this.loop.start();
      if (this.toldPaused) {
        this.toldPaused = false;
        this.guard(() => this.instance?.paused?.(false));
      }
      this.flushHeld();
    } else {
      this.loop.stop();
      if (this.over) return;
      this.deck.setFrozen(true);
      this.toldPaused = true;
      this.guard(() => this.instance?.paused?.(true));
    }
  }

  private step(): void {
    this.guard(() => {
      this.clock.advance(STEP_MS);
      if (!this.over) this.instance?.update?.(STEP_SECONDS);
    });
    this.input.endStep();
  }

  private frame(alpha: number): void {
    this.lastAlpha = alpha;
    if (!this.over) this.draw(alpha);
  }

  private draw(alpha: number): void {
    const instance = this.instance;
    if (!instance || (!instance.render && !this.hud.frame)) return;
    this.guard(() => {
      const g = this.o.stage.begin();
      instance.render?.(g, alpha);
      this.hud.frame?.(g);
    });
  }

  /** Runs game code. If it throws, the game is stopped cleanly instead of hanging the room. */
  private guard(fn: () => void): void {
    try {
      fn();
    } catch (error) {
      console.error(`Game "${this.manifest.id}" threw`, error);
      this.finish({ type: 'aborted', reason: 'error', error });
    }
  }

  // -------------------------------------------------------------------------
  // The room
  // -------------------------------------------------------------------------

  private onLink(up: boolean): void {
    if (this.linkUp === up) return;
    this.linkUp = up;
    // Whatever phones send while the host is away is lost, including "I let go",
    // so nothing held before the drop can be trusted afterwards.
    if (!up) for (const player of this.list) this.input.zero(player.id);
    this.sync();
  }

  private onRoom(room: RoomSnapshot | null): void {
    if (!room) return;
    for (const p of room.players) {
      const player = this.byId.get(p.id);
      if (!player) continue;
      player.name = p.name;
      if (player.avatar !== p.avatar) {
        player.avatar = p.avatar;
        player.color = playerColor(p.avatar.color);
      }
    }
  }

  private onRoster(change: RosterChange): void {
    if (this.destroyed) return;
    switch (change.type) {
      case 'joined':
        // Late joiners watch a game and play from the next one. A utility takes them in at once.
        if (this.manifest.utility && !this.byId.has(change.player.id)) this.admit(change.player);
        return;
      case 'left': {
        const player = this.byId.get(change.playerId);
        if (!player) return;
        this.byId.delete(player.id);
        this.list.splice(this.list.indexOf(player), 1);
        this.sentTo.delete(player.id);
        this.input.zero(player.id);
        this.deck.forget(player.id);
        player.connected = false;
        this.emit('playerLeft', player);
        if (!this.over && !this.manifest.utility && this.list.length < this.manifest.minPlayers) {
          this.finish({ type: 'aborted', reason: 'too-few-players' });
        }
        return;
      }
      case 'connection': {
        const player = this.byId.get(change.player.id);
        if (!player || player.connected === change.player.connected) return;
        player.connected = change.player.connected;
        this.input.zero(player.id);
        if (player.connected) {
          this.attach(change.player, true);
          this.emit('playerReconnected', player);
        } else {
          this.emit('playerDisconnected', player);
        }
        if (this.lastScores) this.hud.scores(this.lastScores);
        return;
      }
      case 'attached':
        if (this.byId.has(change.player.id)) this.attach(change.player, false);
        return;
    }
  }

  /** Someone who arrived while a utility runs joins it, in the next seat. */
  private admit(p: PlayerPublic): void {
    if (this.seats.includes(p.id)) return;
    this.seats.push(p.id);
    const player: Mutable<Player> = {
      id: p.id,
      index: this.seats.length - 1,
      name: p.name,
      avatar: p.avatar,
      color: playerColor(p.avatar.color),
      connected: p.connected,
    };
    this.list.push(player);
    this.byId.set(p.id, player);
    this.sentTo.set(p.id, p.session);
    this.emit('playerJoined', player);
  }

  /** A phone is on this player's slot: make sure it has the current controller. */
  private attach(p: PlayerPublic, always: boolean): void {
    if (!always && this.sentTo.get(p.id) === p.session) return;
    this.sentTo.set(p.id, p.session);
    this.input.zero(p.id);
    // Also after the game has ended: the phone should still show its last screen.
    this.deck.resend(p.id);
  }

  private emit(event: PlayerEvent, player: Player): void {
    if (this.over) return;
    for (const handler of [...(this.playerHandlers.get(event) ?? [])]) this.guard(() => handler(player));
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  private onMessage(from: PlayerId, payload: PhoneToHost): void {
    if (this.over) return;
    const player = this.byId.get(from);
    const screen = this.deck.screen(from);
    const raw: unknown = payload;
    if (!player || !screen || !Array.isArray(raw)) return;
    const [kind, partId] = raw as unknown[];
    if (typeof partId !== 'string') return;
    const part = findPart(screen, partId);
    if (!part) return;

    if (kind === 'a') {
      const [, , x, y] = raw as unknown[];
      if (part.type !== 'joystick' && part.type !== 'tilt') return;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return;
      let ax = decodeAxis(x);
      let ay = decodeAxis(y);
      const length = Math.hypot(ax, ay);
      if (length > 1) {
        ax /= length;
        ay /= length;
      }
      this.input.setAxis(from, partId, ax, ay);
      return;
    }

    if (kind === 'e') {
      const [, , rawEvent, rev] = raw as unknown[];
      if (!this.deck.accepts(from, rev)) return; // from a screen that has been replaced
      const event = cleanEvent(part, rawEvent);
      if (!event) return;
      // A phone saying a press is still held: held again, but no new press for the game.
      if (event.n === 'down' && event.again) {
        this.input.hold(from, partId);
        return;
      }
      if (event.n === 'down') this.input.press(from, partId);
      else if (event.n === 'up') this.input.release(from, partId);
      if (!this.started) return; // practising before GO: the phone reacts, the game does not
      if (this.loop.running) {
        this.dispatch(player, partId, event);
      } else if (event.n !== 'down' && event.n !== 'up') {
        // A choice, a text or a drawing sent while frozen is kept for the resume.
        // Momentary presses are not: `held` already has the truth.
        if (this.heldEvents.length < HELD_EVENT_LIMIT) this.heldEvents.push({ playerId: from, partId, event });
      }
    }
  }

  private dispatch(player: Player, partId: PartId, event: PartEvent): void {
    for (const entry of [...(this.inputHandlers.get(partId) ?? [])]) {
      if (this.over) return;
      if (entry.name === null || entry.name === event.n) this.guard(() => entry.fn(player, event));
    }
  }

  private flushHeld(): void {
    const held = this.heldEvents;
    this.heldEvents = [];
    for (const { playerId, partId, event } of held) {
      const player = this.byId.get(playerId);
      if (player) this.dispatch(player, partId, event);
    }
  }

  // -------------------------------------------------------------------------
  // Checkpoints and endings
  // -------------------------------------------------------------------------

  private save(state: unknown): void {
    this.lastState = state ?? null;
    this.savedQuiet = this.deck.quiet();
    const record: SavedCheckpoint = {
      v: 1,
      code: this.code,
      gameId: this.manifest.id,
      options: { ...this.options },
      players: this.seats,
      state: state ?? null,
      savedAt: this.o.link.serverNow(),
      ...(this.savedQuiet ? { quiet: true } : {}),
    };
    try {
      this.checkpoints.save(record);
    } catch (error) {
      const message = `Game "${this.manifest.id}": a checkpoint must be plain JSON data`;
      if (this.strict) throw new Error(message, { cause: error });
      console.warn(message, error);
    }
  }

  private end(result: GameResult): void {
    if (this.over) return;
    // Only people who took part and are still in the room can place.
    const here = new Set(this.o.link.room.get()?.players.map((p) => p.id) ?? []);
    const counts = (id: PlayerId): boolean => this.seats.includes(id) && here.has(id);
    const placed = new Set<PlayerId>();
    const placements: PlayerId[][] = [];
    for (const group of result.placements) {
      const kept = group.filter((id) => counts(id) && !placed.has(id));
      for (const id of kept) placed.add(id);
      if (kept.length > 0) placements.push(kept);
    }
    const awards = result.awards?.filter((award) => counts(award.playerId));
    const clean: GameResult = awards ? { placements, awards } : { placements };
    this.finish({ type: 'finished', result: clean, deltas: this.manifest.utility ? [] : scoreDeltas(placements) });
  }

  private finish(outcome: SessionOutcome): void {
    if (this.over) return;
    this.over = true;
    this.outcome = outcome;
    this.loop.stop();
    this.clock.clear();
    this.heldEvents = [];
    this.checkpoints.clear();
    // Told on a fresh turn: the game is usually still inside update() here, and
    // the runner is free to destroy the session as soon as it hears.
    void Promise.resolve().then(() => {
      if (!this.destroyed) this.o.onEnd(outcome);
    });
  }
}

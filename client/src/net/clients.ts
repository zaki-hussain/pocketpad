// The two clients on top of the socket: one for the big screen, one for a phone
// (PLAN 2.4 – 2.6, 3.5). They own the room conversation: who says hello and how,
// the saved session that brings a device back as itself, the room snapshot, the
// connection state the UI shows, and the input sender.

import type { AvatarSpec } from '../../../shared/avatar.ts';
import type { PartEvent, PartId } from '../../../shared/controller.ts';
import { INPUT_INTERVAL_MS, INPUT_RATE_HZ, MAX_HOST_MESSAGE_BYTES, MAX_PHONE_MESSAGE_BYTES } from '../../../shared/limits.ts';
import type { ColorId } from '../../../shared/palette.ts';
import { PROTOCOL_VERSION, STORAGE_KEYS, cleanName, encodeAxis, isRoomCode, isValidName } from '../../../shared/protocol.ts';
import type {
  CloseReason,
  ErrorCode,
  ErrorMessage,
  GameRef,
  HostToPhone,
  HostToServer,
  MessageOf,
  PhoneToHost,
  PhoneToServer,
  PlayerId,
  PlayerPublic,
  RelayTarget,
  RoomCode,
  RoomPhase,
  RoomSnapshot,
  SavedHostSession,
  SavedPlayerSession,
  ServerToHost,
  ServerToPhone,
} from '../../../shared/protocol.ts';
import type { ScoreDelta } from '../../../shared/scoring.ts';
import type { ThemeId } from '../../../shared/theme.ts';
import { ReconnectingSocket, browserEnv } from './socket.ts';
import type { NetEnv, SocketPhase } from './socket.ts';

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

/** A value that can be read at any time and watched for changes. */
export class Store<T> {
  private value: T;
  private readonly same: (a: T, b: T) => boolean;
  private readonly listeners = new Set<(value: T) => void>();

  constructor(initial: T, same: (a: T, b: T) => boolean = Object.is) {
    this.value = initial;
    this.same = same;
  }

  get(): T {
    return this.value;
  }

  /** Calls `listener` on every change (not with the current value). Returns unsubscribe. */
  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** For the owning client only. */
  set(value: T): void {
    if (this.same(this.value, value)) return;
    this.value = value;
    for (const listener of [...this.listeners]) listener(value);
  }
}

class Signal<Args extends unknown[]> {
  private readonly listeners = new Set<(...args: Args) => void>();

  on(listener: (...args: Args) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(...args: Args): void {
    for (const listener of [...this.listeners]) listener(...args);
  }
}

// ---------------------------------------------------------------------------
// Saved sessions
// ---------------------------------------------------------------------------

/** The part of Web Storage this layer uses. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** What `storageSlot` reads from the page. */
interface SlotPage {
  location?: { search?: string };
  name?: string;
}

/** A frame can carry its slot in `window.name`, which survives the router rewriting the address. */
export const SLOT_NAME_PREFIX = 'pocketpad-slot:';

/**
 * The page's storage slot, or null (every normal page). A page opened with
 * `?slot=3`, or in a frame named `pocketpad-slot:3`, keeps its saved sessions
 * apart from other pages on the same origin. The dev wall (client/wall.html)
 * uses it so each simulated phone frame is its own player across reloads.
 */
export function storageSlot(page: SlotPage = globalThis as SlotPage): string | null {
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(page.location?.search ?? '').get('slot');
    if (raw === null && typeof page.name === 'string' && page.name.startsWith(SLOT_NAME_PREFIX)) {
      raw = page.name.slice(SLOT_NAME_PREFIX.length);
    }
  } catch {
    return null;
  }
  return raw !== null && /^[A-Za-z0-9_-]{1,24}$/.test(raw) ? raw : null;
}

/** The same storage with every key kept under `slot`. */
export function slotStorage(storage: StorageLike, slot: string): StorageLike {
  const keyOf = (key: string): string => `${key}@${slot}`;
  return {
    getItem: (key) => storage.getItem(keyOf(key)),
    setItem: (key, value) => storage.setItem(keyOf(key), value),
    removeItem: (key) => storage.removeItem(keyOf(key)),
  };
}

/**
 * This page's local storage, kept under its slot when it has one. Everything
 * the app saves on a device (sessions, mute, host settings, the game
 * checkpoint) goes through here, so simulated devices on the dev wall never
 * share it. Null where the browser blocks storage.
 */
export function pageStorage(): StorageLike | null {
  try {
    const storage = (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
    const slot = storage ? storageSlot() : null;
    return storage && slot !== null ? slotStorage(storage, slot) : storage;
  } catch {
    return null; // blocked by the browser's privacy settings
  }
}

/**
 * One JSON value in local storage. Where storage is missing, blocked or full it
 * falls back to memory: the device still survives a dropped connection, but not
 * a page refresh.
 */
export class SavedSession<T> {
  private readonly key: string;
  private readonly isValid: (value: unknown) => value is T;
  private readonly storage: StorageLike | null;
  private memory: T | null = null;
  private memoryOnly: boolean;

  constructor(key: string, isValid: (value: unknown) => value is T, storage: StorageLike | null | undefined = pageStorage()) {
    this.key = key;
    this.isValid = isValid;
    this.storage = storage ?? null;
    this.memoryOnly = this.storage === null;
  }

  get(): T | null {
    if (this.memoryOnly || !this.storage) return this.memory;
    try {
      const raw = this.storage.getItem(this.key);
      if (raw === null) return null;
      const value: unknown = JSON.parse(raw);
      return this.isValid(value) ? value : null;
    } catch {
      return this.memory;
    }
  }

  set(value: T): void {
    this.memory = value;
    if (!this.storage) return;
    try {
      this.storage.setItem(this.key, JSON.stringify(value));
      this.memoryOnly = false;
    } catch {
      this.memoryOnly = true;
    }
  }

  clear(): void {
    this.memory = null;
    try {
      this.storage?.removeItem(this.key);
    } catch {
      // nothing to remove
    }
  }
}

export function isSavedPlayerSession(value: unknown): value is SavedPlayerSession {
  const v = value as Partial<SavedPlayerSession> | null;
  return typeof v === 'object' && v !== null && isRoomCode(v.code) && typeof v.playerId === 'string' && typeof v.token === 'string';
}

export function isSavedHostSession(value: unknown): value is SavedHostSession {
  const v = value as Partial<SavedHostSession> | null;
  return typeof v === 'object' && v !== null && isRoomCode(v.code) && typeof v.hostToken === 'string';
}

// ---------------------------------------------------------------------------
// Continuous input
// ---------------------------------------------------------------------------

/** Never more than INPUT_RATE_HZ sends a second, whatever the rounding. */
export const AXIS_INTERVAL_MS = Math.max(INPUT_INTERVAL_MS, Math.ceil(1000 / INPUT_RATE_HZ));

interface AxisState {
  x: number;
  y: number;
  sentX: number;
  sentY: number;
  sentAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * Sends joystick and tilt values to the host as state (PLAN 2.6): at most
 * INPUT_RATE_HZ times a second per part, only when the value has changed, and
 * the last value set is always the last value sent, so a release always lands
 * as 0, 0.
 */
export class AxisSender {
  private readonly send: (payload: PhoneToHost) => boolean;
  private readonly now: () => number;
  private readonly parts = new Map<PartId, AxisState>();

  constructor(send: (payload: PhoneToHost) => boolean, now: () => number = () => Date.now()) {
    this.send = send;
    this.now = now;
  }

  /** The part's current value, each axis from -1 to 1. */
  set(partId: PartId, x: number, y: number): void {
    let state = this.parts.get(partId);
    if (!state) {
      state = { x: 0, y: 0, sentX: 0, sentY: 0, sentAt: -Infinity, timer: null };
      this.parts.set(partId, state);
    }
    state.x = encodeAxis(x);
    state.y = encodeAxis(y);
    this.flush(partId, state);
  }

  /** The thumb lifted. */
  release(partId: PartId): void {
    if (this.parts.has(partId)) this.set(partId, 0, 0);
  }

  /**
   * Everything back to centre: the screen changed, or the page was hidden.
   * `immediately` skips the rate limit, for a page about to be frozen, whose
   * timers may not run again until it wakes.
   */
  releaseAll(immediately = false): void {
    for (const [partId, state] of this.parts) {
      state.x = 0;
      state.y = 0;
      if (immediately) state.sentAt = -Infinity;
      if (immediately && state.timer !== null) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      this.flush(partId, state);
    }
  }

  /**
   * The connection came back. Whatever the host last heard may be stale, so the
   * current value of every part that is, or was, off-centre is sent again.
   */
  resync(): void {
    for (const [partId, state] of this.parts) {
      if (state.x === 0 && state.y === 0 && state.sentX === 0 && state.sentY === 0) continue;
      if (state.timer !== null) clearTimeout(state.timer);
      state.timer = null;
      this.emit(partId, state);
    }
  }

  /** Forgets every part without sending anything. */
  clear(): void {
    for (const state of this.parts.values()) if (state.timer !== null) clearTimeout(state.timer);
    this.parts.clear();
  }

  private flush(partId: PartId, state: AxisState): void {
    if (state.x === state.sentX && state.y === state.sentY) {
      if (state.timer !== null) clearTimeout(state.timer);
      state.timer = null;
      return;
    }
    if (state.timer !== null) return; // a send is already due and will carry the newest value
    const wait = state.sentAt + AXIS_INTERVAL_MS - this.now();
    if (wait <= 0) {
      this.emit(partId, state);
      return;
    }
    state.timer = setTimeout(() => {
      state.timer = null;
      this.flush(partId, state);
    }, wait);
  }

  private emit(partId: PartId, state: AxisState): void {
    state.sentAt = this.now();
    if (this.send(['a', partId, state.x, state.y])) {
      state.sentX = state.x;
      state.sentY = state.y;
    }
    // A failed send means the link is down; resync() repeats it when it is back.
  }
}

// ---------------------------------------------------------------------------
// Connection state
// ---------------------------------------------------------------------------

/**
 *   idle          not in a room and not trying to be
 *   connecting    first attempt to get in; no welcome yet
 *   open          in the room
 *   reconnecting  was in the room, lost the link, getting back (retries by itself)
 *   replaced      a newer tab took over this slot; this one has stopped
 *   kicked        removed by the host; the saved session is gone
 *   closed        the room no longer exists; `reason` says why
 *   stale         the page is older than the server; it must be reloaded
 */
export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'kicked' | 'closed' | 'stale';

export interface ConnectionState {
  status: ConnectionStatus;
  /** With `closed`. `gone` means the server no longer knows the room. */
  reason?: CloseReason | 'gone';
  /** With `connecting` and `reconnecting`: failed attempts in a row so far. */
  attempt?: number;
}

function sameConnection(a: ConnectionState, b: ConnectionState): boolean {
  return a.status === b.status && a.reason === b.reason && a.attempt === b.attempt;
}

export interface ClientOptions {
  /** WebSocket address of the server; see `toWsUrl`. */
  url: string;
  /** Stand-ins for the browser, for tests. */
  env?: Partial<NetEnv>;
  /** Defaults to localStorage. Null keeps sessions in memory only. */
  storage?: StorageLike | null;
}

/** Commands not yet acknowledged by the server are kept, up to this many; the oldest are dropped past it. */
const OUTBOX_LIMIT = 64;

type CommonMessage = Extract<ServerToHost, { t: 'room' | 'closed' | 'replaced' | 'error' | 'ack' }>;

/** A random string naming one join attempt, so the server can recognise it being sent again. */
function newNonce(): string {
  const bytes = new Uint8Array(12);
  const source = (globalThis as { crypto?: { getRandomValues?(array: Uint8Array): unknown } }).crypto;
  if (source?.getRandomValues) source.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

abstract class RoomClient<Out extends { t: string }, In extends { t: string }> {
  /** The latest room snapshot; null before the first welcome. */
  readonly room = new Store<RoomSnapshot | null>(null);
  readonly connection = new Store<ConnectionState>({ status: 'idle' }, sameConnection);

  protected readonly env: NetEnv;
  protected readonly socket: ReconnectingSocket<Out, In>;
  /** The first message of the next connection. Null when not in, or entering, a room. */
  protected hello: Out | null = null;
  /** This connection has been welcomed. */
  protected welcomed = false;
  /** This client has been in the room at least once since it last began. */
  protected everWelcomed = false;
  /** Commands the server has not acknowledged, oldest first. Each carries its number `n`. */
  private readonly outbox: (Out & { n: number })[] = [];
  /** The number of the last command issued in this room. */
  private seq = 0;
  private readonly errorSignal = new Signal<[ErrorMessage]>();
  private readonly reconnectSignal = new Signal<[]>();

  constructor(options: ClientOptions, maxBytes: number) {
    this.env = { ...browserEnv(), ...options.env };
    this.socket = new ReconnectingSocket<Out, In>({
      url: options.url,
      env: this.env,
      maxBytes,
      hello: () => this.hello,
      onMessage: (message) => this.receive(message),
      onPhase: (phase) => this.socketPhase(phase),
    });
  }

  /** The server's clock, ms. Timers and countdowns are expressed in it. */
  serverNow(): number {
    return this.socket.serverNow();
  }

  /** An error from the server while in the room (not a failed join or resume). */
  onError(listener: (error: ErrorMessage) => void): () => void {
    return this.errorSignal.on(listener);
  }

  /**
   * The link dropped and is back. Messages relayed while it was down were lost
   * in both directions, so anything that must be current should be sent again.
   */
  onReconnected(listener: () => void): () => void {
    return this.reconnectSignal.on(listener);
  }

  /** Stops everything without leaving the room or forgetting the saved session. */
  dispose(): void {
    this.finish({ status: 'idle' });
  }

  protected abstract receive(message: In): void;
  protected abstract clearSaved(): void;
  /** An error answered the hello. */
  protected abstract helloFailed(error: ErrorMessage): void;
  /** Called with every snapshot, after `room` is updated. */
  protected roomChanged(_room: RoomSnapshot): void {}
  /** An error arrived while in the room. */
  protected sessionError(_error: ErrorMessage): void {}
  /** The client is stopping in `state`. */
  protected onFinish(_state: ConnectionState): void {}

  /** Starts over on a fresh connection whose first message is `hello`. */
  protected begin(hello: Out): void {
    this.hello = hello;
    this.welcomed = false;
    this.everWelcomed = false;
    this.outbox.length = 0;
    this.seq = 0;
    this.room.set(null);
    this.socket.restart();
  }

  /**
   * The welcome arrived. `applied` is the number of the last command the server
   * has applied for this device's seat in the room.
   */
  protected established(room: RoomSnapshot, applied = 0): void {
    const again = this.everWelcomed;
    this.welcomed = true;
    this.everWelcomed = true;
    this.socket.seedClock(room.now);
    this.socket.ready();
    this.room.set(room);
    this.roomChanged(room);
    this.connection.set({ status: 'open' });
    // Carry on numbering from where the server is (a reloaded page starts from
    // nothing), and send again whatever it has not applied: commands issued
    // while the link was down, and ones sent into a link that was already dead.
    this.acknowledged(applied);
    this.seq = Math.max(this.seq, applied);
    for (const waiting of [...this.outbox]) this.socket.send(waiting);
    if (again) this.reconnectSignal.emit();
  }

  /**
   * Sends a command. It is numbered and kept until the server acknowledges it,
   * and sent again after a reconnect if it has not, so it survives a link that
   * was down, or dying, when it was issued; the server applies each number
   * once. Returns whether it went out now.
   */
  protected command(message: Out): boolean {
    if (!this.everWelcomed || this.hello === null) return false; // not in a room
    this.seq += 1;
    const numbered = { ...message, n: this.seq };
    this.outbox.push(numbered);
    if (this.outbox.length > OUTBOX_LIMIT) this.outbox.shift();
    return this.welcomed && this.socket.send(numbered);
  }

  /** The server has applied every command up to number `n`. */
  private acknowledged(n: number): void {
    while (this.outbox.length > 0 && this.outbox[0]!.n <= n) this.outbox.shift();
  }

  /** Sends only if the link is up; relayed traffic is never queued. */
  protected sendNow(message: Out): boolean {
    return this.welcomed && this.socket.send(message);
  }

  /** Stops the socket and settles on `state`. */
  protected finish(state: ConnectionState): void {
    this.hello = null;
    this.welcomed = false;
    this.outbox.length = 0;
    this.socket.stop();
    this.onFinish(state);
    this.connection.set(state);
  }

  protected common(message: CommonMessage): void {
    switch (message.t) {
      case 'room':
        if (!this.welcomed) return;
        this.room.set(message.room);
        this.roomChanged(message.room);
        break;
      case 'closed':
        this.clearSaved();
        this.finish({ status: 'closed', reason: message.reason });
        break;
      case 'replaced':
        this.finish({ status: 'replaced' });
        break;
      case 'ack':
        if (typeof message.n === 'number') this.acknowledged(message.n);
        break;
      case 'error':
        if (!this.welcomed) {
          if (message.code === 'bad-version') this.finish({ status: 'stale' });
          else this.helloFailed(message);
        } else {
          this.sessionError(message);
          this.errorSignal.emit(message);
        }
        break;
    }
  }

  private socketPhase(phase: SocketPhase): void {
    if (phase !== 'connecting' && phase !== 'handshaking' && phase !== 'waiting') return;
    this.welcomed = false;
    this.connection.set({ status: this.everWelcomed ? 'reconnecting' : 'connecting', attempt: this.socket.attempt });
  }
}

/** Why a promise from a client did not resolve with a room. */
export class NetError extends Error {
  readonly code: ConnectionStatus | ErrorCode;

  constructor(code: ConnectionStatus | ErrorCode) {
    super(`Pocketpad connection: ${code}`);
    this.name = 'NetError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

export interface HostOpened {
  code: RoomCode;
  /** The room already existed: this is a host coming back after a refresh. */
  resumed: boolean;
  /** A saved room was tried and is gone, so this is a new one. Any saved checkpoint is void. */
  resumeFailed: boolean;
  room: RoomSnapshot;
}

/**
 *   joined      first time this page has seen the player
 *   left        no longer in the room: kicked, or left for good
 *   connection  `connected` flipped
 *   attached    a phone attached to the slot (`session` changed): send its controller screen again
 */
export type RosterChange =
  | { type: 'joined'; player: PlayerPublic }
  | { type: 'left'; playerId: PlayerId }
  | { type: 'connection'; player: PlayerPublic }
  | { type: 'attached'; player: PlayerPublic };

export class HostClient extends RoomClient<HostToServer, ServerToHost> {
  /** The room's code once open. */
  code: RoomCode | null = null;

  private readonly saved: SavedSession<SavedHostSession>;
  private openPromise: Promise<HostOpened> | null = null;
  private pendingOpen: { resolve: (opened: HostOpened) => void; reject: (error: NetError) => void } | null = null;
  private theme: ThemeId | undefined;
  private resumeFailed = false;
  private ending = false;
  private readonly known = new Map<PlayerId, { session: number; connected: boolean }>();
  private readonly rosterSignal = new Signal<[RosterChange]>();
  private readonly messageSignal = new Signal<[PlayerId, PhoneToHost]>();

  constructor(options: ClientOptions) {
    super(options, MAX_HOST_MESSAGE_BYTES);
    this.saved = new SavedSession(STORAGE_KEYS.hostSession, isSavedHostSession, options.storage);
  }

  /** The room this browser was hosting, if it has one saved. */
  savedSession(): SavedHostSession | null {
    return this.saved.get();
  }

  /**
   * Gets a room: resumes the saved one, or creates one if there is none, it is
   * gone, or `fresh` is set. Resolves on the welcome and keeps trying through
   * network trouble. Rejects with a NetError only if the page is stale or the
   * client is stopped first.
   */
  open(options: { theme?: ThemeId; fresh?: boolean } = {}): Promise<HostOpened> {
    if (this.openPromise) return this.openPromise;
    if (options.fresh) this.saved.clear();
    const saved = this.saved.get();
    this.theme = options.theme;
    this.resumeFailed = false;
    this.ending = false;
    this.code = null;
    this.known.clear();
    this.openPromise = new Promise<HostOpened>((resolve, reject) => {
      this.pendingOpen = { resolve, reject };
    });
    this.begin(saved ? { t: 'host:resume', v: PROTOCOL_VERSION, code: saved.code, hostToken: saved.hostToken } : this.createHello());
    return this.openPromise;
  }

  kick(playerId: PlayerId): void {
    this.command({ t: 'host:kick', playerId });
  }

  setLocked(locked: boolean): void {
    this.command({ t: 'host:lock', locked });
  }

  /** `game` is null for the lobby; `goAt` (server time) is set only for `countdown`. */
  setPhase(phase: RoomPhase, game: GameRef | null = null, goAt: number | null = null): void {
    this.command({ t: 'host:phase', phase, game, goAt });
  }

  setPaused(paused: boolean): void {
    this.command({ t: 'host:pause', paused });
  }

  setTheme(theme: ThemeId): void {
    this.command({ t: 'host:theme', theme });
  }

  addScores(deltas: ScoreDelta[]): void {
    if (deltas.length > 0) this.command({ t: 'host:scores', deltas });
  }

  /** Ends the session for everyone and forgets the room. */
  end(): void {
    if (this.sendNow({ t: 'host:end' })) {
      this.saved.clear();
      this.finish({ status: 'closed', reason: 'host-ended' });
      return;
    }
    if (this.connection.get().status === 'reconnecting') {
      // Deliver it when the link is back; the server's `closed` finishes the job.
      this.ending = true;
      this.command({ t: 'host:end' });
      return;
    }
    this.saved.clear();
    this.finish({ status: 'closed', reason: 'host-ended' });
  }

  /**
   * Relays to one player, several, or all ('*'). Returns false, and sends
   * nothing, while the link is down: relays are never queued.
   */
  send(to: RelayTarget, payload: HostToPhone): boolean {
    return this.sendNow({ t: 'relay', to, d: payload });
  }

  /** Input and events relayed from a phone. */
  onPlayerMessage(listener: (from: PlayerId, payload: PhoneToHost) => void): () => void {
    return this.messageSignal.on(listener);
  }

  /** Every change to who is in the room and how they are connected. */
  onRoster(listener: (change: RosterChange) => void): () => void {
    return this.rosterSignal.on(listener);
  }

  /**
   * A phone attached to a player's slot: the `session` counter changed, or the
   * player is new to this page. The caller re-sends that player's controller
   * screen. Fires for every player on the first snapshot after a page load.
   */
  onPlayerSession(listener: (player: PlayerPublic) => void): () => void {
    return this.rosterSignal.on((change) => {
      if (change.type === 'attached') listener(change.player);
    });
  }

  protected receive(message: ServerToHost): void {
    switch (message.t) {
      case 'host:welcome': {
        this.saved.set({ code: message.code, hostToken: message.hostToken });
        this.code = message.code;
        this.hello = { t: 'host:resume', v: PROTOCOL_VERSION, code: message.code, hostToken: message.hostToken };
        this.established(message.room, message.seq);
        this.pendingOpen?.resolve({ code: message.code, resumed: message.resumed, resumeFailed: this.resumeFailed, room: message.room });
        this.pendingOpen = null;
        break;
      }
      case 'relay':
        if (this.welcomed) this.messageSignal.emit(message.from, message.d);
        break;
      case 'pong':
        break;
      default:
        this.common(message);
    }
  }

  protected clearSaved(): void {
    this.saved.clear();
  }

  protected helloFailed(error: ErrorMessage): void {
    const resuming = this.hello?.t === 'host:resume';
    if (resuming && (error.code === 'bad-token' || error.code === 'room-not-found')) {
      this.saved.clear();
      if (this.everWelcomed) {
        this.finish({ status: 'closed', reason: this.ending ? 'host-ended' : 'gone' });
        return;
      }
      // The saved room has gone (timed out, or the server restarted): start a new one.
      this.resumeFailed = true;
      this.hello = this.createHello();
      this.socket.restart();
      return;
    }
    this.socket.retry();
  }

  protected override roomChanged(room: RoomSnapshot): void {
    const changes: RosterChange[] = [];
    const present = new Set<PlayerId>();
    for (const player of room.players) {
      present.add(player.id);
      const before = this.known.get(player.id);
      this.known.set(player.id, { session: player.session, connected: player.connected });
      if (!before) {
        changes.push({ type: 'joined', player }, { type: 'attached', player });
        continue;
      }
      if (before.connected !== player.connected) changes.push({ type: 'connection', player });
      if (before.session !== player.session) changes.push({ type: 'attached', player });
    }
    for (const playerId of [...this.known.keys()]) {
      if (present.has(playerId)) continue;
      this.known.delete(playerId);
      changes.push({ type: 'left', playerId });
    }
    for (const change of changes) this.rosterSignal.emit(change);
  }

  protected override onFinish(state: ConnectionState): void {
    this.pendingOpen?.reject(new NetError(state.status));
    this.pendingOpen = null;
    this.openPromise = null;
    this.ending = false;
  }

  private createHello(): HostToServer {
    return this.theme ? { t: 'host:create', v: PROTOCOL_VERSION, theme: this.theme } : { t: 'host:create', v: PROTOCOL_VERSION };
  }
}

// ---------------------------------------------------------------------------
// Phone
// ---------------------------------------------------------------------------

export type JoinResult =
  | { ok: true; playerId: PlayerId; rejoined: boolean; room: RoomSnapshot }
  /** A disconnected player has this name: ask "Rejoin as <name>?", then `acceptReclaim()` or join under another name. */
  | { ok: false; reason: 'reclaim'; name: string }
  /** The server said no. `code` says why. */
  | { ok: false; reason: 'error'; code: ErrorCode }
  /** `rejoinSaved()` with nothing saved. */
  | { ok: false; reason: 'no-session' }
  /** Overtaken by another attempt, or the client was stopped. */
  | { ok: false; reason: 'cancelled' };

/** How long a colour claim waits for the room to show it before giving up. */
export const CLAIM_TIMEOUT_MS = 4_000;

export class PhoneClient extends RoomClient<PhoneToServer, ServerToPhone> {
  /** This phone's player, once welcomed. */
  playerId: PlayerId | null = null;
  /** Joystick and tilt values go through here. */
  readonly inputs: AxisSender;

  private readonly saved: SavedSession<SavedPlayerSession>;
  private pendingJoin: ((result: JoinResult) => void) | null = null;
  private lastJoin: { code: RoomCode; name: string; avatar?: Partial<AvatarSpec> } | null = null;
  private offer: { code: RoomCode; name: string; avatar?: Partial<AvatarSpec> } | null = null;
  private claim: { color: ColorId; settle: (won: boolean) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  private readonly messageSignal = new Signal<[HostToPhone]>();
  private readonly stopHide: () => void;

  constructor(options: ClientOptions) {
    super(options, MAX_PHONE_MESSAGE_BYTES);
    this.saved = new SavedSession(STORAGE_KEYS.playerSession, isSavedPlayerSession, options.storage);
    this.inputs = new AxisSender((payload) => this.sendToHost(payload), () => this.env.now());
    this.onReconnected(() => this.inputs.resync());
    // A hidden page stops reporting touches, so nothing may be left held.
    this.stopHide = this.env.onHide(() => this.inputs.releaseAll(true));
  }

  /** The room this phone was in, if it has one saved. */
  savedSession(): SavedPlayerSession | null {
    return this.saved.get();
  }

  forgetSaved(): void {
    this.saved.clear();
  }

  /** This phone's player in the latest snapshot. */
  me(): PlayerPublic | null {
    return this.room.get()?.players.find((player) => player.id === this.playerId) ?? null;
  }

  /** Joins as a new player. Keeps trying through network trouble until answered. */
  join(code: RoomCode, name: string, avatar?: Partial<AvatarSpec>): Promise<JoinResult> {
    const clean = cleanName(name);
    if (!isRoomCode(code)) return Promise.resolve({ ok: false, reason: 'error', code: 'room-not-found' });
    if (!isValidName(clean)) return Promise.resolve({ ok: false, reason: 'error', code: 'name-invalid' });
    this.lastJoin = avatar ? { code, name: clean, avatar } : { code, name: clean };
    // The nonce stays the same for every retry of this join, so a retry after a
    // lost welcome is recognised by the server as the same phone.
    const hello: MessageOf<PhoneToServer, 'player:join'> = { t: 'player:join', v: PROTOCOL_VERSION, code, name: clean, nonce: newNonce() };
    if (avatar) hello.avatar = avatar;
    return this.enter(hello);
  }

  /** Says yes to the last `reclaim` offer: takes over the disconnected player's slot. */
  acceptReclaim(): Promise<JoinResult> {
    const offer = this.offer;
    if (!offer) return Promise.resolve({ ok: false, reason: 'cancelled' });
    const hello: MessageOf<PhoneToServer, 'player:join'> = { t: 'player:join', v: PROTOCOL_VERSION, code: offer.code, name: offer.name, reclaim: true, nonce: newNonce() };
    if (offer.avatar) hello.avatar = offer.avatar;
    return this.enter(hello);
  }

  /**
   * Comes back as the saved player. Call on page load. If the server no longer
   * accepts the session it is forgotten and the result carries the error.
   */
  rejoinSaved(): Promise<JoinResult> {
    const saved = this.saved.get();
    if (!saved) return Promise.resolve({ ok: false, reason: 'no-session' });
    return this.enter({ t: 'player:rejoin', v: PROTOCOL_VERSION, code: saved.code, playerId: saved.playerId, token: saved.token });
  }

  /** Changes name and/or look. A colour is better claimed with `claimColor`. */
  update(change: { name?: string; avatar?: Partial<AvatarSpec> }): void {
    const message: MessageOf<PhoneToServer, 'player:update'> = { t: 'player:update' };
    if (change.name !== undefined) message.name = cleanName(change.name);
    if (change.avatar !== undefined) message.avatar = change.avatar;
    this.command(message);
  }

  /** Asks for a colour. Resolves true once the room shows this player holding it. */
  claimColor(color: ColorId): Promise<boolean> {
    if (this.me()?.avatar.color === color) return Promise.resolve(true);
    this.settleClaim(false);
    if (!this.sendNow({ t: 'player:update', avatar: { color } })) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      this.claim = { color, settle: resolve, timer: setTimeout(() => this.settleClaim(false), CLAIM_TIMEOUT_MS) };
    });
  }

  setReady(ready: boolean): void {
    this.command({ t: 'player:ready', ready });
  }

  /** Leaves for good: frees the slot and the colour, forgets the saved session. */
  leave(): void {
    this.sendNow({ t: 'player:leave' });
    this.saved.clear();
    this.finish({ status: 'idle' });
  }

  /** Relays to the host. False, and nothing sent, while the link is down. */
  sendToHost(payload: PhoneToHost): boolean {
    return this.sendNow({ t: 'relay', d: payload });
  }

  /** A discrete input from a part on the screen with revision `rev`. */
  sendEvent(partId: PartId, event: PartEvent, rev: number): boolean {
    return this.sendToHost(['e', partId, event, rev]);
  }

  /** Controller screens, patches and buzzes from the host. */
  onHostMessage(listener: (payload: HostToPhone) => void): () => void {
    return this.messageSignal.on(listener);
  }

  override dispose(): void {
    this.stopHide();
    super.dispose();
  }

  protected receive(message: ServerToPhone): void {
    switch (message.t) {
      case 'player:welcome': {
        const code = message.room.code;
        this.saved.set({ code, playerId: message.playerId, token: message.token });
        this.playerId = message.playerId;
        this.hello = { t: 'player:rejoin', v: PROTOCOL_VERSION, code, playerId: message.playerId, token: message.token };
        this.offer = null;
        this.established(message.room, message.seq);
        this.settleJoin({ ok: true, playerId: message.playerId, rejoined: message.rejoined, room: message.room });
        break;
      }
      case 'player:reclaim': {
        if (this.welcomed || !this.lastJoin) break;
        this.offer = { ...this.lastJoin, name: message.name };
        const settle = this.takeJoin();
        this.finish({ status: 'idle' });
        settle?.({ ok: false, reason: 'reclaim', name: message.name });
        break;
      }
      case 'relay':
        if (this.welcomed) this.messageSignal.emit(message.d);
        break;
      case 'kicked':
        this.saved.clear();
        this.finish({ status: 'kicked' });
        break;
      case 'pong':
        break;
      default:
        this.common(message);
    }
  }

  protected clearSaved(): void {
    this.saved.clear();
  }

  protected helloFailed(error: ErrorMessage): void {
    if (this.hello?.t === 'player:rejoin') {
      if (error.code !== 'bad-token' && error.code !== 'room-not-found') {
        this.socket.retry(); // a passing fault; the session may still be good
        return;
      }
      this.saved.clear();
      if (this.everWelcomed) {
        // A cancelled token means the host removed this player while it was away.
        this.finish(error.code === 'bad-token' ? { status: 'kicked' } : { status: 'closed', reason: 'gone' });
        return;
      }
    }
    const settle = this.takeJoin();
    this.finish({ status: 'idle' });
    settle?.({ ok: false, reason: 'error', code: error.code });
  }

  protected override sessionError(error: ErrorMessage): void {
    if (error.code === 'color-taken') this.settleClaim(false);
  }

  protected override roomChanged(): void {
    if (this.claim && this.me()?.avatar.color === this.claim.color) this.settleClaim(true);
  }

  protected override onFinish(state: ConnectionState): void {
    this.settleClaim(false);
    this.inputs.clear();
    this.playerId = null;
    const settle = this.takeJoin();
    if (!settle) return;
    settle(state.status === 'stale' ? { ok: false, reason: 'error', code: 'bad-version' } : { ok: false, reason: 'cancelled' });
  }

  private enter(hello: PhoneToServer): Promise<JoinResult> {
    this.settleJoin({ ok: false, reason: 'cancelled' });
    this.playerId = null;
    const result = new Promise<JoinResult>((resolve) => {
      this.pendingJoin = resolve;
    });
    this.begin(hello);
    return result;
  }

  private takeJoin(): ((result: JoinResult) => void) | null {
    const settle = this.pendingJoin;
    this.pendingJoin = null;
    return settle;
  }

  private settleJoin(result: JoinResult): void {
    this.takeJoin()?.(result);
  }

  private settleClaim(won: boolean): void {
    const claim = this.claim;
    if (!claim) return;
    this.claim = null;
    clearTimeout(claim.timer);
    claim.settle(won);
  }
}

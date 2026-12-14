// Connections (PLAN 2.5, 2.6). The hub turns sockets into hosts and players,
// applies their messages to rooms, relays game traffic without reading it, and
// keeps the room file up to date. All game knowledge stays out of here.

import {
  HOST_ABSENCE_TIMEOUT_MS,
  JOIN_ATTEMPTS_PER_MINUTE,
  MAX_HOST_MESSAGE_BYTES,
  MAX_PHONE_MESSAGE_BYTES,
  PING_INTERVAL_MS,
  PING_TIMEOUT_MS,
} from '../shared/limits.ts';
import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import type { CloseReason, ErrorCode, PlayerId, RoomCode, ServerToClient } from '../shared/protocol.ts';
import { DEFAULT_THEME, isThemeId } from '../shared/theme.ts';
import { Room, RoomStore, readRoomFile, writeRoomFile, writeRoomFileSync } from './rooms.ts';
import type { PlayerRecord } from './rooms.ts';

/** The part of a `ws` WebSocket the hub uses. Tests pass a fake with the same shape. */
export interface SocketLike {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  ping(): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
}

export interface HubOptions {
  /** Where rooms are mirrored so a restart keeps them. Null: memory only. */
  roomFile?: string | null;
  /** How long changes are gathered before the room file is rewritten. */
  saveDelayMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

const SOCKET_OPEN = 1;

/** Application close codes, for logs. Clients act on the message sent just before, not on these. */
export const CLOSE_CODES = { replaced: 4000, kicked: 4001, roomClosed: 4002, left: 4003, idle: 4004 } as const;

/** A phone that falls this far behind on reading is cut off rather than buffered forever. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
/** Messages a phone may send per second. Thirty-hertz input on two sticks is 60. */
const PHONE_MESSAGES_PER_SECOND = 240;
/**
 * Failed returns (a rejoin or resume naming a room that is gone, or with a wrong
 * token) allowed per address per minute. Far above the join limit, because a
 * whole party can hold saved sessions for a room that no longer exists: after
 * the server restarts without its rooms, every phone and the host each fail
 * once, from one address, and must not be locked out of starting again.
 */
const RETURN_FAILURES_PER_MINUTE = 60;
/** A socket that never says who it is gets this long (enough to answer "Rejoin as Sam?"). */
const UNIDENTIFIED_TIMEOUT_MS = 2 * 60 * 1000;
const RATE_WINDOW_MS = 60_000;

interface Conn {
  socket: SocketLike;
  address: string;
  /** `null` until the first accepted message; `gone` once detached from its room. */
  role: null | 'host' | 'player' | 'gone';
  live: LiveRoom | null;
  playerId: PlayerId | null;
  openedAt: number;
  lastSeen: number;
  /** Start of the current one-second message window, and messages seen in it. */
  windowStart: number;
  windowCount: number;
}

interface LiveRoom {
  room: Room;
  host: Conn | null;
  players: Map<PlayerId, Conn>;
  expiry: ReturnType<typeof setTimeout> | null;
}

/** Counts events per address over a sliding minute. */
class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  blocked(address: string, now: number): boolean {
    return this.recent(address, now).length >= this.limit;
  }

  record(address: string, now: number): void {
    const list = this.recent(address, now);
    list.push(now);
    this.hits.set(address, list);
  }

  private recent(address: string, now: number): number[] {
    const list = (this.hits.get(address) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
    if (list.length === 0) this.hits.delete(address);
    return list;
  }

  prune(now: number): void {
    for (const address of [...this.hits.keys()]) this.recent(address, now);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Text and byte length of a frame, whatever form `ws` hands it over in. */
function readFrame(data: unknown): { text: string; bytes: number } {
  if (typeof data === 'string') return { text: data, bytes: Buffer.byteLength(data) };
  const buffer = Array.isArray(data)
    ? Buffer.concat(data as Buffer[])
    : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : (data as Buffer);
  return { text: buffer.toString('utf8'), bytes: buffer.length };
}

export class Hub {
  readonly store = new RoomStore();
  private readonly live = new Map<RoomCode, LiveRoom>();
  private readonly conns = new Set<Conn>();
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly roomFile: string | null;
  private readonly saveDelayMs: number;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private readonly sweepTimer: ReturnType<typeof setInterval>;
  /** Joins naming a room that does not exist, per address: the brake on guessing room codes. */
  private readonly failedJoins = new RateLimiter(JOIN_ATTEMPTS_PER_MINUTE);
  /** Rejoins and resumes with a wrong code or token, per address. */
  private readonly failedReturns = new RateLimiter(RETURN_FAILURES_PER_MINUTE);
  private readonly roomCreations = new RateLimiter(JOIN_ATTEMPTS_PER_MINUTE);
  private closed = false;

  constructor(options: HubOptions = {}) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => {});
    this.roomFile = options.roomFile ?? null;
    this.saveDelayMs = options.saveDelayMs ?? 500;

    if (this.roomFile !== null) {
      const text = readRoomFile(this.roomFile);
      if (text !== null) {
        const restored = this.store.restore(text, this.now());
        for (const room of this.store.rooms.values()) this.adopt(room);
        this.log(`restored ${restored} room(s) from ${this.roomFile}`);
      }
    }

    this.sweepTimer = setInterval(() => this.sweep(), PING_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  get roomCount(): number {
    return this.live.size;
  }

  get connectionCount(): number {
    return this.conns.size;
  }

  // --- sockets ---------------------------------------------------------------

  /** Takes over a freshly accepted socket. `address` is the client's network address. */
  attach(socket: SocketLike, address: string): void {
    const now = this.now();
    const conn: Conn = {
      socket,
      address,
      role: null,
      live: null,
      playerId: null,
      openedAt: now,
      lastSeen: now,
      windowStart: now,
      windowCount: 0,
    };
    this.conns.add(conn);
    socket.on('message', (data: unknown) => {
      try {
        this.receive(conn, data);
      } catch (error) {
        this.log(`error handling message: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        this.sendError(conn, 'internal');
      }
    });
    socket.on('pong', () => {
      conn.lastSeen = this.now();
    });
    socket.on('close', () => this.dropped(conn));
    socket.on('error', () => {
      // `close` always follows; nothing to do here but keep the process alive.
    });
  }

  private send(conn: Conn, message: ServerToClient): void {
    this.sendText(conn, JSON.stringify(message));
  }

  private sendText(conn: Conn, text: string): void {
    const { socket } = conn;
    if (socket.readyState !== SOCKET_OPEN) return;
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      socket.terminate();
      return;
    }
    try {
      socket.send(text);
    } catch {
      socket.terminate();
    }
  }

  private sendError(conn: Conn, code: ErrorCode, detail?: string): void {
    this.send(conn, detail === undefined ? { t: 'error', code } : { t: 'error', code, detail });
  }

  /** Sends the current snapshot to everyone in the room, optionally skipping one connection. */
  private broadcast(live: LiveRoom, except?: Conn): void {
    const text = JSON.stringify({ t: 'room', room: live.room.snapshot(this.now()) } satisfies ServerToClient);
    if (live.host && live.host !== except) this.sendText(live.host, text);
    for (const conn of live.players.values()) if (conn !== except) this.sendText(conn, text);
  }

  /** A change worth telling everyone about and worth keeping across a restart. */
  private changed(live: LiveRoom, except?: Conn): void {
    this.broadcast(live, except);
    this.scheduleSave();
  }

  /** Cuts a connection loose from its room without touching the room's state. */
  private release(conn: Conn, closeCode: number): void {
    conn.role = 'gone';
    conn.live = null;
    conn.playerId = null;
    try {
      conn.socket.close(closeCode);
    } catch {
      conn.socket.terminate();
    }
  }

  /** The socket closed, for whatever reason. */
  private dropped(conn: Conn): void {
    this.conns.delete(conn);
    const live = conn.live;
    if (!live) return;
    if (conn.role === 'host' && live.host === conn) {
      live.host = null;
      live.room.hostLeft(this.now());
      this.armExpiry(live);
      this.changed(live);
    } else if (conn.role === 'player' && conn.playerId !== null && live.players.get(conn.playerId) === conn) {
      live.players.delete(conn.playerId);
      if (live.room.disconnect(conn.playerId)) this.changed(live);
    }
    conn.role = 'gone';
    conn.live = null;
  }

  /** Heartbeat: ping everyone, drop the silent, and tidy the rate limiters. */
  private sweep(): void {
    const now = this.now();
    for (const conn of [...this.conns]) {
      const silentFor = now - conn.lastSeen;
      const idleStranger = conn.role === null && now - conn.openedAt > UNIDENTIFIED_TIMEOUT_MS;
      if (silentFor > PING_TIMEOUT_MS || idleStranger) {
        conn.socket.terminate();
        continue;
      }
      if (conn.socket.readyState === SOCKET_OPEN) {
        try {
          // Browsers answer protocol pings by themselves, even in a background
          // tab whose timers are throttled, so a quiet page still counts as alive.
          conn.socket.ping();
        } catch {
          conn.socket.terminate();
        }
      }
    }
    this.failedJoins.prune(now);
    this.failedReturns.prune(now);
    this.roomCreations.prune(now);
  }

  // --- rooms -----------------------------------------------------------------

  /** Wraps a room that has no host connected and starts its clean-up clock. */
  private adopt(room: Room): LiveRoom {
    const live: LiveRoom = { room, host: null, players: new Map(), expiry: null };
    this.live.set(room.code, live);
    this.armExpiry(live);
    return live;
  }

  private armExpiry(live: LiveRoom): void {
    if (live.expiry) clearTimeout(live.expiry);
    const wait = live.room.msUntilExpiry(this.now()) ?? HOST_ABSENCE_TIMEOUT_MS;
    live.expiry = setTimeout(() => this.closeRoom(live, 'host-timeout'), wait);
    live.expiry.unref();
  }

  /** Ends a room: every device is told why, then the room is forgotten. */
  private closeRoom(live: LiveRoom, reason: CloseReason): void {
    if (live.expiry) clearTimeout(live.expiry);
    live.expiry = null;
    const members = [live.host, ...live.players.values()].filter((c): c is Conn => c !== null);
    for (const conn of members) {
      this.send(conn, { t: 'closed', reason });
      this.release(conn, CLOSE_CODES.roomClosed);
    }
    live.host = null;
    live.players.clear();
    this.live.delete(live.room.code);
    this.store.delete(live.room.code);
    this.scheduleSave();
  }

  // --- the room file ---------------------------------------------------------

  private scheduleSave(): void {
    if (this.roomFile === null || this.saveTimer !== null || this.closed) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      const path = this.roomFile!;
      const text = this.store.serialize(this.now());
      this.saving = this.saving
        .then(() => writeRoomFile(path, text))
        .catch((error: unknown) => this.log(`could not write ${path}: ${String(error)}`));
    }, this.saveDelayMs);
    this.saveTimer.unref();
  }

  /** Writes the room file now. Resolves when it is on disk. */
  async flush(): Promise<void> {
    if (this.roomFile === null) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    await this.saving;
    writeRoomFileSync(this.roomFile, this.store.serialize(this.now()));
  }

  /**
   * Stops the hub. With a room file the rooms are saved and devices are simply
   * disconnected, so they reconnect to the restarted server and carry on.
   * Without one the rooms cannot survive, so devices are told they are gone.
   */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.sweepTimer);
    if (this.roomFile !== null) {
      for (const live of this.live.values()) {
        // Record the host's absence as starting now, not at the next boot.
        if (live.room.hostConnected) live.room.hostLeft(this.now());
        for (const player of live.room.players) player.connected = false;
      }
      await this.flush();
    } else {
      for (const live of [...this.live.values()]) this.closeRoom(live, 'server-shutdown');
    }
    if (this.saveTimer) clearTimeout(this.saveTimer);
    for (const live of this.live.values()) if (live.expiry) clearTimeout(live.expiry);
    for (const conn of [...this.conns]) {
      conn.role = 'gone';
      conn.live = null;
      try {
        conn.socket.close(1001);
      } catch {
        conn.socket.terminate();
      }
    }
  }

  // --- messages --------------------------------------------------------------

  private receive(conn: Conn, data: unknown): void {
    const now = this.now();
    conn.lastSeen = now;
    if (conn.role === 'gone' || this.closed) return;

    const { text, bytes } = readFrame(data);
    const cap = conn.role === 'host' ? MAX_HOST_MESSAGE_BYTES : MAX_PHONE_MESSAGE_BYTES;
    if (bytes > cap) {
      this.sendError(conn, 'too-large');
      return;
    }

    if (conn.role !== 'host') {
      if (now - conn.windowStart >= 1000) {
        conn.windowStart = now;
        conn.windowCount = 0;
      }
      conn.windowCount += 1;
      if (conn.windowCount > PHONE_MESSAGES_PER_SECOND) {
        // Say so once per window, then drop quietly.
        if (conn.windowCount === PHONE_MESSAGES_PER_SECOND + 1) this.sendError(conn, 'rate-limited');
        return;
      }
    }

    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      this.sendError(conn, 'bad-message', 'not JSON');
      return;
    }
    if (!isRecord(message) || typeof message.t !== 'string') {
      this.sendError(conn, 'bad-message', 'missing t');
      return;
    }

    if (message.t === 'ping') {
      if (typeof message.c !== 'number') this.sendError(conn, 'bad-message', 'ping without c');
      else this.send(conn, { t: 'pong', c: message.c, s: now });
      return;
    }

    if (conn.role === null) {
      this.fromStranger(conn, message);
      return;
    }

    // Numbered commands (AckMessage in protocol.ts) are applied once, however
    // often they are sent, and acknowledged with the highest number applied.
    const live = conn.live!;
    const n = typeof message.n === 'number' && Number.isSafeInteger(message.n) && message.n > 0 ? message.n : null;
    if (conn.role === 'host') {
      if (n !== null) {
        if (n <= live.room.hostSeq) {
          this.send(conn, { t: 'ack', n: live.room.hostSeq });
          return;
        }
        live.room.hostSeq = n;
      }
      this.fromHost(conn, live, message);
    } else {
      const player = n === null ? undefined : live.room.player(conn.playerId!);
      if (n !== null && player) {
        if (n <= player.seq) {
          this.send(conn, { t: 'ack', n: player.seq });
          return;
        }
        player.seq = n;
      }
      this.fromPlayer(conn, live, message);
    }
    if (n !== null) {
      this.send(conn, { t: 'ack', n });
      this.scheduleSave();
    }
  }

  /** The first real message of a connection decides what it is. */
  private fromStranger(conn: Conn, message: Record<string, unknown>): void {
    const now = this.now();
    const kind = message.t;
    if (kind !== 'host:create' && kind !== 'host:resume' && kind !== 'player:join' && kind !== 'player:rejoin') {
      this.sendError(conn, 'not-allowed', 'say who you are first');
      return;
    }
    if (message.v !== PROTOCOL_VERSION) {
      this.sendError(conn, 'bad-version');
      return;
    }

    if (kind === 'host:create') {
      if (this.roomCreations.blocked(conn.address, now)) {
        this.sendError(conn, 'rate-limited');
        return;
      }
      const room = this.store.create(isThemeId(message.theme) ? message.theme : DEFAULT_THEME, now);
      if (!room) {
        this.sendError(conn, 'rate-limited', 'server is full');
        return;
      }
      this.roomCreations.record(conn.address, now);
      this.seatHost(conn, this.adopt(room), false);
      return;
    }

    // Everything else names a room. Wrong codes and wrong tokens are what a
    // guesser produces, so those are what the limiters count; a whole party
    // joining or reconnecting from one home network is not slowed down. New
    // joins and returns are counted apart, so stale saved sessions cannot use
    // up the allowance for typing a code.
    const limiter = kind === 'player:join' ? this.failedJoins : this.failedReturns;
    if (limiter.blocked(conn.address, now)) {
      this.sendError(conn, 'rate-limited');
      return;
    }
    const live = typeof message.code === 'string' ? this.live.get(message.code) : undefined;
    if (!live) {
      limiter.record(conn.address, now);
      this.sendError(conn, 'room-not-found');
      return;
    }

    if (kind === 'host:resume') {
      if (!live.room.checkHostToken(message.hostToken)) {
        limiter.record(conn.address, now);
        this.sendError(conn, 'bad-token');
        return;
      }
      this.seatHost(conn, live, true);
      return;
    }

    if (kind === 'player:rejoin') {
      const player = live.room.rejoin(message.playerId, message.token);
      if (!player) {
        limiter.record(conn.address, now);
        this.sendError(conn, 'bad-token');
        return;
      }
      this.seatPlayer(conn, live, player, true);
      return;
    }

    const result = live.room.join(message.name, message.avatar, message.reclaim === true, undefined, message.nonce);
    if (result.kind === 'error') this.sendError(conn, result.code);
    else if (result.kind === 'reclaim-offer') this.send(conn, { t: 'player:reclaim', name: result.name });
    else this.seatPlayer(conn, live, result.player, result.rejoined);
  }

  private seatHost(conn: Conn, live: LiveRoom, resumed: boolean): void {
    const previous = live.host;
    if (previous && previous !== conn) {
      this.send(previous, { t: 'replaced' });
      this.release(previous, CLOSE_CODES.replaced);
    }
    conn.role = 'host';
    conn.live = live;
    live.host = conn;
    live.room.hostArrived();
    if (live.expiry) clearTimeout(live.expiry);
    live.expiry = null;
    this.send(conn, {
      t: 'host:welcome',
      code: live.room.code,
      hostToken: live.room.hostToken,
      resumed,
      room: live.room.snapshot(this.now()),
      seq: live.room.hostSeq,
    });
    this.changed(live, conn);
  }

  /** `player` has already been attached to the slot by the room (session bumped). */
  private seatPlayer(conn: Conn, live: LiveRoom, player: PlayerRecord, rejoined: boolean): void {
    const previous = live.players.get(player.id);
    if (previous && previous !== conn) {
      this.send(previous, { t: 'replaced' });
      this.release(previous, CLOSE_CODES.replaced);
    }
    conn.role = 'player';
    conn.live = live;
    conn.playerId = player.id;
    live.players.set(player.id, conn);
    this.send(conn, {
      t: 'player:welcome',
      playerId: player.id,
      token: player.token,
      rejoined,
      room: live.room.snapshot(this.now()),
      seq: player.seq,
    });
    this.changed(live, conn);
  }

  private fromHost(conn: Conn, live: LiveRoom, message: Record<string, unknown>): void {
    const { room } = live;
    switch (message.t) {
      case 'relay': {
        const { to, d } = message;
        if (!Array.isArray(d)) {
          this.sendError(conn, 'bad-message', 'relay without d');
          return;
        }
        const text = JSON.stringify({ t: 'relay', d });
        if (to === '*') {
          for (const target of live.players.values()) this.sendText(target, text);
        } else if (typeof to === 'string') {
          const target = live.players.get(to);
          if (target) this.sendText(target, text);
        } else if (Array.isArray(to)) {
          for (const id of new Set(to)) {
            const target = typeof id === 'string' ? live.players.get(id) : undefined;
            if (target) this.sendText(target, text);
          }
        } else {
          this.sendError(conn, 'bad-message', 'relay without to');
        }
        return;
      }
      case 'host:kick': {
        const id = message.playerId;
        if (typeof id !== 'string' || !room.remove(id)) return;
        const target = live.players.get(id);
        if (target) {
          live.players.delete(id);
          this.send(target, { t: 'kicked' });
          this.release(target, CLOSE_CODES.kicked);
        }
        this.changed(live);
        return;
      }
      case 'host:lock':
        if (typeof message.locked !== 'boolean') break;
        room.setLocked(message.locked);
        this.changed(live);
        return;
      case 'host:phase':
        if (!room.setPhase(message.phase, message.game ?? null, message.goAt ?? null)) break;
        this.changed(live);
        return;
      case 'host:pause':
        if (typeof message.paused !== 'boolean') break;
        room.setPaused(message.paused);
        this.changed(live);
        return;
      case 'host:theme':
        if (!room.setTheme(message.theme)) break;
        this.changed(live);
        return;
      case 'host:scores':
        if (!Array.isArray(message.deltas)) break;
        if (room.addScores(message.deltas)) this.changed(live);
        return;
      case 'host:end':
        this.closeRoom(live, 'host-ended');
        return;
      case 'host:create':
      case 'host:resume':
        this.sendError(conn, 'not-allowed', 'already hosting a room');
        return;
      default:
        this.sendError(conn, 'bad-message', `unknown message ${String(message.t)}`);
        return;
    }
    this.sendError(conn, 'bad-message', `malformed ${String(message.t)}`);
  }

  private fromPlayer(conn: Conn, live: LiveRoom, message: Record<string, unknown>): void {
    const { room } = live;
    const playerId = conn.playerId!;
    switch (message.t) {
      case 'relay': {
        if (!Array.isArray(message.d)) {
          this.sendError(conn, 'bad-message', 'relay without d');
          return;
        }
        // Dropped, not queued, while the big screen is away.
        if (live.host) this.sendText(live.host, JSON.stringify({ t: 'relay', from: playerId, d: message.d }));
        return;
      }
      case 'player:update': {
        const result = room.update(playerId, message.name, message.avatar);
        for (const code of result.errors) this.sendError(conn, code);
        if (result.changed) this.changed(live);
        return;
      }
      case 'player:ready':
        if (typeof message.ready !== 'boolean') {
          this.sendError(conn, 'bad-message', 'malformed player:ready');
          return;
        }
        if (room.setReady(playerId, message.ready)) this.changed(live);
        return;
      case 'player:leave':
        room.remove(playerId);
        live.players.delete(playerId);
        this.release(conn, CLOSE_CODES.left);
        this.changed(live);
        return;
      case 'player:join':
      case 'player:rejoin':
        this.sendError(conn, 'not-allowed', 'already in a room');
        return;
      default:
        this.sendError(conn, 'bad-message', `unknown message ${String(message.t)}`);
    }
  }
}

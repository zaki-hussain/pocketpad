// The transport under both clients (PLAN 2.5, 2.6): one WebSocket that keeps
// itself alive. It reconnects with backoff, retries at once when the page wakes,
// notices a dead connection by heartbeat, and measures the server clock.
//
// It knows only the two shared messages, ping and pong. What the first message
// of a connection is, and when the connection counts as established, is decided
// by the client that owns it (clients.ts).

import { HEALTH_PATH, PING_INTERVAL_MS, PING_TIMEOUT_MS, RECONNECT_BACKOFF_MS, WS_PATH } from '../../../shared/limits.ts';
import { clockOffset } from '../../../shared/protocol.ts';
import type { PingMessage, PongMessage } from '../../../shared/protocol.ts';

/** From opening a connection to being welcomed. Past this the attempt is abandoned. */
export const HANDSHAKE_TIMEOUT_MS = 10_000;
/** On wake, an attempt older than this is assumed stuck and started again. */
export const WAKE_STUCK_MS = 2_000;
/** On wake, an established connection must say something within this long. */
export const WAKE_VERIFY_MS = 3_000;
/** Pings sent quickly after the welcome, to settle the clock early. */
export const SYNC_BURST_PINGS = 3;
export const SYNC_BURST_GAP_MS = 300;
/** Clock samples kept; the one with the shortest round trip wins. */
const CLOCK_SAMPLES = 8;

// ---------------------------------------------------------------------------
// Environment: everything the browser provides, so tests can stand in for it
// ---------------------------------------------------------------------------

/** The part of a browser WebSocket this layer uses. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface NetEnv {
  createSocket(url: string): WebSocketLike;
  /** Local clock, ms. */
  now(): number;
  /** The page became visible, was restored from the back-forward cache, or came back online. */
  onWake(listener: () => void): () => void;
  /** The page was hidden or is being put away. */
  onHide(listener: () => void): () => void;
}

interface Listenable {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

interface BrowserGlobals extends Partial<Listenable> {
  WebSocket?: new (url: string) => unknown;
  document?: Listenable & { visibilityState?: string };
  location?: { protocol: string; host: string };
}

function browser(): BrowserGlobals {
  return globalThis as unknown as BrowserGlobals;
}

/** The real thing. Safe to call where there is no window or document: the hooks do nothing. */
export function browserEnv(): NetEnv {
  return {
    createSocket(url) {
      const Ctor = browser().WebSocket;
      if (!Ctor) throw new Error('WebSocket is not available');
      return new Ctor(url) as WebSocketLike;
    },
    now: () => Date.now(),
    onWake(listener) {
      const g = browser();
      const doc = g.document;
      const onVisibility = () => {
        if (doc?.visibilityState !== 'hidden') listener();
      };
      doc?.addEventListener('visibilitychange', onVisibility);
      g.addEventListener?.('pageshow', listener);
      g.addEventListener?.('online', listener);
      return () => {
        doc?.removeEventListener('visibilitychange', onVisibility);
        g.removeEventListener?.('pageshow', listener);
        g.removeEventListener?.('online', listener);
      };
    },
    onHide(listener) {
      const g = browser();
      const doc = g.document;
      const onVisibility = () => {
        if (doc?.visibilityState === 'hidden') listener();
      };
      doc?.addEventListener('visibilitychange', onVisibility);
      g.addEventListener?.('pagehide', listener);
      return () => {
        doc?.removeEventListener('visibilitychange', onVisibility);
        g.removeEventListener?.('pagehide', listener);
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

interface PageLocation {
  protocol: string;
  host: string;
}

/** Splits a configured server address into what both address helpers need. */
function parseServer(serverUrl: string): { secure: boolean; host: string; path: string } {
  const url = new URL(serverUrl);
  return {
    secure: url.protocol === 'https:' || url.protocol === 'wss:',
    host: url.host,
    path: url.pathname.replace(/\/+$/, ''),
  };
}

/**
 * The WebSocket address of the server. With no `serverUrl` it is the page's own
 * origin. `serverUrl` (the build-time VITE_SERVER_URL) may be http(s) or ws(s),
 * for when the site is served from a different host than the server.
 */
export function toWsUrl(serverUrl?: string | null, page: PageLocation | undefined = browser().location): string {
  if (serverUrl) {
    const server = parseServer(serverUrl);
    return `${server.secure ? 'wss:' : 'ws:'}//${server.host}${server.path}${WS_PATH}`;
  }
  if (!page) throw new Error('No server address: there is no page location and no VITE_SERVER_URL');
  return `${page.protocol === 'https:' ? 'wss:' : 'ws:'}//${page.host}${WS_PATH}`;
}

/**
 * An http(s) address on the server, by default its health check. Same-origin
 * gives a bare path. Fetching it is how a page on another host wakes a
 * sleeping server before connecting.
 */
export function toHttpUrl(serverUrl?: string | null, path: string = HEALTH_PATH): string {
  if (!serverUrl) return path;
  const server = parseServer(serverUrl);
  return `${server.secure ? 'https:' : 'http:'}//${server.host}${server.path}${path}`;
}

// ---------------------------------------------------------------------------
// The socket
// ---------------------------------------------------------------------------

/**
 *   idle         never started
 *   connecting   WebSocket opening
 *   handshaking  open, first message sent, waiting for the owner to call ready()
 *   ready        established: messages flow, heartbeat runs
 *   waiting      lost; a retry is scheduled
 *   stopped      stopped by the owner; will not reconnect
 */
export type SocketPhase = 'idle' | 'connecting' | 'handshaking' | 'ready' | 'waiting' | 'stopped';

export interface SocketOptions<Out, In> {
  url: string;
  env?: Partial<NetEnv>;
  /** Frames larger than this many bytes are refused locally instead of being sent. */
  maxBytes?: number;
  /** The first message of every connection. Null stops the socket. */
  hello: () => Out | null;
  /** Every message from the server except pong. */
  onMessage: (message: In) => void;
  onPhase?: (phase: SocketPhase) => void;
}

type Timer = ReturnType<typeof setTimeout>;

export class ReconnectingSocket<Out extends { t: string }, In extends { t: string }> {
  private readonly options: SocketOptions<Out, In>;
  private readonly env: NetEnv;
  private ws: WebSocketLike | null = null;
  private current: SocketPhase = 'idle';
  private failures = 0;
  private stopWake: (() => void) | null = null;
  private retryTimer: Timer | null = null;
  private deadlineTimer: Timer | null = null;
  private pingTimer: Timer | null = null;
  private verifyTimer: Timer | null = null;
  private connectStartedAt = 0;
  private lastReceivedAt = 0;
  /** When the oldest ping still waiting for any word from the server was sent. */
  private unansweredSince: number | null = null;
  private pingsSent = 0;
  private samples: { roundTrip: number; offset: number }[] = [];
  private seedOffset: number | null = null;

  constructor(options: SocketOptions<Out, In>) {
    this.options = options;
    this.env = { ...browserEnv(), ...options.env };
  }

  get phase(): SocketPhase {
    return this.current;
  }

  /** Failed attempts in a row since the connection was last established. */
  get attempt(): number {
    return this.failures;
  }

  /** Opens the connection and keeps it open until stop(). */
  start(): void {
    if (this.current !== 'idle' && this.current !== 'stopped') return;
    this.failures = 0;
    this.stopWake = this.env.onWake(() => this.wake());
    this.connect();
  }

  /** Closes for good. No reconnection until start() is called again. */
  stop(): void {
    this.stopWake?.();
    this.stopWake = null;
    this.clearTimers();
    this.dropSocket();
    this.setPhase('stopped');
  }

  /** A fresh connection from a clean slate. */
  restart(): void {
    this.stop();
    this.start();
  }

  /** The owner got its welcome: the connection is established. */
  ready(): void {
    if (this.current !== 'handshaking') return;
    this.clearTimer('deadlineTimer');
    this.failures = 0;
    this.pingsSent = 0;
    this.unansweredSince = null;
    this.setPhase('ready');
    this.ping();
  }

  /** Abandons this connection and tries again after the backoff delay. */
  retry(): void {
    this.lost(false);
  }

  /** Sends on an established connection. False means it was not sent. */
  send(message: Out | PingMessage): boolean {
    if (this.current !== 'ready') return false;
    return this.rawSend(message);
  }

  /** The server's clock now, in ms. Good to a few ms once a pong has come back. */
  serverNow(): number {
    return this.env.now() + this.offset();
  }

  /** `serverTime - localTime`, in ms. */
  offset(): number {
    let best: { roundTrip: number; offset: number } | null = null;
    for (const sample of this.samples) if (!best || sample.roundTrip < best.roundTrip) best = sample;
    return best?.offset ?? this.seedOffset ?? 0;
  }

  /** A rough clock estimate from a server timestamp, used until the first pong. */
  seedClock(serverTime: number): void {
    this.seedOffset = serverTime - this.env.now();
  }

  // -- connecting -----------------------------------------------------------

  private connect(): void {
    this.clearTimers();
    this.dropSocket();
    this.connectStartedAt = this.env.now();
    this.setPhase('connecting');
    let ws: WebSocketLike;
    try {
      ws = this.env.createSocket(this.options.url);
    } catch {
      this.lost(false);
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws === ws) this.opened();
    };
    ws.onmessage = (event) => {
      if (this.ws === ws) this.received(event.data);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.lost(false);
    };
    ws.onerror = () => {
      // A close normally follows; act now only if the socket is already dead.
      if (this.ws === ws && ws.readyState === 3) this.lost(false);
    };
    this.deadlineTimer = setTimeout(() => this.lost(false), HANDSHAKE_TIMEOUT_MS);
  }

  private opened(): void {
    const hello = this.options.hello();
    if (!hello) {
      this.stop();
      return;
    }
    this.lastReceivedAt = this.env.now();
    this.setPhase('handshaking');
    this.rawSend(hello);
  }

  private lost(immediately: boolean): void {
    if (this.current === 'idle' || this.current === 'stopped' || this.current === 'waiting') return;
    this.clearTimers();
    this.dropSocket();
    if (immediately) {
      this.connect();
      return;
    }
    const delay = RECONNECT_BACKOFF_MS[Math.min(this.failures, RECONNECT_BACKOFF_MS.length - 1)]!;
    this.failures += 1;
    this.setPhase('waiting');
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  private wake(): void {
    const now = this.env.now();
    switch (this.current) {
      case 'waiting':
        this.connect();
        break;
      case 'connecting':
      case 'handshaking':
        if (now - this.connectStartedAt > WAKE_STUCK_MS) this.lost(true);
        break;
      case 'ready':
        if (now - this.lastReceivedAt > PING_TIMEOUT_MS) {
          this.lost(true);
          break;
        }
        // The timers may have been frozen while the page slept: ask now, and
        // give up quickly if nothing comes back.
        this.clearTimer('pingTimer');
        this.ping();
        if (this.current === 'ready' && !this.verifyTimer) {
          this.verifyTimer = setTimeout(() => this.lost(true), WAKE_VERIFY_MS);
        }
        break;
      default:
        break;
    }
  }

  // -- traffic --------------------------------------------------------------

  private ping(): void {
    if (this.current !== 'ready') return;
    const now = this.env.now();
    // Dead means a ping has gone unanswered for the whole timeout. Time since
    // the last message would not do: in a background tab the browser slows this
    // timer to as little as once a minute, and then it is the page that is
    // quiet, not the server.
    if (this.unansweredSince !== null && now - this.unansweredSince > PING_TIMEOUT_MS) {
      this.lost(false);
      return;
    }
    if (!this.rawSend({ t: 'ping', c: now })) return;
    this.unansweredSince ??= now;
    this.pingsSent += 1;
    const gap = this.pingsSent < SYNC_BURST_PINGS ? SYNC_BURST_GAP_MS : PING_INTERVAL_MS;
    this.pingTimer = setTimeout(() => this.ping(), gap);
  }

  private received(data: unknown): void {
    if (typeof data !== 'string') return;
    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null || typeof (message as { t?: unknown }).t !== 'string') return;
    this.lastReceivedAt = this.env.now();
    this.unansweredSince = null;
    this.clearTimer('verifyTimer');
    if ((message as { t: string }).t === 'pong') {
      this.sample(message as PongMessage);
      return;
    }
    this.options.onMessage(message as In);
  }

  private sample(pong: PongMessage): void {
    if (typeof pong.c !== 'number' || typeof pong.s !== 'number') return;
    const now = this.env.now();
    const roundTrip = now - pong.c;
    if (roundTrip < 0 || roundTrip > PING_TIMEOUT_MS) return;
    this.samples.push({ roundTrip, offset: clockOffset(pong, now) });
    if (this.samples.length > CLOCK_SAMPLES) this.samples.shift();
  }

  private rawSend(message: Out | PingMessage): boolean {
    const ws = this.ws;
    if (!ws) return false;
    const data = JSON.stringify(message);
    const cap = this.options.maxBytes;
    if (cap !== undefined && data.length * 3 > cap && new TextEncoder().encode(data).length > cap) return false;
    try {
      ws.send(data);
      return true;
    } catch {
      this.lost(false);
      return false;
    }
  }

  // -- housekeeping ---------------------------------------------------------

  private dropSocket(): void {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close();
    } catch {
      // already gone
    }
  }

  private clearTimer(name: 'retryTimer' | 'deadlineTimer' | 'pingTimer' | 'verifyTimer'): void {
    const timer = this[name];
    if (timer !== null) clearTimeout(timer);
    this[name] = null;
  }

  private clearTimers(): void {
    this.clearTimer('retryTimer');
    this.clearTimer('deadlineTimer');
    this.clearTimer('pingTimer');
    this.clearTimer('verifyTimer');
  }

  private setPhase(phase: SocketPhase): void {
    if (this.current === phase) return;
    this.current = phase;
    this.options.onPhase?.(phase);
  }
}

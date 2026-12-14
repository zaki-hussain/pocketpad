// Stand-ins for the browser and the server, for the network-layer tests.

import type { ClientOptions, StorageLike } from '../../client/src/net/clients.ts';
import type { NetEnv, WebSocketLike } from '../../client/src/net/socket.ts';
import { randomAvatar } from '../../shared/avatar.ts';
import type { PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';

export const TEST_URL = 'ws://test.local/ws';

/** One fake WebSocket. The test plays the server through open / receive / drop. */
export class FakeSocket implements WebSocketLike {
  readyState = 0;
  readonly url: string;
  /** Every frame the client sent, parsed. */
  readonly sent: { t: string; [key: string]: unknown }[] = [];
  /** The client called close(). */
  closedByClient = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('socket is not open');
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.closedByClient = true;
    this.readyState = 3;
  }

  /** The server accepted the connection. */
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  /** The server sent a message. */
  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  /** The connection died. */
  drop(): void {
    this.readyState = 3;
    this.onclose?.({});
  }

  /** Frames sent with this `t`. */
  of(t: string): { t: string; [key: string]: unknown }[] {
    return this.sent.filter((frame) => frame.t === t);
  }

  /** Relay payloads sent. */
  relayed(): unknown[] {
    return this.of('relay').map((frame) => frame.d);
  }
}

/** A fake browser: hands out FakeSockets and lets the test fire wake and hide. */
export class FakeNet {
  readonly sockets: FakeSocket[] = [];
  private readonly wakeListeners = new Set<() => void>();
  private readonly hideListeners = new Set<() => void>();

  readonly env: NetEnv = {
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      this.sockets.push(socket);
      return socket;
    },
    now: () => Date.now(),
    onWake: (listener) => {
      this.wakeListeners.add(listener);
      return () => this.wakeListeners.delete(listener);
    },
    onHide: (listener) => {
      this.hideListeners.add(listener);
      return () => this.hideListeners.delete(listener);
    },
  };

  /** The newest socket. */
  get last(): FakeSocket {
    const socket = this.sockets.at(-1);
    if (!socket) throw new Error('no socket has been created');
    return socket;
  }

  wake(): void {
    for (const listener of [...this.wakeListeners]) listener();
  }

  hide(): void {
    for (const listener of [...this.hideListeners]) listener();
  }

  options(storage: StorageLike | null = new MemoryStorage()): ClientOptions {
    return { url: TEST_URL, env: this.env, storage };
  }
}

export class MemoryStorage implements StorageLike {
  readonly items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }
}

/** Storage as in a browser that blocks it: every call throws. */
export class BlockedStorage implements StorageLike {
  getItem(): string | null {
    throw new Error('blocked');
  }

  setItem(): void {
    throw new Error('blocked');
  }

  removeItem(): void {
    throw new Error('blocked');
  }
}

export function player(id: string, changes: Partial<PlayerPublic> = {}): PlayerPublic {
  return {
    id,
    name: id.toUpperCase(),
    avatar: randomAvatar('cherry', () => 0),
    connected: true,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: 0,
    ready: false,
    spectating: false,
    ...changes,
  };
}

export function snapshot(changes: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    code: '482913',
    phase: 'lobby',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [],
    now: Date.now(),
    ...changes,
  };
}

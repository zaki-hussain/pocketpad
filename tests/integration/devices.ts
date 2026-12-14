// Test devices for the integration suite: the real HostClient and PhoneClient
// from client/src/net, each on a real WebSocket to a real server, with a stand-in
// for the browser that lets a test cut the link, lose frames, sleep and wake.

import WebSocket from 'ws';
import { HostClient, PhoneClient } from '../../client/src/net/clients.ts';
import type { ClientOptions, ConnectionStatus, JoinResult } from '../../client/src/net/clients.ts';
import type { NetEnv, WebSocketLike } from '../../client/src/net/socket.ts';
import { startServer } from '../../server/app.ts';
import type { RunningServer, ServerOptions } from '../../server/app.ts';
import { WS_PATH } from '../../shared/limits.ts';
import { MemoryStorage } from '../net/fakes.ts';

export { MemoryStorage };

type Frame = { t: string; [key: string]: unknown };

/** A real WebSocket the owning device can tamper with. */
class TapSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  private readonly ws: WebSocket;
  private readonly device: Device;

  constructor(device: Device, url: string) {
    this.device = device;
    this.ws = new WebSocket(url);
    this.ws.onopen = () => this.onopen?.({});
    this.ws.onmessage = (event) => {
      const data = String(event.data);
      const frame = JSON.parse(data) as Frame;
      device.received.push(frame);
      if (device.loseIncoming?.(frame)) return;
      this.onmessage?.({ data });
    };
    this.ws.onclose = () => this.onclose?.({});
    this.ws.onerror = () => this.onerror?.({});
  }

  get readyState(): number {
    return this.ws.readyState;
  }

  send(data: string): void {
    const frame = JSON.parse(data) as Frame;
    this.device.sent.push(frame);
    if (this.device.loseOutgoing?.(frame)) return;
    this.ws.send(data);
  }

  close(): void {
    // A zombie stays open on the server's side: the link died without a goodbye.
    if (this.device.zombieOnClose) return;
    this.ws.close();
  }

  /** The link dies abruptly: no close handshake. */
  cut(): void {
    this.ws.terminate();
  }
}

/** One browser: its own storage, clock and network link. */
export class Device {
  readonly storage = new MemoryStorage();
  readonly sockets: TapSocket[] = [];
  /** Every frame the page sent / was sent, including ones the test made vanish. */
  readonly sent: Frame[] = [];
  readonly received: Frame[] = [];
  /** This device's clock runs this far ahead of the real one. */
  skewMs = 0;
  /** No connection can be opened at all. */
  offline = false;
  /** Return true to make a frame vanish on the way out / on the way in. */
  loseOutgoing: ((frame: Frame) => boolean) | null = null;
  loseIncoming: ((frame: Frame) => boolean) | null = null;
  /** When the page closes a socket, the server is not told. */
  zombieOnClose = false;
  private readonly wakeListeners = new Set<() => void>();
  private readonly hideListeners = new Set<() => void>();
  private readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  readonly env: NetEnv = {
    createSocket: (url) => {
      if (this.offline) throw new Error('offline');
      const socket = new TapSocket(this, url);
      this.sockets.push(socket);
      return socket;
    },
    now: () => Date.now() + this.skewMs,
    onWake: (listener) => {
      this.wakeListeners.add(listener);
      return () => this.wakeListeners.delete(listener);
    },
    onHide: (listener) => {
      this.hideListeners.add(listener);
      return () => this.hideListeners.delete(listener);
    },
  };

  get options(): ClientOptions {
    return { url: this.url, env: this.env, storage: this.storage };
  }

  /** The current link dies without warning. The page reconnects by itself. */
  cut(): void {
    this.sockets.at(-1)?.cut();
  }

  wake(): void {
    for (const listener of [...this.wakeListeners]) listener();
  }

  hide(): void {
    for (const listener of [...this.hideListeners]) listener();
  }

  /** Frames sent with this `t`. */
  sentOf(t: string): Frame[] {
    return this.sent.filter((frame) => frame.t === t);
  }
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until `check` returns something truthy, and returns it. */
export async function until<T>(check: () => T | null | undefined | false, what: string, timeoutMs = 3_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await pause(10);
  }
}

export function status(client: HostClient | PhoneClient): ConnectionStatus {
  return client.connection.get().status;
}

export function untilStatus(client: HostClient | PhoneClient, wanted: ConnectionStatus, timeoutMs?: number): Promise<true> {
  return until(() => status(client) === wanted, `connection status ${wanted} (is ${status(client)})`, timeoutMs);
}

/** A phone page: a device and the client running in it. */
export interface Phone {
  device: Device;
  client: PhoneClient;
  /** The player id from the welcome. */
  id: string;
}

/**
 * Everything one test needs: servers, devices and clients, all torn down by
 * `cleanup()`. Each test builds its own, so tests can run side by side.
 */
export class World {
  server!: RunningServer;
  url = '';
  private readonly servers: RunningServer[] = [];
  private readonly clients: (HostClient | PhoneClient)[] = [];

  async serve(options: Partial<ServerOptions> = {}): Promise<RunningServer> {
    const server = await startServer({ port: 0, host: '127.0.0.1', ...options });
    this.servers.push(server);
    this.server = server;
    this.url = `ws://127.0.0.1:${server.port}${WS_PATH}`;
    return server;
  }

  /** Stops the current server the way a deploy or crash would. */
  async stopServer(): Promise<void> {
    const server = this.servers.pop();
    await server?.close();
  }

  /**
   * Starts a server on the port the last one had, so pages that were connected
   * to it find the new one by themselves.
   */
  restartServer(options: Partial<ServerOptions> = {}): Promise<RunningServer> {
    return this.serve({ ...options, port: this.server.port });
  }

  device(): Device {
    return new Device(this.url);
  }

  hostOn(device: Device = this.device()): { device: Device; client: HostClient } {
    const client = new HostClient(device.options);
    this.clients.push(client);
    return { device, client };
  }

  phoneOn(device: Device = this.device()): { device: Device; client: PhoneClient } {
    const client = new PhoneClient(device.options);
    this.clients.push(client);
    return { device, client };
  }

  /** A host with an open room. */
  async host(): Promise<{ device: Device; client: HostClient; code: string }> {
    const page = this.hostOn();
    const opened = await page.client.open();
    return { ...page, code: opened.code };
  }

  /** A phone that has joined `code` as `name`. */
  async phone(code: string, name: string): Promise<Phone> {
    const page = this.phoneOn();
    const result = await page.client.join(code, name);
    if (!result.ok) throw new Error(`${name} could not join: ${describe(result)}`);
    return { ...page, id: result.playerId };
  }

  async party(names: string[]): Promise<{ host: { device: Device; client: HostClient; code: string }; phones: Phone[] }> {
    const host = await this.host();
    const phones: Phone[] = [];
    for (const name of names) phones.push(await this.phone(host.code, name));
    await until(() => host.client.room.get()?.players.length === names.length, 'the host to see everyone');
    return { host, phones };
  }

  async cleanup(): Promise<void> {
    for (const client of this.clients) client.dispose();
    await Promise.all(this.servers.splice(0).map((server) => server.close()));
  }
}

export function describe(result: JoinResult): string {
  if (result.ok) return `joined as ${result.playerId}`;
  return result.reason === 'error' ? result.code : result.reason;
}

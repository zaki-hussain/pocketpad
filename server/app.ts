// One process, one port: the built website over HTTP and the WebSocket at WS_PATH.
// index.ts starts this from the environment; tests start it on a spare port.

import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { HEALTH_PATH, MAX_HOST_MESSAGE_BYTES, WS_PATH } from '../shared/limits.ts';
import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import { Hub } from './hub.ts';
import { serveStatic } from './static.ts';

export interface ServerOptions {
  /** 0 picks a free port. */
  port: number;
  host: string;
  /** Folder holding the built client. Missing is fine in development (Vite serves it). */
  clientDir?: string;
  /** Where rooms are mirrored across restarts. Null keeps them in memory only. */
  roomFile?: string | null;
  /**
   * How many reverse proxies sit in front and append to X-Forwarded-For. The
   * client address is read that many entries from the right of the header; 0
   * ignores the header and uses the socket address.
   */
  trustedProxies?: number;
  /** The site's public address, if it should not be read from the browser. */
  publicUrl?: string | null;
  log?: (line: string) => void;
}

export interface RunningServer {
  port: number;
  hub: Hub;
  /** Saves rooms, disconnects everyone and stops listening. */
  close(): Promise<void>;
}

/** The client's network address, as seen through `trustedProxies` reverse proxies. */
export function clientAddress(req: IncomingMessage, trustedProxies: number): string {
  const direct = req.socket.remoteAddress ?? 'unknown';
  if (trustedProxies <= 0) return direct;
  const header = req.headers['x-forwarded-for'];
  const hops = (Array.isArray(header) ? header.join(',') : (header ?? ''))
    .split(',')
    .map((hop) => hop.trim())
    .filter((hop) => hop !== '');
  if (hops.length === 0) return direct;
  // Each proxy appends the address it saw, so entries further left than the
  // proxies we trust are whatever the client chose to send.
  return hops[Math.max(0, hops.length - trustedProxies)]!;
}

/**
 * The built client. The production bundle lives at dist/server, next to
 * dist/client; run from source (server/), the build is at ../dist/client.
 */
export function findClientDir(serverDir: string): string {
  const bundled = basename(serverDir) === 'server' && basename(dirname(serverDir)) === 'dist';
  return resolve(serverDir, bundled ? '../client' : '../dist/client');
}

export function startServer(options: ServerOptions): Promise<RunningServer> {
  const log = options.log ?? (() => {});
  const trustedProxies = options.trustedProxies ?? 0;
  const clientDir = options.clientDir ?? findClientDir(import.meta.dirname);
  const hub = new Hub({ roomFile: options.roomFile ?? null, log });

  const health = JSON.stringify({ ok: true, v: PROTOCOL_VERSION, publicUrl: options.publicUrl ?? null });

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === HEALTH_PATH) {
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        // Readable from anywhere, so a site served from another origin can check on (and wake) the server.
        'access-control-allow-origin': '*',
      });
      res.end(health);
      return;
    }
    serveStatic(clientDir, url.pathname, req, res).catch((error: unknown) => {
      log(`static error: ${String(error)}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  // Compression is off: frames are tiny and input latency matters more than bytes.
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_HOST_MESSAGE_BYTES, perMessageDeflate: false });

  server.on('upgrade', (req, rawSocket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== WS_PATH) {
      rawSocket.destroy();
      return;
    }
    sockets.handleUpgrade(req, rawSocket, head, (socket) => hub.attach(socket, clientAddress(req, trustedProxies)));
  });

  return new Promise((resolveStart, rejectStart) => {
    server.once('error', rejectStart);
    server.listen(options.port, options.host, () => {
      server.off('error', rejectStart);
      const { port } = server.address() as AddressInfo;
      resolveStart({
        port,
        hub,
        async close() {
          await hub.close();
          for (const client of sockets.clients) client.terminate();
          sockets.close();
          await new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          });
        },
      });
    });
  });
}

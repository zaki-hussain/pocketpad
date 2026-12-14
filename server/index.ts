// Server entry: one process serving the built website and the WebSocket.
//
// Placeholder wiring only. The room logic (PLAN 2.4 – 2.6) is not here yet: the
// WebSocket accepts a connection and answers every frame with a `not-allowed`
// error. Replace `handleSocket` when the room store is built.

import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { DEFAULT_PORT, HEALTH_PATH, MAX_HOST_MESSAGE_BYTES, WS_PATH } from '../shared/limits.ts';
import type { ErrorMessage } from '../shared/protocol.ts';
import { serveStatic } from './static.ts';

const port = Number(process.env.PORT) || DEFAULT_PORT;
// Hosting platforms need every interface; in development stay on this machine only.
const host = process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const distDir = resolve(import.meta.dirname, '../dist');

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === HEALTH_PATH) {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  void serveStatic(distDir, url.pathname, req, res);
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_HOST_MESSAGE_BYTES });

function handleSocket(socket: WebSocket): void {
  socket.on('message', () => {
    const reply: ErrorMessage = { t: 'error', code: 'not-allowed', detail: 'server not implemented yet' };
    socket.send(JSON.stringify(reply));
  });
}

server.on('upgrade', (req, rawSocket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== WS_PATH) {
    rawSocket.destroy();
    return;
  }
  sockets.handleUpgrade(req, rawSocket, head, handleSocket);
});

server.listen(port, host, () => {
  console.log(`pocketpad server on http://${host}:${port}`);
});

function shutdown(): void {
  for (const client of sockets.clients) client.close(1001);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Serves the built client from one folder. Any path that is not a file gets
// index.html, so /join?code=… and friends load the app.

import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const gzipAsync = promisify(gzip);

/** Text files are sent gzipped to browsers that accept it; fonts and images are already compressed. */
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map']);
/** Smaller than this, compression saves nothing worth a header. */
const MIN_GZIP_BYTES = 1024;

/** Gzipped copies, made on first request and kept while the file is unchanged. The client is a few dozen small files. */
const zipped = new Map<string, { mtimeMs: number; body: Buffer }>();

async function gzipped(file: string): Promise<Buffer | null> {
  const info = await stat(file);
  if (info.size < MIN_GZIP_BYTES) return null;
  const cached = zipped.get(file);
  if (cached && cached.mtimeMs === info.mtimeMs) return cached.body;
  const body = await gzipAsync(await readFile(file), { level: 9 });
  zipped.set(file, { mtimeMs: info.mtimeMs, body });
  return body;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

export async function serveStatic(
  rootDir: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }

  const root = resolve(rootDir);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }

  // Resolve inside the root; anything that escapes it is treated as not a file.
  let file = join(root, normalize(decoded));
  const inside = file === root || file.startsWith(root + sep);
  const index = join(root, 'index.html');
  if (!inside || !(await isFile(file))) {
    // A missing asset is a real 404; anything else is an app route.
    if (extname(decoded) !== '') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    file = index;
    if (!(await isFile(file))) {
      res
        .writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
        .end('The client has not been built yet. Run the build, or use the dev server.');
      return;
    }
  }

  // Vite puts a content hash in everything under /assets/, so those never change.
  const immutable = file.startsWith(join(root, 'assets') + sep);
  const ext = extname(file).toLowerCase();
  const headers: Record<string, string> = {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
  };
  if (COMPRESSIBLE.has(ext)) {
    headers.vary = 'accept-encoding';
    const accepts = String(req.headers['accept-encoding'] ?? '');
    const body = /\bgzip\b/.test(accepts) ? await gzipped(file) : null;
    if (body) {
      headers['content-encoding'] = 'gzip';
      headers['content-length'] = String(body.length);
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

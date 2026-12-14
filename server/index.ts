// Server entry. Everything is configured from the environment:
//
//   PORT             port to listen on (default 3000)
//   HOST             interface (default: all in production, this machine only otherwise)
//   ROOM_FILE        where rooms are mirrored so a restart keeps them; `off` disables it
//                    (default: pocketpad-rooms-<port>.json in the system temp folder)
//   PUBLIC_URL       the site's address, if it should not be read from the browser
//   TRUSTED_PROXIES  reverse proxies in front that append to X-Forwarded-For
//                    (default: 1 in production, 0 otherwise)
//   CLIENT_DIR       folder of the built client (default: found next to the server)

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PORT } from '../shared/limits.ts';
import { startServer } from './app.ts';

const env = process.env;
const production = env.NODE_ENV === 'production';
const port = Number(env.PORT) || DEFAULT_PORT;
// Hosting platforms need every interface; in development stay on this machine only.
const host = env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1');
const roomFile =
  env.ROOM_FILE === 'off' ? null : env.ROOM_FILE || join(tmpdir(), `pocketpad-rooms-${port}.json`);
const trustedProxies = env.TRUSTED_PROXIES !== undefined ? Number(env.TRUSTED_PROXIES) || 0 : production ? 1 : 0;

const log = (line: string): void => console.log(line);

const running = await startServer({
  port,
  host,
  roomFile,
  trustedProxies,
  publicUrl: env.PUBLIC_URL || null,
  ...(env.CLIENT_DIR ? { clientDir: env.CLIENT_DIR } : {}),
  log,
});
log(`pocketpad server on http://${host}:${running.port}`);

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  // Give up waiting after a moment: a hosting platform will not wait long either.
  setTimeout(() => process.exit(0), 3_000).unref();
  running.close().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

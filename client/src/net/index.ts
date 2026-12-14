// Networking (PLAN 2.5, 2.6, 3.5): the reconnecting socket, the saved session,
// clock sync, and the host and phone clients built on them.
//
//   const host = createHostClient();
//   const { code, resumed } = await host.open();
//
//   const phone = createPhoneClient();
//   const back = await phone.rejoinSaved();          // on page load
//   const result = await phone.join(code, 'Sam');    // from the join form

import { HostClient, PhoneClient } from './clients.ts';
import type { ClientOptions } from './clients.ts';
import { toHttpUrl, toWsUrl } from './socket.ts';

export * from './clients.ts';
export * from './socket.ts';

/**
 * Set at build time when the site is served from a different host than the
 * server (for example the site on a static host). Unset means same origin.
 */
function configuredServer(): string | undefined {
  const value: unknown = import.meta.env.VITE_SERVER_URL;
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The server's WebSocket address. */
export function serverWsUrl(): string {
  return toWsUrl(configuredServer());
}

/** An http(s) address on the server; with no path, its health check. */
export function serverHttpUrl(path?: string): string {
  return toHttpUrl(configuredServer(), path);
}

export function createHostClient(options: Partial<ClientOptions> = {}): HostClient {
  return new HostClient({ url: serverWsUrl(), ...options });
}

export function createPhoneClient(options: Partial<ClientOptions> = {}): PhoneClient {
  return new PhoneClient({ url: serverWsUrl(), ...options });
}

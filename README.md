# Pocketpad

https://github.com/user-attachments/assets/973c2951-e29b-4033-9745-58bd1650090e

Party games on one big screen, with phones as controllers. The design is in [PLAN.md](PLAN.md).

## Commands

`npm` is not needed. Run pnpm through corepack: `corepack pnpm <script>`.

| Command | What it does |
|---------|--------------|
| `corepack pnpm install` | Installs dependencies from the lockfile. |
| `corepack pnpm dev` | Server on `127.0.0.1:3000` (restarts on change) and Vite on `localhost:5173`, which proxies `/ws` and `/healthz` to the server. Open port 5173. `PORT` and `VITE_PORT` pick other ports. |
| `corepack pnpm build` | Builds the client into `dist/client` and the server into `dist/server` as plain JavaScript. |
| `corepack pnpm start` | Production: runs the built server, which serves `dist/client` and the WebSocket on `PORT` (default 3000), all interfaces. |
| `corepack pnpm test` | Runs the Vitest suite once. |
| `corepack pnpm typecheck` | Type-checks three projects and reports each: server (Node types), client (DOM types), tests (both). |

## Conventions

- **Imports.** Relative paths with the `.ts` extension, and `import type` for types:
  `import type { RoomSnapshot } from '../shared/protocol.ts';`
  No path aliases. This one form works in Node, Vite and Vitest.
- **Erasable TypeScript only** in every file: no `enum`, no `namespace`, no constructor
  parameter properties. In development the server runs its TypeScript directly through
  `scripts/ts-loader.mjs`, which only strips types.
- **`shared/` is the contract.** Message shapes, controller screens, limits, colours, avatar
  ids, scoring and theme tokens live there and are imported by both sides. Change them there,
  never by redefining a shape locally.
- **Styling.** Every colour, font, radius and duration comes from a token in
  `client/src/design/tokens.css`. The token names are fixed by `shared/theme.ts`.
- **Tests** run in Node. A test that needs a DOM starts with `// @vitest-environment happy-dom`.
- **Dependencies** are already installed for the whole platform. Ask before adding one.

## Deploying

One Node process serves the site and the WebSocket. It needs Node 22 (pinned in
`.node-version`), HTTPS in front, and WebSocket support. Nothing in the build knows the
site's address, so the same build runs on any host or domain.

```
corepack pnpm install --frozen-lockfile --prod=false   # --prod=false: the build needs the dev dependencies
corepack pnpm build
corepack pnpm start                                    # NODE_ENV=production node dist/server/index.js
```

| Variable | Default | Meaning |
|----------|---------|---------|
| `PORT` | `3000` | Port to listen on. |
| `HOST` | all interfaces in production | Set `127.0.0.1` when a proxy on the same machine is in front. |
| `ROOM_FILE` | a file in the system temp folder | Where rooms are mirrored so a restart keeps them. `off` disables it. |
| `TRUSTED_PROXIES` | `1` in production | Reverse proxies in front of the server. `1` for Render or Caddy alone. It must be `2` when Cloudflare's proxy (orange cloud) is also on for the subdomain, or every player appears to come from one address and shares one rate limit. |
| `PUBLIC_URL` | unset | Only reported by `/healthz`. The QR code uses the address in the host's browser. |

`/healthz` answers `{"ok":true,...}`. `/wall.html` is an unlinked test page: the host screen
and simulated phones in one window.

### Render (free web service)

Not yet run on Render.

| Setting | Value |
|---------|-------|
| Runtime | Node |
| Build command | `corepack pnpm install --frozen-lockfile --prod=false && corepack pnpm build` |
| Start command | `node dist/server/index.js` |
| Health check path | `/healthz` |
| Environment | `NODE_ENV=production`, `COREPACK_ENABLE_DOWNLOAD_PROMPT=0`, and `TRUSTED_PROXIES=2` only if Cloudflare's proxy is on |

Render sets `PORT` itself. Add the subdomain under the service's custom domains, then create
the CNAME record it shows in Cloudflare. A deploy restarts the server and its disk, so rooms
in progress are lost: do not deploy during a party.

### A Linux server (Ubuntu or Debian, for example AWS Lightsail)

Not yet run on a real server. Point the subdomain's DNS record at the server (DNS only, grey
cloud), open ports 80 and 443, then:

```
git clone <git-url> pocketpad && cd pocketpad
sudo deploy/setup.sh play.example.com <git-url> main    # Node, Caddy (HTTPS), systemd service, build, start
sudo /opt/pocketpad/deploy/update.sh                    # later: pull, install, build, restart
```

The app lives in `/opt/pocketpad` and runs as the `pocketpad` service
(`systemctl status pocketpad`, `journalctl -u pocketpad`). Rooms are mirrored to
`/var/lib/pocketpad/rooms.json`, so an update does not drop a room in progress.

## Machines with a small file quota

`node_modules`, `dist` and the corepack cache hold thousands of files. On a machine where the
home directory has a file-count quota, run this once before installing:

```
scripts/link-storage.sh            # links them to /var/tmp/$USER-pocketpad
```

It replaces those three folders with symlinks to another disk. If that disk is wiped, run the
script again and reinstall.

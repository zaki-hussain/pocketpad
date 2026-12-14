# Pocketpad

Party games on one big screen, with phones as controllers. The design is in [PLAN.md](PLAN.md).

## Commands

`npm` is not needed. Run pnpm through corepack: `corepack pnpm <script>`.

| Command | What it does |
|---------|--------------|
| `corepack pnpm install` | Installs dependencies from the lockfile. |
| `corepack pnpm dev` | Server on `127.0.0.1:3000` (restarts on change) and Vite on `localhost:5173`, which proxies `/ws` and `/healthz` to the server. Open port 5173. |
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

## Machines with a small file quota

`node_modules`, `dist` and the corepack cache hold thousands of files. On a machine where the
home directory has a file-count quota, run this once before installing:

```
scripts/link-storage.sh            # links them to /var/tmp/$USER-pocketpad
```

It replaces those three folders with symlinks to another disk. If that disk is wiped, run the
script again and reinstall.

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const repoRoot = import.meta.dirname;
// node_modules may be a symlink to another disk (scripts/link-storage.sh); the dev
// server must be allowed to serve font files from wherever it really lives.
const modulesDir = realpathSync(resolve(repoRoot, 'node_modules'));

export default defineConfig({
  root: resolve(repoRoot, 'client'),
  build: {
    // The server bundle goes to dist/server (vite.server.config.ts); see package.json `build`.
    outDir: resolve(repoRoot, 'dist/client'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      // The app, plus the dev wall (/wall.html): an unlinked page with the host
      // and simulated phones side by side, shipped so the deployed site can be
      // tested from one computer.
      input: {
        index: resolve(repoRoot, 'client/index.html'),
        wall: resolve(repoRoot, 'client/wall.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:3000', ws: true },
      '/healthz': 'http://127.0.0.1:3000',
    },
    fs: { allow: [repoRoot, modulesDir] },
  },
});

import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Bundles the server into one plain-JavaScript file, dist/server/index.js, so
// production runs on any Node without a TypeScript loader. `ws` stays an
// ordinary dependency, loaded from node_modules at run time.
const repoRoot = import.meta.dirname;

export default defineConfig({
  root: repoRoot,
  publicDir: false,
  build: {
    ssr: resolve(repoRoot, 'server/index.ts'),
    outDir: resolve(repoRoot, 'dist/server'),
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: {
      external: [...builtinModules, /^node:/, 'ws'],
      output: { format: 'es', entryFileNames: 'index.js' },
    },
  },
});

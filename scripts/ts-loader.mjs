// Lets Node run the server's TypeScript directly:
//
//   node --import ./scripts/ts-loader.mjs server/index.ts
//
// It strips type annotations with amaro, the same engine as Node's built-in
// type stripping, so the rules are the same: erasable syntax only (no enums, no
// parameter properties), `import type` for types, and relative imports written
// with their `.ts` extension. A loader is used instead of the built-in feature
// because some Node builds (Debian and Ubuntu packages) are compiled without it.
import { readFileSync } from 'node:fs';
import module from 'node:module';
import { fileURLToPath } from 'node:url';
import amaro from 'amaro';

const isTypeScript = (url) => url.startsWith('file:') && /\.m?ts$/.test(new URL(url).pathname);

function load(url, context, nextLoad) {
  if (!isTypeScript(url)) return nextLoad(url, context);
  const filename = fileURLToPath(url);
  const { code } = amaro.transformSync(readFileSync(filename, 'utf8'), { mode: 'strip-only', filename });
  // Stripping keeps every line and column in place, so no source map is needed.
  return { format: 'module', source: `${code}\n//# sourceURL=${url}`, shortCircuit: true };
}

if (typeof module.registerHooks === 'function') {
  module.registerHooks({ load });
} else {
  throw new Error('scripts/ts-loader.mjs needs Node 22.15 or newer (module.registerHooks).');
}

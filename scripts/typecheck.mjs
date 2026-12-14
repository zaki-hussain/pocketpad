// Runs every TypeScript project and reports all of them, so a failure in one
// never hides the result of another.
//   server: shared + server, Node types only
//   client: shared + client, DOM types only
//   tests:  everything under tests/, with both Node and DOM types
import { spawnSync } from 'node:child_process';

const projects = ['server', 'client', 'tests'];
let failed = false;
for (const name of projects) {
  const run = spawnSync('tsc', ['-p', `tsconfig.${name}.json`], { stdio: 'inherit', shell: true });
  const ok = run.status === 0;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);

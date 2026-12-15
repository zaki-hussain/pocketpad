import { defineConfig } from 'vitest/config';

// Tests run in Node by default. A test that needs a DOM opts in with a first-line
// comment:  // @vitest-environment happy-dom
export default defineConfig({
  test: {
    // Whole-game simulations take 1-2 s alone and several times that when the
    // machine is busy; the default 5 s made them fail under load.
    testTimeout: 30_000,
    include: ['tests/**/*.test.ts', 'shared/**/*.test.ts', 'server/**/*.test.ts', 'client/src/**/*.test.ts'],
    environment: 'node',
  },
});

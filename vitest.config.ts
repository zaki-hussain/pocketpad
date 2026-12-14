import { defineConfig } from 'vitest/config';

// Tests run in Node by default. A test that needs a DOM opts in with a first-line
// comment:  // @vitest-environment happy-dom
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'shared/**/*.test.ts', 'server/**/*.test.ts', 'client/src/**/*.test.ts'],
    environment: 'node',
  },
});

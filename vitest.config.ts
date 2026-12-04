import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Unit tests live next to the code (src/**/*.test.ts).
    // Headless gameplay scenarios live in tests/sim. Playwright owns tests/e2e.
    // Dev scripts' tests live next to them (scripts/**/*.test.mjs).
    // tests/engines: the Node leg of the cross-engine hash check; its browser legs are Playwright specs (*.spec.ts).
    include: ['src/**/*.test.ts', 'tests/sim/**/*.test.ts', 'tests/engines/**/*.test.ts', 'scripts/**/*.test.mjs'],
    environment: 'node',
  },
});

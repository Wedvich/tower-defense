import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Unit tests live next to the code (src/**/*.test.ts).
    // Headless gameplay scenarios live in tests/sim. Playwright owns tests/e2e.
    include: ['src/**/*.test.ts', 'tests/sim/**/*.test.ts'],
    environment: 'node',
    // Remove once the walking skeleton adds the first tests.
    passWithNoTests: true,
  },
});

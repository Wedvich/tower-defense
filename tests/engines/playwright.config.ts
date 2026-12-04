import { defineConfig, devices } from '@playwright/test';

// Cross-engine determinism check (#496). Run it with
//   pnpm exec playwright test -c tests/engines/playwright.config.ts
// It is neither in `pnpm check` nor in `pnpm test:e2e`; CI runs it as its own job (#497).

// Fixed, so CI and the task brief agree on it. Never reuse a server already on it: that may be another checkout's page.
const PORT = 4408;
const BASE_URL = `http://localhost:${PORT}`;
const CONFIG = 'tests/engines/vite.config.ts';

export default defineConfig({
  testDir: '.',
  // The Node leg (bigmapHash.test.ts) is Vitest's.
  testMatch: '*.spec.ts',
  forbidOnly: !!process.env.CI,
  // A hash mismatch is deterministic; a retry would only repeat it.
  retries: 0,
  // One browser at a time, so the per-engine run times don't compete for the CPU.
  workers: 1,
  timeout: 120_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  outputDir: '../../test-results/engines',
  use: { baseURL: BASE_URL },
  webServer: {
    command: `pnpm exec vite build -c ${CONFIG} && pnpm exec vite preview -c ${CONFIG} --port ${PORT} --strictPort`,
    // Playwright runs the command from this config's directory.
    cwd: '../..',
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
});

import { createHash } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { DEFAULT_VIEWPORT } from './tests/e2e/viewport.ts';

// Each worktree gets its own stable port, so parallel worktrees never share or reuse a preview server.
const PORT_RANGE_START = 4200;
const PORT_RANGE_SIZE = 800;

function portForPath(path: string): number {
  const hash = createHash('sha256').update(path).digest().readUInt32BE(0);
  return PORT_RANGE_START + (hash % PORT_RANGE_SIZE);
}

function resolvePort(): number {
  const override = process.env.E2E_PORT;
  if (override === undefined || override === '') return portForPath(import.meta.dirname);
  const port = Number(override);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`E2E_PORT must be an integer between 1 and 65535, got "${override}"`);
  }
  return port;
}

const PORT = resolvePort();
const BASE_URL = `http://localhost:${PORT}`;

// GitHub's macOS runners give Chromium hardware WebGL through Metal with these flags; without them it falls back to
// SwiftShader. Linux keeps its defaults, so local runs there are unchanged (#382).
const GPU_ARGS = process.platform === 'darwin' ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] : [];

// Config is loaded again in every worker; log once, from the runner process.
if (process.env.TEST_WORKER_INDEX === undefined) console.log(`[e2e] baseURL ${BASE_URL}`);

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // On CI each shard gets its own runner; two SwiftShader pages sharing its cores time out (#319).
  ...(process.env.CI ? { workers: 1 } : {}),
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `pnpm build && pnpm preview --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'chromium',
      // Smaller than Desktop Chrome's 1280×720, so each round trip waits behind cheaper frames (#399). See viewport.ts.
      use: { ...devices['Desktop Chrome'], viewport: DEFAULT_VIEWPORT, launchOptions: { args: GPU_ARGS } },
    },
  ],
});

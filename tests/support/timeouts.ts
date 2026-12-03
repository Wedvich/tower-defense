/**
 * Per-test (or per-hook) timeout for a Vitest test that plays a long deterministic game, passed as
 * `it(name, fn, LONG_TEST_TIMEOUT_MS)` or `beforeAll(fn, LONG_TEST_TIMEOUT_MS)` instead of raising the global 5 s.
 * Their work is fixed by the game they play, so their wall-clock time grows with machine load, not with game logic:
 * over 1 s in an unloaded `pnpm test`, and past 5 s while other sessions' test and e2e runs share the machine (#350). 30 s keeps them inside it under that load while a hang still fails in seconds, not minutes.
 * Lives in `tests/support/` so unit tests (`src/**`), scenarios (`tests/sim/`) and script tests (`scripts/**`) share one value.
 */
export const LONG_TEST_TIMEOUT_MS = 30_000;

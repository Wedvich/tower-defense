/**
 * Timeout for a scenario that plays a whole ten-minute game (36,000 ticks), passed per test or hook instead of raising
 * Vitest's global 5 s. Stepping is nearly all their cost and can't shrink without playing fewer ticks: about 1 s of CPU
 * per world alone, 2–4 s in a full parallel `pnpm test`, and up to 9 s for two worlds when other sessions load the
 * machine (#350). 20 s keeps them well inside it under that load while a hang still fails in seconds, not minutes.
 */
export const TEN_MINUTE_GAME_TIMEOUT_MS = 20_000;

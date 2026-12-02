import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The checker `pnpm typecheck` uses. Called by path: the `typescript6` alias also links a `tsc` into node_modules/.bin. */
export const tsc7 = join(repo, 'node_modules/typescript/bin/tsc');
/** TS 6, pinned only for traces: TS 7 writes them per checker (types_0..3.json), which typeslayer doesn't read. */
export const tsc6 = join(repo, 'node_modules/typescript6/bin/tsc');
export const oxlint = join(repo, 'node_modules/oxlint/bin/oxlint');

/**
 * The tsconfig projects `pnpm typecheck` builds, from the root tsconfig.json's references, so a new project is
 * measured without editing these scripts.
 * @returns {string[]} file names like `tsconfig.sim.json`
 */
export function tsconfigProjects() {
  const root = readFileSync(join(repo, 'tsconfig.json'), 'utf8');
  return [...root.matchAll(/"path":\s*"\.\/([^"]+)"/g)].map((m) => m[1] ?? '');
}

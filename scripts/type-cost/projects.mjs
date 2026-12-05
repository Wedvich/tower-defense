import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDiagnostics } from './analyze.mjs';

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * The checker `pnpm typecheck` uses in a checkout. Called by path: the `typescript6` alias also links a `tsc` into
 * node_modules/.bin.
 * @param {string} root checkout to take it from
 * @returns {string}
 */
export function tsc7In(root) {
  return join(root, 'node_modules/typescript/bin/tsc');
}

export const tsc7 = tsc7In(repo);
/** TS 6, pinned only for traces: TS 7 writes them per checker (types_0..3.json), which typeslayer doesn't read. */
export const tsc6 = join(repo, 'node_modules/typescript6/bin/tsc');
export const oxlint = join(repo, 'node_modules/oxlint/bin/oxlint');

/**
 * The tsconfig projects `pnpm typecheck` builds, from the root tsconfig.json's references, so a new project is
 * measured without editing these scripts.
 * @param {string} [root] checkout to read them from
 * @returns {string[]} file names like `tsconfig.sim.json`
 */
export function tsconfigProjects(root = repo) {
  const config = readFileSync(join(root, 'tsconfig.json'), 'utf8');
  return [...config.matchAll(/"path":\s*"\.\/([^"]+)"/g)].map((m) => m[1] ?? '');
}

/**
 * Runs a checkout's own TS 7 on each of its projects with --extendedDiagnostics. Another checkout (the Type cost job's
 * base) is measured with its own compiler and projects, so a TypeScript upgrade shows up as a change.
 * @param {string} root
 * @param {{ singleThreaded: boolean }} options
 * @returns {({ project: string } & Record<string, number>)[]}
 */
export function measureProjects(root, { singleThreaded }) {
  return tsconfigProjects(root).map((project) => {
    const args = [tsc7In(root), '-p', project, '--extendedDiagnostics', ...(singleThreaded ? ['--singleThreaded'] : [])];
    // Type errors exit non-zero but still print the numbers.
    const run = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
    const stats = parseDiagnostics(run.stdout);
    if (stats['types'] === undefined) {
      process.stderr.write(run.stdout + run.stderr);
      throw new Error(`tsc printed no diagnostics for ${project} in ${root}`);
    }
    return { project, ...stats };
  });
}

#!/usr/bin/env node
/**
 * `pnpm typecheck:stats` (#326): what the type check and the type-aware lint cost. Runs TS 7 on each tsconfig project
 * with --extendedDiagnostics, then oxlint with per-rule timings. See docs/TYPE-COST.md for how to read it.
 *
 *   pnpm typecheck:stats                     # as `pnpm typecheck` runs (TS 7's default 4 checkers)
 *   pnpm typecheck:stats --single-threaded   # one checker: type and instantiation counts don't depend on how
 *                                            # files are split across checkers (use these to compare PRs)
 *
 * CI's Type cost job compares the single-threaded counts with the PR's base: see compare.mjs.
 */
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { measureProjects, oxlint, repo, tsc7 } from './projects.mjs';

const LINT_RULES_SHOWN = 15;

const { values } = parseArgs({ options: { 'single-threaded': { type: 'boolean', default: false } } });

const rows = measureProjects(repo, { singleThreaded: values['single-threaded'] });

const version = spawnSync(process.execPath, [tsc7, '--version'], { encoding: 'utf8' }).stdout.trim();
console.log(`Type check: ${version}${values['single-threaded'] ? ', single-threaded' : ''}\n`);
console.table(
  Object.fromEntries(
    rows.map((r) => [
      r.project,
      {
        files: r.files,
        types: r.types,
        instantiations: r.instantiations,
        'memory MB': Math.round((r.memoryKb ?? 0) / 1024),
        'check s': r.checkSeconds,
        'total s': r.totalSeconds,
      },
    ]),
  ),
);

// oxlint picks a silent reporter when it detects an agent, and only the default one prints the timings table.
const lint = spawnSync(process.execPath, [oxlint, '-f', 'default', '--debug=timings'], { cwd: repo, encoding: 'utf8' });
const lines = lint.stdout.split('\n');
const header = lines.findIndex((line) => line.startsWith('Rule timings'));
if (header === -1) {
  process.stderr.write(lint.stdout + lint.stderr);
  throw new Error('oxlint printed no rule timings');
}
const summary = lines.slice(0, header).filter((line) => line.trim() !== '');
const table = lines.slice(header + 1).filter((line) => line.trim() !== '');
// Header and divider, then rules slowest first.
const shown = table.slice(0, 2 + LINT_RULES_SHOWN);
console.log(`\nLint: ${summary.at(-1) ?? ''}\n`);
console.log(shown.join('\n'));
if (table.length > shown.length) console.log(`(${table.length - shown.length} faster rules not shown)`);

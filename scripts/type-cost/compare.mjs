#!/usr/bin/env node
/**
 * `pnpm typecheck:compare --base <dir>` (#534): CI's Type cost job. Measures the single-threaded type and instantiation
 * counts (as `pnpm typecheck:stats --single-threaded` does) in this checkout and in an installed checkout of the base,
 * and exits 1 if a project grew past TYPE_COST_LIMITS. See docs/TYPE-COST.md.
 *
 *   --base <dir>   checkout of the base commit, with `pnpm install` run in it
 *   --accepted     the PR has the `type-cost:accepted` label: report growth past the limits, but pass
 *
 * Writes the before/after table to $GITHUB_STEP_SUMMARY when set, and each failing count as an `::error::` line.
 */
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compareCounts, describeChange, typeCostReport, typeCostVerdict } from './analyze.mjs';
import { measureProjects, repo } from './projects.mjs';

const { values } = parseArgs({
  options: { base: { type: 'string' }, accepted: { type: 'boolean', default: false } },
});
if (values.base === undefined) throw new Error('--base <dir> is required: a checkout of the base commit, installed');

const base = measureProjects(resolve(values.base), { singleThreaded: true });
const head = measureProjects(repo, { singleThreaded: true });
const changes = compareCounts(base, head);
const verdict = typeCostVerdict(changes, { accepted: values.accepted });
const report = typeCostReport(changes, verdict);

console.log(report);
const summary = process.env['GITHUB_STEP_SUMMARY'];
if (summary) appendFileSync(summary, report);

const level = verdict.status === 'fail' ? 'error' : 'warning';
for (const change of verdict.over) {
  const note = verdict.status === 'overridden' ? ' (overridden by type-cost:accepted)' : '';
  console.log(`::${level} title=Type cost::${describeChange(change)}, over the limit${note}`);
}
if (verdict.status === 'fail') process.exitCode = 1;

#!/usr/bin/env node
/**
 * `pnpm typecheck:trace` (#326): writes a type-checker trace (trace.json + types.json) for each tsconfig project into
 * type-traces/<project>/, prints the slowest files and checker hot spots, and how to open the traces in typeslayer.
 * See docs/TYPE-COST.md.
 *
 * Uses TS 6 (the `typescript6` devDependency), not the TS 7 that `pnpm typecheck` runs: TS 7 splits its trace across
 * checkers (types_0..3.json), which typeslayer and @typescript/analyze-trace don't read. Times are TS 6's, several
 * times slower than TS 7's; compare spans with each other, not with `pnpm typecheck:stats`.
 *
 *   pnpm typecheck:trace          # top 5 hot spots
 *   pnpm typecheck:trace --top 10
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { fileCheckTimes, hotSpots, lineAndColumn, typeLabel } from './analyze.mjs';
import { repo, tsc6, tsconfigProjects } from './projects.mjs';

const OUT_DIR = 'type-traces';
// A bigger young generation means fewer GC pauses landing inside random checker spans and posing as hot spots.
const NODE_FLAGS = ['--max-semi-space-size=128'];

const { values } = parseArgs({ options: { top: { type: 'string', default: '5' } } });
const top = Number(values.top);

const outDir = join(repo, OUT_DIR);
rmSync(outDir, { recursive: true, force: true });

/** @type {{ project: string, spot: import('./analyze.mjs').HotSpot, types: Map<number, import('./analyze.mjs').TraceType> }[]} */
const allSpots = [];
/** @type {{ project: string, path: string, ms: number }[]} */
const allFiles = [];

for (const project of tsconfigProjects()) {
  const name = project.replace(/^tsconfig\.|\.json$/g, '');
  const dir = join(outDir, name);
  // Type errors exit non-zero but still write the trace.
  const args = [...NODE_FLAGS, tsc6, '-p', project, '--generateTrace', dir];
  const run = spawnSync(process.execPath, args, { cwd: repo, encoding: 'utf8' });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) process.stderr.write(`${project}: tsc reported errors; the trace is still written.\n`);

  /** @type {import('./analyze.mjs').TraceEvent[]} */
  const events = JSON.parse(readFileSync(join(dir, 'trace.json'), 'utf8'));
  /** @type {import('./analyze.mjs').TraceType[]} */
  const typeList = JSON.parse(readFileSync(join(dir, 'types.json'), 'utf8'));
  const types = new Map(typeList.map((t) => [t.id, t]));
  for (const spot of hotSpots(events, top)) allSpots.push({ project: name, spot, types });
  for (const file of fileCheckTimes(events).slice(0, top)) allFiles.push({ project: name, ...file });
}

console.log(`Traces (TS 6) in ${outDir}/<project>/{trace,types}.json\n`);

console.log(`Slowest files to check:`);
for (const f of allFiles.sort((a, b) => b.ms - a.ms).slice(0, top)) {
  console.log(`  ${f.ms.toFixed(1).padStart(7)} ms  ${shortPath(f.path)}  [${f.project}]`);
}

console.log(`\nHot spots (slowest checker spans, nested ones folded in):`);
for (const { project, spot, types } of allSpots.sort((a, b) => b.spot.ms - a.spot.ms).slice(0, top)) {
  const { line, column } = lineAndColumn(readFileSync(spot.path, 'utf8'), spot.pos);
  console.log(`  ${spot.ms.toFixed(1).padStart(7)} ms  ${shortPath(spot.path)}:${line}:${column}  ${spot.name}  [${project}]`);
  if (spot.relation === undefined) continue;
  const source = shortType(types.get(spot.relation.sourceId), types);
  const target = shortType(types.get(spot.relation.targetId), types);
  console.log(`             ${spot.relation.ms.toFixed(1)} ms relating ${source} to ${target}`);
}

console.log(`
Open in typeslayer:   pnpm typeslayer
  then Raw Data | trace.json | Upload, pick ${OUT_DIR}/<project>/trace.json,
  and Regenerate analyze-trace.json and type-graph.json.
Without typeslayer:   pnpm dlx @typescript/analyze-trace@0.11.1 ${OUT_DIR}/<project> --skipMillis 5 --forceMillis 20
Details: docs/TYPE-COST.md`);

/** Repo-relative, and dependency paths from their package down (drops node_modules/.pnpm/<pkg>@<ver>/). */
function shortPath(path) {
  const inModules = path.lastIndexOf('node_modules/');
  return inModules === -1 ? relative(repo, path) : path.slice(inModules + 'node_modules/'.length);
}

/**
 * @param {import('./analyze.mjs').TraceType | undefined} type
 * @param {Map<number, import('./analyze.mjs').TraceType>} types
 */
function shortType(type, types) {
  const lookup = (/** @type {number} */ id) => types.get(id);
  if (type?.firstDeclaration === undefined) return typeLabel(type, lookup);
  const firstDeclaration = { ...type.firstDeclaration, path: shortPath(type.firstDeclaration.path) };
  return typeLabel({ ...type, firstDeclaration }, lookup);
}

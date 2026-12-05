# Type-check cost

Fast type checking keeps the development loop fast for every agent. This runbook is how to see what the type checker and the type-aware lint spend their time and memory on, and how to make that cheaper without touching the game.

## The rule

**Type-level fixes only.** Never change runtime code's shape, data layout or hot loops to make the checker faster. A fix here adds or changes annotations, type aliases, interfaces, generics or `satisfies` clauses, and the emitted JavaScript stays the same. If the only fix you can find would change runtime behaviour or performance (a different data structure, splitting a hot function, replacing typed arrays), don't make it: open an issue for the role that owns that code, with the numbers.

## When to run it

- The "Type cost" CI job failed on your PR (see below).
- `pnpm typecheck` or `pnpm lint` takes noticeably longer after a PR than before it.
- A file is slow in the editor: completions or errors lag after you type.
- You're adding a type that does real work: a recursive, conditional or mapped type, or a big `as const` table.

## The scripts

| Command | What it does | Cost |
|---|---|---|
| `pnpm typecheck:stats` | TS 7 with `--extendedDiagnostics` on each tsconfig project, then oxlint's per-rule timings. | About as long as `pnpm typecheck` plus `pnpm lint`. |
| `pnpm typecheck:stats --single-threaded` | The same with one checker, for counts you can compare across PRs (see below). | About twice that. |
| `pnpm typecheck:compare --base <dir>` | The "Type cost" CI job: single-threaded counts here and in `<dir>`, a checkout of the base with `pnpm install` run in it, compared against the limits below. | About 5 s. |
| `pnpm typecheck:trace` | A type-checker trace per project with TS 6, the slowest files and hot spots, and how to open the traces. `--top N` for more than 5. | About 10 s. |

The projects are the references in `tsconfig.json`; a new one is picked up without editing the scripts. Traces go to `type-traces/<project>/{trace,types}.json`, gitignored and replaced on every run.

### Why traces use TS 6

`pnpm typecheck` runs TS 7. TS 7 writes traces too, but splits them per checker (`types_0.json` to `types_3.json`), and typeslayer and `@typescript/analyze-trace` read only the single `types.json` that the JavaScript compiler writes. So `package.json` has a second compiler, `typescript6` (`npm:typescript@6.0.3`), used only by `pnpm typecheck:trace`. TS 6 checks the same rules as TS 7, so its traces show the same expensive types, but its times are several times slower: compare spans in a trace with each other, never with `pnpm typecheck:stats`.

Both packages ship a `tsc` binary. pnpm links the newer one into `node_modules/.bin`, so `pnpm exec tsc` and `pnpm typecheck` stay on TS 7, and the scripts call each compiler by its package path anyway. The alias also links TS 6's `tsserver` into `node_modules/.bin`; don't point an editor at it (see `README.md`, "Editors and language servers"). Drop the alias once TS 7 writes traces that typeslayer reads.

## Reading `pnpm typecheck:stats`

```
│ (index)            │ files │ types │ instantiations │ memory MB │ check s │ total s │
│ tsconfig.node.json │ 1397  │ 83667 │ 110359         │ 262       │ 0.204   │ 0.301   │
```

- **instantiations** is the number to watch. It counts every time the checker filled in a generic with concrete types. It's deterministic, so it compares across machines and runs, and a pattern that's expensive shows up as a jump here first, often 10× or more for one change.
- **types** is the number of distinct types the checker built. Also deterministic. It grows roughly with the code; a jump much bigger than the code added means a type is being expanded rather than referenced (big literal tables, unions crossed with unions).
- **check s** is the time that matters to you, but it's noisy: compare runs on the same machine, back to back, and ignore differences under ~20%.
- **memory MB** matters only if it climbs toward the machine's limit; it tracks types.
- **files** counts library declaration files too. `tsconfig.node.json` is the largest because it checks tests against Node, DOM and Three.js types together.

TS 7 runs 4 checkers by default and splits the files between them, and each checker builds its own copy of shared types. So the default counts are higher than single-threaded ones and move when files are added or reordered, even when no type got more expensive. To compare a PR against `main`, use `--single-threaded` on both.

The lint table lists each rule's time, slowest first. Times are summed over all lint threads, so they can add up to more than the "Finished in" wall time. Rules marked `type-aware` run through tsgolint, which builds its own TS 7 program; `typescript/no-floating-promises` leads because it asks for the type of every call expression. A rule that jumps after a PR usually means the PR made some type much more expensive to compute, which the typecheck numbers will show too. Switching a rule off for speed is a lint config change: open an `architecture` issue.

## The Type cost CI job

Every PR runs a "Type cost" job (`.github/workflows/type-cost.yml`). It measures the single-threaded type and instantiation counts of each project on the PR's merge commit and on its base, each with its own TypeScript, and fails if any project's types or instantiations grow by **more than 25% and by more than 2,000**. Both must hold: the share scales with the code, and the floor keeps a small project like sim from tripping on ordinary additions. A new or removed project is listed but never fails. Its job summary has the before and after table, and each failing count gets an error naming the project, the metric, both counts and the change. It measures counts only, never times, so it is deterministic. Calibrated on #326: none of 22 merges before it would have tripped it, and a real blow-up is usually 2× to 10×.

When it fails:

1. Find the type with **Finding the expensive type** below and make a type-level fix (see **The rule**).
2. If the growth is expected (a big data table, a TypeScript or `@types` upgrade, which moves the counts by itself), the tech lead says why on the PR and adds the `type-cost:accepted` label. Any label change re-runs the job; with the label it passes and its summary says it was overridden. Removing the label makes it fail again. To change the verdict, add or remove the label: don't use "Re-run jobs" on an old run, which replays that run's event with its old labels.

If tsc prints no `Types` or `Instantiations` count for a project on either side (say a TypeScript release renames the line), the job fails with an error naming the side, project and metric, label or not. Fix the label in `STAT_LABELS` (`scripts/type-cost/analyze.mjs`).

To reproduce it locally, put a checkout of the base somewhere, install it, and point the script at it:

```sh
git worktree add --detach ../td-base origin/main && pnpm --dir ../td-base install
pnpm typecheck:compare --base ../td-base
```

## Finding the expensive type

1. Run `pnpm typecheck:trace`. It prints:
   - the slowest files to check, per project;
   - the hot spots: the slowest checker spans, pointed at the innermost expression that holds the time, with the slowest type comparison inside each (`relating A to B`).
2. Run it two or three times. A hot spot in every run is real; one that shows up once is a garbage-collection pause that landed in that span. Spans under ~10 ms are noise in a project this size.
3. Open the line it points at. The `relating` line usually names the culprit type and where it's declared.
4. For more, open the trace in typeslayer or `@typescript/analyze-trace` (below).

Two things that look like costs and usually aren't:

- **The first file pays for shared work.** The checker caches what it learns about a library type (its variance, its members) the first time it needs it. Whichever file needs it first carries that cost in the trace; moving the code just moves the cost. If a hot spot relates two library types (lib, Three.js, Vitest), it's almost always this, and it's paid once per check.
- **The same file in several projects.** `src/sim` is checked by all three projects, so it shows up three times. That's by design (`docs/ARCHITECTURE.md`, "Layers").

### typeslayer

[typeslayer](https://github.com/dimitropoulos/typeslayer) is a desktop app with a treemap of where check time goes, a type graph and Perfetto and speedscope views of the trace.

```sh
pnpm typeslayer
```

This runs `pnpm dlx typeslayer@0.1.32`: pinned, cached by pnpm after the first run, and not a devDependency, because its install step fetches a desktop binary that every `pnpm install` (and CI) would download for nothing. In the app, go to **Raw Data | trace.json**, **Upload** `type-traces/<project>/trace.json` (it finds the `types.json` next to it), then **Regenerate** both **analyze-trace.json** and **type-graph.json**. typeslayer can also run the compiler itself from its Setup page, but it would pick up TS 7, which doesn't write the trace it reads; use the uploaded traces.

It runs on:

- **Windows x64.**
- **macOS on Apple silicon.** Not on Intel Macs.
- **Linux x64** with glibc 2.39 or later, WebKitGTK 4.1 (`libwebkit2gtk-4.1-0` on Debian and Ubuntu) and a desktop to show its window. Under WSL that means WSLg. Not on Linux arm64.

Agents in a terminal can't use it: use the plain-JSON route.

### Without typeslayer

```sh
pnpm dlx @typescript/analyze-trace@0.11.1 type-traces/app --skipMillis 5 --forceMillis 20
```

prints a tree of the slow spans, down to the type comparisons, with each type's name and declaration. The defaults (`--skipMillis 100`) hide everything in a project as small as this one, so lower them. For a single type id from a `relating` line or the tree, look it up in `type-traces/<project>/types.json`: each entry has the type's name, its type arguments' ids and where it's declared.

## Expensive patterns and the cheap fix

| Pattern | Why it costs | Type-level fix |
|---|---|---|
| A big `as const` table (map data, wave lists, stat tables) | Every element becomes its own literal type, and every use compares them one by one. | Annotate the table with its interface (`const regions: readonly RegionData[] = [...]`) or use `satisfies` on a widened type. Same runtime array. |
| Union compared against union (`A \| B \| ... ` to `X \| Y \| ...`) | Assignability tries every pair. | Give the union a name and compare against the name; use a discriminated union so the checker can pick the member by its tag. |
| Intersections built inline (`A & B & C`) in many places | Each one is re-normalized where it's used. | `interface ABC extends A, B, C {}`: interfaces are cached by name. |
| Large inferred return types on exported functions | Every caller re-derives the type. | Explicit return type on the export. |
| Recursive conditional or mapped types (`DeepReadonly<T>`, path types over big objects) | Instantiated once per distinct `T`, nested; the instantiation count explodes. | A shallow type, or a plain interface written out. Keep recursion off hot types. |
| Generic calls the checker has to infer through overloads (event maps, `vi.fn`, Three.js generics) | Inference tries each overload with each candidate. | Pass the type arguments explicitly or annotate the variable the result goes into. |
| Template literal types crossed with unions (`` `${Dir}-${State}` ``) | The result has every combination as a member. | Keep the inputs small, or use `string` with a branded type where the set is large. |

None of these changes the emitted JavaScript. If a fix would, see **The rule** above.

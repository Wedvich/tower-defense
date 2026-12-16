# Workflow

How Martin and the agent team work together. GitHub issues and pull requests are the only coordination channel: if it isn't in an issue, a PR or this repo, the other agents can't see it.

## The team

| Role | Role file | Owns | Long-lived? |
|---|---|---|---|
| PM | `.claude/agents/pm.md` | Issues, labels, the status board, dispatching work, `.claude/agents/` | Yes, but restartable at any time |
| Gameplay dev | `.claude/agents/gameplay-dev.md` | `src/sim/`, `src/render/` (except `models/`, `effects/`), `src/main.ts`, `src/driver.ts`, `src/debug.ts`, `src/session.ts`, `package.json`, `pnpm-lock.yaml` | No, one session per issue |
| UI dev | `.claude/agents/ui-dev.md` | `src/ui/` | No, one session per issue |
| Artist | `.claude/agents/artist.md` | `src/render/models/`, `src/render/effects/`, `assets/`, `public/` | No, one session per issue |
| QA | `.claude/agents/qa.md` | `tests/`, `playwright.config.ts`, `vitest.config.ts` | No, one session per PR or issue |
| Tech lead | `.claude/agents/tech-lead.md` | `docs/ARCHITECTURE.md` and `docs/architecture/`, `.oxlintrc.json`, `tsconfig*.json`; dev tooling: `vite.config.ts`, `index.html`, `.nvmrc`, `.gitignore`, `scripts/`, `.github/`; project docs: `README.md`, `CLAUDE.md`, `docs/WORKFLOW.md` | No, one session per PR or issue |
| Playtester | `.claude/agents/playtester.md` | Nothing in the repo. Each run leaves one `playtest` issue and screenshots on a `screenshots/playtest-<slug>` branch. | No, one session per run |

Martin is the product owner and game designer. He files ideas, answers questions, and merges PRs the PM can't (see the issue lifecycle).

All agents act through Martin's GitHub account, so **every comment starts with the role in brackets**, for example `**[QA]** All acceptance criteria pass.` That keeps threads readable.

## Labels

| Label | Meaning |
|---|---|
| `inbox` | New input from Martin. The PM triages it. |
| `epic` | A triaged request that has been broken into tasks. |
| `task` | One unit of work: one role, one branch, one PR. |
| `bug` | Something is broken. The PM triages it like `inbox`. |
| `architecture` | A proposal to change `docs/ARCHITECTURE.md`, its area docs in `docs/architecture/`, or the enforced rules. |
| `status-board` | The pinned issue where the PM keeps the project status. |
| `role:gameplay`, `role:ui`, `role:art`, `role:qa`, `role:tech-lead` | Which role does the task. There is no `role:playtester`: the playtester never takes a task (see "Playtests"). |
| `playtest` | A playtest report from the playtester. The PM routes its findings (see "Playtests"). |
| `status:ready` | Dependencies done; can be picked up. Only the PM sets this. |
| `status:in-progress` | A worker is on it. |
| `status:review` | A PR is open and waiting for review and QA. |
| `status:blocked` | Waiting on something; the issue says what. |
| `needs:martin` | Waiting for a decision from Martin. |
| `reviewer:approved`, `qa:passed`, `changes-requested` | Review outcomes on PRs. |
| `gate:light` | A light PR: one tech-lead review, no QA pass (see the issue lifecycle). Only the PM sets this. |
| `type-cost:accepted` | The PR's type-count growth is expected, so the "Type cost" CI job passes (see `docs/TYPE-COST.md`). Only the tech lead sets this, with a comment saying why. |

GitHub won't let an account approve its own PR, and every agent shares Martin's account. So review outcomes are labels plus a comment, not GitHub reviews.

## Issue lifecycle

1. **Martin files** an issue with the `inbox` template: what he wants, in his own words.
2. **The PM triages** it: asks clarifying questions on the issue if needed (label `needs:martin`), then breaks it into `task` issues and relabels the original as `epic`. Each task is a sub-issue of its epic: the PM creates it with `gh issue create --parent <epic>`, or links it later with `gh issue edit <task> --parent <epic>`. A task that serves several epics has one parent; the other epics link it from their body.
3. **Each task** gets one `role:*` label and either `status:ready` or `status:blocked` (with "Depends on #N").
4. **The PM dispatches** ready tasks (see "Starting agents"). The worker sets `status:in-progress` when it starts.
5. **The worker** branches, builds, runs `pnpm check`, opens a PR with `Closes #N`, and moves the issue to `status:review`.
6. **The tech lead and QA** check the PR. Each adds its label (`reviewer:approved`, `qa:passed`) or `changes-requested` with specifics. A **light** PR gets one gate instead: a PR is light if every changed file is Markdown, or if additions + deletions are 50 or fewer (tests included). The PM labels it `gate:light` when it dispatches the review. A tech-lead session that didn't write it reviews it and also checks the issue's acceptance criteria against the diff, CI and any screenshots in the PR; there is no QA pass. On every PR the tech-lead reviewer also checks the docs: the PR leaves no doc text its change made false, and its doc edits in other lanes change no rule's meaning (see "Docs in other lanes"). If a light PR stops being light (it has a non-Markdown file and more than 50 changed lines), the PM removes the label and dispatches QA as usual.
7. **Changes requested:** the PM dispatches the same role again on the same branch to address the comments.
8. **Both approved and CI green** (or, on a `gate:light` PR, `reviewer:approved` and CI green): the PM merges, unless the issue or PR says Martin merges it himself. Merging closes the task. The epic's sub-issue progress updates by itself. The PM dispatches whatever the task unblocked, and closes the epic when its last sub-issue closes, unless Martin keeps it open.

The PM merges only with `reviewer:approved`, `qa:passed` and green CI, or on a `gate:light` PR with `reviewer:approved` and green CI. It never merges a PR without those labels or one Martin has kept for himself. Rule-doc PRs also follow "Rule docs", and the PM's gate-file check (`.github/`, `playwright.config.ts`, `tests/e2e/viewport.ts`) still applies to light PRs: if one of them changed on `main` since the branch's merge base, the PM updates the branch from `main` and waits for CI to pass again before merging. Martin can still merge anything.

**Rule docs.** `CLAUDE.md`, `docs/WORKFLOW.md` and the architecture docs (`docs/ARCHITECTURE.md` and its area docs in `docs/architecture/`) hold the rules. A PR that changes one has a **"Meaning changes"** section in its description: each rule whose meaning changes, or "None". The reviewer checks that the list is complete. With "None", the PR merges on its normal gate without Martin; otherwise it needs Martin's OK. New rules and `architecture` issues still go to Martin.

## Task anatomy

The PM writes tasks with the `task` template structure:

- **Parent:** the epic, `#N`, also set as the task's GitHub parent (sub-issue)
- **Goal:** one or two sentences on what and why
- **Acceptance criteria:** a checklist QA can verify, each item observable (a test, a screenshot, a selector value)
- **Out of scope:** what not to do, so the worker doesn't wander
- **Depends on:** `#N`, or "none"
- **Notes:** asset ids, commands, events or components involved, the area docs in `docs/architecture/` the task needs beyond the worker's defaults, anything the worker needs

Good tasks fit in one PR (roughly under 400 changed lines), touch only one role's directories (except the tests the change breaks and doc text it makes false, see "Tests in other lanes" and "Docs in other lanes"), and are vertical: each one leaves the game working.

## Branches, commits and PRs

- Branch: `<issue>-<slug>` from `origin/main`, for example `14-enemy-spawning`.
- Commits: imperative mood, issue reference: `Add PathMovement system (#14)`.
- PR title: same style as commits. Body follows the PR template: `Closes #N`, what changed, how it was tested, and how to see it (`pnpm dev`, then `?debug=1&seed=1`).
- `pnpm check` must pass before opening a PR. CI runs it again plus the Playwright suite.
- **Type-check cost.** If a PR makes `pnpm typecheck` or `pnpm lint` noticeably slower, or a file lags in the editor, follow [`docs/TYPE-COST.md`](TYPE-COST.md): `pnpm typecheck:stats` for the numbers, `pnpm typecheck:trace` for the expensive types. Fixes there are type-level only.
- Pushing and merging: `CLAUDE.md` hard rule 6.
- **Screenshots.** Push PR images to a `screenshots/<issue>` branch and link them from the PR as `https://github.com/Wedvich/tower-defense/blob/screenshots/<issue>/<file>?raw=true`. Never delete these branches: merged PRs link to them. Playtest screenshots go to `screenshots/playtest-<slug>` branches instead, linked the same way from the `playtest` issue, and are kept too.
- **Running tests.** The machines are shared by several sessions. `pnpm check` and `pnpm test` run whenever a session needs them; they don't wait for other runs on the machine. Local Playwright (`pnpm test:e2e`) and perf bench runs go one at a time per machine. Before starting one, wait for a free slot with this loop, alone in its own shell call and never chained with the test command (chained, the loop can match its own shell):
  ```sh
  while pgrep -f '^[^ ]*node .*(playwright/lib|@playwright/test/cli|bench/run)' >/dev/null; do sleep 15; done
  ```
  The bench keeps its own lock in `run.mjs` as well. Nobody waits for the load average to drop before any run. Any measurement (bench numbers, test timings) records the 1-minute load average it ran under. If no bench slot is free within about 15 minutes, say so on the issue and use CI's numbers where CI runs that measurement, instead of waiting longer.
- **Waiting for CI.** After pushing to a PR, wait for CI with your runtime's GitHub watcher if it has one (Séance's `watch_github`, with `head` set to the sha you pushed), otherwise run `gh pr checks <n> --repo Wedvich/tower-defense --watch -i 30 --fail-fast` in the background, and end your turn. If CI fails, fix it, push, and wait again. Never poll GitHub faster than every 30 s. A PR isn't done until CI is green. Don't ask the watcher to wake you on PR comments (`watch_github`'s `comments`), in any role: every role posts as the same account, which the watcher never counts, so review verdicts would never wake you, and comments from other accounts are untrusted (`CLAUDE.md`, rule 8). Review reaches a worker as labels, through the PM.

## Tests in other lanes

A PR fixes the tests its own change breaks, in any lane: `**/*.test.ts` and `**/*.test.mjs` anywhere, and everything under `tests/` (including e2e helpers such as probes and fixtures).

- Allowed: following the intended change (new positions, renamed selectors, re-pinned numbers the change is meant to move).
- Not allowed: loosening an assertion, adding a skip, raising a timeout, or deleting a test to get green. If keeping a test's intent needs a judgement call, for example its premise no longer holds, ask on the issue.
- Production code in another lane still needs a task for that role.
- The PR body gets a **"Tests in other lanes"** section: each such file and why it changed.
- QA, the owner of `tests/`, checks that each of those changes keeps its test's intent: the QA verifier on a full-gate PR, the tech-lead reviewer on a `gate:light` PR.

## Docs in other lanes

A PR whose change makes doc text false updates that text in the same PR, in any doc. Examples: a "Still ahead of the code" entry that has now landed, a placeholder note whose real asset is now registered, a status line, a renamed symbol. That's part of the change, not a drive-by.

- Allowed: only text the PR's own change made false.
- Not allowed: changing a rule's meaning. If the fix needs one, ask on the issue.
- A rule-doc edit still gets its "Meaning changes" section (see "Rule docs").

## Starting agents

Every worker runs in its own git worktree, so parallel workers never share a checkout:

```sh
git fetch origin
git worktree add ../tower-defense-14 -b 14-enemy-spawning origin/main
cd ../tower-defense-14 && pnpm install
claude --agent gameplay-dev "Work on issue #14"
```

For review and QA, check out the PR branch instead (`gh pr checkout <n>` inside a fresh worktree) and start `tech-lead` or `qa` with "Review PR #<n>".

When the PM ends a worker's session, it also removes that worker's worktree (`git worktree remove ../tower-defense-14`) and stops any server the worker left running (a `pnpm dev` or `pnpm preview`).

How these commands get run is the runtime, and it can change without changing anything else in this document:

- **Manual:** the PM posts the dispatch list on the status board; Martin runs the commands.
- **Task queue:** the PM queues each dispatch line as a task on a scheduler that places it on one of Martin's machines.
- **Background sessions:** `claude --bg --agent <role> "..."` from the PM's machine.

The PM wakes up when Martin talks to it, or when `scripts/watch-github.mjs` reports activity. The PM runs that script itself with `--exit-on-event`, as a background job: it exits as soon as it has something to report, printing a `[resume] --since <time> --skip <keys>` line, and the PM restarts it from there after each cycle, so no event is missed or repeated. With that flag it also exits non-zero after repeated failed polls or a rate limit that resets more than 15 minutes out (shorter ones it waits out), so the PM can tell Martin. It polls the GitHub REST API with conditional requests, so a quiet repo costs nothing, and the PM's session stays idle (no tokens) until the script prints a line. It reports:

- new `inbox`, `bug` or unlabelled issues
- new, merged or closed PRs
- comments from Martin or any role except the PM

It ignores the PM's own activity (comments signed `**[PM]**`, the issues it creates, comments on the status board) as well as label changes, edits and pushes. Run it by hand with `pnpm watch:github` to see what it reports; `pnpm watch:github --since <ISO time> --once` replays recent activity.

## Playtests

The playtester plays the production build like a player, through real clicks, and reports what is fun, confusing, unfair or broken. Its role file says how a run works.

- **When:** the PM dispatches a run only after a big game-system change (a new system such as waves, the volcano or a tech tree) or a rebalance (economy, wave strength, tower costs), never after every change. This is Martin's rule.
- **Dispatch:** the PM starts `playtester` in a fresh worktree on `origin/main` and names the build, the seed, the goal or persona and the turn cap in the task, and carries a short rules sheet: what a player is told (controls, costs, how to win and lose), never how the game works inside. There is no task issue and no branch to merge.
- **Output:** one `playtest` issue per run, signed `**[Playtester]**`, with screenshots on a `screenshots/playtest-<slug>` branch. The playtester changes no files, opens no PRs, and files nothing else.
- **Report-only:** a playtest never gates or blocks a merge. The PM reads the report and files `bug` or `task` issues, or asks Martin, for the findings worth acting on.

## The status board

A single pinned issue labelled `status-board`, maintained only by the PM. It holds: the current milestone and its progress, what's in progress (by role), what's ready, what's blocked and on what, open questions for Martin, and the latest dispatch list. The PM rebuilds it from issues and PRs, so it is never the only copy of anything.

## Cleanup pass

The rule docs (see "Rule docs") pick up stale text and rulings scattered in comments. A periodic pass keeps them short and true.

- **When:** the PM dispatches a tech-lead task when a milestone closes, or after 20 merged PRs since the last pass, whichever comes first.
- **Reads:** the rule docs, `.claude/agents/`, the status board's rule notes, and rulings made in issue and PR comments since the last pass.
- **Does:**
  - Removes text the code has made true or false.
  - Folds rulings from comments and the status board into the doc that owns them, so each rule has one home and other places point to it.
  - Drops "rules" that are only good practice.
  - For a rule broken twice, files an `architecture` issue proposing a mechanical check (a lint rule or a CI step).
- **Never:** writes new rules, changes a rule's meaning without Martin, or touches code. Changes to `.claude/agents/` and the status board (the PM's) go in the PR description as suggestions for the PM.
- **Output:** one Markdown-only `gate:light` PR with its "Meaning changes" section, plus the line count of the rule docs before and after.

## Escalation

- A worker that hits ambiguity comments on its issue, sets `status:blocked` and stops. It does not guess.
- The PM answers what it can from the docs and the epic, and labels `needs:martin` for anything that is a product or design decision.
- Architecture questions go to an `architecture` issue for the tech lead and Martin.

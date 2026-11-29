#!/usr/bin/env node
// Event-driven wake-up for the PM agent.
//
// Polls the GitHub REST API with conditional requests (a 304 "nothing changed"
// response doesn't count against the rate limit) and prints ONE line to stdout
// per batch of activity the PM should react to. While the repo is quiet it
// prints nothing, so a Claude Code session watching it spends no tokens until
// something happens. Diagnostics go to stderr.
//
// Wakes on:  new `inbox`, `bug` or unlabelled issues; new PRs; merged or closed
//            PRs; new comments from Martin or any role except the PM.
// Ignores:   comments signed **[PM]**, comments on the status board, issues the
//            PM creates (`task`, `epic`, `status-board`), label changes, edits
//            and pushes. So the PM never wakes itself up.
//
// Usage: node scripts/watch-github.mjs [--repo owner/name] [--interval 60]
//                                      [--since 2026-11-29T20:00:00Z] [--once]
//                                      [--exit-on-event [--skip key,key]]
//   --repo           defaults to the GitHub repo of the `origin` remote
//   --interval       seconds between polls (minimum 15, default 60)
//   --since          report activity from this time instead of from now
//   --once           poll once and exit (for testing)
//   --exit-on-event  exit 0 after the first `[github]` line, printing a
//                    `[resume] --since ... --skip ...` line: pass those args to
//                    the next run so it neither repeats nor drops events (GitHub
//                    timestamps are whole seconds, so --skip lists what was
//                    already reported in the resume second). Exits 1 with the
//                    reason on stderr after repeated failed polls, or on a rate
//                    limit that resets more than 15 minutes out; shorter rate
//                    limits are waited out. Made for a background job with no
//                    time limit that the PM restarts after each cycle.
//   --skip           event keys already reported (only from a `[resume]` line)
// Auth: GH_TOKEN or GITHUB_TOKEN if set, otherwise `gh auth token`.
// GITHUB_API_URL overrides https://api.github.com (for a local fake in checks).

import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    repo: { type: 'string' },
    interval: { type: 'string', default: '60' },
    since: { type: 'string' },
    once: { type: 'boolean', default: false },
    'exit-on-event': { type: 'boolean', default: false },
    skip: { type: 'string' },
  },
});

const repo = args.repo ?? repoFromOrigin();
const intervalMs = Math.max(15, Number(args.interval) || 60) * 1000;
const exitOnEvent = args['exit-on-event'];
const apiUrl = process.env.GITHUB_API_URL || 'https://api.github.com';
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || run('gh', ['auth', 'token']);

const WAKE_ON_NEW_ISSUE_LABELS = new Set(['inbox', 'bug']);
const PM_ISSUE_LABELS = new Set(['task', 'epic', 'status-board']);
const SIGNATURE = /^\s*\*\*\[([^\]]+)\]\*\*/;
const MAX_FAILED_POLLS = 5;
const MAX_RATE_LIMIT_WAIT_MS = 15 * 60 * 1000;

let watermark = toSeconds(args.since ? new Date(args.since) : new Date());
const seen = new Map(); // event key -> event time, to resume without repeats
for (const key of args.skip?.split(',').filter(Boolean) ?? []) seen.set(key, watermark);
const statusBoards = new Set();
const cache = new Map(); // kind -> { url, etag, body }

function run(command, argv) {
  return execFileSync(command, argv, { encoding: 'utf8' }).trim();
}

function repoFromOrigin() {
  const url = run('git', ['remote', 'get-url', 'origin']);
  const match = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!match) throw new Error(`Can't tell the GitHub repo from origin (${url}). Pass --repo owner/name.`);
  return match[1];
}

function toSeconds(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

class RateLimitError extends Error {
  constructor(message, resetAt) {
    super(message);
    this.resetAt = resetAt;
  }
}

function rateLimitResetAt(response) {
  if (response.status !== 403 && response.status !== 429) return null;
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) return Date.now() + Number(retryAfter) * 1000;
  if (response.headers.get('x-ratelimit-remaining') !== '0') return null;
  return Number(response.headers.get('x-ratelimit-reset')) * 1000;
}

function isAtOrAfter(timestamp, reference) {
  return Boolean(timestamp) && Date.parse(timestamp) >= Date.parse(reference);
}

// GET with an ETag per kind of request, so an unchanged repo answers 304.
async function getJson(kind, path) {
  const url = `${apiUrl}${path}`;
  const cached = cache.get(kind);
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (cached?.url === url) headers['If-None-Match'] = cached.etag;

  const response = await fetch(url, { headers });
  if (response.status === 304 && cached) return cached.body;
  const resetAt = rateLimitResetAt(response);
  if (resetAt !== null) throw new RateLimitError(`GET ${path}: rate limited until ${new Date(resetAt).toISOString()}`, resetAt);
  if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status} ${await response.text()}`);

  const body = await response.json();
  const etag = response.headers.get('etag');
  if (etag) cache.set(kind, { url, etag, body });
  return body;
}

function describeNewIssue(issue) {
  if (issue.pull_request) return `PR #${issue.number} opened: ${issue.title}`;
  const labels = issue.labels.map((label) => label.name);
  if (labels.some((label) => PM_ISSUE_LABELS.has(label))) return null;
  if (labels.length > 0 && !labels.some((label) => WAKE_ON_NEW_ISSUE_LABELS.has(label))) return null;
  return `new ${labels.includes('bug') ? 'bug' : 'issue'} #${issue.number}: ${issue.title}`;
}

function describeComment(comment) {
  const number = Number(comment.issue_url.split('/').pop());
  if (statusBoards.has(number)) return null;
  const role = comment.body.match(SIGNATURE)?.[1];
  if (role?.toUpperCase() === 'PM') return null;
  return `#${number} comment from ${role ?? 'Martin'}`;
}

async function poll() {
  const since = encodeURIComponent(watermark);
  const [issues, comments] = await Promise.all([
    getJson('issues', `/repos/${repo}/issues?state=all&sort=updated&direction=asc&per_page=100&since=${since}`),
    getJson('comments', `/repos/${repo}/issues/comments?sort=updated&direction=asc&per_page=100&since=${since}`),
  ]);

  const lines = [];
  let newest = watermark;
  const remember = (key, time, line) => {
    if (seen.has(key)) return;
    seen.set(key, time);
    if (line) lines.push(line);
  };

  for (const issue of issues) {
    if (issue.labels.some((label) => label.name === 'status-board')) statusBoards.add(issue.number);
    if (isAtOrAfter(issue.updated_at, newest)) newest = issue.updated_at;
    if (isAtOrAfter(issue.created_at, watermark)) remember(`opened:${issue.number}`, issue.created_at, describeNewIssue(issue));
    if (issue.pull_request && isAtOrAfter(issue.closed_at, watermark)) {
      const verb = issue.pull_request.merged_at ? 'merged' : 'closed without merging';
      remember(`closed:${issue.number}:${issue.closed_at}`, issue.closed_at, `PR #${issue.number} ${verb}`);
    }
  }

  for (const comment of comments) {
    if (isAtOrAfter(comment.updated_at, newest)) newest = comment.updated_at;
    if (isAtOrAfter(comment.created_at, watermark)) remember(`comment:${comment.id}`, comment.created_at, describeComment(comment));
  }

  // `since` is inclusive, so items at the watermark come back next time; `seen` de-duplicates them.
  watermark = newest;
  if (lines.length === 0) return false;
  console.log(`[github] ${lines.join(' · ')}`);
  return true;
}

// Events at or after the watermark come back on the next `since` query, so the
// next run must skip the ones already reported. Older ones never come back.
function resumeLine() {
  const skip = [...seen].filter(([, time]) => isAtOrAfter(time, watermark)).map(([key]) => key);
  return `[resume] --since ${watermark}${skip.length > 0 ? ` --skip ${skip.join(',')}` : ''}`;
}

async function loadStatusBoards() {
  const boards = await getJson('boards', `/repos/${repo}/issues?state=all&labels=status-board&per_page=10`);
  for (const issue of boards) statusBoards.add(issue.number);
}

function giveUp(reason) {
  console.error(`${new Date().toISOString()} giving up: ${reason}`);
  process.exit(1);
}

async function main() {
  // Without --exit-on-event a startup failure exits at once, as it always has;
  // with it, the first fetch gets the same retries as every poll.
  let boardsLoaded = false;
  if (!exitOnEvent) {
    await loadStatusBoards();
    boardsLoaded = true;
  }
  console.error(`Watching ${repo} every ${intervalMs / 1000}s for activity since ${watermark}`);

  let delay = intervalMs;
  let failedPolls = 0;
  for (;;) {
    try {
      if (!boardsLoaded) {
        await loadStatusBoards();
        boardsLoaded = true;
      }
      const reported = await poll();
      if (reported && exitOnEvent) {
        console.log(resumeLine());
        return;
      }
      delay = intervalMs;
      failedPolls = 0;
    } catch (error) {
      if (args.once) throw error;
      if (exitOnEvent && error instanceof RateLimitError) {
        const wait = error.resetAt - Date.now();
        if (wait > MAX_RATE_LIMIT_WAIT_MS) giveUp(error.message);
        console.error(`${new Date().toISOString()} ${error.message}, waiting it out`);
        await sleep(Math.max(wait, 0) + 5000);
        continue;
      }
      failedPolls += 1;
      if (exitOnEvent && failedPolls >= MAX_FAILED_POLLS) giveUp(`${failedPolls} polls in a row failed, last: ${error.message}`);
      delay = Math.min(delay * 2, 15 * 60 * 1000);
      console.error(`${new Date().toISOString()} poll failed, retrying in ${delay / 1000}s: ${error.message}`);
    }
    if (args.once) return;
    await sleep(delay);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

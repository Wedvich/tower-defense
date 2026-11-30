import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

// Agent worktrees live in .claude/worktrees/ and would otherwise reload this
// checkout's page on every edit. Match relative to root, not on the absolute
// path: a server started inside a worktree has `.claude` in every file's path.
function isInNestedClaudeDir(file: string): boolean {
  return relative(root, file).split(sep).includes('.claude');
}

export default defineConfig({
  build: {
    target: 'es2023',
    sourcemap: true,
  },
  server: {
    watch: {
      // Appended to Vite's defaults (.git, node_modules, test-results, cache dir).
      ignored: [isInNestedClaudeDir],
    },
  },
});

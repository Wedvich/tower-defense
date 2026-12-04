import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OXLINT = fileURLToPath(new URL('../../node_modules/.bin/oxlint', import.meta.url));

const SOURCE = [
  'export const a = Math.sin(1);',
  "export const b = Math['atan2'](1, 2);",
  'const { hypot } = Math;',
  'export const c = hypot(3, 4) + 2 ** 3;',
  'export const d = Math.sqrt(2) + Math.floor(1.5);',
  '',
].join('\n');

// .oxlintrc.json's override globs resolve against its own directory, so the fixtures must sit in the real src/sim
// rather than a temp dir. Unique names keep them from colliding; afterAll removes them.
const id = randomUUID().slice(0, 8);
const simFile = `src/sim/lintFixture${id}.ts`;
const testFile = `src/sim/lintFixture${id}.test.ts`;

/** Lint diagnostics (rule codes and messages) the repo's config gives for `file`. */
async function lint(file) {
  // oxlint exits non-zero when it finds errors; the JSON on stdout is what matters.
  const { stdout } = await promisify(execFile)(OXLINT, ['-f', 'json', file], { cwd: ROOT }).catch((error) => error);
  return JSON.parse(stdout).diagnostics.map(({ code, message }) => ({ code, message }));
}

describe('determinism lint plugin', () => {
  beforeAll(async () => {
    await writeFile(join(ROOT, simFile), SOURCE);
    await writeFile(join(ROOT, testFile), SOURCE);
  });
  afterAll(async () => {
    await rm(join(ROOT, simFile), { force: true });
    await rm(join(ROOT, testFile), { force: true });
  });

  it("bans Math's approximated functions and ** in src/sim, naming rule 7 and detMath", async () => {
    const diagnostics = await lint(simFile);
    const math = diagnostics.filter(({ code }) => code.includes('no-approximated-math'));
    expect(math.map(({ message }) => message.match(/Math\.(\w+)/)?.[1])).toEqual(['sin', 'atan2', 'hypot']);
    expect(math[0].message).toBe(
      'Engines may round Math.sin differently, and the world must be identical in every engine ' +
        '(ARCHITECTURE.md rule 7). Use src/sim/utils/detMath.ts, or add the function there.',
    );
    expect(diagnostics.filter(({ code }) => code.includes('no-exponentiation'))).toHaveLength(1);
    expect(diagnostics).toHaveLength(4);
  }, 30_000);

  it('allows them in src/sim test files', async () => {
    expect(await lint(testFile)).toEqual([]);
  }, 30_000);
});

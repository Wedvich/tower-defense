import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OXLINT = fileURLToPath(new URL('../../node_modules/.bin/oxlint', import.meta.url));

// Every form of reaching a banned function that `no-restricted-properties` caught before this plugin replaced it.
const SOURCE = [
  'export const a = Math.sin(1);',
  "export const b = Math['atan2'](1, 2);",
  'export const c = Math[`tan`](1);',
  'export const d = Math?.exp(1);',
  'export const e = (Math).log2(1);',
  'export const f = typeof Math.acos;',
  'const { hypot } = Math;',
  'const { pow: p } = Math;',
  "const { ['log']: l } = Math;",
  'let t: unknown = 0;',
  'export const h = [hypot, p, l, t];',
  '({ cosh: t } = Math);',
  'export const k = t;',
  '({ cbrt: t } = Math);',
  'export const m = t;',
  'export function g({ sinh }: { sinh: (x: number) => number } = Math): number { return sinh(1); }',
  'export const r = (Math as typeof Math).cosh(1);',
  'export const s = Math!.atan(1);',
  'const { cos } = Math as typeof Math;',
  'export const q = cos;',
  'export const i = 2 ** 3;',
  'export const j = Math.sqrt(2) + Math.floor(1.5) + Math.PI + globalThis.Math.log10(1);',
  '',
].join('\n');
const BANNED_IN_SOURCE = [
  'sin', 'atan2', 'tan', 'exp', 'log2', 'acos', 'hypot', 'pow', 'log', 'cosh', 'cbrt', 'sinh', 'cosh', 'atan', 'cos',
];

// The clock and `Math.random` bans must still reach sim test files, which only switch the determinism rules off.
const TEST_SOURCE = `${SOURCE}export const n = Math.random() + Date.now();\n`;

// .oxlintrc.json's override globs resolve against its own directory, so the fixtures must sit in the real src/sim
// rather than a temp dir. Unique names keep them from colliding; afterAll removes them, and beforeAll removes any a
// killed run left behind, which would otherwise fail `pnpm lint` and Vitest.
const FIXTURE_PREFIX = 'lintFixture';
const id = randomUUID().slice(0, 8);
const simFile = `src/sim/${FIXTURE_PREFIX}${id}.ts`;
const testFile = `src/sim/${FIXTURE_PREFIX}${id}.test.ts`;

/**
 * Lint diagnostics (rule codes and messages) the repo's config gives for `file`, minus the type-aware `typescript(...)`
 * rules: the fixtures reach Math in deliberately odd ways (`Math['atan2']`, `Math!`, `as typeof Math`) that those
 * style rules also flag, and they aren't under test here.
 */
async function lint(file) {
  // oxlint exits non-zero when it finds errors; the JSON on stdout is what matters.
  const { stdout } = await promisify(execFile)(OXLINT, ['-f', 'json', file], { cwd: ROOT }).catch((error) => error);
  return JSON.parse(stdout)
    .diagnostics.filter(({ code }) => !code.startsWith('typescript('))
    .map(({ code, message }) => ({ code, message }));
}

describe('determinism lint plugin', () => {
  beforeAll(async () => {
    const leftovers = (await readdir(join(ROOT, 'src/sim'))).filter((name) => name.startsWith(FIXTURE_PREFIX));
    await Promise.all(leftovers.map((name) => rm(join(ROOT, 'src/sim', name), { force: true })));
    await writeFile(join(ROOT, simFile), SOURCE);
    await writeFile(join(ROOT, testFile), TEST_SOURCE);
  });
  afterAll(async () => {
    await rm(join(ROOT, simFile), { force: true });
    await rm(join(ROOT, testFile), { force: true });
  });

  it("bans Math's approximated functions and ** in src/sim, naming rule 7 and detMath", async () => {
    const diagnostics = await lint(simFile);
    const math = diagnostics.filter(({ code }) => code.includes('no-approximated-math'));
    expect(math.map(({ message }) => message.match(/Math\.(\w+)/)?.[1])).toEqual(BANNED_IN_SOURCE);
    expect(math[0].message).toBe(
      'Engines may round Math.sin differently, and the world must be identical in every engine ' +
        '(ARCHITECTURE.md rule 7). Use src/sim/utils/detMath.ts, or add the function there.',
    );
    expect(diagnostics.filter(({ code }) => code.includes('no-exponentiation'))).toHaveLength(1);
    expect(diagnostics).toHaveLength(BANNED_IN_SOURCE.length + 1);
  }, 30_000);

  it('allows them in src/sim test files, but still bans Math.random and the clock there', async () => {
    const codes = (await lint(testFile)).map(({ code }) => code).sort();
    expect(codes).toEqual([
      'eslint(no-restricted-globals)',
      'eslint(no-restricted-properties)',
      'eslint(no-restricted-properties)',
    ]);
  }, 30_000);
});

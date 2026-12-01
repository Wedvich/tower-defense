#!/usr/bin/env node
/**
 * #278: diff each capture set against mac-gpu/, per scene.
 *
 *   node diff.mjs <ROOT>        # ROOT holds mac-gpu/, mac-swiftshader/, box1/, box2/; writes diff/ and diff/summary.json
 *
 * Run with the game checkout as working directory: pngjs is taken from Playwright's own bundle (no new dependency).
 * A pixel "differs" when any RGB channel differs by more than TOL (out of 255). Diff image: reference dimmed to grey,
 * differing pixels red (brighter = larger difference). side-by-side/<scene>.png: top row mac-gpu | mac-swiftshader |
 * box1, bottom row the diffs vs mac-gpu of mac-swiftshader | box1 | box2. Prints one markdown table row per scene:
 * per set, whole-image share at TOL 8 / canvas-only share (HUD masked) at TOL 8 / canvas-only share at TOL 32.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(join(process.cwd(), 'package.json'));
const pwRequire = createRequire(require.resolve('@playwright/test'));
const { PNG } = pwRequire(join(pwRequire.resolve('playwright-core/package.json'), '..', 'lib', 'utilsBundle.js'));

const ROOT = resolve(process.argv[2] ?? '.');
const REF = 'mac-gpu';
const OTHERS = ['box1', 'box2', 'mac-swiftshader'];
const TOLS = [8, 32];
const read = (dir, f) => PNG.sync.read(readFileSync(join(ROOT, dir, f)));

/**
 * HTML overlay in the full 1280×720 scenes (top HUD bar y < 40, selection panel bottom right). Chromium draws it with the
 * OS's fonts, not WebGL, so "canvas" shares leave it out. The *-4x crops hold no HUD.
 */
const isHud = (img, x, y) => img.width === 1280 && img.height === 720 && (y < 40 || (x >= 1080 && y >= 540));

function diff(a, b, tol) {
  const out = new PNG({ width: a.width, height: a.height });
  let n = 0;
  let nCanvas = 0;
  let canvasPixels = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const p = i / 4;
    const hud = isHud(a, p % a.width, Math.floor(p / a.width));
    if (!hud) canvasPixels++;
    const d = Math.max(
      Math.abs(a.data[i] - b.data[i]),
      Math.abs(a.data[i + 1] - b.data[i + 1]),
      Math.abs(a.data[i + 2] - b.data[i + 2]),
    );
    const grey = (a.data[i] * 0.3 + a.data[i + 1] * 0.59 + a.data[i + 2] * 0.11) * 0.25 + 40;
    if (d > tol) {
      n++;
      if (!hud) nCanvas++;
      out.data.set([128 + Math.min(127, d), 0, 0, 255], i);
    } else {
      out.data.set([grey, grey, grey, 255], i);
    }
  }
  return { out, share: n / (a.width * a.height), canvasShare: nCanvas / canvasPixels };
}

function compose(rows, gap = 8) {
  const w = Math.max(...rows.map((r) => r.reduce((s, p) => s + p.width, 0) + gap * (r.length - 1)));
  const h = rows.reduce((s, r) => s + Math.max(...r.map((p) => p.height)), 0) + gap * (rows.length - 1);
  const out = new PNG({ width: w, height: h });
  out.data.fill(255);
  let y = 0;
  for (const r of rows) {
    let x = 0;
    for (const p of r) {
      PNG.bitblt(p, out, 0, 0, p.width, p.height, x, y);
      x += p.width + gap;
    }
    y += Math.max(...r.map((p) => p.height)) + gap;
  }
  return out;
}

mkdirSync(join(ROOT, 'diff'), { recursive: true });
mkdirSync(join(ROOT, 'side-by-side'), { recursive: true });
const scenes = readdirSync(join(ROOT, REF)).filter((f) => f.endsWith('.png')).sort();
const summary = {};
for (const f of scenes) {
  const scene = f.replace(/\.png$/, '');
  const ref = read(REF, f);
  const imgs = {};
  summary[scene] = {};
  for (const o of OTHERS) {
    const img = read(o, f);
    if (img.width !== ref.width || img.height !== ref.height) throw new Error(`${o}/${f}: size differs`);
    imgs[o] = img;
    for (const tol of TOLS) {
      const { out, share, canvasShare } = diff(ref, img, tol);
      summary[scene][`${o}@${tol}`] = { whole: share, canvas: canvasShare };
      if (tol === TOLS[0]) {
        writeFileSync(join(ROOT, 'diff', `${scene}.${o}-vs-${REF}.png`), PNG.sync.write(out));
        imgs[`${o}-diff`] = out;
      }
    }
  }
  writeFileSync(
    join(ROOT, 'side-by-side', f),
    PNG.sync.write(
      compose([
        [ref, imgs['mac-swiftshader'], imgs.box1],
        [imgs['mac-swiftshader-diff'], imgs['box1-diff'], imgs['box2-diff']],
      ]),
    ),
  );
  const pct = (v) => `${(v * 100).toFixed(2)}%`;
  console.log(
    `| \`${scene}\` | ` +
      OTHERS.map((o) => {
        const s8 = summary[scene][`${o}@${TOLS[0]}`];
        const s32 = summary[scene][`${o}@${TOLS[1]}`];
        return `${pct(s8.whole)} / ${pct(s8.canvas)} / ${pct(s32.canvas)}`;
      }).join(' | ') +
      ' |',
  );
}
writeFileSync(join(ROOT, 'diff', 'summary.json'), JSON.stringify({ reference: REF, tolerances: TOLS, share: summary }, null, 2) + '\n');

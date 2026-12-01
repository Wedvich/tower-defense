/**
 * #278: zoomed crop of one scene from several capture sets, side by side (nearest-neighbour, so pixels stay pixels).
 *
 *   node crop.mjs <ROOT> <scene> <x> <y> <w> <h> <zoom> <out.png> [sets, default mac-gpu,mac-swiftshader,box1]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const r = createRequire(join(process.cwd(), 'package.json'));
const pr = createRequire(r.resolve('@playwright/test'));
const { PNG } = pr(join(pr.resolve('playwright-core/package.json'), '..', 'lib', 'utilsBundle.js'));

const [root, scene, ...rest] = process.argv.slice(2);
const [x, y, w, h, z] = rest.slice(0, 5).map(Number);
const outFile = rest[5];
const sets = (rest[6] ?? 'mac-gpu,mac-swiftshader,box1').split(',');
const gap = 6;
const out = new PNG({ width: sets.length * w * z + gap * (sets.length - 1), height: h * z });
out.data.fill(255);
sets.forEach((s, k) => {
  const img = PNG.sync.read(readFileSync(join(root, s, `${scene}.png`)));
  for (let j = 0; j < h * z; j++) {
    for (let i = 0; i < w * z; i++) {
      const src = ((y + Math.floor(j / z)) * img.width + x + Math.floor(i / z)) * 4;
      const dst = (j * out.width + k * (w * z + gap) + i) * 4;
      out.data.set(img.data.subarray(src, src + 4), dst);
    }
  }
});
writeFileSync(outFile, PNG.sync.write(out));

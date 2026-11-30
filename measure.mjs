// QA for PR #159: measures indicator stroke and health-bar frame widths in screen pixels.
// Method: screenshot with and without the measured mesh (toggled via .visible on a paused frame), then per pixel
// alpha = projection of (with - without) onto (meshColour - without). Width = integral of coverage along the
// outward normal of the edge, averaged over 5 parallel lines 1 px apart, bilinear, 0.25 px steps.
import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const OUT = process.argv[2];
mkdirSync(OUT, { recursive: true });
const TOWER = { x: 6.5, y: 6.5 };
const FREE = { x: 9.5, y: 6.5 };
const PATH = { x: 4.5, y: 2.5 };
const results = [];

const browser = await chromium.launch();

async function run(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto('http://localhost:4618/?debug=1&seed=1');
  await page.waitForFunction(() => window.__game !== undefined);
  await page.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /deps\/three\.js/.test(n));
    const THREE = await import(url);
    window.__THREE = THREE;
    window.__sim = await import('/src/sim/index.ts');
    window.__qaScale = null;
    await new Promise((resolve) => {
      THREE.Scene.prototype.onBeforeRender = function (renderer, scene, camera) {
        window.__qa = { renderer, scene, camera };
        if (window.__qaScale !== null) {
          scene.traverse((o) => {
            if (o.name === 'indicator.range' && o.parent !== null) { o.scale.set(window.__qaScale, 1, window.__qaScale); o.updateMatrixWorld(true); }
          });
        }
        resolve();
      };
    });
    const g = window.__game;
    g.restart();
    g.pause();
    g.step(240);
  });
  const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await frames();
  const shot = async () => (await page.screenshot()).toString('base64');

  // Returns {with, without, meta} for a mesh selector run in page.
  async function pair(selectorFn) {
    await frames();
    const a = await shot();
    await page.evaluate(selectorFn, false);
    await frames();
    const b = await shot();
    await page.evaluate(selectorFn, true);
    await frames();
    return [a, b];
  }

  const findIndicators = (name) =>
    page.evaluate((n) => {
      const list = [];
      window.__qa.scene.traverse((o) => { if (o.name === n && o.parent !== null) list.push(o); });
      return list.length;
    }, name);

  // Analyse in page. jobs: [{label, kind, lines:[{x0,y0,nx,ny,from,to}], color:[r,g,b], alphaStroke, alphaFill}]
  async function analyse(withB64, withoutB64, jobs, cropName) {
    return page.evaluate(async ([w, wo, jobs, cropName]) => {
      const load = async (b64) => {
        const im = new Image(); im.src = `data:image/png;base64,${b64}`; await im.decode();
        const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
        const ctx = c.getContext('2d'); ctx.drawImage(im, 0, 0);
        return { data: ctx.getImageData(0, 0, im.width, im.height).data, w: im.width, h: im.height, canvas: c };
      };
      const A = await load(w); const B = await load(wo);
      const px = (img, x, y, ch) => img.data[(y * img.w + x) * 4 + ch];
      const bil = (img, x, y, ch) => {
        const x0 = Math.floor(x - 0.5), y0 = Math.floor(y - 0.5), fx = x - 0.5 - x0, fy = y - 0.5 - y0;
        return px(img, x0, y0, ch) * (1 - fx) * (1 - fy) + px(img, x0 + 1, y0, ch) * fx * (1 - fy) +
          px(img, x0, y0 + 1, ch) * (1 - fx) * fy + px(img, x0 + 1, y0 + 1, ch) * fx * fy;
      };
      const out = [];
      for (const job of jobs) {
        const step = 0.25;
        const widths = [];
        let profile = null;
        for (let off = -2; off <= 2; off++) {
          const { x0, y0, nx, ny, from, to } = job.line;
          const tx = -ny, ty = nx;
          const al = [];
          for (let t = from; t <= to; t += step) {
            const x = x0 + nx * t + tx * off, y = y0 + ny * t + ty * off;
            let num = 0, den = 0;
            for (let ch = 0; ch < 3; ch++) {
              const bg = bil(B, x, y, ch);
              const d = bil(A, x, y, ch) - bg;
              const e = job.color[ch] - bg;
              num += d * e; den += e * e;
            }
            al.push({ t, a: den > 0 ? num / den : 0 });
          }
          // Peak, then fill level inside (t well before the peak), then coverage integral.
          let peak = al[0];
          for (const s of al) if (s.a > peak.a) peak = s;
          const inner = al.filter((s) => s.t < peak.t - 6 && s.t > peak.t - 12).map((s) => s.a).sort((p, q) => p - q);
          const fill = job.alphaFill === 0 ? 0 : (inner[Math.floor(inner.length / 2)] ?? 0);
          const outerList = al.filter((s) => s.t > peak.t + 4 && s.t < peak.t + 8).map((s) => s.a).sort((p, q) => p - q);
          const outside = outerList[Math.floor(outerList.length / 2)] ?? 0;
          let width = 0;
          for (let it = 0; it < 3; it++) {
            let sum = 0;
            const innerEdge = peak.t - width / 2;
            for (const s of al) {
              if (s.t < peak.t - 6 || s.t > peak.t + 6) continue;
              const base = s.t < innerEdge ? fill : outside;
              sum += ((s.a - base) / (job.alphaStroke - base)) * step;
            }
            width = sum;
          }
          widths.push(width);
          if (off === 0) profile = { peak: peak.a, fill, outside };
        }
        widths.sort((p, q) => p - q);
        out.push({ label: job.label, outsideAlpha: profile.outside, width: widths[2], min: widths[0], max: widths[4], peakAlpha: profile.peak, fillAlpha: profile.fill });
      }
      // Crop sheet: 16x nearest-neighbour, 14x14 px around each edge point.
      const S = 12, R = 9;
      const sheet = document.createElement('canvas');
      sheet.width = jobs.length * (2 * R * S + 10); sheet.height = 2 * R * S + 24;
      const sc = sheet.getContext('2d');
      sc.fillStyle = '#222'; sc.fillRect(0, 0, sheet.width, sheet.height);
      sc.imageSmoothingEnabled = false;
      jobs.forEach((job, i) => {
        const { x0, y0, nx, ny } = job.line;
        const cx = Math.round(x0 + nx * job.edgeT), cy = Math.round(y0 + ny * job.edgeT);
        const ox = i * (2 * R * S + 10);
        sc.drawImage(A.canvas, cx - R, cy - R, 2 * R, 2 * R, ox, 24, 2 * R * S, 2 * R * S);
        sc.fillStyle = '#fff'; sc.font = '14px sans-serif'; sc.fillText(job.label, ox + 2, 16);
      });
      return { out, crop: sheet.toDataURL('image/png').split(',')[1] };
    }, [withB64, withoutB64, jobs, cropName]);
  }

  const view = await page.evaluate(() => {
    const { camera } = window.__qa;
    return { ppu: window.innerHeight / ((camera.top - camera.bottom) / camera.zoom) };
  });
  const expected = 0.03 * view.ppu;

  // Health-bar frame: first bar fully on screen, sides measured along outward normals.
  const bar = await page.evaluate(() => {
    const THREE = window.__THREE;
    const { scene, camera } = window.__qa;
    const bars = [];
    scene.traverse((o) => { if (o.name === 'indicator.healthbar' && o.visible) bars.push(o); });
    const toScreen = (obj, x, y) => {
      const v = obj.localToWorld(new THREE.Vector3(x, y, 0)).project(camera);
      return { x: (v.x + 1) / 2 * window.innerWidth, y: (1 - v.y) / 2 * window.innerHeight };
    };
    for (const b of bars) {
      const c = toScreen(b, 0, 0);
      if (c.x < 100 || c.y < 100 || c.x > window.innerWidth - 100 || c.y > window.innerHeight - 100) continue;
      b.updateWorldMatrix(true, true);
      const frame = b.children.find((m) => m.material?.color?.getHex() === 0x14110f);
      window.__qaFrame = frame;
      const hw = 0.28 + 0.03, hh = 0.05 + 0.03;
      return {
        top: toScreen(b, 0, hh), bottom: toScreen(b, 0, -hh), left: toScreen(b, -hw, 0), right: toScreen(b, hw, 0), centre: c,
        color: [0x14, 0x11, 0x0f],
      };
    }
    return null;
  });
  const barJobs = (label) => {
    const mk = (side, p) => {
      const nx = p.x - bar.centre.x, ny = p.y - bar.centre.y, l = Math.hypot(nx, ny);
      return { label: `${label} frame ${side}`, line: { x0: p.x, y0: p.y, nx: nx / l, ny: ny / l, from: -8, to: 8 }, edgeT: 0, color: bar.color, alphaStroke: 1, alphaFill: 0 };
    };
    return [mk('top', bar.top), mk('bottom', bar.bottom), mk('left', bar.left), mk('right', bar.right)];
  };
  const toggleFrame = (v) => { window.__qaFrame.visible = v; };
  const [fw, fwo] = await pair(toggleFrame);
  const frameRes = await analyse(fw, fwo, barJobs('health-bar'));
  writeFileSync(`${OUT}/${width}-healthbar-frame-crops.png`, Buffer.from(frameRes.crop, 'base64'));
  // Full-bar crop for context.
  await page.screenshot({ path: `${OUT}/${width}-healthbar.png`, clip: { x: bar.centre.x - 40, y: bar.centre.y - 20, width: 80, height: 40 } });

  const screenOf = (p) => page.evaluate(([x, y]) => window.__game.screenOf(x, y), [p.x, p.y]);

  // Indicator jobs: circle near/far/left/right and tile four sides.
  async function indicatorJobs(prefix, centreTile, withTile) {
    const info = await page.evaluate(() => {
      const THREE = window.__THREE;
      const { scene, camera } = window.__qa;
      const toScreen = (v) => { const p = v.clone().project(camera); return { x: (p.x + 1) / 2 * window.innerWidth, y: (1 - p.y) / 2 * window.innerHeight }; };
      const res = {};
      scene.traverse((o) => {
        if (!o.name.startsWith('indicator.') || o.parent === null || o.name === 'indicator.healthbar') return;
        o.updateWorldMatrix(true, false);
        const m = o.material;
        const col = m.color.clone();
        const entry = { color: [Math.round(col.r * 255), Math.round(col.g * 255), Math.round(col.b * 255)].map((c, i) => c), opacity: m.opacity, hex: col.getHexString(), materialUuid: m.uuid, geometryUuid: o.geometry.uuid };
        // sRGB of material colour
        entry.srgb = [col.getHex() >> 16 & 255, col.getHex() >> 8 & 255, col.getHex() & 255];
        const pts = o.name === 'indicator.range'
          ? [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]
          : [[0, 0], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]];
        entry.screen = pts.map(([x, z]) => toScreen(o.localToWorld(new THREE.Vector3(x, 0.02, z))));
        entry.scale = o.scale.x;
        res[o.name] = entry;
      });
      return res;
    });
    const jobs = [];
    const range = info['indicator.range'];
    if (range !== undefined) {
      const c = range.screen[0];
      // Ellipse extremes on screen: scan axis-aligned from the centre.
      let maxR = 0;
      for (const p of range.screen.slice(1)) maxR = Math.max(maxR, Math.hypot(p.x - c.x, p.y - c.y));
      const dirs = [['far', 0, -1], ['near', 0, 1], ['left', -1, 0], ['right', 1, 0]];
      // Screen radius along each axis: ellipse semi-axes. Horizontal = maxR (major), vertical = maxR*sin(pitch).
      const pitch = 35.264 * Math.PI / 180;
      for (const [name, nx, ny] of dirs) {
        const rr = range.scale * view.ppu;
        const r = ny !== 0 ? rr * Math.sin(pitch) : rr;
        jobs.push({ label: `${prefix} circle ${name}`, line: { x0: c.x, y0: c.y, nx, ny, from: r - 16, to: r + 8 }, edgeT: r, color: range.srgb, alphaStroke: 0.9 * range.opacity, alphaFill: 0.08 * range.opacity });
      }
    }
    const tile = withTile ? info['indicator.tile'] : undefined;
    if (tile !== undefined) {
      const c = tile.screen[0];
      const corners = tile.screen.slice(1);
      for (let i = 0; i < 4; i++) {
        const p = corners[i], q = corners[(i + 1) % 4];
        const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        let nx = -(q.y - p.y), ny = q.x - p.x; const l = Math.hypot(nx, ny); nx /= l; ny /= l;
        if ((m.x - c.x) * nx + (m.y - c.y) * ny < 0) { nx = -nx; ny = -ny; }
        const side = ny < 0 ? (nx < 0 ? 'upper-left' : 'upper-right') : (nx < 0 ? 'lower-left' : 'lower-right');
        jobs.push({ label: `${prefix} tile ${side}`, line: { x0: m.x, y0: m.y, nx, ny, from: -16, to: 8 }, edgeT: 0, color: tile.srgb, alphaStroke: 0.9 * tile.opacity, alphaFill: 0.12 * tile.opacity });
      }
    }
    return { jobs, info };
  }

  const toggleIndicators = (v) => {
    window.__qa.scene.traverse((o) => {
      if (o.name.startsWith('indicator.') && o.name !== 'indicator.healthbar') o.visible = v;
    });
  };

  async function measure(scenario, withTile) {
    const { jobs, info } = await indicatorJobs(scenario, null, withTile);
    const calls = await page.evaluate(async () => {
      const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      await raf();
      const on = window.__qa.renderer.info.render.calls;
      const geomOn = window.__qa.renderer.info.memory.geometries;
      window.__qa.scene.traverse((o) => { if (o.name.startsWith('indicator.') && o.name !== 'indicator.healthbar') o.visible = false; });
      await raf();
      const off = window.__qa.renderer.info.render.calls;
      window.__qa.scene.traverse((o) => { if (o.name.startsWith('indicator.') && o.name !== 'indicator.healthbar') o.visible = true; });
      await raf();
      return { on, off, geomOn };
    });
    await page.screenshot({ path: `${OUT}/${width}-${scenario}.png` });
    // Towers and enemies hidden in both shots, so nothing occludes the measured edges.
    await page.evaluate(() => { window.__qa.scene.traverse((o) => { if (o.name === 'tower.basic' || o.name === 'enemy.grunt') o.visible = false; }); });
    const [a, b] = await pair(toggleIndicators);
    await page.evaluate(() => { window.__qa.scene.traverse((o) => { if (o.name === 'tower.basic' || o.name === 'enemy.grunt') o.visible = true; }); });
    const res = await analyse(a, b, jobs);
    writeFileSync(`${OUT}/${width}-${scenario}-edge-crops.png`, Buffer.from(res.crop, 'base64'));
    const indicators = Object.fromEntries(Object.entries(info).map(([k, v]) => [k, { hex: v.hex, opacity: v.opacity, scale: v.scale, material: v.materialUuid.slice(0, 8), geometry: v.geometryUuid.slice(0, 8) }]));
    results.push({ viewport: `${width}x${height}`, scenario, expectedPx: expected, frame: frameRes.out, edges: res.out, calls, indicators });
  }

  // Selected tower at short, default and long range (sim Tower.range).
  const towerPt = await screenOf(TOWER);
  await page.mouse.click(towerPt.clientX, towerPt.clientY);
  await frames();
  const sel = await page.evaluate(() => window.__game.selection());
  if (sel === null) throw new Error('no selection');
  for (const r of [2, 4.5, 8]) {
    await page.evaluate(([e, r]) => { window.__game.world.get(e, window.__sim.Tower).range = r; }, [sel.entity, r]);
    await page.mouse.move(5, 5);
    await measure(`selected-r${r}`, false);
  }
  await page.evaluate((e) => { window.__game.world.get(e, window.__sim.Tower).range = 4.5; }, sel.entity);
  await page.keyboard.press('Escape');
  await frames();

  // Ghost and blocked: Build, hover free / path tile. Range 4.5 (game), plus 2 and 8 via render-time scale override.
  await page.getByTestId('hud-build').click();
  for (const [name, tile] of [['ghost', FREE], ['blocked', PATH]]) {
    const p = await screenOf(tile);
    await page.mouse.move(p.clientX, p.clientY);
    await frames();
    for (const r of [4.5, 2, 8]) {
      await page.evaluate((s) => { window.__qaScale = s; }, r === 4.5 ? null : r);
      await measure(`${name}-r${r}`, true);
    }
    await page.evaluate(() => { window.__qaScale = null; });
  }
  await page.close();
}

await run(1280, 720);
await run(1920, 1080);
await browser.close();
writeFileSync(`${OUT}/measurements.json`, JSON.stringify(results, null, 1));
for (const r of results) {
  const f = r.frame.map((e) => e.width.toFixed(2)).join('/');
  console.log(`${r.viewport} ${r.scenario.padEnd(14)} expected ${r.expectedPx.toFixed(2)} frame t/b/l/r ${f} calls on/off ${r.calls.on}/${r.calls.off} geoms ${r.calls.geomOn}`);
  for (const e of r.edges) console.log(`   ${e.label.padEnd(32)} ${e.width.toFixed(2)} [${e.min.toFixed(2)}–${e.max.toFixed(2)}] peakα ${e.peakAlpha.toFixed(2)} fillα ${e.fillAlpha.toFixed(3)}`);
  console.log('   ', JSON.stringify(r.indicators));
}

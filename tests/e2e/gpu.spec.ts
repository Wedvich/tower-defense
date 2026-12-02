import { expect, test } from '@playwright/test';

// playwright.config.ts adds the Metal flags on darwin only (#382). If a runner image update or a Chromium bump drops
// Chromium back to SwiftShader there, frame-bound tests slow down and time out; this fails first and says why.
test('the game canvas draws with the GPU renderer the platform is configured for', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#game canvas')).toBeVisible();

  // getContext returns the game's existing context, so this is the renderer the game actually draws with.
  const renderer = await page.evaluate(() => {
    const canvas = document.querySelector('#game canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    const gl = canvas.getContext('webgl2');
    if (gl === null) return null;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(info === null ? gl.RENDERER : info.UNMASKED_RENDERER_WEBGL));
  });
  test.info().annotations.push({ type: 'webgl-renderer', description: renderer ?? 'none' });
  console.log(`[e2e] WebGL renderer: ${renderer ?? 'none'}`);

  expect(renderer).not.toBeNull();
  if (process.platform !== 'darwin') return;
  expect(renderer).toMatch(/Metal/);
  expect(renderer).not.toMatch(/SwiftShader/);
});

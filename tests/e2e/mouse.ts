import type { Page } from '@playwright/test';

// Mirrors `EDGE_SCROLL_PX` in `src/ui/camera.ts` (#333): edge scroll pans within this many px of any screen edge.
const EDGE_SCROLL_MARGIN_PX = 12;
// Clear of the band with room to spare, so subpixel layout can't put the park inside it.
const CLEARANCE_PX = EDGE_SCROLL_MARGIN_PX + 4;
const SCAN_STEP_PX = 4;

interface Bounds {
  readonly width: number;
  readonly height: number;
}

/**
 * Moves the mouse to rest over the top bar, clear of every screen edge and off any control, so it neither edge-scrolls
 * the map nor hovers anything. Playwright's mouse starts at (0, 0), a corner that edge-scrolls, and Chromium sends a
 * move to wherever the mouse rests after a resize: call this when a page opens and wherever a test parks the mouse.
 * `within` also keeps the spot clear of a smaller viewport's edges, for a resize that is about to happen.
 */
export async function parkMouse(page: Page, within?: Bounds): Promise<void> {
  const spot = await page.evaluate(
    ({ clearance, step, within }) => {
      const bar = document.querySelector('[data-testid="top-bar"]');
      if (bar === null) throw new Error('no top bar to park the mouse over');
      const box = bar.getBoundingClientRect();
      const width = Math.min(window.innerWidth, within?.width ?? Infinity);
      const height = Math.min(window.innerHeight, within?.height ?? Infinity);
      const left = Math.max(box.left, clearance);
      const right = Math.min(box.right, width - clearance);
      const top = Math.max(box.top, clearance);
      const bottom = Math.min(box.bottom - 1, height - clearance);
      const centreX = Math.round((left + right) / 2);
      const isFree = (x: number, y: number): boolean => {
        const element = document.elementFromPoint(x, y);
        if (element === null || !bar.contains(element)) return false;
        return element.closest('button, a, input, select, textarea, [role], [tabindex], [title]') === null;
      };
      // Nearest the bar's middle first, so the spot stays put while the layout does.
      for (let offset = 0; centreX - offset >= left || centreX + offset <= right; offset += step) {
        for (const x of offset === 0 ? [centreX] : [centreX - offset, centreX + offset]) {
          if (x < left || x > right) continue;
          for (let y = Math.ceil(top); y <= bottom; y += step) if (isFree(x, y)) return { x, y };
        }
      }
      return null;
    },
    { clearance: CLEARANCE_PX, step: SCAN_STEP_PX, within },
  );
  if (spot === null) throw new Error('no spot on the top bar away from the screen edges and its controls');
  await page.mouse.move(spot.x, spot.y);
}

/** Resizes the viewport with the mouse parked clear of both the old and the new edges. */
export async function resizeViewport(page: Page, size: Bounds): Promise<void> {
  await parkMouse(page, size);
  await page.setViewportSize(size);
  await parkMouse(page);
}

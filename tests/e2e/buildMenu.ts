import { expect, type Locator, type Page } from '@playwright/test';
import type { BuildKind, TowerTypeName } from '../../src/sim/index.ts';

/**
 * The `Build ▾` menu (#254): one trigger, with `hud-build` (Tower), `hud-build-acid` (Acid tower, #649) and
 * `hud-build-mine` (Gold mine) behind it.
 */
export const buildTrigger = (page: Page): Locator => page.getByTestId('hud-build-menu');
export const buildMenuItems = (page: Page): Locator => page.locator('#hud-build-menu-items');
export const towerItem = (page: Page): Locator => page.getByTestId('hud-build');
export const acidItem = (page: Page): Locator => page.getByTestId('hud-build-acid');
export const mineItem = (page: Page): Locator => page.getByTestId('hud-build-mine');

const TOWER_ITEM = { basic: towerItem, acid: acidItem } as const satisfies Record<TowerTypeName, (page: Page) => Locator>;

/** Opens the menu with a click on the trigger, unless it is already open. */
export async function openBuildMenu(page: Page): Promise<void> {
  const trigger = buildTrigger(page);
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(buildMenuItems(page)).toBeVisible();
}

/** Opens the menu and picks `kind`, for a tower of type `tower`: the menu closes and the trigger shows that kind is held. */
export async function pickBuild(page: Page, kind: BuildKind, tower: TowerTypeName = 'basic'): Promise<void> {
  await openBuildMenu(page);
  await (kind === 'mine' ? mineItem(page) : TOWER_ITEM[tower](page)).click();
  await expect(buildMenuItems(page)).toBeHidden();
  await expect(buildTrigger(page)).toHaveAttribute('data-placing', kind);
}

/** The trigger's placement state: the kind held, or not placing. */
export async function expectPlacing(page: Page, kind: BuildKind | null): Promise<void> {
  if (kind === null) await expect(buildTrigger(page)).not.toHaveAttribute('data-placing');
  else await expect(buildTrigger(page)).toHaveAttribute('data-placing', kind);
}

// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createWorld,
  enqueueCommand,
  selectEvents,
  selectHud,
  selectRegions,
  setupGame,
  step,
  type Command,
  type GameEvent,
  type World,
} from '../sim/index.ts';
import { createRegionPanel, lockedRegionAt, type RegionPanel } from './region-panel.ts';

/** Ten minutes of game ticks: far more than the starting tower needs to earn one unlock's gold. */
const EARN_TICKS = 60 * 60 * 10;

function newWorld(): World {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  return world;
}

/**
 * A locked region next to the start region, and a locked corner that shares no edge with it but does with `adjacent`.
 */
function regionsOf(world: World): { readonly adjacent: number; readonly far: number } {
  const regions = selectRegions(world);
  const far = regions.findIndex((region) => !region.unlocked && !region.unlockable);
  const corner = regions[far];
  const adjacent =
    corner === undefined
      ? -1
      : regions.findIndex(
          (region) =>
            region.unlockable && Math.abs(region.x - corner.x) + Math.abs(region.y - corner.y) === corner.size,
        );
  if (adjacent < 0 || far < 0) throw new Error('the start map has no adjacent or no far locked region');
  return { adjacent, far };
}

/** Plays `world` until it can afford `region`, unlocks it, and returns that step's events. */
function unlock(world: World, region: number): GameEvent[] {
  const cost = selectRegions(world)[region]?.cost.gold ?? Number.POSITIVE_INFINITY;
  for (let ticks = 0; selectHud(world).gold < cost; ticks++) {
    if (ticks > EARN_TICKS) throw new Error(`no ${cost} gold for an unlock in ${EARN_TICKS} ticks`);
    step(world);
  }
  enqueueCommand(world, { type: 'unlockRegion', region });
  step(world);
  const events = [...selectEvents(world)];
  if (!events.some((event) => event.type === 'regionUnlocked')) throw new Error(`region ${region} didn't unlock`);
  return events;
}

function byTestId(root: HTMLElement, id: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (element === null) throw new Error(`no [data-testid="${id}"]`);
  return element;
}

interface Mounted {
  readonly root: HTMLElement;
  readonly panel: RegionPanel;
  readonly sent: Command[];
  readonly world: World;
  readonly button: HTMLButtonElement;
}

function mount(): Mounted {
  const root = document.createElement('div');
  document.body.append(root);
  const sent: Command[] = [];
  const panel = createRegionPanel(root, (command) => sent.push(command));
  const world = newWorld();
  panel.update(world, { gold: 0, events: [] });
  const button = byTestId(root, 'region-unlock');
  if (!(button instanceof HTMLButtonElement)) throw new Error('region-unlock is not a button');
  return { root, panel, sent, world, button };
}

describe('createRegionPanel', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('starts hidden', () => {
    const { root } = mount();
    expect(byTestId(root, 'region-panel').hidden).toBe(true);
  });

  it('offers an adjacent region at its cost and unlocks it with the button', () => {
    const { root, panel, sent, world, button } = mount();
    const { adjacent } = regionsOf(world);
    const cost = selectRegions(world)[adjacent]?.cost.gold ?? 0;
    panel.show(adjacent);
    panel.update(world, { gold: cost, events: [] });

    const element = byTestId(root, 'region-panel');
    expect(element.hidden).toBe(false);
    expect(element.dataset['region']).toBe(String(adjacent));
    expect(element.dataset['state']).toBe('unlockable');
    expect(byTestId(root, 'region-cost').textContent).toBe(String(cost));
    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(false);

    button.click();
    expect(sent).toEqual([{ type: 'unlockRegion', region: adjacent }]);
  });

  it('disables the button and says how much gold is missing when gold is short, and enables it once there is enough', () => {
    const { root, panel, sent, world, button } = mount();
    const { adjacent } = regionsOf(world);
    const cost = selectRegions(world)[adjacent]?.cost.gold ?? 0;
    panel.show(adjacent);
    panel.update(world, { gold: cost - 30, events: [] });

    expect(byTestId(root, 'region-panel').dataset['state']).toBe('gold');
    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(true);
    expect(byTestId(root, 'region-panel-reason').textContent).toBe('Not enough gold: 30 more needed.');
    button.click();
    expect(sent).toEqual([]);

    panel.update(world, { gold: cost, events: [] });
    expect(byTestId(root, 'region-panel').dataset['state']).toBe('unlockable');
    expect(button.disabled).toBe(false);
  });

  it('says a region with no unlocked neighbour must wait, with no button', () => {
    const { root, panel, world, button } = mount();
    const { far } = regionsOf(world);
    panel.show(far);
    panel.update(world, { gold: 10_000, events: [] });

    expect(byTestId(root, 'region-panel').hidden).toBe(false);
    expect(byTestId(root, 'region-panel').dataset['state']).toBe('not-adjacent');
    expect(byTestId(root, 'region-panel-reason').textContent).toBe('Unlock a region next to it first.');
    expect(button.hidden).toBe(true);
  });

  it('closes on show(null)', () => {
    const { root, panel, world } = mount();
    panel.show(regionsOf(world).adjacent);
    panel.update(world, { gold: 0, events: [] });
    panel.show(null);
    panel.update(world, { gold: 0, events: [] });

    const element = byTestId(root, 'region-panel');
    expect(element.hidden).toBe(true);
    expect(element.dataset['region']).toBeUndefined();
    expect(element.dataset['state']).toBeUndefined();
    expect(panel.region).toBeNull();
  });

  it('closes once the region it shows is unlocked', () => {
    const { root, panel, world } = mount();
    const { adjacent } = regionsOf(world);
    panel.show(adjacent);
    panel.update(world, { gold: 0, events: [] });
    const events = unlock(world, adjacent);
    panel.update(world, { gold: 0, events });
    expect(byTestId(root, 'region-panel').hidden).toBe(true);
    expect(panel.region).toBeNull();
  });

  it('turns a far region into an offer at the new cost once a neighbour of it unlocks', () => {
    const { root, panel, world, button } = mount();
    const { adjacent, far } = regionsOf(world);
    panel.show(far);
    panel.update(world, { gold: 10_000, events: [] });
    expect(byTestId(root, 'region-panel').dataset['state']).toBe('not-adjacent');

    const events = unlock(world, adjacent);
    const cost = selectRegions(world)[far]?.cost.gold ?? 0;
    panel.update(world, { gold: cost, events });
    expect(byTestId(root, 'region-panel').dataset['state']).toBe('unlockable');
    expect(byTestId(root, 'region-cost').textContent).toBe(String(cost));
    expect(button.hidden).toBe(false);
  });

  it('closes on a new world', () => {
    const { root, panel, world } = mount();
    panel.show(regionsOf(world).adjacent);
    panel.update(world, { gold: 0, events: [] });
    panel.update(newWorld(), { gold: 0, events: [] });
    expect(byTestId(root, 'region-panel').hidden).toBe(true);
  });
});

describe('lockedRegionAt', () => {
  it('maps a tile to the locked region whose bounds hold it, and to null in an unlocked region or off the map', () => {
    const world = newWorld();
    const regions = selectRegions(world);
    const { adjacent } = regionsOf(world);
    const region = regions[adjacent];
    if (region === undefined) throw new Error('no region');
    expect(lockedRegionAt(regions, { x: region.x, y: region.y })).toBe(adjacent);
    expect(lockedRegionAt(regions, { x: region.x + region.size - 1, y: region.y + region.size - 1 })).toBe(adjacent);
    const start = regions.find((candidate) => candidate.unlocked);
    if (start === undefined) throw new Error('no unlocked region');
    expect(lockedRegionAt(regions, { x: start.x + 1, y: start.y + 1 })).toBeNull();
    expect(lockedRegionAt(regions, { x: -1, y: 0 })).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { Enemy, Position, Renderable, Tower } from './components.ts';
import { addTowerComponents } from './utils/tower.ts';
import type { Entity, World } from './ecs/world.ts';
import { selectEvents, selectHud } from './selectors.ts';
import { setupGame } from './setup.ts';
import { field, START_TOWER_TILE } from './systems/testing.ts';
import { createWorld, step } from './world.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../tests/support/timeouts.ts';

type FirstLeak = { tick: number; wave: number; spawnedInWave: number; assetId: string };

/** Plays seed 1 with no commands until the first leak: when, in which wave, and which enemy from which wave. */
function firstLeak(world: World, maxTicks: number): FirstLeak {
  const spawnedIn = new Map<Entity, { wave: number; assetId: string }>();
  for (let i = 0; i < maxTicks; i++) {
    step(world);
    const { wave } = selectHud(world);
    for (const [entity, , { assetId }] of world.query(Enemy, Renderable)) {
      if (!spawnedIn.has(entity)) spawnedIn.set(entity, { wave, assetId });
    }
    const leak = selectEvents(world).find((event) => event.type === 'enemyLeaked');
    if (leak === undefined) continue;
    const enemy = spawnedIn.get(leak.entity);
    if (enemy === undefined) throw new Error('leaked an enemy never seen');
    return { tick: leak.tick, wave, spawnedInWave: enemy.wave, assetId: enemy.assetId };
  }
  throw new Error(`no leak in ${maxTicks} ticks`);
}

describe('default game', () => {
  it('starts with one tower.basic inside the west lane’s kink', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const towers = [...world.query(Tower, Position, Renderable)];
    expect(towers).toHaveLength(1);
    const [[, , position, renderable] = []] = towers;
    expect(position).toEqual({ x: START_TOWER_TILE.x + 0.5, y: START_TOWER_TILE.y + 0.5 });
    expect(renderable).toEqual({ assetId: 'tower.basic' });
  });

  /*
   * Waves (#274), seed 1, no commands: wave k has 5 + k enemies 1.5 s apart, a 10 s break once its field is clear
   * (#568), and +10% health a wave. Towers can't shoot into the fog (#455), and every region but the start is locked,
   * so they only fire once an enemy has crossed into the start region. One tower first leaks at tick 1600: a grunt of
   * wave 1, whose last enemies are still on the field (before #568 the break ran from the last spawn, so wave 2 had
   * started). Before the fog, when it shot into the west region, it held until tick 2920, while wave 3 spawned, a grunt
   * of wave 2; on the U it was tick 1493, wave 1's brute. A second tower beside it in the west lane's kink, the start
   * region's tile (1, 12), holds the west lane until tick 6009, after wave 3's last spawn, when a brute of that wave
   * leaks (before #568, tick 4150 in wave 4). Before the fog it held until tick 7578, in wave 6, a brute of that wave on
   * the north lane, which opens with wave 6 (#450). There is no lose state yet.
   */
  it('with seed 1 and one tower, first leaks in wave 1: one of its grunts, at tick 1600', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    expect(firstLeak(world, 36_000)).toEqual({ tick: 1600, wave: 1, spawnedInWave: 1, assetId: 'enemy.grunt' });
  });

  it('with seed 1 and a second tower at the start region’s (1, 12), leaks nothing until a brute of wave 3, at tick 6009', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const second = world.create();
    // The start region's tile (1, 12), from its core's north-west tile (2, 2).
    addTowerComponents((def, data) => world.add(second, def, data), field(-1, 10));
    expect(firstLeak(world, 36_000)).toEqual({ tick: 6009, wave: 3, spawnedInWave: 3, assetId: 'enemy.brute' });
  }, LONG_TEST_TIMEOUT_MS);
});

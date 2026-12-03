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
  it('starts with one tower.basic inside the U', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const towers = [...world.query(Tower, Position, Renderable)];
    expect(towers).toHaveLength(1);
    const [[, , position, renderable] = []] = towers;
    expect(position).toEqual({ x: START_TOWER_TILE.x + 0.5, y: START_TOWER_TILE.y + 0.5 });
    expect(renderable).toEqual({ assetId: 'tower.basic' });
  });

  /*
   * Waves (#274), seed 1, no commands: wave k has 5 + k enemies 1.5 s apart, a 10 s break after each, and +10% health a
   * wave. One tower first leaks at tick 1493, while wave 2 spawns: wave 1's brute (its 3rd spawn). Kills soon stop
   * keeping up: by about wave 10 (4 min) nearly every enemy leaks. A second tower at (9, 6) holds until tick 10823,
   * still in wave 8: that wave's brute, at 68 health. There is no lose state yet.
   */
  it('with seed 1 and one tower, first leaks in wave 2: wave 1’s brute, at tick 1493', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    expect(firstLeak(world, 36_000)).toEqual({ tick: 1493, wave: 2, spawnedInWave: 1, assetId: 'enemy.brute' });
  });

  it('with seed 1 and a second tower at (9, 6), leaks nothing until wave 8: its brute, at tick 10823', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const second = world.create();
    addTowerComponents((def, data) => world.add(second, def, data), field(9, 6));
    expect(firstLeak(world, 36_000)).toEqual({ tick: 10823, wave: 8, spawnedInWave: 8, assetId: 'enemy.brute' });
  }, LONG_TEST_TIMEOUT_MS);
});

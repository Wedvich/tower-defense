import { describe, expect, it } from 'vitest';
import { Enemy, Position, Renderable, Tower } from './components.ts';
import { TOWER_TILE } from './config.ts';
import { selectHud } from './selectors.ts';
import { setupGame } from './setup.ts';
import { stepN } from './systems/testing.ts';
import { createWorld } from './world.ts';

describe('default game', () => {
  it('starts with one tower.basic inside the U', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const towers = [...world.query(Tower, Position, Renderable)];
    expect(towers).toHaveLength(1);
    const [[, , position, renderable] = []] = towers;
    expect(position).toEqual({ x: TOWER_TILE.x + 0.5, y: TOWER_TILE.y + 0.5 });
    expect(renderable).toEqual({ assetId: 'tower.basic' });
  });

  it('with seed 1, leaks between 10% and 30% of spawned enemies over 10 minutes, and kills the rest', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    stepN(world, 36_000);
    const { kills, leaks } = selectHud(world);
    const spawned = kills + leaks + [...world.query(Enemy)].length;
    expect(leaks / spawned).toBeGreaterThanOrEqual(0.1);
    expect(leaks / spawned).toBeLessThanOrEqual(0.3);
    expect(kills).toBeGreaterThan(leaks);
  });
});

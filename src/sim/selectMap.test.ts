import { describe, expect, it } from 'vitest';
import { Regions } from './singletons.ts';
import { createWorld } from './world.ts';
import { selectMap, selectPlacement } from './selectors.ts';

describe('selectMap', () => {
  const world = createWorld({ seed: 1 });
  // `buildable` is the static map; a locked region (`'locked'`) is game state, and would hide the map's own reason.
  world.singleton(Regions).unlocked.fill(true);
  const map = selectMap(world);

  it('marks each tile buildable exactly when an empty tower placement there would pass the map’s rules', () => {
    let buildable = 0;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const index = y * map.width + x;
        const placement = selectPlacement(world, { x, y });
        const blockedByMap = !placement.ok && (placement.reason === 'terrain' || placement.reason === 'crater' || placement.reason === 'path');
        expect(map.buildable[index], `(${x}, ${y})`).toBe(!blockedByMap);
        if (map.buildable[index] === true) buildable++;
      }
    }
    expect(buildable).toBeGreaterThan(0);
  });

  it('has the crater’s centre, and leaves its 5×5 unbuildable', () => {
    expect(map.crater).toEqual({ x: 30.5, y: 30.5 });
    for (let y = 28; y <= 32; y++) {
      for (let x = 28; x <= 32; x++) {
        expect(map.buildable[y * map.width + x], `(${x}, ${y})`).toBe(false);
        expect(selectPlacement(world, { x, y })).toEqual({ ok: false, reason: 'crater' });
      }
    }
    expect(map.buildable[27 * map.width + 27]).toBe(true);
  });

  it('marks every lane tile on the map, and only those', () => {
    const laneTiles = new Set(map.lanes.flatMap(({ tiles }) => tiles.map(({ x, y }) => y * map.width + x)));
    expect(map.laneTile.filter(Boolean)).toHaveLength(laneTiles.size);
    for (const index of laneTiles) expect(map.laneTile[index]).toBe(true);
  });
});

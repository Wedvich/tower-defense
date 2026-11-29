import { describe, expect, it } from 'vitest';
import { PATH_WAYPOINTS } from '../config.ts';
import { pathLength, pathTiles, samplePath } from './path.ts';

describe('path utilities', () => {
  it('measures the default U as the sum of its legs', () => {
    expect(pathLength(PATH_WAYPOINTS)).toBe(12.5 + 7 + 12.5);
  });

  it('samples along segments, takes corners exactly and clamps to the ends', () => {
    expect(samplePath(PATH_WAYPOINTS, -1)).toEqual({ x: 0, y: 2.5, angle: 0 });
    expect(samplePath(PATH_WAYPOINTS, 5)).toEqual({ x: 5, y: 2.5, angle: 0 });
    // 0.5 past the first corner: straight down the second leg, not cutting across.
    expect(samplePath(PATH_WAYPOINTS, 13)).toEqual({ x: 12.5, y: 3, angle: Math.PI / 2 });
    expect(samplePath(PATH_WAYPOINTS, 20.5)).toEqual({ x: 11.5, y: 9.5, angle: Math.PI });
    expect(samplePath(PATH_WAYPOINTS, 1000)).toEqual({ x: 0, y: 9.5, angle: Math.PI });
  });

  it('skips zero-length segments', () => {
    const waypoints = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 4 },
    ];
    expect(samplePath(waypoints, 1)).toEqual({ x: 0, y: 1, angle: Math.PI / 2 });
  });

  it('lists every tile the default U covers once, in walking order', () => {
    const tiles = pathTiles(PATH_WAYPOINTS);
    const expected = [
      ...Array.from({ length: 13 }, (_, x) => ({ x, y: 2 })),
      ...Array.from({ length: 7 }, (_, i) => ({ x: 12, y: 3 + i })),
      ...Array.from({ length: 12 }, (_, i) => ({ x: 11 - i, y: 9 })),
    ];
    expect(tiles).toEqual(expected);
  });

  it('includes tiles a diagonal segment passes through', () => {
    expect(pathTiles([{ x: 0.5, y: 0.5 }, { x: 2.5, y: 2.5 }])).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { createWorld, selectMap } from '../sim/index.ts';
import { createPathTiles } from './path.ts';

describe('createPathTiles', () => {
  it('places one model per path tile, centred on the tile', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // placeholder until terrain.path is registered
    const map = selectMap(createWorld({ seed: 1 }));
    const { tiles } = map.lanes.find(({ region }) => region === map.start) ?? { tiles: [] };
    const core = map.regions[map.start]?.core ?? { x: 0, y: 0 };
    const group = createPathTiles(tiles);

    expect(group.children).toHaveLength(tiles.length);
    // The start lane's U, in the start region's core: it enters at the core's west edge, row 2, and leaves on row 10.
    expect(group.children[0]?.position.toArray()).toEqual([core.x + 0.5, 0, core.y + 2.5]);
    expect(group.children.at(-1)?.position.toArray()).toEqual([core.x + 0.5, 0, core.y + 10.5]);
  });
});

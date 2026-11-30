import { describe, expect, it, vi } from 'vitest';
import { createWorld, selectPath } from '../sim/index.ts';
import { createPathTiles } from './path.ts';

describe('createPathTiles', () => {
  it('places one model per path tile, centred on the tile', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // placeholder until terrain.path is registered
    const { tiles } = selectPath(createWorld({ seed: 1 }));
    const group = createPathTiles(tiles);

    expect(group.children).toHaveLength(tiles.length);
    expect(group.children[0]?.position.toArray()).toEqual([0.5, 0, 2.5]);
    expect(group.children.at(-1)?.position.toArray()).toEqual([0.5, 0, 10.5]);
  });
});

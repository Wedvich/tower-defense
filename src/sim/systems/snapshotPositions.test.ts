import { describe, expect, it } from 'vitest';
import { Facing, PreviousFacing, Tower } from '../components.ts';
import { setupGame } from '../setup.ts';
import { createWorld, step } from '../world.ts';

describe('SnapshotFacings', () => {
  it('keeps the default tower’s PreviousFacing one tick behind its Facing while it turns', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const [[tower] = []] = [...world.query(Tower)];
    if (tower === undefined) throw new Error('no tower');

    let last = world.get(tower, Facing)?.angle;
    let turned = 0;
    for (let i = 0; i < 600; i++) {
      step(world);
      const facing = world.get(tower, Facing)?.angle;
      expect(world.get(tower, PreviousFacing)?.angle).toBe(last);
      if (facing !== last) turned++;
      last = facing;
    }
    expect(turned).toBeGreaterThan(0);
  });
});

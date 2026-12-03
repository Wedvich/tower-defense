import { describe, expect, it } from 'vitest';
import { Facing, Pitch, PreviousFacing, PreviousPitch, Tower } from '../components.ts';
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
    for (let i = 0; i < 1_200; i++) {
      step(world);
      const facing = world.get(tower, Facing)?.angle;
      expect(world.get(tower, PreviousFacing)?.angle).toBe(last);
      if (facing !== last) turned++;
      last = facing;
    }
    expect(turned).toBeGreaterThan(0);
  });
});

describe('SnapshotPitches', () => {
  it('keeps the default tower’s PreviousPitch one tick behind its Pitch while it tilts', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const [[tower] = []] = [...world.query(Tower)];
    if (tower === undefined) throw new Error('no tower');

    let last = world.get(tower, Pitch)?.angle;
    let tilted = 0;
    for (let i = 0; i < 1_200; i++) {
      step(world);
      const pitch = world.get(tower, Pitch)?.angle;
      expect(world.get(tower, PreviousPitch)?.angle).toBe(last);
      if (pitch !== last) tilted++;
      last = pitch;
    }
    expect(tilted).toBeGreaterThan(0);
  });
});

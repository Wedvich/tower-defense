import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { fromScene, toScene } from './coords.ts';

describe('fromScene', () => {
  it('inverts toScene', () => {
    for (const [x, y, elevation] of [[0, 0, 0], [6.5, 6.5, 0], [-3, 12.25, 1.5]] as const) {
      expect(fromScene(toScene(x, y, elevation, new Vector3()))).toEqual({ x, y, elevation });
    }
  });
});

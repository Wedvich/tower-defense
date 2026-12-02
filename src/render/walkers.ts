import type { Object3D } from 'three';
import { BRUTE_STRIDE, setBruteWalkPhase } from './models/brute.ts';
import { GRUNT_STRIDE, setWalkPhase } from './models/grunt.ts';

/** A model that walks: its pose setter, and the tiles one walk cycle covers. */
export interface Walker {
  readonly setWalkPhase: (model: Object3D, phase: number) => void;
  readonly stride: number;
}

/** Walking models by asset id, for objects and instances alike. A new walker is a new row. */
export const WALKERS: ReadonlyMap<string, Walker> = new Map([
  ['enemy.grunt', { setWalkPhase, stride: GRUNT_STRIDE }],
  ['enemy.brute', { setWalkPhase: setBruteWalkPhase, stride: BRUTE_STRIDE }],
]);

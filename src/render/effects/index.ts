/**
 * Effects triggered by sim events: particles, trails, impact flashes (docs/ARCHITECTURE.md, "Assets").
 * Owner: artist. Stub from #6; the renderer already calls it every frame.
 */
import type { Scene } from 'three';
import type { GameEvent } from '../../sim/index.ts';

export interface Effects {
  /** Events from every step since the last frame, in order. */
  handle(events: readonly GameEvent[]): void;
  /** Advances running effects by real (not sim) time. */
  update(realSeconds: number): void;
  /** Drops every running effect, e.g. on restart. */
  clear(): void;
}

export function createEffects(scene: Scene): Effects {
  void scene;
  return {
    handle() {},
    update() {},
    clear() {},
  };
}

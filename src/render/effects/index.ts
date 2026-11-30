/**
 * Effects triggered by sim events (docs/ARCHITECTURE.md, "Assets"). Owner: artist.
 *
 * - `enemyHit` → `effect.hit` (hit.ts), `enemyKilled` → `effect.death` (death.ts).
 * - Effects advance by game time, so they freeze on pause and scale with ×2/×4.
 * - Instances are pooled per kind and reused; geometries and materials are module singletons.
 *   Steady play allocates nothing after warm-up. Each kind has a cap on concurrent instances:
 *   past it the oldest one restarts, bounding cost under mass deaths at ×4 speed.
 */
import type { Scene } from 'three';
import type { GameEvent } from '../../sim/index.ts';
import { createDeath } from './death.ts';
import type { Effect } from './effect.ts';
import { createHit } from './hit.ts';

export interface Effects {
  /** Events from every step since the last frame, in order. */
  handle(events: readonly GameEvent[]): void;
  /** Advances running effects by game time: frozen on pause, faster at ×2/×4. */
  update(gameSeconds: number): void;
  /** Drops every running effect, e.g. on restart. */
  clear(): void;
}

const HIT_CAP = 48;
const DEATH_CAP = 32;

interface Pool {
  readonly build: () => Effect;
  readonly cap: number;
  readonly free: Effect[];
  /** Oldest first. */
  readonly active: Effect[];
}

export function createEffects(scene: Scene): Effects {
  const hits: Pool = { build: createHit, cap: HIT_CAP, free: [], active: [] };
  const deaths: Pool = { build: createDeath, cap: DEATH_CAP, free: [], active: [] };
  const pools = [hits, deaths] as const;

  function play(pool: Pool, x: number, y: number, seed: number): void {
    const recycled = pool.active.length >= pool.cap ? pool.active.shift() : undefined;
    const effect = recycled ?? pool.free.pop() ?? pool.build();
    effect.start(x, y, seed);
    pool.active.push(effect);
    if (recycled === undefined) scene.add(effect.object);
  }

  return {
    handle(events) {
      for (const event of events) {
        if (event.type === 'enemyHit') play(hits, event.x, event.y, event.entity * 31 + event.tick);
        else if (event.type === 'enemyKilled') play(deaths, event.x, event.y, event.entity * 31 + event.tick);
      }
    },
    update(gameSeconds) {
      for (const pool of pools) {
        let kept = 0;
        for (const effect of pool.active) {
          if (effect.update(gameSeconds)) {
            pool.active[kept++] = effect;
            continue;
          }
          scene.remove(effect.object);
          pool.free.push(effect);
        }
        pool.active.length = kept;
      }
    },
    clear() {
      for (const pool of pools) {
        for (const effect of pool.active) scene.remove(effect.object);
        pool.free.push(...pool.active);
        pool.active.length = 0;
      }
    },
  };
}

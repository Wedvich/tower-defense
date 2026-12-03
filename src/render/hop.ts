import type { Entity, GameEvent, Point } from '../sim/index.ts';
import type { EnemyPose } from './enemies.ts';
import { CRATER_LAVA_HEIGHT } from './models/index.ts';
import { CRATER_RIM_HEIGHT } from './models/volcano.ts';

/** Game ticks a leaking enemy's hop into the crater takes: 0.4 s. A splash on landing starts this long after the leak. */
export const HOP_TICKS = 24;
/** Tiles the hop's apex rises above the rim, so the enemy's feet clear it where the hop crosses it. */
const HOP_RIM_CLEARANCE = 0.3;
/** Height of the hop's apex above the ground, in tiles. */
export const HOP_APEX = CRATER_RIM_HEIGHT + HOP_RIM_CLEARANCE;

/**
 * Lift `h(p) = a·p² + b·p` at progress `p` in [0, 1]: 0 at the start, `CRATER_LAVA_HEIGHT` at the end, with `HOP_APEX`
 * as its maximum. From `a + b = lava` and `−b² / 4a = apex`; the steeper root puts the apex inside the hop.
 */
function parabola(apex: number, lava: number): { readonly a: number; readonly b: number } {
  const a = -(2 * apex - lava) - Math.sqrt((2 * apex - lava) ** 2 - lava ** 2);
  return { a, b: lava - a };
}

const { a: A, b: B } = parabola(HOP_APEX, CRATER_LAVA_HEIGHT);

/** Height above the ground at hop progress `p` in [0, 1]. */
export function hopLift(p: number): number {
  return A * p * p + B * p;
}

/** One hop: from where an enemy leaked to the crater's centre, starting on the leak's tick. */
export interface Hop {
  readonly entity: Entity;
  readonly assetId: string;
  readonly from: Point;
  readonly to: Point;
  readonly tick: number;
}

/**
 * The hop's pose at game time `gameTicks` (the clock's tick plus alpha), or undefined once it has landed. Rest pose,
 * fully faded in, no bar, facing the centre. Clamped at its start, so a frame drawn before the leak's tick holds it there.
 */
export function hopPose(hop: Hop, gameTicks: number): EnemyPose | undefined {
  const p = Math.max(0, gameTicks - hop.tick) / HOP_TICKS;
  if (p >= 1) return undefined;
  const { from, to } = hop;
  return {
    x: from.x + (to.x - from.x) * p,
    y: from.y + (to.y - from.y) * p,
    lift: hopLift(p),
    yaw: Math.atan2(to.y - from.y, to.x - from.x),
    walked: undefined,
    fade: 1,
    health: undefined,
  };
}

/**
 * Leaking enemies hopping into the crater, drawn after the sim destroyed them on the rim (docs/ARCHITECTURE.md, "The
 * hop"). Render state only, on game time: a hop holds while paused and speeds up at ×2/×4.
 */
export class Hops {
  private readonly hops: Hop[] = [];

  /** Starts a hop on each `enemyLeaked`; none on a map without a crater, where the enemy vanishes at the exit. */
  handle(events: readonly GameEvent[], crater: Point | null): void {
    if (crater === null) return;
    for (const event of events) {
      if (event.type !== 'enemyLeaked') continue;
      const { entity, assetId, x, y, tick } = event;
      this.hops.push({ entity, assetId, from: { x, y }, to: crater, tick });
    }
  }

  /** Calls `draw` with each running hop's pose at `gameTicks`, and drops the hops that have landed. */
  each(gameTicks: number, draw: (hop: Hop, pose: EnemyPose) => void): void {
    let kept = 0;
    for (const hop of this.hops) {
      const pose = hopPose(hop, gameTicks);
      if (pose === undefined) continue;
      draw(hop, pose);
      this.hops[kept++] = hop;
    }
    this.hops.length = kept;
  }

  get size(): number {
    return this.hops.length;
  }

  clear(): void {
    this.hops.length = 0;
  }
}

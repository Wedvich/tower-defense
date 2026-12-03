/**
 * What the bench's scenarios share: the scenario shape, the enemy builder and the kill/leak guard. Each scenario module
 * (`stress.ts`, `bigmap.ts`) exports one `Scenario`, which `bench.ts` drives.
 */
import type { EnemyType } from '../../../src/sim/config.ts';
import type { Entity, World } from '../../../src/sim/ecs/world.ts';
import type { GameEvent } from '../../../src/sim/events.ts';
import { addEnemyComponents } from '../../../src/sim/utils/enemy.ts';
import type { PathGeometry } from '../../../src/sim/utils/path.ts';

/** A lane enemies walk: its index into `GameMap.lanes` and its path. */
export interface Lane {
  readonly index: number;
  readonly geometry: PathGeometry;
}

/** Enemies that left the field during a timed span, by way out. */
export interface Flow {
  readonly kills: number;
  readonly leaks: number;
}

export interface Scenario {
  readonly name: string;
  readonly params: { readonly seed: number };
  /** A fresh, unprimed world. */
  create(seed?: number): World;
  /** One sim step plus top-up: the unit the sim bench times. */
  step(world: World): void;
  /** Replaces the enemies `events` says left the field; returns how many it added. */
  topUp(world: World, events: readonly GameEvent[]): number;
  assertFlow(flow: Flow): void;
}

/**
 * Adds an enemy `distance` tiles along `lane` with the sim's own builder, so it gets every component `Spawn` gives one (#218: a hand-built enemy
 * without `LeakCost` never leaked).
 */
export function addEnemy(world: World, lane: Lane, type: EnemyType, distance: number): Entity {
  const entity = world.create();
  addEnemyComponents((def, data) => world.add(entity, def, data), world, lane.index, type, distance);
  return entity;
}

/**
 * Smallest share of the enemies leaving the field that each way out (kill, leak) must take. The stress scene runs
 * ~70/30; with the leak path broken (#218) it read 165 kills to 1 leak, the one from an enemy `Spawn` built itself, so a
 * plain "above zero" check would have passed it.
 */
const MIN_SHARE = 0.1;

/**
 * Throws unless both ways an enemy leaves the field ran during a timed span. If either stops (an enemy built without a
 * component its system needs, #218), enemies pile up, top-up stops replacing them and the bench times a different
 * scene without any other sign.
 */
export function assertFlow(scenario: string, { kills, leaks }: Flow): void {
  const floor = MIN_SHARE * (kills + leaks);
  if (kills > 0 && leaks > 0 && kills >= floor && leaks >= floor) return;
  throw new Error(`${scenario} scene broken: ${kills} kills and ${leaks} leaks in the timed ticks; each must be at least ${MIN_SHARE * 100}% of both (#218)`);
}

/** Counts the enemies `events` says were killed or leaked: the ones top-up replaces. */
export function leftField(events: readonly GameEvent[]): number {
  let n = 0;
  for (const event of events) if (event.type === 'enemyKilled' || event.type === 'enemyLeaked') n++;
  return n;
}

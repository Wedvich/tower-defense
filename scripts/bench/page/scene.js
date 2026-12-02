/**
 * What the bench's scenarios share: the enemy builder and the kill/leak guard. Each scenario module (`stress.js`,
 * `bigmap.js`) exports one scenario object with the same shape, which `bench.js` drives:
 *
 *   { name, params, create(seed), step(world), topUp(world, events), assertFlow({ kills, leaks }) }
 */
import { addEnemyComponents } from '../../../src/sim/utils/enemy.ts';

/**
 * Adds an enemy `distance` tiles along `lane` (`{ index, geometry }`: its index into `GameMap.lanes`, undefined before
 * #285, and its path) with the sim's own builder, so it gets every component `Spawn` gives one (#218: a hand-built enemy
 * without `LeakCost` never leaked).
 */
export function addEnemy(world, lane, type, distance) {
  const entity = world.create();
  const add = (def, data) => world.add(entity, def, data);
  // Since #336 the builder takes the world and a lane index and samples the lane itself; before, it took the geometry.
  if (addEnemyComponents.length === 5) addEnemyComponents(add, world, lane.index, type, distance);
  else addEnemyComponents(add, lane.geometry, type, distance);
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
export function assertFlow(scenario, { kills, leaks }) {
  const floor = MIN_SHARE * (kills + leaks);
  if (kills > 0 && leaks > 0 && kills >= floor && leaks >= floor) return;
  throw new Error(`${scenario} scene broken: ${kills} kills and ${leaks} leaks in the timed ticks; each must be at least ${MIN_SHARE * 100}% of both (#218)`);
}

/** Counts the enemies `events` says were killed or leaked: the ones top-up replaces. */
export function leftField(events) {
  let n = 0;
  for (const event of events) if (event.type === 'enemyKilled' || event.type === 'enemyLeaked') n++;
  return n;
}

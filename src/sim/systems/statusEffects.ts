import { Armour, Position, StatusEffects as StatusEffectsComponent } from '../components.ts';
import { DT } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';
import { endStatus, isActive } from '../utils/status.ts';

/**
 * Wears the armour of each corroded enemy by `strength × DT` a tick, never below 0 and never into health. When the wear
 * empties it, ends the corrosion and emits `armourBroken`. When a hit emptied it this tick, `applyDamage` already
 * emitted `armourBroken`, so it only ends the corrosion. Each enemy is independent, so the query's order doesn't
 * matter.
 */
export const StatusEffects = defineSystem('StatusEffects', (world) => {
  const { tick } = world.singleton(Time);
  for (const [entity, statuses, armour] of world.query(StatusEffectsComponent, Armour)) {
    const corroded = statuses.corroded;
    if (!isActive(corroded, tick)) continue;
    if (armour.current <= 0) {
      endStatus(corroded, tick);
      continue;
    }
    armour.current = Math.max(0, armour.current - corroded.strength * DT);
    if (armour.current > 0) continue;
    endStatus(corroded, tick);
    const position = world.get(entity, Position) ?? { x: 0, y: 0 };
    emitEvent(world, { type: 'armourBroken', entity, x: position.x, y: position.y, tick });
  }
});

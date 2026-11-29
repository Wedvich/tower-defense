/**
 * TEMPORARY walking-skeleton demo: one cube circling the middle of the map.
 * Remove this file, its entry in systems/order.ts and its call in setup.ts
 * once the MVP's enemies exist.
 */
import { Position, PreviousPosition, Renderable } from './components.ts';
import { DT, MAP_HEIGHT, MAP_WIDTH } from './config.ts';
import { defineComponent, defineSystem, type Entity, type World } from './ecs/world.ts';

export type DemoOrbitData = { centerX: number; centerY: number; radius: number; angle: number; angularSpeed: number };
export const DemoOrbit = defineComponent<DemoOrbitData>('DemoOrbit');

export const DemoMovement = defineSystem('DemoMovement', (world) => {
  for (const [, orbit, position] of world.query(DemoOrbit, Position)) {
    orbit.angle = (orbit.angle + orbit.angularSpeed * DT) % (2 * Math.PI);
    position.x = orbit.centerX + orbit.radius * Math.cos(orbit.angle);
    position.y = orbit.centerY + orbit.radius * Math.sin(orbit.angle);
  }
});

/** Immediate API: call during setup only. */
export function spawnDemo(world: World): Entity {
  const orbit: DemoOrbitData = { centerX: MAP_WIDTH / 2, centerY: MAP_HEIGHT / 2, radius: 4, angle: 0, angularSpeed: 1 };
  const start = { x: orbit.centerX + orbit.radius, y: orbit.centerY };
  const entity = world.create();
  world.add(entity, DemoOrbit, orbit);
  world.add(entity, Position, { ...start });
  world.add(entity, PreviousPosition, { ...start });
  world.add(entity, Renderable, { assetId: 'demo.cube' });
  return entity;
}

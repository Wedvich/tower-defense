import { defineSystem } from '../ecs/world.ts';
import { Time } from '../singletons.ts';

export const AdvanceTime = defineSystem('AdvanceTime', (world) => {
  world.singleton(Time).tick += 1;
});

import { Mesh, Object3D, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { DT, type GameEvent } from '../../sim/index.ts';
import { ARMOUR_BREAK_SECONDS, createArmourBreak } from './armourBreak.ts';
import { createDamageText, DAMAGE_TEXT_SECONDS } from './damageText.ts';
import { createDeath, DEATH_SECONDS } from './death.ts';
import type { Effect } from './effect.ts';
import { createGoldText, GOLD_TEXT_SECONDS } from './goldText.ts';
import { createHit, HIT_SECONDS } from './hit.ts';
import { createEffects, MINE_GOLD_TEXT_HEIGHT } from './index.ts';
import { createMiss, missSeconds } from './miss.ts';
import { createMuzzle, MUZZLE_SECONDS } from './muzzle.ts';
import { createTowerLand, TOWER_LAND_SECONDS } from './towerLand.ts';
import { startEffects } from './testing.ts';
import { createUpgrade, UPGRADE_SECONDS } from './upgrade.ts';

const hit = (id: number, x = 2, y = 3, height = 0.6): GameEvent => ({
  type: 'enemyHit',
  entity: id,
  x,
  y,
  height,
  assetId: 'enemy.grunt',
  damage: 1,
  armourDamage: 0,
  corroded: false,
  tick: 10,
});
const killed = (id: number, x = 2, y = 3, bounty = 2): GameEvent => ({ type: 'enemyKilled', entity: id, x, y, bounty, tick: 10 });

function sceneWithContent(): Scene {
  const scene = new Scene();
  scene.add(new Object3D(), new Object3D());
  return scene;
}

function meshes(object: Object3D): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

describe('createEffects', () => {
  it('plays a hit, its damage number, a death and its gold, and removes them once the gold text ends', () => {
    const scene = sceneWithContent();
    const effects = createEffects(scene);

    startEffects(effects, [hit(1), killed(1)]);
    expect(scene.children.map((child) => child.name)).toEqual([
      '',
      '',
      'effect.hit',
      'effect.damageText',
      'effect.death',
      'effect.goldText',
    ]);
    effects.update(GOLD_TEXT_SECONDS);

    expect(scene.children).toHaveLength(2);
  });

  it('places effects at the event position and makes hit and death visibly different', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    startEffects(effects, [hit(1, 4, 7), killed(2, 5, 1)]);
    const hitEffect = scene.getObjectByName('effect.hit');
    const deathEffect = scene.getObjectByName('effect.death');
    if (hitEffect === undefined || deathEffect === undefined) throw new Error('expected two effects');

    expect(hitEffect.position.x).toBe(4);
    expect(hitEffect.position.z).toBe(7);
    expect(deathEffect.position.x).toBe(5);
    expect(deathEffect.position.z).toBe(1);
    const materials = (object: Object3D): Set<unknown> => new Set(meshes(object).map((mesh) => mesh.material));
    expect(materials(hitEffect)).not.toEqual(materials(deathEffect));
  });

  it('plays a hit at its contact point and the bolt height there, also when the effect is reused', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    startEffects(effects, [hit(1, 4.2, 7.3, 0.45)]);
    const first = scene.getObjectByName('effect.hit');
    expect(first?.position.toArray()).toEqual([4.2, 0.45, 7.3]);

    effects.update(1);
    startEffects(effects, [hit(2, 1.5, 2.5, 0.71)]);
    const second = scene.getObjectByName('effect.hit');
    expect(second).toBe(first);
    expect(second?.position.toArray()).toEqual([1.5, 0.71, 2.5]);
  });

  it('keeps short effects running for part of their life, then ends them', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    startEffects(effects, [killed(1, 2, 3, 0)]);
    effects.update(0.3);
    expect(scene.children).toHaveLength(1);
    effects.update(0.3);
    expect(scene.children).toHaveLength(0);
  });

  it('clear removes every running effect at once', () => {
    const scene = sceneWithContent();
    const effects = createEffects(scene);

    startEffects(effects, [hit(1), hit(2), killed(3)]);
    effects.clear();

    expect(scene.children).toHaveLength(2);
  });

  it('reuses finished effect objects instead of building new ones', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    startEffects(effects, [killed(1, 2, 3, 0)]);
    const first = scene.children[0];
    effects.update(1);
    startEffects(effects, [killed(2, 2, 3, 0)]);

    expect(scene.children[0]).toBe(first);
  });

  it('caps concurrent effects under mass deaths by restarting the oldest', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    startEffects(effects, Array.from({ length: 500 }, (_, i) => killed(i)));
    const running = scene.children.length;
    expect(running).toBeLessThan(100);
    startEffects(effects, Array.from({ length: 500 }, (_, i) => hit(i)));
    expect(scene.children.length).toBeLessThan(running + 100);

    effects.update(GOLD_TEXT_SECONDS);
    expect(scene.children).toHaveLength(0);
  });
});

/** Every node's transform, visibility, opacity and morph weights: what an effect draws. */
function pose(object: Object3D): unknown[] {
  const found: unknown[] = [];
  object.traverse((child) => {
    found.push(child.name, child.visible, ...child.position.toArray(), ...child.quaternion.toArray());
    found.push(...child.scale.toArray());
    if (!(child instanceof Mesh)) return;
    const materials: unknown[] = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (typeof material === 'object' && material !== null && 'opacity' in material) found.push(material.opacity);
    }
    found.push(...(child.morphTargetInfluences ?? []));
  });
  return found;
}

const TICK = 500;
const SEED = 7 * 31 + TICK;

interface Case {
  readonly name: string;
  readonly event: Extract<GameEvent, { entity: number }>;
  readonly life: number;
  /** The effect `handle` should play for `event`, started and set up the same way, at age 0. */
  readonly reference: () => Effect;
}

const CASES: readonly Case[] = [
  {
    name: 'effect.hit',
    event: { type: 'enemyHit', entity: 7, x: 3, y: 4, height: 0.5, assetId: '', damage: 12, armourDamage: 0, corroded: false, tick: TICK },
    life: HIT_SECONDS,
    reference: () => {
      const effect = createHit();
      effect.start(3, 4, SEED);
      effect.lift(0.5);
      return effect;
    },
  },
  {
    name: 'effect.damageText',
    event: { type: 'enemyHit', entity: 7, x: 3, y: 4, height: 0.5, assetId: '', damage: 12, armourDamage: 0, corroded: false, tick: TICK },
    life: DAMAGE_TEXT_SECONDS,
    reference: () => {
      const effect = createDamageText();
      effect.start(3, 4, SEED);
      effect.show(12);
      effect.overBar(undefined);
      return effect;
    },
  },
  {
    name: 'effect.death',
    event: { type: 'enemyKilled', entity: 7, x: 3, y: 4, bounty: 0, tick: TICK },
    life: DEATH_SECONDS,
    reference: () => {
      const effect = createDeath();
      effect.start(3, 4, SEED);
      return effect;
    },
  },
  {
    name: 'effect.goldText',
    event: { type: 'resourceProduced', entity: 7, resource: 'gold', amount: 3, x: 3, y: 4, tick: TICK },
    life: GOLD_TEXT_SECONDS,
    reference: () => {
      const effect = createGoldText();
      effect.start(3, 4, SEED);
      effect.lift(MINE_GOLD_TEXT_HEIGHT);
      effect.show(3);
      return effect;
    },
  },
  {
    name: 'effect.miss',
    event: { type: 'projectileMissed', entity: 7, x: 3, y: 4, heading: 1, speed: 8, tick: TICK },
    life: missSeconds(8),
    reference: () => {
      const effect = createMiss();
      effect.start(3, 4, SEED);
      effect.fly(1, 8);
      return effect;
    },
  },
  {
    name: 'effect.towerLand',
    event: { type: 'towerLanded', entity: 7, x: 3, y: 4, tick: TICK },
    life: TOWER_LAND_SECONDS,
    reference: () => {
      const effect = createTowerLand();
      effect.start(3, 4, SEED);
      return effect;
    },
  },
  {
    name: 'effect.upgrade',
    event: { type: 'towerUpgraded', entity: 7, tier: 'basic.2', level: 2, assetId: 'tower.basic.2', x: 3, y: 4, tick: TICK },
    life: UPGRADE_SECONDS,
    reference: () => {
      const effect = createUpgrade();
      effect.start(3, 4, SEED);
      return effect;
    },
  },
  {
    name: 'effect.armourBreak',
    event: { type: 'armourBroken', entity: 7, x: 3, y: 4, tick: TICK },
    life: ARMOUR_BREAK_SECONDS,
    reference: () => {
      const effect = createArmourBreak();
      effect.start(3, 4, SEED);
      return effect;
    },
  },
  {
    name: 'effect.muzzle',
    event: { type: 'towerFired', entity: 7, x: 3, y: 4, angle: 0.7, pitch: 0.2, tick: TICK },
    life: MUZZLE_SECONDS,
    reference: () => {
      const effect = createMuzzle();
      effect.start(3, 4, SEED);
      effect.aim(0.7, 0.2);
      return effect;
    },
  },
];

function named(scene: Scene, name: string): Object3D[] {
  return scene.children.filter((child) => child.name === name);
}

/** Whole ticks of life: an event this many ticks old is at or past its effect's end. */
const lifeTicks = (life: number): number => Math.ceil(life / DT - 1e-9);

describe('createEffects, on an old event', () => {
  // A paused frame (the debug hook's step) runs 0 seconds; one at ×4 runs 4 ticks. Neither ages a new effect.
  it.each(CASES.flatMap((effect) => [0, 4].map((frameTicks) => ({ ...effect, frameTicks }))))(
    'starts $name as many ticks into its life as the event is old ($frameTicks-tick frame)',
    ({ name, event, life, reference, frameTicks }) => {
      // Fractions are the frame's alpha.
      for (const age of [0, 0.25, 1.5, 5.75, lifeTicks(life) - 1]) {
        const scene = new Scene();
        const effects = createEffects(scene);
        effects.handle([event], { crater: null, gameTicks: TICK + age });
        effects.update(frameTicks * DT);
        const [played] = named(scene, name);
        if (played === undefined) throw new Error(`expected ${name} at age ${age}`);

        const expected = reference();
        expect(expected.update(age * DT)).toBe(true);
        expect(pose(played)).toEqual(pose(expected.object));
      }
    },
  );

  it.each(CASES)('starts no $name for an event at or past its life', ({ name, event, life }) => {
    for (const age of [lifeTicks(life), lifeTicks(life) + 1, 600]) {
      const scene = new Scene();
      createEffects(scene).handle([event], { crater: null, gameTicks: TICK + age });
      expect(named(scene, name)).toHaveLength(0);
    }
  });

  it.each(CASES)('takes no pooled $name for an expired event, even with the pool full', ({ name, event, life }) => {
    const scene = new Scene();
    const effects = createEffects(scene);
    const live = Array.from({ length: 100 }, (_, i): GameEvent => ({ ...event, entity: i }));
    effects.handle(live, { crater: null, gameTicks: TICK });
    effects.update(2 * DT);
    const running = named(scene, name);
    const before = running.map(pose);

    effects.handle([event], { crater: null, gameTicks: TICK + lifeTicks(life) });
    effects.update(0);

    expect(named(scene, name)).toEqual(running);
    expect(running.map(pose)).toEqual(before);
  });

  it('runs a new effect to its age and older ones by the frame, in the same frame', () => {
    const scene = new Scene();
    const effects = createEffects(scene);
    const death = (entity: number, tick: number): GameEvent => ({
      type: 'enemyKilled',
      entity,
      x: 3,
      y: 4,
      bounty: 0,
      tick,
    });
    effects.handle([death(1, TICK)], { crater: null, gameTicks: TICK + 1 });
    effects.update(DT);
    effects.handle([death(2, TICK + 2)], { crater: null, gameTicks: TICK + 5 });
    effects.update(4 * DT);

    const [older, newer] = named(scene, 'effect.death');
    const expected = (seed: number, ...frameTicks: readonly number[]): unknown[] => {
      const effect = createDeath();
      effect.start(3, 4, seed);
      for (const ticks of frameTicks) effect.update(ticks * DT);
      return pose(effect.object);
    };
    expect(older === undefined ? undefined : pose(older)).toEqual(expected(1 * 31 + TICK, 1, 4));
    expect(newer === undefined ? undefined : pose(newer)).toEqual(expected(2 * 31 + TICK + 2, 3));
  });
});

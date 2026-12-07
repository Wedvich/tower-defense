import { describe, expect, it } from 'vitest';
import { Armour, Enemy, Health, Selectable, StatusEffects, TowerStats, type StatusEffectsData } from '../components.ts';
import { TICK_RATE, TOWER_TIERS, type TowerTier } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { selectEvents, selectSelection } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { PendingHits, Selection } from '../singletons.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, addTower, field, fieldWorld, NO_SOURCE, pendingHit, stepN } from './testing.ts';

/**
 * A test-only tier whose hits corrode, like the acid tiers to come (#647): 2 damage, corroding for 240 ticks at 30
 * armour a second, which wears an exact 0.5 a tick.
 */
const CORRODING = {
  ...TOWER_TIERS.basic,
  damage: 2,
  onHit: { status: 'corroded', ticks: 240, strength: 30 },
} as const satisfies TowerTier;
const WEAR_PER_TICK = CORRODING.onHit.strength / TICK_RATE;

/** A standing grunt given `armour` armour (out of at least that) and 20 health. */
function armoured(world: World, armour: number): Entity {
  const enemy = addEnemy(world, 3, 0);
  world.add(enemy, Health, { current: 20, max: 20 });
  world.add(enemy, Armour, { current: armour, max: Math.max(armour, 10) });
  return enemy;
}

function corrodingHit(world: World, target: Entity, onHit: TowerTier['onHit'] = CORRODING.onHit, source = NO_SOURCE): void {
  world.singleton(PendingHits).list.push({ ...pendingHit(source, target, CORRODING.damage), onHit });
}

function bolt(world: World, target: Entity, damage: number): void {
  world.singleton(PendingHits).list.push(pendingHit(NO_SOURCE, target, damage));
}

function slot(world: World, enemy: Entity): StatusEffectsData['corroded'] | undefined {
  return world.get(enemy, StatusEffects)?.corroded;
}

function armourOf(world: World, enemy: Entity): number | undefined {
  return world.get(enemy, Armour)?.current;
}

function eventsOf(world: World, type: 'enemyHit' | 'armourBroken'): unknown[] {
  return selectEvents(world).filter((event) => event.type === type);
}

function corrodedSeconds(world: World, enemy: Entity): number | null | undefined {
  world.singleton(Selection).entity = enemy;
  return selectSelection(world)?.enemy?.corrodedSeconds;
}

describe('status effects (#646)', () => {
  it('puts an inactive StatusEffects on every enemy from spawn', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    let enemies: Entity[] = [];
    for (let i = 0; i < 60 * TICK_RATE && enemies.length < 3; i++) {
      step(world);
      enemies = [...world.query(Enemy)].map(([entity]) => entity);
    }
    expect(enemies.length).toBeGreaterThan(0);
    for (const enemy of enemies) {
      expect(world.get(enemy, StatusEffects)).toEqual({ corroded: { untilTick: 0, strength: 0 } });
      expect(corrodedSeconds(world, enemy)).toBeNull();
    }
  });

  it('starts corrosion on an armoured enemy: the hit lands unblocked, enemyHit says corroded, and the panel shows the time left', () => {
    const world = fieldWorld();
    const enemy = armoured(world, 40);

    corrodingHit(world, enemy);
    step(world);

    expect(slot(world, enemy)).toEqual({ untilTick: 1 + 240, strength: 30 });
    // The hit's 2 came off whole, no block, then the tick's wear.
    expect(armourOf(world, enemy)).toBe(40 - 2 - WEAR_PER_TICK);
    expect(world.get(enemy, Health)?.current).toBe(20);
    expect(eventsOf(world, 'enemyHit')).toEqual([expect.objectContaining({ armourDamage: 2, damage: 0, corroded: true })]);
    expect(corrodedSeconds(world, enemy)).toBe(4);
  });

  it('refreshes on a re-hit to the longer time and the stronger wear, never stacking', () => {
    const world = fieldWorld();
    const enemy = armoured(world, 100);
    corrodingHit(world, enemy);
    step(world);
    stepN(world, 59);

    // Tick 61: a weaker but longer hit keeps the stronger wear and takes the later end.
    corrodingHit(world, enemy, { status: 'corroded', ticks: 240, strength: 6 });
    step(world);
    expect(slot(world, enemy)).toEqual({ untilTick: 61 + 240, strength: 30 });
    expect(eventsOf(world, 'enemyHit')).toEqual([expect.objectContaining({ corroded: true })]);

    // A stronger, shorter hit raises the wear and keeps the end.
    corrodingHit(world, enemy, { status: 'corroded', ticks: 10, strength: 60 });
    step(world);
    expect(slot(world, enemy)).toEqual({ untilTick: 61 + 240, strength: 60 });
  });

  it('wears strength × DT a tick off the armour, never health, and stops when the time runs out', () => {
    const world = fieldWorld();
    const enemy = armoured(world, 200);
    corrodingHit(world, enemy);
    step(world);
    const afterHit = 200 - 2;

    stepN(world, 99);
    expect(armourOf(world, enemy)).toBe(afterHit - 100 * WEAR_PER_TICK);
    expect(world.get(enemy, Health)?.current).toBe(20);

    // Active on ticks 1 to 240 only: 240 ticks of wear in all.
    stepN(world, 200);
    expect(armourOf(world, enemy)).toBe(afterHit - 240 * WEAR_PER_TICK);
    expect(corrodedSeconds(world, enemy)).toBeNull();
    expect(world.get(enemy, Health)?.current).toBe(20);
  });

  it('lifts the block while corroded: a 5 bolt takes 5 off the armour, not 2.5', () => {
    const world = fieldWorld();
    const plain = armoured(world, 40);
    const corroded = armoured(world, 40);
    corrodingHit(world, corroded);
    step(world);
    const before = armourOf(world, corroded) ?? 0;

    bolt(world, plain, 5);
    bolt(world, corroded, 5);
    step(world);

    expect(armourOf(world, plain)).toBe(40 - 2.5);
    expect(armourOf(world, corroded)).toBe(before - 5 - WEAR_PER_TICK);
    expect(eventsOf(world, 'enemyHit')).toEqual([
      expect.objectContaining({ entity: plain, armourDamage: 2.5, damage: 0, corroded: false }),
      expect.objectContaining({ entity: corroded, armourDamage: 5, damage: 0, corroded: false }),
    ]);
  });

  it('ends corrosion when the wear empties the armour, with one armourBroken and no health lost', () => {
    const world = fieldWorld();
    const enemy = armoured(world, 4);
    corrodingHit(world, enemy);
    step(world);
    // 4 − 2 from the hit leaves 2, worn at 0.5 a tick: tick 1's wear leaves 1.5, so it is gone on tick 4.
    stepN(world, 2);
    expect(armourOf(world, enemy)).toBe(0.5);
    expect(eventsOf(world, 'armourBroken')).toEqual([]);

    step(world);
    expect(armourOf(world, enemy)).toBe(0);
    expect(eventsOf(world, 'armourBroken')).toEqual([{ type: 'armourBroken', entity: enemy, ...field(3, 2.5), tick: 4 }]);
    expect(slot(world, enemy)).toEqual({ untilTick: 4, strength: 30 });
    expect(corrodedSeconds(world, enemy)).toBeNull();
    expect(world.get(enemy, Health)?.current).toBe(20);
    expect(world.has(enemy, StatusEffects)).toBe(true);

    stepN(world, 10);
    expect(eventsOf(world, 'armourBroken')).toEqual([]);
    expect(world.get(enemy, Health)?.current).toBe(20);
  });

  it('ends corrosion in the tick a hit empties the armour, with only the hit’s armourBroken', () => {
    const world = fieldWorld();
    const enemy = armoured(world, 10);
    corrodingHit(world, enemy);
    step(world);
    const left = armourOf(world, enemy) ?? 0;

    // An unblocked 10 on less than 10 left: the armour goes, the rest carries into health.
    bolt(world, enemy, 10);
    step(world);
    expect(armourOf(world, enemy)).toBe(0);
    expect(world.get(enemy, Health)?.current).toBe(20 - (10 - left));
    expect(eventsOf(world, 'armourBroken')).toHaveLength(1);
    expect(slot(world, enemy)?.untilTick).toBe(2);
    expect(corrodedSeconds(world, enemy)).toBeNull();
  });

  it('never starts on an enemy without armour: a corroding hit is just its damage', () => {
    const world = fieldWorld();
    const grunt = addEnemy(world, 3, 0);
    const broken = armoured(world, 0);

    corrodingHit(world, grunt);
    corrodingHit(world, broken);
    step(world);

    expect(slot(world, grunt)).toEqual({ untilTick: 0, strength: 0 });
    expect(slot(world, broken)).toEqual({ untilTick: 0, strength: 0 });
    expect(world.get(grunt, Health)?.current).toBe(10 - 2);
    expect(world.get(broken, Health)?.current).toBe(20 - 2);
    expect(eventsOf(world, 'enemyHit')).toEqual([
      expect.objectContaining({ entity: grunt, damage: 2, armourDamage: 0, corroded: false }),
      expect.objectContaining({ entity: broken, damage: 2, armourDamage: 0, corroded: false }),
    ]);
    expect(corrodedSeconds(world, grunt)).toBeNull();
  });

  it('leaves the same slot after two refreshes of it in one tick, in either order', () => {
    const long = { status: 'corroded', ticks: 300, strength: 6 } as const;
    const strong = { status: 'corroded', ticks: 60, strength: 60 } as const;
    function slotAfter(first: TowerTier['onHit'], second: TowerTier['onHit']): unknown {
      const world = fieldWorld();
      const enemy = armoured(world, 100);
      corrodingHit(world, enemy);
      step(world);
      corrodingHit(world, enemy, first);
      corrodingHit(world, enemy, second);
      step(world);
      return slot(world, enemy);
    }
    expect(slotAfter(long, strong)).toEqual({ untilTick: 2 + 300, strength: 60 });
    expect(slotAfter(strong, long)).toEqual(slotAfter(long, strong));
  });

  it('carries a tower’s onHit through its bolt to the hit, and credits the tower the hit but not the wear', () => {
    const world = fieldWorld();
    const at = field(5, 4.5);
    // One shot only, so any later armour lost is wear.
    const tower = addTower(world, at.x, at.y, { range: 3, damage: CORRODING.damage, onHit: CORRODING.onHit, fireIntervalTicks: Number.MAX_SAFE_INTEGER });
    const enemy = addEnemy(world, 5, 0);
    world.add(enemy, Armour, { current: 100, max: 100 });

    let hitTick = 0;
    for (let i = 0; i < 120 && hitTick === 0; i++) {
      step(world);
      if (eventsOf(world, 'enemyHit').length > 0) hitTick = i + 1;
    }
    expect(eventsOf(world, 'enemyHit')).toEqual([expect.objectContaining({ entity: enemy, armourDamage: 2, corroded: true })]);
    expect(slot(world, enemy)).toEqual({ untilTick: hitTick + 240, strength: 30 });
    stepN(world, 30);
    expect(armourOf(world, enemy)).toBeLessThan(100 - 2 - 30 * WEAR_PER_TICK);
    expect(world.get(tower, TowerStats)?.damageDealt).toBe(2);
  });

  it('shows a corroding tower’s onHit, and its full damage as armourDamage since its own hit lands unblocked', () => {
    const world = fieldWorld();
    const tower = addTower(world, 1.5, 1.5, { damage: 6, onHit: CORRODING.onHit });
    const plain = addTower(world, 3.5, 1.5, { damage: 6 });
    world.add(tower, Selectable, {});
    world.add(plain, Selectable, {});

    world.singleton(Selection).entity = tower;
    expect(selectSelection(world)?.stats).toMatchObject({ damage: 6, armourDamage: 6, onHit: CORRODING.onHit });
    world.singleton(Selection).entity = plain;
    expect(selectSelection(world)?.stats).toMatchObject({ damage: 6, armourDamage: 3, onHit: null });
  });
});

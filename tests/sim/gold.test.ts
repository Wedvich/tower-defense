import { describe, expect, it } from 'vitest';
import { Enemy } from '../../src/sim/components.ts';
import { ENEMY_TYPES, STARTING_GOLD, TOWER_COST, type EnemyType } from '../../src/sim/config.ts';
import {
  createWorld,
  enqueueCommand,
  Landing,
  Renderable,
  selectBuild,
  selectEvents,
  selectHud,
  selectPlacement,
  setupGame,
  step,
  type Command,
  type Entity,
  type GameEvent,
  type Point,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// Gold scenarios from #210 (epic #204), seed 1. Costs and bounties come from config, so tuning them keeps these
// passing; what they pin down is how the sim charges and pays.
const SEED = 1;
const GRUNT = ENEMY_TYPES.grunt;
const BRUTE = ENEMY_TYPES.brute;
/** Beside the west lane's last leg, so the two towers kill steadily; this and the next are start-region tiles. */
const FIRST_PLACED: Point = { x: 7, y: 11 };
/** Beside the west lane where it enters the start region. */
const SECOND_PLACED: Point = { x: 1, y: 14 };
const TEN_MINUTES = 36_000;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

function send(world: World, ...commands: Command[]): void {
  for (const command of commands) enqueueCommand(world, command);
  step(world);
}

function gold(world: World): number {
  return selectBuild(world).gold;
}

/** The table row of every live enemy, by entity, read from its model. */
function enemyTypes(world: World): Map<Entity, EnemyType> {
  const rows = Object.values(ENEMY_TYPES);
  return new Map(
    [...world.query(Enemy, Renderable)].map(([entity, , { assetId }]) => {
      const row = rows.find((type) => type.assetId === assetId);
      if (row === undefined) throw new Error(`no enemy type for ${assetId}`);
      return [entity, row];
    }),
  );
}

function eventsOf<T extends GameEvent['type']>(world: World, type: T): Extract<GameEvent, { type: T }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: T }> => event.type === type);
}

describe('gold (#207, #210)', () => {
  it('pays 1 for a grunt and 4 for a brute, not the same (#258)', () => {
    // Guards the table at Martin's numbers, so the scenario below can tell the two bounties apart.
    expect(GRUNT.bounty).toBe(1);
    expect(BRUTE.bounty).toBe(4);
    expect(STARTING_GOLD).toBe(TOWER_COST);
  });

  it('buys exactly one tower with the starting gold, rejects the next with gold, and buys another once kills have paid for it', () => {
    const world = newGame();
    const first = field(world, FIRST_PLACED);
    const second = field(world, SECOND_PLACED);
    expect(selectHud(world)).toMatchObject({ gold: STARTING_GOLD, towerCost: TOWER_COST });
    expect(selectPlacement(world, first)).toEqual({ ok: true });
    send(world, { type: 'placeTower', ...first });
    expect(gold(world)).toBe(STARTING_GOLD - TOWER_COST);
    expect([...world.query(Landing)]).toHaveLength(1);

    // Every step until kills have paid for another tower: each kill pays its row's bounty, as its event says, and
    // nothing else moves gold.
    const paid: { assetId: string; bounty: number }[] = [];
    let types = enemyTypes(world);
    for (let i = 0; i < TEN_MINUTES && gold(world) < TOWER_COST; i++) {
      expect(selectPlacement(world, second)).toEqual({ ok: false, reason: 'gold' });
      const before = gold(world);
      step(world);
      const kills = eventsOf(world, 'enemyKilled');
      for (const { entity, bounty } of kills) {
        const type = types.get(entity);
        expect(type, `killed enemy ${entity}`).toBeDefined();
        expect(bounty).toBe(type?.bounty);
        paid.push({ assetId: type?.assetId ?? 'unknown', bounty });
      }
      expect(gold(world) - before).toBe(kills.reduce((sum, { bounty }) => sum + bounty, 0));
      types = enemyTypes(world);
    }

    expect(gold(world)).toBeGreaterThanOrEqual(TOWER_COST);
    expect(gold(world)).toBe(STARTING_GOLD - TOWER_COST + paid.reduce((sum, { bounty }) => sum + bounty, 0));
    expect(paid).toContainEqual({ assetId: GRUNT.assetId, bounty: GRUNT.bounty });
    expect(paid).toContainEqual({ assetId: BRUTE.assetId, bounty: BRUTE.bounty });
    expect(selectHud(world).kills).toBe(paid.length);

    const before = gold(world);
    expect(selectPlacement(world, second)).toEqual({ ok: true });
    send(world, { type: 'placeTower', ...second });
    expect(selectBuild(world).pending).toMatchObject({ tile: second });
    // Kills in the placing step can still pay, so compare against what they paid.
    const bounties = eventsOf(world, 'enemyKilled').reduce((sum, { bounty }) => sum + bounty, 0);
    expect(gold(world)).toBe(before - TOWER_COST + bounties);
  }, LONG_TEST_TIMEOUT_MS);

  it('changes no gold when grunts and brutes leak', () => {
    const world = newGame();
    const towers = [...world.query(Renderable)].filter(([, { assetId }]) => assetId === 'tower.basic');
    expect(towers).toHaveLength(1);
    for (const [tower] of towers) world.destroy(tower);

    let types = enemyTypes(world);
    const leaked = new Set<string>();
    for (let i = 0; i < TEN_MINUTES / 2; i++) {
      step(world);
      for (const { entity } of eventsOf(world, 'enemyLeaked')) leaked.add(types.get(entity)?.assetId ?? 'unknown');
      expect(eventsOf(world, 'enemyKilled')).toEqual([]);
      expect(gold(world)).toBe(STARTING_GOLD);
      types = enemyTypes(world);
    }
    expect(leaked).toEqual(new Set([GRUNT.assetId, BRUTE.assetId]));
    expect(selectHud(world).leaks).toBeGreaterThan(0);
  }, LONG_TEST_TIMEOUT_MS);
});

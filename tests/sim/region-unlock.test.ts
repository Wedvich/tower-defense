import { describe, expect, it } from 'vitest';
import { STARTING_GOLD } from '../../src/sim/config.ts';
import { Build } from '../../src/sim/singletons.ts';
import { UNLOCK_GOLD_PER_REGION } from '../../src/sim/utils/regions.ts';
import {
  createWorld,
  Enemy,
  enqueueCommand,
  inFog,
  Position,
  selectEvents,
  selectHud,
  selectMap,
  selectRegions,
  serialize,
  setupGame,
  step,
  Tower,
  type GameEvent,
  type World,
} from '../../src/sim/index.ts';

// Unlocking a region and the fog in a whole game (#460, design #439 §8), seed 1, `FIRST_MAP`. The west lane (lane 0)
// spawns in the west region and walks out of the fog into the start region past the starting tower, which reaches
// into the fog from tick 824. Unlocking the west region at `UNLOCK_TICK` lets the tower shoot there, which changes
// the game's kills and leaks. Numbers pinned at 8070ebf, re-pinned for the break after a clear field (#568).
const SEED = 1;
// `FIRST_MAP`'s 3×3 regions, row-major, with the start in the centre.
const NORTH = 1;
const WEST = 3;
const START = 4;
/** The tick the unlock is queued on, with an enemy of wave 1 in the tower's range and in the fog. */
const UNLOCK_TICK = 840;
/** Past wave 6, whose lane 1 goes live at tick 12770 untouched, so the live lanes change once during the game. */
const END_TICK = 13_500;
/** Enough for the first unlock, not the second: 100 gold, then 200. */
const GOLD = STARTING_GOLD + UNLOCK_GOLD_PER_REGION;

interface Game {
  readonly kills: number;
  readonly leaks: number;
  readonly world: string;
  /** Live lanes in each wave, from wave 1 to the one `END_TICK` falls in. */
  readonly lanesLive: readonly { readonly wave: number; readonly lanesLive: number }[];
  /** Each `laneOpened`, with the wave it opened in in place of its tick: when waves start depends on kills (#568). */
  readonly laneOpened: readonly { readonly lane: number; readonly wave: number }[];
  /** Ticks after which a tower's target stood in the fog. */
  readonly fogTargets: readonly number[];
  /** Ticks after which an enemy in the fog stood in a tower's range: what makes `fogTargets` mean something. */
  readonly fogInRange: readonly number[];
  /** Ticks after which a tower's target stood in the west region. */
  readonly westTargets: readonly number[];
  /** The step after `UNLOCK_TICK`, the unlock step in a game that unlocks. */
  readonly unlock: { readonly before: Step; readonly after: Step; readonly events: readonly GameEvent[] };
}

interface Step {
  readonly gold: number;
  readonly unlocked: readonly boolean[];
  readonly lanesLive: number;
  /** The north region's offer: it shares an edge with the start region from the first tick. */
  readonly north: { readonly unlockable: boolean; readonly cost: number };
}

function stateOf(world: World): Step {
  const { gold, lanesLive } = selectHud(world);
  const regions = selectRegions(world);
  const north = regions[NORTH];
  if (north === undefined) throw new Error('map has no north region');
  return {
    gold,
    unlocked: regions.map(({ unlocked }) => unlocked),
    lanesLive,
    north: { unlockable: north.unlockable, cost: north.cost.gold },
  };
}

/**
 * Seed 1 with `GOLD`, played to `END_TICK`. With `unlock`, the step after `UNLOCK_TICK` gets three commands: unlock
 * the west region, which it can afford; the west region again, now already unlocked; and the north region, which
 * shares an edge with the start but now costs more than is left.
 */
function play(unlock: boolean): Game {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  world.singleton(Build).gold = GOLD;
  const west = selectMap(world).regions[WEST];
  if (west === undefined) throw new Error('map has no west region');
  const lanesLive: { wave: number; lanesLive: number }[] = [];
  const laneOpened: { lane: number; wave: number }[] = [];
  const fogTargets: number[] = [];
  const fogInRange: number[] = [];
  const westTargets: number[] = [];
  let result: Game['unlock'] | null = null;
  while (selectHud(world).tick < END_TICK) {
    const atUnlock = selectHud(world).tick === UNLOCK_TICK;
    const before = stateOf(world);
    if (unlock && atUnlock) {
      for (const region of [WEST, WEST, NORTH]) enqueueCommand(world, { type: 'unlockRegion', region });
    }
    step(world);
    const { tick } = selectHud(world);
    if (atUnlock) result = { before, after: stateOf(world), events: [...selectEvents(world)] };
    const hud = selectHud(world);
    if (lanesLive.at(-1)?.wave !== hud.wave) lanesLive.push({ wave: hud.wave, lanesLive: hud.lanesLive });
    for (const event of selectEvents(world)) if (event.type === 'laneOpened') laneOpened.push({ lane: event.lane, wave: hud.wave });
    for (const [, tower, from] of world.query(Tower, Position)) {
      for (const [, , at] of world.query(Enemy, Position)) {
        if (inFog(world, at) && Math.hypot(at.x - from.x, at.y - from.y) <= tower.range) fogInRange.push(tick);
      }
      const target = tower.target === null ? undefined : world.get(tower.target, Position);
      if (target === undefined) continue;
      if (inFog(world, target)) fogTargets.push(tick);
      if (target.x < west.x + west.size) westTargets.push(tick);
    }
  }
  if (result === null) throw new Error('the game never reached the unlock tick');
  const { kills, leaks } = selectHud(world);
  return { kills, leaks, world: serialize(world), lanesLive, laneOpened, fogTargets, fogInRange, westTargets, unlock: result };
}

describe('unlocking the west region at a fixed tick, seed 1', () => {
  const unlocked = play(true);
  const locked = play(false);

  it('gives pinned kills and leaks, the same on a replay, and different from a game that never unlocks', () => {
    expect({ kills: unlocked.kills, leaks: unlocked.leaks }).toEqual({ kills: 17, leaks: 23 });
    expect({ kills: locked.kills, leaks: locked.leaks }).toEqual({ kills: 16, leaks: 24 });
    expect(play(true)).toEqual(unlocked);
  });

  it('never lets a tower target an enemy in the fog, though enemies in the fog stand in range, and targets them once unlocked', () => {
    expect(locked.fogTargets).toEqual([]);
    expect(unlocked.fogTargets).toEqual([]);
    // Without these the two checks above would hold with no enemy ever in reach.
    expect(locked.fogInRange.length).toBeGreaterThan(0);
    expect(unlocked.fogInRange.some((tick) => tick <= UNLOCK_TICK)).toBe(true);
    expect(locked.westTargets).toEqual([]);
    expect(unlocked.westTargets.length).toBeGreaterThan(0);
    expect(Math.min(...unlocked.westTargets)).toBeGreaterThan(UNLOCK_TICK);
  });

  it('unlocks once, paying its cost, and ignores the region already unlocked and the one it can no longer afford', () => {
    const { unlock } = unlocked;
    expect(unlock.before).toEqual(locked.unlock.before);
    expect(unlock.before.unlocked.map((open, region) => (open ? region : -1)).filter((region) => region >= 0)).toEqual([START]);
    expect(unlock.after.unlocked).toEqual(unlock.before.unlocked.map((open, region) => open || region === WEST));
    // Measured against the game that never unlocks, so a kill paying out in the same step can't hide or fake the cost.
    expect(unlock.after.gold).toBe(locked.unlock.after.gold - UNLOCK_GOLD_PER_REGION);
    // The north region stayed locked only for want of gold: it was on offer, at twice the first cost.
    expect(unlock.after.north).toEqual({ unlockable: true, cost: 2 * UNLOCK_GOLD_PER_REGION });
    expect(unlock.after.gold).toBeLessThan(unlock.after.north.cost);
    expect(unlock.events.filter(({ type }) => type === 'regionUnlocked')).toEqual([
      { type: 'regionUnlocked', region: WEST, tick: UNLOCK_TICK },
    ]);
  });

  it('opens no lane: the live lanes are the same before and after, and through the game as in one that never unlocks', () => {
    const { unlock } = unlocked;
    expect(unlock.after.lanesLive).toBe(unlock.before.lanesLive);
    expect(unlock.events.filter(({ type }) => type === 'laneOpened')).toEqual([]);
    expect(unlocked.lanesLive).toEqual(locked.lanesLive);
    expect(unlocked.laneOpened).toEqual(locked.laneOpened);
    // The lane schedule did open a lane during the game, so the comparison covers a change.
    expect(new Set(unlocked.lanesLive.map(({ lanesLive }) => lanesLive))).toEqual(new Set([1, 2]));
    expect(unlocked.laneOpened).toEqual([{ lane: 1, wave: 6 }]);
  });
});

import { describe, expect, it } from 'vitest';
import { Enemy, Health } from '../../src/sim/components.ts';
import { FIRST_MAP } from '../../src/sim/map/first.ts';
import type { MapDef } from '../../src/sim/map/types.ts';
import { useMap } from '../../src/sim/systems/testing.ts';
import {
  createWorld,
  enqueueCommand,
  PathProgress,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  selectMap,
  setupGame,
  step,
  type Entity,
  type Point,
  type World,
} from '../../src/sim/index.ts';
import { waveSizeOf } from './waveSchedule.ts';

// The lane schedule (#450) as a player meets it on FIRST_MAP, seed 1 (#452). Lanes 1, 2 and 3 open at waves 6, 11 and
// 16, as #439 §4 states them: written out here, not read from `laneOpenWave`, so retuning the schedule shows up here.
const SEED = 1;
const OPENS = [
  { lane: 1, wave: 6 },
  { lane: 2, wave: 11 },
  { lane: 3, wave: 16 },
] as const;
/** Five waves past the last lane, to show nothing opens once every lane is open. */
const LAST_WAVE = 21;

function newGame(def: MapDef = FIRST_MAP): World {
  const world = createWorld({ seed: SEED });
  useMap(world, def);
  setupGame(world);
  return world;
}

function spawnPoint(world: World, lane: number): Point {
  const at = selectMap(world).lanes[lane]?.waypoints[0];
  if (at === undefined) throw new Error(`no lane ${lane}`);
  return { x: at.x, y: at.y };
}

type Spawn = { wave: number; lane: number; at: Point; assetId: string; health: number };

/** Steps until wave `wave` has finished spawning, and returns every spawn in order with its wave, lane and spawn point. */
function spawnsThrough(world: World, wave: number): Spawn[] {
  const seen = new Set<Entity>();
  const spawns: Spawn[] = [];
  while (selectHud(world).wave < wave || selectHud(world).wavePhase !== 'break') {
    step(world);
    for (const [entity, , progress, position, { assetId }, health] of world.query(Enemy, PathProgress, Position, Renderable, Health)) {
      if (seen.has(entity)) continue;
      seen.add(entity);
      spawns.push({ wave: selectHud(world).wave, lane: progress.lane, at: { x: position.x, y: position.y }, assetId, health: health.max });
    }
  }
  return spawns;
}

describe('the lane schedule on FIRST_MAP (#450, #452)', () => {
  it('opens lanes 1, 2 and 3 at their spawns as waves 6, 11 and 16 start, and no lane at wave 1 or after wave 16', () => {
    const world = newGame();
    expect(selectHud(world)).toMatchObject({ wave: 0, lanesLive: 1, nextLaneWave: 6 });

    const started = new Map<number, number>();
    const opened: { lane: number; x: number; y: number; tick: number; afterWaveStarted: boolean }[] = [];
    const schedule: { wave: number; lanesLive: number; nextLaneWave: number | null }[] = [];
    while (selectHud(world).wave < LAST_WAVE || selectHud(world).wavePhase !== 'break') {
      // Calling each wave once the last has spawned keeps the run short; the schedule counts waves, not ticks. The last
      // wave is left uncalled, so its field clears and the loop ends at its break.
      if (selectHud(world).wave < LAST_WAVE && selectHud(world).canCallWave) enqueueCommand(world, { type: 'callWave' });
      step(world);
      const events = selectEvents(world);
      for (const [i, event] of events.entries()) {
        if (event.type === 'waveStarted') {
          started.set(event.wave, event.tick);
          const { lanesLive, nextLaneWave } = selectHud(world);
          schedule.push({ wave: event.wave, lanesLive, nextLaneWave });
        }
        if (event.type !== 'laneOpened') continue;
        const afterWaveStarted = events.slice(0, i).some(({ type }) => type === 'waveStarted');
        opened.push({ lane: event.lane, x: event.x, y: event.y, tick: event.tick, afterWaveStarted });
      }
    }

    expect(started.size).toBe(LAST_WAVE);
    expect(opened).toEqual(
      OPENS.map(({ lane, wave }) => ({ lane, ...spawnPoint(world, lane), tick: started.get(wave), afterWaveStarted: true })),
    );
    const expected = (wave: number): { wave: number; lanesLive: number; nextLaneWave: number | null } => {
      const next = OPENS.find((open) => open.wave > wave);
      return { wave, lanesLive: 1 + OPENS.filter((open) => open.wave <= wave).length, nextLaneWave: next?.wave ?? null };
    };
    expect(schedule).toEqual(Array.from({ length: LAST_WAVE }, (_, i) => expected(i + 1)));
    expect(schedule.at(-1)).toEqual({ wave: LAST_WAVE, lanesLive: 4, nextLaneWave: null });
  });

  it('splits wave 6 round-robin over lanes 0 and 1, at their spawns, with the same enemies as a one-lane map', () => {
    const spawns = spawnsThrough(newGame(), 6);
    const oneLane = spawnsThrough(newGame({ ...FIRST_MAP, lanes: FIRST_MAP.lanes.slice(0, 1) }), 6);
    const world = newGame();

    // Waves 1–5 all walk lane 0.
    const before = spawns.filter(({ wave }) => wave < 6);
    expect(before).toHaveLength([1, 2, 3, 4, 5].reduce((sum, wave) => sum + waveSizeOf(wave), 0));
    expect(new Set(before.map(({ lane }) => lane))).toEqual(new Set([0]));

    const wave6 = spawns.filter(({ wave }) => wave === 6);
    // Wave 6 is the 41st spawn on: lane 0 first, then the two in turn.
    expect(wave6.map(({ lane }) => lane)).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    for (const spawn of wave6) expect(spawn.at).toEqual(spawnPoint(world, spawn.lane));

    // Opening a lane splits the wave; it doesn't grow it or change who is in it.
    const strip = ({ wave, assetId, health }: Spawn): Omit<Spawn, 'lane' | 'at'> => ({ wave, assetId, health });
    expect(wave6).toHaveLength(waveSizeOf(6));
    expect(spawns.map(strip)).toEqual(oneLane.map(strip));
  });
});

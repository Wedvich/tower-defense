import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  Position,
  Renderable,
  createWorld,
  selectPath,
  type Entity,
  type GameEvent,
  type World,
} from '../sim/index.ts';
import type { Effects } from './effects/index.ts';
import { WorldView, type RenderFrame } from './worldView.ts';

function recordingEffects(): Effects & { readonly log: string[]; readonly handled: GameEvent[] } {
  const log: string[] = [];
  const handled: GameEvent[] = [];
  return {
    log,
    handled,
    handle(events) {
      log.push('handle');
      handled.push(...events);
    },
    update(realSeconds) {
      log.push(`update ${realSeconds}`);
    },
    clear() {
      log.push('clear');
    },
  };
}

function worldWithEnemies(count: number): { world: World; first: Entity } {
  const world = createWorld({ seed: 1 });
  const entities: Entity[] = [];
  for (let i = 0; i < count; i++) {
    const entity = world.create();
    world.add(entity, Position, { x: i, y: 0 });
    world.add(entity, Renderable, { assetId: 'test.view' });
    entities.push(entity);
  }
  const [first] = entities;
  if (first === undefined) throw new Error('need at least one enemy');
  return { world, first };
}

const frame = (events: readonly GameEvent[] = []): RenderFrame => ({ alpha: 1, events, realSeconds: 0.5 });

describe('WorldView', () => {
  it('drops every object and the path of the old world when a new world is rendered', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // placeholder warning for the test asset
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects());
    const pathTiles = selectPath(createWorld({ seed: 1 })).tiles.length;

    const old = worldWithEnemies(3);
    view.update(old.world, frame());
    expect(view.sync.size).toBe(3);
    const oldObject = view.sync.objectFor(old.first);
    if (oldObject === undefined) throw new Error('no object for entity');

    // Same entity ids as before, so only the world change can tell the objects are stale.
    const next = worldWithEnemies(1);
    expect(next.first).toBe(old.first);
    view.update(next.world, frame());

    expect(view.sync.size).toBe(1);
    expect(view.sync.objectFor(next.first)).not.toBe(oldObject);
    expect(oldObject.parent).toBeNull();
    const paths = scene.children.filter((child) => child.name === 'path');
    expect(paths).toHaveLength(1);
    expect(paths[0]?.children).toHaveLength(pathTiles);
    expect(scene.children).toHaveLength(1 + 1); // the path and one enemy
  });

  it('passes each frame to effects, and clears them when the world changes', () => {
    const effects = recordingEffects();
    const view = new WorldView(new Scene(), effects);
    const world = createWorld({ seed: 1 });
    const leaked: GameEvent = { type: 'enemyLeaked', entity: 3, tick: 9 };

    view.update(world, frame([leaked]));
    view.update(world, frame());
    view.update(createWorld({ seed: 1 }), frame());

    expect(effects.handled).toEqual([leaked]);
    expect(effects.log).toEqual([
      'clear',
      'handle',
      'update 0.5',
      'handle',
      'update 0.5',
      'clear',
      'handle',
      'update 0.5',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { World, defineComponent, defineSingleton, defineSystem, type SystemDef } from './world.ts';

type Vec = { x: number; y: number };
const A = defineComponent<Vec>('A');
const B = defineComponent<{ label: string }>('B');
const Counter = defineSingleton('Counter', () => ({ value: 0 }));

/** One step as `step` does it, with custom systems. */
function runTick(world: World, systems: readonly SystemDef[]): void {
  world.runSystems(systems);
  world.applyDeferred();
}

describe('World', () => {
  it('creates entities with increasing ids and destroys them with their components', () => {
    const world = new World();
    const first = world.create();
    const second = world.create();
    world.add(first, A, { x: 1, y: 2 });

    expect(second).toBeGreaterThan(first);
    expect(world.get(first, A)).toEqual({ x: 1, y: 2 });
    expect(world.has(first, A)).toBe(true);

    world.destroy(first);

    expect(world.exists(first)).toBe(false);
    expect(world.has(first, A)).toBe(false);
    expect(world.get(first, A)).toBeUndefined();
    expect(world.create()).not.toBe(first);
  });

  it('removes a single component', () => {
    const world = new World();
    const entity = world.create();
    world.add(entity, A, { x: 0, y: 0 });
    world.add(entity, B, { label: 'b' });

    world.remove(entity, A);

    expect(world.has(entity, A)).toBe(false);
    expect(world.has(entity, B)).toBe(true);
  });

  it('refuses to add to an entity that does not exist', () => {
    const world = new World();
    expect(() => world.add(99, A, { x: 0, y: 0 })).toThrow(/does not exist/);
  });

  it('queries entities that have every component, in ascending id order', () => {
    const world = new World();
    const ids = [world.create(), world.create(), world.create(), world.create()];
    // Add in reverse so storage order differs from id order.
    for (const entity of [...ids].reverse()) world.add(entity, A, { x: entity, y: 0 });
    world.add(ids[3] ?? 0, B, { label: 'three' });
    world.add(ids[1] ?? 0, B, { label: 'one' });

    expect([...world.query(A)].map(([entity]) => entity)).toEqual(ids);
    expect([...world.query(A, B)]).toEqual([
      [ids[1], { x: ids[1], y: 0 }, { label: 'one' }],
      [ids[3], { x: ids[3], y: 0 }, { label: 'three' }],
    ]);
    expect([...world.query(B, A)].map(([entity]) => entity)).toEqual([ids[1], ids[3]]);
  });

  it('updates query results after structural changes', () => {
    const world = new World();
    const first = world.create();
    world.add(first, A, { x: 0, y: 0 });
    expect([...world.query(A)]).toHaveLength(1);

    const second = world.create();
    world.add(second, A, { x: 0, y: 0 });
    expect([...world.query(A)]).toHaveLength(2);

    world.remove(first, A);
    world.destroy(second);
    expect([...world.query(A)]).toHaveLength(0);
  });

  it('rebuilds cached rows after every change to a store the query reads', () => {
    const world = new World();
    const kept = world.create();
    const dropped = world.create();
    world.add(kept, A, { x: 1, y: 0 });
    world.add(kept, B, { label: 'kept' });
    world.add(dropped, A, { x: 2, y: 0 });
    world.add(dropped, B, { label: 'dropped' });
    const rows = (): (readonly [number, Vec, { label: string }])[] => [...world.query(A, B)];
    expect(rows()).toHaveLength(2);
    // Warm a query on B alone, so a change to A must not leave it stale or drop it wrongly.
    expect([...world.query(B)]).toHaveLength(2);

    world.remove(dropped, A);
    expect(rows()).toEqual([[kept, { x: 1, y: 0 }, { label: 'kept' }]]);
    expect([...world.query(B)]).toHaveLength(2);

    const added = world.create();
    world.add(added, B, { label: 'added' });
    world.add(added, A, { x: 3, y: 0 });
    expect(rows().map(([entity]) => entity)).toEqual([kept, added]);

    world.add(kept, B, { label: 'replaced' });
    expect(rows()[0]).toEqual([kept, { x: 1, y: 0 }, { label: 'replaced' }]);

    world.destroy(added);
    runTick(world, [
      defineSystem('Respawn', (w) => {
        w.deferred.spawn((entity, add) => {
          add(A, { x: entity, y: 0 });
          add(B, { label: 'spawned' });
        });
        w.deferred.add(kept, A, { x: 4, y: 0 });
      }),
    ]);
    expect(rows().map(([, a, b]) => [a, b])).toEqual([
      [{ x: 4, y: 0 }, { label: 'replaced' }],
      [{ x: added + 1, y: 0 }, { label: 'spawned' }],
    ]);
  });

  it('snapshots rows at the call, so an immediate change mid-loop shows on the next query', () => {
    const world = new World();
    const first = world.create();
    const second = world.create();
    world.add(first, A, { x: 0, y: 0 });
    world.add(second, A, { x: 0, y: 0 });

    const seen: number[] = [];
    for (const [entity] of world.query(A)) {
      seen.push(entity);
      if (entity === first) world.destroy(second);
    }

    expect(seen).toEqual([first, second]);
    expect([...world.query(A)].map(([entity]) => entity)).toEqual([first]);
  });

  it('returns live component data, so systems mutate in place', () => {
    const world = new World();
    const entity = world.create();
    world.add(entity, A, { x: 0, y: 0 });

    for (const [, a] of world.query(A)) a.x = 5;

    expect(world.get(entity, A)?.x).toBe(5);
  });

  it('creates a singleton from its init on first access and keeps it', () => {
    const world = new World();
    world.singleton(Counter).value += 2;
    expect(world.singleton(Counter).value).toBe(2);
    expect(new World().singleton(Counter).value).toBe(0);
  });

  it('rejects two definitions with the same name', () => {
    const world = new World();
    const entity = world.create();
    world.add(entity, A, { x: 0, y: 0 });
    const Impostor = defineComponent<Vec>('A');
    expect(() => world.add(entity, Impostor, { x: 0, y: 0 })).toThrow(/named 'A'/);
  });

  it('rejects reading or removing through a second definition with the same name', () => {
    const world = new World();
    const entity = world.create();
    world.add(entity, A, { x: 1, y: 2 });
    const Impostor = defineComponent<{ label: string }>('A');
    expect(() => world.get(entity, Impostor)).toThrow(/named 'A'/);
    expect(() => world.has(entity, Impostor)).toThrow(/named 'A'/);
    expect(() => world.query(Impostor)).toThrow(/named 'A'/);
    expect(() => world.query(B, Impostor)).toThrow(/named 'A'/);
    expect(() => world.remove(entity, Impostor)).toThrow(/named 'A'/);
    expect(() => world.deferred.remove(entity, Impostor)).toThrow(/named 'A'/);
    expect(world.get(entity, A)).toEqual({ x: 1, y: 2 });
  });

  it('binds a name on first read, so a later write through another definition throws', () => {
    const world = new World();
    const entity = world.create();
    const First = defineComponent<Vec>('Fresh');
    const Second = defineComponent<Vec>('Fresh');
    expect(world.get(entity, First)).toBeUndefined();
    expect(() => world.add(entity, Second, { x: 0, y: 0 })).toThrow(/named 'Fresh'/);
  });

  describe('deferred changes', () => {
    it('are invisible to every system in the tick and applied after the last one', () => {
      const world = new World();
      const target = world.create();
      world.add(target, A, { x: 0, y: 0 });
      const seen: string[] = [];

      const mutate = defineSystem('Mutate', (w) => {
        const spawned = w.deferred.spawn((_entity, add) => add(A, { x: 9, y: 9 }));
        w.deferred.destroy(target);
        w.deferred.add(target, B, { label: 'late' });
        seen.push(`spawned exists: ${w.exists(spawned)}`);
      });
      const observe = defineSystem('Observe', (w) => {
        seen.push(`A count: ${[...w.query(A)].length}, target has B: ${w.has(target, B)}`);
      });

      world.runSystems([mutate, observe]);
      expect(seen).toEqual(['spawned exists: false', 'A count: 1, target has B: false']);

      world.applyDeferred();
      expect(world.exists(target)).toBe(false);
      // Adding to an entity destroyed earlier in the tick is dropped, not an error.
      expect(world.has(target, B)).toBe(false);
      expect([...world.query(A)].map(([, a]) => a)).toEqual([{ x: 9, y: 9 }]);
    });

    it('spawn returns the id the entity gets', () => {
      const world = new World();
      let spawned = 0;
      runTick(world, [
        defineSystem('Spawn', (w) => {
          spawned = w.deferred.spawn((entity, add) => add(B, { label: `entity ${entity}` }));
        }),
      ]);
      expect(world.get(spawned, B)).toEqual({ label: `entity ${spawned}` });
    });

    it('removes components', () => {
      const world = new World();
      const entity = world.create();
      world.add(entity, A, { x: 0, y: 0 });
      runTick(world, [defineSystem('Remove', (w) => w.deferred.remove(entity, A))]);
      expect(world.has(entity, A)).toBe(false);
      expect(world.exists(entity)).toBe(true);
    });

    it('forbids immediate structural changes inside a system', () => {
      const world = new World();
      expect(() => world.runSystems([defineSystem('Bad', (w) => w.create())])).toThrow(/deferred/);
      // The guard is lifted afterwards.
      expect(() => world.create()).not.toThrow();
    });
  });

  it('serializes to plain data in a stable order', () => {
    const world = new World();
    const first = world.create();
    const second = world.create();
    world.add(second, B, { label: 'b' });
    world.add(second, A, { x: 2, y: 2 });
    world.add(first, A, { x: 1, y: 1 });
    world.singleton(Counter).value = 3;

    expect(world.toJSON()).toEqual({
      nextEntity: 3,
      entities: [first, second],
      components: { A: [[first, { x: 1, y: 1 }], [second, { x: 2, y: 2 }]], B: [[second, { label: 'b' }]] },
      singletons: { Counter: { value: 3 } },
    });
    expect(Object.keys(world.toJSON().components ?? {})).toEqual(['A', 'B']);
  });
});

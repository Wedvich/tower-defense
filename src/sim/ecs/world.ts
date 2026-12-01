/**
 * The ECS core: definitions, storage, queries and deferred structural changes.
 * Game-agnostic; game content lives in components.ts, singletons.ts and systems/.
 * See docs/ARCHITECTURE.md, "ECS rules" and "World API".
 */

export type Entity = number;

/** Everything in the world must survive JSON.stringify/JSON.parse (ECS rule 1). */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type JsonObject = { readonly [key: string]: Json };

declare const dataType: unique symbol;

export interface ComponentDef<T extends JsonObject> {
  readonly kind: 'component';
  readonly name: string;
  /** Phantom field: carries T for type inference, never set at runtime. */
  readonly [dataType]?: T;
}

export interface SingletonDef<T extends JsonObject> {
  readonly kind: 'singleton';
  readonly name: string;
  readonly init: () => T;
}

export interface SystemDef {
  readonly name: string;
  readonly run: (world: World) => void;
}

type AnyComponentDef = ComponentDef<JsonObject>;
type DataOf<D> = D extends ComponentDef<infer T> ? T : never;
/** Readonly because cached rows are shared between queries; the component data inside stays mutable. */
export type QueryRow<Ds extends readonly AnyComponentDef[]> = readonly [Entity, ...{ [K in keyof Ds]: DataOf<Ds[K]> }];
export type ReadonlyQueryRow<Ds extends readonly AnyComponentDef[]> = readonly [
  Entity,
  ...{ [K in keyof Ds]: Readonly<DataOf<Ds[K]>> },
];

export function defineComponent<T extends JsonObject>(name: string): ComponentDef<T> {
  return { kind: 'component', name };
}

export function defineSingleton<T extends JsonObject>(name: string, init: () => T): SingletonDef<T> {
  return { kind: 'singleton', name, init };
}

export function defineSystem(name: string, run: (world: World) => void): SystemDef {
  return { name, run };
}

/** Read-only view of the world, for render and UI. */
export interface WorldReader {
  has(entity: Entity, def: AnyComponentDef): boolean;
  get<T extends JsonObject>(entity: Entity, def: ComponentDef<T>): Readonly<T> | undefined;
  query<const Ds extends readonly AnyComponentDef[]>(...defs: Ds): Iterable<ReadonlyQueryRow<Ds>>;
  singleton<T extends JsonObject>(def: SingletonDef<T>): Readonly<T>;
}

type Row = readonly [Entity, ...JsonObject[]];

interface CachedQuery {
  readonly names: readonly string[];
  rows: readonly Row[];
  /** Set when a store the query reads changes; the next query rebuilds, reusing rows whose data is unchanged. */
  stale: boolean;
}

type DeferredOp =
  | { readonly op: 'spawn'; readonly entity: Entity; readonly components: readonly (readonly [AnyComponentDef, JsonObject])[] }
  | { readonly op: 'destroy'; readonly entity: Entity }
  | { readonly op: 'add'; readonly entity: Entity; readonly def: AnyComponentDef; readonly data: JsonObject }
  | { readonly op: 'remove'; readonly entity: Entity; readonly def: AnyComponentDef };

export type AddComponent = <T extends JsonObject>(def: ComponentDef<T>, data: T) => void;

/** Structural changes queued during a tick and applied, in order, after the last system. */
export interface Deferred {
  /** Reserves an entity id now; the entity and its components exist from the end of the tick. */
  spawn(build: (entity: Entity, add: AddComponent) => void): Entity;
  destroy(entity: Entity): void;
  add<T extends JsonObject>(entity: Entity, def: ComponentDef<T>, data: T): void;
  remove(entity: Entity, def: AnyComponentDef): void;
}

/**
 * Storage is one Map per component, keyed by definition name. Every read and
 * write binds the name to one definition per world, and only `add` (typed by
 * the definition) writes a store, so a store's values always have the type of
 * every definition that can reach it. The public
 * overloads of get/query/singleton carry that type; the implementations work
 * on JsonObject because TypeScript cannot express a map keyed by type.
 */
export class World implements WorldReader {
  private nextEntity: Entity = 1;
  private readonly alive = new Set<Entity>();
  private readonly defsByName = new Map<string, AnyComponentDef | SingletonDef<JsonObject>>();
  private readonly stores = new Map<string, Map<Entity, JsonObject>>();
  private readonly singletons = new Map<string, JsonObject>();
  /** Rows per query key; an entry goes stale whenever a store it reads gains, replaces or loses data. */
  private readonly queryCache = new Map<string, CachedQuery>();
  private readonly pending: DeferredOp[] = [];
  private runningSystems = false;

  readonly deferred: Deferred = {
    spawn: (build) => {
      const entity = this.nextEntity++;
      const components: (readonly [AnyComponentDef, JsonObject])[] = [];
      build(entity, (def, data) => {
        this.bind(def);
        components.push([def, data]);
      });
      this.pending.push({ op: 'spawn', entity, components });
      return entity;
    },
    destroy: (entity) => {
      this.pending.push({ op: 'destroy', entity });
    },
    add: (entity, def, data) => {
      this.bind(def);
      this.pending.push({ op: 'add', entity, def, data });
    },
    remove: (entity, def) => {
      this.bind(def);
      this.pending.push({ op: 'remove', entity, def });
    },
  };

  /** Immediate: setup and tests only. Inside a system, use `deferred.spawn`. */
  create(): Entity {
    this.assertNotInSystem('create');
    const entity = this.nextEntity++;
    this.alive.add(entity);
    return entity;
  }

  /** Immediate: setup and tests only. Inside a system, use `deferred.destroy`. */
  destroy(entity: Entity): void {
    this.assertNotInSystem('destroy');
    this.destroyNow(entity);
  }

  /** Immediate: setup and tests only. Stores `data` by reference. Replaces existing data. */
  add<T extends JsonObject>(entity: Entity, def: ComponentDef<T>, data: T): void {
    this.assertNotInSystem('add');
    if (!this.alive.has(entity)) throw new Error(`add ${def.name}: entity ${entity} does not exist`);
    this.addNow(entity, def, data);
  }

  /** Immediate: setup and tests only. Inside a system, use `deferred.remove`. */
  remove(entity: Entity, def: AnyComponentDef): void {
    this.assertNotInSystem('remove');
    this.removeNow(entity, def);
  }

  exists(entity: Entity): boolean {
    return this.alive.has(entity);
  }

  has(entity: Entity, def: AnyComponentDef): boolean {
    return this.store(def)?.has(entity) ?? false;
  }

  get<T extends JsonObject>(entity: Entity, def: ComponentDef<T>): T | undefined;
  get(entity: Entity, def: AnyComponentDef): JsonObject | undefined {
    return this.store(def)?.get(entity);
  }

  /**
   * Iterates `[entity, ...components]` for entities with every component, in ascending entity order.
   * With no definitions it yields nothing, not every entity.
   *
   * Rows are cached until a store they read changes, so a query allocates nothing in steady state.
   * The result is a snapshot taken at the call: an immediate `add`/`remove`/`destroy` during the
   * loop is not seen until the next query (systems use `deferred`, so only setup and tests notice).
   * A row removed or destroyed mid-loop is still yielded, with its last data.
   */
  query<const Ds extends readonly AnyComponentDef[]>(...defs: Ds): Iterable<QueryRow<Ds>>;
  query(...defs: readonly AnyComponentDef[]): Iterable<Row> {
    for (const def of defs) this.bind(def);
    const key = defs.map((def) => def.name).join('|');
    const cached = this.queryCache.get(key);
    if (cached === undefined) {
      const rows = this.buildRows(defs, []);
      this.queryCache.set(key, { names: defs.map((def) => def.name), rows, stale: false });
      return rows;
    }
    if (cached.stale) {
      cached.rows = this.buildRows(defs, cached.rows);
      cached.stale = false;
    }
    return cached.rows;
  }

  /** The singleton's data, created from its `init` on first access. */
  singleton<T extends JsonObject>(def: SingletonDef<T>): T;
  singleton(def: SingletonDef<JsonObject>): JsonObject {
    this.bind(def);
    const existing = this.singletons.get(def.name);
    if (existing !== undefined) return existing;
    const created = def.init();
    this.singletons.set(def.name, created);
    return created;
  }

  /** Runs systems in order with immediate structural changes forbidden. Used by `step`. */
  runSystems(systems: readonly SystemDef[]): void {
    this.runningSystems = true;
    try {
      for (const system of systems) system.run(this);
    } finally {
      this.runningSystems = false;
    }
  }

  /** Applies queued structural changes in the order they were queued. Used by `step`. */
  applyDeferred(): void {
    for (const change of this.pending) {
      switch (change.op) {
        case 'spawn':
          this.alive.add(change.entity);
          for (const [def, data] of change.components) this.addNow(change.entity, def, data);
          break;
        case 'destroy':
          this.destroyNow(change.entity);
          break;
        case 'add':
          // Adding to an entity destroyed earlier in the same tick is a no-op, not an error.
          if (this.alive.has(change.entity)) this.addNow(change.entity, change.def, change.data);
          break;
        case 'remove':
          this.removeNow(change.entity, change.def);
          break;
      }
    }
    this.pending.length = 0;
  }

  /** Plain-data snapshot with keys and entities in a stable order, for determinism checks and later saving. */
  toJSON(): JsonObject {
    const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
    const components: Record<string, Json> = {};
    for (const name of [...this.stores.keys()].sort(byName)) {
      const store = this.stores.get(name);
      if (store === undefined || store.size === 0) continue;
      components[name] = [...store.entries()].sort(([a], [b]) => a - b);
    }
    const singletons: Record<string, Json> = {};
    for (const name of [...this.singletons.keys()].sort(byName)) {
      const data = this.singletons.get(name);
      if (data !== undefined) singletons[name] = data;
    }
    return {
      nextEntity: this.nextEntity,
      entities: [...this.alive].sort((a, b) => a - b),
      components,
      singletons,
    };
  }

  /**
   * Reuses each `previous` row whose entity still matches with the same data objects, so a rebuild after a spawn or
   * death allocates only the new rows (enemy queries go stale nearly every tick).
   */
  private buildRows(defs: readonly AnyComponentDef[], previous: readonly Row[]): readonly Row[] {
    const stores: Map<Entity, JsonObject>[] = [];
    for (const def of defs) {
      const store = this.store(def);
      if (store === undefined) return [];
      stores.push(store);
    }
    const [smallest, ...rest] = [...stores].sort((a, b) => a.size - b.size);
    if (smallest === undefined) return [];
    const entities = [...smallest.keys()].filter((entity) => rest.every((store) => store.has(entity)));
    let p = 0;
    return entities
      .sort((a, b) => a - b)
      .map((entity) => {
        // Both lists ascend, so one forward walk finds each entity's previous row.
        while (p < previous.length && (previous[p]?.[0] ?? Infinity) < entity) p++;
        const old = previous[p];
        return old !== undefined && old[0] === entity && sameData(old, entity, stores) ? old : this.row(entity, stores);
      });
  }

  private row(entity: Entity, stores: readonly Map<Entity, JsonObject>[]): Row {
    const data: JsonObject[] = [];
    for (const store of stores) {
      const value = store.get(entity);
      if (value === undefined) throw new Error(`query: entity ${entity} lost a component while building its row`);
      data.push(value);
    }
    return [entity, ...data];
  }

  private invalidate(name: string): void {
    for (const cached of this.queryCache.values()) {
      if (cached.names.includes(name)) cached.stale = true;
    }
  }

  private addNow(entity: Entity, def: AnyComponentDef, data: JsonObject): void {
    let store = this.store(def);
    if (store === undefined) {
      store = new Map();
      this.stores.set(def.name, store);
    }
    // Replacing data invalidates too: cached rows hold the old object.
    if (store.get(entity) !== data) this.invalidate(def.name);
    store.set(entity, data);
  }

  private removeNow(entity: Entity, def: AnyComponentDef): void {
    if (this.store(def)?.delete(entity)) this.invalidate(def.name);
  }

  private destroyNow(entity: Entity): void {
    if (!this.alive.delete(entity)) return;
    for (const [name, store] of this.stores) {
      if (store.delete(entity)) this.invalidate(name);
    }
  }

  /** Every store access goes through here, so a same-named second definition can never read or write another's store. */
  private store(def: AnyComponentDef): Map<Entity, JsonObject> | undefined {
    this.bind(def);
    return this.stores.get(def.name);
  }

  /** Binds a name to one definition, so two definitions can never share a store. */
  private bind(def: AnyComponentDef | SingletonDef<JsonObject>): void {
    const bound = this.defsByName.get(def.name);
    if (bound === undefined) {
      this.defsByName.set(def.name, def);
      return;
    }
    if (bound !== def) throw new Error(`Two definitions are named '${def.name}'; names must be unique`);
  }

  private assertNotInSystem(operation: string): void {
    if (this.runningSystems) {
      throw new Error(`world.${operation} is immediate; inside a system use world.deferred (ECS rule 5)`);
    }
  }
}

function sameData(row: Row, entity: Entity, stores: readonly Map<Entity, JsonObject>[]): boolean {
  for (let i = 0; i < stores.length; i++) {
    if (stores[i]?.get(entity) !== row[i + 1]) return false;
  }
  return true;
}

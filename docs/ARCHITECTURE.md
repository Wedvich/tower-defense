# Architecture

This document is binding for all code in the repo. The reviewer agent checks every PR against it. To change it, open an issue labelled `architecture`; the reviewer drafts the change and Martin approves it.

## Goals

The architecture optimises for three things, in this order:

1. **Clear boundaries**, so several agents can work in parallel without stepping on each other.
2. **A deterministic, headless simulation**, so gameplay can be tested in Node without a browser.
3. **Plain-data state**, so saving and loading later is "serialize the world", not a rewrite.

Performance comes after these. Tower defense works at the scale of hundreds or low thousands of entities, which simple data structures handle fine.

## Layers

```
            commands (player intents)
   ┌──────────────────────────────────────────┐
   │                                          ▼
┌──┴───────┐   selectors, events   ┌─────────────────────┐   reads components   ┌────────────┐
│  src/ui  │ ◀──────────────────── │      src/sim        │ ───────────────────▶ │ src/render │
│ HTML/CSS │                       │  ECS, pure TS, Node │                      │  Three.js  │
└──────────┘                       └─────────────────────┘                      └────────────┘
                     src/main.ts wires the three together and drives the clock
```

| Layer | May import | Must not |
|---|---|---|
| `src/sim` | Only other `src/sim` files | DOM, Three.js, timers, wall clock, `Math.random`, I/O, render, UI |
| `src/render` | `three`, `src/sim` public API (`src/sim/index.ts`) | UI, sim internals; writing to the world |
| `src/ui` | `src/sim` public API | `three`, render, sim internals; writing to components |
| `src/main.ts` | Everything | Game rules. It only wires and drives |

These rules are enforced, not just documented:

- `eslint.config.js` restricts imports and bans `Math.random`, `Date`, `performance`, timers and DOM globals in `src/sim`.
- `tsconfig.sim.json` compiles `src/sim` with no DOM and no Node types, so `window` or `setTimeout` are type errors there.

## ECS rules

Inspired by Timothy Ford's GDC 2017 talk on Overwatch's gameplay architecture. Each rule has a reason; if a rule gets in your way, raise an `architecture` issue rather than working around it.

1. **Components are plain data.** No methods, no classes with behaviour, no references to other objects (refer to other entities by `Entity` id). Everything in a component must survive `JSON.stringify`/`JSON.parse`. *Why:* saving becomes trivial, and state is inspectable in tests and in the debug hook.
2. **Systems have no state.** A system is a function of the world. Anything it needs to remember between ticks lives in a component or a singleton. *Why:* systems can be reordered, tested in isolation and re-run deterministically.
3. **Global state lives in singleton components.** Time, the RNG, game state (lives, kills), the map and path, the command queue and the event list are singletons, not module-level variables and not system fields. *Why:* one place to look, and it serializes with everything else.
4. **Shared logic goes in utility functions.** If two systems need the same behaviour (for example applying damage), write a function such as `applyDamage(world, target, amount)` in `src/sim/utils/`. Keep their side effects small and obvious. Systems never call other systems.
5. **Structural changes are deferred.** Creating or destroying entities and adding or removing components during a system run go through `world.deferred`, and are applied at the end of the tick. *Why:* no iterator invalidation, and every system in a tick sees the same set of entities.
6. **System order is explicit.** One file, `src/sim/systems/order.ts`, lists every system in the order it runs. Adding a system means adding it there, in the right place, with a one-line comment on why it sits there.
7. **The simulation is deterministic.** Given the same seed and the same commands, the world after N ticks is identical. Only read time from the `Time` singleton and randomness from the `Rng` singleton. Iterate in a stable order (entity id ascending). *Why:* QA can write "seed 42, 600 ticks, expect 7 kills" as a plain Vitest test, and bugs can be replayed.

## World API

The walking skeleton implements this. It is a sketch of intent: names can change in review, the shape should not.

```ts
type Entity = number;

// Definitions (module level, no state)
const Position = defineComponent<{ x: number; y: number }>('Position');
const Time = defineSingleton('Time', () => ({ tick: 0, speed: 1, paused: false }));
const Movement = defineSystem('Movement', (world) => {
  for (const [entity, pos, vel] of world.query(Position, Velocity)) {
    pos.x += vel.x * DT;
  }
});

// World
const world = createWorld({ seed: 42 });
world.create(): Entity                 // immediate: setup and tests only
world.add(entity, Position, { x, y })  // immediate: setup and tests only
world.get(entity, Position)            // T | undefined
world.has(entity, Position)
world.query(A, B, ...)                 // iterates [entity, a, b, ...] in ascending entity order
world.singleton(Time)                  // the singleton's data

world.deferred.spawn((e, add) => { add(Position, { x, y }); ... })
world.deferred.destroy(entity)
world.deferred.add(entity, C, data) / world.deferred.remove(entity, C)

step(world)                            // runs one tick: every system in order, then applies deferred changes
serialize(world) / deserialize(json)   // later, for persistence; tests can use serialize() today
```

Storage is one `Map<Entity, T>` per component type, with cached query results invalidated on structural change. Switch to typed arrays only if profiling shows a real problem, and keep the API the same if you do.

## The tick

- The simulation runs at a fixed **60 ticks per second** (`TICK_RATE = 60`, `DT = 1 / 60` seconds). Systems use `DT`, never real elapsed time.
- `src/main.ts` owns the driver: a `requestAnimationFrame` loop with an accumulator that calls `step(world)` as many times as real time requires, clamped to at most 5 steps per frame so the game slows down rather than spirals when the tab is slow.
- Game speed and pause are state in the `Time` singleton (`speed`, `paused`), changed by commands. The driver reads them to decide how many steps to run.
- After stepping, the driver renders once, passing an interpolation factor `alpha` (0–1) for how far real time is between the last two ticks.
- Restart creates a new world. There is no "reset" logic inside the simulation.

**Starting system order** (refined as issues land):

1. `ApplyCommands`: drain the command queue
2. `AdvanceTime`: `tick += 1`; clear last tick's events
3. `SnapshotPositions`: copy `Position` into `PreviousPosition` for render interpolation
4. `Spawn`: spawn enemies from the spawner state
5. `PathMovement`: move enemies along the path
6. `Targeting`: towers choose targets
7. `TowerFire`: towers with a target and no cooldown spawn projectiles
8. `ProjectileMovement`: move projectiles, record hits
9. `ApplyDamage`: apply recorded hits to `Health`
10. `Death`: entities at zero health are destroyed; emit `EnemyKilled`
11. `Leak`: enemies that reached the end cost lives and are destroyed; emit `EnemyLeaked`

Deferred changes are applied after the last system.

## Commands, events and selectors

This is the whole contract between the UI and the simulation.

- **Commands** are player intents: plain objects in a discriminated union, for example `{ type: 'setSpeed', speed: 2 }`, `{ type: 'togglePause' }` and later `{ type: 'placeTower', ... }`. The UI calls `enqueueCommand(world, command)`. `ApplyCommands` processes them at the start of the next tick. The UI never writes to components.
- **Events** are things that happened: `{ type: 'enemyKilled', entity, tick }`, `{ type: 'enemyLeaked', ... }`. Systems push them into the `Events` singleton; it is cleared at the start of each tick. The driver collects the events from every step in a frame and hands them to UI and render (for sounds, effects and floating numbers).
- **Selectors** are pure read functions exported from `src/sim/index.ts`, for example `selectHud(world): { lives, leaks, kills, tick }`. The UI reads through selectors so it does not depend on component layout.

## Coordinates and units

- The simulation is 2D on the ground plane: `(x, y)`, measured in **tiles** (1 unit = 1 tile). `+x` is east, `+y` is south. Height, when needed (flying units), is an optional `Elevation` component.
- Angles are radians, `0` = facing `+x`, increasing clockwise when seen from above (towards `+y`). A `Facing` component holds an entity's heading.
- Render maps sim `(x, y)` to Three.js `(x, 0, y)`, with `Elevation` as Three's `y`. This mapping lives in one function in `src/render` and nowhere else.

## Rendering

- Three.js with an **orthographic camera** at an isometric angle (rotated 45° around the vertical axis, tilted down about 35°). The exact angle and zoom are constants in `src/render/camera.ts`.
- The renderer keeps its own `Map<Entity, Object3D>`. Each frame it creates objects for new entities that have `Position` and `Renderable`, updates transforms (interpolating between `PreviousPosition` and `Position` with `alpha`), applies `Facing`, and removes objects whose entities are gone. Renderer-side state like this is fine; it is not game state.
- `Renderable { assetId: string }` is the only thing the simulation knows about visuals.
- Health bars and other in-world indicators are drawn in the 3D scene, not as DOM elements. HTML is for the HUD, menus, tooltips and panels.
- Use `InstancedMesh` once enemy counts make draw calls matter. Not needed for the MVP.

## Assets

- Asset ids are dotted strings: `tower.basic`, `enemy.grunt`, `projectile.bolt`, `terrain.path`, `effect.hit`.
- `src/render/models/index.ts` exports the model registry: `assetId → () => Object3D`. Models are built in code (procedural Three.js geometry) or loaded from glTF files in `assets/`.
- An unknown asset id renders a magenta placeholder cube and logs one warning. Gameplay never waits for art: it ships with placeholders, and art replaces them by registering the id.
- Model conventions: 1 unit = 1 tile, origin at the centre of the footprint on the ground, facing `+x`, sized to read clearly from the isometric camera.
- Effects (particles, trails, impact flashes) live in `src/render/effects/` and are triggered by sim events.

## UI

- Plain TypeScript and DOM, no framework, until the UI outgrows that (likely with the tech tree). Changing that is an `architecture` issue.
- `#ui` overlays the canvas with `pointer-events: none`; interactive elements opt back in with the `.ui-interactive` class.
- Theme values are CSS custom properties in `src/ui/styles.css`. Use real `<button>`s and keyboard-reachable controls.

## Testing and debugging

- **Unit tests** sit next to the code (`src/**/*.test.ts`). The gameplay dev writes them for the World API, systems and utilities.
- **Scenario tests** live in `tests/sim/` (QA): build a world with a seed, add towers and enemies, `step` N times, assert on selectors or `serialize(world)`.
- **E2E tests** live in `tests/e2e/` (QA, Playwright) and run against the production build.
- **URL parameters:** `?seed=N` fixes the RNG seed. `?debug=1` exposes `window.__game` with at least `world`, `step(n)`, `pause()`, `setSpeed(n)` and `hud()`, so Playwright and humans can drive the game.
- `main.ts` is the only place that picks a random seed (when `?seed` is absent) and passes it into `createWorld`.

## Persistence (later)

Not part of the MVP. Because components are plain data and all global state is in singletons, saving is `serialize(world)` into `localStorage` or IndexedDB, plus a version number for migrations. Keep it that way: anything that cannot be serialized does not belong in the world.

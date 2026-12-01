# Architecture

This document is binding for all code in the repo. The tech lead checks every PR against it. To change it, open an issue labelled `architecture`; the tech lead drafts the change and Martin approves it.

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
                     src/main.ts wires the three together; src/driver.ts drives the clock
```

| Layer | May import | Must not |
|---|---|---|
| `src/sim` | Only other `src/sim` files | DOM, Three.js, timers, wall clock, `Math.random`, I/O, render, UI |
| `src/render` | `three`, `src/sim` public API (`src/sim/index.ts`) | UI, sim internals; writing to the world |
| `src/ui` | `src/sim` public API | `three`, render, sim internals; writing to components |
| `src/main.ts`, `src/driver.ts`, `src/debug.ts`, `src/session.ts` | Everything | Game rules. They only wire, drive and debug |

Render may answer **read-only queries** about what it drew, such as `Renderer.pick` (what's under the cursor) and `Renderer.project` (sim point to screen pixels). They read the world and last frame's objects and write nothing. `main.ts` hands them to UI and the debug hook as plain functions.

Render and UI never import each other, even for types. When they share a shape (a pick result, the overlay render draws), each side declares the interface it needs, and `main.ts` connects them, so TypeScript checks at `main.ts` that the two match. That duplicates a few small interfaces; it's the price of the import ban.

These rules are enforced, not just documented:

- `eslint.config.js` restricts imports and bans `Math.random`, `Date`, `performance`, timers and DOM globals in `src/sim`.
- `eslint.config.js` bans `.forEach` everywhere, so loops never create a closure per call. Use `for..of`, or an indexed `for` when you need the index.
- `tsconfig.sim.json` compiles `src/sim` with no DOM and no Node types, so `window` or `setTimeout` are type errors there.

## ECS rules

Inspired by Timothy Ford's GDC 2017 talk on Overwatch's gameplay architecture. Each rule has a reason; if a rule gets in your way, raise an `architecture` issue rather than working around it.

1. **Components are plain data.** No methods, no classes with behaviour, no references to other objects (refer to other entities by `Entity` id). Everything in a component must survive `JSON.stringify`/`JSON.parse`. *Why:* saving becomes trivial, and state is inspectable in tests and in the debug hook.
2. **Systems have no state.** A system is a function of the world. Anything it needs to remember between ticks lives in a component or a singleton. *Why:* systems can be reordered, tested in isolation and re-run deterministically.
3. **Global state lives in singleton components.** Time, the RNG, game state (lives, kills), the map and path, the command queue and the event list are singletons, not module-level variables and not system fields. *Why:* one place to look, and it serializes with everything else.
4. **Shared logic goes in utility functions.** If two systems need the same behaviour (for example applying damage), write a function such as `applyDamage(world, target, amount)` in `src/sim/utils/`. Keep their side effects small and obvious. Systems never call other systems.
5. **Structural changes are deferred.** Creating or destroying entities and adding or removing components during a system run go through `world.deferred`, and are applied at the end of the step. *Why:* no iterator invalidation, and every system in a tick sees the same set of entities.
6. **System order is explicit.** One file, `src/sim/systems/order.ts`, lists every system in the order it runs. Adding a system means adding it there, in the right place, with a one-line comment on why it sits there.
7. **The simulation is deterministic, per tick.** Given the same seed and the same commands, each keyed by the tick at which `ApplyCommands` ran, the world at tick N is identical. A paused step does nothing except clear the event list and apply commands, so how many paused steps run between ticks doesn't matter. Only the commands they apply do, and in the order they were enqueued. Read time only from the `Time` singleton and randomness only from the `Rng` singleton. Iterate in a stable order (entity id ascending). *Why:* QA can write "seed 42, 600 ticks, expect 7 kills" as a plain Vitest test, and bugs can be replayed.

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

step(world)                            // runs one step: ALWAYS_SYSTEMS, then GAMEPLAY_SYSTEMS unless paused when the step began, then deferred changes
serialize(world) / deserialize(json)   // later, for persistence; tests can use serialize() today
```

Storage is one `Map<Entity, T>` per component type, with cached query results invalidated on structural change. Switch to typed arrays only if profiling shows a real problem, and keep the API the same if you do.

## The tick

- The simulation runs at a fixed **60 ticks per second** (`TICK_RATE = 60`, `DT = 1 / 60` seconds). Systems use `DT`, never real elapsed time.
- A **step** is one call to `step(world)`. A **tick** is one advance of `Time.tick`. `step()` reads `Time.paused` before it runs any system. A step that starts unpaused runs exactly one tick, and a step that starts paused runs none. So pause and resume each take effect from the next step: the step that applies Pause still runs its tick, and the step that applies Resume runs none.
- The fixed-timestep driver is `src/driver.ts` (`createFixedStepDriver`). `src/main.ts` calls it once per `requestAnimationFrame`, through the session (`session.frame()`, see below). It keeps an accumulator and calls `step(world)` as many times as real time × game speed requires, at most 5 steps per frame, so the game slows down rather than spirals when the tab is slow. It drops whatever backlog the cap leaves, keeping only the fraction of a tick that sets `alpha`. While paused, it runs exactly one step per frame, so commands (such as unpause) still apply. That step consumes no time, so `alpha` holds the pose last drawn. If the step resumes the game, the same frame carries on into the normal loop with its real time. Every step in the loop advances exactly one tick, so pause and resume never move the drawn picture.
- Game speed and pause are state in the `Time` singleton (`speed`, `paused`), changed only by commands. The driver reads them to decide how many steps to run.
- After stepping, `main.ts` renders once, passing an interpolation factor `alpha` (0–1) for how far real time is between the last two ticks.
- Restart creates a new world (`src/session.ts`, `createGameSession().restart()`). There is no "reset" logic inside the simulation.

**Starting system order** (refined as issues land), matching `src/sim/systems/order.ts`:

**Always** (`ALWAYS_SYSTEMS`, every step, even while paused):

1. `ClearEvents`: drop the previous step's events. It comes first, so events emitted by commands survive their step.
2. `ApplyCommands`: drain the command queue. It runs while paused so the player can unpause, select and build while paused.

**Gameplay** (`GAMEPLAY_SYSTEMS`, only in steps that began unpaused):

1. `AdvanceTime`: `tick += 1`. It comes first, so everything after it sees this tick's number.
2. `SnapshotPositions`: copy `Position` into `PreviousPosition` for render interpolation
3. `SnapshotFacings`: copy `Facing` into `PreviousFacing` for render interpolation. It comes before `Targeting` turns towers, so `PreviousFacing` is last tick's `Facing`.
4. `SnapshotPitches`: copy `Pitch` into `PreviousPitch` for render interpolation. It comes before `Targeting` tilts barrels, so `PreviousPitch` is last tick's `Pitch`.
5. `Landing`: advance a placed tower's landing; when it finishes, remove `Landing`, add `Selectable` and emit `towerLanded`. It comes before `Targeting`, and the removal is deferred, so a tower targets from the tick after it lands.
6. `Extraction`: every extractor whose `nextPayoutTick` has come adds its resource to the stockpile, moves `nextPayoutTick` on one interval and emits `resourceProduced`. It comes after `AdvanceTime`, so a payout lands on its own tick, and it touches nothing in combat, so it runs before combat. Within a tick, its gold and its events come before any bounty or `enemyKilled`.
7. `Spawn`: spawn enemies from the spawner state
8. `PathMovement`: move enemies along the path
9. `Targeting`: towers choose targets, turn towards their aim at `Tower.turnRadiansPerSecond`, and tilt their barrel (`Pitch`) towards the launch pitch for the aim at `Pitch.radiansPerSecond`. With no target a tower holds both its heading and its tilt.
10. `TowerFire`: towers with a target and no cooldown spawn projectiles, but only while facing the aim within `TOWER_AIM_TOLERANCE` and with the barrel within `TOWER_PITCH_TOLERANCE` of the launch pitch. The projectile records both (`launchAngle`, `launchPitch`). A tower without `Pitch` has a fixed barrel and is gated on its heading alone.
11. `ProjectileMovement`: move projectiles, record hits
12. `ApplyDamage`: apply recorded hits to `Health`
13. `Death`: entities at zero health are destroyed; emit `EnemyKilled`
14. `Leak`: enemies that reached the end cost lives and are destroyed; emit `EnemyLeaked`

Deferred changes are applied after the last system that ran, paused or not. `paused` is read once at the start of the step, so a `togglePause` applied by `ApplyCommands` takes effect from the next step.

*Why two lists instead of a `paused` check in each system:* the order stays in one file (rule 6), and a new gameplay system can't forget the check.

## Commands, events and selectors

This is the whole contract between the UI and the simulation.

- **Commands** are player intents: plain objects in a discriminated union, for example `{ type: 'setSpeed', speed: 2 }`, `{ type: 'togglePause' }`, `{ type: 'placeTower', x, y }` and `{ type: 'placeMine', x, y }`. The UI calls `enqueueCommand(world, command)`. `ApplyCommands` processes them at the start of the next step, paused or not. The UI never writes to components.

  **A command that acts on an entity names it** (`{ type: 'cancelTower', entity }`, later `{ type: 'sellTower', entity }`). No command means "the selected one": the UI fills in the entity from `selectSelection`. *Why:* replaying the command stream never depends on what happened to be selected.
- **Events** are things that happened: `{ type: 'enemyKilled', entity, tick }`, `{ type: 'enemyLeaked', ... }`, `{ type: 'resourceProduced', entity, resource, amount, x, y, tick }`. An event that render or UI draws at a place carries that place's `x, y`, as `towerLanded` and `resourceProduced` do. Systems push them into the `Events` singleton; it is cleared at the start of each step. The driver collects the events from every step in a frame, and `main.ts` hands them to render (for effects and floating numbers). Today the UI doesn't receive events; the HUD reads selectors.

  Every event carries `tick`. Gameplay events carry the tick their step advanced to. Events emitted by `ApplyCommands` carry `Time.tick` as it was when the command applied: the last completed tick, before that step's `AdvanceTime`. So in a step that ends on tick 1, `speedChanged` has `tick: 0` and a gameplay event has `tick: 1`. A command event in a paused step carries the paused tick. A `pauseChanged` event for a pause carries T, but that step still advances to T + 1, and the game freezes on T + 1. To find the tick the game froze on, read `selectClock`, not the event. Sort or group events by their order in the list, not by `tick`.
- **Selectors** are pure read functions exported from `src/sim/index.ts`, for example `selectHud(world): { lives, leaks, kills, tick }`. The UI reads through selectors so it does not depend on component layout. A selector about building takes the kind (see "Placing buildings"): `selectBuild(world, kind)` returns that kind's `assetId`, `cost` and `range`, where a range of 0 means the building has no range ring.

## Input and selection

**Selection is sim state; hover and placement mode are UI view state.**

- **The mask is the `Selectable` tag component.** Only entities with it can be selected or hovered, and `pick` returns only them. Making another kind selectable means adding the tag to it, with no other change. A tower gets it in `setupGame`, or when it lands (see "Placing buildings"). Deposits and mines don't have it: they can't be selected or hovered.
- **The selection** is the `Selection` singleton (`{ entity: Entity | null }`), changed only by the `select` command (`null` deselects) and read through `selectSelection`. `ApplyCommands` ignores `select` for an entity without `Selectable`. `select` has no gameplay effect, so it doesn't affect determinism.
- **A destroyed selection is checked when read, not cleaned up by a system:** `selectSelection` returns `null` for an entity that no longer has `Selectable`. Entity ids are never reused, so a stale id can't point at a new entity. A command that destroys a selectable entity (such as selling, later) also clears `Selection`.
- **Hover, placement mode and the placement ghost** change on every mouse move and mean nothing to gameplay, so they stay out of the sim. The UI's input controller (`src/ui/input.ts`) holds them and passes them to render each frame as an `Overlay`, through `main.ts`.

**Input routing:**

| Concern | Owner |
|---|---|
| Pointer listeners on the canvas, `keydown` on `window`, suppressing `contextmenu` on the canvas | UI: `src/ui/input.ts` |
| Raycasting (needs `three`) | Render: `Renderer.pick`, read-only |
| Turning a click or key into a command | UI, through the `send` that `main.ts` passes it |
| Hover entity, placement mode, ghost tile | UI view state in `src/ui/input.ts` |
| Cursor style (`canvas.style.cursor`) | UI |
| Escape and right-click | UI |
| Drawing hover, selection and ghost | Render, from the `Overlay` the UI passes and from the sim's selectors |

The UI keeps one pointer listener, so hover and click always agree on what's under the cursor. A pointer move only records the position; the controller re-picks once per frame after stepping, and again at a click's own coordinates.

## Placing buildings

The player builds two kinds of building, `BuildKind = 'tower' | 'mine'`. The table `BUILDS` in `src/sim/utils/placement.ts` gives each kind's model, cost and range; a new kind is a new row there.

- **One placement rule, by kind:** `checkPlacement(world, tile, kind)` in `src/sim/utils/placement.ts` decides whether a building of `kind` can go on a tile. `ApplyCommands` uses it to reject a bad `placeTower` or `placeMine`, and the UI reads it through `selectPlacement(world, tile, kind)`. Render never calls it: it draws the `valid` flag the UI passes. Don't write a second copy. When it says no, it gives a reason:
  - for both kinds: `offMap`, and `gold` when the player can't afford it;
  - a tower needs grass: `path`, `deposit` (a tower can't stand on a deposit) or `occupied` (another tower);
  - a mine needs a free deposit of its resource: `noDeposit`, or `occupied` (a mine is already there).
- **Tiles claimed earlier in the step count as occupied, for both kinds.** Gold is spent when the command applies but the building spawns deferred, so `ApplyCommands` passes the tiles it has already built on in this step to `checkPlacement`. Two placements on one tile in one step build once.
- **`placeTower` and `placeMine` carry integer tile coordinates.** The sim puts the building at the tile centre.
- **A placed tower lands, and landing is gameplay.** `placeTower` applies in any step, paused or not, and spawns the tower with a `Landing { elapsedTicks, durationTicks }` component and no `Selectable`. The `Landing` system is in `GAMEPLAY_SYSTEMS`, so it never advances while paused. When it finishes, it removes `Landing`, adds `Selectable` and emits `towerLanded`.
- **Pending** means `Landing` with `elapsedTicks === 0`: placed, but its landing hasn't started. A tower placed while paused stays pending until unpause. `cancelTower { entity }` removes a pending tower and gives the build back; once the landing has started, it's ignored.
- **A tower doesn't target or fire until it has landed.** Systems check that through one utility (`isBuilt`), not their own `Landing` test.
- Render draws the pending tower and the drop from the sim's `Landing`, not from UI state. The drop height (`TOWER_DROP_HEIGHT`) and its gravity (`TOWER_DROP_GRAVITY`) are sim config, because they set how long a landing takes (`TOWER_LANDING_TICKS`), and so when the tower can fire. The easing of the drop is a look, so it's render's.
- **A mine builds at once.** `placeMine` applies in any step, paused or not, and spawns the mine at the end of that step: no `Landing`, no pending state, nothing to cancel. Its first payout is one interval after `Time.tick` when the command applies, so a mine built while paused pays a full interval of gameplay ticks after unpause, like one built at ×1.

## Resources

- **Deposits are map data.** `DEPOSITS` in `src/sim/config.ts` lists each deposit's resource and integer tile, and `setupGame` creates one entity per row, at the tile centre, with `Position`, `Deposit { resource }` and `Renderable`. Adding a deposit is adding a row.
- **Resource types are a table.** `RESOURCE_TYPES` in `src/sim/config.ts` holds each resource with its deposit's asset id, and `ResourceType` is its keys. A new resource is a new row. Today there is only `gold`.
- **An extractor is a building that produces from a deposit.** It has `Extractor { resource, amount, intervalTicks, nextPayoutTick }` and stands on its deposit's tile; the deposit entity stays. A gold mine is the only extractor today. `Extraction` pays it out every `intervalTicks` gameplay ticks, so it holds while paused and speeds up with the game.
- **Deposits never run out** (for now). A deposit has no amount left to track.
- **Produced resources go into the stockpile through one function, `stock`**, in `src/sim/systems/extraction.ts`. Gold in `Build.gold` is the only stockpile today; a new stockpiled resource adds a case there, not a second path for gold.

## Coordinates and units

- Positions and movement are 2D on the ground plane: `(x, y)`, measured in **tiles** (1 unit = 1 tile). `+x` is east, `+y` is south. Height, when needed (flying units), is an optional `Elevation` component.
- Angles are radians, `0` = facing `+x`, increasing clockwise when seen from above (towards `+y`). A `Facing` component holds an entity's heading.
- **Where heights and vertical angles are allowed.** Only in these places: a flying unit's `Elevation`, a tower's barrel pitch (`Pitch`, radians, positive nose up, `0` level) with its default tilt rate `TOWER_PITCH_RATE` and firing tolerance `TOWER_PITCH_TOLERANCE`, a projectile's `launchPitch`, the shot geometry in `src/sim/config.ts` (see "Rendering"), and `TOWER_DROP_HEIGHT`, the height a placed tower drops from, with its `TOWER_DROP_GRAVITY`. The sim owns those because they set `TOWER_LANDING_TICKS`, how long before the tower can fire; render draws the drop from it. Heights are in tiles above the ground, angles in radians, like everything else. Anything else that needs a height or a vertical angle is an `architecture` issue.
- Render maps sim `(x, y)` to Three.js `(x, 0, y)`, with `Elevation` as Three's `y`. This mapping lives in one function in `src/render` and nowhere else.

## Rendering

- Three.js with an **orthographic camera** at an isometric angle (rotated 45° around the vertical axis, tilted down about 35°). The exact angle and zoom are constants in `src/render/camera.ts`.
- The renderer keeps its own `Map<Entity, Object3D>`. Each frame it creates objects for new entities that have `Position` and `Renderable`, updates transforms (interpolating between `PreviousPosition` and `Position` with `alpha`), applies `Facing` and a tower's barrel `Pitch` (each interpolated from its `Previous` copy the same way), and removes objects whose entities are gone. Renderer-side state like this is fine; it is not game state.
- `Renderable { assetId: string }` is the only thing the simulation knows about **looks**: what an entity is drawn as.
- **Shot geometry is gameplay, not looks.** A tower may fire only with its barrel at the pitch that launches a bolt's arc from the muzzle tip onto the aim, so the numbers that decide that pitch live in `src/sim/config.ts` and are exported from the sim's public API: `MUZZLE_HEIGHT`, `BARREL_PIVOT_OFFSET`, `BARREL_LENGTH`, `BARREL_PITCH_MIN`, `BARREL_PITCH_MAX`, `HIT_HEIGHT` and `BOLT_ARC_APEX_RATIO`. `launchPitch(tower, aim)` in `src/sim/utils/launch.ts` computes it. Render, the tower model and effects read these from the sim; they don't keep their own copies. The test: if changing a number can change when a tower fires, it's shot geometry and belongs to the sim. If it only changes how something looks (colours, shapes, the barrel's thickness, a recoil kick, the easing of a landing drop), it's render's.
- **A tower's barrel pitch is sim state, like `Facing`.** Render draws the interpolated sim `Pitch` and keeps no tilt of its own, so a bolt always leaves along the barrel, at any game speed. A late-seen bolt is launched from its `Projectile.launchPitch`, not from a pitch render works out itself.
- Render is a function of the world and the frame it's given: `alpha`, the frame's events, and the UI's `Overlay` (hover and ghost). It holds no UI view state (hover, selection, placement); that comes in through `Overlay`.
- Health bars and other in-world indicators are drawn in the 3D scene, not as DOM elements. HTML is for the HUD, menus, tooltips and panels.
- Use `InstancedMesh` once enemy counts make draw calls matter. Not needed for the MVP.

## Assets

- Asset ids are dotted strings: `tower.basic`, `enemy.grunt`, `projectile.bolt`, `deposit.gold`, `mine.gold`, `terrain.path`, `effect.hit`.
- A building on a deposit is drawn as its own model on top of the deposit's: both entities are on the tile, and the mine sits over the deposit with some ore still visible.
- `src/render/models/index.ts` exports the model registry: `assetId → () => Object3D`. Models are built in code (procedural Three.js geometry) or loaded from glTF files in `assets/`.
- An unknown asset id renders a magenta placeholder cube and logs one warning. Gameplay never waits for art: it ships with placeholders, and art replaces them by registering the id.
- Model conventions: 1 unit = 1 tile, origin at the centre of the footprint on the ground, facing `+x`, sized to read clearly from the isometric camera.
- Effects (particles, trails, impact flashes) live in `src/render/effects/` and are triggered by sim events.
- **Looks** (hover, selected, ghost, blocked) belong to the artist and go through one function, `setLook(object, look)`, in `src/render/models/looks.ts`, re-exported from `models/index.ts`. Render plumbing calls `setLook` on any object from the registry, models and indicators alike, and never changes materials itself. `setLook` is idempotent, cheap when the look is unchanged, and never mutates shared palette materials. The artist can change a look's technique inside `setLook` with no change to render. A ghost is the real model with the `ghost` look; there are no separate ghost asset ids.
- **Indicators** (`indicator.range`, `indicator.tile`) lie flat on the ground with their origin at the centre and draw under units and health bars. `indicator.range` has unit radius, and render scales it by the tower's range.

## UI

- Plain TypeScript and DOM, no framework, until the UI outgrows that (likely with the tech tree). Changing that is an `architecture` issue.
- `#ui` overlays the canvas with `pointer-events: none`; interactive elements opt back in with the `.ui-interactive` class.
- Theme values are CSS custom properties in `src/ui/styles.css`. Use real `<button>`s and keyboard-reachable controls.

## Testing and debugging

- **Unit tests** sit next to the code (`src/**/*.test.ts`). The gameplay dev writes them for the World API, systems and utilities.
- **UI unit tests** sit next to the component (`src/ui/**/*.test.ts`) and opt into a DOM per file with a `// @vitest-environment happy-dom` docblock. The global Vitest environment stays `node`, so sim and scenario tests never see DOM globals. Each test mounts into a fresh element appended to `document.body`, and `beforeEach` clears the body with `document.body.replaceChildren()`: focus and keyboard behaviour only work on an element in the document. Drive the UI through `data-testid`, and assert on the commands sent or callbacks called. Wiring through `main.ts` is covered by e2e tests, not here.
- **Scenario tests** live in `tests/sim/` (QA): build a world with a seed, add towers and enemies, `step` N times, assert on selectors or `serialize(world)`.
- **E2E tests** live in `tests/e2e/` (QA, Playwright) and run against the production build.
- **URL parameters:** `?seed=N` fixes the RNG seed. `?debug=1` exposes `window.__game` with at least `world`, `step(n)`, `pause()`, `setSpeed(n)` and `hud()`, so Playwright and humans can drive the game.
- `main.ts` is the only place that picks a random seed (when `?seed` is absent), in the `chooseSeed` it gives `createGameSession`. `src/session.ts` (`startGame`) passes that seed into `createWorld`.

## Persistence (later)

Not part of the MVP. Because components are plain data and all global state is in singletons, saving is `serialize(world)` into `localStorage` or IndexedDB, plus a version number for migrations. Keep it that way: anything that cannot be serialized does not belong in the world.

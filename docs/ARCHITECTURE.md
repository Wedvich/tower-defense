# Architecture

This document is binding for all code in the repo. The tech lead checks every PR against it. To change it, open an issue labelled `architecture`; the tech lead drafts the change and Martin approves it.

## Goals

The architecture optimises for three things, in this order:

1. **Clear boundaries**, so several agents can work in parallel without stepping on each other.
2. **A deterministic, headless simulation**, so gameplay can be tested in Node without a browser.
3. **Plain-data state**, so saving and loading later is "serialize the world", not a rewrite.

Performance comes after these. Tower defense works at the scale of hundreds or low thousands of entities, which simple data structures handle fine.

**The big map (#249) is written here ahead of its code.** "Camera", "Map and regions", and the big-map parts of the other sections are the contract for the tasks under #249. The map data has landed (#285): `GameMap`, `selectMap` and `FIRST_MAP` replaced the `Path` singleton, `selectPath` and the fixed-field constants. The camera (#333), lanes (#336), terrain chunks (#335) and instanced enemies (#371) have landed too. Still ahead of the code: the minimap (`src/ui/minimap.ts`, `selectMinimapDots`) and regions, fog and unlocking (`Regions`, `unlockRegion`, `selectRegions`, the `'locked'` placement rule, the fog pass and `FOG_LOOK`). Until they land, only the start region's lanes are live and every region can be built on. Each task moves its part of the code to this document; it doesn't keep the old shape alongside.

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

Render may answer **read-only queries** about what it drew, such as `Renderer.pick` (what's under the cursor), `Renderer.project` (sim point to screen pixels), `Renderer.groundAt` (screen pixels to the ground point under them, see "Camera") and `Renderer.siteMarkers` (the tiles build-site markers were drawn at last frame, for the debug hook). They read the world and last frame's objects and write nothing. `main.ts` hands them to UI and the debug hook as plain functions.

Render and UI never import each other, even for types. When they share a shape (a pick result, the overlay render draws), each side declares the interface it needs, and `main.ts` connects them, so TypeScript checks at `main.ts` that the two match. That duplicates a few small interfaces; it's the price of the import ban.

These rules are enforced, not just documented:

- `.oxlintrc.json` (oxlint) restricts imports and bans `Math.random`, `Date`, `performance`, timers and DOM globals in `src/sim`.
- `.oxlintrc.json` bans `.forEach` everywhere (`unicorn/no-array-for-each`), so loops never create a closure per call. Use `for..of`, or an indexed `for` when you need the index.
- Lint is type-aware: `.oxlintrc.json` turns on `options.typeAware`, so `pnpm lint` also runs oxlint's type-aware correctness rules (for example `no-floating-promises`) through `oxlint-tsgolint`, with no extra flags.
- Types are checked by `tsc -b` (`pnpm typecheck`), not by `oxlint --type-check`. oxlint checks each file under one tsconfig project only, so a `src/sim` file is never checked under `tsconfig.app.json` and an error that only shows there would be missed (found in #341). `pnpm check` and CI run `pnpm typecheck && pnpm lint && pnpm test`, and `pnpm lint` runs without `--type-check` so types aren't checked twice.
- `tsconfig.sim.json` compiles `src/sim` with no DOM and no Node types, so `window` or `setTimeout` are type errors there.

## ECS rules

Each rule has a reason; if a rule gets in your way, raise an `architecture` issue rather than working around it.

1. **Components are plain data.** No methods, no classes with behaviour, no references to other objects (refer to other entities by `Entity` id). Everything in a component must survive `JSON.stringify`/`JSON.parse`. *Why:* saving becomes trivial, and state is inspectable in tests and in the debug hook.
2. **Systems have no state.** A system is a function of the world. Anything it needs to remember between ticks lives in a component or a singleton. *Why:* systems can be reordered, tested in isolation and re-run deterministically.
3. **Global state lives in singleton components.** Time, the RNG, game state (lives, kills), the map (`GameMap`) and region state (`Regions`), the command queue and the event list are singletons, not module-level variables and not system fields. *Why:* one place to look, and it serializes with everything else.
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
7. `Spawn`: spawn enemies from the spawner state, each on a live lane (see "Map and regions"), and record the lane in its `PathProgress`
8. `PathMovement`: move each enemy along its own lane
9. `Targeting`: towers choose targets, turn towards their aim at `Tower.turnRadiansPerSecond`, and tilt their barrel (`Pitch`) towards the launch pitch for the aim at `Pitch.radiansPerSecond`. With no target a tower holds both its heading and its tilt. Lead prediction (`leadPoint` in `src/sim/utils/lead.ts`) predicts a target along that target's own lane, read from its `PathProgress`.
10. `TowerFire`: towers with a target and no cooldown spawn projectiles, but only while facing the aim within `TOWER_AIM_TOLERANCE` and with the barrel within `TOWER_PITCH_TOLERANCE` of the launch pitch. The projectile records both (`launchAngle`, `launchPitch`). A tower without `Pitch` has a fixed barrel and is gated on its heading alone.
11. `ProjectileMovement`: move projectiles, record hits
12. `ApplyDamage`: apply recorded hits to `Health`
13. `Death`: entities at zero health are destroyed; emit `EnemyKilled`
14. `Leak`: enemies that reached the end of their lane cost lives and are destroyed; emit `EnemyLeaked` with the exit's `x, y`

Deferred changes are applied after the last system that ran, paused or not. `paused` is read once at the start of the step, so a `togglePause` applied by `ApplyCommands` takes effect from the next step.

*Why two lists instead of a `paused` check in each system:* the order stays in one file (rule 6), and a new gameplay system can't forget the check.

## Commands, events and selectors

This is the whole contract between the UI and the simulation.

- **Commands** are player intents: plain objects in a discriminated union, for example `{ type: 'setSpeed', speed: 2 }`, `{ type: 'togglePause' }`, `{ type: 'placeTower', x, y }`, `{ type: 'placeMine', x, y }` and `{ type: 'unlockRegion', region }`. The UI calls `enqueueCommand(world, command)`. `ApplyCommands` processes them at the start of the next step, paused or not. The UI never writes to components.

  **A command that acts on an entity names it** (`{ type: 'cancelTower', entity }`, later `{ type: 'sellTower', entity }`). No command means "the selected one": the UI fills in the entity from `selectSelection`. *Why:* replaying the command stream never depends on what happened to be selected.
- **Events** are things that happened: `{ type: 'enemyKilled', entity, tick }`, `{ type: 'enemyLeaked', entity, x, y, tick }`, `{ type: 'resourceProduced', entity, resource, amount, x, y, tick }`, `{ type: 'regionUnlocked', region, tick }`. An event that render or UI draws at a place carries that place's `x, y`, as `towerLanded`, `resourceProduced` and `enemyLeaked` (the lane's exit) do. Systems push them into the `Events` singleton; it is cleared at the start of each step. The driver collects the events from every step in a frame, and `main.ts` hands them to render (for effects and floating numbers) and to the UI parts that draw them (the minimap's leak pings).

  **The UI may read the frame's events, never write them.** It gets them from `main.ts` as a read-only list, like render does. State the UI shows all the time (the HUD, a panel) still comes from selectors; events are for things that happen once at a moment, like a ping. *Why:* a ping needs the moment and the place, which no selector keeps after the step.

  Every event carries `tick`. Gameplay events carry the tick their step advanced to. Events emitted by `ApplyCommands` carry `Time.tick` as it was when the command applied: the last completed tick, before that step's `AdvanceTime`. So in a step that ends on tick 1, `speedChanged` has `tick: 0` and a gameplay event has `tick: 1`. A command event in a paused step carries the paused tick. A `pauseChanged` event for a pause carries T, but that step still advances to T + 1, and the game freezes on T + 1. To find the tick the game froze on, read `selectClock`, not the event. Sort or group events by their order in the list, not by `tick`.
- **Selectors** are pure read functions exported from `src/sim/index.ts`, for example `selectHud(world): { lives, leaks, kills, tick }`. The UI reads through selectors so it does not depend on component layout. A selector about building takes the kind (see "Placing buildings"): `selectBuild(world, kind)` returns that kind's `assetId`, `cost` and `range`, where a range of 0 means the building has no range ring. The map's selectors are `selectMap` (static: size, terrain, lanes, start region), `selectRegions` (each region's bounds, `unlocked`, `unlockable` and `cost`) and `selectMinimapDots(world, out)`, which writes `x, y, kind` triples into a buffer the caller reuses and returns the count, so the minimap allocates nothing per frame.

## Input and selection

**Selection is sim state; hover and placement mode are UI view state.**

- **The mask is the `Selectable` tag component.** Only entities with it can be selected or hovered, and `pick` returns only them. Making another kind selectable means adding the tag to it, with no other change. A tower gets it in `setupGame`, or when it lands (see "Placing buildings"). Deposits and mines are `Selectable` from the moment they exist: a deposit through `addDepositComponents`, a mine through `addMineComponents` (both in `src/sim/utils/mine.ts`). A mine and its deposit share a tile and the deposit's mesh pokes out around the mine's, so `pick` prefers the mine: a hit on a deposit with a mine on its tile returns the mine.
- **The selection** is the `Selection` singleton (`{ entity: Entity | null }`), changed only by the `select` command (`null` deselects) and read through `selectSelection`, which returns the entity and its position plus one view per kind: `range` and `stats` for a tower, `enemy`, `deposit` (`resource`, and `mined` while a mine stands on it) and `mine` (`resource`, `amount`, `secondsPerPayout`), each null for an entity of another kind. `ApplyCommands` ignores `select` for an entity without `Selectable`. `select` has no gameplay effect, so it doesn't affect determinism.
- **A destroyed selection is checked when read, not cleaned up by a system:** `selectSelection` returns `null` for an entity that no longer has `Selectable`. Entity ids are never reused, so a stale id can't point at a new entity. A command that destroys a selectable entity (such as selling, later) also clears `Selection`.
- **Hover, placement mode and the placement ghost** change on every mouse move and mean nothing to gameplay, so they stay out of the sim. The UI's input controller (`src/ui/input.ts`) holds them and passes them to render each frame as an `Overlay`, through `main.ts`.

**Input routing:**

| Concern | Owner |
|---|---|
| Pointer and `wheel` listeners on the canvas, `keydown`/`keyup` on `window`, suppressing `contextmenu` on the canvas | UI: `src/ui/input.ts`, the only place that adds input listeners |
| Raycasting (needs `three`) | Render: `Renderer.pick`, read-only |
| Turning a click or key into a command | UI, through the `send` that `main.ts` passes it |
| Hover entity, placement mode, ghost tile | UI view state in `src/ui/input.ts` |
| Cursor style (`canvas.style.cursor`) | UI |
| Escape and right-click | UI |
| Drawing hover, selection and ghost | Render, from the `Overlay` the UI passes and from the sim's selectors |
| Camera state and pan/zoom behaviour | UI: `src/ui/camera.ts`, fed by `src/ui/input.ts` (see "Camera") |

The UI keeps one pointer listener, so hover and click always agree on what's under the cursor. A pointer move only records the position; the controller re-picks once per frame after stepping, and again at a click's own coordinates. **`input.ts` routes camera input; `camera.ts` adds no listeners.** `input.ts` hands the camera controller the pointer position (for edge scroll), middle-button drags, wheel steps and which pan keys are held, and uses none of them for hover, click or placement. The middle button never selects or places.

## Camera

**The camera is UI view state**, like hover and placement mode. The sim never sees it, and render stays a function of the world and the frame it's given.

- **State:** `CameraView { center: Point, zoom: number }` in `src/ui/camera.ts`. `center` is in sim tiles; `zoom` is relative to the default zoom (1), clamped to `[ZOOM_MIN, ZOOM_MAX]`. The controller keeps `center` inside the map's bounds, which it reads from `selectMap`.
- **One writer:** the camera controller, `createCameraController(options)` in `src/ui/camera.ts`. It listens to nothing itself: `src/ui/input.ts` passes it keys, edge scroll, drag and the wheel (see "Input routing"), and it turns them into `CameraView` changes. So do a minimap click (`camera.lookAt(point)`, which `main.ts` passes to the minimap as a plain function) and the debug hook. It moves the camera once per frame in `update(realSeconds)`. Real time is fine here because it's view state, so the camera pans while the game is paused.
- **The UI does no projection math.** It asks render with `Renderer.groundAt(clientX, clientY): Point | null`: the unbounded ground point under a client pixel, using the camera of the last drawn frame. Drag anchoring, key and edge panning (`groundAt(c + d) − groundAt(c)`), zooming about the cursor and the minimap's camera outline are all built on it. The camera's angle lives only in `src/render/camera.ts`; the minimap gets the pitch from `main.ts` as a number.
- **Render reads it from the frame:** `RenderFrame.view`, which `main.ts` passes alongside `overlay`. Render declares its own `{ center: Point; zoom: number }` for it and never imports `CameraView`; `main.ts` connects the two, as it does for `Overlay` (see "Layers"). The iso camera's `apply(view, width, height)` places the camera on `view.center` and sets the frustum to the default fit divided by `view.zoom`. The default fit frames the start region's lane core. The sun's shadow camera follows the view and covers the visible ground, not the whole map.
- **Picking and `project` read the camera as last drawn**, so they follow it with no API change. `pick` bounds-checks against the map's size from `selectMap`. A tile under the fog still picks; the sim's `'locked'` rule rejects building there.
- **Debug hook:** `__game.lookAt(x, y, zoom?)` goes through the controller's `lookAt` and returns a promise that resolves once a frame has been drawn with that view. `__game.camera()` returns the current `CameraView`. `__game.screenOf(x, y)` is still `Renderer.project`, so it's only meaningful for a point on screen: e2e helpers call `lookAt` on a tile before `screenOf` and clicking it.

**Minimap.** `src/ui/minimap.ts` is a Canvas 2D in the UI, with no Three.js. It reads `selectMap` (drawn once per world into an offscreen canvas), `selectRegions` (the fog layer, redrawn only when the unlocked set changes) and `selectMinimapDots` each frame, plus the frame's events for leak pings. From `main.ts` it gets `groundAt` for the camera outline and `lookAt` for clicks, as plain functions.

## Placing buildings

The player builds two kinds of building, `BuildKind = 'tower' | 'mine'`. The table `BUILDS` in `src/sim/utils/placement.ts` gives each kind's model, cost and range; a new kind is a new row there.

- **One placement rule, by kind:** `checkPlacement(world, tile, kind)` in `src/sim/utils/placement.ts` decides whether a building of `kind` can go on a tile. `ApplyCommands` uses it to reject a bad `placeTower` or `placeMine`, and the UI reads it through `selectPlacement(world, tile, kind)`. Render never calls it: it draws the `valid` flag the UI passes. Don't write a second copy. When it says no, it gives a reason:
  - for both kinds, checked first: `offMap`, `locked` (the tile is in a locked region) and `terrain` (forest, mountain, or any terrain whose `buildable` is false); and, checked last, `gold` when the player can't afford it;
  - a tower needs a free buildable tile: `path` (a lane tile), `deposit` (a tower can't stand on a deposit) or `occupied` (another tower);
  - a mine needs a free deposit of its resource: `noDeposit`, or `occupied` (a mine is already there).
- **Tiles claimed earlier in the step count as occupied, for both kinds.** Gold is spent when the command applies but the building spawns deferred, so `ApplyCommands` passes the tiles it has already built on in this step to `checkPlacement`. Two placements on one tile in one step build once.
- **`placeTower` and `placeMine` carry integer tile coordinates.** The sim puts the building at the tile centre.
- **A placed tower lands, and landing is gameplay.** `placeTower` applies in any step, paused or not, and spawns the tower with a `Landing { elapsedTicks, durationTicks }` component and no `Selectable`. The `Landing` system is in `GAMEPLAY_SYSTEMS`, so it never advances while paused. When it finishes, it removes `Landing`, adds `Selectable` and emits `towerLanded`.
- **Pending** means `Landing` with `elapsedTicks === 0`: placed, but its landing hasn't started. A tower placed while paused stays pending until unpause. `cancelTower { entity }` removes a pending tower and gives the build back; once the landing has started, it's ignored.
- **A tower doesn't target or fire until it has landed.** Systems check that through one utility (`isBuilt`), not their own `Landing` test.
- Render draws the pending tower and the drop from the sim's `Landing`, not from UI state. The drop height (`TOWER_DROP_HEIGHT`) and its gravity (`TOWER_DROP_GRAVITY`) are sim config, because they set how long a landing takes (`TOWER_LANDING_TICKS`), and so when the tower can fire. The easing of the drop is a look, so it's render's.
- **A mine builds at once.** `placeMine` applies in any step, paused or not, and spawns the mine at the end of that step: no `Landing`, no pending state, nothing to cancel. Its first payout is one interval after `Time.tick` when the command applies, so a mine built while paused pays a full interval of gameplay ticks after unpause, like one built at ×1.

## Map and regions

The map is square regions of terrain, with lanes and deposits. It's map data, built once at world creation and never changed. What the player has unlocked is game state, kept apart from it.

**Map data lives in `src/sim/map/`, as typed TypeScript, not JSON.**

| File | Holds |
|---|---|
| `types.ts` | `MapDef`, `RegionDef`, `LaneDef`, `DepositDef`, `TerrainKind` |
| `terrain.ts` | `TERRAIN_KINDS`, the ordered tuple of terrain kinds that `GameMap.terrain`'s indexes refer to, and `TERRAIN`: each kind's `char`, `buildable` and `walkable`. A new kind is a new entry in both. |
| `first.ts` | `FIRST_MAP`, the one hand-designed map |
| `build.ts` | `buildMap(def)`: a pure function from a `MapDef` to the `GameMap` data, in world coordinates |
| `build.test.ts` | checks every `MapDef` before the game runs |

- **A `MapDef`** is a grid of `RegionDef`s (`regions[ry][rx]`) and the start region's coordinates. A region is `REGION_SIZE` × `REGION_SIZE` tiles (20): a `REGION_CORE` lane core (16) with a ring around it. Its terrain is ASCII rows of `TERRAIN` chars; its lanes (waypoints, first is the spawn, last is the exit) and deposits are region-local. Region-local only means offset by the region's origin: a waypoint may lie outside the region, so a lane that enters from the map's edge needs no type change. Path tiles aren't in the ASCII: they come from the lane waypoints, so nothing is stated twice.
- **Nothing may assume a hand-written map or a fixed size.** The number of regions comes from the `MapDef`, and everything downstream reads the built `GameMap`, so a procedural generator can emit a `MapDef` later and go through the same `buildMap`. `buildMap` takes no world, no `Rng` and no config beyond its argument.
- **The map's coordinates start at its north-west corner.** World tile `(0, 0)` is the north-west tile of region `(0, 0)`; region `(rx, ry)` covers `[rx·REGION_SIZE, (rx+1)·REGION_SIZE)` on x and likewise on y. Tests place things relative to the start region, `selectMap(world).regions[start]`, not at hard-coded tiles.
- **`GameMap` is the static map singleton.** It replaces `Path`. It holds `width`, `height`, `terrain` (a flat row-major array of indexes into `TERRAIN_KINDS`), `regions` (`{ x, y, size }` in row-major order, so a region's index is stable, with `x, y` the region's north-west tile), `start` (the start region's index into `regions`), `lanes` (`{ region, geometry }`), and `laneTile`, a flat lane mask precomputed from every lane. Plain arrays and numbers only. Helpers in `src/sim/map/` read it: `terrainAt`, `regionOf` and `isLaneTile`. `checkPlacement` uses `isLaneTile`; it doesn't rebuild path tiles.
- **Lane geometry is in world coordinates, and a lane isn't bound to one region.** A lane's `region` says which region's unlock makes it live; nothing else. No system, utility or type may assume a lane stays inside its region, so lanes that enter from the map's edge and cross regions can come later. "Every lane stays inside its region's core" is a rule for authoring `FIRST_MAP`, checked by its build test, not a constraint in the types.
- **Every lane sample goes through one utility**, `laneSample(world, lane, distance)`. Its readers are `Spawn` (the spawn point), `PathMovement`, `Leak` (the exit) and `Targeting`'s lead prediction (`src/sim/utils/lead.ts`), each on the enemy's own lane from its `PathProgress`, never on `lanes[0]`. When walls and pathfinding come, swapping authored lanes for flow fields stays inside `laneSample` and those readers. Each terrain kind's `walkable` flag is the input that pathfinding will need.
- **`build.test.ts` checks** that every region has the right size and only known chars; that every lane tile is walkable (and, for `FIRST_MAP`, inside its region's core); that deposits are on grass, off the lanes and not stacked; and that the start region has a lane.

**Region state is the `Regions` singleton**, `{ unlocked: boolean[] }`, indexed like `GameMap.regions`. The start region begins unlocked. Unlocking a region turns on:

- **build space:** `checkPlacement` rejects a tile in a locked region with `'locked'`, for every build kind, deposits included;
- **its lanes:** `Spawn` uses only live lanes, those whose region is unlocked. It spreads enemies over them in lane-index order, round-robin on its spawn count, without `Rng`, so adding a lane doesn't shift any other roll. A locked region has no enemies, because nothing spawns there.

**`{ type: 'unlockRegion', region }`** is the only way to unlock. `ApplyCommands` applies it when the region is locked, shares an edge with an unlocked region, and the player can afford `unlockCost(world, region)`. It pays, sets the flag and emits `regionUnlocked`. **`unlockCost(world, region): Cost` in `src/sim/utils/regions.ts` is the one place the cost rule lives.** For now it's gold rising with the number of regions already unlocked, as constants there. When the unlock mechanic changes (the tech tree), only that utility and its rule change; the command, the event and `selectRegions` stay.

## Resources

- **Deposits are map data.** Each `RegionDef` lists its deposits' resource and region-local tile. `setupGame` creates one entity per deposit for every region, locked ones included, in region-index order, so entity ids are stable. Each is at its tile centre, with `Position`, `Deposit { resource }`, `Renderable` and `Selectable`. Every deposit is created through `addDepositComponents(add, resource, tile)` in `src/sim/utils/mine.ts`, so the map data adds nothing to a deposit outside that helper. Adding a deposit is adding a row to its region.
- **Resource types are a table.** `RESOURCE_TYPES` in `src/sim/config.ts` holds each resource with its deposit's asset id, and `ResourceType` is its keys. A new resource is a new row. Today there is only `gold`.
- **An extractor is a building that produces from a deposit.** It has `Extractor { resource, amount, intervalTicks, nextPayoutTick }` and stands on its deposit's tile; the deposit entity stays. A gold mine is the only extractor today. `Extraction` pays it out every `intervalTicks` gameplay ticks, so it holds while paused and speeds up with the game.
- **Deposits never run out** (for now). A deposit has no amount left to track.
- **Produced resources go into the stockpile through one function, `stock`**, in `src/sim/systems/extraction.ts`. Gold in `Build.gold` is the only stockpile today; a new stockpiled resource adds a case there, not a second path for gold.

## Coordinates and units

- Positions and movement are 2D on the ground plane: `(x, y)`, measured in **tiles** (1 unit = 1 tile), with `(0, 0)` at the map's north-west corner. `+x` is east, `+y` is south. Height, when needed (flying units), is an optional `Elevation` component.
- Angles are radians, `0` = facing `+x`, increasing clockwise when seen from above (towards `+y`). A `Facing` component holds an entity's heading.
- **Where heights and vertical angles are allowed.** Only in these places: a flying unit's `Elevation`, a tower's barrel pitch (`Pitch`, radians, positive nose up, `0` level) with its default tilt rate `TOWER_PITCH_RATE` and firing tolerance `TOWER_PITCH_TOLERANCE`, a projectile's `launchPitch`, the shot geometry in `src/sim/config.ts` (see "Rendering"), and `TOWER_DROP_HEIGHT`, the height a placed tower drops from, with its `TOWER_DROP_GRAVITY`. The sim owns those because they set `TOWER_LANDING_TICKS`, how long before the tower can fire; render draws the drop from it. Heights are in tiles above the ground, angles in radians, like everything else. Anything else that needs a height or a vertical angle is an `architecture` issue.
- Render maps sim `(x, y)` to Three.js `(x, 0, y)`, with `Elevation` as Three's `y`. This mapping lives in one function in `src/render` and nowhere else.

## Rendering

- Three.js with an **orthographic camera** at an isometric angle (rotated 45° around the vertical axis, tilted down about 35°). The angle and the default fit are constants in `src/render/camera.ts`; where it looks and how far it's zoomed come from `RenderFrame.view` (see "Camera").
- The renderer keeps its own `Map<Entity, Object3D>` for every entity it draws as its own object, which is all of them except instanced enemies (see "Instanced enemies" below). Each frame it creates objects for new entities that have `Position` and `Renderable`, updates transforms (interpolating between `PreviousPosition` and `Position` with `alpha`), applies `Facing` and a tower's barrel `Pitch` (each interpolated from its `Previous` copy the same way), and removes objects whose entities are gone. Renderer-side state like this is fine; it is not game state.
- `Renderable { assetId: string }` is the only thing the simulation knows about **looks**: what an entity is drawn as.
- **Shot geometry is gameplay, not looks.** A tower may fire only with its barrel at the pitch that launches a bolt's arc from the muzzle tip onto the aim, so the numbers that decide that pitch live in `src/sim/config.ts` and are exported from the sim's public API: `MUZZLE_HEIGHT`, `BARREL_PIVOT_OFFSET`, `BARREL_LENGTH`, `BARREL_PITCH_MIN`, `BARREL_PITCH_MAX`, `HIT_HEIGHT` and `BOLT_ARC_APEX_RATIO`. `launchPitch(tower, aim)` in `src/sim/utils/launch.ts` computes it. Render, the tower model and effects read these from the sim; they don't keep their own copies. The test: if changing a number can change when a tower fires, it's shot geometry and belongs to the sim. If it only changes how something looks (colours, shapes, the barrel's thickness, a recoil kick, the easing of a landing drop), it's render's.
- **A tower's barrel pitch is sim state, like `Facing`.** Render draws the interpolated sim `Pitch` and keeps no tilt of its own, so a bolt always leaves along the barrel, at any game speed. A late-seen bolt is launched from its `Projectile.launchPitch`, not from a pitch render works out itself.
- Render is a function of the world and the frame it's given: `alpha`, the frame's events, the UI's `Overlay` (hover, ghost and what is being placed), the camera's `view`, and `realTime`. It holds no UI view state (hover, selection, placement, camera); that comes in through the frame.
  - `realTime` is real seconds from any fixed origin, for placement aids that must still move while the game is paused, such as the build-site markers. Anything that shows game state (models, effects, fog) animates on game time, never on `realTime`, so pausing freezes the world. `realTime` never reaches the sim.
- Health bars and other in-world indicators are drawn in the 3D scene, not as DOM elements. HTML is for the HUD, menus, tooltips and panels.
- **Terrain is built in chunks, one per region**, by render plumbing from `selectMap` and the artist's `TERRAIN_LOOK` and `instanced` parts (see "Assets"). Each chunk is static once built, and an unlock never rebuilds it.
  - **Ground:** one mesh per region, a quad per tile with vertex colours. Lane tiles are baked in as dirt, so there are no per-tile path meshes. Any variation (grass tint jitter, prop placement) comes from a hash of the tile coordinates, never from the sim's `Rng` or `Math.random`, so screenshots are stable.
  - **Grid:** drawn in the ground material's fragment shader from the world position, so it costs no draw call. A vertex attribute turns it off on tiles that aren't buildable.
  - **Mountains, trees and decor:** merged into static meshes per region, one per material and shadow flags (`castShadow`, `receiveShadow`), each with its bounding sphere so it culls. Today that's two: everything that casts a shadow (mountains, trunks, canopies) and everything that doesn't (rocks, tufts). Not `InstancedMesh`: on software GL, which CI's e2e runs on, merged props measured 56 ms a frame against 103 ms instanced at default zoom, with fewer draw calls (#361), and the chunk is static anyway. Plumbing reconciles parts that differ in indexing or attributes before merging, keeping the attributes all parts in a mesh share, so the artist's parts need no change. Decor never blocks anything. Any tint (canopy jitter, say) is baked into the merged vertex colours at build time, never put on the shared material. If props ever change at runtime (a tree cut down), that's an `architecture` issue.
  - Frustum culling per chunk is the culling; there's no culling system of our own.
- **Fog is one screen-space post-pass**, not a property of each material. The scene renders into a target with a depth texture; a full-screen pass rebuilds each pixel's world position from depth and samples a fog mask with one texel per tile (1 unlocked, 0 locked), sampled bilinearly through `smoothstep` for the gradient at the border. So it fogs everything by where it stands, at any height, with no per-object cost and no change to the artist's materials. Where the mask is 0 nothing of the scene shows except a faint, colourless silhouette of anything above the ground. On `regionUnlocked`, render fades that region's texels in over game time, like effects. The pass, the mask and the depth reconstruction are render plumbing; the look is `FOG_LOOK`.
- **Draw calls are budgeted, and the bench decides on instancing.** Terrain and fog together stay at a fixed handful of draw calls per visible region, whatever is standing on it. Enemies and their health bars are instanced (below), because they were most of the draw calls (#331, #354). Towers, bolts, deposits, mines and effects are individual meshes. If the bench's `bigmap` scenario breaks its budget again, instancing more of them is an `architecture` issue of its own; effects and towers are the next largest.

**Instanced enemies.** An enemy is an entity with `Enemy` and `Renderable`. Render plumbing draws every enemy whose asset id has instanced parts (`isInstanced`, see "Assets") as one instance of an `InstancedMesh` per part per enemy type, and every such enemy's health bar as one instance of an `InstancedMesh` per bar part. That's 2 draw calls per enemy type on screen (the colour pass and the shadow pass) and 2 for all the bars, however many enemies there are. The class is `EnemyInstances` in `src/render/enemies.ts`, which `EntitySync` hands enemies to.

- **One set of meshes for the whole map, not one per region** as terrain has. Enemies cross regions all the time, so per-region meshes would move slots between meshes every few seconds to gain culling that isn't worth it at this scale. The meshes have `frustumCulled = false`. The GPU clips off-screen instances, so culling needs no bounding sphere. Picking does (below).
- **Slots are packed.** In each mesh, instances `0 … count − 1` are live. `EnemyInstances` keeps `Map<Entity, slot>` and the slot-to-entity array. A new enemy takes slot `count`. An enemy that's gone, or that gets a look (below), swaps the last slot into its own and `count` drops. Every live slot is rewritten every frame, so slot order means nothing and nothing needs clearing. A mesh starts with room for 64 and doubles when full, by building a new mesh on the same wrapper geometry (below), copying the live slots, swapping in a fade attribute of the new capacity with `setAttribute` (the replaced one's GL buffer stays allocated, since only disposing the wrapper would free it; that's bounded, a few KB per doubling), and calling the old mesh's `dispose()`, which frees its instance matrix, instance colour and morph texture but no geometry. It never shrinks within a world.
- **Wrapper geometries are never disposed.** A wrapper shares the part's `BufferAttribute`s, and `geometry.dispose()` makes Three delete the GL buffer of every attribute on it, shared ones included, which breaks every object still drawn from the part. So `EnemyInstances` lives as long as `WorldView` and keeps its meshes across worlds: a new world resets every `count` and the slot table and disposes nothing. Nothing ever disposes the artist's shared geometry and materials.
- **The morph texture is allocated at capacity.** Three sizes `InstancedMesh.morphTexture` from `count` on the first `setMorphAt`, and silently drops writes to rows past it. So plumbing makes the first `setMorphAt` call when it builds a mesh, while `count` still equals the capacity, and only then sets `count` to the live count. A grown mesh is a new mesh and gets a new texture the same way.
- **Each frame, per instance:** the matrix from the interpolated position and facing, as for objects. The walk pose goes through `InstancedMesh.setMorphAt`, from one scratch model per type that the walker's `setWalkPhase` poses (the `WALKERS` table stays). The spawn fade goes into the `INSTANCE_FADE` attribute, from the same `spawnFade` as today. The bar's matrix puts it at the type's anchor height, read once per type from the model's `healthBarAnchor`, turned to the camera. The fill's matrix and colour come from the artist's `healthBarFill`. The fade attribute sits on a wrapper geometry per mesh that shares the part's buffers, so plumbing never adds attributes to the artist's shared geometry. Plumbing puts `INSTANCE_FADE` on every mesh it builds, bars included, and writes the enemy's fade to the bar's slot too; whether the bar materials read it is the artist's call. The fill mesh gets `renderOrder = 1`, as the bar model's fill has, to break depth ties.
- **The spawn fade is a per-instance attribute that the material reads**, not a material swap. The parts' materials dither by it: they discard a screen-space pattern of fragments, more of them the lower the fade, in the colour pass and in the part's `depthMaterial` for the shadow. A fading enemy stays in its type's one opaque draw call, with no transparency, sorting or depth prepass. `setSpawnFade` (#237) stays for anything drawn as its own object.
- **An enemy with a look is drawn as its own object.** While an enemy is hovered or selected, it gets no slot. `EntitySync` draws it as its own model from `createModel`, exactly as before instancing: its own bar, `setSpawnFade` and `setLook`. `WorldView` passes `EntitySync.update` the entities that will have a look this frame (the overlay's `hovered` and the selection), so there are at most two. It gets them from the same function `OverlayView` uses to pick its hovered and selected entities, exported from `overlay.ts`, so the two can't disagree and draw an enemy twice or not at all. So looks, outlines and `fade.ts` don't change for instancing, and `objectFor` returns an object for exactly those enemies and for every entity that isn't an enemy.
- **Fallback:** an enemy whose asset id has no instanced parts is drawn as its own object, as before instancing. A new enemy type works with only a `createModel` factory, and joins the instances when the artist registers its parts.
- **Per-enemy tints** (a hit flash, a slow, an elite) don't exist yet. When one comes, it's a per-instance attribute next to `INSTANCE_FADE`, added to this section by its issue, never a material per enemy. `instanceColor` stays unset on enemy body parts. On the bar fill, it's the health colour.
- **Picking:** instanced enemies have no object to raycast. `pickAt` takes a second source, `EnemyInstances.raycast(raycaster)`, which returns the nearest hit instance's entity and distance through the slot table. Three's `InstancedMesh.raycast` caches a bounding sphere of all instances on its first call and skips the mesh when the ray misses it, so `EnemyInstances.raycast` sets each mesh's `boundingSphere = null` before it casts. That's O(enemies) per pick, which is fine. Three's `InstancedMesh` raycast tests the unposed geometry, without the walk, which is close enough for a cursor. The nearer of that hit and the object hits wins, and then the tile fallback and the mine rule apply as before.

## Assets

- Asset ids are dotted strings: `tower.basic`, `enemy.grunt`, `projectile.bolt`, `deposit.gold`, `mine.gold`, `prop.tree`, `effect.hit`.
- A building on a deposit is drawn as its own model on top of the deposit's: both entities are on the tile, and the mine sits over the deposit with some ore still visible.
- `src/render/models/index.ts` exports the model registry: `assetId → () => Object3D`. Models are built in code (procedural Three.js geometry) or loaded from glTF files in `assets/`.
- **Props drawn many times have a registry of their own**, since a whole `Object3D` can't be instanced: `instanced(assetId): readonly InstancedPart[]` returns the parts of a prop drawn many times (`prop.tree`, `prop.rock`, `prop.tuft`, `terrain.mountain`), with `InstancedPart = { name, geometry, material, castShadow, receiveShadow }`. `name` says what the part is (`canopy`, `trunk`), so plumbing can tint one part alone. Render plumbing instances or merges each part; the artist owns the parts.
- **Instanced enemies and health bars use the same `instanced(assetId)` registry and `InstancedPart` shape**, under the model's own asset id: `enemy.grunt`, `enemy.brute` and `indicator.healthbar` (parts `backing` and `fill`). The same id keeps its `createModel` factory, which draws an enemy while it has a look and holds its `healthBarAnchor`. Both are built from the same shared geometry, so they can't drift apart. For these parts the artist owns:
  - `isInstanced(assetId): boolean`, true when parts are registered for the id: plumbing's fallback test. It never warns and never returns the placeholder.
  - Geometry may carry morph targets (walkers). Materials must work with per-instance morphs, which Three's built-in materials do.
  - Each enemy part's material reads the per-instance float attribute named by `INSTANCE_FADE` (exported, in [0, 1], 1 = fully in) and dithers below it. The optional `InstancedPart.depthMaterial` does the same for the shadow, and plumbing sets it as the mesh's `customDepthMaterial`. How the dither looks, and when the shadow starts, are the artist's.
  - `healthBarFill(fraction, out: { matrix: Matrix4; color: Color }): void` writes the fill instance's matrix, relative to the bar's origin and keeping the fill's depth offset over the backing, and its colour. So the bar's layout and colours stay the artist's, as `setHealthBarFraction` keeps them for objects.
  - Bar parts are unlit, cast no shadow and face +z like the bar model. Plumbing turns them to the camera. Bar meshes carry `INSTANCE_FADE` like enemy meshes; the bar materials may dither by it or ignore it.
  - The contract (`isInstanced`, `INSTANCE_FADE`, `healthBarFill`, `depthMaterial`) can exist before any parts are registered. Until they are, `isInstanced` is false for every enemy and bar id and every enemy takes the fallback.
- **`TERRAIN_LOOK`** (ground colour per terrain kind, the lane dirt, the grid's colour and opacity) and **`FOG_LOOK`** (fog colour, silhouette lift, gradient width) are artist-owned tables exported from `models/index.ts`. Render plumbing reads them and keeps no colours of its own for terrain or fog.
- An unknown asset id renders a magenta placeholder cube and logs one warning. Gameplay never waits for art: it ships with placeholders, and art replaces them by registering the id.
- Model conventions: 1 unit = 1 tile, origin at the centre of the footprint on the ground, facing `+x`, sized to read clearly from the isometric camera.
- **Camera-facing markers** may bake `CAMERA_ROTATION` into their geometry; render then sets only their position, never their rotation. Their JSDoc says so and where their origin is. This holds only while the camera's orientation is fixed; a rotating camera would move them back to the bar pattern (face `+z`, owner turns them).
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
- **URL parameters:** `?seed=N` fixes the RNG seed. `?debug=1` exposes `window.__game` with at least `world`, `step(n)`, `pause()`, `setSpeed(n)` and `hud()`, so Playwright and humans can drive the game, plus the camera's `lookAt` and `camera` (see "Camera").
- `main.ts` is the only place that picks a random seed (when `?seed` is absent), in the `chooseSeed` it gives `createGameSession`. `src/session.ts` (`startGame`) passes that seed into `createWorld`.

## Persistence (later)

Not part of the MVP. Because components are plain data and all global state is in singletons, saving is `serialize(world)` into `localStorage` or IndexedDB, plus a version number for migrations. Keep it that way: anything that cannot be serialized does not belong in the world.

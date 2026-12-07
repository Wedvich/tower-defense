# Architecture

This document is binding for all code in the repo. The tech lead checks every PR against it. To add a rule or change one's meaning, open an issue labelled `architecture`; the tech lead drafts the change and Martin approves it. Edits that change no rule's meaning don't need Martin (see `docs/WORKFLOW.md`, "Rule docs").

## Area docs

This file is the core, which everyone reads. The rest of the architecture is one doc per area under `docs/architecture/`. The area docs are as binding as this file, and they are rule docs like it (see `docs/WORKFLOW.md`, "Rule docs"). Read the core, your role's default area docs, and any area doc your task names. A section that moved keeps its heading here with a pointer, so a citation of a section by name still leads to it.

| Doc | Covers | Read by default |
|---|---|---|
| [`sim.md`](architecture/sim.md) | The tick (system order), Placing buildings, Tower types and upgrades, Armour, Status effects, Resources | Gameplay |
| [`map.md`](architecture/map.md) | Map and regions (lanes, "Lanes go live by wave", "Region state", the fog in the sim, unlocking), The volcano | Gameplay |
| [`input.md`](architecture/input.md) | Input and selection ("Input routing"), Camera ("Minimap") | UI |
| [`rendering.md`](architecture/rendering.md) | Rendering (terrain chunks, "Fog is flat scene geometry over locked ground", "Instanced enemies", "The hop") | Artist; gameplay when the task touches render plumbing |
| [`assets.md`](architecture/assets.md) | Assets (asset ids, model conventions, the `instanced` registry, looks, effects) | Artist |

QA reads "Testing and debugging" plus the area docs of what the PR or task touches. The tech lead reads the area docs of what the PR touches, and all of them for architecture work.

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
| `src/sim` | Only other `src/sim` files | DOM, Three.js, timers, wall clock, `Math.random`, `Math`'s implementation-approximated functions and `**` (use `detMath`), I/O, render, UI |
| `src/render` | `three`, `src/sim` public API (`src/sim/index.ts`) | UI, sim internals; writing to the world |
| `src/ui` | `src/sim` public API | `three`, render, sim internals; writing to components |
| `src/main.ts`, `src/driver.ts`, `src/debug.ts`, `src/session.ts` | Everything | Game rules. They only wire, drive and debug |

Render may answer **read-only queries** about what it drew, such as `Renderer.pick` (what's under the cursor), `Renderer.project` (sim point to screen pixels), `Renderer.groundAt` (screen pixels to the ground point under them, see "Camera") and `Renderer.siteMarkers` (the tiles build-site markers were drawn at last frame, for the debug hook). They read the world and last frame's objects and write nothing. `main.ts` hands them to UI and the debug hook as plain functions.

Render and UI never import each other, even for types. When they share a shape (a pick result, the overlay render draws), each side declares the interface it needs, and `main.ts` connects them, so TypeScript checks at `main.ts` that the two match. That duplicates a few small interfaces; it's the price of the import ban.

These rules are enforced, not just documented:

- `.oxlintrc.json` (oxlint) restricts imports and bans `Math.random`, `Date`, `performance`, timers and DOM globals in `src/sim`. A JS plugin, `scripts/lint/determinism.mjs`, bans `Math`'s implementation-approximated functions there (`sin`, `atan2`, `hypot`, `pow`, `exp`, `log` and the rest; rule 7) and `**`, since oxlint has no `no-restricted-syntax`. Sim tests (`*.test.ts`) keep both: they compare `detMath` against `Math`.
- `.oxlintrc.json` bans `.forEach` everywhere (`unicorn/no-array-for-each`), so loops never create a closure per call. Use `for..of`, or an indexed `for` when you need the index.
- Lint is type-aware: `.oxlintrc.json` turns on `options.typeAware`, so `pnpm lint` also runs oxlint's type-aware correctness rules (for example `no-floating-promises`) through `oxlint-tsgolint`, with no extra flags, plus a stricter type-aware set chosen on #535 (`switch-exhaustiveness-check`, `prefer-optional-chain`, `no-unnecessary-type-assertion` and others; the list is in `.oxlintrc.json`).
- Types are checked by `tsc -b` (`pnpm typecheck`), not by `oxlint --type-check`. oxlint checks each file under one tsconfig project only, so a `src/sim` file is never checked under `tsconfig.app.json` and an error that only shows there would be missed (found in #341). `pnpm check` and CI run `pnpm typecheck && pnpm lint && pnpm test`, and `pnpm lint` runs without `--type-check` so types aren't checked twice.
- `tsconfig.sim.json` compiles `src/sim` with no DOM and no Node types, so `window` or `setTimeout` are type errors there.

## ECS rules

Each rule has a reason; if a rule gets in your way, raise an `architecture` issue rather than working around it.

1. **Components are plain data.** No methods, no classes with behaviour, no references to other objects (refer to other entities by `Entity` id). Everything in a component must survive `JSON.stringify`/`JSON.parse`. *Why:* saving becomes trivial, and state is inspectable in tests and in the debug hook.
2. **Systems have no state.** A system is a function of the world. Anything it needs to remember between ticks lives in a component or a singleton. *Why:* systems can be reordered, tested in isolation and re-run deterministically.
3. **Global state lives in singleton components.** Time, the RNG, game state (kills, leaks), the volcano's meter (`Volcano`), the map (`GameMap`) and region state (`Regions`), what the player has unlocked (`Unlocks`), the command queue and the event list are singletons, not module-level variables and not system fields. *Why:* one place to look, and it serializes with everything else.
4. **Shared logic goes in utility functions.** If two systems need the same behaviour (for example applying damage), write a function such as `applyDamage(world, target, amount)` in `src/sim/utils/`. Keep their side effects small and obvious. Systems never call other systems.
5. **Structural changes are deferred.** Creating or destroying entities and adding or removing components during a system run go through `world.deferred`, and are applied at the end of the step. *Why:* no iterator invalidation, and every system in a tick sees the same set of entities.
6. **System order is explicit.** One file, `src/sim/systems/order.ts`, lists every system in the order it runs. Adding a system means adding it there, in the right place, with a one-line comment on why it sits there.
7. **The simulation is deterministic, per tick.** Given the same seed and the same commands, each keyed by the tick at which `ApplyCommands` ran, the world at tick N is identical, in every engine (each browser and Node). ECMAScript lets engines round `Math`'s implementation-approximated functions (`sin`, `atan2`, `hypot`, `pow`, …) and `**` differently, so `src/sim` uses `src/sim/utils/detMath.ts` instead, and lint bans them there. A paused step does nothing except clear the event list and apply commands, so how many paused steps run between ticks doesn't matter. Only the commands they apply do, and in the order they were enqueued. Read time only from the `Time` singleton and randomness only from the `Rng` singleton. Iterate in a stable order (entity id ascending). *Why:* QA can write "seed 42, 600 ticks, expect 7 kills" as a plain Vitest test, bugs can be replayed, and a headless run in Node shows what a player sees in any browser.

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

See [docs/architecture/sim.md](architecture/sim.md#the-tick).

## Commands, events and selectors

This is the whole contract between the UI and the simulation.

- **Commands** are player intents: plain objects in a discriminated union, for example `{ type: 'setSpeed', speed: 2 }`, `{ type: 'togglePause' }`, `{ type: 'placeTower', x, y, tower? }`, `{ type: 'placeMine', x, y }`, `{ type: 'callWave' }` and `{ type: 'unlockRegion', region }`. The UI calls `enqueueCommand(world, command)`. `ApplyCommands` processes them at the start of the next step, paused or not. The UI never writes to components.

  **The build contract: a tower type is not a build kind.** `BuildKind` stays `'tower' | 'mine'`. Which tower travels beside the kind as an optional `tower: TowerTypeName`, `'basic'` when absent, and a mine ignores it: `placeTower { x, y, tower? }`, `selectBuild(world, kind, tower?)` and `selectPlacement(world, tile, kind, tower?)` (see "Placing buildings"). The wiring between UI and render carries it the same way. Render's `Overlay.ghost` has an optional `tower` beside `kind` and draws `selectBuild(world, ghost.kind, ghost.tower)`. `main.ts` hands the build menu's choice to `InputController.startPlacement` argument for argument, and gives the HUD `towers`, `selectBuild(world, 'tower', type)` for every `TowerTypeName`, alongside today's per-kind `costs`. Both are passed so they type-check before UI declares them (a spread `(...args)` for the callback, a variable rather than an object literal for the controls). So a new tower type lands in the sim, render and `main.ts` with `src/ui/` unchanged, and UI then adds its button, its ghost and the command's `tower` without touching `main.ts` or render. *Why:* one PR stays in one lane (`docs/WORKFLOW.md`), and UI keys tables by `BuildKind` (`Record<BuildKind, Command['type']>`), so widening `BuildKind` to tower types would break UI in gameplay's PR.

  **A command that acts on an entity names it** (`{ type: 'cancelTower', entity }`, `{ type: 'upgradeTower', entity, to }`, later `{ type: 'sellTower', entity }`). No command means "the selected one": the UI fills in the entity from `selectSelection`. *Why:* replaying the command stream never depends on what happened to be selected.
- **Events** are things that happened: `{ type: 'enemyKilled', entity, tick }`, `{ type: 'enemyLeaked', entity, x, y, assetId, fill, tick }`, `{ type: 'volcanoErupted', eruption, threshold, x, y, tick }`, `{ type: 'laneOpened', lane, x, y, tick }`, `{ type: 'resourceProduced', entity, resource, amount, x, y, tick }`, `{ type: 'waveCalled', wave, gold, tick }`, `{ type: 'regionUnlocked', region, tick }`, `{ type: 'towerUpgraded', entity, tier, level, assetId, x, y, tick }`, `{ type: 'enemyHit', entity, x, y, height, assetId, damage, armourDamage, corroded, tick }`, `{ type: 'armourBroken', entity, x, y, tick }`. An event that render or UI draws at a place carries that place's `x, y`, as `towerLanded`, `towerUpgraded` (the tower's tile centre), `resourceProduced`, `enemyLeaked` (the lane's exit, which is the crater's rim), `volcanoErupted` (the crater's centre, or the leak's exit on a map without a crater) and `laneOpened` (the new lane's spawn point) do. `enemyLeaked` also carries the enemy's `assetId`, which render needs for the hop, and the `fill` it added; `towerUpgraded` carries the tier it reached, that tier's `level` and its `assetId`; `volcanoErupted` carries its count (`eruption`, 1 for the first) and the `threshold` it needed, so a later penalty can scale with them. `enemyHit` is one hit landing (see "Armour"): `damage` is the health it removed and `armourDamage` the armour it removed (0 on an enemy without armour), and `corroded` is true when it started or refreshed corrosion (see "Status effects"). `armourBroken` fires once, when an enemy's armour reaches 0, whether a hit or corrosion's wear emptied it, at the enemy's position. Systems push them into the `Events` singleton; it is cleared at the start of each step. The driver collects the events from every step since the last frame, the debug hook's `step(n)` included, and `main.ts` hands them to render (for effects, floating numbers and the hop) and to the UI parts that draw them (the minimap's pings come from `laneOpened` and `volcanoErupted`, not from leaks; the HUD's eruption flash from `volcanoErupted`, and its "A new lane opens from the top right" line from `laneOpened`).

  **The UI may read the frame's events, never write them.** It gets them from `main.ts` as a read-only list, like render does. State the UI shows all the time (the HUD, a panel) still comes from selectors; events are for things that happen once at a moment, like a ping. *Why:* a ping needs the moment and the place, which no selector keeps after the step.

  Every event carries `tick`. Gameplay events carry the tick their step advanced to. Events emitted by `ApplyCommands` carry `Time.tick` as it was when the command applied: the last completed tick, before that step's `AdvanceTime`. So in a step that ends on tick 1, `speedChanged` has `tick: 0` and a gameplay event has `tick: 1`. A command event in a paused step carries the paused tick. A `pauseChanged` event for a pause carries T, but that step still advances to T + 1, and the game freezes on T + 1. To find the tick the game froze on, read `selectClock`, not the event. Sort or group events by their order in the list, not by `tick`.
- **Selectors** are pure read functions exported from `src/sim/index.ts`, for example `selectHud(world): { volcano, leaks, kills, tick }`. The UI reads through selectors so it does not depend on component layout. A selector about building takes the kind (see "Placing buildings"): `selectBuild(world, kind, tower?)` returns that kind's `assetId`, `cost` and `range`, for a tower those of its type (basic when `tower` is absent), where a range of 0 means the building has no range ring, and `unlocked`, false when the tower type's unlock isn't granted (always true for a mine). A tower's `TowerStatsView` (in `selectSelection`'s `stats`) carries its `type` (`TowerTypeName`), `tier`, `level`, `armourDamage`, `onHit`, `targeting` and `upgrades`: one `UpgradeView` (`to`, `level`, `cost`, `damage`, `armourDamage`, `onHit`, `shotsPerSecond`, `range`, `check`) per tier it can upgrade to next, where `check` is `checkUpgrade`'s answer now, so the UI disables exactly what the sim would refuse (see "Tower types and upgrades"). `armourDamage` is what one hit takes off an uncorroded enemy's armour, by the rule in "Armour" (2.5 for `basic`, 5 for `basic.2`, and the full damage for a tier whose `onHit` corrodes, 2 for `acid`). `onHit` is the tier's `HitStatus` or null, and `targeting` its `TargetRule`. An enemy's `EnemyView` carries `armour` and `maxArmour` (0 without armour) and `corrodedSeconds`, the corrosion left in seconds, null when not corroded. `selectVolcano(world): VolcanoView` is `{ crater: Point | null; fill; threshold; eruptions }`, and `Hud.volcano` is the same view. `WaveView` carries `lanesLive`, `nextLaneWave` (the wave the next lane opens in, null once every lane is open) and `callReward` (the gold a `callWave` would pay now). The map's selectors are `selectMap` (static: size, terrain, lanes, start region, and `crater`, the crater's centre point or null), `selectRegions` (each region's bounds, `unlocked`, `unlockable` and `cost`) and `selectMinimapDots(world, out)`, which writes `x, y, kind` triples into a buffer the caller reuses and returns the count, so the minimap allocates nothing per frame.

## Input and selection

See [docs/architecture/input.md](architecture/input.md#input-and-selection).

## Camera

See [docs/architecture/input.md](architecture/input.md#camera).

## Placing buildings

See [docs/architecture/sim.md](architecture/sim.md#placing-buildings).

## Map and regions

See [docs/architecture/map.md](architecture/map.md#map-and-regions).

## The volcano

See [docs/architecture/map.md](architecture/map.md#the-volcano).

## Resources

See [docs/architecture/sim.md](architecture/sim.md#resources).

## Coordinates and units

- Positions and movement are 2D on the ground plane: `(x, y)`, measured in **tiles** (1 unit = 1 tile), with `(0, 0)` at the map's north-west corner. `+x` is east, `+y` is south. Height, when needed (flying units), is an optional `Elevation` component.
- Angles are radians, `0` = facing `+x`, increasing clockwise when seen from above (towards `+y`). A `Facing` component holds an entity's heading.
- **Where heights and vertical angles are allowed.** In the sim, only in these places: a flying unit's `Elevation`, a tower's barrel pitch (`Pitch`, radians, positive nose up, `0` level) with its default tilt rate `TOWER_PITCH_RATE` and firing tolerance `TOWER_PITCH_TOLERANCE`, a projectile's `launchPitch`, the shot geometry in `src/sim/config.ts` (see "Rendering"), and `TOWER_DROP_HEIGHT`, the height a placed tower drops from, with its `TOWER_DROP_GRAVITY`. The sim owns those because they set `TOWER_LANDING_TICKS`, how long before the tower can fire; render draws the drop from it. Heights are in tiles above the ground, angles in radians, like everything else. Anything else in the sim that needs a height or a vertical angle is an `architecture` issue.
- Render maps sim `(x, y)` to Three.js `(x, 0, y)`, with `Elevation` as Three's `y`. This mapping lives in one function in `src/render` and nowhere else.

## Rendering

See [docs/architecture/rendering.md](architecture/rendering.md#rendering).

## Assets

See [docs/architecture/assets.md](architecture/assets.md#assets).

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

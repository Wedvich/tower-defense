# Architecture: Simulation

Part of the architecture docs: the tick and system order, placing buildings, tower types and upgrades, and resources. It is as binding as the core, [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), which everyone reads first, and like the core it is a rule doc (see `docs/WORKFLOW.md`, "Rule docs"). A section named in quotes, such as "Layers", is in this file or in the core.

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
7. `Spawn`: spawn enemies from the spawner state, each on a live lane (see "Lanes go live by wave" under "Map and regions"), and record the lane in its `PathProgress`. Lanes go live by the wave schedule; when a wave starts with more live lanes than the last, it emits `laneOpened` before that wave's first spawn.
8. `PathMovement`: move each enemy along its own lane
9. `Targeting`: towers choose targets among enemies that aren't in the fog (`inFog`, see "Region state"), turn towards their aim at `Tower.turnRadiansPerSecond`, and tilt their barrel (`Pitch`) towards the launch pitch for the aim at `Pitch.radiansPerSecond`. With no target a tower holds both its heading and its tilt. Lead prediction (`leadPoint` in `src/sim/utils/lead.ts`) predicts a target along that target's own lane, read from its `PathProgress`.
10. `TowerFire`: towers with a target and no cooldown spawn projectiles, but only while facing the aim within `TOWER_AIM_TOLERANCE` and with the barrel within `TOWER_PITCH_TOLERANCE` of the launch pitch. The projectile records both (`launchAngle`, `launchPitch`). A tower without `Pitch` has a fixed barrel and is gated on its heading alone.
11. `ProjectileMovement`: move projectiles, record hits
12. `ApplyDamage`: apply recorded hits to `Health`
13. `Death`: entities at zero health are destroyed; emit `enemyKilled`
14. `Leak`: for each enemy at the end of its lane and not dead: add 1 to `GameState.leaks`, fill the volcano's meter by its `LeakCost.fill` through `fillVolcano` (which may emit `volcanoErupted`, see "The volcano"), emit `enemyLeaked` with the exit's `x, y` (the crater's rim), its `assetId` and its `fill`, and destroy it.

Deferred changes are applied after the last system that ran, paused or not. `paused` is read once at the start of the step, so a `togglePause` applied by `ApplyCommands` takes effect from the next step.

*Why two lists instead of a `paused` check in each system:* the order stays in one file (rule 6), and a new gameplay system can't forget the check.

## Placing buildings

The player builds two kinds of building, `BuildKind = 'tower' | 'mine'`. The table `BUILDS` in `src/sim/utils/placement.ts` gives each kind's model, cost and range; a new kind is a new row there. `BUILDS.tower` comes from `TOWER_TIERS.basic` (see "Tower types and upgrades"), so building a tower and its tier-1 row can't drift apart.

- **One placement rule, by kind:** `checkPlacement(world, tile, kind)` in `src/sim/utils/placement.ts` decides whether a building of `kind` can go on a tile. `ApplyCommands` uses it to reject a bad `placeTower` or `placeMine`, and the UI reads it through `selectPlacement(world, tile, kind)`. Render never calls it: it draws the `valid` flag the UI passes. Don't write a second copy. When it says no, it gives a reason:
  - for both kinds, checked first: `offMap`, `locked` (the tile is in a locked region), `terrain` (forest, mountain, or any terrain whose `buildable` is false) and `crater` (the crater's footprint or ring, `isCraterTile`, see "The volcano"); and, checked last, `gold` when the player can't afford it;
  - a tower needs a free buildable tile: `path` (a lane tile), `deposit` (a tower can't stand on a deposit) or `occupied` (another tower);
  - a mine needs a free deposit of its resource: `noDeposit`, or `occupied` (a mine is already there).
- **Tiles claimed earlier in the step count as occupied, for both kinds.** Gold is spent when the command applies but the building spawns deferred, so `ApplyCommands` passes the tiles it has already built on in this step to `checkPlacement`. Two placements on one tile in one step build once.
- **`placeTower` and `placeMine` carry integer tile coordinates.** The sim puts the building at the tile centre.
- **A placed tower lands, and landing is gameplay.** `placeTower` applies in any step, paused or not, and spawns the tower with a `Landing { elapsedTicks, durationTicks }` component and no `Selectable`. The `Landing` system is in `GAMEPLAY_SYSTEMS`, so it never advances while paused. When it finishes, it removes `Landing`, adds `Selectable` and emits `towerLanded`.
- **Pending** means `Landing` with `elapsedTicks === 0`: placed, but its landing hasn't started. A tower placed while paused stays pending until unpause. `cancelTower { entity }` removes a pending tower and gives the build back; once the landing has started, it's ignored.
- **A tower doesn't target or fire until it has landed.** Systems check that through one utility (`isBuilt`), not their own `Landing` test.
- Render draws the pending tower and the drop from the sim's `Landing`, not from UI state. The drop height (`TOWER_DROP_HEIGHT`) and its gravity (`TOWER_DROP_GRAVITY`) are sim config, because they set how long a landing takes (`TOWER_LANDING_TICKS`), and so when the tower can fire. The easing of the drop is a look, so it's render's.
- **A mine builds at once.** `placeMine` applies in any step, paused or not, and spawns the mine at the end of that step: no `Landing`, no pending state, nothing to cancel. Its first payout is one interval after `Time.tick` when the command applies, so a mine built while paused pays a full interval of gameplay ticks after unpause, like one built at ×1.

## Tower types and upgrades

A tower has a type and a tier. Both are tables in `src/sim/config.ts`, the one source of a tower's numbers.

- **`TOWER_TYPES`** holds each tower type with its class (`TowerClass`) and its `base`, the tier you build: `basic` is `ballistic`, built as tier `basic`. A new type is a new row naming its class; a new class is a new member of `TowerClass`. The class is there so the later tech tree can act on a whole class without touching tower code; nothing reads it yet.
- **`TOWER_TIERS`** holds each tier (`TowerTierId`) with its type, `level`, `cost`, `damage`, `fireIntervalTicks`, `range`, `assetId`, `from` and `requires`. `from` is the tier it upgrades from, null for the tier you build. `requires` is the `UnlockId` it needs, null when it's always available. `cost` is the gold to build a level-1 tier, or to upgrade to any other. Today there are two rows: `basic` (`tower.basic`, built) and `basic.2` (`tower.basic.2`, `from: 'basic'`, `requires: 'upgrade.tier2'`).
- **A tier's upgrades are every row whose `from` is that tier.** Nothing assumes a tier has one successor, so a choice between upgrades needs only rows: no function, command, event or selector changes shape.
- **`Tower.tier`** records a tower's tier, as a `TowerTierId` string. Every built tower starts at its type's `base` tier.
- **A tower's stats come only from `tierStats(tier)`** in `src/sim/utils/tower.ts`. `addTowerComponents` and `upgradeTower` copy its result onto `Tower`, and each `UpgradeView`'s numbers come from it, so the panel previews what the tower will get. Systems read `Tower`, never `TOWER_TIERS`. Anything that changes a tier's numbers later (class buffs) goes inside `tierStats`.
- **One upgrade rule:** `checkUpgrade(world, entity, to)` in `src/sim/utils/tower.ts` decides whether a tower can upgrade to `to` now. `ApplyCommands` uses it to reject a bad `upgradeTower`, and the selector uses it for each `UpgradeView.check`. Don't write a second copy. When it says no, it gives a reason: `notTower`, `notBuilt` (pending or landing, through `isBuilt`), `notNext` (`to.from` isn't the tower's tier), `locked` (`to.requires` isn't granted) or `gold`.
- **An upgrade applies at once, paused or not**, like `placeTower`. `upgradeTower(world, entity, to)` spends the gold, writes `tierStats(to)` and `to` onto `Tower`, sets `Renderable.assetId` to the tier's, keeps `nextFireTick`, and emits `towerUpgraded`. It writes component values and changes no structure, so nothing is deferred. A second `upgradeTower` for the same tower in the same step sees the new tier and fails `notNext`, so it can't spend twice. A rejected upgrade is dropped silently.
- **`hasUnlock(world, id)`** in `src/sim/utils/unlocks.ts`, reading the `Unlocks { granted }` singleton, **is the only gate** on a tier. A new world starts with `STARTING_UNLOCKS`, every `UnlockId` for now. What grants an unlock is not the upgrade code's concern.
- The starter tower upgrades like any built tower and keeps its `Starter` tag. Restart makes a new world, so upgrades reset with it.

## Resources

- **Deposits are map data.** Each `RegionDef` lists its deposits' resource and region-local tile. `setupGame` creates one entity per deposit for every region, locked ones included, in region-index order, so entity ids are stable. Each is at its tile centre, with `Position`, `Deposit { resource }`, `Renderable` and `Selectable`. Every deposit is created through `addDepositComponents(add, resource, tile)` in `src/sim/utils/mine.ts`, so the map data adds nothing to a deposit outside that helper. Adding a deposit is adding a row to its region.
- **Resource types are a table.** `RESOURCE_TYPES` in `src/sim/config.ts` holds each resource with its deposit's asset id, and `ResourceType` is its keys. A new resource is a new row. Today there is only `gold`.
- **An extractor is a building that produces from a deposit.** It has `Extractor { resource, amount, intervalTicks, nextPayoutTick }` and stands on its deposit's tile; the deposit entity stays. A gold mine is the only extractor today. `Extraction` pays it out every `intervalTicks` gameplay ticks, so it holds while paused and speeds up with the game.
- **Deposits never run out** (for now). A deposit has no amount left to track.
- **Produced resources go into the stockpile through one function, `stock`**, in `src/sim/systems/extraction.ts`. Gold in `Build.gold` is the only stockpile today; a new stockpiled resource adds a case there, not a second path for gold.

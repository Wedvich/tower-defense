# Architecture: Map

Part of the architecture docs: the map, its lanes and regions, the fog in the sim, and the volcano. It is as binding as the core, [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), which everyone reads first, and like the core it is a rule doc (see `docs/WORKFLOW.md`, "Rule docs"). A section named in quotes, such as "Layers", is in this file or in the core.

**The big map (#249) was written into the architecture docs ahead of its code.** "Camera", "Map and regions", and the big-map parts of the other sections are the contract for the tasks under #249. The map data has landed (#285): `GameMap`, `selectMap` and `FIRST_MAP` replaced the `Path` singleton, `selectPath` and the fixed-field constants. The camera (#333), lanes (#336), terrain chunks (#335), instanced enemies (#371), the minimap (#418), and regions, the fog in the sim and unlocking (#455, #458) have landed too.

**The volcano (#438) was written into the architecture docs ahead of its code too, from its design note (#439).** Enemies walk to a volcano in the start region and jump in; each fills its meter, and a full meter erupts. The meter replaces lives. Lanes are map-level and go live on a wave schedule, and step 8 of #249 (regions, fog and unlocking) follows #439 §5, not #262 §5: unlocking opens no lane, and enemies in locked regions are hidden in the fog. "The volcano", the lane and fog parts of "Map and regions" and "Rendering", and the volcano's events, selectors and asset ids are the contract for the tasks under #438. The crater, map-level lanes, the lane schedule, the hop and `effect.splash` have landed, and so have the fog, `fogCover` (#456) and hiding enemies in the fog with `FOG_HIDE` (#457). So have the hidden enemies’ dots (#459, as dots since #573, under "Fog is flat scene geometry over locked ground" in "Rendering"). Each task moves its part of the code to the architecture docs; it doesn't keep the old shape alongside.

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

- **A `MapDef`** is a grid of `RegionDef`s (`regions[ry][rx]`), the start region's coordinates, the map's lanes and, optionally, its crater:

  ```ts
  type MapDef = {
    readonly regions: readonly (readonly RegionDef[])[];
    readonly start: Point;
    /** World tiles, in walking order (first is the spawn, last the exit). Listed in the order they open. */
    readonly lanes: readonly LaneDef[];
    /** The crater's centre tile, in world tiles. Optional, so test maps need none. */
    readonly crater?: Point;
  };
  ```

  A region is `REGION_SIZE` × `REGION_SIZE` tiles (20): a `REGION_CORE` lane core (16) with a ring around it. Its terrain is ASCII rows of `TERRAIN` chars, and its deposits are region-local (offset by the region's origin). A region has no lanes of its own: **lanes are map-level, in world tiles**, because a lane starts in one region and ends in another. Path tiles aren't in the ASCII: they come from the lane waypoints, so nothing is stated twice.
- **Nothing may assume a hand-written map or a fixed size.** The number of regions comes from the `MapDef`, and everything downstream reads the built `GameMap`, so a procedural generator can emit a `MapDef` later and go through the same `buildMap`. `buildMap` takes no world, no `Rng` and no config beyond its argument.
- **The map's coordinates start at its north-west corner.** World tile `(0, 0)` is the north-west tile of region `(0, 0)`; region `(rx, ry)` covers `[rx·REGION_SIZE, (rx+1)·REGION_SIZE)` on x and likewise on y. Tests place things relative to the start region, `selectMap(world).regions[start]`, not at hard-coded tiles.
- **`GameMap` is the static map singleton.** It replaces `Path`. It holds `width`, `height`, `terrain` (a flat row-major array of indexes into `TERRAIN_KINDS`), `regions` (`{ x, y, size }` in row-major order, so a region's index is stable, with `x, y` the region's north-west tile), `start` (the start region's index into `regions`), `lanes` (`{ geometry }`, in `MapDef` order), `crater` (`Point | null`: the footprint's centre point, so `(30.5, 30.5)` for a crater on tile `(30, 30)`), and `laneTile`, a flat lane mask precomputed from every lane. Plain arrays and numbers only. Helpers in `src/sim/map/` read it: `terrainAt`, `regionOf`, `isLaneTile` and `isCraterTile`. `regionOf` is arithmetic, not a search: it relies on `buildMap` laying `regions` out in row-major order on a `REGION_SIZE` grid. `checkPlacement` uses `isLaneTile` and `isCraterTile`; it doesn't rebuild path or crater tiles.
- **A lane belongs to the map, not to a region.** It has no `region` field (`MapLane.region` and `LaneView.region` are gone): unlocking a region opens no lane. No system, utility or type may assume a lane stays inside one region.
- **Every lane sample goes through one utility**, `laneSample(world, lane, distance)`. Its readers are `Spawn` (the spawn point), `PathMovement`, `Leak` (the exit) and `Targeting`'s lead prediction (`src/sim/utils/lead.ts`), each on the enemy's own lane from its `PathProgress`, never on `lanes[0]`. When walls and pathfinding come, swapping authored lanes for flow fields stays inside `laneSample` and those readers. Each terrain kind's `walkable` flag is the input that pathfinding will need.
- **`build.test.ts` checks** every `MapDef`: every region has the right size and only known chars; every lane tile is walkable; deposits are on grass, off the lanes and not stacked; and there's at most one crater, whose 5×5 (footprint and ring) is all grass apart from lane tiles on the ring, with no deposit on it. For `FIRST_MAP` it also checks that the crater is in the start region; that every region but the start has a gold deposit, with no lane tile on it or next to it (#571); that every lane spawns outside the start region; that each lane crosses into the start region through a different side; that no two lanes share a tile outside the crater's ring; that each lane's exit is a ring tile next to the footprint; and that every lane's tiles lie only in its spawn region and the start region, and once in the start region it never leaves it.

**Lanes go live by wave, behind one rule.** `isLive(world, lane)` in `src/sim/utils/lane.ts` is the only live-lane rule: a lane is live when its index is below `liveLaneCount(map.lanes.length, Spawner.wave)`, which is `min(lanes, 1 + floor((max(1, wave) − 1) / LANE_OPEN_EVERY_WAVES))`. Wave 0, before the first spawn, counts as wave 1. With `LANE_OPEN_EVERY_WAVES = 5` (`config.ts`), lane 0 is live from the start and lanes 1, 2 and 3 open at waves 6, 11 and 16. Lanes open in `MapDef.lanes` order, wherever they spawn; whether a region is unlocked plays no part.

- `Spawn` checks the count when it starts a wave, the only time it changes, and emits `laneOpened` if it went up (see "The tick").
- `spawnLane` spreads enemies over the live lanes in lane-index order, round-robin on `Spawner.spawned`, without `Rng`, so opening a lane doesn't shift any other roll. A wave's size doesn't depend on the number of live lanes: opening a lane splits the same wave over more lanes.
- A lane that isn't open yet is still map data: terrain bakes its tiles as dirt and they're unbuildable from the start, so the player sees where attacks will come from.

**Region state is the `Regions` singleton**, `{ unlocked: boolean[] }`, indexed like `GameMap.regions`. The start region begins unlocked. Unlocking a region turns on **build space**: `checkPlacement` rejects a tile in a locked region with `'locked'`, for every build kind, deposits included. It opens no lane (see above).

**Enemies in a locked region are in the fog.** `inFog(world, point): boolean` in `src/sim/utils/regions.ts`, exported from `src/sim/index.ts` for `pickAt`, is true when `regionOf(point)` is locked: a boolean per region, with no gradient in the sim. It's the one fog rule the sim has, and its readers are:

- **`Targeting`**, which skips enemies in the fog, so towers can't shoot what the player can't see. On `FIRST_MAP`, where every lane walks out of the fog and never back into it (its lanes stay in their spawn region and the start region and never leave the start region once in it; `build.test.ts` checks this, see #448), that means no hit, death or bounty plays inside the fog. Render still plays no effect for an event on locked ground (see "Rendering").
- **`isSelectable(world, entity)`** in `src/sim/utils/selection.ts`, exported from `src/sim/index.ts`: the one rule `select` and render's `pickAt` share, so hover agrees with `select`. `ApplyCommands` ignores `select` for an entity in the fog, and `pickAt` skips one (see "Input and selection"). `pickAt`'s tile fallback reads `inFog` on the tile itself.
- **`checkPlacement`**, whose `'locked'` reason is a tile in the fog (see "Placing buildings").

Render hides enemies in the fog by its own measure, `fogCover` (see "Rendering"), which never reaches the sim. On locked ground the cover is 1, so the two measures agree there. They differ only in the fade, `FOG_LOOK.gradientWidth` tiles on the unlocked side of a border: there an enemy is out of the fog for the sim, so it can be hovered, selected and targeted, and render draws it under the fog's edge, except in the sliver next to the border where the cover is at least `FOG_HIDE`. Hover, `select` and `Targeting` all use the sim's measure, `inFog`, never `fogCover`: hover through `pickAt` and `isSelectable`. `fogCover` decides only what's drawn.

**`{ type: 'unlockRegion', region }`** is the only way to unlock. `ApplyCommands` applies it when the region is locked, shares an edge with an unlocked region, and the player can afford `unlockCost(world, region)`. It pays, sets the flag and emits `regionUnlocked`. **`unlockCost(world, region): Cost` in `src/sim/utils/regions.ts` is the one place the cost rule lives.** For now it's gold rising with the number of regions already unlocked, as constants there. When the unlock mechanic changes (the tech tree), only that utility and its rule change; the command, the event and `selectRegions` stay.

## The volcano

Enemies walk to the volcano and jump in. Each one fills its meter; a full meter erupts, and the next eruption needs more. The meter replaces lives. In code an enemy that reaches the crater has still **leaked** through the defence, so `leaks`, `enemyLeaked` and `Leak` keep their names; player-facing text says "sacrificed".

- **The crater is map data.** `MapDef.crater` is its centre tile. The **footprint** is the `CRATER_SIZE` × `CRATER_SIZE` (3) square around it, and the **ring** is the `CRATER_RING` (1) tile band around the footprint, 5×5 in all. `FIRST_MAP` puts it on world tile `(30, 30)`, the start region's tile `(10, 10)`; a 20-tile region has no centre tile, so the footprint sits half a tile south-east of the region's exact centre. `FIRST_MAP`'s lanes end on the ring, next to the footprint's middle on their side.
- **`isCraterTile(map, tile)`** in `src/sim/map/query.ts` covers the footprint and the ring, and nothing can be built there (the `'crater'` placement reason, see "Placing buildings"). `MapView.buildable` is false on those tiles, so the grid shader leaves them out. It's a rule about the map, not a terrain kind, so terrain looks and the minimap's colours need no entry for it. When pathfinding comes, the footprint is the goal and the ring is walkable.
- **The meter is the `Volcano` singleton**, `{ fill: number; eruptions: number }`, starting at `{ 0, 0 }`. It isn't on `GameState` because it has its own rules, and later penalties read it. The threshold isn't stored: it follows from `eruptions`.
- **Each enemy's fill comes from its type row:** `EnemyType.meterFill` (grunt 1, brute 2), copied into `LeakCost { fill }` by `addEnemyComponents`.
- **The rule lives in `src/sim/utils/volcano.ts`**, and nowhere else:
  - `eruptionThreshold(eruptions)` is `ERUPTION_FIRST_THRESHOLD` (20) multiplied by `ERUPTION_THRESHOLD_GROWTH` (1.25) once per past eruption, in a loop, rounded once at the end: 20, 25, 31, 39, 49, … It never uses `**` or `Math.pow`, because IEEE multiplication is correctly rounded in every engine and `pow` isn't guaranteed to be.
  - `fillVolcano(world, amount, at)` adds `amount` to the meter. Each time the meter reaches the threshold, it subtracts the threshold (the excess carries over: at fill 19, a brute leaves 1), counts the eruption and emits `volcanoErupted` at the crater's centre, or at `at` on a map without a crater. It loops, so it handles more than one eruption per call.
  - Within one step, a leak's `volcanoErupted` comes before its `enemyLeaked`: `Leak` fills the meter first, then emits the leak.
  - `craterCentre(world)` is the one place where `fillVolcano` and `selectVolcano` get the crater's centre: `GameMap.crater`, null on a map without a crater.
  - The meter never drains, and there's no way to lose yet.
- **`fillVolcano` is the seam for eruption penalties.** They go into an `erupt(world)` it calls, or into a system after `Leak` that checks for an eruption this tick. Either way nothing outside `utils/volcano.ts` changes, and `volcanoErupted` already carries the centre, the count and the tick a penalty needs.
- **The jump is render's, with no sim state.** `Leak` destroys the enemy on the rim on the tick it arrives, so `Targeting` never sees a jumping enemy. Render plays the hop from `enemyLeaked` (see "The hop" under "Rendering").

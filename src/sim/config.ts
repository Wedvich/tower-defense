/**
 * Tunable numbers for the simulation, in one place.
 * Units: tiles for distance, ticks for time (see docs/ARCHITECTURE.md, "The tick").
 */
import type { HitStatus } from './components.ts';

/** Simulation ticks per second. */
export const TICK_RATE = 60;
/** Seconds per tick. Systems use this, never real elapsed time. */
export const DT = 1 / TICK_RATE;

/** Game speeds the player can pick; `setSpeed` ignores anything else. */
export const GAME_SPEEDS = [1, 2, 4] as const;
export type GameSpeed = (typeof GAME_SPEEDS)[number];

/**
 * Side of a square map region, in tiles, with a `REGION_CORE` × `REGION_CORE` core centred in it. The map's size comes
 * from its `MapDef`, never from a constant.
 */
export const REGION_SIZE = 20;
/** Side of a region's core, in tiles: lanes spawn in it, and the default camera fits the start region's. */
export const REGION_CORE = 16;

/** A point on the ground, in tiles. */
export type Point = { readonly x: number; readonly y: number };

/**
 * Radius of the arc enemies walk at each path corner, in tiles: larger turns more gently. Keep it
 * at most 0.5 so the curve stays inside the corner tile. Shrinks automatically where a segment is
 * too short to fit it. At 0.25 and ENEMY_SPEED a 90° corner takes about 16 ticks.
 */
export const PATH_CORNER_RADIUS = 0.25;

/** Ticks between enemy spawns (1.5 s). */
export const SPAWN_INTERVAL_TICKS = Math.round(1.5 * TICK_RATE);

/*
 * Waves (#274): wave k has `WAVE_FIRST_SIZE + (k − 1) × WAVE_SIZE_STEP` enemies, `SPAWN_INTERVAL_TICKS` apart, then a
 * break of `WAVE_BREAK_TICKS` from the tick the field is clear (its last enemy killed or leaked) to the next wave's first. Endless: there is no last wave.
 */

/** Enemies in wave 1. */
export const WAVE_FIRST_SIZE = 6;
/** Enemies each wave adds over the one before it. */
export const WAVE_SIZE_STEP = 1;
/** Game ticks from the field clearing after a wave's last spawn to the next wave's first (10 s); `callWave` cuts it short. */
export const WAVE_BREAK_TICKS = 10 * TICK_RATE;
/**
 * Ticks of break a `callWave` must skip to earn 1 gold (#570): 1 gold a second skipped, so a call before the field is
 * clear, which skips the whole break, pays `WAVE_BREAK_TICKS / CALL_WAVE_TICKS_PER_GOLD` (10).
 */
export const CALL_WAVE_TICKS_PER_GOLD = TICK_RATE;
/**
 * Health each wave adds, as a fraction of a type's base health: wave k's enemies spawn with
 * `round(base × (1 + WAVE_HEALTH_STEP × (k − 1)))`. At 0.1 and 5 damage a bolt, a grunt takes 2 hits in wave 1, 3 in
 * waves 2–6 (11–15 health) and 4 from wave 7.
 */
export const WAVE_HEALTH_STEP = 0.1;
/**
 * Waves between one lane going live and the next (#439 §4): lane 0 is live from the start, and lanes 1, 2, 3 open at
 * waves 6, 11 and 16. A wave's size doesn't grow with it: its enemies split over the live lanes.
 */
export const LANE_OPEN_EVERY_WAVES = 5;

/** Every enemy type's key. `ENEMY_TYPES` must have exactly these keys, each row naming its own. */
export type EnemyTypeName = 'grunt' | 'brute';

/**
 * One enemy type's stats: the health and armour it spawns with, its walking speed in tiles per second, what its leak adds to the volcano's meter,
 * the gold its kill pays, the model it is drawn as, and its body's radius in tiles seen from above, where bolts hit it. `Spawn` copies them onto the entity, so systems read components, never this table.
 */
export type EnemyType = {
  /** Its key in `ENEMY_TYPES`; `addEnemyComponents` records it on the entity, since a row can be a modified copy. */
  readonly name: EnemyTypeName;
  readonly health: number;
  /** Armour it spawns with, used before health (see `docs/architecture/sim.md`, "Armour"); 0 for none. */
  readonly armour: number;
  readonly tilesPerSecond: number;
  readonly meterFill: number;
  readonly bounty: number;
  readonly assetId: string;
  /**
   * Radius in tiles of the circle, seen from above and around its Position, that a bolt hits on first touching (#267).
   * Measured from the part of its model a bolt arrives at: around HIT_HEIGHT and the brute's belly.
   */
  readonly hitRadius: number;
};

const GRUNT = {
  name: 'grunt',
  health: 10,
  armour: 0,
  tilesPerSecond: 1.5,
  meterFill: 1,
  bounty: 1,
  assetId: 'enemy.grunt',
  // Its head, a 0.3 × 0.3 box at HIT_HEIGHT: 0.15 to its sides, 0.21 to its corners; 0.17 matches its area.
  hitRadius: 0.17,
} as const satisfies EnemyType;

/** Every enemy type by name. A new type is a new row; a new per-type stat is a new field on `EnemyType`. */
export const ENEMY_TYPES = {
  grunt: GRUNT,
  /**
   * Big, round and purple (#180) at the grunt's pace; a leak adds 2 to the meter, a kill pays 4 gold. Its 10 armour and
   * 20 health (#645) take as many basic bolts as the 40 health it had before: a 5 bolt takes 2.5 off armour.
   */
  brute: {
    name: 'brute',
    health: 20,
    armour: 10,
    tilesPerSecond: GRUNT.tilesPerSecond,
    meterFill: 2,
    bounty: 4,
    assetId: 'enemy.brute',
    // Its belly, a 0.36 sphere scaled 1.08 × 1.06 across: 0.39 by 0.38 at its widest, 0.37 at HIT_HEIGHT.
    hitRadius: 0.38,
  },
} as const satisfies { readonly [K in EnemyTypeName]: EnemyType & { readonly name: K } };

/**
 * Brutes come by controlled chance, from a shuffle bag (#258): each run of `BRUTE_BAG_SIZE` spawns (the 1st–8th,
 * 9th–16th, …) holds exactly `BRUTES_PER_BAG` brutes at seeded positions; the rest are grunts. At 1 in 8 that's never
 * more than 2 brutes in a row and never more than 14 spawns without one (Martin: not 8 in a row, not none in 20).
 */
export const BRUTE_BAG_SIZE = 8;
/** Brutes in each bag of `BRUTE_BAG_SIZE` spawns; at most the bag size. */
export const BRUTES_PER_BAG = 1;

/**
 * Armour's block (#640): while an enemy has armour left, an ordinary hit loses `min(ARMOUR_BLOCK, damage ×
 * ARMOUR_BLOCK_MAX_SHARE)` and the rest comes off the armour. So a basic bolt (5) takes 2.5 and a tier-2 bolt (10) 5:
 * armour counts double against both, and less against heavier hits.
 */
export const ARMOUR_BLOCK = 5;
/** The most of a hit armour blocks, as a share of it (see `ARMOUR_BLOCK`). */
export const ARMOUR_BLOCK_MAX_SHARE = 0.5;

/** Health a new grunt starts with. */
export const ENEMY_HEALTH = ENEMY_TYPES.grunt.health;
/** Grunt walking speed in tiles per second. */
export const ENEMY_SPEED = ENEMY_TYPES.grunt.tilesPerSecond;

/** The volcano's meter fill that sets off the first eruption (#438). */
export const ERUPTION_FIRST_THRESHOLD = 20;
/** Each eruption multiplies the next one's threshold by this, before rounding: 20, 25, 31, 39, 49, … */
export const ERUPTION_THRESHOLD_GROWTH = 1.25;

/** Side of the crater's footprint, in tiles, centred on `MapDef.crater`'s tile: the volcano stands on it. Odd. */
export const CRATER_SIZE = 3;
/** Width of the band of tiles round the footprint where lanes end and nothing can be built. */
export const CRATER_RING = 1;

/**
 * The tile the one pre-placed tower stands on (at its centre), from the start region's north-west tile: inside the
 * first (west) lane's kink before the crater, within reach of its run in from the west and of both turns. Seed 1 with
 * this tower alone leaked first at tick 2920 (1600 since the fog, #455, which hides the lane's run in from the west);
 * the best tile beside the straighter approach (#448's first draft) leaked wave 1's brute at 1644.
 */
export const START_TOWER_TILE: Point = { x: 3, y: 12 };
/**
 * Tower reach in tiles, centre to centre; an enemy exactly this far away is in range. Measured on the old map's single
 * U lane (before the big map, #285), not `FIRST_MAP`: both long legs were 4 tiles from the tower, so range had to
 * clear 4 by a margin: at 4.5 each leg's in-range chord is ~4.1 tiles. Seed 1 over 10 minutes leaked 18.50%, first
 * leak at tick 7973 (#65; before the 7-row U, range 4 leaked 18.75%, first at tick 6493). Leaks plateaued at 18–18.5%
 * from 4.5 to 5, but climbed steeply below 4.25 (4.2 ~22%, 4.1 ~31%, 4 ~97%).
 */
export const TOWER_RANGE = 4.5;
/** Health one projectile takes off its target. */
export const TOWER_DAMAGE = 5;
/**
 * Ticks between shots. Balance hinges on this: two shots kill an enemy, so kill rate is roughly
 * fire rate / 2 against one spawn per 1.5 s. With seed 1 over 10 minutes, 48 ticks leaks ~8%, 51 ~19%,
 * 54 ~29%; at 45 or less nothing leaks.
 */
export const TOWER_FIRE_INTERVAL_TICKS = Math.round(0.85 * TICK_RATE);
/** Projectile speed in tiles per second; above ENEMY_SPEED, or a shot lands only once its target stops at the path end. */
export const PROJECTILE_SPEED = 8;
/**
 * How fast a tower turns, in radians per second (240°/s: a 45° retarget in 11 ticks, so it reads as a swing, #166).
 * Towers fire only once they face their aim and their barrel is at its launch pitch, so a retarget can delay a shot.
 * Seed 1 over 10 minutes, one tower: 86 of 400 grunts leak (21.5%), first leak at tick 5363; at 720°/s it was 74
 * (18.5%), first at 8063. The pitch gate alone changes neither count. With a second tower at (9, 6) nothing leaks.
 * With brutes from a shuffle bag, one in each 8 spawns (#258), one tower leaks 125 of 400 (31%: 49 of 50 brutes, 76 of
 * 350 grunts), first leak at tick 1493, the first brute; a second tower at (9, 6) still leaks nothing. (With every 8th
 * spawn a brute, #182, it was 136: 48 brutes, 88 grunts, first at tick 1943.) Those counts are from the steady stream;
 * with waves and their health ramp (#274), see balance.test.ts.
 */
export const TOWER_TURN_RATE = (240 * Math.PI) / 180;
/** How far off its target's heading a tower may still fire, in radians (1°). */
export const TOWER_AIM_TOLERANCE = Math.PI / 180;
/**
 * How fast a tower's barrel tilts towards its launch pitch, in radians per second (120°/s, 2° a tick). Launch pitch
 * runs from about -7° at 1 tile to 20° at 4.5, so a level barrel rises in about 10 ticks, while the head swings 45°.
 */
export const TOWER_PITCH_RATE = (120 * Math.PI) / 180;
/** How far off its launch pitch a tower's barrel may be and still fire, in radians (1°). */
export const TOWER_PITCH_TOLERANCE = Math.PI / 180;

/*
 * Shot geometry: gameplay, because it decides when a tower may fire (#166). A tower may fire only with its barrel at the
 * pitch that launches the standard arc from its muzzle tip onto the aim, so the sim needs the barrel's shape. The
 * `tower.basic` model and the hit effect import these from the sim's public API and keep no copies (docs/ARCHITECTURE.md, "Rendering").
 */

/** Height of the barrel's axis (its pivot) above the ground, in tiles. Bolts leave the muzzle around this height. */
export const MUZZLE_HEIGHT = 0.95;
/** Tiles from the tower's vertical axis forward to the barrel's pivot, where the barrel leaves the housing. */
export const BARREL_PIVOT_OFFSET = 0.17;
/** Tiles from the barrel's pivot along its axis to the muzzle tip. */
export const BARREL_LENGTH = 0.325;
/** Barrel pitch range, in radians, positive nose up: the range the `tower.basic` barrel clears its housing in. */
export const BARREL_PITCH_MIN = (-10 * Math.PI) / 180;
export const BARREL_PITCH_MAX = (30 * Math.PI) / 180;
/** Height above the ground where a bolt ends its arc, in tiles: a grunt's head centre. */
export const HIT_HEIGHT = 0.6;
/** How far a bolt's arc bulges above the straight muzzle-to-head line, as a fraction of its horizontal flight distance. */
export const BOLT_ARC_APEX_RATIO = 0.12;

/** Gold at the start of a game: one tower's worth (#204). The starting tower is free. */
export const STARTING_GOLD = 50;
/** Gold a placed tower costs; cancelling it before its landing starts refunds all of it. */
export const TOWER_COST = 50;
/** Height in tiles a placed tower drops from; a pending tower hovers here. The drop's duration follows from it. */
export const TOWER_DROP_HEIGHT = 0.75;
/**
 * Acceleration of a dropping tower, in tiles/s². Kept from the original 1.5-tile, 0.35 s drop (#145), so any
 * height falls the same way instead of a fixed duration making low drops floaty.
 */
export const TOWER_DROP_GRAVITY = (2 * 1.5) / (0.35 * 0.35);

/** Whole ticks a fall from rest takes to cover `height` tiles at `TOWER_DROP_GRAVITY`: √(2h/g). */
export function fallTicks(height: number): number {
  return Math.round(Math.sqrt((2 * height) / TOWER_DROP_GRAVITY) * TICK_RATE);
}

/** Gameplay ticks a placed tower takes to land (15, 0.25 s); it can't target or fire until then. */
export const TOWER_LANDING_TICKS = fallTicks(TOWER_DROP_HEIGHT);

/** A class the tech tree buffs as a whole (#226). A new tower type names its class; a new class is a new member. */
export type TowerClass = 'ballistic' | 'alchemy';
/** Every tower type's key. `TOWER_TYPES` must have exactly these keys, each row naming its own. */
export type TowerTypeName = 'basic' | 'acid';
/** Every tower tier's key. `TOWER_TIERS` must have exactly these keys, each row naming its own. */
export type TowerTierId = 'basic' | 'basic.2' | 'acid' | 'acid.2';
/** Something the player has been granted that a tier can require. What grants it is the tech tree's business. */
export type UnlockId = 'upgrade.tier2' | 'tower.acid';
/**
 * What a new world has unlocked: every `UnlockId` for now, so every tier can be bought (#607). The tech tree will start
 * with fewer and grant the rest; nothing in the upgrade code changes when it does.
 */
export const STARTING_UNLOCKS = ['upgrade.tier2', 'tower.acid'] as const satisfies readonly UnlockId[];

/**
 * How a tower picks its target (`Targeting`): `furthest` along its lane, or `uncorrodedArmourFirst`, the enemy with
 * armour left and not corroded furthest along, else its current target, else the one furthest along.
 */
export type TargetRule = 'furthest' | 'uncorrodedArmourFirst';

/** A kind of tower: its class, `base`, the tier building it makes, and the unlock building it needs (null: none). */
export type TowerType = {
  readonly name: TowerTypeName;
  readonly towerClass: TowerClass;
  readonly base: TowerTierId;
  readonly requires: UnlockId | null;
};

/**
 * One tier of a tower type. A tier's upgrades are every row whose `from` is that tier, so a choice between upgrades
 * needs only rows. A tower's numbers come from its row through `tierStats`, never straight from this table.
 */
export type TowerTier = {
  /** Its key in `TOWER_TIERS`; recorded on the tower as `Tower.tier`. */
  readonly id: TowerTierId;
  readonly type: TowerTypeName;
  readonly level: 1 | 2;
  /** The tier it upgrades from; null for the tier you build. Two rows with the same `from` are a choice. */
  readonly from: TowerTierId | null;
  /** Gold to build it (level 1) or to upgrade to it. */
  readonly cost: number;
  /** Health one projectile takes off its target. */
  readonly damage: number;
  /** The status its hits apply (see `docs/architecture/sim.md`, "Status effects"); null for none. */
  readonly onHit: HitStatus | null;
  /** Ticks between shots. */
  readonly fireIntervalTicks: number;
  /** Reach in tiles, centre to centre. */
  readonly range: number;
  readonly assetId: string;
  /** What its shots are drawn as. */
  readonly projectileAssetId: string;
  /** How it picks a target; on the tier, not the type, so a later specialisation can change it. */
  readonly targeting: TargetRule;
  /** Null: always available. */
  readonly requires: UnlockId | null;
};

/** Every tower type by name. A new type is a new row with its own tier rows. */
export const TOWER_TYPES = {
  basic: { name: 'basic', towerClass: 'ballistic', base: 'basic', requires: null },
  acid: { name: 'acid', towerClass: 'alchemy', base: 'acid', requires: 'tower.acid' },
} as const satisfies { readonly [K in TowerTypeName]: TowerType & { readonly name: K } };

/**
 * An acid hit's corrosion (#640, Revision 3): 4 s, wearing 16 armour a second. Any 1–6 s measured the same on the lane,
 * since the tower re-hits every second while a brute is in range; 4 s carries it on to towers further down. Below 12 a
 * second the wear doesn't read as the answer to armour; at 16 a third tower beside two basics halves brute health leaked.
 */
const ACID_CORROSION: HitStatus = { status: 'corroded', ticks: 4 * TICK_RATE, strength: 16 };

/**
 * Every tower tier by id (#607). Tier 1 reads the `TOWER_*` constants above, which keep its balance history. Tier 2
 * doubles damage a second and adds reach for 60 gold, 110 in the tower: gold for gold it leaks less than another
 * tier-1 tower against brutes, and its range pays off once the region in front of it is unlocked (#607's revision, §2).
 * The acid tower (#640, Revision 3) does little damage and corrodes armour so the basic towers beside it hit in full:
 * built second it lets grunts through, built third or fourth it halves brute health leaked. Its tier 2 adds 1 damage
 * and the same reach; range alone was too small an upgrade for 60 gold.
 */
export const TOWER_TIERS = {
  basic: {
    id: 'basic',
    type: 'basic',
    level: 1,
    from: null,
    cost: TOWER_COST,
    damage: TOWER_DAMAGE,
    onHit: null,
    fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS,
    range: TOWER_RANGE,
    assetId: 'tower.basic',
    projectileAssetId: 'projectile.bolt',
    targeting: 'furthest',
    requires: null,
  },
  'basic.2': {
    id: 'basic.2',
    type: 'basic',
    level: 2,
    from: 'basic',
    cost: 60,
    damage: 10,
    onHit: null,
    fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS,
    range: 5.5,
    assetId: 'tower.basic.2',
    projectileAssetId: 'projectile.bolt',
    targeting: 'furthest',
    requires: 'upgrade.tier2',
  },
  acid: {
    id: 'acid',
    type: 'acid',
    level: 1,
    from: null,
    cost: TOWER_COST,
    damage: 2,
    onHit: ACID_CORROSION,
    fireIntervalTicks: TICK_RATE,
    range: TOWER_RANGE,
    assetId: 'tower.acid',
    projectileAssetId: 'projectile.acid',
    targeting: 'uncorrodedArmourFirst',
    requires: null,
  },
  'acid.2': {
    id: 'acid.2',
    type: 'acid',
    level: 2,
    from: 'acid',
    cost: 60,
    damage: 3,
    onHit: ACID_CORROSION,
    fireIntervalTicks: TICK_RATE,
    range: 5.5,
    assetId: 'tower.acid.2',
    projectileAssetId: 'projectile.acid',
    targeting: 'uncorrodedArmourFirst',
    requires: 'upgrade.tier2',
  },
} as const satisfies { readonly [K in TowerTierId]: TowerTier & { readonly id: K } };

/** Every resource the map can hold, with the model its deposit is drawn as. A new resource is a new row. */
export const RESOURCE_TYPES = {
  gold: { depositAssetId: 'deposit.gold' },
} as const satisfies Readonly<Record<string, { readonly depositAssetId: string }>>;
export type ResourceType = keyof typeof RESOURCE_TYPES;

/** Gold a gold mine costs. It builds at once: no drop, nothing to cancel. */
export const MINE_COST = 25;
/** Gold a mine adds per payout. */
export const MINE_YIELD = 1;
/** Gameplay ticks between a mine's payouts (5 s); the first comes one interval after it's built. */
export const MINE_INTERVAL_TICKS = 5 * TICK_RATE;

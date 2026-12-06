import { describe, expect, it } from 'vitest';
import { CRATER_RING, CRATER_SIZE, REGION_SIZE, START_TOWER_TILE, type Point } from '../config.ts';
import { FIELD_MAP } from '../systems/testing.ts';
import { pathTiles } from '../utils/path.ts';
import { buildMap, type GameMapData, type MapRegion } from './build.ts';
import { FIRST_MAP, MAP_REGIONS_X, MAP_REGIONS_Y } from './first.ts';
import { isCraterTile, isLaneTile, regionCore, regionOf, terrainAt, tileIndex } from './query.ts';
import { TERRAIN, TERRAIN_KINDS } from './terrain.ts';
import type { MapDef, RegionDef } from './types.ts';

/** Every hand-written map. A new one is a new row; generated maps get their own property test. */
const MAPS: readonly (readonly [string, MapDef])[] = [
  ['FIRST_MAP', FIRST_MAP],
  ['FIELD_MAP', FIELD_MAP],
];

const CHARS = new Set<string>(TERRAIN_KINDS.map((kind) => TERRAIN[kind].char));
const GRASS_ROWS = Array.from({ length: REGION_SIZE }, () => '.'.repeat(REGION_SIZE));
const grass = (overrides: Partial<RegionDef> = {}): RegionDef => ({ terrain: GRASS_ROWS, deposits: [], ...overrides });
const NONE = { regions: [], start: { x: 0, y: 0 }, lanes: [] } as const;

const key = ({ x, y }: Point): string => `${x},${y}`;
const inside = ({ x, y, size }: MapRegion, tile: Point): boolean => tile.x >= x && tile.x < x + size && tile.y >= y && tile.y < y + size;
/** The crater's 5×5 (footprint and ring) round its centre tile, with how far each tile is from that tile. */
function craterSquare(centre: Point): { tile: Point; dx: number; dy: number }[] {
  const reach = (CRATER_SIZE - 1) / 2 + CRATER_RING;
  const square: { tile: Point; dx: number; dy: number }[] = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) square.push({ tile: { x: centre.x + dx, y: centre.y + dy }, dx, dy });
  }
  return square;
}
/** The tiles of each lane on the map, in walking order. */
const laneTiles = (map: GameMapData): Point[][] =>
  map.lanes.map(({ geometry }) => pathTiles(geometry.waypoints).filter((tile) => tileIndex(map, tile) !== -1));

describe.each(MAPS)('%s', (_name, def) => {
  const map = buildMap(def);

  it('has regions of REGION_SIZE rows of REGION_SIZE known chars', () => {
    for (const row of def.regions) {
      for (const region of row) {
        expect(region.terrain).toHaveLength(REGION_SIZE);
        for (const line of region.terrain) {
          expect(line).toHaveLength(REGION_SIZE);
          expect(Array.from(line).filter((char) => !CHARS.has(char))).toEqual([]);
        }
      }
    }
  });

  it('keeps every lane tile walkable', () => {
    expect(map.lanes.length).toBeGreaterThan(0);
    for (const tiles of laneTiles(map)) {
      for (const tile of tiles) {
        const kind = terrainAt(map, tile);
        expect(kind && TERRAIN[kind].walkable, `lane tile (${tile.x}, ${tile.y}) is ${kind}`).toBe(true);
      }
    }
  });

  it('puts deposits on grass, off the lanes and the crater, one per tile', () => {
    const seen = new Set<string>();
    for (const { tile } of map.deposits) {
      expect(terrainAt(map, tile)).toBe('grass');
      expect(isLaneTile(map, tile)).toBe(false);
      expect(isCraterTile(map, tile), `deposit on the crater at (${key(tile)})`).toBe(false);
      expect(seen.has(key(tile)), `two deposits on (${key(tile)})`).toBe(false);
      seen.add(key(tile));
    }
  });

  it('has at most one crater, on grass, with lane tiles only on its ring', () => {
    // `MapDef.crater` is one optional point, so a second crater can't be written.
    if (def.crater === undefined) return;
    for (const { tile, dx, dy } of craterSquare(def.crater)) {
      const where = `crater tile (${key(tile)})`;
      expect(terrainAt(map, tile), where).toBe('grass');
      expect(isCraterTile(map, tile), where).toBe(true);
      const onRing = Math.max(Math.abs(dx), Math.abs(dy)) > (CRATER_SIZE - 1) / 2;
      if (!onRing) expect(isLaneTile(map, tile), `lane on the footprint at (${key(tile)})`).toBe(false);
    }
  });
});

describe('FIRST_MAP', () => {
  const map = buildMap(FIRST_MAP);
  const start = map.regions[map.start] ?? { x: 0, y: 0, size: 0 };
  const lanes = laneTiles(map);
  const crater = FIRST_MAP.crater ?? { x: -1, y: -1 };
  /** The crater's centre tile, the start region's side each lane comes in through, and its exit tile on the ring. */
  const SIDES = [
    { name: 'west', exit: { x: crater.x - 2, y: crater.y } },
    { name: 'north', exit: { x: crater.x, y: crater.y - 2 } },
    { name: 'east', exit: { x: crater.x + 2, y: crater.y } },
    { name: 'south', exit: { x: crater.x, y: crater.y + 2 } },
  ] as const;
  /** The side of the start region a tile just outside it lies on. */
  function sideOf({ x, y }: Point): string {
    if (x < start.x) return 'west';
    if (x >= start.x + start.size) return 'east';
    if (y < start.y) return 'north';
    return 'south';
  }

  it('is MAP_REGIONS_X × MAP_REGIONS_Y regions with the start in the centre', () => {
    expect(map.width).toBe(MAP_REGIONS_X * REGION_SIZE);
    expect(map.height).toBe(MAP_REGIONS_Y * REGION_SIZE);
    expect(map.regions[map.start]).toEqual({ x: REGION_SIZE, y: REGION_SIZE, size: REGION_SIZE });
  });

  it('has the crater on world tile (30, 30), in the start region', () => {
    expect(FIRST_MAP.crater).toEqual({ x: 30, y: 30 });
    expect(map.crater).toEqual({ x: 30.5, y: 30.5 });
    expect(regionOf(map, crater)).toBe(map.start);
  });

  it('has four lanes, W, N, E, S, each spawning in its side region’s core at least 12 tiles out', () => {
    expect(lanes).toHaveLength(SIDES.length);
    for (const [lane, tiles] of lanes.entries()) {
      const [spawn] = tiles;
      if (spawn === undefined) throw new Error(`lane ${lane} has no tile on the map`);
      const region = map.regions[regionOf(map, spawn) ?? -1];
      if (region === undefined) throw new Error(`lane ${lane} spawns off the map`);
      expect(sideOf(spawn), `lane ${lane}`).toBe(SIDES[lane]?.name);
      expect(inside(regionCore(region), spawn), `lane ${lane} spawns outside its region's core`).toBe(true);
      const out = Math.max(start.x - spawn.x, spawn.x - (start.x + start.size - 1), start.y - spawn.y, spawn.y - (start.y + start.size - 1));
      expect(out, `lane ${lane} spawns ${out} tiles out`).toBeGreaterThanOrEqual(12);
    }
  });

  it('walks each lane only in its spawn region and then the start region, entering through its own side and never leaving', () => {
    for (const [lane, tiles] of lanes.entries()) {
      const spawnRegion = regionOf(map, tiles[0] ?? { x: -1, y: -1 });
      const entry = tiles.findIndex((tile) => inside(start, tile));
      expect(entry, `lane ${lane} never enters the start region`).toBeGreaterThan(0);
      for (const [i, tile] of tiles.entries()) {
        expect(regionOf(map, tile), `lane ${lane} tile (${key(tile)})`).toBe(i < entry ? spawnRegion : map.start);
      }
      expect(sideOf(tiles[entry - 1] ?? { x: -1, y: -1 }), `lane ${lane} enters from`).toBe(SIDES[lane]?.name);
    }
  });

  it('shares no tile between lanes outside the crater’s ring', () => {
    const owner = new Map<string, number>();
    for (const [lane, tiles] of lanes.entries()) {
      for (const tile of tiles) {
        if (isCraterTile(map, tile)) continue;
        const other = owner.get(key(tile));
        expect(other, `lanes ${other} and ${lane} share (${key(tile)})`).toBeUndefined();
        owner.set(key(tile), lane);
      }
    }
  });

  it('ends each lane on the ring tile beside the footprint’s middle on its side, reaching the ring only there', () => {
    for (const [lane, tiles] of lanes.entries()) {
      expect(tiles.at(-1), `lane ${lane}`).toEqual(SIDES[lane]?.exit);
      expect(tiles.filter((tile) => isCraterTile(map, tile)), `lane ${lane}`).toEqual([SIDES[lane]?.exit]);
    }
  });

  it('has no lane that is a rotation or mirror image of another about the crater', () => {
    // The rejected pinwheel was one lane turned four ways (#448). Each of the square's 7 other symmetries round the
    // crater's tile must land under half of a lane on any other lane, so a near copy fails as well as an exact one.
    const symmetries: readonly ((dx: number, dy: number) => Point)[] = [
      (dx, dy) => ({ x: -dy, y: dx }),
      (dx, dy) => ({ x: -dx, y: -dy }),
      (dx, dy) => ({ x: dy, y: -dx }),
      (dx, dy) => ({ x: -dx, y: dy }),
      (dx, dy) => ({ x: dx, y: -dy }),
      (dx, dy) => ({ x: dy, y: dx }),
      (dx, dy) => ({ x: -dy, y: -dx }),
    ];
    for (const [a, tilesA] of lanes.entries()) {
      for (const [b, tilesB] of lanes.entries()) {
        if (a === b) continue;
        const onB = new Set(tilesB.map(key));
        for (const [s, symmetry] of symmetries.entries()) {
          const image = tilesA.map(({ x, y }) => symmetry(x - crater.x, y - crater.y));
          const shared = image.filter(({ x, y }) => onB.has(key({ x: crater.x + x, y: crater.y + y }))).length;
          expect(shared, `lane ${a} under symmetry ${s} lands ${shared} of ${tilesA.length} tiles on lane ${b}`).toBeLessThan(tilesA.length / 2);
        }
      }
    }
  });

  it('gives every region but the start a gold deposit, clear of the lanes by a tile on every side (#571)', () => {
    for (const [index] of map.regions.entries()) {
      if (index === map.start) continue;
      const gold = map.deposits.filter(({ region, resource }) => region === index && resource === 'gold');
      expect(gold.length, `region ${index} has no gold deposit`).toBeGreaterThan(0);
      for (const { tile } of gold) {
        expect(regionOf(map, tile), `deposit (${key(tile)})`).toBe(index);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            expect(isLaneTile(map, { x: tile.x + dx, y: tile.y + dy }), `deposit (${key(tile)}) next to a lane`).toBe(false);
          }
        }
      }
    }
  });

  it('puts the starting tower on buildable ground, off the lanes and the crater', () => {
    const tile = { x: start.x + START_TOWER_TILE.x, y: start.y + START_TOWER_TILE.y };
    expect(terrainAt(map, tile)).toBe('grass');
    expect(isLaneTile(map, tile)).toBe(false);
    expect(isCraterTile(map, tile)).toBe(false);
  });
});

describe('buildMap', () => {
  it('lays regions out row-major from the north-west corner, offsets deposits by their region, and keeps lanes in world tiles', () => {
    const lane = { waypoints: [{ x: 42, y: 22.5 }, { x: 45, y: 22.5 }] };
    const def: MapDef = {
      regions: [
        [grass(), grass(), grass()],
        [grass(), grass(), grass({ deposits: [{ resource: 'gold', tile: { x: 7, y: 9 } }] })],
      ],
      start: { x: 2, y: 1 },
      lanes: [lane],
    };
    const map = buildMap(def);
    expect(map).toMatchObject({ width: 3 * REGION_SIZE, height: 2 * REGION_SIZE, start: 5, crater: null });
    expect(map.regions.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [REGION_SIZE, 0],
      [2 * REGION_SIZE, 0],
      [0, REGION_SIZE],
      [REGION_SIZE, REGION_SIZE],
      [2 * REGION_SIZE, REGION_SIZE],
    ]);
    const origin = { x: 2 * REGION_SIZE, y: REGION_SIZE };
    expect(map.lanes).toHaveLength(1);
    expect(map.lanes[0]?.geometry.waypoints).toEqual(lane.waypoints);
    expect(map.deposits).toEqual([{ resource: 'gold', tile: { x: origin.x + 7, y: origin.y + 9 }, region: 5 }]);
    expect(isLaneTile(map, { x: 43, y: 22 })).toBe(true);
    expect(isLaneTile(map, { x: 43, y: 23 })).toBe(false);
  });

  it('reads terrain chars into row-major indexes', () => {
    const terrain = GRASS_ROWS.map((row, y) => (y === 3 ? `${row.slice(0, 4)}f^${row.slice(6)}` : row));
    const map = buildMap({ ...NONE, regions: [[grass(), grass({ terrain })]] });
    expect(terrainAt(map, { x: REGION_SIZE + 4, y: 3 })).toBe('forest');
    expect(terrainAt(map, { x: REGION_SIZE + 5, y: 3 })).toBe('mountain');
    expect(terrainAt(map, { x: REGION_SIZE + 6, y: 3 })).toBe('grass');
    expect(map.terrain[3 * map.width + REGION_SIZE + 4]).toBe(TERRAIN_KINDS.indexOf('forest'));
  });

  it('keeps a lane that starts off the map: only its tiles on the map are lane tiles', () => {
    const map = buildMap({ ...NONE, regions: [[grass()]], lanes: [{ waypoints: [{ x: -3, y: 4.5 }, { x: 6.5, y: 4.5 }] }] });
    expect(map.lanes[0]?.geometry.waypoints[0]).toEqual({ x: -3, y: 4.5 });
    expect(isLaneTile(map, { x: 0, y: 4 })).toBe(true);
    expect(map.laneTile.filter(Boolean)).toHaveLength(7);
  });

  it('puts the crater at its tile’s centre, covering the 5×5 of footprint and ring', () => {
    const map = buildMap({ ...NONE, regions: [[grass()]], crater: { x: 6, y: 9 } });
    expect(map.crater).toEqual({ x: 6.5, y: 9.5 });
    const covered = new Set(craterSquare({ x: 6, y: 9 }).map(({ tile }) => key(tile)));
    for (let y = 0; y < REGION_SIZE; y++) {
      for (let x = 0; x < REGION_SIZE; x++) expect(isCraterTile(map, { x, y }), `(${x}, ${y})`).toBe(covered.has(key({ x, y })));
    }
    expect(isCraterTile(buildMap({ ...NONE, regions: [[grass()]] }), { x: 6, y: 9 })).toBe(false);
  });

  it.each([
    ['no regions', NONE],
    ['a ragged region grid', { ...NONE, regions: [[grass(), grass()], [grass()]] }],
    // A hole would shift every later region's index off `regionOf`'s row-major arithmetic.
    ['a region grid with a hole', { ...NONE, regions: [[...new Array<RegionDef>(1), grass()]] }],
    ['a short region', { ...NONE, regions: [[grass({ terrain: GRASS_ROWS.slice(1) })]] }],
    ['a narrow row', { ...NONE, regions: [[grass({ terrain: [...GRASS_ROWS.slice(1), '.'] })]] }],
    ['an unknown char', { ...NONE, regions: [[grass({ terrain: [...GRASS_ROWS.slice(1), `${'.'.repeat(REGION_SIZE - 1)}x`] })]] }],
    ['a start outside the grid', { ...NONE, regions: [[grass()]], start: { x: 1, y: 0 } }],
    ['a crater off the map', { ...NONE, regions: [[grass()]], crater: { x: REGION_SIZE, y: 3 } }],
    ['a crater between tiles', { ...NONE, regions: [[grass()]], crater: { x: 3.5, y: 3 } }],
  ] satisfies [string, MapDef][])('throws on %s', (_case, def) => {
    expect(() => buildMap(def)).toThrow(/^buildMap: /);
  });
});

describe('map queries', () => {
  const map = buildMap(FIRST_MAP);

  it('index, terrain and region are undefined off the map', () => {
    for (const tile of [{ x: -1, y: 0 }, { x: 0, y: -1 }, { x: map.width, y: 0 }, { x: 0, y: map.height }, { x: 0.5, y: 0 }]) {
      expect(tileIndex(map, tile)).toBe(-1);
      expect(terrainAt(map, tile)).toBeUndefined();
      expect(regionOf(map, tile)).toBeUndefined();
      expect(isLaneTile(map, tile)).toBe(false);
      expect(isCraterTile(map, tile)).toBe(false);
    }
  });

  it('regionOf finds the region by its square', () => {
    expect(regionOf(map, { x: 0, y: 0 })).toBe(0);
    expect(regionOf(map, { x: REGION_SIZE, y: REGION_SIZE })).toBe(map.start);
    expect(regionOf(map, { x: map.width - 1, y: map.height - 1 })).toBe(map.regions.length - 1);
    expect(regionOf(map, { x: REGION_SIZE - 1, y: REGION_SIZE })).toBe(3);
  });

  it('regionCore is the centred core', () => {
    expect(regionCore({ x: 20, y: 40, size: 20 })).toEqual({ x: 22, y: 42, size: 16 });
  });
});

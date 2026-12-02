import { describe, expect, it } from 'vitest';
import { REGION_SIZE } from '../config.ts';
import { pathTiles } from '../utils/path.ts';
import { buildMap } from './build.ts';
import { FIRST_MAP, MAP_REGIONS_X, MAP_REGIONS_Y } from './first.ts';
import { isLaneTile, regionCore, regionOf, terrainAt, tileIndex } from './query.ts';
import { TERRAIN, TERRAIN_KINDS } from './terrain.ts';
import type { MapDef, RegionDef } from './types.ts';

/** Every hand-written map. A new one is a new row; generated maps get their own property test. */
const MAPS: readonly (readonly [string, MapDef])[] = [['FIRST_MAP', FIRST_MAP]];

const CHARS = new Set<string>(TERRAIN_KINDS.map((kind) => TERRAIN[kind].char));
const GRASS_ROWS = Array.from({ length: REGION_SIZE }, () => '.'.repeat(REGION_SIZE));
const grass = (overrides: Partial<RegionDef> = {}): RegionDef => ({ terrain: GRASS_ROWS, lanes: [], deposits: [], ...overrides });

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

  it('keeps every lane tile walkable and inside its own region’s core', () => {
    expect(map.lanes.length).toBeGreaterThan(0);
    for (const { region, geometry } of map.lanes) {
      const core = regionCore(map.regions[region] ?? { x: 0, y: 0, size: 0 });
      for (const tile of pathTiles(geometry.waypoints)) {
        const kind = terrainAt(map, tile);
        expect(kind && TERRAIN[kind].walkable, `lane tile (${tile.x}, ${tile.y}) is ${kind}`).toBe(true);
        // An authoring rule for this map, not a lane type constraint: edge-entry lanes may cross regions later.
        expect(tile.x >= core.x && tile.x < core.x + core.size && tile.y >= core.y && tile.y < core.y + core.size, `(${tile.x}, ${tile.y})`).toBe(true);
      }
    }
  });

  it('puts deposits on grass, off the lanes, one per tile', () => {
    const seen = new Set<string>();
    for (const { tile } of map.deposits) {
      expect(terrainAt(map, tile)).toBe('grass');
      expect(isLaneTile(map, tile)).toBe(false);
      const key = `${tile.x},${tile.y}`;
      expect(seen.has(key), `two deposits on (${key})`).toBe(false);
      seen.add(key);
    }
  });

  it('has a lane in the start region', () => {
    expect(map.lanes.some(({ region }) => region === map.start)).toBe(true);
  });
});

describe('FIRST_MAP', () => {
  it('is MAP_REGIONS_X × MAP_REGIONS_Y regions with the start in the centre', () => {
    const map = buildMap(FIRST_MAP);
    expect(map.width).toBe(MAP_REGIONS_X * REGION_SIZE);
    expect(map.height).toBe(MAP_REGIONS_Y * REGION_SIZE);
    expect(map.regions[map.start]).toEqual({ x: REGION_SIZE, y: REGION_SIZE, size: REGION_SIZE });
  });

  it('has a lane in every region', () => {
    // Walkable and inside each region's core is checked for every map above.
    const map = buildMap(FIRST_MAP);
    expect(new Set(map.lanes.map(({ region }) => region))).toEqual(new Set(map.regions.keys()));
  });
});

describe('buildMap', () => {
  it('lays regions out row-major from the north-west corner and offsets lanes and deposits by their region', () => {
    const lane = { waypoints: [{ x: 2, y: 2.5 }, { x: 5, y: 2.5 }] };
    const def: MapDef = {
      regions: [
        [grass(), grass(), grass()],
        [grass(), grass(), grass({ lanes: [lane], deposits: [{ resource: 'gold', tile: { x: 7, y: 9 } }] })],
      ],
      start: { x: 2, y: 1 },
    };
    const map = buildMap(def);
    expect(map).toMatchObject({ width: 3 * REGION_SIZE, height: 2 * REGION_SIZE, start: 5 });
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
    expect(map.lanes[0]?.region).toBe(5);
    expect(map.lanes[0]?.geometry.waypoints).toEqual([
      { x: origin.x + 2, y: origin.y + 2.5 },
      { x: origin.x + 5, y: origin.y + 2.5 },
    ]);
    expect(map.deposits).toEqual([{ resource: 'gold', tile: { x: origin.x + 7, y: origin.y + 9 }, region: 5 }]);
    expect(isLaneTile(map, { x: origin.x + 3, y: origin.y + 2 })).toBe(true);
    expect(isLaneTile(map, { x: origin.x + 3, y: origin.y + 3 })).toBe(false);
  });

  it('reads terrain chars into row-major indexes', () => {
    const terrain = GRASS_ROWS.map((row, y) => (y === 3 ? `${row.slice(0, 4)}f^${row.slice(6)}` : row));
    const map = buildMap({ regions: [[grass(), grass({ terrain })]], start: { x: 0, y: 0 } });
    expect(terrainAt(map, { x: REGION_SIZE + 4, y: 3 })).toBe('forest');
    expect(terrainAt(map, { x: REGION_SIZE + 5, y: 3 })).toBe('mountain');
    expect(terrainAt(map, { x: REGION_SIZE + 6, y: 3 })).toBe('grass');
    expect(map.terrain[3 * map.width + REGION_SIZE + 4]).toBe(TERRAIN_KINDS.indexOf('forest'));
  });

  it('keeps a lane that starts off the map: only its tiles on the map are lane tiles', () => {
    const map = buildMap({ regions: [[grass({ lanes: [{ waypoints: [{ x: -3, y: 4.5 }, { x: 6.5, y: 4.5 }] }] })]], start: { x: 0, y: 0 } });
    expect(map.lanes[0]?.geometry.waypoints[0]).toEqual({ x: -3, y: 4.5 });
    expect(isLaneTile(map, { x: 0, y: 4 })).toBe(true);
    expect(map.laneTile.filter(Boolean)).toHaveLength(7);
  });

  it.each([
    ['no regions', { regions: [], start: { x: 0, y: 0 } }],
    ['a ragged region grid', { regions: [[grass(), grass()], [grass()]], start: { x: 0, y: 0 } }],
    ['a short region', { regions: [[grass({ terrain: GRASS_ROWS.slice(1) })]], start: { x: 0, y: 0 } }],
    ['a narrow row', { regions: [[grass({ terrain: [...GRASS_ROWS.slice(1), '.'] })]], start: { x: 0, y: 0 } }],
    ['an unknown char', { regions: [[grass({ terrain: [...GRASS_ROWS.slice(1), `${'.'.repeat(REGION_SIZE - 1)}x`] })]], start: { x: 0, y: 0 } }],
    ['a start outside the grid', { regions: [[grass()]], start: { x: 1, y: 0 } }],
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

import type { Point } from '../config.ts';
import type { LaneDef, MapDef, RegionDef } from './types.ts';

/*
 * The first map, a first draft for Martin to approve from screenshots (#262 §12, choice 18). Each region's terrain is
 * REGION_SIZE rows of TERRAIN chars, north row first: `.` grass, `f` forest, `^` mountain. Mountains ring the map's
 * outer edge, with forests between; the centre region is an open field round the volcano. Deposits are region-local
 * (offset by the region's north-west tile); lanes and the crater are in world tiles.
 */

const NW: readonly string[] = [
  '^^^^^^^^^^^^^^^^^^^^',
  '^^^^^^^^^^^^^^^^^^^^',
  '^^^^^^^^^^^^^^^^^^f.',
  '^^^^^^^^.ff.ffff.f..',
  '^^^^^^^^^...........',
  '^^^^^^^^^f..........',
  '^^^^^^^^^...........',
  '^^^^^^^^^f..........',
  '^^^^^^^fff..........',
  '^^^^.ff.............',
  '^^^^f...............',
  '^^^^................',
  '^^^f................',
  '^^^.................',
  '^^^.................',
  '^^^.................',
  '^^^f................',
  '^^^.................',
  '^^^.................',
  '^^^f................',
];

const N: readonly string[] = [
  '^^^^^^^^^^^^^^^^^^^^',
  '^^ff^^^^^^^^^^^^^^^^',
  '..f.^^^^^^^^^f..f..^',
  '...f...f^^^^^.....f.',
  '........f^^.f.......',
  '.........f.f..fffff.',
  '.............fffffff',
  '............fffffff.',
  '............ffffffff',
  '.......f.....fffffff',
  '..fff.ff.....fffffff',
  '..fff.fff....ff.ff..',
  '.ffff.fff...........',
  '..fff.ffff..........',
  '.ffff.ffff..........',
  '.ffff.ffff..........',
  '..fff.ff...........f',
  '...ff..f............',
  '....................',
  '....................',
];

const NE: readonly string[] = [
  '^^^^^^^^^^^^^^^^^^^^',
  '^^^^^^^^^^^^^^^^^^^^',
  'f^^^^^^^^^^^^^^^^^^^',
  'f..f.....ff.^^^^^^^^',
  '...........^^^^^^^^^',
  '...........^^^^^^^^^',
  '...........^^^^^^^^^',
  'f........f^^^^^^^^^^',
  '.........ff^^^^^^^^^',
  '..........fff^^^^^^^',
  '................f.^^',
  '..ffffff........f.^^',
  '.ffffffff.......f^^^',
  'ffffffff.........^^^',
  'ffffffff.........f^^',
  'fffffffff........f^^',
  '.fffffff.f.......f.^',
  '.ffffffff.........f^',
  '.fffffff...........^',
  '..fffff...........f^',
];

const W: readonly string[] = [
  '^^f..........ffff...',
  '^^...........ffffff.',
  '^..........ffffffff.',
  '^...........ffffffff',
  '^^f.......ffffffffff',
  '^^.........fffffffff',
  '^^.........fffffffff',
  '^^.fffff...fffffffff',
  '^^ffffff....fffffff.',
  '^^fffffff....fffff..',
  '^^fffffff.....f.....',
  '^^fffffff...........',
  '^^fffffff...........',
  '^^fffff.............',
  '^^^.................',
  '^^^f................',
  '^^..........ff.ff...',
  '^^f.......ffffffff..',
  '^^f.......ffffffff..',
  '^^f.....ffffffffff..',
];

const CENTRE: readonly string[] = [
  'ff................ff',
  'f..................f',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  '....................',
  'f........ff........f',
  'ff......ffff......ff',
];

const E: readonly string[] = [
  '.....f.............^',
  '..................f^',
  '.................ff^',
  '..................^^',
  '..................^^',
  '..................^^',
  '..................^^',
  '...............ff.^^',
  '...............f^^^^',
  '.....f.f......f^^^^^',
  '.....ff......f.^^^^^',
  '...fffffff...f^^^^^^',
  '...ffffffff.....^^^^',
  '...ffffffff.......^^',
  '....fffff........f^^',
  '....ffffff........^^',
  '.....ffff.........^^',
  '......f.........f.^^',
  '................f^^^',
  '.................^^^',
];

const SW: readonly string[] = [
  '^ff......fffffffff..',
  '^.f.....ffffffffff..',
  '^^f.......ffffffff..',
  '^^........ffffff.f..',
  '^^f.......fffffff...',
  '^^f..........f......',
  '^^f.................',
  '^^..................',
  '^^^fff..............',
  '^^^^.^^^ff..........',
  '^^^^^^^^^.f.........',
  '^^^^^^^^^^..........',
  '^^^^^^^^^^..........',
  '^^^^^^^^^.f.........',
  '^^^^^^^^^...........',
  '^^^^.ff^f...........',
  '^^^f..ff...f.ff.f...',
  '^^^^..f..f.f^^^^f.f.',
  '^^^^^^^^^^^^^^^^^^^^',
  '^^^^^^^^^^^^^^^^^^^^',
];

const S: readonly string[] = [
  '....................',
  '...................f',
  '.............ff....f',
  '..........f.fff...ff',
  '.........ffffff...ff',
  '.........ffffff.ffff',
  '........fffffff.ffff',
  '.........ffffff.ff..',
  '....ff..f.fffff.fff.',
  '..fffff..ffffff.f...',
  '..ffffff.ffffff.ff..',
  'ffffffff..fffff.....',
  '.fffffff.....f......',
  'ffffffff............',
  '.ffffff.............',
  '.fffffff............',
  '...f.....ff.f.f.f.ff',
  'f..f.f.f..^^^^^^^^^^',
  '....^^^^^^^^^^^^^^^^',
  '^^^^^^^^^^^^^^^^^^^^',
];

const SE: readonly string[] = [
  '.................^^^',
  'ffff.............^^^',
  'fffff...........f^^^',
  'fffff............^^^',
  'fffff...........^^^^',
  'ffff.f.........f^^^^',
  'fffff...........^^^^',
  '.f..............^^^^',
  '...............f^^^^',
  '...........f..ff^^^^',
  '...........f^^^^^^^^',
  '..........^^^^^^^^^^',
  '..........f^^^^^^^^^',
  '..........^^^^^^^^^^',
  '..........^^^^^^^^^^',
  '....f..f...^^^^^^^^^',
  'ff..^^^^^^^^^^.f.f^^',
  '^^^^^^^^^^^^^^^^f.^^',
  '^^^^^^^^^^^^^^^^^^.^',
  '^^^^^^^^^^^^^^^^^^^^',
];

/** A region around the start: terrain only. Deposits outside the start come with the regions step (#262 §11 step 8). */
function wild(terrain: readonly string[]): RegionDef {
  return { terrain, deposits: [] };
}

/** The start region: an open field round the volcano. Its deposit sits beside the west arm's turn towards the crater. */
const START: RegionDef = { terrain: CENTRE, deposits: [{ resource: 'gold', tile: { x: 5, y: 9 } }] };

/** Regions across and down in `FIRST_MAP`. Only this module reads them: everything else reads the built map's size. */
export const MAP_REGIONS_X = 3;
export const MAP_REGIONS_Y = 3;

/** The crater's centre tile: the start region's tile (10, 10). */
const CRATER: Point = { x: 30, y: 30 };

/*
 * The four lanes, in world tiles, in the order they open: W, N, E, S. Each spawns in its side region's core, 15.5 tiles
 * out, walks straight in, and turns twice in the start region: a pinwheel whose long legs run 5 tiles from the
 * crater's centre (columns 25 and 35, rows 25 and 35). Each ends on the ring tile beside the footprint's middle on its
 * side, and each is 29 tiles long. The approaches are cut through the side regions' forests.
 */
const LANES: readonly LaneDef[] = [
  { waypoints: [{ x: 4.5, y: 35.5 }, { x: 25.5, y: 35.5 }, { x: 25.5, y: 30.5 }, { x: 28.5, y: 30.5 }] },
  { waypoints: [{ x: 25.5, y: 4.5 }, { x: 25.5, y: 25.5 }, { x: 30.5, y: 25.5 }, { x: 30.5, y: 28.5 }] },
  { waypoints: [{ x: 56.5, y: 25.5 }, { x: 35.5, y: 25.5 }, { x: 35.5, y: 30.5 }, { x: 32.5, y: 30.5 }] },
  { waypoints: [{ x: 35.5, y: 56.5 }, { x: 35.5, y: 35.5 }, { x: 30.5, y: 35.5 }, { x: 30.5, y: 32.5 }] },
];

/** The one hand-designed map: 3×3 regions with the start, and the volcano, in the centre. */
export const FIRST_MAP: MapDef = {
  regions: [
    [wild(NW), wild(N), wild(NE)],
    [wild(W), START, wild(E)],
    [wild(SW), wild(S), wild(SE)],
  ],
  start: { x: 1, y: 1 },
  lanes: LANES,
  crater: CRATER,
};

import type { Point } from '../config.ts';
import type { DepositDef, LaneDef, MapDef, RegionDef } from './types.ts';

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
  '.....f.f.....fffffff',
  '..ffffff.....fffffff',
  '..fffffff....ff.ff..',
  '.ffffffff...........',
  '..ffffffff..........',
  '.fffffffff..........',
  '.fffffffff..........',
  '..ffffff...........f',
  '...fff.f............',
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
  '^^^f.........f......',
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
  '..........f.ffff..ff',
  '.........fffffff..ff',
  '.........fffffffffff',
  '........ffffffffffff',
  '.........fffffffff..',
  '....ff....fffffffff.',
  '..fffff..ffffffff...',
  '..ffffff.fffffffff..',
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

/** A lane through the centres of `tiles`, given as [x, y] world tiles in walking order. */
function lane(...tiles: readonly (readonly [number, number])[]): LaneDef {
  return { waypoints: tiles.map(([x, y]) => ({ x: x + 0.5, y: y + 0.5 })) };
}

/** A gold deposit on region-local tile `(x, y)`. */
function gold(x: number, y: number): DepositDef {
  return { resource: 'gold', tile: { x, y } };
}

/**
 * A region around the start, with `deposits` so every unlock buys income (#571). Each sits on open grass towards the
 * start region, off any lane and its neighbouring tiles.
 */
function wild(terrain: readonly string[], ...deposits: readonly DepositDef[]): RegionDef {
  return { terrain, deposits };
}

/** The start region: an open field round the volcano. Its deposit sits inside the west lane's last bend. */
const START: RegionDef = { terrain: CENTRE, deposits: [gold(5, 11)] };

/** Regions across and down in `FIRST_MAP`. Only this module reads them: everything else reads the built map's size. */
export const MAP_REGIONS_X = 3;
export const MAP_REGIONS_Y = 3;

/** The crater's centre tile: the start region's tile (10, 10). */
const CRATER: Point = { x: 30, y: 30 };

/*
 * The four lanes, in world tiles, in the order they open: W, N, E, S. Each spawns in its side region's core at least 12
 * tiles out and winds in along that region's open ground, so no two look alike (#448: a pinwheel of one lane turned four
 * ways was rejected). W comes out of a north-west meadow through a pass between two forests, crosses the field and
 * kinks round the starting tower; N zigzags down the valley between the north forests, then runs straight to the rim;
 * E sweeps round the north of the east forest; S, the longest, doubles back west through a gap in the south forests,
 * then east before turning in. Each ends on the ring tile beside the footprint's middle on its side. Diagonals are 2:1
 * or steeper, so their tiles form an edge-joined staircase, never a corner-touching chain.
 */
const LANES: readonly LaneDef[] = [
  lane([4, 23], [8, 23], [10, 27], [10, 30], [14, 32], [19, 33], [22, 33], [23, 29], [25, 29], [27, 30], [28, 30]),
  lane([23, 4], [27, 6], [30, 7], [30, 11], [34, 13], [34, 17], [30, 19], [30, 28]),
  lane([52, 37], [52, 33], [50, 29], [44, 26], [36, 26], [34, 30], [32, 30]),
  lane([33, 54], [28, 54], [28, 47], [25, 45], [25, 42], [27, 41], [35, 41], [35, 37], [31, 35], [30, 33], [30, 32]),
];

/** The one hand-designed map: 3×3 regions with the start, and the volcano, in the centre. */
export const FIRST_MAP: MapDef = {
  regions: [
    [wild(NW, gold(15, 15)), wild(N, gold(17, 13)), wild(NE, gold(12, 16))],
    [wild(W, gold(8, 15)), START, wild(E, gold(7, 17))],
    [wild(SW, gold(15, 6)), wild(S, gold(17, 11)), wild(SE, gold(7, 7))],
  ],
  start: { x: 1, y: 1 },
  lanes: LANES,
  crater: CRATER,
};

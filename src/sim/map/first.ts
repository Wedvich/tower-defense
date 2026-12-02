import type { Point } from '../config.ts';
import type { MapDef, RegionDef } from './types.ts';

/*
 * The first map, a first draft for Martin to approve from screenshots (#262 §12, choice 18). Each region's terrain is
 * REGION_SIZE rows of TERRAIN chars, north row first: `.` grass, `f` forest, `^` mountain. Mountains ring the map's
 * outer edge, with forests between; the centre region is today's field, with trees only in its ring's corners.
 * Lanes and deposits are region-local: offset by the region's north-west tile.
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
  '....ff..f.fffffffff.',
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

/**
 * A region around the start, with one lane (waypoints region-local, as `LaneDef`) and no deposits yet: they come with
 * the regions step (#262 §11 step 8). Each lane heads for the start region and stays dormant until its region is unlocked.
 */
function wild(terrain: readonly string[], waypoints: readonly Point[]): RegionDef {
  return { terrain, lanes: [{ waypoints }], deposits: [] };
}

// One lane per region around the start, each inside its region's core (two tiles in from every edge) on grass only.
/** South down column 12 from the mountains, then east along row 12. */
const NW_LANE: readonly Point[] = [{ x: 12.5, y: 4 }, { x: 12.5, y: 12.5 }, { x: 17.5, y: 12.5 }];
/** East along row 7 under the mountains, then south down column 10. */
const N_LANE: readonly Point[] = [{ x: 2, y: 7.5 }, { x: 10.5, y: 7.5 }, { x: 10.5, y: 17.5 }];
/** West along row 10 below the mountains, then south down column 10 between the forests. */
const NE_LANE: readonly Point[] = [{ x: 15.5, y: 10.5 }, { x: 10.5, y: 10.5 }, { x: 10.5, y: 17.5 }];
/** Round the forest: south, east along row 5, south down column 9, then east along row 14. */
const W_LANE: readonly Point[] = [{ x: 4.5, y: 2 }, { x: 4.5, y: 5.5 }, { x: 9.5, y: 5.5 }, { x: 9.5, y: 14.5 }, { x: 17.5, y: 14.5 }];
/** South down column 10, then west along row 6. */
const E_LANE: readonly Point[] = [{ x: 10.5, y: 2 }, { x: 10.5, y: 6.5 }, { x: 2, y: 6.5 }];
/** North from the southern edge past the mountains, then east along row 6. */
const SW_LANE: readonly Point[] = [{ x: 10.5, y: 17.5 }, { x: 10.5, y: 14.5 }, { x: 12.5, y: 14.5 }, { x: 12.5, y: 6.5 }, { x: 17.5, y: 6.5 }];
/** West along row 14, then north through the gap in the forest, jogging a column at row 9. */
const S_LANE: readonly Point[] = [{ x: 17.5, y: 14.5 }, { x: 8.5, y: 14.5 }, { x: 8.5, y: 9.5 }, { x: 7.5, y: 9.5 }, { x: 7.5, y: 2 }];
/** North up column 9 beside the mountains, west along row 7, then north up column 6. */
const SE_LANE: readonly Point[] = [{ x: 9.5, y: 15.5 }, { x: 9.5, y: 7.5 }, { x: 6.5, y: 7.5 }, { x: 6.5, y: 2 }];

/** The start region: today's 16×13 field at the north-west corner of its 16×16 core, two tiles in from each edge. */
const START: RegionDef = {
  terrain: CENTRE,
  lanes: [
    {
      // A U opening to the west: east along row 4, south down column 14, west along row 12.
      waypoints: [
        { x: 2, y: 4.5 },
        { x: 14.5, y: 4.5 },
        { x: 14.5, y: 12.5 },
        { x: 2, y: 12.5 },
      ],
    },
  ],
  // Beside the U's bottom leg, clear of the starting tower and of every tile the tests build on or click.
  deposits: [{ resource: 'gold', tile: { x: 5, y: 11 } }],
};

/** Regions across and down in `FIRST_MAP`. Only this module reads them: everything else reads the built map's size. */
export const MAP_REGIONS_X = 3;
export const MAP_REGIONS_Y = 3;

/** The one hand-designed map: 3×3 regions with the start in the centre. */
export const FIRST_MAP: MapDef = {
  regions: [
    [wild(NW, NW_LANE), wild(N, N_LANE), wild(NE, NE_LANE)],
    [wild(W, W_LANE), START, wild(E, E_LANE)],
    [wild(SW, SW_LANE), wild(S, S_LANE), wild(SE, SE_LANE)],
  ],
  start: { x: 1, y: 1 },
};

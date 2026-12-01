import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { MATERIALS, PALETTE } from './palette.ts';
import type { InstancedPart } from './props.ts';

/** Cells per side of a mountain tile's height grid: 6×6 cells, 72 triangles. */
const CELLS = 6;
/** Triangles whose average height is above this are snow. */
const SNOW_LINE = 1.05;
/** Triangles whose average height is below this are the dark scree at the foot. */
const SCREE_LINE = 0.3;

interface Peak {
  /** Grid vertex of the summit, 1..CELLS-1 on each axis, so the summit is a sharp vertex and never on the border. */
  readonly i: number;
  readonly j: number;
  readonly height: number;
  /** Distance from the summit, in tiles, at which the slope reaches the ground. */
  readonly radius: number;
}

/**
 * A tile-sized height grid over [-0.5, 0.5]², raised into cones around its peaks. The border stays at y = 0, so any
 * variant meets any other, or open ground, without a gap or a cliff: a run of mountain tiles reads as one range of
 * separate summits. Inner vertices get a fixed nudge in height and position so the facets don't look machined.
 */
function buildMountain(peaks: readonly Peak[], seed: number): BufferGeometry {
  const step = 1 / CELLS;
  const heights: number[][] = [];
  const xs: number[][] = [];
  const zs: number[][] = [];
  for (let i = 0; i <= CELLS; i++) {
    heights.push([]);
    xs.push([]);
    zs.push([]);
    for (let j = 0; j <= CELLS; j++) {
      const border = i === 0 || j === 0 || i === CELLS || j === CELLS;
      const summit = peaks.some((peak) => peak.i === i && peak.j === j);
      const jitter = border || summit ? 0 : nudge(i, j, seed);
      xs[i]?.push(i * step - 0.5 + jitter * 0.25);
      zs[i]?.push(j * step - 0.5 - jitter * 0.2);
      let height = 0;
      if (!border) {
        for (const peak of peaks) {
          const distance = Math.hypot(i - peak.i, j - peak.j) * step;
          height = Math.max(height, peak.height * Math.max(0, 1 - distance / peak.radius));
        }
        if (!summit) height = Math.max(0, height + jitter);
      }
      heights[i]?.push(height);
    }
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const color = new Color();
  const corner = (i: number, j: number): [number, number, number] => [
    xs[i]?.[j] ?? 0,
    heights[i]?.[j] ?? 0,
    zs[i]?.[j] ?? 0,
  ];
  const triangle = (a: [number, number, number], b: [number, number, number], c: [number, number, number]): void => {
    positions.push(...a, ...b, ...c);
    const mean = (a[1] + b[1] + c[1]) / 3;
    color.setHex(mean > SNOW_LINE ? PALETTE.snow : mean < SCREE_LINE ? PALETTE.rockDark : PALETTE.rock);
    for (let k = 0; k < 3; k++) colors.push(color.r, color.g, color.b);
  };
  for (let i = 0; i < CELLS; i++) {
    for (let j = 0; j < CELLS; j++) {
      const a = corner(i, j);
      const b = corner(i + 1, j);
      const c = corner(i + 1, j + 1);
      const d = corner(i, j + 1);
      // Alternate the split diagonal so ridges don't all run one way. Counter-clockwise seen from above.
      if ((i + j) % 2 === 0) {
        triangle(a, c, b);
        triangle(a, d, c);
      } else {
        triangle(a, d, b);
        triangle(b, d, c);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** A fixed pseudo-random offset in [-0.05, 0.05] per grid vertex; no `Math.random`, so screenshots stay stable. */
function nudge(i: number, j: number, seed: number): number {
  const hash = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
  return (hash - Math.floor(hash) - 0.5) * 0.1;
}

// The camera looks along the (-1, -1) diagonal, so ridges run along (1, -1) to show their whole length.
const VARIANTS: readonly (readonly Peak[])[] = [
  // 0: one tall, snow-capped summit.
  [{ i: 3, j: 3, height: 1.7, radius: 0.62 }],
  // 1: a ridge between two summits, broadside to the camera.
  [
    { i: 4, j: 2, height: 1.5, radius: 0.5 },
    { i: 2, j: 4, height: 1.2, radius: 0.5 },
  ],
  // 2: a lower, broad peak with a shoulder, for the edges of a range.
  [
    { i: 2, j: 2, height: 1.3, radius: 0.62 },
    { i: 4, j: 4, height: 0.8, radius: 0.45 },
  ],
];

/**
 * `terrain.mountain.0`–`.2`, as registry entries: one tile of mountain each, filling the tile to its edges (±0.5) and
 * 1.3–1.7 tall, about a tower's height or more, so a range reads as a wall at default zoom. Grey rock with dark scree at the foot and
 * snow on the tallest summits. Any variant tiles against any other. One part each, `mountain`; plumbing merges them
 * per region. Casts shadows.
 */
export const MOUNTAINS: readonly (readonly [string, readonly InstancedPart[]])[] = VARIANTS.map((peaks, variant) => [
  `terrain.mountain.${variant}`,
  [
    {
      name: 'mountain',
      geometry: buildMountain(peaks, variant),
      material: MATERIALS.terrainParts,
      castShadow: true,
      receiveShadow: true,
    },
  ],
]);

/** Asset ids of the mountain tiles, in variant order, for plumbing to pick a variant per tile. */
export const MOUNTAIN_IDS: readonly string[] = MOUNTAINS.map(([id]) => id);

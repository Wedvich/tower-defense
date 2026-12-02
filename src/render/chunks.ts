import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapRegion, MapView } from '../sim/index.ts';
import { toScene } from './coords.ts';
import { tileHash } from './hash.ts';
import { instanced, MOUNTAIN_IDS, TERRAIN_LOOK, type InstancedPart } from './models/index.ts';

/*
 * Where props go. Placement, not looks: the artist owns the props themselves and every colour (`TERRAIN_LOOK`).
 * Chances are per tile; lane tiles get none, so lanes read as clean dirt.
 */
const TREES_MIN = 2;
const TREES_MAX = 4;
/** Each tree's offset from its quarter of the tile's centre, in tiles, at most. */
const TREE_JITTER = 0.08;
const TREE_SCALE_MIN = 0.85;
const TREE_SCALE_MAX = 1.15;
const ROCK_CHANCE = { grass: 0.04, forest: 0.25 } as const;
const TUFT_CHANCE = { grass: 0.3, forest: 0.2 } as const;
/** Rocks and tufts keep this far from the tile's edge, in tiles. */
const DECOR_MARGIN = 0.2;

/** Hash salts, so each choice on a tile is independent of the others. */
const SALT = {
  grass: 1,
  mountain: 2,
  treeCount: 3,
  treeSlot: 4,
  tree: 10,
  rock: 30,
  tuft: 40,
} as const;

/** Two triangles per tile, wound counter-clockwise seen from above so their fronts face up. */
const TILE_CORNERS = [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const;
/** A tree's place in each quarter of the tile, before jitter. */
const TREE_SLOTS = [[0.27, 0.27], [0.73, 0.27], [0.73, 0.73], [0.27, 0.73]] as const;

export interface Terrain {
  /** One child group per region, `terrain.region.<index>`, in `MapView.regions` order. */
  readonly object: Group;
  /** Frees the GPU buffers this terrain owns; the artist's shared part geometries and materials stay. */
  dispose(): void;
}

/**
 * The map's terrain as one static chunk per region (ARCHITECTURE.md, "Rendering"): a ground mesh with the lanes baked
 * in as dirt and the grid in its shader, the region's mountains merged into one mesh, and an `InstancedMesh` per prop
 * part. Every variation comes from `tileHash`, so the same map always builds the same terrain. Built once per world.
 */
export function createTerrain(map: MapView): Terrain {
  const object = new Group();
  object.name = 'terrain';
  const groundMaterial = createGroundMaterial();
  const owned: (BufferGeometry | Material | InstancedMesh)[] = [groundMaterial];
  for (const [index, region] of map.regions.entries()) {
    const chunk = new Group();
    chunk.name = `terrain.region.${index}`;
    const ground = createGround(map, region, groundMaterial);
    owned.push(ground.geometry);
    chunk.add(ground);
    for (const mountain of createMountains(map, region)) {
      owned.push(mountain.geometry);
      chunk.add(mountain);
    }
    for (const props of createProps(map, region)) {
      owned.push(props);
      chunk.add(props);
    }
    object.add(chunk);
  }
  return {
    object,
    dispose() {
      for (const item of owned) item.dispose();
    },
  };
}

function regionTiles({ x, y, size }: MapRegion, map: MapView): { x: number; y: number; index: number }[] {
  const tiles = [];
  for (let ty = y; ty < Math.min(y + size, map.height); ty++) {
    for (let tx = x; tx < Math.min(x + size, map.width); tx++) tiles.push({ x: tx, y: ty, index: ty * map.width + tx });
  }
  return tiles;
}

function createGround(map: MapView, region: MapRegion, material: Material): Mesh {
  const tiles = regionTiles(region, map);
  const vertices = tiles.length * TILE_CORNERS.length;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const colors = new Float32Array(vertices * 3);
  const buildable = new Float32Array(vertices);
  const corner = new Vector3();
  const color = new Color();
  const hsl = { h: 0, s: 0, l: 0 };
  let v = 0;
  for (const { x, y, index } of tiles) {
    const kind = map.terrain[index] ?? 'grass';
    const lane = map.laneTile[index] === true;
    color.setHex(lane ? TERRAIN_LOOK.dirt : TERRAIN_LOOK.ground[kind]);
    if (!lane && kind === 'grass') {
      color.getHSL(hsl);
      const jitter = (tileHash(x, y, SALT.grass) * 2 - 1) * TERRAIN_LOOK.grassJitter;
      color.setHSL(hsl.h, hsl.s, hsl.l * (1 + jitter));
    }
    const grid = map.buildable[index] === true ? 1 : 0;
    for (const [dx, dy] of TILE_CORNERS) {
      toScene(x + dx, y + dy, 0, corner).toArray(positions, v * 3);
      normals[v * 3 + 1] = 1;
      color.toArray(colors, v * 3);
      buildable[v] = grid;
      v++;
    }
  }
  const geometry = new BufferGeometry()
    .setAttribute('position', new BufferAttribute(positions, 3))
    .setAttribute('normal', new BufferAttribute(normals, 3))
    .setAttribute('color', new BufferAttribute(colors, 3))
    .setAttribute('buildable', new BufferAttribute(buildable, 1));
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, material);
  mesh.name = 'terrain.ground';
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Vertex-coloured ground with the tile grid drawn in the fragment shader from the world position: a line about one
 * pixel wide at any zoom, over the lit colour as the old line grid was, and only where the `buildable` attribute is 1.
 */
function createGroundMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  const uniforms = {
    gridColor: { value: new Color(TERRAIN_LOOK.grid.color) },
    gridOpacity: { value: TERRAIN_LOOK.grid.opacity },
  };
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms): void => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float buildable;\nvarying float vBuildable;\nvarying vec2 vGrid;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n\tvBuildable = buildable;\n\tvGrid = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 gridColor;\nuniform float gridOpacity;\nvarying float vBuildable;\nvarying vec2 vGrid;',
      )
      .replace(
        '#include <opaque_fragment>',
        [
          // Distance to the nearest tile edge, in pixels, on each axis.
          'vec2 gridEdge = abs( fract( vGrid + 0.5 ) - 0.5 ) / fwidth( vGrid );',
          'float gridLine = 1.0 - min( min( gridEdge.x, gridEdge.y ), 1.0 );',
          'outgoingLight = mix( outgoingLight, gridColor, gridLine * gridOpacity * vBuildable );',
          '#include <opaque_fragment>',
        ].join('\n'),
      );
  };
  return material;
}

/** The region's mountain tiles, each a variant picked by hash, merged into one mesh per material. */
function createMountains(map: MapView, region: MapRegion): Mesh[] {
  const byMaterial = new Map<Material, { parts: InstancedPart[]; geometries: BufferGeometry[] }>();
  const offset = new Matrix4();
  for (const { x, y, index } of regionTiles(region, map)) {
    if (map.terrain[index] !== 'mountain') continue;
    const id = MOUNTAIN_IDS[Math.floor(tileHash(x, y, SALT.mountain) * MOUNTAIN_IDS.length)];
    if (id === undefined) continue;
    const center = toScene(x + 0.5, y + 0.5, 0, new Vector3());
    offset.makeTranslation(center);
    for (const part of instanced(id)) {
      const entry = byMaterial.get(part.material) ?? { parts: [], geometries: [] };
      entry.parts.push(part);
      entry.geometries.push(part.geometry.clone().applyMatrix4(offset));
      byMaterial.set(part.material, entry);
    }
  }
  return [...byMaterial].map(([material, { parts, geometries }]) => {
    const geometry = mergeGeometries(geometries);
    for (const piece of geometries) piece.dispose();
    if (geometry === null) throw new Error('createTerrain: mountain parts with one material must share attributes');
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, material);
    mesh.name = 'terrain.mountain';
    mesh.castShadow = parts.some((part) => part.castShadow);
    mesh.receiveShadow = parts.some((part) => part.receiveShadow);
    return mesh;
  });
}

/** Trees on forest tiles, rocks and tufts on forest and grass, as one `InstancedMesh` per prop part. */
function createProps(map: MapView, region: MapRegion): InstancedMesh[] {
  const placements = new Map<string, Matrix4[]>([['prop.tree', []], ['prop.rock', []], ['prop.tuft', []]]);
  const add = (assetId: string, matrix: Matrix4): void => {
    placements.get(assetId)?.push(matrix);
  };
  for (const { x, y, index } of regionTiles(region, map)) {
    const kind = map.terrain[index];
    if (map.laneTile[index] === true || (kind !== 'grass' && kind !== 'forest')) continue;
    if (kind === 'forest') {
      const count = TREES_MIN + Math.floor(tileHash(x, y, SALT.treeCount) * (TREES_MAX - TREES_MIN + 1));
      const first = Math.floor(tileHash(x, y, SALT.treeSlot) * TREE_SLOTS.length);
      for (let i = 0; i < count; i++) {
        const [sx, sy] = TREE_SLOTS[(first + i) % TREE_SLOTS.length] ?? [0.5, 0.5];
        const salt = SALT.tree + i * 4;
        const jx = (tileHash(x, y, salt) * 2 - 1) * TREE_JITTER;
        const jy = (tileHash(x, y, salt + 1) * 2 - 1) * TREE_JITTER;
        const scale = TREE_SCALE_MIN + tileHash(x, y, salt + 2) * (TREE_SCALE_MAX - TREE_SCALE_MIN);
        add('prop.tree', placement(x + sx + jx, y + sy + jy, scale, tileHash(x, y, salt + 3)));
      }
    }
    if (tileHash(x, y, SALT.rock) < ROCK_CHANCE[kind]) add('prop.rock', decor(x, y, SALT.rock));
    if (tileHash(x, y, SALT.tuft) < TUFT_CHANCE[kind]) add('prop.tuft', decor(x, y, SALT.tuft));
  }

  const meshes: InstancedMesh[] = [];
  for (const [assetId, matrices] of placements) {
    if (matrices.length === 0) continue;
    for (const part of instanced(assetId)) {
      const mesh = new InstancedMesh(part.geometry, part.material, matrices.length);
      mesh.name = `${assetId}.${part.name}`;
      for (const [i, matrix] of matrices.entries()) mesh.setMatrixAt(i, matrix);
      mesh.castShadow = part.castShadow;
      mesh.receiveShadow = part.receiveShadow;
      mesh.computeBoundingSphere();
      meshes.push(mesh);
    }
  }
  return meshes;
}

/** A rock or tuft somewhere inside tile `(x, y)`, clear of its edges, turned by hash. */
function decor(x: number, y: number, salt: number): Matrix4 {
  const span = 1 - 2 * DECOR_MARGIN;
  return placement(
    x + DECOR_MARGIN + tileHash(x, y, salt + 1) * span,
    y + DECOR_MARGIN + tileHash(x, y, salt + 2) * span,
    1,
    tileHash(x, y, salt + 3),
  );
}

const UP = new Vector3(0, 1, 0);

/** A prop standing on sim ground point `(x, y)`, scaled evenly and turned by `turn` of a full circle. */
function placement(x: number, y: number, scale: number, turn: number): Matrix4 {
  return new Matrix4().compose(
    toScene(x, y, 0, new Vector3()),
    new Quaternion().setFromAxisAngle(UP, turn * Math.PI * 2),
    new Vector3(scale, scale, scale),
  );
}

import { BufferGeometry, Color, Float32BufferAttribute, Matrix4, Mesh, Vector2 } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { CAP_HEIGHT, OUTLINE } from '../effects/worldText.ts';
import { MATERIALS, PALETTE } from './palette.ts';

/** Arrow shape, in tiles: a head `HEAD_WIDTH` across and `HEAD_HEIGHT` tall under a shaft; the tip at (0, 0). */
const HEAD_WIDTH = 0.44;
const HEAD_HEIGHT = 0.26;
const SHAFT_WIDTH = 0.18;
const HEIGHT = 0.52;
/** The world text's outline thickness, in tiles, so the arrow's outline matches the coin's at every zoom. */
export const MARKER_OUTLINE = CAP_HEIGHT * OUTLINE;
/** The coin's inner ring (`drawCoin`): its width and how far inside the edge, against the coin's radius. */
const RING_WIDTH = 0.12 * (CAP_HEIGHT / 2);
const RING_INSET = 0.26 * (CAP_HEIGHT / 2) - RING_WIDTH / 2;
/** Outline, face and ring sit this far apart along the view direction, so the layers never z-fight. */
const LAYER_GAP = 0.004;

type Outline = readonly Vector2[];

/** Counter-clockwise from the tip, x right, y up. */
const ARROW: Outline = [
  new Vector2(0, 0),
  new Vector2(HEAD_WIDTH / 2, HEAD_HEIGHT),
  new Vector2(SHAFT_WIDTH / 2, HEAD_HEIGHT),
  new Vector2(SHAFT_WIDTH / 2, HEIGHT),
  new Vector2(-SHAFT_WIDTH / 2, HEIGHT),
  new Vector2(-SHAFT_WIDTH / 2, HEAD_HEIGHT),
  new Vector2(-HEAD_WIDTH / 2, HEAD_HEIGHT),
];

/** The coin's face gradient (`drawCoin` in worldText.ts), top left to bottom right: [offset, colour]. */
const FACE_STOPS: readonly (readonly [number, Color])[] = [
  [0, new Color(0xfff1b8)],
  [0.45, new Color(PALETTE.gold)],
  [1, new Color(0xd99a1c)],
];

/**
 * `outline` moved `distance` outward (inward if negative), with mitred corners. Fine for this arrow at these
 * distances: no inset edge collapses, and the tip's miter stays short of a spike.
 */
function offset(outline: Outline, distance: number): Outline {
  const n = outline.length;
  return outline.map((point, i) => {
    const previous = outline[(i - 1 + n) % n] ?? point;
    const next = outline[(i + 1) % n] ?? point;
    // Outward normals of the edges into and out of `point`, for a counter-clockwise outline.
    const inNormal = new Vector2(point.y - previous.y, previous.x - point.x).normalize();
    const outNormal = new Vector2(next.y - point.y, point.x - next.x).normalize();
    const miter = inNormal.clone().add(outNormal).normalize();
    return point.clone().addScaledVector(miter, distance / miter.dot(inNormal));
  });
}

/** Triangles fanned from `centre`, which sees every corner of `outline`: the arrow's shaft base does. */
function fan(outline: Outline, centre: Vector2): Vector2[] {
  return outline.flatMap((point, i) => [centre, point, outline[(i + 1) % outline.length] ?? point]);
}

/** Quads between two outlines with matching corners, `inner` inside `outer`. */
function band(outer: Outline, inner: Outline): Vector2[] {
  const n = outer.length;
  return outer.flatMap((a, i) => {
    const b = outer[(i + 1) % n] ?? a;
    const c = inner[(i + 1) % n] ?? b;
    const d = inner[i] ?? a;
    return [a, b, c, a, c, d];
  });
}

/** The coin's gradient runs along its square's top-left to bottom-right diagonal; here, along the arrow's box. */
function faceColor(point: Vector2, out: Color): Color {
  const along = (point.x + HEAD_WIDTH / 2) / HEAD_WIDTH + (HEIGHT - point.y) / HEIGHT;
  const t = Math.min(Math.max(along / 2, 0), 1);
  for (let i = 1; i < FACE_STOPS.length; i++) {
    const [from, fromColor] = FACE_STOPS[i - 1] ?? [0, out];
    const [to, toColor] = FACE_STOPS[i] ?? [1, out];
    if (t <= to) return out.copy(fromColor).lerp(toColor, (t - from) / (to - from));
  }
  return out;
}

interface Layer {
  readonly triangles: readonly Vector2[];
  readonly depth: number;
  readonly color: (point: Vector2, out: Color) => Color;
}

function layerGeometry(layers: readonly Layer[]): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new Color();
  for (const layer of layers) {
    for (const point of layer.triangles) {
      positions.push(point.x, point.y, layer.depth);
      layer.color(point, color);
      colors.push(color.r, color.g, color.b);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}

const outlineColor = new Color(PALETTE.healthFrame);
const ringColor = new Color(PALETTE.goldDark);
const shaftBase = new Vector2(0, HEAD_HEIGHT);

// Back to front, each a little nearer the camera: the dark outline, the gradient face, the deep-gold ring.
const markerGeometry = layerGeometry([
  {
    triangles: fan(offset(ARROW, MARKER_OUTLINE), shaftBase),
    depth: -LAYER_GAP,
    color: (_point, out) => out.copy(outlineColor),
  },
  { triangles: fan(ARROW, shaftBase), depth: 0, color: faceColor },
  {
    triangles: band(offset(ARROW, -RING_INSET), offset(ARROW, -RING_INSET - RING_WIDTH)),
    depth: LAYER_GAP,
    color: (_point, out) => out.copy(ringColor),
  },
]).applyMatrix4(new Matrix4().makeRotationFromEuler(CAMERA_ROTATION));
markerGeometry.computeBoundingSphere();

/**
 * `marker.buildSite`: a gold down-arrow marking a tile something can be built on, painted like the world text's coin:
 * the coin's face gradient and deep-gold inner ring, and the text's dark outline (`MARKER_OUTLINE`). Flat like the
 * coin, and already turned to face the camera, so don't rotate it. The face's tip is at the origin, for render to
 * place just above the tile; the outline reaches a little below. ~0.5 tiles tall and 0.44 across, facing the camera.
 *
 * One mesh, no named parts: outline, face and ring merged into one vertex-coloured geometry, one draw call. Unlit and
 * out of the shadow pass, so it reads the same in sun and shadow. Every marker shares its geometry and material; an
 * instance owns nothing to dispose.
 */
export function createBuildSiteMarker(): Mesh {
  const marker = new Mesh(markerGeometry, MATERIALS.unlitParts);
  marker.name = 'marker.buildSite';
  marker.castShadow = false;
  marker.receiveShadow = false;
  return marker;
}

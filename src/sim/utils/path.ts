import { PATH_CORNER_RADIUS, type Point } from '../config.ts';

export interface PathSample {
  readonly x: number;
  readonly y: number;
  /** Tangent heading at the sample (see `Facing`), in (-π, π]. */
  readonly angle: number;
}

/** Sample spacing for `pathTiles`, in tiles. Under 1 so no tile a segment crosses is skipped. */
const TILE_SAMPLE_STEP = 0.25;

/** Turns flatter than this (radians) get no arc: the tangent offset would be ~0 anyway. */
const MIN_TURN = 1e-9;

/** Straight run from `start` to `end`, heading `angle`. */
export type LinePiece = {
  readonly kind: 'line';
  readonly start: Point;
  readonly end: Point;
  readonly angle: number;
  readonly length: number;
};

/** Circular arc around `centre`, entered heading `startAngle`, turning by `turn` (signed, clockwise positive). */
export type ArcPiece = {
  readonly kind: 'arc';
  readonly centre: Point;
  readonly radius: number;
  readonly startAngle: number;
  readonly turn: number;
  readonly length: number;
};

export type Piece = LinePiece | ArcPiece;

/**
 * A path's waypoints with its walked geometry, built once by `buildPath` so sampling doesn't rebuild it (#135).
 * Plain data, so it serializes with the world. Never edit the fields: build a new one from new waypoints.
 */
export type PathGeometry = {
  readonly waypoints: readonly Point[];
  /** Straight runs and corner arcs, in walking order. */
  readonly pieces: readonly Piece[];
  /** Walked length: straight runs plus corner arcs. */
  readonly length: number;
};

interface Segment {
  readonly a: Point;
  readonly b: Point;
  readonly angle: number;
  readonly length: number;
}

interface Corner {
  /** Distance from the waypoint back/forward to the arc's tangent points. */
  readonly offset: number;
  readonly arc: ArcPiece;
}

/** `angle` in (-π, π]. atan2 can return -π for a heading of π via sin's rounding; fold that back. */
function normalize(angle: number): number {
  const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/** Interpolating between endpoints (not start + heading · distance) keeps axis-aligned runs exactly on their axis. */
function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function toSegments(waypoints: readonly Point[]): Segment[] {
  const segments: Segment[] = [];
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1];
    const b = waypoints[i];
    if (a === undefined || b === undefined) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    segments.push({ a, b, angle: Math.atan2(b.y - a.y, b.x - a.x), length });
  }
  return segments;
}

/**
 * Arc tangent to both segments. Tangent points sit `radius · tan(|turn| / 2)` from the waypoint;
 * when that exceeds half of either segment it is clamped there and the radius shrinks to match,
 * so neighbouring arcs never overlap.
 */
function toCorner(incoming: Segment, outgoing: Segment, radius: number): Corner | undefined {
  const turn = normalize(outgoing.angle - incoming.angle);
  if (Math.abs(turn) < MIN_TURN) return undefined;
  // tan(θ/2) as sin θ / (1 + cos θ): the sim sticks to sin/cos/atan2/hypot (#43). A U-turn gives
  // Infinity, so r becomes 0 and the heading flips in place.
  const halfTan = Math.sin(Math.abs(turn)) / (1 + Math.cos(Math.abs(turn)));
  const offset = Math.min(radius * halfTan, incoming.length / 2, outgoing.length / 2);
  const r = offset / halfTan;
  const start = {
    x: incoming.b.x - Math.cos(incoming.angle) * offset,
    y: incoming.b.y - Math.sin(incoming.angle) * offset,
  };
  // Centre sits on the inside of the turn, perpendicular to the incoming heading.
  const side = Math.sign(turn);
  const centre = {
    x: start.x - Math.sin(incoming.angle) * side * r,
    y: start.y + Math.cos(incoming.angle) * side * r,
  };
  return { offset, arc: { kind: 'arc', centre, radius: r, startAngle: incoming.angle, turn, length: r * Math.abs(turn) } };
}

/** The path as alternating straight runs and corner arcs, in walking order. */
function toPieces(waypoints: readonly Point[], radius: number): Piece[] {
  const segments = toSegments(waypoints);
  const corners = segments.map((incoming, i) => {
    const outgoing = segments[i + 1];
    return outgoing === undefined ? undefined : toCorner(incoming, outgoing, radius);
  });

  const pieces: Piece[] = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === undefined) continue;
    const before = corners[i - 1]?.offset ?? 0;
    const corner = corners[i];
    const after = corner?.offset ?? 0;
    pieces.push({
      kind: 'line',
      start: lerpPoint(segment.a, segment.b, before / segment.length),
      end: lerpPoint(segment.a, segment.b, 1 - after / segment.length),
      angle: segment.angle,
      length: segment.length - before - after,
    });
    if (corner !== undefined) pieces.push(corner.arc);
  }
  return pieces;
}

function samplePiece(piece: Piece, distance: number): PathSample {
  if (piece.kind === 'line') {
    const { x, y } = lerpPoint(piece.start, piece.end, piece.length === 0 ? 0 : distance / piece.length);
    return { x, y, angle: piece.angle };
  }
  const heading = piece.startAngle + (piece.length === 0 ? 0 : (piece.turn * distance) / piece.length);
  // Centre-to-walker direction: the heading rotated a quarter turn away from the turn.
  const outward = heading - (Math.sign(piece.turn) * Math.PI) / 2;
  return {
    x: piece.centre.x + Math.cos(outward) * piece.radius,
    y: piece.centre.y + Math.sin(outward) * piece.radius,
    angle: normalize(heading),
  };
}

/**
 * The walked geometry of `waypoints`. Each interior waypoint is rounded with an arc of `radius` tiles tangent to both
 * segments, so position and heading change smoothly through corners.
 */
export function buildPath(waypoints: readonly Point[], radius: number = PATH_CORNER_RADIUS): PathGeometry {
  const pieces = toPieces(waypoints, radius);
  return { waypoints, pieces, length: pieces.reduce((sum, piece) => sum + piece.length, 0) };
}

/** Walked length of the path (see `buildPath`). Builds the geometry each call: hot paths read `PathGeometry.length`. */
export function pathLength(waypoints: readonly Point[], radius: number = PATH_CORNER_RADIUS): number {
  return buildPath(waypoints, radius).length;
}

/** The point `distance` tiles along the path, clamped to its ends. */
export function samplePath(path: PathGeometry, distance: number): PathSample {
  const [first] = path.waypoints;
  if (first === undefined) throw new Error('samplePath: the path has no waypoints');

  const { pieces } = path;
  const last = pieces.at(-1);
  if (last === undefined) return { x: first.x, y: first.y, angle: 0 };

  let remaining = Math.max(0, distance);
  for (const piece of pieces) {
    if (remaining <= piece.length) return samplePiece(piece, remaining);
    remaining -= piece.length;
  }
  return samplePiece(last, last.length);
}

/** Integer tile coordinates (tile `(x, y)` spans `[x, x+1) × [y, y+1)`) the path passes through, in walking order, without duplicates. */
export function pathTiles(waypoints: readonly Point[]): Point[] {
  const seen = new Set<string>();
  const tiles: Point[] = [];
  const visit = (px: number, py: number): void => {
    const x = Math.floor(px);
    const y = Math.floor(py);
    const key = `${x},${y}`;
    if (seen.has(key)) return;
    seen.add(key);
    tiles.push({ x, y });
  };

  const [first] = waypoints;
  if (first !== undefined) visit(first.x, first.y);
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1];
    const b = waypoints[i];
    if (a === undefined || b === undefined) continue;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / TILE_SAMPLE_STEP));
    for (let s = 1; s <= steps; s++) visit(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
  }
  return tiles;
}

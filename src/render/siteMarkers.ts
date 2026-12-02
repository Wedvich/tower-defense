import type { Object3D } from 'three';
import { selectBuildSites, type BuildKind, type Point, type WorldReader } from '../sim/index.ts';
import { toScene } from './coords.ts';
import { createModel } from './models/index.ts';

export const SITE_MARKER_ID = 'marker.buildSite';
/**
 * Height of the marker's origin (the arrow's tip) above its tile at the middle of the bob, in tiles. The ghost mine
 * under the cursor is ~1.05 tall; this keeps the tip ~0.3 above it, the lift art suggests, and still clear of it at the bob's lowest.
 */
export const SITE_MARKER_HEIGHT = 1.35;
/** How far a marker bobs above and below `SITE_MARKER_HEIGHT`, in tiles. */
export const SITE_MARKER_BOB = 0.15;
/** One full bob, in real seconds. */
export const SITE_MARKER_PERIOD = 1;

/** The marker's height above the ground at real time `seconds`. */
export function siteMarkerHeight(seconds: number): number {
  return SITE_MARKER_HEIGHT + SITE_MARKER_BOB * Math.sin((2 * Math.PI * seconds) / SITE_MARKER_PERIOD);
}

/**
 * `marker.buildSite` above every tile a mine can go on, while a mine is being placed. Bobs on real time, not game
 * time, so it still moves while paused: it's a placement aid, not part of the world. Markers are pooled: one is built
 * the first time a frame needs that many, and kept for later frames.
 */
export class SiteMarkers {
  private readonly parent: Object3D;
  private readonly pool: Object3D[] = [];
  private drawn: readonly Point[] = [];

  constructor(parent: Object3D) {
    this.parent = parent;
  }

  /** `placing` is what is being placed, null when nothing is; `realTime` is in seconds, from any fixed origin. */
  update(world: WorldReader, placing: BuildKind | null, realTime: number): void {
    const sites = placing === null ? [] : selectBuildSites(world, placing);
    const height = siteMarkerHeight(realTime);
    for (const [i, tile] of sites.entries()) {
      const marker = this.marker(i);
      if (marker.parent !== this.parent) this.parent.add(marker);
      toScene(tile.x + 0.5, tile.y + 0.5, height, marker.position);
    }
    for (let i = sites.length; i < this.pool.length; i++) this.pool[i]?.removeFromParent();
    this.drawn = sites;
  }

  /** The integer tiles markers were drawn at in the last `update`. */
  tiles(): readonly Point[] {
    return this.drawn;
  }

  /** Removes every marker, e.g. when a new world replaces the old one. Keeps the pool. */
  clear(): void {
    for (const marker of this.pool) marker.removeFromParent();
    this.drawn = [];
  }

  private marker(index: number): Object3D {
    const pooled = this.pool[index];
    if (pooled !== undefined) return pooled;
    const marker = createModel(SITE_MARKER_ID);
    this.pool.push(marker);
    return marker;
  }
}

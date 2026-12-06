import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, type Object3D, Vector3 } from 'three';
import { selectRegions, type WorldReader } from '../sim/index.ts';
import { toScene } from './coords.ts';

/**
 * Placeholder look set by plumbing (#569) for art to restyle: a pale band just inside the region's border, light
 * against the fog's dark blue-grey and neither gold (money) nor enemy red.
 */
const HIGHLIGHT_LOOK = { color: 0xdfe8ff, width: 0.3 } as const;

/** Raised a hair over the fog, which lies at ground level, so the band never fights it for depth. */
const LIFT = 0.01;

/**
 * The outline of the locked region the unlock panel offers (#569): one mesh, one draw call while shown, none while
 * hidden. Hidden when no region is offered and once the offered region is unlocked, whatever the panel shows then.
 * Render state only.
 */
export class RegionHighlight {
  private readonly parent: Object3D;
  private readonly material = new MeshBasicMaterial({
    name: 'regionHighlight',
    color: HIGHLIGHT_LOOK.color,
    // Drawn after the fog (renderOrder -2), which writes no depth, so the fog never blends over the band.
    transparent: true,
    depthWrite: false,
  });
  private mesh: Mesh | undefined;
  /** The bounds the mesh was built for, so it's rebuilt only when the offered region changes. */
  private key = '';

  constructor(parent: Object3D) {
    this.parent = parent;
  }

  /** Outlines `region`, an index into `selectMap().regions`, while it's locked; null hides it. */
  update(world: WorldReader, region: number | null): void {
    const bounds = region === null ? undefined : selectRegions(world)[region];
    if (bounds === undefined || bounds.unlocked) {
      this.hide();
      return;
    }
    const key = `${bounds.x},${bounds.y},${bounds.size}`;
    if (this.mesh === undefined || key !== this.key) {
      this.mesh?.geometry.dispose();
      this.mesh?.removeFromParent();
      this.mesh = new Mesh(frameGeometry(bounds.x, bounds.y, bounds.size, HIGHLIGHT_LOOK.width), this.material);
      this.mesh.name = 'regionHighlight';
      this.mesh.renderOrder = -1;
      this.key = key;
    }
    if (this.mesh.parent !== this.parent) this.parent.add(this.mesh);
  }

  hide(): void {
    this.mesh?.removeFromParent();
  }
}

/**
 * A flat square frame `width` tiles wide just inside the square at `(x, y)` of side `size`: four quads, wound
 * counter-clockwise seen from above. Inside, so all of it lies over the region's own fog.
 */
function frameGeometry(x: number, y: number, size: number, width: number): BufferGeometry {
  const x1 = x + size;
  const y1 = y + size;
  const positions: number[] = [];
  const corner = new Vector3();
  const quad = (ax: number, ay: number, bx: number, by: number): void => {
    for (const [px, py] of [[ax, ay], [ax, by], [bx, by], [ax, ay], [bx, by], [bx, ay]] as const) {
      positions.push(...toScene(px, py, LIFT, corner).toArray());
    }
  };
  quad(x, y, x1, y + width);
  quad(x, y1 - width, x1, y1);
  quad(x, y + width, x + width, y1 - width);
  quad(x1 - width, y + width, x1, y1 - width);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

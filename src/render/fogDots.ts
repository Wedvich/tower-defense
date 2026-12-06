import { DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';
import type { Point } from '../sim/index.ts';
import { toScene } from './coords.ts';
import { FOG_LOOK } from './models/index.ts';

/** Room for this many dots before the mesh first grows; it doubles when full and never shrinks. */
const START_CAPACITY = 64;

/**
 * A flat-shaded ball, not a disc on the ground: the camera looks down at an angle, so a disc would read as an ellipse
 * and a ball reads round at every zoom. Few segments: it is a few pixels across at most zooms.
 */
const SEGMENTS = { width: 12, height: 8 } as const;

/**
 * One red dot per enemy hidden in the fog (rendering.md, "Fog is flat scene geometry over locked ground"), at its drawn
 * position, all in one instanced draw call. `begin`, `add` per hidden enemy, `end`, every frame; with none added the
 * mesh is hidden, so a frame with nothing hidden draws nothing. Render state only.
 */
export class FogDots {
  /** Add to the scene once. */
  readonly object = new Group();
  private readonly geometry: SphereGeometry;
  private readonly material: MeshBasicMaterial;
  private mesh: InstancedMesh;
  private count = 0;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();

  constructor() {
    this.object.name = 'fogDots';
    const radius = FOG_LOOK.marker.size / 2;
    this.geometry = new SphereGeometry(radius, SEGMENTS.width, SEGMENTS.height);
    // Resting on the ground, so it never sinks into the fog drawn at ground level.
    this.geometry.translate(0, radius, 0);
    this.material = new MeshBasicMaterial({ color: FOG_LOOK.marker.color });
    // Drawn after the fog (renderOrder -2), which writes no depth, so the fog never blends over a dot.
    this.material.transparent = true;
    this.mesh = this.build(START_CAPACITY);
    this.object.add(this.mesh);
  }

  /** The dots drawn this frame, in sim ground points: read back from the instances, for tests. */
  get points(): Point[] {
    const points: Point[] = [];
    for (let i = 0; i < this.count; i++) {
      this.mesh.getMatrixAt(i, this.matrix);
      this.position.setFromMatrixPosition(this.matrix);
      points.push({ x: this.position.x, y: this.position.z });
    }
    return points;
  }

  /** Starts a frame: no dots until `add`. */
  begin(): void {
    this.count = 0;
  }

  /** A dot at sim ground point `(x, y)` this frame. */
  add(x: number, y: number): void {
    if (this.count === this.mesh.instanceMatrix.count) this.grow();
    this.matrix.makeTranslation(toScene(x, y, 0, this.position));
    this.mesh.setMatrixAt(this.count, this.matrix);
    this.count++;
  }

  /** Ends a frame: draws the dots added since `begin`, and nothing when there are none. */
  end(): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, this.count * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }

  private build(capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(this.geometry, this.material, capacity);
    mesh.name = 'fog.dots';
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.renderOrder = -1;
    // Dots spread over the whole map; the GPU clips those off screen, and there is no bounding sphere to keep.
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.count = 0;
    mesh.visible = false;
    return mesh;
  }

  /** Twice the room, keeping this frame's dots so far. Frees the old mesh's instance buffer, not the shared geometry. */
  private grow(): void {
    const old = this.mesh;
    const mesh = this.build(old.instanceMatrix.count * 2);
    mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    this.object.remove(old);
    old.dispose();
    this.object.add(mesh);
    this.mesh = mesh;
  }
}

import { type Object3D, Vector3 } from 'three';
import {
  selectBuild,
  selectSelection,
  Tower,
  type BuildKind,
  type BuildView,
  type Entity,
  type Point,
  type SelectionView,
  type TowerTypeName,
  type WorldReader,
} from '../sim/index.ts';
import { toScene } from './coords.ts';
import { createModel, setLook, type Look } from './models/index.ts';
import { RegionHighlight } from './regionHighlight.ts';

/**
 * UI view state drawn on top of the world. Declared here, not imported from the UI, so render and UI never import
 * each other; `main.ts` checks the UI's `InputView` against it.
 */
export interface Overlay {
  readonly hovered: Entity | null;
  /** `kind` picks what the ghost draws, tower when absent; for a tower, `tower` its type, basic when absent. */
  readonly ghost: {
    readonly tile: Point;
    readonly valid: boolean;
    readonly kind?: BuildKind;
    readonly tower?: TowerTypeName;
  } | null;
  /** What is being placed, cursor on the map or not; null when nothing is. The ghost is null off the map, so can't tell. */
  readonly placing: BuildKind | null;
  /** The region the unlock panel offers, as an index into `selectMap().regions`; null or absent while it's closed. */
  readonly region?: number | null;
  /** An upgrade's range the selection panel previews; drawn as a second ring only while `entity` is selected. */
  readonly rangePreview?: { readonly entity: Entity; readonly range: number } | null;
}

/** The entities with a hover or selection look this frame. */
export interface Looked {
  readonly hovered: Entity | null;
  readonly selection: SelectionView | null;
}

/**
 * Who gets a hover or selection look: placing wins, so while a ghost shows nothing does. `OverlayView` draws the looks
 * from it and `WorldView` keeps those enemies out of the instances, so the two always agree.
 */
export function lookedAt(world: WorldReader, overlay: Overlay): Looked {
  if (overlay.ghost !== null) return { hovered: null, selection: null };
  return { hovered: overlay.hovered, selection: selectSelection(world) };
}

/** `indicator.tile` and `indicator.range` around a tower-to-be: the ghost under the cursor, or a pending tower. */
class Footprint {
  private readonly parent: Object3D;
  private tile: Object3D | undefined;
  private range: Object3D | undefined;
  private readonly target = new Vector3();

  constructor(parent: Object3D) {
    this.parent = parent;
  }

  /** Centred on integer `tile`; the circle has radius `range`, and a range of 0 (a gold mine) draws none. */
  show(tile: Point, range: number, look: 'ghost' | 'blocked'): void {
    this.tile ??= createModel('indicator.tile');
    const centre = toScene(tile.x + 0.5, tile.y + 0.5, 0, this.target);
    this.place(this.tile, centre, look);
    if (range <= 0) {
      this.range?.removeFromParent();
      return;
    }
    this.range ??= createModel('indicator.range');
    this.place(this.range, centre, look);
    // Unit radius; scaled in the ground plane only, so its lift above the ground stays put.
    this.range.scale.set(range, 1, range);
  }

  private place(object: Object3D, centre: Vector3, look: 'ghost' | 'blocked'): void {
    if (object.parent !== this.parent) this.parent.add(object);
    object.position.copy(centre);
    setLook(object, look);
  }

  hide(): void {
    this.tile?.removeFromParent();
    this.range?.removeFromParent();
  }
}

/**
 * Drawn over the entity objects: hover and selection looks, `indicator.range` around the selected tower and a second
 * one with the `upgrade` look at the range of an upgrade the panel previews, the placement ghost with its footprint, a pending tower's ghost
 * look and footprint, and the outline of the region the unlock panel offers. Placing wins: while a ghost shows, no tower gets a hover or selection look. Reads the world and
 * the overlay; holds only scene objects.
 */
export class OverlayView {
  private readonly parent: Object3D;
  /** Objects given a look other than `'none'` last frame, keyed by object so a replaced model is reset too. */
  private looks = new Map<Object3D, Look>();
  /** Built on first selection and kept, so selecting again doesn't rebuild it. */
  private range: Object3D | undefined;
  /** The previewed upgrade's ring: a second `indicator.range`, built once and kept like `range`. */
  private previewRange: Object3D | undefined;
  /** The ghost tower and the asset it was built from; rebuilt only when the asset changes. */
  private ghost: { readonly object: Object3D; readonly assetId: string } | undefined;
  private readonly ghostFootprint: Footprint;
  private readonly pendingFootprint: Footprint;
  private readonly regionHighlight: RegionHighlight;
  private readonly target = new Vector3();

  constructor(parent: Object3D) {
    this.parent = parent;
    this.ghostFootprint = new Footprint(parent);
    this.pendingFootprint = new Footprint(parent);
    this.regionHighlight = new RegionHighlight(parent);
  }

  /** `objectFor` answers with the objects synced this frame, so call this after `EntitySync.update`. */
  update(world: WorldReader, overlay: Overlay, objectFor: (entity: Entity) => Object3D | undefined): void {
    const build = selectBuild(world, overlay.ghost?.kind, overlay.ghost?.tower);
    const looked = lookedAt(world, overlay);
    const { selection } = looked;
    const next = new Map<Object3D, Look>();
    const hovered = looked.hovered === null ? undefined : objectFor(looked.hovered);
    if (hovered !== undefined) next.set(hovered, 'hover');
    // Set after hover, so a hovered selected entity shows 'selected'.
    const selected = selection === null ? undefined : objectFor(selection.entity);
    if (selected !== undefined) next.set(selected, 'selected');
    const pending = build.pending === null ? undefined : objectFor(build.pending.entity);
    if (pending !== undefined) next.set(pending, 'ghost');
    this.applyLooks(next);

    this.drawSelectionRange(selection, overlay.rangePreview ?? null);
    this.drawGhost(overlay.ghost, build);
    // The pending tower's own range, not what placing builds: the two differ once there is more than one tower type.
    const pendingRange = build.pending === null ? undefined : world.get(build.pending.entity, Tower)?.range;
    if (build.pending === null || pendingRange === undefined) this.pendingFootprint.hide();
    else this.pendingFootprint.show(build.pending.tile, pendingRange, 'ghost');
    this.regionHighlight.update(world, overlay.region ?? null);
  }

  /** Resets every look and removes everything drawn, e.g. when a new world replaces the old one. */
  clear(): void {
    this.applyLooks(new Map());
    this.drawSelectionRange(null, null);
    this.drawGhost(null, null);
    this.pendingFootprint.hide();
    this.regionHighlight.hide();
  }

  private applyLooks(next: Map<Object3D, Look>): void {
    for (const object of this.looks.keys()) {
      if (!next.has(object)) setLook(object, 'none');
    }
    for (const [object, look] of next) setLook(object, look);
    this.looks = next;
  }

  /** A preview naming any entity but the selected one is stale, e.g. from a frame before the selection changed. */
  private drawSelectionRange(
    selection: SelectionView | null,
    preview: NonNullable<Overlay['rangePreview']> | null,
  ): void {
    const range = selection?.range ?? null;
    if (selection === null || range === null) {
      this.range?.removeFromParent();
      this.previewRange?.removeFromParent();
      return;
    }
    const centre = toScene(selection.x, selection.y, 0, this.target);
    this.range ??= createModel('indicator.range');
    this.placeRing(this.range, centre, range);
    if (preview === null || preview.entity !== selection.entity) {
      this.previewRange?.removeFromParent();
      return;
    }
    if (this.previewRange === undefined) {
      this.previewRange = createModel('indicator.range');
      // Gold and dashed, so it stands apart from today's ring as what the upgrade gives.
      setLook(this.previewRange, 'upgrade');
    }
    this.placeRing(this.previewRange, centre, preview.range);
  }

  private placeRing(ring: Object3D, centre: Vector3, range: number): void {
    if (ring.parent !== this.parent) this.parent.add(ring);
    ring.position.copy(centre);
    ring.scale.set(range, 1, range);
  }

  private drawGhost(ghost: Overlay['ghost'], build: BuildView | null): void {
    if (ghost === null || build === null) {
      this.ghost?.object.removeFromParent();
      this.ghostFootprint.hide();
      return;
    }
    if (this.ghost?.assetId !== build.assetId) {
      this.ghost?.object.removeFromParent();
      this.ghost = { object: createModel(build.assetId), assetId: build.assetId };
    }
    const { object } = this.ghost;
    const look = ghost.valid ? 'ghost' : 'blocked';
    if (object.parent !== this.parent) this.parent.add(object);
    object.position.copy(toScene(ghost.tile.x + 0.5, ghost.tile.y + 0.5, 0, this.target));
    setLook(object, look);
    this.ghostFootprint.show(ghost.tile, build.range, look);
  }
}

import { type Object3D, Vector3 } from 'three';
import { selectSelection, type Entity, type Point, type WorldReader } from '../sim/index.ts';
import { toScene } from './coords.ts';
import { createModel, setLook, type Look } from './models/index.ts';

/**
 * UI view state drawn on top of the world. Declared here, not imported from the UI, so render and UI never import
 * each other; `main.ts` checks the UI's `InputView` against it.
 */
export interface Overlay {
  readonly hovered: Entity | null;
  readonly ghost: { readonly tile: Point; readonly valid: boolean } | null;
}

/**
 * Hover and selection drawn over the entity objects: looks via `setLook`, and `indicator.range` around the selected
 * tower. Reads the world and the overlay; holds only scene objects.
 */
export class OverlayView {
  private readonly parent: Object3D;
  /** Objects given a look other than `'none'` last frame, keyed by object so a replaced model is reset too. */
  private looks = new Map<Object3D, Look>();
  /** Built on first selection and kept, so selecting again doesn't rebuild it. */
  private range: Object3D | undefined;
  private readonly target = new Vector3();

  constructor(parent: Object3D) {
    this.parent = parent;
  }

  /** `objectFor` answers with the objects synced this frame, so call this after `EntitySync.update`. */
  update(world: WorldReader, overlay: Overlay, objectFor: (entity: Entity) => Object3D | undefined): void {
    const selection = selectSelection(world);
    const next = new Map<Object3D, Look>();
    const hovered = overlay.hovered === null ? undefined : objectFor(overlay.hovered);
    if (hovered !== undefined) next.set(hovered, 'hover');
    // Set after hover, so a hovered selected entity shows 'selected'.
    const selected = selection === null ? undefined : objectFor(selection.entity);
    if (selected !== undefined) next.set(selected, 'selected');
    this.applyLooks(next);

    if (selection === null || selection.range === null) {
      this.hideRange();
      return;
    }
    const range = this.rangeIndicator();
    range.position.copy(toScene(selection.x, selection.y, 0, this.target));
    // Unit radius; scaled in the ground plane only, so its lift above the ground stays put.
    range.scale.set(selection.range, 1, selection.range);
  }

  /** Resets every look and removes the range circle, e.g. when a new world replaces the old one. */
  clear(): void {
    this.applyLooks(new Map());
    this.hideRange();
  }

  private applyLooks(next: Map<Object3D, Look>): void {
    for (const object of this.looks.keys()) {
      if (!next.has(object)) setLook(object, 'none');
    }
    for (const [object, look] of next) setLook(object, look);
    this.looks = next;
  }

  private rangeIndicator(): Object3D {
    this.range ??= createModel('indicator.range');
    if (this.range.parent !== this.parent) this.parent.add(this.range);
    return this.range;
  }

  private hideRange(): void {
    this.range?.removeFromParent();
  }
}

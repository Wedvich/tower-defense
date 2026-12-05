import { AmbientLight, Color, type Object3D, PCFShadowMap, Scene, WebGLRenderer } from 'three';
import { selectMap, type Entity, type Point, type WorldReader } from '../sim/index.ts';
import { createIsoCamera } from './camera.ts';
import { groundAt, pickAt, projectTo, type ClientPoint, type Pick } from './pick.ts';
import { wantsAntialias } from './softwareGl.ts';
import { aimSun, createSun } from './sun.ts';
import { WorldView, type RenderFrame } from './worldView.ts';

const BACKGROUND = 0x101218;
const MAX_PIXEL_RATIO = 2;

export interface Renderer {
  readonly canvas: HTMLCanvasElement;
  /**
   * Draws the world once and passes the frame's events to effects. A different world than
   * last time (restart) first drops everything that belonged to the old one.
   */
  render(world: WorldReader, frame: RenderFrame): void;
  /** Read-only: picks against the world and objects drawn last frame. */
  pick(clientX: number, clientY: number): Pick;
  /** Sim ground point → client pixels, as drawn last frame. For the debug hook, so Playwright can click tiles and towers. */
  project(x: number, y: number, elevation?: number): ClientPoint;
  /**
   * Read-only: the ground point under a client pixel, in sim tiles, using the camera of the last drawn frame. Not
   * bounded by the map. Null before the first frame.
   */
  groundAt(clientX: number, clientY: number): Point | null;
  /** Read-only: the integer tiles `marker.buildSite` was drawn at last frame; empty when none were. */
  siteMarkers(): readonly Point[];
  dispose(): void;
}

/** Mounts a canvas in `container` and keeps it sized to the container. */
export function createRenderer(container: HTMLElement): Renderer {
  const renderer = new WebGLRenderer({ antialias: wantsAntialias() });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  container.append(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color(BACKGROUND);
  scene.add(new AmbientLight(0xffffff, 1.2));
  const sun = createSun();
  scene.add(sun, sun.target);

  const iso = createIsoCamera();
  const view = new WorldView(scene);
  let viewport = { width: 1, height: 1 };

  // The camera changes only in `render`, so the read-only queries always see the camera of the last drawn frame.
  const resize = (): void => {
    const { clientWidth: width, clientHeight: height } = container;
    renderer.setSize(width, height);
    viewport = { width, height };
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  /** The world drawn last frame, which `pick` reads; none before the first frame. */
  let drawn: WorldReader | undefined;
  const objectFor = (entity: Entity): Object3D | undefined => view.sync.objectFor(entity);

  return {
    canvas: renderer.domElement,
    render(world, frame) {
      if (world !== drawn) {
        const { regions, start } = selectMap(world);
        const core = regions[start]?.core;
        if (core !== undefined) iso.fit(core.size);
      }
      iso.apply(frame.view, viewport.width, viewport.height);
      aimSun(sun, iso.camera, frame.view.center);
      view.update(world, frame);
      view.cull(iso.camera);
      renderer.render(scene, iso.camera);
      drawn = world;
    },
    pick(clientX, clientY) {
      if (drawn === undefined) return { entity: null, tile: null };
      const rect = renderer.domElement.getBoundingClientRect();
      return pickAt(drawn, objectFor, iso.camera, rect, { clientX, clientY }, (ray) => view.instances.raycast(ray));
    },
    project(x, y, elevation = 0) {
      return projectTo(iso.camera, renderer.domElement.getBoundingClientRect(), x, y, elevation);
    },
    groundAt(clientX, clientY) {
      if (drawn === undefined) return null;
      return groundAt(iso.camera, renderer.domElement.getBoundingClientRect(), { clientX, clientY });
    },
    siteMarkers: () => view.siteMarkers.tiles(),
    dispose() {
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

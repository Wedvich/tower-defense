import { AmbientLight, Color, DirectionalLight, type Object3D, PCFShadowMap, Scene, WebGLRenderer } from 'three';
import { selectMap, type Entity, type WorldReader } from '../sim/index.ts';
import { createIsoCamera, type GroundRect } from './camera.ts';
import { toScene } from './coords.ts';
import { pickAt, projectTo, type ClientPoint, type Pick } from './pick.ts';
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
  /** Sim ground point → client pixels. For the debug hook, so Playwright can click tiles and towers. */
  project(x: number, y: number, elevation?: number): ClientPoint;
  dispose(): void;
}

/** Mounts a canvas in `container` and keeps it sized to the container. */
export function createRenderer(container: HTMLElement): Renderer {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  container.append(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color(BACKGROUND);
  scene.add(new AmbientLight(0xffffff, 1.2));
  const sun = createSun();
  scene.add(sun, sun.target);

  // Placeholder until the first world: each world reframes on the start region's core.
  const iso = createIsoCamera(1, 1);
  const view = new WorldView(scene);

  const resize = (): void => {
    const { clientWidth: width, clientHeight: height } = container;
    renderer.setSize(width, height);
    iso.resize(width, height);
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
        if (core !== undefined) {
          const area = { x: core.x, y: core.y, width: core.size, height: core.size };
          iso.frame(area);
          aimSun(sun, area);
        }
      }
      view.update(world, frame);
      renderer.render(scene, iso.camera);
      drawn = world;
    },
    pick(clientX, clientY) {
      if (drawn === undefined) return { entity: null, tile: null };
      return pickAt(drawn, objectFor, iso.camera, renderer.domElement.getBoundingClientRect(), { clientX, clientY });
    },
    project(x, y, elevation = 0) {
      return projectTo(iso.camera, renderer.domElement.getBoundingClientRect(), x, y, elevation);
    },
    dispose() {
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/** Sun position from the centre of the area it lights, in tiles: high, from the north-west. */
const SUN_OFFSET = { x: -6, y: -4, height: 14 } as const;
/** Half the side of the sun's shadow box, in tiles: covers a region's core with room to spare. */
const SHADOW_REACH = 16;

function createSun(): DirectionalLight {
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -SHADOW_REACH;
  sun.shadow.camera.right = SHADOW_REACH;
  sun.shadow.camera.top = SHADOW_REACH;
  sun.shadow.camera.bottom = -SHADOW_REACH;
  sun.shadow.camera.far = 50;
  return sun;
}

/** Points the sun, and so its shadow box, at the centre of `area`. The camera task makes it follow the view instead. */
function aimSun(sun: DirectionalLight, { x, y, width, height }: GroundRect): void {
  const cx = x + width / 2;
  const cy = y + height / 2;
  toScene(cx + SUN_OFFSET.x, cy + SUN_OFFSET.y, SUN_OFFSET.height, sun.position);
  toScene(cx, cy, 0, sun.target.position);
}

import {
  AmbientLight,
  Color,
  DirectionalLight,
  type Object3D,
  type OrthographicCamera,
  PCFShadowMap,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { selectMap, type Entity, type Point, type WorldReader } from '../sim/index.ts';
import { CAMERA_YAW, createIsoCamera } from './camera.ts';
import { toScene } from './coords.ts';
import { groundAt, groundAtNdc, pickAt, projectTo, type ClientPoint, type Pick } from './pick.ts';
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
    groundAt(clientX, clientY) {
      if (drawn === undefined) return null;
      return groundAt(iso.camera, renderer.domElement.getBoundingClientRect(), { clientX, clientY });
    },
    dispose() {
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/** Sun position from the centre of the view, in tiles: high, from the north-west. */
const SUN_OFFSET = { x: -6, y: -4, height: 14 } as const;
const SHADOW_MAP_SIZE = 2048;
/** Ground beyond the screen edge the shadow box also covers, in tiles, so casters just off screen still shade it. */
const SHADOW_PAD = 1.5;
/**
 * The ground direction that points up the screen. The shadow camera uses it as its up, so its box lines up with the
 * visible ground and wastes few texels.
 */
const SCREEN_UP = new Vector3(-Math.sin(CAMERA_YAW), 0, -Math.cos(CAMERA_YAW));

function createSun(): DirectionalLight {
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sun.shadow.camera.far = 50;
  sun.shadow.camera.up.copy(SCREEN_UP);
  return sun;
}

const corner = new Vector3();
const axis = new Vector3();

/**
 * Points the sun at `center` and fits its shadow box to the ground `camera` shows, so shadows stay as sharp at any
 * map size and follow the view. The box moves in whole shadow texels, so shadow edges don't shimmer while panning.
 */
function aimSun(sun: DirectionalLight, camera: OrthographicCamera, center: Point): void {
  const shadow = sun.shadow.camera;
  toScene(center.x, center.y, 0, sun.target.position);
  toScene(center.x + SUN_OFFSET.x, center.y + SUN_OFFSET.y, SUN_OFFSET.height, sun.position);
  shadow.position.copy(sun.position);
  shadow.lookAt(sun.target.position);
  shadow.updateMatrixWorld();

  // The visible ground is symmetric about the target, so the box is too.
  let halfWidth = 0;
  let halfHeight = 0;
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const ground = groundAtNdc(camera, x, y);
    if (ground === null) continue;
    toScene(ground.x, ground.y, 0, corner).applyMatrix4(shadow.matrixWorldInverse);
    halfWidth = Math.max(halfWidth, Math.abs(corner.x));
    halfHeight = Math.max(halfHeight, Math.abs(corner.y));
  }
  halfWidth += SHADOW_PAD;
  halfHeight += SHADOW_PAD;
  shadow.left = -halfWidth;
  shadow.right = halfWidth;
  shadow.top = halfHeight;
  shadow.bottom = -halfHeight;
  shadow.updateProjectionMatrix();

  // Snap the target to the shadow map's texel grid in light space; sun and target move together, so the light's
  // direction stays put.
  for (const [column, half] of [[0, halfWidth], [1, halfHeight]] as const) {
    axis.setFromMatrixColumn(shadow.matrixWorld, column);
    const texel = (2 * half) / SHADOW_MAP_SIZE;
    const along = sun.target.position.dot(axis);
    const offset = along - Math.round(along / texel) * texel;
    axis.multiplyScalar(-offset);
    sun.target.position.add(axis);
    sun.position.add(axis);
  }
}

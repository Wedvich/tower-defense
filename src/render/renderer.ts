import {
  AmbientLight,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { MAP_HEIGHT, MAP_WIDTH, selectPath, type WorldReader } from '../sim/index.ts';
import { createIsoCamera } from './camera.ts';
import { toScene } from './coords.ts';
import { createPathTiles } from './path.ts';
import { EntitySync } from './sync.ts';

const BACKGROUND = 0x101218;
const GROUND_COLOR = 0x5d7a46;
const MAX_PIXEL_RATIO = 2;
/** Keeps grid lines above the ground plane to avoid z-fighting. */
const GRID_LIFT = 0.002;

export interface Renderer {
  readonly canvas: HTMLCanvasElement;
  /** Draws the world once; `alpha` interpolates between the last two ticks. */
  render(world: WorldReader, alpha: number): void;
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
  addGround(scene);
  addLights(scene);

  const iso = createIsoCamera(MAP_WIDTH, MAP_HEIGHT);
  const sync = new EntitySync(scene);
  // Built from the first world rendered; the path is fixed for a game, and restart is out of scope for the MVP.
  let pathBuilt = false;

  const resize = (): void => {
    const { clientWidth: width, clientHeight: height } = container;
    renderer.setSize(width, height);
    iso.resize(width, height);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  return {
    canvas: renderer.domElement,
    render(world, alpha) {
      if (!pathBuilt) {
        scene.add(createPathTiles(selectPath(world).tiles));
        pathBuilt = true;
      }
      sync.update(world, alpha);
      renderer.render(scene, iso.camera);
    },
    dispose() {
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

function addGround(scene: Scene): void {
  const ground = new Mesh(
    new PlaneGeometry(MAP_WIDTH, MAP_HEIGHT).rotateX(-Math.PI / 2),
    new MeshStandardMaterial({ color: GROUND_COLOR }),
  );
  toScene(MAP_WIDTH / 2, MAP_HEIGHT / 2, 0, ground.position);
  ground.receiveShadow = true;
  scene.add(ground);

  // One line per tile edge; GridHelper is square-only.
  const points: number[] = [];
  const edge = new Vector3();
  const pushLine = (x1: number, y1: number, x2: number, y2: number): void => {
    points.push(...toScene(x1, y1, GRID_LIFT, edge).toArray(), ...toScene(x2, y2, GRID_LIFT, edge).toArray());
  };
  for (let x = 0; x <= MAP_WIDTH; x++) pushLine(x, 0, x, MAP_HEIGHT);
  for (let y = 0; y <= MAP_HEIGHT; y++) pushLine(0, y, MAP_WIDTH, y);
  const grid = new LineSegments(
    new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3)),
    new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.15 }),
  );
  scene.add(grid);
}

function addLights(scene: Scene): void {
  scene.add(new AmbientLight(0xffffff, 1.2));

  const sun = new DirectionalLight(0xffffff, 2.2);
  toScene(MAP_WIDTH / 2 - 6, MAP_HEIGHT / 2 - 4, 14, sun.position);
  toScene(MAP_WIDTH / 2, MAP_HEIGHT / 2, 0, sun.target.position);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const reach = Math.max(MAP_WIDTH, MAP_HEIGHT);
  sun.shadow.camera.left = -reach;
  sun.shadow.camera.right = reach;
  sun.shadow.camera.top = reach;
  sun.shadow.camera.bottom = -reach;
  sun.shadow.camera.far = 50;
  scene.add(sun, sun.target);
}

/**
 * The minimap (docs/ARCHITECTURE.md, "Minimap"): the whole map as a Canvas 2D in the lower left, with fog over locked
 * regions, enemy, tower and mine dots on top of it, the crater marked, the camera's view outlined, a ring where a lane
 * opens or the volcano erupts, a new lane's road pulsing while the HUD announces it, and click or drag to look there. It draws in the view's own iso projection, so the map is the same diamond as on screen. It knows the camera's pitch only as the
 * number `main.ts` passes.
 */
import {
  CRATER_SIZE,
  MINIMAP_DOT_KINDS,
  selectMap,
  selectMinimapDots,
  selectRegions,
  type GameEvent,
  type MapView,
  type MinimapDotKind,
  type Point,
  type RegionStateView,
  type TerrainKind,
  type WorldReader,
} from '../sim/index.ts';
import type { CanvasRect } from './camera.ts';
import { LANE_OPENED_SECONDS } from './lane-opened.ts';
import { createMinimapPings, PING_KINDS, type PingKind, type PingView } from './minimap-pings.ts';

export interface MinimapOptions {
  /** Render's `groundAt`: unbounded ground point under a client pixel, as last drawn; null before the first frame. */
  readonly groundAt: (clientX: number, clientY: number) => Point | null;
  /** The camera controller's `lookAt`: centres the view on a ground point. The point is reused; copy it to keep it. */
  readonly lookAt: (point: Point) => void;
  /** The game canvas's client rect, whose corners the view outline is. */
  readonly viewport: () => CanvasRect;
  /** The camera's tilt below the horizon, in radians. */
  readonly pitch: number;
}

/** What the minimap needs from the frame besides the world. */
export interface MinimapFrame {
  /** The frame's events, read only: each `laneOpened` and `volcanoErupted` starts a ping, and a `laneOpened` the pulse. */
  readonly events: readonly GameEvent[];
  /** Real time in seconds, which pings age by, so they fade while the game is paused too. */
  readonly realTime: number;
}

export interface Minimap {
  /**
   * Carries `data-pings`, the number of live pings, per kind `data-pings-lane` and `data-pings-eruption`,
   * `data-fog-regions`, the number of locked regions the fog layer covers, and `data-pulse-lane`, the index of the lane
   * whose road pulses, empty while none does.
   */
  readonly element: HTMLCanvasElement;
  /**
   * Once per frame, after render: redraws the terrain, with the fog over locked regions, when `world` has a new map or
   * the unlocked set changes, then draws it, the new lane's pulse, the crater, the dots, the view outline and the pings,
   * in that order.
   */
  update(world: WorldReader, frame: MinimapFrame): void;
  dispose(): void;
}

/** Blank space around the map's diamond, in CSS px, so corner dots aren't cut off. */
const INSET = 4;
/** Half a dot's side, in CSS px, by `MINIMAP_DOT_KINDS` value. Buildings sit larger than the enemies walking past them. */
const DOT_RADIUS = [1, 1.5, 1.5] as const satisfies Record<MinimapDotKind, number>;
const PRIMARY_BUTTON = 0;
/** A ping's radius across the ground, in CSS px, as it starts and as it ends, by kind. An eruption rings the crater wider. */
const PING_RADIUS_START = [3, 4] as const satisfies Record<PingKind, number>;
const PING_RADIUS_END = [14, 26] as const satisfies Record<PingKind, number>;
/** `data-*` keys of the per-kind live counts, by kind. */
const PING_COUNT_KEY = ['pingsLane', 'pingsEruption'] as const satisfies Record<PingKind, string>;
/** One bright-to-dim-to-bright cycle of the new lane's pulse, in real seconds. */
const PULSE_PERIOD = 1;
/** The pulse's opacity at its dimmest; it starts, and peaks, at 1. */
const PULSE_MIN_ALPHA = 0.25;

/** Mutable on purpose: the projection writes into a caller's scratch point so a frame allocates nothing. */
export interface MutablePoint {
  x: number;
  y: number;
}

/**
 * Tiles to minimap CSS pixels and back, in the view's iso projection: ground turned 45° so the map's (0, 0) corner is
 * on top, then squashed vertically by `sin(pitch)`. Pure 2D math, so the UI needs nothing from render.
 */
export interface MinimapProjection {
  /** Minimap size in CSS px; the height follows from the width and the pitch. */
  readonly width: number;
  readonly height: number;
  /** Tile coordinates to minimap pixels: `[a, b, c, d, e, f]` as `CanvasRenderingContext2D.setTransform` takes them. */
  readonly transform: readonly [number, number, number, number, number, number];
  toMinimap(x: number, y: number, out: MutablePoint): MutablePoint;
  toTile(px: number, py: number, out: MutablePoint): MutablePoint;
}

/** The projection for a `mapWidth` × `mapHeight` tile map drawn `width` CSS px wide. */
export function minimapProjection(mapWidth: number, mapHeight: number, pitch: number, width: number): MinimapProjection {
  // Ground x − y spans [−mapHeight, mapWidth] across the width; x + y spans [0, mapWidth + mapHeight] down the height.
  const k = (width - 2 * INSET) / (mapWidth + mapHeight);
  const squash = Math.sin(pitch);
  const ky = k * squash;
  return {
    width,
    height: 2 * INSET + k * (mapWidth + mapHeight) * squash,
    transform: [k, ky, -k, ky, INSET + k * mapHeight, INSET],
    toMinimap(x, y, out) {
      out.x = INSET + k * (x - y + mapHeight);
      out.y = INSET + ky * (x + y);
      return out;
    },
    toTile(px, py, out) {
      const difference = (px - INSET) / k - mapHeight;
      const sum = (py - INSET) / ky;
      out.x = (sum + difference) / 2;
      out.y = (sum - difference) / 2;
      return out;
    },
  };
}

interface Colors {
  readonly enemy: string;
  readonly tower: string;
  readonly mine: string;
  readonly view: string;
  /** By `PingKind`. */
  readonly ping: Readonly<Record<PingKind, string>>;
  readonly crater: string;
  readonly craterLava: string;
  readonly lanePulse: string;
}

/** Draws the minimap into a new `.ui-interactive` canvas appended to `root`. */
export function createMinimap(root: HTMLElement, { groundAt, lookAt, viewport, pitch }: MinimapOptions): Minimap {
  const canvas = document.createElement('canvas');
  canvas.className = 'minimap ui-interactive';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Minimap');
  canvas.dataset['pings'] = '0';
  for (const key of PING_COUNT_KEY) canvas.dataset[key] = '0';
  canvas.dataset['fogRegions'] = '0';
  canvas.dataset['pulseLane'] = '';
  root.append(canvas);
  // Software-drawn from the first frame. Chrome moves a GPU canvas to software after a few `getImageData` reads, and the
  // two round the map's anti-aliased edge differently, so the same frame could draw differently before and after
  // (seen in CI on macOS, #458). A canvas this small costs little to draw in software.
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const listeners = new AbortController();
  const { signal } = listeners;

  const dots: number[] = [];
  const scratch: MutablePoint = { x: 0, y: 0 };
  const pings = createMinimapPings();
  const ping: PingView = { x: 0, y: 0, progress: 0, kind: PING_KINDS.lane };
  const squash = Math.sin(pitch);
  let map: MapView | null = null;
  let terrain: HTMLCanvasElement | null = null;
  /** Locked regions as of the last unlock, a new world or a new map; null until the first frame reads them. */
  let regions: readonly RegionStateView[] | null = null;
  let regionsWorld: WorldReader | null = null;
  /** Set when `regions` changed: the terrain image, which holds the fog, is redrawn on the next drawn frame. */
  let fogStale = true;
  let colors: Colors | null = null;
  let projection: MinimapProjection | null = null;
  let pixelRatio = 0;
  /** Set when the window resizes, since the width is in `vw`; reading the rect every frame would force layout. */
  let resized = true;
  let dragging = false;
  /**
   * The road of the lane that opened last, for `LANE_OPENED_SECONDS` of real time from `pulseStart`, as the HUD shows its
   * line (#595); null otherwise. The map view's own array, so tracking it allocates nothing.
   */
  let pulseTiles: readonly Point[] | null = null;
  let pulseStart = 0;
  let pulseWorld: WorldReader | null = null;

  /** A new projection, canvas size and backing store when the map, the CSS width or the device pixel ratio changes. */
  function fit(next: MapView, newMap: boolean): MinimapProjection {
    const ratio = window.devicePixelRatio || 1;
    if (projection !== null && !newMap && !resized && ratio === pixelRatio) return projection;
    resized = false;
    pixelRatio = ratio;
    // The rect's fractional width, not the rounded `clientWidth`, so `look()` maps clicks with this same projection.
    const fitted = minimapProjection(next.width, next.height, pitch, canvas.getBoundingClientRect().width);
    const height = `${fitted.height}px`;
    if (canvas.style.height !== height) canvas.style.height = height;
    canvas.width = Math.round(fitted.width * ratio);
    canvas.height = Math.round(fitted.height * ratio);
    projection = fitted;
    return fitted;
  }

  function look(event: PointerEvent): void {
    const rect = canvas.getBoundingClientRect();
    if (map === null || rect.width === 0) return;
    // The drawn projection unless the layout moved on since the last frame (or nothing has been drawn yet).
    const fitted =
      projection !== null && projection.width === rect.width
        ? projection
        : minimapProjection(map.width, map.height, pitch, rect.width);
    lookAt(fitted.toTile(event.clientX - rect.left, event.clientY - rect.top, scratch));
  }

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== PRIMARY_BUTTON) return;
      // No text selection or drag image; the scene never sees the event, as the canvas is not under the minimap.
      event.preventDefault();
      canvas.setPointerCapture(event.pointerId);
      dragging = true;
      look(event);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (!dragging) return;
      // A drag can leave the minimap; edge scroll mustn't also pan while it does, so `input.ts` keeps the last
      // pointer it saw, which was over the minimap and so outside the edge margin.
      event.stopPropagation();
      look(event);
    },
    { signal },
  );
  const endDrag = (): void => {
    dragging = false;
  };
  canvas.addEventListener('pointerup', endDrag, { signal });
  canvas.addEventListener('pointercancel', endDrag, { signal });
  canvas.addEventListener('lostpointercapture', endDrag, { signal });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
  window.addEventListener('resize', () => (resized = true), { signal });

  return {
    element: canvas,
    update(world, { events, realTime }) {
      const next = selectMap(world);
      const newMap = next !== map;
      map = next;
      trackPings(newMap, events, realTime);
      trackPulse(world, next, newMap, events, realTime);
      trackRegions(world, newMap, events);
      if (context === null) return;
      colors ??= readColors(canvas);
      if (newMap || terrain === null || fogStale) {
        fogStale = false;
        terrain = drawTerrain(next, regions ?? [], readTerrainColors(canvas));
      }
      const fitted = fit(next, newMap);

      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      // Indexed reads, not destructuring: an iterator per frame is an allocation in some engines' tiers.
      const t = fitted.transform;
      const r = pixelRatio;
      context.setTransform(t[0] * r, t[1] * r, t[2] * r, t[3] * r, t[4] * r, t[5] * r);
      context.imageSmoothingEnabled = false;
      // Holds the fog, under the dots, so an enemy in the fog shows as the same red dot as any other (#458).
      context.drawImage(terrain, 0, 0);
      // Over the fog, as a new lane mostly runs through locked regions, and under the crater and dots.
      if (pulseTiles !== null) drawPulse(context, next, pulseTiles, colors.lanePulse, realTime - pulseStart);
      if (next.crater !== null) drawCrater(context, next.crater, colors);
      context.setTransform(r, 0, 0, r, 0, 0);

      const count = selectMinimapDots(world, dots);
      let kind = -1;
      for (let i = 0; i < count * 3; i += 3) {
        const dotKind = dots[i + 2] ?? MINIMAP_DOT_KINDS.enemy;
        if (dotKind !== kind) {
          kind = dotKind;
          context.fillStyle = dotColor(colors, dotKind);
        }
        const radius = DOT_RADIUS[dotKind] ?? 1;
        fitted.toMinimap(dots[i] ?? 0, dots[i + 1] ?? 0, scratch);
        context.fillRect(scratch.x - radius, scratch.y - radius, radius * 2, radius * 2);
      }

      outline(context, fitted, colors.view);
      drawPings(context, fitted, colors.ping, realTime);
    },
    dispose() {
      listeners.abort();
      canvas.remove();
    },
  };

  function trackPings(newMap: boolean, events: readonly GameEvent[], realTime: number): void {
    // A new map's spawns and crater are elsewhere, so the old map's pings would point at nothing.
    if (newMap) pings.clear();
    pings.prune(realTime);
    // Leaks don't ping: every one ends at the crater, so it would say nothing about where (#451).
    // Indexed, like the dots loop: an iterator per frame is an allocation in some engines' tiers.
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event?.type === 'laneOpened') pings.add(PING_KINDS.lane, event.x, event.y, realTime);
      else if (event?.type === 'volcanoErupted') pings.add(PING_KINDS.eruption, event.x, event.y, realTime);
    }
    setData('pings', pings.count);
    setData(PING_COUNT_KEY[PING_KINDS.lane], pings.countOf(PING_KINDS.lane));
    setData(PING_COUNT_KEY[PING_KINDS.eruption], pings.countOf(PING_KINDS.eruption));
  }

  /** Starts the pulse on a `laneOpened`, restarting it on the next, and ends it on time or on a new world or map. */
  function trackPulse(
    world: WorldReader,
    next: MapView,
    newMap: boolean,
    events: readonly GameEvent[],
    realTime: number,
  ): void {
    // A restart's world is a new game: the old lane's announcement is over, as the HUD hides its line.
    if (newMap || world !== pulseWorld) pulseTiles = null;
    pulseWorld = world;
    let lane = -1;
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event?.type !== 'laneOpened') continue;
      const tiles = next.lanes[event.lane]?.tiles;
      if (tiles === undefined) continue;
      lane = event.lane;
      pulseTiles = tiles;
      pulseStart = realTime;
    }
    if (pulseTiles !== null && realTime - pulseStart >= LANE_OPENED_SECONDS) pulseTiles = null;
    if (pulseTiles === null) {
      if (canvas.dataset['pulseLane'] !== '') canvas.dataset['pulseLane'] = '';
    } else if (lane >= 0) {
      setData('pulseLane', lane);
    }
  }

  /** `selectRegions` allocates, so it's read only when the unlocked set can have changed: a new world or map, or an unlock. */
  function trackRegions(world: WorldReader, newMap: boolean, events: readonly GameEvent[]): void {
    let changed = newMap || world !== regionsWorld || regions === null;
    for (let i = 0; i < events.length && !changed; i++) changed = events[i]?.type === 'regionUnlocked';
    if (!changed) return;
    regionsWorld = world;
    regions = selectRegions(world);
    fogStale = true;
    let locked = 0;
    for (let i = 0; i < regions.length; i++) if (regions[i]?.unlocked === false) locked++;
    setData('fogRegions', locked);
  }

  function setData(key: string, value: number): void {
    const text = String(value);
    if (canvas.dataset[key] !== text) canvas.dataset[key] = text;
  }

  /** Each ping as a ring on the ground, so squashed like the map, growing and fading out. */
  function drawPings(
    target: CanvasRenderingContext2D,
    fitted: MinimapProjection,
    color: Colors['ping'],
    now: number,
  ): void {
    if (pings.count === 0) return;
    target.lineWidth = 1.5;
    for (let i = 0; i < pings.count; i++) {
      pings.read(i, now, ping);
      fitted.toMinimap(ping.x, ping.y, scratch);
      const start = PING_RADIUS_START[ping.kind];
      const radius = start + (PING_RADIUS_END[ping.kind] - start) * ping.progress;
      target.strokeStyle = color[ping.kind];
      target.globalAlpha = 1 - ping.progress;
      target.beginPath();
      target.ellipse(scratch.x, scratch.y, radius, radius * squash, 0, 0, Math.PI * 2);
      target.stroke();
    }
    target.globalAlpha = 1;
  }

  /** The camera's view: the ground under the game canvas's four corners, as a quad. */
  function outline(target: CanvasRenderingContext2D, fitted: MinimapProjection, color: string): void {
    const { left, top, width, height } = viewport();
    target.beginPath();
    // Clockwise from the top left, unrolled so no iterator is made per frame.
    const drawn =
      lineToGround(target, fitted, left, top) &&
      lineToGround(target, fitted, left + width, top) &&
      lineToGround(target, fitted, left + width, top + height) &&
      lineToGround(target, fitted, left, top + height);
    if (!drawn) return;
    target.closePath();
    target.strokeStyle = color;
    target.lineWidth = 1;
    target.stroke();
  }

  /** Extends the path to the ground under a client pixel; false before render has drawn a frame. */
  function lineToGround(
    target: CanvasRenderingContext2D,
    fitted: MinimapProjection,
    clientX: number,
    clientY: number,
  ): boolean {
    const ground = groundAt(clientX, clientY);
    if (ground === null) return false;
    fitted.toMinimap(ground.x, ground.y, scratch);
    target.lineTo(scratch.x, scratch.y);
    return true;
  }
}

function dotColor(colors: Colors, kind: number): string {
  if (kind === MINIMAP_DOT_KINDS.tower) return colors.tower;
  if (kind === MINIMAP_DOT_KINDS.mine) return colors.mine;
  return colors.enemy;
}

function readColors(element: HTMLElement): Colors {
  const style = getComputedStyle(element);
  return {
    enemy: style.getPropertyValue('--minimap-enemy'),
    tower: style.getPropertyValue('--minimap-tower'),
    mine: style.getPropertyValue('--minimap-mine'),
    view: style.getPropertyValue('--minimap-view'),
    ping: [style.getPropertyValue('--minimap-ping-lane'), style.getPropertyValue('--minimap-ping-eruption')],
    crater: style.getPropertyValue('--minimap-crater'),
    craterLava: style.getPropertyValue('--minimap-crater-lava'),
    lanePulse: style.getPropertyValue('--minimap-lane-pulse'),
  };
}

/**
 * The crater as a fixed mark: its footprint in rock with a lava tile at the centre, drawn in tile coordinates under
 * the terrain's transform, so it turns and squashes with the map.
 */
function drawCrater(target: CanvasRenderingContext2D, crater: Point, colors: Colors): void {
  const half = CRATER_SIZE / 2;
  target.fillStyle = colors.crater;
  target.fillRect(crater.x - half, crater.y - half, CRATER_SIZE, CRATER_SIZE);
  target.fillStyle = colors.craterLava;
  target.fillRect(crater.x - 0.5, crater.y - 0.5, 1, 1);
}

/**
 * The new lane's road tiles in `color`, drawn in tile coordinates under the terrain's transform, fading between full and
 * `PULSE_MIN_ALPHA` every `PULSE_PERIOD`, `age` real seconds in. Tiles off the map are skipped: the canvas holds more
 * than the map's diamond.
 */
function drawPulse(target: CanvasRenderingContext2D, map: MapView, tiles: readonly Point[], color: string, age: number): void {
  const wave = (1 + Math.cos((2 * Math.PI * age) / PULSE_PERIOD)) / 2;
  target.globalAlpha = PULSE_MIN_ALPHA + (1 - PULSE_MIN_ALPHA) * wave;
  target.fillStyle = color;
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    if (tile === undefined || tile.x < 0 || tile.y < 0 || tile.x >= map.width || tile.y >= map.height) continue;
    target.fillRect(tile.x, tile.y, 1, 1);
  }
  target.globalAlpha = 1;
}

/** Per terrain kind, plus lane tiles, which draw over their terrain, and the fog over locked regions. */
type TerrainColors = Readonly<Record<TerrainKind | 'lane' | 'fog', string>>;

function readTerrainColors(element: HTMLElement): TerrainColors {
  const style = getComputedStyle(element);
  return {
    grass: style.getPropertyValue('--minimap-grass'),
    forest: style.getPropertyValue('--minimap-forest'),
    mountain: style.getPropertyValue('--minimap-mountain'),
    lane: style.getPropertyValue('--minimap-lane'),
    fog: style.getPropertyValue('--minimap-fog'),
  } satisfies TerrainColors;
}

/**
 * The map at 1 px per tile, unprojected: the frame's transform turns and squashes it. The fog over each locked region
 * is blended in here, not drawn per frame.
 */
function drawTerrain(map: MapView, regions: readonly RegionStateView[], colors: TerrainColors): HTMLCanvasElement {
  const image = document.createElement('canvas');
  image.width = map.width;
  image.height = map.height;
  const context = image.getContext('2d');
  if (context === null) return image;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const index = y * map.width + x;
      context.fillStyle = map.laneTile[index] === true ? colors.lane : colors[map.terrain[index] ?? 'grass'];
      context.fillRect(x, y, 1, 1);
    }
  }
  context.fillStyle = colors.fog;
  for (const { x, y, size, unlocked } of regions) if (!unlocked) context.fillRect(x, y, size, size);
  return image;
}

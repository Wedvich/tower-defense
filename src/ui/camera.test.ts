import { beforeEach, describe, expect, it } from 'vitest';
import { createWorld, selectMap, setupGame, type MapView, type Point, type World } from '../sim/index.ts';
import {
  createCameraController,
  EDGE_SCROLL_PX,
  PAN_SECONDS_PER_SCREEN,
  ZOOM_MAX,
  ZOOM_MIN,
  type CameraController,
  type CameraView,
} from './camera.ts';

const RECT = { left: 20, top: 10, width: 1000, height: 600 } as const;
const MIDDLE = { clientX: RECT.left + RECT.width / 2, clientY: RECT.top + RECT.height / 2 } as const;
/** Client pixels per tile at zoom 1 in the fake projection. */
const SCALE = 40;

/**
 * A stand-in for render's `groundAt`: linear like the orthographic camera, turned 45° so screen axes aren't ground
 * axes, and answering from the view as last drawn, as render does.
 */
function projection(drawn: () => CameraView): (clientX: number, clientY: number) => Point {
  return (clientX, clientY) => {
    const { center, zoom } = drawn();
    const dx = (clientX - MIDDLE.clientX) / (SCALE * zoom * Math.SQRT2);
    const dy = (clientY - MIDDLE.clientY) / (SCALE * zoom * Math.SQRT2);
    return { x: center.x + dx + dy, y: center.y + dy - dx };
  };
}

describe('createCameraController', () => {
  let world: World;
  let map: MapView;
  let home: CameraView;
  let drawn: CameraView;
  let groundAt: (clientX: number, clientY: number) => Point;
  let camera: CameraController;

  beforeEach(() => {
    world = createWorld({ seed: 1 });
    setupGame(world);
    map = selectMap(world);
    const start = map.regions[map.start];
    if (start === undefined) throw new Error('no start region');
    home = { center: { x: start.x + start.size / 2, y: start.y + start.size / 2 }, zoom: 1 };
    groundAt = projection(() => drawn);
    camera = createCameraController({ world: () => world, groundAt, viewport: () => RECT, home });
    drawn = camera.view();
  });

  /** One frame: input applied, then drawn, so the next `groundAt` sees the new view. */
  function frame(seconds: number): CameraView {
    camera.update(seconds);
    drawn = camera.view();
    return drawn;
  }

  /** Runs `seconds` in 60 fps frames, the last one shorter if need be. */
  function run(seconds: number): CameraView {
    const frames = Math.floor(seconds * 60);
    for (let i = 0; i < frames; i++) frame(1 / 60);
    return frame(seconds - frames / 60);
  }

  function expectPoint(actual: Point, expected: Point): void {
    expect(actual.x).toBeCloseTo(expected.x, 6);
    expect(actual.y).toBeCloseTo(expected.y, 6);
  }

  it('starts at home and changes nothing without input', () => {
    expect(camera.view()).toEqual(home);
    const before = camera.view();
    frame(1);
    expect(camera.view()).toBe(before);
  });

  describe('pan keys', () => {
    it('pan one canvas width per PAN_SECONDS_PER_SCREEN in the held direction', () => {
      const target = groundAt(MIDDLE.clientX + RECT.width, MIDDLE.clientY);
      camera.key('right', true);
      // Short enough to stay inside the map: the start region sits away from its edges.
      run(PAN_SECONDS_PER_SCREEN / 4);
      const quarter = groundAt(MIDDLE.clientX, MIDDLE.clientY);
      const { center } = home;
      expectPoint(quarter, { x: center.x + (target.x - center.x) / 4, y: center.y + (target.y - center.y) / 4 });
    });

    it('pan up by the ground that was above the centre, a canvas width away', () => {
      const target = groundAt(MIDDLE.clientX, MIDDLE.clientY - RECT.width / 4);
      camera.key('up', true);
      run(PAN_SECONDS_PER_SCREEN / 4);
      expectPoint(drawn.center, target);
    });

    it('move diagonally at the same speed as straight', () => {
      camera.key('up', true);
      camera.key('left', true);
      run(0.1);
      const moved = Math.hypot(drawn.center.x - home.center.x, drawn.center.y - home.center.y);
      expect(moved).toBeCloseTo(((RECT.width / PAN_SECONDS_PER_SCREEN) * 0.1) / SCALE, 6);
    });

    it('pan less ground per second when zoomed in, the same screen distance', () => {
      camera.lookAt(home.center, 2);
      drawn = camera.view();
      camera.key('left', true);
      run(0.1);
      const moved = Math.hypot(drawn.center.x - home.center.x, drawn.center.y - home.center.y);
      expect(moved).toBeCloseTo(((RECT.width / PAN_SECONDS_PER_SCREEN) * 0.1) / (SCALE * 2), 6);
    });

    it('stop when released, and opposite keys cancel', () => {
      camera.key('down', true);
      camera.key('up', true);
      expect(frame(0.5).center).toEqual(home.center);
      camera.key('up', false);
      const moving = frame(0.1).center;
      expect(moving).not.toEqual(home.center);
      camera.key('down', false);
      expect(frame(0.5).center).toEqual(moving);
    });

    it('all let go on releaseKeys', () => {
      camera.key('left', true);
      camera.key('up', true);
      camera.releaseKeys();
      expect(frame(1).center).toEqual(home.center);
    });
  });

  describe('edge scroll', () => {
    it.each([
      ['left', { clientX: RECT.left, clientY: MIDDLE.clientY }],
      ['left', { clientX: RECT.left + EDGE_SCROLL_PX - 1, clientY: MIDDLE.clientY }],
      ['right', { clientX: RECT.left + RECT.width - 1, clientY: MIDDLE.clientY }],
      ['up', { clientX: MIDDLE.clientX, clientY: RECT.top + 2 }],
      ['down', { clientX: MIDDLE.clientX, clientY: RECT.top + RECT.height - EDGE_SCROLL_PX }],
    ] as const)('pans %s like the key, near that edge', (key, point) => {
      const withKey = createCameraController({ world: () => world, groundAt, viewport: () => RECT, home });
      withKey.key(key, true);
      withKey.update(0.2);
      camera.pointer(point);
      expectPoint(frame(0.2).center, withKey.view().center);
    });

    it('does nothing further in, or once the pointer leaves', () => {
      camera.pointer({ clientX: RECT.left + EDGE_SCROLL_PX, clientY: RECT.top + RECT.height - EDGE_SCROLL_PX - 1 });
      expect(frame(1).center).toEqual(home.center);
      camera.pointer({ clientX: RECT.left, clientY: RECT.top });
      camera.pointer(null);
      expect(frame(1).center).toEqual(home.center);
    });
  });

  describe('middle-button drag', () => {
    it('keeps the ground grabbed at drag start under the cursor', () => {
      const start = { clientX: 300, clientY: 200 };
      const anchor = groundAt(start.clientX, start.clientY);
      camera.dragStart(start);
      camera.dragMove({ clientX: 340, clientY: 230 });
      camera.dragMove({ clientX: 380, clientY: 260 });
      frame(1 / 60);
      expectPoint(groundAt(380, 260), anchor);
      camera.dragMove({ clientX: 250, clientY: 180 });
      frame(1 / 60);
      expectPoint(groundAt(250, 180), anchor);
    });

    it('stops at drag end and turns edge scroll off while it lasts', () => {
      const edge = { clientX: RECT.left, clientY: MIDDLE.clientY };
      camera.pointer(edge);
      camera.dragStart(edge);
      expect(frame(1).center).toEqual(home.center);
      camera.dragEnd();
      camera.pointer(null);
      camera.dragMove({ clientX: 900, clientY: 500 });
      expect(frame(1).center).toEqual(home.center);
    });
  });

  describe('wheel', () => {
    it('zooms about the cursor: the ground under it stays put', () => {
      const cursor = { clientX: 250, clientY: 450 };
      const under = groundAt(cursor.clientX, cursor.clientY);
      camera.wheel(-100, cursor);
      const zoomedIn = frame(1 / 60);
      expect(zoomedIn.zoom).toBeGreaterThan(1);
      expectPoint(groundAt(cursor.clientX, cursor.clientY), under);
      camera.wheel(250, cursor);
      expect(frame(1 / 60).zoom).toBeLessThan(zoomedIn.zoom);
      expectPoint(groundAt(cursor.clientX, cursor.clientY), under);
    });

    it('adds up the turns between frames', () => {
      const other = createCameraController({ world: () => world, groundAt, viewport: () => RECT, home });
      other.wheel(-200, MIDDLE);
      other.update(0);
      camera.wheel(-100, MIDDLE);
      camera.wheel(-100, MIDDLE);
      expect(frame(0).zoom).toBeCloseTo(other.view().zoom, 9);
    });

    it(`clamps the zoom to ${ZOOM_MIN}–${ZOOM_MAX} and still keeps the cursor's ground at the clamp`, () => {
      const cursor = { clientX: 400, clientY: 250 };
      const under = groundAt(cursor.clientX, cursor.clientY);
      camera.wheel(-100_000, cursor);
      expect(frame(0).zoom).toBe(ZOOM_MAX);
      expectPoint(groundAt(cursor.clientX, cursor.clientY), under);
      camera.wheel(100_000, cursor);
      expect(frame(0).zoom).toBe(ZOOM_MIN);
    });
  });

  it('Home returns to the start view at zoom 1', () => {
    camera.wheel(-300, { clientX: 100, clientY: 100 });
    camera.key('left', true);
    run(0.5);
    camera.key('left', false);
    expect(camera.view()).not.toEqual(home);
    camera.home();
    expect(camera.view()).toEqual(home);
  });

  describe('clamping', () => {
    it('keeps the centre inside the map, however long it pans', () => {
      for (const key of ['up', 'left', 'down', 'right'] as const) {
        camera.key(key, true);
        const { center } = run(30);
        expect(center.x).toBeGreaterThanOrEqual(0);
        expect(center.x).toBeLessThanOrEqual(map.width);
        expect(center.y).toBeGreaterThanOrEqual(0);
        expect(center.y).toBeLessThanOrEqual(map.height);
        camera.key(key, false);
      }
    });

    it('reaches every corner of the map', () => {
      for (const corner of [
        { x: 0, y: 0 },
        { x: map.width, y: 0 },
        { x: 0, y: map.height },
        { x: map.width, y: map.height },
      ]) {
        camera.lookAt({ x: corner.x * 3 - map.width, y: corner.y * 3 - map.height });
        expect(camera.view().center).toEqual(corner);
      }
    });

    it('clamps lookAt, which keeps the zoom when given none', () => {
      camera.lookAt({ x: 5, y: 6 }, 10);
      expect(camera.view()).toEqual({ center: { x: 5, y: 6 }, zoom: ZOOM_MAX });
      camera.lookAt({ x: 7, y: 8 });
      expect(camera.view()).toEqual({ center: { x: 7, y: 8 }, zoom: ZOOM_MAX });
    });
  });
});

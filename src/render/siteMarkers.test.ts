import { Group, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import {
  Deposit,
  Position,
  createWorld,
  enqueueCommand,
  inFog,
  selectBuildSites,
  setupGame,
  step,
  type BuildKind,
  type Point,
  type World,
} from '../sim/index.ts';
import { SITE_MARKER_BOB, SITE_MARKER_HEIGHT, SITE_MARKER_PERIOD, SiteMarkers, siteMarkerHeight } from './siteMarkers.ts';

interface Fixture {
  readonly world: World;
  readonly parent: Group;
  readonly markers: SiteMarkers;
  readonly draw: (placing: BuildKind | null, realTime?: number) => readonly Object3D[];
}

/** A set-up game with a second free deposit beside the start region's, so there is more than one site. */
function fixture(): Fixture {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  const [[, , first] = []] = [...world.query(Deposit, Position)].filter(([, , position]) => !inFog(world, position));
  if (first === undefined) throw new Error('setupGame made no deposit out of the fog');
  const second = world.create();
  world.add(second, Position, { x: first.x + 2, y: first.y });
  world.add(second, Deposit, { resource: 'gold' });
  const parent = new Group();
  const markers = new SiteMarkers(parent);
  return {
    world,
    parent,
    markers,
    draw: (placing, realTime = 0) => {
      markers.update(world, placing, realTime);
      return [...parent.children];
    },
  };
}

/** Object identities, since `toEqual` compares objects by value. */
function ids(objects: readonly Object3D[]): number[] {
  return objects.map(({ id }) => id);
}

function groundTiles(objects: readonly Object3D[]): Point[] {
  return objects.map(({ position }) => ({ x: position.x - 0.5, y: position.z - 0.5 }));
}

describe('SiteMarkers', () => {
  it('draws one marker over the centre of each site while placing a mine, and none otherwise', () => {
    const { world, markers, draw } = fixture();
    const sites = selectBuildSites(world, 'mine');
    expect(sites).toHaveLength(2);

    expect(draw(null)).toHaveLength(0);
    expect(draw('tower')).toHaveLength(0);
    expect(markers.tiles()).toEqual([]);

    const drawn = draw('mine');
    expect(groundTiles(drawn)).toEqual(sites);
    expect(markers.tiles()).toEqual(sites);

    expect(draw(null)).toHaveLength(0);
    expect(markers.tiles()).toEqual([]);
  });

  it('drops the marker of a deposit a mine is placed on, reusing pooled markers for the sites left', () => {
    const { world, draw } = fixture();
    const [a, b] = draw('mine');
    const [first, second] = selectBuildSites(world, 'mine');
    if (a === undefined || b === undefined || first === undefined || second === undefined) throw new Error('expected two');

    enqueueCommand(world, { type: 'placeMine', x: first.x, y: first.y });
    step(world);
    const drawn = draw('mine');

    expect(ids(drawn)).toEqual(ids([a]));
    expect(groundTiles(drawn)).toEqual([second]);
    expect(b.parent).toBeNull();
  });

  it('keeps the same marker objects from frame to frame', () => {
    const { draw } = fixture();
    const first = draw('mine', 0);
    for (let t = 0.1; t < 2; t += 0.1) expect(ids(draw('mine', t))).toEqual(ids(first));
    draw(null);
    expect(ids(draw('mine', 3))).toEqual(ids(first));
  });

  it('bobs on real time around its height, whatever the game clock does', () => {
    const { world, draw } = fixture();
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    const heights = [0, 0.25, 0.5, 0.75, 1].map((t) => draw('mine', t * SITE_MARKER_PERIOD)[0]?.position.y);

    expect(heights[0]).toBeCloseTo(SITE_MARKER_HEIGHT);
    expect(heights[1]).toBeCloseTo(SITE_MARKER_HEIGHT + SITE_MARKER_BOB);
    expect(heights[2]).toBeCloseTo(SITE_MARKER_HEIGHT);
    expect(heights[3]).toBeCloseTo(SITE_MARKER_HEIGHT - SITE_MARKER_BOB);
    expect(heights[4]).toBeCloseTo(SITE_MARKER_HEIGHT);
    expect(siteMarkerHeight(0.25 * SITE_MARKER_PERIOD)).toBeCloseTo(SITE_MARKER_HEIGHT + SITE_MARKER_BOB);
  });

  it('removes every marker on clear', () => {
    const { markers, parent, draw } = fixture();
    draw('mine');

    markers.clear();

    expect(parent.children).toHaveLength(0);
    expect(markers.tiles()).toEqual([]);
  });
});

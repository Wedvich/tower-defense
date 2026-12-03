import { describe, expect, it } from 'vitest';
import { selectEvents, selectHud, selectVolcano } from '../selectors.ts';
import { Volcano } from '../singletons.ts';
import { createWorld, step } from '../world.ts';
import { eruptionThreshold, fillVolcano } from './volcano.ts';

const AT = { x: 3, y: 4 };

describe('eruptionThreshold', () => {
  it('grows by a quarter per eruption, rounded once: 20, 25, 31, 39, 49, 61, 76, 95', () => {
    expect(Array.from({ length: 8 }, (_, eruptions) => eruptionThreshold(eruptions))).toEqual([20, 25, 31, 39, 49, 61, 76, 95]);
  });
});

describe('fillVolcano', () => {
  it('starts empty, and selectVolcano and the HUD show the same view', () => {
    const world = createWorld({ seed: 1 });
    expect(world.singleton(Volcano)).toEqual({ fill: 0, eruptions: 0 });
    expect(selectVolcano(world)).toEqual({ crater: null, fill: 0, threshold: 20, eruptions: 0 });
    expect(selectHud(world).volcano).toEqual(selectVolcano(world));
  });

  it('adds to the meter without erupting below the threshold', () => {
    const world = createWorld({ seed: 1 });
    fillVolcano(world, 19, AT);
    expect(selectVolcano(world)).toMatchObject({ fill: 19, threshold: 20, eruptions: 0 });
    expect(selectEvents(world)).toEqual([]);
  });

  it('erupts at the threshold and carries the excess over: at 19, a fill of 2 leaves 1', () => {
    const world = createWorld({ seed: 1 });
    step(world);
    fillVolcano(world, 19, AT);
    fillVolcano(world, 2, AT);
    expect(selectVolcano(world)).toEqual({ crater: null, fill: 1, threshold: 25, eruptions: 1 });
    expect(selectEvents(world)).toEqual([{ type: 'volcanoErupted', eruption: 1, threshold: 20, x: 3, y: 4, tick: 1 }]);
  });

  it('erupts exactly at the threshold, leaving 0', () => {
    const world = createWorld({ seed: 1 });
    fillVolcano(world, 20, AT);
    expect(selectVolcano(world)).toMatchObject({ fill: 0, eruptions: 1, threshold: 25 });
  });

  it('erupts once per threshold reached in one fill, each needing the next threshold', () => {
    const world = createWorld({ seed: 1 });
    fillVolcano(world, 20 + 25 + 31 + 5, AT);
    expect(selectVolcano(world)).toEqual({ crater: null, fill: 5, threshold: 39, eruptions: 3 });
    const eruptions = selectEvents(world).map((event) => (event.type === 'volcanoErupted' ? [event.eruption, event.threshold] : null));
    expect(eruptions).toEqual([
      [1, 20],
      [2, 25],
      [3, 31],
    ]);
  });

  it('starts from empty in a new world, as Restart makes', () => {
    const world = createWorld({ seed: 1 });
    fillVolcano(world, 30, AT);
    expect(selectVolcano(createWorld({ seed: 1 }))).toMatchObject({ fill: 0, eruptions: 0 });
  });
});

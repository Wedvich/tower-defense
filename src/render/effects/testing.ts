/** Test helpers for effect tests. Not part of the game; only imported by *.test.ts files. */
import { DT, type GameEvent } from '../../sim/index.ts';
import type { Effects } from './index.ts';

/**
 * One frame in `WorldView`'s order (worldView.ts): `handle` the steps' events, then `update` by the frame's game
 * seconds, which ended at the clock plus alpha and so mostly passed before those events.
 */
export function frame(effects: Effects, events: readonly GameEvent[], gameSeconds = DT): void {
  effects.handle(events);
  effects.update(gameSeconds);
}

export interface Frames {
  /** The clock before the first frame. */
  readonly from: number;
  /** Steps per frame: 1 at ×1, 4 at ×4. */
  readonly speed: number;
  /** Fraction of a tick past the clock each frame is drawn at. */
  readonly alpha: number;
  readonly frames: number;
  /** Events the step that advanced the clock to `tick` emitted. */
  readonly events: (tick: number) => readonly GameEvent[];
  /** Called after each frame's `update`, with the game time it was drawn at: the clock plus alpha. */
  readonly drawn: (gameTicks: number) => void;
}

/**
 * Runs `frames` frames as `WorldView` does at a steady speed and alpha. Gameplay events carry the tick their step
 * advanced to, so a frame's batch ends at its clock.
 */
export function playFrames(effects: Effects, { from, speed, alpha, frames, events, drawn }: Frames): void {
  let last = from + alpha;
  for (let i = 1; i <= frames; i++) {
    const clock = from + i * speed;
    const batch: GameEvent[] = [];
    for (let tick = clock - speed + 1; tick <= clock; tick++) batch.push(...events(tick));
    frame(effects, batch, (clock + alpha - last) * DT);
    last = clock + alpha;
    drawn(last);
  }
}

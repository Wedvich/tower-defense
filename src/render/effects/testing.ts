/** Test helpers for effect tests. Not part of the game; only imported by *.test.ts files. */
import { DT, type GameEvent, type Point } from '../../sim/index.ts';
import type { Effects, EffectsFrame } from './index.ts';

/** A frame for tests of effects that start on their event: they read neither the crater nor the time. */
export const UNTIMED: EffectsFrame = { crater: null, gameTicks: 0 };

/**
 * Starts `events`' effects on the frame drawn at their own tick, so they are 0 seconds old and the next `update`'s
 * seconds age them from there. (The first `update` after `handle` runs new effects to their event's age instead.)
 */
export function startEffects(effects: Effects, events: readonly GameEvent[]): void {
  frame(effects, events, UNTIMED, 0);
}

/**
 * One frame in `WorldView`'s order (worldView.ts): `handle` the steps' events, then `update` by the frame's game
 * seconds, which end at `drawn.gameTicks` and so mostly passed before those events.
 */
export function frame(effects: Effects, events: readonly GameEvent[], drawn: EffectsFrame, gameSeconds = DT): void {
  effects.handle(events, drawn);
  effects.update(gameSeconds);
}

export interface Timeline {
  readonly crater: Point | null;
  /** The game time of the frame drawn before the first, in ticks: the clock plus alpha. */
  readonly from: number;
  /** The game time each frame is drawn at, in ticks, never going back: a repeat is a paused frame. */
  readonly times: readonly number[];
  /** Events the step that advanced the clock to `tick` emitted. */
  readonly events: (tick: number) => readonly GameEvent[];
  /** Called after each frame's `update`, with the game time it was drawn at. */
  readonly drawn: (gameTicks: number) => void;
}

/**
 * Runs a frame per entry of `times` as `WorldView` does: each frame carries the events of the steps that moved the
 * clock (the game time's whole ticks) since the last, and advances by the game time between the two.
 */
export function playTimeline(effects: Effects, { crater, from, times, events, drawn }: Timeline): void {
  let last = from;
  for (const gameTicks of times) {
    const batch: GameEvent[] = [];
    for (let tick = Math.floor(last) + 1; tick <= Math.floor(gameTicks); tick++) batch.push(...events(tick));
    frame(effects, batch, { crater, gameTicks }, Math.max(0, gameTicks - last) * DT);
    last = gameTicks;
    drawn(gameTicks);
  }
}

export interface Frames {
  readonly crater: Point | null;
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

/** Runs `frames` frames as `WorldView` does at a steady speed and alpha. */
export function playFrames(effects: Effects, { crater, from, speed, alpha, frames, events, drawn }: Frames): void {
  const times = Array.from({ length: frames }, (_, i) => from + (i + 1) * speed + alpha);
  playTimeline(effects, { crater, from: from + alpha, times, events, drawn });
}

import { GAME_SPEEDS, type Command, type Hud } from '../sim/index.ts';

export interface HudView {
  /** Call once per frame; touches the DOM only when something changed. */
  update(hud: Hud): void;
}

/** Tick readout, pause/resume and speed buttons. Sends commands; never touches the world. */
export function createHud(root: HTMLElement, send: (command: Command) => void): HudView {
  const panel = document.createElement('div');
  panel.className = 'hud ui-interactive';

  const tick = document.createElement('span');
  tick.className = 'hud-tick';
  tick.setAttribute('data-testid', 'hud-tick');

  const pause = document.createElement('button');
  pause.type = 'button';
  pause.setAttribute('data-testid', 'hud-pause');
  pause.addEventListener('click', () => send({ type: 'togglePause' }));

  const speeds = GAME_SPEEDS.map((speed) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `×${speed}`;
    button.setAttribute('aria-label', `Speed ${speed}`);
    button.addEventListener('click', () => send({ type: 'setSpeed', speed }));
    return { speed, button };
  });

  const speedGroup = document.createElement('div');
  speedGroup.className = 'hud-speeds';
  speedGroup.setAttribute('role', 'group');
  speedGroup.setAttribute('aria-label', 'Game speed');
  speedGroup.append(...speeds.map(({ button }) => button));

  panel.append(tick, pause, speedGroup);
  root.append(panel);

  let shown: Hud | undefined;
  return {
    update(hud) {
      if (hud.tick !== shown?.tick) tick.textContent = `Tick ${hud.tick}`;
      if (hud.paused !== shown?.paused) pause.textContent = hud.paused ? 'Resume' : 'Pause';
      if (hud.speed !== shown?.speed) {
        for (const { speed, button } of speeds) button.setAttribute('aria-pressed', String(speed === hud.speed));
      }
      shown = hud;
    },
  };
}

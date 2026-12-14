// The host stage (PLAN 5.2): everything the big screen shows as DOM is laid out
// on a fixed 1920 x 1080 box that is scaled to fit the window, with letterbox
// bars taken up by the backdrop behind it. Text sizes and positions are therefore
// the same on every TV, and overlays (modal, toast, confetti) scale with it when
// they are given `stage.el` as their parent.
//
// There is one scaler, not two: the size and the fit come from the SDK
// (`fitStage` in sdk/helpers.ts), which is also what the SDK's game stage uses.
// A game's stage is mounted in `gameMount`, a full-window element underneath
// this one, so its canvas keeps its own pixel ratio; given the same window the
// two land on exactly the same pixels, and the host stage's screens (intro,
// countdown, pause, results) sit on top of the game.

import { STAGE_HEIGHT, STAGE_WIDTH, fitStage } from '../sdk/helpers.ts';
import type { StageFit } from '../sdk/helpers.ts';

export { STAGE_HEIGHT, STAGE_WIDTH, fitStage };
export type { StageFit };

export interface HostStage {
  /** The full-window element the stage sits in. Not scaled. */
  readonly root: HTMLElement;
  /**
   * A full-window, unscaled element under the stage: where the SDK's
   * `createStage(mount)` puts a game's canvas and its clickable layer.
   */
  readonly gameMount: HTMLElement;
  /** The 1920 x 1080 box. Parent for modals, toasts and confetti. */
  readonly el: HTMLElement;
  readonly fit: StageFit;
  /**
   * A full-stage layer, created on first use. Layers stack in the order they
   * are first asked for. Add the class `host-safe` to a layer's content to keep
   * it inside the 5% margin.
   */
  layer(name: string): HTMLElement;
  /** A pointer position in the window as a point on the stage. */
  toStage(clientX: number, clientY: number): { x: number; y: number };
  onResize(listener: (fit: StageFit) => void): () => void;
  dispose(): void;
}

export function createHostStage(root: HTMLElement): HostStage {
  const gameMount = document.createElement('div');
  gameMount.className = 'host-game-mount';
  const el = document.createElement('div');
  el.className = 'host-stage pp-tv';
  root.append(gameMount, el);

  const layers = new Map<string, HTMLElement>();
  const listeners = new Set<(fit: StageFit) => void>();
  let fit: StageFit = fitStage(STAGE_WIDTH, STAGE_HEIGHT);

  const measure = (): void => {
    const width = root.clientWidth || window.innerWidth;
    const height = root.clientHeight || window.innerHeight;
    fit = fitStage(width, height);
    el.style.transform = `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})`;
    for (const listener of listeners) listener(fit);
  };
  measure();
  window.addEventListener('resize', measure);
  document.addEventListener('fullscreenchange', measure);

  return {
    root,
    gameMount,
    el,
    get fit() {
      return fit;
    },
    layer(name) {
      let layer = layers.get(name);
      if (!layer) {
        layer = document.createElement('div');
        layer.className = 'host-layer';
        layer.dataset.layer = name;
        layers.set(name, layer);
        el.append(layer);
      }
      return layer;
    },
    toStage(clientX, clientY) {
      const box = root.getBoundingClientRect();
      const scale = fit.scale || 1;
      return { x: (clientX - box.left - fit.x) / scale, y: (clientY - box.top - fit.y) / scale };
    },
    onResize(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      window.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', measure);
      listeners.clear();
      gameMount.remove();
      el.remove();
    },
  };
}

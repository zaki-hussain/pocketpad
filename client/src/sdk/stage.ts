// The browser side of the SDK: the real stage and the real frame source. This
// is the only SDK file that touches the DOM, so the rest can be tested in Node.

import { STAGE_HEIGHT, STAGE_WIDTH, fitStage, safeArea } from './helpers.ts';
import type { StageFit } from './helpers.ts';
import type { FrameSource, Stage } from './types.ts';

export interface StageOptions {
  /**
   * Most canvas pixels per stage pixel. The canvas is drawn at the size it is
   * shown, times the screen's pixel ratio, but never sharper than this: a 4K
   * canvas costs four times the fill of a 1080p one for little gain on a TV.
   * Default 1.5 (2880×1620).
   */
  maxPixelRatio?: number;
  /** Least canvas pixels per stage pixel, for very small windows. Default 0.5. */
  minPixelRatio?: number;
}

export interface DomStage extends Stage {
  /** How the stage currently sits in its container. */
  readonly fit: StageFit;
  /** Canvas pixels per stage pixel right now. */
  readonly pixelRatio: number;
  /** Removes the stage from the page. */
  destroy(): void;
}

const STYLE_ID = 'pp-stage-style';
const STYLE = `
.pp-stage{position:relative;width:100%;height:100%;overflow:hidden}
.pp-stage-frame{position:absolute;left:0;top:0;width:${STAGE_WIDTH}px;height:${STAGE_HEIGHT}px;transform-origin:0 0}
.pp-stage-canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
.pp-stage-overlay{position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;pointer-events:none}
.pp-stage-overlay>*{pointer-events:auto}
`;

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  doc.head.append(style);
}

/**
 * Puts a 1920×1080 stage inside `mount`, scaled to fit and centred, with bars
 * where the shapes differ. `mount` needs a size of its own (for the host
 * screen, the full window). The canvas and the overlay share one coordinate
 * system: a pixel in either is a stage pixel.
 */
export function createStage(mount: HTMLElement, options: StageOptions = {}): DomStage {
  const doc = mount.ownerDocument;
  const view = doc.defaultView ?? window;
  const maxRatio = options.maxPixelRatio ?? 1.5;
  const minRatio = Math.min(options.minPixelRatio ?? 0.5, maxRatio);
  ensureStyle(doc);

  const root = doc.createElement('div');
  root.className = 'pp-stage';
  const frame = doc.createElement('div');
  frame.className = 'pp-stage-frame';
  const canvas = doc.createElement('canvas');
  canvas.className = 'pp-stage-canvas';
  const overlay = doc.createElement('div');
  overlay.className = 'pp-stage-overlay';
  frame.append(canvas, overlay);
  root.append(frame);
  mount.append(root);

  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot draw on a canvas');
  const g: CanvasRenderingContext2D = context;

  const listeners = new Set<() => void>();
  let fit: StageFit = fitStage(0, 0);
  let ratio = 1;

  function layout(): void {
    fit = fitStage(root.clientWidth, root.clientHeight);
    frame.style.transform = `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})`;
    const wanted = Math.min(maxRatio, Math.max(minRatio, fit.scale * (view.devicePixelRatio || 1)));
    const width = Math.round(STAGE_WIDTH * wanted);
    const height = Math.round(STAGE_HEIGHT * wanted);
    if (canvas.width === width && canvas.height === height) return;
    ratio = wanted;
    canvas.width = width; // resizing a canvas clears it
    canvas.height = height;
    for (const listener of [...listeners]) listener();
  }

  const observer = new ResizeObserver(layout);
  observer.observe(root);
  view.addEventListener('resize', layout); // also fires when the pixel ratio changes (browser zoom)
  layout();

  return {
    width: STAGE_WIDTH,
    height: STAGE_HEIGHT,
    safe: safeArea(),
    canvas,
    overlay,
    get fit() {
      return fit;
    },
    get pixelRatio() {
      return ratio;
    },
    begin() {
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
      return g;
    },
    toStage(clientX, clientY) {
      const box = frame.getBoundingClientRect();
      const scale = box.width / STAGE_WIDTH || 1;
      return { x: (clientX - box.left) / scale, y: (clientY - box.top) / scale };
    },
    onResize(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset() {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      overlay.replaceChildren();
    },
    destroy() {
      observer.disconnect();
      view.removeEventListener('resize', layout);
      listeners.clear();
      root.remove();
    },
  };
}

/** Frames from the browser, in step with the display. Stops while the tab is hidden. */
export function browserFrames(): FrameSource {
  return {
    request(callback) {
      const id = requestAnimationFrame(callback);
      return () => cancelAnimationFrame(id);
    },
  };
}

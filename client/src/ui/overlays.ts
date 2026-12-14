// Things that sit on top of the screen: toasts, modals, confetti.
//
// Each takes an optional `parent`. On the host that is the stage element, so the
// overlay scales with the stage; the default is the page body. The parent must
// be positioned (the overlays are absolutely placed inside it).

import type { IconId, Tone } from '../../../shared/controller.ts';
import { PLAYER_COLORS } from '../../../shared/palette.ts';
import { icon } from '../design/icons.ts';

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function leave(el: HTMLElement, done: () => void): void {
  if (reducedMotion()) {
    done();
    return;
  }
  el.classList.add('is-leaving');
  el.addEventListener('animationend', done, { once: true });
  // In case the animation never runs (hidden tab, detached element).
  setTimeout(done, 400);
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

export interface ToastOptions {
  icon?: IconId;
  tone?: Tone;
  /** How long it stays, in ms. Default 2600. 0 keeps it until closed. */
  ms?: number;
  parent?: HTMLElement;
}

export interface ToastHandle {
  el: HTMLDivElement;
  close(): void;
}

/** A short message that pops in at the top and leaves by itself. */
export function toast(text: string, options: ToastOptions = {}): ToastHandle {
  const parent = options.parent ?? document.body;
  let tray = parent.querySelector<HTMLDivElement>(':scope > .pp-toasts');
  if (!tray) {
    tray = document.createElement('div');
    tray.className = 'pp-toasts';
    tray.setAttribute('role', 'status');
    parent.append(tray);
  }
  const el = document.createElement('div');
  el.className = 'pp-toast';
  el.dataset.tone = options.tone ?? 'neutral';
  if (options.icon) el.append(icon(options.icon));
  el.append(text);
  tray.append(el);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    leave(el, () => el.remove());
  };
  const ms = options.ms ?? 2600;
  if (ms > 0) setTimeout(close, ms);
  return { el, close };
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export interface ModalOptions {
  title?: string;
  body?: (Node | string)[];
  /** Buttons along the bottom. */
  actions?: HTMLElement[];
  /** Escape or a tap on the scrim closes it. Default true. */
  dismissable?: boolean;
  onClose?: () => void;
  parent?: HTMLElement;
}

export interface ModalHandle {
  el: HTMLDivElement;
  close(): void;
}

export function modal(options: ModalOptions = {}): ModalHandle {
  const parent = options.parent ?? document.body;
  const scrim = document.createElement('div');
  scrim.className = 'pp-scrim';
  const box = document.createElement('div');
  box.className = 'pp-card pp-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.tabIndex = -1;
  if (options.title) {
    const title = document.createElement('div');
    title.className = 'pp-card__title';
    title.textContent = options.title;
    box.append(title);
    box.setAttribute('aria-label', options.title);
  }
  if (options.body?.length) {
    const body = document.createElement('div');
    body.className = 'pp-modal__body';
    body.append(...options.body);
    box.append(body);
  }
  if (options.actions?.length) {
    const actions = document.createElement('div');
    actions.className = 'pp-modal__actions';
    actions.append(...options.actions);
    box.append(actions);
  }
  scrim.append(box);

  const dismissable = options.dismissable ?? true;
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closed = false;
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && dismissable) {
      event.stopPropagation();
      close();
    }
  };
  const close = (): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    leave(scrim, () => scrim.remove());
    before?.focus?.();
    options.onClose?.();
  };
  scrim.addEventListener('pointerdown', (event) => {
    if (event.target === scrim && dismissable) close();
  });
  document.addEventListener('keydown', onKey, true);

  parent.append(scrim);
  box.focus({ preventScroll: true });
  return { el: scrim, close };
}

// ---------------------------------------------------------------------------
// Confetti
// ---------------------------------------------------------------------------

export interface ConfettiOptions {
  /** How many pieces. Default 140. */
  count?: number;
  /** Colours to use. Default: every player colour. */
  colors?: string[];
  /** Where the burst starts, as fractions of the parent. Default centre, a third down. */
  origin?: { x: number; y: number };
  /** How long pieces live, in ms. Default 2600. */
  ms?: number;
  parent?: HTMLElement;
}

/** A burst of confetti over the parent. Removes itself when it has fallen. */
export function confetti(options: ConfettiOptions = {}): void {
  if (reducedMotion()) return;
  const parent = options.parent ?? document.body;
  const canvas = document.createElement('canvas');
  canvas.className = 'pp-confetti';
  parent.append(canvas);
  const width = canvas.clientWidth || parent.clientWidth || 1;
  const height = canvas.clientHeight || parent.clientHeight || 1;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }
  ctx.scale(dpr, dpr);

  const colors = options.colors ?? PLAYER_COLORS.map((c) => c.base);
  const life = options.ms ?? 2600;
  const unit = Math.min(width, height) / 100;
  const ox = (options.origin?.x ?? 0.5) * width;
  const oy = (options.origin?.y ?? 0.35) * height;
  const pieces = Array.from({ length: options.count ?? 140 }, (_, i) => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5;
    const speed = (55 + Math.random() * 95) * unit;
    return {
      x: ox,
      y: oy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: (1.1 + Math.random() * 1.3) * unit,
      spin: Math.random() * Math.PI * 2,
      spinSpeed: (Math.random() - 0.5) * 14,
      color: colors[i % colors.length]!,
      round: i % 3 === 0,
    };
  });

  const start = performance.now();
  let last = start;
  const frame = (time: number): void => {
    const dt = Math.min(0.05, (time - last) / 1000);
    last = time;
    const age = time - start;
    ctx.clearRect(0, 0, width, height);
    for (const p of pieces) {
      p.vy += 150 * unit * dt;
      p.vx *= 1 - 1.4 * dt;
      p.vy *= 1 - 0.6 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.spin += p.spinSpeed * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, (life - age) / 500));
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin);
      // Squashing one axis makes a flat piece look like it tumbles.
      ctx.scale(1, Math.cos(p.spin * 1.7));
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size * 0.32, p.size, p.size * 0.64);
      }
      ctx.restore();
    }
    if (age < life) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

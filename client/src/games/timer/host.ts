// Timer (PLAN 6.1): not a game. A countdown for the room to look at while it
// plays something away from the screen, such as a board game. Every phone in
// the room shows the same countdown.
//
// It is the smallest library entry and the example of a utility: the manifest's
// `utility` flag skips how-to-play, the countdown, results and points; the host's
// controls are DOM on the stage's overlay; the ring and digits are drawn on the
// canvas each frame from the game clock, so the host's pause (Esc) stops them too.

import './timer.css';

import type { MessageScreen, StatusPanelPart, TimerBarPart } from '../../../../shared/controller.ts';
import { defineGame } from '../../sdk/game.ts';
import { TAU } from '../../sdk/helpers.ts';
import { button, formatTime, h, textField } from '../../ui/index.ts';
import { manifest } from './manifest.ts';

/**
 *   setup    choosing a length; nothing running
 *   running  counting down
 *   paused   stopped part way, by the Timer's own Pause
 *   done     reached zero
 */
export type Phase = 'setup' | 'running' | 'paused' | 'done';

export interface Saved {
  durationMs: number;
  phase: Phase;
  /** Time left when the checkpoint was saved. */
  leftMs: number;
  /**
   * A running timer's end on the host's own wall clock, so the seconds spent
   * reloading the page still count. Absent when the host had paused the room.
   */
  endsAtWall?: number;
}

export const PRESETS: readonly { ms: number; label: string }[] = [
  { ms: 30_000, label: '30 s' },
  { ms: 60_000, label: '1 min' },
  { ms: 120_000, label: '2 min' },
  { ms: 300_000, label: '5 min' },
  { ms: 600_000, label: '10 min' },
];
export const DEFAULT_MS = 60_000;
export const MAX_MS = (99 * 60 + 59) * 1000;
/** The last this-many seconds tick. */
export const TICK_FROM = 10;

/**
 * A typed length in ms, or null if it is not one: `5` and `5m` are minutes,
 * `2:30` is minutes and seconds, `45s` is seconds. From 1 s to 99:59.
 */
export function parseTime(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  let seconds: number;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2}):(\d{1,2})$/.exec(t))) {
    const s = Number(m[2]);
    if (s >= 60) return null;
    seconds = Number(m[1]) * 60 + s;
  } else if ((m = /^(\d{1,4})(s|sec|secs)$/.exec(t))) {
    seconds = Number(m[1]);
  } else if ((m = /^(\d{1,2})(m|min|mins)?$/.exec(t))) {
    seconds = Number(m[1]) * 60;
  } else {
    return null;
  }
  if (seconds < 1 || seconds * 1000 > MAX_MS) return null;
  return seconds * 1000;
}

// Where the ring sits on the 1920 x 1080 stage. The controls fill the strip below it.
const RING = { x: 960, y: 412, r: 326, width: 46 };
const WIDEST_DIGITS = 0.74;

function isTyping(target: EventTarget | null): boolean {
  const el = target as { tagName?: string } | null;
  return el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA';
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let durationMs = resume?.durationMs ?? DEFAULT_MS;
    let phase: Phase = resume?.phase ?? 'setup';
    let leftMs = resume?.leftMs ?? durationMs;
    if (resume && phase === 'running') {
      // Time kept running while the page reloaded.
      leftMs = resume.endsAtWall !== undefined ? resume.endsAtWall - Date.now() : resume.leftMs;
      if (leftMs <= 0) {
        phase = 'done';
        leftMs = 0;
      }
    }
    /** While running: when it reaches zero, on the game clock. */
    let endsAt = ctx.time.now() + leftMs;
    /** The whole second last shown, so each one ticks once. */
    let second = Math.ceil(leftMs / 1000);
    let doneAt = phase === 'done' ? ctx.time.now() : 0;
    /** The game clock is stopped: the host's pause, or the host is offline. */
    let frozen = true;

    const left = (): number => (phase === 'running' ? Math.max(0, endsAt - ctx.time.now()) : leftMs);

    // --- Phones: the same countdown, read-only ---

    const clock = (): TimerBarPart => {
      const bar = ctx.time.timerBar('clock', durationMs, left());
      return phase === 'running' ? { ...bar, look: 'clock' } : { ...bar, look: 'clock', pausedLeftMs: left() };
    };
    const status = (): StatusPanelPart => {
      if (phase === 'paused') return { type: 'status', id: 'state', title: 'Paused' };
      if (phase === 'done') return { type: 'status', id: 'state', title: "Time's up", tone: 'good' };
      return { type: 'status', id: 'state' };
    };
    const screen = (): MessageScreen => ({ template: 'message', timer: clock(), status: status() });
    // Sending the same layout again keeps the phone's parts and only changes what they show.
    const sendPhones = (): void => ctx.controller.set('all', screen());
    ctx.on('playerJoined', (player) => ctx.controller.set(player, screen()));

    const save = (): void => {
      const now = left();
      const running = phase === 'running' && !frozen;
      ctx.checkpoint({ durationMs, phase, leftMs: now, ...(running ? { endsAtWall: Date.now() + now } : {}) });
    };

    // --- What the controls do ---

    const changed = (): void => {
      second = Math.ceil(left() / 1000);
      draw();
      sendPhones();
      save();
    };
    const choose = (ms: number): void => {
      if (phase !== 'setup' || ms === durationMs) return;
      durationMs = ms;
      leftMs = ms;
      changed();
    };
    const start = (): void => {
      if (phase === 'done') leftMs = durationMs;
      if (phase === 'running' || leftMs <= 0) return;
      endsAt = ctx.time.now() + leftMs;
      phase = 'running';
      ctx.audio.sfx('confirm');
      changed();
    };
    const pause = (): void => {
      if (phase !== 'running') return;
      leftMs = left();
      phase = 'paused';
      changed();
    };
    const reset = (): void => {
      phase = 'setup';
      leftMs = durationMs;
      changed();
    };
    const restart = (): void => {
      phase = 'setup';
      leftMs = durationMs;
      start();
    };
    const finish = (): void => {
      phase = 'done';
      leftMs = 0;
      doneAt = ctx.time.now();
      ctx.audio.sfx('timer-end');
      ctx.controller.buzz('all', 'turn');
      changed();
    };

    // --- The host's controls, on the stage overlay ---

    const presets = PRESETS.map((preset) => {
      const el = h('button', { type: 'button', class: 'tmr__preset', role: 'radio' }, preset.label);
      el.addEventListener('click', () => {
        field.value = '';
        field.classList.remove('is-wrong');
        choose(preset.ms);
        draw();
        el.blur();
      });
      return { el, ms: preset.ms };
    });
    const tryTyped = (): void => {
      if (!field.value.trim()) return;
      const ms = parseTime(field.value);
      field.classList.remove('is-wrong');
      if (ms === null) {
        // Restarted by reading layout, so a second wrong entry shakes again.
        void field.offsetWidth;
        field.classList.add('is-wrong');
        ctx.audio.sfx('error');
        return;
      }
      choose(ms);
    };
    const field = textField({ placeholder: 'm:ss', maxLength: 6, ariaLabel: 'Time', onSubmit: tryTyped });
    field.classList.add('tmr__field');
    field.addEventListener('change', tryTyped);
    field.addEventListener('keydown', (event) => {
      // Out of the field, so the next Esc reaches the room's pause.
      if (event.key === 'Escape') field.blur();
    });

    const press = (fn: () => void) => (event: MouseEvent) => {
      // Space on a focused button would press it a second time.
      (event.currentTarget as HTMLElement | null)?.blur();
      fn();
    };
    const buttons = {
      start: button({ label: 'Start', onPress: press(start) }),
      resume: button({ label: 'Resume', onPress: press(start) }),
      pause: button({ label: 'Pause', variant: 'soft', onPress: press(pause) }),
      restart: button({ label: 'Restart', icon: 'rotate', variant: 'soft', onPress: press(restart) }),
      reset: button({ label: 'Reset', icon: 'undo', variant: 'soft', onPress: press(reset) }),
    };
    const ROW: Record<Phase, (keyof typeof buttons)[]> = {
      setup: ['start'],
      running: ['pause', 'restart', 'reset'],
      paused: ['resume', 'restart', 'reset'],
      done: ['restart', 'reset'],
    };

    const presetRow = h(
      'div',
      { class: 'tmr__presets' },
      h('div', { class: 'tmr__segments', role: 'radiogroup', 'aria-label': 'Length' }, ...presets.map((p) => p.el)),
      field,
    );
    const actions = h('div', { class: 'tmr__actions' });
    const back = button({ label: 'Back', icon: 'arrow-left', variant: 'soft', onPress: () => ctx.end({ placements: [] }) });
    back.classList.add('tmr__back');
    const root = h('div', { class: 'tmr pp-tv' }, back, h('div', { class: 'tmr__controls' }, presetRow, actions));
    root.dataset.phase = phase;
    ctx.stage.overlay.append(root);

    let shown = '';
    function draw(): void {
      root.dataset.phase = phase;
      presetRow.hidden = phase !== 'setup';
      for (const p of presets) p.el.setAttribute('aria-checked', String(p.ms === durationMs && field.value === ''));
      const key = ROW[phase].join(' ');
      if (key !== shown) {
        shown = key;
        actions.replaceChildren(...ROW[phase].map((id) => buttons[id]));
      }
    }

    const onKey = (event: KeyboardEvent): void => {
      // The runner's pause screen takes Space for itself, and so does a typing field.
      if (frozen || event.defaultPrevented || event.repeat || isTyping(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault();
        if (phase === 'running') pause();
        else if (phase === 'done') restart();
        else start();
      } else if (event.key === 'Enter' && phase === 'setup') {
        event.preventDefault();
        start();
      }
    };
    window.addEventListener('keydown', onKey);

    draw();
    sendPhones();

    // --- Drawing ---

    /** Draws text with every digit in a cell of the same width, so the numbers never wobble as they change. */
    const drawDigits = (g: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number): void => {
      const t = ctx.theme;
      const font = (size: number): string => `${t['weight-display']} ${size}px ${t['font-display']}`;
      g.font = font(100);
      const cell = Math.max(...'0123456789'.split('').map((d) => g.measureText(d)?.width ?? 0));
      const colon = g.measureText(':')?.width ?? 0;
      const width100 = [...text].reduce((sum, c) => sum + (c === ':' ? colon : cell), 0) || 1;
      const size = Math.min(300, (maxWidth / width100) * 100);
      const k = size / 100;
      g.font = font(size);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      let cx = x - (width100 * k) / 2;
      for (const c of text) {
        const w = (c === ':' ? colon : cell) * k;
        g.fillText(c, cx + w / 2, y + size * 0.04);
        cx += w;
      }
    };

    return {
      start() {
        frozen = false;
        // Whatever plays in the room is the room's: no music over it.
        ctx.audio.music(null);
        endsAt = ctx.time.now() + leftMs;
        changed();
      },

      update() {
        if (phase !== 'running') return;
        const now = left();
        if (now <= 0) {
          finish();
          return;
        }
        const s = Math.ceil(now / 1000);
        if (s !== second) {
          second = s;
          if (s <= TICK_FROM) ctx.audio.sfx('tick');
        }
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        const remaining = left();
        const fraction = durationMs > 0 ? Math.min(1, remaining / durationMs) : 0;
        const low = phase === 'running' && remaining <= TICK_FROM * 1000;
        // A slow breath once it is done, and a gentle blink while paused.
        const breath = phase === 'done' ? 0.5 - 0.5 * Math.cos(((now - doneAt) / 2400) * TAU) : 0;
        const blink = phase === 'paused' ? 0.55 + 0.45 * Math.cos((now / 1600) * TAU) : 1;

        g.lineCap = 'round';
        g.lineWidth = RING.width;
        g.beginPath();
        g.arc(RING.x, RING.y, RING.r, 0, TAU);
        g.strokeStyle = t['on-bg'];
        g.globalAlpha = 0.12;
        g.stroke();
        g.globalAlpha = 1;

        const colour = phase === 'done' ? t.good : low ? t.warn : t['on-bg'];
        if (phase === 'done') {
          g.beginPath();
          g.arc(RING.x, RING.y, RING.r, 0, TAU);
          g.lineWidth = RING.width * (1 + breath * 0.35);
          g.strokeStyle = colour;
          g.globalAlpha = 0.55 + breath * 0.45;
          g.stroke();
          g.globalAlpha = 1;
        } else if (fraction > 0) {
          // What is left runs clockwise from the top, and drains back towards it.
          g.beginPath();
          g.arc(RING.x, RING.y, RING.r, -Math.PI / 2, -Math.PI / 2 + TAU * fraction);
          g.strokeStyle = colour;
          g.stroke();
        }

        g.fillStyle = phase === 'done' ? t.good : t['on-bg'];
        g.globalAlpha = blink;
        const inner = (RING.r - RING.width / 2) * 2;
        drawDigits(g, formatTime(remaining), RING.x, RING.y, inner * WIDEST_DIGITS * (1 + breath * 0.04));
        g.globalAlpha = 1;
      },

      paused(paused) {
        frozen = paused;
        // Saved without a wall-clock end while stopped, so a refresh then does not lose time.
        save();
      },

      destroy() {
        window.removeEventListener('keydown', onKey);
        root.remove();
      },
    };
  },
});

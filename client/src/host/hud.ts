// The in-game furniture every game shares (PLAN 5.2): the score strip, the
// clock, banners, the card between rounds and name tags. It is what the SDK
// calls the HUD kit; a game reaches it as `ctx.hud`.
//
// The strip, clock, banners and cards are DOM on the host stage, so they scale
// with it and take the theme like the lobby does. Name tags are drawn on the
// game's canvas, because they move with the players.

import type { Tone } from '../../../shared/controller.ts';
import type { PlayerId } from '../../../shared/protocol.ts';
import type { ThemeTokens } from '../../../shared/theme.ts';
import { avatarSvg, updateAvatar } from '../avatar/index.ts';
import { setPlayerColor } from '../design/index.ts';
import type { HudEnv, HudKit, HudScore, Player, PlayerRef } from '../sdk/types.ts';
import { h, meter, timerClock } from '../ui/index.ts';
import { CLOCK_BOTTOM, HUD_LIP, SAFE_TOP, STRIP_ROWS, STRIP_SIZES, estimateStripBottom } from './hud-layout.ts';
import type { MeterHandle } from '../ui/index.ts';

/** Banners shown at once; an older one leaves early to make room. */
const MAX_BANNERS = 2;
/** Where banners sit when nothing reaches lower: just below one row of the strip and the clock. */
const BANNER_TOP = 196;
/** Space between the strip's last row and the first banner. */
const BANNER_GAP = 16;
const BANNER_MS = 2200;
const INTERSTITIAL_MS = 1800;
/** Time for a banner or a card to animate out before it is removed. */
const LEAVE_MS = 260;

interface ScoreCell {
  el: HTMLElement;
  face: SVGSVGElement;
  value: HTMLElement;
  hearts: MeterHandle | null;
  heartsKey: string;
}

/** Relative luminance of a `#rgb`, `#rrggbb` or `rgb()` colour; null for any other form. */
function luminance(color: string): number | null {
  const text = color.trim();
  let rgb: number[] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    rgb = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  } else {
    const parts = /^rgba?\(([^)]+)\)$/i.exec(text)?.[1]?.split(/[\s,/]+/).filter(Boolean);
    if (parts && parts.length >= 3) rgb = parts.slice(0, 3).map(Number);
  }
  if (!rgb || rgb.some((v) => !Number.isFinite(v))) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whichever of `first` and `second` reads better on `fill`; `first` when it cannot tell. */
function readableOn(fill: string, first: string, second: string): string {
  const [f, a, b] = [fill, first, second].map(luminance);
  if (f === null || a === null || b === null) return first;
  const contrast = (x: number): number => (Math.max(x, f) + 0.05) / (Math.min(x, f) + 0.05);
  return contrast(b) > contrast(a) ? second : first;
}

/** A player's name on the canvas, centred on (x, y): a pill in their colour. */
export function drawNameTag(
  g: CanvasRenderingContext2D,
  player: Player,
  x: number,
  y: number,
  theme: ThemeTokens,
  options: { scale?: number; alpha?: number } = {},
): void {
  const scale = options.scale ?? 1;
  const size = 28 * scale;
  g.save();
  g.globalAlpha *= options.alpha ?? 1;
  g.font = `${theme['weight-display']} ${size}px ${theme['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const width = g.measureText(player.name).width + size * 1.1;
  const height = size * 1.5;
  const left = x - width / 2;
  const top = y - height / 2;
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(left, top, width, height, height / 2);
  else g.rect(left, top, width, height);
  g.fillStyle = player.connected ? player.color.base : theme['on-bg-soft'];
  g.fill();
  g.lineWidth = Math.max(2, theme['outline-width'] * scale);
  // The edge stands off the floor: the dark outline on a pale floor, the pale item colour on a dark one.
  g.strokeStyle = readableOn(theme['world-ground'], theme.outline, theme['world-item']);
  g.stroke();
  // Asleep, the pill is the soft backdrop colour: pale in a dark theme, mid grey in a light one.
  g.fillStyle = player.connected ? player.color.on : readableOn(theme['on-bg-soft'], theme.outline, theme.surface);
  g.fillText(player.name, x, y + size * 0.04);
  g.restore();
}

/**
 * Builds the HUD for one game inside `mount`, a full-stage element that lets
 * clicks through. `env` comes from the session.
 */
export function createHud(mount: HTMLElement, env: HudEnv): HudKit {
  const strip = h('div', { class: 'run-hud__scores', hidden: true });
  const clockSlot = h('div', { class: 'run-hud__clock', hidden: true });
  const tray = h('div', { class: 'run-hud__banners', role: 'status' });
  const root = h('div', { class: 'run-hud' }, strip, clockSlot, tray);
  mount.append(root);

  const cells = new Map<PlayerId, ScoreCell>();
  const clock = timerClock({ now: () => env.time.now() });
  clockSlot.append(clock.el);
  const timeouts = new Set<ReturnType<typeof setTimeout>>();
  let card: HTMLElement | null = null;
  let dead = false;
  let shownScores: HudScore[] | null = null;
  /** The strip or the clock changed since they were last measured. */
  let dirty = true;
  let bottom = SAFE_TOP;
  let frame = 0;

  /** The strip's rows as laid out: 0 when it is not laid out at all. */
  const rows = (): number => {
    const tops = new Set<number>();
    for (const cell of cells.values()) if (cell.el.isConnected && cell.el.offsetHeight > 0) tops.add(cell.el.offsetTop);
    return tops.size;
  };

  /**
   * Fits the strip into two rows (smaller cells until it does), then measures
   * where it and the clock end, and puts the banners below that. Done lazily:
   * on the next frame after a change, or at once when a game asks `top()`.
   */
  const measure = (): void => {
    if (!dirty || dead) return;
    dirty = false;
    if (!strip.hidden) {
      let size = shownScores && shownScores.length > 8 ? 1 : 0;
      strip.dataset.size = STRIP_SIZES[size];
      while (size < STRIP_SIZES.length - 1 && rows() > STRIP_ROWS) strip.dataset.size = STRIP_SIZES[++size];
    }
    const laidOut = root.offsetHeight > 0;
    const stripBottom = strip.hidden ? 0 : laidOut ? strip.offsetTop + strip.offsetHeight + HUD_LIP : estimateStripBottom(shownScores);
    const clockBottom = clockSlot.hidden ? 0 : laidOut ? clockSlot.offsetTop + clockSlot.offsetHeight + HUD_LIP : CLOCK_BOTTOM;
    bottom = Math.max(SAFE_TOP, stripBottom, clockBottom);
    tray.style.top = `${Math.max(BANNER_TOP, stripBottom + BANNER_GAP)}px`;
  };

  const changed = (): void => {
    dirty = true;
    if (frame || typeof requestAnimationFrame !== 'function') return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  };
  // Fonts arriving late change the strip's width, and so how it wraps.
  void document.fonts?.ready.then(() => changed());

  const later = (ms: number, fn: () => void): void => {
    const id = setTimeout(() => {
      timeouts.delete(id);
      if (!dead) fn();
    }, ms);
    timeouts.add(id);
  };

  const find = (ref: PlayerRef): Player | undefined => {
    const id = typeof ref === 'string' ? ref : ref.id;
    return env.players.find((p) => p.id === id);
  };

  const leave = (el: HTMLElement): void => {
    if (el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    later(LEAVE_MS, () => el.remove());
  };

  function cellFor(player: Player): ScoreCell {
    let cell = cells.get(player.id);
    if (cell) return cell;
    const face = avatarSvg(player.avatar, { size: 64 });
    const value = h('span', { class: 'run-hud__value pp-number' });
    const el = h('div', { class: 'run-hud__cell', 'data-player': player.id }, h('span', { class: 'run-hud__face' }, face), value);
    cell = { el, face, value, hearts: null, heartsKey: '' };
    cells.set(player.id, cell);
    return cell;
  }

  function scores(entries: HudScore[] | null): void {
    if (dead) return;
    changed();
    if (!entries || entries.length === 0) {
      shownScores = null;
      strip.hidden = true;
      return;
    }
    shownScores = entries;
    strip.hidden = false;
    // A size to start from; measuring (before the next paint) may step it down.
    if (!strip.dataset.size) strip.dataset.size = entries.length > 8 ? 's' : 'm';
    const shown = new Set<PlayerId>();
    for (const entry of entries) {
      const player = find(entry.playerId);
      if (!player) continue;
      shown.add(player.id);
      const cell = cellFor(player);
      const asleep = !player.connected;
      setPlayerColor(cell.el, player.avatar.color);
      cell.el.dataset.state = entry.out ? 'out' : asleep ? 'asleep' : 'idle';
      cell.el.setAttribute('aria-label', player.name);
      updateAvatar(cell.face, player.avatar, { size: 64, expression: entry.out ? 'hit' : asleep ? 'asleep' : 'idle' });
      const text = entry.value === undefined ? '' : String(entry.value);
      if (cell.value.textContent !== text) {
        cell.value.textContent = text;
        // A little pop when the number changes, restarted by re-adding the class.
        cell.value.classList.remove('is-bumped');
        void cell.value.offsetWidth;
        if (text !== '') cell.value.classList.add('is-bumped');
      }
      cell.value.hidden = text === '';
      const key = entry.hearts ? `${entry.hearts.total}` : '';
      if (key !== cell.heartsKey) {
        cell.hearts?.el.remove();
        cell.hearts = entry.hearts ? meter({ filled: entry.hearts.filled, total: entry.hearts.total, icon: 'heart' }) : null;
        if (cell.hearts) cell.el.append(cell.hearts.el);
        cell.heartsKey = key;
      } else if (entry.hearts && cell.hearts) {
        cell.hearts.set(entry.hearts.filled);
      }
      // Appending in entry order lets a game reorder the strip (by score, say).
      strip.append(cell.el);
    }
    for (const [id, cell] of cells) {
      if (shown.has(id)) continue;
      cell.el.remove();
      cells.delete(id);
    }
  }

  function timer(spec: { endsAt: number; totalMs: number } | null): void {
    if (dead) return;
    changed();
    if (!spec) {
      clock.stop();
      clockSlot.hidden = true;
      return;
    }
    clockSlot.hidden = false;
    clock.start(spec.endsAt, spec.totalMs);
  }

  function banner(text: string, options: { tone?: Tone; player?: PlayerRef; ms?: number } = {}): void {
    if (dead) return;
    const el = h('div', { class: 'run-hud__banner' });
    el.dataset.tone = options.tone ?? 'neutral';
    const player = options.player === undefined ? undefined : find(options.player);
    if (player) {
      setPlayerColor(el, player.avatar.color);
      el.dataset.player = player.id;
      el.append(h('span', { class: 'run-hud__face' }, avatarSvg(player.avatar, { size: 64, expression: 'happy' })));
    }
    el.append(h('span', {}, text));
    measure();
    tray.append(el);
    const live = [...tray.children].filter((child) => !child.classList.contains('is-leaving')) as HTMLElement[];
    for (const old of live.slice(0, Math.max(0, live.length - MAX_BANNERS))) leave(old);
    later(options.ms ?? BANNER_MS, () => leave(el));
  }

  function interstitial(title: string, options: { subtitle?: string; ms?: number } = {}): Promise<void> {
    if (dead) return Promise.resolve();
    card?.remove();
    const el = h(
      'div',
      { class: 'run-hud__card' },
      h('div', { class: 'run-hud__card-box pp-card' }, h('div', { class: 'run-hud__card-title' }, title), options.subtitle ? h('div', { class: 'run-hud__card-sub' }, options.subtitle) : null),
    );
    card = el;
    root.append(el);
    return new Promise((resolve) => {
      later(options.ms ?? INTERSTITIAL_MS, () => {
        if (card === el) card = null;
        leave(el);
        resolve();
      });
    });
  }

  return {
    scores,
    timer,
    banner,
    interstitial,
    nameTag: (g, player, x, y, options) => drawNameTag(g, player, x, y, env.theme(), options),
    top() {
      measure();
      return bottom;
    },
    destroy() {
      dead = true;
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      for (const id of timeouts) clearTimeout(id);
      timeouts.clear();
      clock.stop();
      root.remove();
    },
  };
}

// @vitest-environment happy-dom
//
// The HUD's top furniture: the score strip keeps to two rows (smaller cells
// when it would wrap to a third), banners sit below the strip however it
// wraps, and `top()` tells a game where the strip and the clock end. The page
// has no layout here, so a small fake lays the strip out: a fixed number of
// cells to a row for each size.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { estimateHudTop, estimateStripBottom } from '../../client/src/host/hud-layout.ts';
import { createHud } from '../../client/src/host/hud.ts';
import type { HudKit, HudScore, Player } from '../../client/src/sdk/types.ts';
import { playerColor } from '../../shared/palette.ts';
import { COLOR_IDS } from '../../shared/palette.ts';
import type { ThemeTokens } from '../../shared/theme.ts';

const HEIGHT = { m: 80, s: 68, xs: 58 } as const;
type Size = keyof typeof HEIGHT;

/** How many cells fit a row, per size: set by each test to stand for wide numbers or hearts. */
let perRow: Record<Size, number> = { m: 6, s: 6, xs: 7 };

function sizeOf(el: Element): Size {
  return ((el.closest('.run-hud__scores') as HTMLElement | null)?.dataset.size as Size | undefined) ?? 'm';
}

const saved: PropertyDescriptor[] = [];

beforeEach(() => {
  const proto = HTMLElement.prototype;
  saved.push(Object.getOwnPropertyDescriptor(proto, 'offsetTop')!, Object.getOwnPropertyDescriptor(proto, 'offsetHeight')!);
  Object.defineProperty(proto, 'offsetTop', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.classList.contains('run-hud__cell')) {
        const size = sizeOf(this);
        const index = [...this.parentElement!.children].indexOf(this);
        return Math.floor(index / perRow[size]) * (HEIGHT[size] + 12);
      }
      if (this.classList.contains('run-hud__scores')) return 54;
      if (this.classList.contains('run-hud__clock')) return 44;
      return 0;
    },
  });
  Object.defineProperty(proto, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hidden) return 0;
      if (this.classList.contains('run-hud')) return 1080;
      if (this.classList.contains('run-hud__cell')) return HEIGHT[sizeOf(this)];
      if (this.classList.contains('run-hud__scores')) {
        const size = this.dataset.size as Size;
        const rows = Math.ceil(this.children.length / perRow[size]);
        return rows * HEIGHT[size] + (rows - 1) * 12;
      }
      if (this.classList.contains('run-hud__clock')) return 164;
      return 0;
    },
  });
});

afterEach(() => {
  const proto = HTMLElement.prototype;
  Object.defineProperty(proto, 'offsetTop', saved.shift()!);
  Object.defineProperty(proto, 'offsetHeight', saved.shift()!);
  document.body.textContent = '';
});

function players(n: number): Player[] {
  return Array.from({ length: n }, (_, i) => {
    const color = COLOR_IDS[i % COLOR_IDS.length]!;
    return { id: `p${i + 1}`, index: i, name: `P${i + 1}`, avatar: { color, body: 'round', face: 'dots', extra: 'none' }, color: playerColor(color), connected: true };
  });
}

function hudFor(list: Player[]): { hud: HudKit; mount: HTMLElement } {
  const mount = document.createElement('div');
  document.body.append(mount);
  const hud = createHud(mount, {
    stage: {} as never,
    time: { now: () => 0 } as never,
    players: list,
    theme: () => ({}) as ThemeTokens,
  });
  return { hud, mount };
}

const entries = (list: Player[], hearts = false): HudScore[] => list.map((p, i) => ({ playerId: p.id, value: i * 7, ...(hearts ? { hearts: { filled: 2, total: 3 } } : {}) }));
const strip = (mount: HTMLElement): HTMLElement => mount.querySelector('.run-hud__scores')!;
const tray = (mount: HTMLElement): HTMLElement => mount.querySelector('.run-hud__banners')!;

describe('the score strip', () => {
  it('keeps one row of a few players, and banners where they always were', () => {
    perRow = { m: 6, s: 6, xs: 7 };
    const list = players(4);
    const { hud, mount } = hudFor(list);
    hud.scores(entries(list));
    expect(hud.top()).toBe(54 + 80 + 6);
    expect(strip(mount).dataset.size).toBe('m');
    hud.banner('Sam wins');
    expect(tray(mount).style.top).toBe('196px');
  });

  it('steps down to smaller cells rather than take a third row, and banners go below the second', () => {
    // Twelve with hearts: five to a row at the small size would make three rows.
    perRow = { m: 4, s: 5, xs: 6 };
    const list = players(12);
    const { hud, mount } = hudFor(list);
    hud.scores(entries(list, true));
    const top = hud.top();
    expect(strip(mount).dataset.size).toBe('xs');
    expect(top).toBe(54 + 58 * 2 + 12 + 6);
    hud.banner('Closing in');
    expect(Number.parseFloat(tray(mount).style.top)).toBeGreaterThanOrEqual(196);

    // Two rows of the small size fit: no need to go smaller.
    perRow = { m: 4, s: 6, xs: 7 };
    hud.scores(entries(list, true));
    expect(hud.top()).toBe(54 + 68 * 2 + 12 + 6);
    expect(strip(mount).dataset.size).toBe('s');
  });

  it('puts banners below a strip of two big rows', () => {
    perRow = { m: 5, s: 6, xs: 7 };
    const list = players(8);
    const { hud, mount } = hudFor(list);
    hud.scores(entries(list));
    expect(strip(mount).dataset.size).toBe('m');
    const bottom = hud.top();
    expect(bottom).toBe(54 + 80 * 2 + 12 + 6);
    hud.banner('Sam is out');
    expect(tray(mount).style.top).toBe(`${bottom + 16}px`);
  });

  it('counts the clock in top(), and says the safe top with nothing up', () => {
    perRow = { m: 6, s: 6, xs: 7 };
    const list = players(3);
    const { hud } = hudFor(list);
    expect(hud.top()).toBe(54);
    hud.timer({ endsAt: 60_000, totalMs: 60_000 });
    expect(hud.top()).toBe(44 + 164 + 6);
    hud.timer(null);
    hud.scores(entries(list));
    expect(hud.top()).toBe(54 + 80 + 6);
    hud.scores(null);
    expect(hud.top()).toBe(54);
  });

  it('has numbers for a game test, with no page to measure', () => {
    expect(estimateStripBottom(null)).toBe(0);
    expect(estimateStripBottom(entries(players(4)))).toBe(54 + 80 + 6);
    expect(estimateStripBottom(entries(players(8)))).toBe(54 + 80 * 2 + 12 + 6);
    expect(estimateStripBottom(entries(players(12)))).toBe(54 + 68 * 2 + 12 + 6);
    expect(estimateHudTop(null, true)).toBe(214);
    expect(estimateHudTop(entries(players(12)), true)).toBe(214);
  });
});

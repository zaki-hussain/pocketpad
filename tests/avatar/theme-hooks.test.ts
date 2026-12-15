// @vitest-environment happy-dom
// The optional theme hooks for avatars (shared/theme.ts): --avatar-paper and
// --avatar-ring. Cute sets neither and must draw what it always drew.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AvatarSpec } from '../../shared/avatar.ts';
import { avatarLayers, avatarMarkup, drawAvatar } from '../../client/src/avatar/index.ts';

interface Paint {
  op: 'fill' | 'stroke';
  style: string;
}

/** A canvas that records the colour of every fill and stroke. */
function recorder(): { ctx: CanvasRenderingContext2D; paints: Paint[] } {
  const paints: Paint[] = [];
  const state: Record<string, unknown> = { strokeStyle: '', fillStyle: '', lineWidth: 1, globalAlpha: 1 };
  const stack: Record<string, unknown>[] = [];
  const ctx: Record<string, unknown> = {
    save: () => stack.push({ ...state }),
    restore: () => Object.assign(state, stack.pop()),
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    beginPath: () => {},
    ellipse: () => {},
    clip: () => {},
    fill: () => paints.push({ op: 'fill', style: String(state.fillStyle) }),
    stroke: () => paints.push({ op: 'stroke', style: String(state.strokeStyle) }),
  };
  const proxy = new Proxy(ctx, {
    get: (target, key: string) => (key in target ? target[key] : state[key]),
    set: (_target, key: string, value) => {
      state[key] = value;
      return true;
    },
  });
  return { ctx: proxy as unknown as CanvasRenderingContext2D, paints };
}

const spec: AvatarSpec = { color: 'cocoa', body: 'round', face: 'dots', extra: 'cap' };
const layers = avatarLayers(spec, 'idle');
/** Paints for the avatar alone, with no ring. */
const bare = layers.reduce((n, l) => n + (l.fill ? 1 : 0) + (l.stroke ? 1 : 0), 0);
const silhouettes = layers.filter((l) => l.sil).length;
const root = document.documentElement;

const CUTE = { '--outline': '#2b2140', '--surface': '#fff7e8' };
const DARK = { '--outline': '#05070a', '--surface': '#10131a', '--avatar-paper': '#eef1f6', '--avatar-ring': '#d9dee8' };

let themes = 0;
/** Applies a theme's variables under a fresh name, so the avatar code reads them again. */
function theme(vars: Record<string, string>): void {
  root.removeAttribute('style');
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.theme = `test-${++themes}`;
}

function draw(ring?: boolean): Paint[] {
  const { ctx, paints } = recorder();
  drawAvatar(ctx, spec, 100, 100, 96, ring === undefined ? {} : { ring });
  return paints;
}

/** The ring strokes come first, one per silhouette layer, before the avatar itself. */
const ringOf = (paints: Paint[]): string[] => paints.slice(0, paints.length - bare).map((p) => p.style);

beforeAll(() => {
  (globalThis as { Path2D?: unknown }).Path2D ??= class {
    d: string;
    constructor(d = '') {
      this.d = d;
    }
  };
});

afterEach(() => {
  root.removeAttribute('style');
  delete root.dataset.theme;
});

describe('avatar theme hooks', () => {
  it('leaves Cute as it was: no ring unless asked, a ring in the surface colour when asked', () => {
    theme(CUTE);
    const plain = draw();
    expect(plain).toHaveLength(bare);
    expect(plain.map((p) => p.style)).toContain('#fff7e8');
    expect(ringOf(draw(true))).toEqual(Array(silhouettes).fill('#fff7e8'));
    expect(draw(false)).toHaveLength(bare);
  });

  it('uses --avatar-paper for the eye whites instead of the surface', () => {
    theme(DARK);
    const styles = draw(false).map((p) => p.style);
    expect(styles).toContain('#eef1f6');
    expect(styles).not.toContain('#10131a');
  });

  it('rings every avatar in --avatar-ring when the theme sets it, and ring: true uses the same colour', () => {
    theme(DARK);
    expect(ringOf(draw())).toEqual(Array(silhouettes).fill('#d9dee8'));
    expect(ringOf(draw(true))).toEqual(Array(silhouettes).fill('#d9dee8'));
  });

  it('lets ring: false win over the theme ring', () => {
    theme(DARK);
    expect(draw(false)).toHaveLength(bare);
  });

  it('falls back to the paper for ring: true when the theme sets paper but no ring', () => {
    theme({ ...CUTE, '--avatar-paper': '#eef1f6' });
    expect(draw()).toHaveLength(bare);
    expect(ringOf(draw(true))).toEqual(Array(silhouettes).fill('#eef1f6'));
  });

  it('gives the SVG avatar the same hooks, through the CSS variables', () => {
    const paper = 'var(--avatar-paper, var(--surface, #fff7e8))';
    const plain = avatarMarkup(spec);
    expect(plain).toContain(`fill="${paper}"`);
    expect(plain).not.toContain('--avatar-ring');
    expect(avatarMarkup(spec, { ring: true })).toContain(`stroke="var(--avatar-ring, ${paper})"`);
  });
});

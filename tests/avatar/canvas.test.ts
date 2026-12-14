// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AvatarSpec } from '../../shared/avatar.ts';
import { playerColor } from '../../shared/palette.ts';
import { avatarLayers, drawAvatar } from '../../client/src/avatar/index.ts';

// A canvas that records every drawing call and every style it was given.
interface Call {
  op: string;
  strokeStyle?: unknown;
  fillStyle?: unknown;
  shadowBlur?: number;
  shadowColor?: string;
  lineWidth?: number;
}

function recorder(scale = 1): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = [];
  const state = { strokeStyle: '', fillStyle: '', shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)', lineWidth: 1, globalAlpha: 1 };
  const stack: (typeof state)[] = [];
  let m = { a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 };
  const saved: (typeof m)[] = [];
  const set = new Set<string>();
  const ctx = {
    save: () => {
      stack.push({ ...state });
      saved.push({ ...m });
    },
    restore: () => {
      Object.assign(state, stack.pop());
      m = saved.pop()!;
    },
    translate: () => {},
    rotate: () => {},
    scale: (x: number, y: number) => {
      m = { ...m, a: m.a * x, b: m.b * x, c: m.c * y, d: m.d * y };
    },
    getTransform: () => ({ ...m }),
    beginPath: () => {},
    ellipse: () => {},
    clip: () => {},
    fill: () => calls.push({ op: 'fill', fillStyle: state.fillStyle, shadowBlur: state.shadowBlur }),
    stroke: () =>
      calls.push({ op: 'stroke', strokeStyle: state.strokeStyle, shadowBlur: state.shadowBlur, shadowColor: state.shadowColor, lineWidth: state.lineWidth }),
  };
  const proxy = new Proxy(ctx, {
    get: (target, key: string) => (key in target ? target[key as keyof typeof target] : state[key as keyof typeof state]),
    set: (_target, key: string, value) => {
      set.add(key);
      (state as Record<string, unknown>)[key] = value;
      return true;
    },
  });
  return { ctx: proxy as unknown as CanvasRenderingContext2D, calls };
}

const spec: AvatarSpec = { color: 'cocoa', body: 'round', face: 'dots', extra: 'cap' };
const root = document.documentElement;

function theme(name: string, vars: Record<string, string>): void {
  root.removeAttribute('style');
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.theme = name;
}

beforeAll(() => {
  class FakePath2D {
    d: string;
    constructor(d = '') {
      this.d = d;
    }
  }
  (globalThis as { Path2D?: unknown }).Path2D ??= FakePath2D;
});

afterEach(() => {
  root.removeAttribute('style');
  delete root.dataset.theme;
});

describe('canvas avatar and the theme glow', () => {
  it('draws no glow and no extra strokes when the glow token is 0px', () => {
    theme('cute', { '--outline': '#2b2140', '--surface': '#fff7e8', '--glow': '0px' });
    const { ctx, calls } = recorder();
    drawAvatar(ctx, spec, 100, 100, 96);
    expect(calls.every((c) => !c.shadowBlur)).toBe(true);
    // One fill or stroke per painted layer property, nothing more.
    const layers = avatarLayers(spec, 'idle');
    const expected = layers.reduce((n, l) => n + (l.fill ? 1 : 0) + (l.stroke ? 1 : 0), 0);
    expect(calls).toHaveLength(expected);
  });

  it('draws a pale rim with a halo in the player colour before the avatar when the theme glows', () => {
    theme('glowing', { '--outline': '#07060f', '--surface': '#0f0d21', '--glow': '10px' });
    const { ctx, calls } = recorder(2);
    drawAvatar(ctx, spec, 100, 100, 96);
    const color = playerColor('cocoa');
    const sil = avatarLayers(spec, 'idle').filter((l) => l.sil);
    const glow = calls.slice(0, sil.length);
    for (const c of glow) {
      expect(c.op).toBe('stroke');
      expect(c.strokeStyle).toBe(color.light);
      expect(c.shadowColor).toBe(color.base);
      // 10px per 100 avatar units, through a 2x stage and a 0.96 avatar scale.
      expect(c.shadowBlur).toBeCloseTo(10 * 2 * 0.96, 5);
    }
    // The avatar itself is drawn after, with the shadow switched back off.
    expect(calls.slice(sil.length).every((c) => !c.shadowBlur)).toBe(true);
  });

  it('takes the paper colour from --avatar-paper when a theme sets it', () => {
    theme('dark-paper', { '--outline': '#07060f', '--surface': '#0f0d21', '--avatar-paper': '#f3f1ff', '--glow': '0px' });
    const { ctx, calls } = recorder();
    drawAvatar(ctx, spec, 100, 100, 96, { ring: true });
    const fills = calls.map((c) => c.fillStyle ?? c.strokeStyle);
    expect(fills).toContain('#f3f1ff');
    expect(fills).not.toContain('#0f0d21');
  });
});

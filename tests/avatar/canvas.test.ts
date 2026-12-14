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
  shadowOffsetX?: number;
  lineWidth?: number;
}

function recorder(scale = 1): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = [];
  const state = { strokeStyle: '', fillStyle: '', shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)', shadowOffsetX: 0, lineWidth: 1, globalAlpha: 1 };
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
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
      m = { a, b, c, d, e, f };
    },
    beginPath: () => {},
    ellipse: () => {},
    clip: () => {},
    fill: () => calls.push({ op: 'fill', fillStyle: state.fillStyle, shadowBlur: state.shadowBlur, shadowColor: state.shadowColor, shadowOffsetX: state.shadowOffsetX }),
    stroke: () =>
      calls.push({
        op: 'stroke',
        strokeStyle: state.strokeStyle,
        shadowBlur: state.shadowBlur,
        shadowColor: state.shadowColor,
        shadowOffsetX: state.shadowOffsetX,
        lineWidth: state.lineWidth,
      }),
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

const layers = avatarLayers(spec, 'idle');
const sil = layers.filter((l) => l.sil);
/** One fill or stroke per painted layer property: the avatar alone. */
const bare = layers.reduce((n, l) => n + (l.fill ? 1 : 0) + (l.stroke ? 1 : 0), 0);
const ringWidths = sil.map((l) => (l.stroke ? (l.width ?? 0) : 0) + 7);

describe('canvas avatar: theme ring and glow', () => {
  it('draws the avatar alone, with no shadow, when the theme sets no ring and a 0px glow (Cute)', () => {
    theme('cute', { '--outline': '#2b2140', '--surface': '#fff7e8', '--glow': '0px' });
    const { ctx, calls } = recorder();
    drawAvatar(ctx, spec, 100, 100, 96);
    expect(calls.every((c) => !c.shadowBlur)).toBe(true);
    expect(calls).toHaveLength(bare);
  });

  it('casts a halo in the player colour from far off, then the theme ring, then the avatar', () => {
    theme('glowing', { '--outline': '#07060f', '--surface': '#0f0d21', '--avatar-ring': '#f3f1ff', '--glow': '10px' });
    const { ctx, calls } = recorder(2);
    drawAvatar(ctx, spec, 100, 100, 96);
    const glow = calls.filter((c) => c.shadowBlur);
    expect(glow.length).toBeGreaterThanOrEqual(sil.length);
    for (const c of glow) {
      expect(c.shadowColor).toBe(playerColor('cocoa').base);
      // 10px per 100 avatar units, through a 2x stage and a 0.96 avatar scale.
      expect(c.shadowBlur).toBeCloseTo(10 * 2 * 0.96, 5);
      // The shape sits far off to the side; only its shadow lands on the avatar.
      expect(c.shadowOffsetX).toBeLessThan(-1000);
    }
    // The halo reaches out as far as the ring does.
    expect(glow.filter((c) => c.op === 'stroke').map((c) => c.lineWidth)).toEqual(ringWidths);
    const rest = calls.slice(glow.length);
    expect(rest.every((c) => !c.shadowBlur)).toBe(true);
    expect(rest.slice(0, sil.length).map((c) => [c.strokeStyle, c.lineWidth])).toEqual(ringWidths.map((w) => ['#f3f1ff', w]));
    expect(rest).toHaveLength(sil.length + bare);
  });

  it('lets ring: false and ring: true win over the theme', () => {
    theme('ringed', { '--outline': '#07060f', '--surface': '#0f0d21', '--avatar-paper': '#eef1f6', '--avatar-ring': '#d9dee8', '--glow': '0px' });
    const off = recorder();
    drawAvatar(off.ctx, spec, 100, 100, 96, { ring: false });
    expect(off.calls).toHaveLength(bare);
    // ring: true draws in the theme's ring colour when it sets one, else the paper.
    const on = recorder();
    drawAvatar(on.ctx, spec, 100, 100, 96, { ring: true });
    expect(on.calls.slice(0, sil.length).map((c) => c.strokeStyle)).toEqual(sil.map(() => '#d9dee8'));

    theme('cute', { '--outline': '#2b2140', '--surface': '#fff7e8', '--glow': '0px' });
    const plain = recorder();
    drawAvatar(plain.ctx, spec, 100, 100, 96, { ring: true });
    expect(plain.calls.slice(0, sil.length).map((c) => c.strokeStyle)).toEqual(sil.map(() => '#fff7e8'));
    expect(plain.calls).toHaveLength(sil.length + bare);
  });

  it('glows without a ring when ring: false', () => {
    theme('glowing', { '--outline': '#07060f', '--surface': '#0f0d21', '--avatar-ring': '#f3f1ff', '--glow': '10px' });
    const { ctx, calls } = recorder();
    drawAvatar(ctx, spec, 100, 100, 96, { ring: false });
    const glow = calls.filter((c) => c.shadowBlur);
    expect(glow.filter((c) => c.op === 'fill')).toHaveLength(sil.length);
    expect(calls.slice(glow.length)).toHaveLength(bare);
    expect(calls.some((c) => c.strokeStyle === '#f3f1ff')).toBe(false);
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

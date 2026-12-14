// The canvas name tag in every theme: a sleeping player's name must stay
// readable on the soft fill, whether the theme is dark (Cute) or light
// (Sketchbook), and Cute must draw exactly what it always drew.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { playerColor } from '../../shared/palette.ts';
import { readThemeTokens } from '../../shared/theme.ts';
import type { ThemeId, ThemeTokens } from '../../shared/theme.ts';
import { drawNameTag } from '../../client/src/host/hud.ts';
import type { Player } from '../../client/src/sdk/types.ts';

/** The token values in a theme's own block, as the browser would read them. */
function tokensOf(id: ThemeId): ThemeTokens {
  const file = id === 'cute' ? 'tokens.css' : `themes/${id}.css`;
  const css = readFileSync(resolve(import.meta.dirname, `../../client/src/design/${file}`), 'utf8');
  const start = css.indexOf(id === 'cute' ? ":root,\n[data-theme='cute'] {" : `[data-theme='${id}'] {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  const values = new Map([...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
  return readThemeTokens((cssVar) => values.get(cssVar) ?? '');
}

/** What the tag drew: the fill behind the name and the colour of the name. */
function drawn(theme: ThemeTokens, connected: boolean): { pill: string; text: string } {
  const out = { pill: '', text: '' };
  let fill = '';
  const g = {
    globalAlpha: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 0,
    strokeStyle: '',
    get fillStyle() {
      return fill;
    },
    set fillStyle(v: string) {
      fill = v;
    },
    save() {},
    restore() {},
    beginPath() {},
    roundRect() {},
    rect() {},
    stroke() {},
    fill() {
      out.pill = fill;
    },
    measureText: (text: string) => ({ width: text.length * 14 }),
    fillText() {
      out.text = fill;
    },
  };
  const player = { id: 'p1', name: 'Sam', connected, color: playerColor('honey') } as unknown as Player;
  drawNameTag(g as unknown as CanvasRenderingContext2D, player, 100, 100, theme);
  return out;
}

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe('name tag', () => {
  it('draws a connected player in their own colour', () => {
    const tag = drawn(tokensOf('cute'), true);
    expect(tag).toEqual({ pill: playerColor('honey').base, text: playerColor('honey').on });
  });

  it('keeps Cute as it was: the outline colour on the soft fill', () => {
    const cute = tokensOf('cute');
    expect(drawn(cute, false)).toEqual({ pill: cute['on-bg-soft'], text: cute.outline });
  });

  it.each(['cute', 'sketchbook'] as const)('keeps a sleeping name readable in %s', (id) => {
    const theme = tokensOf(id);
    const tag = drawn(theme, false);
    expect([theme.outline, theme.surface]).toContain(tag.text);
    // Large text on the TV: 3:1 at the least.
    expect(contrast(tag.text, tag.pill)).toBeGreaterThanOrEqual(3);
  });
});

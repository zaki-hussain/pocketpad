// Marks drawn straight onto a game floor must show on every theme's floor,
// pale (Cute, Sketchbook) or dark (Midnight, Arcade), and Cute must draw
// exactly what it always drew: the name tag's edge and Tank Tussle's shot
// rims, ammo dots and power ring.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { playerColor } from '../../shared/palette.ts';
import { THEME_IDS, readThemeTokens } from '../../shared/theme.ts';
import type { ThemeId, ThemeTokens } from '../../shared/theme.ts';
import { drawNameTag } from '../../client/src/host/hud.ts';
import { floorInk } from '../../client/src/games/tank-tussle/art.ts';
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

/** The colour the name tag's pill edge was stroked in. */
function tagEdge(theme: ThemeTokens): string {
  let stroke = '';
  const g = new Proxy(
    { save() {}, restore() {}, beginPath() {}, roundRect() {}, rect() {}, fill() {}, stroke() {}, fillText() {}, measureText: (text: string) => ({ width: text.length * 14 }) },
    {
      get: (target, key: string) => (key in target ? target[key as keyof typeof target] : key === 'globalAlpha' ? 1 : ''),
      set: (_target, key: string, value) => {
        if (key === 'strokeStyle') stroke = value as string;
        return true;
      },
    },
  );
  const player = { id: 'p1', name: 'Sam', connected: true, color: playerColor('cobalt') } as unknown as Player;
  drawNameTag(g as unknown as CanvasRenderingContext2D, player, 100, 100, theme);
  return stroke;
}

describe('marks on the floor', () => {
  it('keeps Cute as it was: the outline colour', () => {
    const cute = tokensOf('cute');
    expect(floorInk(cute)).toBe(cute.outline);
    expect(tagEdge(cute)).toBe(cute.outline);
  });

  it.each([...THEME_IDS])('stand out from the floor in %s', (id) => {
    const theme = tokensOf(id);
    for (const ink of [floorInk(theme), tagEdge(theme)]) {
      expect([theme.outline, theme['world-item']]).toContain(ink);
      expect(contrast(ink, theme['world-ground'])).toBeGreaterThanOrEqual(3);
    }
  });

  it('turns pale on a dark floor (Midnight)', () => {
    const midnight = tokensOf('midnight');
    expect(floorInk(midnight)).toBe(midnight['world-item']);
    expect(tagEdge(midnight)).toBe(midnight['world-item']);
  });
});

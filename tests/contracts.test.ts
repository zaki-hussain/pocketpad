import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AVATAR_EXTRAS, AVATAR_BODIES, AVATAR_FACES, cleanAvatarPatch, isAvatarSpec, randomAvatar } from '../shared/avatar.ts';
import { PART_TYPES, findPart, partsOf, screenProblems } from '../shared/controller.ts';
import type { ControllerScreen } from '../shared/controller.ts';
import { MAX_PLAYERS } from '../shared/limits.ts';
import { COLOR_IDS, PLAYER_COLORS, firstFreeColor } from '../shared/palette.ts';
import { clockOffset, decodeAxis, encodeAxis, isRoomCode, isValidName, sameName } from '../shared/protocol.ts';
import { scoreDeltas } from '../shared/scoring.ts';
import { PLAYER_VARS, THEME_IDS, THEME_TOKEN_NAMES, readThemeTokens, tokenVar } from '../shared/theme.ts';

const tokensCss = readFileSync(resolve(import.meta.dirname, '../client/src/design/tokens.css'), 'utf8');

/** Raw value of a custom property in the first block that declares it. */
function cssValue(name: string): string | undefined {
  const match = tokensCss.match(new RegExp(`${name}:\\s*([^;]+);`));
  return match?.[1]?.trim();
}

describe('theme tokens', () => {
  it('every token in shared/theme.ts has a value in tokens.css', () => {
    const missing = THEME_TOKEN_NAMES.filter((name) => cssValue(tokenVar(name)) === undefined);
    expect(missing).toEqual([]);
  });

  it('tokens.css declares the per-player variables', () => {
    for (const cssVar of Object.values(PLAYER_VARS)) expect(cssValue(cssVar)).toBeDefined();
  });

  it.each(THEME_IDS.filter((id) => id !== 'cute'))('the %s theme file gives every token a value in its own block', (id) => {
    const file = readFileSync(resolve(import.meta.dirname, `../client/src/design/themes/${id}.css`), 'utf8');
    const start = file.indexOf(`[data-theme='${id}'] {`);
    expect(start).toBeGreaterThanOrEqual(0);
    const block = file.slice(start, file.indexOf('\n}', start));
    const missing = THEME_TOKEN_NAMES.filter((name) => !new RegExp(`${tokenVar(name)}:\\s*[^;]+;`).test(block));
    expect(missing).toEqual([]);
  });

  it('numeric tokens parse to numbers', () => {
    const tokens = readThemeTokens((v) => cssValue(v) ?? '');
    expect(tokens['radius-m']).toBe(16);
    expect(tokens['dur-fast']).toBe(150);
    expect(tokens.wobble).toBe(0);
    expect(tokens.ink).toBe('#2b2140');
  });
});

describe('palette and avatars', () => {
  it('has more colours than player slots, all distinct', () => {
    expect(PLAYER_COLORS.map((c) => c.id)).toEqual([...COLOR_IDS]);
    expect(new Set(PLAYER_COLORS.map((c) => c.base)).size).toBe(COLOR_IDS.length);
    expect(COLOR_IDS.length).toBeGreaterThan(MAX_PLAYERS);
  });

  it('hands out the first free colour', () => {
    expect(firstFreeColor([])).toBe('cherry');
    expect(firstFreeColor(['cherry', 'honey'])).toBe('tangerine');
    expect(firstFreeColor(COLOR_IDS)).toBeNull();
  });

  it('has the planned number of avatar parts', () => {
    expect([AVATAR_BODIES.length, AVATAR_FACES.length, AVATAR_EXTRAS.length]).toEqual([6, 8, 10]);
  });

  it('validates and cleans avatars', () => {
    expect(isAvatarSpec(randomAvatar('teal'))).toBe(true);
    expect(isAvatarSpec({ color: 'teal', body: 'cube', face: 'dots', extra: 'none' })).toBe(false);
    expect(cleanAvatarPatch({ color: 'nope', body: 'bean', extra: 1 })).toEqual({ body: 'bean' });
  });
});

describe('scoring', () => {
  it('scores by placement group, sharing ties and teams', () => {
    expect(scoreDeltas([['a'], ['b', 'c'], ['d'], ['e'], ['f']])).toEqual([
      { playerId: 'a', points: 10, win: true },
      { playerId: 'b', points: 7, win: false },
      { playerId: 'c', points: 7, win: false },
      { playerId: 'd', points: 5, win: false },
      { playerId: 'e', points: 3, win: false },
      { playerId: 'f', points: 1, win: false },
    ]);
  });

  it('ignores empty groups and repeated players', () => {
    expect(scoreDeltas([[], ['a'], ['a', 'b']])).toEqual([
      { playerId: 'a', points: 10, win: true },
      { playerId: 'b', points: 7, win: false },
    ]);
  });
});

describe('controller screens', () => {
  const pad: ControllerScreen = {
    template: 'gamepad',
    left: { type: 'joystick', id: 'move' },
    right: [{ type: 'button', id: 'fire', label: 'Fire', icon: 'bolt' }],
    status: { type: 'status', id: 'status', hearts: { filled: 3, total: 3 } },
  };

  it('lists and finds parts', () => {
    expect(partsOf(pad).map((p) => p.id)).toEqual(['status', 'move', 'fire']);
    expect(findPart(pad, 'fire')?.type).toBe('button');
    expect(PART_TYPES).toHaveLength(10);
  });

  it('reports unrenderable screens', () => {
    expect(screenProblems(pad)).toEqual([]);
    const four = { ...pad, right: [1, 2, 3, 4].map((n) => ({ type: 'button' as const, id: `b${n}`, label: 'X' })) };
    expect(screenProblems(four)).toHaveLength(1);
    const clash = { ...pad, right: [{ type: 'button' as const, id: 'move', label: 'X' }] };
    expect(screenProblems(clash)).toHaveLength(1);
  });
});

describe('protocol helpers', () => {
  it('round-trips axis values and clamps them', () => {
    expect(decodeAxis(encodeAxis(0.57))).toBeCloseTo(0.57, 2);
    expect(encodeAxis(4)).toBe(100);
    expect(encodeAxis(-4)).toBe(-100);
  });

  it('checks codes and names', () => {
    expect(isRoomCode('048291')).toBe(true);
    expect(isRoomCode('48291')).toBe(false);
    expect(isRoomCode('48291a')).toBe(false);
    expect(isValidName('Sam')).toBe(true);
    expect(isValidName(' Sam')).toBe(false);
    expect(isValidName('')).toBe(false);
    expect(isValidName('x'.repeat(13))).toBe(false);
    expect(sameName('SAM', 'sam')).toBe(true);
  });

  it('estimates the clock offset from a ping', () => {
    // Sent at 1000, server stamped 5050 mid-trip, received at 1100: server is 4000 ahead.
    expect(clockOffset({ t: 'pong', c: 1000, s: 5050 }, 1100)).toBe(4000);
  });
});

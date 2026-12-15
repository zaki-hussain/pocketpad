// The platform kit's demo game: its levels are valid, and it plays through all
// three rounds (shared, teams, run) to the end with bodies drawn as avatars.

import { describe, expect, it } from 'vitest';

import game from '../../client/src/games/_platform-kit/demo/host.ts';
import { DEMO_LEVEL, DEMO_TILES, RUN_LEVEL } from '../../client/src/games/_platform-kit/demo/levels.ts';
import { makeTileset, validateLevel } from '../../client/src/games/_platform-kit/index.ts';
import { playGame, settle } from './harness.ts';

describe('platform kit demo', () => {
  it('has valid levels', () => {
    const tiles = makeTileset(DEMO_TILES);
    expect(validateLevel(DEMO_LEVEL, { tiles, spawns: 4, require: ['exit', 'switch', 'gate', 'gem', 'anchor', 'platform', 'zone', 'box', 'lamp'] })).toEqual([]);
    expect(validateLevel(RUN_LEVEL, { tiles, spawns: 4, require: ['exit', 'zone'] })).toEqual([]);
  });

  for (const players of [1, 6, 12]) {
    it(`plays all three rounds with ${players} player${players === 1 ? '' : 's'}`, async () => {
      const t = playGame(game, { players });
      t.go();
      t.run(3000);
      expect(t.drawn().length).toBe(players);
      for (let i = 0; i < 3 && t.ended.length === 0; i += 1) {
        t.run(62_000);
        await settle();
      }
      expect(t.hud.banners.slice(0, 1)).toEqual(['Shared']);
      expect(t.hud.banners).toContain('Teams');
      expect(t.hud.banners).toContain('Run');
      expect(t.ended[0]?.type).toBe('finished');
    });
  }
});

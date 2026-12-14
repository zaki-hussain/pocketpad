// Scratch: probe the feel of the magnets on the real kit. Not committed.
import { appendFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';

import { TILE, getBody } from '../../client/src/games/_platform-kit/index.ts';
import { Room } from '../../client/src/games/magnet-mates/room.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

const OUT = '/tmp/magnet-mates-probe.log';
writeFileSync(OUT, '');

it('walk under the bars', () => {
  const room = new Room(2, ['p1', 'p2'], 1);
  room.poles = { p1: 1, p2: 1 };
  let t = 0;
  const reader = { stick: (id: string) => (id === 'p2' && t > 100 ? { x: 0.5, y: 0 } : { x: 0, y: 0 }), awake: () => true };
  const lines: string[] = [];
  for (; t < 2500; t += STEP_MS) {
    room.update(reader);
    const b = getBody(room.world, 'p2')!;
    lines.push(`${Math.round(t)} x${(b.x / TILE).toFixed(3)} y${(b.y / TILE).toFixed(3)} vy${Math.round(b.vy)} g${b.ground ? 1 : 0} held${room.held.has('p2') ? 1 : 0} support:${b.supportId ?? '-'} tune:${JSON.stringify(b.tune)}`);
  }
  appendFileSync(OUT, lines.join('\n') + '\n');
});

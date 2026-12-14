// The client net layer against the real server (PLAN 2.4 – 2.6, 3.5): real
// HostClient and PhoneClient instances, real WebSockets, real timers. Each test
// builds its own server, so they run side by side.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, describe, expect, it } from 'vitest';
import type { RosterChange } from '../../client/src/net/clients.ts';
import { HOST_ABSENCE_TIMEOUT_MS, MAX_PLAYERS, PING_TIMEOUT_MS } from '../../shared/limits.ts';
import { COLOR_IDS } from '../../shared/palette.ts';
import { PROTOCOL_VERSION, decodeAxis } from '../../shared/protocol.ts';
import type { ErrorCode, HostToPhone, PhoneToHost, PlayerPublic } from '../../shared/protocol.ts';
import { World, pause, status, until, untilStatus } from './devices.ts';
import type { Phone } from './devices.ts';

const workDir = mkdtempSync(join(tmpdir(), 'pocketpad-integration-'));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** One test with its own world, always torn down. */
function scenario(name: string, run: (world: World) => Promise<void>, timeoutMs = 15_000): void {
  it.concurrent(
    name,
    async () => {
      const world = new World();
      try {
        await run(world);
      } finally {
        await world.cleanup();
      }
    },
    timeoutMs,
  );
}

function names(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `P${i + 1}`);
}

function playerIn(client: { room: { get(): { players: PlayerPublic[] } | null } }, id: string): PlayerPublic | undefined {
  return client.room.get()?.players.find((p) => p.id === id);
}

describe.concurrent('a party', () => {
  scenario('fills a room: everyone sees everyone, in their own colour', async (world) => {
    await world.serve();
    const hostPage = world.hostOn();
    const roster: RosterChange[] = [];
    hostPage.client.onRoster((change) => roster.push(change));
    const opened = await hostPage.client.open({ theme: 'arcade' });
    expect(opened).toMatchObject({ resumed: false, resumeFailed: false });
    expect(opened.code).toMatch(/^\d{6}$/);
    expect(opened.room).toMatchObject({ phase: 'lobby', theme: 'arcade', hostConnected: true, players: [] });
    expect(hostPage.client.savedSession()).toMatchObject({ code: opened.code });

    const phones: Phone[] = [];
    for (const name of ['Ada', ' Bo ', 'Cy', 'Di']) phones.push(await world.phone(opened.code, name));
    const room = await until(() => {
      const r = hostPage.client.room.get();
      return r && r.players.length === 4 ? r : null;
    }, 'four players');

    expect(room.players.map((p) => p.name)).toEqual(['Ada', 'Bo', 'Cy', 'Di']);
    expect(new Set(room.players.map((p) => p.avatar.color)).size).toBe(4);
    expect(room.players.every((p) => p.connected && p.session === 1 && p.score === 0)).toBe(true);
    expect(roster.filter((c) => c.type === 'joined')).toHaveLength(4);
    expect(roster.filter((c) => c.type === 'attached')).toHaveLength(4);

    // Every phone ends up with the same picture, and knows which player it is.
    for (const phone of phones) {
      await until(() => phone.client.room.get()?.players.length === 4, 'the phone to see four players');
      expect(phone.client.me()?.id).toBe(phone.id);
      expect(status(phone.client)).toBe('open');
      expect(phone.client.savedSession()).toMatchObject({ code: opened.code, playerId: phone.id });
    }
    // One connection each, one hello each.
    expect(world.server.hub.connectionCount).toBe(5);
    for (const phone of phones) expect(phone.device.sockets).toHaveLength(1);
  });

  scenario('refuses a join and leaves no connection behind (one hello per connection)', async (world) => {
    await world.serve();
    const host = await world.host();
    await world.phone(host.code, 'Ada');
    const page = world.phoneOn();

    const refused = async (code: string, name: string): Promise<ErrorCode | string> => {
      const result = await page.client.join(code, name);
      return result.ok ? 'joined' : result.reason === 'error' ? result.code : result.reason;
    };
    const wrongCode = host.code === '000000' ? '000001' : '000000';
    expect(await refused(wrongCode, 'Bo')).toBe('room-not-found');
    expect(await refused(host.code, 'ada')).toBe('name-taken');
    expect(await refused(host.code, '   ')).toBe('name-invalid');
    host.client.setLocked(true);
    await until(() => host.client.room.get()?.locked, 'the lock');
    expect(await refused(host.code, 'Bo')).toBe('room-locked');
    expect(status(page.client)).toBe('idle');
    expect(page.client.savedSession()).toBeNull();

    // Each refused attempt that reached the server used its own connection and closed it.
    expect(page.device.sentOf('player:join')).toHaveLength(3);
    expect(page.device.sockets).toHaveLength(3);
    await until(() => world.server.hub.connectionCount === 2, 'the refused connections to close');

    // The same page can still get in once the door is open.
    host.client.setLocked(false);
    await until(() => host.client.room.get()?.locked === false, 'the unlock');
    expect(await refused(host.code, 'Bo')).toBe('joined');
    expect(page.device.sockets).toHaveLength(4);
  });

  scenario('fills to twelve and refuses a thirteenth', async (world) => {
    await world.serve();
    const { host } = await world.party(names(MAX_PLAYERS));
    const colours = host.client.room.get()!.players.map((p) => p.avatar.color);
    expect(new Set(colours).size).toBe(MAX_PLAYERS);
    const extra = world.phoneOn();
    expect(await extra.client.join(host.code, 'Late')).toEqual({ ok: false, reason: 'error', code: 'room-full' });
  });
});

describe.concurrent('relay', () => {
  scenario('carries screens out and input back, in the compact form', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo', 'Cy']);
    const [ada, bo, cy] = phones as [Phone, Phone, Phone];
    const got = new Map<string, HostToPhone[]>(phones.map((p) => [p.id, []]));
    for (const phone of phones) phone.client.onHostMessage((payload) => got.get(phone.id)!.push(payload));
    const fromPhones: [string, PhoneToHost][] = [];
    host.client.onPlayerMessage((from, payload) => fromPhones.push([from, payload]));

    const screen = { template: 'tap', zone: { type: 'tap', id: 'flap' } } as const;
    expect(host.client.send(ada.id, ['s', screen as never, 1])).toBe(true);
    expect(host.client.send('*', ['b', 'turn'])).toBe(true);
    expect(host.client.send([bo.id, cy.id, 'nobody'], ['b', 'win'])).toBe(true);
    expect(host.client.send(ada.id, ['p', 'flap', { disabled: true } as never, 1])).toBe(true);
    expect(host.client.send('*', ['b', 'tap'])).toBe(true);
    await until(() => phones.every((p) => got.get(p.id)!.some((m) => m[0] === 'b' && m[1] === 'tap')), 'the last buzz');

    expect(got.get(ada.id)).toEqual([['s', screen, 1], ['b', 'turn'], ['p', 'flap', { disabled: true }, 1], ['b', 'tap']]);
    expect(got.get(bo.id)).toEqual([['b', 'turn'], ['b', 'win'], ['b', 'tap']]);
    expect(got.get(cy.id)).toEqual([['b', 'turn'], ['b', 'win'], ['b', 'tap']]);

    // Input comes back tagged with its sender, in order, axis values as small integers.
    ada.client.inputs.set('move', 0.5, -1);
    expect(ada.client.sendEvent('flap', { n: 'down' }, 1)).toBe(true);
    bo.client.inputs.set('move', -0.25, 0);
    await pause(60); // past the 30 Hz gap, so the release is its own frame
    ada.client.inputs.release('move');
    expect(ada.client.sendEvent('flap', { n: 'up', ms: 60 }, 1)).toBe(true);
    await until(() => fromPhones.some(([from, m]) => from === ada.id && m[0] === 'e' && m[2].n === 'up'), "Ada's release");

    expect(fromPhones.filter(([from]) => from === ada.id).map(([, m]) => m)).toEqual([
      ['a', 'move', 50, -100],
      ['e', 'flap', { n: 'down' }, 1],
      ['a', 'move', 0, 0],
      ['e', 'flap', { n: 'up', ms: 60 }, 1],
    ]);
    expect(fromPhones.filter(([from]) => from === bo.id).map(([, m]) => m)).toEqual([['a', 'move', -25, 0]]);
    expect(decodeAxis(-25)).toBe(-0.25);
    // On the wire it really is the tuple, wrapped once.
    expect(ada.device.sentOf('relay')[0]).toEqual({ t: 'relay', d: ['a', 'move', 50, -100] });
  });

  scenario('sends at most thirty axis frames a second and always ends on zero', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    const axis: PhoneToHost[] = [];
    host.client.onPlayerMessage((_from, payload) => axis.push(payload));

    const started = Date.now();
    for (let i = 0; Date.now() - started < 500; i++) {
      ada.client.inputs.set('move', Math.sin(i / 7), Math.cos(i / 5));
      await pause(2);
    }
    ada.client.inputs.release('move');
    await until(() => {
      const last = axis.at(-1);
      return last && last[0] === 'a' && last[2] === 0 && last[3] === 0;
    }, 'the final zero');
    expect(axis.length).toBeGreaterThan(8);
    expect(axis.length).toBeLessThanOrEqual(18); // 0.5 s at 30 Hz, plus the release
  });
});

describe.concurrent('a phone that drops', () => {
  scenario('comes back by itself as the same player, with its score and a new session', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const ada = phones[0]!;
    const attached: PlayerPublic[] = [];
    const roster: RosterChange[] = [];
    host.client.onPlayerSession((player) => attached.push(player));
    host.client.onRoster((change) => roster.push(change));
    let reconnected = 0;
    ada.client.onReconnected(() => reconnected++);
    const axis: PhoneToHost[] = [];
    host.client.onPlayerMessage((from, payload) => {
      if (from === ada.id && payload[0] === 'a') axis.push(payload);
    });

    host.client.addScores([{ playerId: ada.id, points: 7, win: true }]);
    await until(() => ada.client.me()?.score === 7, 'the score');
    ada.client.inputs.set('move', 1, 0); // thumb held on the stick
    await until(() => axis.length === 1, 'the held stick');

    ada.device.cut();
    await until(() => playerIn(host.client, ada.id)?.connected === false, 'the host to see Ada asleep');
    expect(roster).toContainEqual({ type: 'connection', player: expect.objectContaining({ id: ada.id, connected: false }) });

    await until(() => playerIn(host.client, ada.id)?.connected === true, 'Ada back');
    await untilStatus(ada.client, 'open');
    expect(ada.client.playerId).toBe(ada.id);
    expect(ada.client.me()).toMatchObject({ name: 'Ada', score: 7, wins: 1, session: 2, connected: true });
    expect(playerIn(host.client, ada.id)).toMatchObject({ score: 7, session: 2 });
    expect(attached.map((p) => [p.id, p.session])).toEqual([[ada.id, 2]]);
    expect(reconnected).toBe(1);
    expect(ada.device.sockets).toHaveLength(2);
    expect(ada.device.sentOf('player:rejoin')).toHaveLength(1);
    // The stick is still held, so the host is told again.
    await until(() => axis.length === 2, 'the stick re-sent');
    expect(axis[1]).toEqual(['a', 'move', 100, 0]);
  });

  scenario('is put away and picked up again: the stick is let go at once, and a healthy link is kept', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    const axis: PhoneToHost[] = [];
    host.client.onPlayerMessage((_from, payload) => axis.push(payload));
    ada.client.inputs.set('move', 1, 0);
    await until(() => axis.length === 1, 'the held stick');

    ada.device.hide(); // the page is hidden: nothing may be left held, and it cannot wait for a timer
    await until(() => axis.length === 2, 'the release');
    expect(axis[1]).toEqual(['a', 'move', 0, 0]);

    // Back after a moment: the link is checked, answers, and is kept.
    ada.device.wake();
    await pause(3_400); // past the wake check
    expect(status(ada.client)).toBe('open');
    expect(ada.device.sockets).toHaveLength(1);
    expect(playerIn(host.client, ada.id)).toMatchObject({ connected: true, session: 1 });

    // Back after a long sleep, with a link that looks open but has heard nothing
    // for longer than a dead one would stay quiet: no waiting, a fresh connection.
    ada.device.skewMs += 5 * 60 * 1000;
    const woke = Date.now();
    ada.device.wake();
    await until(() => playerIn(host.client, ada.id)?.session === 2, 'the fresh connection');
    await untilStatus(ada.client, 'open');
    expect(Date.now() - woke).toBeLessThan(1_000);
    expect(ada.device.sockets).toHaveLength(2);
    expect(ada.client.me()).toMatchObject({ id: ada.id, connected: true });
  });

  scenario('reloads its page and is welcomed back from the saved session', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    host.client.addScores([{ playerId: ada.id, points: 3, win: false }]);
    await until(() => ada.client.me()?.score === 3, 'the score');

    ada.client.dispose(); // the old page goes away
    await until(() => playerIn(host.client, ada.id)?.connected === false, 'Ada asleep');
    const reloaded = world.phoneOn(ada.device);
    const result = await reloaded.client.rejoinSaved();
    expect(result).toMatchObject({ ok: true, playerId: ada.id, rejoined: true });
    expect(reloaded.client.me()).toMatchObject({ name: 'Ada', score: 3, session: 2 });

    // A page with nothing saved says so without touching the network.
    const blank = world.phoneOn();
    expect(await blank.client.rejoinSaved()).toEqual({ ok: false, reason: 'no-session' });
    expect(blank.device.sockets).toHaveLength(0);
  });

  scenario('refreshes too fast to be seen leaving: session changes, connected never flips', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    const roster: RosterChange[] = [];
    host.client.onRoster((change) => roster.push(change));

    // The new page is in before the old page's socket has closed.
    const next = world.phoneOn(ada.device);
    expect(await next.client.rejoinSaved()).toMatchObject({ ok: true, playerId: ada.id, rejoined: true });
    await until(() => playerIn(host.client, ada.id)?.session === 2, 'the session to change');
    await untilStatus(ada.client, 'replaced');
    await pause(150);
    expect(roster).toEqual([{ type: 'attached', player: expect.objectContaining({ id: ada.id, session: 2, connected: true }) }]);
  });

  scenario('opens a second tab: the new one wins and the old one stays quiet', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const first = phones[0]!;
    const second = world.phoneOn(first.device);
    expect(await second.client.rejoinSaved()).toMatchObject({ ok: true, playerId: first.id });

    await untilStatus(first.client, 'replaced');
    // The server said so before closing, so the old tab does not fight for the slot.
    expect(first.device.received.filter((f) => f.t === 'replaced')).toHaveLength(1);
    const socketsBefore = first.device.sockets.length;
    await pause(1_200); // well past the first few reconnect delays
    expect(first.device.sockets).toHaveLength(socketsBefore);
    expect(status(first.client)).toBe('replaced');
    expect(status(second.client)).toBe('open');
    expect(playerIn(host.client, first.id)).toMatchObject({ connected: true, session: 2 });
    expect(world.server.hub.connectionCount).toBe(2);
    // The shared saved session still belongs to the player.
    expect(second.client.savedSession()).toMatchObject({ playerId: first.id });

    // Only the new tab hears the host.
    const heard: string[] = [];
    first.client.onHostMessage(() => heard.push('first'));
    second.client.onHostMessage(() => heard.push('second'));
    host.client.send(first.id, ['b', 'tap']);
    await until(() => heard.length > 0, 'the buzz');
    expect(heard).toEqual(['second']);
    expect(first.client.sendToHost(['a', 'move', 1, 1])).toBe(false);
  });

  scenario('lost its storage: it is offered its old player by name and can take it or decline', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Sam', 'Bo']);
    const sam = phones[0]!;
    host.client.addScores([{ playerId: sam.id, points: 9, win: false }]);
    await until(() => sam.client.me()?.score === 9, 'the score');
    sam.device.offline = true; // the old browser is gone for good
    sam.device.cut();
    await until(() => playerIn(host.client, sam.id)?.connected === false, 'Sam asleep');

    // Another browser, nothing saved: it only knows the name.
    const other = world.phoneOn();
    expect(await other.client.join(host.code, 'sam')).toEqual({ ok: false, reason: 'reclaim', name: 'Sam' });
    expect(status(other.client)).toBe('idle');
    expect(host.client.room.get()!.players).toHaveLength(2);

    // Declining: a different name gets a fresh player.
    const result = await other.client.join(host.code, 'Samuel');
    expect(result).toMatchObject({ ok: true, rejoined: false });
    expect(result.ok && result.playerId).not.toBe(sam.id);
    other.client.leave();
    await until(() => host.client.room.get()!.players.length === 2, 'Samuel to leave');

    // Accepting: same player, same score.
    const third = world.phoneOn();
    expect(await third.client.join(host.code, 'SAM')).toEqual({ ok: false, reason: 'reclaim', name: 'Sam' });
    const taken = await third.client.acceptReclaim();
    expect(taken).toMatchObject({ ok: true, playerId: sam.id, rejoined: true });
    expect(third.client.me()).toMatchObject({ name: 'Sam', score: 9, session: 2 });
    expect(third.device.sentOf('player:join').at(-1)).toMatchObject({ name: 'Sam', reclaim: true, v: PROTOCOL_VERSION });
    // The offer and the acceptance each used their own connection.
    expect(third.device.sockets).toHaveLength(2);
    await until(() => playerIn(host.client, sam.id)?.connected === true, 'Sam back');
    expect(host.client.room.get()!.players).toHaveLength(2);
  });

  scenario('loses the welcome and joins again without meeting its own ghost', async (world) => {
    await world.serve();
    const host = await world.host();
    const page = world.phoneOn();
    // The server lets the player in, but the welcome never arrives and the link dies.
    let lost = 0;
    page.device.loseIncoming = (frame) => {
      if (frame.t !== 'player:welcome' || lost > 0) return false;
      lost++;
      setTimeout(() => page.device.cut(), 0);
      return true;
    };
    const result = await page.client.join(host.code, 'Sam');
    expect(result).toMatchObject({ ok: true, rejoined: false });
    expect(page.device.sockets).toHaveLength(2);
    await until(() => playerIn(host.client, page.client.playerId!)?.connected === true, 'Sam connected');
    expect(host.client.room.get()!.players.map((p) => p.name)).toEqual(['Sam']);
  });

  scenario('loses the welcome on a link the server still believes in, and still gets its player', async (world) => {
    await world.serve();
    const host = await world.host();
    const page = world.phoneOn();
    let lost = 0;
    page.device.loseIncoming = (frame) => {
      if (frame.t !== 'player:welcome' || lost > 0) return false;
      lost++;
      return true;
    };
    page.device.zombieOnClose = true; // the dead link stays open on the server's side
    const joining = page.client.join(host.code, 'Sam');
    await until(() => lost === 1, 'the welcome to be lost');
    expect(playerIn(host.client, 'p0')).toMatchObject({ name: 'Sam', connected: true }); // the ghost
    await pause(2_100); // long enough that waking counts the attempt as stuck
    page.device.wake();

    const result = await joining;
    expect(result).toMatchObject({ ok: true, playerId: 'p0', rejoined: false });
    expect(host.client.room.get()!.players.map((p) => p.name)).toEqual(['Sam']);
    await until(() => world.server.hub.connectionCount === 2, 'the ghost link to be dropped');
  });
});

describe.concurrent('the host managing the room', () => {
  scenario('kicks: the phone is told, forgets its session and cannot return as that player', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const [ada, bo] = phones as [Phone, Phone];
    const saved = ada.client.savedSession()!;
    const adaColour = ada.client.me()!.avatar.color;
    const roster: RosterChange[] = [];
    host.client.onRoster((change) => roster.push(change));

    host.client.kick(ada.id);
    await untilStatus(ada.client, 'kicked');
    expect(ada.client.savedSession()).toBeNull();
    await until(() => bo.client.room.get()?.players.length === 1, 'Bo to see Ada gone');
    expect(roster).toContainEqual({ type: 'left', playerId: ada.id });
    await pause(600);
    expect(ada.device.sockets).toHaveLength(1); // it does not try to come back

    // A copy of the old session is refused, and reported as an error on page load.
    const sneaky = world.phoneOn();
    sneaky.device.storage.setItem('pocketpad:player', JSON.stringify(saved));
    expect(await sneaky.client.rejoinSaved()).toEqual({ ok: false, reason: 'error', code: 'bad-token' });
    expect(sneaky.client.savedSession()).toBeNull();

    // The colour is free again.
    expect(await bo.client.claimColor(adaColour)).toBe(true);
  });

  scenario('kicks a phone that is away: it finds out when it comes back', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const ada = phones[0]!;
    ada.device.offline = true;
    ada.device.cut();
    await until(() => playerIn(host.client, ada.id)?.connected === false, 'Ada asleep');
    await untilStatus(ada.client, 'reconnecting');
    host.client.kick(ada.id);
    await until(() => host.client.room.get()!.players.length === 1, 'the kick');

    ada.device.offline = false;
    ada.device.wake();
    await untilStatus(ada.client, 'kicked');
    expect(ada.client.savedSession()).toBeNull();
  });

  scenario('locks: nobody new gets in, but a player already in can come back', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    host.client.setLocked(true);
    await until(() => ada.client.room.get()?.locked, 'the lock');
    const late = world.phoneOn();
    expect(await late.client.join(host.code, 'Bo')).toEqual({ ok: false, reason: 'error', code: 'room-locked' });

    ada.device.cut();
    await until(() => playerIn(host.client, ada.id)?.session === 2, 'Ada back');
    await untilStatus(ada.client, 'open');
  });

  scenario('moves the room through phases, pause, theme and ready', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const [ada, bo] = phones as [Phone, Phone];
    const game = { id: 'timer', name: 'Timer' };

    host.client.setPhase('intro', game);
    await until(() => ada.client.room.get()?.phase === 'intro', 'intro');
    ada.client.setReady(true);
    await until(() => playerIn(host.client, ada.id)?.ready === true, 'Ada ready');
    expect(playerIn(host.client, bo.id)?.ready).toBe(false);

    host.client.setPhase('playing', game);
    host.client.setPaused(true);
    host.client.setTheme('midnight');
    const room = await until(() => {
      const r = bo.client.room.get();
      return r && r.theme === 'midnight' ? r : null;
    }, 'the theme');
    expect(room).toMatchObject({ phase: 'playing', game, paused: true, goAt: null });
    expect(room.players.every((p) => !p.ready)).toBe(true);

    // Someone arriving mid-game watches until the lobby.
    const late = await world.phone(host.code, 'Late');
    expect(late.client.me()?.spectating).toBe(true);
    host.client.setPhase('lobby');
    await until(() => late.client.me()?.spectating === false, 'the lobby');
    expect(late.client.room.get()).toMatchObject({ phase: 'lobby', game: null, paused: false });
  });

  scenario('ends the session even though it closes its socket at once', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    host.client.end();
    expect(status(host.client)).toBe('closed');
    expect(host.client.savedSession()).toBeNull();
    for (const phone of phones) {
      await untilStatus(phone.client, 'closed');
      expect(phone.client.connection.get().reason).toBe('host-ended');
      expect(phone.client.savedSession()).toBeNull();
    }
    await until(() => world.server.hub.roomCount === 0 && world.server.hub.connectionCount === 0, 'the room to be gone');
    await pause(600);
    for (const phone of phones) expect(phone.device.sockets).toHaveLength(1); // nobody reconnects
  });

  scenario('ends the session while offline: it lands when the link is back', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    host.device.offline = true;
    host.device.cut();
    await untilStatus(host.client, 'reconnecting');
    host.client.end();
    host.device.offline = false;
    host.device.wake();
    await untilStatus(host.client, 'closed');
    expect(host.client.connection.get().reason).toBe('host-ended');
    await untilStatus(phones[0]!.client, 'closed');
    expect(world.server.hub.roomCount).toBe(0);
  });

  scenario('sees a player leave for good, even though the phone closes its socket at once', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const [ada, bo] = phones as [Phone, Phone];
    const adaColour = ada.client.me()!.avatar.color;
    const saved = ada.client.savedSession()!;
    ada.client.leave();
    expect(status(ada.client)).toBe('idle');
    expect(ada.client.savedSession()).toBeNull();
    await until(() => host.client.room.get()!.players.length === 1, 'Ada to be gone');
    expect(await bo.client.claimColor(adaColour)).toBe(true);
    const back = world.phoneOn();
    back.device.storage.setItem('pocketpad:player', JSON.stringify(saved));
    expect(await back.client.rejoinSaved()).toEqual({ ok: false, reason: 'error', code: 'bad-token' });
  });
});

describe.concurrent('names and colours', () => {
  scenario('claims a colour: everyone sees it, a clash is refused, and a race has one winner', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo', 'Cy']);
    const [ada, bo, cy] = phones as [Phone, Phone, Phone];
    const held = new Set(host.client.room.get()!.players.map((p) => p.avatar.color));
    const free = COLOR_IDS.filter((c) => !held.has(c));

    expect(await ada.client.claimColor(free[0]!)).toBe(true);
    await until(() => playerIn(host.client, ada.id)?.avatar.color === free[0], 'the host to see the colour');
    await until(() => playerIn(cy.client, ada.id)?.avatar.color === free[0], 'the others to see the colour');
    expect(await ada.client.claimColor(free[0]!)).toBe(true); // already mine

    // Someone else's colour is refused quickly, not after a timeout.
    const errors: string[] = [];
    bo.client.onError((error) => errors.push(error.code));
    const asked = Date.now();
    expect(await bo.client.claimColor(free[0]!)).toBe(false);
    expect(Date.now() - asked).toBeLessThan(1_000);
    expect(errors).toEqual(['color-taken']);

    // Two phones tap the same free colour in the same instant.
    const results = await Promise.all([bo.client.claimColor(free[1]!), cy.client.claimColor(free[1]!)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    await pause(50);
    const colours = host.client.room.get()!.players.map((p) => p.avatar.color);
    expect(new Set(colours).size).toBe(3);
  });

  scenario('changes name and look; a name someone else has is refused', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const [ada, bo] = phones as [Phone, Phone];
    const errors: string[] = [];
    bo.client.onError((error) => errors.push(error.code));

    ada.client.update({ name: '  Ada   Lovelace ', avatar: { body: 'bean' } });
    await until(() => playerIn(host.client, ada.id)?.name === 'Ada Lovelace', 'the new name');
    expect(playerIn(bo.client, ada.id)?.avatar.body).toBe('bean');

    bo.client.update({ name: 'ada lovelace' });
    await until(() => errors.length === 1, 'the refusal');
    expect(errors).toEqual(['name-taken']);
    expect(playerIn(host.client, bo.id)?.name).toBe('Bo');
  });
});

describe.concurrent('the host dropping out', () => {
  scenario('comes back by itself while the phones wait', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const ada = phones[0]!;
    let reconnected = 0;
    host.client.onReconnected(() => reconnected++);
    const attached: PlayerPublic[] = [];
    host.client.onPlayerSession((player) => attached.push(player));
    const fromPhones: PhoneToHost[] = [];
    host.client.onPlayerMessage((_from, payload) => fromPhones.push(payload));

    host.device.offline = true;
    host.device.cut();
    await until(() => ada.client.room.get()?.hostConnected === false, 'the phones to see the host gone');
    await untilStatus(host.client, 'reconnecting');
    expect(status(ada.client)).toBe('open'); // phones stay in the room and wait
    expect(host.client.send('*', ['b', 'tap'])).toBe(false); // relays are not queued
    ada.client.sendEvent('flap', { n: 'down' }, 1); // dropped by the server, not queued
    // Commands issued meanwhile wait for the link.
    host.client.setPaused(true);
    host.client.addScores([{ playerId: ada.id, points: 5, win: false }]);
    await pause(300);

    host.device.offline = false;
    host.device.wake();
    await untilStatus(host.client, 'open');
    await until(() => ada.client.room.get()?.hostConnected === true, 'the phones to see the host back');
    await until(() => ada.client.me()?.score === 5 && ada.client.room.get()?.paused === true, 'the queued commands');
    expect(reconnected).toBe(1);
    expect(host.device.sentOf('host:resume')).toHaveLength(1);
    expect(attached).toEqual([]); // nobody's phone re-attached
    expect(fromPhones).toEqual([]);
    expect(host.client.room.get()!.players.map((p) => [p.name, p.connected])).toEqual([
      ['Ada', true],
      ['Bo', true],
    ]);
  });

  scenario('refreshes its page: same room, same players, same scores', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const ada = phones[0]!;
    host.client.addScores([{ playerId: ada.id, points: 10, win: true }]);
    host.client.setPhase('playing', { id: 'tank-tussle', name: 'Tank Tussle' });
    await until(() => ada.client.room.get()?.phase === 'playing', 'playing');

    host.client.dispose();
    await until(() => ada.client.room.get()?.hostConnected === false, 'the host gone');
    const reloaded = world.hostOn(host.device);
    const attached: PlayerPublic[] = [];
    reloaded.client.onPlayerSession((player) => attached.push(player));
    const opened = await reloaded.client.open();
    expect(opened).toMatchObject({ code: host.code, resumed: true, resumeFailed: false });
    expect(opened.room).toMatchObject({ phase: 'playing', game: { id: 'tank-tussle' }, hostConnected: true });
    expect(opened.room.players.map((p) => [p.name, p.score, p.wins, p.connected])).toEqual([
      ['Ada', 10, 1, true],
      ['Bo', 0, 0, true],
    ]);
    // A fresh page is told about every player, so it sends every controller again.
    expect(attached.map((p) => p.name)).toEqual(['Ada', 'Bo']);
    await until(() => ada.client.room.get()?.hostConnected === true, 'the host back');

    // Commands from the reloaded page are numbered on from where the old page stopped.
    reloaded.client.addScores([{ playerId: ada.id, points: 2, win: false }]);
    await until(() => ada.client.me()?.score === 12, 'the new score');
  });

  scenario('opens in a second tab: the first is told and stops', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const second = world.hostOn(host.device);
    expect(await second.client.open()).toMatchObject({ code: host.code, resumed: true });
    await untilStatus(host.client, 'replaced');
    await pause(800);
    expect(host.device.sockets).toHaveLength(2); // one each; the old tab did not reconnect
    expect(status(second.client)).toBe('open');
    expect(phones[0]!.client.room.get()?.hostConnected).toBe(true);
    expect(second.client.savedSession()).toMatchObject({ code: host.code });
  });

  scenario('finds its saved room gone on page load and starts a new one', async (world) => {
    await world.serve();
    const page = world.hostOn();
    page.device.storage.setItem('pocketpad:host', JSON.stringify({ code: '123456', hostToken: 'long-gone' }));
    const opened = await page.client.open();
    expect(opened).toMatchObject({ resumed: false, resumeFailed: true });
    expect(page.client.savedSession()).toMatchObject({ code: opened.code });
    expect(page.device.sentOf('host:resume')).toHaveLength(1);
    expect(page.device.sentOf('host:create')).toHaveLength(1);

    // And with `fresh` it does not even try the old one.
    const other = world.hostOn(page.device);
    const again = await other.client.open({ fresh: true });
    expect(again).toMatchObject({ resumed: false, resumeFailed: false });
    expect(again.code).not.toBe(opened.code);
  });

  scenario('is given up on after thirty minutes: the room closes for everyone', async (world) => {
    const roomFile = join(workDir, 'timeout.json');
    await world.serve({ roomFile });
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    host.device.offline = true;
    ada.device.offline = true;
    await world.stopServer();
    await untilStatus(ada.client, 'reconnecting');

    // Twenty-nine minutes and fifty-eight seconds pass with the host away.
    const file = JSON.parse(readFileSync(roomFile, 'utf8')) as { savedAt: number; rooms: { hostGoneAt: number }[] };
    const longAgo = Date.now() - HOST_ABSENCE_TIMEOUT_MS + 2_000;
    file.savedAt = longAgo;
    file.rooms[0]!.hostGoneAt = longAgo;
    writeFileSync(roomFile, JSON.stringify(file));
    await world.restartServer({ roomFile });
    ada.device.offline = false;
    ada.device.wake();
    await untilStatus(ada.client, 'open');
    expect(ada.client.room.get()).toMatchObject({ code: host.code, hostConnected: false });

    await untilStatus(ada.client, 'closed', 5_000);
    expect(ada.client.connection.get().reason).toBe('host-timeout');
    expect(ada.client.savedSession()).toBeNull();
    expect(world.server.hub.roomCount).toBe(0);
    // The host comes back to nothing.
    host.device.offline = false;
    host.device.wake();
    await untilStatus(host.client, 'closed');
    expect(host.client.connection.get().reason).toBe('gone');
    expect(host.client.savedSession()).toBeNull();
  });
});

describe.concurrent('commands survive a dying link', () => {
  scenario('scores sent into a dead link are delivered once the link is back, exactly once', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada', 'Bo']);
    const [ada, bo] = phones as [Phone, Phone];
    host.client.addScores([{ playerId: ada.id, points: 1, win: false }]);
    await until(() => ada.client.me()?.score === 1, 'the first score');

    // The wifi has died but nobody knows yet: frames leave the page and go nowhere.
    host.device.loseOutgoing = () => true;
    host.client.addScores([
      { playerId: ada.id, points: 10, win: true },
      { playerId: bo.id, points: 7, win: false },
    ]);
    host.client.setPhase('results', { id: 'timer', name: 'Timer' });
    host.client.kick('nobody');
    await pause(100);
    expect(ada.client.me()?.score).toBe(1);
    host.device.loseOutgoing = null;
    host.device.cut();

    await until(() => ada.client.me()?.score === 11 && bo.client.me()?.score === 7, 'the scores to land');
    await until(() => ada.client.room.get()?.phase === 'results', 'the phase to land');
    await pause(300);
    expect(ada.client.me()).toMatchObject({ score: 11, wins: 1 });
    expect(bo.client.me()).toMatchObject({ score: 7, wins: 0 });
    // Each was sent twice (once into the void), in the order issued, and acknowledged.
    expect(host.device.sentOf('host:scores').map((f) => f.n)).toEqual([1, 2, 2]);
    expect(host.device.sent.filter((f) => typeof f.n === 'number').map((f) => f.n)).toEqual([1, 2, 3, 4, 2, 3, 4]);
    await until(() => host.device.received.some((f) => f.t === 'ack' && f.n === 4), 'the last acknowledgement');
  });

  scenario('scores that arrived but were never acknowledged are not applied twice', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    // The server hears the host, but nothing comes back, and then the link dies.
    host.device.loseIncoming = () => true;
    host.client.addScores([{ playerId: ada.id, points: 10, win: true }]);
    host.client.setLocked(true);
    await until(() => ada.client.me()?.score === 10 && ada.client.room.get()?.locked, 'the server to apply them');
    host.device.loseIncoming = null;
    host.device.cut();

    await until(() => host.device.sockets.length === 2, 'the host to reconnect');
    await untilStatus(host.client, 'open');
    host.client.addScores([{ playerId: ada.id, points: 1, win: false }]);
    await until(() => ada.client.me()?.score === 11, 'the next score');
    await pause(200);
    expect(ada.client.me()).toMatchObject({ score: 11, wins: 1 });
    expect(ada.client.room.get()?.locked).toBe(true);
    // The welcome said how far the server had got, so nothing was sent a second time.
    expect(host.device.sentOf('host:scores').map((f) => f.n)).toEqual([1, 3]);
    expect(host.device.sentOf('host:lock').map((f) => f.n)).toEqual([2]);
  });

  scenario("a phone's Ready pressed into a dead link still counts", async (world) => {
    await world.serve();
    const { host, phones } = await world.party(['Ada']);
    const ada = phones[0]!;
    host.client.setPhase('intro', { id: 'timer', name: 'Timer' });
    await until(() => ada.client.room.get()?.phase === 'intro', 'intro');
    ada.device.loseOutgoing = () => true;
    ada.client.setReady(true);
    ada.client.update({ name: 'Ada B' });
    await pause(50);
    ada.device.loseOutgoing = null;
    ada.device.cut();
    await until(() => playerIn(host.client, ada.id)?.ready === true, 'Ready to land');
    expect(playerIn(host.client, ada.id)).toMatchObject({ name: 'Ada B', session: 2 });
  });
});

describe.concurrent('the clock', () => {
  scenario('is one clock: phones with wrong clocks agree with the server and with each other', async (world) => {
    await world.serve();
    const hostPage = world.hostOn();
    hostPage.device.skewMs = -5 * 60 * 1000; // the laptop is five minutes slow
    const { code } = await hostPage.client.open();
    const fast = world.phoneOn();
    fast.device.skewMs = 60 * 60 * 1000; // this phone is an hour fast
    const slow = world.phoneOn();
    slow.device.skewMs = -42_000;
    expect(await fast.client.join(code, 'Fast')).toMatchObject({ ok: true });
    expect(await slow.client.join(code, 'Slow')).toMatchObject({ ok: true });

    // Usable at once from the welcome's `now`…
    for (const client of [hostPage.client, fast.client, slow.client]) expect(Math.abs(client.serverNow() - Date.now())).toBeLessThan(250);
    // …and tight once a pong has come back.
    await until(() => fast.device.received.some((f) => f.t === 'pong') && slow.device.received.some((f) => f.t === 'pong'), 'pongs');
    await until(() => hostPage.device.received.some((f) => f.t === 'pong'), 'the host pong');
    for (const client of [hostPage.client, fast.client, slow.client]) expect(Math.abs(client.serverNow() - Date.now())).toBeLessThan(40);

    // GO is named in server time by the host and means the same moment on every phone.
    const goAt = hostPage.client.serverNow() + 3_000;
    hostPage.client.setPhase('countdown', { id: 'timer', name: 'Timer' }, goAt);
    await until(() => fast.client.room.get()?.goAt === goAt && slow.client.room.get()?.goAt === goAt, 'the countdown');
    const left = [fast.client, slow.client].map((client) => goAt - client.serverNow());
    for (const ms of left) {
      expect(ms).toBeGreaterThan(2_700);
      expect(ms).toBeLessThanOrEqual(3_000);
    }
    expect(Math.abs(left[0]! - left[1]!)).toBeLessThan(40);
    // The snapshot's own timestamp is on that clock too.
    expect(Math.abs(fast.client.room.get()!.now - Date.now())).toBeLessThan(250);
    const pong = fast.device.received.find((f) => f.t === 'pong')!;
    expect(Math.abs((pong.s as number) - Date.now())).toBeLessThan(2_000);
    expect(pong.c).toBeGreaterThan(Date.now() + 30 * 60 * 1000); // echoed in the phone's own (fast) clock
  });
});

describe.concurrent('everyone at once', () => {
  scenario('a full room reconnecting together from one address is not throttled', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(names(MAX_PLAYERS));
    for (const phone of phones) phone.device.cut();
    host.device.cut();
    await until(() => host.client.room.get()?.players.every((p) => p.connected && p.session === 2) === true && status(host.client) === 'open', 'everyone back', 5_000);
    for (const phone of phones) {
      await untilStatus(phone.client, 'open');
      expect(phone.device.received.filter((f) => f.t === 'error')).toEqual([]);
      expect(phone.device.sockets).toHaveLength(2);
    }
    expect(world.server.hub.connectionCount).toBe(MAX_PLAYERS + 1);
  });

  scenario('a server restart keeps the room: everyone reconnects on their own, scores intact', async (world) => {
    const roomFile = join(workDir, 'restart.json');
    await world.serve({ roomFile });
    const { host, phones } = await world.party(['Ada', 'Bo', 'Cy']);
    const ada = phones[0]!;
    host.client.addScores([{ playerId: ada.id, points: 10, win: true }]);
    host.client.setLocked(true);
    await until(() => ada.client.me()?.score === 10 && ada.client.room.get()?.locked, 'the score');
    let hostReconnected = 0;
    host.client.onReconnected(() => hostReconnected++);

    await world.stopServer();
    await untilStatus(host.client, 'reconnecting');
    for (const phone of phones) await untilStatus(phone.client, 'reconnecting');
    // Nobody was told the room is gone, and everyone still has their session saved.
    expect(ada.device.received.filter((f) => f.t === 'closed')).toEqual([]);
    expect(ada.client.savedSession()).not.toBeNull();
    await pause(700); // a few failed attempts against a port with nothing on it

    await world.restartServer({ roomFile });
    await untilStatus(host.client, 'open', 8_000);
    for (const phone of phones) await untilStatus(phone.client, 'open', 8_000);
    await until(() => host.client.room.get()?.players.every((p) => p.connected) === true, 'everyone connected');
    const room = host.client.room.get()!;
    expect(room).toMatchObject({ code: host.code, locked: true, hostConnected: true });
    expect(room.players.map((p) => [p.name, p.score, p.wins, p.session])).toEqual([
      ['Ada', 10, 1, 2],
      ['Bo', 0, 0, 2],
      ['Cy', 0, 0, 2],
    ]);
    expect(hostReconnected).toBe(1);
    // Commands still work, numbered on from before the restart.
    host.client.addScores([{ playerId: ada.id, points: 5, win: false }]);
    await until(() => ada.client.me()?.score === 15, 'a score after the restart');
  });

  scenario('a server that comes back without its rooms: everyone is told, and can start again at once', async (world) => {
    await world.serve();
    const { host, phones } = await world.party(names(MAX_PLAYERS));
    // The server dies without a word (no room file to restore from, no goodbye).
    for (const phone of phones) phone.device.offline = true;
    host.device.offline = true;
    for (const phone of phones) phone.device.cut();
    host.device.cut();
    await world.stopServer();
    await world.restartServer();
    for (const phone of phones) phone.device.offline = false;
    host.device.offline = false;
    for (const phone of phones) phone.device.wake();
    host.device.wake();

    await untilStatus(host.client, 'closed', 8_000);
    expect(host.client.connection.get().reason).toBe('gone');
    for (const phone of phones) {
      await untilStatus(phone.client, 'closed', 8_000);
      expect(phone.client.connection.get().reason).toBe('gone');
      expect(phone.client.savedSession()).toBeNull();
    }

    // Thirteen stale sessions from one address must not lock the party out of a new room.
    const opened = await host.client.open();
    expect(opened.resumed).toBe(false);
    for (const [i, phone] of phones.entries()) {
      expect(await phone.client.join(opened.code, `P${i + 1}`)).toMatchObject({ ok: true, rejoined: false });
    }
    expect(host.client.room.get()!.players.length).toBeGreaterThan(0);
    await until(() => host.client.room.get()?.players.length === MAX_PLAYERS, 'the new room to fill');
  });
});

describe.concurrent('an idle room', () => {
  scenario(
    'stays connected: neither side mistakes quiet for dead, even with a page whose timers are asleep',
    async (world) => {
      await world.serve();
      const { host, phones } = await world.party(['Ada']);
      const ada = phones[0]!;

      // A background tab: the browser still answers protocol pings, but the page's
      // own timers do not run, so it sends nothing at all.
      const quiet = new WebSocket(world.url);
      const quietFrames: { t: string }[] = [];
      quiet.on('message', (data) => quietFrames.push(JSON.parse(String(data)) as { t: string }));
      await new Promise((resolve) => quiet.once('open', resolve));
      quiet.send(JSON.stringify({ t: 'player:join', v: PROTOCOL_VERSION, code: host.code, name: 'Quiet' }));
      await until(() => host.client.room.get()?.players.length === 2, 'Quiet to join');

      await pause(PING_TIMEOUT_MS + 2_500);

      expect(status(host.client)).toBe('open');
      expect(status(ada.client)).toBe('open');
      expect(host.device.sockets).toHaveLength(1);
      expect(ada.device.sockets).toHaveLength(1);
      expect(quiet.readyState).toBe(WebSocket.OPEN);
      expect(host.client.room.get()!.players.map((p) => [p.name, p.connected, p.session])).toEqual([
        ['Ada', true, 1],
        ['Quiet', true, 1],
      ]);
      // The pages kept the heartbeat going and heard back every time.
      expect(ada.device.sentOf('ping').length).toBeGreaterThanOrEqual(5);
      expect(ada.device.received.filter((f) => f.t === 'pong')).toHaveLength(ada.device.sentOf('ping').length);
      expect(quietFrames.some((f) => f.t === 'closed' || f.t === 'kicked')).toBe(false);
      quiet.terminate();
      await until(() => playerIn(host.client, 'p1')?.connected === false, 'Quiet to be seen leaving');
    },
    30_000,
  );
});

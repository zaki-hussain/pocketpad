// The whole server over real WebSockets: a host bot and phone bots against
// `startServer` on a spare port.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { JOIN_ATTEMPTS_PER_MINUTE, MAX_PLAYERS } from '../../shared/limits.ts';
import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import { scoreDeltas } from '../../shared/scoring.ts';
import { startServer } from '../../server/app.ts';
import type { RunningServer, ServerOptions } from '../../server/app.ts';
import { BotError, HostBot, PhoneBot, party, wsUrl } from './bots.ts';

const workDir = mkdtempSync(join(tmpdir(), 'pocketpad-test-'));
const servers: RunningServer[] = [];

async function serve(options: Partial<ServerOptions> = {}): Promise<{ server: RunningServer; url: string; http: string }> {
  const server = await startServer({ port: 0, host: '127.0.0.1', ...options });
  servers.push(server);
  return { server, url: wsUrl(server.port), http: `http://127.0.0.1:${server.port}` };
}

/** Rejects unless the promise rejects with a BotError carrying `code`. */
async function expectRefused(attempt: Promise<unknown>, code: string): Promise<void> {
  const error = await attempt.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BotError);
  expect((error as BotError).code).toBe(code);
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe('a room', () => {
  let url: string;

  async function fresh(): Promise<void> {
    ({ url } = await serve());
  }

  it('is created with a six-digit code and filled by phones', async () => {
    await fresh();
    const host = await HostBot.create(url, 'arcade');
    expect(host.code).toMatch(/^\d{6}$/);
    expect(host.room).toMatchObject({ code: host.code, phase: 'lobby', theme: 'arcade', hostConnected: true, players: [] });

    const ada = await PhoneBot.join(url, host.code, 'Ada');
    const bo = await PhoneBot.join(url, host.code, ' Bo ');
    const room = await host.waitForRoom((r) => r.players.length === 2);

    expect(room.players.map((p) => p.name)).toEqual(['Ada', 'Bo']);
    expect(room.players[0]!.avatar.color).not.toBe(room.players[1]!.avatar.color);
    expect(room.players.every((p) => p.connected && p.session === 1)).toBe(true);
    expect(ada.token).not.toBe(bo.token);
    expect(ada.me).toMatchObject({ name: 'Ada', joinOrder: 0 });
    // Everyone is told, not just the host.
    await ada.waitForRoom((r) => r.players.length === 2);
    // Nobody's secret is in what everyone sees.
    expect(JSON.stringify(room)).not.toContain(ada.token);
    expect(JSON.stringify(ada.room)).not.toContain(host.hostToken);
  });

  it('refuses a wrong code, a taken name and a thirteenth player', async () => {
    await fresh();
    const { host } = await party(url, Array.from({ length: MAX_PLAYERS }, (_, i) => `P${i}`));
    expect(new Set(host.room!.players.map((p) => p.avatar.color)).size).toBe(MAX_PLAYERS);

    await expectRefused(PhoneBot.join(url, '000000', 'Ada'), 'room-not-found');
    await expectRefused(PhoneBot.join(url, host.code, 'p3'), 'name-taken');
    await expectRefused(PhoneBot.join(url, host.code, ''), 'name-invalid');
    await expectRefused(PhoneBot.join(url, host.code, 'Thirteenth'), 'room-full');
  });

  it('keeps colours unique: on join, on change, and when two phones grab one at once', async () => {
    await fresh();
    const host = await HostBot.create(url);
    const ada = await PhoneBot.join(url, host.code, 'Ada', { avatar: { color: 'grape' } });
    const bo = await PhoneBot.join(url, host.code, 'Bo', { avatar: { color: 'grape' } });
    const cy = await PhoneBot.join(url, host.code, 'Cy');
    expect(ada.me!.avatar.color).toBe('grape');
    expect(bo.me!.avatar.color).not.toBe('grape');

    // Changing to a held colour is refused; the rest of the change still lands.
    bo.update({ avatar: { color: 'grape', accessory: 'tophat' } });
    expect(await bo.waitForError()).toBe('color-taken');
    const afterClash = await host.waitForRoom((r) => r.players[1]!.avatar.accessory === 'tophat');
    expect(afterClash.players[1]!.avatar.color).toBe(bo.me!.avatar.color);

    // Two phones claim the same free colour in the same instant: exactly one gets it.
    bo.update({ avatar: { color: 'snow' } });
    cy.update({ avatar: { color: 'snow' } });
    const settled = await host.waitForRoom((r) => r.players.some((p) => p.avatar.color === 'snow'));
    const holders = settled.players.filter((p) => p.avatar.color === 'snow');
    expect(holders).toHaveLength(1);
    const [winner, loser] = holders[0]!.id === bo.playerId ? [bo, cy] : [cy, bo];
    expect(await loser.waitForError()).toBe('color-taken');
    expect(winner.log.filter((m) => m.t === 'error')).toHaveLength(winner === bo ? 1 : 0); // Bo's earlier clash only

    // The winner moving on frees it for the other.
    winner.update({ avatar: { color: 'cocoa' } });
    await host.waitForRoom((r) => r.players.every((p) => p.avatar.color !== 'snow'));
    loser.update({ avatar: { color: 'snow' } });
    await host.waitForRoom((r) => r.players.find((p) => p.id === loser.playerId)!.avatar.color === 'snow');
  });

  it('brings a phone back as the same player after it drops', async () => {
    await fresh();
    const { host, phones } = await party(url, ['Ada', 'Bo']);
    const [ada] = phones as [PhoneBot, PhoneBot];
    host.scores([{ playerId: ada.playerId, points: 10, win: true }]);
    await host.waitForRoom((r) => r.players[0]!.score === 10);
    const colour = ada.me!.avatar.color;

    await ada.drop();
    const away = await host.waitForRoom((r) => !r.players[0]!.connected);
    expect(away.players).toHaveLength(2); // the slot is kept

    const back = await PhoneBot.rejoin(url, ada.saved);
    expect(back.playerId).toBe(ada.playerId);
    expect(back.me).toMatchObject({ name: 'Ada', score: 10, wins: 1, connected: true, session: 2, avatar: { color: colour } });
    await host.waitForRoom((r) => r.players[0]!.connected && r.players[0]!.session === 2);

    await expectRefused(PhoneBot.rejoin(url, { ...ada.saved, token: 'wrong' }), 'bad-token');
    await expectRefused(PhoneBot.rejoin(url, { ...ada.saved, code: '000000' }), 'room-not-found');
  });

  it('offers "Rejoin as Sam?" to a phone that lost its saved session', async () => {
    await fresh();
    const { host, phones } = await party(url, ['Sam', 'Bo']);
    const sam = phones[0]!;
    host.scores([{ playerId: sam.playerId, points: 7, win: false }]);
    await host.waitForRoom((r) => r.players[0]!.score === 7);
    await sam.drop();
    await host.waitForRoom((r) => !r.players[0]!.connected);

    // A different browser, no saved session: it only knows the name.
    const stranger = await PhoneBot.connect(url);
    expect(await stranger.tryJoin(host.code, 'sam')).toEqual({ kind: 'reclaim-offer', name: 'Sam' });
    expect(host.room!.players).toHaveLength(2); // nothing changed yet

    expect(await stranger.tryJoin(host.code, 'sam', { reclaim: true })).toEqual({ kind: 'joined', rejoined: true });
    expect(stranger.playerId).toBe(sam.playerId);
    expect(stranger.me).toMatchObject({ name: 'Sam', score: 7, session: 2 });
    const room = await host.waitForRoom((r) => r.players[0]!.connected);
    expect(room.players).toHaveLength(2);
  });

  it('lets the newest tab win and tells the old one', async () => {
    await fresh();
    const { host, phones } = await party(url, ['Ada']);
    const first = phones[0]!;

    const second = await PhoneBot.rejoin(url, first.saved);
    await first.waitFor('replaced');
    expect(await first.closed).toBeGreaterThan(0);

    // The old tab closing must not mark the player as gone.
    await host.waitForRoom((r) => r.players[0]!.session === 2);
    await pause(50);
    expect(host.room!.players[0]).toMatchObject({ connected: true, session: 2 });

    // And the new tab is the one that gets the controller.
    host.show(second.playerId, { template: 'tap', zone: { type: 'tap', id: 'flap' } });
    expect(await second.waitForScreen()).toMatchObject({ template: 'tap' });
    expect(first.screen).toBeNull();
  });

  it('kicks: the phone is told, its token dies and its colour is free', async () => {
    await fresh();
    const host = await HostBot.create(url);
    const ada = await PhoneBot.join(url, host.code, 'Ada', { avatar: { color: 'teal' } });
    const bo = await PhoneBot.join(url, host.code, 'Bo');
    await host.waitForRoom((r) => r.players.length === 2);

    host.kick(ada.playerId);
    await ada.waitFor('kicked');
    await ada.closed;
    const room = await bo.waitForRoom((r) => r.players.length === 1);
    expect(room.players[0]!.name).toBe('Bo');

    await expectRefused(PhoneBot.rejoin(url, ada.saved), 'bad-token');
    bo.update({ avatar: { color: 'teal' } });
    await host.waitForRoom((r) => r.players[0]!.avatar.color === 'teal');
    // With no accounts a kicked person can come back as someone new…
    const again = await PhoneBot.join(url, host.code, 'Ada');
    expect(again.playerId).not.toBe(ada.playerId);
    expect(again.me!.score).toBe(0);
  });

  it('locks: no new players, but the ones already in can still come back', async () => {
    await fresh();
    const { host, phones } = await party(url, ['Ada']);
    host.lock(true);
    await host.waitForRoom((r) => r.locked);

    await expectRefused(PhoneBot.join(url, host.code, 'Bo'), 'room-locked');
    await phones[0]!.drop();
    await host.waitForRoom((r) => !r.players[0]!.connected);
    await PhoneBot.rejoin(url, phones[0]!.saved);
    await host.waitForRoom((r) => r.players[0]!.connected);

    host.lock(false);
    await host.waitForRoom((r) => !r.locked);
    await PhoneBot.join(url, host.code, 'Bo');
  });

  it('removes a player who leaves', async () => {
    await fresh();
    const { host, phones } = await party(url, ['Ada', 'Bo']);
    phones[0]!.leave();
    await phones[0]!.closed;
    const room = await host.waitForRoom((r) => r.players.length === 1);
    expect(room.players[0]!.name).toBe('Bo');
    await expectRefused(PhoneBot.rejoin(url, phones[0]!.saved), 'bad-token');
  });
});

describe('relay', () => {
  it('carries controller screens to the right phones and input back to the host', async () => {
    const { url } = await serve();
    const { host, phones } = await party(url, ['Ada', 'Bo', 'Cy']);
    const [ada, bo, cy] = phones as [PhoneBot, PhoneBot, PhoneBot];

    // One phone.
    const rev = host.show(ada.playerId, {
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'fire', label: 'Fire' }],
    } as never);
    expect(await ada.waitForScreen()).toMatchObject({ template: 'gamepad' });
    expect(ada.rev).toBe(rev);

    // Everyone, then a chosen few.
    host.relay('*', ['b', 'turn']);
    host.relay([bo.playerId, cy.playerId, 'nobody'], ['b', 'win']);
    host.patch(ada.playerId, 'fire', { disabled: true } as never);
    host.relay('*', ['b', 'tap']);
    await Promise.all(phones.map((p) => p.waitFor('relay', (m) => m.d[0] === 'b' && m.d[1] === 'tap')));
    expect(ada.buzzes).toEqual(['turn', 'tap']);
    expect(bo.buzzes).toEqual(['turn', 'win', 'tap']);
    expect(cy.buzzes).toEqual(['turn', 'win', 'tap']);
    expect(ada.patches).toEqual([{ partId: 'fire', patch: { disabled: true } }]);
    expect([bo.screen, cy.screen]).toEqual([null, null]);

    // Input comes back tagged with who sent it, in order.
    ada.axis('move', 0.5, -1);
    ada.press('fire', 120);
    bo.axis('move', -0.25, 0);
    ada.axis('move', 0, 0);
    expect(await host.waitForEvent(ada.playerId, 'fire')).toEqual({ from: ada.playerId, partId: 'fire', event: { n: 'down' }, rev });
    expect(await host.waitForEvent(ada.playerId, 'fire')).toEqual({
      from: ada.playerId,
      partId: 'fire',
      event: { n: 'up', ms: 120 },
      rev,
    });
    expect(await host.waitForAxis(bo.playerId, 'move', (a) => a.x !== 0)).toEqual({ x: -0.25, y: 0 });
    expect(await host.waitForAxis(ada.playerId, 'move', (a) => a.x === 0 && a.y === 0)).toEqual({ x: 0, y: 0 });
    // The server passed the tuples through untouched.
    expect(host.log.find((m) => m.t === 'relay' && m.from === ada.playerId)).toEqual({
      t: 'relay',
      from: ada.playerId,
      d: ['a', 'move', 50, -100],
    });
  });

  it('skips phones that are away and drops input while the host is away', async () => {
    const { url } = await serve();
    const { host, phones } = await party(url, ['Ada', 'Bo']);
    const [ada, bo] = phones as [PhoneBot, PhoneBot];

    await ada.drop();
    await host.waitForRoom((r) => !r.players[0]!.connected);
    host.show(ada.playerId, { template: 'tap', zone: { type: 'tap', id: 'flap' } });
    host.relay('*', ['b', 'hit']);
    await bo.waitFor('relay');
    // Not queued: the phone that comes back gets nothing until the host re-sends.
    const back = await PhoneBot.rejoin(url, ada.saved);
    await host.waitForRoom((r) => r.players[0]!.session === 2);
    await pause(50);
    expect(back.log.some((m) => m.t === 'relay')).toBe(false);

    await host.drop();
    await bo.waitForRoom((r) => !r.hostConnected);
    bo.press('flap');
    bo.axis('move', 1, 1);
    const returned = await HostBot.resume(url, host.saved);
    await pause(50);
    expect(returned.events).toEqual([]);
    // Still working afterwards.
    bo.press('flap');
    expect(await returned.waitForEvent(bo.playerId)).toMatchObject({ partId: 'flap', event: { n: 'down' } });
  });
});

describe('the host', () => {
  it('gets its room back after a refresh, with roster and scores', async () => {
    const { url } = await serve();
    const { host, phones } = await party(url, ['Ada', 'Bo']);
    host.scores(scoreDeltas([[phones[1]!.playerId], [phones[0]!.playerId]]));
    host.theme('sketchbook');
    await host.waitForRoom((r) => r.theme === 'sketchbook' && r.players[1]!.score === 10);

    await host.drop();
    const waiting = await phones[0]!.waitForRoom((r) => !r.hostConnected);
    expect(waiting.players).toHaveLength(2);

    await expectRefused(HostBot.resume(url, { code: host.code, hostToken: 'wrong' }), 'bad-token');
    await expectRefused(HostBot.resume(url, { code: '000000', hostToken: host.hostToken }), 'room-not-found');

    const back = await HostBot.resume(url, host.saved);
    expect(back.log[0]).toMatchObject({ t: 'host:welcome', resumed: true, code: host.code, hostToken: host.hostToken });
    expect(back.room).toMatchObject({ theme: 'sketchbook', hostConnected: true });
    expect(back.room!.players.map((p) => [p.name, p.score, p.wins, p.connected])).toEqual([
      ['Ada', 7, 0, true],
      ['Bo', 10, 1, true],
    ]);
    await phones[0]!.waitForRoom((r) => r.hostConnected);
  });

  it('replaces an older host tab', async () => {
    const { url } = await serve();
    const first = await HostBot.create(url);
    const second = await HostBot.resume(url, first.saved);
    await first.waitFor('replaced');
    await first.closed;
    await pause(50);
    expect(second.room!.hostConnected).toBe(true);
    const phone = await PhoneBot.join(url, first.code, 'Ada');
    expect(phone.room!.hostConnected).toBe(true);
  });

  it('runs the phases: ready, countdown, spectators, pause, scores', async () => {
    const { url } = await serve();
    const { host, phones } = await party(url, ['Ada', 'Bo']);
    const [ada, bo] = phones as [PhoneBot, PhoneBot];
    const game = { id: 'flutter-rush', name: 'Flutter Rush' };

    host.phase('intro', game);
    await ada.waitForRoom((r) => r.phase === 'intro' && r.game?.id === 'flutter-rush');
    ada.ready();
    bo.ready();
    await host.waitForRoom((r) => r.players.every((p) => p.ready));
    bo.ready(false);
    await host.waitForRoom((r) => !r.players[1]!.ready);

    const pong = await host.ping();
    expect(Math.abs(host.clockOffset)).toBeLessThan(1000);
    const goAt = pong.s + 3000;
    host.phase('countdown', game, goAt);
    const counting = await bo.waitForRoom((r) => r.phase === 'countdown');
    expect(counting.goAt).toBe(goAt);
    expect(counting.players.some((p) => p.ready)).toBe(false);

    host.phase('playing', game);
    host.pause(true);
    await ada.waitForRoom((r) => r.phase === 'playing' && r.paused);
    const late = await PhoneBot.join(url, host.code, 'Cy');
    expect(late.me!.spectating).toBe(true);
    late.ready(); // only counts on the intro screen
    host.pause(false);
    await ada.waitForRoom((r) => !r.paused);

    host.phase('results', game);
    host.scores(scoreDeltas([[ada.playerId], [bo.playerId]]));
    const results = await late.waitForRoom((r) => r.phase === 'results' && r.players[0]!.score === 10);
    expect(results.players.map((p) => [p.name, p.score, p.wins, p.ready])).toEqual([
      ['Ada', 10, 1, false],
      ['Bo', 7, 0, false],
      ['Cy', 0, 0, false],
    ]);

    host.phase('lobby');
    const lobby = await late.waitForRoom((r) => r.phase === 'lobby');
    expect(lobby).toMatchObject({ game: null, goAt: null });
    expect(lobby.players.some((p) => p.spectating)).toBe(false);
  });

  it('ends the session for everyone', async () => {
    const { url } = await serve();
    const { host, phones } = await party(url, ['Ada', 'Bo']);
    host.end();
    expect(await host.waitFor('closed')).toEqual({ t: 'closed', reason: 'host-ended' });
    await host.closed;
    for (const phone of phones) {
      expect(await phone.waitFor('closed')).toEqual({ t: 'closed', reason: 'host-ended' });
      await phone.closed;
    }
    await expectRefused(PhoneBot.join(url, host.code, 'Cy'), 'room-not-found');
    await expectRefused(HostBot.resume(url, host.saved), 'room-not-found');
  });
});

describe('the room file', () => {
  it('carries rooms across a restart', async () => {
    const roomFile = join(workDir, 'restart.json');
    const first = await serve({ roomFile });
    const { host, phones } = await party(first.url, ['Ada', 'Bo']);
    host.scores([{ playerId: phones[0]!.playerId, points: 10, win: true }]);
    host.phase('playing', { id: 'mafia', name: 'Mafia' });
    await host.waitForRoom((r) => r.phase === 'playing' && r.players[0]!.score === 10);

    // A deploy: the server stops (devices just lose their connection, they are
    // not told the room is gone) and a new one starts from the same file.
    await first.server.close();
    servers.length = 0;
    expect(host.log.some((m) => m.t === 'closed')).toBe(false);
    await Promise.all([host.closed, ...phones.map((p) => p.closed)]);

    const second = await serve({ roomFile });
    expect(second.server.hub.roomCount).toBe(1);

    // Phones may get back before the host does.
    const ada = await PhoneBot.rejoin(second.url, phones[0]!.saved);
    expect(ada.room).toMatchObject({ phase: 'playing', hostConnected: false, game: { id: 'mafia' } });
    expect(ada.room!.players.map((p) => [p.name, p.connected, p.score])).toEqual([
      ['Ada', true, 10],
      ['Bo', false, 0],
    ]);
    const back = await HostBot.resume(second.url, host.saved);
    expect(back.room!.players[0]).toMatchObject({ name: 'Ada', score: 10, wins: 1, session: 2 });
    await PhoneBot.rejoin(second.url, phones[1]!.saved);
    await back.waitForRoom((r) => r.players.every((p) => p.connected));
  });

  it('is written shortly after a change, so even a crash loses little', async () => {
    const roomFile = join(workDir, 'crash.json');
    const { url } = await serve({ roomFile });
    const { host } = await party(url, ['Ada']);
    await pause(900);
    expect(existsSync(roomFile)).toBe(true);
    const saved = JSON.parse(readFileSync(roomFile, 'utf8')) as { rooms: { code: string; players: { name: string }[] }[] };
    expect(saved.rooms).toHaveLength(1);
    expect(saved.rooms[0]).toMatchObject({ code: host.code, players: [{ name: 'Ada' }] });

    // A second server reading that file (the first having died) has the room.
    const survivor = await serve({ roomFile });
    await HostBot.resume(survivor.url, host.saved);
  });

  it('tells devices the room is gone when there is no file to keep it in', async () => {
    const { server, url } = await serve({ roomFile: null });
    const { host, phones } = await party(url, ['Ada']);
    await server.close();
    servers.length = 0;
    expect(await host.waitFor('closed')).toEqual({ t: 'closed', reason: 'server-shutdown' });
    expect(await phones[0]!.waitFor('closed')).toEqual({ t: 'closed', reason: 'server-shutdown' });
  });
});

describe('http', () => {
  it('serves the health check, the built client, and the app for client routes', async () => {
    const clientDir = join(workDir, 'client');
    mkdirSync(join(clientDir, 'assets'), { recursive: true });
    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><title>Pocketpad</title>');
    writeFileSync(join(clientDir, 'assets', 'app-abc123.js'), 'console.log(1)');
    const { http } = await serve({ clientDir, publicUrl: 'https://pad.example' });

    const health = await fetch(`${http}/healthz`);
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect(await health.json()).toEqual({ ok: true, v: PROTOCOL_VERSION, publicUrl: 'https://pad.example' });

    for (const path of ['/', '/join?code=482913', '/host', '/play/482913']) {
      const page = await fetch(http + path);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toContain('text/html');
      expect(page.headers.get('cache-control')).toBe('no-cache');
      expect(await page.text()).toContain('Pocketpad');
    }

    const asset = await fetch(`${http}/assets/app-abc123.js`);
    expect(asset.headers.get('content-type')).toContain('javascript');
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${http}/assets/missing.js`)).status).toBe(404);

    // Text big enough to be worth it goes out gzipped, to browsers that ask; the bytes are the same.
    const big = `console.log(${JSON.stringify('pocketpad '.repeat(400))})`;
    writeFileSync(join(clientDir, 'assets', 'big-abc123.js'), big);
    const packed = await fetch(`${http}/assets/big-abc123.js`, { headers: { 'accept-encoding': 'gzip' } });
    expect(packed.headers.get('content-encoding')).toBe('gzip');
    expect(packed.headers.get('vary')).toBe('accept-encoding');
    expect(Number(packed.headers.get('content-length'))).toBeLessThan(big.length / 4);
    expect(await packed.text()).toBe(big);
    const plain = await fetch(`${http}/assets/big-abc123.js`, { headers: { 'accept-encoding': 'identity' } });
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(await plain.text()).toBe(big);
    expect((await fetch(`${http}/`, { method: 'POST' })).status).toBe(405);
    // Nothing outside the client folder is reachable.
    const escape = await fetch(`${http}/%2e%2e/%2e%2e/restart.json`);
    expect(await escape.text()).not.toContain('"rooms"');
  });

  it('only upgrades WebSockets on the socket path', async () => {
    const { server } = await serve();
    await expect(HostBot.connect(`ws://127.0.0.1:${server.port}/elsewhere`)).rejects.toThrow();
  });

  it('rate-limits by the address the trusted proxy reports', async () => {
    const { url } = await serve({ trustedProxies: 1 });
    const host = await HostBot.create(url);
    const from = (address: string) => ({ headers: { 'x-forwarded-for': address } });

    for (let i = 0; i < JOIN_ATTEMPTS_PER_MINUTE; i++) {
      await expectRefused(PhoneBot.join(url, '000000', 'Mallory', from('66.6.6.6')), 'room-not-found');
    }
    await expectRefused(PhoneBot.join(url, host.code, 'Mallory', from('66.6.6.6')), 'rate-limited');
    // Pretending to be someone else in the header does not help: the proxy's entry is the last one.
    await expectRefused(PhoneBot.join(url, host.code, 'Mallory', from('9.9.9.9, 66.6.6.6')), 'rate-limited');
    // Another household is fine.
    await PhoneBot.join(url, host.code, 'Ada', from('82.1.1.1'));
  });
});

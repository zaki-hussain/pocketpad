import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AXIS_INTERVAL_MS,
  AxisSender,
  CLAIM_TIMEOUT_MS,
  HostClient,
  NetError,
  PhoneClient,
  SavedSession,
  isSavedPlayerSession,
} from '../../client/src/net/clients.ts';
import type { ConnectionState, RosterChange } from '../../client/src/net/clients.ts';
import { INPUT_RATE_HZ, PING_TIMEOUT_MS, RECONNECT_BACKOFF_MS } from '../../shared/limits.ts';
import { PROTOCOL_VERSION, STORAGE_KEYS } from '../../shared/protocol.ts';
import type { PhoneToHost, RoomSnapshot } from '../../shared/protocol.ts';
import { BlockedStorage, FakeNet, MemoryStorage, player, snapshot } from './fakes.ts';

const HOST_TOKEN = 'host-secret';

function hostWelcome(room: RoomSnapshot = snapshot(), resumed = false) {
  return { t: 'host:welcome', code: room.code, hostToken: HOST_TOKEN, resumed, room };
}

function phoneWelcome(room: RoomSnapshot, playerId = 'p1', rejoined = false) {
  return { t: 'player:welcome', playerId, token: `token-${playerId}`, rejoined, room };
}

/** A host client that has opened a room. */
async function openHost(net = new FakeNet(), storage = new MemoryStorage(), room = snapshot()) {
  const host = new HostClient(net.options(storage));
  const opening = host.open();
  net.last.open();
  net.last.receive(hostWelcome(room));
  await opening;
  return { net, storage, host };
}

/** A phone client that has joined as p1. */
async function joinPhone(net = new FakeNet(), storage = new MemoryStorage(), room = snapshot({ players: [player('p1')] })) {
  const phone = new PhoneClient(net.options(storage));
  const joining = phone.join(room.code, 'Sam');
  net.last.open();
  net.last.receive(phoneWelcome(room));
  await joining;
  return { net, storage, phone };
}

/** Drops the link and brings up the next connection, ready for the test to answer. */
function reconnect(net: FakeNet) {
  net.last.drop();
  vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
  net.last.open();
}

function watch(client: HostClient | PhoneClient): ConnectionState[] {
  const states: ConnectionState[] = [];
  client.connection.subscribe((state) => states.push(state));
  return states;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('saved sessions', () => {
  const session = { code: '482913', playerId: 'p1', token: 't' };

  it('round-trips through storage and rejects a damaged value', () => {
    const storage = new MemoryStorage();
    const saved = new SavedSession('k', isSavedPlayerSession, storage);
    expect(saved.get()).toBeNull();
    saved.set(session);
    expect(new SavedSession('k', isSavedPlayerSession, storage).get()).toEqual(session);
    storage.setItem('k', '{"code":"12","playerId":"p1","token":"t"}');
    expect(saved.get()).toBeNull();
    storage.setItem('k', 'not json');
    expect(new SavedSession('k', isSavedPlayerSession, storage).get()).toBeNull();
    saved.set(session);
    saved.clear();
    expect(storage.getItem('k')).toBeNull();
    expect(saved.get()).toBeNull();
  });

  it('falls back to memory when storage is blocked or missing', () => {
    for (const storage of [new BlockedStorage(), null]) {
      const saved = new SavedSession('k', isSavedPlayerSession, storage);
      expect(saved.get()).toBeNull();
      saved.set(session);
      expect(saved.get()).toEqual(session);
      saved.clear();
      expect(saved.get()).toBeNull();
    }
  });

  it('falls back to memory when storage is full', () => {
    const storage = new MemoryStorage();
    storage.setItem = () => {
      throw new Error('quota');
    };
    const saved = new SavedSession('k', isSavedPlayerSession, storage);
    saved.set(session);
    expect(saved.get()).toEqual(session);
  });
});

// ---------------------------------------------------------------------------

describe('host client', () => {
  it('creates a room, with the protocol version on the first message', async () => {
    const net = new FakeNet();
    const storage = new MemoryStorage();
    const host = new HostClient(net.options(storage));
    const states = watch(host);
    const opening = host.open({ theme: 'arcade' });
    expect(host.open()).toBe(opening);
    net.last.open();
    expect(net.last.sent).toEqual([{ t: 'host:create', v: PROTOCOL_VERSION, theme: 'arcade' }]);
    const room = snapshot();
    net.last.receive(hostWelcome(room));
    await expect(opening).resolves.toEqual({ code: '482913', resumed: false, resumeFailed: false, room });
    expect(host.code).toBe('482913');
    expect(host.room.get()).toEqual(room);
    expect(host.savedSession()).toEqual({ code: '482913', hostToken: HOST_TOKEN });
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.hostSession)!)).toEqual({ code: '482913', hostToken: HOST_TOKEN });
    expect(states.map((state) => state.status)).toEqual(['connecting', 'open']);
  });

  it('resumes the saved room after a refresh', async () => {
    const { storage } = await openHost();
    const net = new FakeNet();
    const host = new HostClient(net.options(storage));
    const opening = host.open();
    net.last.open();
    expect(net.last.sent).toEqual([{ t: 'host:resume', v: PROTOCOL_VERSION, code: '482913', hostToken: HOST_TOKEN }]);
    net.last.receive(hostWelcome(snapshot(), true));
    expect((await opening).resumed).toBe(true);
  });

  it('starts a new room when the saved one is gone', async () => {
    const { storage } = await openHost();
    const net = new FakeNet();
    const host = new HostClient(net.options(storage));
    const opening = host.open();
    net.last.open();
    net.last.receive({ t: 'error', code: 'room-not-found' });
    expect(net.sockets).toHaveLength(2);
    expect(net.sockets[0]!.closedByClient).toBe(true);
    net.last.open();
    expect(net.last.sent).toEqual([{ t: 'host:create', v: PROTOCOL_VERSION }]);
    net.last.receive({ ...hostWelcome(snapshot({ code: '111111' })), hostToken: 'new-secret' });
    const opened = await opening;
    expect(opened).toMatchObject({ code: '111111', resumed: false, resumeFailed: true });
    expect(host.savedSession()).toEqual({ code: '111111', hostToken: 'new-secret' });
  });

  it('ignores the saved room when asked for a fresh one', async () => {
    const { storage } = await openHost();
    const net = new FakeNet();
    const host = new HostClient(net.options(storage));
    void host.open({ fresh: true });
    net.last.open();
    expect(net.last.sent[0]!.t).toBe('host:create');
  });

  it('comes back by itself after the link drops, and says so', async () => {
    const { net, host } = await openHost();
    const states = watch(host);
    const reconnected = vi.fn();
    host.onReconnected(reconnected);
    reconnect(net);
    expect(net.last.sent).toEqual([{ t: 'host:resume', v: PROTOCOL_VERSION, code: '482913', hostToken: HOST_TOKEN }]);
    expect(reconnected).not.toHaveBeenCalled();
    net.last.receive(hostWelcome(snapshot(), true));
    expect(reconnected).toHaveBeenCalledTimes(1);
    expect(states).toEqual([{ status: 'reconnecting', attempt: 1 }, { status: 'open' }]);
  });

  it('sends each command in its protocol shape', async () => {
    const { net, host } = await openHost();
    const before = net.last.sent.length;
    host.kick('p2');
    host.setLocked(true);
    host.setPhase('countdown', { id: 'timer', name: 'Timer' }, 123);
    host.setPhase('lobby');
    host.setPaused(true);
    host.setTheme('midnight');
    host.addScores([{ playerId: 'p1', points: 10, win: true }]);
    host.addScores([]);
    expect(host.send('p1', ['b', 'hit'])).toBe(true);
    expect(host.send('*', ['s', null, 4])).toBe(true);
    // Commands are numbered in the order issued; relays are not.
    expect(net.last.sent.slice(before)).toEqual([
      { t: 'host:kick', playerId: 'p2', n: 1 },
      { t: 'host:lock', locked: true, n: 2 },
      { t: 'host:phase', phase: 'countdown', game: { id: 'timer', name: 'Timer' }, goAt: 123, n: 3 },
      { t: 'host:phase', phase: 'lobby', game: null, goAt: null, n: 4 },
      { t: 'host:pause', paused: true, n: 5 },
      { t: 'host:theme', theme: 'midnight', n: 6 },
      { t: 'host:scores', deltas: [{ playerId: 'p1', points: 10, win: true }], n: 7 },
      { t: 'relay', to: 'p1', d: ['b', 'hit'] },
      { t: 'relay', to: '*', d: ['s', null, 4] },
    ]);
  });

  it('sends a command again after a reconnect unless the server has it', async () => {
    const { net, host } = await openHost();
    host.setPaused(true); // 1: acknowledged
    host.addScores([{ playerId: 'p1', points: 10, win: true }]); // 2: sent, never acknowledged
    host.setLocked(true); // 3: sent, never acknowledged
    net.last.receive({ t: 'ack', n: 1 });
    reconnect(net);
    // The server applied number 2 before the link died, but not number 3.
    net.last.receive({ ...hostWelcome(snapshot(), true), seq: 2 });
    expect(net.last.sent.filter((frame) => frame.t.startsWith('host:'))).toEqual([
      { t: 'host:resume', v: PROTOCOL_VERSION, code: '482913', hostToken: HOST_TOKEN },
      { t: 'host:lock', locked: true, n: 3 },
    ]);
    // Still unacknowledged, so another drop sends it once more; an ack ends that.
    reconnect(net);
    net.last.receive({ ...hostWelcome(snapshot(), true), seq: 2 });
    expect(net.last.of('host:lock')).toEqual([{ t: 'host:lock', locked: true, n: 3 }]);
    net.last.receive({ t: 'ack', n: 3 });
    reconnect(net);
    net.last.receive({ ...hostWelcome(snapshot(), true), seq: 3 });
    expect(net.last.of('host:lock')).toEqual([]);
    host.setLocked(false);
    expect(net.last.of('host:lock')).toEqual([{ t: 'host:lock', locked: false, n: 4 }]);
  });

  it('numbers on from where the server is after a page reload', async () => {
    const net = new FakeNet();
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEYS.hostSession, JSON.stringify({ code: '482913', hostToken: HOST_TOKEN }));
    const host = new HostClient(net.options(storage));
    const opening = host.open();
    net.last.open();
    net.last.receive({ ...hostWelcome(snapshot(), true), seq: 41 });
    await opening;
    host.setPaused(true);
    expect(net.last.of('host:pause')).toEqual([{ t: 'host:pause', paused: true, n: 42 }]);
  });

  it('keeps commands issued while reconnecting and sends them in order; relays are dropped', async () => {
    const { net, host } = await openHost();
    net.last.drop();
    host.setPaused(true);
    host.addScores([{ playerId: 'p1', points: 7, win: false }]);
    expect(host.send('*', ['b', 'tap'])).toBe(false);
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    net.last.open();
    host.setPaused(false);
    net.last.receive(hostWelcome(snapshot(), true));
    expect(net.last.sent.map((frame) => frame.t)).toEqual(['host:resume', 'ping', 'host:pause', 'host:scores', 'host:pause']);
    expect(net.last.of('relay')).toEqual([]);
  });

  it('passes on what phones relay', async () => {
    const { net, host } = await openHost();
    const messages: [string, PhoneToHost][] = [];
    host.onPlayerMessage((from, payload) => messages.push([from, payload]));
    net.last.receive({ t: 'relay', from: 'p1', d: ['a', 'move', 100, -50] });
    net.last.receive({ t: 'relay', from: 'p2', d: ['e', 'fire', { n: 'down' }, 3] });
    expect(messages).toEqual([
      ['p1', ['a', 'move', 100, -50]],
      ['p2', ['e', 'fire', { n: 'down' }, 3]],
    ]);
  });

  it('signals when a phone attaches to a slot, so its controller can be sent again', async () => {
    const { net, host } = await openHost();
    const changes: RosterChange[] = [];
    const attached: string[] = [];
    host.onRoster((change) => changes.push(change));
    host.onPlayerSession((p) => attached.push(`${p.id}:${p.session}`));
    const room = (players: ReturnType<typeof player>[]) => net.last.receive({ t: 'room', room: snapshot({ players }) });

    room([player('p1')]);
    expect(changes.map((change) => change.type)).toEqual(['joined', 'attached']);

    changes.length = 0;
    room([player('p1', { score: 10 })]);
    expect(changes).toEqual([]);

    // The phone locks, then comes back.
    room([player('p1', { connected: false })]);
    room([player('p1', { connected: true, session: 2 })]);
    expect(changes.map((change) => change.type)).toEqual(['connection', 'connection', 'attached']);

    // A refresh too quick for `connected` to flip: only the counter moves.
    changes.length = 0;
    room([player('p1', { session: 3 })]);
    expect(changes.map((change) => change.type)).toEqual(['attached']);

    changes.length = 0;
    room([player('p1', { session: 3 }), player('p2')]);
    room([player('p2')]);
    expect(changes).toMatchObject([{ type: 'joined' }, { type: 'attached' }, { type: 'left', playerId: 'p1' }]);
    expect(attached).toEqual(['p1:1', 'p1:2', 'p1:3', 'p2:1']);
    expect(host.room.get()?.players.map((p) => p.id)).toEqual(['p2']);
  });

  it('reports every player as attached on the first snapshot of a resumed room', async () => {
    const net = new FakeNet();
    const host = new HostClient(net.options());
    const attached: string[] = [];
    host.onPlayerSession((p) => attached.push(p.id));
    const opening = host.open();
    net.last.open();
    net.last.receive(hostWelcome(snapshot({ players: [player('p1', { session: 4 }), player('p2', { connected: false })] }), true));
    await opening;
    expect(attached).toEqual(['p1', 'p2']);
  });

  it('stops when another tab takes over, and keeps the saved room', async () => {
    const { net, host } = await openHost();
    net.last.receive({ t: 'replaced' });
    expect(host.connection.get()).toEqual({ status: 'replaced' });
    vi.advanceTimersByTime(PING_TIMEOUT_MS * 4);
    net.wake();
    expect(net.sockets).toHaveLength(1);
    expect(host.savedSession()).not.toBeNull();
  });

  it('forgets the room when the server closes it', async () => {
    const { net, host } = await openHost();
    net.last.receive({ t: 'closed', reason: 'host-timeout' });
    expect(host.connection.get()).toEqual({ status: 'closed', reason: 'host-timeout' });
    expect(host.savedSession()).toBeNull();
    vi.advanceTimersByTime(60_000);
    net.wake();
    expect(net.sockets).toHaveLength(1);
  });

  it('reports the room as gone when a reconnect finds it missing', async () => {
    const { net, host } = await openHost();
    reconnect(net);
    net.last.receive({ t: 'error', code: 'bad-token' });
    expect(host.connection.get()).toEqual({ status: 'closed', reason: 'gone' });
    expect(host.savedSession()).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(2);
  });

  it('keeps trying through a passing server fault', async () => {
    const { net, host } = await openHost();
    reconnect(net);
    net.last.receive({ t: 'error', code: 'internal' });
    expect(host.connection.get().status).toBe('reconnecting');
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[1]);
    net.last.open();
    net.last.receive(hostWelcome(snapshot(), true));
    expect(host.connection.get().status).toBe('open');
  });

  it('stops as stale when the server speaks a newer protocol', async () => {
    const net = new FakeNet();
    const host = new HostClient(net.options());
    const opening = host.open();
    net.last.open();
    net.last.receive({ t: 'error', code: 'bad-version' });
    await expect(opening).rejects.toBeInstanceOf(NetError);
    await expect(opening).rejects.toMatchObject({ code: 'stale' });
    expect(host.connection.get()).toEqual({ status: 'stale' });
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(1);
  });

  it('ends the session', async () => {
    const { net, host } = await openHost();
    host.end();
    expect(net.last.sent.at(-1)).toEqual({ t: 'host:end' });
    expect(host.connection.get()).toEqual({ status: 'closed', reason: 'host-ended' });
    expect(host.savedSession()).toBeNull();
  });

  it('delivers an end issued while the link is down', async () => {
    const { net, host } = await openHost();
    net.last.drop();
    host.end();
    expect(host.connection.get().status).toBe('reconnecting');
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    net.last.open();
    net.last.receive(hostWelcome(snapshot(), true));
    expect(net.last.sent.at(-1)).toEqual({ t: 'host:end', n: 1 });
    net.last.receive({ t: 'closed', reason: 'host-ended' });
    expect(host.connection.get()).toEqual({ status: 'closed', reason: 'host-ended' });
    expect(host.savedSession()).toBeNull();
  });

  it('surfaces errors that arrive while in the room', async () => {
    const { net, host } = await openHost();
    const errors: string[] = [];
    host.onError((error) => errors.push(error.code));
    net.last.receive({ t: 'error', code: 'not-allowed' });
    expect(errors).toEqual(['not-allowed']);
    expect(host.connection.get().status).toBe('open');
  });

  it('tells server time from the welcome, then from pongs', async () => {
    const { net, host } = await openHost(new FakeNet(), new MemoryStorage(), snapshot({ now: Date.now() + 3_000 }));
    expect(host.serverNow()).toBe(Date.now() + 3_000);
    const ping = net.last.of('ping')[0]!.c as number;
    vi.advanceTimersByTime(20);
    net.last.receive({ t: 'pong', c: ping, s: ping + 10 + 3_210 });
    expect(host.serverNow()).toBe(Date.now() + 3_210);
  });
});

// ---------------------------------------------------------------------------

describe('phone client', () => {
  it('names each join with a nonce that survives its own retries', async () => {
    const net = new FakeNet();
    const phone = new PhoneClient(net.options());
    const joining = phone.join('482913', 'Sam');
    net.last.open();
    const first = net.last.of('player:join')[0]!.nonce;
    // The welcome is lost with the link: the same join goes out again.
    reconnect(net);
    expect(net.last.of('player:join')[0]!.nonce).toBe(first);
    net.last.receive(phoneWelcome(snapshot({ players: [player('p1')] })));
    await joining;
    // A new join is a new attempt.
    phone.leave();
    void phone.join('482913', 'Sam');
    net.last.open();
    expect(net.last.of('player:join')[0]!.nonce).not.toBe(first);
  });

  it('checks the code and the name before connecting', async () => {
    const net = new FakeNet();
    const phone = new PhoneClient(net.options());
    await expect(phone.join('12', 'Sam')).resolves.toEqual({ ok: false, reason: 'error', code: 'room-not-found' });
    await expect(phone.join('482913', '   ')).resolves.toEqual({ ok: false, reason: 'error', code: 'name-invalid' });
    await expect(phone.join('482913', 'A name far too long')).resolves.toEqual({ ok: false, reason: 'error', code: 'name-invalid' });
    expect(net.sockets).toHaveLength(0);
    expect(phone.connection.get().status).toBe('idle');
  });

  it('joins, and saves the session that brings it back', async () => {
    const net = new FakeNet();
    const storage = new MemoryStorage();
    const phone = new PhoneClient(net.options(storage));
    const states = watch(phone);
    const joining = phone.join('482913', '  Sam   B ', { body: 'bean' });
    net.last.open();
    expect(net.last.sent).toEqual([
      { t: 'player:join', v: PROTOCOL_VERSION, code: '482913', name: 'Sam B', avatar: { body: 'bean' }, nonce: expect.stringMatching(/^[0-9a-f]{24}$/) },
    ]);
    const room = snapshot({ players: [player('p1', { name: 'Sam B' })] });
    net.last.receive(phoneWelcome(room));
    await expect(joining).resolves.toEqual({ ok: true, playerId: 'p1', rejoined: false, room });
    expect(phone.playerId).toBe('p1');
    expect(phone.me()?.name).toBe('Sam B');
    expect(phone.savedSession()).toEqual({ code: '482913', playerId: 'p1', token: 'token-p1' });
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.playerSession)!)).toEqual(phone.savedSession());
    expect(states.map((state) => state.status)).toEqual(['connecting', 'open']);
  });

  it('rejoins from the saved session on page load', async () => {
    const { storage } = await joinPhone();
    const net = new FakeNet();
    const phone = new PhoneClient(net.options(storage));
    const rejoining = phone.rejoinSaved();
    net.last.open();
    expect(net.last.sent).toEqual([{ t: 'player:rejoin', v: PROTOCOL_VERSION, code: '482913', playerId: 'p1', token: 'token-p1' }]);
    net.last.receive(phoneWelcome(snapshot({ players: [player('p1', { score: 30 })] }), 'p1', true));
    await expect(rejoining).resolves.toMatchObject({ ok: true, playerId: 'p1', rejoined: true });
    expect(phone.me()?.score).toBe(30);
  });

  it('has nothing to rejoin without a saved session', async () => {
    const net = new FakeNet();
    const phone = new PhoneClient(net.options());
    await expect(phone.rejoinSaved()).resolves.toEqual({ ok: false, reason: 'no-session' });
    expect(net.sockets).toHaveLength(0);
  });

  it('forgets a saved session the server no longer accepts', async () => {
    const { storage } = await joinPhone();
    for (const code of ['bad-token', 'room-not-found'] as const) {
      storage.setItem(STORAGE_KEYS.playerSession, JSON.stringify({ code: '482913', playerId: 'p1', token: 'old' }));
      const net = new FakeNet();
      const phone = new PhoneClient(net.options(storage));
      const rejoining = phone.rejoinSaved();
      net.last.open();
      net.last.receive({ t: 'error', code });
      await expect(rejoining).resolves.toEqual({ ok: false, reason: 'error', code });
      expect(phone.savedSession()).toBeNull();
      expect(phone.connection.get()).toEqual({ status: 'idle' });
      vi.advanceTimersByTime(60_000);
      expect(net.sockets).toHaveLength(1);
    }
  });

  it('comes back as the same player after the link drops', async () => {
    const { net, phone } = await joinPhone();
    const states = watch(phone);
    net.last.drop();
    expect(phone.connection.get().status).toBe('reconnecting');
    expect(phone.playerId).toBe('p1');
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    net.last.open();
    expect(net.last.sent).toEqual([{ t: 'player:rejoin', v: PROTOCOL_VERSION, code: '482913', playerId: 'p1', token: 'token-p1' }]);
    net.last.receive(phoneWelcome(snapshot({ players: [player('p1', { session: 2 })] }), 'p1', true));
    expect(states.at(-1)).toEqual({ status: 'open' });
    expect(phone.me()?.session).toBe(2);
  });

  it('reconnects the moment the phone is unlocked', async () => {
    const { net, phone } = await joinPhone();
    net.last.drop();
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    net.last.drop();
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[1]);
    net.last.drop();
    expect(net.sockets).toHaveLength(3);
    net.wake();
    expect(net.sockets).toHaveLength(4);
    net.last.open();
    expect(net.last.sent[0]!.t).toBe('player:rejoin');
    net.last.receive(phoneWelcome(snapshot({ players: [player('p1')] }), 'p1', true));
    expect(phone.connection.get().status).toBe('open');
  });

  it('offers to reclaim a disconnected player with the same name', async () => {
    const net = new FakeNet();
    const phone = new PhoneClient(net.options());
    const joining = phone.join('482913', 'sam', { face: 'wink' });
    net.last.open();
    net.last.receive({ t: 'player:reclaim', name: 'Sam' });
    await expect(joining).resolves.toEqual({ ok: false, reason: 'reclaim', name: 'Sam' });
    expect(phone.connection.get()).toEqual({ status: 'idle' });
    expect(net.last.closedByClient).toBe(true);

    const reclaiming = phone.acceptReclaim();
    expect(net.sockets).toHaveLength(2);
    net.last.open();
    expect(net.last.sent).toEqual([
      { t: 'player:join', v: PROTOCOL_VERSION, code: '482913', name: 'Sam', reclaim: true, avatar: { face: 'wink' }, nonce: expect.any(String) },
    ]);
    net.last.receive(phoneWelcome(snapshot({ players: [player('p7')] }), 'p7', true));
    await expect(reclaiming).resolves.toMatchObject({ ok: true, playerId: 'p7', rejoined: true });
    // The offer is spent.
    await expect(phone.acceptReclaim()).resolves.toEqual({ ok: false, reason: 'cancelled' });
  });

  it('reports why a join was refused and can try again', async () => {
    const net = new FakeNet();
    const phone = new PhoneClient(net.options());
    for (const code of ['name-taken', 'room-full', 'room-locked', 'room-not-found', 'rate-limited'] as const) {
      const joining = phone.join('482913', 'Sam');
      net.last.open();
      net.last.receive({ t: 'error', code });
      await expect(joining).resolves.toEqual({ ok: false, reason: 'error', code });
      expect(phone.connection.get()).toEqual({ status: 'idle' });
      expect(phone.savedSession()).toBeNull();
    }
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(5);
  });

  it('cancels a join that is overtaken by another', async () => {
    const net = new FakeNet();
    const phone = new PhoneClient(net.options());
    const first = phone.join('482913', 'Sam');
    const second = phone.join('482913', 'Alex');
    await expect(first).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(net.sockets[0]!.closedByClient).toBe(true);
    net.last.open();
    net.last.receive(phoneWelcome(snapshot({ players: [player('p1', { name: 'Alex' })] })));
    await expect(second).resolves.toMatchObject({ ok: true });
  });

  it('stops and forgets when kicked', async () => {
    const { net, phone } = await joinPhone();
    net.last.receive({ t: 'kicked' });
    expect(phone.connection.get()).toEqual({ status: 'kicked' });
    expect(phone.savedSession()).toBeNull();
    vi.advanceTimersByTime(60_000);
    net.wake();
    expect(net.sockets).toHaveLength(1);
  });

  it('learns on reconnecting that it was kicked, or that the room is gone', async () => {
    const kicked = await joinPhone();
    reconnect(kicked.net);
    kicked.net.last.receive({ t: 'error', code: 'bad-token' });
    expect(kicked.phone.connection.get()).toEqual({ status: 'kicked' });
    expect(kicked.phone.savedSession()).toBeNull();

    const gone = await joinPhone();
    reconnect(gone.net);
    gone.net.last.receive({ t: 'error', code: 'room-not-found' });
    expect(gone.phone.connection.get()).toEqual({ status: 'closed', reason: 'gone' });
    expect(gone.phone.savedSession()).toBeNull();
  });

  it('stops when the room closes or another tab takes over', async () => {
    const closed = await joinPhone();
    closed.net.last.receive({ t: 'closed', reason: 'host-ended' });
    expect(closed.phone.connection.get()).toEqual({ status: 'closed', reason: 'host-ended' });
    expect(closed.phone.savedSession()).toBeNull();

    const replaced = await joinPhone();
    replaced.net.last.receive({ t: 'replaced' });
    expect(replaced.phone.connection.get()).toEqual({ status: 'replaced' });
    expect(replaced.phone.savedSession()).not.toBeNull();
    vi.advanceTimersByTime(60_000);
    replaced.net.wake();
    expect(replaced.net.sockets).toHaveLength(1);
  });

  it('follows the room snapshot', async () => {
    const { net, phone } = await joinPhone();
    const seen: string[] = [];
    phone.room.subscribe((room) => seen.push(room?.phase ?? 'none'));
    net.last.receive({ t: 'room', room: snapshot({ phase: 'intro', players: [player('p1')] }) });
    net.last.receive({ t: 'room', room: snapshot({ phase: 'playing', players: [player('p1')], hostConnected: false }) });
    expect(seen).toEqual(['intro', 'playing']);
    expect(phone.room.get()?.hostConnected).toBe(false);
  });

  it('sends name, look, ready and leave', async () => {
    const { net, phone } = await joinPhone();
    const before = net.last.sent.length;
    phone.update({ name: ' Sammy ' });
    phone.update({ avatar: { accessory: 'cap' } });
    phone.setReady(true);
    phone.leave();
    expect(net.sockets[0]!.sent.slice(before)).toEqual([
      { t: 'player:update', name: 'Sammy', n: 1 },
      { t: 'player:update', avatar: { accessory: 'cap' }, n: 2 },
      { t: 'player:ready', ready: true, n: 3 },
      { t: 'player:leave' },
    ]);
    expect(phone.connection.get()).toEqual({ status: 'idle' });
    expect(phone.savedSession()).toBeNull();
    expect(phone.playerId).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(1);
  });

  it('claims a colour: won when the room shows it, lost when taken or unanswered', async () => {
    const { net, phone } = await joinPhone();
    await expect(phone.claimColor('cherry')).resolves.toBe(true); // already held

    const won = phone.claimColor('teal');
    expect(net.last.sent.at(-1)).toEqual({ t: 'player:update', avatar: { color: 'teal' } });
    const me = player('p1');
    net.last.receive({ t: 'room', room: snapshot({ players: [{ ...me, avatar: { ...me.avatar, color: 'teal' } }] }) });
    await expect(won).resolves.toBe(true);

    const lost = phone.claimColor('grape');
    const errors: string[] = [];
    phone.onError((error) => errors.push(error.code));
    net.last.receive({ t: 'error', code: 'color-taken' });
    await expect(lost).resolves.toBe(false);
    expect(errors).toEqual(['color-taken']);

    const unanswered = phone.claimColor('lime');
    vi.advanceTimersByTime(CLAIM_TIMEOUT_MS);
    await expect(unanswered).resolves.toBe(false);

    net.last.drop();
    await expect(phone.claimColor('sky')).resolves.toBe(false);
  });

  it('exchanges relayed messages with the host', async () => {
    const { net, phone } = await joinPhone();
    const got: unknown[] = [];
    phone.onHostMessage((payload) => got.push(payload));
    net.last.receive({ t: 'relay', d: ['s', null, 1] });
    net.last.receive({ t: 'relay', d: ['b', 'win'] });
    expect(got).toEqual([
      ['s', null, 1],
      ['b', 'win'],
    ]);
    expect(phone.sendEvent('fire', { n: 'down' }, 1)).toBe(true);
    expect(net.last.relayed()).toEqual([['e', 'fire', { n: 'down' }, 1]]);
    net.last.drop();
    expect(phone.sendEvent('fire', { n: 'up', ms: 120 }, 1)).toBe(false);
  });

  it('survives blocked storage for as long as the page lives', async () => {
    const { net, phone } = await joinPhone(new FakeNet(), new BlockedStorage() as unknown as MemoryStorage);
    expect(phone.savedSession()).toEqual({ code: '482913', playerId: 'p1', token: 'token-p1' });
    reconnect(net);
    expect(net.last.sent[0]).toMatchObject({ t: 'player:rejoin', token: 'token-p1' });
  });
});

// ---------------------------------------------------------------------------

describe('continuous input', () => {
  function sender() {
    const sent: PhoneToHost[] = [];
    let up = true;
    const axis = new AxisSender((payload) => {
      if (up) sent.push(payload);
      return up;
    });
    return { axis, sent, link: (state: boolean) => (up = state) };
  }

  it('sends the first change at once and coalesces the rest', () => {
    const { axis, sent } = sender();
    axis.set('move', 0.5, 0);
    expect(sent).toEqual([['a', 'move', 50, 0]]);
    vi.advanceTimersByTime(5);
    axis.set('move', 0.6, 0.1);
    vi.advanceTimersByTime(5);
    axis.set('move', 0.7, 0.2);
    vi.advanceTimersByTime(5);
    axis.set('move', 0.8, 0.3);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(AXIS_INTERVAL_MS - 15);
    expect(sent).toEqual([
      ['a', 'move', 50, 0],
      ['a', 'move', 80, 30],
    ]);
  });

  it('sends only when the value has changed', () => {
    const { axis, sent } = sender();
    axis.set('move', 0, 0);
    expect(sent).toEqual([]);
    axis.set('move', 0.503, -1);
    vi.advanceTimersByTime(AXIS_INTERVAL_MS * 2);
    axis.set('move', 0.498, -1.4); // the same after rounding and clamping
    vi.advanceTimersByTime(AXIS_INTERVAL_MS * 2);
    expect(sent).toEqual([['a', 'move', 50, -100]]);
    // A change that is undone before it is due is never sent.
    axis.set('move', 0.9, 0);
    axis.set('move', 0.1, 0);
    vi.advanceTimersByTime(1);
    axis.set('move', 0.1, 0.5);
    axis.set('move', 0.1, 0);
    vi.advanceTimersByTime(AXIS_INTERVAL_MS * 2);
    expect(sent).toEqual([
      ['a', 'move', 50, -100],
      ['a', 'move', 90, 0],
      ['a', 'move', 10, 0],
    ]);
  });

  it('never sends more than the rate allows', () => {
    const { axis, sent } = sender();
    for (let ms = 0; ms < 1_000; ms++) {
      axis.set('move', Math.sin(ms / 50), Math.cos(ms / 70));
      vi.advanceTimersByTime(1);
    }
    expect(sent.length).toBeLessThanOrEqual(INPUT_RATE_HZ);
    expect(sent.length).toBeGreaterThan(INPUT_RATE_HZ - 3);
  });

  it('always ends on zero', () => {
    const { axis, sent } = sender();
    axis.set('move', 1, 1);
    vi.advanceTimersByTime(2);
    axis.set('move', 0.4, 0.4);
    axis.release('move');
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(AXIS_INTERVAL_MS);
    expect(sent.at(-1)).toEqual(['a', 'move', 0, 0]);
    expect(sent).toHaveLength(2);
    axis.release('move');
    axis.release('never-touched');
    vi.advanceTimersByTime(AXIS_INTERVAL_MS * 2);
    expect(sent).toHaveLength(2);
  });

  it('throttles each part separately and releases them all together', () => {
    const { axis, sent } = sender();
    axis.set('move', 1, 0);
    axis.set('steer', -1, 0);
    expect(sent).toHaveLength(2);
    axis.releaseAll();
    vi.advanceTimersByTime(AXIS_INTERVAL_MS);
    expect(sent.slice(2)).toEqual([
      ['a', 'move', 0, 0],
      ['a', 'steer', 0, 0],
    ]);
  });

  it('repeats what the host may have missed once the link is back', () => {
    const { axis, sent, link } = sender();
    axis.set('move', 1, 0);
    axis.set('steer', 0.5, 0);
    vi.advanceTimersByTime(AXIS_INTERVAL_MS);
    link(false);
    axis.set('move', 0.2, 0); // lost
    axis.release('steer'); // lost: the host still thinks it is held
    vi.advanceTimersByTime(AXIS_INTERVAL_MS * 3);
    expect(sent).toHaveLength(2);
    link(true);
    axis.resync();
    expect(sent.slice(2)).toEqual([
      ['a', 'move', 20, 0],
      ['a', 'steer', 0, 0],
    ]);
    // A part still held is repeated on every resync; a centred one is not.
    axis.resync();
    expect(sent.slice(4)).toEqual([['a', 'move', 20, 0]]);
  });

  it('is wired into the phone client: zero on hide, resend on reconnect', async () => {
    const { net, phone } = await joinPhone();
    phone.inputs.set('move', 1, -1);
    expect(net.last.relayed()).toEqual([['a', 'move', 100, -100]]);
    // A page being hidden may never run another timer, so the zero goes at once.
    vi.advanceTimersByTime(1);
    phone.inputs.set('move', 0.5, 0.5);
    net.hide();
    expect(net.last.relayed()).toEqual([
      ['a', 'move', 100, -100],
      ['a', 'move', 0, 0],
    ]);
    vi.advanceTimersByTime(AXIS_INTERVAL_MS * 2);
    expect(net.last.relayed()).toHaveLength(2);

    phone.inputs.set('move', 0.3, 0);
    vi.advanceTimersByTime(AXIS_INTERVAL_MS);
    net.last.drop();
    phone.inputs.set('move', 0.6, 0);
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    net.last.open();
    net.last.receive(phoneWelcome(snapshot({ players: [player('p1', { session: 2 })] }), 'p1', true));
    expect(net.last.relayed()).toEqual([['a', 'move', 60, 0]]);
  });
});

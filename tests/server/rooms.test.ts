// The room rules on their own (no network), then the hub driven through fake
// sockets with a fake clock, for the things that depend on time.

import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOST_ABSENCE_TIMEOUT_MS,
  JOIN_ATTEMPTS_PER_MINUTE,
  MAX_HOST_MESSAGE_BYTES,
  MAX_PHONE_MESSAGE_BYTES,
  MAX_PLAYERS,
  NAME_MAX_LENGTH,
  PING_INTERVAL_MS,
  PING_TIMEOUT_MS,
} from '../../shared/limits.ts';
import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import type { ClientToServer, ServerToClient } from '../../shared/protocol.ts';
import { clientAddress } from '../../server/app.ts';
import { Hub } from '../../server/hub.ts';
import type { SocketLike } from '../../server/hub.ts';
import { Room, RoomStore } from '../../server/rooms.ts';
import type { PlayerRecord } from '../../server/rooms.ts';

const T0 = 1_800_000_000_000;

function newRoom(): Room {
  return new Room('123456', 'cute', T0);
}

/** Joins and returns the player, failing the test if the room said no. */
function mustJoin(room: Room, name: string, avatar?: unknown, reclaim = false): PlayerRecord {
  const result = room.join(name, avatar, reclaim);
  if (result.kind !== 'joined') throw new Error(`expected ${name} to join, got ${JSON.stringify(result)}`);
  return result.player;
}

describe('Room: joining', () => {
  it('gives every player an id, a token and a colour nobody else has', () => {
    const room = newRoom();
    const players = Array.from({ length: MAX_PLAYERS }, (_, i) => mustJoin(room, `P${i}`));
    expect(new Set(players.map((p) => p.id)).size).toBe(MAX_PLAYERS);
    expect(new Set(players.map((p) => p.token)).size).toBe(MAX_PLAYERS);
    expect(new Set(players.map((p) => p.avatar.color)).size).toBe(MAX_PLAYERS);
    expect(players.map((p) => p.joinOrder)).toEqual(players.map((_, i) => i));
    expect(players.every((p) => p.connected && p.session === 1 && p.score === 0)).toBe(true);
  });

  it('honours a requested look, but swaps a taken colour for a free one', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada', { color: 'teal', body: 'star', face: 'wink', accessory: 'cap' });
    expect(ada.avatar).toEqual({ color: 'teal', body: 'star', face: 'wink', accessory: 'cap' });
    const bo = mustJoin(room, 'Bo', { color: 'teal', body: 'ghost', bogus: true });
    expect(bo.avatar.color).not.toBe('teal');
    expect(bo.avatar.body).toBe('ghost');
  });

  it('cleans names and refuses bad ones', () => {
    const room = newRoom();
    expect(mustJoin(room, '  Ada   Lovelace ').name).toBe('Ada Lovelace');
    expect(room.join('   ', undefined, false)).toEqual({ kind: 'error', code: 'name-invalid' });
    expect(room.join('x'.repeat(NAME_MAX_LENGTH + 1), undefined, false)).toEqual({ kind: 'error', code: 'name-invalid' });
    expect(room.join(42, undefined, false)).toEqual({ kind: 'error', code: 'name-invalid' });
    expect(mustJoin(room, 'x'.repeat(NAME_MAX_LENGTH)).name).toHaveLength(NAME_MAX_LENGTH);
  });

  it('refuses a name a connected player has, whatever the case', () => {
    const room = newRoom();
    mustJoin(room, 'Sam');
    expect(room.join('sam', undefined, false)).toEqual({ kind: 'error', code: 'name-taken' });
    expect(room.join('SAM', undefined, true)).toEqual({ kind: 'error', code: 'name-taken' });
  });

  it('offers a disconnected player back by name, and hands the slot over on reclaim', () => {
    const room = newRoom();
    const sam = mustJoin(room, 'Sam');
    room.addScores([{ playerId: sam.id, points: 10, win: true }]);
    room.disconnect(sam.id);

    expect(room.join('sam', undefined, false)).toEqual({ kind: 'reclaim-offer', name: 'Sam' });
    expect(room.players).toHaveLength(1);

    const result = room.join('sam', { color: 'snow' }, true);
    expect(result).toMatchObject({ kind: 'joined', rejoined: true });
    const back = (result as { player: PlayerRecord }).player;
    expect(back).toBe(sam);
    expect(back).toMatchObject({ id: sam.id, token: sam.token, score: 10, wins: 1, connected: true, session: 2 });
    expect(back.avatar.color).toBe(sam.avatar.color);
  });

  it('recognises a join sent twice by its nonce, instead of meeting the first attempt as a stranger', () => {
    const room = newRoom();
    const nonce = 'a1b2c3d4e5f60718';
    const first = room.join('Sam', undefined, false, undefined, nonce);
    expect(first).toMatchObject({ kind: 'joined', rejoined: false });
    const sam = (first as { player: PlayerRecord }).player;

    // The welcome was lost. The server may or may not have noticed the link die.
    for (const noticed of [false, true]) {
      if (noticed) room.disconnect(sam.id);
      const again = room.join('Sam', undefined, false, undefined, nonce);
      expect(again).toMatchObject({ kind: 'joined', rejoined: false });
      expect((again as { player: PlayerRecord }).player).toBe(sam);
    }
    expect(room.players).toHaveLength(1);
    expect(sam.session).toBe(3);

    // Anyone else asking for the name is still a stranger; a short nonce counts for nothing.
    expect(room.join('Sam', undefined, false, undefined, 'another-nonce-entirely')).toEqual({ kind: 'error', code: 'name-taken' });
    expect(room.join('Sam', undefined, false, undefined, 'a1b2')).toEqual({ kind: 'error', code: 'name-taken' });

    // A reclaim that has to be sent twice works the same way.
    room.disconnect(sam.id);
    const taken = room.join('sam', undefined, true, undefined, 'reclaim-nonce-0001');
    expect(taken).toMatchObject({ kind: 'joined', rejoined: true });
    expect(room.join('sam', undefined, true, undefined, 'reclaim-nonce-0001')).toMatchObject({ kind: 'joined', rejoined: true, player: sam });
    // Neither the nonce nor the command counter is ever in what everyone sees.
    const text = JSON.stringify(room.snapshot(T0));
    expect(text).not.toContain('reclaim-nonce-0001');
    expect(text).not.toContain('"seq"');
  });

  it('lets a reclaim through a locked and full room, since it uses no new slot', () => {
    const room = newRoom();
    const players = Array.from({ length: MAX_PLAYERS }, (_, i) => mustJoin(room, `P${i}`));
    room.setLocked(true);
    room.disconnect(players[3]!.id);
    expect(room.join('P3', undefined, true)).toMatchObject({ kind: 'joined', rejoined: true });
  });

  it('refuses new players when locked or full', () => {
    const room = newRoom();
    mustJoin(room, 'Ada');
    room.setLocked(true);
    expect(room.join('Bo', undefined, false)).toEqual({ kind: 'error', code: 'room-locked' });
    room.setLocked(false);
    for (let i = 1; i < MAX_PLAYERS; i++) mustJoin(room, `P${i}`);
    expect(room.join('Late', undefined, false)).toEqual({ kind: 'error', code: 'room-full' });
  });

  it('makes a mid-game arrival a spectator until the lobby', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada');
    room.setPhase('playing', { id: 'timer', name: 'Timer' }, null);
    const bo = mustJoin(room, 'Bo');
    expect([ada.spectating, bo.spectating]).toEqual([false, true]);
    room.setPhase('results', { id: 'timer', name: 'Timer' }, null);
    expect(bo.spectating).toBe(true);
    room.setPhase('lobby', null, null);
    expect(bo.spectating).toBe(false);
  });
});

describe('Room: coming back', () => {
  it('accepts the right token only', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada');
    const bo = mustJoin(room, 'Bo');
    room.disconnect(ada.id);
    expect(room.rejoin(ada.id, bo.token)).toBeNull();
    expect(room.rejoin(ada.id, '')).toBeNull();
    expect(room.rejoin('nobody', ada.token)).toBeNull();
    expect(room.rejoin(ada.id, undefined)).toBeNull();
    expect(ada.connected).toBe(false);
    expect(room.rejoin(ada.id, ada.token)).toBe(ada);
    expect(ada).toMatchObject({ connected: true, session: 2 });
  });

  it('kills the token and frees the colour on a kick', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada', { color: 'grape' });
    expect(room.remove(ada.id)).toBe(true);
    expect(room.remove(ada.id)).toBe(false);
    expect(room.rejoin(ada.id, ada.token)).toBeNull();
    expect(mustJoin(room, 'Bo', { color: 'grape' }).avatar.color).toBe('grape');
  });

  it('checks the host token', () => {
    const room = newRoom();
    expect(room.checkHostToken(room.hostToken)).toBe(true);
    expect(room.checkHostToken(`${room.hostToken}x`)).toBe(false);
    expect(room.checkHostToken(null)).toBe(false);
  });
});

describe('Room: changes', () => {
  it('applies an update field by field, refusing only the taken colour', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada', { color: 'cherry', body: 'round' });
    const bo = mustJoin(room, 'Bo', { color: 'sky', body: 'round' });

    expect(room.update(bo.id, undefined, { color: 'cherry', body: 'star' })).toEqual({ changed: true, errors: ['color-taken'] });
    expect(bo.avatar).toMatchObject({ color: 'sky', body: 'star' });

    expect(room.update(bo.id, undefined, { color: 'lime' })).toEqual({ changed: true, errors: [] });
    expect(bo.avatar.color).toBe('lime');
    // Bo's old colour is free again.
    expect(room.update(ada.id, undefined, { color: 'sky' })).toEqual({ changed: true, errors: [] });
    // Asking for what you already have is not a change.
    expect(room.update(ada.id, undefined, { color: 'sky' })).toEqual({ changed: false, errors: [] });
  });

  it('renames within the rules', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada');
    const bo = mustJoin(room, 'Bo');
    room.disconnect(bo.id);
    expect(room.update(ada.id, ' Grace ', undefined)).toEqual({ changed: true, errors: [] });
    expect(ada.name).toBe('Grace');
    expect(room.update(ada.id, 'bo', undefined).errors).toEqual(['name-taken']);
    expect(room.update(ada.id, '', undefined).errors).toEqual(['name-invalid']);
    expect(room.update(ada.id, 'GRACE', undefined)).toEqual({ changed: true, errors: [] });
  });

  it('moves between phases, clearing Ready and pause', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada');
    const game = { id: 'flutter-rush', name: 'Flutter Rush' };

    expect(room.setReady(ada.id, true)).toBe(false); // not in the intro yet
    expect(room.setPhase('intro', game, null)).toBe(true);
    expect(room.setReady(ada.id, true)).toBe(true);
    expect(room.setReady(ada.id, true)).toBe(false); // no change
    room.setPaused(true);

    expect(room.setPhase('countdown', game, T0 + 3000)).toBe(true);
    expect(room).toMatchObject({ phase: 'countdown', game, goAt: T0 + 3000, paused: false });
    expect(ada.ready).toBe(false);

    room.setPhase('playing', game, T0 + 3000);
    expect(room.goAt).toBeNull(); // only the countdown has a GO time
    room.setPhase('lobby', game, null);
    expect(room.game).toBeNull(); // the lobby has no game
  });

  it('refuses a malformed phase change and leaves the room alone', () => {
    const room = newRoom();
    expect(room.setPhase('party', null, null)).toBe(false);
    expect(room.setPhase('intro', { id: 7 }, null)).toBe(false);
    expect(room.setPhase('countdown', null, 'soon')).toBe(false);
    expect(room.setTheme('neon')).toBe(false);
    expect(room).toMatchObject({ phase: 'lobby', theme: 'cute' });
    expect(room.setTheme('arcade')).toBe(true);
  });

  it('adds scores, skipping strangers and nonsense', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada');
    const bo = mustJoin(room, 'Bo');
    const changed = room.addScores([
      { playerId: ada.id, points: 10, win: true },
      { playerId: bo.id, points: 7, win: false },
      { playerId: 'ghost', points: 99, win: true },
      { playerId: bo.id, points: Number.NaN },
      { playerId: bo.id, points: '5' },
      null,
    ]);
    expect(changed).toBe(true);
    expect([ada.score, ada.wins, bo.score, bo.wins]).toEqual([10, 1, 7, 0]);
    expect(room.addScores([{ playerId: 'ghost', points: 1 }])).toBe(false);
    expect(room.addScores('lots')).toBe(false);
  });

  it('never puts a token in a snapshot', () => {
    const room = newRoom();
    const ada = mustJoin(room, 'Ada');
    const text = JSON.stringify(room.snapshot(T0));
    expect(text).not.toContain(ada.token);
    expect(text).not.toContain(room.hostToken);
    expect(room.snapshot(T0 + 5)).toMatchObject({ code: '123456', now: T0 + 5, hostConnected: false });
  });
});

describe('RoomStore', () => {
  it('hands out distinct six-digit codes', () => {
    const store = new RoomStore();
    const codes = Array.from({ length: 200 }, () => store.create('cute', T0)!.code);
    expect(new Set(codes).size).toBe(200);
    expect(codes.every((code) => /^\d{6}$/.test(code))).toBe(true);
  });

  it('survives a round trip through the room file, with everyone marked away', () => {
    const store = new RoomStore();
    const room = store.create('arcade', T0)!;
    room.hostArrived();
    const ada = mustJoin(room, 'Ada', { color: 'honey' });
    const bo = mustJoin(room, 'Bo');
    room.addScores([{ playerId: ada.id, points: 10, win: true }]);
    room.setLocked(true);
    room.setPhase('playing', { id: 'mafia', name: 'Mafia' }, null);
    room.hostSeq = 17;
    ada.seq = 4;
    ada.nonce = 'ada-join-nonce-01';

    const restoredStore = new RoomStore();
    expect(restoredStore.restore(store.serialize(T0 + 1000), T0 + 2000)).toBe(1);
    const restored = restoredStore.get(room.code)!;

    expect(restored).toMatchObject({ theme: 'arcade', locked: true, phase: 'playing', hostConnected: false });
    expect(restored.game).toEqual({ id: 'mafia', name: 'Mafia' });
    expect(restored.players.map((p) => [p.name, p.connected, p.score, p.wins])).toEqual([
      ['Ada', false, 10, 1],
      ['Bo', false, 0, 0],
    ]);
    // Numbered commands carry on where they were, so none is applied twice after a restart.
    expect(restored.hostSeq).toBe(17);
    expect(restored.players.map((p) => [p.seq, p.nonce])).toEqual([
      [4, 'ada-join-nonce-01'],
      [0, undefined],
    ]);
    // The same tokens still open the same slots, and the session counter keeps climbing.
    expect(restored.checkHostToken(room.hostToken)).toBe(true);
    expect(restored.rejoin(ada.id, ada.token)).toMatchObject({ name: 'Ada', session: 2, avatar: { color: 'honey' } });
    expect(restored.rejoin(bo.id, ada.token)).toBeNull();
    // A new player does not reuse an old id.
    restored.setLocked(false);
    expect([ada.id, bo.id]).not.toContain(mustJoin(restored, 'Cy').id);
    // The host has been away since the file was written, at the latest.
    expect(restored.msUntilExpiry(T0 + 2000)).toBe(HOST_ABSENCE_TIMEOUT_MS - 1000);
  });

  it('drops rooms whose host was already gone too long, and shrugs off a damaged file', () => {
    const store = new RoomStore();
    const stale = store.create('cute', T0)!; // host never arrived: away since T0
    const fresh = store.create('cute', T0)!;
    fresh.hostArrived();
    const text = store.serialize(T0 + 1000);

    const later = new RoomStore();
    expect(later.restore(text, T0 + HOST_ABSENCE_TIMEOUT_MS + 500)).toBe(1);
    expect(later.get(stale.code)).toBeUndefined();
    expect(later.get(fresh.code)).toBeDefined();

    for (const junk of ['', 'not json', '[]', '{"version":2,"rooms":[]}', '{"version":1,"rooms":[null,{"code":"12"},7]}']) {
      expect(new RoomStore().restore(junk, T0)).toBe(0);
    }
  });
});

describe('clientAddress', () => {
  const request = (remoteAddress: string, forwarded?: string) =>
    ({ socket: { remoteAddress }, headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded } }) as never;

  it('ignores X-Forwarded-For unless a proxy is trusted', () => {
    expect(clientAddress(request('10.0.0.9', '1.2.3.4'), 0)).toBe('10.0.0.9');
  });

  it('reads the address the trusted proxy appended, not what the client claimed', () => {
    expect(clientAddress(request('10.0.0.9', '1.2.3.4'), 1)).toBe('1.2.3.4');
    expect(clientAddress(request('10.0.0.9', '6.6.6.6, 1.2.3.4'), 1)).toBe('1.2.3.4');
    expect(clientAddress(request('10.0.0.9', '6.6.6.6, 1.2.3.4, 172.16.0.1'), 2)).toBe('1.2.3.4');
    expect(clientAddress(request('10.0.0.9', '1.2.3.4'), 3)).toBe('1.2.3.4');
    expect(clientAddress(request('10.0.0.9'), 1)).toBe('10.0.0.9');
  });
});

// ---------------------------------------------------------------------------
// The hub, with fake sockets and a fake clock
// ---------------------------------------------------------------------------

class FakeSocket extends EventEmitter implements SocketLike {
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: ServerToClient[] = [];
  closeCode: number | null = null;
  /** A healthy browser answers protocol pings by itself. */
  answersPings = true;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as ServerToClient);
  }

  ping(): void {
    if (this.answersPings) this.emit('pong');
  }

  close(code = 1000): void {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.closeCode = code;
    this.emit('close', code);
  }

  terminate(): void {
    this.close(1006);
  }

  say(message: ClientToServer | Record<string, unknown>): void {
    this.emit('message', Buffer.from(JSON.stringify(message)));
  }

  sayRaw(text: string): void {
    this.emit('message', Buffer.from(text));
  }

  /** The most recent message of a type. */
  last<T extends ServerToClient['t']>(t: T): Extract<ServerToClient, { t: T }> | undefined {
    return this.sent.findLast((m) => m.t === t) as Extract<ServerToClient, { t: T }> | undefined;
  }

  errors(): string[] {
    return this.sent.filter((m) => m.t === 'error').map((m) => (m as { code: string }).code);
  }
}

describe('Hub: time and limits', () => {
  let hub: Hub;

  beforeEach(() => {
    vi.useFakeTimers({ now: T0 });
    hub = new Hub();
  });

  afterEach(async () => {
    await hub.close();
    vi.useRealTimers();
  });

  function connect(address = '10.0.0.1'): FakeSocket {
    const socket = new FakeSocket();
    hub.attach(socket, address);
    return socket;
  }

  function createRoom(): { host: FakeSocket; code: string; hostToken: string } {
    const host = connect();
    host.say({ t: 'host:create', v: PROTOCOL_VERSION });
    const welcome = host.last('host:welcome')!;
    return { host, code: welcome.code, hostToken: welcome.hostToken };
  }

  function join(code: string, name: string, address?: string): FakeSocket {
    const phone = connect(address);
    phone.say({ t: 'player:join', v: PROTOCOL_VERSION, code, name });
    return phone;
  }

  it('closes a room 30 minutes after its host leaves, and not a moment sooner', () => {
    const { host, code, hostToken } = createRoom();
    const phone = join(code, 'Ada');
    expect(phone.last('player:welcome')).toBeDefined();

    host.close();
    expect(phone.last('room')!.room.hostConnected).toBe(false);
    vi.advanceTimersByTime(HOST_ABSENCE_TIMEOUT_MS - 60_000);
    expect(hub.roomCount).toBe(1);

    // The host comes back with a minute to spare: the clock stops.
    const returned = connect();
    returned.say({ t: 'host:resume', v: PROTOCOL_VERSION, code, hostToken });
    expect(returned.last('host:welcome')).toMatchObject({ resumed: true, code });
    vi.advanceTimersByTime(HOST_ABSENCE_TIMEOUT_MS * 3);
    expect(hub.roomCount).toBe(1);
    expect(phone.closeCode).toBeNull();

    // Leaving again starts a full 30 minutes, not the leftover minute.
    returned.close();
    vi.advanceTimersByTime(HOST_ABSENCE_TIMEOUT_MS - 1_000);
    expect(hub.roomCount).toBe(1);
    vi.advanceTimersByTime(2_000);
    expect(hub.roomCount).toBe(0);
    expect(phone.last('closed')).toEqual({ t: 'closed', reason: 'host-timeout' });
    expect(phone.closeCode).not.toBeNull();

    // The code is dead.
    const late = join(code, 'Bo');
    expect(late.errors()).toEqual(['room-not-found']);
  });

  it('drops a socket that goes silent, and keeps one that answers pings', () => {
    const { host, code } = createRoom();
    const quiet = join(code, 'Ada');
    const healthy = join(code, 'Bo');
    quiet.answersPings = false;

    vi.advanceTimersByTime(PING_TIMEOUT_MS + PING_INTERVAL_MS * 2);
    expect(quiet.closeCode).toBe(1006);
    expect(healthy.closeCode).toBeNull();
    const players = host.last('room')!.room.players;
    expect(players.map((p) => [p.name, p.connected])).toEqual([
      ['Ada', false],
      ['Bo', true],
    ]);
  });

  it('caps frame sizes: 64 KB from a phone, 256 KB from the host', () => {
    const { host, code } = createRoom();
    const phone = join(code, 'Ada');
    const playerId = phone.last('player:welcome')!.playerId;

    phone.say({ t: 'relay', d: ['e', 'pad', { n: 'text', text: 'x'.repeat(MAX_PHONE_MESSAGE_BYTES) }, 1] });
    expect(phone.errors()).toEqual(['too-large']);
    expect(host.sent.some((m) => m.t === 'relay')).toBe(false);

    // The host may send more than a phone may, e.g. a drawing to copy.
    const bigPrompt = 'y'.repeat(MAX_PHONE_MESSAGE_BYTES + 1000);
    host.say({ t: 'relay', to: playerId, d: ['s', { template: 'message', status: { type: 'status', id: 's', text: bigPrompt } }, 1] });
    expect(host.errors()).toEqual([]);
    expect(phone.last('relay')).toBeDefined();

    host.say({ t: 'relay', to: '*', d: ['b', 'z'.repeat(MAX_HOST_MESSAGE_BYTES)] as never });
    expect(host.errors()).toEqual(['too-large']);
  });

  it('brakes code guessing per address without slowing a real party down', () => {
    const { code, hostToken } = createRoom();

    // A dozen friends on one home network, one public address: all get in.
    for (let i = 0; i < MAX_PLAYERS; i++) {
      expect(join(code, `P${i}`, '82.1.1.1').last('player:welcome')).toBeDefined();
    }

    // A guesser gets a dozen wrong codes a minute…
    for (let i = 0; i < JOIN_ATTEMPTS_PER_MINUTE; i++) {
      expect(join('000000', 'Mallory', '66.6.6.6').errors()).toEqual(['room-not-found']);
    }
    // …then no more joins, not even with the right code,
    expect(join(code, 'Mallory', '66.6.6.6').errors()).toEqual(['rate-limited']);
    // though someone at that address who belongs in a room can still come back to it,
    const resume = connect('66.6.6.6');
    resume.say({ t: 'host:resume', v: PROTOCOL_VERSION, code, hostToken });
    expect(resume.last('host:welcome')).toMatchObject({ resumed: true });
    // while everyone else is unaffected,
    const other = connect('82.1.1.1');
    other.say({ t: 'player:join', v: PROTOCOL_VERSION, code: '000000', name: 'Typo' });
    expect(other.errors()).toEqual(['room-not-found']);
    // and a minute later the guesser's slate is clean (the room is full by now).
    vi.advanceTimersByTime(61_000);
    expect(join(code, 'Mallory', '66.6.6.6').errors()).toEqual(['room-full']);
  });

  it('counts wrong tokens and vanished rooms as guesses too, on a longer leash', () => {
    const { code } = createRoom();
    const playerId = join(code, 'Ada').last('player:welcome')!.playerId;
    const attempt = (message: Record<string, unknown>): string[] => {
      const thief = connect('66.6.6.6');
      thief.say({ v: PROTOCOL_VERSION, ...message });
      return thief.errors();
    };
    for (let i = 0; i < 20; i++) {
      expect(attempt({ t: 'player:rejoin', code, playerId, token: `guess-${i}` })).toEqual(['bad-token']);
      expect(attempt({ t: 'player:rejoin', code: '000000', playerId, token: 'guess' })).toEqual(['room-not-found']);
      expect(attempt({ t: 'host:resume', code, hostToken: `guess-${i}` })).toEqual(['bad-token']);
    }
    expect(attempt({ t: 'player:rejoin', code, playerId, token: 'guess' })).toEqual(['rate-limited']);
    expect(attempt({ t: 'host:resume', code, hostToken: 'guess' })).toEqual(['rate-limited']);
  });

  it('lets a whole party with stale sessions start again at once', () => {
    // The server came back without its rooms. Twelve phones and the host, all
    // behind one address, each try the session they had saved.
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const phone = connect('82.1.1.1');
      phone.say({ t: 'player:rejoin', v: PROTOCOL_VERSION, code: '482913', playerId: `p${i}`, token: 'stale' });
      expect(phone.errors()).toEqual(['room-not-found']);
    }
    const host = connect('82.1.1.1');
    host.say({ t: 'host:resume', v: PROTOCOL_VERSION, code: '482913', hostToken: 'stale' });
    expect(host.errors()).toEqual(['room-not-found']);

    // None of that counts against making a new room and joining it.
    host.say({ t: 'host:create', v: PROTOCOL_VERSION });
    const code = host.last('host:welcome')!.code;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      expect(join(code, `P${i}`, '82.1.1.1').last('player:welcome')).toBeDefined();
    }
  });

  it('applies a numbered command once however often it arrives, and says how far it has got', () => {
    const { host, code } = createRoom();
    expect(host.last('host:welcome')).toMatchObject({ seq: 0 });
    const phone = join(code, 'Ada');
    const { playerId, token } = phone.last('player:welcome')!;
    expect(phone.last('player:welcome')).toMatchObject({ seq: 0 });
    const scores = { t: 'host:scores', deltas: [{ playerId, points: 10, win: true }] };
    const score = () => host.last('room')!.room.players[0]!.score;

    host.say({ ...scores, n: 1 });
    expect(host.last('ack')).toEqual({ t: 'ack', n: 1 });
    expect(score()).toBe(10);
    // The same number again: acknowledged, not applied.
    host.say({ ...scores, n: 1 });
    host.say({ ...scores, n: 1 });
    expect(score()).toBe(10);
    expect(host.sent.filter((m) => m.t === 'ack')).toHaveLength(3);
    // A malformed command still uses up its number, so a resend cannot loop.
    host.say({ t: 'host:lock', locked: 'yes', n: 2 });
    expect(host.errors()).toEqual(['bad-message']);
    expect(host.last('ack')).toEqual({ t: 'ack', n: 2 });
    host.say({ ...scores, n: 3 });
    expect(score()).toBe(20);
    // An old number after newer ones is a duplicate too; the ack says where the server is.
    host.say({ ...scores, n: 2 });
    expect(score()).toBe(20);
    expect(host.last('ack')).toEqual({ t: 'ack', n: 3 });
    // Commands without a number work as before and are not acknowledged.
    const acks = host.sent.filter((m) => m.t === 'ack').length;
    host.say(scores);
    expect(score()).toBe(30);
    expect(host.sent.filter((m) => m.t === 'ack')).toHaveLength(acks);

    // Phones are counted separately from the host and from each other.
    host.say({ t: 'host:phase', phase: 'intro', game: { id: 'timer', name: 'Timer' }, goAt: null, n: 4 });
    phone.say({ t: 'player:ready', ready: true, n: 1 });
    phone.say({ t: 'player:update', name: 'Ada B', n: 2 });
    phone.say({ t: 'player:update', name: 'Nope', n: 2 });
    expect(phone.last('ack')).toEqual({ t: 'ack', n: 2 });
    expect(host.last('room')!.room.players[0]).toMatchObject({ name: 'Ada B', ready: true });

    // A device coming back is told where its numbering stands.
    const hostAgain = connect();
    hostAgain.say({ t: 'host:resume', v: PROTOCOL_VERSION, code, hostToken: host.last('host:welcome')!.hostToken });
    expect(hostAgain.last('host:welcome')).toMatchObject({ resumed: true, seq: 4 });
    const phoneAgain = connect();
    phoneAgain.say({ t: 'player:rejoin', v: PROTOCOL_VERSION, code, playerId, token });
    expect(phoneAgain.last('player:welcome')).toMatchObject({ rejoined: true, seq: 2 });
    // Ending the session by number does not trip over the closed socket.
    hostAgain.say({ t: 'host:end', n: 5 });
    expect(phoneAgain.last('closed')).toEqual({ t: 'closed', reason: 'host-ended' });
    expect(hub.roomCount).toBe(0);
  });

  it('limits how fast rooms can be created from one address', () => {
    for (let i = 0; i < JOIN_ATTEMPTS_PER_MINUTE; i++) {
      const host = connect('66.6.6.6');
      host.say({ t: 'host:create', v: PROTOCOL_VERSION });
      expect(host.last('host:welcome')).toBeDefined();
    }
    const host = connect('66.6.6.6');
    host.say({ t: 'host:create', v: PROTOCOL_VERSION });
    expect(host.errors()).toEqual(['rate-limited']);
    expect(hub.roomCount).toBe(JOIN_ATTEMPTS_PER_MINUTE);
  });

  it('drops a flood of messages from one phone', () => {
    const { host, code } = createRoom();
    const phone = join(code, 'Ada');
    for (let i = 0; i < 1000; i++) phone.say({ t: 'relay', d: ['a', 'move', i % 100, 0] });
    const relayed = host.sent.filter((m) => m.t === 'relay').length;
    expect(relayed).toBeGreaterThan(100);
    expect(relayed).toBeLessThan(300);
    expect(phone.errors()).toEqual(['rate-limited']); // said once, not 700 times

    // A second later the phone is heard again.
    vi.advanceTimersByTime(1_000);
    phone.say({ t: 'relay', d: ['a', 'move', 0, 0] });
    expect(host.sent.filter((m) => m.t === 'relay')).toHaveLength(relayed + 1);
  });

  it('answers nonsense with errors instead of falling over', () => {
    const { host, code } = createRoom();
    const stranger = connect();
    stranger.sayRaw('{not json');
    stranger.sayRaw('[1,2,3]');
    stranger.say({ t: 'relay', d: ['a', 'move', 1, 1] });
    stranger.say({ t: 'host:kick', playerId: 'p0' });
    stranger.say({ t: 'player:join', v: PROTOCOL_VERSION + 1, code, name: 'Old' });
    expect(stranger.errors()).toEqual(['bad-message', 'bad-message', 'not-allowed', 'not-allowed', 'bad-version']);

    const phone = join(code, 'Ada');
    phone.say({ t: 'host:end' });
    phone.say({ t: 'player:join', v: PROTOCOL_VERSION, code, name: 'Again' });
    phone.say({ t: 'relay' });
    phone.say({ t: 'player:ready', ready: 'yes' });
    expect(phone.errors()).toEqual(['bad-message', 'not-allowed', 'bad-message', 'bad-message']);

    host.say({ t: 'host:lock', locked: 'yes' });
    host.say({ t: 'host:phase', phase: 'nowhere', game: null, goAt: null });
    host.say({ t: 'host:create', v: PROTOCOL_VERSION });
    host.say({ t: 'relay', to: 7, d: ['b', 'tap'] });
    host.say({ t: 'player:leave' });
    expect(host.errors()).toEqual(['bad-message', 'bad-message', 'not-allowed', 'bad-message', 'bad-message']);
    expect(hub.roomCount).toBe(1);
    expect(host.last('room')!.room.players).toHaveLength(1);
  });

  it('answers a ping with the same stamp and the server clock, even before a hello', () => {
    const stranger = connect();
    vi.advanceTimersByTime(1234);
    stranger.say({ t: 'ping', c: 42 });
    expect(stranger.last('pong')).toEqual({ t: 'pong', c: 42, s: T0 + 1234 });
  });

  it('lets go of a connection that never says who it is', () => {
    const stranger = connect();
    vi.advanceTimersByTime(3 * 60_000);
    expect(stranger.closeCode).toBe(1006);
    expect(hub.connectionCount).toBe(0);
  });
});

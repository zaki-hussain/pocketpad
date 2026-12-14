import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HANDSHAKE_TIMEOUT_MS,
  ReconnectingSocket,
  SYNC_BURST_GAP_MS,
  SYNC_BURST_PINGS,
  WAKE_STUCK_MS,
  WAKE_VERIFY_MS,
  browserEnv,
  toHttpUrl,
  toWsUrl,
} from '../../client/src/net/socket.ts';
import type { SocketPhase } from '../../client/src/net/socket.ts';
import { PING_INTERVAL_MS, PING_TIMEOUT_MS, RECONNECT_BACKOFF_MS } from '../../shared/limits.ts';
import { FakeNet, TEST_URL } from './fakes.ts';

type Msg = { t: string; [key: string]: unknown };

function setup(net = new FakeNet()) {
  const received: Msg[] = [];
  const phases: SocketPhase[] = [];
  const socket = new ReconnectingSocket<Msg, Msg>({
    url: TEST_URL,
    env: net.env,
    hello: () => ({ t: 'hello', v: 1 }),
    onMessage: (message) => received.push(message),
    onPhase: (phase) => phases.push(phase),
  });
  /** Opens the newest connection and has the owner accept it. */
  const establish = () => {
    net.last.open();
    socket.ready();
  };
  return { net, socket, received, phases, establish };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('connecting', () => {
  it('sends the hello first, and nothing else until ready', () => {
    const { net, socket } = setup();
    socket.start();
    expect(socket.phase).toBe('connecting');
    expect(net.last.url).toBe(TEST_URL);
    net.last.open();
    expect(socket.phase).toBe('handshaking');
    expect(net.last.sent).toEqual([{ t: 'hello', v: 1 }]);
    expect(socket.send({ t: 'early' })).toBe(false);
    socket.ready();
    expect(socket.phase).toBe('ready');
    expect(socket.send({ t: 'now' })).toBe(true);
    expect(net.last.sent.map((frame) => frame.t)).toEqual(['hello', 'ping', 'now']);
  });

  it('passes server messages on, except pong and junk', () => {
    const { net, received, establish, socket } = setup();
    socket.start();
    establish();
    net.last.receive({ t: 'room', n: 1 });
    net.last.receive({ t: 'pong', c: Date.now(), s: Date.now() });
    net.last.receive('not an object');
    net.last.onmessage?.({ data: '{broken' });
    net.last.onmessage?.({ data: new ArrayBuffer(4) });
    expect(received).toEqual([{ t: 'room', n: 1 }]);
  });

  it('gives up on a connection that is never welcomed', () => {
    const { net, socket } = setup();
    socket.start();
    net.last.open();
    vi.advanceTimersByTime(HANDSHAKE_TIMEOUT_MS - 1);
    expect(socket.phase).toBe('handshaking');
    vi.advanceTimersByTime(1);
    expect(socket.phase).toBe('waiting');
    expect(net.sockets[0]!.closedByClient).toBe(true);
  });

  it('refuses a frame over the size cap', () => {
    const net = new FakeNet();
    const socket = new ReconnectingSocket<Msg, Msg>({ url: TEST_URL, env: net.env, maxBytes: 100, hello: () => ({ t: 'hello' }), onMessage: () => {} });
    socket.start();
    net.last.open();
    socket.ready();
    expect(socket.send({ t: 'big', text: 'é'.repeat(60) })).toBe(false);
    expect(socket.send({ t: 'ok', text: 'e'.repeat(60) })).toBe(true);
  });

  it('stops for good on stop()', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    socket.stop();
    expect(socket.phase).toBe('stopped');
    expect(net.last.closedByClient).toBe(true);
    vi.advanceTimersByTime(60_000);
    net.wake();
    expect(net.sockets).toHaveLength(1);
  });
});

describe('backoff', () => {
  it('waits longer after each failure, up to the cap', () => {
    const { net, socket } = setup();
    socket.start();
    const delays = [...RECONNECT_BACKOFF_MS, RECONNECT_BACKOFF_MS.at(-1)!, RECONNECT_BACKOFF_MS.at(-1)!];
    for (const [index, delay] of delays.entries()) {
      net.last.drop();
      expect(socket.phase).toBe('waiting');
      expect(socket.attempt).toBe(index + 1);
      vi.advanceTimersByTime(delay - 1);
      expect(net.sockets).toHaveLength(index + 1);
      vi.advanceTimersByTime(1);
      expect(net.sockets).toHaveLength(index + 2);
      expect(socket.phase).toBe('connecting');
    }
  });

  it('starts from the shortest delay again once established', () => {
    const { net, socket, establish } = setup();
    socket.start();
    net.last.drop();
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    net.last.drop();
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[1]);
    establish();
    expect(socket.attempt).toBe(0);
    net.last.drop();
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    expect(net.sockets).toHaveLength(4);
  });

  it('an open socket that is not welcomed does not reset the backoff', () => {
    const { net, socket } = setup();
    socket.start();
    net.last.open();
    net.last.drop();
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[0]);
    net.last.open();
    socket.retry();
    expect(socket.attempt).toBe(2);
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[1] - 1);
    expect(net.sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(net.sockets).toHaveLength(3);
  });
});

describe('waking', () => {
  it('retries at once when the page wakes during a wait', () => {
    const { net, socket } = setup();
    socket.start();
    for (let i = 0; i < 5; i++) {
      net.last.drop();
      if (i < 4) vi.advanceTimersByTime(RECONNECT_BACKOFF_MS[i]!);
    }
    expect(socket.phase).toBe('waiting');
    const before = net.sockets.length;
    net.wake();
    expect(net.sockets).toHaveLength(before + 1);
    expect(socket.phase).toBe('connecting');
    // Several wake events arrive together; only one connection is made.
    net.wake();
    net.wake();
    expect(net.sockets).toHaveLength(before + 1);
    // The cancelled wait does not fire later.
    vi.advanceTimersByTime(RECONNECT_BACKOFF_MS.at(-1)!);
    expect(net.sockets).toHaveLength(before + 1);
  });

  it('restarts an attempt that was stuck while the page slept', () => {
    const { net, socket } = setup();
    socket.start();
    vi.advanceTimersByTime(WAKE_STUCK_MS);
    net.wake();
    expect(net.sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    net.wake();
    expect(net.sockets).toHaveLength(2);
    expect(net.sockets[0]!.closedByClient).toBe(true);
    expect(socket.phase).toBe('connecting');
  });

  it('checks an established connection on wake and drops it if silent', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    const pingsBefore = net.last.of('ping').length;
    net.wake();
    expect(net.last.of('ping')).toHaveLength(pingsBefore + 1);
    vi.advanceTimersByTime(WAKE_VERIFY_MS - 1);
    expect(socket.phase).toBe('ready');
    vi.advanceTimersByTime(1);
    expect(socket.phase).toBe('connecting');
    expect(net.sockets).toHaveLength(2);
  });

  it('keeps an established connection that answers after wake', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    net.wake();
    vi.advanceTimersByTime(100);
    net.last.receive({ t: 'pong', c: Date.now() - 100, s: Date.now() });
    vi.advanceTimersByTime(WAKE_VERIFY_MS);
    expect(socket.phase).toBe('ready');
    expect(net.sockets).toHaveLength(1);
  });

  it('reconnects at once on wake when the connection went quiet long ago', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    // A sleeping page: the clock moves on but no timers run.
    vi.setSystemTime(Date.now() + PING_TIMEOUT_MS + 1);
    net.wake();
    expect(net.sockets).toHaveLength(2);
    expect(socket.phase).toBe('connecting');
  });

  it('listens for visibilitychange, pageshow and online in a browser', () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
    vi.stubGlobal('removeEventListener', win.removeEventListener.bind(win));
    const env = browserEnv();
    const wakes = vi.fn();
    const hides = vi.fn();
    const stopWake = env.onWake(wakes);
    const stopHide = env.onHide(hides);

    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(wakes).toHaveBeenCalledTimes(0);
    expect(hides).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pageshow'));
    win.dispatchEvent(new Event('online'));
    expect(wakes).toHaveBeenCalledTimes(3);
    win.dispatchEvent(new Event('pagehide'));
    expect(hides).toHaveBeenCalledTimes(2);

    stopWake();
    stopHide();
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pageshow'));
    win.dispatchEvent(new Event('pagehide'));
    expect(wakes).toHaveBeenCalledTimes(3);
    expect(hides).toHaveBeenCalledTimes(2);
  });

  it('browser wake events reach a waiting socket', () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
    vi.stubGlobal('removeEventListener', win.removeEventListener.bind(win));
    const net = new FakeNet();
    const socket = new ReconnectingSocket<Msg, Msg>({
      url: TEST_URL,
      env: { createSocket: net.env.createSocket },
      hello: () => ({ t: 'hello' }),
      onMessage: () => {},
    });
    socket.start();
    for (const type of ['visibilitychange', 'pageshow', 'online']) {
      net.last.drop();
      const before = net.sockets.length;
      (type === 'visibilitychange' ? doc : win).dispatchEvent(new Event(type));
      expect(net.sockets).toHaveLength(before + 1);
    }
    socket.stop();
  });
});

describe('heartbeat', () => {
  it('pings in a short burst, then at the regular interval', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    const answer = () => net.last.receive({ t: 'pong', c: Date.now(), s: Date.now() });
    expect(net.last.of('ping')).toHaveLength(1);
    for (let n = 2; n <= SYNC_BURST_PINGS; n++) {
      answer();
      vi.advanceTimersByTime(SYNC_BURST_GAP_MS);
      expect(net.last.of('ping')).toHaveLength(n);
    }
    answer();
    vi.advanceTimersByTime(PING_INTERVAL_MS - 1);
    expect(net.last.of('ping')).toHaveLength(SYNC_BURST_PINGS);
    vi.advanceTimersByTime(1);
    expect(net.last.of('ping')).toHaveLength(SYNC_BURST_PINGS + 1);
    expect(net.last.of('ping').at(-1)).toEqual({ t: 'ping', c: Date.now() });
  });

  it('drops a connection that has gone silent and reconnects', () => {
    const { net, socket, establish, phases } = setup();
    socket.start();
    establish();
    vi.advanceTimersByTime(PING_TIMEOUT_MS);
    expect(socket.phase).toBe('ready');
    expect(net.sockets).toHaveLength(1);
    vi.advanceTimersByTime(PING_INTERVAL_MS + RECONNECT_BACKOFF_MS[0]);
    expect(net.sockets[0]!.closedByClient).toBe(true);
    expect(phases.slice(-2)).toEqual(['waiting', 'connecting']);
    expect(net.sockets).toHaveLength(2);
  });

  it('does not mistake its own slowed timers for a dead link', () => {
    // A background tab: the browser runs the page's timers as rarely as once a
    // minute, while the server goes on answering every ping at once.
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    for (let minute = 0; minute < 5; minute++) {
      const ping = net.last.of('ping').at(-1)!.c as number;
      net.last.receive({ t: 'pong', c: ping, s: ping });
      vi.setSystemTime(Date.now() + 60_000); // time passes, no timer runs
      vi.advanceTimersByTime(PING_INTERVAL_MS); // then the late timer fires
      expect(socket.phase).toBe('ready');
    }
    expect(net.sockets).toHaveLength(1);
    // The same slowed page does notice when a ping really goes unanswered.
    vi.setSystemTime(Date.now() + 60_000);
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(net.sockets[0]!.closedByClient).toBe(true);
  });

  it('any message counts as a sign of life', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    for (let elapsed = 0; elapsed < PING_TIMEOUT_MS * 3; elapsed += 1_000) {
      vi.advanceTimersByTime(1_000);
      net.last.receive({ t: 'room' });
    }
    expect(socket.phase).toBe('ready');
    expect(net.sockets).toHaveLength(1);
  });
});

describe('clock', () => {
  it('uses the seed until a pong comes back', () => {
    const { socket } = setup();
    expect(socket.offset()).toBe(0);
    socket.seedClock(Date.now() + 5_000);
    expect(socket.serverNow()).toBe(Date.now() + 5_000);
  });

  it('measures the offset from a ping round trip', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    const sentAt = net.last.of('ping')[0]!.c as number;
    // 40 ms each way; the server clock is 7 s ahead.
    vi.advanceTimersByTime(80);
    net.last.receive({ t: 'pong', c: sentAt, s: sentAt + 40 + 7_000 });
    expect(socket.offset()).toBe(7_000);
    expect(socket.serverNow()).toBe(Date.now() + 7_000);
  });

  it('trusts the sample with the shortest round trip', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    const first = net.last.of('ping')[0]!.c as number;
    // A slow, lopsided trip: 300 ms out, 0 back. Looks like an offset of 1150.
    vi.advanceTimersByTime(SYNC_BURST_GAP_MS);
    net.last.receive({ t: 'pong', c: first, s: first + 300 + 1_000 });
    expect(socket.offset()).toBe(1_150);
    // A quick trip gives the true 1000.
    const second = net.last.of('ping')[1]!.c as number;
    vi.advanceTimersByTime(10);
    net.last.receive({ t: 'pong', c: second, s: second + 5 + 1_000 });
    expect(socket.offset()).toBe(1_000);
  });

  it('ignores a pong that makes no sense', () => {
    const { net, socket, establish } = setup();
    socket.start();
    establish();
    net.last.receive({ t: 'pong', c: Date.now() + 500, s: 5 });
    net.last.receive({ t: 'pong', c: 'x', s: 5 });
    expect(socket.offset()).toBe(0);
  });
});

describe('addresses', () => {
  it('defaults to the page origin', () => {
    expect(toWsUrl(undefined, { protocol: 'https:', host: 'play.example.com' })).toBe('wss://play.example.com/ws');
    expect(toWsUrl('', { protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/ws');
    expect(toHttpUrl(undefined)).toBe('/healthz');
  });

  it('uses a configured server on another host', () => {
    const page = { protocol: 'https:', host: 'pocketpad.pages.dev' };
    expect(toWsUrl('https://pocketpad.onrender.com', page)).toBe('wss://pocketpad.onrender.com/ws');
    expect(toWsUrl('https://pocketpad.onrender.com/', page)).toBe('wss://pocketpad.onrender.com/ws');
    expect(toWsUrl('http://localhost:3000', page)).toBe('ws://localhost:3000/ws');
    expect(toWsUrl('wss://example.com/base/', page)).toBe('wss://example.com/base/ws');
    expect(toHttpUrl('wss://example.com/base/')).toBe('https://example.com/base/healthz');
    expect(toHttpUrl('http://localhost:3000', '/x')).toBe('http://localhost:3000/x');
  });

  it('says so when there is nowhere to connect', () => {
    expect(() => toWsUrl(undefined, undefined)).toThrow();
  });
});

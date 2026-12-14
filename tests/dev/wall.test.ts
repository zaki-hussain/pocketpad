// The dev wall's logic: storage slots (one saved session per simulated phone),
// the keyboard mapping, and the scripted player.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ControllerScreen, PartEvent, PartId } from '../../shared/controller.ts';
import { MAX_DRAWING_POINTS, MAX_DRAWING_STROKES } from '../../shared/limits.ts';
import { STORAGE_KEYS } from '../../shared/protocol.ts';
import type { HostToPhone, PlayerPublic, RoomPhase, RoomSnapshot, SavedPlayerSession } from '../../shared/protocol.ts';
import { SLOT_NAME_PREFIX, SavedSession, isSavedPlayerSession, slotStorage, storageSlot } from '../../client/src/net/clients.ts';
import type { StorageLike } from '../../client/src/net/clients.ts';
import { Bot, bestGrid, botName, keyAction, phoneName, stickVector, throughTransform } from '../../client/src/dev/wall-bots.ts';
import type { BotClient, Direction } from '../../client/src/dev/wall-bots.ts';

class MemoryStorage implements StorageLike {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

const session = (playerId: string): SavedPlayerSession => ({ code: '482913', playerId, token: `token-${playerId}` });

describe('storage slots', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the slot from the address, then from the frame name', () => {
    expect(storageSlot({ location: { search: '?frame=phone&slot=p3' } })).toBe('p3');
    expect(storageSlot({ location: { search: '' }, name: `${SLOT_NAME_PREFIX}host` })).toBe('host');
    expect(storageSlot({ location: { search: '?slot=p1' }, name: `${SLOT_NAME_PREFIX}p2` })).toBe('p1');
  });

  it('has no slot on a normal page, and ignores a malformed one', () => {
    expect(storageSlot({ location: { search: '' }, name: '' })).toBeNull();
    expect(storageSlot({ location: { search: '?code=482913' } })).toBeNull();
    expect(storageSlot({})).toBeNull();
    expect(storageSlot({ location: { search: '?slot=' } })).toBeNull();
    expect(storageSlot({ location: { search: '?slot=a%20b' } })).toBeNull();
    expect(storageSlot({ location: { search: `?slot=${'x'.repeat(40)}` } })).toBeNull();
    expect(storageSlot({ name: 'some-other-frame' })).toBeNull();
  });

  it('keeps each slot’s saved session apart from the others and from the unslotted one', () => {
    const disk = new MemoryStorage();
    const plain = new SavedSession(STORAGE_KEYS.playerSession, isSavedPlayerSession, disk);
    const one = new SavedSession(STORAGE_KEYS.playerSession, isSavedPlayerSession, slotStorage(disk, 'p1'));
    const two = new SavedSession(STORAGE_KEYS.playerSession, isSavedPlayerSession, slotStorage(disk, 'p2'));

    one.set(session('p-one'));
    two.set(session('p-two'));
    expect(plain.get()).toBeNull();
    expect(one.get()?.playerId).toBe('p-one');
    expect(two.get()?.playerId).toBe('p-two');

    // A second page in the same slot (the frame after a reload) reads the same session.
    const oneAgain = new SavedSession(STORAGE_KEYS.playerSession, isSavedPlayerSession, slotStorage(disk, 'p1'));
    expect(oneAgain.get()?.playerId).toBe('p-one');

    one.clear();
    expect(one.get()).toBeNull();
    expect(two.get()?.playerId).toBe('p-two');
  });

  it('uses the page’s slot by default, and plain keys when there is none', () => {
    const disk = new MemoryStorage();
    vi.stubGlobal('localStorage', disk);

    vi.stubGlobal('location', { search: '' });
    new SavedSession(STORAGE_KEYS.playerSession, isSavedPlayerSession).set(session('plain'));
    expect([...disk.items.keys()]).toEqual([STORAGE_KEYS.playerSession]);

    vi.stubGlobal('location', { search: '?slot=p7' });
    const slotted = new SavedSession(STORAGE_KEYS.playerSession, isSavedPlayerSession);
    expect(slotted.get()).toBeNull();
    slotted.set(session('seven'));
    expect(disk.items.size).toBe(2);
    expect(JSON.parse(disk.getItem(STORAGE_KEYS.playerSession)!).playerId).toBe('plain');
    expect(slotStorage(disk, 'p7').getItem(STORAGE_KEYS.playerSession)).toContain('seven');
  });
});

describe('keyboard mapping', () => {
  it('maps arrows and WASD to directions and Space, J, K, L to buttons', () => {
    expect(keyAction('ArrowUp')).toEqual({ kind: 'dir', dir: 'up' });
    expect(keyAction('a')).toEqual({ kind: 'dir', dir: 'left' });
    expect(keyAction('D')).toEqual({ kind: 'dir', dir: 'right' });
    expect(keyAction(' ')).toEqual({ kind: 'button', index: 0 });
    expect(keyAction('j')).toEqual({ kind: 'button', index: 0 });
    expect(keyAction('k')).toEqual({ kind: 'button', index: 1 });
    expect(keyAction('L')).toEqual({ kind: 'button', index: 2 });
    expect(keyAction('Enter')).toBeNull();
  });

  it('turns held directions into a stick vector no longer than 1', () => {
    const held = (...dirs: Direction[]): Set<Direction> => new Set(dirs);
    expect(stickVector(held())).toEqual({ x: 0, y: 0 });
    expect(stickVector(held('right'))).toEqual({ x: 1, y: 0 });
    expect(stickVector(held('up'))).toEqual({ x: 0, y: -1 });
    expect(stickVector(held('left', 'right'))).toEqual({ x: 0, y: 0 });
    const diagonal = stickVector(held('down', 'right'));
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1);
    expect(diagonal.x).toBeCloseTo(diagonal.y);
  });

  it('sends the push through the transform the controller was drawn with', () => {
    const right = { x: 1, y: 0 };
    expect(throughTransform(right, 'none')).toEqual(right);
    expect(throughTransform(right, 'matrix(1, 0, 0, 1, 12, 30)')).toEqual(right);
    // A quarter turn clockwise: the controller's right is the screen's down.
    const turned = throughTransform(right, 'matrix(0, 1, -1, 0, 390, 0)');
    expect(turned.x).toBeCloseTo(0);
    expect(turned.y).toBeCloseTo(1);
    const up = throughTransform({ x: 0, y: -1 }, 'matrix(0, 1, -1, 0, 390, 0)');
    expect(up.x).toBeCloseTo(1);
    expect(up.y).toBeCloseTo(0);
    // Scale in the transform does not change how far the pointer is pushed.
    const scaled = throughTransform(right, 'matrix(0.5, 0, 0, 0.5, 0, 0)');
    expect(scaled.x).toBeCloseTo(1);
  });

  it('names phones and bots', () => {
    expect(phoneName(0)).toBe('Sam');
    expect(phoneName(12)).toBe('Sam2');
    expect(botName(0)).toBe('Bot 1');
    for (let i = 0; i < 30; i++) expect([...phoneName(i)].length).toBeLessThanOrEqual(12);
  });
});

describe('phone grid', () => {
  it('picks the column count that leaves the phones largest', () => {
    // A wide strip: twelve upright phones go in one row.
    const strip = bestGrid(12, 1400, 300, 390, 844, 20, 6);
    expect(strip.cols).toBe(12);
    expect(strip.scale).toBeCloseTo(Math.min((1400 - 66) / 12 / 390, 280 / 844));
    // A tall column: four sideways phones stack.
    expect(bestGrid(4, 400, 860, 844, 390, 20, 6).cols).toBe(1);
    // Everything it returns fits the area.
    for (const [count, w, h] of [[1, 300, 500], [5, 700, 500], [12, 500, 800], [7, 900, 260]] as const) {
      const { scale, cols } = bestGrid(count, w, h, 390, 844, 20, 6);
      const rows = Math.ceil(count / cols);
      expect(scale).toBeGreaterThan(0);
      expect(cols * 390 * scale + (cols - 1) * 6).toBeLessThanOrEqual(w + 0.001);
      expect(rows * (844 * scale + 20) + (rows - 1) * 6).toBeLessThanOrEqual(h + 0.001);
    }
  });

  it('reports no fit for an area with no room', () => {
    expect(bestGrid(3, 0, 0, 390, 844, 20, 6).scale).toBe(0);
  });
});

// ---------------------------------------------------------------------------

interface Sent {
  partId: PartId;
  event: PartEvent;
  rev: number;
}

class FakeClient implements BotClient {
  snapshot: RoomSnapshot | null = null;
  ready: boolean[] = [];
  events: Sent[] = [];
  axes: Array<[PartId, number, number]> = [];
  releases = 0;
  private listener: ((payload: HostToPhone) => void) | null = null;

  room = { get: (): RoomSnapshot | null => this.snapshot };
  inputs = {
    set: (partId: PartId, x: number, y: number): void => void this.axes.push([partId, x, y]),
    releaseAll: (): void => void this.releases++,
  };

  me(): PlayerPublic | null {
    return this.snapshot?.players[0] ?? null;
  }
  setReady(ready: boolean): void {
    this.ready.push(ready);
    if (this.snapshot) this.snapshot.players[0]!.ready = ready;
  }
  sendEvent(partId: PartId, event: PartEvent, rev: number): boolean {
    this.events.push({ partId, event, rev });
    return true;
  }
  onHostMessage(listener: (payload: HostToPhone) => void): () => void {
    this.listener = listener;
    return () => {
      this.listener = null;
    };
  }

  host(payload: HostToPhone): void {
    this.listener?.(payload);
  }
  enter(phase: RoomPhase, change: Partial<RoomSnapshot> = {}): void {
    const me: PlayerPublic = {
      id: 'p0',
      name: 'Bot 1',
      avatar: { color: 'cherry', body: 'round', face: 'dots', accessory: 'none' },
      connected: true,
      session: 1,
      score: 0,
      wins: 0,
      joinOrder: 0,
      ready: false,
      spectating: false,
    } as PlayerPublic;
    this.snapshot = {
      code: '482913',
      phase,
      game: null,
      goAt: null,
      paused: false,
      locked: false,
      theme: 'cute',
      hostConnected: true,
      players: [me],
      now: 0,
      ...change,
    } as RoomSnapshot;
  }
  named(n: PartEvent['n']): Sent[] {
    return this.events.filter((sent) => sent.event.n === n);
  }
}

/** A repeatable stand-in for Math.random. */
function seeded(seed = 7): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

function run(bot: Bot, from: number, to: number, step = 80): void {
  for (let now = from; now <= to; now += step) bot.tick(now);
}

const GAMEPAD: ControllerScreen = {
  template: 'gamepad',
  left: { type: 'joystick', id: 'move' },
  right: [{ type: 'button', id: 'fire', label: 'Fire' }],
};

describe('the scripted player', () => {
  it('readies up during the intro, once', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('lobby');
    run(bot, 0, 5000);
    expect(client.ready).toEqual([]);
    client.enter('intro');
    run(bot, 5000, 12000);
    expect(client.ready).toEqual([true]);
  });

  it('wanders the stick and presses the button, each down followed by its up', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    client.host(['s', GAMEPAD, 5]);
    run(bot, 0, 20000);

    expect(client.axes.length).toBeGreaterThan(100);
    expect(client.axes.every(([id, x, y]) => id === 'move' && Math.hypot(x, y) <= 1.0001)).toBe(true);
    expect(client.axes.some(([, x, y]) => Math.hypot(x, y) > 0.5)).toBe(true);

    const presses = client.events.filter((sent) => sent.partId === 'fire');
    expect(presses.length).toBeGreaterThan(4);
    expect(presses.every((sent) => sent.rev === 5)).toBe(true);
    presses.forEach((sent, i) => expect(sent.event.n).toBe(i % 2 === 0 ? 'down' : 'up'));
  });

  it('keeps a left-right stick flat', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    client.host(['s', { ...GAMEPAD, left: { type: 'joystick', id: 'steer', mode: 'horizontal' } } as ControllerScreen, 1]);
    run(bot, 0, 10000);
    expect(client.axes.length).toBeGreaterThan(0);
    expect(client.axes.every(([, , y]) => y === 0)).toBe(true);
  });

  it('taps a tap screen over and over', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    client.host(['s', { template: 'tap', zone: { type: 'tap', id: 'flap' } }, 2]);
    run(bot, 0, 6000, 40);
    expect(client.named('down').length).toBeGreaterThan(5);
    expect(Math.abs(client.named('down').length - client.named('up').length)).toBeLessThanOrEqual(1);
  });

  it('lets go of everything when the game pauses or the host goes away', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    client.host(['s', GAMEPAD, 1]);
    run(bot, 0, 3000);
    const before = client.axes.length;
    client.snapshot!.paused = true;
    run(bot, 3000, 6000);
    expect(client.releases).toBe(1);
    expect(client.axes.length).toBe(before);
    const downs = client.named('down').length;
    const ups = client.named('up').length;
    expect(ups).toBe(downs);
  });

  it('picks from the open options within the limits, and only once', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded(3) });
    client.enter('playing');
    const vote: ControllerScreen = {
      template: 'form',
      content: {
        type: 'choice',
        id: 'vote',
        live: true,
        min: 2,
        max: 3,
        options: [{ id: 'a' }, { id: 'b', disabled: true }, { id: 'c' }, { id: 'd' }, { id: 'e' }],
      },
    };
    client.host(['s', vote, 9]);
    run(bot, 0, 20000);
    const chosen = client.named('choose');
    expect(chosen).toHaveLength(1);
    const ids = (chosen[0]!.event as { ids: string[] }).ids;
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(ids.length).toBeLessThanOrEqual(3);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('b');
    expect(client.named('pick')).toHaveLength(1);
    expect(chosen[0]!.rev).toBe(9);
  });

  it('does not answer a locked form, a patched-locked form, or during the intro', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    const ask: ControllerScreen = { template: 'form', content: { type: 'choice', id: 'q', options: [{ id: 'a' }, { id: 'b' }] } };

    client.enter('intro');
    client.host(['s', ask, 1]);
    run(bot, 0, 8000);
    expect(client.named('choose')).toHaveLength(0);

    client.enter('playing');
    client.host(['p', 'q', { locked: true }, 1]);
    run(bot, 8000, 16000);
    expect(client.named('choose')).toHaveLength(0);

    // A patch for another revision is not this screen's.
    client.host(['s', ask, 2]);
    client.host(['p', 'q', { locked: true }, 1]);
    run(bot, 16000, 24000);
    expect(client.named('choose')).toHaveLength(1);
  });

  it('answers again when the question changes, but not when the same screen is re-sent', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    const ask = (text: string): ControllerScreen => ({
      template: 'form',
      prompt: { text },
      content: { type: 'choice', id: 'q', options: [{ id: 'a' }, { id: 'b' }] },
    });
    client.host(['s', ask('Who?'), 1]);
    run(bot, 0, 8000);
    client.host(['s', ask('Who?'), 2]); // after a reconnect
    run(bot, 8000, 16000);
    expect(client.named('choose')).toHaveLength(1);
    client.host(['s', ask('And now?'), 3]);
    run(bot, 16000, 24000);
    expect(client.named('choose')).toHaveLength(2);
    expect(client.named('choose')[1]!.rev).toBe(3);
  });

  it('sends a word that fits, and keeps guessing in a box that stays open', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    client.host(['s', { template: 'form', content: { type: 'text', id: 'say', maxLength: 4 } }, 1]);
    run(bot, 0, 20000);
    const once = client.named('text');
    expect(once).toHaveLength(1);
    expect((once[0]!.event as { text: string }).text.length).toBeLessThanOrEqual(4);

    client.host(['s', { template: 'form', content: { type: 'text', id: 'guess', maxLength: 20, repeat: true } }, 2]);
    run(bot, 20000, 50000);
    expect(client.named('text').length).toBeGreaterThan(3);
  });

  it('hands in a drawing the host will accept', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    client.host(['s', { template: 'form', content: { type: 'draw', id: 'pad', aspect: 2, colors: ['#112233'], sizes: [6] } }, 1]);
    run(bot, 0, 10000);
    const sent = client.named('drawing');
    expect(sent).toHaveLength(1);
    const drawing = (sent[0]!.event as Extract<PartEvent, { n: 'drawing' }>).drawing;
    expect(drawing.v).toBe(1);
    expect(drawing.aspect).toBe(2);
    expect(drawing.strokes.length).toBeGreaterThan(0);
    expect(drawing.strokes.length).toBeLessThanOrEqual(MAX_DRAWING_STROKES);
    let points = 0;
    for (const stroke of drawing.strokes) {
      expect(stroke.c).toBe('#112233');
      expect(stroke.w).toBe(6);
      expect(stroke.p.length % 2).toBe(0);
      points += stroke.p.length / 2;
      stroke.p.forEach((value, i) => {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(i % 2 === 0 ? 1000 : 500);
      });
    }
    expect(points).toBeLessThanOrEqual(MAX_DRAWING_POINTS);
  });

  it('presses a message screen’s button, and stops when the screen is taken away', () => {
    const client = new FakeClient();
    const bot = new Bot(client, { random: seeded() });
    client.enter('playing');
    client.host(['s', { template: 'message', status: { type: 'status', id: 'st', title: 'Next?' }, action: { type: 'button', id: 'go', label: 'Go' } }, 1]);
    run(bot, 0, 10000);
    const presses = client.named('down').length;
    expect(presses).toBeGreaterThan(0);
    client.host(['s', null, 2]);
    expect(bot.current).toBeNull();
    run(bot, 10000, 20000);
    expect(client.named('down').length).toBe(presses);
  });
});

// Headless stand-ins for the two kinds of device, speaking the real protocol
// over a real WebSocket. Used by the server tests, and meant for later stages to
// fill a room and drive whole games without a browser.
//
//   const { host, phones } = await party(url, ['Ada', 'Bo']);
//   host.show(phones[0].playerId, { template: 'tap', zone: { type: 'tap', id: 'flap' } });
//   await phones[0].waitForScreen();
//   phones[0].press('flap');
//   await host.waitForEvent(phones[0].playerId, 'flap');
//
// Every wait takes a timeout and rejects with a clear message, so a test that
// expects something that never comes fails fast instead of hanging.

import WebSocket from 'ws';
import type { AvatarSpec } from '../../shared/avatar.ts';
import type { Axis, BuzzPattern, ControllerScreen, PartEvent, PartId, PartPatch } from '../../shared/controller.ts';
import { WS_PATH } from '../../shared/limits.ts';
import { PROTOCOL_VERSION, decodeAxis, encodeAxis } from '../../shared/protocol.ts';
import type {
  ErrorCode,
  GameRef,
  HostToPhone,
  HostToServer,
  MessageOf,
  PhoneToHost,
  PhoneToServer,
  PlayerId,
  PlayerPublic,
  PongMessage,
  RelayTarget,
  RoomCode,
  RoomPhase,
  RoomSnapshot,
  SavedHostSession,
  SavedPlayerSession,
  ServerToHost,
  ServerToPhone,
} from '../../shared/protocol.ts';
import type { ScoreDelta } from '../../shared/scoring.ts';
import type { ThemeId } from '../../shared/theme.ts';

export const DEFAULT_WAIT_MS = 2_000;

/** The WebSocket address of a server on this machine. */
export function wsUrl(port: number, host = '127.0.0.1'): string {
  return `ws://${host}:${port}${WS_PATH}`;
}

/** The server answered a hello with an error instead of a welcome. */
export class BotError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'BotError';
    this.code = code;
  }
}

interface Waiter<In> {
  test: (message: In) => boolean;
  resolve: (message: In) => void;
}

/** What both kinds of bot share: a socket, an inbox, and ways to wait on it. */
class Bot<Out extends { t: string }, In extends { t: string }> {
  readonly socket: WebSocket;
  /** The latest room snapshot seen, from a welcome or a `room` message. */
  room: RoomSnapshot | null = null;
  /** Every message received, oldest first. */
  readonly log: In[] = [];
  /** Estimated `serverTime - localTime`, set by `ping()`. */
  clockOffset = 0;
  /** Set once the socket has closed. */
  closeCode: number | null = null;
  /** Resolves with the close code when the socket closes. */
  readonly closed: Promise<number>;

  private unread: In[] = [];
  private waiters: Waiter<In>[] = [];
  private roomWatchers: (() => void)[] = [];

  protected constructor(socket: WebSocket) {
    this.socket = socket;
    this.closed = new Promise((resolve) => {
      socket.on('close', (code) => {
        this.closeCode = code;
        resolve(code);
      });
    });
    socket.on('error', () => {
      // A refused or reset connection shows up as `close`; nothing more to do.
    });
    socket.on('message', (data) => this.receive(JSON.parse(String(data)) as In));
  }

  protected static open(url: string, headers?: Record<string, string>): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, { headers });
      socket.once('open', () => resolve(socket));
      socket.once('error', reject);
    });
  }

  private receive(message: In): void {
    this.log.push(message);
    const snapshot = (message as { room?: RoomSnapshot }).room;
    if (snapshot) {
      this.room = snapshot;
      for (const check of [...this.roomWatchers]) check();
    }
    this.onMessage(message);
    const index = this.waiters.findIndex((w) => w.test(message));
    if (index === -1) this.unread.push(message);
    else this.waiters.splice(index, 1)[0]!.resolve(message);
  }

  /** Hook for subclasses to track relayed traffic. */
  protected onMessage(_message: In): void {}

  get open(): boolean {
    return this.socket.readyState === WebSocket.OPEN;
  }

  send(message: Out): void {
    this.socket.send(JSON.stringify(message));
  }

  /** Sends text as is, for testing how the server takes nonsense. */
  sendRaw(text: string): void {
    this.socket.send(text);
  }

  /** The next unread message passing `test`, waiting for it if need be. A message is handed out once. */
  private waitWhere(test: (message: In) => boolean, what: string, timeoutMs: number): Promise<In> {
    const index = this.unread.findIndex(test);
    if (index !== -1) return Promise.resolve(this.unread.splice(index, 1)[0]!);
    return new Promise((resolve, reject) => {
      const waiter: Waiter<In> = {
        test,
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error(`timed out after ${timeoutMs} ms waiting for ${what}`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  /** The next unread message of type `t` (that also passes `match`). */
  waitFor<T extends In['t']>(
    t: T,
    match: (message: MessageOf<In, T>) => boolean = () => true,
    timeoutMs = DEFAULT_WAIT_MS,
  ): Promise<MessageOf<In, T>> {
    return this.waitWhere(
      (message) => message.t === t && match(message as MessageOf<In, T>),
      `"${t}"`,
      timeoutMs,
    ) as Promise<MessageOf<In, T>>;
  }

  /**
   * The next unread message whose type is one of `types`. An `error` among the
   * types wanted is not returned but thrown, as a BotError.
   */
  protected async waitForOneOf<T extends In['t']>(types: readonly T[], timeoutMs = DEFAULT_WAIT_MS): Promise<MessageOf<In, T>> {
    const wanted: readonly string[] = [...types, 'error'];
    const message = await this.waitWhere((m) => wanted.includes(m.t), types.map((t) => `"${t}"`).join(' or '), timeoutMs);
    if (message.t === 'error') {
      const { code, detail } = message as unknown as { code: ErrorCode; detail?: string };
      throw new BotError(code, detail);
    }
    return message as MessageOf<In, T>;
  }

  /** Resolves as soon as the room looks the way `match` wants (maybe already). */
  waitForRoom(match: (room: RoomSnapshot) => boolean, timeoutMs = DEFAULT_WAIT_MS): Promise<RoomSnapshot> {
    if (this.room && match(this.room)) return Promise.resolve(this.room);
    return new Promise((resolve, reject) => {
      const check = (): void => {
        if (!this.room || !match(this.room)) return;
        clearTimeout(timer);
        this.roomWatchers = this.roomWatchers.filter((w) => w !== check);
        resolve(this.room);
      };
      const timer = setTimeout(() => {
        this.roomWatchers = this.roomWatchers.filter((w) => w !== check);
        reject(new Error(`timed out after ${timeoutMs} ms waiting for the room to change`));
      }, timeoutMs);
      this.roomWatchers.push(check);
    });
  }

  /** The next error from the server, as its code. */
  async waitForError(timeoutMs = DEFAULT_WAIT_MS): Promise<ErrorCode> {
    const message = (await this.waitFor('error' as In['t'], undefined, timeoutMs)) as unknown as { code: ErrorCode };
    return message.code;
  }

  /** A player in the latest snapshot, by id or by name. */
  player(idOrName: string): PlayerPublic | undefined {
    return this.room?.players.find((p) => p.id === idOrName || p.name === idOrName);
  }

  /** One clock-sync round trip. Updates `clockOffset` and returns the reply. */
  async ping(): Promise<PongMessage> {
    const sentAt = Date.now();
    this.send({ t: 'ping', c: sentAt } as unknown as Out);
    const pong = (await this.waitFor('pong' as In['t'])) as unknown as PongMessage;
    const receivedAt = Date.now();
    this.clockOffset = pong.s + (receivedAt - pong.c) / 2 - receivedAt;
    return pong;
  }

  /** Sends a hello and resolves with its welcome, or rejects with the server's error. */
  protected hello<T extends In['t']>(message: Out, welcome: T): Promise<MessageOf<In, T>> {
    this.send(message);
    return this.waitForOneOf([welcome]);
  }

  /** Closes politely and waits for it. */
  async close(): Promise<void> {
    if (this.closeCode !== null) return;
    this.socket.close();
    await this.closed;
  }

  /** Cuts the connection with no goodbye, like a phone losing signal. */
  async drop(): Promise<void> {
    if (this.closeCode !== null) return;
    this.socket.terminate();
    await this.closed;
  }
}

/** A discrete input as the host receives it. */
export interface ReceivedEvent {
  from: PlayerId;
  partId: PartId;
  event: PartEvent;
  rev: number;
}

/** The big screen. */
export class HostBot extends Bot<HostToServer, ServerToHost> {
  code: RoomCode = '';
  hostToken = '';
  /** Latest value of every continuous input, by player then part. */
  readonly axes = new Map<PlayerId, Map<PartId, Axis>>();
  /** Every discrete input received, oldest first. */
  readonly events: ReceivedEvent[] = [];
  /** The revision last sent to each player by `show`. */
  private readonly revs = new Map<PlayerId, number>();
  private eventWatchers: (() => void)[] = [];
  private eventsRead = 0;

  /** An unidentified connection, for tests that need to send the hello themselves. */
  static async connect(url: string, headers?: Record<string, string>): Promise<HostBot> {
    return new HostBot(await Bot.open(url, headers));
  }

  /** Connects and creates a room. */
  static async create(url: string, theme?: ThemeId): Promise<HostBot> {
    const bot = await HostBot.connect(url);
    const welcome = await bot.hello(
      theme ? { t: 'host:create', v: PROTOCOL_VERSION, theme } : { t: 'host:create', v: PROTOCOL_VERSION },
      'host:welcome',
    );
    bot.code = welcome.code;
    bot.hostToken = welcome.hostToken;
    return bot;
  }

  /** Connects and takes a room back, as a refreshed host page does. */
  static async resume(url: string, saved: SavedHostSession): Promise<HostBot> {
    const bot = await HostBot.connect(url);
    try {
      const welcome = await bot.hello({ t: 'host:resume', v: PROTOCOL_VERSION, ...saved }, 'host:welcome');
      bot.code = welcome.code;
      bot.hostToken = welcome.hostToken;
      return bot;
    } catch (error) {
      await bot.close();
      throw error;
    }
  }

  /** What a host page keeps in local storage. */
  get saved(): SavedHostSession {
    return { code: this.code, hostToken: this.hostToken };
  }

  protected override onMessage(message: ServerToHost): void {
    if (message.t !== 'relay') return;
    const d = message.d;
    if (d[0] === 'a') {
      let parts = this.axes.get(message.from);
      if (!parts) this.axes.set(message.from, (parts = new Map()));
      parts.set(d[1], { x: decodeAxis(d[2]), y: decodeAxis(d[3]) });
    } else {
      this.events.push({ from: message.from, partId: d[1], event: d[2], rev: d[3] });
    }
    for (const check of [...this.eventWatchers]) check();
  }

  kick(playerId: PlayerId): void {
    this.send({ t: 'host:kick', playerId });
  }

  lock(locked: boolean): void {
    this.send({ t: 'host:lock', locked });
  }

  phase(phase: RoomPhase, game: GameRef | null = null, goAt: number | null = null): void {
    this.send({ t: 'host:phase', phase, game, goAt });
  }

  pause(paused: boolean): void {
    this.send({ t: 'host:pause', paused });
  }

  theme(theme: ThemeId): void {
    this.send({ t: 'host:theme', theme });
  }

  scores(deltas: ScoreDelta[]): void {
    this.send({ t: 'host:scores', deltas });
  }

  end(): void {
    this.send({ t: 'host:end' });
  }

  relay(to: RelayTarget, d: HostToPhone): void {
    this.send({ t: 'relay', to, d });
  }

  /** Shows a controller screen on one phone and returns the revision it was sent as. */
  show(playerId: PlayerId, screen: ControllerScreen | null): number {
    const rev = (this.revs.get(playerId) ?? 0) + 1;
    this.revs.set(playerId, rev);
    this.relay(playerId, ['s', screen, rev]);
    return rev;
  }

  /** Changes props of one part on the screen a phone is showing. */
  patch(playerId: PlayerId, partId: PartId, patch: PartPatch): void {
    this.relay(playerId, ['p', partId, patch, this.revs.get(playerId) ?? 0]);
  }

  buzz(to: RelayTarget, pattern: BuzzPattern): void {
    this.relay(to, ['b', pattern]);
  }

  /** Latest reading of a joystick or tilt; zero until one arrives. */
  axis(playerId: PlayerId, partId: PartId): Axis {
    return this.axes.get(playerId)?.get(partId) ?? { x: 0, y: 0 };
  }

  /** Resolves once the relayed input so far satisfies `done`. */
  private waitForInput(done: () => boolean, what: string, timeoutMs: number): Promise<void> {
    if (done()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const check = (): void => {
        if (!done()) return;
        clearTimeout(timer);
        this.eventWatchers = this.eventWatchers.filter((w) => w !== check);
        resolve();
      };
      const timer = setTimeout(() => {
        this.eventWatchers = this.eventWatchers.filter((w) => w !== check);
        reject(new Error(`timed out after ${timeoutMs} ms waiting for ${what}`));
      }, timeoutMs);
      this.eventWatchers.push(check);
    });
  }

  /** The first discrete input not yet handed out that matches. */
  async waitForEvent(from?: PlayerId, partId?: PartId, timeoutMs = DEFAULT_WAIT_MS): Promise<ReceivedEvent> {
    const find = (): number =>
      this.events.findIndex(
        (e, i) => i >= this.eventsRead && (from === undefined || e.from === from) && (partId === undefined || e.partId === partId),
      );
    await this.waitForInput(() => find() !== -1, 'an input event', timeoutMs);
    const index = find();
    this.eventsRead = index + 1;
    return this.events[index]!;
  }

  /** Resolves once a continuous input reads what `match` wants. */
  async waitForAxis(
    playerId: PlayerId,
    partId: PartId,
    match: (axis: Axis) => boolean,
    timeoutMs = DEFAULT_WAIT_MS,
  ): Promise<Axis> {
    await this.waitForInput(() => match(this.axis(playerId, partId)), 'an axis value', timeoutMs);
    return this.axis(playerId, partId);
  }
}

export type JoinOutcome = { kind: 'joined'; rejoined: boolean } | { kind: 'reclaim-offer'; name: string };

export interface JoinOptions {
  avatar?: Partial<AvatarSpec>;
  /** Take over the disconnected player with this name. */
  reclaim?: boolean;
  /** Extra HTTP headers on the connection, e.g. X-Forwarded-For. */
  headers?: Record<string, string>;
}

/** A player's phone. */
export class PhoneBot extends Bot<PhoneToServer, ServerToPhone> {
  code: RoomCode = '';
  playerId: PlayerId = '';
  token = '';
  /** The controller screen the host last sent, and its revision. */
  screen: ControllerScreen | null = null;
  rev = 0;
  /** Patches received for the current screen, oldest first. */
  readonly patches: { partId: PartId; patch: PartPatch }[] = [];
  readonly buzzes: BuzzPattern[] = [];
  private screensSeen = 0;
  private screensRead = 0;
  private screenWatchers: (() => void)[] = [];

  /** An unidentified connection, for tests that need to send the hello themselves. */
  static async connect(url: string, headers?: Record<string, string>): Promise<PhoneBot> {
    return new PhoneBot(await Bot.open(url, headers));
  }

  /**
   * Connects and joins by name. Rejects with a BotError if the server refuses.
   * If the name belongs to a disconnected player, the returned bot is not in the
   * room yet: check `bot.me` or use `tryJoin` to see the offer.
   */
  static async join(url: string, code: RoomCode, name: string, options: JoinOptions = {}): Promise<PhoneBot> {
    const bot = await PhoneBot.connect(url, options.headers);
    try {
      const outcome = await bot.tryJoin(code, name, options);
      if (outcome.kind === 'reclaim-offer') throw new Error(`"${name}" is a disconnected player; join with reclaim: true`);
      return bot;
    } catch (error) {
      await bot.close();
      throw error;
    }
  }

  /** Connects and comes back as a saved player, as a refreshed phone does. */
  static async rejoin(url: string, saved: SavedPlayerSession): Promise<PhoneBot> {
    const bot = await PhoneBot.connect(url);
    try {
      bot.accept(await bot.hello({ t: 'player:rejoin', v: PROTOCOL_VERSION, ...saved }, 'player:welcome'));
      return bot;
    } catch (error) {
      await bot.close();
      throw error;
    }
  }

  /** Sends a join on this connection and reports what the server offered. */
  async tryJoin(code: RoomCode, name: string, options: JoinOptions = {}): Promise<JoinOutcome> {
    this.send({
      t: 'player:join',
      v: PROTOCOL_VERSION,
      code,
      name,
      ...(options.avatar ? { avatar: options.avatar } : {}),
      ...(options.reclaim ? { reclaim: true } : {}),
    });
    const outcome = await this.waitForOneOf(['player:welcome', 'player:reclaim']);
    if (outcome.t === 'player:reclaim') return { kind: 'reclaim-offer', name: outcome.name };
    this.accept(outcome);
    return { kind: 'joined', rejoined: outcome.rejoined };
  }

  private accept(welcome: MessageOf<ServerToPhone, 'player:welcome'>): void {
    this.code = welcome.room.code;
    this.playerId = welcome.playerId;
    this.token = welcome.token;
  }

  /** What a phone keeps in local storage. */
  get saved(): SavedPlayerSession {
    return { code: this.code, playerId: this.playerId, token: this.token };
  }

  /** This player in the latest snapshot. */
  get me(): PlayerPublic | undefined {
    return this.playerId ? this.player(this.playerId) : undefined;
  }

  protected override onMessage(message: ServerToPhone): void {
    if (message.t !== 'relay') return;
    const d = message.d;
    if (d[0] === 's') {
      this.screen = d[1];
      this.rev = d[2];
      this.patches.length = 0;
      this.screensSeen += 1;
      for (const check of [...this.screenWatchers]) check();
    } else if (d[0] === 'p') {
      if (d[3] === this.rev) this.patches.push({ partId: d[1], patch: d[2] });
    } else {
      this.buzzes.push(d[1]);
    }
  }

  update(change: { name?: string; avatar?: Partial<AvatarSpec> }): void {
    this.send({ t: 'player:update', ...change });
  }

  ready(ready = true): void {
    this.send({ t: 'player:ready', ready });
  }

  leave(): void {
    this.send({ t: 'player:leave' });
  }

  relay(d: PhoneToHost): void {
    this.send({ t: 'relay', d });
  }

  /** Moves a joystick or tilt. Values run from -1 to 1. */
  axis(partId: PartId, x: number, y: number): void {
    this.relay(['a', partId, encodeAxis(x), encodeAxis(y)]);
  }

  /** A discrete input on the screen currently showing. */
  event(partId: PartId, event: PartEvent): void {
    this.relay(['e', partId, event, this.rev]);
  }

  /** Taps a button or tap zone: down, then up. */
  press(partId: PartId, heldMs = 60): void {
    this.event(partId, { n: 'down' });
    this.event(partId, { n: 'up', ms: heldMs });
  }

  /** Resolves with the next controller screen that arrives after this call (or the unseen latest). */
  waitForScreen(timeoutMs = DEFAULT_WAIT_MS): Promise<ControllerScreen | null> {
    if (this.screensSeen > this.screensRead) {
      this.screensRead = this.screensSeen;
      return Promise.resolve(this.screen);
    }
    return new Promise((resolve, reject) => {
      const check = (): void => {
        clearTimeout(timer);
        this.screenWatchers = this.screenWatchers.filter((w) => w !== check);
        this.screensRead = this.screensSeen;
        resolve(this.screen);
      };
      const timer = setTimeout(() => {
        this.screenWatchers = this.screenWatchers.filter((w) => w !== check);
        reject(new Error(`timed out after ${timeoutMs} ms waiting for a controller screen`));
      }, timeoutMs);
      this.screenWatchers.push(check);
    });
  }
}

export interface Party {
  host: HostBot;
  phones: PhoneBot[];
  /** Closes every connection. */
  close(): Promise<void>;
}

/** A host with a room and one phone per name, all joined and visible to the host. */
export async function party(url: string, names: string[], theme?: ThemeId): Promise<Party> {
  const host = await HostBot.create(url, theme);
  const phones: PhoneBot[] = [];
  for (const name of names) phones.push(await PhoneBot.join(url, host.code, name));
  await host.waitForRoom((room) => room.players.length === names.length);
  return {
    host,
    phones,
    async close() {
      await Promise.all([...phones.map((p) => p.close()), host.close()]);
    },
  };
}

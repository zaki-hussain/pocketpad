// Stand-ins for the host client, the browser's frames, the stage and the host
// app's services, so a whole game session can be driven from a test.

import type { ConnectionState, RosterChange } from '../../client/src/net/clients.ts';
import type { CheckpointStorage } from '../../client/src/sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, safeArea } from '../../client/src/sdk/helpers.ts';
import type {
  FrameSource,
  GameContext,
  GameDefinition,
  GameInstance,
  GameManifest,
  GameServices,
  HostLink,
  HudKit,
  SessionOutcome,
  Stage,
} from '../../client/src/sdk/types.ts';
import type { ControllerScreen, GamepadScreen, PartEvent, PartId, PartPatch } from '../../shared/controller.ts';
import { COLOR_IDS } from '../../shared/palette.ts';
import { encodeAxis } from '../../shared/protocol.ts';
import type { HostToPhone, PhoneToHost, PlayerId, PlayerPublic, RelayTarget, RoomSnapshot } from '../../shared/protocol.ts';
import type { ThemeTokens } from '../../shared/theme.ts';

export const CODE = '482913';

class FakeStore<T> {
  private value: T;
  private readonly listeners = new Set<(value: T) => void>();

  constructor(initial: T) {
    this.value = initial;
  }

  get(): T {
    return this.value;
  }

  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  set(value: T): void {
    this.value = value;
    for (const listener of [...this.listeners]) listener(value);
  }
}

export function player(id: PlayerId, changes: Partial<PlayerPublic> = {}): PlayerPublic {
  const n = Number.parseInt(id.replace(/\D/g, ''), 10) || 0;
  return {
    id,
    name: `P${n}`,
    avatar: { color: COLOR_IDS[n % COLOR_IDS.length]!, body: 'round', face: 'dots', extra: 'none' },
    connected: true,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: n,
    ready: false,
    spectating: false,
    ...changes,
  };
}

/** The host client as a session sees it. The test plays the server and the phones. */
export class FakeLink implements HostLink {
  readonly room = new FakeStore<RoomSnapshot | null>(null);
  readonly connection = new FakeStore<ConnectionState>({ status: 'open' });
  /** Every relay the session sent while the link was up. */
  readonly sent: { to: RelayTarget; d: HostToPhone }[] = [];
  /** The server clock. Tests move it by hand. */
  now = 1_700_000_000_000;

  private readonly rosterListeners = new Set<(change: RosterChange) => void>();
  private readonly messageListeners = new Set<(from: PlayerId, payload: PhoneToHost) => void>();
  private readonly reconnectListeners = new Set<() => void>();

  constructor(players: PlayerPublic[]) {
    this.room.set(this.snapshot(players));
  }

  serverNow(): number {
    return this.now;
  }

  send(to: RelayTarget, payload: HostToPhone): boolean {
    if (this.connection.get().status !== 'open') return false;
    this.sent.push({ to, d: JSON.parse(JSON.stringify(payload)) as HostToPhone });
    return true;
  }

  onPlayerMessage(listener: (from: PlayerId, payload: PhoneToHost) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onRoster(listener: (change: RosterChange) => void): () => void {
    this.rosterListeners.add(listener);
    return () => this.rosterListeners.delete(listener);
  }

  onReconnected(listener: () => void): () => void {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  }

  // --- what the test does to the room -------------------------------------

  get players(): PlayerPublic[] {
    return this.room.get()!.players;
  }

  /** Changes one player and reports it the way HostClient does. */
  change(id: PlayerId, changes: Partial<PlayerPublic>): void {
    const before = this.players.find((p) => p.id === id)!;
    const after = { ...before, ...changes };
    this.room.set(this.snapshot(this.players.map((p) => (p.id === id ? after : p))));
    if (before.connected !== after.connected) this.roster({ type: 'connection', player: after });
    if (before.session !== after.session) this.roster({ type: 'attached', player: after });
  }

  /** The phone drops. */
  disconnect(id: PlayerId): void {
    this.change(id, { connected: false });
  }

  /** The phone is back on a new session. */
  reconnect(id: PlayerId): void {
    const p = this.players.find((q) => q.id === id)!;
    this.change(id, { connected: true, session: p.session + 1 });
  }

  /** A refresh so quick the server never saw the phone leave. */
  refresh(id: PlayerId): void {
    const p = this.players.find((q) => q.id === id)!;
    this.change(id, { session: p.session + 1 });
  }

  /** Kicked, or left for good. */
  remove(id: PlayerId): void {
    this.room.set(this.snapshot(this.players.filter((p) => p.id !== id)));
    this.roster({ type: 'left', playerId: id });
  }

  join(p: PlayerPublic): void {
    this.room.set(this.snapshot([...this.players, p]));
    this.roster({ type: 'joined', player: p });
    this.roster({ type: 'attached', player: p });
  }

  /** The host's own connection drops. */
  hostDown(): void {
    this.connection.set({ status: 'reconnecting', attempt: 0 });
  }

  hostUp(): void {
    this.connection.set({ status: 'open' });
    for (const listener of [...this.reconnectListeners]) listener();
  }

  // --- what the test does as a phone --------------------------------------

  axis(from: PlayerId, partId: PartId, x: number, y: number): void {
    this.message(from, ['a', partId, encodeAxis(x), encodeAxis(y)]);
  }

  /** An event from the screen the phone is showing (or from `rev`). */
  event(from: PlayerId, partId: PartId, event: PartEvent, rev: number | undefined = this.revOf(from)): void {
    this.message(from, ['e', partId, event, rev ?? -1]);
  }

  message(from: PlayerId, payload: unknown): void {
    for (const listener of [...this.messageListeners]) listener(from, payload as PhoneToHost);
  }

  // --- what the test reads --------------------------------------------------

  /** Relays addressed to this player, oldest first. */
  to(id: PlayerId): HostToPhone[] {
    return this.sent.filter(({ to }) => to === '*' || to === id || (Array.isArray(to) && to.includes(id))).map(({ d }) => d);
  }

  screensTo(id: PlayerId): { screen: ControllerScreen | null; rev: number }[] {
    return this.to(id)
      .filter((d): d is ['s', ControllerScreen | null, number] => d[0] === 's')
      .map((d) => ({ screen: d[1], rev: d[2] }));
  }

  patchesTo(id: PlayerId): { partId: PartId; patch: PartPatch; rev: number }[] {
    return this.to(id)
      .filter((d): d is ['p', PartId, PartPatch, number] => d[0] === 'p')
      .map((d) => ({ partId: d[1], patch: d[2], rev: d[3] }));
  }

  /** The revision of the last screen sent to this player. */
  revOf(id: PlayerId): number | undefined {
    return this.screensTo(id).at(-1)?.rev;
  }

  private roster(change: RosterChange): void {
    for (const listener of [...this.rosterListeners]) listener(change);
  }

  private snapshot(players: PlayerPublic[]): RoomSnapshot {
    return {
      code: CODE,
      phase: 'playing',
      game: null,
      goAt: null,
      paused: false,
      locked: false,
      theme: 'cute',
      hostConnected: true,
      players,
      now: this.now,
    };
  }
}

/** Frames on demand. */
export class FakeFrames implements FrameSource {
  time = 0;
  private callback: ((timeMs: number) => void) | null = null;

  request(callback: (timeMs: number) => void): () => void {
    this.callback = callback;
    return () => {
      if (this.callback === callback) this.callback = null;
    };
  }

  /** Whether a frame has been asked for: the loop is running. */
  get waiting(): boolean {
    return this.callback !== null;
  }

  /** `ms` of real time pass, then one frame is delivered. */
  frame(ms: number): void {
    this.time += ms;
    const callback = this.callback;
    this.callback = null;
    callback?.(this.time);
  }

  /** Runs `steps` update steps' worth of frames, one step per frame. */
  steps(steps: number): void {
    // A hair over one step, so rounding in the sums can never lose a step.
    for (let i = 0; i < steps; i += 1) this.frame(STEP_MS + 1e-6);
  }
}

export class FakeStage implements Stage {
  readonly width = STAGE_WIDTH;
  readonly height = STAGE_HEIGHT;
  readonly safe = safeArea();
  readonly canvas = {} as HTMLCanvasElement;
  readonly overlay = {} as HTMLElement;
  begins = 0;
  resets = 0;
  private readonly listeners = new Set<() => void>();

  begin(): CanvasRenderingContext2D {
    this.begins += 1;
    return {} as CanvasRenderingContext2D;
  }

  toStage(clientX: number, clientY: number): { x: number; y: number } {
    return { x: clientX, y: clientY };
  }

  onResize(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  reset(): void {
    this.resets += 1;
  }

  resize(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export function fakeServices(): GameServices & { music: (string | null)[] } {
  const music: (string | null)[] = [];
  const hud: HudKit = {
    scores() {},
    timer() {},
    banner() {},
    interstitial: () => Promise.resolve(),
    nameTag() {},
    top: () => 54,
  };
  return {
    music,
    theme: () => ({}) as ThemeTokens,
    drawAvatar() {},
    audio: { sfx() {}, music: (mood) => void music.push(mood), say: () => Promise.resolve() },
    hud: () => hud,
  };
}

export class MemoryStorage implements CheckpointStorage {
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

export const MANIFEST: GameManifest = {
  id: 'test-game',
  name: 'Test Game',
  pitch: 'For tests',
  category: 'arcade',
  minPlayers: 2,
  maxPlayers: 12,
  parts: ['joystick', 'button'],
  howTo: ['Move', 'Fire'],
};

export const GAMEPAD: GamepadScreen = {
  template: 'gamepad',
  left: { type: 'joystick', id: 'move' },
  right: [{ type: 'button', id: 'fire', label: 'Fire' }],
  status: { type: 'status', id: 'status', hearts: { filled: 3, total: 3 } },
};

/** What a test game recorded. */
export interface Probe<C> {
  ctx: GameContext<C>;
  resume: C | undefined;
  updates: number;
  renders: number;
  starts: number;
  destroys: number;
  pauses: boolean[];
}

/**
 * A game that gives everyone the gamepad and records what happens to it. The
 * probe is filled in when the session creates the game.
 */
export function probeGame<C = unknown>(
  manifest: Partial<GameManifest> = {},
  hooks: Partial<GameInstance> & { create?: (ctx: GameContext<C>, resume: C | undefined) => void } = {},
): { game: GameDefinition<C>; probe: Probe<C> } {
  const probe = { updates: 0, renders: 0, starts: 0, destroys: 0, pauses: [] } as unknown as Probe<C>;
  const game: GameDefinition<C> = {
    manifest: { ...MANIFEST, ...manifest },
    create(ctx, resume) {
      probe.ctx = ctx;
      probe.resume = resume;
      ctx.controller.set('all', GAMEPAD);
      hooks.create?.(ctx, resume);
      return {
        start() {
          probe.starts += 1;
          hooks.start?.();
        },
        update(dt) {
          probe.updates += 1;
          hooks.update?.(dt);
        },
        render(g, alpha) {
          probe.renders += 1;
          hooks.render?.(g, alpha);
        },
        paused(paused) {
          probe.pauses.push(paused);
          hooks.paused?.(paused);
        },
        destroy() {
          probe.destroys += 1;
          hooks.destroy?.();
        },
      };
    },
  };
  return { game, probe };
}

/** Collects what a session reports through onEnd. */
export function outcomes(): { list: SessionOutcome[]; onEnd: (outcome: SessionOutcome) => void } {
  const list: SessionOutcome[] = [];
  return { list, onEnd: (outcome) => void list.push(outcome) };
}

/** Lets promise callbacks run. */
export async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

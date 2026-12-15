// @vitest-environment happy-dom
//
// The game runner's state machine, driven with a fake room, fake frames and a
// fake stage: how-to-play and Ready, the countdown, pause, results and scores,
// play again, aborted games, utilities, and resuming after a host refresh.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameRef, HostToPhone, PlayerId, PlayerPublic, RelayTarget, RoomPhase, RoomSnapshot } from '../../shared/protocol.ts';
import type { ScoreDelta } from '../../shared/scoring.ts';
import { Store } from '../../client/src/net/clients.ts';
import type { ConnectionState, RosterChange } from '../../client/src/net/clients.ts';
import type { HostShell } from '../../client/src/host/index.ts';
import { ALL_READY_MS, COUNTDOWN_MS, COUNT_BEAT_MS, configureRunner, currentRunner, resumeGame, startGame, stopGame } from '../../client/src/host/runner.ts';
import { AWARDS_MAX, AWARD_FACES_MAX, BOARD_HOLD_MS, PODIUM_DONE_AT, awardPills, controllerDiagram, padShape, rankRows, ranksOf, resultsScreen } from '../../client/src/host/screens.ts';
import { createHostStage } from '../../client/src/host/stage.ts';
import { CheckpointStore, createRegistry } from '../../client/src/sdk/game.ts';
import type { AnyGameDefinition, GameManifest } from '../../client/src/sdk/types.ts';
import { CODE, FakeFrames, FakeStage, MemoryStorage, player, probeGame } from '../sdk/fakes.ts';
import type { Probe } from '../sdk/fakes.ts';

/** The host client: the test plays the server and the phones. */
class FakeHost {
  readonly room: Store<RoomSnapshot | null>;
  readonly connection = new Store<ConnectionState>({ status: 'open' });
  readonly sent: { to: RelayTarget; d: HostToPhone }[] = [];
  readonly phases: { phase: RoomPhase; game: GameRef | null; goAt: number | null }[] = [];
  readonly scores: ScoreDelta[][] = [];
  readonly kicked: PlayerId[] = [];
  readonly pauses: boolean[] = [];
  private readonly rosterListeners = new Set<(change: RosterChange) => void>();
  private readonly reconnectListeners = new Set<() => void>();

  constructor(players: PlayerPublic[], extra: Partial<RoomSnapshot> = {}) {
    this.room = new Store<RoomSnapshot | null>({
      code: CODE,
      phase: 'lobby',
      game: null,
      goAt: null,
      paused: false,
      locked: false,
      theme: 'cute',
      hostConnected: true,
      players,
      now: 0,
      ...extra,
    });
  }

  get snapshot(): RoomSnapshot {
    return this.room.get()!;
  }

  private patch(changes: Partial<RoomSnapshot>): void {
    this.room.set({ ...this.snapshot, ...changes });
  }

  serverNow = (): number => Date.now();
  send = (to: RelayTarget, d: HostToPhone): boolean => {
    this.sent.push({ to, d: JSON.parse(JSON.stringify(d)) as HostToPhone });
    return true;
  };
  onPlayerMessage = (): (() => void) => () => {};
  onRoster = (listener: (change: RosterChange) => void): (() => void) => {
    this.rosterListeners.add(listener);
    return () => this.rosterListeners.delete(listener);
  };
  onReconnected = (listener: () => void): (() => void) => {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  };
  onPlayerSession = (): (() => void) => () => {};
  onError = (): (() => void) => () => {};

  // What the server does with the host's requests.
  setPhase = (phase: RoomPhase, game: GameRef | null = null, goAt: number | null = null): void => {
    this.phases.push({ phase, game, goAt });
    this.patch({
      phase,
      game: phase === 'lobby' ? null : game,
      goAt,
      paused: false,
      players: this.snapshot.players.map((p) => ({ ...p, ready: false, spectating: phase === 'lobby' ? false : p.spectating })),
    });
  };
  setPaused = (paused: boolean): void => {
    this.pauses.push(paused);
    this.patch({ paused });
  };
  addScores = (deltas: ScoreDelta[]): void => {
    this.scores.push(deltas);
    this.patch({
      players: this.snapshot.players.map((p) => {
        const d = deltas.find((x) => x.playerId === p.id);
        return d ? { ...p, score: p.score + d.points, wins: p.wins + (d.win ? 1 : 0) } : p;
      }),
    });
  };
  kick = (id: PlayerId): void => {
    this.kicked.push(id);
    this.leave(id);
  };

  // What the test does as the room.
  change(id: PlayerId, changes: Partial<PlayerPublic>): void {
    const before = this.snapshot.players.find((p) => p.id === id)!;
    const after = { ...before, ...changes };
    this.patch({ players: this.snapshot.players.map((p) => (p.id === id ? after : p)) });
    if (before.connected !== after.connected) this.roster({ type: 'connection', player: after });
  }
  join(p: PlayerPublic): void {
    this.patch({ players: [...this.snapshot.players, p] });
    this.roster({ type: 'joined', player: p });
    this.roster({ type: 'attached', player: p });
  }
  leave(id: PlayerId): void {
    this.patch({ players: this.snapshot.players.filter((p) => p.id !== id) });
    this.roster({ type: 'left', playerId: id });
  }
  private roster(change: RosterChange): void {
    for (const listener of [...this.rosterListeners]) listener(change);
  }

  screensTo(id: PlayerId): unknown[] {
    return this.sent
      .filter(({ to, d }) => (to === '*' || to === id || (Array.isArray(to) && to.includes(id))) && d[0] === 's')
      .map(({ d }) => (d as unknown[])[1]);
  }
}

const GAME: Partial<GameManifest> = {
  id: 'probe',
  name: 'Probe',
  minPlayers: 2,
  maxPlayers: 12,
  howTo: ['Move', 'Fire'],
  options: [
    { type: 'toggle', id: 'turbo', label: 'Turbo', default: false },
    { type: 'stepper', id: 'rounds', label: 'Rounds', min: 1, max: 5, default: 3 },
  ],
};

interface Setup {
  host: FakeHost;
  shell: HostShell;
  probe: Probe<unknown>;
  manifest: GameManifest;
  frames: FakeFrames;
  stage: FakeStage & { destroyed: number };
  store: CheckpointStore;
  /** `views`: which lobby view each return to the lobby asked for (floor or library). */
  log: { sfx: string[]; music: (string | null)[]; toasts: string[]; lobby: number; left: number; views: string[]; hushed: number };
  views(): HTMLElement;
}

function setup(
  options: { players?: PlayerPublic[]; manifest?: Partial<GameManifest>; room?: Partial<RoomSnapshot>; load?: () => Promise<{ default: AnyGameDefinition }>; hooks?: Parameters<typeof probeGame>[1] } = {},
): Setup {
  const host = new FakeHost(options.players ?? [player('p1'), player('p2'), player('p3')], options.room);
  const { game, probe } = probeGame({ ...GAME, ...options.manifest }, options.hooks);
  const registry = createRegistry([{ manifest: game.manifest, load: options.load ?? (() => Promise.resolve({ default: game })) }]);
  const root = document.createElement('div');
  document.body.append(root);
  const hostStage = createHostStage(root);
  const screen = hostStage.layer('screen');
  const log: Setup['log'] = { sfx: [], music: [], toasts: [], lobby: 0, left: 0, views: [], hushed: 0 };
  const frames = new FakeFrames();
  const stage = Object.assign(new FakeStage(), { destroyed: 0, destroy: () => void (stage.destroyed += 1) });
  const store = new CheckpointStore(new MemoryStorage());
  configureRunner({ createStage: () => stage, frames: () => frames, checkpoints: () => store });

  const shell = {
    client: host,
    audio: { sfx: (name: string) => void log.sfx.push(name), music: (mood: string | null) => void log.music.push(mood), say: () => Promise.resolve(), stopSpeech: () => void (log.hushed += 1) },
    registry,
    stage: hostStage,
    screen,
    opened: { room: host.snapshot, resumed: false, resumeFailed: false },
    room: () => host.snapshot,
    inLobby: true,
    leaveLobby: () => void (log.left += 1),
    backToLobby: (view?: string) => {
      log.lobby += 1;
      log.views.push(view ?? 'floor');
      screen.textContent = '';
      if (host.snapshot.phase !== 'lobby') host.setPhase('lobby');
    },
    toast: (text: string) => {
      log.toasts.push(text);
      return { close() {} };
    },
    openSettings() {},
  } as unknown as HostShell;

  return { host, shell, probe: probe as Probe<unknown>, manifest: game.manifest, frames, stage, store, log, views: () => screen.querySelector<HTMLElement>('.run-views')! };
}

/** Lets the registry's promise and the runner's `begin` finish. */
async function loaded(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function buttonNamed(scope: ParentNode, label: string): HTMLElement {
  const found = [...scope.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`no button "${label}"`);
  return found;
}

function key(k: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k === ' ' ? 'Space' : k }));
}

/** Picks the game and plays it to GO. */
async function toPlaying(s: Setup): Promise<void> {
  startGame(s.manifest, s.shell);
  await loaded();
  buttonNamed(s.views(), 'Start').click();
  await vi.advanceTimersByTimeAsync(COUNTDOWN_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  configureRunner(null);
  document.body.textContent = '';
  vi.useRealTimers();
});

describe('picking a game', () => {
  it('builds the session at once, so phones hold the controller during how-to-play', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    expect(currentRunner()?.state).toBe('loading');
    expect(s.log.left).toBe(1);
    await loaded();

    expect(currentRunner()?.state).toBe('intro');
    expect(s.host.phases.at(-1)).toEqual({ phase: 'intro', game: { id: 'probe', name: 'Probe' }, goAt: null });
    for (const id of ['p1', 'p2', 'p3']) expect(s.host.screensTo(id)).toHaveLength(1);
    expect(s.probe.starts).toBe(0);
    expect(s.store.load(CODE)?.gameId).toBe('probe');

    const intro = s.views().querySelector('.run-intro')!;
    expect([...intro.querySelectorAll('.run-step__text')].map((el) => el.textContent)).toEqual(['Move', 'Fire']);
    expect(intro.querySelector('.run-pad')?.getAttribute('data-shape')).toBe('gamepad');
    expect([...intro.querySelectorAll('.host-setting__label')].map((el) => el.textContent)).toEqual(['Turbo', 'Rounds']);
    expect(intro.querySelectorAll('.run-ready .pp-chip')).toHaveLength(3);
  });

  it('leaves spectators out and a second pick does nothing while a game is up', async () => {
    const s = setup({ players: [player('p1'), player('p2'), player('p3', { spectating: true })] });
    startGame(s.manifest, s.shell);
    startGame(s.manifest, s.shell);
    await loaded();
    expect(s.views().querySelectorAll('.run-ready .pp-chip')).toHaveLength(2);
    expect(s.host.screensTo('p3')).toHaveLength(0);
    expect(s.host.phases.filter((p) => p.phase === 'intro')).toHaveLength(1);
  });

  it('goes back to the library with a toast when the game cannot be loaded', async () => {
    const s = setup({ load: () => Promise.reject(new Error('offline')) });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    startGame(s.manifest, s.shell);
    await loaded();
    expect(s.log.toasts).toEqual(['Coming soon']);
    expect(s.log.lobby).toBe(1);
    expect(s.log.views).toEqual(['library']);
    expect(currentRunner()?.state).toBe('idle');
  });

  it('Back and Esc on how-to-play return to the library and take the controllers away', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    key('Escape');
    expect(s.log.lobby).toBe(1);
    expect(s.log.views).toEqual(['library']);
    expect(s.probe.destroys).toBe(1);
    expect(s.host.screensTo('p1').at(-1)).toBeNull();
    expect(s.store.load(CODE)).toBeNull();
    expect(s.stage.destroyed).toBe(1);
    expect(s.shell.screen.childElementCount).toBe(0);
    startGame(s.manifest, s.shell);
    await loaded();
    buttonNamed(s.views(), 'Back').click();
    expect(s.log.views).toEqual(['library', 'library']);
  });
});

describe('ready', () => {
  it('starts the countdown a beat after everyone connected is ready', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    s.host.change('p3', { connected: false });
    s.host.change('p1', { ready: true });
    await vi.advanceTimersByTimeAsync(ALL_READY_MS + 50);
    expect(currentRunner()?.state).toBe('intro');
    expect(s.views().querySelector('[data-player="p1"]')?.getAttribute('data-state')).toBe('ready');
    expect(s.views().querySelector('[data-player="p3"]')?.getAttribute('data-state')).toBe('asleep');

    s.host.change('p2', { ready: true });
    await vi.advanceTimersByTimeAsync(ALL_READY_MS - 50);
    expect(currentRunner()?.state).toBe('intro');
    await vi.advanceTimersByTimeAsync(60);
    expect(currentRunner()?.state).toBe('countdown');
  });

  it('holds off if someone un-readies or a new phone wakes up in time', async () => {
    const s = setup({ players: [player('p1'), player('p2')] });
    startGame(s.manifest, s.shell);
    await loaded();
    s.host.change('p1', { ready: true });
    s.host.change('p2', { ready: true });
    s.host.change('p2', { ready: false });
    await vi.advanceTimersByTimeAsync(ALL_READY_MS * 2);
    expect(currentRunner()?.state).toBe('intro');
  });

  it('can be started by hand before anyone is ready', async () => {
    const s = setup({ players: [player('p1'), player('p2')] });
    startGame(s.manifest, s.shell);
    await loaded();
    expect((buttonNamed(s.views(), 'Start') as HTMLButtonElement).disabled).toBe(false);
    buttonNamed(s.views(), 'Start').click();
    expect(currentRunner()?.state).toBe('countdown');
  });
});

describe('countdown', () => {
  it('tells phones when GO is, plays a note per number, and starts the game on GO', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    const t0 = Date.now();
    buttonNamed(s.views(), 'Start').click();

    expect(currentRunner()?.state).toBe('countdown');
    expect(s.host.phases.at(-1)).toEqual({ phase: 'countdown', game: { id: 'probe', name: 'Probe' }, goAt: t0 + COUNTDOWN_MS });
    expect(s.log.music.at(-1)).toBeNull();
    expect(s.views().querySelector('.run-intro')).toBeNull();

    const number = (): string | null | undefined => s.views().querySelector('.run-count__n')?.textContent;
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS - 3 * COUNT_BEAT_MS);
    expect(number()).toBe('3');
    await vi.advanceTimersByTimeAsync(COUNT_BEAT_MS);
    expect(number()).toBe('2');
    await vi.advanceTimersByTimeAsync(COUNT_BEAT_MS);
    expect(number()).toBe('1');
    expect(s.probe.starts).toBe(0);
    await vi.advanceTimersByTimeAsync(COUNT_BEAT_MS);
    expect(number()).toBe('GO');
    expect(s.log.sfx.filter((n) => n.startsWith('countdown'))).toEqual(['countdown-3', 'countdown-2', 'countdown-1', 'countdown-go']);
    expect(s.probe.starts).toBe(1);
    expect(currentRunner()?.state).toBe('playing');
    expect(s.host.phases.at(-1)?.phase).toBe('playing');
    expect(s.log.music.at(-1)).toBe('action');

    await vi.advanceTimersByTimeAsync(1000);
    expect(s.views().querySelector('.run-count')).toBeNull();
  });

  it('rebuilds the game with the chosen options without blanking the phones', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    expect(s.probe.ctx.options).toEqual({ turbo: false, rounds: 3 });
    s.views().querySelector<HTMLElement>('[data-option="turbo"] [role="switch"]')!.click();
    buttonNamed(s.views(), 'Start').click();
    expect(s.probe.ctx.options).toEqual({ turbo: true, rounds: 3 });
    expect(s.probe.destroys).toBe(1);
    expect(s.host.screensTo('p1')).toHaveLength(2);
    expect(s.host.screensTo('p1')).not.toContain(null);
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS);
    expect(s.probe.starts).toBe(1);
  });

  it('keeps the first session when no option changed', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    buttonNamed(s.views(), 'Start').click();
    expect(s.probe.destroys).toBe(0);
    expect(s.host.screensTo('p1')).toHaveLength(1);
  });
});

describe('pause', () => {
  it('Space pauses the game and the room; Esc resumes', async () => {
    const s = setup();
    await toPlaying(s);
    s.frames.steps(3);
    const before = s.probe.updates;
    key(' ');
    expect(currentRunner()?.state).toBe('paused');
    expect(s.host.snapshot.paused).toBe(true);
    expect(s.probe.pauses).toEqual([true]);
    expect(s.views().querySelector('.run-pause')).not.toBeNull();
    s.frames.steps(3);
    expect(s.probe.updates).toBe(before);

    key('Escape');
    expect(currentRunner()?.state).toBe('playing');
    expect(s.host.pauses).toEqual([true, false]);
    expect(s.probe.pauses).toEqual([true, false]);
    expect(s.views().querySelector('.run-pause')).toBeNull();
  });

  it('lists everyone, spectators too, and kicks from there', async () => {
    const s = setup();
    await toPlaying(s);
    s.host.join(player('p4', { spectating: true }));
    key('Escape');
    expect(s.views().querySelectorAll('.run-seat')).toHaveLength(4);
    s.views().querySelector<HTMLElement>('.run-seat[data-player="p3"]')!.click();
    // The dialog has the keyboard: Space does not resume behind it.
    key(' ');
    expect(currentRunner()?.state).toBe('paused');
    buttonNamed(s.shell.stage.el, 'Kick').click();
    expect(s.host.kicked).toEqual(['p3']);
    expect(s.views().querySelectorAll('.run-seat')).toHaveLength(3);
    expect(currentRunner()?.state).toBe('paused');
  });

  it('Quit leaves for the library', async () => {
    const s = setup();
    await toPlaying(s);
    key(' ');
    const hushed = s.log.hushed;
    buttonNamed(s.views(), 'Quit').click();
    expect(s.log.lobby).toBe(1);
    expect(s.log.views).toEqual(['library']);
    // A narrator cut off mid-line stops talking.
    expect(s.log.hushed).toBeGreaterThan(hushed);
    expect(s.probe.destroys).toBe(1);
    expect(currentRunner()?.state).toBe('idle');
    // Keys are the lobby's again.
    key(' ');
    expect(s.host.pauses).toEqual([true]);
  });
});

describe('the end of a game', () => {
  it('adds the scores, shows the podium, then the leaderboard', async () => {
    const s = setup({ players: [player('p1', { score: 8 }), player('p2', { score: 12, wins: 1 }), player('p3'), player('p4', { spectating: true, score: 20 })] });
    await toPlaying(s);
    s.probe.ctx.end({ placements: [['p1'], ['p3'], ['p2']], awards: [{ playerId: 'p3', title: 'Most hops', value: '9' }] });
    await loaded();

    expect(currentRunner()?.state).toBe('results');
    expect(s.host.scores).toEqual([
      [
        { playerId: 'p1', points: 10, win: true },
        { playerId: 'p3', points: 7, win: false },
        { playerId: 'p2', points: 5, win: false },
      ],
    ]);
    expect(s.host.phases.at(-1)?.phase).toBe('results');
    // The game's checkpoint is gone; what is kept is the results, for a refresh during them.
    expect(s.store.load(CODE)).toMatchObject({ state: null, results: { result: { placements: [['p1'], ['p3'], ['p2']] } } });
    // Each phone is told its own placing.
    expect(s.host.screensTo('p1').at(-1)).toMatchObject({ template: 'message', status: { place: 1, text: '+10' } });
    expect(s.host.screensTo('p2').at(-1)).toMatchObject({ template: 'message', status: { place: 3, text: '+5' } });

    const results = s.views().querySelector('.run-results')!;
    expect([...results.querySelectorAll('.run-podium__step')].map((el) => el.getAttribute('data-place'))).toEqual(['2', '1', '3']);
    expect(results.querySelector('.run-award')?.textContent).toContain('Most hops');
    expect(results.querySelectorAll('.is-landed')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(PODIUM_DONE_AT);
    expect(results.querySelectorAll('.is-landed')).toHaveLength(3);
    expect(s.log.sfx.filter((n) => n === 'win')).toHaveLength(1);

    buttonNamed(results, 'Next').click();
    expect(currentRunner()?.state).toBe('leaderboard');
    const rows = (): string[] =>
      [...s.views().querySelectorAll<HTMLElement>('.run-board__row')]
        .sort((a, b) => Number(a.style.getPropertyValue('--row')) - Number(b.style.getPropertyValue('--row')))
        .map((el) => `${el.dataset.player}:${el.querySelector('.run-board__score')?.textContent}`);
    expect(rows()).toEqual(['p4:20', 'p2:12', 'p1:8', 'p3:0']);
    await vi.advanceTimersByTimeAsync(BOARD_HOLD_MS + 2000);
    // p1's ten points take them past p2.
    expect(rows().map((r) => r.split(':')[0])).toEqual(['p4', 'p1', 'p2', 'p3']);
    expect(s.views().querySelector('.run-board__row[data-player="p1"] .run-board__gain')?.textContent).toBe('+10');
  });

  it('Play again passes through the lobby, so late joiners are in the next game', async () => {
    const s = setup({ players: [player('p1'), player('p2')] });
    await toPlaying(s);
    s.host.join(player('p3', { spectating: true }));
    s.probe.ctx.end({ placements: [['p1'], ['p2']] });
    await loaded();
    key('Enter');
    buttonNamed(s.views(), 'Play again').click();
    expect(s.host.phases.at(-1)?.phase).toBe('lobby');
    expect(s.probe.destroys).toBe(1);
    await loaded();
    await loaded();

    expect(currentRunner()?.state).toBe('intro');
    expect(s.views().querySelectorAll('.run-ready .pp-chip')).toHaveLength(3);
    expect(s.host.screensTo('p3').at(-1)).toMatchObject({ template: 'gamepad' });
    expect(s.log.lobby).toBe(0);
  });

  it('Library tears everything down', async () => {
    const s = setup();
    await toPlaying(s);
    s.probe.ctx.end({ placements: [['p1'], ['p2'], ['p3']] });
    await loaded();
    key('Enter');
    buttonNamed(s.views(), 'Library').click();
    expect(s.log.lobby).toBe(1);
    expect(s.log.views).toEqual(['library']);
    expect(s.host.screensTo('p1').at(-1)).toBeNull();
    expect(s.host.snapshot.phase).toBe('lobby');
    expect(s.host.scores).toHaveLength(1);
  });

  it('too few players: back to the library with a toast and no scores', async () => {
    const s = setup({ players: [player('p1'), player('p2')] });
    await toPlaying(s);
    s.host.leave('p2');
    await loaded();
    expect(s.log.toasts).toEqual(['Not enough players']);
    expect(s.log.lobby).toBe(1);
    // Nobody asked for the library: the lobby opens on its floor.
    expect(s.log.views).toEqual(['floor']);
    expect(s.host.scores).toEqual([]);
    expect(currentRunner()?.state).toBe('idle');
  });

  it('a game that throws is stopped the same way', async () => {
    const s = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await toPlaying(s);
    s.probe.ctx.time.after(0, () => {
      throw new Error('boom');
    });
    s.frames.steps(2);
    await loaded();
    expect(s.log.toasts).toEqual(['Game stopped']);
    expect(s.log.lobby).toBe(1);
    expect(s.log.views).toEqual(['floor']);
    expect(s.host.scores).toEqual([]);
  });
});

describe('a TV tab in the background', () => {
  function setHidden(hidden: boolean): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }
  afterEach(() => {
    delete (document as unknown as { visibilityState?: string }).visibilityState;
  });

  it('pauses the game while hidden, so taps never pile up on a clock that stands still, and carries on when back', async () => {
    const s = setup();
    await toPlaying(s);
    setHidden(true);
    expect(currentRunner()?.state).toBe('paused');
    expect(s.host.pauses).toEqual([true]);
    expect(s.probe.pauses).toEqual([true]);
    setHidden(false);
    expect(currentRunner()?.state).toBe('playing');
    expect(s.host.pauses).toEqual([true, false]);
    expect(s.probe.pauses).toEqual([true, false]);
  });

  it('leaves a pause the host made alone', async () => {
    const s = setup();
    await toPlaying(s);
    key('Escape');
    expect(currentRunner()?.state).toBe('paused');
    setHidden(true);
    setHidden(false);
    expect(currentRunner()?.state).toBe('paused');
    expect(s.host.pauses).toEqual([true]);
  });

  it('pauses at GO if the tab went into the background during the countdown', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    buttonNamed(s.views(), 'Start').click();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS);
    expect(s.probe.starts).toBe(1);
    expect(currentRunner()?.state).toBe('paused');
    setHidden(false);
    expect(currentRunner()?.state).toBe('playing');
  });
});

describe('a game that ends before GO', () => {
  it('never plays GO over its results', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    buttonNamed(s.views(), 'Start').click();
    expect(currentRunner()?.state).toBe('countdown');
    await vi.advanceTimersByTimeAsync(COUNT_BEAT_MS);
    s.probe.ctx.end({ placements: [['p1'], ['p2'], ['p3']] });
    await loaded();
    expect(currentRunner()?.state).toBe('results');
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS + 1000);
    expect(currentRunner()?.state).toBe('results');
    expect(s.host.phases.at(-1)?.phase).toBe('results');
    expect(s.probe.starts).toBe(0);
    expect(s.views().querySelector('.run-count')).toBeNull();
    expect(s.log.sfx).not.toContain('countdown-go');
  });
});

describe('utilities', () => {
  it('skip how-to-play, the countdown, results and scores', async () => {
    const s = setup({ manifest: { id: 'timer', name: 'Timer', utility: true, minPlayers: 0, options: [] }, players: [] });
    startGame(s.manifest, s.shell);
    await loaded();
    expect(currentRunner()?.state).toBe('playing');
    expect(s.host.phases.map((p) => p.phase)).toEqual(['playing']);
    expect(s.probe.starts).toBe(1);
    expect(s.views().querySelector('.run-intro')).toBeNull();
    // Space belongs to the utility; Esc still pauses.
    key(' ');
    expect(currentRunner()?.state).toBe('playing');

    s.probe.ctx.end({ placements: [] });
    await loaded();
    expect(s.host.scores).toEqual([]);
    expect(s.log.lobby).toBe(1);
    expect(s.log.toasts).toEqual([]);
  });
});

describe('after a host refresh', () => {
  function saved(s: Setup, state: unknown = { round: 2 }): void {
    s.store.save({ v: 1, code: CODE, gameId: 'probe', options: { turbo: true, rounds: 4 }, players: ['p1', 'p2', 'p3'], state, savedAt: Date.now() });
  }
  const ref = { id: 'probe', name: 'Probe' };

  it('rebuilds the game from its checkpoint and starts from a fresh countdown, with no confetti at GO', async () => {
    const s = setup({ room: { phase: 'playing', game: ref } });
    saved(s);
    expect(resumeGame(ref, s.shell)).toBe(true);
    await loaded();
    expect(currentRunner()?.state).toBe('countdown');
    expect(s.probe.resume).toEqual({ round: 2 });
    expect(s.probe.ctx.options).toEqual({ turbo: true, rounds: 4 });
    expect(s.host.phases.at(-1)?.phase).toBe('countdown');
    expect(s.host.screensTo('p1')).toHaveLength(1);
    const confetti = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS);
    expect(s.probe.starts).toBe(1);
    expect(currentRunner()?.state).toBe('playing');
    expect(s.log.sfx).toContain('countdown-go');
    expect(confetti).not.toHaveBeenCalled();
    confetti.mockRestore();
  });

  it('throws confetti at GO for a game starting fresh', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    buttonNamed(s.views(), 'Start').click();
    const confetti = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS);
    expect(currentRunner()?.state).toBe('playing');
    expect(confetti).toHaveBeenCalled();
    confetti.mockRestore();
  });

  it('goes straight to the results, with no countdown, when the rebuilt game is already over', async () => {
    const s = setup({
      room: { phase: 'playing', game: ref },
      hooks: {
        // Saved after its last round: it ends as it is built.
        create: (ctx, resume) => {
          if ((resume as { round: number } | undefined)?.round === 4) ctx.end({ placements: [['p2'], ['p1', 'p3']] });
        },
      },
    });
    saved(s, { round: 4 });
    expect(resumeGame(ref, s.shell)).toBe(true);
    await loaded();
    expect(currentRunner()?.state).toBe('results');
    expect(s.views().querySelector('.run-results')).not.toBeNull();
    expect(s.views().querySelector('.run-count')).toBeNull();
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS + 1000);
    expect(currentRunner()?.state).toBe('results');
    expect(s.host.phases.map((p) => p.phase)).toEqual(['results']);
    expect(s.log.sfx.filter((n) => n.startsWith('countdown'))).toEqual([]);
    expect(s.probe.starts).toBe(0);
    expect(s.host.scores).toHaveLength(1);
  });

  it('comes back to the results after a refresh during them, without adding the points again', async () => {
    const first = setup();
    await toPlaying(first);
    first.probe.ctx.end({ placements: [['p2'], ['p1', 'p3']], awards: [{ playerId: 'p2', title: 'Most hops', value: '7' }] });
    await loaded();
    expect(currentRunner()?.state).toBe('results');
    const kept = first.store.load(CODE)!;
    expect(kept.results?.result.placements).toEqual([['p2'], ['p1', 'p3']]);
    const players = first.host.snapshot.players;
    const scoreOf = (id: string): number => players.find((p) => p.id === id)!.score;
    expect(scoreOf('p2')).toBeGreaterThan(0);

    // The page reloads during the podium: a new runner, the same room and record.
    stopGame();
    const s = setup({ room: { phase: 'results', game: ref }, players });
    s.store.save(kept);
    expect(resumeGame(ref, s.shell)).toBe(true);
    expect(currentRunner()?.state).toBe('results');
    const results = s.views().querySelector('.run-results')!;
    expect([...results.querySelectorAll('.run-podium__step')].map((el) => el.getAttribute('data-place'))).toEqual(['2', '1']);
    expect(results.querySelector('.run-award')?.textContent).toContain('Most hops');
    // No points twice, and the phones get their placings again.
    expect(s.host.scores).toEqual([]);
    expect(s.host.phases).toEqual([]);
    expect(s.host.screensTo('p2').at(-1)).toMatchObject({ template: 'message', status: { place: 1 } });
    expect(s.host.screensTo('p3').at(-1)).toMatchObject({ template: 'message', status: { place: 2 } });

    // The leaderboard counts up from the scores before this game.
    await vi.advanceTimersByTimeAsync(PODIUM_DONE_AT);
    buttonNamed(results, 'Next').click();
    expect(currentRunner()?.state).toBe('leaderboard');
    const row = s.views().querySelector('.run-board__row[data-player="p2"]')!;
    expect(row.querySelector('.run-board__score')?.textContent).toBe('0');
    await vi.advanceTimersByTimeAsync(BOARD_HOLD_MS + 2000);
    expect(row.querySelector('.run-board__score')?.textContent).toBe(String(scoreOf('p2')));

    // Leaving takes the placings off the phones and forgets the record.
    buttonNamed(s.views(), 'Library').click();
    expect(s.host.screensTo('p2').at(-1)).toBeNull();
    expect(s.store.load(CODE)).toBeNull();
    expect(s.log.views).toEqual(['library']);
  });

  it('gives the room back to the lobby from the results when nothing was saved for them', () => {
    const s = setup({ room: { phase: 'results', game: ref } });
    saved(s);
    expect(resumeGame(ref, s.shell)).toBe(false);
    expect(s.store.load(CODE)).toBeNull();
  });

  it('comes back to how-to-play if that is where the room was', async () => {
    const s = setup({ room: { phase: 'intro', game: ref } });
    saved(s, null);
    expect(resumeGame(ref, s.shell)).toBe(true);
    await loaded();
    expect(currentRunner()?.state).toBe('intro');
    expect(s.views().querySelector('[data-option="turbo"] [role="switch"]')?.getAttribute('aria-checked')).toBe('true');
  });

  it('keeps an option changed on how-to-play across a refresh, and it can still be changed after', async () => {
    const first = setup();
    startGame(first.manifest, first.shell);
    await loaded();
    first.views().querySelector<HTMLElement>('[data-option="turbo"] [role="switch"]')!.click();
    expect(first.store.load(CODE)?.options.turbo).toBe(true);
    const kept = first.store.load(CODE)!;

    // The page is refreshed: a new runner, the same saved record.
    stopGame();
    const s = setup({ room: { phase: 'intro', game: ref } });
    s.store.save(kept);
    expect(resumeGame(ref, s.shell)).toBe(true);
    await loaded();
    const turbo = s.views().querySelector<HTMLElement>('[data-option="turbo"] [role="switch"]')!;
    expect(turbo.getAttribute('aria-checked')).toBe('true');
    turbo.click();
    buttonNamed(s.views(), 'Start').click();
    expect(currentRunner()?.state).toBe('countdown');
    expect(s.probe.ctx.options.turbo).toBe(false);
  });

  it('gives the room back to the lobby without a checkpoint, for another game, or with too few left', () => {
    const none = setup({ room: { phase: 'playing', game: ref } });
    expect(resumeGame(ref, none.shell)).toBe(false);

    const other = setup({ room: { phase: 'playing', game: { id: 'gone', name: 'Gone' } } });
    saved(other);
    expect(resumeGame({ id: 'gone', name: 'Gone' }, other.shell)).toBe(false);
    expect(other.store.load(CODE)).toBeNull();

    const few = setup({ room: { phase: 'playing', game: ref }, players: [player('p1')] });
    saved(few);
    expect(resumeGame(ref, few.shell)).toBe(false);
    expect(few.store.load(CODE)).toBeNull();
  });

  it('carries on when this page still has the game (the room came back to this tab)', async () => {
    const s = setup();
    await toPlaying(s);
    expect(resumeGame(ref, s.shell)).toBe(true);
    expect(currentRunner()?.state).toBe('playing');
    expect(s.probe.destroys).toBe(0);
  });

  it('drops the game and its checkpoint when the room is gone', async () => {
    const s = setup();
    await toPlaying(s);
    expect(s.store.load(CODE)).not.toBeNull();
    s.host.connection.set({ status: 'closed', reason: 'gone' });
    expect(currentRunner()?.state).toBe('idle');
    expect(s.store.load(CODE)).toBeNull();
    expect(s.probe.destroys).toBe(1);
    expect(s.log.lobby).toBe(0);
    expect(s.shell.screen.hidden).toBe(true);
  });
});

describe('stopGame', () => {
  it('ends the game and lets go of the keyboard', async () => {
    const s = setup();
    await toPlaying(s);
    stopGame();
    expect(currentRunner()).toBeNull();
    expect(s.probe.destroys).toBe(1);
    key(' ');
    expect(s.host.pauses).toEqual([]);
  });
});

function people(n: number, from = 0): { id: string; name: string; avatar: PlayerPublic['avatar']; connected: boolean }[] {
  return Array.from({ length: n }, (_, i) => {
    const p = player(`p${from + i + 1}`);
    return { id: p.id, name: p.name, avatar: p.avatar, connected: true };
  });
}

describe('screens', () => {
  it('draws the controller from the manifest parts', () => {
    expect(padShape(['joystick', 'button'])).toBe('gamepad');
    expect(padShape(['tilt', 'button', 'button'])).toBe('gamepad');
    expect(padShape(['tap', 'status'])).toBe('tap');
    expect(padShape(['choice', 'card'])).toBe('form');
    const pad = controllerDiagram(['joystick', 'button', 'button', 'status']);
    expect(pad.querySelectorAll('.run-pad__left [data-part="joystick"]')).toHaveLength(1);
    expect(pad.querySelectorAll('.run-pad__right [data-part="button"]')).toHaveLength(2);
  });

  it('draws the controller from the screen the phones have: every button, with its own icon', () => {
    // The manifest lists `button` once; the phone has two.
    const pad = controllerDiagram(['tilt', 'button'], {
      template: 'gamepad',
      left: { type: 'tilt', id: 'lean' },
      right: [
        { type: 'button', id: 'jump', label: 'Jump', icon: 'flap' },
        { type: 'button', id: 'grab', label: 'Grab' },
      ],
    });
    expect(pad.querySelectorAll('.run-pad__left [data-part="tilt"]')).toHaveLength(1);
    const buttons = pad.querySelectorAll('.run-pad__right [data-part="button"]');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.classList.contains('is-main')).toBe(true);
    expect(buttons[0]!.querySelector('[data-icon="flap"]')).not.toBeNull();
    // A form shows its content and its button; a message screen says nothing, so the manifest is used.
    const form = controllerDiagram(['choice'], { template: 'form', content: { type: 'choice', id: 'vote', options: [] }, action: { type: 'button', id: 'ok', label: 'OK' } });
    expect([...form.querySelectorAll('.run-pad__part')].map((el) => el.getAttribute('data-part'))).toEqual(['choice', 'button']);
    const wait = controllerDiagram(['joystick', 'button'], { template: 'message', status: { type: 'status', id: 's' } });
    expect(wait.getAttribute('data-shape')).toBe('gamepad');
  });

  it('shows the phone a game gives in create on how-to-play', async () => {
    const s = setup();
    startGame(s.manifest, s.shell);
    await loaded();
    // The probe gives everyone a joystick and one button.
    const pad = s.views().querySelector('.run-intro .run-pad')!;
    expect(pad.querySelectorAll('[data-part="joystick"]')).toHaveLength(1);
    expect(pad.querySelectorAll('[data-part="button"]')).toHaveLength(1);
  });

  it('shows a big tie on the podium as faces, a small one with name plates', () => {
    const screen = resultsScreen({
      title: 'Probe',
      groups: [
        { place: 1, players: people(4), points: 10 },
        { place: 2, players: people(3, 4), points: 7 },
        { place: 3, players: people(1, 7), points: 5 },
        { place: 4, players: people(2, 8), points: 3 },
      ],
      onNext() {},
    });
    const step = (place: number): Element => screen.el.querySelector(`.run-podium__step[data-place="${place}"]`)!;
    expect(step(1).querySelectorAll('.run-podium__face')).toHaveLength(4);
    expect(step(1).querySelectorAll('.pp-chip')).toHaveLength(0);
    expect(step(1).querySelector('.run-podium__face')?.getAttribute('aria-label')).toBe('P1');
    expect(step(2).querySelectorAll('.pp-chip--stack')).toHaveLength(3);
    expect(screen.el.querySelectorAll('.run-field__entry')).toHaveLength(2);
    screen.destroy();
  });

  it('lays twelve tied players out as smaller faces and the field in rows of three', () => {
    const all = resultsScreen({ title: 'Probe', groups: [{ place: 1, players: people(12), points: 10 }], onNext() {} });
    expect(all.el.querySelector('.run-podium__crowd')?.classList.contains('is-crowd')).toBe(true);
    expect(all.el.querySelector<HTMLElement>('.run-field')?.hidden).toBe(true);
    all.destroy();
    const spread = resultsScreen({ title: 'Probe', groups: people(12).map((p, i) => ({ place: i + 1, players: [p], points: 12 - i })), onNext() {} });
    expect(spread.el.querySelectorAll('.run-field__entry')).toHaveLength(9);
    expect(spread.el.querySelector<HTMLElement>('.run-field')?.style.getPropertyValue('--cols')).toBe('3');
    spread.destroy();
  });

  it('puts a shared award on one pill and shows three pills at most', () => {
    const [a, b, c, d, e, f] = people(6);
    const award = (player: ReturnType<typeof people>[number], title: string, value?: string) => ({ playerId: player.id, title, ...(value ? { value } : {}), player });
    const awards = [award(a, 'Most hits', '4'), award(b, 'Most hits', '4'), award(c, 'Most hits', '2'), award(d, 'Survivor'), award(e, 'Best aim', '9'), award(f, 'Late bloomer')];
    expect(awardPills(awards).map((p) => [p.title, p.value, p.players.map((x) => x.id)])).toEqual([
      ['Most hits', '4', [a.id, b.id]],
      ['Most hits', '2', [c.id]],
      ['Survivor', undefined, [d.id]],
    ]);
    expect(AWARDS_MAX).toBe(3);
    const screen = resultsScreen({ title: 'Probe', groups: [{ place: 1, players: [a, b], points: 10 }], awards, onNext() {} });
    const pills = screen.el.querySelectorAll('.run-award');
    expect(pills).toHaveLength(3);
    expect(pills[0]!.querySelectorAll('.run-award__face')).toHaveLength(2);
    expect(pills[0]!.getAttribute('aria-label')).toBe(`Most hits: ${a.name}, ${b.name}`);
    screen.destroy();
    // Past four faces on one pill, the rest are counted.
    const many = resultsScreen({ title: 'Probe', groups: [], awards: people(6).map((p) => award(p, 'Draw')), onNext() {} });
    expect(many.el.querySelectorAll('.run-award__face')).toHaveLength(AWARD_FACES_MAX - 1);
    expect(many.el.querySelector('.run-award__more')?.textContent).toBe('+3');
    many.destroy();
  });

  it('ranks by score with ties sharing a place', () => {
    const rows = [
      { id: 'a', s: 5, order: 2 },
      { id: 'b', s: 9, order: 3 },
      { id: 'c', s: 5, order: 1 },
      { id: 'd', s: 0, order: 0 },
    ];
    const sorted = rankRows(rows, (r) => r.s);
    expect(sorted.map((r) => r.id)).toEqual(['b', 'c', 'a', 'd']);
    expect(ranksOf(sorted, (r) => r.s)).toEqual([1, 2, 2, 4]);
  });
});

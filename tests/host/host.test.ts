// @vitest-environment happy-dom
//
// The host shell: stage fit, join link and QR, library cards, saved volumes,
// the router's address parsing, and the lobby driven by a fake room client.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLOR_IDS } from '../../shared/palette.ts';
import type { ColorId } from '../../shared/palette.ts';
import type { PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { Store } from '../../client/src/net/clients.ts';
import type { ConnectionState, HostOpened, RosterChange } from '../../client/src/net/clients.ts';
import { createRegistry, manifestProblems } from '../../client/src/sdk/game.ts';
import { fitStage as sdkFitStage } from '../../client/src/sdk/helpers.ts';
import type { GameManifest } from '../../client/src/sdk/types.ts';
import { OFFLINE_NOTICE_MS, mountHost } from '../../client/src/host/index.ts';
import type { HostAudioLike, HostClientLike, HostOptions, HostShell } from '../../client/src/host/index.ts';
import { landingScale, looksLikePhone, mountLanding } from '../../client/src/host/landing.ts';
import { DEMO_MANIFESTS, demoRegistry, libraryCard, playerRange } from '../../client/src/host/library.ts';
import { createLobby, formatCode, joinUrl, qrMatrix, qrSvg, siteLabel } from '../../client/src/host/lobby.ts';
import { DEFAULT_PREFS, PREFS_KEY, loadPrefs, savePrefs } from '../../client/src/host/settings.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, createHostStage, fitStage } from '../../client/src/host/stage.ts';
import { codeOf, routeOf } from '../../client/src/main.ts';

const CODE = '482913';
const ORIGIN = 'https://play.example.com';

function player(id: string, name: string, color: ColorId, extra: Partial<PlayerPublic> = {}): PlayerPublic {
  return {
    id,
    name,
    avatar: { color, body: 'round', face: 'dots', extra: 'none' },
    connected: true,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: Number(id.slice(1)),
    ready: false,
    spectating: false,
    ...extra,
  };
}

function room(extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    code: CODE,
    phase: 'lobby',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'teal')],
    now: 0,
    ...extra,
  };
}

function manifest(id: string, minPlayers: number, maxPlayers: number, extra: Partial<GameManifest> = {}): GameManifest {
  return { id, name: id, pitch: 'A game', category: 'arcade', minPlayers, maxPlayers, parts: ['joystick', 'button'], howTo: [], ...extra };
}

function memoryStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

function press(el: Element | null | undefined): void {
  if (!el) throw new Error('nothing to press');
  (el as HTMLElement).click();
}

function buttonNamed(scope: ParentNode, label: string): HTMLElement {
  const found = [...scope.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`no button "${label}"`);
  return found;
}

afterEach(() => {
  document.body.textContent = '';
  vi.useRealTimers();
});

describe('host stage', () => {
  it('fits with the SDK, so a game stage lands on the same pixels', () => {
    expect(fitStage).toBe(sdkFitStage);
    expect(fitStage(1920, 1080)).toMatchObject({ scale: 1, x: 0, y: 0 });
    const wide = fitStage(2560, 1080);
    expect(wide.scale).toBe(1);
    expect(wide.x).toBe(320);
    const small = fitStage(1366, 768);
    expect(small.scale).toBeCloseTo(1366 / 1920);
    expect(small.y).toBeCloseTo((768 - 1080 * small.scale) / 2);
  });

  it('puts the game mount under a scaled 1920 x 1080 box and stacks layers in order', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const stage = createHostStage(root);
    expect([...root.children]).toEqual([stage.gameMount, stage.el]);
    expect(stage.el.classList.contains('pp-tv')).toBe(true);
    expect(stage.el.style.transform).toContain(`scale(${stage.fit.scale})`);
    const first = stage.layer('a');
    const second = stage.layer('b');
    expect(stage.layer('a')).toBe(first);
    expect([...stage.el.children]).toEqual([first, second]);
    const centre = stage.toStage(stage.fit.x + stage.fit.width / 2, stage.fit.y + stage.fit.height / 2);
    expect(centre.x).toBeCloseTo(STAGE_WIDTH / 2);
    expect(centre.y).toBeCloseTo(STAGE_HEIGHT / 2);
    stage.dispose();
    expect(root.childElementCount).toBe(0);
  });
});

describe('join card', () => {
  it('builds the link, the site label and the spaced code', () => {
    expect(joinUrl(ORIGIN, CODE)).toBe('https://play.example.com/join?code=482913');
    expect(joinUrl(`${ORIGIN}/`, CODE)).toBe('https://play.example.com/join?code=482913');
    expect(siteLabel('https://www.play.example.com/')).toBe('play.example.com');
    expect(siteLabel('http://127.0.0.1:5173')).toBe('127.0.0.1:5173');
    expect(formatCode(CODE)).toBe('482 913');
  });

  it('draws a square QR code with its three finder patterns', () => {
    const cells = qrMatrix(joinUrl(ORIGIN, CODE));
    const n = cells.length;
    expect(n).toBeGreaterThanOrEqual(21);
    expect((n - 17) % 4).toBe(0);
    for (const row of cells) expect(row.length).toBe(n);
    const finder = (top: number, left: number): boolean => {
      for (let i = 0; i < 7; i++) {
        if (!cells[top]![left + i] || !cells[top + 6]![left + i] || !cells[top + i]![left] || !cells[top + i]![left + 6]) return false;
      }
      return cells[top + 3]![left + 3]! && !cells[top + 1]![left + 1]!;
    };
    expect(finder(0, 0) && finder(0, n - 7) && finder(n - 7, 0)).toBe(true);
    const svg = qrSvg(joinUrl(ORIGIN, CODE));
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${n + 8} ${n + 8}`);
    expect(svg.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
  });
});

describe('library', () => {
  it('writes a player range', () => {
    expect(playerRange(manifest('a', 2, 8))).toBe('2–8');
    expect(playerRange(manifest('a', 4, 4))).toBe('4');
  });

  it.skipIf(DEMO_MANIFESTS.length < 2)('keeps the planned library valid, after the real games and without repeats', () => {
    for (const planned of DEMO_MANIFESTS) expect(manifestProblems(planned)).toEqual([]);
    const [first, second] = [DEMO_MANIFESTS[0]!.id, DEMO_MANIFESTS[1]!.id];
    const real = createRegistry([{ manifest: manifest(first, 2, 12, { name: 'Real one' }), load: () => Promise.reject(new Error('unused')) }]);
    const both = demoRegistry(real);
    const list = both.list().map((entry) => entry.manifest);
    expect(list[0]!.name).toBe('Real one');
    expect(list.filter((m) => m.id === first)).toHaveLength(1);
    expect(list).toHaveLength(DEMO_MANIFESTS.length);
    return expect(both.load(second)).rejects.toThrow();
  });

  it('dims a card the room does not fit and says which way a pick went', () => {
    const picks: [string, boolean][] = [];
    const card = libraryCard(manifest('duo', 2, 4, { minutes: 5 }), (m, ok) => picks.push([m.id, ok]));
    card.setPlayers(1);
    expect(card.el.dataset.fits).toBe('false');
    card.el.click();
    card.setPlayers(3);
    expect(card.el.dataset.fits).toBe('true');
    card.el.click();
    card.setPlayers(5);
    expect(card.el.getAttribute('aria-disabled')).toBe('true');
    expect(picks).toEqual([
      ['duo', false],
      ['duo', true],
    ]);
    expect(card.el.textContent).toContain('2–4');
    expect(card.el.textContent).toContain('5 min');
    expect(card.el.querySelectorAll('.host-game__parts svg')).toHaveLength(2);
  });

  it('shows a utility without a player range, open to an empty room', () => {
    const card = libraryCard(manifest('timer', 0, 12, { utility: true, parts: [] }), () => {});
    card.setPlayers(0);
    expect(card.el.dataset.fits).toBe('true');
    expect(card.el.querySelector('.host-game__players')).toBeNull();
    expect(card.el.querySelector('.host-game__meta')).toBeNull();
  });
});

describe('saved volumes', () => {
  it('round-trips and survives missing, broken or silly storage', () => {
    const storage = memoryStorage();
    expect(loadPrefs(storage)).toEqual(DEFAULT_PREFS);
    savePrefs({ music: 0.25, sfx: 0.5, muted: true }, storage);
    expect(loadPrefs(storage)).toEqual({ music: 0.25, sfx: 0.5, muted: true });
    storage.setItem(PREFS_KEY, '{not json');
    expect(loadPrefs(storage)).toEqual(DEFAULT_PREFS);
    storage.setItem(PREFS_KEY, JSON.stringify({ music: 9, sfx: 'loud' }));
    const odd = loadPrefs(storage);
    expect(odd.music).toBeLessThanOrEqual(1);
    expect(odd.sfx).toBe(DEFAULT_PREFS.sfx);
    expect(loadPrefs(null)).toEqual(DEFAULT_PREFS);
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {},
    };
    expect(loadPrefs(broken)).toEqual(DEFAULT_PREFS);
    expect(() => savePrefs(DEFAULT_PREFS, broken)).not.toThrow();
  });
});

describe('router and landing', () => {
  it('reads the route and the room code from an address', () => {
    expect(routeOf('/')).toBe('landing');
    expect(routeOf('/host')).toBe('host');
    expect(routeOf('/host/')).toBe('host');
    expect(routeOf('/join')).toBe('join');
    expect(routeOf('/join/482913')).toBe('join');
    expect(routeOf('/nowhere')).toBe('landing');
    expect(codeOf(new URL('https://x.test/join?code=482913'))).toBe('482913');
    expect(codeOf(new URL('https://x.test/join?code=482%20913'))).toBe('482913');
    expect(codeOf(new URL('https://x.test/join/482913'))).toBe('482913');
    expect(codeOf(new URL('https://x.test/join'))).toBeUndefined();
  });

  it('sizes the landing page and tells a phone from a big screen', () => {
    expect(landingScale(960, 540)).toBe(1);
    expect(landingScale(1920, 1080)).toBe(2);
    expect(landingScale(390, 844)).toBe(1);
    expect(landingScale(7680, 4320)).toBe(3);
    expect(looksLikePhone(390, 844)).toBe(true);
    expect(looksLikePhone(1920, 1080)).toBe(false);
    expect(looksLikePhone(1366, 700)).toBe(false);
  });

  it('offers exactly Start a game and Join a game', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const onStart = vi.fn();
    const onJoin = vi.fn();
    const landing = mountLanding(root, { onStart, onJoin });
    expect([...root.querySelectorAll('button')].map((b) => b.textContent?.trim()).sort()).toEqual(['Join a game', 'Start a game']);
    press(buttonNamed(root, 'Start a game'));
    press(buttonNamed(root, 'Join a game'));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onJoin).toHaveBeenCalledTimes(1);
    landing.dispose();
    expect(root.childElementCount).toBe(0);
  });
});

describe('lobby', () => {
  function setup(entries: GameManifest[] = [manifest('solo', 1, 12), manifest('crowd', 5, 12), manifest('duo', 2, 2)]) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const onKick = vi.fn();
    const onPick = vi.fn();
    const onRefuse = vi.fn();
    const lobby = createLobby({ overlayParent: parent, entries, origin: ORIGIN, onKick, onPick, onRefuse, onSettings: vi.fn(), onFullscreen: vi.fn() });
    parent.append(lobby.el);
    const seats = (): HTMLElement[] => [...lobby.el.querySelectorAll<HTMLElement>('.host-seat[data-player]')];
    return { parent, lobby, onKick, onPick, onRefuse, seats };
  }

  it('shows the code, the link and the site', () => {
    const { lobby } = setup();
    lobby.render(room());
    expect(lobby.el.querySelector('.host-join__code')?.textContent).toBe('482 913');
    expect(lobby.el.querySelector('.host-join__site')?.textContent).toBe('play.example.com');
    expect(lobby.el.querySelector<HTMLElement>('.host-join__qr')?.dataset.link).toBe(`${ORIGIN}/join?code=${CODE}`);
    lobby.setOrigin('https://party.example.org');
    expect(lobby.el.querySelector<HTMLElement>('.host-join__qr')?.dataset.link).toBe(`https://party.example.org/join?code=${CODE}`);
    lobby.render(room({ locked: true }));
    expect(lobby.el.querySelector<HTMLElement>('.host-join')?.dataset.locked).toBe('true');
  });

  it('seats players in join order, with scores once anyone has one, asleep when away', () => {
    const { lobby, seats } = setup();
    lobby.render(room());
    expect(seats().map((s) => s.dataset.player)).toEqual(['p0', 'p1']);
    expect(seats()[0]!.textContent).toContain('Sam');
    expect(seats()[0]!.textContent).not.toContain('0');
    lobby.render(room({ players: [player('p0', 'Sam', 'cherry', { score: 10 }), player('p1', 'Priya', 'teal', { connected: false }), player('p2', 'Jo', COLOR_IDS[2]!)] }));
    expect(seats()).toHaveLength(3);
    expect(seats()[0]!.textContent).toContain('10');
    expect(seats()[1]!.querySelector('.pp-chip')?.getAttribute('data-state')).toBe('asleep');
    expect(seats()[2]!.querySelector('.pp-chip')?.getAttribute('data-state')).toBe('idle');
    lobby.render(room({ players: [player('p2', 'Jo', COLOR_IDS[2]!)] }));
    expect(seats().map((s) => s.dataset.player)).toEqual(['p2']);
  });

  it('uses the smaller seats and a second row past six players', () => {
    const { lobby } = setup();
    lobby.render(room({ players: COLOR_IDS.slice(0, 8).map((color, i) => player(`p${i}`, `P${i}`, color)) }));
    expect(lobby.el.dataset.rows).toBe('2');
    expect(lobby.el.querySelectorAll('.pp-chip--s')).toHaveLength(8);
    expect(lobby.el.querySelectorAll('.host-seat--empty')).toHaveLength(0);
    lobby.render(room());
    expect(lobby.el.dataset.rows).toBe('1');
    expect(lobby.el.querySelectorAll('.pp-chip--s')).toHaveLength(0);
    expect(lobby.el.querySelectorAll('.host-seat--empty')).toHaveLength(4);
  });

  it('kicks through a confirm, and drops the confirm if the player leaves first', () => {
    vi.useFakeTimers();
    const { parent, lobby, onKick, seats } = setup();
    lobby.render(room());
    press(seats()[1]);
    expect(parent.querySelector('.pp-modal')?.textContent).toContain('Priya');
    press(buttonNamed(parent, 'Keep'));
    vi.advanceTimersByTime(2000);
    expect(onKick).not.toHaveBeenCalled();
    expect(parent.querySelector('.pp-modal')).toBeNull();
    press(seats()[1]);
    press(buttonNamed(parent, 'Kick'));
    expect(onKick).toHaveBeenCalledWith('p1');
    vi.advanceTimersByTime(2000);
    expect(parent.querySelector('.pp-modal')).toBeNull();
    press(seats()[0]);
    expect(parent.querySelector('.pp-modal')?.textContent).toContain('Sam');
    lobby.render(room({ players: [player('p1', 'Priya', 'teal')] }));
    vi.advanceTimersByTime(2000);
    expect(parent.querySelector('.pp-modal')).toBeNull();
  });

  it('dims games by connected players and only starts one that fits', () => {
    const { lobby, onPick, onRefuse } = setup();
    lobby.render(room({ players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'teal'), player('p2', 'Jo', COLOR_IDS[2]!, { connected: false })] }));
    const card = (id: string): HTMLElement => lobby.el.querySelector<HTMLElement>(`.host-game[data-game="${id}"]`)!;
    expect(lobby.ready).toBe(2);
    expect(card('solo').dataset.fits).toBe('true');
    expect(card('crowd').dataset.fits).toBe('false');
    expect(card('duo').dataset.fits).toBe('true');
    press(card('crowd'));
    expect(onPick).not.toHaveBeenCalled();
    expect(onRefuse).toHaveBeenCalledTimes(1);
    expect(card('crowd').classList.contains('is-refused')).toBe(true);
    press(card('duo'));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]![0].id).toBe('duo');
  });

  it('gives the players the room when there is no library', () => {
    const { lobby } = setup([]);
    lobby.render(room());
    expect(lobby.el.dataset.library).toBe('no');
    expect(lobby.el.querySelector<HTMLElement>('.host-library')?.hidden).toBe(true);
  });
});

describe('host screen', () => {
  interface Harness {
    root: HTMLElement;
    rooms: Store<RoomSnapshot | null>;
    connection: Store<ConnectionState>;
    client: HostClientLike & { open: ReturnType<typeof vi.fn> };
    audio: HostAudioLike;
    roster(change: RosterChange): void;
    opened(result?: Partial<HostOpened>): Promise<void>;
    startGame: ReturnType<typeof vi.fn>;
    resumeGame: ReturnType<typeof vi.fn>;
    onExit: ReturnType<typeof vi.fn>;
    dispose(): void;
    layer(name: string): HTMLElement;
  }

  function mount(extra: Partial<HostOptions> = {}): Harness {
    const root = document.createElement('div');
    document.body.append(root);
    const rooms = new Store<RoomSnapshot | null>(null);
    const connection = new Store<ConnectionState>({ status: 'idle' });
    const rosterListeners = new Set<(change: RosterChange) => void>();
    let settle: ((result: HostOpened) => void) | null = null;
    const off = () => () => {};
    const client = {
      room: rooms,
      connection,
      code: null,
      open: vi.fn(
        () =>
          new Promise<HostOpened>((resolve) => {
            settle = resolve;
          }),
      ),
      kick: vi.fn(),
      setLocked: vi.fn(),
      setPhase: vi.fn(),
      setPaused: vi.fn(),
      setTheme: vi.fn(),
      addScores: vi.fn(),
      end: vi.fn(),
      send: vi.fn(),
      onPlayerMessage: off,
      onRoster: (listener: (change: RosterChange) => void) => {
        rosterListeners.add(listener);
        return () => rosterListeners.delete(listener);
      },
      onPlayerSession: off,
      onReconnected: off,
      onError: off,
      serverNow: () => 0,
      savedSession: null,
      dispose: vi.fn(),
    } as unknown as HostClientLike & { open: ReturnType<typeof vi.fn> };
    const audio = {
      unlock: vi.fn(() => Promise.resolve(true)),
      unlockOnGesture: vi.fn(() => () => {}),
      sfx: vi.fn(),
      music: vi.fn(),
      say: vi.fn(),
      stopSpeech: vi.fn(),
      canSpeak: false,
      setTheme: vi.fn(),
      setSfxVolume: vi.fn(),
      setMusicVolume: vi.fn(),
      sfxVolume: 1,
      musicVolume: 0.7,
      setMuted: vi.fn(),
      muted: false,
      dispose: vi.fn(),
    } as unknown as HostAudioLike;
    const startGame = vi.fn();
    const resumeGame = vi.fn(() => false);
    const onExit = vi.fn();
    const registry = createRegistry([
      { manifest: manifest('solo', 1, 12), load: () => Promise.reject(new Error('unused')) },
      { manifest: manifest('crowd', 5, 12), load: () => Promise.reject(new Error('unused')) },
    ]);
    const mounted = mountHost(root, { client, audio, registry, storage: memoryStorage(), origin: ORIGIN, demo: false, startGame, resumeGame, onExit, ...extra });
    return {
      root,
      rooms,
      connection,
      client,
      audio,
      roster: (change) => {
        for (const listener of [...rosterListeners]) listener(change);
      },
      async opened(result = {}) {
        const snapshot = result.room ?? room();
        rooms.set(snapshot);
        connection.set({ status: 'open' });
        settle?.({ code: snapshot.code, resumed: false, resumeFailed: false, ...result, room: snapshot });
        settle = null;
        await Promise.resolve();
        await Promise.resolve();
      },
      startGame,
      resumeGame,
      onExit,
      dispose: () => mounted.dispose(),
      layer: (name) => root.querySelector<HTMLElement>(`.host-layer[data-layer="${name}"]`)!,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('waits on the logo, then opens the lobby with music and the room code', async () => {
    const host = mount();
    expect(host.client.open).toHaveBeenCalledWith({ theme: 'cute', fresh: false });
    expect(host.layer('boot').hidden).toBe(false);
    expect(host.layer('lobby').hidden).toBe(true);
    await host.opened();
    expect(host.layer('boot').hidden).toBe(true);
    expect(host.layer('lobby').hidden).toBe(false);
    expect(host.layer('screen').hidden).toBe(true);
    expect(host.root.querySelector('.host-join__code')?.textContent).toBe('482 913');
    expect(host.audio.music).toHaveBeenCalledWith('bouncy');
    expect(host.client.setPhase).not.toHaveBeenCalled();
    expect(host.root.querySelectorAll('.host-game')).toHaveLength(2);
  });

  it('chimes for people who join or leave, but not for the room it walked into', async () => {
    const host = mount();
    host.roster({ type: 'joined', player: player('p0', 'Sam', 'cherry') });
    expect(host.audio.sfx).not.toHaveBeenCalled();
    await host.opened();
    host.roster({ type: 'joined', player: player('p2', 'Jo', COLOR_IDS[2]!) });
    expect(host.audio.sfx).toHaveBeenCalledWith('join', { color: expect.any(Number) });
    host.roster({ type: 'left', playerId: 'p1' });
    expect(host.audio.sfx).toHaveBeenCalledWith('leave', { color: expect.any(Number) });
  });

  it('hands a fitting pick to the runner with the shell, and gives the stage back after', async () => {
    const host = mount();
    await host.opened();
    press(host.root.querySelector('.host-game[data-game="crowd"]'));
    expect(host.startGame).not.toHaveBeenCalled();
    expect(host.audio.sfx).toHaveBeenCalledWith('error');
    press(host.root.querySelector('.host-game[data-game="solo"]'));
    expect(host.startGame).toHaveBeenCalledTimes(1);
    const [picked, shell] = host.startGame.mock.calls[0]! as [GameManifest, HostShell];
    expect(picked.id).toBe('solo');
    expect(shell.registry.get('solo')?.manifest).toBe(picked);
    expect(shell.room().code).toBe(CODE);
    expect(shell.opened.resumed).toBe(false);
    expect(shell.inLobby).toBe(true);

    shell.leaveLobby();
    expect(shell.inLobby).toBe(false);
    expect(host.layer('lobby').hidden).toBe(true);
    expect(host.layer('screen').hidden).toBe(false);
    shell.screen.append(document.createElement('p'));
    shell.stage.gameMount.append(document.createElement('canvas'));
    host.rooms.set(room({ phase: 'playing', game: { id: 'solo' } as RoomSnapshot['game'] }));
    shell.backToLobby();
    expect(shell.inLobby).toBe(true);
    expect(shell.screen.childElementCount).toBe(0);
    expect(shell.stage.gameMount.childElementCount).toBe(0);
    expect(host.layer('screen').hidden).toBe(true);
    expect(host.layer('lobby').hidden).toBe(false);
    expect(host.client.setPhase).toHaveBeenCalledWith('lobby');
  });

  it('offers a refreshed game to the runner and falls back to the lobby', async () => {
    const playing = room({ phase: 'playing', game: { id: 'solo' } as RoomSnapshot['game'] });
    const fallback = mount();
    await fallback.opened({ resumed: true, room: playing });
    expect(fallback.resumeGame).toHaveBeenCalledTimes(1);
    expect(fallback.layer('lobby').hidden).toBe(false);
    expect(fallback.client.setPhase).toHaveBeenCalledWith('lobby');
    fallback.dispose();

    const taken = mount({ resumeGame: vi.fn(() => true) });
    await taken.opened({ resumed: true, room: playing });
    expect(taken.layer('lobby').hidden).toBe(true);
    expect(taken.client.setPhase).not.toHaveBeenCalled();
    expect(taken.audio.music).not.toHaveBeenCalled();
  });

  it('says so when the saved room was gone', async () => {
    const host = mount();
    await host.opened({ resumeFailed: true });
    expect(host.root.querySelector('.pp-toast')?.textContent).toContain('New room');
    expect(host.resumeGame).not.toHaveBeenCalled();
  });

  it('shows Reconnecting only for a drop that lasts, and clears it on return', async () => {
    const host = mount();
    await host.opened();
    const notice = host.root.querySelector<HTMLElement>('.host-offline')!;
    host.connection.set({ status: 'reconnecting', attempt: 1 });
    vi.advanceTimersByTime(OFFLINE_NOTICE_MS - 1);
    expect(notice.hidden).toBe(true);
    host.connection.set({ status: 'open' });
    vi.advanceTimersByTime(OFFLINE_NOTICE_MS * 2);
    expect(notice.hidden).toBe(true);
    host.connection.set({ status: 'reconnecting', attempt: 1 });
    vi.advanceTimersByTime(OFFLINE_NOTICE_MS);
    expect(notice.hidden).toBe(false);
    host.connection.set({ status: 'open' });
    expect(notice.hidden).toBe(true);
  });

  it('offers a new room when the room has closed, and leaves when the host ended it', async () => {
    const host = mount();
    await host.opened();
    host.connection.set({ status: 'closed', reason: 'gone' });
    expect(host.root.querySelector('.pp-modal')?.textContent).toContain('Room closed');
    expect(host.onExit).not.toHaveBeenCalled();
    press(buttonNamed(host.root, 'New room'));
    expect(host.client.open).toHaveBeenLastCalledWith({ theme: 'cute', fresh: true });
    await host.opened({ room: room({ code: '111222', players: [] }) });
    expect(host.root.querySelector('.host-join__code')?.textContent).toBe('111 222');
    expect(host.root.querySelectorAll('.host-seat[data-player]')).toHaveLength(0);
    host.connection.set({ status: 'closed', reason: 'host-ended' });
    expect(host.onExit).toHaveBeenCalledTimes(1);
  });

  it('takes the room back from another tab on request', async () => {
    const host = mount();
    await host.opened();
    host.connection.set({ status: 'replaced' });
    press(buttonNamed(host.root, 'Use this tab'));
    expect(host.client.open).toHaveBeenLastCalledWith({ theme: 'cute', fresh: false });
  });

  it('has a sound button in the corner: off until the page is clicked, then a mute toggle that is remembered', async () => {
    let unlockNow: ((on: boolean) => void) | null = null;
    const storage = memoryStorage();
    const host = mount({ storage });
    const audio = host.audio as unknown as { unlock: ReturnType<typeof vi.fn>; setMuted: ReturnType<typeof vi.fn> };
    const sound = (): HTMLButtonElement => host.root.querySelector<HTMLButtonElement>('.host-sound')!;
    // The real browser holds the first unlock until a click; this fake answers at once.
    await Promise.resolve();
    expect(sound().getAttribute('aria-label')).toBe('Mute');
    sound().click();
    expect(audio.setMuted).toHaveBeenLastCalledWith(true);
    expect(sound().getAttribute('aria-label')).toBe('Sound on');
    expect(loadPrefs(storage).muted).toBe(true);
    host.dispose();

    // Muted last time, and the page not clicked yet: pressing it turns sound on.
    audio.unlock.mockImplementation(() => new Promise<boolean>((resolve) => (unlockNow = resolve)));
    const again = mount({ storage, audio: host.audio });
    expect(audio.setMuted).toHaveBeenLastCalledWith(true);
    const button = again.root.querySelector<HTMLButtonElement>('.host-sound')!;
    expect(button.getAttribute('aria-label')).toBe('Sound on');
    button.click();
    expect(audio.setMuted).toHaveBeenLastCalledWith(false);
    unlockNow!(true);
    await Promise.resolve();
    expect(button.getAttribute('aria-label')).toBe('Mute');
    again.dispose();
  });

  it('runs settings: theme, lock, and end only after a confirm', async () => {
    const host = mount();
    await host.opened();
    press(buttonNamed(host.root, 'Settings'));
    const panel = host.root.querySelector<HTMLElement>('.host-settings')!;
    press(buttonNamed(panel, 'Midnight'));
    expect(host.client.setTheme).toHaveBeenCalledWith('midnight');
    press(panel.querySelector('.pp-toggle'));
    expect(host.client.setLocked).toHaveBeenCalledWith(true);
    press(buttonNamed(panel, 'End session'));
    expect(host.client.end).not.toHaveBeenCalled();
    press(buttonNamed(host.root, 'End'));
    expect(host.client.end).toHaveBeenCalledTimes(1);
  });

  it('cleans up after itself', async () => {
    const host = mount();
    await host.opened();
    host.dispose();
    expect(host.root.childElementCount).toBe(0);
    expect(host.client.dispose).toHaveBeenCalled();
    expect(host.audio.dispose).toHaveBeenCalled();
  });
});

// The host screen (PLAN 5.2): opens or resumes the room, shows the lobby on the
// scaled stage, and keeps the big screen honest about its connection. Games are
// handed to the runner through runner.ts.

import '../design/index.ts';
import './host.css';

import { colorIndex } from '../../../shared/palette.ts';
import { LOBBY_STICK_ID, decodeAxis } from '../../../shared/protocol.ts';
import type { PlayerId, PlayerPublic, RelayTarget, RoomSnapshot } from '../../../shared/protocol.ts';
import type { ThemeId } from '../../../shared/theme.ts';
import { createHostAudio } from '../audio/index.ts';
import type { HostAudio } from '../audio/index.ts';
import { applyTheme, currentTheme, icon } from '../design/index.ts';
import { createHostClient, pageStorage, serverHttpUrl } from '../net/index.ts';
import type { ConnectionState, HostClient, HostOpened, StorageLike } from '../net/index.ts';
import { backdrop, button, h, modal, setUiSound, toast } from '../ui/index.ts';
import type { ModalHandle, ToastHandle, ToastOptions } from '../ui/index.ts';
import { createLobby } from './lobby.ts';
import type { Lobby, LobbyView } from './lobby.ts';
import type { GameRegistry } from '../sdk/types.ts';
import { demoRegistry } from './library.ts';
import { createLibraryScreen } from './library-screen.ts';
import type { LibraryScreen } from './library-screen.ts';
import * as runner from './runner.ts';
import { isFullscreen, loadPrefs, openSettings, savePrefs, setFullscreen } from './settings.ts';
import type { HostPrefs, SettingsPanel } from './settings.ts';
import { createHostStage } from './stage.ts';
import type { HostStage } from './stage.ts';

export type { HostStage } from './stage.ts';

/** The parts of the net layer's host client the host screen uses. */
export type HostClientLike = Pick<
  HostClient,
  | 'room'
  | 'connection'
  | 'code'
  | 'open'
  | 'kick'
  | 'setLocked'
  | 'setPhase'
  | 'setPaused'
  | 'setTheme'
  | 'addScores'
  | 'end'
  | 'send'
  | 'onPlayerMessage'
  | 'onRoster'
  | 'onPlayerSession'
  | 'onReconnected'
  | 'onError'
  | 'serverNow'
  | 'savedSession'
  | 'dispose'
>;

export type HostAudioLike = Omit<HostAudio, 'engine'>;

/** What the game runner is given. See runner.ts. */
export interface HostShell {
  readonly client: HostClientLike;
  readonly audio: HostAudioLike;
  /** The library the lobby shows. */
  readonly registry: GameRegistry;
  /** The host stage. A game's own stage goes in `stage.gameMount`. */
  readonly stage: HostStage;
  /** An empty full-stage layer above the game. Hidden while the lobby shows. */
  readonly screen: HTMLElement;
  /** How this page got its room. `resumeFailed`: a saved room was gone, so any checkpoint is void. */
  readonly opened: HostOpened;
  /** The latest room snapshot. */
  room(): RoomSnapshot;
  readonly inLobby: boolean;
  /** Hides the lobby and shows `screen`. */
  leaveLobby(): void;
  /**
   * Empties `screen` and `stage.gameMount`, shows the lobby, puts the room in
   * the lobby phase and starts the lobby music. The lobby opens on `view`:
   * the floor unless the host asked for the library.
   */
  backToLobby(view?: LobbyView): void;
  /** A toast on the stage. */
  toast(text: string, options?: ToastOptions): ToastHandle;
  openSettings(): void;
}

export interface HostOptions {
  /** An audio context already resumed inside the click that led here. */
  audioContext?: AudioContext;
  /** The session ended: leave the host screen. */
  onExit?: () => void;
  /** Show the planned library as placeholder cards. Default: the `?demo` flag. */
  demo?: boolean;
  /** The site's address for the join card. Default: the browser's, or the server's `publicUrl`. */
  origin?: string;
  // Stand-ins, for tests.
  client?: HostClientLike;
  audio?: HostAudioLike;
  registry?: GameRegistry;
  storage?: StorageLike | null;
  startGame?: typeof runner.startGame;
  resumeGame?: typeof runner.resumeGame;
}

/** How long the link may be down before the screen says so; shorter blips pass unseen. */
export const OFFLINE_NOTICE_MS = 700;

const LOBBY_MUSIC = 'bouncy';

async function publicOrigin(): Promise<string | null> {
  try {
    const response = await fetch(serverHttpUrl());
    const health = (await response.json()) as { publicUrl?: unknown };
    return typeof health.publicUrl === 'string' && health.publicUrl !== '' ? health.publicUrl : null;
  } catch {
    return null;
  }
}

export function mountHost(root: HTMLElement, options: HostOptions = {}): { dispose(): void } {
  root.classList.add('host-root', 'pp-backdrop');
  root.append(backdrop());
  const stage = createHostStage(root);

  // --- Sound ---
  const storage = options.storage;
  let prefs: HostPrefs = loadPrefs(storage);
  const audio: HostAudioLike = options.audio ?? createHostAudio(options.audioContext ? { context: options.audioContext } : {});
  audio.setSfxVolume(prefs.sfx);
  audio.setMusicVolume(prefs.music);
  audio.setMuted(prefs.muted);
  const stopUnlock = audio.unlockOnGesture();
  setUiSound((sound) => audio.sfx(sound === 'toggle' ? 'select' : sound === 'pop' ? 'toast' : 'tap'));

  const client: HostClientLike = options.client ?? createHostClient();
  const cleanup: (() => void)[] = [stopUnlock];

  // The sound button in the corner. Browsers keep sound off until the page is
  // clicked (Start a game counts; a refresh does not), so until then it shows off.
  let unlocked = false;
  const soundButton = button({ icon: 'mute', variant: 'soft', size: 's', ariaLabel: 'Sound on', onPress: () => setMuted(unlocked ? !prefs.muted : false) });
  soundButton.classList.add('host-sound');
  stage.el.append(soundButton);
  const showSound = (): void => {
    const on = unlocked && !prefs.muted;
    soundButton.replaceChildren(icon(on ? 'sound' : 'mute'));
    soundButton.setAttribute('aria-label', on ? 'Mute' : 'Sound on');
  };
  const setMuted = (muted: boolean): void => {
    prefs = { ...prefs, muted };
    audio.setMuted(muted);
    savePrefs(prefs, storage);
    showSound();
  };
  const unlockEvents = ['pointerdown', 'keydown'];
  const stopWatching = (): void => {
    for (const e of unlockEvents) document.removeEventListener(e, tryUnlock, { capture: true });
  };
  const onUnlock = (on: boolean): void => {
    if (!on || unlocked) return;
    unlocked = true;
    stopWatching();
    showSound();
  };
  const tryUnlock = (): void => void audio.unlock().then(onUnlock);
  for (const e of unlockEvents) document.addEventListener(e, tryUnlock, { capture: true, passive: true });
  cleanup.push(stopWatching);
  void audio.unlock().then(onUnlock);

  // --- Layers: boot (before the room exists), lobby, runner screen, connection notice ---
  const boot = stage.layer('boot');
  boot.append(h('div', { class: 'host-boot' }, h('div', { class: 'host-logo host-logo--big' }, 'Pocketpad'), dots()));
  const lobbyLayer = stage.layer('lobby');
  lobbyLayer.hidden = true;
  const screen = stage.layer('screen');
  screen.hidden = true;
  const notice = h('div', { class: 'host-offline', role: 'status', hidden: true }, 'Reconnecting', dots());
  stage.el.append(notice);

  let disposed = false;
  let opened: HostOpened | null = null;
  /** False while a room is being opened, so the people already in it do not chime in again. */
  let live = false;
  let inLobby = false;
  let lastRoom: RoomSnapshot | null = null;
  let appliedTheme: ThemeId | null = null;
  let lobby: Lobby | null = null;
  /** The library screen, over the lobby when it is open (library-screen.ts). */
  let library: LibraryScreen | null = null;
  let settings: SettingsPanel | null = null;
  let blocker: ModalHandle | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let origin = options.origin ?? location.origin;

  const demo = options.demo ?? new URLSearchParams(location.search).has('demo');
  const registered = options.registry ?? runner.registry;
  const registry = demo ? demoRegistry(registered) : registered;

  const shell: HostShell = {
    client,
    audio,
    registry,
    stage,
    screen,
    get opened() {
      if (!opened) throw new Error('The host has no room yet');
      return opened;
    },
    room() {
      const room = client.room.get();
      if (!room) throw new Error('The host has no room yet');
      return room;
    },
    get inLobby() {
      return inLobby;
    },
    leaveLobby() {
      inLobby = false;
      // The playground stops the moment a game takes the screen.
      lobby?.setActive(false);
      settings?.close();
      boot.hidden = true;
      lobbyLayer.hidden = true;
      screen.hidden = false;
    },
    backToLobby(view = 'floor') {
      screen.textContent = '';
      screen.hidden = true;
      stage.gameMount.textContent = '';
      lobby?.setView(view);
      showLobby();
      if (client.room.get()?.phase !== 'lobby') client.setPhase('lobby');
    },
    toast: (text, toastOptions = {}) => toast(text, { ...toastOptions, parent: stage.el }),
    openSettings: () => showSettings(),
  };
  // In development the shell is reachable from the console, for poking at a live room.
  if (import.meta.env?.DEV) (window as unknown as { __pocketpad?: HostShell }).__pocketpad = shell;
  const startGame = options.startGame ?? runner.startGame;
  const resumeGame = options.resumeGame ?? runner.resumeGame;

  function showLobby(): void {
    inLobby = true;
    boot.hidden = true;
    lobbyLayer.hidden = false;
    lobby?.setActive(true);
    // The library opened, or stayed open, while the lobby was hidden: its scroll and focus go back now it shows.
    if (library?.isOpen) library.restore();
    else if (library) focusGames();
    audio.music(LOBBY_MUSIC);
  }

  function ensureLobby(): Lobby {
    if (lobby) return lobby;
    const entries = registry.list().map((entry) => entry.manifest);
    if (entries.length > 0) {
      library = createLibraryScreen({
        entries,
        onPick: (entry) => startGame(entry, shell),
        onRefuse: () => audio.sfx('error'),
        // The lobby's view says which shows: the library screen, or the floor.
        onClose: () => lobby?.setView('floor'),
        onOpen: () => lobby?.setView('library'),
        active: () => inLobby && !stage.el.querySelector(':scope > .pp-scrim'),
        origin,
        storage: storage === undefined ? pageStorage() : storage,
      });
    }
    // The games live on the library screen, which shows for the lobby's library view.
    lobby = createLobby({
      overlayParent: stage.el,
      entries: [],
      origin,
      onKick: (playerId) => client.kick(playerId),
      onPick: (entry) => startGame(entry, shell),
      onRefuse: () => audio.sfx('error'),
      onSettings: () => showSettings(),
      onFullscreen: () => void setFullscreen(!isFullscreen()),
      sfx: (name, sfxOptions) => audio.sfx(name, sfxOptions),
      onFloor: (running) => {
        floorRunning = running;
        tellSticks('*');
      },
      onView: library ? (view) => (view === 'library' ? openLibrary() : closeLibrary()) : undefined,
    });
    lobbyLayer.append(lobby.el);
    if (library) lobbyLayer.append(library.el);
    if (inLobby) lobby.setActive(true);
    // In development the lobby (and its playground) is reachable from the console too.
    if (import.meta.env?.DEV) (window as unknown as { __pocketpadLobby?: Lobby }).__pocketpadLobby = lobby;
    return lobby;
  }

  function openLibrary(): void {
    if (!library || !lobby || library.isOpen) return;
    lobby.el.hidden = true;
    library.open();
  }

  function closeLibrary(): void {
    if (!library || !lobby || !library.isOpen) return;
    library.close();
    lobby.el.hidden = false;
    focusGames();
  }

  function focusGames(): void {
    lobby?.el.querySelector<HTMLElement>('.host-games')?.focus({ preventScroll: true });
  }

  function showSettings(): void {
    const room = client.room.get();
    if (!room || settings) return;
    settings = openSettings(
      stage.el,
      { theme: room.theme, locked: room.locked, prefs },
      {
        onTheme: (theme) => client.setTheme(theme),
        onLock: (locked) => client.setLocked(locked),
        onPrefs: (next, changed) => {
          prefs = next;
          audio.setMusicVolume(prefs.music);
          audio.setSfxVolume(prefs.sfx);
          savePrefs(prefs, storage);
          if (changed === 'sfx') audio.sfx('select');
        },
        onEnd: () => client.end(),
        onClose: () => {
          settings = null;
        },
      },
    );
  }

  // --- Room ---
  function onRoom(room: RoomSnapshot): void {
    lastRoom = room;
    const restyle = room.theme !== appliedTheme && library !== null;
    if (room.theme !== appliedTheme) {
      appliedTheme = room.theme;
      applyTheme(room.theme);
      audio.setTheme(room.theme);
    }
    ensureLobby().render(room);
    // Card art is drawn in the theme's colours: it is painted again for the new one.
    if (restyle) library?.restyle();
    library?.render(room);
    settings?.sync(room);
  }
  cleanup.push(
    client.room.subscribe((room) => {
      if (room) onRoom(room);
    }),
  );

  // The phones grey their lobby stick while the floor is stopped (the library is
  // open, or a game has the screen), so nobody steers an avatar nobody can see.
  // It goes as a patch to the stick's own part id, which a controller screen
  // never has: a page that does not know it ignores it.
  let floorRunning: boolean | null = null;
  const stickSessions = new Map<PlayerId, number>();
  function tellSticks(to: RelayTarget): void {
    if (floorRunning !== null) client.send(to, ['p', LOBBY_STICK_ID, { disabled: !floorRunning }, 0]);
  }
  cleanup.push(
    client.room.subscribe((room) => {
      if (!room) return;
      // A phone that joins, reloads or comes back hears where the floor is.
      for (const player of room.players) {
        if (!player.connected || stickSessions.get(player.id) === player.session) continue;
        stickSessions.set(player.id, player.session);
        tellSticks(player.id);
      }
    }),
  );

  // The phones' lobby sticks (PLAN 5.4), relayed as ordinary continuous input.
  cleanup.push(
    client.onPlayerMessage((from, payload) => {
      if (payload[0] !== 'a' || payload[1] !== LOBBY_STICK_ID) return;
      const x = payload[2];
      const y = payload[3];
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return;
      lobby?.input(from, decodeAxis(x), decodeAxis(y));
    }),
  );

  function previous(playerId: string): PlayerPublic | undefined {
    return lastRoom?.players.find((p) => p.id === playerId);
  }
  cleanup.push(
    client.onRoster((change) => {
      if (!live) return;
      if (change.type === 'joined') audio.sfx('join', { color: colorIndex(change.player.avatar.color) });
      if (change.type === 'left') {
        const gone = previous(change.playerId);
        audio.sfx('leave', gone ? { color: colorIndex(gone.avatar.color) } : {});
      }
    }),
  );

  // --- Connection ---
  function block(title: string, actions: HTMLElement[]): void {
    blocker?.close();
    settings?.close();
    blocker = modal({ title, parent: stage.el, dismissable: false, actions });
  }

  function onConnection(state: ConnectionState): void {
    clearTimeout(noticeTimer);
    // While the link is down no phone's let-go can reach us, so every stick is
    // centred. Phones send what they still hold after their own reconnect, and
    // (through the controller runtime) when the room reports the big screen
    // back; a blip too short for the server to notice reports nothing, so a
    // stick held through it counts again at its next move.
    if (state.status !== 'open') lobby?.clearInput();
    if (state.status === 'reconnecting') {
      noticeTimer = setTimeout(() => {
        notice.hidden = false;
      }, OFFLINE_NOTICE_MS);
      return;
    }
    notice.hidden = true;
    switch (state.status) {
      case 'open':
        blocker?.close();
        blocker = null;
        // Anything said about the floor while the link was down is said again.
        tellSticks('*');
        break;
      case 'replaced':
        block('Open in another tab', [button({ label: 'Use this tab', onPress: () => void open(false) })]);
        break;
      case 'stale':
        block('Update ready', [button({ label: 'Reload', onPress: () => location.reload() })]);
        break;
      case 'closed':
        if (state.reason === 'host-ended') {
          options.onExit?.();
          break;
        }
        block('Room closed', [
          button({ label: 'Exit', variant: 'soft', onPress: () => options.onExit?.() }),
          button({ label: 'New room', onPress: () => void open(true) }),
        ]);
        break;
      default:
        break;
    }
  }
  cleanup.push(client.connection.subscribe(onConnection));

  async function open(fresh: boolean): Promise<void> {
    live = false;
    blocker?.close();
    blocker = null;
    let result: HostOpened;
    try {
      result = await client.open({ theme: lastRoom?.theme ?? currentTheme(), fresh });
    } catch {
      // Stopped or stale: the connection state has already put up the right screen.
      return;
    }
    if (disposed) return;
    opened = result;
    live = true;
    onRoom(result.room);
    if (result.resumeFailed) shell.toast('New room', { icon: 'tv' });
    const midGame = result.room.phase !== 'lobby' && result.room.game !== null;
    if (midGame && resumeGame(result.room.game!, shell)) return;
    showLobby();
    if (result.room.phase !== 'lobby') client.setPhase('lobby');
  }
  void open(false);

  if (options.origin === undefined) {
    void publicOrigin().then((site) => {
      if (!site || disposed) return;
      origin = site;
      lobby?.setOrigin(site);
      library?.setOrigin(site);
    });
  }

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(noticeTimer);
      for (const stop of cleanup) stop();
      settings?.close();
      blocker?.close();
      runner.stopGame();
      library?.dispose();
      lobby?.dispose();
      setUiSound(() => {});
      client.dispose();
      audio.dispose();
      stage.dispose();
      root.classList.remove('host-root', 'pp-backdrop');
      root.textContent = '';
    },
  };
}

function dots(): HTMLElement {
  return h('span', { class: 'host-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
}

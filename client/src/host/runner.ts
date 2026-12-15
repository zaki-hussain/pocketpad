// The game runner (PLAN 3.3 – 3.5): everything on the big screen between picking
// a card in the library and coming back to it.
//
//   pick ─► how to play ─► 3-2-1-GO ─► the game ─► podium ─► leaderboard ─► again, or the library
//
// A game only fills the middle step. The runner owns the room's phases, Ready,
// the countdown, pause, results and the session scores, and gives the game's
// `GameSession` (sdk/session.ts) the services it needs: theme tokens, avatars,
// sound and the HUD. A utility such as Timer skips everything but the middle.
//
// The lobby shell (index.ts) reaches the runner through three functions:
// `startGame`, `resumeGame` after a page refresh, and `stopGame` when the host
// screen goes away. What the runner is given is the `HostShell`.

import './runner.css';

import type { ControllerScreen } from '../../../shared/controller.ts';
import type { GameRef, PlayerId, RoomSnapshot } from '../../../shared/protocol.ts';
import type { GameResult, ScoreDelta } from '../../../shared/scoring.ts';
import type { ThemeTokens } from '../../../shared/theme.ts';
import { isMusicMood, isSfxName } from '../audio/index.ts';
import { drawAvatar } from '../avatar/index.ts';
import { themeTokens } from '../design/index.ts';
import { games } from '../games/index.ts';
import { pageStorage } from '../net/index.ts';
import { CheckpointStore, availability, resolveOptions } from '../sdk/game.ts';
import { ControllerDeck } from '../sdk/runtime.ts';
import { GameSession } from '../sdk/session.ts';
import { browserFrames, createStage } from '../sdk/stage.ts';
import type {
  AnyGameDefinition,
  FrameSource,
  GameManifest,
  GameOptions,
  GameRegistry,
  GameServices,
  OptionValue,
  SavedCheckpoint,
  SessionOutcome,
  Stage,
} from '../sdk/types.ts';
import { confetti, h } from '../ui/index.ts';
import { createHud } from './hud.ts';
import type { HostShell } from './index.ts';
import type { LobbyView } from './lobby.ts';
import { countdownScreen, introScreen, leaderboardScreen, loadingScreen, pauseScreen, resultsScreen } from './screens.ts';
import type { CountdownScreen, IntroScreen, LeaderRow, PauseScreen, ResultGroup, Screen, ScreenPlayer } from './screens.ts';

/** The library, in the order the cards are shown. */
export const registry: GameRegistry = games;

// ---------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------

/** Gap between 3, 2, 1 and GO. */
export const COUNT_BEAT_MS = 900;
/** Breath before the 3, so phones have the `goAt` before the first beat. */
export const COUNT_LEAD_MS = 500;
/** From "start" to GO. */
export const COUNTDOWN_MS = COUNT_LEAD_MS + 3 * COUNT_BEAT_MS;
/** How long GO stays up over the game. */
export const GO_SHOW_MS = 900;
/** Everyone is ready: a beat to see the last tick land before the countdown. */
export const ALL_READY_MS = 700;
/** Longest wait for the server to confirm a phase before carrying on anyway. */
const PHASE_WAIT_MS = 2000;

const RESULTS_MUSIC = 'bouncy';
/** Music for a game whose manifest names none. */
const DEFAULT_GAME_MUSIC = 'action';

// ---------------------------------------------------------------------------
// What the browser provides, replaceable in tests
// ---------------------------------------------------------------------------

export type RunnerStage = Stage & { destroy(): void };

export interface RunnerDeps {
  createStage(mount: HTMLElement): RunnerStage;
  frames(): FrameSource;
  checkpoints(): CheckpointStore;
}

const browserDeps: RunnerDeps = {
  createStage: (mount) => createStage(mount),
  frames: () => browserFrames(),
  checkpoints: () => new CheckpointStore(pageStorage()),
};
let deps: RunnerDeps = browserDeps;

/** Swaps the stage, frame source or checkpoint store. Null puts the browser's back. For tests. */
export function configureRunner(overrides: Partial<RunnerDeps> | null): void {
  stopGame();
  deps = overrides ? { ...browserDeps, ...overrides } : browserDeps;
}

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

/**
 *   idle         the lobby is showing
 *   loading      fetching the game's code, or waiting for the room between two games
 *   intro        how to play: phones practise and press Ready
 *   countdown    3-2-1
 *   playing      the game
 *   paused       the host's pause screen
 *   results      the podium
 *   leaderboard  session standings
 */
export type RunnerState = 'idle' | 'loading' | 'intro' | 'countdown' | 'playing' | 'paused' | 'results' | 'leaderboard';

interface BeginOptions {
  chosen?: Readonly<GameOptions>;
  resume?: SavedCheckpoint;
  /** After a refresh: straight to a fresh countdown instead of how-to-play. */
  into?: 'intro' | 'countdown';
}

function sameOptions(a: Readonly<GameOptions>, b: Readonly<GameOptions>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true;
}

export class Runner {
  state: RunnerState = 'idle';
  manifest: GameManifest | null = null;
  session: GameSession | null = null;

  readonly shell: HostShell;
  private game: AnyGameDefinition | null = null;
  private stage: RunnerStage | null = null;
  private chosen: GameOptions = {};
  /** Goes up whenever what is on screen is abandoned, so late callbacks know to do nothing. */
  private run = 0;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly offs: (() => void)[] = [];
  private roomWait: (() => void) | null = null;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;

  private hudMount: HTMLElement | null = null;
  private viewMount: HTMLElement | null = null;
  private main: Screen | null = null;
  private overlay: Screen | null = null;
  private intro: IntroScreen | null = null;
  private pauseView: PauseScreen | null = null;
  private leaderRows: LeaderRow[] = [];
  /** The phones' placings when the results came back after a refresh, with no session to send them. */
  private resultsDeck: ControllerDeck | null = null;

  /** The pause came from the TV's tab going into the background: it lifts when the tab is back. */
  private hiddenPause = false;

  private themeFor: string | null = null;
  private themeValue: ThemeTokens | null = null;

  constructor(shell: HostShell) {
    this.shell = shell;
    const onKey = (event: KeyboardEvent): void => this.onKey(event);
    const onVisibility = (): void => this.pauseIfHidden();
    window.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVisibility);
    this.offs.push(
      () => window.removeEventListener('keydown', onKey),
      () => document.removeEventListener('visibilitychange', onVisibility),
      shell.client.room.subscribe((room) => {
        if (room) this.onRoom(room);
      }),
      shell.client.connection.subscribe((state) => {
        // The room has gone (ended elsewhere, timed out, or the server lost it):
        // there is nothing to come back to, so drop the game and its checkpoint.
        if (state.status === 'closed' && this.state !== 'idle') this.abandon();
      }),
    );
  }

  get ref(): GameRef {
    const manifest = this.manifest!;
    return { id: manifest.id, name: manifest.name };
  }

  // -------------------------------------------------------------------------
  // Starting
  // -------------------------------------------------------------------------

  async begin(manifest: GameManifest, options: BeginOptions = {}): Promise<void> {
    const run = ++this.run;
    this.clearTimers();
    this.manifest = manifest;
    this.chosen = { ...(options.chosen ?? {}) };
    this.state = 'loading';
    this.shell.leaveLobby();
    this.mount();
    this.show(loadingScreen(manifest.name));

    let game: AnyGameDefinition;
    try {
      game = await this.shell.registry.load(manifest.id);
    } catch (error) {
      if (run !== this.run) return;
      console.warn(`Could not load "${manifest.id}"`, error);
      this.shell.toast('Coming soon', { icon: 'clock' });
      this.exit('library');
      return;
    }
    if (run !== this.run) return;
    this.game = game;
    if (!this.makeSession(options.resume)) return;
    this.chosen = { ...this.session!.options };
    // The game ended as it was built: a refresh after its last round, with
    // nothing left to play. No how-to, no countdown: the results follow at once.
    if (this.session!.outcome) return;

    if (manifest.utility) {
      // Not a game: no intro, no countdown. It is simply on.
      this.show(null);
      this.shell.client.setPhase('playing', this.ref);
      this.state = 'playing';
      this.session!.start();
      this.pauseIfHidden();
      return;
    }
    if (options.into === 'countdown') this.countdown();
    else this.showIntro();
  }

  private mount(): void {
    if (this.viewMount?.isConnected && this.hudMount?.isConnected) {
      this.hudMount.hidden = false;
      return;
    }
    this.hudMount?.remove();
    this.viewMount?.remove();
    this.hudMount = h('div', { class: 'run-hud-mount' });
    this.viewMount = h('div', { class: 'run-views' });
    this.shell.screen.append(this.hudMount, this.viewMount);
  }

  private theme(): ThemeTokens {
    const id = document.documentElement.dataset.theme ?? '';
    if (!this.themeValue || this.themeFor !== id) {
      this.themeFor = id;
      this.themeValue = themeTokens();
    }
    return this.themeValue;
  }

  private services(): GameServices {
    const audio = this.shell.audio;
    return {
      theme: () => this.theme(),
      drawAvatar: (g, avatar, x, y, size, options) => drawAvatar(g, avatar, x, y, size, options),
      audio: {
        sfx: (name, options) => {
          if (isSfxName(name)) audio.sfx(name, options);
        },
        music: (mood) => {
          if (mood === null || isMusicMood(mood)) audio.music(mood);
        },
        say: (text) => audio.say(text),
      },
      hud: (env) => createHud(this.hudMount!, env),
    };
  }

  /** Builds the session for the current game and options. False (and back to the lobby) if it cannot be built. */
  private makeSession(resume?: SavedCheckpoint): boolean {
    const game = this.game!;
    try {
      this.stage ??= deps.createStage(this.shell.stage.gameMount);
      const session: GameSession = new GameSession({
        game,
        link: this.shell.client,
        stage: this.stage,
        frames: deps.frames(),
        services: this.services(),
        options: this.chosen,
        resume: resume ?? null,
        checkpoints: deps.checkpoints(),
        // Mistakes in game code stop the game while developing; at a party they are logged and skipped.
        strict: import.meta.env?.DEV === true,
        onEnd: (outcome) => this.ended(session, outcome),
      });
      this.session = session;
      return true;
    } catch (error) {
      console.error(`Game "${game.manifest.id}" could not start`, error);
      this.shell.toast('Game stopped', { tone: 'bad' });
      this.exit('library');
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // How to play
  // -------------------------------------------------------------------------

  private showIntro(): void {
    const manifest = this.manifest!;
    const session = this.session!;
    this.state = 'intro';
    this.shell.client.setPhase('intro', this.ref);
    const intro = introScreen({
      manifest,
      values: this.chosen,
      playerCount: session.players.length,
      screen: session.players[0] ? session.ctx.controller.get(session.players[0]) : null,
      onOption: (id, value) => this.setOption(id, value),
      onStart: () => this.countdown(),
      onBack: () => this.exit('library'),
    });
    this.intro = intro;
    this.show(intro);
    this.drawIntro();
  }

  private setOption(id: string, value: OptionValue): void {
    this.chosen = { ...this.chosen, [id]: value };
    // Kept with the game's saved record, so a host refresh on this screen keeps the choice.
    const code = this.shell.client.room.get()?.code;
    const manifest = this.manifest;
    if (!code || !manifest) return;
    const store = deps.checkpoints();
    const saved = store.load(code);
    if (saved && saved.gameId === manifest.id) store.save({ ...saved, options: { ...saved.options, [id]: value } });
  }

  private drawIntro(): void {
    const session = this.session;
    const manifest = this.manifest;
    if (this.state !== 'intro' || !this.intro || !session || !manifest) return;
    const room = this.shell.client.room.get();
    const ready = new Set(room?.phase === 'intro' ? room.players.filter((p) => p.ready).map((p) => p.id) : []);
    this.intro.setPlayers(session.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, connected: p.connected, ready: ready.has(p.id) })));
    this.intro.setStartable(session.players.length >= manifest.minPlayers);

    // Everyone who is here has pressed Ready: go, after a beat. Sleeping phones do not hold the room up.
    const here = session.players.filter((p) => p.connected);
    const allReady = here.length >= Math.max(1, manifest.minPlayers) && here.every((p) => ready.has(p.id));
    if (allReady && this.readyTimer === null) {
      this.readyTimer = this.after(ALL_READY_MS, () => {
        this.readyTimer = null;
        if (this.state === 'intro') this.countdown();
      });
    } else if (!allReady && this.readyTimer !== null) {
      this.cancel(this.readyTimer);
      this.readyTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // Countdown
  // -------------------------------------------------------------------------

  private countdown(): void {
    if (this.state !== 'intro' && this.state !== 'loading') return;
    const manifest = this.manifest!;
    if (this.readyTimer !== null) {
      this.cancel(this.readyTimer);
      this.readyTimer = null;
    }
    // The host changed an option on the intro screen: the game has to be built
    // again with it. The phones keep their controllers; the new game re-sends them.
    const current = this.session!;
    if (!current.resumed && !sameOptions(resolveOptions(manifest, current.players.length, this.chosen), current.options)) {
      this.session = null;
      current.destroy({ keepControllers: true });
      if (!this.makeSession()) return;
    }
    const session = this.session!;
    const client = this.shell.client;
    const audio = this.shell.audio;

    this.state = 'countdown';
    this.intro = null;
    this.show(null);
    const goAt = client.serverNow() + COUNTDOWN_MS;
    client.setPhase('countdown', this.ref, goAt);
    audio.music(null);
    const count: CountdownScreen = countdownScreen();
    this.setOverlay(count);
    // The world as it will be at GO, so everyone can find themselves during the count.
    session.renderNow();

    ([3, 2, 1] as const).forEach((n) => {
      this.at(goAt - n * COUNT_BEAT_MS, () => {
        count.beat(String(n));
        audio.sfx(`countdown-${n}`);
      });
    });
    this.at(goAt, () => {
      // The game may have ended during the count (its results are up): no GO over them.
      if (this.session !== session || this.state !== 'countdown' || session.outcome) return;
      count.beat('GO');
      audio.sfx('countdown-go');
      // Confetti starts a game; a game carrying on after a refresh just goes, with nothing drifting over it.
      if (!session.resumed) confetti({ parent: this.shell.stage.el, count: 180, origin: { x: 0.5, y: 0.42 } });
      client.setPhase('playing', this.ref);
      this.state = 'playing';
      if (!manifest.music) audio.music(DEFAULT_GAME_MUSIC);
      session.start();
      this.after(GO_SHOW_MS, () => {
        if (this.overlay === count) this.setOverlay(null);
      });
      this.pauseIfHidden();
    });
  }

  // -------------------------------------------------------------------------
  // Pause
  // -------------------------------------------------------------------------

  /**
   * A TV tab in the background gets no frames, so the game clock stands still
   * while phones go on sending: every tap would land at one instant. The game
   * pauses as the pause button does, and carries on when the tab is back (a
   * pause the host made stays).
   */
  private pauseIfHidden(): void {
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (hidden && this.state === 'playing') {
      this.pause();
      this.hiddenPause = (this.state as RunnerState) === 'paused';
    } else if (!hidden && this.hiddenPause) {
      this.hiddenPause = false;
      this.resume();
    }
  }

  pause(): void {
    if (this.state !== 'playing' || !this.session) return;
    this.state = 'paused';
    this.session.setPaused(true);
    this.shell.client.setPaused(true);
    this.shell.audio.sfx('pause');
    const view = pauseScreen({
      overlayParent: this.shell.stage.el,
      onResume: () => this.resume(),
      onQuit: () => this.exit('library'),
      onKick: (playerId) => this.shell.client.kick(playerId),
    });
    this.pauseView = view;
    this.setOverlay(view);
    this.drawPause();
  }

  resume(): void {
    if (this.state !== 'paused' || !this.session) return;
    this.hiddenPause = false;
    this.state = 'playing';
    this.pauseView = null;
    this.setOverlay(null);
    this.session.setPaused(false);
    this.shell.client.setPaused(false);
    this.shell.audio.sfx('resume');
  }

  private drawPause(): void {
    const room = this.shell.client.room.get();
    if (!this.pauseView || !room) return;
    this.pauseView.setPlayers(room.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, connected: p.connected })));
  }

  // -------------------------------------------------------------------------
  // The end of a game
  // -------------------------------------------------------------------------

  private ended(session: GameSession, outcome: SessionOutcome): void {
    if (session !== this.session) return;
    const manifest = this.manifest!;
    if (outcome.type === 'aborted') {
      this.shell.toast(outcome.reason === 'too-few-players' ? 'Not enough players' : 'Game stopped', { tone: 'warn' });
      this.exit();
      return;
    }
    if (manifest.utility) {
      this.exit();
      return;
    }

    const client = this.shell.client;
    this.showResults(outcome.result, outcome.deltas, false, {
      set: (ids, screen) => session.ctx.controller.set(ids, screen),
      buzz: (ids) => session.ctx.controller.buzz(ids, 'win'),
    });
    client.addScores(outcome.deltas);
    client.setPhase('results', this.ref);
    // Kept while the results are up, so a refresh comes back to the podium. The
    // session forgets it when it is dropped (play again, the library).
    const room = client.room.get();
    if (room) {
      deps.checkpoints().save({
        v: 1,
        code: room.code,
        gameId: manifest.id,
        options: { ...session.options },
        players: session.players.map((p) => p.id),
        state: null,
        savedAt: client.serverNow(),
        results: { result: outcome.result, deltas: outcome.deltas },
      });
    }
  }

  /**
   * The page was refreshed while the results were up: the podium again, from
   * what was saved. The scores are already in the room. The phones' placings
   * came from the page before, so a deck of the runner's own sends them again,
   * and takes them off when the room moves on.
   */
  resumeResults(manifest: GameManifest, saved: SavedCheckpoint, results: NonNullable<SavedCheckpoint['results']>): void {
    this.run += 1;
    this.clearTimers();
    this.manifest = manifest;
    this.chosen = { ...saved.options };
    this.shell.leaveLobby();
    this.mount();
    const client = this.shell.client;
    const deck = new ControllerDeck(client, (Math.floor(client.serverNow() / 1000) % 10_000_000) * 100 + 50, false);
    deck.setFrozen(false);
    this.resultsDeck = deck;
    this.showResults(results.result, results.deltas, true, {
      set: (ids, screen) => deck.set(ids, screen),
      buzz: (ids) => deck.buzz(ids, 'win'),
    });
  }

  /**
   * The podium, the phones' placings, and the standings for the leaderboard.
   * `applied`: the deltas are already in the room's scores (after a refresh).
   */
  private showResults(
    result: GameResult,
    deltas: readonly ScoreDelta[],
    applied: boolean,
    phones: { set(ids: PlayerId[], screen: ControllerScreen): void; buzz(ids: PlayerId[]): void },
  ): void {
    const manifest = this.manifest!;
    const audio = this.shell.audio;
    // Whatever was still to come (the countdown's beats and GO, an all-ready start) is off.
    this.clearTimers();
    const room = this.shell.room();
    const byId = new Map(room.players.map((p) => [p.id, p]));
    const delta = new Map(deltas.map((d) => [d.playerId, d]));
    const person = (id: PlayerId): ScreenPlayer | null => {
      const p = byId.get(id);
      return p ? { id: p.id, name: p.name, avatar: p.avatar, connected: p.connected } : null;
    };

    // Standings before and after, worked out here so the board does not wait for the server's echo.
    this.leaderRows = room.players.map((p) => {
      const d = delta.get(p.id);
      const points = d?.points ?? 0;
      const won = d?.win ? 1 : 0;
      const before = applied ? p.score - points : p.score;
      return {
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
        before,
        after: before + points,
        wins: applied ? p.wins : p.wins + won,
        order: p.joinOrder,
      };
    });

    const groups: ResultGroup[] = [];
    result.placements.forEach((ids) => {
      const players = ids.map(person).filter((p): p is ScreenPlayer => p !== null);
      if (players.length === 0) return;
      const place = groups.length + 1;
      const points = delta.get(ids[0]!)?.points ?? 0;
      groups.push({ place, players, points });
      // Each phone shows its own placing; the session re-sends it if the phone drops and returns.
      const here = players.map((p) => p.id);
      try {
        phones.set(here, {
          template: 'message',
          status: { type: 'status', id: 'result', place, text: `+${points}`, tone: place === 1 ? 'good' : 'neutral', ...(place === 1 ? { icon: 'trophy' as const } : {}) },
        });
        if (place === 1) phones.buzz(here);
      } catch (error) {
        console.warn('Could not send results to the phones', error);
      }
    });
    const awards = (result.awards ?? []).flatMap((award) => {
      const player = person(award.playerId);
      return player ? [{ ...award, player }] : [];
    });

    this.state = 'results';
    // The game is over: its last frame and its HUD make way for the podium.
    this.stage?.reset();
    if (this.hudMount) this.hudMount.hidden = true;
    this.pauseView = null;
    this.setOverlay(null);
    audio.sfx('round-end');
    audio.music(RESULTS_MUSIC);
    this.show(
      resultsScreen({
        title: manifest.name,
        groups,
        awards,
        onLand: (place) => {
          if (place === 1) {
            audio.sfx('win');
            confetti({ parent: this.shell.stage.el, count: 220, origin: { x: 0.5, y: 0.35 } });
          } else {
            audio.sfx('score');
          }
        },
        onNext: () => this.showLeaderboard(),
      }),
    );
  }

  private showLeaderboard(): void {
    if (this.state !== 'results') return;
    this.state = 'leaderboard';
    this.show(
      leaderboardScreen({
        rows: this.leaderRows,
        onShuffle: () => this.shell.audio.sfx('whoosh'),
        onAgain: () => this.playAgain(),
        onLibrary: () => this.exit('library'),
      }),
    );
  }

  /**
   * The same game again. The room passes through the lobby phase first, which is
   * what turns the people who joined mid-game from spectators into players.
   */
  private playAgain(): void {
    const manifest = this.manifest;
    if (!manifest || (this.state !== 'leaderboard' && this.state !== 'results')) return;
    const chosen = { ...this.chosen };
    this.dropSession();
    const run = ++this.run;
    this.clearTimers();
    this.state = 'loading';
    this.show(loadingScreen(manifest.name));
    this.shell.client.setPhase('lobby');
    this.whenRoom(
      (room) => room.phase === 'lobby',
      () => {
        if (run !== this.run) return;
        const room = this.shell.client.room.get();
        const fit = availability(manifest, room ? room.players.filter((p) => p.connected).length : 0);
        if (!fit.ok) {
          this.shell.toast(fit.reason === 'too-few' ? 'Not enough players' : 'Too many players', { tone: 'warn' });
          this.exit('library');
          return;
        }
        void this.begin(manifest, { chosen });
      },
    );
  }

  // -------------------------------------------------------------------------
  // Leaving
  // -------------------------------------------------------------------------

  private dropSession(): void {
    const session = this.session;
    this.session = null;
    session?.destroy();
    const deck = this.resultsDeck;
    this.resultsDeck = null;
    if (deck) {
      // Results brought back after a refresh: their placings come off the phones, and the record goes.
      deck.clearAll();
      deps.checkpoints().clear();
    }
  }

  /** Stops whatever is running and clears the runner's part of the screen. */
  teardown(): void {
    this.run += 1;
    this.hiddenPause = false;
    // A narrator cut off mid-line must not go on talking over the lobby.
    this.shell.audio.stopSpeech();
    this.clearTimers();
    this.dropSession();
    this.game = null;
    this.main?.destroy();
    this.overlay?.destroy();
    this.main = this.overlay = this.intro = this.pauseView = null;
    this.stage?.destroy();
    this.stage = null;
    this.hudMount?.remove();
    this.viewMount?.remove();
    this.hudMount = this.viewMount = null;
    this.manifest = null;
    this.state = 'idle';
  }

  /**
   * Back to the lobby. The host's own way out (Library on the leaderboard,
   * Back on how to play, Quit on pause) and a pick that came to nothing land
   * on the library; a game that ended or stopped by itself lands on the floor.
   */
  exit(view: LobbyView = 'floor'): void {
    this.teardown();
    this.shell.backToLobby(view);
  }

  /** The room is gone: drop everything without talking to it. The shell says what happened. */
  private abandon(): void {
    this.teardown();
    deps.checkpoints().clear();
    this.shell.screen.textContent = '';
    this.shell.screen.hidden = true;
    this.shell.stage.gameMount.textContent = '';
  }

  dispose(): void {
    this.teardown();
    for (const off of this.offs.splice(0)) off();
  }

  // -------------------------------------------------------------------------
  // Room and keys
  // -------------------------------------------------------------------------

  private onRoom(_room: RoomSnapshot): void {
    if (this.state === 'intro') this.drawIntro();
    else if (this.state === 'paused') this.drawPause();
  }

  private onKey(event: KeyboardEvent): void {
    if (this.state === 'idle' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTyping(event.target)) return;
    // A dialog (kick, settings, a connection notice) has the keyboard.
    if (this.shell.stage.el.querySelector(':scope > .pp-scrim')) return;
    const esc = event.key === 'Escape';
    const space = event.key === ' ' || event.code === 'Space';
    const enter = event.key === 'Enter';
    const utility = this.manifest?.utility === true;
    switch (this.state) {
      case 'playing':
        // A utility keeps Space for its own controls.
        if (esc || (space && !utility)) {
          event.preventDefault();
          this.pause();
        }
        break;
      case 'paused':
        if (esc || space) {
          event.preventDefault();
          this.resume();
        }
        break;
      case 'intro':
        if (esc) this.exit('library');
        break;
      case 'results':
        if (enter || space) {
          event.preventDefault();
          this.showLeaderboard();
        }
        break;
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Screens and timers
  // -------------------------------------------------------------------------

  private show(screen: Screen | null): void {
    this.main?.destroy();
    this.main = screen;
    if (screen) this.viewMount?.prepend(screen.el);
  }

  private setOverlay(screen: Screen | null): void {
    this.overlay?.destroy();
    this.overlay = screen;
    if (screen) this.viewMount?.append(screen.el);
  }

  private after(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const run = this.run;
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (run === this.run) fn();
    }, ms);
    this.timers.add(id);
    return id;
  }

  /** Runs `fn` at a moment on the server's clock, which is the one phones count down on. */
  private at(serverTime: number, fn: () => void): void {
    this.after(Math.max(0, serverTime - this.shell.client.serverNow()), fn);
  }

  private cancel(id: ReturnType<typeof setTimeout>): void {
    clearTimeout(id);
    this.timers.delete(id);
  }

  private clearTimers(): void {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    this.readyTimer = null;
    this.roomWait?.();
    this.roomWait = null;
  }

  /** Calls `fn` once the room matches, or after a wait if the server never says so. */
  private whenRoom(matches: (room: RoomSnapshot) => boolean, fn: () => void): void {
    this.roomWait?.();
    const room = this.shell.client.room;
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      this.roomWait?.();
      this.roomWait = null;
      fn();
    };
    const current = room.get();
    if (current && matches(current)) {
      // Not in the middle of the caller: it has usually not finished setting up.
      this.after(0, finish);
      return;
    }
    const off = room.subscribe((next) => {
      if (next && matches(next)) finish();
    });
    const timer = this.after(PHASE_WAIT_MS, finish);
    this.roomWait = () => {
      off();
      this.cancel(timer);
    };
  }
}

// ---------------------------------------------------------------------------
// The seam the shell calls
// ---------------------------------------------------------------------------

let active: Runner | null = null;

function runnerFor(shell: HostShell): Runner {
  if (active && active.shell !== shell) {
    active.dispose();
    active = null;
  }
  if (!active) {
    active = new Runner(shell);
    // The saved room was gone and this is a new one: whatever checkpoint is left belongs to nobody.
    if (shell.opened.resumeFailed) deps.checkpoints().clear();
  }
  return active;
}

/** The runner on screen, if any. For tests and the dev console. */
export function currentRunner(): Runner | null {
  return active;
}

// While developing, `__pocketpadRunner()` in the console is the runner, beside the shell's `__pocketpad`.
if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __pocketpadRunner?: typeof currentRunner }).__pocketpadRunner = currentRunner;

/**
 * A card that fits the room was picked. The runner hides the lobby, runs the
 * game, and finishes with `shell.backToLobby()`.
 */
export function startGame(manifest: GameManifest, shell: HostShell): void {
  const runner = runnerFor(shell);
  if (runner.state !== 'idle') return;
  void runner.begin(manifest);
}

/**
 * The page was refreshed while the room was in a game (PLAN 3.5). Returns true
 * after taking over: the game is rebuilt from its saved checkpoint and starts
 * again from a fresh countdown (or from how-to-play, if that is where it was).
 * False sends the room back to the lobby.
 */
export function resumeGame(game: GameRef, shell: HostShell): boolean {
  const runner = runnerFor(shell);
  // This page already has the game (it took the room back from another tab): carry on.
  if (runner.state !== 'idle') return runner.manifest?.id === game.id;

  const room = shell.room();
  const store = deps.checkpoints();
  const saved = store.load(room.code);
  const entry = shell.registry.get(game.id);
  if (!saved || saved.gameId !== game.id || !entry) {
    store.clear();
    return false;
  }
  const manifest = entry.manifest;
  // The results were up: back to them, from what the runner saved when they began.
  if (room.phase === 'results') {
    if (saved.results && !manifest.utility) {
      runner.resumeResults(manifest, saved, saved.results);
      return true;
    }
    store.clear();
    return false;
  }
  // Results saved for a game the room has since left, or too many of the players have gone to carry on.
  const still = room.players.filter((p) => saved.players.includes(p.id)).length;
  if (saved.results || (!manifest.utility && still < manifest.minPlayers)) {
    store.clear();
    return false;
  }
  // On how-to-play nothing has been played yet: start it afresh with the saved
  // options, so the host can still change them. Later than that, resume the game.
  if (room.phase === 'intro') void runner.begin(manifest, { chosen: saved.options, into: 'intro' });
  else void runner.begin(manifest, { chosen: saved.options, resume: saved, into: 'countdown' });
  return true;
}

/** The host screen is going away: stop the game and let go of the keyboard. */
export function stopGame(): void {
  active?.dispose();
  active = null;
}

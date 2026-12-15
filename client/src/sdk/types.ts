// What a game is written against (PLAN 3). Types only.
//
// A game lives in client/src/games/<id>/ and exports one `defineGame({...})`.
// It runs on the host. It never touches networking and never draws phone UI: it
// describes controller screens (shared/controller.ts) and reads input.
//
// Units: `update(dt)` gets seconds; everything on `ctx.time` is milliseconds.

import type { AvatarExpression, AvatarSpec } from '../../../shared/avatar.ts';
import type {
  Axis,
  BuzzPattern,
  ControllerScreen,
  Meter,
  PartEvent,
  PartEventName,
  PartEventOf,
  PartId,
  PartPatch,
  PartType,
  TimerBarPart,
  Tone,
} from '../../../shared/controller.ts';
import type { PlayerColor } from '../../../shared/palette.ts';
import type { HostToPhone, PhoneToHost, PlayerId, RelayTarget, RoomCode, RoomSnapshot } from '../../../shared/protocol.ts';
import type { GameResult, ScoreDelta } from '../../../shared/scoring.ts';
import type { ThemeTokens } from '../../../shared/theme.ts';
import type { ConnectionState, HostClient, RosterChange } from '../net/clients.ts';
import type { Random, Rect } from './helpers.ts';

// The SDK core is also type-checked by the test program, which has no DOM
// library. These empty declarations merge with the real DOM interfaces in the
// browser program and stand in for them in the test program.
declare global {
  interface HTMLElement {}
  interface HTMLCanvasElement {}
  interface CanvasRenderingContext2D {}
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

/** `puzzle` (working together) and `battle` (against each other) were added after the freeze, for the Phase 3 extras. */
export type GameCategory = 'arcade' | 'puzzle' | 'battle' | 'party' | 'drawing' | 'utility';

/** A number that may depend on how many players are in the game. */
export type PerPlayerCount = number | ((playerCount: number) => number);

export interface ToggleOption {
  type: 'toggle';
  id: string;
  /** A word or two. */
  label: string;
  default: boolean;
}

export interface StepperOption {
  type: 'stepper';
  id: string;
  label: string;
  min: PerPlayerCount;
  max: PerPlayerCount;
  /** Default 1. */
  step?: number;
  default: PerPlayerCount;
}

export interface ChoiceOptionSpec {
  type: 'choice';
  id: string;
  label: string;
  choices: { id: string; label: string }[];
  default: string;
}

/** Something the host can set on the how-to-play screen before starting. */
export type GameOption = ToggleOption | StepperOption | ChoiceOptionSpec;
export type OptionValue = boolean | number | string;
export type GameOptions = Record<string, OptionValue>;

export interface GameManifest {
  /** Folder name and library key: lowercase letters, digits and dashes. */
  id: string;
  name: string;
  /** One short line for the library card. */
  pitch: string;
  category: GameCategory;
  minPlayers: number;
  maxPlayers: number;
  /** Typical length in minutes, for the library card. */
  minutes?: number;
  /** Controller parts the game uses, shown as icons on the library card. */
  parts: PartType[];
  /** Up to three bullets of a few words each. */
  howTo: string[];
  options?: GameOption[];
  /**
   * A utility (Timer) is not a game: no how-to-play, ready, countdown, results
   * or leaderboard, and it never scores.
   */
  utility?: boolean;
  /** Music while it runs. A name from the audio module's moods. */
  music?: MusicMood;
  /** Library card art: an image address, or a function that draws it with theme colours. */
  thumbnail?: string | ((g: CanvasRenderingContext2D, width: number, height: number, theme: ThemeTokens) => void);
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

/** A player taking part in this game. The object is stable; its fields update in place. */
export interface Player {
  readonly id: PlayerId;
  /** Seat in this game, 0-based, in join order. Never changes, even if others leave. */
  readonly index: number;
  readonly name: string;
  readonly avatar: AvatarSpec;
  /** The player's colour ramp: base, dark, light and the text colour on it. */
  readonly color: PlayerColor;
  /** False while their phone is locked, refreshing or gone. */
  readonly connected: boolean;
}

/** Most calls accept the player object or just its id. */
export type PlayerRef = PlayerId | Player;

/** One player, several, or everyone taking part. */
export type PlayerTarget = PlayerRef | readonly PlayerRef[] | 'all';

// ---------------------------------------------------------------------------
// Stage
// ---------------------------------------------------------------------------

/** The game's drawing surface: always 1920×1080 logical pixels, scaled to fit the screen. */
export interface Stage {
  readonly width: number;
  readonly height: number;
  /** The area inside the 5% margin that every TV shows. */
  readonly safe: Rect;
  readonly canvas: HTMLCanvasElement;
  /**
   * A DOM layer over the canvas, in the same 1920×1080 coordinates. For
   * text-heavy games and for host controls: its children can be clicked.
   */
  readonly overlay: HTMLElement;
  /** Clears the canvas and returns its context, scaled so 1 unit is 1 stage pixel. */
  begin(): CanvasRenderingContext2D;
  /** A pointer position in page coordinates as a point on the stage. */
  toStage(clientX: number, clientY: number): { x: number; y: number };
  /** Called after the stage changes size; the canvas has been cleared. */
  onResize(listener: () => void): () => void;
  /** Empties the canvas and the overlay, ready for the next game. */
  reset(): void;
}

/** Where frames come from. The browser one is `browserFrames()` in stage.ts. */
export interface FrameSource {
  /** Calls back once with a timestamp in ms. Returns a function that cancels. */
  request(callback: (timeMs: number) => void): () => void;
}

// ---------------------------------------------------------------------------
// Services the host app supplies
// ---------------------------------------------------------------------------

/**
 * Sound and music names. Plain strings here so the SDK does not depend on the
 * audio module; the host app narrows them to that module's `SfxName` and
 * `MusicMood` when it wires the two together.
 */
export type SfxName = string;
export type MusicMood = string;

export interface GameAudio {
  /** `color` is a player's palette index, for sounds that play their signature note. */
  sfx(name: SfxName, options?: { color?: number; gain?: number }): void;
  /** Changes the music; null fades it out. */
  music(mood: MusicMood | null): void;
  /** Speaks a line on the host and resolves when it has finished. */
  say(text: string): Promise<void>;
}

export interface AvatarDrawOptions {
  expression?: AvatarExpression;
  /** Radians, clockwise. */
  rotation?: number;
  /** Squash and stretch. Default 1. */
  scaleX?: number;
  scaleY?: number;
  /** Mirror left to right. */
  flip?: boolean;
  /** 0 to 1. */
  alpha?: number;
  /**
   * A sticker ring, for dark or busy backgrounds, in the theme's ring colour
   * (`--avatar-ring`), else its pale paper colour. Left out, the theme decides:
   * a dark theme may ring every player. `false`: never.
   */
  ring?: boolean;
  /** A soft oval under the avatar, in this colour. */
  shadow?: string;
}

/** Draws an avatar centred on (x, y), `size` pixels across. */
export type DrawAvatar = (
  g: CanvasRenderingContext2D,
  avatar: AvatarSpec,
  x: number,
  y: number,
  size: number,
  options?: AvatarDrawOptions,
) => void;

/** One entry in the score strip along the top of the screen. */
export interface HudScore {
  playerId: PlayerId;
  /** The number or short text next to the avatar. */
  value?: number | string;
  hearts?: Meter;
  /** Dimmed: knocked out or finished. */
  out?: boolean;
}

/** The shared in-game furniture (PLAN 5.2), so every game looks like a sister. */
export interface HudKit {
  /** The strip of players along the top. Null hides it. */
  scores(entries: HudScore[] | null): void;
  /** A countdown: `endsAt` is on the game clock (`ctx.time.now()`). Null hides it. */
  timer(spec: { endsAt: number; totalMs: number } | null): void;
  /** A short message that slides in and leaves by itself. */
  banner(text: string, options?: { tone?: Tone; player?: PlayerRef; ms?: number }): void;
  /** A full-screen card between rounds. Resolves when it has gone. */
  interstitial(title: string, options?: { subtitle?: string; ms?: number }): Promise<void>;
  /** A player's name on the canvas, centred on (x, y). */
  nameTag(g: CanvasRenderingContext2D, player: Player, x: number, y: number, options?: { scale?: number; alpha?: number }): void;
  /**
   * The stage y just below the HUD along the top as it is now: the score strip
   * however it wraps (it never takes more than two rows), and the clock (which
   * only covers x 1674–1824). The safe top (54) when neither is up. Call it after
   * showing the scores you will show. Added after the freeze.
   */
  top(): number;
  /** Called after the game's own drawing each frame, if present. */
  frame?(g: CanvasRenderingContext2D): void;
  destroy?(): void;
}

/** What the HUD needs from the session to build itself. */
export interface HudEnv {
  stage: Stage;
  time: GameTime;
  players: readonly Player[];
  theme(): ThemeTokens;
}

/** Everything that belongs to another module, handed to the session by the host app. */
export interface GameServices {
  /** The current theme's tokens. Called on every read of `ctx.theme`. */
  theme(): ThemeTokens;
  drawAvatar: DrawAvatar;
  audio: GameAudio;
  hud(env: HudEnv): HudKit;
}

/**
 * The part of the net layer's HostClient a session uses. `HostClient` satisfies
 * it as it is.
 */
export interface HostLink {
  readonly room: { get(): RoomSnapshot | null; subscribe(listener: (room: RoomSnapshot | null) => void): () => void };
  readonly connection: { get(): ConnectionState; subscribe(listener: (state: ConnectionState) => void): () => void };
  serverNow(): number;
  send(to: RelayTarget, payload: HostToPhone): boolean;
  onPlayerMessage(listener: (from: PlayerId, payload: PhoneToHost) => void): () => void;
  onRoster(listener: (change: RosterChange) => void): () => void;
  onReconnected(listener: () => void): () => void;
}

type Assert<T extends true> = T;
/** Fails to compile if the net layer's HostClient ever stops fitting HostLink. */
export type HostClientFitsHostLink = Assert<HostClient extends HostLink ? true : false>;

// ---------------------------------------------------------------------------
// The context
// ---------------------------------------------------------------------------

export interface GameController {
  /**
   * Shows a controller screen. It is remembered and sent again by itself when
   * the player's phone comes back. Null removes the controller.
   */
  set(who: PlayerTarget, screen: ControllerScreen | null): void;
  /**
   * Changes some props of one part on the screen a player has, without
   * redrawing the rest: hearts, ammo, a new option. `null` removes a prop.
   */
  patch(who: PlayerTarget, partId: PartId, props: PartPatch): void;
  /** A vibration (where supported) and a sound on the phone. */
  buzz(who: PlayerTarget, pattern: BuzzPattern): void;
  /** The screen a player has now, as last set and patched. */
  get(who: PlayerRef): ControllerScreen | null;
}

export type InputHandler<E extends PartEvent = PartEvent> = (player: Player, event: E) => void;

export interface GameInput {
  /** Latest joystick or tilt reading: x right, y down, each -1..1. (0, 0) at rest or when disconnected. */
  axis(who: PlayerRef, partId: PartId): Readonly<Axis>;
  /** A button or tap zone is down right now. */
  held(who: PlayerRef, partId: PartId): boolean;
  /** It went down since the previous `update`. For polling inside `update`. */
  pressed(who: PlayerRef, partId: PartId): boolean;
  /** It came up since the previous `update`. */
  released(who: PlayerRef, partId: PartId): boolean;
  /** Every event from a part, in order. Returns a function that stops listening. */
  on(partId: PartId, handler: InputHandler): () => void;
  /** Only events with this name, e.g. `on('fire', 'down', …)` or `on('vote', 'choose', …)`. */
  on<N extends PartEventName>(partId: PartId, name: N, handler: InputHandler<PartEventOf<N>>): () => void;
}

/** The game clock: ms since GO. It stops while the game is paused or the host is offline. */
export interface GameTime {
  now(): number;
  /** Runs `fn` once, `ms` of game time from now. Returns a function that cancels. */
  after(ms: number, fn: () => void): () => void;
  /** Runs `fn` every `ms` of game time. Returns a function that cancels. */
  every(ms: number, fn: () => void): () => void;
  /**
   * A timer-bar part that runs out `leftMs` of game time from now (default: the
   * whole `durationMs`). Timer bars on phones are frozen and restarted with the
   * game clock automatically.
   */
  timerBar(id: PartId, durationMs: number, leftMs?: number): TimerBarPart;
  /**
   * A `beat` for a tap zone: the next beat lands `nextInMs` of game time from
   * now (default 0), then one every `everyMs`. Phones count beats on the server
   * clock, which runs on through a pause, so send a fresh one when the game
   * resumes. Added after the freeze, for Tug of War.
   */
  beat(everyMs: number, nextInMs?: number): { at: number; everyMs: number };
  /**
   * The server's clock in ms, the one phones count on, for props set on it: a
   * button's `cooldownUntil` is `serverNow() + msLeft`. It runs on through a
   * pause, but phones hold a cooldown still while the game is paused, so it
   * ends with yours. Added after the freeze.
   */
  serverNow(): number;
}

export type PlayerEvent = 'playerJoined' | 'playerLeft' | 'playerDisconnected' | 'playerReconnected';

export interface GameContext<C = unknown> {
  /** Everyone taking part and still in the room, in seat order. Players who leave are removed. */
  readonly players: readonly Player[];
  /** Looks up a player still in the game. */
  player(id: PlayerId): Player | undefined;
  /** What the host chose on the how-to-play screen, by option id. */
  readonly options: Readonly<GameOptions>;
  /** Every colour and line style that is not a player's comes from here. */
  readonly theme: ThemeTokens;
  readonly stage: Stage;
  readonly controller: GameController;
  readonly input: GameInput;
  readonly time: GameTime;
  readonly audio: GameAudio;
  readonly hud: HudKit;
  /** Seeded: use it instead of Math.random. */
  readonly random: Random;
  /** Draws a player's avatar centred on (x, y), `size` pixels across. */
  drawAvatar(g: CanvasRenderingContext2D, player: Player, x: number, y: number, size: number, options?: AvatarDrawOptions): void;
  /**
   *   playerJoined        a utility only: someone arrived and is now in `players`;
   *                       give them a controller. A game's late joiners wait for the next game.
   *   playerLeft          kicked or left for good: remove them from the game
   *   playerDisconnected  phone locked or dropped: they idle, their input reads zero
   *   playerReconnected   back, with their controller already restored
   */
  on(event: PlayerEvent, handler: (player: Player) => void): () => void;
  /**
   * Saves a resume point (PLAN 3.5). Call it at every phase or round boundary
   * with plain JSON data; after a host refresh `create` receives the last one.
   */
  checkpoint(state: C): void;
  /** Finishes the game with the placements, best first. Everything stops. */
  end(result: GameResult): void;
}

export interface GameInstance {
  /** GO: the countdown has finished and the clock starts. */
  start?(): void;
  /** One fixed step of 1/60 s. `dt` is in seconds. */
  update?(dt: number): void;
  /** Draw the frame. `alpha` (0..1) is how far into the next step the frame falls. */
  render?(g: CanvasRenderingContext2D, alpha: number): void;
  /** The game was paused or resumed (by the host, or because the host went offline). */
  paused?(paused: boolean): void;
  /** Remove everything the game added. The stage and controllers are cleared for it. */
  destroy(): void;
}

export interface GameDefinition<C = unknown> {
  manifest: GameManifest;
  /**
   * Builds the game. Called when the game is picked, before the countdown: set
   * up the world and give every player their controller here. `resume` is the
   * last checkpoint when coming back from a host refresh.
   */
  create(ctx: GameContext<C>, resume?: C): GameInstance;
}

/** A definition whose checkpoint type does not matter to the caller. */
export type AnyGameDefinition = GameDefinition<any>;

// ---------------------------------------------------------------------------
// Session results and saved checkpoints
// ---------------------------------------------------------------------------

/** How a session ended, handed to the runner. */
export type SessionOutcome =
  /** The game called `ctx.end`. `deltas` is what to add to the leaderboard (empty for a utility). */
  | { type: 'finished'; result: GameResult; deltas: ScoreDelta[] }
  /** It could not go on: back to the lobby, no scores. */
  | { type: 'aborted'; reason: 'too-few-players' | 'error'; error?: unknown };

/** What is kept in the host's local storage while a game runs. */
export interface SavedCheckpoint {
  v: 1;
  /** The room it belongs to. A checkpoint for another room is discarded. */
  code: RoomCode;
  gameId: string;
  options: GameOptions;
  /** Who was taking part, so late joiners stay spectators after a refresh. */
  players: PlayerId[];
  /** The game's own data; null until its first `checkpoint` call. */
  state: unknown;
  savedAt: number;
  /**
   * Set by the runner once the game has finished and its results are up: what
   * the podium shows, so a refresh during the results comes back to them. The
   * deltas are already in the room's scores by then.
   */
  results?: { result: GameResult; deltas: ScoreDelta[] };
  /**
   * Every phone in the game was on a `quiet` screen when this was saved (Mafia's
   * night). A resume then keeps the phones silent through its countdown.
   */
  quiet?: boolean;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/**
 * One library entry. The manifest is loaded with the app so the library can
 * show every card; the game code is fetched only when it is picked:
 *
 *   { manifest, load: () => import('./flutter-rush/host.ts') }
 */
export interface GameEntry {
  manifest: GameManifest;
  load(): Promise<{ default: AnyGameDefinition }>;
}

/** Whether a game can start with this many players, for dimming library cards. */
export type Availability = { ok: true } | { ok: false; reason: 'too-few' | 'too-many'; needed: number };

export interface GameRegistry {
  /** Every entry, in library order. */
  list(): readonly GameEntry[];
  get(id: string): GameEntry | undefined;
  /** Fetches the game's code. Rejects for an unknown id or a module whose manifest id differs. */
  load(id: string): Promise<AnyGameDefinition>;
  availability(id: string, playerCount: number): Availability;
}

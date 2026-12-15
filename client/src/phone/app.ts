// The phone's flow (PLAN 2.5, 5.3): pick up a saved session or join, customise,
// wait, hand the screen to the controller when a game puts one up, and say
// plainly what has happened whenever the connection or the room changes.
//
// Everything outside this file is injected (the network client, audio, the
// device, the controller runtime), so the whole flow runs in tests.

import { randomAvatar } from '../../../shared/avatar.ts';
import type { AvatarSpec } from '../../../shared/avatar.ts';
import type { ControllerScreen } from '../../../shared/controller.ts';
import { colorIndex } from '../../../shared/palette.ts';
import type { ColorId } from '../../../shared/palette.ts';
import { LOBBY_STICK_ID, isRoomCode } from '../../../shared/protocol.ts';
import type { ErrorCode, ErrorMessage, PlayerPublic, RoomSnapshot } from '../../../shared/protocol.ts';
import type { ThemeId } from '../../../shared/theme.ts';
import type { PhoneAudio } from '../audio/phone.ts';
import { applyTheme, setPlayerColor } from '../design/index.ts';
import type { ConnectionState, JoinResult, PhoneClient } from '../net/clients.ts';
import { button, h, modal, setUiSound, toast } from '../ui/index.ts';
import type { ModalHandle } from '../ui/index.ts';
import { isSideways } from './device.ts';
import type { Device } from './device.ts';
import { codeView, countdownView, customiserView, nameView, overlayView, readyBar, roomView, splashView } from './views.ts';
import type {
  CodeView,
  CountdownView,
  CustomiserView,
  LobbyStick,
  NameView,
  OverlayOptions,
  ReadyBar,
  RoomInfo,
  RoomKind,
  RoomView,
  View,
} from './views.ts';

/**
 * The part of the network client the phone app uses. `inputs` sends the lobby
 * screen's stick to the lobby playground (PLAN 5.4); without it the lobby
 * screen has no stick.
 */
export type PhoneClientLike = Pick<
  PhoneClient,
  | 'room'
  | 'connection'
  | 'serverNow'
  | 'onError'
  | 'savedSession'
  | 'me'
  | 'join'
  | 'acceptReclaim'
  | 'rejoinSaved'
  | 'update'
  | 'claimColor'
  | 'setReady'
  | 'leave'
> &
  Partial<Pick<PhoneClient, 'inputs' | 'onHostMessage'>>;

export type PhoneAudioLike = Pick<PhoneAudio, 'unlock' | 'unlockOnGesture' | 'sfx' | 'setTheme' | 'setMuted'>;

/**
 * The controller kit's runtime, as the phone app sees it: it draws whatever
 * controller screen the host last sent into `mount` and says, through
 * `screen`, whether there is one. Null means the phone shows its own screen.
 */
export interface ControllerRuntime {
  screen: {
    get(): ControllerScreen | null;
    subscribe(listener: (screen: ControllerScreen | null) => void): () => void;
  };
  dispose(): void;
}

export interface PhoneDeps {
  client: PhoneClientLike;
  audio: PhoneAudioLike;
  device: Device;
  createRuntime(mount: HTMLElement): ControllerRuntime;
}

/** How long the link may be down before the phone says so. A quick blip shows nothing. */
export const RECONNECT_NOTICE_MS = 500;
/** How long a leave waits for a dropped link to come back, so the server hears it. */
export const LEAVE_WAIT_MS = 4000;
/** How long the phone waits on a link that is not coming back before it offers a way out. */
export const GIVE_UP_OFFER_MS = 12_000;
/** How long GO stays up. */
const GO_MS = 900;
/** A beat the phone reaches later than this (it joined or woke mid-count) is shown without its sound. */
const BEAT_LATE_MS = 250;
const BEAT_SFX = { '3': 'countdown-3', '2': 'countdown-2', '1': 'countdown-1', GO: 'countdown-go' } as const;

const JOIN_ERRORS: Partial<Record<ErrorCode, string>> = {
  'room-not-found': 'No room',
  'room-locked': 'Locked',
  'room-full': 'Full',
  'name-taken': 'Name taken',
  'name-invalid': 'Name?',
  'rate-limited': 'Slow down',
};

type Stage = 'boot' | 'code' | 'name' | 'room' | 'over';

export class PhoneApp {
  private readonly root: HTMLElement;
  private readonly main: HTMLElement;
  private readonly over: HTMLElement;
  private readonly client: PhoneClientLike;
  private readonly audio: PhoneAudioLike;
  private readonly device: Device;
  private readonly deps: PhoneDeps;

  private stage: Stage = 'boot';
  /** Goes up with every change of screen, so a late answer to an old question is ignored. */
  private epoch = 0;
  private disposed = false;
  /** The code from the QR link, until it has been used or found wrong. */
  private linkCode: string | null;
  private readonly cleanups: Array<() => void> = [];

  // Join
  private view: View | null = null;
  private codeView: CodeView | null = null;
  private nameView: NameView | null = null;
  private dialog: ModalHandle | null = null;
  /** A join has been sent and not yet answered. */
  private joining = false;

  // Room
  private stageEl: HTMLElement | null = null;
  private ownEl: HTMLElement | null = null;
  private runtime: ControllerRuntime | null = null;
  private stopScreen: (() => void) | null = null;
  private bar: ReadyBar | null = null;
  private count: CountdownView | null = null;
  private own: RoomView | CustomiserView | null = null;
  private ownKey = '';
  /** The host's lobby floor is stopped: the lobby stick is greyed out. */
  private floorOff = false;
  private editing = false;
  private look: AvatarSpec | null = null;
  private claiming: ColorId | null = null;
  private theme: ThemeId | null = null;
  private muted: boolean;
  private countTimer: ReturnType<typeof setTimeout> | undefined;
  private lastCount: string | null = null;
  private lastGoAt: number | null = null;
  /** Set while a leave is waiting for the link: the server only hears a leave over a live one. */
  private leaveTimer: ReturnType<typeof setTimeout> | undefined;

  // Overlays
  private overlayKey = '';
  private overlay: View | null = null;
  private slowLink = false;
  private slowTimer: ReturnType<typeof setTimeout> | undefined;
  /** The link has been down long enough to offer Leave beside the waiting dots. */
  private stuck = false;
  private stuckTimer: ReturnType<typeof setTimeout> | undefined;
  /** The player has pressed OK on "Removed" or "Room closed". */
  private acknowledged = false;
  private reusing = false;

  constructor(root: HTMLElement, options: { code?: string }, deps: PhoneDeps) {
    this.root = root;
    this.deps = deps;
    this.client = deps.client;
    this.audio = deps.audio;
    this.device = deps.device;
    this.linkCode = isRoomCode(options.code) ? options.code : null;
    this.muted = this.device.getMuted();

    root.classList.add('ph-app', 'pp-surface');
    this.main = h('div', { class: 'ph-main' });
    this.over = h('div', { class: 'ph-over' });
    root.append(this.main, this.over);

    this.cleanups.push(this.device.lock());
    this.audio.setMuted(this.muted);
    this.cleanups.push(this.audio.unlockOnGesture());
    setUiSound((sound) => {
      // A quiet controller screen (Mafia's night) silences the buttons on it too.
      if (this.runtime?.screen.get()?.quiet) return;
      this.audio.sfx(sound === 'tap' ? 'tap' : sound === 'toggle' ? 'select' : 'toast');
    });
    this.cleanups.push(() => setUiSound(() => {}));

    this.cleanups.push(this.client.connection.subscribe((state) => this.onConnection(state)));
    this.cleanups.push(this.client.room.subscribe(() => this.onRoom()));
    this.cleanups.push(this.client.onError((error) => this.onServerError(error)));
    // The host says when its lobby floor stops (the library is open, or a game
    // has the screen): the lobby stick greys out and lets go until it runs again.
    const offHost = this.client.onHostMessage?.((payload) => {
      if (payload[0] !== 'p' || payload[1] !== LOBBY_STICK_ID) return;
      const off = (payload[2] as { disabled?: unknown }).disabled === true;
      if (off === this.floorOff) return;
      this.floorOff = off;
      if (off) this.client.inputs?.release(LOBBY_STICK_ID);
      if (this.own && this.ownKey === 'lobby') (this.own as RoomView).setStickOff?.(off);
    });
    if (offHost) this.cleanups.push(offHost);
    const onResize = (): void => this.renderRoom();
    window.addEventListener('resize', onResize);
    this.cleanups.push(() => window.removeEventListener('resize', onResize));

    this.boot();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.epoch++;
    this.leaveRoom();
    this.dialog?.close();
    clearTimeout(this.slowTimer);
    clearTimeout(this.stuckTimer);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.view?.dispose?.();
    this.main.remove();
    this.over.remove();
    this.root.classList.remove('ph-app', 'pp-surface');
    setPlayerColor(this.root, null);
  }

  // -------------------------------------------------------------------------
  // Boot and join
  // -------------------------------------------------------------------------

  private boot(): void {
    const saved = this.client.savedSession();
    // A QR code for another room wins over an old session.
    if (!saved || (this.linkCode !== null && saved.code !== this.linkCode)) {
      this.toJoin();
      return;
    }
    this.show('boot', splashView());
    const epoch = this.epoch;
    void this.client.rejoinSaved().then((result) => {
      if (epoch !== this.epoch) return;
      if (result.ok) this.enterRoom(false);
      else if (this.client.connection.get().status !== 'stale') this.toJoin();
    });
  }

  /** Shows a join screen: the name step if the code is known, otherwise the code step. */
  private toJoin(): void {
    if (this.linkCode !== null) this.showName(this.linkCode);
    else this.showCode();
  }

  private show(stage: Stage, view: View | null): void {
    this.epoch++;
    this.stage = stage;
    this.dialog?.close();
    this.dialog = null;
    this.view?.dispose?.();
    this.view?.el.remove();
    this.view = view;
    this.codeView = null;
    this.nameView = null;
    if (view) this.main.append(view.el);
    this.renderOverlay();
  }

  private showCode(): CodeView {
    const view = codeView({ onDone: (code) => this.showName(code) });
    this.show('code', view);
    this.codeView = view;
    view.focus();
    return view;
  }

  private showName(code: string, name = ''): void {
    const view = nameView({
      code,
      value: name,
      onBack: () => {
        // Backing out of a join in flight gives the slot up.
        if (this.joining) this.client.leave();
        this.joining = false;
        this.linkCode = null;
        this.showCode();
      },
      onJoin: (typed) => {
        this.joining = true;
        view.setBusy(true);
        // The join tap is the gesture that turns on sound and full screen.
        void this.audio.unlock();
        this.device.fullscreen();
        this.answerJoin(this.client.join(code, typed), code);
      },
    });
    this.show('name', view);
    this.nameView = view;
    view.focus();
  }

  private answerJoin(pending: Promise<JoinResult>, code: string): void {
    const epoch = this.epoch;
    void pending.then((result) => {
      if (epoch !== this.epoch) return;
      if (result.ok) {
        this.joining = false;
        this.enterRoom(!result.rejoined);
        return;
      }
      if (result.reason === 'reclaim') {
        this.askReclaim(result.name, code);
        return;
      }
      this.joining = false;
      this.nameView?.setBusy(false);
      if (result.reason !== 'error' || result.code === 'bad-version') return;
      this.audio.sfx('error');
      this.device.vibrate(30);
      this.say(JOIN_ERRORS[result.code] ?? 'Try again', 'bad');
      if (result.code === 'room-not-found') {
        this.linkCode = null;
        this.showCode().reject();
      } else if (result.code === 'name-taken' || result.code === 'name-invalid') {
        this.nameView?.reject();
      }
    });
  }

  /** A disconnected player has this name: is this phone that player? */
  private askReclaim(name: string, code: string): void {
    const close = (): void => {
      this.dialog?.close();
      this.dialog = null;
    };
    const no = button({
      label: 'No',
      variant: 'soft',
      onPress: () => {
        close();
        this.joining = false;
        this.nameView?.setBusy(false);
        this.nameView?.reject();
      },
    });
    const yes = button({
      label: 'Yes',
      variant: 'primary',
      onPress: () => {
        close();
        this.audio.sfx('confirm');
        this.answerJoin(this.client.acceptReclaim(), code);
      },
    });
    this.dialog = modal({ title: `Rejoin as ${name}?`, actions: [no, yes], dismissable: false, parent: this.root });
  }

  private say(text: string, tone: 'neutral' | 'good' | 'bad' = 'neutral'): void {
    toast(text, { parent: this.root, tone, ...(tone === 'bad' ? { icon: 'cross' as const } : {}) });
  }

  // -------------------------------------------------------------------------
  // In the room
  // -------------------------------------------------------------------------

  private enterRoom(fresh: boolean): void {
    this.linkCode = null;
    this.acknowledged = false;
    this.show('room', null);

    this.bar = readyBar({ onReady: (ready) => this.setReady(ready) });
    const mount = h('div', { class: 'ph-mount' });
    this.ownEl = h('div', { class: 'ph-own' });
    this.count = countdownView();
    this.stageEl = h('div', { class: 'ph-stage' }, this.bar.el, mount, this.ownEl, this.count.el);
    this.main.append(this.stageEl);

    this.runtime = this.deps.createRuntime(mount);
    this.stopScreen = this.runtime.screen.subscribe(() => this.renderRoom());
    this.device.holdAwake(true);

    // A phone that came back from a saved session never pressed Join, so its
    // first tap anywhere is the one that asks for full screen.
    if (!fresh) this.stageEl.addEventListener('pointerup', () => this.device.fullscreen(), { once: true });

    const me = this.client.me();
    this.editing = fresh && this.client.room.get()?.phase === 'lobby';
    this.look = me ? { ...me.avatar } : null;
    if (fresh && me) this.audio.sfx('join', { color: colorIndex(me.avatar.color) });
    this.renderRoom();
  }

  private leaveRoom(): void {
    clearTimeout(this.countTimer);
    clearTimeout(this.leaveTimer);
    this.leaveTimer = undefined;
    this.stopScreen?.();
    this.stopScreen = null;
    this.runtime?.dispose();
    this.runtime = null;
    this.device.holdAwake(false);
    this.own?.dispose?.();
    this.own = null;
    this.ownKey = '';
    this.ownEl = null;
    this.bar = null;
    this.count = null;
    this.stageEl?.remove();
    this.stageEl = null;
    this.editing = false;
    this.look = null;
    this.claiming = null;
    this.lastCount = null;
    this.lastGoAt = null;
    this.over.classList.remove('is-sideways');
    setPlayerColor(this.root, null);
  }

  private onRoom(): void {
    const room = this.client.room.get();
    if (room && room.theme !== this.theme) {
      this.theme = room.theme;
      applyTheme(room.theme);
      this.audio.setTheme(room.theme);
    }
    this.renderRoom();
  }

  private renderRoom(): void {
    const room = this.client.room.get();
    const me = this.client.me();
    if (this.stage !== 'room' || !room || !me || !this.stageEl || !this.ownEl || !this.runtime) {
      this.renderOverlay();
      return;
    }
    setPlayerColor(this.root, me.avatar.color);

    const screen = this.runtime.screen.get();
    const has = screen !== null;
    const sideways = isSideways(screen?.template);
    if (has || room.phase !== 'lobby') this.editing = false;
    this.stageEl.classList.toggle('has-controller', has);
    this.stageEl.classList.toggle('is-sideways', sideways);
    this.over.classList.toggle('is-sideways', has && sideways);

    // During the intro the controller is there to try, with Ready above it.
    const practising = has && room.phase === 'intro' && !me.spectating;
    if (this.bar) {
      this.bar.el.hidden = !practising;
      this.bar.update({ game: room.game?.name ?? null, ready: me.ready, sideways });
    }

    this.ownEl.hidden = has;
    if (!has) this.renderOwn(room, me);
    // A game's controller takes the thumb: the lobby's stick lets go and goes.
    else if (this.ownKey === 'lobby') this.dropOwn();
    this.tickCountdown();
    this.renderOverlay();
  }

  private renderOwn(room: RoomSnapshot, me: PlayerPublic): void {
    if (this.editing) {
      const look = (this.look ??= { ...me.avatar });
      // The server decides who holds a colour; the rest of the look is the phone's to change.
      look.color = me.avatar.color;
      const owners = new Map<ColorId, PlayerPublic>();
      for (const player of room.players) if (player.id !== me.id) owners.set(player.avatar.color, player);
      const state = { look: { ...look, color: this.claiming ?? look.color }, name: me.name, owners, claiming: this.claiming };
      if (this.ownKey === 'edit' && this.own) {
        (this.own as CustomiserView).update(state);
        return;
      }
      const view = customiserView({
        state,
        onColor: (color) => this.pickColor(color),
        onLook: (change) => this.changeLook(change),
        onName: (name) => this.client.update({ name }),
        onDice: () => {
          const { body, face, extra } = randomAvatar(look.color);
          this.changeLook({ body, face, extra });
        },
        onDone: () => {
          this.editing = false;
          this.audio.sfx('confirm');
          this.renderRoom();
        },
      });
      this.setOwn('edit', view);
      return;
    }

    const kind = roomKind(room, me);
    const info: RoomInfo = {
      me,
      code: room.code,
      game: room.game?.name ?? null,
      rank: 1 + room.players.filter((player) => player.score > me.score).length,
    };
    if (this.ownKey === kind && this.own) {
      (this.own as RoomView).update(info);
      return;
    }
    const view = roomView({
      kind,
      info,
      muted: this.muted,
      onMute: (muted) => {
        this.muted = muted;
        this.audio.setMuted(muted);
        this.device.setMuted(muted);
      },
      onLeave: () => this.leave(),
      onEdit: () => {
        this.editing = true;
        this.look = { ...(this.client.me()?.avatar ?? me.avatar) };
        this.renderRoom();
      },
      onReady: (ready) => this.setReady(ready),
      ...(kind === 'lobby' && this.client.inputs ? { stick: this.lobbyStick(this.client.inputs), stickOff: this.floorOff } : {}),
    });
    this.setOwn(kind, view);
  }

  /** The lobby screen's stick: ordinary continuous input under the lobby's own part id. */
  private lobbyStick(inputs: NonNullable<PhoneClientLike['inputs']>): LobbyStick {
    return {
      axis: (x, y) => {
        if (!this.floorOff) inputs.set(LOBBY_STICK_ID, x, y);
      },
      release: () => inputs.release(LOBBY_STICK_ID),
      now: () => this.client.serverNow(),
    };
  }

  private dropOwn(): void {
    this.own?.dispose?.();
    this.own = null;
    this.ownKey = '';
    this.ownEl?.replaceChildren();
  }

  private setOwn(key: string, view: RoomView | CustomiserView): void {
    this.own?.dispose?.();
    this.own = view;
    this.ownKey = key;
    this.ownEl!.replaceChildren(view.el);
  }

  private changeLook(change: Partial<AvatarSpec>): void {
    if (!this.look) return;
    Object.assign(this.look, change);
    this.client.update({ avatar: change });
    this.audio.sfx('select');
    this.renderRoom();
  }

  private pickColor(color: ColorId): void {
    const me = this.client.me();
    if (!me || this.claiming !== null || me.avatar.color === color) return;
    this.claiming = color;
    this.audio.sfx('select');
    this.renderRoom();
    const epoch = this.epoch;
    void this.client.claimColor(color).then((won) => {
      if (epoch !== this.epoch) return;
      this.claiming = null;
      if (!won) {
        // Someone else got there first; the swatch now shows who.
        this.audio.sfx('error');
        this.device.vibrate(30);
        this.say('Taken', 'bad');
      }
      this.renderRoom();
    });
  }

  private setReady(ready: boolean): void {
    const me = this.client.me();
    this.client.setReady(ready);
    this.device.vibrate(12);
    if (ready && me) this.audio.sfx('ready', { color: colorIndex(me.avatar.color) });
  }

  /**
   * Leaving frees the slot and the colour, but only if the server hears it. With
   * the link down the leave waits a moment for it; if it does not come back the
   * player stays in the room and is told, so nothing is dropped silently.
   */
  private leave(): void {
    if (this.leaveTimer !== undefined) return;
    if (this.client.connection.get().status === 'open') {
      this.leaveNow();
      return;
    }
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = undefined;
      this.audio.sfx('error');
      this.device.vibrate(30);
      this.say('No signal', 'bad');
    }, LEAVE_WAIT_MS);
  }

  private leaveNow(): void {
    this.audio.sfx('leave');
    this.client.leave();
    this.leaveRoom();
    this.showCode();
  }

  private onServerError(error: ErrorMessage): void {
    if (this.stage !== 'room') return;
    if (error.code === 'name-taken' || error.code === 'name-invalid') {
      this.audio.sfx('error');
      this.say(JOIN_ERRORS[error.code]!, 'bad');
      const me = this.client.me();
      if (this.ownKey === 'edit' && me) (this.own as CustomiserView).rejectName(me.name);
    }
  }

  // -------------------------------------------------------------------------
  // Countdown
  // -------------------------------------------------------------------------

  private tickCountdown = (): void => {
    clearTimeout(this.countTimer);
    const room = this.client.room.get();
    const count = this.count;
    if (!count) return;
    if (room?.phase === 'countdown' && room.goAt !== null) this.lastGoAt = room.goAt;
    else if (room?.phase !== 'playing') this.lastGoAt = null;
    const goAt = this.lastGoAt;
    const screen = this.runtime?.screen.get() ?? null;
    const sideways = isSideways(screen?.template);
    // Someone who joined mid-game waits for the next one: this countdown is not theirs.
    if (this.stage !== 'room' || goAt === null || this.client.me()?.spectating === true) {
      this.lastCount = null;
      count.show(null, sideways);
      return;
    }

    const left = goAt - this.client.serverNow();
    let text: keyof typeof BEAT_SFX | null = null;
    let next = 0;
    /** How far into the current beat the phone already is. */
    let late = 0;
    if (left > 3000) next = left - 3000;
    else if (left > 0) {
      const n = Math.ceil(left / 1000) as 1 | 2 | 3;
      text = String(n) as '1' | '2' | '3';
      next = left - (n - 1) * 1000;
      late = n * 1000 - left;
    } else if (left > -GO_MS) {
      text = 'GO';
      next = left + GO_MS;
      late = -left;
    } else this.lastGoAt = null;

    // A quiet screen (Mafia's night, also through a resume's countdown) keeps the beats silent.
    if (text !== null && text !== this.lastCount && screen?.quiet !== true) {
      this.device.vibrate(text === 'GO' ? 40 : 15);
      if (late < BEAT_LATE_MS) this.audio.sfx(BEAT_SFX[text]);
    }
    this.lastCount = text;
    count.show(text, sideways);
    if (next > 0) this.countTimer = setTimeout(this.tickCountdown, next + 4);
  };

  // -------------------------------------------------------------------------
  // Connection and overlays
  // -------------------------------------------------------------------------

  private onConnection(state: ConnectionState): void {
    this.acknowledged = false;
    clearTimeout(this.slowTimer);
    if (state.status === 'reconnecting' || (state.status === 'connecting' && this.stage === 'room')) {
      if (!this.slowLink) {
        this.slowTimer = setTimeout(() => {
          this.slowLink = true;
          this.renderOverlay();
        }, RECONNECT_NOTICE_MS);
      }
    } else {
      this.slowLink = false;
    }
    // One wait across every retry: a server that never answers must not hold the phone for ever.
    const waiting = state.status === 'reconnecting' || (state.status === 'connecting' && (this.stage === 'room' || this.stage === 'boot'));
    if (!waiting) {
      clearTimeout(this.stuckTimer);
      this.stuckTimer = undefined;
      this.stuck = false;
    } else if (this.stuckTimer === undefined && !this.stuck) {
      this.stuckTimer = setTimeout(() => {
        this.stuckTimer = undefined;
        this.stuck = true;
        this.renderOverlay();
      }, GIVE_UP_OFFER_MS);
    }

    if ((state.status === 'kicked' || state.status === 'closed') && this.stage !== 'over') {
      this.audio.sfx('leave');
      this.leaveRoom();
      this.show('over', null);
      return;
    }
    if (state.status === 'stale' && this.stage !== 'room') this.show('over', null);
    if (state.status === 'open' && this.leaveTimer !== undefined && this.stage === 'room') {
      this.leaveNow();
      return;
    }
    this.renderRoom();
  }

  /** Back to the start after "Removed" or "Room closed". */
  private restart(): void {
    this.acknowledged = true;
    this.linkCode = null;
    this.showCode();
  }

  /**
   * The way out of a link that is not coming back: stop trying and go to the
   * join screen. The slot stays in the room, asleep, and can be taken back by
   * joining again under the same name.
   */
  private giveUp(): void {
    clearTimeout(this.stuckTimer);
    this.stuckTimer = undefined;
    this.stuck = false;
    this.slowLink = false;
    // Kept filled in, so getting back is one press once the room can be reached.
    const code = this.client.room.get()?.code ?? this.client.savedSession()?.code ?? null;
    const name = this.client.me()?.name ?? '';
    this.client.leave();
    this.leaveRoom();
    if (code) this.showName(code, name);
    else this.toJoin();
  }

  /** "Open elsewhere": take the slot back in this tab. */
  private reuse(): void {
    this.reusing = true;
    this.renderOverlay();
    const epoch = this.epoch;
    void this.client.rejoinSaved().then((result) => {
      this.reusing = false;
      if (epoch !== this.epoch) return;
      if (result.ok) {
        this.renderRoom();
        return;
      }
      this.leaveRoom();
      this.toJoin();
    });
  }

  private overlayFor(): (OverlayOptions & { key: string }) | null {
    const state = this.client.connection.get();
    switch (state.status) {
      case 'stale':
        return { key: 'stale', icon: 'rotate', title: 'Update', action: { label: 'Reload', onPress: () => this.device.reload() } };
      case 'replaced':
        if (this.reusing) return { key: 'link', icon: 'phone', title: 'Reconnecting', busy: true };
        return { key: 'replaced', icon: 'phone', title: 'Open elsewhere', action: { label: 'Use here', onPress: () => this.reuse() } };
      case 'kicked':
        if (this.acknowledged) return null;
        return { key: 'kicked', icon: 'cross', title: 'Removed', action: { label: 'OK', onPress: () => this.restart() } };
      case 'closed':
        if (this.acknowledged) return null;
        return {
          key: `closed:${state.reason ?? ''}`,
          icon: 'tv',
          title: state.reason === 'host-ended' ? 'Game over' : 'Room closed',
          action: { label: 'OK', onPress: () => this.restart() },
        };
      default:
        break;
    }
    const leave = { label: 'Leave', onPress: () => this.giveUp() };
    if (this.stage === 'boot' && this.stuck) return { key: 'link:stuck', icon: 'phone', title: 'Reconnecting', busy: true, action: leave };
    if (this.stage !== 'room') return null;
    if (this.reusing || this.slowLink) {
      return this.stuck
        ? { key: 'link:stuck', icon: 'phone', title: 'Reconnecting', busy: true, action: leave }
        : { key: 'link', icon: 'phone', title: 'Reconnecting', busy: true };
    }
    const room = this.client.room.get();
    if (room && !room.hostConnected) return { key: 'host', icon: 'tv', title: 'Reconnecting', busy: true };
    if (room?.paused) return { key: 'paused', icon: 'clock', title: 'Paused' };
    return null;
  }

  private renderOverlay(): void {
    if (this.disposed) return;
    const next = this.overlayFor();
    const key = next?.key ?? '';
    if (key === this.overlayKey) return;
    const kindBefore = this.overlay?.el.dataset.kind;
    this.overlayKey = key;
    this.overlay?.el.remove();
    this.overlay = null;
    if (!next) return;
    this.overlay = overlayView(next);
    this.overlay.el.dataset.kind = next.key.split(':')[0]!;
    if (this.overlay.el.dataset.kind === kindBefore) this.overlay.el.classList.add('ph-overlay--swap');
    this.over.append(this.overlay.el);
  }
}

/** Which of the phone's own screens fits the room right now. */
export function roomKind(room: RoomSnapshot, me: PlayerPublic): RoomKind {
  if (room.phase === 'lobby') return 'lobby';
  if (me.spectating) return 'next';
  if (room.phase === 'intro') return 'intro';
  if (room.phase === 'results') return 'results';
  return 'watch';
}

// The dev wall (client/wall.html): the host screen and up to 12 simulated phones
// in one window, so one person can test any game with no phones.
//
//   /wall.html          the wall
//   /wall.html?demo     the wall, with the host showing the planned library
//
// The same page runs inside every frame the wall opens:
//
//   ?frame=host&slot=host                         the real host screen
//   ?frame=phone&slot=p3&code=482913&name=Jo      the real phone app, joined as Jo
//
// `slot` keeps each frame's saved session apart (see `storageSlot` in the net
// layer), so every phone is its own player and comes back as itself on reload.
//
// Controls: add and remove phones and bots, turn phones upright or sideways,
// cut and restore a phone's connection, reload it. Click a phone to give it the
// keyboard: arrows or WASD move the stick; Space (or J), K and L are the buttons.

import { AVATAR_ACCESSORIES, AVATAR_BODIES, AVATAR_FACES } from '../../../shared/avatar.ts';
import type { AvatarSpec } from '../../../shared/avatar.ts';
import { MAX_PLAYERS } from '../../../shared/limits.ts';
import { STORAGE_KEYS } from '../../../shared/protocol.ts';
import type { RoomCode, RoomSnapshot } from '../../../shared/protocol.ts';
import { SLOT_NAME_PREFIX, createPhoneClient, isSavedHostSession, isSavedPlayerSession, slotStorage, storageSlot } from '../net/index.ts';
import type { JoinResult, PhoneClient } from '../net/index.ts';
import { BOT_TICK_MS, Bot, bestGrid, botName, keyAction, phoneName, stickVector, throughTransform } from './wall-bots.ts';
import type { Direction } from './wall-bots.ts';

const params = new URLSearchParams(location.search);
const app = document.querySelector<HTMLDivElement>('#app')!;

function randomLook(): Partial<AvatarSpec> {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
  return { body: pick(AVATAR_BODIES), face: pick(AVATAR_FACES), accessory: pick(AVATAR_ACCESSORIES) };
}

/**
 * Joins `code` as `name`, taking over a sleeping player of that name or adding a
 * number when the name is in use. The caller owns the client afterwards.
 */
async function joinAs(client: PhoneClient, code: RoomCode, name: string): Promise<JoinResult> {
  let result: JoinResult = { ok: false, reason: 'cancelled' };
  for (let attempt = 0; attempt < 5; attempt++) {
    const tryName = attempt === 0 ? name : `${name.slice(0, 10)}${attempt + 1}`;
    result = await client.join(code, tryName, randomLook());
    if (!result.ok && result.reason === 'reclaim') result = await client.acceptReclaim();
    if (result.ok) return result;
    if (!(result.reason === 'error' && result.code === 'name-taken')) return result;
  }
  return result;
}

// ===========================================================================
// Inside a frame
// ===========================================================================

/** What a phone frame offers the wall. */
interface PhoneFrameHooks {
  /** Cuts the connection and keeps it cut, like a phone losing signal. */
  drop(): void;
  restore(): void;
  /** Leaves the room for good and forgets the saved session. */
  leave(): Promise<void>;
}

interface FrameWindow extends Window {
  __wall?: PhoneFrameHooks;
  __pocketpad?: { room(): RoomSnapshot; client: { code: RoomCode | null } };
}

/** Replaces the frame's WebSocket with one the wall can switch off. */
function installSocketSwitch(): { drop(): void; restore(): void } {
  const Real = window.WebSocket;
  const live = new Set<WebSocket>();
  let offline = false;
  class Switched extends Real {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      // No signal: the attempt dies before it connects, as it would on a dead network.
      if (offline) {
        this.close();
        return;
      }
      live.add(this);
      this.addEventListener('close', () => live.delete(this));
    }
  }
  window.WebSocket = Switched;
  return {
    drop() {
      offline = true;
      for (const socket of [...live]) socket.close();
    },
    restore() {
      offline = false;
      // The net layer retries at once when the browser says it is back online.
      window.dispatchEvent(new Event('online'));
    },
  };
}

async function phoneFrame(): Promise<void> {
  const signal = installSocketSwitch();
  // The phone app goes full screen on the first touch. Here that would put one
  // phone over the whole wall, and a same-origin frame is allowed to by default.
  Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('Phones on the wall stay in their frames'));
  const slot = storageSlot();
  const code = (params.get('code') ?? '').replace(/\D/g, '') || undefined;
  const name = params.get('name') ?? undefined;
  const storage = slot ? slotStorage(localStorage, slot) : localStorage;

  const savedCode = (): string | null => {
    try {
      const value: unknown = JSON.parse(storage.getItem(STORAGE_KEYS.playerSession) ?? 'null');
      return isSavedPlayerSession(value) ? value.code : null;
    } catch {
      return null;
    }
  };

  // Auto-join: enter the room as `name` before the app starts, so the app finds
  // a saved session and comes up already in the room, the way a returning phone does.
  if (code && name && savedCode() !== code) {
    const client = createPhoneClient();
    client.forgetSaved();
    await joinAs(client, code, name);
    client.dispose();
  }

  const { mountPhone } = await import('../phone/index.ts');
  let mounted: { dispose(): void } | null = mountPhone(app, code ? { code } : {});

  (window as FrameWindow).__wall = {
    drop: signal.drop,
    restore: signal.restore,
    async leave() {
      mounted?.dispose();
      mounted = null;
      app.textContent = '';
      signal.restore();
      const client = createPhoneClient();
      const back = await Promise.race([client.rejoinSaved(), new Promise<null>((done) => setTimeout(() => done(null), 3000))]);
      if (back?.ok) client.leave();
      client.forgetSaved();
      client.dispose();
    },
  };
}

async function hostFrame(): Promise<void> {
  const slot = storageSlot();
  const storage = slot ? slotStorage(localStorage, slot) : localStorage;
  let mounted: { dispose(): void } | null = null;

  const clear = (): void => {
    mounted?.dispose();
    mounted = null;
    app.textContent = '';
    app.className = '';
  };

  const hasRoom = (): boolean => {
    try {
      return isSavedHostSession(JSON.parse(storage.getItem(STORAGE_KEYS.hostSession) ?? 'null'));
    } catch {
      return false;
    }
  };

  const host = async (audioContext?: AudioContext): Promise<void> => {
    const { mountHost } = await import('../host/index.ts');
    clear();
    mounted = mountHost(app, { ...(audioContext ? { audioContext } : {}), onExit: () => void landing() });
  };

  // The same landing page as the real site; its Start click is what unlocks sound.
  const landing = async (): Promise<void> => {
    const { mountLanding } = await import('../host/landing.ts');
    clear();
    mounted = mountLanding(app, {
      onStart: () => {
        let context: AudioContext | undefined;
        try {
          context = new AudioContext({ latencyHint: 'interactive' });
          void context.resume();
        } catch {
          context = undefined;
        }
        void host(context);
      },
      onJoin: () => undefined,
    });
  };

  // A room already saved for this slot is resumed straight away, as after a refresh.
  await (hasRoom() ? host() : landing());
}

// ===========================================================================
// The wall
// ===========================================================================

const PHONE_W = 390;
const PHONE_H = 844;
const BAR_H = 20;
const GAP = 6;
const HOST_SLOT = 'host';
const STATE_KEY = 'pocketpad:wall';
const STICK_POINTER = 9001;
const BUTTON_POINTER = 9100;

interface PhoneState {
  slot: string;
  name: string;
  sideways: boolean;
}

interface BotState {
  slot: string;
  name: string;
}

interface WallState {
  phones: PhoneState[];
  bots: BotState[];
  nextPhone: number;
  nextBot: number;
  sideways: boolean;
  layout: 'auto' | 'side' | 'below';
  autoJoin: boolean;
}

interface PhoneTile {
  state: PhoneState;
  el: HTMLElement;
  screen: HTMLElement;
  frame: HTMLIFrameElement;
  /** The room code the frame was last opened with. */
  code: string | null;
  off: boolean;
  offButton: HTMLButtonElement;
}

interface BotEntry {
  state: BotState;
  el: HTMLElement;
  client: PhoneClient | null;
  bot: Bot | null;
  code: string | null;
  stop: (() => void) | null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', undefined, label);
  node.type = 'button';
  node.title = title;
  node.addEventListener('click', onClick);
  return node;
}

function loadState(): WallState {
  const fresh: WallState = { phones: [], bots: [], nextPhone: 0, nextBot: 0, sideways: false, layout: 'auto', autoJoin: true };
  try {
    const saved = JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null') as Partial<WallState> | null;
    if (!saved || !Array.isArray(saved.phones) || !Array.isArray(saved.bots)) return fresh;
    return { ...fresh, ...saved };
  } catch {
    return fresh;
  }
}

function wall(): void {
  document.documentElement.classList.add('wall-page');
  document.body.classList.add('wall');
  const state = loadState();
  const save = (): void => {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
      // The wall still works; it just will not come back the same after a reload.
    }
  };
  const hostStorage = slotStorage(localStorage, HOST_SLOT);
  const frameUrl = (query: Record<string, string>): string => {
    const search = new URLSearchParams(query);
    if (params.has('demo')) search.set('demo', '');
    return `${location.pathname}?${search.toString()}`;
  };

  const tiles: PhoneTile[] = [];
  const bots: BotEntry[] = [];
  let roomCode: string | null = null;
  let keysSlot: string | null = null;

  // ---- Page skeleton ----

  const bar = el('header', 'wall-bar');
  const roomLabel = el('span', 'wall-room');
  const main = el('main', 'wall-main');
  const hostBox = el('section', 'wall-host');
  const side = el('section', 'wall-side');
  const phonesBox = el('div', 'wall-phones');
  const botsBox = el('div', 'wall-bots');
  side.append(phonesBox, botsBox);
  main.append(hostBox, side);
  app.append(bar, main);

  const hostFrameEl = el('iframe');
  hostFrameEl.name = SLOT_NAME_PREFIX + HOST_SLOT;
  hostFrameEl.title = 'Host';
  hostFrameEl.allow = 'autoplay; fullscreen';
  hostFrameEl.src = frameUrl({ frame: 'host', slot: HOST_SLOT });
  hostBox.append(hostFrameEl);

  const group = (label: string, ...nodes: HTMLElement[]): HTMLElement => {
    const box = el('div', 'wall-group');
    box.append(el('span', undefined, label), ...nodes);
    return box;
  };

  const addPhoneButton = button('+1', 'Add a phone', () => addPhones(1));
  const addPhonesButton = button('+4', 'Add four phones', () => addPhones(4));
  const addBotButton = button('+1', 'Add a scripted player', () => addBots(1));
  const fillButton = button('Fill', `Add bots until the room has ${MAX_PLAYERS} players`, () => addBots(MAX_PLAYERS));
  const noBotsButton = button('None', 'Remove every bot', () => {
    for (const bot of [...bots]) removeBot(bot);
  });
  const uprightButton = button('Upright', 'Hold every phone upright', () => turnAll(false));
  const sidewaysButton = button('Sideways', 'Hold every phone sideways', () => turnAll(true));
  const layoutButton = button('', 'Where the phones go: beside the host or below it', () => {
    state.layout = state.layout === 'auto' ? 'side' : state.layout === 'side' ? 'below' : 'auto';
    save();
    refresh();
  });
  const autoJoinButton = button('Auto-join', 'New phones join the room by themselves. Off: they start at the join screen.', () => {
    state.autoJoin = !state.autoJoin;
    save();
    refresh();
  });
  const resetButton = button('Reset', 'Remove every phone and bot from the room and the wall', () => void reset());

  bar.append(
    el('b', undefined, 'Wall'),
    roomLabel,
    group('Phones', addPhoneButton, addPhonesButton, uprightButton, sidewaysButton, autoJoinButton),
    group('Bots', addBotButton, fillButton, noBotsButton),
    group('Layout', layoutButton),
    resetButton,
    el('span', 'wall-hint', 'Click a phone for keys: arrows/WASD · Space K L'),
  );

  const total = (): number => tiles.length + bots.length;

  // ---- Phones ----

  function openTile(tile: PhoneTile): void {
    const query: Record<string, string> = { frame: 'phone', slot: tile.state.slot };
    if (roomCode) {
      query.code = roomCode;
      if (state.autoJoin) query.name = tile.state.name;
    }
    tile.code = roomCode;
    tile.off = false;
    tile.frame.src = frameUrl(query);
  }

  function makeTile(phone: PhoneState): PhoneTile {
    const box = el('div', 'wall-phone');
    const nameEl = el('span', 'wall-phone__name', phone.name);
    nameEl.title = 'Give this phone the keyboard';
    const tileBar = el('div', 'wall-phone__bar');
    const screen = el('div', 'wall-phone__screen');
    const frame = el('iframe');
    frame.name = SLOT_NAME_PREFIX + phone.slot;
    frame.title = phone.name;
    frame.allow = "autoplay; accelerometer; gyroscope; fullscreen 'none'";
    screen.append(frame);

    const tile: PhoneTile = { state: phone, el: box, screen, frame, code: null, off: false, offButton: null as unknown as HTMLButtonElement };
    tile.offButton = button('⏻', 'Cut this phone’s connection, or bring it back', () => {
      const hooks = (frame.contentWindow as FrameWindow | null)?.__wall;
      if (!hooks) return;
      tile.off = !tile.off;
      if (tile.off) hooks.drop();
      else hooks.restore();
      refresh();
    });
    tileBar.append(
      nameEl,
      button('↺', 'Turn this phone', () => {
        phone.sideways = !phone.sideways;
        save();
        refresh();
      }),
      tile.offButton,
      button('⟳', 'Reload this phone, like a page refresh', () => {
        tile.off = false;
        frame.contentWindow?.location.reload();
        refresh();
      }),
      button('✕', 'Leave the room and remove this phone', () => void removeTile(tile)),
    );
    box.append(tileBar, screen);
    nameEl.addEventListener('click', () => giveKeys(phone.slot));
    frame.addEventListener('load', () => hookFrame(tile));
    phonesBox.append(box);
    tiles.push(tile);
    openTile(tile);
    return tile;
  }

  function addPhones(count: number): void {
    for (let i = 0; i < count && total() < MAX_PLAYERS; i++) {
      const index = state.nextPhone++;
      const phone: PhoneState = { slot: `p${index}`, name: phoneName(index), sideways: state.sideways };
      state.phones.push(phone);
      makeTile(phone);
    }
    save();
    refresh();
  }

  async function removeTile(tile: PhoneTile): Promise<void> {
    const index = tiles.indexOf(tile);
    if (index < 0) return;
    tiles.splice(index, 1);
    state.phones = state.phones.filter((phone) => phone !== tile.state);
    if (keysSlot === tile.state.slot) giveKeys(null);
    save();
    tile.el.hidden = true;
    refresh();
    try {
      await (tile.frame.contentWindow as FrameWindow | null)?.__wall?.leave();
    } catch {
      // The frame may be mid-load; the player then stays in the room, asleep.
    }
    clearSlot(tile.state.slot);
    tile.el.remove();
  }

  function clearSlot(slot: string): void {
    slotStorage(localStorage, slot).removeItem(STORAGE_KEYS.playerSession);
  }

  function turnAll(sideways: boolean): void {
    state.sideways = sideways;
    for (const phone of state.phones) phone.sideways = sideways;
    save();
    refresh();
  }

  // ---- Bots ----

  function setBotState(bot: BotEntry, value: 'waiting' | 'joining' | 'in' | 'out'): void {
    bot.el.dataset.state = value;
  }

  function makeBot(botState: BotState): BotEntry {
    const chip = el('span', 'wall-bot', botState.name);
    const entry: BotEntry = { state: botState, el: chip, client: null, bot: null, code: null, stop: null };
    chip.append(button('✕', 'Leave the room and remove this bot', () => removeBot(entry)));
    setBotState(entry, 'waiting');
    botsBox.append(chip);
    bots.push(entry);
    if (roomCode) void startBot(entry, roomCode);
    return entry;
  }

  function stopBot(entry: BotEntry): void {
    entry.stop?.();
    entry.stop = null;
    entry.bot?.dispose();
    entry.bot = null;
    entry.client?.dispose();
    entry.client = null;
    entry.code = null;
  }

  async function startBot(entry: BotEntry, code: string): Promise<void> {
    stopBot(entry);
    setBotState(entry, 'joining');
    const client = createPhoneClient({ storage: slotStorage(localStorage, entry.state.slot) });
    entry.client = client;
    entry.code = code;
    // The same bot as before the wall was reloaded, if its room is still this one.
    let result: JoinResult = { ok: false, reason: 'no-session' };
    if (client.savedSession()?.code === code) result = await client.rejoinSaved();
    if (entry.client !== client) return;
    if (!result.ok) {
      client.forgetSaved();
      result = await joinAs(client, code, entry.state.name);
    }
    if (entry.client !== client) return;
    if (!result.ok) {
      // Room full, locked or gone: nothing a bot can do about it.
      setBotState(entry, 'out');
      entry.el.title = result.reason === 'error' ? result.code : result.reason;
      return;
    }
    entry.el.title = '';
    setBotState(entry, 'in');
    entry.bot = new Bot(client);
    entry.stop = client.connection.subscribe((connection) => {
      if (connection.status === 'kicked') removeBot(entry, false);
      else if (connection.status === 'closed' || connection.status === 'replaced') setBotState(entry, 'out');
      else if (connection.status === 'open') setBotState(entry, 'in');
      else setBotState(entry, 'joining');
    });
  }

  function addBots(count: number): void {
    for (let i = 0; i < count && total() < MAX_PLAYERS; i++) {
      const index = state.nextBot++;
      const botState: BotState = { slot: `b${index}`, name: botName(index) };
      state.bots.push(botState);
      makeBot(botState);
    }
    save();
    refresh();
  }

  function removeBot(entry: BotEntry, leave = true): void {
    const index = bots.indexOf(entry);
    if (index < 0) return;
    bots.splice(index, 1);
    state.bots = state.bots.filter((bot) => bot !== entry.state);
    if (leave) entry.client?.leave();
    stopBot(entry);
    clearSlot(entry.state.slot);
    entry.el.remove();
    save();
    refresh();
  }

  window.setInterval(() => {
    const now = performance.now();
    for (const entry of bots) entry.bot?.tick(now);
  }, BOT_TICK_MS);

  async function reset(): Promise<void> {
    for (const bot of [...bots]) removeBot(bot);
    await Promise.all([...tiles].map((tile) => removeTile(tile)));
    state.nextPhone = 0;
    state.nextBot = 0;
    save();
    refresh();
  }

  // ---- The room ----

  function hostWindow(): FrameWindow | null {
    return hostFrameEl.contentWindow as FrameWindow | null;
  }

  /** The host frame's room code: from its saved session, which exists in every build. */
  function readRoomCode(): string | null {
    try {
      const value: unknown = JSON.parse(hostStorage.getItem(STORAGE_KEYS.hostSession) ?? 'null');
      return isSavedHostSession(value) ? value.code : null;
    } catch {
      return null;
    }
  }

  /** The latest snapshot the wall can see: the host's (dev builds), else a bot's. */
  function snapshot(): RoomSnapshot | null {
    try {
      const shell = hostWindow()?.__pocketpad;
      const room = shell?.room();
      if (room && room.code === roomCode) return room;
    } catch {
      // The host has no room yet.
    }
    for (const entry of bots) {
      const room = entry.client?.room.get();
      if (room && room.code === roomCode) return room;
    }
    return null;
  }

  function watchRoom(): void {
    const code = readRoomCode();
    if (code !== roomCode) {
      roomCode = code;
      if (code) {
        // A new room: every phone and bot moves to it.
        for (const tile of tiles) if (tile.code !== code) openTile(tile);
        for (const entry of bots) if (entry.code !== code) void startBot(entry, code);
      } else {
        for (const entry of bots) {
          stopBot(entry);
          setBotState(entry, 'waiting');
        }
      }
      refresh();
    }
    const room = snapshot();
    roomLabel.textContent = '';
    if (!roomCode) {
      roomLabel.textContent = 'No room yet: press Start a game';
    } else {
      roomLabel.append('Room ', el('strong', undefined, `${roomCode.slice(0, 3)} ${roomCode.slice(3)}`));
      if (room) roomLabel.append(` · ${room.players.length} in · ${room.phase}${room.paused ? ' (paused)' : ''}`);
    }
  }

  // ---- Keyboard ----

  const heldDirs = new Set<Direction>();
  const heldButtons = new Set<number>();

  function tileFor(slot: string | null): PhoneTile | null {
    return tiles.find((tile) => tile.state.slot === slot) ?? null;
  }

  function frameDocument(tile: PhoneTile | null): Document | null {
    try {
      return tile?.frame.contentDocument ?? null;
    } catch {
      return null;
    }
  }

  function fire(target: Element, type: string, pointerId: number, x: number, y: number): void {
    const view = target.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!view) return;
    target.dispatchEvent(
      new view.PointerEvent(type, {
        pointerId,
        pointerType: 'touch',
        isPrimary: false,
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }

  function centre(target: Element): { x: number; y: number } {
    const box = target.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }

  /** Puts the focused phone's stick where the held direction keys say. */
  function driveStick(doc: Document): void {
    const stick = doc.querySelector<HTMLElement>('.ppk-stick');
    if (!stick) return;
    const at = centre(stick);
    const vector = stickVector(heldDirs);
    const idle = stick.classList.contains('is-idle');
    if (vector.x === 0 && vector.y === 0) {
      if (!idle) fire(stick, 'pointerup', STICK_POINTER, at.x, at.y);
      return;
    }
    if (idle) fire(stick, 'pointerdown', STICK_POINTER, at.x, at.y);
    // The kit may have drawn the controller turned; push the way the stick sees it.
    const stage = stick.closest<HTMLElement>('.ppk-stage');
    const view = doc.defaultView;
    const transform = stage && view ? view.getComputedStyle(stage).transform : 'none';
    const pointer = throughTransform(vector, transform);
    const travel = Number.parseFloat(stick.style.getPropertyValue('--ppk-r')) || 56;
    fire(stick, 'pointermove', STICK_POINTER, at.x + pointer.x * travel * 0.98, at.y + pointer.y * travel * 0.98);
  }

  function buttonTargets(doc: Document): HTMLElement[] {
    const found = [...doc.querySelectorAll<HTMLElement>('.ppk-btn')];
    const zone = doc.querySelector<HTMLElement>('.ppk-tap');
    return zone ? [zone, ...found] : found;
  }

  function driveButton(doc: Document, index: number, down: boolean): void {
    const target = buttonTargets(doc)[index];
    if (!target) return;
    const at = centre(target);
    fire(target, down ? 'pointerdown' : 'pointerup', BUTTON_POINTER + index, at.x, at.y);
  }

  function releaseKeys(): void {
    const doc = frameDocument(tileFor(keysSlot));
    heldDirs.clear();
    if (doc) {
      driveStick(doc);
      for (const index of heldButtons) driveButton(doc, index, false);
    }
    heldButtons.clear();
  }

  function giveKeys(slot: string | null): void {
    if (slot === keysSlot) return;
    releaseKeys();
    keysSlot = slot;
    refresh();
  }

  function isTyping(target: EventTarget | null): boolean {
    const node = target as HTMLElement | null;
    const tag = node?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node?.isContentEditable === true;
  }

  function onKey(event: KeyboardEvent, down: boolean): void {
    if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    const action = keyAction(event.key);
    const doc = frameDocument(tileFor(keysSlot));
    if (!action || !doc) return;
    if (action.kind === 'dir') {
      if (!doc.querySelector('.ppk-stick')) return;
      event.preventDefault();
      if (down === heldDirs.has(action.dir)) return;
      if (down) heldDirs.add(action.dir);
      else heldDirs.delete(action.dir);
      driveStick(doc);
    } else {
      if (!buttonTargets(doc)[action.index]) return;
      event.preventDefault();
      if (down === heldButtons.has(action.index)) return;
      if (down) heldButtons.add(action.index);
      else heldButtons.delete(action.index);
      driveButton(doc, action.index, down);
    }
  }

  function listenForKeys(view: Window): void {
    view.addEventListener('keydown', (event) => onKey(event, true), true);
    view.addEventListener('keyup', (event) => onKey(event, false), true);
  }

  /** Runs after every load of a phone frame: its window is new each time. */
  function hookFrame(tile: PhoneTile): void {
    let view: Window | null = null;
    try {
      view = tile.frame.contentWindow;
      // Touching the document throws if the frame somehow left this origin.
      void view?.document;
    } catch {
      view = null;
    }
    if (!view) return;
    listenForKeys(view);
    // A real click or tap in the frame gives that phone the keyboard.
    view.addEventListener('pointerdown', (event) => event.isTrusted && giveKeys(tile.state.slot), true);
    if (keysSlot === tile.state.slot) {
      heldDirs.clear();
      heldButtons.clear();
    }
  }

  listenForKeys(window);
  window.addEventListener('blur', () => {
    // Focus moving into a frame also blurs this window; keys are only dropped when it truly leaves.
    window.setTimeout(() => {
      if (!document.hasFocus()) releaseKeys();
    }, 0);
  });

  // ---- Layout ----

  function refresh(): void {
    const room = Boolean(roomCode);
    const space = MAX_PLAYERS - total();
    addPhoneButton.disabled = space < 1;
    addPhonesButton.disabled = space < 1;
    addBotButton.disabled = space < 1;
    fillButton.disabled = space < 1 || !room;
    noBotsButton.disabled = bots.length === 0;
    uprightButton.classList.toggle('is-on', tiles.length > 0 && tiles.every((tile) => !tile.state.sideways));
    sidewaysButton.classList.toggle('is-on', tiles.length > 0 && tiles.every((tile) => tile.state.sideways));
    autoJoinButton.classList.toggle('is-on', state.autoJoin);
    layoutButton.textContent = state.layout === 'auto' ? 'Auto' : state.layout === 'side' ? 'Beside' : 'Below';
    botsBox.hidden = bots.length === 0;

    for (const tile of tiles) {
      tile.el.classList.toggle('is-keys', tile.state.slot === keysSlot);
      tile.el.classList.toggle('is-off', tile.off);
      tile.offButton.classList.toggle('is-bad', tile.off);
    }
    arrange();
  }

  /** One cell size for all phones: wide enough for a sideways one, tall enough for an upright one. */
  function cell(): { w: number; h: number } {
    return {
      w: tiles.some((tile) => tile.state.sideways) ? PHONE_H : PHONE_W,
      h: tiles.some((tile) => !tile.state.sideways) ? PHONE_H : PHONE_W,
    };
  }

  /**
   * Gives the host a 16:9 box and the phones the rest, beside it or below it,
   * whichever leaves the phones larger; then sizes every phone to fit.
   */
  function arrange(): void {
    const style = getComputedStyle(main);
    const availW = main.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
    const availH = main.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom);
    if (availW <= 0 || availH <= 0) return;
    const mainGap = 8;
    const hostSize = (maxW: number, maxH: number): { w: number; h: number } => {
      const w = Math.max(160, Math.min(maxW, (maxH * 16) / 9));
      return { w: Math.floor(w), h: Math.floor((w * 9) / 16) };
    };

    if (total() === 0) {
      const host = hostSize(availW, availH);
      main.dataset.layout = 'side';
      main.dataset.phones = '0';
      hostBox.style.width = `${host.w}px`;
      hostBox.style.height = `${host.h}px`;
      return;
    }
    main.dataset.phones = String(total());

    const { w: cellW, h: cellH } = cell();
    // Room the bot chips will need under the phones, roughly.
    const botsH = (width: number): number => (bots.length === 0 ? 0 : 26 * Math.ceil((bots.length * 80) / Math.max(80, width)) + GAP);
    const beside = hostSize(availW * 0.72, availH);
    const below = hostSize(availW, availH * 0.62);
    const besideArea = { w: availW - beside.w - mainGap, h: availH };
    const belowArea = { w: availW, h: availH - below.h - mainGap };
    const count = Math.max(1, tiles.length);
    const besideFit = bestGrid(count, besideArea.w, besideArea.h - botsH(besideArea.w), cellW, cellH, BAR_H, GAP);
    const belowFit = bestGrid(count, belowArea.w, belowArea.h - botsH(belowArea.w), cellW, cellH, BAR_H, GAP);
    const layout = state.layout === 'auto' ? (belowFit.scale > besideFit.scale * 1.05 ? 'below' : 'side') : state.layout;
    const host = layout === 'side' ? beside : below;
    main.dataset.layout = layout;
    hostBox.style.width = `${host.w}px`;
    hostBox.style.height = `${host.h}px`;
    fit();
  }

  /** Sizes every phone so they all fit the space they have, as large as possible. */
  function fit(): void {
    if (tiles.length === 0) return;
    const areaW = phonesBox.clientWidth;
    const areaH = phonesBox.clientHeight;
    if (areaW <= 0 || areaH <= 0) return;
    const { w: cellW, h: cellH } = cell();
    const scale = Math.max(0.08, Math.min(1, bestGrid(tiles.length, areaW, areaH, cellW, cellH, BAR_H, GAP).scale));
    for (const tile of tiles) {
      const w = tile.state.sideways ? PHONE_H : PHONE_W;
      const h = tile.state.sideways ? PHONE_W : PHONE_H;
      tile.el.style.width = `${Math.floor(cellW * scale)}px`;
      tile.screen.style.width = `${Math.floor(w * scale)}px`;
      tile.screen.style.height = `${Math.floor(h * scale)}px`;
      tile.frame.style.width = `${w}px`;
      tile.frame.style.height = `${h}px`;
      tile.frame.style.transform = `scale(${scale})`;
    }
  }

  window.addEventListener('resize', refresh);
  new ResizeObserver(() => fit()).observe(phonesBox);

  // ---- Start: the wall as it was before a reload ----

  roomCode = readRoomCode();
  for (const phone of state.phones) makeTile(phone);
  for (const bot of state.bots) makeBot(bot);
  refresh();
  watchRoom();
  window.setInterval(watchRoom, 400);
}

// ---------------------------------------------------------------------------

const role = params.get('frame');
if (role === 'phone') void phoneFrame();
else if (role === 'host') void hostFrame();
else wall();

// The parts of the dev wall (client/wall.html) that hold no DOM: the scripted
// player that fills a room, and the keyboard-to-controller mapping. Kept apart
// from wall.ts so they can be unit-tested.

import { applyPartPatch, findPart } from '../../../shared/controller.ts';
import type {
  AxisPart,
  ButtonPart,
  ChoiceListPart,
  ControllerScreen,
  Drawing,
  DrawPadPart,
  PartEvent,
  PartId,
  TextInputPart,
} from '../../../shared/controller.ts';
import { LOBBY_STICK_ID } from '../../../shared/protocol.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../../shared/protocol.ts';

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Names for the wall's simulated phones, in order. */
export const PHONE_NAMES = ['Sam', 'Priya', 'Jo', 'Mateo', 'Aiko', 'Lena', 'Omar', 'Tunde', 'Freya', 'Kai', 'Noor', 'Bea'] as const;

export function phoneName(index: number): string {
  return PHONE_NAMES[index % PHONE_NAMES.length] + (index >= PHONE_NAMES.length ? String(Math.floor(index / PHONE_NAMES.length) + 1) : '');
}

export function botName(index: number): string {
  return `Bot ${index + 1}`;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface GridFit {
  /** How much each phone is shrunk. 0 when nothing fits. */
  scale: number;
  cols: number;
}

/**
 * The largest scale at which `count` cells of `cellW` x `cellH` fit an area as a
 * grid, each cell with `barH` of unscaled height above it and `gap` between cells.
 */
export function bestGrid(count: number, areaW: number, areaH: number, cellW: number, cellH: number, barH: number, gap: number): GridFit {
  let best: GridFit = { scale: 0, cols: 1 };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const scale = Math.min((areaW - gap * (cols - 1)) / cols / cellW, (areaH - gap * (rows - 1) - barH * rows) / rows / cellH);
    if (scale > best.scale) best = { scale, cols };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

export type Direction = 'up' | 'down' | 'left' | 'right';

export type KeyAction = { kind: 'dir'; dir: Direction } | { kind: 'button'; index: number };

const KEYS: Record<string, KeyAction> = {
  arrowup: { kind: 'dir', dir: 'up' },
  w: { kind: 'dir', dir: 'up' },
  arrowdown: { kind: 'dir', dir: 'down' },
  s: { kind: 'dir', dir: 'down' },
  arrowleft: { kind: 'dir', dir: 'left' },
  a: { kind: 'dir', dir: 'left' },
  arrowright: { kind: 'dir', dir: 'right' },
  d: { kind: 'dir', dir: 'right' },
  ' ': { kind: 'button', index: 0 },
  j: { kind: 'button', index: 0 },
  k: { kind: 'button', index: 1 },
  l: { kind: 'button', index: 2 },
};

/** What a key does on the focused phone: arrows or WASD steer, Space/J, K and L are the buttons. */
export function keyAction(key: string): KeyAction | null {
  return KEYS[key.toLowerCase()] ?? null;
}

/** The stick vector for the held directions, in controller space (x right, y down), length 0 or 1. */
export function stickVector(held: ReadonlySet<Direction>): { x: number; y: number } {
  const x = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  const y = (held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0);
  const length = Math.hypot(x, y);
  return length === 0 ? { x: 0, y: 0 } : { x: x / length, y: y / length };
}

/**
 * Turns a vector in controller space into one in the frame's client space,
 * through the 2D transform the kit drew the controller with (`matrix(a, b, c, d, …)`
 * from the computed style). A sideways controller on an upright phone is drawn
 * rotated, so "stick right" is not "pointer right".
 */
export function throughTransform(vector: { x: number; y: number }, transform: string): { x: number; y: number } {
  const match = /^matrix\(([^)]+)\)$/.exec(transform.trim());
  if (!match) return vector;
  const [a, b, c, d] = match[1]!.split(',').map((part) => Number(part));
  if (![a, b, c, d].every((n) => Number.isFinite(n))) return vector;
  const x = a! * vector.x + c! * vector.y;
  const y = b! * vector.x + d! * vector.y;
  // Only the direction matters: scale is taken out so the caller's distance holds.
  const length = Math.hypot(x, y);
  const wanted = Math.hypot(vector.x, vector.y);
  return length === 0 ? { x: 0, y: 0 } : { x: (x / length) * wanted, y: (y / length) * wanted };
}

// ---------------------------------------------------------------------------
// The scripted player
// ---------------------------------------------------------------------------

/** The slice of the net layer's PhoneClient a bot uses. */
export interface BotClient {
  room: { get(): RoomSnapshot | null };
  inputs: { set(partId: PartId, x: number, y: number): void; releaseAll(immediately?: boolean): void };
  me(): PlayerPublic | null;
  setReady(ready: boolean): void;
  sendEvent(partId: PartId, event: PartEvent, rev: number): boolean;
  onHostMessage(listener: (payload: HostToPhone) => void): () => void;
}

export interface BotOptions {
  /** Returns 0..1. Default Math.random. */
  random?: () => number;
}

/** How often the wall calls `tick`. */
export const BOT_TICK_MS = 80;

/** The lobby stick a bot wanders the lobby floor with (PLAN 5.4). */
const LOBBY_STICK = { id: LOBBY_STICK_ID } as const;

const WORDS = ['banana', 'robot', 'castle', 'sock', 'volcano', 'penguin', 'pizza', 'ghost', 'rocket', 'cactus', 'whale', 'umbrella'];
const INKS = ['#2b2140', '#ff4d5e', '#3d5bf5', '#2fbf5b'];

interface Press {
  nextAt: number;
  /** Set while the button is held: when to let go, and when it went down. */
  upAt: number | null;
  downAt: number;
}

/**
 * A player with no phone. It reads the controller screen the host sends and
 * does something plausible with every part: readies up, wanders the stick,
 * presses buttons, taps, picks options, sends a word, hands in a scribble
 * (drawn stroke by stroke first, on a live pad). It exists to fill a room, not
 * to play well.
 */
export class Bot {
  private readonly client: BotClient;
  private readonly random: () => number;
  private readonly stop: () => void;

  private screen: ControllerScreen | null = null;
  private rev = 0;
  private phase: string | null = null;
  private readyAt: number | null = null;
  /** Where the stick is, and where it is drifting to. */
  private stick = { x: 0, y: 0, targetX: 0, targetY: 0, retargetAt: 0 };
  private presses = new Map<PartId, Press>();
  /** When to answer the current form, and whether it has been answered. */
  private answerAt: number | null = null;
  private answered = false;
  /** A live drawing being "drawn": its stroke events still to send, one a tick, then the drawing. */
  private drawingQueue: PartEvent[] = [];
  private moving = false;
  /** In the lobby: when the current stroll, or the current pause, ends. */
  private strollUntil = 0;
  private strolling = false;
  /** The way the last stroll went: the next one mostly turns back, so a bot meanders instead of drifting to a wall. */
  private heading = Number.NaN;

  constructor(client: BotClient, options: BotOptions = {}) {
    this.client = client;
    this.random = options.random ?? Math.random;
    this.stop = client.onHostMessage((payload) => this.receive(payload));
  }

  /** The screen the host last put on this bot's "phone". */
  get current(): ControllerScreen | null {
    return this.screen;
  }

  dispose(): void {
    this.stop();
    this.client.inputs.releaseAll(true);
  }

  private between(min: number, max: number): number {
    return min + this.random() * (max - min);
  }

  private receive(payload: HostToPhone): void {
    if (payload[0] === 's') {
      const next = payload[1];
      // A re-send of the same layout (a reconnect) keeps what the bot was doing.
      const same = next !== null && this.screen !== null && layoutKey(next) === layoutKey(this.screen);
      this.screen = next === null ? null : structuredCloneSafe(next);
      this.rev = payload[2];
      if (!same) this.resetScreenState();
    } else if (payload[0] === 'p') {
      if (payload[3] !== this.rev || !this.screen) return;
      const part = findPart(this.screen, payload[1]);
      if (part) applyPartPatch(part, payload[2]);
    }
  }

  private resetScreenState(): void {
    this.presses.clear();
    this.answerAt = null;
    this.answered = false;
    this.drawingQueue = [];
    if (this.moving) this.client.inputs.releaseAll();
    this.moving = false;
    this.stick = { x: 0, y: 0, targetX: 0, targetY: 0, retargetAt: 0 };
  }

  /** One step of behaviour. `now` is any steadily rising clock in ms. */
  tick(now: number): void {
    const room = this.client.room.get();
    const me = this.client.me();
    if (!room || !me) return;

    if (room.phase !== this.phase) {
      this.phase = room.phase;
      this.readyAt = null;
    }
    if (room.phase === 'intro' && !me.ready) {
      this.readyAt ??= now + this.between(600, 2600);
      if (now >= this.readyAt) {
        this.client.setReady(true);
        this.readyAt = null;
      }
    }

    // The lobby has no controller screen, only the little stick on the waiting screen.
    if (room.phase === 'lobby' && room.hostConnected && !this.screen) {
      this.wander(now);
      return;
    }

    const active = (room.phase === 'playing' || room.phase === 'intro') && room.hostConnected && !room.paused;
    const screen = this.screen;
    if (!active || !screen) {
      this.rest(now);
      return;
    }

    switch (screen.template) {
      case 'gamepad':
        this.steer(screen.left, now);
        for (const button of screen.right) this.press(button, now, 500, 2600);
        break;
      case 'tap':
        if (!screen.zone.disabled) this.tapZone(screen.zone.id, now);
        break;
      case 'form':
        // Forms are answered once the game is on, not while people are still reading the rules.
        if (room.phase !== 'playing') break;
        this.answer(screen.content, now);
        if (screen.action && this.answeredOrNothingToAnswer(screen.content)) this.press(screen.action, now, 1500, 4000);
        break;
      case 'message':
        if (room.phase === 'playing' && screen.action) this.press(screen.action, now, 1500, 4000);
        break;
    }
  }

  /**
   * The lobby floor: a stroll in some direction, then a pause, and again. Some
   * pauses are long, so the floor is never a swarm.
   */
  private wander(now: number): void {
    if (now >= this.strollUntil) {
      this.strolling = !this.strolling && this.random() < 0.75;
      this.strollUntil = now + (this.strolling ? this.between(700, 2000) : this.between(600, 4200));
      if (this.strolling) {
        this.heading = Number.isNaN(this.heading) ? this.random() * Math.PI * 2 : this.heading + Math.PI + this.between(-1.3, 1.3);
        const strength = this.between(0.55, 1);
        this.stick.targetX = Math.cos(this.heading) * strength;
        this.stick.targetY = Math.sin(this.heading) * strength;
      }
    }
    if (this.strolling) {
      this.stick.x += (this.stick.targetX - this.stick.x) * 0.3;
      this.stick.y += (this.stick.targetY - this.stick.y) * 0.3;
      this.client.inputs.set(LOBBY_STICK.id, this.stick.x, this.stick.y);
      this.moving = true;
      return;
    }
    if (this.moving) {
      this.client.inputs.releaseAll();
      this.moving = false;
      this.stick.x = 0;
      this.stick.y = 0;
    }
  }

  /** Lets go of everything, sending the `up` for any held button. */
  private rest(now: number): void {
    if (this.moving) {
      this.client.inputs.releaseAll();
      this.moving = false;
      this.stick.x = 0;
      this.stick.y = 0;
    }
    for (const [id, press] of this.presses) {
      if (press.upAt === null) continue;
      this.client.sendEvent(id, { n: 'up', ms: Math.max(0, Math.round(now - press.downAt)) }, this.rev);
      press.upAt = null;
    }
  }

  private steer(part: AxisPart, now: number): void {
    const stick = this.stick;
    if (now >= stick.retargetAt) {
      stick.retargetAt = now + this.between(600, 2200);
      if (this.random() < 0.15) {
        stick.targetX = 0;
        stick.targetY = 0;
      } else {
        const angle = this.random() * Math.PI * 2;
        const strength = this.between(0.6, 1);
        stick.targetX = Math.cos(angle) * strength;
        stick.targetY = Math.sin(angle) * strength;
      }
      const flat = part.type === 'joystick' ? part.mode === 'horizontal' : (part.axes ?? 'x') === 'x';
      if (flat) stick.targetY = 0;
    }
    stick.x += (stick.targetX - stick.x) * 0.25;
    stick.y += (stick.targetY - stick.y) * 0.25;
    this.client.inputs.set(part.id, stick.x, stick.y);
    this.moving = true;
  }

  private press(button: ButtonPart, now: number, minGap: number, maxGap: number): void {
    let press = this.presses.get(button.id);
    if (!press) {
      press = { nextAt: now + this.between(minGap * 0.4, maxGap), upAt: null, downAt: 0 };
      this.presses.set(button.id, press);
    }
    if (press.upAt !== null) {
      if (now < press.upAt) return;
      this.client.sendEvent(button.id, { n: 'up', ms: Math.round(now - press.downAt) }, this.rev);
      press.upAt = null;
      press.nextAt = now + this.between(minGap, maxGap) + (button.cooldownMs ?? 0);
      return;
    }
    if (now < press.nextAt || button.disabled) return;
    this.client.sendEvent(button.id, { n: 'down' }, this.rev);
    press.downAt = now;
    press.upAt = now + (button.chargeMs ? this.between(0.15, 1) * button.chargeMs : this.between(40, 160));
  }

  private tapZone(id: PartId, now: number): void {
    let press = this.presses.get(id);
    if (!press) {
      press = { nextAt: now + this.between(200, 700), upAt: null, downAt: 0 };
      this.presses.set(id, press);
    }
    if (press.upAt !== null) {
      if (now < press.upAt) return;
      this.client.sendEvent(id, { n: 'up', ms: Math.round(now - press.downAt) }, this.rev);
      press.upAt = null;
      press.nextAt = now + this.between(260, 760);
      return;
    }
    if (now < press.nextAt) return;
    this.client.sendEvent(id, { n: 'down' }, this.rev);
    press.downAt = now;
    press.upAt = now + this.between(40, 90);
  }

  private answeredOrNothingToAnswer(content: { type: string }): boolean {
    return content.type === 'card' || this.answered;
  }

  private answer(content: ChoiceListPart | TextInputPart | DrawPadPart | { type: 'card' }, now: number): void {
    if (content.type === 'card' || this.answered) return;
    if (content.locked) return;
    if (content.type === 'draw' && this.drawingQueue.length > 0) {
      const event = this.drawingQueue.shift()!;
      this.client.sendEvent(content.id, event, this.rev);
      if (event.n === 'drawing') this.answered = true;
      return;
    }
    this.answerAt ??= now + this.between(1200, 4500);
    if (now < this.answerAt) return;
    this.answerAt = null;

    if (content.type === 'choice') {
      const ids = this.choose(content);
      if (ids.length === 0) return;
      if (content.live) this.client.sendEvent(content.id, { n: 'pick', ids }, this.rev);
      this.client.sendEvent(content.id, { n: 'choose', ids }, this.rev);
      this.answered = true;
    } else if (content.type === 'text') {
      const word = WORDS[Math.floor(this.random() * WORDS.length)] ?? 'hello';
      this.client.sendEvent(content.id, { n: 'text', text: word.slice(0, Math.max(1, content.maxLength)) }, this.rev);
      // A guessing box stays open: keep guessing now and then.
      if (content.repeat) this.answerAt = now + this.between(2500, 6000);
      else this.answered = true;
    } else {
      const drawing = this.scribble(content);
      if (content.live) {
        // Drawn as a person would: the strokes go out over the next ticks, then Done.
        this.drawingQueue = [...liveStream(drawing), { n: 'drawing', drawing }];
        return;
      }
      this.client.sendEvent(content.id, { n: 'drawing', drawing }, this.rev);
      this.answered = true;
    }
  }

  private choose(part: ChoiceListPart): string[] {
    const open = part.options.filter((option) => !option.disabled).map((option) => option.id);
    const max = Math.max(1, Math.min(part.max ?? 1, open.length));
    const min = Math.max(0, Math.min(part.min ?? 1, max));
    const count = Math.round(this.between(Math.max(min, 1), max));
    const picked: string[] = [];
    while (picked.length < count && open.length > 0) {
      picked.push(open.splice(Math.floor(this.random() * open.length), 1)[0]!);
    }
    return picked;
  }

  private scribble(part: DrawPadPart): Drawing {
    const aspect = part.aspect ?? 1;
    const height = 1000 / aspect;
    const colors = part.colors && part.colors.length > 0 ? part.colors : INKS;
    const sizes = part.sizes && part.sizes.length > 0 ? part.sizes : [12];
    const strokes: Drawing['strokes'] = [];
    const count = 2 + Math.floor(this.random() * 3);
    for (let s = 0; s < count; s++) {
      let x = this.between(150, 850);
      let y = this.between(0.15, 0.85) * height;
      const p: number[] = [];
      for (let i = 0; i < 14; i++) {
        p.push(Math.round(x), Math.round(y));
        x = Math.max(20, Math.min(980, x + this.between(-140, 140)));
        y = Math.max(20, Math.min(height - 20, y + this.between(-140, 140)));
      }
      strokes.push({
        c: colors[Math.floor(this.random() * colors.length)] ?? INKS[0]!,
        w: sizes[Math.floor(this.random() * sizes.length)] ?? 12,
        p,
      });
    }
    return { v: 1, aspect, bg: part.bg ?? '#ffffff', strokes };
  }
}

/** A live draw pad's events for a drawing: each stroke's start, its points a few at a time, its end. */
function liveStream(drawing: Drawing): PartEvent[] {
  const events: PartEvent[] = [];
  for (const stroke of drawing.strokes) {
    const [x = 0, y = 0, ...rest] = stroke.p;
    events.push({ n: 'stroke-start', c: stroke.c, w: stroke.w, x, y });
    for (let i = 0; i < rest.length; i += 6) events.push({ n: 'stroke-add', p: rest.slice(i, i + 6) });
    events.push({ n: 'stroke-end' });
  }
  return events;
}

/** Two screens with the same key are the same layout: template plus each part's id and type. */
function layoutKey(screen: ControllerScreen): string {
  const parts: string[] = [];
  const add = (part: { id: string; type: string } | undefined): void => {
    if (part) parts.push(`${part.type}:${part.id}`);
  };
  switch (screen.template) {
    case 'gamepad':
      add(screen.left);
      screen.right.forEach(add);
      break;
    case 'tap':
      add(screen.zone);
      break;
    case 'form':
      add(screen.content);
      add(screen.action);
      // A new prompt is a new question even when the parts match.
      parts.push(JSON.stringify(screen.prompt ?? null));
      break;
    case 'message':
      add(screen.status);
      add(screen.action);
      break;
  }
  return `${screen.template}|${parts.join(',')}`;
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

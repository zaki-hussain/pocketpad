// Dev-only demo of the controller kit: the real runtime, driven by a fake
// client, with a sample screen for each game in PLAN 6. Open /kit.html while
// `pnpm dev` runs.
//
// On a phone-sized window the controller fills the screen and the small pill
// at the bottom steps to the next sample. On a desktop window it sits in a
// phone-shaped frame beside the list of samples and a log of what it sends.
//
//   ?screen=tanks   start on a sample (see SAMPLES)
//   ?color=sky      the player's colour
//   ?name=Priya     the player's name
//   ?frame=tall|wide  desktop only: how the phone frame is held
//   ?bare=1         no dev pill, for screenshots

import { randomAvatar } from '../../../shared/avatar.ts';
import type { ControllerScreen, Drawing, PartEvent, PartId, PartPatch } from '../../../shared/controller.ts';
import { isColorId } from '../../../shared/palette.ts';
import type { ColorId } from '../../../shared/palette.ts';
import { decodeAxis } from '../../../shared/protocol.ts';
import type { HostToPhone, PhoneToHost, PlayerPublic, RoomSnapshot } from '../../../shared/protocol.ts';
import { createPhoneAudio } from '../audio/phone.ts';
import { createControllerRuntime } from '../controller-kit/index.ts';
import type { ControllerClient } from '../controller-kit/index.ts';
import { lockPhone } from '../design/index.ts';
import { AxisSender, Store } from '../net/clients.ts';
import { h } from '../ui/index.ts';
import { cardSamples } from './kit-samples/card.ts';
import { choiceSamples } from './kit-samples/choice.ts';
import { drawSamples } from './kit-samples/draw.ts';
import { textSamples } from './kit-samples/text.ts';
import { tiltSamples } from './kit-samples/tilt.ts';
import type { KitDemoApi } from './kit-samples/types.ts';

const params = new URLSearchParams(location.search);
const colorParam = params.get('color');
const color: ColorId = isColorId(colorParam) ? colorParam : 'tangerine';
const bare = params.get('bare') === '1';
const desktop = innerWidth >= 1000 && innerHeight >= 600;

// ---------------------------------------------------------------------------
// A stand-in for PhoneClient
// ---------------------------------------------------------------------------

function player(id: string, name: string, colorId: ColorId, seed: number, score: number): PlayerPublic {
  let s = seed;
  const random = (): number => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return {
    id,
    name,
    avatar: randomAvatar(colorId, random),
    connected: true,
    session: 1,
    score,
    wins: 0,
    joinOrder: Number(id.slice(1)),
    ready: false,
    spectating: false,
  };
}

const me = player('p0', params.get('name') ?? 'Sam', color, 7, 24);
const others = [player('p1', 'Priya', 'teal', 11, 31), player('p2', 'Jo', 'honey', 23, 12), player('p3', 'Mateo', 'cobalt', 5, 18)];

const room = new Store<RoomSnapshot | null>({
  code: '482913',
  phase: 'playing',
  game: null,
  goAt: null,
  paused: false,
  locked: false,
  theme: 'cute',
  hostConnected: true,
  players: [me, ...others.filter((p) => p.avatar.color !== me.avatar.color)],
  now: Date.now(),
} as RoomSnapshot);

interface LogEntry {
  kind: 'axis' | 'event';
  part: PartId;
  x?: number;
  y?: number;
  event?: PartEvent;
  rev?: number;
}

const hostListeners = new Set<(payload: HostToPhone) => void>();
const sent: LogEntry[] = [];
const axisNow: Record<PartId, { x: number; y: number }> = {};
let onSent: (entry: LogEntry) => void = () => {};

function record(entry: LogEntry): void {
  sent.push(entry);
  if (sent.length > 400) sent.splice(0, sent.length - 400);
  onSent(entry);
}

/** The real sender, so the demo shows exactly what would go on the wire. */
const inputs = new AxisSender((payload: PhoneToHost) => {
  if (payload[0] === 'a') {
    const value = { x: decodeAxis(payload[2]), y: decodeAxis(payload[3]) };
    axisNow[payload[1]] = value;
    record({ kind: 'axis', part: payload[1], ...value });
  }
  return true;
});

const client: ControllerClient = {
  onHostMessage(listener) {
    hostListeners.add(listener);
    return () => hostListeners.delete(listener);
  },
  sendEvent(partId, event, rev) {
    record({ kind: 'event', part: partId, event, rev });
    game.onEvent(partId, event, rev);
    return true;
  },
  inputs,
  serverNow: () => Date.now(),
  me: () => room.get()?.players.find((p) => p.id === me.id) ?? null,
  room,
};

function fromHost(payload: HostToPhone): void {
  // Through JSON, as on the wire.
  const copy = JSON.parse(JSON.stringify(payload)) as HostToPhone;
  for (const listener of [...hostListeners]) listener(copy);
}

// ---------------------------------------------------------------------------
// Sample screens, one or two per game
// ---------------------------------------------------------------------------

const doodle: Drawing = {
  v: 1,
  aspect: 1,
  bg: '#ffffff',
  strokes: [
    { c: '#2b2140', w: 22, p: [250, 620, 250, 380, 500, 200, 750, 380, 750, 620, 250, 620] },
    { c: '#e8503a', w: 22, p: [440, 620, 440, 470, 560, 470, 560, 620] },
    { c: '#2f9e6b', w: 26, p: [120, 700, 880, 700] },
  ],
};

const SAMPLES: Record<string, () => ControllerScreen | null> = {
  flutter: () => ({
    template: 'tap',
    zone: { type: 'tap', id: 'flap' },
    status: { type: 'status', id: 'st', hearts: { filled: 3, total: 3 } },
  }),
  tanks: () => ({
    template: 'gamepad',
    left: { type: 'joystick', id: 'move' },
    right: [{ type: 'button', id: 'fire', label: 'Fire', icon: 'fire', pips: { filled: 2, total: 3 } }],
    status: { type: 'status', id: 'st', icons: ['shield', 'triple', 'bolt'], pips: { filled: 1, total: 3 } },
  }),
  kickabout: () => ({
    template: 'gamepad',
    left: { type: 'joystick', id: 'move' },
    right: [
      { type: 'button', id: 'kick', label: 'Kick', icon: 'kick', chargeMs: 900 },
      { type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', cooldownMs: 2500 },
    ],
    status: { type: 'status', id: 'st', title: '2 – 1', icon: 'clock', text: '1:42' },
  }),
  kart: () => ({
    template: 'gamepad',
    left: { type: 'tilt', id: 'steer' },
    right: [
      { type: 'button', id: 'go', label: 'Go', icon: 'go' },
      { type: 'button', id: 'brake', label: 'Brake', icon: 'brake', variant: 'secondary' },
      { type: 'button', id: 'boost', label: 'Boost', icon: 'boost', variant: 'secondary', pips: { filled: 1, total: 1 } },
    ],
    status: { type: 'status', id: 'st', title: 'Lap 2/3', place: 3 },
  }),
  plank: () => ({
    template: 'gamepad',
    left: { type: 'joystick', id: 'move' },
    right: [{ type: 'button', id: 'push', label: 'Push', icon: 'push', cooldownMs: 1200 }],
    status: { type: 'status', id: 'st', hearts: { filled: 2, total: 3 } },
  }),
  boom: () => ({
    template: 'gamepad',
    left: { type: 'joystick', id: 'move', mode: '8way' },
    right: [{ type: 'button', id: 'throw', label: 'Throw', icon: 'throw', chargeMs: 1200, cooldownMs: 600 }],
    status: { type: 'status', id: 'st', hearts: { filled: 3, total: 3 }, pips: { filled: 1, total: 2 }, icon: 'bomb' },
  }),
  timer: () => ({
    template: 'message',
    timer: { type: 'timer', id: 't', endsAt: Date.now() + 87_000, durationMs: 120_000 },
    status: { type: 'status', id: 'st', icon: 'clock', title: '2:00' },
  }),
  ready: () => ({
    template: 'message',
    status: { type: 'status', id: 'st', icon: 'tv', title: 'Tank Tussle' },
    action: { type: 'button', id: 'ready', label: 'Ready', icon: 'check' },
  }),
  waiting: () => ({
    template: 'message',
    status: { type: 'status', id: 'st', title: 'Waiting', busy: true },
  }),
  out: () => ({
    template: 'message',
    status: { type: 'status', id: 'st', icon: 'skull', title: 'Out', place: 4, tone: 'bad', score: 3 },
  }),
  won: () => ({
    template: 'message',
    status: { type: 'status', id: 'st', icon: 'trophy', title: 'Winner', place: 1, tone: 'good', score: 10 },
  }),
  'mafia-role': () => ({
    template: 'form',
    prompt: { text: 'Your role', icon: 'moon' },
    content: { type: 'card', id: 'role', title: 'You are', text: 'Mafia', reveal: 'hold' },
    action: { type: 'button', id: 'ok', label: 'Got it', icon: 'check' },
  }),
  'mafia-vote': () => ({
    template: 'form',
    prompt: { text: 'Vote', icon: 'sun' },
    timer: { type: 'timer', id: 't', endsAt: Date.now() + 21_000, durationMs: 30_000 },
    content: { type: 'choice', id: 'vote', options: others.map((p) => ({ id: p.id, playerId: p.id })) },
    action: { type: 'button', id: 'done', label: 'Done', icon: 'check' },
  }),
  copycat: () => ({
    template: 'form',
    prompt: { text: 'Copy it', drawing: doodle },
    timer: { type: 'timer', id: 't', endsAt: Date.now() + 4_000, durationMs: 25_000 },
    content: { type: 'draw', id: 'pad' },
  }),
  guess: () => ({
    template: 'form',
    prompt: { text: 'Guess', icon: 'pencil' },
    timer: { type: 'timer', id: 't', endsAt: Date.now() + 48_000, durationMs: 70_000 },
    content: { type: 'text', id: 'guess', maxLength: 24, repeat: true },
  }),
  none: () => null,
};

/** Each new part's own samples (kit-samples/), listed after the ones above. */
const PART_SAMPLES = [tiltSamples, choiceSamples, cardSamples, textSamples, drawSamples];

const api: KitDemoApi = {
  current: () => game.id,
  others,
  doodle,
  patch: (part, change) => game.patch(part, change),
  buzz: (pattern) => fromHost(['b', pattern]),
  show: (id) => game.show(id),
  resend: () => game.resend(),
};
for (const extra of PART_SAMPLES) {
  for (const [id, make] of Object.entries(extra.samples)) SAMPLES[id] = () => make(api);
}

// ---------------------------------------------------------------------------
// A pretend host: sends screens, and answers a few inputs with patches and
// buzzes so those paths can be seen working.
// ---------------------------------------------------------------------------

const game = {
  rev: 0,
  id: 'flutter',
  hearts: 3,
  taps: 0,
  shots: 3,
  refill: 0 as ReturnType<typeof setTimeout> | 0,

  show(id: string): void {
    const make = SAMPLES[id] ?? SAMPLES.flutter!;
    this.id = SAMPLES[id] ? id : 'flutter';
    this.hearts = 3;
    this.taps = 0;
    this.shots = 3;
    this.rev += 1;
    fromHost(['s', make(), this.rev]);
    onShown(this.id);
  },

  /** The same screen again with a new revision, as the host does after a reconnect. */
  resend(): void {
    const make = SAMPLES[this.id]!;
    this.rev += 1;
    fromHost(['s', make(), this.rev]);
  },

  patch(part: PartId, change: PartPatch): void {
    fromHost(['p', part, change, this.rev]);
  },

  onEvent(part: PartId, event: PartEvent, rev: number): void {
    if (rev !== this.rev) return;
    if (this.id === 'flutter' && part === 'flap' && event.n === 'down') {
      this.taps += 1;
      if (this.taps % 8 !== 0) return;
      this.hearts = Math.max(0, this.hearts - 1);
      fromHost(['b', 'hit']);
      this.patch('st', { hearts: { filled: this.hearts, total: 3 } });
      if (this.hearts === 0) setTimeout(() => this.show('out'), 500);
    }
    if (this.id === 'tanks' && part === 'fire' && event.n === 'down') {
      this.shots = Math.max(0, this.shots - 1);
      this.patch('fire', { pips: { filled: this.shots, total: 3 }, disabled: this.shots === 0 });
      if (this.refill) clearTimeout(this.refill);
      this.refill = setTimeout(() => {
        this.shots = 3;
        if (this.id === 'tanks') this.patch('fire', { pips: { filled: 3, total: 3 }, disabled: false });
      }, 1400);
    }
    if (this.id === 'ready' && part === 'ready' && event.n === 'down') {
      fromHost(['b', 'turn']);
      this.patch('ready', { label: 'Ready', disabled: true });
      this.patch('st', { tone: 'good', icon: 'check' });
    }
    if (this.id === 'plank' && part === 'push' && event.n === 'down') fromHost(['b', 'tap']);
    for (const extra of PART_SAMPLES) extra.onEvent?.(part, event, api);
  },
};

let onShown: (id: string) => void = () => {};

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

const host = document.getElementById('kit')!;
const ids = Object.keys(SAMPLES);
const audio = createPhoneAudio();
audio.unlockOnGesture();

const mount = h('div', { class: 'kd-mount' });
const style = document.createElement('style');
style.textContent = `
  html, body, #kit { height: 100%; margin: 0; }
  .kd-mount { position: absolute; inset: 0; overflow: hidden; background: var(--surface); }
  .kd-idle { position: absolute; inset: 0; display: grid; place-items: center; color: var(--ink-soft);
    font: var(--weight-display) 1.5rem var(--font-display); }
  .kd-pill { position: absolute; left: 50%; bottom: max(6px, env(safe-area-inset-bottom)); transform: translateX(-50%);
    z-index: 5; padding: 5px 12px; border: 0; border-radius: 999px; font: 600 12px var(--font-body);
    color: var(--on-accent); background: var(--accent); opacity: 0.55; }
  .kd-desk { display: grid; grid-template-columns: 230px 1fr 320px; height: 100%; color: var(--on-bg); }
  .kd-list { padding: 16px; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
  .kd-list button { text-align: left; padding: 8px 12px; border-radius: 10px; border: 0; cursor: pointer;
    font: 600 15px var(--font-body); color: var(--on-bg); background: transparent; }
  .kd-list button.is-on { background: var(--surface); color: var(--ink); }
  .kd-list h1 { font: var(--weight-display) 20px var(--font-display); margin: 0 0 8px 12px; }
  .kd-centre { display: grid; place-items: center; min-width: 0; }
  .kd-phone { position: relative; border-radius: 34px; outline: 10px solid #15102a; overflow: hidden; }
  .kd-phone[data-frame='tall'] { width: 390px; height: 760px; }
  .kd-phone[data-frame='wide'] { width: 760px; height: 390px; }
  .kd-log { padding: 16px; overflow: hidden; font: 13px/1.5 ui-monospace, monospace; white-space: pre; color: var(--on-bg-soft); }
`;
document.head.append(style);

const idle = h('div', { class: 'kd-idle' }, 'No controller');
mount.append(idle);

if (desktop) {
  const list = h('div', { class: 'kd-list' }, h('h1', {}, 'Controller kit'));
  const buttons = new Map<string, HTMLButtonElement>();
  for (const id of ids) {
    const b = h('button', { type: 'button' }, id);
    b.addEventListener('click', () => game.show(id));
    buttons.set(id, b);
    list.append(b);
  }
  const more = h('button', { type: 'button' }, '↻ send again');
  more.addEventListener('click', () => game.resend());
  const turn = h('button', { type: 'button' }, '⟳ turn phone');
  list.append(more, turn);

  const phone = h('div', { class: 'kd-phone', 'data-frame': params.get('frame') === 'wide' ? 'wide' : 'tall' }, mount);
  turn.addEventListener('click', () => {
    phone.dataset.frame = phone.dataset.frame === 'tall' ? 'wide' : 'tall';
  });
  const log = h('div', { class: 'kd-log' });
  host.append(h('div', { class: 'kd-desk pp-backdrop' }, list, h('div', { class: 'kd-centre' }, phone), log));
  onShown = (id) => {
    for (const [key, b] of buttons) b.classList.toggle('is-on', key === id);
  };
  const lines: string[] = [];
  onSent = (entry) => {
    lines.push(
      entry.kind === 'axis'
        ? `axis  ${entry.part.padEnd(6)} ${entry.x!.toFixed(2).padStart(5)} ${entry.y!.toFixed(2).padStart(5)}`
        : `event ${entry.part.padEnd(6)} ${JSON.stringify(entry.event)} r${entry.rev}`,
    );
    if (lines.length > 40) lines.splice(0, lines.length - 40);
    log.textContent = lines.join('\n');
  };
} else {
  lockPhone();
  host.append(mount);
  if (!bare) {
    const pill = h('button', { class: 'kd-pill', type: 'button' });
    pill.addEventListener('click', () => game.show(ids[(ids.indexOf(game.id) + 1) % ids.length]!));
    onShown = (id) => {
      pill.textContent = `${id} ›`;
    };
    host.append(pill);
  }
}

const runtime = createControllerRuntime({ mount, client, audio });
runtime.screen.subscribe((screen) => {
  idle.hidden = screen !== null;
  idle.style.display = screen === null ? '' : 'none';
});

game.show(params.get('screen') ?? 'flutter');

addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  const step = event.key === 'ArrowRight' ? 1 : ids.length - 1;
  game.show(ids[(ids.indexOf(game.id) + step) % ids.length]!);
});

// For driving the page from a script (headless checks).
Object.assign(window, {
  __kit: { runtime, game, sent, axisNow, room, show: (id: string) => game.show(id), samples: ids },
});

// The moving parts a session is assembled from (PLAN 3.2, 3.5): the game clock,
// the fixed-step loop, the input store, and the controller deck that remembers
// what every phone is showing. None of them knows about the DOM or the network
// beyond the small interfaces passed in.

import { applyPartPatch, findPart, partsOf, screenProblems } from '../../../shared/controller.ts';
import type {
  Axis,
  BuzzPattern,
  ControllerPart,
  ControllerScreen,
  Drawing,
  PartEvent,
  PartId,
  PartPatch,
  TimerBarPart,
} from '../../../shared/controller.ts';
import { MAX_DRAWING_POINTS, MAX_DRAWING_STROKES, MAX_TEXT_INPUT_LENGTH } from '../../../shared/limits.ts';
import type { HostToPhone, PlayerId, RelayTarget } from '../../../shared/protocol.ts';
import { STEP_MS } from './helpers.ts';
import type { FrameSource } from './types.ts';

// ---------------------------------------------------------------------------
// Game clock
// ---------------------------------------------------------------------------

interface ClockTimer {
  due: number;
  seq: number;
  /** Repeat interval, or 0 for a one-off. */
  every: number;
  fn: () => void;
  cancelled: boolean;
}

/**
 * Game time in ms. It only moves when the loop steps it, so it stands still
 * while the game is paused, and timers set on it wait too.
 */
export class GameClock {
  private t = 0;
  private seq = 0;
  private timers: ClockTimer[] = [];

  now(): number {
    return this.t;
  }

  after(ms: number, fn: () => void): () => void {
    return this.schedule(ms, 0, fn);
  }

  every(ms: number, fn: () => void): () => void {
    return this.schedule(ms, Math.max(1, ms), fn);
  }

  /**
   * Moves time on and runs every timer that has come due, in order. A timer
   * set from inside a callback waits for the next call, so `after(0, …)` means
   * "next step" and can never spin.
   */
  advance(ms: number): void {
    const target = this.t + ms;
    const lastSeq = this.seq;
    for (;;) {
      const timer = this.nextDue(target, lastSeq);
      if (!timer) break;
      this.t = Math.max(this.t, timer.due);
      if (timer.every > 0) {
        timer.due += timer.every;
      } else {
        timer.cancelled = true;
        this.timers.splice(this.timers.indexOf(timer), 1);
      }
      timer.fn();
    }
    this.t = target;
  }

  /** Drops every timer. */
  clear(): void {
    for (const timer of this.timers) timer.cancelled = true;
    this.timers = [];
  }

  private schedule(ms: number, every: number, fn: () => void): () => void {
    const timer: ClockTimer = { due: this.t + Math.max(0, ms), seq: (this.seq += 1), every, fn, cancelled: false };
    this.timers.push(timer);
    return () => {
      if (timer.cancelled) return;
      timer.cancelled = true;
      const index = this.timers.indexOf(timer);
      if (index >= 0) this.timers.splice(index, 1);
    };
  }

  private nextDue(target: number, lastSeq: number): ClockTimer | null {
    let best: ClockTimer | null = null;
    for (const timer of this.timers) {
      if (timer.due > target || timer.seq > lastSeq) continue;
      if (!best || timer.due < best.due || (timer.due === best.due && timer.seq < best.seq)) best = timer;
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// Fixed-step loop
// ---------------------------------------------------------------------------

/** A frame longer than this (a stalled tab) is treated as this long, so the game never lurches. */
export const MAX_FRAME_MS = 250;

/**
 * Calls `step` at a fixed 60 Hz of real time and `frame` once per display
 * frame. Stopping and starting again never produces a catch-up burst: the time
 * spent stopped is simply not counted.
 */
export class FixedLoop {
  private readonly frames: FrameSource;
  private readonly step: () => void;
  private readonly frame: (alpha: number) => void;
  private cancel: (() => void) | null = null;
  private last: number | null = null;
  private acc = 0;

  constructor(frames: FrameSource, step: () => void, frame: (alpha: number) => void) {
    this.frames = frames;
    this.step = step;
    this.frame = frame;
  }

  get running(): boolean {
    return this.cancel !== null;
  }

  start(): void {
    if (this.cancel) return;
    this.last = null;
    this.request();
  }

  stop(): void {
    this.cancel?.();
    this.cancel = null;
    this.last = null;
  }

  private request(): void {
    this.cancel = this.frames.request((time) => this.tick(time));
  }

  private tick(time: number): void {
    this.cancel = null;
    // Ask for the next frame first: `step` or `frame` may stop the loop.
    this.request();
    const token = this.cancel;
    if (this.last !== null) this.acc += Math.min(Math.max(0, time - this.last), MAX_FRAME_MS);
    this.last = time;
    while (this.acc >= STEP_MS) {
      this.acc -= STEP_MS;
      this.step();
      if (this.cancel !== token) return; // stopped (or restarted) inside the step
    }
    this.frame(this.acc / STEP_MS);
  }
}

// ---------------------------------------------------------------------------
// Input store
// ---------------------------------------------------------------------------

const ZERO: Readonly<Axis> = Object.freeze({ x: 0, y: 0 });

function key(playerId: PlayerId, partId: PartId): string {
  return `${playerId}\n${partId}`;
}

/** The latest state of every stick and button, per player and part. */
export class InputStore {
  private readonly axes = new Map<string, Axis>();
  private readonly down = new Set<string>();
  private pressedNow = new Set<string>();
  private releasedNow = new Set<string>();

  axis(playerId: PlayerId, partId: PartId): Readonly<Axis> {
    return this.axes.get(key(playerId, partId)) ?? ZERO;
  }

  held(playerId: PlayerId, partId: PartId): boolean {
    return this.down.has(key(playerId, partId));
  }

  pressed(playerId: PlayerId, partId: PartId): boolean {
    return this.pressedNow.has(key(playerId, partId));
  }

  released(playerId: PlayerId, partId: PartId): boolean {
    return this.releasedNow.has(key(playerId, partId));
  }

  setAxis(playerId: PlayerId, partId: PartId, x: number, y: number): void {
    const k = key(playerId, partId);
    if (x === 0 && y === 0) this.axes.delete(k);
    else this.axes.set(k, { x, y });
  }

  press(playerId: PlayerId, partId: PartId): void {
    const k = key(playerId, partId);
    this.down.add(k);
    this.pressedNow.add(k);
  }

  /** Held, as the phone says it still is after a drop, without counting a new press. */
  hold(playerId: PlayerId, partId: PartId): void {
    this.down.add(key(playerId, partId));
  }

  release(playerId: PlayerId, partId: PartId): void {
    const k = key(playerId, partId);
    if (this.down.delete(k)) this.releasedNow.add(k);
  }

  /** After each update step: "pressed" and "released" last for one step. */
  endStep(): void {
    if (this.pressedNow.size > 0) this.pressedNow = new Set();
    if (this.releasedNow.size > 0) this.releasedNow = new Set();
  }

  /**
   * Zeroes one player's sticks and buttons: on disconnect, on a new phone
   * session, and for parts that have left their screen. With `keep`, parts
   * whose ids are in it are left alone.
   */
  zero(playerId: PlayerId, keep?: ReadonlySet<PartId>): void {
    const prefix = `${playerId}\n`;
    const drop = (k: string): boolean => k.startsWith(prefix) && !keep?.has(k.slice(prefix.length));
    for (const k of [...this.axes.keys()]) if (drop(k)) this.axes.delete(k);
    for (const set of [this.down, this.pressedNow, this.releasedNow]) {
      for (const k of [...set]) if (drop(k)) set.delete(k);
    }
  }
}

// ---------------------------------------------------------------------------
// Checking events from phones
// ---------------------------------------------------------------------------

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function numberList(value: unknown, maxLength: number): number[] | null {
  if (!Array.isArray(value) || value.length > maxLength || !value.every(isFiniteNumber)) return null;
  return value as number[];
}

function cleanDrawing(value: unknown): Drawing | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || !isFiniteNumber(v.aspect) || typeof v.bg !== 'string' || !Array.isArray(v.strokes)) return null;
  if (v.strokes.length > MAX_DRAWING_STROKES) return null;
  let points = 0;
  const strokes: Drawing['strokes'] = [];
  for (const raw of v.strokes as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const s = raw as Record<string, unknown>;
    const p = numberList(s.p, MAX_DRAWING_POINTS * 2);
    if (typeof s.c !== 'string' || s.c.length > 32 || !isFiniteNumber(s.w) || !p || p.length % 2 !== 0) return null;
    points += p.length / 2;
    if (points > MAX_DRAWING_POINTS) return null;
    strokes.push({ c: s.c, w: s.w, p });
  }
  return { v: 1, aspect: v.aspect, bg: v.bg.slice(0, 32), strokes };
}

function cleanIds(value: unknown, part: Extract<ControllerPart, { type: 'choice' }>): string[] | null {
  if (!Array.isArray(value)) return null;
  const allowed = new Set(part.options.filter((o) => !o.disabled).map((o) => o.id));
  const ids: string[] = [];
  for (const id of value as unknown[]) {
    if (typeof id !== 'string' || !allowed.has(id)) return null;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids.length <= (part.max ?? 1) ? ids : null;
}

/**
 * Phones are not trusted. Returns the event if it is one this part can emit in
 * its current state, tidied (text cut to length, ids checked against the
 * options), or null to drop it. Games then never have to validate input.
 */
export function cleanEvent(part: ControllerPart, raw: unknown): PartEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  switch (part.type) {
    case 'tap':
    case 'button':
      // `up` is let through even when disabled, so a press that began before the
      // button was disabled can still end.
      if (e.n === 'down') return part.disabled ? null : e.again === true ? { n: 'down', again: true } : { n: 'down' };
      if (e.n === 'up') return { n: 'up', ms: isFiniteNumber(e.ms) && e.ms > 0 ? e.ms : 0 };
      return null;
    case 'choice': {
      if (part.locked || (e.n !== 'pick' && e.n !== 'choose')) return null;
      const ids = cleanIds(e.ids, part);
      if (!ids) return null;
      if (e.n === 'pick') return part.live ? { n: 'pick', ids } : null;
      return ids.length >= (part.min ?? 1) ? { n: 'choose', ids } : null;
    }
    case 'text': {
      if (part.locked || typeof e.text !== 'string') return null;
      if (e.n !== 'text' && !(e.n === 'draft' && part.draft)) return null;
      const limit = Math.max(0, Math.min(part.maxLength, MAX_TEXT_INPUT_LENGTH));
      const text = [...e.text.replace(/\s+/g, ' ').trim()].slice(0, limit).join('');
      // A draft may be empty: the words so far were all deleted.
      if (e.n === 'draft') return { n: 'draft', text };
      return text ? { n: 'text', text } : null;
    }
    case 'draw': {
      if (part.locked) return null;
      switch (e.n) {
        case 'drawing': {
          const drawing = cleanDrawing(e.drawing);
          return drawing ? { n: 'drawing', drawing } : null;
        }
        case 'stroke-start':
          if (!part.live || typeof e.c !== 'string' || e.c.length > 32 || !isFiniteNumber(e.w) || !isFiniteNumber(e.x) || !isFiniteNumber(e.y)) return null;
          return { n: 'stroke-start', c: e.c, w: e.w, x: e.x, y: e.y };
        case 'stroke-add': {
          const p = part.live ? numberList(e.p, MAX_DRAWING_POINTS * 2) : null;
          return p && p.length % 2 === 0 ? { n: 'stroke-add', p } : null;
        }
        case 'stroke-end':
        case 'undo':
        case 'clear':
          return part.live ? { n: e.n } : null;
        default:
          return null;
      }
    }
    default:
      return null; // joystick, tilt, card, status and timer emit no events
  }
}

// ---------------------------------------------------------------------------
// Controller deck
// ---------------------------------------------------------------------------

interface DeckEntry {
  /** As last set and patched. Null: the game removed the controller. */
  screen: ControllerScreen | null;
  rev: number;
  /**
   * The revision this screen had before it was sent again unchanged. Events
   * stamped with it still count: the layout is the same, and a press made as
   * the copy arrives must not be lost.
   */
  previousRev?: number;
  /** A send failed, so the phone may be behind: send the whole screen when the link returns. */
  dirty: boolean;
  /** Timer bars this deck has frozen, with the time each had left. */
  frozen: Map<PartId, number>;
}

export interface DeckLink {
  send(to: RelayTarget, payload: HostToPhone): boolean;
  serverNow(): number;
}

function cloneScreen(screen: ControllerScreen): ControllerScreen {
  // Through JSON on purpose: a screen must be plain data, and the copy must not
  // change when the game goes on to edit the object it passed in.
  return JSON.parse(JSON.stringify(screen)) as ControllerScreen;
}

function timersOf(screen: ControllerScreen | null): TimerBarPart[] {
  return screen ? partsOf(screen).filter((p): p is TimerBarPart => p.type === 'timer') : [];
}

/**
 * What each phone is showing. Remembers the latest screen per player (with
 * every patch folded in) so it can be sent again whenever a phone comes back,
 * numbers each screen so input from a replaced one can be recognised, and
 * keeps timer bars in step with the game clock: frozen while the clock is
 * stopped, restarted with the time they had left when it runs again.
 */
export class ControllerDeck {
  private readonly link: DeckLink;
  private readonly strict: boolean;
  private readonly entries = new Map<PlayerId, DeckEntry>();
  private rev: number;
  /** The game clock is stopped. True until the session starts. */
  private frozen = true;

  /** `firstRev` should differ between page loads so a stale phone event never matches. */
  constructor(link: DeckLink, firstRev: number, strict = true) {
    this.link = link;
    this.rev = firstRev;
    this.strict = strict;
  }

  /** The screen a player has, or null when none. */
  screen(playerId: PlayerId): ControllerScreen | null {
    return this.entries.get(playerId)?.screen ?? null;
  }

  /** The revision of the screen a player has; undefined before any was set. */
  revOf(playerId: PlayerId): number | undefined {
    return this.entries.get(playerId)?.rev;
  }

  /** True when there are screens up and every one of them is `quiet`: the phones make no sound. */
  quiet(): boolean {
    let any = false;
    for (const entry of this.entries.values()) {
      if (!entry.screen) continue;
      if (entry.screen.quiet !== true) return false;
      any = true;
    }
    return any;
  }

  /** Whether an event stamped `rev` came from the screen this player has now. */
  accepts(playerId: PlayerId, rev: unknown): boolean {
    const entry = this.entries.get(playerId);
    return entry !== undefined && entry.screen !== null && (entry.rev === rev || (entry.previousRev !== undefined && entry.previousRev === rev));
  }

  set(playerIds: readonly PlayerId[], screen: ControllerScreen | null): void {
    if (playerIds.length === 0) return;
    if (screen) this.check(screenProblems(screen));
    this.rev += 1;
    // Everyone in one call gets the same screen and revision, so one relay does
    // it; each player still gets their own copy to patch.
    const first: DeckEntry = { screen: screen ? cloneScreen(screen) : null, rev: this.rev, dirty: false, frozen: new Map() };
    if (this.frozen) this.freezeEntry(first, null);
    const sent = this.link.send(playerIds.length === 1 ? playerIds[0]! : [...playerIds], ['s', first.screen, this.rev]);
    for (const id of playerIds) {
      this.entries.set(id, {
        screen: first.screen ? cloneScreen(first.screen) : null,
        rev: this.rev,
        dirty: !sent,
        frozen: new Map(first.frozen),
      });
    }
  }

  patch(playerIds: readonly PlayerId[], partId: PartId, patch: PartPatch): void {
    const clean = JSON.parse(JSON.stringify(patch)) as PartPatch;
    const byRev = new Map<number, { ids: PlayerId[]; patch: PartPatch }>();
    for (const id of playerIds) {
      const entry = this.entries.get(id);
      const part = entry?.screen ? findPart(entry.screen, partId) : undefined;
      if (!entry || !part) {
        // Nothing to change: the player is on another screen (out, waiting, the
        // round over). Skipped; a hint while developing, never an error.
        if (import.meta.env?.DEV) console.warn(`Controller: patch for part "${partId}", which is not on the screen of player ${id}: skipped`);
        continue;
      }
      // Each player's copy gets its own values, so no two screens share an object.
      applyPartPatch(part, JSON.parse(JSON.stringify(clean)) as PartPatch);
      let out = clean;
      if (part.type === 'timer') out = this.patchedTimer(entry, part, clean);
      const group = byRev.get(entry.rev);
      // Players on the same revision with the same outgoing patch share a relay.
      if (group && group.patch === out) group.ids.push(id);
      else if (group) this.sendPatch([id], entry.rev, partId, out);
      else byRev.set(entry.rev, { ids: [id], patch: out });
    }
    for (const [rev, group] of byRev) this.sendPatch(group.ids, rev, partId, group.patch);
  }

  buzz(playerIds: readonly PlayerId[], pattern: BuzzPattern): void {
    if (playerIds.length === 0) return;
    this.link.send(playerIds.length === 1 ? playerIds[0]! : [...playerIds], ['b', pattern]);
  }

  /** A phone attached to this player's slot: send what it should be showing, as a new revision. */
  resend(playerId: PlayerId): void {
    const entry = this.entries.get(playerId);
    if (!entry) return;
    this.rev += 1;
    entry.previousRev = entry.rev;
    entry.rev = this.rev;
    entry.dirty = !this.link.send(playerId, ['s', entry.screen, entry.rev]);
  }

  /** The host link is back: bring up to date every phone that missed something. */
  resendDirty(): void {
    for (const [id, entry] of this.entries) if (entry.dirty) this.resend(id);
  }

  /**
   * Every phone gets its screen again. At GO and when the host link returns:
   * an answer a phone sent while the game could not take it (practising before
   * GO, or the host away) was dropped, and the copy reopens it on the phone.
   */
  resendAll(): void {
    for (const [id, entry] of this.entries) if (entry.screen !== null) this.resend(id);
  }

  /** The player has left the room: forget their screen without sending anything. */
  forget(playerId: PlayerId): void {
    this.entries.delete(playerId);
  }

  /** The game is over: take the controller off every phone. */
  clearAll(): void {
    const ids = [...this.entries.keys()].filter((id) => this.entries.get(id)!.screen !== null);
    if (ids.length > 0) this.set(ids, null);
  }

  /** The game clock stopped or started. */
  setFrozen(frozen: boolean): void {
    if (this.frozen === frozen) return;
    this.frozen = frozen;
    for (const [id, entry] of this.entries) {
      if (frozen) this.freezeEntry(entry, id);
      else this.thawEntry(entry, id);
    }
  }

  private check(problems: string[]): void {
    if (problems.length === 0) return;
    const message = `Controller: ${problems.join('; ')}`;
    if (this.strict) throw new Error(message);
    console.warn(message);
  }

  private sendPatch(ids: PlayerId[], rev: number, partId: PartId, patch: PartPatch): void {
    if (this.link.send(ids.length === 1 ? ids[0]! : ids, ['p', partId, patch, rev])) return;
    for (const id of ids) {
      const entry = this.entries.get(id);
      if (entry) entry.dirty = true;
    }
  }

  /** Stops every running timer bar on a screen. With `announce`, tells that phone. */
  private freezeEntry(entry: DeckEntry, announce: PlayerId | null): void {
    const now = this.link.serverNow();
    for (const timer of timersOf(entry.screen)) {
      if (typeof timer.pausedLeftMs === 'number') continue; // the game paused it itself
      const left = Math.max(0, timer.endsAt - now);
      timer.pausedLeftMs = left;
      entry.frozen.set(timer.id, left);
      if (announce !== null) this.sendPatch([announce], entry.rev, timer.id, { pausedLeftMs: left });
    }
  }

  /** Restarts the timer bars this deck stopped, each with the time it had left. */
  private thawEntry(entry: DeckEntry, playerId: PlayerId): void {
    const now = this.link.serverNow();
    for (const [partId, left] of entry.frozen) {
      const timer = entry.screen ? findPart(entry.screen, partId) : undefined;
      if (!timer || timer.type !== 'timer') continue;
      timer.endsAt = now + left;
      delete timer.pausedLeftMs;
      this.sendPatch([playerId], entry.rev, partId, { endsAt: timer.endsAt, pausedLeftMs: null });
    }
    entry.frozen.clear();
  }

  /** A game patched a timer bar: keep the freeze bookkeeping right and return what to send. */
  private patchedTimer(entry: DeckEntry, timer: TimerBarPart, patch: PartPatch): PartPatch {
    const p = patch as PartPatch<TimerBarPart>;
    if (typeof p.pausedLeftMs === 'number') {
      entry.frozen.delete(timer.id); // the game is pausing it itself
      return patch;
    }
    if (!this.frozen) {
      entry.frozen.delete(timer.id);
      return patch;
    }
    if (p.endsAt === undefined && p.pausedLeftMs === undefined) return patch; // only the length changed
    // The clock is stopped, so a new end time means "this much left when it runs again".
    const left = Math.max(0, timer.endsAt - this.link.serverNow());
    timer.pausedLeftMs = left;
    entry.frozen.set(timer.id, left);
    return { ...p, pausedLeftMs: left };
  }
}

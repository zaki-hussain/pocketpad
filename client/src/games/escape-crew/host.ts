// Escape Crew (client/src/games/escape-crew/DESIGN.md): a timed escape room on
// the TV. Every phone holds a different clue, so a code only comes out of talking.
//
// A game is a run of rooms, each with a clock and three locks in a row. For each
// lock one player, the keyholder, gets the keypad and taps the code in order;
// everyone else gets a private list of their clues. Bigger groups split into
// crews that race through the same room, each on its own draw of every lock:
// its own code, frames, board or wheel, and pattern of clues, so nothing one
// crew sees or hears helps another.
//
// The puzzles live in puzzle.ts and rooms.ts, crews in crews.ts, drawing in
// art.ts; this file deals with the platform: phones, input, the clock, the
// score strip and checkpoints.
//
// Secrets: a clue is only ever put on its holder's own phone. The TV draws the
// room, the slots, the keys and the hints, never a clue. Clues move to another
// phone only when their holder is kicked (to whoever holds fewest).

import { colorIndex } from '../../../../shared/palette.ts';
import { findPart } from '../../../../shared/controller.ts';
import type { ButtonPart, ChoiceListPart, FormScreen, MessageScreen, PartEventOf, PartPatch, TimerBarPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { createRandom } from '../../sdk/helpers.ts';
import type { Random } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawBackdrop, drawPanel, panelRects, panelTop } from './art.ts';
import type { PanelRect, PanelView } from './art.ts';
import { clockText, crewCount, formCrews, rankCrews } from './crews.ts';
import { manifest } from './manifest.ts';
import { SYMBOL_NAMES, deal, drawLock, promptText, ruleIcon, ruleText, sameCode } from './puzzle.ts';
import type { Lock, LockPlan, Rule, Sym } from './puzzle.ts';
import { ROOMS } from './rooms.ts';

// ---------------------------------------------------------------------------
// Tuning. Milliseconds of game time.
// ---------------------------------------------------------------------------

/** Rooms in a game unless the host picks another number. */
export const DEFAULT_ROOMS = 3;
/** Once one crew is out, the others get at most this long. */
export const LAST_CALL_MS = 60_000;
/** A wrong code locks the keypad this long... */
export const JAM_MS = 4000;
/** ...and each further wrong code on the same lock this many times longer, up to JAM_MAX_MS: guessing is slower than talking. */
export const JAM_GROWTH = 2;
export const JAM_MAX_MS = 16_000;
/** Hint is held this long to vote. */
export const HINT_HOLD_MS = 1000;
/** Votes a Hint needs in a crew of two or more, whoever is away: nobody calls one alone. */
export const HINT_MIN_VOTES = 2;
/** Each hint adds this to the crew's time. */
export const HINT_MS = 30_000;
/** A keyholder away this long passes the keypad on. */
export const HANDOVER_MS = 5000;
/** The "Open" moment between two locks. */
export const OPEN_MS = 1500;
/** The pause after a room, before the next room's card. */
export const BREAK_MS = 3500;
/** A checkpoint this often while a room runs, so a refresh loses little time. */
export const SAVE_EVERY_MS = 10_000;
/** The music turns tense for a room's last stretch. */
export const TENSE_MS = 30_000;

// ---------------------------------------------------------------------------
// Checkpoint
// ---------------------------------------------------------------------------

export interface CrewSaved {
  members: PlayerId[];
  /** Rooms escaped in the rooms already finished. */
  escapes: number;
  /** Time over the rooms already finished. */
  timeMs: number;
  /** Wrong codes and hints, the whole game. */
  slips: number;
  // The room being played:
  lock: number;
  /** Hints on this lock. */
  hints: number;
  /** Hint time over the room. */
  penaltyMs: number;
  /** Wrong codes on this lock, so the next jam is as long as it would have been. */
  wrongs?: number;
  /** Time on this lock so far (Fastest lock), and what is left of a jam. */
  lockMs?: number;
  jamMs?: number;
  /** The keys tapped so far on this lock, in order. */
  entry?: Sym[];
  /** Time into the room when this crew got out; null while inside. */
  escapedMs: number | null;
  keyholder: PlayerId | null;
  /**
   * Who holds which of the current lock's clues (indices into its clue list),
   * and which lock that is. Saved because a kick moves clues: a refresh must
   * not deal them again, or someone would see both their old and new hands.
   */
  hands?: Record<PlayerId, number[]>;
  handsLock?: number;
}

export interface Saved {
  /** Indices into ROOMS, in play order. */
  rooms: number[];
  /** The room being played, an index into `rooms`. Past the end: the game is over. */
  room: number;
  seed: number;
  crews: CrewSaved[];
  /** Time into the room, and on its clock. */
  elapsedMs: number;
  leftMs: number;
  totalMs: number;
  lastCall: boolean;
  fastest: { playerId: PlayerId; ms: number } | null;
}

// ---------------------------------------------------------------------------

interface Crew {
  index: number;
  members: Player[];
  escapes: number;
  timeMs: number;
  slips: number;
  lock: number;
  /** Hints on this lock: each shows one more slot. */
  hints: number;
  penaltyMs: number;
  escapedMs: number | null;
  keyholder: PlayerId | null;
  /** The lock on show, this crew's own draw of it. Null once out. */
  current: Lock | null;
  /** Keypad order. */
  keys: Sym[];
  /** Each member's clues for the current lock, as indices into its clue list. */
  hands: Map<PlayerId, number[]>;
  /** The lock `hands` belong to: they stay with it through the Open moment. */
  handsLock: number;
  /** What the keyholder has tapped, in order. */
  entry: Sym[];
  jammed: boolean;
  /** When the jam lets go. */
  jamUntil: number;
  /** Wrong codes on this lock so far: each jams longer. */
  wrongs: number;
  /** Between two locks: the last one shows open. */
  opening: boolean;
  votes: Set<PlayerId>;
  lockStartMs: number;
  flashAt: number;
  openAt: number;
  hintAt: number;
  /** The room ended with this crew inside. */
  lockedIn: boolean;
  /** Emptied by kicks: out of the race. */
  out: boolean;
}

type Phase = 'intro' | 'play' | 'between' | 'over';

/** A number from a few, for seeding each crew's own draw of each lock. */
function mix(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h ^= p >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= h >>> 13;
  }
  return h >>> 0 || 1;
}

/**
 * A crew's own draw of a lock: from the game's seed, the room's place in the
 * game, the crew and the lock, and nothing of any other crew, so another
 * crew's code, panel and clues say nothing about this one.
 */
export function crewLock(plan: LockPlan, seed: number, room: number, crew: number, index: number): Lock {
  return drawLock(plan, createRandom(mix(seed, room, crew, index, 7)));
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const players = new Map(ctx.players.map((p) => [p.id, p]));
    const roomCount = Math.max(1, Math.min(ROOMS.length, Math.round(Number(ctx.options.rooms ?? DEFAULT_ROOMS) || DEFAULT_ROOMS)));
    const rooms: number[] = resume?.rooms ?? ctx.random.shuffle(ROOMS.map((_, i) => i)).slice(0, roomCount).sort((a, b) => a - b);
    const seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    let roomPos = resume?.room ?? 0;
    /** The room the TV draws: the last one stays up through the break and the next room's card. */
    let shownPos = roomPos;

    const formed: PlayerId[][] = resume
      ? resume.crews.map((c) => c.members)
      : formCrews(
          ctx.players.map((p) => p.id),
          crewCount(ctx.players.length, ctx.options.crews),
          ctx.random,
        );
    const crews: Crew[] = formed.map((ids, index) => {
      const s = resume?.crews[index];
      const members = ids.map((id) => players.get(id)).filter((p): p is Player => p !== undefined);
      return {
        index,
        members,
        escapes: s?.escapes ?? 0,
        timeMs: s?.timeMs ?? 0,
        slips: s?.slips ?? 0,
        lock: s?.lock ?? 0,
        hints: s?.hints ?? 0,
        penaltyMs: s?.penaltyMs ?? 0,
        escapedMs: s?.escapedMs ?? null,
        keyholder: s?.keyholder ?? null,
        current: null,
        keys: [],
        hands: new Map(),
        handsLock: -1,
        entry: [],
        jammed: false,
        jamUntil: 0,
        wrongs: 0,
        opening: false,
        votes: new Set(),
        lockStartMs: 0,
        flashAt: -1e9,
        openAt: -1e9,
        hintAt: -1e9,
        lockedIn: false,
        out: members.length === 0,
      };
    });
    const crewOf = new Map<PlayerId, Crew>();
    for (const crew of crews) for (const p of crew.members) crewOf.set(p.id, crew);

    let phase: Phase = 'intro';
    let roomStart = 0;
    let endsAt = 0;
    let totalMs = 0;
    let lastCall = false;
    let tense = false;
    let lastTick = -1;
    let fastest = resume?.fastest ?? null;
    let dead = false;
    const many = crews.length > 1;
    /**
     * The panels, under the score strip as measured (ctx.hud.top()) and clear
     * of the clock. Placed once at GO, when the strip shows everyone, so the
     * picture holds still for the whole game.
     */
    let rects: PanelRect[] | null = null;
    const layout = (): PanelRect[] => rects ?? panelRects(crews.length, ctx.stage.safe, panelTop(ctx.hud.top(), crews.length));

    const room = () => ROOMS[rooms[Math.min(roomPos, rooms.length - 1)]!]!;
    const rng = (...parts: number[]): Random => createRandom(mix(seed, roomPos, ...parts));
    const active = (): Crew[] => crews.filter((c) => !c.out);
    const present = (crew: Crew): Player[] => crew.members.filter((p) => p.connected);
    const inside = (crew: Crew): boolean => !crew.out && crew.escapedMs === null;
    /** Turns of the keypad so far: the nominal keyholder, and the deal, follow it. */
    const turn = (crew: Crew): number => roomPos * 3 + crew.lock + crew.index;
    const keysId = (crew: Crew): string => `keys-${roomPos}-${crew.lock}`;
    const note = (p: Player): { color: number } => ({ color: colorIndex(p.color.id) });

    // --- Phones ---

    const clockBar = (): TimerBarPart => ctx.time.timerBar('clock', totalMs, Math.max(0, endsAt - ctx.time.now()));

    const votesOf = (crew: Crew): number => present(crew).filter((p) => crew.votes.has(p.id)).length;
    /** Votes a Hint needs now: every present member, and never fewer than two in a crew of two or more. */
    const votesNeeded = (crew: Crew): number => Math.max(present(crew).length, Math.min(HINT_MIN_VOTES, crew.members.length), 1);

    const hintButton = (crew: Crew): ButtonPart => {
      const len = crew.current?.answer.length ?? 0;
      const spent = crew.hints >= len - 1;
      return {
        type: 'button',
        id: 'hint',
        label: 'Hint',
        icon: 'tv',
        variant: 'secondary',
        chargeMs: HINT_HOLD_MS,
        pips: { filled: votesOf(crew), total: votesNeeded(crew) },
        ...(spent ? { disabled: true } : {}),
      };
    };

    /** The keys tapped so far, as the keypad lists them. */
    const entryIds = (crew: Crew): string[] => crew.keys.filter((s) => crew.entry.includes(s));

    const keypad = (crew: Crew): ChoiceListPart => {
      const len = crew.current!.answer.length;
      return {
        type: 'choice',
        id: keysId(crew),
        options: crew.keys.map((s) => ({ id: s, label: SYMBOL_NAMES[s], icon: s })),
        min: len,
        max: len,
        live: true,
        layout: 'grid',
        selected: entryIds(crew),
        ...(crew.jammed ? { locked: true } : {}),
      };
    };

    /** A member's clues for the current lock, in the lock's own order (Turn 1 before Turn 3). */
    const rulesOf = (crew: Crew, id: PlayerId): Rule[] =>
      [...(crew.hands.get(id) ?? [])]
        .sort((a, b) => a - b)
        .map((i) => crew.current!.clues[i])
        .filter((r): r is Rule => r !== undefined);

    /**
     * A member's clues, one to a row, each whole on one line: a list that takes
     * no input (locked, every row shown as theirs). A new part for every lock.
     */
    const clueList = (crew: Crew, rules: readonly Rule[]): ChoiceListPart => {
      const len = crew.current!.answer.length;
      const options = rules.map((r, i) => ({ id: `c${i}`, label: ruleText(r, len), icon: ruleIcon(r) }));
      return {
        type: 'choice',
        id: `clues-${roomPos}-${crew.lock}`,
        options,
        min: options.length,
        max: options.length,
        layout: 'list',
        selected: options.map((o) => o.id),
        locked: true,
      };
    };

    const playScreen = (crew: Crew, p: Player): FormScreen => {
      const lock = crew.current!;
      const rules = rulesOf(crew, p.id);
      const len = lock.answer.length;
      if (p.id === crew.keyholder) {
        listenTo(keysId(crew));
        const one = rules.length === 1 ? { icon: ruleIcon(rules[0]!) } : {};
        return {
          template: 'form',
          prompt: rules.length > 0 ? { text: promptText(rules, len), ...one } : { text: lock.name, icon: 'lock' },
          timer: clockBar(),
          content: keypad(crew),
          action: hintButton(crew),
        };
      }
      return {
        template: 'form',
        prompt: { text: lock.name, icon: 'lock' },
        timer: clockBar(),
        content: clueList(crew, rules),
        action: hintButton(crew),
      };
    };

    /** Changes a part only on a phone that is showing it (a phone between locks shows "Open"). */
    const patch = (who: PlayerId, partId: string, props: PartPatch): void => {
      const screen = ctx.controller.get(who);
      if (screen && findPart(screen, partId)) ctx.controller.patch(who, partId, props);
    };

    const message = (status: MessageScreen['status']): MessageScreen => ({ template: 'message', status });

    const crewCard = (crew: Crew): FormScreen => ({
      template: 'form',
      content: { type: 'card', id: 'crew', icon: 'lock', text: many ? `Crew ${crew.index + 1}` : 'Crew', players: crew.members.map((p) => p.id) },
    });
    const openScreen = (): MessageScreen => message({ type: 'status', id: 'state', icon: 'check', title: 'Open', tone: 'good' });
    const escapedScreen = (crew: Crew): MessageScreen =>
      message({ type: 'status', id: 'state', icon: 'crown', title: 'Escaped', text: clockText((crew.escapedMs ?? 0) + crew.penaltyMs), tone: 'good' });
    const lockedInScreen = (): MessageScreen => message({ type: 'status', id: 'state', icon: 'lock', title: 'Locked in', tone: 'bad' });
    const nextScreen = (): MessageScreen => message({ type: 'status', id: 'state', title: 'Next room', busy: true });

    /** Every member's screen for where the crew is now. */
    const sendCrew = (crew: Crew): void => {
      for (const p of crew.members) {
        if (crew.escapedMs !== null) ctx.controller.set(p, escapedScreen(crew));
        else if (crew.current && !crew.opening) ctx.controller.set(p, playScreen(crew, p));
      }
    };

    const patchVotes = (crew: Crew): void => {
      if (!crew.current || crew.opening || crew.escapedMs !== null || phase !== 'play') return;
      const button = hintButton(crew);
      for (const p of crew.members) patch(p.id, 'hint', { pips: button.pips ?? null, disabled: button.disabled ?? null });
    };

    // --- The score strip ---

    const showScores = (): void => {
      const entries = ctx.players.map((p) => {
        const crew = crewOf.get(p.id);
        const done = crew ? crew.escapes + (phase === 'play' && crew.escapedMs !== null ? 1 : 0) : 0;
        return { playerId: p.id, value: done, out: !crew || crew.out };
      });
      ctx.hud.scores(entries);
    };

    // --- Checkpoints ---

    const crewSaved = (crew: Crew, fresh: boolean): CrewSaved => {
      const now = ctx.time.now();
      // Between two locks the next one has not started: nothing on it yet.
      const onLock = !fresh && !crew.opening && crew.current !== null && crew.escapedMs === null;
      return {
        members: crew.members.map((p) => p.id),
        escapes: crew.escapes,
        timeMs: crew.timeMs,
        slips: crew.slips,
        lock: fresh ? 0 : crew.lock,
        hints: onLock ? crew.hints : 0,
        penaltyMs: fresh ? 0 : crew.penaltyMs,
        escapedMs: fresh ? null : crew.escapedMs,
        keyholder: fresh ? null : crew.keyholder,
        ...(onLock
          ? { wrongs: crew.wrongs, lockMs: Math.max(0, now - crew.lockStartMs), jamMs: crew.jammed ? Math.max(0, crew.jamUntil - now) : 0, entry: crew.jammed ? [] : [...crew.entry] }
          : {}),
        ...(fresh || crew.handsLock < 0 ? {} : { hands: Object.fromEntries(crew.hands), handsLock: crew.handsLock }),
      };
    };

    /** The room as it stands. */
    const save = (): void => {
      const now = ctx.time.now();
      ctx.checkpoint({
        rooms,
        room: roomPos,
        seed,
        crews: crews.map((c) => crewSaved(c, false)),
        elapsedMs: Math.max(0, now - roomStart),
        leftMs: Math.max(0, endsAt - now),
        totalMs,
        lastCall,
        fastest,
      });
    };

    /** The next room, untouched: a refresh between rooms goes straight on to it. */
    const saveNext = (): void => {
      const next = rooms[roomPos + 1];
      const nextMs = next === undefined ? 0 : ROOMS[next]!.minutes * 60_000;
      ctx.checkpoint({
        rooms,
        room: roomPos + 1,
        seed,
        crews: crews.map((c) => crewSaved(c, true)),
        elapsedMs: 0,
        leftMs: nextMs,
        totalMs: nextMs,
        lastCall: false,
        fastest,
      });
    };

    // --- Locks ---

    /** The nominal keyholder for this turn, or the next present crewmate if they are away. */
    const pickKeyholder = (crew: Crew): PlayerId | null => {
      const n = crew.members.length;
      if (n === 0) return null;
      const first = turn(crew) % n;
      for (let i = 0; i < n; i++) {
        const p = crew.members[(first + i) % n]!;
        if (p.connected) return p.id;
      }
      return crew.members[first]!.id;
    };

    /**
     * Deals the current lock's clues over the crew. It depends only on the crew,
     * the room, the lock and the seed, never on who holds the keypad, so a
     * refresh or a hand-over keeps every clue where it was. Only a kick, which
     * changes the crew, deals again.
     */
    const dealCards = (crew: Crew): void => {
      crew.hands = new Map();
      crew.handsLock = crew.lock;
      const n = crew.members.length;
      if (!crew.current || n === 0) return;
      const order = rng(crew.index, crew.lock, 2).shuffle(crew.current.clues.map((_, i) => i));
      const cards = deal(order, n);
      const first = turn(crew) % n;
      // The nominal keyholder takes the last card, the lightest when they do not split evenly.
      cards.forEach((card, j) => crew.hands.set(crew.members[(first + 1 + j) % n]!.id, card));
    };

    /**
     * Clues nobody in the crew holds (a kicked player's) go to whoever holds
     * fewest, one at a time, starting after `from` in crew order. Everyone keeps
     * what they had, so nobody ever sees more than their own hand: the hands stay
     * as even as a fresh deal, and no hand opens a lock alone
     * (tests/games/escape-crew-rooms.test.ts).
     */
    const handOut = (crew: Crew, from: number): PlayerId[] => {
      const n = crew.members.length;
      const lock = crew.current;
      if (!lock || n === 0) return [];
      const held = new Set([...crew.hands.values()].flat());
      const loose = lock.clues.map((_, i) => i).filter((i) => !held.has(i));
      const changed = new Set<PlayerId>();
      for (const clue of loose) {
        let best: Player | null = null;
        for (let k = 0; k < n; k++) {
          const p = crew.members[(from + k) % n]!;
          if (!best || (crew.hands.get(p.id)?.length ?? 0) < (crew.hands.get(best.id)?.length ?? 0)) best = p;
        }
        crew.hands.set(best!.id, [...(crew.hands.get(best!.id) ?? []), clue]);
        changed.add(best!.id);
      }
      return [...changed];
    };

    /** Hands from the checkpoint, if they are for this lock: everyone holds what they held before the refresh. */
    const savedHands = (crew: Crew): boolean => {
      const s = resume?.crews[crew.index];
      if (!s?.hands || s.handsLock !== crew.lock || resume?.room !== roomPos || !crew.current) return false;
      const count = crew.current.clues.length;
      crew.hands = new Map();
      crew.handsLock = crew.lock;
      const seen = new Set<number>();
      for (const p of crew.members) {
        const hand = (s.hands[p.id] ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < count && !seen.has(i));
        for (const i of hand) seen.add(i);
        crew.hands.set(p.id, hand);
      }
      // Someone kicked while the host was away: their clues go round as after any kick.
      handOut(crew, turn(crew) % crew.members.length);
      return true;
    };

    /** This crew's own draw of lock `index` of the room being played. */
    const lockOf = (crew: Crew, index: number): Lock => crewLock(room().locks[index]!, seed, roomPos, crew.index, index);

    /**
     * A lock begins: its own draw, keypad and deal, no hints. Resumed, it picks
     * up as saved: hands, hints, wrong codes (so the next jam is as long), the
     * time on it (Fastest lock), what was left of a jam and the keys tapped.
     */
    const startLock = (crew: Crew, keyholder: PlayerId | null = null, resumed = false): void => {
      if (crew.out || crew.lock > 2) return;
      const now = ctx.time.now();
      const s = resumed ? resume?.crews[crew.index] : undefined;
      crew.current = lockOf(crew, crew.lock);
      crew.keys = rng(crew.index, crew.lock, 1).shuffle(crew.current.keys);
      crew.entry = (s?.entry ?? []).filter((k, i, all) => crew.current!.keys.includes(k) && all.indexOf(k) === i).slice(0, crew.current.answer.length - 1);
      crew.jammed = false;
      crew.wrongs = s?.wrongs ?? 0;
      crew.hints = s ? crew.hints : 0;
      crew.opening = false;
      crew.votes.clear();
      crew.lockStartMs = now - (s?.lockMs ?? 0);
      crew.keyholder = keyholder && crew.members.some((p) => p.id === keyholder) ? keyholder : pickKeyholder(crew);
      if (!resumed || !savedHands(crew)) dealCards(crew);
      if (s?.jamMs) jamFor(crew, s.jamMs);
      sendCrew(crew);
    };

    const listening = new Set<string>();
    const listenTo = (id: string): void => {
      if (listening.has(id)) return;
      listening.add(id);
      ctx.input.on(id, 'pick', (p, e) => onKeys(id, p, e));
      ctx.input.on(id, 'choose', (p, e) => onKeys(id, p, e));
    };

    const onKeys = (id: string, p: Player, e: PartEventOf<'pick'> | PartEventOf<'choose'>): void => {
      const crew = crewOf.get(p.id);
      if (!crew || phase !== 'play' || !crew.current || crew.opening || crew.jammed || crew.keyholder !== p.id || keysId(crew) !== id) return;
      const lock = crew.current;
      const ids = e.ids.filter((s): s is Sym => (lock.keys as string[]).includes(s));
      const chosen = new Set(ids);
      const before = crew.entry.length;
      // A key taken back leaves the row; new keys join the end, in the order tapped.
      crew.entry = crew.entry.filter((s) => chosen.has(s));
      for (const s of ids) if (!crew.entry.includes(s)) crew.entry.push(s);
      if (crew.entry.length > before) ctx.audio.sfx('select', { ...note(p), gain: 0.7 });
      else if (crew.entry.length < before) ctx.audio.sfx('tap', { gain: 0.6 });
      if (crew.entry.length === lock.answer.length) {
        if (sameCode(crew.entry, lock.answer)) openLock(crew);
        else jam(crew);
      } else if (crew.entry.length !== before) save();
    };

    /** How long the next wrong code on this lock jams the keypad. */
    const jamMs = (crew: Crew): number => Math.min(JAM_MAX_MS, JAM_MS * JAM_GROWTH ** crew.wrongs);

    /** The keypad shut for `ms`; then it opens empty. */
    const jamFor = (crew: Crew, ms: number): void => {
      crew.jammed = true;
      crew.jamUntil = ctx.time.now() + ms;
      if (crew.keyholder) patch(crew.keyholder, keysId(crew), { locked: true });
      const lockAt = crew.lock;
      const at = roomPos;
      ctx.time.after(ms, () => {
        if (dead || phase !== 'play' || roomPos !== at || crew.lock !== lockAt || !crew.jammed || crew.opening) return;
        crew.jammed = false;
        crew.entry = [];
        if (crew.keyholder) patch(crew.keyholder, keysId(crew), { locked: false, selected: [] });
      });
    };

    /** A wrong code: a slip, and a jam longer than the last. Saved at once, so a refresh forgets neither. */
    const jam = (crew: Crew): void => {
      const ms = jamMs(crew);
      crew.wrongs += 1;
      crew.slips += 1;
      crew.flashAt = ctx.time.now();
      jamFor(crew, ms);
      if (crew.keyholder) ctx.controller.buzz(crew.keyholder, 'hit');
      ctx.audio.sfx('error');
      save();
    };

    const openLock = (crew: Crew): void => {
      const now = ctx.time.now();
      const took = now - crew.lockStartMs;
      if (crew.keyholder && took > 0 && (!fastest || took < fastest.ms)) fastest = { playerId: crew.keyholder, ms: took };
      crew.openAt = now;
      crew.opening = true;
      crew.lock += 1;
      // Hints and wrong codes belong to the lock just opened.
      crew.hints = 0;
      crew.wrongs = 0;
      ctx.audio.sfx('reveal');
      for (const p of crew.members) ctx.controller.buzz(p, 'win');
      if (crew.lock > 2) {
        escape(crew);
        return;
      }
      for (const p of crew.members) ctx.controller.set(p, openScreen());
      const lockAt = crew.lock;
      const at = roomPos;
      save();
      ctx.time.after(OPEN_MS, () => {
        if (dead || phase !== 'play' || roomPos !== at || crew.lock !== lockAt || crew.out) return;
        startLock(crew);
        save();
      });
    };

    const escape = (crew: Crew): void => {
      const now = ctx.time.now();
      crew.escapedMs = now - roomStart;
      crew.opening = false;
      for (const p of crew.members) ctx.controller.set(p, escapedScreen(crew));
      ctx.audio.sfx('win');
      // A banner hangs over the top of the panels, so a race gets just one, and
      // only when it matters to the crews still at work; the escape shows in its own panel.
      if (!many) ctx.hud.banner('Escaped', { tone: 'good' });
      const left = active().filter(inside);
      if (many && !lastCall && left.length > 0 && endsAt - now > LAST_CALL_MS) {
        lastCall = true;
        endsAt = now + LAST_CALL_MS;
        ctx.hud.timer({ endsAt, totalMs });
        const bar = clockBar();
        for (const c of left) for (const p of c.members) patch(p.id, 'clock', { endsAt: bar.endsAt, durationMs: bar.durationMs });
        ctx.hud.banner('Last call', { tone: 'warn' });
      }
      showScores();
      save();
      checkRoomEnd();
    };

    const giveHint = (crew: Crew): void => {
      const lock = crew.current;
      if (!lock || crew.hints >= lock.answer.length - 1) return;
      crew.hints += 1;
      crew.penaltyMs += HINT_MS;
      crew.slips += 1;
      crew.hintAt = ctx.time.now();
      crew.votes.clear();
      ctx.audio.sfx('chime');
      for (const p of crew.members) ctx.controller.buzz(p, 'turn');
      patchVotes(crew);
      save();
    };

    /** Every present member has voted, and at least two in a crew of two or more: a hint. */
    const checkVotes = (crew: Crew): void => {
      const here = present(crew);
      if (here.length > 0 && here.every((p) => crew.votes.has(p.id)) && votesOf(crew) >= votesNeeded(crew)) giveHint(crew);
      else patchVotes(crew);
    };

    ctx.input.on('hint', 'up', (p, e) => {
      const crew = crewOf.get(p.id);
      if (!crew || phase !== 'play' || !crew.current || crew.opening || crew.escapedMs !== null) return;
      if (e.ms < HINT_HOLD_MS * 0.9 || crew.votes.has(p.id)) return;
      if (crew.hints >= crew.current.answer.length - 1) return;
      crew.votes.add(p.id);
      ctx.audio.sfx('tap', note(p));
      checkVotes(crew);
    });

    // --- Rooms ---

    const beginRoom = (resumed: boolean): void => {
      const now = ctx.time.now();
      const r = room();
      totalMs = resumed && resume ? resume.totalMs : r.minutes * 60_000;
      roomStart = now - (resumed && resume ? resume.elapsedMs : 0);
      endsAt = now + (resumed && resume ? resume.leftMs : totalMs);
      lastCall = resumed && resume ? resume.lastCall : false;
      tense = false;
      lastTick = -1;
      phase = 'play';
      shownPos = roomPos;
      for (const crew of crews) {
        crew.lockedIn = false;
        crew.current = null;
        crew.opening = false;
        crew.flashAt = crew.openAt = crew.hintAt = -1e9;
        if (!resumed) {
          crew.lock = 0;
          crew.hints = 0;
          crew.penaltyMs = 0;
          crew.escapedMs = null;
          crew.keyholder = null;
        }
        if (crew.out) continue;
        if (crew.escapedMs !== null) sendCrew(crew);
        else startLock(crew, resumed ? crew.keyholder : null, resumed);
      }
      ctx.audio.music('chill');
      ctx.hud.timer({ endsAt, totalMs });
      showScores();
      save();
      checkRoomEnd();
    };

    const checkRoomEnd = (): void => {
      if (phase !== 'play') return;
      if (active().every((c) => c.escapedMs !== null)) endRoom(false);
    };

    const endRoom = (timeUp: boolean): void => {
      if (phase !== 'play') return;
      phase = 'between';
      const fullMs = room().minutes * 60_000;
      for (const crew of active()) {
        const between = crew.opening;
        crew.opening = false;
        crew.jammed = false;
        if (crew.escapedMs !== null) {
          crew.escapes += 1;
          crew.timeMs += crew.escapedMs + crew.penaltyMs;
          continue;
        }
        crew.timeMs += fullMs + crew.penaltyMs;
        crew.lockedIn = true;
        // Caught between two locks: the code shown is the next one's.
        if (between && crew.lock <= 2) crew.current = lockOf(crew, crew.lock);
        for (const p of crew.members) {
          ctx.controller.set(p, lockedInScreen());
          ctx.controller.buzz(p, 'lose');
        }
      }
      ctx.hud.timer(null);
      ctx.audio.sfx(timeUp ? 'timer-end' : 'round-end');
      if (timeUp) ctx.hud.banner('Time', { tone: 'bad' });
      showScores();
      saveNext();
      const at = roomPos;
      ctx.time.after(BREAK_MS, () => {
        if (dead || phase !== 'between' || roomPos !== at) return;
        if (roomPos + 1 >= rooms.length) {
          finishGame();
          return;
        }
        roomPos += 1;
        for (const crew of active()) for (const p of crew.members) ctx.controller.set(p, nextScreen());
        // The card runs on real time: the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Room ${roomPos + 1}`, { subtitle: room().name }).then(() => {
          if (!dead && phase === 'between' && roomPos === at + 1) beginRoom(false);
        });
      });
    };

    const finishGame = (): void => {
      if (phase === 'over') return;
      phase = 'over';
      const playing = active();
      const groups = rankCrews(playing.map((c) => ({ escapes: c.escapes, ms: c.timeMs })));
      const placements = groups.map((g) => g.flatMap((i) => playing[i]!.members.map((p) => p.id)));
      const awards: { playerId: PlayerId; title: string; value?: string }[] = [];
      if (fastest && players.has(fastest.playerId) && crewOf.has(fastest.playerId)) {
        awards.push({ playerId: fastest.playerId, title: 'Fastest lock', value: clockText(fastest.ms) });
      }
      for (const crew of playing) {
        if (crew.escapes === rooms.length && crew.slips === 0) {
          for (const p of crew.members) awards.push({ playerId: p.id, title: 'Clean run', value: `${crew.escapes}/${rooms.length}` });
        }
      }
      ctx.end({ placements, awards });
    };

    // --- Players coming and going ---

    const handOver = (crew: Crew, from: PlayerId): void => {
      const lockAt = crew.lock;
      const at = roomPos;
      ctx.time.after(HANDOVER_MS, () => {
        if (dead || phase !== 'play' || roomPos !== at || crew.lock !== lockAt || crew.keyholder !== from || crew.opening || !crew.current) return;
        if (ctx.player(from)?.connected) return;
        const n = crew.members.length;
        const i = crew.members.findIndex((p) => p.id === from);
        const next = Array.from({ length: n - 1 }, (_, k) => crew.members[(i + 1 + k) % n]!).find((p) => p.connected);
        if (!next) return;
        crew.keyholder = next.id;
        crew.entry = [];
        for (const p of [next, crew.members[i]!]) ctx.controller.set(p, playScreen(crew, p));
        save();
      });
    };

    ctx.on('playerDisconnected', (p) => {
      const crew = crewOf.get(p.id);
      if (!crew || phase !== 'play' || !inside(crew)) return;
      checkVotes(crew);
      if (crew.keyholder === p.id) handOver(crew, p.id);
    });

    ctx.on('playerReconnected', (p) => {
      const crew = crewOf.get(p.id);
      if (!crew || phase !== 'play' || !inside(crew)) return;
      patchVotes(crew);
      // A keyholder whose phone reloaded sees the keys the TV shows as tapped.
      if (crew.keyholder === p.id && crew.current && !crew.opening && !crew.jammed) patch(p.id, keysId(crew), { selected: entryIds(crew) });
      // The keyholder is still away: the keypad can come to whoever is back.
      const holder = crew.keyholder ? ctx.player(crew.keyholder) : undefined;
      if (holder && !holder.connected) handOver(crew, holder.id);
    });

    ctx.on('playerLeft', (p) => {
      const crew = crewOf.get(p.id);
      players.delete(p.id);
      if (!crew) return;
      crewOf.delete(p.id);
      const seat = crew.members.findIndex((m) => m.id === p.id);
      crew.members = crew.members.filter((m) => m.id !== p.id);
      crew.votes.delete(p.id);
      crew.hands.delete(p.id);
      if (crew.members.length === 0) {
        crew.out = true;
        crew.current = null;
      } else if (phase === 'play' && inside(crew) && crew.current) {
        // The one way a clue moves: the kicked player's share goes to the rest,
        // who keep their own. Between two locks it waits for the next deal.
        const changed = crew.handsLock === crew.lock ? handOut(crew, Math.max(0, seat) % crew.members.length) : [];
        if (!crew.opening) {
          const resend = new Set(changed);
          if (crew.keyholder === p.id) {
            crew.keyholder = pickKeyholder(crew);
            crew.entry = [];
            crew.jammed = false;
            if (crew.keyholder) resend.add(crew.keyholder);
          }
          for (const m of crew.members) if (resend.has(m.id)) ctx.controller.set(m, playScreen(crew, m));
          checkVotes(crew);
        }
      }
      showScores();
      if (phase === 'play') {
        save();
        checkRoomEnd();
      } else if (phase === 'between') {
        saveNext();
      }
    });

    // Before GO: everyone sees their crew, and the strip shows everyone.
    for (const crew of crews) for (const p of crew.members) ctx.controller.set(p, crewCard(crew));
    showScores();
    // Refreshed in the break after the last room: straight to the results.
    if (roomPos >= rooms.length) finishGame();

    // --- Drawing ---

    const viewOf = (crew: Crew, now: number): PanelView => ({
      room: ROOMS[rooms[Math.min(shownPos, rooms.length - 1)]!]!,
      label: many ? `Crew ${crew.index + 1}` : null,
      lock: crew.current,
      keys: crew.keys,
      lockIndex: crew.escapedMs !== null ? 3 : crew.lock,
      entry: crew.entry,
      hints: crew.hints,
      jammed: crew.jammed,
      flashAge: now - crew.flashAt,
      openAge: now - crew.openAt,
      hintAge: now - crew.hintAt,
      opening: crew.opening,
      escapeAge: crew.escapedMs === null ? -1 : now - (roomStart + crew.escapedMs),
      lockedIn: crew.lockedIn,
      time: crew.escapedMs === null ? null : clockText(crew.escapedMs + crew.penaltyMs),
      members: crew.members.map((player) => ({ player, key: crew.keyholder === player.id && crew.escapedMs === null && !crew.lockedIn })),
      empty: crew.out,
      started: phase !== 'intro',
    });

    return {
      start() {
        showScores();
        rects = layout();
        ctx.time.every(SAVE_EVERY_MS, () => {
          if (!dead && phase === 'play') save();
        });
        // A refresh goes straight back in. A new game opens on the first room's
        // card, as every later room does, and its locks start once it has gone:
        // nothing covers a lock while it can be worked on.
        if (resume) {
          beginRoom(true);
          return;
        }
        // The card runs on real time: the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Room ${roomPos + 1}`, { subtitle: room().name }).then(() => {
          if (!dead && phase === 'intro') beginRoom(false);
        });
      },

      update() {
        if (phase !== 'play') return;
        const now = ctx.time.now();
        const left = endsAt - now;
        if (!tense && left <= TENSE_MS) {
          tense = true;
          ctx.audio.music('tense');
        }
        const secs = Math.ceil(left / 1000);
        if (secs <= 10 && secs > 0 && secs !== lastTick) {
          lastTick = secs;
          ctx.audio.sfx('tick', { gain: 0.6 });
        }
        if (left <= 0) endRoom(true);
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        drawBackdrop(g, t, ctx.stage.width, ctx.stage.height);
        const placed = layout();
        crews.forEach((crew, i) =>
          drawPanel(g, t, placed[i]!, viewOf(crew, now), now, {
            avatar: (gg, p, x, y, size, options) => ctx.drawAvatar(gg, p, x, y, size, options),
            tag: (gg, p, x, y, scale) => ctx.hud.nameTag(gg, p, x, y, { scale }),
          }),
        );
      },

      destroy() {
        dead = true;
        crews.length = 0;
        crewOf.clear();
        players.clear();
      },
    };
  },
});

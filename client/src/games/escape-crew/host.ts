// Escape Crew (client/src/games/escape-crew/DESIGN.md): a timed escape room on
// the TV. Every phone holds a different clue, so a code only comes out of talking.
//
// A game is a run of rooms, each with a clock and three locks in a row. For each
// lock one player, the keyholder, gets the keypad and taps the code in order;
// everyone else gets a private card with their clue. Bigger groups split into
// crews that race on copies of the same room, each copy with its own symbols.
//
// The puzzles live in puzzle.ts and rooms.ts, crews in crews.ts, drawing in
// art.ts; this file deals with the platform: phones, input, the clock, the
// score strip and checkpoints.
//
// Secrets: a clue is only ever put on its holder's own phone. The TV draws the
// room, the slots, the keys and the hints, never a clue. Clues move to another
// phone only when their holder is kicked (the current lock is dealt again).

import { colorIndex } from '../../../../shared/palette.ts';
import { findPart } from '../../../../shared/controller.ts';
import type { ButtonPart, ChoiceListPart, FormScreen, MessageScreen, PartEventOf, PartPatch, TimerBarPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { createRandom } from '../../sdk/helpers.ts';
import type { Random } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawBackdrop, drawPanel, panelRects } from './art.ts';
import type { PanelView } from './art.ts';
import { clockText, crewCount, formCrews, rankCrews } from './crews.ts';
import { manifest } from './manifest.ts';
import { SYMBOL_NAMES, cardIcon, cardText, deal, dressLock, sameCode, symbolMap } from './puzzle.ts';
import type { Lock, Rule, Sym, SymMap } from './puzzle.ts';
import { ROOMS } from './rooms.ts';

// ---------------------------------------------------------------------------
// Tuning. Milliseconds of game time.
// ---------------------------------------------------------------------------

/** Rooms in a game unless the host picks another number. */
export const DEFAULT_ROOMS = 3;
/** Once one crew is out, the others get at most this long. */
export const LAST_CALL_MS = 60_000;
/** A wrong code locks the keypad this long. */
export const JAM_MS = 4000;
/** Hint is held this long to vote. */
export const HINT_HOLD_MS = 1000;
/** Each hint adds this to the crew's time. */
export const HINT_MS = 30_000;
/** A keyholder away this long passes the keypad on. */
export const HANDOVER_MS = 5000;
/** The "Open" moment between two locks. */
export const OPEN_MS = 1500;
/** The pause after a room, before the next room's card. */
export const BREAK_MS = 3500;
/** The room's name shows this long after GO, once the shell's countdown has gone. */
export const START_NAME_MS = 1200;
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
  hints: number;
  penaltyMs: number;
  /** Time into the room when this crew got out; null while inside. */
  escapedMs: number | null;
  keyholder: PlayerId | null;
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
  hints: number;
  penaltyMs: number;
  escapedMs: number | null;
  keyholder: PlayerId | null;
  /** This room's swap of symbols. */
  map: SymMap;
  /** The lock on show, with this crew's symbols. Null once out. */
  current: Lock | null;
  /** Keypad order. */
  keys: Sym[];
  /** Each member's clues for the current lock. */
  cards: Map<PlayerId, Rule[]>;
  /** What the keyholder has tapped, in order. */
  entry: Sym[];
  jammed: boolean;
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

/** A number from a few, for seeding each crew's copy of each lock. */
function mix(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h ^= p >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= h >>> 13;
  }
  return h >>> 0 || 1;
}

/** A crew's swap of symbols for one room of a game: the same seed, room and crew give the same copy. */
export function crewMap(seed: number, room: number, crew: number): SymMap {
  return symbolMap(createRandom(mix(seed, room, crew)));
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
        map: crewMap(seed, roomPos, index),
        current: null,
        keys: [],
        cards: new Map(),
        entry: [],
        jammed: false,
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
        pips: { filled: votesOf(crew), total: Math.max(1, present(crew).length) },
        ...(spent ? { disabled: true } : {}),
      };
    };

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
        selected: [],
        ...(crew.jammed ? { locked: true } : {}),
      };
    };

    const playScreen = (crew: Crew, p: Player): FormScreen => {
      const lock = crew.current!;
      const rules = crew.cards.get(p.id) ?? [];
      const len = lock.answer.length;
      const icon = cardIcon(rules);
      if (p.id === crew.keyholder) {
        listenTo(keysId(crew));
        return {
          template: 'form',
          prompt: { text: rules.length > 0 ? cardText(rules, len) : lock.name, ...(icon ? { icon } : {}) },
          timer: clockBar(),
          content: keypad(crew),
          action: hintButton(crew),
        };
      }
      return {
        template: 'form',
        prompt: { text: lock.name, icon: 'lock' },
        timer: clockBar(),
        content: { type: 'card', id: 'clue', text: cardText(rules, len), ...(icon ? { icon } : {}) },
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

    const crewSaved = (crew: Crew, fresh: boolean): CrewSaved => ({
      members: crew.members.map((p) => p.id),
      escapes: crew.escapes,
      timeMs: crew.timeMs,
      slips: crew.slips,
      lock: fresh ? 0 : crew.lock,
      hints: fresh ? 0 : crew.hints,
      penaltyMs: fresh ? 0 : crew.penaltyMs,
      escapedMs: fresh ? null : crew.escapedMs,
      keyholder: fresh ? null : crew.keyholder,
    });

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
      crew.cards = new Map();
      const n = crew.members.length;
      if (!crew.current || n === 0) return;
      const clues = rng(crew.index, crew.lock, 2).shuffle(crew.current.clues);
      const cards = deal(clues, n);
      const first = turn(crew) % n;
      // The nominal keyholder takes the last card, the lightest when they do not split evenly.
      cards.forEach((card, j) => crew.cards.set(crew.members[(first + 1 + j) % n]!.id, card));
    };

    const startLock = (crew: Crew, keyholder: PlayerId | null = null): void => {
      if (crew.out || crew.lock > 2) return;
      crew.current = dressLock(room().locks[crew.lock], crew.map);
      crew.keys = rng(crew.index, crew.lock, 1).shuffle(crew.current.keys);
      crew.entry = [];
      crew.jammed = false;
      crew.opening = false;
      crew.votes.clear();
      crew.lockStartMs = ctx.time.now();
      crew.keyholder = keyholder && crew.members.some((p) => p.id === keyholder) ? keyholder : pickKeyholder(crew);
      dealCards(crew);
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
      }
    };

    const jam = (crew: Crew): void => {
      crew.jammed = true;
      crew.slips += 1;
      crew.flashAt = ctx.time.now();
      const holder = crew.keyholder;
      if (holder) {
        patch(holder, keysId(crew), { locked: true });
        ctx.controller.buzz(holder, 'hit');
      }
      ctx.audio.sfx('error');
      const lockAt = crew.lock;
      const at = roomPos;
      ctx.time.after(JAM_MS, () => {
        if (dead || phase !== 'play' || roomPos !== at || crew.lock !== lockAt || !crew.jammed || crew.opening) return;
        crew.jammed = false;
        crew.entry = [];
        if (crew.keyholder) patch(crew.keyholder, keysId(crew), { locked: false, selected: [] });
      });
    };

    const openLock = (crew: Crew): void => {
      const now = ctx.time.now();
      const took = now - crew.lockStartMs;
      if (crew.keyholder && took > 0 && (!fastest || took < fastest.ms)) fastest = { playerId: crew.keyholder, ms: took };
      crew.openAt = now;
      crew.opening = true;
      crew.lock += 1;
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
      ctx.hud.banner(many ? `Crew ${crew.index + 1} out` : 'Escaped', { tone: 'good' });
      const left = active().filter(inside);
      if (many && !lastCall && left.length > 0 && endsAt - now > LAST_CALL_MS) {
        lastCall = true;
        endsAt = now + LAST_CALL_MS;
        ctx.hud.timer({ endsAt, totalMs });
        const bar = clockBar();
        for (const c of left) for (const p of c.members) patch(p.id, 'clock', { endsAt: bar.endsAt, durationMs: bar.durationMs });
        ctx.time.after(1600, () => {
          if (!dead && phase === 'play') ctx.hud.banner('Last call', { tone: 'warn' });
        });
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

    /** Every present member has voted: a hint. */
    const checkVotes = (crew: Crew): void => {
      const here = present(crew);
      if (here.length > 0 && here.every((p) => crew.votes.has(p.id))) giveHint(crew);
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
        crew.map = crewMap(seed, roomPos, crew.index);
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
        else startLock(crew, resumed ? crew.keyholder : null);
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
        if (between && crew.lock <= 2) crew.current = dressLock(room().locks[crew.lock], crew.map);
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
      // The keyholder is still away: the keypad can come to whoever is back.
      const holder = crew.keyholder ? ctx.player(crew.keyholder) : undefined;
      if (holder && !holder.connected) handOver(crew, holder.id);
    });

    ctx.on('playerLeft', (p) => {
      const crew = crewOf.get(p.id);
      players.delete(p.id);
      if (!crew) return;
      crewOf.delete(p.id);
      crew.members = crew.members.filter((m) => m.id !== p.id);
      crew.votes.delete(p.id);
      if (crew.members.length === 0) {
        crew.out = true;
        crew.current = null;
      } else if (phase === 'play' && inside(crew) && crew.current && !crew.opening) {
        // The one way a clue moves: the kicked player's share is dealt again over the rest.
        if (crew.keyholder === p.id) {
          crew.keyholder = pickKeyholder(crew);
          crew.entry = [];
        }
        dealCards(crew);
        sendCrew(crew);
        checkVotes(crew);
      }
      showScores();
      if (phase === 'play') {
        save();
        checkRoomEnd();
      } else if (phase === 'between') {
        saveNext();
      }
    });

    // Before GO: everyone sees their crew.
    for (const crew of crews) for (const p of crew.members) ctx.controller.set(p, crewCard(crew));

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
        if (roomPos >= rooms.length) {
          finishGame();
          return;
        }
        showScores();
        ctx.time.every(SAVE_EVERY_MS, () => {
          if (!dead && phase === 'play') save();
        });
        // Straight in at GO (the shell's countdown is the start); the room's name follows it.
        beginRoom(resume !== undefined && resume.room === roomPos);
        ctx.time.after(START_NAME_MS, () => {
          if (!dead && phase === 'play') ctx.hud.banner(room().name);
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
        const rects = panelRects(crews.length, ctx.stage.safe);
        crews.forEach((crew, i) =>
          drawPanel(g, t, rects[i]!, viewOf(crew, now), now, {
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

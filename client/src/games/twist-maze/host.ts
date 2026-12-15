// Twist Maze (DESIGN.md): a top-down maze with turning plates, each in one
// player's colour. Stand on one of your switches and press Turn, and your plate
// turns a quarter, carrying whoever stands on it. A team escapes when all its
// players stand in the gate together. 2–4 players are one team; bigger groups
// split into teams of 2–4, each on its own copy of the level, racing.
//
// The rules live in maze.ts and the levels in levels.ts; this file deals with
// the platform: teams, phones, the clock, votes to start over, checkpoints and
// drawing. A checkpoint at each level's start makes a host refresh mid-level
// replay that level; one at each level's end makes a refresh between levels go
// on to the next, with the finished level's results kept.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawFloor, drawGateDots, drawLink, drawPlate, drawStamp, drawSwitch, drawVoteChip, drawWalls, framePad, px, py, voteChipSize } from './art.ts';
import type { Frame, OwnerColor } from './art.ts';
import { LEVELS } from './levels.ts';
import type { TeamSize } from './levels.ts';
import { Maze, TURN_MS, WALK, layoutFor } from './maze.ts';
import type { MazeEvents, Walker } from './maze.ts';
import { manifest } from './manifest.ts';

export interface Saved {
  /** The level to play, from 0. At or past the last level, the game is over. */
  level: number;
  /** The game began with more than one team: placed by levels escaped and time. One team shares first place. */
  race: boolean;
  /** The teams, by player id, in seat order within each. */
  teams: PlayerId[][];
  /** Levels escaped, and the time each took in total (ms), by player id. */
  escaped: Record<PlayerId, number>;
  timeMs: Record<PlayerId, number>;
  /** For the awards. */
  turns: Record<PlayerId, number>;
  firsts: Record<PlayerId, number>;
  rides: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Game-clock ms unless the name says otherwise.
// ---------------------------------------------------------------------------

/** Hold Reset this long to vote. */
export const RESET_HOLD_MS = 1200;
/** A vote counts for this long. */
export const VOTE_MS = 8000;
/** In a race, the others get at most this long once the first team is out. */
export const HURRY_MS = 20_000;
/** The music turns tense with this long left. */
export const TENSE_MS = 15_000;
export const MAX_TEAM = 4;
/** Turn lights up this long (of walking) before you reach a switch you may use, and a press that early waits for you. */
export const TURN_EARLY_MS = 250;
const BREAK_MS = 2600;
/** Largest tile on the TV, stage pixels. */
const MAX_TILE = 96;
/** Room above each copy in a race for its team's avatars and votes. */
export const HEAD = 64;
const GAP = 28;
/** Name tags: never under about 20 px (0.72), bigger on bigger tiles. */
const TAG_MIN = 0.72;
const TAG_MAX = 1;
/** The votes to start over on the TV: their size beside one maze, and in a race's row over a maze. */
const VOTE_SIZE = 84;
const VOTE_SIZE_RACE = 48;
/** The round clock in the top-right corner, with a margin: no copy reaches under it. */
export const CLOCK_BOX: Rect = { x: 1668, y: 0, w: 252, h: 202 };

/**
 * Where the score strip ends for this many players, all through the game: one
 * row of big cells up to 8, of small ones up to 10, two rows of small ones from
 * 11 (scores stay one digit: there are six levels at most).
 */
export function stripBottom(players: number): number {
  return players >= 11 ? 210 : players > 8 ? 128 : 140;
}

interface Seat {
  player: Player;
  escaped: number;
  timeMs: number;
  turns: number;
  firsts: number;
  rides: number;
  team: Team | null;
  walker: Walker | null;
  gone: boolean;
  /** What the phone shows now, so it is only patched on a change. */
  canTurn: boolean;
  safe: boolean;
  /** Since when this player has stood in the gate, or -1. */
  gateSince: number;
  /** A vote to start over counts until this time. */
  voteUntil: number;
  /** A Turn pressed a moment early waits for the switch until this time. */
  pressUntil: number;
}

interface Team {
  members: Seat[];
  maze: Maze;
  /** Ms into the level when it escaped, or null. */
  escapedAt: number | null;
  /** 1 for the first team out. */
  place: number;
  view: Rect;
  frame: Frame;
  /** Votes shown on the phones now. */
  votes: number;
  resetAt: number;
}

type Stage = 'playing' | 'break' | 'over';

/** What tests may read of a running game: its stage, level and each team's maze and place on the TV. */
export interface Peek {
  stage(): Stage;
  level(): number;
  race(): boolean;
  teams(): { ids: PlayerId[]; maze: Maze; escapedAt: number | null; place: number; view: Rect; frame: Frame }[];
}

/** The game running now, for tests. Nothing in the game reads it. */
export const peek: { current: Peek | null } = { current: null };

const ORDINALS = ['1st', '2nd', '3rd', '4th'];

/** Splits players into teams of 2–4 whose sizes differ by one at most, in a shuffled order. */
export function dealTeams<T>(players: readonly T[], shuffle: (items: readonly T[]) => T[]): T[][] {
  const count = Math.max(1, Math.ceil(players.length / MAX_TEAM));
  const groups: T[][] = Array.from({ length: count }, () => []);
  shuffle(players).forEach((p, i) => groups[i % count]!.push(p));
  return groups;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const levelCount = clamp(Math.round(Number(ctx.options.levels ?? LEVELS.length)) || LEVELS.length, 1, LEVELS.length);
    let levelIndex = Math.max(0, Math.min(resume?.level ?? 0, levelCount));
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        escaped: resume?.escaped[player.id] ?? 0,
        timeMs: resume?.timeMs[player.id] ?? 0,
        turns: resume?.turns[player.id] ?? 0,
        firsts: resume?.firsts[player.id] ?? 0,
        rides: resume?.rides[player.id] ?? 0,
        team: null,
        walker: null,
        gone: false,
        canTurn: false,
        safe: false,
        gateSince: -1,
        voteUntil: 0,
        pressUntil: 0,
      });
    }
    const bySeat = (a: Seat, b: Seat): number => a.player.index - b.player.index;
    const sorted = (): Seat[] => [...seats.values()].sort(bySeat);
    const shuffle = (items: readonly Seat[]): Seat[] => ctx.random.shuffle(items);

    /** The teams to play the next level with, by seat. */
    let groups: Seat[][] = resume
      ? resume.teams.map((ids) => ids.map((id) => seats.get(id)).filter((s): s is Seat => !!s).sort(bySeat)).filter((g) => g.length > 0)
      : dealTeams(sorted(), shuffle).map((g) => g.sort(bySeat));
    /** Placed as a race at the end: the game began with more than one team. */
    const raced = resume?.race ?? groups.length > 1;
    /** More than one team on the TV this level: places, badges, Hurry. */
    let race = false;
    /** The strip's room is kept for the players who started, so nothing moves when it shrinks. */
    const top = Math.max(150, stripBottom(ctx.players.length) + 12);
    let teams: Team[] = [];
    let stage: Stage = 'break';
    let levelStart = 0;
    let levelEnd = 0;
    let tense = false;
    let hurried = false;
    let dead = false;

    const note = (seat: Seat): { color: number } => ({ color: colorIndex(seat.player.color.id) });
    const present = (team: Team): Seat[] => team.members.filter((s) => !s.gone);
    const awake = (team: Team): Seat[] => present(team).filter((s) => s.player.connected);
    const active = (team: Team): boolean => present(team).length > 0;
    const level = () => LEVELS[levelIndex]!;

    // --- Phones ---

    // The score carries its own star, so the status has no icon of its own until there is news.
    const playScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [
        { type: 'button', id: 'turn', label: 'Turn', icon: 'rotate', disabled: true },
        { type: 'button', id: 'reset', label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS },
      ],
      status: { type: 'status', id: 'state', score: seat.escaped },
    });
    const escapedScreen = (seat: Seat, place: number | null): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'check', title: 'Escaped', tone: 'good', score: seat.escaped, ...(place ? { place } : {}) },
    });
    const timeScreen = (seat: Seat): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'clock', title: 'Time', tone: 'bad', score: seat.escaped },
    });

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.escaped })));
    };

    // --- Teams and the TV layout ---

    /** Who plays the next level: the same teams, mended after kicks. */
    const mendTeams = (): Seat[][] => {
      const here = (s: Seat): boolean => seats.has(s.player.id) && !s.gone;
      let list = groups.map((g) => g.filter(here)).filter((g) => g.length > 0);
      const placed = new Set(list.flat());
      const missing = sorted().filter((s) => !placed.has(s));
      if (missing.length > 0) list = [...list, missing];
      if (list.length > 1) {
        const lone = list.find((g) => g.length === 1);
        if (lone) {
          const rest = list.filter((g) => g !== lone);
          const smallest = rest.reduce((a, b) => (b.length < a.length ? b : a));
          if (smallest.length < MAX_TEAM) {
            smallest.push(lone[0]!);
            list = rest;
          } else list = dealTeams(sorted(), shuffle);
        }
        if (list.some((g) => g.length < 2 || g.length > MAX_TEAM)) list = dealTeams(sorted(), shuffle);
      }
      return list.map((g) => g.slice().sort(bySeat));
    };

    /** Everything under the score strip, inside the safe area. */
    const arena = (): Rect => {
      const safe = ctx.stage.safe;
      return { x: safe.x, y: top, w: safe.w, h: safe.y + safe.h - top };
    };

    /** The copies' places: one fills the arena, two or three sit in columns, four (never dealt) in a 2×2 grid. */
    const views = (n: number): Rect[] => {
      const area = arena();
      if (n <= 1) return [area];
      if (n <= 3) {
        const w = (area.w - GAP * (n - 1)) / n;
        return Array.from({ length: n }, (_, i) => ({ x: area.x + i * (w + GAP), y: area.y, w, h: area.h }));
      }
      const w = (area.w - GAP) / 2;
      const h = (area.h - GAP) / 2;
      return Array.from({ length: n }, (_, i) => ({ x: area.x + (i % 2) * (w + GAP), y: area.y + Math.floor(i / 2) * (h + GAP), w, h }));
    };

    /** The biggest tile that fits the maze, its frame (and in a race its row of avatars) in its view, clear of the clock. */
    const fit = (view: Rect, maze: Maze, head: number): Frame => {
      let tile = Math.floor(Math.min(view.w / maze.cols, (view.h - head) / maze.rows, MAX_TILE));
      for (;;) {
        const pad = framePad(tile);
        const w = maze.cols * tile;
        const h = maze.rows * tile;
        const frame = { tile, ox: Math.round(view.x + (view.w - w) / 2), oy: Math.round(view.y + head + pad + (view.h - head - pad * 2 - h) / 2) };
        const box = { x: frame.ox - pad, y: frame.oy - pad - head, w: w + pad * 2, h: h + pad * 2 + head };
        const inside = box.x >= view.x - 1 && box.y >= view.y - 1 && box.x + box.w <= view.x + view.w + 1 && box.y + box.h <= view.y + view.h + 1;
        const clear = box.x >= CLOCK_BOX.x + CLOCK_BOX.w || box.x + box.w <= CLOCK_BOX.x || box.y >= CLOCK_BOX.y + CLOCK_BOX.h;
        if ((inside && clear) || tile <= 12) return frame;
        tile -= 1;
      }
    };

    /** Places every copy for this level. The views stay put while the teams do; each maze is as big as it fits. */
    const layout = (): void => {
      const places = views(teams.length);
      const head = race ? HEAD : 0;
      teams.forEach((team, i) => {
        team.view = places[i] ?? arena();
        team.frame = fit(team.view, team.maze, head);
      });
    };

    // --- Levels ---

    /** Saves where to pick up: this level from its start, or (when it has ended) the next one. */
    const save = (level: number): void => {
      const all = sorted();
      const record = (key: 'escaped' | 'timeMs' | 'turns' | 'firsts' | 'rides'): Record<PlayerId, number> => Object.fromEntries(all.map((s) => [s.player.id, s[key]]));
      ctx.checkpoint({
        level,
        race: raced,
        teams: teams.map((t) => present(t).map((s) => s.player.id)),
        escaped: record('escaped'),
        timeMs: record('timeMs'),
        turns: record('turns'),
        firsts: record('firsts'),
        rides: record('rides'),
      });
    };

    const makeTeam = (members: Seat[]): Team => {
      const size = clamp(members.length, 2, MAX_TEAM) as TeamSize;
      let team: Team | null = null;
      const events: MazeEvents = {
        wind(_plate, by) {
          const seat = team?.members[by.seat];
          if (!seat) return;
          seat.turns += 1;
          ctx.audio.sfx('tick', note(seat));
        },
        turn() {
          ctx.audio.sfx('whoosh', { gain: 0.7 });
        },
        locked(_plate, riders) {
          for (const w of riders) {
            const seat = team?.members[w.seat];
            if (seat) seat.rides += 1;
          }
          ctx.audio.sfx('bounce', { gain: 0.5 });
        },
      };
      const maze = new Maze(layoutFor(level(), size), events);
      team = { members, maze, escapedAt: null, place: 0, view: arena(), frame: { ox: 0, oy: 0, tile: 1 }, votes: 0, resetAt: -10_000 };
      maze.walkers.forEach((w, k) => {
        const seat = members[k];
        if (!seat) {
          w.gone = true;
          return;
        }
        seat.team = team;
        seat.walker = w;
        w.away = !seat.player.connected;
        seat.canTurn = false;
        seat.safe = false;
        seat.gateSince = -1;
        seat.voteUntil = 0;
        seat.pressUntil = 0;
      });
      return team;
    };

    const beginLevel = (): void => {
      groups = mendTeams();
      teams = groups.map(makeTeam);
      race = teams.length > 1;
      layout();
      const now = ctx.time.now();
      levelStart = now;
      levelEnd = now + level().seconds * 1000;
      tense = false;
      hurried = false;
      stage = 'playing';
      save(levelIndex);
      for (const team of teams) for (const seat of present(team)) ctx.controller.set(seat.player, playScreen(seat));
      ctx.hud.timer({ endsAt: levelEnd, totalMs: level().seconds * 1000 });
      ctx.audio.music('bouncy');
      if (levelIndex === 0 || resume) ctx.hud.banner(level().name);
      showScores();
    };

    const allDone = (): boolean => teams.every((t) => t.escapedAt !== null || !active(t));

    const endLevel = (): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      const failed = teams.filter((t) => t.escapedAt === null && active(t));
      for (const team of failed) {
        for (const seat of present(team)) {
          ctx.controller.set(seat.player, timeScreen(seat));
          ctx.controller.buzz(seat.player, 'lose');
        }
      }
      if (failed.length > 0) {
        ctx.audio.sfx('timer-end');
        ctx.hud.banner('Time', { tone: 'bad' });
      }
      ctx.hud.timer(null);
      showScores();
      // A refresh from here on goes on to the next level with this one's results.
      save(levelIndex + 1);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        levelIndex += 1;
        if (levelIndex >= levelCount || seats.size < 2) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Level ${levelIndex + 1}`, { subtitle: level().name }).then(() => {
          if (!dead && stage === 'break') beginLevel();
        });
      });
    };

    const checkEscape = (team: Team): void => {
      if (stage !== 'playing' || team.escapedAt !== null) return;
      const here = awake(team);
      if (here.length === 0 || !here.every((s) => s.safe)) return;
      const now = ctx.time.now();
      team.escapedAt = now - levelStart;
      team.place = teams.filter((t) => t.escapedAt !== null).length;
      for (const seat of present(team)) {
        seat.escaped += 1;
        seat.timeMs += team.escapedAt;
        seat.voteUntil = 0;
        ctx.controller.set(seat.player, escapedScreen(seat, race ? team.place : null));
        ctx.controller.buzz(seat.player, 'win');
      }
      const first = here.slice().sort((a, b) => a.gateSince - b.gateSince)[0]!;
      first.firsts += 1;
      ctx.audio.sfx('goal');
      ctx.hud.banner(race ? `${ORDINALS[team.place - 1] ?? `${team.place}th`} out` : 'Escaped', { tone: 'good' });
      showScores();
      if (allDone()) {
        endLevel();
        return;
      }
      if (race && !hurried) {
        hurried = true;
        if (levelEnd - now > HURRY_MS) {
          levelEnd = now + HURRY_MS;
          ctx.hud.timer({ endsAt: levelEnd, totalMs: level().seconds * 1000 });
          ctx.time.after(1400, () => {
            if (!dead && stage === 'playing') ctx.hud.banner('Hurry', { tone: 'warn' });
          });
        }
      }
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ranked = sorted().sort((a, b) => b.escaped - a.escaped || a.timeMs - b.timeMs);
      const placements: PlayerId[][] = [];
      if (!raced) placements.push(ranked.map((s) => s.player.id));
      else {
        let last: Seat | null = null;
        for (const s of ranked) {
          if (last && last.escaped === s.escaped && last.timeMs === s.timeMs) placements[placements.length - 1]!.push(s.player.id);
          else placements.push([s.player.id]);
          last = s;
        }
      }
      const awards: Award[] = [];
      const best = (key: 'turns' | 'firsts' | 'rides', title: string): void => {
        const top = sorted().sort((a, b) => b[key] - a[key])[0];
        if (top && top[key] > 0) awards.push({ playerId: top.player.id, title, value: String(top[key]) });
      };
      best('turns', 'Most turns');
      best('firsts', 'First out');
      best('rides', 'Most rides');
      ctx.end({ placements, awards });
    };

    // --- Votes to start over ---

    const votesOf = (team: Team, now: number): { votes: number; need: number } => {
      const here = awake(team);
      return { votes: here.filter((s) => s.voteUntil > now).length, need: Math.floor(here.length / 2) + 1 };
    };

    const restart = (team: Team): void => {
      team.maze.reset();
      team.resetAt = ctx.time.now();
      for (const seat of team.members) seat.voteUntil = 0;
      ctx.audio.sfx('crumble');
      if (!race) ctx.hud.banner('Reset', { tone: 'warn' });
    };

    /** Starts the team over once enough have voted; otherwise shows the votes on their Reset buttons. */
    const tallyVotes = (team: Team): void => {
      if (team.escapedAt !== null) return;
      const now = ctx.time.now();
      let { votes, need } = votesOf(team, now);
      if (votes > 0 && votes >= need) {
        restart(team);
        votes = 0;
      }
      if (votes === team.votes) return;
      team.votes = votes;
      for (const seat of present(team)) ctx.controller.patch(seat.player, 'reset', { pips: votes > 0 ? { filled: votes, total: need } : null });
    };

    // --- Input and players ---

    /** Presses Turn for this seat; true if a plate started. */
    const turn = (seat: Seat, team: Team): boolean => {
      if (!seat.walker || !team.maze.press(seat.walker, ctx.time.now())) return false;
      seat.pressUntil = 0;
      ctx.controller.buzz(seat.player, 'tap');
      return true;
    };

    ctx.input.on('turn', 'down', (player) => {
      const seat = seats.get(player.id);
      const team = seat?.team;
      if (!seat || !team || !seat.walker || stage !== 'playing' || team.escapedAt !== null) return;
      // A moment early (still walking on, or the plate still settling): it waits.
      if (!turn(seat, team)) seat.pressUntil = ctx.time.now() + TURN_EARLY_MS;
    });

    ctx.input.on('reset', 'up', (player, event) => {
      const seat = seats.get(player.id);
      const team = seat?.team;
      if (!seat || !team || stage !== 'playing' || team.escapedAt !== null) return;
      // A little slack: the phone's meter and the host's clock are measured apart.
      if (event.ms < RESET_HOLD_MS - 80) return;
      seat.voteUntil = ctx.time.now() + VOTE_MS;
      ctx.controller.buzz(player, 'tap');
      tallyVotes(team);
    });

    ctx.on('playerLeft', (player) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      seats.delete(player.id);
      seat.gone = true;
      if (seat.walker) seat.walker.gone = true;
      showScores();
      const team = seat.team;
      if (team && stage === 'playing') {
        tallyVotes(team);
        checkEscape(team);
        if (stage === 'playing' && allDone()) endLevel();
      }
    });

    ctx.on('playerDisconnected', (player) => {
      const seat = seats.get(player.id);
      if (seat?.walker) seat.walker.away = true;
      if (seat?.team && stage === 'playing') tallyVotes(seat.team);
    });

    ctx.on('playerReconnected', (player) => {
      const seat = seats.get(player.id);
      if (seat?.walker) seat.walker.away = false;
      if (seat?.team && stage === 'playing') tallyVotes(seat.team);
    });

    peek.current = {
      stage: () => stage,
      level: () => levelIndex,
      race: () => race,
      teams: () => teams.map((t) => ({ ids: t.members.map((s) => s.player.id), maze: t.maze, escapedAt: t.escapedAt, place: t.place, view: t.view, frame: t.frame })),
    };

    // Phones are ready before GO.
    for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));

    // --- Drawing ---

    const ownerColor = (team: Team, seatIndex: number): OwnerColor => {
      const seat = team.members[seatIndex];
      if (!seat || seat.gone || !seat.player.connected) return null;
      return seat.player.color;
    };

    const drawTeam = (g: CanvasRenderingContext2D, team: Team, now: number): void => {
      const t = ctx.theme;
      const f = team.frame;
      const maze = team.maze;
      drawFloor(g, t, f, maze, now);
      drawWalls(g, t, f, maze);

      // Switches someone who may use them stands on: their plates show where they would go.
      const armedSwitches = new Set<number>();
      const armedPlates = new Set<number>();
      if (stage === 'playing' && team.escapedAt === null) {
        for (const seat of present(team)) {
          const sw = seat.walker ? maze.usableSwitch(seat.walker) : null;
          if (!sw) continue;
          armedSwitches.add(maze.switches.indexOf(sw));
          armedPlates.add(sw.plate);
        }
      }
      for (const plate of maze.plates) drawPlate(g, t, f, maze, plate, { color: ownerColor(team, plate.def.owner), armed: armedPlates.has(plate.index) }, now);

      // Switches, where they are now: those riding a plate turn with it.
      const spots = maze.switches.map((sw) => {
        const host = maze.switchHost(sw);
        if (host < 0) return { x: sw.c + 0.5, y: sw.r + 0.5, host };
        const plate = maze.plates[host]!;
        const a = maze.angle(plate, now);
        const dx = sw.c - plate.def.c;
        const dy = sw.r - plate.def.r;
        return { x: plate.def.c + 0.5 + dx * Math.cos(a) - dy * Math.sin(a), y: plate.def.r + 0.5 + dx * Math.sin(a) + dy * Math.cos(a), host };
      });
      maze.switches.forEach((sw, i) => {
        const spot = spots[i]!;
        if (spot.host === sw.plate) return;
        const def = maze.plates[sw.plate]!.def;
        drawLink(g, t, f, spot, { x: def.c + 0.5, y: def.r + 0.5 }, ownerColor(team, def.owner), armedSwitches.has(i));
      });
      maze.switches.forEach((sw, i) => {
        const def = maze.plates[sw.plate]!.def;
        drawSwitch(g, t, f, spots[i]!.x, spots[i]!.y, ownerColor(team, def.owner), def.dir, armedSwitches.has(i), now);
      });

      drawGateDots(g, t, f, maze, awake(team).map((s) => (s.safe ? s.player.color : null)));

      // Players, back to front; name tags last. Small race tiles still get a readable avatar.
      const size = Math.max(f.tile * 0.82, 36);
      const list = present(team)
        .filter((s) => s.walker)
        .sort((a, b) => a.walker!.y - b.walker!.y);
      for (const seat of list) {
        const w = seat.walker!;
        let rotation = 0;
        if (w.riding >= 0) {
          const plate = maze.plates[w.riding]!;
          if (plate.state === 'turn') rotation = Math.sin(clamp((now - plate.since) / TURN_MS, 0, 1) * Math.PI) * 0.35 * plate.def.dir;
        }
        const expression = !seat.player.connected ? 'asleep' : team.escapedAt !== null ? 'cheer' : seat.safe || w.riding >= 0 ? 'happy' : 'idle';
        ctx.drawAvatar(g, seat.player, px(f, w.x), py(f, w.y) - size * 0.1, size, { expression, rotation, flip: w.faceX < 0, shadow: t['world-shadow'] });
      }
      // Tags under the feet; one that would cover a tag already placed goes over the head instead (a crowd in the gate).
      const tag = clamp(f.tile / 84, TAG_MIN, TAG_MAX);
      const font = 28 * tag;
      g.save();
      g.font = `${t['weight-display']} ${font}px ${t['font-display']}`;
      const placed: Rect[] = [];
      const free = (r: Rect): boolean => placed.every((o) => r.x >= o.x + o.w - 4 || r.x + r.w <= o.x + 4 || r.y >= o.y + o.h - 4 || r.y + r.h <= o.y + 4);
      const tags = list.map((seat) => {
        const x = px(f, seat.walker!.x);
        const w = g.measureText(seat.player.name).width + font * 1.1;
        const h = font * 1.5;
        const below = py(f, seat.walker!.y) + size * 0.5;
        const above = py(f, seat.walker!.y) - size * 0.6 - h * 0.35;
        const at = (y: number): Rect => ({ x: x - w / 2, y: y - h / 2, w, h });
        const y = free(at(below)) || !free(at(above)) ? below : above;
        placed.push(at(y));
        return { seat, x, y };
      });
      g.restore();
      for (const { seat, x, y } of tags) ctx.hud.nameTag(g, seat.player, x, y, { scale: tag });

      // In a race, a row over the maze's top edge: who is on it at the left, votes to start over at the right.
      const pad = framePad(f.tile);
      const headY = f.oy - pad - HEAD / 2;
      if (race) {
        present(team).forEach((seat, i) => ctx.drawAvatar(g, seat.player, f.ox + 22 + i * 50, headY, 44, { expression: seat.player.connected ? 'idle' : 'asleep' }));
      }
      const { votes, need } = votesOf(team, now);
      if (votes > 0 && team.escapedAt === null) {
        if (race) {
          const chip = voteChipSize(VOTE_SIZE_RACE, need, false);
          drawVoteChip(g, t, f.ox + maze.cols * f.tile - chip.w, headY - chip.h / 2, VOTE_SIZE_RACE, votes, need, false);
        } else {
          // One team: standing up in the margin left of the maze, or over its corner if there is no margin.
          const chip = voteChipSize(VOTE_SIZE, need, true);
          const x = f.ox - pad - 20 - chip.w;
          drawVoteChip(g, t, x >= team.view.x ? x : f.ox + f.tile * 0.2, f.oy + f.tile * 0.2, VOTE_SIZE, votes, need, true);
        }
      }
      if (now - team.resetAt < 500) {
        g.fillStyle = t.warn;
        g.globalAlpha = 0.35 * (1 - (now - team.resetAt) / 500);
        g.fillRect(f.ox, f.oy, maze.cols * f.tile, maze.rows * f.tile);
        g.globalAlpha = 1;
      }
      if (race && team.escapedAt !== null) {
        drawStamp(g, t, f.ox + (maze.cols * f.tile) / 2, f.oy + (maze.rows * f.tile) / 2, Math.min(220, f.tile * 4), ORDINALS[team.place - 1] ?? `${team.place}th`, 'good');
      } else if (race && stage === 'break' && team.escapedAt === null && active(team)) {
        drawStamp(g, t, f.ox + (maze.cols * f.tile) / 2, f.oy + (maze.rows * f.tile) / 2, Math.min(220, f.tile * 4), 'Time', 'bad');
      }
    };

    return {
      start() {
        // Refreshed after the last level ended: straight to the results.
        if (levelIndex >= levelCount) finishGame();
        else beginLevel();
      },

      update(dt) {
        if (stage !== 'playing') return;
        const now = ctx.time.now();
        for (const team of teams) {
          if (team.escapedAt !== null) continue;
          team.maze.step(now);
          for (const seat of present(team)) {
            const w = seat.walker;
            if (!w) continue;
            w.away = !seat.player.connected;
            const stick = ctx.input.axis(seat.player, 'move');
            team.maze.move(w, stick.x, stick.y, dt);
          }
          for (const seat of present(team)) {
            const w = seat.walker;
            if (!w) continue;
            if (seat.pressUntil > 0) {
              if (now > seat.pressUntil) seat.pressUntil = 0;
              else turn(seat, team);
            }
            const can = team.maze.nearSwitch(w, (WALK * TURN_EARLY_MS) / 1000);
            if (can !== seat.canTurn) {
              seat.canTurn = can;
              ctx.controller.patch(seat.player, 'turn', { disabled: !can });
            }
            const safe = team.maze.inGate(w);
            if (safe !== seat.safe) {
              seat.safe = safe;
              seat.gateSince = safe ? now : -1;
              ctx.controller.patch(seat.player, 'state', safe ? { icon: 'check', title: 'Safe', tone: 'good' } : { icon: null, title: null, tone: null });
              if (safe) ctx.audio.sfx('pickup', note(seat));
            }
          }
          if (team.votes > 0) tallyVotes(team);
          checkEscape(team);
          if (stage !== 'playing') return;
        }
        if (!tense && levelEnd - now <= TENSE_MS) {
          tense = true;
          ctx.audio.music('tense');
        }
        if (now >= levelEnd) endLevel();
      },

      render(g) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        const now = ctx.time.now();
        for (const team of teams) drawTeam(g, team, now);
      },

      destroy() {
        dead = true;
        peek.current = null;
        teams = [];
        seats.clear();
      },
    };
  },
});


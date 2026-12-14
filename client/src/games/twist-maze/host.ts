// Twist Maze (DESIGN.md): a top-down maze with turning plates, each in one
// player's colour. Stand on one of your switches and press Turn, and your plate
// turns a quarter, carrying whoever stands on it. A team escapes when all its
// players stand in the gate together. 2–4 players are one team; bigger groups
// split into teams of 2–4, each on its own copy of the level, racing.
//
// The rules live in maze.ts and the levels in levels.ts; this file deals with
// the platform: teams, phones, the clock, votes to start over, checkpoints and
// drawing. Each level is a checkpoint, so a host refresh replays the level.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawFloor, drawGateDots, drawLink, drawPlate, drawStamp, drawSwitch, drawVotes, drawWalls, px, py } from './art.ts';
import type { Frame, OwnerColor } from './art.ts';
import { LEVELS } from './levels.ts';
import type { TeamSize } from './levels.ts';
import { Maze, TURN_MS, layoutFor } from './maze.ts';
import type { MazeEvents, Walker } from './maze.ts';
import { manifest } from './manifest.ts';

export interface Saved {
  /** The level to play, from 0. */
  level: number;
  /** More than one team: placed by levels escaped and time. One team shares first place. */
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
const BREAK_MS = 2600;
/** Largest tile on the TV, stage pixels. */
const MAX_TILE = 96;
/** Room above each copy in a race for its team's avatars. */
const HEAD = 62;
const GAP = 32;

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

/** What tests may read of a running game: its stage, level and each team's maze. */
export interface Peek {
  stage(): Stage;
  level(): number;
  teams(): { ids: PlayerId[]; maze: Maze; escapedAt: number | null; place: number }[];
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
    let levelIndex = Math.min(resume?.level ?? 0, LEVELS.length - 1);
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
      });
    }
    const bySeat = (a: Seat, b: Seat): number => a.player.index - b.player.index;
    const sorted = (): Seat[] => [...seats.values()].sort(bySeat);
    const shuffle = (items: readonly Seat[]): Seat[] => ctx.random.shuffle(items);

    /** The teams to play the next level with, by seat. */
    let groups: Seat[][] = resume
      ? resume.teams.map((ids) => ids.map((id) => seats.get(id)).filter((s): s is Seat => !!s).sort(bySeat)).filter((g) => g.length > 0)
      : dealTeams(sorted(), shuffle).map((g) => g.sort(bySeat));
    const race = resume?.race ?? groups.length > 1;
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

    const playScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [
        { type: 'button', id: 'turn', label: 'Turn', icon: 'rotate', disabled: true },
        { type: 'button', id: 'reset', label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS },
      ],
      status: { type: 'status', id: 'state', icon: 'star', score: seat.escaped },
    });
    const escapedScreen = (seat: Seat, place: number | null): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'star', title: 'Escaped', tone: 'good', score: seat.escaped, ...(place ? { place } : {}) },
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

    const arena = (): Rect => {
      const safe = ctx.stage.safe;
      const top = 150;
      return { x: safe.x, y: top, w: safe.w, h: safe.y + safe.h - top };
    };

    /** Places every copy: one fills the arena; more sit in columns, or a 2×2 grid when that gives bigger tiles. */
    const layout = (): void => {
      const area = arena();
      const n = teams.length;
      const head = race ? HEAD : 0;
      const options: Rect[][] = [];
      if (n <= 1) options.push([area]);
      else {
        const w = (area.w - GAP * (n - 1)) / n;
        options.push(Array.from({ length: n }, (_, i) => ({ x: area.x + i * (w + GAP), y: area.y, w, h: area.h })));
        if (n >= 3) {
          const cw = (area.w - GAP) / 2;
          const ch = (area.h - GAP) / 2;
          const cells = Array.from({ length: n }, (_, i) => {
            const row = Math.floor(i / 2);
            const lastAlone = n % 2 === 1 && i === n - 1;
            return { x: lastAlone ? area.x + (area.w - cw) / 2 : area.x + (i % 2) * (cw + GAP), y: area.y + row * (ch + GAP), w: cw, h: ch };
          });
          options.push(cells);
        }
      }
      const tileIn = (view: Rect, maze: Maze): number => Math.min(view.w / maze.cols, (view.h - head) / maze.rows, MAX_TILE);
      let best = options[0]!;
      let bestTile = -1;
      for (const views of options) {
        const tile = Math.min(...teams.map((team, i) => tileIn(views[i]!, team.maze)));
        if (tile > bestTile + 0.5) {
          best = views;
          bestTile = tile;
        }
      }
      teams.forEach((team, i) => {
        const view = best[i] ?? area;
        const tile = Math.floor(tileIn(view, team.maze));
        team.view = view;
        team.frame = {
          tile,
          ox: Math.round(view.x + (view.w - team.maze.cols * tile) / 2),
          oy: Math.round(view.y + head + (view.h - head - team.maze.rows * tile) / 2),
        };
      });
    };

    // --- Levels ---

    const save = (): void => {
      const all = sorted();
      const record = (key: 'escaped' | 'timeMs' | 'turns' | 'firsts' | 'rides'): Record<PlayerId, number> => Object.fromEntries(all.map((s) => [s.player.id, s[key]]));
      ctx.checkpoint({
        level: levelIndex,
        race,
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
      });
      return team;
    };

    const beginLevel = (): void => {
      groups = mendTeams();
      teams = groups.map(makeTeam);
      layout();
      const now = ctx.time.now();
      levelStart = now;
      levelEnd = now + level().seconds * 1000;
      tense = false;
      hurried = false;
      stage = 'playing';
      save();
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
      if (!race) placements.push(ranked.map((s) => s.player.id));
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

    ctx.input.on('turn', 'down', (player) => {
      const seat = seats.get(player.id);
      const team = seat?.team;
      if (!seat || !team || !seat.walker || stage !== 'playing' || team.escapedAt !== null) return;
      if (team.maze.press(seat.walker, ctx.time.now())) ctx.controller.buzz(player, 'tap');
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
      teams: () => teams.map((t) => ({ ids: t.members.map((s) => s.player.id), maze: t.maze, escapedAt: t.escapedAt, place: t.place })),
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

      // Players, back to front; name tags last.
      const size = f.tile * 0.82;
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
      const tag = clamp(f.tile / 84, 0.5, 0.85);
      for (const seat of list) ctx.hud.nameTag(g, seat.player, px(f, seat.walker!.x), py(f, seat.walker!.y) + size * 0.5, { scale: tag });

      // Above the copy in a race: who is on it, and any votes to start over.
      if (race) {
        const y = f.oy - HEAD / 2 - f.tile * 0.12;
        present(team).forEach((seat, i) => ctx.drawAvatar(g, seat.player, team.view.x + 30 + i * 50, y, 44, { expression: seat.player.connected ? 'idle' : 'asleep' }));
      }
      const { votes, need } = votesOf(team, now);
      if (votes > 0 && team.escapedAt === null) {
        const vy = race ? f.oy - HEAD / 2 - f.tile * 0.12 : f.oy + f.tile * 0.5;
        drawVotes(g, t, race ? team.view.x + team.view.w - 40 - need * 22 : f.ox + f.tile * 0.6, vy, 44, votes, need);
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
        beginLevel();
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
            const can = team.maze.usableSwitch(w) !== null;
            if (can !== seat.canTurn) {
              seat.canTurn = can;
              ctx.controller.patch(seat.player, 'turn', { disabled: !can });
            }
            const safe = team.maze.inGate(w);
            if (safe !== seat.safe) {
              seat.safe = safe;
              seat.gateSince = safe ? now : -1;
              ctx.controller.patch(seat.player, 'state', safe ? { icon: 'check', title: 'Safe', tone: 'good' } : { icon: 'star', title: null, tone: null });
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


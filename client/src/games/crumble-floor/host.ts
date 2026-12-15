// Crumble Floor: every tile drops a moment after whoever stood on it steps off.
// Standing still is safe; Shove flings rivals into the holes; the edge closes
// ring by ring until nothing is left. Points for every rival who falls before
// you and for every one you knock in. A few rounds, each on one of three floors.
//
// The rules live in world.ts and the boards in floors.ts; this file deals with
// the platform: phones, the score strip, rounds, checkpoints and drawing. A
// round's end saves the next one, so a host refresh during a round replays it
// on the same floor, and one in the break goes on to the next (or the results).
//
// Nothing the HUD lays over the stage covers the board: it sits under the
// score strip and the round clock, and the game's words (Closing in, who won)
// are drawn on the floor, under the players, instead of as banners.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, createRandom } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { boardView, drawOwnTile, drawPit, drawPointer, drawPuff, drawTail, drawTiles, drawWord, toStage, wordFill } from './art.ts';
import type { View } from './art.ts';
import { FLOOR_KINDS, boardSize, makeFloor, ringCount } from './floors.ts';
import type { FloorKind } from './floors.ts';
import { manifest } from './manifest.ts';
import { SHOVE_COOLDOWN_MS, World } from './world.ts';
import type { Fall, Runner, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1; past the last, the game is played and the results are next. */
  round: number;
  /** The floors, in the order they are played. */
  order: FloorKind[];
  /** The player count this round's board was sized for. */
  size: number;
  /** Who starts where this round. */
  seed: number;
  points: Record<PlayerId, number>;
  /** Rounds won outright: the tie-break. */
  wins: Record<PlayerId, number>;
  /** Rivals knocked in, by shove or trap. */
  kos: Record<PlayerId, number>;
  /** Tiles dropped behind them. */
  eaten: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

export const DEFAULT_ROUNDS = 3;
/** The edge's first ring falls this long into a round, then one every RING_EVERY_S. */
export const FIRST_RING_S = 41;
export const RING_EVERY_S = 6;
/** A ring blinks this long before it falls. */
export const WARN_S = 2;
const BREAK_MS = 2600;
/** How long a falling player takes to vanish. */
const FALL_MS = 700;
/** Avatars are drawn this wide, and this far up from where they stand, in tiles. */
export const AVATAR_TILES = 0.84;
export const LIFT = 0.08;
/** Name tags: full size on tiles this big (in pixels) or more, smaller with the tiles down to TAG_MIN. */
const TAG_FULL_PX = 90;
export const TAG_MIN = 0.72;
/** A comet tail: where a player was over this many steps (about a tile behind at a walk). */
const TAIL_STEPS = 18;
/** Closing in shows on the floor this long. */
const WORD_MS = 2600;

// ---------------------------------------------------------------------------
// Where the board goes: under the score strip and the round clock
// ---------------------------------------------------------------------------

/**
 * The score strip and the round clock as the host lays them out (runner.css),
 * measured on the TV under every theme (the platform kit's playArea uses the
 * same numbers): the strip 54 down, 1534 wide, cells wrapping into rows 12
 * apart; cells 80 tall, or 68 with more than 8 players, widening with each
 * digit of the score (the widest theme's widths, so a row here never holds
 * more than on the TV). `clear` is the cells' drop shadow and a little air.
 * The clock sits in the top-right corner; its bottom, shadow and all, is at
 * `CLOCK.bottom`. Below the strip's first row nothing goes above PLAY_TOP.
 */
const STRIP = { top: 54, width: 1534, gap: 12, tall: 80, short: 68, many: 8, cell: 118, digit: 27, cellSmall: 98, digitSmall: 22, clear: 16 } as const;
const CLOCK = { bottom: 198, clear: 12 } as const;
const PLAY_TOP = 150;

/** Where the score strip ends, with air under it, for this many cells with scores of this many digits. */
export function stripBottom(players: number, digits: number): number {
  const small = players > STRIP.many;
  const cell = small ? STRIP.cellSmall + STRIP.digitSmall * digits : STRIP.cell + STRIP.digit * digits;
  const perRow = Math.max(1, Math.floor((STRIP.width + STRIP.gap) / (cell + STRIP.gap)));
  const rows = Math.ceil(players / perRow);
  return STRIP.top + rows * (small ? STRIP.short : STRIP.tall) + (rows - 1) * STRIP.gap + STRIP.clear;
}

/** The most points anyone can end with: every rival outlasted and knocked in, every round. */
export const maxPoints = (players: number, rounds: number): number => rounds * 2 * (players - 1);

/**
 * The board's room on the stage for a whole game, from the players at the
 * start: the count only falls, so the strip never grows and nothing moves.
 * Under the strip however it wraps and under the clock, across the safe area.
 */
export function boardArea(players: number, rounds: number, safe: Rect): Rect {
  const top = Math.max(PLAY_TOP, stripBottom(players, String(maxPoints(players, rounds)).length), CLOCK.bottom + CLOCK.clear);
  return { x: safe.x, y: top, w: safe.w, h: safe.y + safe.h - top };
}

/** The board for a round sized for this many players, in the game's room. */
export function viewFor(area: Rect, size: number): View {
  const { cols, rows } = boardSize(size);
  return boardView(cols, rows, area);
}

/** Name tags as big as the tiles leave room for. */
export const tagScale = (px: number): number => clamp(px / TAG_FULL_PX, TAG_MIN, 1);

/** A word on the floor: Closing in along the edge, or the round's result in the middle. */
interface FloorWord {
  text: string;
  /** A player's colour, or `plain` (the theme's pale word colour). */
  fill: string;
  at: number;
  until: number;
  place: 'edge' | 'middle';
}

interface Seat {
  player: Player;
  points: number;
  wins: number;
  kos: number;
  /** Tiles eaten in rounds before this one. */
  eaten: number;
  /** Place in this round, given at the fall (1 for the winner). */
  place: number;
  runner: Runner | null;
  /** Where they have just been, oldest first: the comet tail. */
  tail: { x: number; y: number }[];
}

type Stage = 'ready' | 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const rounds = Math.min(5, Math.max(1, Math.round(Number(ctx.options.rounds ?? DEFAULT_ROUNDS)) || DEFAULT_ROUNDS));
    let round = resume?.round ?? 1;
    const order: FloorKind[] = resume?.order ?? ctx.random.shuffle(FLOOR_KINDS);
    let size = resume?.size ?? ctx.players.length;
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        wins: resume?.wins[player.id] ?? 0,
        kos: resume?.kos[player.id] ?? 0,
        eaten: resume?.eaten[player.id] ?? 0,
        place: 0,
        runner: null,
        tail: [],
      });
    }
    /** The board's room, fixed for the whole game. */
    const area = boardArea(ctx.players.length, rounds, ctx.stage.safe);
    let world: World | null = null;
    let view: View | null = null;
    let stage: Stage = 'ready';
    let roundStart = 0;
    let roundSize = 0;
    let rings = 0;
    let winner: Seat | null = null;
    let word: FloorWord | null = null;
    const pending: Fall[] = [];
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const standing = (): Seat[] => [...seats.values()].filter((s) => s.runner && !s.runner.out);
    const seatOf = (id: string | null): Seat | undefined => (id ? seats.get(id) : undefined);
    /** Tiles eaten so far, counting their tiles still crumbling (between rounds one under someone never drops). */
    const eatenOf = (s: Seat): number => s.eaten + (s.runner?.eaten ?? 0) + (world?.crumblingBy(s.player.id) ?? 0);
    const lastRingMs = (): number => (FIRST_RING_S + (rings - 1) * RING_EVERY_S) * 1000;

    // --- Phones ---

    const playScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'shove', label: 'Shove', icon: 'push', cooldownMs: SHOVE_COOLDOWN_MS }],
      status: { type: 'status', id: 'state', score: seat.points },
    });
    const outScreen = (seat: Seat, text: string): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', place: seat.place, text, tone: 'bad', score: seat.points },
    });
    const winScreen = (seat: Seat): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', tone: 'good', score: seat.points },
    });
    const drawScreen = (seat: Seat): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Draw', place: 1, score: seat.points },
    });
    /** The game is played: their place on points, until the results. */
    const doneScreen = (seat: Seat, place: number): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', place, score: seat.points },
    });

    const showScores = (): void => {
      const live = stage === 'playing' || stage === 'break';
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.points, out: live && !!s.runner?.out })));
    };
    const addPoints = (seat: Seat, n: number): void => {
      if (n <= 0) return;
      seat.points += n;
      ctx.controller.patch(seat.player, 'state', { score: seat.points });
    };

    // --- What the world reports ---

    const events: WorldEvents = {
      fall(fall) {
        pending.push(fall);
      },
      shoved(victim) {
        const seat = seats.get(victim.id);
        if (seat) ctx.controller.buzz(seat.player, 'hit');
      },
      sound(name, runner, gain) {
        const seat = runner ? seats.get(runner.id) : undefined;
        ctx.audio.sfx(name, { ...(seat ? { color: colorIndex(seat.player.color.id) } : {}), ...(gain !== undefined ? { gain } : {}) });
      },
    };

    /** Everyone who fell in one step shares a place; everyone still up scores one for each. */
    const settleFalls = (): void => {
      if (pending.length === 0 || stage !== 'playing') return;
      const falls = pending.splice(0);
      const up = standing();
      const place = up.length + 1;
      for (const f of falls) {
        const seat = seats.get(f.runner.id);
        if (seat) seat.place = place;
      }
      for (const s of up) addPoints(s, falls.length);
      for (const f of falls) {
        const seat = seats.get(f.runner.id);
        if (!seat) continue;
        const by = seatOf(f.by);
        if (by && by !== seat) {
          by.kos += 1;
          addPoints(by, 1);
          ctx.controller.buzz(by.player, 'tap');
        }
        const text = by && by !== seat ? `by ${by.player.name}` : f.cause === 'edge' ? 'Edge' : 'Fell';
        ctx.controller.set(seat.player, outScreen(seat, text));
        ctx.controller.buzz(seat.player, 'lose');
      }
      ctx.audio.sfx('eliminated', { gain: 0.7 });
      showScores();
    };

    // --- Rounds ---

    /** Builds the round's floor and puts everyone on it; the clock starts at `go`. */
    const prepare = (scores = true): void => {
      for (const s of seats.values()) {
        s.eaten = eatenOf(s);
        s.runner = null;
        s.place = 0;
        s.tail = [];
      }
      const floor = makeFloor(order[(round - 1) % order.length]!, size);
      world = new World(floor, events);
      rings = ringCount(floor.cols, floor.rows);
      view = viewFor(area, size);
      const mid = { x: floor.cols / 2, y: floor.rows / 2 };
      createRandom(seed)
        .shuffle(sorted())
        .forEach((seat, i) => {
          const spot = floor.spawns[i]!;
          seat.runner = world!.addRunner(seat.player.id, spot.x, spot.y, Math.atan2(mid.y - spot.y, mid.x - spot.x));
        });
      winner = null;
      word = null;
      pending.length = 0;
      stage = 'ready';
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
      if (scores) showScores();
    };

    /** The checkpoint: the round to play next, its board size and starts, and everyone's tallies so far. */
    const save = (at: number, atSize: number, atSeed: number): void => {
      const record = (pick: (s: Seat) => number): Record<PlayerId, number> => Object.fromEntries(sorted().map((s) => [s.player.id, pick(s)]));
      ctx.checkpoint({
        round: at,
        order,
        size: atSize,
        seed: atSeed,
        points: record((s) => s.points),
        wins: record((s) => s.wins),
        kos: record((s) => s.kos),
        eaten: record(eatenOf),
      });
    };

    const go = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      stage = 'playing';
      roundStart = ctx.time.now();
      roundSize = seats.size;
      save(round, size, seed);
      ctx.hud.timer({ endsAt: roundStart + lastRingMs(), totalMs: lastRingMs() });
      showScores();
    };

    /** Ends the round: `top` is the last one standing, or null when the last fell together. */
    const finishRound = (top: Seat | null): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      if (world) world.warning = -1;
      ctx.hud.timer(null);
      winner = top;
      const now = ctx.time.now();
      if (top) {
        top.wins += 1;
        top.place = 1;
        ctx.controller.set(top.player, winScreen(top));
        ctx.controller.buzz(top.player, 'win');
        word = { text: `${top.player.name} wins`, fill: top.player.color.base, at: now, until: Infinity, place: 'middle' };
      } else {
        for (const s of seats.values()) if (s.place === 1) ctx.controller.set(s.player, drawScreen(s));
        word = { text: 'Draw', fill: 'plain', at: now, until: Infinity, place: 'middle' };
      }
      ctx.audio.sfx('round-end');
      showScores();
      // The round is banked: a refresh from here goes on to the next one (or the results).
      const nextSeed = ctx.random.int(1, 2 ** 31 - 1);
      const nextSize = seats.size;
      save(round + 1, nextSize, nextSeed);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || round >= rounds) {
          finishGame();
          return;
        }
        round += 1;
        seed = nextSeed;
        size = nextSize;
        prepare();
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'ready') go();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'playing') return;
      const up = standing();
      if (up.length <= 1 && (roundSize >= 2 || up.length === 0)) finishRound(up[0] ?? null);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.hud.timer(null);
      const ranked = sorted().sort((a, b) => b.points - a.points || b.wins - a.wins);
      const placements: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.points === s.points && last.wins === s.wins) placements[placements.length - 1]!.push(s.player.id);
        else placements.push([s.player.id]);
        last = s;
      }
      const awards = [];
      const kos = ranked.slice().sort((a, b) => b.kos - a.kos)[0];
      if (kos && kos.kos > 0) awards.push({ playerId: kos.player.id, title: 'Most knock-outs', value: String(kos.kos) });
      const eater = ranked.slice().sort((a, b) => eatenOf(b) - eatenOf(a))[0];
      if (eater && eatenOf(eater) > 0) awards.push({ playerId: eater.player.id, title: 'Floor eater', value: String(eatenOf(eater)) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('shove', 'down', (player) => {
      const runner = seats.get(player.id)?.runner;
      if (!runner || !world || stage !== 'playing') return;
      const stick = ctx.input.axis(player, 'move');
      if (world.shove(runner, stick.x, stick.y, ctx.time.now())) ctx.controller.buzz(player, 'tap');
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.removeRunner(player.id);
      showScores();
      checkRoundEnd();
    });

    /** Back from a refresh in the last break: the game is played, and the results come at GO. */
    const played = round > rounds;
    if (played) {
      // The last round's floor, empty, under the countdown; the phones show where everyone stands.
      world = new World(makeFloor(order[(rounds - 1) % order.length]!, size), events);
      view = viewFor(area, size);
      const ranked = sorted().sort((a, b) => b.points - a.points || b.wins - a.wins);
      let place = 1;
      for (let i = 0; i < ranked.length; i++) {
        const s = ranked[i]!;
        const ahead = ranked[i - 1];
        if (ahead && (ahead.points !== s.points || ahead.wins !== s.wins)) place = i + 1;
        ctx.controller.set(s.player, doneScreen(s, place));
      }
    } else {
      // The first floor is ready under the how-to card; the score strip waits for GO.
      prepare(false);
    }

    // --- The frame ---

    return {
      start() {
        if (played) finishGame();
        else go();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        const live = stage === 'playing';
        if (live) {
          for (const seat of seats.values()) {
            if (!seat.runner || seat.runner.out) continue;
            const stick = ctx.input.axis(seat.player, 'move');
            world.walk(seat.runner, stick.x, stick.y, dt, now);
          }
        }
        world.step(dt, now, live);
        world.tidy(now);
        for (const seat of seats.values()) {
          const r = seat.runner;
          if (!r || r.out || !live) {
            seat.tail.length = 0;
            continue;
          }
          seat.tail.push({ x: r.x, y: r.y });
          if (seat.tail.length > TAIL_STEPS) seat.tail.shift();
        }
        if (!live) return;

        // The edge: each ring blinks, then falls.
        const t = now - roundStart;
        if (world.closed < rings) {
          const at = (FIRST_RING_S + world.closed * RING_EVERY_S) * 1000;
          if (t >= at - WARN_S * 1000 && world.warning !== world.closed) {
            world.warning = world.closed;
            ctx.audio.sfx('tick');
            if (world.closed === 0) word = { text: 'Closing in', fill: 'plain', at: now, until: now + WORD_MS, place: 'edge' };
          }
          if (t >= at) world.closeRing(now);
        }

        settleFalls();
        checkRoundEnd();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!world || !view) return;
        const v = view;
        const colorOf = (id: string) => seats.get(id)?.player.color ?? null;
        const size = v.px * AVATAR_TILES;

        drawPit(g, t, world, v, now, colorOf);

        // The fallen tumble down into the dark, under the tiles round the hole.
        const list = sorted().filter((s) => s.runner);
        for (const s of list) {
          const r = s.runner!;
          if (!r.out) continue;
          const k = (now - r.outAt) / FALL_MS;
          if (k < 0 || k >= 1) continue;
          const at = toStage(v, r.x, r.y);
          ctx.drawAvatar(g, s.player, at.x, at.y + k * v.px * 0.3, size * (1 - 0.75 * k), { expression: 'hit', rotation: k * 5, alpha: 1 - k * k });
        }

        drawTiles(g, t, world, v, now, colorOf);

        const up = list.filter((s) => !s.runner!.out).sort((a, b) => a.runner!.y - b.runner!.y);
        // The ring shows what goes when they move: only on a tile that is theirs.
        for (const s of up) if (world.owns(s.runner!)) drawOwnTile(g, t, v, s.runner!.tile, s.player.color);

        // A word on the floor, under the players, so it never hides one.
        if (word && now < word.until) {
          const fade = Math.min((now - word.at) / 180, (word.until - now) / 400, 1);
          const fill = word.fill === 'plain' ? wordFill(t) : word.fill;
          const mid = v.x + (v.cols * v.px) / 2;
          if (word.place === 'edge') {
            // Along the top edge: the ring about to fall.
            drawWord(g, t, word.text, mid, v.y + v.px * 0.45, Math.max(40, v.px * 0.8), fill, { alpha: fade, maxWidth: v.cols * v.px * 0.6 });
          } else {
            const pop = 0.85 + 0.15 * Math.min(1, (now - word.at) / 260);
            drawWord(g, t, word.text, mid, v.y + (v.rows * v.px) / 2, clamp(v.px * 1.2, 72, 120), fill, { alpha: fade, scale: pop, maxWidth: v.cols * v.px * 0.8 });
          }
        }

        for (const s of up) drawTail(g, v, s.tail, s.player.color);
        for (const s of up) {
          const r = s.runner!;
          const at = toStage(v, r.x, r.y);
          g.beginPath();
          g.ellipse(at.x, at.y + size * 0.36, size * 0.38, size * 0.15, 0, 0, Math.PI * 2);
          g.fillStyle = t['world-shadow'];
          g.fill();
          if (stage === 'playing') drawPointer(g, t, at.x, at.y + size * 0.1, r.facing, v.px, s.player.color);
        }
        for (const s of up) {
          const r = s.runner!;
          const at = toStage(v, r.x, r.y);
          const lunge = world.lunging(r, now);
          const stunned = now < r.stunUntil;
          const expression = !s.player.connected
            ? 'asleep'
            : stage === 'break' && s === winner
              ? 'cheer'
              : stunned
                ? 'hit'
                : now - r.lungedAt < 300
                  ? 'happy'
                  : 'idle';
          ctx.drawAvatar(g, s.player, at.x, at.y - LIFT * v.px, size, {
            expression,
            flip: Math.cos(r.facing) < -0.1,
            ...(lunge ? { scaleX: 1.18, scaleY: 0.86 } : stunned ? { scaleX: 0.88, scaleY: 1.1 } : {}),
          });
        }
        for (const p of world.puffs) drawPuff(g, t, p, v, now);
        const tag = tagScale(v.px);
        for (const s of up) {
          const at = toStage(v, s.runner!.x, s.runner!.y);
          ctx.hud.nameTag(g, s.player, at.x, at.y + size * 0.55, { scale: tag });
        }
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

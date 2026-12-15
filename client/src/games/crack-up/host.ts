// Crack Up: a floor of slabs over a drop. A tile cracks the moment anyone
// steps on it; step on a crack and it gives way a beat later under whoever is
// still on it, so a crack can be dashed across but not stood on. Shove (or
// bump) rivals onto the cracks. From 40 s, quakes: the floor
// shudders, then the cracked tiles break and more of the floor cracks, until
// nothing is left. Last one standing wins the round; points over the rounds.
//
// The rules live in world.ts and the floor in floor.ts; this file deals with
// the platform: phones, the score strip, rounds, checkpoints and drawing. Each
// round is a checkpoint with the floor's seed, so a host refresh replays the
// round on the same floor; a refresh in the break goes on to the next round,
// or to the results.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { createRandom } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawBreaking, drawFeet, drawFloor, drawShovePuff } from './art.ts';
import { geometry, makeFloor, sizeFor } from './floor.ts';
import { manifest } from './manifest.ts';
import { QUAKE_FIRST_MS, QUAKE_EVERY_MS, QUAKE_UNDER_FROM, SHOVE_COOLDOWN_MS, SHUDDER_MS, World } from './world.ts';
import type { FallCause, Walker, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** The round's floor: the same seed gives the same floor and quakes. */
  seed: number;
  points: Record<PlayerId, number>;
  /** Rivals knocked in, for the tie-break and an award. */
  knocks: Record<PlayerId, number>;
  /** Tiles cracked underfoot, for an award. */
  cracks: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

export const DEFAULT_ROUNDS = 3;
/** Points for the last one standing, on top of one for every rival who fell first. */
export const WIN_POINTS = 2;
/** A backstop only: the seventh quake leaves no floor at 82 s. */
export const ROUND_LIMIT_MS = 100_000;
/** How long a fall takes to draw. */
export const FALL_MS = 700;
const BREAK_MS = 2600;
/** Avatars, as a share of a tile. */
const AVATAR = 0.74;

interface Seat {
  player: Player;
  points: number;
  knocks: number;
  cracks: number;
  /** Place in this round, given on falling (1 for the winner). */
  place: number;
  walker: Walker | null;
}

type Stage = 'playing' | 'break' | 'over';

interface Fall {
  seat: Seat;
  by: Seat | undefined;
  cause: FallCause;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const rounds = Math.max(1, Math.min(5, Math.round(Number(ctx.options.rounds ?? DEFAULT_ROUNDS)) || DEFAULT_ROUNDS));
    const size = sizeFor(ctx.players.length);
    const geo = geometry(size);
    const s = geo.tile;
    /** Name tags: never under 20 px, bigger with the tiles. */
    const TAG_SCALE = Math.min(1, Math.max(0.72, s / 100));
    let round = resume?.round ?? 1;
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        knocks: resume?.knocks[player.id] ?? 0,
        cracks: resume?.cracks[player.id] ?? 0,
        place: 0,
        walker: null,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'playing';
    let roundStart = 0;
    let roundSize = 0;
    let falls: Fall[] = [];
    let dead = false;
    /** Whether the Quake banner has been shown this game. */
    let quakeNamed = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const standing = (): Seat[] => [...seats.values()].filter((s) => s.walker && !s.walker.out);
    const note = (seat: Seat): { color: number } => ({ color: colorIndex(seat.player.color.id) });
    const seatOf = (w: Walker | null): Seat | undefined => (w ? seats.get(w.id) : undefined);

    // --- Phones ---

    const playScreen = (seat: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'shove', label: 'Shove', icon: 'push', cooldownMs: SHOVE_COOLDOWN_MS }],
      status: { type: 'status', id: 'state', score: seat.points },
    });
    const outScreen = (seat: Seat, text: string): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', place: seat.place, score: seat.points, tone: 'bad', text },
    });
    const endScreen = (seat: Seat, won: boolean): MessageScreen => ({
      template: 'message',
      status: won
        ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', score: seat.points, tone: 'good' }
        : { type: 'status', id: 'state', title: 'Draw', place: 1, score: seat.points },
    });

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.points, out: stage === 'playing' && !!s.walker?.out })));
    };
    const showPoints = (seat: Seat): void => ctx.controller.patch(seat.player, 'state', { score: seat.points });

    // --- What the world reports ---

    const events: WorldEvents = {
      crack(w) {
        const seat = seats.get(w.id);
        if (seat) ctx.audio.sfx('tap', { ...note(seat), gain: 0.3 });
      },
      give(tile) {
        ctx.audio.sfx('crumble', { gain: 0.35 });
        // A light buzz for everyone on it: keep moving.
        for (const seat of standing()) if (seat.walker!.on === tile) ctx.controller.buzz(seat.player, 'tap');
      },
      broke() {},
      fall(w, by, cause) {
        const seat = seats.get(w.id);
        if (seat) falls.push({ seat, by: seatOf(by), cause });
      },
      shove(w, hit) {
        const seat = seats.get(w.id);
        if (!seat) return;
        ctx.audio.sfx('push', note(seat));
        if (hit.length > 0) ctx.audio.sfx('hit', note(seat));
        for (const v of hit) {
          const other = seats.get(v.id);
          if (other) ctx.controller.buzz(other.player, 'hit');
        }
      },
      shudder(n) {
        // No banner here: it would hide the top rows just while players read which tiles will go.
        const tick = (): void => {
          if (!dead && stage === 'playing' && world?.shuddering === n) ctx.audio.sfx('tick');
        };
        tick();
        ctx.time.after(500, tick);
        ctx.time.after(1000, tick);
        // From the third quake, standing still is not safe: every phone is told.
        if (n >= QUAKE_UNDER_FROM) for (const seat of standing()) ctx.controller.buzz(seat.player, 'turn');
      },
      quake(n) {
        // The word, once a game, as the first quake strikes; after that the shudder says it.
        if (!quakeNamed) {
          quakeNamed = true;
          ctx.hud.banner('Quake', { tone: 'warn', ms: 1300 });
        }
        ctx.audio.sfx('explode', { gain: 0.7 });
        ctx.audio.sfx('crumble');
        if (world && stage === 'playing') ctx.hud.timer({ endsAt: world.quakeTime(n + 1), totalMs: QUAKE_EVERY_MS });
      },
    };

    /** Everyone who fell in this step, together: they share a place, and the rest score for each. */
    const settleFalls = (): void => {
      if (falls.length === 0) return;
      const batch = falls;
      falls = [];
      const left = standing();
      const place = left.length + 1;
      for (const s of left) {
        s.points += batch.length;
        showPoints(s);
      }
      if (batch.some((f) => f.cause !== 'quake')) ctx.audio.sfx('crumble');
      ctx.audio.sfx('fall');
      for (const f of batch) {
        f.seat.place = place;
        if (f.by && f.by !== f.seat) {
          f.by.points += 1;
          f.by.knocks += 1;
          showPoints(f.by);
          ctx.controller.buzz(f.by.player, 'hit');
        }
      }
      for (const f of batch) {
        const text = f.by ? `by ${f.by.player.name}` : f.cause === 'crack' ? 'Crack' : f.cause === 'hole' ? 'Hole' : 'Quake';
        ctx.controller.set(f.seat.player, outScreen(f.seat, text));
        ctx.controller.buzz(f.seat.player, 'lose');
      }
      showScores();
    };

    // --- Rounds ---

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      const now = ctx.time.now();
      const order = ctx.random.shuffle(sorted());
      const floor = makeFloor(size, order.length, round, createRandom(seed));
      world = new World(floor, events, now);
      order.forEach((seat, i) => {
        const spot = floor.spawns[i]!;
        seat.walker = world!.addWalker(seat.player.id, spot.c, spot.r, now);
        seat.place = 0;
      });
      falls = [];
      stage = 'playing';
      roundStart = now;
      roundSize = seats.size;
      save(round, seed);
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
      ctx.hud.timer({ endsAt: now + QUAKE_FIRST_MS, totalMs: QUAKE_FIRST_MS });
      showScores();
    };

    /** Saves the scores so far, to resume at the start of `at` on `floorSeed`. */
    const save = (at: number, floorSeed: number): void => {
      const all = sorted();
      ctx.checkpoint({
        round: at,
        seed: floorSeed,
        points: Object.fromEntries(all.map((s) => [s.player.id, s.points])),
        knocks: Object.fromEntries(all.map((s) => [s.player.id, s.knocks])),
        cracks: Object.fromEntries(all.map((s) => [s.player.id, s.cracks])),
      });
    };

    /** Ends the round: `winner` is null for a draw. */
    const finishRound = (winner: Seat | null): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      ctx.hud.timer(null);
      for (const seat of seats.values()) seat.cracks += seat.walker?.cracks ?? 0;
      if (winner) {
        winner.points += WIN_POINTS;
        winner.place = 1;
        ctx.controller.set(winner.player, endScreen(winner, true));
        ctx.controller.buzz(winner.player, 'win');
        ctx.hud.banner(`${winner.player.name} wins`, { player: winner.player, tone: 'good' });
      } else {
        for (const seat of seats.values()) if (seat.place === 1) ctx.controller.set(seat.player, endScreen(seat, false));
        ctx.hud.banner('Draw');
      }
      ctx.audio.sfx('round-end');
      showScores();
      // A refresh in the break goes on to the next round, or to the results.
      const nextSeed = ctx.random.int(1, 2 ** 31 - 1);
      save(round + 1, nextSeed);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || round >= rounds) {
          finishGame();
          return;
        }
        round += 1;
        seed = nextSeed;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'playing') return;
      const left = standing();
      if (left.length <= 1 && (roundSize >= 2 || left.length === 0)) {
        finishRound(left[0] ?? null);
      } else if (ctx.time.now() - roundStart >= ROUND_LIMIT_MS) {
        for (const seat of left) seat.place = 1;
        finishRound(null);
      }
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ranked = sorted().sort((a, b) => b.points - a.points || b.knocks - a.knocks);
      const placements: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.points === s.points && last.knocks === s.knocks) placements[placements.length - 1]!.push(s.player.id);
        else placements.push([s.player.id]);
        last = s;
      }
      const best = (key: 'knocks' | 'cracks'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const knocks = best('knocks');
      const cracks = best('cracks');
      const awards = [];
      if (knocks && knocks.knocks > 0) awards.push({ playerId: knocks.player.id, title: 'Most shoves', value: String(knocks.knocks) });
      if (cracks && cracks.cracks > 0) awards.push({ playerId: cracks.player.id, title: 'Heavy feet', value: String(cracks.cracks) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('shove', 'down', (player) => {
      const w = seats.get(player.id)?.walker;
      if (!w || !world || stage !== 'playing') return;
      world.shove(w, ctx.time.now());
    });

    ctx.on('playerLeft', (player) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      seats.delete(player.id);
      world?.removeWalker(player.id);
      falls = falls.filter((f) => f.seat !== seat);
      showScores();
      checkRoundEnd();
    });

    // Refreshed after the last round: nothing is left to play, so the game ends
    // here, in create, and the results follow with no countdown.
    if (round > rounds) finishGame();

    // --- The frame ---

    const px = (x: number): number => geo.x + x * s;
    const py = (y: number): number => geo.y + y * s;

    return {
      start() {
        beginRound();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        if (stage !== 'playing') return;
        for (const seat of seats.values()) {
          const w = seat.walker;
          if (!w || w.out) continue;
          const stick = ctx.input.axis(seat.player, 'move');
          w.sx = stick.x;
          w.sy = stick.y;
        }
        world.step(dt, now);
        settleFalls();
        checkRoundEnd();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!world) return;
        const w0 = world;
        const shudder = w0.shuddering > 0 ? Math.min(1, Math.max(0, (now - w0.shudderAt) / SHUDDER_MS)) : 0;
        // The quake's jolt: the whole floor shakes and settles.
        const jolt = Math.max(0, 1 - (now - w0.quakeAt) / 350);
        g.save();
        if (jolt > 0) g.translate(Math.sin(now / 18) * 10 * jolt, Math.cos(now / 23) * 7 * jolt);
        const view = {
          geo,
          cells: w0.cells,
          crackedAt: w0.crackedAt,
          brokeAt: w0.brokeAt,
          giveAt: w0.giveAt,
          shudder: stage === 'playing' ? shudder : 0,
          doomed: (i: number) => stage === 'playing' && w0.willBreak(i),
          planned: w0.planned,
          now,
        };
        drawFloor(g, t, view);

        const list = sorted().filter((seat) => seat.walker);
        // Falling: shrinking and spinning into the dark, under the falling pieces.
        for (const seat of list) {
          const w = seat.walker!;
          if (!w.out) continue;
          const p = (now - w.outAt) / FALL_MS;
          if (p < 0 || p >= 1) continue;
          ctx.drawAvatar(g, seat.player, px(w.x), py(w.y) + p * s * 0.2, s * AVATAR * (1 - 0.8 * p), {
            expression: 'hit',
            rotation: p * 5,
            alpha: 1 - 0.6 * p,
          });
        }
        drawBreaking(g, t, view);

        const alive = list.filter((seat) => !seat.walker!.out).sort((a, b) => a.walker!.y - b.walker!.y);
        for (const seat of alive) {
          const w = seat.walker!;
          const ready = Math.min(1, (now - w.shoveAt) / SHOVE_COOLDOWN_MS);
          drawFeet(g, t, px(w.x), py(w.y), s, w.face, ready, seat.player.color);
        }
        for (const seat of alive) {
          const w = seat.walker!;
          const x = px(w.x);
          const y = py(w.y);
          const shoved = now < w.stunUntil || w.held === w.on;
          const winner = stage === 'break' && seat.place === 1;
          ctx.drawAvatar(g, seat.player, x, y - s * 0.28, s * AVATAR, {
            expression: !seat.player.connected ? 'asleep' : winner ? 'cheer' : shoved ? 'hit' : 'idle',
            ...(shoved ? { scaleX: 1.14, scaleY: 0.88 } : {}),
            flip: Math.cos(w.face) < -0.2,
          });
          const p = (now - w.shoveAt) / 260;
          if (p >= 0 && p < 1) drawShovePuff(g, x, y - s * 0.1, s, w.face, p, seat.player.color);
        }
        g.restore();
        for (const seat of alive) ctx.hud.nameTag(g, seat.player, px(seat.walker!.x), py(seat.walker!.y) - s * 0.86, { scale: TAG_SCALE });
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

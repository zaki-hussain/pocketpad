// Bounce Ball (client/src/games/bounce-ball/DESIGN.md): everyone is a bouncy
// ball on one course that slides right. Hold to squash, let go to leap; every
// slab landed on shakes and drops. A fall costs a heart; the last ball
// bouncing takes the round. Three rounds; each new slab is a point and a round
// win three more.
//
// The rules are in round.ts, on the platform kit; this file is the platform
// side: rounds, phones, the score strip, sounds and the picture. Each round
// starts from a checkpoint (its course seed and the points so far), so a host
// refresh replays the round with earlier rounds kept; a round just finished is
// saved at once with the next one's seed, so a refresh in the break goes on to
// the next round (or the results) rather than replaying it.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { clamp, createRandom, lerp, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import type { TileType } from '../_platform-kit/index.ts';
import { TAG_MIN_SCALE, TILE, drawBackdrop, drawTiles, tileAt, viewOf } from '../_platform-kit/index.ts';
import type { Crumb, SlabLook } from './art.ts';
import { ballCentre, ballPose, drawChargeDots, drawCrumbs, drawEdgeShadow, drawMist, drawMover, drawPad, drawPop, drawSlab, drawSleepBubble } from './art.ts';
import { manifest } from './manifest.ts';
import type { Ball, RoundEvent } from './round.ts';
import { BounceRound, courseArea } from './round.ts';
import type { Tally } from './scoring.ts';
import { STATE_ID, awardsOf, doneScreen, outScreen, placementsOf, playScreen, winScreen } from './scoring.ts';
import { AVATAR_SIZE, BREAK_MS, CRUMBLE_MS, HEARTS, REGROW_MS, ROUNDS, ROUND_CAP_MS, ROUND_POINTS_MOST, TIMER_SHOW_MS, WIN_BONUS } from './tuning.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** That round's course seed, so a refresh replays the same course. */
  seed: number;
  /** Points from the rounds already played, by player id. */
  points: Record<PlayerId, number>;
  /** For the awards. */
  hops: Record<PlayerId, number>;
  longest: Record<PlayerId, number>;
  boings: Record<PlayerId, number>;
}

interface Seat {
  player: Player;
  /** From finished rounds. */
  points: number;
  hops: number;
  longest: number;
  boings: number;
}

type Phase = 'playing' | 'break' | 'over';

/** Where sleep bubbles float along the top of the view, world y of their centre, and how big (world units). */
const SLEEP_Y = 72;
const SLEEP_RADIUS = 58;
/** Where the mist starts, world y: under the main path, over the drop. */
const MIST_Y = 14.6 * TILE;
const CRUMB_GRAVITY = 2200;
/** A pop (a kicked ball, a sleep bubble bursting): how long, ms. */
const POP_MS = 420;

/** A pop being drawn: world position, size, when (session ms), and its colour. */
interface Pop {
  x: number;
  y: number;
  radius: number;
  at: number;
  color: string;
}

const newSeed = (next: () => number): number => 1 + Math.floor(next() * 2_000_000_000);

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    let seed = resume?.seed ?? newSeed(() => ctx.random.next());
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        hops: resume?.hops[player.id] ?? 0,
        longest: resume?.longest[player.id] ?? 0,
        boings: resume?.boings[player.id] ?? 0,
      });
    }
    // Crumbs are only for show: their own generator, so they never change a course.
    const fx = createRandom(seed ^ 0x5bd1e995);
    let crumbs: Crumb[] = [];
    let pops: Pop[] = [];
    let phase: Phase = 'playing';
    let started = false;
    let roundStart = 0;
    let roundSize = 0;
    let timerShown = false;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    /** The course clear of the strip: as many rows as it wraps to, and room for three digits once points could reach 100 this round. */
    const area = (): Rect => {
      const most = Math.max(0, ...[...seats.values()].map((s) => s.points));
      return courseArea(seats.size, most + ROUND_POINTS_MOST >= 100 ? 3 : 2);
    };
    const newRound = (): BounceRound =>
      new BounceRound({ seed, players: sorted().map((s) => s.player.id), shift: round - 1, viewport: area() });
    let game = newRound();
    const ballOf = (s: Seat): Ball | undefined => game.balls.get(s.player.id);
    const total = (s: Seat): number => s.points + (ballOf(s)?.points ?? 0);
    const note = (player: Player): number => colorIndex(player.color.id);

    // --- The score strip and phones ---

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((s) => {
          const ball = ballOf(s);
          return { playerId: s.player.id, value: total(s), hearts: { filled: ball?.hearts ?? 0, total: HEARTS }, out: ball?.out ?? true };
        }),
      );
    };

    /** Everyone asleep when the round is made (a refresh while their phone was away) floats in a bubble. */
    const sleepTheAway = (): void => {
      for (const s of seats.values()) if (!s.player.connected) game.sleep(s.player.id);
    };
    sleepTheAway();

    // --- Rounds ---

    /** The round to play next (or being played), its course and the banked points. */
    const save = (): void => {
      const by = (key: 'points' | 'hops' | 'longest' | 'boings'): Record<PlayerId, number> =>
        Object.fromEntries(sorted().map((s) => [s.player.id, s[key]]));
      ctx.checkpoint({ round, seed, points: by('points'), hops: by('hops'), longest: by('longest'), boings: by('boings') });
    };

    const beginRound = (): void => {
      phase = 'playing';
      roundStart = ctx.time.now();
      roundSize = game.balls.size;
      timerShown = false;
      ctx.hud.timer(null);
      save();
      for (const s of seats.values()) ctx.controller.set(s.player, playScreen(HEARTS, total(s)));
      showScores();
    };

    /** Places by banked points: the phones' screens after the last round. */
    const showPlaces = (): void => {
      let ahead = 0;
      for (const tier of placementsOf(sorted().map((s) => ({ id: s.player.id, points: s.points, hops: 0, longest: 0, boings: 0 })))) {
        for (const id of tier) {
          const s = seats.get(id);
          if (s) ctx.controller.set(s.player, doneScreen(seats.size > 1 ? ahead + 1 : null, s.points));
        }
        ahead += tier.length;
      }
    };

    if (round > ROUNDS) {
      // The phones keep their places until the results.
      phase = 'break';
      showPlaces();
      showScores();
    }

    const finishGame = (): void => {
      phase = 'over';
      const tallies: Tally[] = sorted().map((s) => ({ id: s.player.id, points: s.points, hops: s.hops, longest: s.longest, boings: s.boings }));
      ctx.end({ placements: placementsOf(tallies), awards: awardsOf(tallies) });
    };

    /** Ends the round. `winners` is empty when one ball was bouncing alone, or nobody is left to win. */
    const finishRound = (winners: Ball[]): void => {
      if (phase !== 'playing') return;
      phase = 'break';
      ctx.hud.timer(null);
      const alone = roundSize <= 1 ? [...game.balls.values()][0] : undefined;
      for (const s of seats.values()) {
        const ball = ballOf(s);
        if (!ball) continue;
        const won = winners.includes(ball);
        s.points += ball.points + (won ? WIN_BONUS : 0);
        s.hops += ball.points;
        s.longest = Math.max(s.longest, ball.longest);
        s.boings += ball.boings;
        ball.points = 0;
        if (won) {
          ctx.controller.set(s.player, winScreen(s.points));
          ctx.controller.buzz(s.player, 'win');
        }
      }
      showScores();
      // Saved before the break: a refresh now goes on to the next round, or to the results.
      round += 1;
      seed = newSeed(() => ctx.random.next());
      save();
      ctx.audio.sfx('round-end');
      if (winners.length === 1) {
        const player = ctx.player(winners[0]!.id);
        if (player) ctx.hud.banner(`${player.name} wins`, { player, tone: 'good' });
      } else if (winners.length > 1) {
        ctx.hud.banner('Shared win', { tone: 'good' });
      } else if (alone) {
        const seat = seats.get(alone.id);
        const n = seat ? seat.points : 0;
        ctx.hud.banner(n === 1 ? '1 point' : `${n} points`, seat ? { player: seat.player } : {});
      }
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (round > ROUNDS) {
          finishGame();
          return;
        }
        game = newRound();
        sleepTheAway();
        crumbs = [];
        pops = [];
        // The strip shows the new round's full hearts under the card.
        showScores();
        // The card's own timer runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && phase === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (phase !== 'playing') return;
      const now = game.now;
      const awake = game.awake();
      const inPlay = game.inPlay();
      // At the cap everyone still in shares it; if every phone is away then, the sleepers do.
      const atCap = awake.length > 0 ? awake : inPlay;
      if (roundSize <= 1) {
        if (inPlay.length === 0) finishRound([]);
        else if (now >= ROUND_CAP_MS) finishRound(atCap);
        return;
      }
      if (awake.length === 0) {
        const last = [...game.balls.values()].filter((b) => b.out && b.outAt === now);
        // The last ones awake went out together: they share it.
        if (last.length > 0) finishRound(last);
        // Nobody left at all (kicked).
        else if (inPlay.length === 0) finishRound([]);
        // Every phone dropped: the round holds, sleepers losing nothing, until one is back or the cap.
        else if (now >= ROUND_CAP_MS) finishRound(atCap);
      } else if (awake.length === 1 && game.sleepers().length === 0) {
        finishRound(awake);
      } else if (now >= ROUND_CAP_MS) {
        finishRound(atCap);
      }
    };

    // --- What happened in a step ---

    const addCrumbs = (cells: readonly Rect[]): void => {
      for (const c of cells) {
        for (let i = 0; i < 4; i++) {
          crumbs.push({
            x: c.x + fx.float(0.15, 0.85) * c.w,
            y: c.y + fx.float(0.2, 0.8) * c.h,
            vx: fx.float(-70, 70),
            vy: fx.float(-120, 20),
            spin: fx.float(-6, 6),
            size: fx.float(9, 17),
            age: 0,
            life: fx.float(700, 1100),
          });
        }
      }
      if (crumbs.length > 400) crumbs = crumbs.slice(-400);
    };

    const handle = (events: readonly RoundEvent[]): void => {
      let crumbled = false;
      let scores = false;
      for (const e of events) {
        if (e.type === 'full') {
          const player = ctx.player(e.id);
          if (player) ctx.controller.buzz(player, 'tap');
        } else if (e.type === 'land') {
          const seat = seats.get(e.id);
          if (seat && e.speed > 150) ctx.audio.sfx('bounce', { color: note(seat.player), gain: clamp(e.speed / 2400, 0.2, 0.55) });
          if (seat && e.fresh) {
            ctx.controller.patch(seat.player, STATE_ID, { score: total(seat) });
            scores = true;
          }
        } else if (e.type === 'boing') {
          const seat = seats.get(e.id);
          ctx.audio.sfx('bounce', seat ? { color: note(seat.player), gain: 0.9 } : { gain: 0.9 });
        } else if (e.type === 'bumper') {
          ctx.audio.sfx('bounce', { gain: 0.45 });
        } else if (e.type === 'crumble') {
          crumbled = true;
          const tile = game.level.tile;
          addCrumbs(e.mover ? [e.mover] : e.cells.map((c) => ({ x: c.col * tile, y: c.row * tile, w: tile, h: tile })));
        } else if (e.type === 'fall') {
          const seat = seats.get(e.id);
          if (!seat) continue;
          scores = true;
          if (e.hearts > 0) {
            ctx.audio.sfx('fall', { color: note(seat.player) });
            ctx.audio.sfx('hit', { gain: 0.6 });
            ctx.controller.buzz(seat.player, 'hit');
            ctx.controller.patch(seat.player, STATE_ID, { hearts: { filled: e.hearts, total: HEARTS } });
          } else {
            const place = game.inPlay().length + 1;
            ctx.audio.sfx('eliminated', { color: note(seat.player) });
            ctx.controller.set(seat.player, outScreen(roundSize > 1 ? place : null, total(seat)));
            ctx.controller.buzz(seat.player, 'lose');
            if (seats.size > 1) ctx.hud.banner(`${seat.player.name} is out`, { player: seat.player, tone: 'bad', ms: 1600 });
          }
        } else if (e.type === 'back') {
          ctx.audio.sfx('whoosh', { gain: 0.5 });
        }
      }
      if (crumbled) ctx.audio.sfx('crumble', { gain: 0.6 });
      if (scores) showScores();
    };

    // --- Input and players ---

    ctx.input.on('hold', 'down', (player) => {
      if (phase !== 'playing' || !started) return;
      game.press(player.id);
    });
    ctx.input.on('hold', 'up', (player, event) => {
      if (phase !== 'playing' || !started) return;
      const charge = game.release(player.id, event.ms);
      if (charge !== null) ctx.audio.sfx('jump', { color: note(player), gain: 0.35 + 0.45 * charge });
    });

    /** Where a sleeper's bubble floats now, world units. */
    const bubbleAt = (ball: Ball, index: number, now: number): { x: number; y: number } => {
      const view = game.view();
      return { x: view.x + ball.sleepAcross * view.w, y: SLEEP_Y + Math.sin(now / 600 + index) * 10 };
    };

    ctx.on('playerLeft', (player) => {
      // Kicked: the ball pops and is gone.
      const body = game.body(player.id);
      if (body?.active) {
        pops.push({ x: body.x, y: body.y, radius: AVATAR_SIZE / 2, at: ctx.time.now(), color: player.color.base });
        ctx.audio.sfx('tap', { color: note(player), gain: 0.8 });
      }
      seats.delete(player.id);
      game.remove(player.id);
      showScores();
      checkRoundEnd();
    });
    ctx.on('playerDisconnected', (player) => {
      game.sleep(player.id);
      checkRoundEnd();
    });
    ctx.on('playerReconnected', (player) => {
      const ball = game.balls.get(player.id);
      if (ball?.sleeping && !ball.out) {
        // The bubble pops and the ball is back on a pad.
        const at = bubbleAt(ball, player.index, game.now);
        pops.push({ x: at.x, y: at.y, radius: SLEEP_RADIUS, at: ctx.time.now(), color: ctx.theme['world-line'] });
        ctx.audio.sfx('tap', { color: note(player), gain: 0.6 });
      }
      if (phase === 'playing') handle(game.wake(player.id));
      else game.wake(player.id);
    });

    // --- The picture ---

    /** Draws a ball; returns where its name tag goes (world units, above its head). */
    const drawBall = (g: CanvasRenderingContext2D, ball: Ball, alpha: number): { x: number; y: number } | null => {
      const body = game.body(ball.id);
      const seat = seats.get(ball.id);
      if (!body?.active || !seat) return null;
      const now = game.now;
      const x = lerp(body.px, body.x, alpha);
      const feet = lerp(body.py, body.y, alpha) + body.h / 2;
      const charge = game.charge(ball.id);
      const pose = ballPose(charge, now - ball.leapAt, now - body.landedAt, body.landSpeed, now - ball.squashedAt, now);
      const cy = ballCentre(feet, pose);
      const safe = now < ball.safeUntil;
      const blink = safe && Math.floor((ball.safeUntil - now) / 110) % 2 === 0 ? 0.35 : 1;
      const expression = now - ball.squashedAt < 400 ? 'hit' : charge >= 1 || !body.ground ? 'happy' : 'idle';
      ctx.drawAvatar(g, seat.player, x + pose.shiver, cy, AVATAR_SIZE, { expression, scaleX: pose.scaleX, scaleY: pose.scaleY, alpha: blink });
      if (ball.chargeFrom !== null) drawChargeDots(g, ctx.theme, x, cy, charge, seat.player.color.base);
      return { x, y: cy - (AVATAR_SIZE / 2) * pose.scaleY };
    };

    return {
      start() {
        started = true;
        // A refresh in the last break comes back to a game already played.
        if (round > ROUNDS) finishGame();
        else beginRound();
      },

      update(dt) {
        if (phase === 'over') return;
        for (const c of crumbs) {
          c.vy += CRUMB_GRAVITY * dt;
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.age += dt * 1000;
        }
        crumbs = crumbs.filter((c) => c.age < c.life);
        if (phase !== 'playing' || !started) return;
        handle(game.step(dt * 1000));
        if (!timerShown && game.now >= ROUND_CAP_MS - TIMER_SHOW_MS) {
          timerShown = true;
          ctx.hud.timer({ endsAt: roundStart + ROUND_CAP_MS, totalMs: TIMER_SHOW_MS });
        }
        checkRoundEnd();
      },

      render(g, alpha) {
        const t = ctx.theme;
        const now = game.now;
        const view = viewOf(game.camera, alpha);
        const { cols } = game.level;
        // Shaking cells and when they started; regrowing cells.
        const shaking = new Map<number, number>();
        for (const c of game.world.state.crumbling) if (!c.gone) shaking.set(c.row * cols + c.col, c.at);

        drawBackdrop(g, t, view, 'hills');
        const tags: { x: number; y: number; player: Player }[] = [];
        withCamera(g, view.camera, view.viewport, () => {
          // A slab is drawn once, whole, from whichever of its cells the kit reaches first.
          const drawn = new Set<number>();
          const sameRun = (tile: TileType, col: number, row: number): boolean => {
            const next = tileAt(game.world, col, row);
            return next.name !== 'empty' && next.tag === tile.tag;
          };
          drawTiles(g, t, game.world, view, {
            drawTile: (gg, tile, col, row) => {
              let from = col;
              while (sameRun(tile, from - 1, row)) from -= 1;
              const key = row * cols + from;
              if (drawn.has(key)) return;
              drawn.add(key);
              let to = col;
              while (sameRun(tile, to + 1, row)) to += 1;
              const at = shaking.get(row * cols + col);
              const grownAt = game.regrownAt.get(row * cols + col);
              const ms = tile.crumble?.ms ?? 1;
              const size = game.level.tile;
              drawSlab(gg, t, (tile.tag ?? 'slab') as SlabLook, { x: from * size, y: row * size, w: (to - from + 1) * size, h: size }, { left: true, right: true }, {
                shake: at === undefined ? 0 : clamp((now - at) / ms, 0, 1),
                grow: grownAt === undefined ? 1 : clamp((now - grownAt) / 260, 0, 1),
                time: now,
                seed: from * 31 + row,
              });
            },
          });
          for (const p of game.world.state.platforms) {
            if (p.tag !== 'slab') continue;
            const m = game.movers.get(p.id);
            const rect = { x: lerp(p.px, p.x, alpha), y: lerp(p.py, p.y, alpha), w: p.w, h: p.h };
            const shake = m && m.goneAt === null ? clamp((now - m.at) / CRUMBLE_MS.c, 0, 1) : 0;
            drawMover(g, t, rect, { shake, grow: 1, time: now, seed: p.stops[0]!.x }, m?.goneAt != null && now - m.goneAt < REGROW_MS);
          }
          for (const pad of game.pads.values()) drawPad(g, t, pad.rect, pad.until - now, now - pad.at);
          drawCrumbs(g, t, crumbs);
          for (const s of sorted()) {
            const ball = ballOf(s);
            if (!ball) continue;
            const at = drawBall(g, ball, alpha);
            if (at) tags.push({ ...at, player: s.player });
          }
        });

        const vp = view.viewport;
        const zoom = view.camera.zoom;
        const left = view.camera.x - vp.w / 2 / zoom;
        drawMist(g, t, vp, worldToStage(view.camera, vp, { x: 0, y: MIST_Y }).y, view.camera.x);
        drawEdgeShadow(g, t, vp.x, vp.y, vp.y + vp.h);

        // Sleepers float along the top in their bubbles; pops over everything.
        const sleeperTags: { x: number; y: number; player: Player }[] = [];
        const clock = ctx.time.now();
        pops = pops.filter((p) => clock - p.at < POP_MS);
        withCamera(g, view.camera, vp, () => {
          for (const s of sorted()) {
            const ball = ballOf(s);
            if (!ball || !ball.sleeping || ball.out) continue;
            const x = left + ball.sleepAcross * (vp.w / zoom);
            const y = SLEEP_Y + Math.sin(now / 600 + s.player.index) * 10;
            drawSleepBubble(g, t, x, y, SLEEP_RADIUS);
            ctx.drawAvatar(g, s.player, x, y + 4, AVATAR_SIZE * 0.82, { expression: 'asleep' });
            sleeperTags.push({ x, y: y + SLEEP_RADIUS + 24, player: s.player });
          }
          for (const p of pops) drawPop(g, t, p.x, p.y, p.radius, (clock - p.at) / POP_MS, p.color);
        });

        // Name tags last: the balls', then the sleepers' on top. Kept inside the view.
        const scale = clamp(zoom, TAG_MIN_SCALE, 1);
        const size = 28 * scale;
        g.save();
        g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
        const place = (tag: { x: number; y: number; player: Player }, above: boolean): void => {
          const p = worldToStage(view.camera, vp, { x: tag.x, y: tag.y });
          const half = (g.measureText(tag.player.name).width + size * 1.1) / 2 + 4;
          const y = above ? p.y - 22 * scale : p.y;
          ctx.hud.nameTag(g, tag.player, clamp(p.x, vp.x + half, vp.x + vp.w - half), Math.max(vp.y + size, y), { scale });
        };
        for (const tag of tags) place(tag, true);
        for (const tag of sleeperTags) place(tag, false);
        g.restore();
      },

      destroy() {
        dead = true;
        seats.clear();
        crumbs = [];
        pops = [];
      },
    };
  },
});

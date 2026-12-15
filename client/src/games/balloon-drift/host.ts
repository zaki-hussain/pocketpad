// Balloon Drift: hot-air balloons float up a shaft that scrolls up by itself.
// Each balloon rises with the view and settles at its cruising height; the
// stick steers it left and right past spikes, spike balls and birds, and Puff
// is a short burst up on a cooldown. One touch pops it, out until the next
// round; so do the thorns along the bottom of the view, which is where a ledge
// overhead pushes a balloon that doesn't steer out from under it.
//
// Three rounds, each one shaft stacked from hand-built sections (levels.ts).
// Points: a section climbed is a point for everyone still up, a star is a
// point, the sky is three. A round's world is drift.ts (no ctx); the rules
// that need no world are in rules.ts. This file turns them into phones,
// sound, the score strip and the picture. Each round starts from a
// checkpoint; a host refresh replays the round with earlier rounds kept.

import type { AvatarExpression } from '../../../../shared/avatar.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, clamp, lerp, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawScene, thingRect, viewOf } from '../_platform-kit/index.ts';
import { drawBalloon, drawBird, drawFalling, drawFinish, drawRail, drawScrap, drawSectionLine, drawSpikeBall, drawStar, drawThorns } from './art.ts';
import { balloonBody, createDrift, idleDrift, progressOf, puff, removeBalloon, sectionMarks, stepDrift, upIds } from './drift.ts';
import type { Balloon, Drift } from './drift.ts';
import { COLS, WALL_COLS } from './levels.ts';
import { manifest } from './manifest.ts';
import { BODY_H, BREAK_MS, BUMP_LOUD, POINTS, ROUNDS, THORN_REACH, awardsFor, placementsByPoints } from './rules.ts';
import { PUFF, STATE, STEER, flyScreen, madeItScreen, poppedScreen } from './screens.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** The game's seed: each round's shaft is built from it. */
  seed: number;
  /** Totals from the rounds already played, by player id. */
  points: Record<PlayerId, number>;
  stars: Record<PlayerId, number>;
  summits: Record<PlayerId, number>;
}

/** After reaching the sky, the round ends this much later, while the balloons float away. */
export const SKY_HOLD_MS = 1800;
/** How long a Puff's flame, a happy face and a burst's scraps show. */
const FLAME_MS = 450;
const HAPPY_MS = 600;
const SCRAP_MS = 900;
/** "Sam popped" banners show only with this many balloons or fewer still up, one at a time, for this long. */
export const POP_BANNER_LEFT = 5;
export const POP_BANNER_MS = 1400;
/** The progress rail on the right wall, in stage y (right of the score strip, which stops at x 1630). */
const RAIL_TOP = 260;
const RAIL_BOTTOM = 960;

/** `sky`: the view reached the sky and the balloons are floating away. */
type Stage = 'playing' | 'sky' | 'break' | 'over';

interface Seat {
  player: Player;
  /** Totals from the rounds already played. */
  points: number;
  stars: number;
  summits: number;
  /** This round. */
  roundPoints: number;
  roundStars: number;
  place: number;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    let round = resume?.round ?? 1;
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        stars: resume?.stars[player.id] ?? 0,
        summits: resume?.summits[player.id] ?? 0,
        roundPoints: 0,
        roundStars: 0,
        place: 0,
      });
    }
    let drift: Drift;
    let stage: Stage = 'playing';
    let lastBump = Number.NEGATIVE_INFINITY;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const total = (s: Seat): number => s.points + s.roundPoints;
    const note = (s: Seat): number => colorIndex(s.player.color.id);
    const balloon = (s: Seat): Balloon | undefined => drift.balloons.get(s.player.id);

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: total(s), out: balloon(s)?.phase === 'popped' })));
    };
    const patchScore = (s: Seat): void => {
      if (balloon(s)?.phase === 'up') ctx.controller.patch(s.player, STATE, { score: total(s) });
    };

    // --- Rounds ---

    const setUpRound = (): void => {
      drift = createDrift(Math.min(round, ROUNDS), seed, sorted().map((s) => s.player.id));
      lastBump = Number.NEGATIVE_INFINITY;
      for (const s of seats.values()) {
        s.roundPoints = 0;
        s.roundStars = 0;
        s.place = 0;
      }
    };

    /**
     * Saves the totals so far, with `next` the round a refresh plays (past
     * ROUNDS: the game is over). `withRound`: this round is decided (the sky)
     * and counts too, before finishRound adds it in.
     */
    const save = (next: number, withRound = false): void => {
      const list = sorted();
      const made = (s: Seat): number => (withRound && balloon(s)?.phase === 'made' ? 1 : 0);
      ctx.checkpoint({
        round: next,
        seed,
        points: Object.fromEntries(list.map((s) => [s.player.id, s.points + (withRound ? s.roundPoints : 0)])),
        stars: Object.fromEntries(list.map((s) => [s.player.id, s.stars + (withRound ? s.roundStars : 0)])),
        summits: Object.fromEntries(list.map((s) => [s.player.id, s.summits + made(s)])),
      });
    };

    /** `fresh`: the round's shaft was just built (in create), so it is not built twice. */
    const beginRound = (fresh = false): void => {
      if (!fresh) setUpRound();
      stage = 'playing';
      save(round);
      for (const s of sorted()) ctx.controller.set(s.player, flyScreen(total(s)));
      showScores();
    };

    const finishRound = (): void => {
      if (stage !== 'playing' && stage !== 'sky') return;
      stage = 'break';
      for (const s of seats.values()) {
        s.points += s.roundPoints;
        s.stars += s.roundStars;
        if (balloon(s)?.phase === 'made') s.summits += 1;
        s.roundPoints = 0;
        s.roundStars = 0;
      }
      // A refresh in the break comes back to the next round, this one kept.
      save(round + 1);
      showScores();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (round >= ROUNDS) {
          finishGame();
          return;
        }
        round += 1;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage === 'playing' && upIds(drift).length === 0) {
        ctx.audio.sfx('round-end');
        finishRound();
      }
    };

    const finishGame = (): void => {
      stage = 'over';
      const list = sorted();
      ctx.end({
        placements: placementsByPoints(list.map((s) => ({ id: s.player.id, points: s.points, seat: s.player.index }))),
        awards: awardsFor(list.map((s) => ({ id: s.player.id, seat: s.player.index, stars: s.stars, summits: s.summits }))),
      });
    };

    // --- What the round reports ---

    const popped = (s: Seat, cause: 'spikes' | 'bird' | 'thorns'): void => {
      s.place = upIds(drift).length + 1;
      ctx.audio.sfx('hit', { color: note(s) });
      ctx.time.after(220, () => {
        if (!dead) ctx.audio.sfx('eliminated', { color: note(s), gain: 0.8 });
      });
      ctx.controller.set(s.player, poppedScreen(s.place, cause, total(s)));
      ctx.controller.buzz(s.player, 'lose');
    };

    /**
     * Banners for the balloons that popped in one step. In a crowd the dimmed
     * strip and the falling baskets say it; with few left, one banner at a
     * time, a burst merged into one, so banners never stack over the shaft.
     */
    let bannerUntil = Number.NEGATIVE_INFINITY;
    const bannerPops = (list: Seat[]): void => {
      if (list.length === 0 || upIds(drift).length > POP_BANNER_LEFT || ctx.time.now() < bannerUntil) return;
      bannerUntil = ctx.time.now() + POP_BANNER_MS;
      const one = list.length === 1 ? list[0]! : null;
      if (one) ctx.hud.banner(`${one.player.name} popped`, { player: one.player, tone: 'bad', ms: POP_BANNER_MS });
      else ctx.hud.banner(`${list.length} popped`, { tone: 'bad', ms: POP_BANNER_MS });
    };

    const madeIt = (list: Seat[]): void => {
      stage = 'sky';
      for (const s of list) {
        s.roundPoints += POINTS.sky;
        ctx.controller.set(s.player, madeItScreen(total(s)));
        ctx.controller.buzz(s.player, 'win');
      }
      ctx.audio.sfx('goal');
      // The round is decided: a refresh during the float away keeps it.
      save(round + 1, true);
      if (list.length === 1) ctx.hud.banner(`${list[0]!.player.name} made it`, { player: list[0]!.player, tone: 'good' });
      else ctx.hud.banner('Made it', { tone: 'good' });
      ctx.time.after(SKY_HOLD_MS, () => {
        if (!dead) finishRound();
      });
    };

    // --- Input and players ---

    ctx.input.on(PUFF, 'down', (player) => {
      const s = seats.get(player.id);
      if (!s || stage !== 'playing' || !puff(drift, player.id)) return;
      ctx.audio.sfx('boost', { color: note(s), gain: 0.35 });
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      removeBalloon(drift, player.id);
      showScores();
      checkRoundEnd();
    });

    setUpRound();
    for (const s of seats.values()) ctx.controller.set(s.player, flyScreen(total(s)));

    // --- The frame ---

    const expressionOf = (s: Seat, b: Balloon): AvatarExpression => {
      if (!s.player.connected) return 'asleep';
      if (b.phase === 'popped') return 'hit';
      if (b.phase === 'made') return 'cheer';
      return drift.ms - b.happyAt < HAPPY_MS || drift.ms - b.lastPuff < HAPPY_MS ? 'happy' : 'idle';
    };

    return {
      start() {
        // A refresh in the last break comes back to a game already played.
        if (round > ROUNDS) finishGame();
        else beginRound(true);
      },

      update() {
        if (stage === 'over') return;
        if (stage !== 'playing') {
          // Baskets keep tumbling, balloons rising away and birds flying until the next round.
          idleDrift(drift, STEP_MS);
          return;
        }
        const events = stepDrift(drift, (id) => ctx.input.axis(id, STEER).x, STEP_MS);
        let scores = false;
        const pops: Seat[] = [];
        for (const e of events) {
          if (e.type === 'pop') {
            const s = seats.get(e.id);
            if (s) {
              popped(s, e.cause);
              pops.push(s);
            }
            scores = true;
          } else if (e.type === 'star') {
            const s = seats.get(e.id);
            if (!s) continue;
            s.roundStars += 1;
            s.roundPoints += POINTS.star;
            ctx.audio.sfx('pickup', { color: note(s) });
            ctx.controller.buzz(s.player, 'tap');
            patchScore(s);
            scores = true;
          } else if (e.type === 'section') {
            for (const id of e.ids) {
              const s = seats.get(id);
              if (!s) continue;
              s.roundPoints += POINTS.section;
              patchScore(s);
            }
            if (e.ids.length > 0) ctx.audio.sfx('score', { gain: 0.5 });
            scores = true;
          } else if (e.type === 'sky') {
            madeIt(e.ids.map((id) => seats.get(id)).filter((s): s is Seat => s !== undefined));
            scores = true;
          } else if (e.type === 'bump' && e.closing >= BUMP_LOUD && drift.ms - lastBump > 150) {
            lastBump = drift.ms;
            ctx.audio.sfx('bounce', { gain: 0.6 });
          }
        }
        bannerPops(pops);
        if (scores) showScores();
        checkRoundEnd();
      },

      render(g, alpha) {
        const t = ctx.theme;
        const now = drift.ms;
        const view = viewOf(drift.cam, alpha);
        const tile = drift.level.tile;
        const x0 = WALL_COLS * tile;
        const x1 = (COLS - WALL_COLS) * tile;
        const list = sorted();
        const rider = (s: Seat, b: Balloon, cg: CanvasRenderingContext2D) => (x: number, y: number, size: number) =>
          ctx.drawAvatar(cg, s.player, x, y, size, { expression: expressionOf(s, b) });

        drawScene(g, ctx, drift.world, view, alpha, {
          backdrop: 'sky',
          tags: false,
          under: (wg) => {
            for (const s of drift.plan.sections.slice(0, -1)) drawSectionLine(wg, t, x0, x1, s.top);
            drawFinish(wg, t, x0, x1, drift.plan.finishY, now / 300);
            for (const star of drift.stars) {
              const r = thingRect(star.thing);
              const cx = r.x + r.w / 2;
              const cy = r.y + r.h / 2 + Math.sin(now / 400 + star.thing.col) * 4;
              if (star.takenAt === null) {
                drawStar(wg, t, cx, cy, 24, Math.sin(now / 700 + star.thing.row) * 0.2);
              } else if (now - star.takenAt < 300) {
                const f = (now - star.takenAt) / 300;
                wg.save();
                wg.globalAlpha = 1 - f;
                drawStar(wg, t, cx, cy - f * 40, 24 * (1 + f), f * 2);
                wg.restore();
              }
            }
            for (const p of drift.world.state.platforms) {
              if (p.tag !== 'spikeball' && p.tag !== 'bird') continue;
              const cx = lerp(p.px, p.x, alpha) + p.w / 2;
              const cy = lerp(p.py, p.y, alpha) + p.h / 2;
              if (p.tag === 'spikeball') drawSpikeBall(wg, t, cx, cy, 32, now / 700);
              else drawBird(wg, t, cx, cy, drift.birds.find((b) => b.id === p.id)?.facing ?? 1, now / 85);
            }
          },
          over: (wg) => {
            for (const s of list) {
              const b = balloon(s);
              if (!b || b.phase !== 'popped') continue;
              const f = (now - b.poppedAt) / SCRAP_MS;
              if (f < 1) for (const sc of b.scraps) drawScrap(wg, t, s.player.color, sc, (sc.spin * (now - b.poppedAt)) / 1000, 1 - f);
              if (b.drift) drawFalling(wg, t, b.drift.x, b.drift.y, b.drift.spin, rider(s, b, wg));
            }
            for (const s of list) {
              const b = balloon(s);
              if (!b) continue;
              if (b.phase === 'made' && b.drift) {
                drawBalloon(wg, t, s.player.color, b.drift.x, b.drift.y, rider(s, b, wg), { flame: 0.8 + 0.2 * Math.sin(now / 60) });
              } else if (b.phase === 'up') {
                const body = balloonBody(drift, s.player.id);
                if (!body) continue;
                const flame = clamp(1 - (now - b.lastPuff) / FLAME_MS, 0, 1);
                drawBalloon(wg, t, s.player.color, lerp(body.px, body.x, alpha), lerp(body.py, body.y, alpha), rider(s, b, wg), { flame });
              }
            }
          },
        });

        // Stage coordinates: the thorns, the rail and the name tags.
        drawThorns(g, t, 0, STAGE_WIDTH, STAGE_HEIGHT - THORN_REACH, STAGE_HEIGHT, 0);
        drawRail(g, t, STAGE_WIDTH - 144, RAIL_TOP, RAIL_BOTTOM, sectionMarks(drift), progressOf(drift));
        for (const s of list) {
          if (balloon(s)?.phase !== 'up') continue;
          const body = balloonBody(drift, s.player.id);
          if (!body) continue;
          const at = worldToStage(view.camera, view.viewport, { x: lerp(body.px, body.x, alpha), y: lerp(body.py, body.y, alpha) + BODY_H / 2 + 24 });
          ctx.hud.nameTag(g, s.player, at.x, at.y, { scale: 0.8 });
        }
      },

      destroy() {
        dead = true;
        seats.clear();
      },
    };
  },
});

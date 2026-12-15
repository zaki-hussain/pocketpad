// Flutter Rush (PLAN 6.2): the world scrolls sideways, everyone taps to flap,
// and toy-block towers come at them with a gap to fly through. A tower or the
// ground costs a heart, then a moment of safety. Speed rises and gaps narrow
// until one flyer is left. Three rounds; each tower passed is a point, and
// winning a round is worth three more.
//
// Everyone shares one world at the same horizontal position, so the towers are
// the same for all and nobody can bump anyone else. Each round starts with a
// checkpoint, so a host refresh replays the round with the earlier rounds' points
// kept; each round's end saves its points too, so a refresh in the break plays on
// from the next round (or goes to the results).

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import { defineGame } from '../../sdk/game.ts';
import { TAU, circleRectHit, clamp } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { TOWER_WIDTH, drawGround, drawSky, drawStreak, drawTower } from './art.ts';
import { manifest } from './manifest.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** Points from the rounds already played, by player id. */
  points: Record<PlayerId, number>;
  /** For the awards. */
  towers: Record<PlayerId, number>;
  flaps: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Stage pixels and seconds.
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
export const HEARTS = 3;
export const WIN_BONUS = 3;
/** Where every flyer sits across the screen. */
export const FLYER_X = 560;
export const FLYER_SIZE = 96;
/** Collision radius: well inside the drawing, so near misses feel like misses. */
export const HIT_RADIUS = 32;
export const GRAVITY = 2700;
export const FLAP_SPEED = -880;
export const MAX_FALL = 1250;
/** Up off the ground after touching it. */
export const BOUNCE_SPEED = -1050;
/** Safe after a hit: towers pass through and the ground only bounces. */
export const SAFE_MS = 1600;
/** At the start of a round everyone hovers until they flap, or until this runs out. */
export const HOVER_MS = 1800;
/** The sky's top edge (under the score strip) and the ground's. */
export const SKY_TOP = 176;
export const GROUND_Y = 968;
/** Distance between one tower and the next. */
export const TOWER_SPACING = 640;
/** No round lasts longer: whoever is still flying then shares the win. */
export const ROUND_LIMIT_S = 110;
const BREAK_MS = 2600;
/** How long a flyer's trail lasts behind it. */
const TRAIL_MS = 420;
/** The trail's width where it leaves the flyer. */
const TRAIL_WIDTH = 24;

/** How fast the world moves and how big the gaps are, `t` seconds into a round. */
export function difficulty(t: number): { speed: number; gap: number } {
  return {
    speed: Math.min(680, 380 + 4.2 * t),
    gap: Math.max(176, 330 - 2.1 * t),
  };
}

interface Flyer {
  player: Player;
  y: number;
  vy: number;
  /** Where it hovers before its first flap. */
  homeY: number;
  hearts: number;
  /** Game time until which it is safe after a hit. */
  safeUntil: number;
  hitAt: number;
  flying: boolean;
  hovering: boolean;
  out: boolean;
  outAt: number;
  /** Place in this round, given when knocked out (or at the end). */
  place: number;
  /** Where it has been, newest first, for the trail: its y, and the world's scroll and the clock then. */
  trail: { y: number; at: number; time: number }[];
  roundTowers: number;
  points: number;
  towers: number;
  flaps: number;
}

interface Tower {
  x: number;
  gapY: number;
  gap: number;
  passed: boolean;
}

type Stage = 'flying' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const flyers = new Map<PlayerId, Flyer>();
    ctx.players.forEach((player) => {
      flyers.set(player.id, {
        player,
        y: 0,
        vy: 0,
        homeY: 0,
        hearts: HEARTS,
        safeUntil: 0,
        hitAt: -1e9,
        flying: true,
        hovering: true,
        out: false,
        outAt: 0,
        place: 0,
        trail: [],
        roundTowers: 0,
        points: resume?.points[player.id] ?? 0,
        towers: resume?.towers[player.id] ?? 0,
        flaps: resume?.flaps[player.id] ?? 0,
      });
    });
    let towers: Tower[] = [];
    let stage: Stage = 'flying';
    let roundStart = 0;
    let scroll = 0;
    /** How many started this round: with one, there is nobody to outlast. */
    let roundSize = 0;
    let dead = false;

    const sorted = (): Flyer[] => [...flyers.values()].sort((a, b) => a.player.index - b.player.index);
    const flyingNow = (): Flyer[] => [...flyers.values()].filter((f) => !f.out);
    const total = (f: Flyer): number => f.points + f.roundTowers;
    const note = (f: Flyer): number => colorIndex(f.player.color.id);

    // --- Phones ---

    const flyScreen = (f: Flyer): ControllerScreen => ({
      template: 'tap',
      zone: { type: 'tap', id: 'flap', label: 'Flap' },
      status: { type: 'status', id: 'state', hearts: { filled: f.hearts, total: HEARTS }, score: total(f) },
    });
    const outScreen = (f: Flyer): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', place: f.place, hearts: { filled: 0, total: HEARTS }, score: total(f), tone: 'bad' },
    });
    const winScreen = (f: Flyer): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', score: total(f), tone: 'good' },
    });

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((f) => ({ playerId: f.player.id, value: total(f), hearts: { filled: f.hearts, total: HEARTS }, out: f.out })),
      );
    };

    // --- Rounds ---

    /** Puts everyone back at the left, hovering at staggered heights so each can find themselves. */
    const setUpRound = (): void => {
      towers = [];
      scroll = 0;
      const list = sorted();
      const top = SKY_TOP + 130;
      const bottom = GROUND_Y - 150;
      list.forEach((f, i) => {
        f.homeY = list.length === 1 ? (top + bottom) / 2 : top + ((bottom - top) * i) / (list.length - 1);
        f.y = f.homeY;
        f.vy = 0;
        f.hearts = HEARTS;
        f.safeUntil = 0;
        f.hitAt = -1e9;
        f.hovering = true;
        f.out = false;
        f.place = 0;
        f.trail = [];
        f.roundTowers = 0;
      });
    };

    /** The totals so far, to play on from round `next` (past the last round: straight to the results). */
    const save = (next: number): Saved => ({
      round: next,
      points: Object.fromEntries(sorted().map((f) => [f.player.id, f.points])),
      towers: Object.fromEntries(sorted().map((f) => [f.player.id, f.towers])),
      flaps: Object.fromEntries(sorted().map((f) => [f.player.id, f.flaps])),
    });

    const beginRound = (): void => {
      setUpRound();
      stage = 'flying';
      roundStart = ctx.time.now();
      roundSize = flyers.size;
      // The first tower comes in from the right edge; later ones follow at a fixed spacing.
      spawnTower(ctx.stage.width + 40);
      ctx.checkpoint(save(round));
      for (const f of flyers.values()) ctx.controller.set(f.player, flyScreen(f));
      showScores();
    };

    function spawnTower(x: number): void {
      const t = (ctx.time.now() - roundStart) / 1000;
      const { gap } = difficulty(t);
      const min = SKY_TOP + gap / 2 + 40;
      const max = GROUND_Y - gap / 2 - 40;
      const previous = towers.at(-1)?.gapY ?? (min + max) / 2;
      // Never further from the last gap than a few flaps can climb.
      const gapY = clamp(previous + ctx.random.float(-320, 320), min, max);
      towers.push({ x, gapY, gap, passed: false });
    }

    /** Ends the round. `winners` is empty when one player was flying alone. */
    const finishRound = (winners: Flyer[]): void => {
      if (stage !== 'flying') return;
      stage = 'break';
      const alone = [...flyers.values()][0];
      const soloTowers = alone?.roundTowers ?? 0;
      for (const f of winners) {
        f.place = 1;
        f.roundTowers += WIN_BONUS;
        ctx.controller.set(f.player, winScreen(f));
        ctx.controller.buzz(f.player, 'win');
      }
      for (const f of flyers.values()) {
        f.points += f.roundTowers;
        f.towers += f.roundTowers - (winners.includes(f) ? WIN_BONUS : 0);
        f.roundTowers = 0;
      }
      // A refresh in the break plays on from the next round, the points kept.
      ctx.checkpoint(save(round + 1));
      showScores();
      ctx.audio.sfx('round-end');
      if (winners.length === 1) ctx.hud.banner(`${winners[0]!.player.name} wins`, { player: winners[0]!.player, tone: 'good' });
      else if (winners.length > 1) ctx.hud.banner('Shared win', { tone: 'good' });
      else if (alone) ctx.hud.banner(soloTowers === 1 ? '1 tower' : `${soloTowers} towers`, { player: alone.player });
      ctx.time.after(BREAK_MS, () => {
        if (dead || stage !== 'break') return;
        if (round >= ROUNDS) {
          finishGame();
          return;
        }
        round += 1;
        // The card's own timer runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'flying') return;
      const left = flyingNow();
      if (roundSize <= 1) {
        if (left.length === 0) finishRound([]);
      } else if (left.length === 0) {
        // The last ones fell together: they share the win.
        const last = Math.max(...[...flyers.values()].map((f) => f.outAt));
        finishRound([...flyers.values()].filter((f) => f.outAt === last));
      } else if (left.length === 1) {
        finishRound(left);
      }
    };

    const finishGame = (): void => {
      stage = 'over';
      const ranked = sorted().sort((a, b) => b.points - a.points);
      const placements: PlayerId[][] = [];
      let last = Number.NaN;
      for (const f of ranked) {
        if (f.points === last) placements[placements.length - 1]!.push(f.player.id);
        else placements.push([f.player.id]);
        last = f.points;
      }
      const best = (key: 'towers' | 'flaps'): Flyer | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const towersBest = best('towers');
      const flapsBest = best('flaps');
      const awards = [];
      if (towersBest && towersBest.towers > 0) awards.push({ playerId: towersBest.player.id, title: 'Most towers', value: String(towersBest.towers) });
      if (flapsBest && flapsBest.flaps > 0 && ranked.length > 1) awards.push({ playerId: flapsBest.player.id, title: 'Busiest wings', value: String(flapsBest.flaps) });
      ctx.end({ placements, awards });
    };

    // --- Hits ---

    const knockOut = (f: Flyer): void => {
      f.out = true;
      f.outAt = ctx.time.now();
      f.place = flyingNow().length + 1;
      f.vy = -520;
      ctx.audio.sfx('eliminated', { color: note(f) });
      ctx.controller.set(f.player, outScreen(f));
      ctx.controller.buzz(f.player, 'lose');
      if (flyers.size > 1) ctx.hud.banner(`${f.player.name} is out`, { player: f.player, tone: 'bad', ms: 1600 });
    };

    const hit = (f: Flyer): void => {
      const now = ctx.time.now();
      if (now < f.safeUntil || f.out) return;
      f.hearts -= 1;
      f.hitAt = now;
      f.safeUntil = now + SAFE_MS;
      if (f.hearts <= 0) {
        knockOut(f);
      } else {
        ctx.audio.sfx('hit', { color: note(f) });
        ctx.controller.buzz(f.player, 'hit');
        ctx.controller.patch(f.player, 'state', { hearts: { filled: f.hearts, total: HEARTS } });
      }
      showScores();
    };

    // --- Input and players ---

    ctx.input.on('flap', 'down', (player) => {
      const f = flyers.get(player.id);
      if (!f || f.out || stage !== 'flying') return;
      f.hovering = false;
      f.vy = FLAP_SPEED;
      f.flaps += 1;
      ctx.audio.sfx('jump', { color: note(f), gain: 0.6 });
    });

    ctx.on('playerLeft', (player) => {
      flyers.delete(player.id);
      showScores();
      checkRoundEnd();
    });

    setUpRound();

    // --- The frame ---

    const drawFlyer = (g: CanvasRenderingContext2D, f: Flyer, alpha: number): void => {
      const now = ctx.time.now();
      const y = f.y + f.vy * alpha * (1 / 60);
      // Tilt with the climb and the fall, like a little plane.
      const tilt = f.out ? (now - f.outAt) / 160 : clamp(f.vy / 1800, -0.35, 0.6);
      const safe = now < f.safeUntil && !f.out;
      const blink = safe && Math.floor((f.safeUntil - now) / 110) % 2 === 0 ? 0.35 : 1;
      const expression = !f.player.connected ? 'asleep' : f.out || now - f.hitAt < 500 ? 'hit' : f.vy < -200 ? 'happy' : 'idle';
      const flap = f.vy < 0 ? Math.min(1, -f.vy / 900) : 0;
      ctx.drawAvatar(g, f.player, FLYER_X, y, FLYER_SIZE, {
        expression,
        rotation: tilt,
        scaleX: 1 - flap * 0.08,
        scaleY: 1 + flap * 0.1,
        alpha: blink,
      });
    };

    // Refreshed after the last round: nothing is left to play, so the game ends
    // here, in create, and the results follow with no countdown.
    if (round > ROUNDS) finishGame();

    return {
      start() {
        beginRound();
      },

      update(dt) {
        const now = ctx.time.now();
        if (stage === 'over') return;

        // Out flyers keep tumbling down off the screen, whatever the stage.
        for (const f of flyers.values()) {
          if (!f.out) continue;
          f.vy = Math.min(f.vy + GRAVITY * dt, MAX_FALL * 1.4);
          f.y += f.vy * dt;
        }
        if (stage !== 'flying') {
          // Survivors bob in place while the round's result is shown.
          for (const f of flyers.values()) if (!f.out) f.vy *= 0.9;
          return;
        }

        const t = (now - roundStart) / 1000;
        const { speed } = difficulty(t);
        scroll += speed * dt;

        for (const tower of towers) tower.x -= speed * dt;
        towers = towers.filter((tower) => tower.x > -TOWER_WIDTH - 40);
        const lastX = towers.at(-1)?.x ?? ctx.stage.width;
        if (lastX + TOWER_SPACING < ctx.stage.width + 260) spawnTower(lastX + TOWER_SPACING);

        for (const f of flyers.values()) {
          if (f.out) continue;
          if (f.hovering && now - roundStart > HOVER_MS) f.hovering = false;
          if (f.hovering) {
            f.y = f.homeY + Math.sin((now / 1000) * TAU * 0.8 + f.player.index) * 10;
            f.vy = 0;
          } else {
            f.vy = Math.min(f.vy + GRAVITY * dt, MAX_FALL);
            f.y += f.vy * dt;
          }
          if (f.y < SKY_TOP + HIT_RADIUS) {
            f.y = SKY_TOP + HIT_RADIUS;
            f.vy = Math.max(0, f.vy);
          }
          if (f.y > GROUND_Y - HIT_RADIUS) {
            f.y = GROUND_Y - HIT_RADIUS;
            f.vy = BOUNCE_SPEED;
            hit(f);
            if (f.out) continue;
          }
          const body = { x: FLYER_X, y: f.y, r: HIT_RADIUS };
          for (const tower of towers) {
            if (tower.x > FLYER_X + HIT_RADIUS || tower.x + TOWER_WIDTH < FLYER_X - HIT_RADIUS) continue;
            const upper = { x: tower.x, y: 0, w: TOWER_WIDTH, h: tower.gapY - tower.gap / 2 };
            const lower = { x: tower.x, y: tower.gapY + tower.gap / 2, w: TOWER_WIDTH, h: GROUND_Y - (tower.gapY + tower.gap / 2) };
            if (circleRectHit(body, upper) || circleRectHit(body, lower)) {
              hit(f);
              break;
            }
          }
        }

        // A tower is passed once its far edge is behind the flyers: a point for everyone still up.
        for (const tower of towers) {
          if (tower.passed || tower.x + TOWER_WIDTH > FLYER_X - HIT_RADIUS) continue;
          tower.passed = true;
          const scored = flyingNow();
          for (const f of scored) {
            f.roundTowers += 1;
            ctx.controller.patch(f.player, 'state', { score: total(f) });
          }
          if (scored.length > 0) {
            ctx.audio.sfx('score', { gain: 0.5 });
            showScores();
          }
        }

        const time = ctx.time.now();
        for (const f of flyers.values()) {
          f.trail.unshift({ y: f.y, at: scroll, time });
          while (f.trail.length > 0 && time - f.trail[f.trail.length - 1]!.time > TRAIL_MS) f.trail.pop();
        }

        checkRoundEnd();
        if (stage === 'flying' && t >= ROUND_LIMIT_S) finishRound(flyingNow());
      },

      render(g, alpha) {
        const t = ctx.theme;
        const { width, height } = ctx.stage;
        drawSky(g, t, width, GROUND_Y, scroll);

        for (const tower of towers) {
          const top = tower.gapY - tower.gap / 2;
          const bottom = tower.gapY + tower.gap / 2;
          drawTower(g, t, tower.x, -10, top, 'bottom');
          drawTower(g, t, tower.x, bottom, GROUND_Y, 'top');
        }
        drawGround(g, t, width, GROUND_Y, height, scroll);

        const list = sorted();
        // Trails: one smooth streak in each flyer's colour, left in the air where it
        // was and carried off with the world, thinning and fading towards its end.
        const now = ctx.time.now();
        for (const f of list) {
          if (f.out || f.trail.length < 2) continue;
          const head = { x: FLYER_X - 20, y: f.y + f.vy * alpha * (1 / 60) + 8, k: 1 };
          const points = [head, ...f.trail.map((p) => ({ x: FLYER_X - 20 - (scroll - p.at), y: p.y + 8, k: 1 - (now - p.time) / TRAIL_MS }))].filter((p) => p.k > 0);
          if (points.length < 2) continue;
          drawStreak(g, points, f.player.color.base, TRAIL_WIDTH);
        }

        for (const f of list) if (f.out && f.y < height + FLYER_SIZE) drawFlyer(g, f, alpha);
        for (const f of list) if (!f.out) drawFlyer(g, f, alpha);
        for (const f of list) if (!f.out) ctx.hud.nameTag(g, f.player, FLYER_X, f.y - FLYER_SIZE * 0.72, { scale: 0.85 });
      },

      destroy() {
        dead = true;
        flyers.clear();
        towers = [];
      },
    };
  },
});

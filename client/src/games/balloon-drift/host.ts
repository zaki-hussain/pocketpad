// Balloon Drift: hot-air balloons float up a shaft that scrolls up by itself.
// Each balloon rises with the view and settles at its cruising height; the
// stick steers it left and right past spikes, spike balls and birds, and Puff
// is a short burst up on a cooldown. One touch pops it, out until the next
// round; so do the thorns along the bottom of the view, which is where a ledge
// overhead pushes a balloon that does not steer out from under it.
//
// Three rounds, each one shaft stacked from hand-built sections (levels.ts).
// Points: a section climbed is a point for everyone still up, a star is a
// point, the sky is three. The rules that need no world are in rules.ts; the
// physics, tiles, movers, gusts, camera and scenery are the platform kit's.
// Each round starts from a checkpoint; a host refresh replays the round with
// the earlier rounds' points kept.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { AvatarExpression } from '../../../../shared/avatar.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, TAU, clamp, lerp, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  addBody,
  addPlatform,
  aimPlatform,
  cameraBounds,
  createCamera,
  createWorld,
  drawScene,
  getBody,
  getPlatform,
  holdInView,
  makeTileset,
  overlaps,
  parseLevel,
  removeBody,
  stepWorld,
  thingRect,
  thingsOf,
  tileAt,
  updateCamera,
  viewOf,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, Level, Thing, World } from '../_platform-kit/index.ts';
import { drawBalloon, drawBird, drawFalling, drawFinish, drawRail, drawScrap, drawSectionLine, drawSpikeBall, drawStar, drawThorns } from './art.ts';
import type { Scrap } from './art.ts';
import { COLS, WALL_COLS, planShaft, shaftSource, tierAt } from './levels.ts';
import type { ShaftPlan } from './levels.ts';
import { manifest } from './manifest.ts';
import {
  BIRD_SPEED,
  BODY_H,
  BODY_W,
  BREAK_MS,
  BUMP_LOUD,
  CEILING,
  CRUISE_Y,
  FINISH_STOP_Y,
  POINTS,
  ROUNDS,
  SKY_RISE,
  THORN_REACH,
  awardsFor,
  birdAt,
  bumpPush,
  canPuff,
  floatVelocity,
  paceAt,
  placementsByPoints,
  puffVelocity,
} from './rules.ts';
import { PUFF, STATE, STEER, flyScreen, madeItScreen, poppedScreen } from './screens.ts';
import type { PopCause } from './screens.ts';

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

/** The kit's own tiles are all this game needs. */
const TILES = makeTileset();
/** A bird's hazard box: smaller than its drawing, so a near miss is a miss. */
const BIRD_W = 50;
const BIRD_H = 30;
/** A star is taken by touching this square around its centre. */
const STAR_BOX = 48;
/** After reaching the sky, the round ends this much later, while the balloons float away. */
const SKY_HOLD_MS = 1800;
/** How long a Puff's flame and a star's shine show. */
const FLAME_MS = 450;
const HAPPY_MS = 600;
const SCRAP_MS = 900;

type Phase = 'up' | 'popped' | 'made';
/** `sky`: the view reached the sky and the balloons are floating away. */
type Stage = 'playing' | 'sky' | 'break' | 'over';

interface Seat {
  player: Player;
  /** Totals from the rounds already played. */
  points: number;
  stars: number;
  summits: number;
  /** This round. */
  phase: Phase;
  roundPoints: number;
  roundStars: number;
  place: number;
  lastPuff: number;
  puffQueued: boolean;
  happyAt: number;
  /** Where a popped basket is tumbling, or a balloon that made it is rising. */
  drift: { x: number; y: number; vx: number; vy: number; spin: number } | null;
  scraps: Scrap[];
  poppedAt: number;
  /** Spreads the bobs apart. */
  bob: number;
}

interface Bird {
  id: string;
  x0: number;
  y0: number;
  min: number;
  max: number;
  dir: 1 | -1;
  speed: number;
  swoop: boolean;
  /** Which way it faces now, for drawing. */
  facing: 1 | -1;
}

interface Star {
  thing: Thing;
  takenAt: number | null;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    let round = resume?.round ?? 1;
    const seats = new Map<PlayerId, Seat>();
    ctx.players.forEach((player) => {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        stars: resume?.stars[player.id] ?? 0,
        summits: resume?.summits[player.id] ?? 0,
        phase: 'up',
        roundPoints: 0,
        roundStars: 0,
        place: 0,
        lastPuff: Number.NEGATIVE_INFINITY,
        puffQueued: false,
        happyAt: Number.NEGATIVE_INFINITY,
        drift: null,
        scraps: [],
        poppedAt: 0,
        bob: player.index * 1.7,
      });
    });

    let plan: ShaftPlan;
    let level: Level;
    let world: World;
    let cam: CameraState;
    let birds: Bird[] = [];
    let stars: Star[] = [];
    let sectionsDone = 0;
    /** The view's top when the round started, and where it stops for the sky. */
    let startTop = 0;
    let stopTop = 0;
    let stage: Stage = 'playing';
    let roundStart = 0;
    /** How many started this round: with one, there is nobody to wait for. */
    let roundSize = 0;
    let lastBumpSound = Number.NEGATIVE_INFINITY;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const upSeats = (): Seat[] => sorted().filter((s) => s.phase === 'up');
    const total = (s: Seat): number => s.points + s.roundPoints;
    const note = (s: Seat): number => colorIndex(s.player.color.id);
    const bodyOf = (s: Seat): Body | undefined => getBody(world, s.player.id);

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: total(s), out: s.phase === 'popped' })));
    };
    const patchScore = (s: Seat): void => {
      if (s.phase === 'up') ctx.controller.patch(s.player, STATE, { score: total(s) });
    };

    // --- Rounds ---

    /** Builds this round's shaft and world, and puts every balloon at cruising height over the pad. */
    const setUpRound = (): void => {
      plan = planShaft(round, seed);
      level = parseLevel(shaftSource(plan, round), TILES);
      world = createWorld(level, {
        seed: (seed + round * 7919) >>> 0 || 1,
        tuning: { gravity: 0, drag: 0, maxSpeed: 0, maxFall: 2400, bodyContact: 'soft' },
      });
      cam = createCamera(world, { mode: 'scroll', axis: 'y', dir: -1, speed: 0, accel: 0 });
      const view = cameraBounds(cam);
      startTop = view.y;
      stopTop = plan.finishY - FINISH_STOP_Y * (view.h / STAGE_HEIGHT);
      sectionsDone = 0;

      const list = sorted();
      const left = WALL_COLS * level.tile;
      const width = (COLS - 2 * WALL_COLS) * level.tile;
      list.forEach((s, i) => {
        s.phase = 'up';
        s.roundPoints = 0;
        s.roundStars = 0;
        s.place = 0;
        s.puffQueued = false;
        s.lastPuff = Number.NEGATIVE_INFINITY;
        s.drift = null;
        s.scraps = [];
        addBody(world, {
          id: s.player.id,
          x: left + ((i + 0.5) * width) / list.length,
          y: view.y + CRUISE_Y * (view.h / STAGE_HEIGHT),
          w: BODY_W,
          h: BODY_H,
          kind: 'other',
          control: 'free',
          tune: { gravity: 0 },
        });
      });

      birds = thingsOf(level, 'bird').map((thing) => makeBird(thing));
      stars = thingsOf(level, 'star').map((thing) => ({ thing, takenAt: null }));
    };

    /** A bird flies back and forth between the rock either side of it. */
    const makeBird = (thing: Thing): Bird => {
      const blocks = (col: number): boolean => {
        const kind = tileAt(world, col, thing.row).kind;
        return kind === 'solid' || kind === 'hazard';
      };
      let lo = thing.col;
      while (lo > 0 && !blocks(lo - 1)) lo--;
      let hi = thing.col;
      while (hi < level.cols - 1 && !blocks(hi + 1)) hi++;
      const tile = level.tile;
      const min = lo * tile + BIRD_W / 2 + 8;
      const max = (hi + 1) * tile - BIRD_W / 2 - 8;
      const dir: 1 | -1 = Number(thing.props.dir) < 0 ? -1 : 1;
      const id = `bird:${thing.id}`;
      addPlatform(world, {
        id,
        x: thing.x - BIRD_W / 2,
        y: thing.y - BIRD_H / 2,
        w: BIRD_W,
        h: BIRD_H,
        kind: 'none',
        hazard: true,
        look: 'none',
        tag: 'bird',
        speed: 6000,
        waitMs: 0,
        running: false,
      });
      return {
        id,
        x0: clamp(thing.x, min, max),
        y0: thing.y,
        min,
        max,
        dir,
        speed: BIRD_SPEED[tierAt(plan, thing.y) - 1]!,
        swoop: thing.props.swoop === true,
        facing: dir,
      };
    };

    const beginRound = (): void => {
      setUpRound();
      stage = 'playing';
      roundStart = ctx.time.now();
      roundSize = seats.size;
      ctx.checkpoint({
        round,
        seed,
        points: Object.fromEntries(sorted().map((s) => [s.player.id, s.points])),
        stars: Object.fromEntries(sorted().map((s) => [s.player.id, s.stars])),
        summits: Object.fromEntries(sorted().map((s) => [s.player.id, s.summits])),
      });
      for (const s of seats.values()) ctx.controller.set(s.player, flyScreen(total(s)));
      showScores();
    };

    const finishRound = (): void => {
      if (stage !== 'playing' && stage !== 'sky') return;
      stage = 'break';
      for (const s of seats.values()) {
        s.points += s.roundPoints;
        s.stars += s.roundStars;
        if (s.phase === 'made') s.summits += 1;
        s.roundPoints = 0;
        s.roundStars = 0;
      }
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
      if (stage === 'playing' && upSeats().length === 0) {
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

    // --- What happens to a balloon ---

    const pop = (s: Seat, cause: PopCause): void => {
      if (s.phase !== 'up') return;
      const now = ctx.time.now();
      const body = bodyOf(s);
      s.phase = 'popped';
      s.poppedAt = now;
      s.place = upSeats().length + 1;
      if (body) {
        s.drift = { x: body.x, y: body.y, vx: body.vx * 0.3, vy: -160, spin: 0 };
        s.scraps = Array.from({ length: 9 }, (_, i) => {
          const a = (i / 9) * TAU + ctx.random.float(-0.3, 0.3);
          const v = ctx.random.float(260, 520);
          return { x: body.x, y: body.y - 27, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, spin: ctx.random.float(-9, 9), size: ctx.random.float(9, 15) };
        });
        body.active = false;
      }
      ctx.audio.sfx('hit', { color: note(s) });
      ctx.time.after(220, () => {
        if (!dead) ctx.audio.sfx('eliminated', { color: note(s), gain: 0.8 });
      });
      ctx.controller.set(s.player, poppedScreen(s.place, cause, total(s)));
      ctx.controller.buzz(s.player, 'lose');
      ctx.hud.banner(`${s.player.name} popped`, { player: s.player, tone: 'bad', ms: 1500 });
      showScores();
    };

    /** The view has reached the sky: everyone still up has made it. */
    const reachSky = (): void => {
      stage = 'sky';
      cam.speed = 0;
      const made = upSeats();
      for (const s of made) {
        const body = bodyOf(s);
        s.phase = 'made';
        s.roundPoints += POINTS.sky;
        if (body) {
          s.drift = { x: body.x, y: body.y, vx: body.vx * 0.5, vy: Math.min(body.vy, -200), spin: 0 };
          body.active = false;
        }
        s.happyAt = ctx.time.now();
        ctx.controller.set(s.player, madeItScreen(total(s)));
        ctx.controller.buzz(s.player, 'win');
      }
      ctx.audio.sfx('goal');
      if (made.length === 1) ctx.hud.banner(`${made[0]!.player.name} made it`, { player: made[0]!.player, tone: 'good' });
      else ctx.hud.banner('Made it', { tone: 'good' });
      showScores();
      ctx.time.after(SKY_HOLD_MS, () => {
        if (!dead) finishRound();
      });
    };

    const takeStar = (s: Seat, star: Star): void => {
      star.takenAt = ctx.time.now();
      s.roundStars += 1;
      s.roundPoints += POINTS.star;
      s.happyAt = ctx.time.now();
      ctx.audio.sfx('pickup', { color: note(s) });
      ctx.controller.buzz(s.player, 'tap');
      patchScore(s);
      showScores();
    };

    /** Two balloons met: push them apart along the line between them. */
    const bump = (a: Body, b: Body): void => {
      const dx = b.x - a.x;
      const dy = (b.y - a.y) * 0.5;
      const len = Math.hypot(dx, dy) || 1;
      const nx = dx / len;
      const ny = dy / len;
      const { push, closing } = bumpPush(a, b, nx, ny);
      a.vx -= nx * push;
      a.vy -= ny * push * 0.5;
      b.vx += nx * push;
      b.vy += ny * push * 0.5;
      const now = ctx.time.now();
      if (closing >= BUMP_LOUD && now - lastBumpSound > 150) {
        lastBumpSound = now;
        ctx.audio.sfx('bounce', { gain: 0.6 });
      }
    };

    // --- Input and players ---

    ctx.input.on(PUFF, 'down', (player) => {
      const s = seats.get(player.id);
      const now = ctx.time.now();
      if (!s || s.phase !== 'up' || stage !== 'playing' || !canPuff(now, s.lastPuff)) return;
      s.lastPuff = now;
      s.puffQueued = true;
      ctx.audio.sfx('boost', { color: note(s), gain: 0.35 });
    });

    ctx.on('playerLeft', (player) => {
      const s = seats.get(player.id);
      if (!s) return;
      seats.delete(player.id);
      if (getBody(world, player.id)) removeBody(world, player.id);
      showScores();
      checkRoundEnd();
    });

    setUpRound();
    for (const s of seats.values()) ctx.controller.set(s.player, flyScreen(total(s)));

    // --- The frame ---

    /** Moves tumbling baskets, scraps and balloons rising into the sky. */
    const animate = (dt: number): void => {
      for (const s of seats.values()) {
        const d = s.drift;
        if (d && s.phase === 'popped') {
          d.vy = Math.min(d.vy + 2200 * dt, 1600);
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          d.spin += dt * 3 * Math.sign(d.vx || 1);
        } else if (d && s.phase === 'made') {
          d.vy = Math.max(d.vy - 900 * dt, -SKY_RISE * 1.6);
          d.vx *= Math.exp(-2 * dt);
          d.x += d.vx * dt;
          d.y += d.vy * dt;
        }
        for (const sc of s.scraps) {
          sc.vy += 900 * dt;
          sc.vx *= Math.exp(-1.5 * dt);
          sc.x += sc.vx * dt;
          sc.y += sc.vy * dt;
        }
      }
    };

    const expressionOf = (s: Seat, now: number): AvatarExpression => {
      if (!s.player.connected) return 'asleep';
      if (s.phase === 'popped') return 'hit';
      if (s.phase === 'made') return 'cheer';
      return now - s.happyAt < HAPPY_MS || now - s.lastPuff < HAPPY_MS ? 'happy' : 'idle';
    };

    return {
      start() {
        beginRound();
      },

      update(dt) {
        if (stage === 'over') return;
        animate(dt);
        if (stage !== 'playing') return;
        const now = ctx.time.now();
        const ms = now - roundStart;
        const ups = upSeats();
        cam.speed = paceAt(round, ms, roundSize >= 2 && ups.length === 1);
        const view = cameraBounds(cam);
        const k = view.h / STAGE_HEIGHT;

        for (const s of ups) {
          const body = bodyOf(s);
          if (!body) continue;
          const stick = ctx.input.axis(s.player, STEER).x;
          let v = floatVelocity({ vx: body.vx, vy: body.vy }, stick, (body.y - view.y) / k, cam.speed, now, s.bob, dt);
          if (s.puffQueued) {
            v = puffVelocity(v, stick);
            s.puffQueued = false;
          }
          body.vx = v.vx;
          body.vy = v.vy;
        }

        for (const bird of birds) {
          const at = birdAt(bird, ms);
          bird.facing = at.dir;
          const platform = getPlatform(world, bird.id);
          if (platform) aimPlatform(platform, at.x - BIRD_W / 2, at.y - BIRD_H / 2);
        }

        const events = stepWorld(world, STEP_MS);
        updateCamera(cam, world, [], STEP_MS);
        const floating = ups.map(bodyOf).filter((b): b is Body => b !== undefined && b.active);
        holdInView(cam, world, floating, { hold: true, margin: CEILING * k });

        for (const e of events) {
          if (e.type === 'hazard') {
            const s = seats.get(e.body);
            if (!s) continue;
            const by = e.platform ? getPlatform(world, e.platform) : undefined;
            pop(s, by?.tag === 'bird' ? 'bird' : 'spikes');
          } else if (e.type === 'touch') {
            const a = seats.get(e.a);
            const b = seats.get(e.b);
            if (a?.phase !== 'up' || b?.phase !== 'up') continue;
            const ba = bodyOf(a);
            const bb = bodyOf(b);
            if (ba && bb) bump(ba, bb);
          }
        }

        // The thorns along the bottom of the view.
        const after = cameraBounds(cam);
        const thornY = after.y + after.h - THORN_REACH * k;
        for (const s of upSeats()) {
          const body = bodyOf(s);
          if (body && body.y + body.h / 2 > thornY) pop(s, 'thorns');
        }

        // Stars: first to touch takes it.
        for (const star of stars) {
          if (star.takenAt !== null) continue;
          const r = thingRect(star.thing);
          const box = { x: r.x + (r.w - STAR_BOX) / 2, y: r.y + (r.h - STAR_BOX) / 2, w: STAR_BOX, h: STAR_BOX };
          const taker = upSeats().find((s) => {
            const body = bodyOf(s);
            return body !== undefined && overlaps(body, box);
          });
          if (taker) takeStar(taker, star);
        }

        // A section is climbed once cruising height passes its top: a point for everyone still up.
        const cruise = after.y + CRUISE_Y * k;
        while (sectionsDone < plan.sections.length && cruise < plan.sections[sectionsDone]!.top) {
          sectionsDone += 1;
          const scored = upSeats();
          for (const s of scored) {
            s.roundPoints += POINTS.section;
            patchScore(s);
          }
          if (scored.length > 0) {
            ctx.audio.sfx('score', { gain: 0.5 });
            showScores();
          }
        }

        checkRoundEnd();
        if (stage === 'playing' && after.y <= stopTop) reachSky();
      },

      render(g, alpha) {
        const t = ctx.theme;
        const now = ctx.time.now();
        const view = viewOf(cam, alpha);
        const x0 = WALL_COLS * level.tile;
        const x1 = (COLS - WALL_COLS) * level.tile;
        const rider = (s: Seat, cg: CanvasRenderingContext2D) => (x: number, y: number, size: number) =>
          ctx.drawAvatar(cg, s.player, x, y, size, { expression: expressionOf(s, now) });

        drawScene(g, ctx, world, view, alpha, {
          backdrop: 'sky',
          tags: false,
          under: (wg) => {
            for (const s of plan.sections.slice(0, -1)) drawSectionLine(wg, t, x0, x1, s.top);
            drawFinish(wg, t, x0, x1, plan.finishY, now / 300);
            for (const star of stars) {
              const r = thingRect(star.thing);
              const cx = r.x + r.w / 2;
              const cy = r.y + r.h / 2 + Math.sin(now / 400 + star.thing.col) * 4;
              if (star.takenAt === null) drawStar(wg, t, cx, cy, 24, Math.sin(now / 700 + star.thing.row) * 0.2);
              else if (now - star.takenAt < 300) {
                const f = (now - star.takenAt) / 300;
                wg.save();
                wg.globalAlpha = 1 - f;
                drawStar(wg, t, cx, cy - f * 40, 24 * (1 + f), f * 2);
                wg.restore();
              }
            }
            for (const p of world.state.platforms) {
              if (p.tag !== 'spikeball' && p.tag !== 'bird') continue;
              const cx = lerp(p.px, p.x, alpha) + p.w / 2;
              const cy = lerp(p.py, p.y, alpha) + p.h / 2;
              if (p.tag === 'spikeball') drawSpikeBall(wg, t, cx, cy, 32, now / 700);
              else drawBird(wg, t, cx, cy, birds.find((b) => b.id === p.id)?.facing ?? 1, now / 85);
            }
          },
          over: (wg) => {
            for (const s of sorted()) {
              for (const sc of s.scraps) {
                const f = (now - s.poppedAt) / SCRAP_MS;
                if (f < 1) drawScrap(wg, t, s.player.color, sc, sc.spin * (now - s.poppedAt) / 1000, 1 - f);
              }
              if (s.phase === 'popped' && s.drift) drawFalling(wg, t, s.drift.x, s.drift.y, s.drift.spin, rider(s, wg));
            }
            for (const s of sorted()) {
              if (s.phase === 'made' && s.drift) {
                drawBalloon(wg, t, s.player.color, s.drift.x, s.drift.y, rider(s, wg), { flame: 0.8 + 0.2 * Math.sin(now / 60) });
              } else if (s.phase === 'up') {
                const body = bodyOf(s);
                if (!body) continue;
                const flame = clamp(1 - (now - s.lastPuff) / FLAME_MS, 0, 1);
                drawBalloon(wg, t, s.player.color, lerp(body.px, body.x, alpha), lerp(body.py, body.y, alpha), rider(s, wg), { flame });
              }
            }
          },
        });

        // Stage coordinates: the thorns, the rail and the name tags.
        drawThorns(g, t, 0, STAGE_WIDTH, STAGE_HEIGHT - THORN_REACH, STAGE_HEIGHT, 0);
        const span = startTop - stopTop || 1;
        const bounds = cameraBounds(cam);
        const progress = clamp((startTop - bounds.y) / span, 0, 1);
        const ticks = plan.sections.map((s) => clamp((startTop + CRUISE_Y - s.top) / span, 0, 1));
        drawRail(g, t, STAGE_WIDTH - 144, 260, 960, ticks, progress);
        for (const s of sorted()) {
          if (s.phase !== 'up') continue;
          const body = bodyOf(s);
          if (!body) continue;
          const p = worldToStage(view.camera, view.viewport, { x: lerp(body.px, body.x, alpha), y: lerp(body.py, body.y, alpha) + BODY_H / 2 + 24 });
          ctx.hud.nameTag(g, s.player, p.x, p.y, { scale: 0.8 });
        }
      },

      destroy() {
        dead = true;
        seats.clear();
        birds = [];
        stars = [];
      },
    };
  },
});

// Swing Rush: a circus big top, side view. Hold Grab and a rope in your colour
// shoots to the ring above; let go to fly. Letting go on the forward upswing
// is a great release: a sparkle, a boost, and stars on the arcs it reaches.
// The camera scrolls on and speeds up; the net and the curtain each cost a
// heart. Last one swinging takes the round; three rounds, most points wins.
//
// The rules of a round live in run.ts on the platform kit; this file is the
// round loop, the phones, the score strip, sounds and the picture. Each round
// starts from a checkpoint holding its course seed, so a host refresh replays
// the same course with the earlier rounds' points kept; a round just finished
// is saved at once with the next one's seed, so a refresh in the break goes on
// to the next round (or the results) rather than replaying it.

import type { ControllerScreen } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { STEP_MS, lerp, visibleWorld, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawBackdrop, drawPlatforms, drawTiles, getPlatform, playArea, tileAt, viewOf } from '../_platform-kit/index.ts';
import type { Body, View } from '../_platform-kit/index.ts';
import {
  drawChain,
  drawCurtain,
  drawNet,
  drawPop,
  drawRing,
  drawRope,
  drawRoofCell,
  drawSparkle,
  drawStar,
  drawStreak,
  drawTentWall,
  drawWhiff,
} from './art.ts';
import { manifest } from './manifest.ts';
import {
  AVATAR_SIZE,
  AVATAR_SMALL,
  CURTAIN_WIDTH,
  HEARTS,
  ROOF_BOTTOM,
  ROUNDS,
  ROUND_LIMIT_MS,
  SMALL_FROM,
  STAR_POINTS,
  WIN_BONUS,
  bestOf,
  metres,
  placementsByPoints,
  roundResult,
  stripCell,
} from './rules.ts';
import { TRAIL_MS, bodyOf, createRun, removeAcrobat, ringById, stepRun, stillIn } from './run.ts';
import type { Acrobat, Run, RunEvent } from './run.ts';

export interface Saved {
  /** The round to play, from 1; past the last round, the results are next. */
  round: number;
  /** That round's course. */
  seed: number;
  /** Points from the rounds already played, by player id. */
  points: Record<PlayerId, number>;
  /** For the awards: great releases, and the longest flight in world units. */
  greats: Record<PlayerId, number>;
  longest: Record<PlayerId, number>;
}

interface Seat {
  player: Player;
  /** Banked from finished rounds. */
  points: number;
  greats: number;
  longest: number;
}

type Stage = 'swinging' | 'break' | 'over';

const BREAK_MS = 2600;
/** How long a sparkle and a star's pop last. */
const SPARKLE_MS = 450;
const POP_MS = 380;
/** A great release turns a somersault over this long. */
const FLIP_MS = 520;
/** An out acrobat tumbles down through the net for this long. */
const TUMBLE_MS = 1200;
/** Name tags: their size, and how far they sit from the avatar's head (or feet, near the strip). */
const TAG_SCALE = 0.8;
const TAG_GAP = 20;

interface Effect {
  kind: 'sparkle' | 'pop';
  id: PlayerId;
  x: number;
  y: number;
  /** Run time it started. */
  at: number;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    /** The course of the round to play next (or being played). */
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        greats: resume?.greats[player.id] ?? 0,
        longest: resume?.longest[player.id] ?? 0,
      });
    }
    const avatarSize = ctx.players.length >= SMALL_FROM ? AVATAR_SMALL : AVATAR_SIZE;
    /** Where the score strip ends, two rows deep from about 6 players: name tags keep below it. */
    const stripBottom = playArea({ players: ctx.players.length, cellWidth: stripCell(ctx.players.length) }).y;
    let run: Run;
    let stage: Stage = 'swinging';
    let startedWith = 0;
    let dead = false;
    let effects: Effect[] = [];

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const acrobatOf = (s: Seat): Acrobat | undefined => run.acrobats.get(s.player.id);
    /** Points so far: banked rounds plus this round's stars while it runs. */
    const total = (s: Seat): number => s.points + (stage === 'swinging' ? (acrobatOf(s)?.roundStars ?? 0) * STAR_POINTS : 0);
    const note = (p: Player): number => colorIndex(p.color.id);
    /** A sleeping phone counts as holding: they hang on rather than let go. */
    const holding = (id: PlayerId): boolean => {
      const s = seats.get(id);
      if (!s) return false;
      return !s.player.connected || ctx.input.held(s.player, 'grab');
    };

    // --- Phones ---

    const swingScreen = (s: Seat, a: Acrobat): ControllerScreen => ({
      template: 'tap',
      zone: { type: 'tap', id: 'grab', label: 'Grab' },
      status: { type: 'status', id: 'state', hearts: { filled: a.hearts, total: HEARTS }, score: total(s) },
    });
    const outScreen = (s: Seat, a: Acrobat): ControllerScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        title: 'Out',
        // Alone there is no place to tell.
        ...(seats.size > 1 ? { place: a.place } : {}),
        text: a.cause === 'curtain' ? 'Caught' : 'Fell',
        hearts: { filled: 0, total: HEARTS },
        score: total(s),
        tone: 'bad',
      },
    });
    const winScreen = (s: Seat): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', score: total(s), tone: 'good' },
    });
    /** All rounds played (a refresh in the last break): the points and the place, until the results. */
    const doneScreen = (s: Seat, place: number): ControllerScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        ...(seats.size > 1 ? { place } : {}),
        ...(seats.size > 1 && place === 1 ? { icon: 'crown' as const } : {}),
        score: s.points,
      },
    });

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((s) => {
          const a = acrobatOf(s);
          return { playerId: s.player.id, value: total(s), hearts: { filled: a?.hearts ?? 0, total: HEARTS }, out: a?.out ?? false };
        }),
      );
    };

    // --- Rounds ---

    /** Builds the round's course and lines everyone up; a resumed round gets its own course back. */
    const setUpRound = (): void => {
      run = createRun(
        seed,
        sorted().map((s) => s.player.id),
      );
      effects = [];
      for (const s of seats.values()) ctx.controller.set(s.player, swingScreen(s, acrobatOf(s)!));
    };

    /** The round to play next, its course and the banked points. */
    const save = (): void => {
      const list = sorted();
      ctx.checkpoint({
        round,
        seed,
        points: Object.fromEntries(list.map((s) => [s.player.id, s.points])),
        greats: Object.fromEntries(list.map((s) => [s.player.id, s.greats])),
        longest: Object.fromEntries(list.map((s) => [s.player.id, s.longest])),
      });
    };

    const beginRound = (): void => {
      stage = 'swinging';
      startedWith = run.acrobats.size;
      save();
      for (const s of sorted()) ctx.controller.set(s.player, swingScreen(s, acrobatOf(s)!));
      showScores();
    };

    const finishRound = (winners: PlayerId[]): void => {
      if (stage !== 'swinging') return;
      stage = 'break';
      run.calm = true;
      for (const s of seats.values()) {
        const a = acrobatOf(s);
        if (!a) continue;
        s.points += a.roundStars * STAR_POINTS;
        s.greats += a.greats;
        s.longest = Math.max(s.longest, a.longest);
      }
      for (const id of winners) {
        const s = seats.get(id);
        const a = run.acrobats.get(id);
        if (!s || !a) continue;
        s.points += WIN_BONUS;
        a.place = 1;
        ctx.controller.set(s.player, winScreen(s));
        ctx.controller.buzz(s.player, 'win');
      }
      showScores();
      ctx.audio.sfx('round-end');
      const first = seats.get(winners[0] ?? '');
      if (winners.length === 1 && first) ctx.hud.banner(`${first.player.name} wins`, { player: first.player, tone: 'good' });
      else if (winners.length > 1) ctx.hud.banner('Shared win', { tone: 'good' });
      else if (seats.size === 1) {
        const alone = [...seats.values()][0]!;
        const stars = [...run.acrobats.values()][0]?.stars.size ?? 0;
        ctx.hud.banner(stars === 1 ? '1 star' : `${stars} stars`, { player: alone.player });
      }
      // Saved before the break: a refresh now goes on to the next round, or to the results.
      round += 1;
      seed = ctx.random.int(1, 2 ** 31 - 1);
      save();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (round > ROUNDS) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (dead || stage !== 'break') return;
          setUpRound();
          beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'swinging') return;
      const winners = roundResult(
        [...run.acrobats.values()].map((a) => ({ id: a.id, out: a.out, outAt: a.outAt })),
        startedWith,
      );
      if (winners) finishRound(winners);
    };

    const finishGame = (): void => {
      stage = 'over';
      const list = sorted();
      const placements = placementsByPoints(list.map((s) => ({ id: s.player.id, points: s.points })));
      const awards = [];
      const timing = bestOf(list.map((s) => ({ s, value: s.greats })));
      if (timing) awards.push({ playerId: timing.s.player.id, title: 'Best timing', value: String(timing.value) });
      const flight = bestOf(list.map((s) => ({ s, value: metres(s.longest) })));
      if (flight) awards.push({ playerId: flight.s.player.id, title: 'Longest flight', value: `${flight.value} m` });
      ctx.end({ placements, awards });
    };

    // --- What happened ---

    const handle = (e: RunEvent): void => {
      const s = seats.get(e.id);
      if (!s) return;
      const p = s.player;
      const a = run.acrobats.get(e.id);
      const body = bodyOf(run, e.id);
      switch (e.type) {
        case 'grab':
          ctx.audio.sfx('tap', { color: note(p), gain: 0.35 });
          break;
        case 'letgo':
          if (!e.great) break;
          ctx.audio.sfx('boost', { color: note(p) });
          ctx.controller.buzz(p, 'tap');
          if (body) effects.push({ kind: 'sparkle', id: e.id, x: body.x, y: body.y, at: run.time });
          break;
        case 'star': {
          ctx.audio.sfx('pickup', { color: note(p), gain: 0.7 });
          ctx.controller.patch(p, 'state', { score: total(s) });
          const star = run.stars.find((st) => st.id === e.star);
          if (star) effects.push({ kind: 'pop', id: e.id, x: star.x, y: star.y, at: run.time });
          showScores();
          break;
        }
        case 'heart':
          ctx.audio.sfx('fall', { color: note(p) });
          ctx.controller.buzz(p, 'hit');
          if (a) ctx.controller.patch(p, 'state', { hearts: { filled: a.hearts, total: HEARTS } });
          showScores();
          break;
        case 'bounce':
          ctx.audio.sfx('bounce', { color: note(p), gain: 0.5 });
          break;
        case 'out':
          ctx.audio.sfx('eliminated', { color: note(p) });
          if (a) ctx.controller.set(p, outScreen(s, a));
          ctx.controller.buzz(p, 'lose');
          if (seats.size > 1) ctx.hud.banner(`${p.name} is out`, { player: p, tone: 'bad', ms: 1600 });
          showScores();
          break;
      }
    };

    ctx.on('playerLeft', (player) => {
      seats.delete(player.id);
      removeAcrobat(run, player.id);
      showScores();
      checkRoundEnd();
    });

    setUpRound();
    if (round > ROUNDS) {
      // A refresh in the last break: the game is played; the phones keep their places until the results.
      stage = 'over';
      let ahead = 0;
      for (const tier of placementsByPoints(sorted().map((s) => ({ id: s.player.id, points: s.points })))) {
        for (const id of tier) ctx.controller.set(seats.get(id)!.player, doneScreen(seats.get(id)!, ahead + 1));
        ahead += tier.length;
      }
      showScores();
    }

    // --- The picture ---

    /** Where the hands are: the top of the avatar, turned with it. */
    const hands = (x: number, y: number, turn: number): { x: number; y: number } => ({
      x: x + Math.sin(turn) * avatarSize * 0.4,
      y: y - Math.cos(turn) * avatarSize * 0.4,
    });

    const drawAcrobat = (g: CanvasRenderingContext2D, s: Seat, a: Acrobat, body: Body, alpha: number): void => {
      const now = run.time;
      const p = s.player;
      const x = lerp(body.px, body.x, alpha);
      const y = lerp(body.py, body.y, alpha);
      const ring = a.ring ? ringById(run, a.ring) : undefined;
      let turn: number;
      if (ring) {
        // Hanging: head towards the ring.
        turn = Math.atan2(ring.x - x, -(ring.y - y));
      } else if (body.ground) {
        turn = 0;
      } else {
        turn = Math.max(-0.45, Math.min(0.45, body.vx / 2600 + body.vy / 4000));
      }
      const flip = now - a.greatAt;
      if (flip >= 0 && flip < FLIP_MS && !ring) turn += (flip / FLIP_MS) * Math.PI * 2;
      if (ring) {
        const h = hands(x, y, turn);
        drawRope(g, p.color.base, p.color.dark, h.x, h.y, ring.x, ring.y);
      } else if (holding(p.id) && p.connected) {
        const h = hands(x, y, turn);
        drawWhiff(g, p.color.base, h.x, h.y, (now % 360) / 360);
      }
      const safe = now < a.safeUntil;
      const blink = safe && Math.floor((a.safeUntil - now) / 110) % 2 === 0 ? 0.35 : 1;
      const expression = !p.connected ? 'asleep' : now - a.hitAt < 500 ? 'hit' : now - a.greatAt < 700 ? 'happy' : 'idle';
      ctx.drawAvatar(g, p, x, y, avatarSize, { expression, rotation: turn, alpha: blink });
    };

    const drawTumble = (g: CanvasRenderingContext2D, s: Seat, a: Acrobat): void => {
      const k = (run.time - a.outAt) / 1000;
      if (k * 1000 > TUMBLE_MS) return;
      const x = a.outX + a.outVx * k;
      const y = a.outY - 500 * k + 1300 * k * k;
      ctx.drawAvatar(g, s.player, x, y, avatarSize, { expression: 'hit', rotation: k * 7, alpha: Math.max(0, 1 - (k * 1000) / TUMBLE_MS) });
    };

    /**
     * Each acrobat's name tag over its head, or under its feet when the tag
     * would reach up under the score strip (flying high, close to the roof).
     */
    const drawTags = (g: CanvasRenderingContext2D, view: View, alpha: number): void => {
      for (const s of sorted()) {
        const body = bodyOf(run, s.player.id);
        if (!body?.active) continue;
        const x = lerp(body.px, body.x, alpha);
        const y = lerp(body.py, body.y, alpha);
        const reach = avatarSize / 2 + TAG_GAP;
        let at = worldToStage(view.camera, view.viewport, { x, y: y - reach });
        if (at.y < stripBottom) at = worldToStage(view.camera, view.viewport, { x, y: y + reach });
        ctx.hud.nameTag(g, s.player, at.x, at.y, { scale: TAG_SCALE });
      }
    };

    /** The bottom of the roof above a point: where a ring's chain starts. */
    const roofAbove = (x: number, y: number): number => {
      const t = run.level.tile;
      const col = Math.floor(x / t);
      for (let row = Math.floor(y / t) - 1; row >= 0; row--) {
        if (tileAt(run.world, col, row).kind === 'solid') return (row + 1) * t;
      }
      return ROOF_BOTTOM;
    };

    return {
      start() {
        // A refresh in the last break comes back to a game already played.
        if (round > ROUNDS) finishGame();
        else beginRound();
      },

      update() {
        if (stage === 'over') return;
        for (const e of stepRun(run, holding, STEP_MS)) handle(e);
        effects = effects.filter((f) => run.time - f.at < Math.max(SPARKLE_MS, POP_MS));
        if (stage !== 'swinging') return;
        checkRoundEnd();
        if (stage === 'swinging' && run.time >= ROUND_LIMIT_MS) finishRound(startedWith > 1 ? stillIn(run).map((a) => a.id) : []);
      },

      render(g, alpha) {
        const t = ctx.theme;
        const view = viewOf(run.camera, alpha);
        const seen = visibleWorld(view.camera, view.viewport);
        const x0 = seen.x - 80;
        const x1 = seen.x + seen.w + 80;
        drawBackdrop(g, t, view, 'plain');
        drawTentWall(g, t, view.viewport, view.camera.x);
        const list = sorted();
        withCamera(g, view.camera, view.viewport, () => {
          // The knocked out tumble away behind the scenery.
          for (const s of list) {
            const a = acrobatOf(s);
            if (a?.out) drawTumble(g, s, a);
          }
          drawTiles(g, t, run.world, view, {
            drawTile: (gg, tile, col, row, rect) => {
              if (tile.tag === 'roof') drawRoofCell(gg, t, rect, col, tileAt(run.world, col, row + 1).kind !== 'solid');
            },
          });
          drawPlatforms(g, t, run.world, view, alpha);
          drawNet(g, t, x0, x1, seen.y + seen.h + 40);
          const held = new Set(list.map((s) => acrobatOf(s)?.ring).filter((r): r is string => !!r));
          for (const ring of run.rings) {
            let rx = ring.x;
            let ry = ring.y;
            if (ring.mover) {
              const p = getPlatform(run.world, ring.mover);
              if (p) {
                rx = lerp(p.px, p.x, alpha) + p.w / 2;
                ry = lerp(p.py, p.y, alpha) + p.h / 2;
              }
            }
            if (rx < x0 || rx > x1) continue;
            drawChain(g, t, rx, roofAbove(rx, ry), ry);
            drawRing(g, t, rx, ry, held.has(ring.id) ? 1 : 0);
          }
          const spin = run.time / 900;
          for (const star of run.stars) {
            if (star.x < x0 || star.x > x1) continue;
            drawStar(g, t, star.x, star.y + Math.sin(spin * 2 + star.x) * 4, 24, Math.sin(spin + star.x) * 0.25);
          }
        });
        // The curtain, under the acrobats: whoever it catches is seen being flicked out.
        const edge = worldToStage(view.camera, view.viewport, { x: lerp(run.curtainWas, run.curtain, alpha), y: 0 }).x;
        drawCurtain(g, t, view.viewport, edge, CURTAIN_WIDTH * view.camera.zoom, run.time);
        withCamera(g, view.camera, view.viewport, () => {
          for (const s of list) {
            const a = acrobatOf(s);
            if (!a || a.out || a.trail.length < 2) continue;
            const pts = a.trail.map((p) => ({ x: p.x - 16, y: p.y + 8, k: 1 - (run.time - p.at) / TRAIL_MS }));
            drawStreak(g, s.player.color.base, pts, 22);
          }
          for (const s of list) {
            const a = acrobatOf(s);
            const body = bodyOf(run, s.player.id);
            if (a && body && !a.out) drawAcrobat(g, s, a, body, alpha);
          }
          for (const f of effects) {
            const s = seats.get(f.id);
            if (!s) continue;
            if (f.kind === 'sparkle') drawSparkle(g, s.player.color.base, t.outline, f.x, f.y, (run.time - f.at) / SPARKLE_MS);
            else drawPop(g, s.player.color.base, f.x, f.y, (run.time - f.at) / POP_MS);
          }
        });
        drawTags(g, view, alpha);
      },

      destroy() {
        dead = true;
        seats.clear();
        effects = [];
      },
    };
  },
});

// Flip Run (DESIGN.md): everyone auto-runs along one corridor and taps to flip
// gravity between floor and ceiling. The screen scrolls on, faster and faster;
// sections of gaps, spikes, pillars and shutters come at the runners. Drop out
// of the corridor through a gap, or fall wholly behind the screen's left edge,
// and you're out. Spikes only knock you back. Each gate passed is a point; the
// last runner in wins the round and three more. Three rounds.
//
// The world (bodies, gravity, tiles, movers, the scrolling camera, drawing the
// level) is the platform kit's. This file adds the runners' pace, flips,
// spikes, the edge, gates, rounds and phones. Each round's start and end is a
// checkpoint with the next course's seed: a host refresh mid-round replays the
// same course, and one in the break keeps the round just played.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, approach, damp, lerp, visibleWorld, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Camera, Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  TILE,
  cameraBounds,
  createCamera,
  createWorld,
  drawBackdrop,
  drawPlatforms,
  drawTiles,
  gravityVector,
  removeBody,
  stepWorld,
  tileAt,
  updateCamera,
  viewOf,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, Dir, View, World } from '../_platform-kit/index.ts';
import { drawEdge, drawGate, drawPuff, drawSlab, drawStreak, drawWarn } from './art.ts';
import { placeTags } from './tags.ts';
import type { TagLayout } from './tags.ts';
import type { StreakPoint } from './art.ts';
import { buildCourse } from './course.ts';
import { manifest } from './manifest.ts';
import { WORLD_TUNING, addRunner, flipRunner, knockRunner, paceRunner } from './runner.ts';
import {
  AVATAR_SCALE,
  BREAK_MS,
  CEILING_Y,
  EDGE_X,
  FASTER_AT_S,
  FLOOR_Y,
  FRONT_X,
  GRAVITY,
  KNOCK_MS,
  ROUNDS,
  ROCK_ROWS,
  ROUND_LIMIT_S,
  ROWS,
  RUNNER_SIZE,
  SAFE_MS,
  SPEED_GAIN,
  START_SPEED,
  TOP_SPEED,
  VIEW_TOP,
  WARN,
  WIN_BONUS,
  awardsFor,
  knockSpeed,
  outWord,
  placementsByPoints,
  runSpeed,
  startOffsets,
} from './rules.ts';
import type { OutWhy } from './rules.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** That round's course seed. */
  seed: number;
  /** Points from the rounds already played, by player id. */
  points: Record<PlayerId, number>;
  /** For the awards. */
  gates: Record<PlayerId, number>;
  flips: Record<PlayerId, number>;
  closeCalls: Record<PlayerId, number>;
}

/**
 * Where the level is drawn: the whole width, one world unit to a pixel. Only
 * rock goes under the score strip: the open corridor (stage y 360 to 872) is
 * inside the kit's playArea for any count, with three-digit scores (tested).
 */
export const VIEWPORT: Readonly<Rect> = { x: 0, y: VIEW_TOP, w: STAGE_WIDTH, h: ROWS * TILE };
const AVATAR_SIZE = RUNNER_SIZE * AVATAR_SCALE;
/** A runner this deep in a gap, then back in the corridor, made a close call (deeper than a one-tile trench). */
const CLOSE_CALL_DEPTH = 1.5 * TILE;
/** How long a flip's streak lasts, and its width at the runner. */
const STREAK_MS = 320;
const STREAK_WIDTH = 26;
/** Runners this close on one surface are a bunch, fanned out behind its front so every colour shows. */
const BUNCH_X = 26;
const BUNCH_Y = 30;
const FAN_TOTAL = 48;
const FAN_STEP = 16;
/**
 * After a flip the avatar's feet move to the other face of its box at this
 * pace (px/s), no faster than the flip carries the box away, so its head never
 * pokes into the rock it just left.
 */
const LIFT_SPEED = 240;
/** Where an avatar's centre sits below its box's centre so its feet are on the face its gravity points to. */
function liftFor(body: Body): number {
  return gravityVector(body.gravity).y * (body.h / 2 - AVATAR_SIZE / 2);
}
/** A name tag moves to the other side of its runner after a flip: it fades in there as it fades out where it was, over this long (s). */
const TAG_SWAP_S = 0.15;
/** Name tags that would overlap stack this far apart, eased at this rate; this far off the head; at most this many steps out. */
const TAG_STEP = 36;
const TAG_EASE = 30;
const TAG_GAP = 26;
const TAG_STEPS_OUT = 4;
const TAG_SCALE = 0.8;
/** Its width before it is first measured; the layout (the SDK's tag is 1.5 times its 28 px text). */
const TAG_WIDTH_GUESS = 110;
const TAGS: TagLayout = {
  reach: AVATAR_SIZE / 2 + TAG_GAP,
  step: TAG_STEP,
  most: AVATAR_SIZE / 2 + TAG_GAP + TAG_STEPS_OUT * TAG_STEP,
  height: 28 * TAG_SCALE * 1.5,
  gapX: 4,
  gapY: 2,
  top: CEILING_Y + 4,
  bottom: FLOOR_Y - 4,
};
/** How long the puff lasts where a runner who left was. */
const PUFF_MS = 450;
/** "X is out" banners only once this few runners are left (with more, the strip and phone say it). */
const OUT_BANNERS_LEFT = 3;

type Stage = 'ready' | 'running' | 'break' | 'over';

interface Runner {
  player: Player;
  body: Body | null;
  out: boolean;
  outAt: number;
  why: OutWhy | null;
  /** Place in this round, given when out (or 1 for a win). */
  place: number;
  /** Where it was and how it moved when it went out: out runners are drawn tumbling away. */
  gone: { x: number; y: number; vx: number; vy: number; angle: number; gravity: Dir } | null;
  /** Game time until which spikes cannot touch it, and until which it is knocked back. */
  safeUntil: number;
  knockUntil: number;
  hitAt: number;
  /** The next gate it has to pass, and gates passed this round. */
  nextGate: number;
  roundGates: number;
  inGap: boolean;
  /** Drawn this far behind its box, eased; its place in its bunch and the bunch's size. */
  fan: number;
  rank: number;
  bunch: number;
  /** The avatar's centre below its box's (eased; see LIFT_SPEED). */
  lift: number;
  /** Which side its tag is on (-1 above, 1 below) and how much it shows: it fades in on a new side. */
  tagSide: number;
  tagAlpha: number;
  /** How far its tag's centre is from its avatar's (eased), and its width once drawn. */
  tagReach: number;
  tagWidth: number;
  /** Its tag where it was before it changed sides, fading out. */
  tagWas: { side: number; reach: number; alpha: number } | null;
  /** Where it has been while in the air, newest first, for the streak. */
  trail: { x: number; y: number; time: number }[];
  /** Totals from the rounds already played. */
  points: number;
  gates: number;
  flips: number;
  closeCalls: number;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const runners = new Map<PlayerId, Runner>();
    ctx.players.forEach((player) => {
      runners.set(player.id, {
        player,
        body: null,
        out: false,
        outAt: 0,
        why: null,
        place: 0,
        gone: null,
        safeUntil: 0,
        knockUntil: 0,
        hitAt: -1e9,
        nextGate: 0,
        roundGates: 0,
        inGap: false,
        fan: 0,
        rank: 0,
        bunch: 1,
        lift: 0,
        tagSide: -1,
        tagAlpha: 1,
        tagReach: AVATAR_SIZE / 2 + TAG_GAP,
        tagWidth: TAG_WIDTH_GUESS,
        tagWas: null,
        trail: [],
        points: resume?.points[player.id] ?? 0,
        gates: resume?.gates[player.id] ?? 0,
        flips: resume?.flips[player.id] ?? 0,
        closeCalls: resume?.closeCalls[player.id] ?? 0,
      });
    });

    let world: World;
    let cam: CameraState;
    let gates: number[] = [];
    /** Where runners who left were, for their puffs (world units). */
    let puffs: { x: number; y: number; at: number; color: string }[] = [];
    let gateLit: boolean[] = [];
    /** The round whose course is built and waiting. */
    let builtRound = 0;
    let stage: Stage = 'ready';
    let roundStart = 0;
    let roundSize = 0;
    let fasterShown = 0;
    /** Runners that went out this step: they share a place, given once the step is done. */
    let goneThisStep: Runner[] = [];
    let dead = false;

    const sorted = (): Runner[] => [...runners.values()].sort((a, b) => a.player.index - b.player.index);
    const runningNow = (): Runner[] => [...runners.values()].filter((r) => !r.out);
    const total = (r: Runner): number => r.points + r.roundGates;
    const note = (r: Runner): number => colorIndex(r.player.color.id);

    // --- Phones ---

    const runScreen = (r: Runner): ControllerScreen => ({
      template: 'tap',
      zone: { type: 'tap', id: 'flip', label: 'Flip' },
      status: { type: 'status', id: 'state', score: total(r) },
    });
    const outScreen = (r: Runner): ControllerScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        title: 'Out',
        text: outWord(r.why ?? 'edge'),
        ...(roundSize > 1 ? { place: r.place } : {}),
        score: total(r),
        tone: 'bad',
      },
    });
    const winScreen = (r: Runner): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', score: total(r), tone: 'good' },
    });

    /** Playing alone, still running when the round's time ran out: a score run has no winner. */
    const timeScreen = (r: Runner): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'clock', title: 'Time', score: total(r) },
    });

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((r) => ({ playerId: r.player.id, value: total(r), out: r.out })));
    };

    // --- The screen ---

    /** World x at the screen's left edge, now. */
    const screenLeft = (): number => cameraBounds(cam).x;
    const stageX = (worldX: number): number => VIEWPORT.x + (worldX - screenLeft()) * cam.zoom;

    // --- Rounds ---

    /** Builds the round's course and world, and lines the runners up on the floor in seat order. */
    const setUpRound = (): void => {
      const course = buildCourse(seed);
      gates = course.gates;
      gateLit = gates.map(() => false);
      world = createWorld(course.level, { seed, tuning: WORLD_TUNING });
      cam = createCamera(world, {
        mode: 'scroll',
        axis: 'x',
        dir: 1,
        speed: START_SPEED,
        accel: SPEED_GAIN,
        maxSpeed: TOP_SPEED,
        lead: 0.95,
        viewport: { ...VIEWPORT },
        zoom: 1,
      });
      const list = sorted();
      const offsets = startOffsets(list.length);
      list.forEach((r, i) => {
        // The camera starts with the level's left end at the screen's left edge.
        const x = FRONT_X - VIEWPORT.x - offsets[i]!;
        r.body = addRunner(world, r.player.id, x, 'floor');
        r.out = false;
        r.outAt = 0;
        r.why = null;
        r.place = 0;
        r.gone = null;
        r.safeUntil = 0;
        r.knockUntil = 0;
        r.hitAt = -1e9;
        r.nextGate = 0;
        r.roundGates = 0;
        r.inGap = false;
        r.fan = 0;
        r.rank = 0;
        r.bunch = 1;
        r.lift = liftFor(r.body!);
        r.tagSide = -gravityVector(r.body!.gravity).y;
        r.tagAlpha = 1;
        r.tagReach = AVATAR_SIZE / 2 + TAG_GAP;
        r.tagWas = null;
        r.trail = [];
      });
      builtRound = round;
    };

    /** The resume point: the round to play next (past ROUNDS once the last is over), its seed, and the totals. */
    const save = (): void => {
      const list = sorted();
      ctx.checkpoint({
        round,
        seed,
        points: Object.fromEntries(list.map((r) => [r.player.id, r.points])),
        gates: Object.fromEntries(list.map((r) => [r.player.id, r.gates])),
        flips: Object.fromEntries(list.map((r) => [r.player.id, r.flips])),
        closeCalls: Object.fromEntries(list.map((r) => [r.player.id, r.closeCalls])),
      });
    };

    const beginRound = (): void => {
      if (builtRound !== round) setUpRound();
      stage = 'running';
      roundStart = ctx.time.now();
      roundSize = runners.size;
      fasterShown = 0;
      goneThisStep = [];
      save();
      for (const r of runners.values()) ctx.controller.set(r.player, runScreen(r));
      showScores();
    };

    /**
     * Ends the round. `winners` is empty when one runner was playing alone: a
     * score run, so no win points, whether they went out or the time ran out.
     */
    const finishRound = (winners: Runner[]): void => {
      if (stage !== 'running') return;
      stage = 'break';
      const alone = roundSize <= 1 ? [...runners.values()][0] : undefined;
      const soloGates = alone?.roundGates ?? 0;
      const timeUp = !!alone && !alone.out;
      for (const r of runners.values()) {
        const won = winners.includes(r);
        r.points += r.roundGates + (won ? WIN_BONUS : 0);
        r.gates += r.roundGates;
        r.roundGates = 0;
        if (won) {
          r.place = 1;
          ctx.controller.set(r.player, winScreen(r));
          ctx.controller.buzz(r.player, 'win');
        }
      }
      if (alone && timeUp) ctx.controller.set(alone.player, timeScreen(alone));
      showScores();
      ctx.audio.sfx('round-end');
      if (winners.length === 1) ctx.hud.banner(`${winners[0]!.player.name} wins`, { player: winners[0]!.player, tone: 'good' });
      else if (winners.length > 1) ctx.hud.banner('Shared win', { tone: 'good' });
      else if (alone && timeUp) ctx.hud.banner('Time', { player: alone.player });
      else if (alone) ctx.hud.banner(soloGates === 1 ? '1 gate' : `${soloGates} gates`, { player: alone.player });
      // Saved now, so a refresh in the break keeps this round's points and goes on to the next.
      round += 1;
      seed = ctx.random.int(1, 2 ** 31 - 1);
      save();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (round > ROUNDS) {
          finishGame();
          return;
        }
        // The card's own timer runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'running') return;
      const left = runningNow();
      if (roundSize <= 1) {
        if (left.length === 0) finishRound([]);
      } else if (left.length === 0) {
        // The last ones went out together: they share the win.
        const last = Math.max(...[...runners.values()].map((r) => r.outAt));
        finishRound([...runners.values()].filter((r) => r.outAt === last));
      } else if (left.length === 1) {
        finishRound(left);
      }
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const list = sorted();
      ctx.end({
        placements: placementsByPoints(list.map((r) => ({ id: r.player.id, points: r.points, seat: r.player.index }))),
        awards: awardsFor(list.map((r) => ({ id: r.player.id, seat: r.player.index, gates: r.gates, flips: r.flips, closeCalls: r.closeCalls }))),
      });
    };

    // --- Hits and outs ---

    const knockOut = (r: Runner, why: OutWhy): void => {
      if (r.out || !r.body) return;
      const b = r.body;
      r.out = true;
      r.outAt = ctx.time.now();
      r.why = why;
      r.gone = { x: b.x, y: b.y, vx: b.vx, vy: b.vy, angle: b.angle, gravity: b.gravity };
      b.active = false;
      ctx.audio.sfx(why === 'fell' ? 'fall' : 'eliminated', { color: note(r) });
      ctx.controller.buzz(r.player, 'lose');
      goneThisStep.push(r);
    };

    /** After a step: everyone who went out in it shares the place below the runners left. */
    const settleOuts = (): void => {
      if (goneThisStep.length === 0) return;
      const left = runningNow().length;
      for (const r of goneThisStep) {
        r.place = left + 1;
        ctx.controller.set(r.player, outScreen(r));
        // Early outs in a big race show on the score strip and the phone; the closing ones get a banner too.
        if (runners.size > 1 && left <= OUT_BANNERS_LEFT) ctx.hud.banner(`${r.player.name} is out`, { player: r.player, tone: 'bad', ms: 1600 });
      }
      goneThisStep = [];
      showScores();
    };

    const spike = (r: Runner): void => {
      const now = ctx.time.now();
      if (r.out || !r.body || now < r.safeUntil) return;
      r.safeUntil = now + SAFE_MS;
      r.knockUntil = now + KNOCK_MS;
      r.hitAt = now;
      // A little hop off the spikes, going backwards against the screen.
      knockRunner(r.body, knockSpeed(cam.speed));
      ctx.audio.sfx('hit', { color: note(r) });
      ctx.controller.buzz(r.player, 'hit');
    };

    // --- Input and players ---

    ctx.input.on('flip', 'down', (player) => {
      const r = runners.get(player.id);
      if (!r || r.out || !r.body || stage !== 'running') return;
      flipRunner(r.body);
      r.flips += 1;
      ctx.audio.sfx('jump', { color: note(r), gain: 0.5 });
    });

    ctx.on('playerLeft', (player) => {
      const r = runners.get(player.id);
      if (!r) return;
      if (r.body) {
        if (!r.out) puffs.push({ x: r.body.x + r.fan, y: r.body.y + r.lift, at: ctx.time.now(), color: r.player.color.base });
        removeBody(world, r.body.id);
      }
      runners.delete(player.id);
      goneThisStep = goneThisStep.filter((g) => g !== r);
      showScores();
      checkRoundEnd();
    });

    setUpRound();

    // --- Each step ---

    /** Sets each runner's pace for this step: catching up, keeping up, or knocked back. */
    const pace = (now: number): void => {
      for (const r of runners.values()) {
        const b = r.body;
        if (r.out || !b) continue;
        paceRunner(b, now < r.knockUntil ? knockSpeed(cam.speed) : runSpeed(cam.speed, stageX(b.x)));
      }
    };

    /** Points for gates passed, a light on each gate the first time. */
    const passGates = (): void => {
      let changed = false;
      for (const r of runners.values()) {
        const b = r.body;
        if (r.out || !b) continue;
        while (r.nextGate < gates.length && b.x - b.w / 2 > gates[r.nextGate]!) {
          if (!gateLit[r.nextGate]) {
            gateLit[r.nextGate] = true;
            ctx.audio.sfx('score', { gain: 0.4 });
          }
          r.nextGate += 1;
          r.roundGates += 1;
          changed = true;
          ctx.controller.patch(r.player, 'state', { score: total(r) });
        }
      }
      if (changed) showScores();
    };

    /** Deep in a gap, then back in the corridor: a close call. */
    const watchGaps = (): void => {
      for (const r of runners.values()) {
        const b = r.body;
        if (r.out || !b) continue;
        const deep = b.y + b.h / 2 > FLOOR_Y + CLOSE_CALL_DEPTH || b.y - b.h / 2 < CEILING_Y - CLOSE_CALL_DEPTH;
        const inside = b.y + b.h / 2 <= FLOOR_Y + 1 && b.y - b.h / 2 >= CEILING_Y - 1;
        if (deep) r.inGap = true;
        else if (inside && r.inGap) {
          r.inGap = false;
          r.closeCalls += 1;
        }
      }
    };

    /** Who is bunched with whom, and the fan and trail each is drawn with. */
    const arrange = (now: number, dt: number): void => {
      const live = sorted().filter((r) => !r.out && r.body);
      for (const r of live) {
        const b = r.body!;
        const mates = live.filter((o) => o.body!.gravity === b.gravity && Math.abs(o.body!.x - b.x) < BUNCH_X && Math.abs(o.body!.y - b.y) < BUNCH_Y);
        r.rank = mates.indexOf(r);
        r.bunch = mates.length;
        const step = mates.length > 1 ? Math.min(FAN_STEP, FAN_TOTAL / (mates.length - 1)) : 0;
        r.fan = damp(r.fan, -r.rank * step, 10, dt);
        r.lift = approach(r.lift, liftFor(b), LIFT_SPEED * dt);
        if (!b.ground) r.trail.unshift({ x: b.x, y: b.y, time: now });
        while (r.trail.length > 0 && now - r.trail[r.trail.length - 1]!.time > STREAK_MS) r.trail.pop();
      }
      layTags(live, dt);
    };

    /**
     * Name tags: front runners' first, each off its head (away from its
     * surface), pushed a step further out while it would cover one already
     * placed, kept in the corridor and near its runner (see tags.ts). A tag
     * changing sides fades in on the new side as it fades out on the old.
     */
    const layTags = (live: Runner[], dt: number): void => {
      const order = live.slice().sort((a, b) => b.body!.x - a.body!.x || a.player.index - b.player.index);
      const spots = order.map((r) => ({ x: r.body!.x + r.fan, centre: r.body!.y + r.lift, side: -gravityVector(r.body!.gravity).y, width: r.tagWidth }));
      const places = placeTags(spots, TAGS);
      const fade = dt / TAG_SWAP_S;
      order.forEach((r, i) => {
        const place = places[i]!;
        if (place.side !== r.tagSide) {
          r.tagWas = { side: r.tagSide, reach: r.tagReach, alpha: Math.max(r.tagAlpha, r.tagWas?.alpha ?? 0) };
          r.tagSide = place.side;
          r.tagReach = place.reach;
          r.tagAlpha = 0;
        }
        r.tagAlpha = approach(r.tagAlpha, 1, fade);
        r.tagReach = damp(r.tagReach, place.reach, TAG_EASE, dt);
        if (r.tagWas) {
          r.tagWas.alpha = approach(r.tagWas.alpha, 0, fade);
          if (r.tagWas.alpha <= 0) r.tagWas = null;
        }
      });
    };

    /** Out runners: down (or up) and away through their gap, or swallowed by the edge. */
    const tumble = (dt: number): void => {
      for (const r of runners.values()) {
        const g = r.gone;
        if (!g) continue;
        if (r.why === 'fell') {
          g.vy += gravityVector(g.gravity).y * GRAVITY * dt;
          g.x += g.vx * dt;
          g.y += g.vy * dt;
        } else {
          g.x -= 160 * dt;
        }
      }
    };

    // --- Drawing ---

    const drawRunner = (g: CanvasRenderingContext2D, r: Runner, alpha: number, now: number): void => {
      const b = r.body;
      if (!b) return;
      const down = gravityVector(b.gravity);
      const x = lerp(b.px, b.x, alpha) + r.fan;
      const grounded = b.ground;
      const landed = world.state.time - b.landedAt;
      const squash = landed >= 0 && landed < 140 ? Math.min(1, b.landSpeed / 1400) * (1 - landed / 140) : 0;
      const scaleY = 1 - squash * 0.2;
      // Feet on the box's floor (the side its gravity points to), bobbing a little as it runs.
      const bob = grounded ? Math.abs(Math.sin(now / 90 + r.player.index)) * 4 : 0;
      const y = lerp(b.py, b.y, alpha) + r.lift + down.y * ((AVATAR_SIZE * (1 - scaleY)) / 2 + bob);
      const sx = stageX(x);
      if (sx < EDGE_X + WARN) drawWarn(g, ctx.theme, x, y, AVATAR_SIZE * 0.62, 1 - (sx - EDGE_X) / WARN, now);
      const safe = now < r.safeUntil;
      const blink = safe && Math.floor((r.safeUntil - now) / 110) % 2 === 0 ? 0.4 : 1;
      const expression = !r.player.connected ? 'asleep' : now - r.hitAt < 500 ? 'hit' : !grounded ? 'happy' : 'idle';
      ctx.drawAvatar(g, r.player, x, y, AVATAR_SIZE, {
        expression,
        rotation: b.angle + (grounded ? Math.sin(now / 90 + r.player.index) * 0.06 : 0),
        flip: b.gravity === 'up',
        scaleX: 1 + squash * 0.14,
        scaleY,
        alpha: blink,
      });
    };

    /**
     * The void behind gaps in the floor and ceiling (the cave backdrop is only
     * the corridor's): a column with no rock, out to the edge of the view, so a
     * gap opens onto nothing. A notch in the rock is still corridor. World coordinates.
     */
    const drawGaps = (g: CanvasRenderingContext2D, view: View): void => {
      const seen = visibleWorld(view.camera, view.viewport);
      const c0 = Math.max(0, Math.floor(seen.x / TILE));
      const c1 = Math.min(world.level.cols - 1, Math.floor((seen.x + seen.w) / TILE));
      const empty = (col: number, row: number): boolean => tileAt(world, col, row).kind === 'empty';
      g.fillStyle = ctx.theme['world-void'];
      for (const [first, outer, inner] of [
        [0, Math.min(seen.y, 0), CEILING_Y],
        [ROWS - ROCK_ROWS, FLOOR_Y, Math.max(seen.y + seen.h, ROWS * TILE)],
      ] as const) {
        for (let col = c0; col <= c1; col++) {
          const rows = Array.from({ length: ROCK_ROWS }, (_, i) => first + i);
          if (rows.every((row) => empty(col, row))) g.fillRect(col * TILE - 0.5, outer, TILE + 1, inner - outer);
        }
      }
    };

    const drawGone = (g: CanvasRenderingContext2D, r: Runner, now: number): void => {
      const gone = r.gone;
      if (!gone) return;
      const age = now - r.outAt;
      const fade = r.why === 'edge' ? Math.max(0, 1 - age / 700) : 1;
      if (fade <= 0 || age > 2500) return;
      ctx.drawAvatar(g, r.player, gone.x, gone.y, AVATAR_SIZE, {
        expression: 'hit',
        rotation: gone.angle + age / 180,
        flip: gone.gravity === 'up',
        alpha: fade,
      });
    };

    /** A name tag's width as the SDK draws it at TAG_SCALE. */
    const measureTag = (g: CanvasRenderingContext2D, name: string): number => {
      const size = 28 * TAG_SCALE;
      g.save();
      g.font = `${ctx.theme['weight-display']} ${size}px ${ctx.theme['font-display']}`;
      const width = g.measureText(name).width + size * 1.1;
      g.restore();
      return width;
    };

    /**
     * Each tag off its head (away from its surface), where layTags has eased
     * it, unless runners crossing each other faster than that would make it
     * cover a tag nearer the front: then it moves to the nearest clear place.
     */
    const drawTags = (g: CanvasRenderingContext2D, alpha: number, camera: Camera, viewport: Rect): void => {
      const live = sorted().filter((r) => !r.out && r.body);
      const at = (r: Runner): { x: number; y: number } => ({ x: lerp(r.body!.px, r.body!.x, alpha) + r.fan, y: lerp(r.body!.py, r.body!.y, alpha) + r.lift });
      const order = live.map((r) => ({ r, ...at(r) })).sort((a, b) => b.x - a.x || a.r.player.index - b.r.player.index);
      const places = placeTags(
        order.map((o) => ({ x: o.x, centre: o.y, side: o.r.tagSide, width: o.r.tagWidth, reach: o.r.tagReach })),
        TAGS,
      );
      // Tags fading out where they were, under the rest.
      for (const { r, x, y } of order) {
        const was = r.tagWas;
        if (!was || was.alpha <= 0.05) continue;
        const spot = worldToStage(camera, viewport, { x, y: y + was.side * was.reach });
        ctx.hud.nameTag(g, r.player, spot.x, spot.y, { scale: TAG_SCALE, alpha: was.alpha });
      }
      order.forEach(({ r, x, y }, i) => {
        const place = places[i]!;
        const spot = worldToStage(camera, viewport, { x, y: y + place.side * place.reach });
        if (r.tagAlpha > 0.05) ctx.hud.nameTag(g, r.player, spot.x, spot.y, { scale: TAG_SCALE, alpha: r.tagAlpha });
        if (r.tagWidth === TAG_WIDTH_GUESS) r.tagWidth = measureTag(g, r.player.name);
      });
    };

    return {
      start() {
        // A refresh in the last break comes back to a game already played out.
        if (round > ROUNDS) finishGame();
        else beginRound();
      },

      update(dt) {
        if (stage === 'over') return;
        tumble(dt);
        if (stage !== 'running') return;
        const now = ctx.time.now();
        const t = (now - roundStart) / 1000;

        pace(now);
        for (const e of stepWorld(world, STEP_MS)) {
          const r = 'body' in e ? runners.get(e.body) : undefined;
          if (!r) continue;
          if (e.type === 'hazard' && e.cell) spike(r);
          else if (e.type === 'out' && (e.side === 'top' || e.side === 'bottom')) knockOut(r, 'fell');
        }
        updateCamera(cam, world, [], STEP_MS);

        for (const r of runners.values()) {
          const b = r.body;
          if (r.out || !b) continue;
          // Still on spikes once the safe time is over: another knock.
          if (b.hazard && now >= r.safeUntil) spike(r);
          // Wholly behind the left edge.
          if (stageX(b.x + b.w / 2) < EDGE_X) knockOut(r, 'edge');
        }
        settleOuts();
        passGates();
        watchGaps();
        arrange(now, dt);

        while (fasterShown < FASTER_AT_S.length && t >= FASTER_AT_S[fasterShown]!) {
          fasterShown += 1;
          ctx.hud.banner('Faster', { tone: 'warn', ms: 1400 });
          ctx.audio.sfx('boost');
        }

        checkRoundEnd();
        if (stage === 'running' && t >= ROUND_LIMIT_S) finishRound(roundSize <= 1 ? [] : runningNow());
      },

      render(g, alpha) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-void'];
        g.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
        const view = viewOf(cam, alpha);
        drawBackdrop(g, t, view, 'cave');
        const left = view.camera.x - view.viewport.w / 2 / view.camera.zoom;
        const right = left + view.viewport.w / view.camera.zoom;
        withCamera(g, view.camera, view.viewport, () => {
          drawGaps(g, view);
          drawTiles(g, t, world, view);
          drawPlatforms(g, t, world, view, alpha);
          for (const p of world.state.platforms) {
            if (p.tag !== 'slab' || p.x + p.w < left - 60 || p.x > right + 60) continue;
            const ys = p.stops.map((s) => s.y);
            drawSlab(g, t, lerp(p.px, p.x, alpha), lerp(p.py, p.y, alpha), p.w, p.h, Math.min(...ys), Math.max(...ys) + p.h);
          }
          gates.forEach((x, i) => {
            if (x > left - 60 && x < right + 60) drawGate(g, t, x, CEILING_Y, FLOOR_Y, gateLit[i]!);
          });
          const list = sorted();
          for (const r of list) {
            if (r.out || r.trail.length < 2 || !r.body) continue;
            const points: StreakPoint[] = r.trail.map((p) => ({ x: p.x + r.fan, y: p.y, k: 1 - (now - p.time) / STREAK_MS }));
            drawStreak(g, points, r.player.color.base, STREAK_WIDTH);
          }
          for (const r of list) if (r.out) drawGone(g, r, now);
          puffs = puffs.filter((p) => now - p.at < PUFF_MS);
          for (const p of puffs) drawPuff(g, t, p.x, p.y, (now - p.at) / PUFF_MS, p.color);
          // Back of each bunch first, so its front runner is on top.
          const live = list.filter((r) => !r.out).sort((a, b) => b.rank - a.rank || a.player.index - b.player.index);
          for (const r of live) drawRunner(g, r, alpha, now);
        });
        drawEdge(g, t, EDGE_X, view.viewport.y, view.viewport.h, now);
        drawTags(g, alpha, view.camera, view.viewport);
      },

      destroy() {
        dead = true;
        runners.clear();
        gates = [];
      },
    };
  },
});

// Flip Run (DESIGN.md): everyone auto-runs along one corridor and taps to flip
// gravity between floor and ceiling. The screen scrolls on, faster and faster;
// sections of gaps, spikes, pillars and shutters come at the runners. Drop out
// of the corridor through a gap, or fall wholly behind the screen's left edge,
// and you're out. Spikes only knock you back. Each gate passed is a point; the
// last runner in wins the round and three more. Three rounds.
//
// The world (bodies, gravity, tiles, movers, the scrolling camera, drawing the
// level) is the platform kit's. This file adds the runners' pace, flips,
// spikes, the edge, gates, rounds and phones. A round starts from a checkpoint
// with its course's seed, so a host refresh replays the same course.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, damp, lerp, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Camera, Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  TILE,
  addBody,
  cameraBounds,
  createCamera,
  createWorld,
  drawBackdrop,
  drawPlatforms,
  drawTiles,
  flipGravity,
  gravityVector,
  launch,
  removeBody,
  stepWorld,
  updateCamera,
  viewOf,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, Dir, World } from '../_platform-kit/index.ts';
import { drawEdge, drawGate, drawStreak, drawWarn } from './art.ts';
import type { StreakPoint } from './art.ts';
import { buildCourse } from './course.ts';
import { manifest } from './manifest.ts';
import {
  AVATAR_SCALE,
  BREAK_MS,
  CEILING_Y,
  EDGE_X,
  FASTER_AT_S,
  FLIP_KICK,
  FLOOR_Y,
  FRONT_X,
  GRAVITY,
  KNOCK_HOP,
  KNOCK_MS,
  MAX_FALL,
  ROUNDS,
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

/** Where the level is drawn: the whole width, under the score strip, one world unit to a pixel. */
export const VIEWPORT: Readonly<Rect> = { x: 0, y: VIEW_TOP, w: STAGE_WIDTH, h: ROWS * TILE };
const AVATAR_SIZE = RUNNER_SIZE * AVATAR_SCALE;
/** The avatar is drawn this far off the box's centre, away from its gravity, so its feet meet the surface. */
const AVATAR_LIFT = 8;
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
/** Name tags in a bunch stack this far apart. */
const TAG_STEP = 36;
const TAG_SCALE = 0.8;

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
      world = createWorld(course.level, {
        seed,
        tuning: {
          gravity: GRAVITY,
          fallGravity: 1,
          maxFall: MAX_FALL,
          jumpSpeed: 0,
          coyoteMs: 0,
          jumpBufferMs: 0,
          runSpeed: START_SPEED,
          runAccel: 6000,
          runDecel: 6000,
          airAccel: 6000,
          airDecel: 6000,
          stepUp: 16,
          bodyContact: 'none',
        },
      });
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
        r.body = addBody(world, { id: r.player.id, x, y: FLOOR_Y - RUNNER_SIZE / 2, w: RUNNER_SIZE, h: RUNNER_SIZE, gravity: 'down', facing: 1 });
        r.body.move = 1;
        r.body.tune = { runSpeed: START_SPEED };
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
        r.trail = [];
      });
      builtRound = round;
    };

    const beginRound = (): void => {
      if (builtRound !== round) setUpRound();
      stage = 'running';
      roundStart = ctx.time.now();
      roundSize = runners.size;
      fasterShown = 0;
      goneThisStep = [];
      const list = sorted();
      ctx.checkpoint({
        round,
        seed,
        points: Object.fromEntries(list.map((r) => [r.player.id, r.points])),
        gates: Object.fromEntries(list.map((r) => [r.player.id, r.gates])),
        flips: Object.fromEntries(list.map((r) => [r.player.id, r.flips])),
        closeCalls: Object.fromEntries(list.map((r) => [r.player.id, r.closeCalls])),
      });
      for (const r of runners.values()) ctx.controller.set(r.player, runScreen(r));
      showScores();
    };

    /** Ends the round. `winners` is empty when one runner was playing alone. */
    const finishRound = (winners: Runner[]): void => {
      if (stage !== 'running') return;
      stage = 'break';
      const alone = roundSize <= 1 ? [...runners.values()][0] : undefined;
      const soloGates = alone?.roundGates ?? 0;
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
      showScores();
      ctx.audio.sfx('round-end');
      if (winners.length === 1) ctx.hud.banner(`${winners[0]!.player.name} wins`, { player: winners[0]!.player, tone: 'good' });
      else if (winners.length > 1) ctx.hud.banner('Shared win', { tone: 'good' });
      else if (alone) ctx.hud.banner(soloGates === 1 ? '1 gate' : `${soloGates} gates`, { player: alone.player });
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (round >= ROUNDS) {
          finishGame();
          return;
        }
        round += 1;
        seed = ctx.random.int(1, 2 ** 31 - 1);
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
      if (runners.size > 1) ctx.hud.banner(`${r.player.name} is out`, { player: r.player, tone: 'bad', ms: 1600 });
      goneThisStep.push(r);
    };

    /** After a step: everyone who went out in it shares the place below the runners left. */
    const settleOuts = (): void => {
      if (goneThisStep.length === 0) return;
      const place = runningNow().length + 1;
      for (const r of goneThisStep) {
        r.place = place;
        ctx.controller.set(r.player, outScreen(r));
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
      launch(r.body, KNOCK_HOP, knockSpeed(cam.speed));
      ctx.audio.sfx('hit', { color: note(r) });
      ctx.controller.buzz(r.player, 'hit');
    };

    // --- Input and players ---

    ctx.input.on('flip', 'down', (player) => {
      const r = runners.get(player.id);
      if (!r || r.out || !r.body || stage !== 'running') return;
      flipGravity(r.body);
      // Off towards the new surface at once, whatever it was doing: a tap always answers.
      r.body.vy = gravityVector(r.body.gravity).y * FLIP_KICK;
      r.flips += 1;
      ctx.audio.sfx('jump', { color: note(r), gain: 0.5 });
    });

    ctx.on('playerLeft', (player) => {
      const r = runners.get(player.id);
      if (!r) return;
      if (r.body) removeBody(world, r.body.id);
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
        const target = now < r.knockUntil ? knockSpeed(cam.speed) : runSpeed(cam.speed, stageX(b.x));
        b.move = target >= 0 ? 1 : -1;
        b.tune = { ...(b.tune ?? {}), runSpeed: Math.abs(target) };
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
        if (!b.ground) r.trail.unshift({ x: b.x, y: b.y, time: now });
        while (r.trail.length > 0 && now - r.trail[r.trail.length - 1]!.time > STREAK_MS) r.trail.pop();
      }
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
      const up = gravityVector(b.gravity);
      const x = lerp(b.px, b.x, alpha) + r.fan;
      const grounded = b.ground;
      const bob = grounded ? Math.abs(Math.sin(now / 90 + r.player.index)) * 4 : 0;
      const y = lerp(b.py, b.y, alpha) - up.y * (AVATAR_LIFT + bob);
      const sx = stageX(x);
      if (sx < EDGE_X + WARN) drawWarn(g, ctx.theme, x, y, AVATAR_SIZE * 0.62, 1 - (sx - EDGE_X) / WARN, now);
      const landed = world.state.time - b.landedAt;
      const squash = landed >= 0 && landed < 140 ? Math.min(1, b.landSpeed / 1400) * (1 - landed / 140) : 0;
      const safe = now < r.safeUntil;
      const blink = safe && Math.floor((r.safeUntil - now) / 110) % 2 === 0 ? 0.4 : 1;
      const expression = !r.player.connected ? 'asleep' : now - r.hitAt < 500 ? 'hit' : !grounded ? 'happy' : 'idle';
      ctx.drawAvatar(g, r.player, x, y, AVATAR_SIZE, {
        expression,
        rotation: b.angle + (grounded ? Math.sin(now / 90 + r.player.index) * 0.06 : 0),
        flip: Math.cos(b.angle) < 0,
        scaleX: 1 + squash * 0.14,
        scaleY: 1 - squash * 0.2,
        alpha: blink,
      });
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
        flip: Math.cos(gone.angle) < 0,
        alpha: fade,
      });
    };

    const drawTags = (g: CanvasRenderingContext2D, alpha: number, camera: Camera, viewport: Rect): void => {
      for (const r of sorted()) {
        const b = r.body;
        if (r.out || !b) continue;
        const up = gravityVector(b.gravity);
        const x = lerp(b.px, b.x, alpha) + r.fan;
        const y = lerp(b.py, b.y, alpha) - up.y * (AVATAR_SIZE * 0.78 + r.rank * TAG_STEP);
        const at = worldToStage(camera, viewport, { x, y });
        ctx.hud.nameTag(g, r.player, at.x, at.y, { scale: TAG_SCALE });
      }
    };

    return {
      start() {
        beginRound();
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
        if (stage === 'running' && t >= ROUND_LIMIT_S) finishRound(runningNow());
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
          drawTiles(g, t, world, view);
          drawPlatforms(g, t, world, view, alpha);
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

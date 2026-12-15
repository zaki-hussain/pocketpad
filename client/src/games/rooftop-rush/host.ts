// Rooftop Rush (DESIGN.md): everyone auto-runs along one skyline while the
// camera speeds up. Tap to hop, hold to leap. A fall into the street costs a
// couple of seconds and the streak; nobody is knocked out. Each new building
// landed on scores 1 times the streak (x2 from 8 in a row, x3 from 16). The
// pack runs in points order, leader at the front. Three runs of 50 s.
//
// The world is the platform kit's: the skyline (skyline.ts) is one long level,
// runners are kit bodies with the feel in runner.ts, and the camera is the
// kit's scrolling camera at a pace the game sets (rules.ts). Scoring, the
// pack, falls and the umbrella drop back in are this file's.
//
// Each run starts from a checkpoint holding its skyline's seed and the points
// so far; a host refresh replays the run on the same skyline.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import { defineGame } from '../../sdk/game.ts';
import { STEP_MS, clamp, ease, lerp, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  addBody,
  cameraBounds,
  createCamera,
  createWorld,
  drawScene,
  isBehind,
  makeTileset,
  parseLevel,
  playArea,
  removeBody,
  stepWorld,
  stitchLevels,
  teleport,
  updateCamera,
  viewOf,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, LevelSource, World } from '../_platform-kit/index.ts';
import { drawBadge, drawCradle, drawRoofCell, drawSpeedLines, drawUmbrella } from './art.ts';
import { ROOF_TILES } from './chunks.ts';
import { manifest } from './manifest.ts';
import {
  BASE_SPEED,
  BREAK_MS,
  RUNS,
  RUN_MS,
  SLIDE_SPEED,
  TENSE_MS,
  awardsFor,
  cameraSpeed,
  multiplier,
  newTally,
  placeOf,
  placementsByPoints,
  leadText,
  rankOrder,
  scoreFall,
  scoreLanding,
  slotX,
  speedStep,
  stepSpeed,
  streakLabel,
} from './rules.ts';
import type { Tally } from './rules.ts';
import { BODY_H, BODY_W, RUNNER_TUNING, maybeLeap, newJump, noteGround, press, tookOff } from './runner.ts';
import type { Jump } from './runner.ts';
import { START_ROW, TILE, buildSkyline, buildingAt, landingSpot } from './skyline.ts';
import { placeTags } from './tags.ts';
import type { Skyline } from './skyline.ts';

export interface Saved {
  /** The run to play, from 1. */
  run: number;
  /** Its skyline's seed. */
  seed: number;
  /** From the runs already played, by player id. */
  points: Record<PlayerId, number>;
  best: Record<PlayerId, number>;
  leaps: Record<PlayerId, number>;
  falls: Record<PlayerId, number>;
  /** The pack's order at the start of the run. */
  order: PlayerId[];
}

// ---------------------------------------------------------------------------
// Tuning. Stage pixels and milliseconds.
// ---------------------------------------------------------------------------

/** After a fall, out of sight this long before the umbrella brings you back. */
export const FALL_OUT_MS = 800;
/** The umbrella's drop from above the screen onto the roof. */
export const DROP_MS = 600;
/** Back behind your slot, you run up to this much faster than the camera. */
export const CATCH_UP = 0.25;
/** How hard a runner is pulled to its slot: px/s of speed per px away. */
export const CATCH_RATE = 4;
/** Avatars are drawn this many times the body's box. */
export const AVATAR_SCALE = 1.45;
/** Scores go past 99 in a good game: the strip's cells are measured for three digits. */
const STRIP_DIGITS = 3;
/**
 * Nothing that matters is drawn above this: the bottom of the score strip,
 * however many rows it wraps to (the kit's playArea). The round clock is in
 * the top-right corner, far to the right of the pack.
 */
export function topClear(players: number): number {
  return playArea({ players, digits: STRIP_DIGITS }).y;
}
/** From a floater's centre to the top of its umbrella. */
export const UMBRELLA_REACH = BODY_H * AVATAR_SCALE * 1.9;
/** How far an asleep floater bobs up and down. */
const BOB = 10;
/** A runner coming back fades in over this much of its drop. */
const DROP_FADE = 0.35;

type Stage = 'ready' | 'running' | 'break' | 'over';
type State = 'run' | 'fall' | 'drop' | 'away';

interface Runner {
  player: Player;
  body: Body;
  state: State;
  /** When the state began. */
  stateAt: number;
  jump: Jump;
  /** The current jump became a leap and has not landed yet. */
  leaping: boolean;
  /** The last building it landed on. */
  lastBuilding: number;
  tally: Tally;
  /** Its slot's place across the screen now, easing to its target. */
  slotX: number;
  /** The umbrella drop: where it lands. */
  dropY: number;
  /** For drawing: the last head bump and the last streak step. */
  bumpAt: number;
  streakAt: number;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let run = resume?.run ?? 1;
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const tiles = makeTileset(ROOF_TILES);
    // Built by setUpRun, below, before anything reads them.
    let sky!: Skyline;
    let world!: World;
    let cam!: CameraState;
    const runners = new Map<PlayerId, Runner>();
    let order: PlayerId[] = [];
    let stage: Stage = 'ready';
    let runStart = 0;
    let lastStep = 0;
    let tense = false;
    let dead = false;
    // Room under the score strip, for as many players as start (nobody joins mid-game).
    const clear = topClear(ctx.players.length);
    /** Where a disconnected runner floats, asleep, above the back of the pack: its umbrella stays under the strip. */
    const awayY = Math.ceil(clear + UMBRELLA_REACH + BOB);
    /** A runner coming back appears here, its umbrella just under the strip, and drifts down to the roof. */
    const dropFromY = Math.ceil(clear + UMBRELLA_REACH);

    function newWorld(): World {
      const source: LevelSource = {
        ...stitchLevels(
          sky.parts.map((p) => p.source),
          'x',
          'Rooftops',
        ),
        edges: { left: 'solid', right: 'solid', top: 'open', bottom: 'open' },
      };
      return createWorld(parseLevel(source, tiles), { seed, tuning: RUNNER_TUNING });
    }
    function newCamera(): CameraState {
      return createCamera(world, { mode: 'scroll', axis: 'x', dir: 1, speed: 0, accel: 0, lead: 1 });
    }

    const seated = (): Runner[] => [...runners.values()].sort((a, b) => a.player.index - b.player.index);
    const note = (r: Runner): number => colorIndex(r.player.color.id);
    const pointsNow = (): Record<PlayerId, number> => Object.fromEntries([...runners.values()].map((r) => [r.player.id, r.tally.points]));
    const left = (): number => cameraBounds(cam).x;

    // --- Phones ---

    const runScreen = (r: Runner): ControllerScreen => ({
      template: 'tap',
      zone: { type: 'tap', id: 'jump', label: 'Jump', disabled: r.state !== 'run' && stage === 'running' },
      status: { type: 'status', id: 'state', score: r.tally.points, ...(streakLabel(r.tally.inRow) ? { text: streakLabel(r.tally.inRow) } : {}) },
    });
    const breakScreen = (r: Runner, place: number, top: boolean): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', ...(top ? { icon: 'crown' as const, tone: 'good' as const } : {}), place, score: r.tally.points },
    });
    const patchStatus = (r: Runner): void => {
      const label = streakLabel(r.tally.inRow);
      ctx.controller.patch(r.player, 'state', { score: r.tally.points, text: label || null, tone: r.state === 'run' ? null : 'bad' });
    };

    const showScores = (): void => {
      // Dimmed while off the roofs, during a run only: a fall cut short by the end of a run is not "out".
      ctx.hud.scores(seated().map((r) => ({ playerId: r.player.id, value: r.tally.points, out: stage === 'running' && r.state !== 'run' })));
    };

    // --- The pack ---

    /** Everyone's target slot from the order, by points. */
    const targetX = (id: PlayerId): number => slotX(order.indexOf(id), order.length);

    const rerank = (): void => {
      order = rankOrder(order, pointsNow());
    };

    // --- Runs ---

    /** Builds the run's world and stands everyone on the starting roof, at their slots. */
    const setUpRun = (): void => {
      sky = buildSkyline(seed);
      world = newWorld();
      cam = newCamera();
      const roofY = START_ROW * TILE;
      for (const r of seated()) {
        const x = targetX(r.player.id);
        r.body = addBody(world, { id: r.player.id, x, y: roofY - BODY_H / 2, w: BODY_W, h: BODY_H, kind: 'player', control: 'run', facing: 1 });
        r.state = 'run';
        r.stateAt = 0;
        r.jump = newJump(r.body.y);
        r.leaping = false;
        r.lastBuilding = buildingAt(sky, Math.floor(x / TILE));
        r.tally.inRow = 0;
        r.slotX = x;
        r.bumpAt = -1e9;
        r.streakAt = -1e9;
      }
    };

    const save = (): void => {
      const list = seated();
      const pick = (key: 'points' | 'best' | 'leaps' | 'falls'): Record<PlayerId, number> => Object.fromEntries(list.map((r) => [r.player.id, r.tally[key]]));
      ctx.checkpoint({ run, seed, points: pick('points'), best: pick('best'), leaps: pick('leaps'), falls: pick('falls'), order: order.slice() });
    };

    const beginRun = (): void => {
      stage = 'running';
      runStart = ctx.time.now();
      lastStep = 0;
      tense = false;
      save();
      for (const r of runners.values()) ctx.controller.set(r.player, runScreen(r));
      ctx.hud.timer({ endsAt: runStart + RUN_MS, totalMs: RUN_MS });
      showScores();
    };

    const finishRun = (): void => {
      if (stage !== 'running') return;
      stage = 'break';
      ctx.hud.timer(null);
      ctx.audio.sfx('round-end');
      if (tense) ctx.audio.music(manifest.music ?? 'action');
      rerank();
      const placements = placementsByPoints(order, pointsNow());
      for (const r of runners.values()) {
        const place = placeOf(placements, r.player.id);
        ctx.controller.set(r.player, breakScreen(r, place, place === 1 && runners.size > 1));
      }
      showScores();
      // Who leads, or a tie at the top; alone, the score.
      const leaders = (placements[0] ?? []).flatMap((id) => runners.get(id) ?? []);
      const leader = leaders[0];
      if (leader && runners.size === 1) ctx.hud.banner(`${leader.tally.points} points`, { player: leader.player });
      else if (leader) ctx.hud.banner(leadText(leaders.map((l) => l.player.name)), { tone: 'good', ...(leaders.length === 1 ? { player: leader.player } : {}) });
      // The run just played is saved before the break: a refresh now comes back to the next run, or to the results.
      run += 1;
      seed = ctx.random.int(1, 2 ** 31 - 1);
      save();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (run > RUNS) {
          finishGame();
          return;
        }
        // The card's own timer runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Run ${run}`).then(() => {
          if (dead || stage !== 'break') return;
          setUpRun();
          beginRun();
        });
      });
    };

    const finishGame = (): void => {
      stage = 'over';
      rerank();
      const tallies = Object.fromEntries([...runners.values()].map((r) => [r.player.id, r.tally]));
      ctx.end({ placements: placementsByPoints(order, pointsNow()), awards: runners.size > 0 ? awardsFor(order, tallies) : [] });
    };

    // --- Falls and coming back ---

    const fall = (r: Runner, now: number): void => {
      if (r.state !== 'run') return;
      r.state = 'fall';
      r.stateAt = now;
      r.body.active = false;
      r.leaping = false;
      scoreFall(r.tally);
      ctx.audio.sfx('fall', { color: note(r), gain: 0.8 });
      ctx.controller.buzz(r.player, 'hit');
      ctx.controller.patch(r.player, 'jump', { disabled: true });
      patchStatus(r);
      showScores();
    };

    /** Asleep: off the roofs, floating above the back of the pack until the phone is back. */
    const goAway = (r: Runner, now: number): void => {
      r.state = 'away';
      r.stateAt = now;
      r.body.active = false;
      r.leaping = false;
      // Dim on the phone too, for when it comes back: Jump wakes once the umbrella lands.
      ctx.controller.patch(r.player, 'jump', { disabled: true });
      patchStatus(r);
      showScores();
    };

    /** Looks for a roof to drop a fallen runner onto at its slot; starts the drop when there is one. */
    const tryDrop = (r: Runner, now: number): void => {
      const arriveX = left() + (cam.speed * DROP_MS) / 1000 + r.slotX;
      const spot = landingSpot(sky, arriveX);
      if (!spot) return;
      r.state = 'drop';
      r.stateAt = now;
      r.dropY = spot.y - BODY_H / 2;
    };

    const land = (r: Runner, now: number): void => {
      const x = left() + r.slotX;
      teleport(r.body, x, r.dropY);
      r.body.active = true;
      r.body.vx = cam.speed;
      r.state = 'run';
      r.stateAt = now;
      r.jump = newJump(r.dropY);
      r.lastBuilding = buildingAt(sky, Math.floor(x / TILE));
      ctx.audio.sfx('bounce', { color: note(r), gain: 0.5 });
      ctx.controller.patch(r.player, 'jump', { disabled: null });
      patchStatus(r);
      showScores();
    };

    /** A runner dropping back in fades in at the start of the drop. */
    const dropFade = (r: Runner, now: number): number => (r.state === 'drop' ? clamp((now - r.stateAt) / (DROP_MS * DROP_FADE), 0, 1) : 1);

    /** Where a runner who is off the roofs is drawn: dropping in, or asleep. */
    const floatPos = (r: Runner, now: number): { x: number; y: number } => {
      const x = left() + r.slotX;
      if (r.state === 'drop') return { x, y: lerp(Math.min(dropFromY, r.dropY), r.dropY, ease.outQuad(clamp((now - r.stateAt) / DROP_MS, 0, 1))) };
      const back = slotX(Math.max(0, order.length - 1), order.length) - 60;
      return { x: left() + back, y: awayY + Math.sin(now / 500 + r.player.index) * BOB };
    };

    // --- Scoring ---

    const landed = (r: Runner, col: number, now: number): void => {
      if (r.leaping) {
        r.tally.leaps += 1;
        r.leaping = false;
      }
      const b = buildingAt(sky, col);
      if (b <= r.lastBuilding) return;
      r.lastBuilding = b;
      const before = multiplier(r.tally.inRow);
      scoreLanding(r.tally);
      if (multiplier(r.tally.inRow) > before) {
        r.streakAt = now;
        ctx.audio.sfx('score', { color: note(r) });
        ctx.controller.buzz(r.player, 'tap');
      }
      patchStatus(r);
      showScores();
    };

    // --- Players ---

    ctx.on('playerLeft', (player) => {
      const r = runners.get(player.id);
      if (!r) return;
      runners.delete(player.id);
      removeBody(world, player.id);
      order = order.filter((id) => id !== player.id);
      showScores();
    });

    // --- Seats ---

    ctx.players.forEach((player) => {
      runners.set(player.id, {
        player,
        body: undefined as unknown as Body, // given by setUpRun, just below
        state: 'run',
        stateAt: 0,
        jump: newJump(),
        leaping: false,
        lastBuilding: 0,
        tally: newTally(resume?.points[player.id] ?? 0, resume?.best[player.id] ?? 0, resume?.leaps[player.id] ?? 0, resume?.falls[player.id] ?? 0),
        slotX: 0,
        dropY: 0,
        bumpAt: -1e9,
        streakAt: -1e9,
      });
    });
    order = rankOrder(resume?.order ?? [], pointsNow());
    setUpRun();
    if (run > RUNS) {
      // A refresh in the last break: the game is played; the phones keep their places until the results.
      stage = 'over';
      const placements = placementsByPoints(order, pointsNow());
      for (const r of runners.values()) {
        const place = placeOf(placements, r.player.id);
        ctx.controller.set(r.player, breakScreen(r, place, place === 1 && runners.size > 1));
      }
    } else for (const r of runners.values()) ctx.controller.set(r.player, runScreen(r));
    // After a refresh the countdown comes straight away: the strip shows under it, with the earlier runs' points.
    // (A fresh game shows it at GO, not over how-to-play.)
    if (resume) showScores();

    // --- The frame ---

    const update = (): void => {
      const now = ctx.time.now();
      const t = now - runStart;
      const speed = cameraSpeed(t);
      cam.speed = speed;

      const step = speedStep(t);
      if (step > lastStep) {
        lastStep = step;
        ctx.hud.banner('Faster', { ms: 1200 });
        ctx.audio.sfx('boost');
        ctx.audio.sfx('whoosh', { gain: 0.6 });
      }
      if (run === RUNS && !tense && t >= RUN_MS - TENSE_MS) {
        tense = true;
        ctx.audio.music('tense');
      }

      // Slots ease towards the pack's order.
      rerank();
      for (const r of runners.values()) r.slotX += clamp(targetX(r.player.id) - r.slotX, -SLIDE_SPEED * (STEP_MS / 1000), SLIDE_SPEED * (STEP_MS / 1000));

      // Phones and pace, before the world moves.
      const edge = left();
      for (const r of runners.values()) {
        if (!r.player.connected && r.state !== 'away') goAway(r, now);
        else if (r.player.connected && r.state === 'away') {
          r.state = 'fall';
          r.stateAt = now - FALL_OUT_MS;
        }
        if (r.state !== 'run') continue;
        const body = r.body;
        body.move = 1;
        body.jumpHeld = true;
        const pull = clamp((edge + r.slotX - body.x) * CATCH_RATE, -SLIDE_SPEED, CATCH_UP * speed);
        body.tune = { runSpeed: speed + pull };
        if (ctx.input.pressed(r.player, 'jump')) press(r.jump, body, now);
        if (maybeLeap(r.jump, body, ctx.input.held(r.player, 'jump'), now)) {
          r.leaping = true;
          ctx.audio.sfx('jump', { color: note(r), gain: 0.9 });
          ctx.controller.buzz(r.player, 'tap');
        }
      }

      for (const e of stepWorld(world, STEP_MS)) {
        if (e.type === 'jump') {
          const r = runners.get(e.body);
          if (!r) continue;
          tookOff(r.jump, now);
          ctx.audio.sfx('jump', { color: note(r), gain: 0.45 });
        } else if (e.type === 'land') {
          const r = runners.get(e.body);
          if (!r || r.state !== 'run') continue;
          if (e.on === 'tile' && e.cells.length > 0) landed(r, e.cells[0]!.col, now);
          else r.leaping = false;
        } else if (e.type === 'bump') {
          const r = runners.get(e.body);
          if (!r) continue;
          r.bumpAt = now;
          ctx.audio.sfx('hit', { color: note(r), gain: 0.5 });
        } else if (e.type === 'out' && e.side === 'bottom') {
          const r = runners.get(e.body);
          if (r) fall(r, now);
        }
      }
      for (const r of runners.values()) if (r.state === 'run') noteGround(r.jump, r.body);

      updateCamera(cam, world, [], STEP_MS);

      for (const r of runners.values()) {
        if (r.state === 'run' && isBehind(cam, r.body)) fall(r, now);
        else if (r.state === 'fall' && now - r.stateAt >= FALL_OUT_MS) tryDrop(r, now);
        else if (r.state === 'drop' && now - r.stateAt >= DROP_MS) land(r, now);
      }

      if (t >= RUN_MS) finishRun();
    };

    const render = (g: CanvasRenderingContext2D, alpha: number): void => {
      const theme = ctx.theme;
      const now = ctx.time.now();
      const view = viewOf(cam, alpha);
      const shown = cameraBounds(cam);
      const fast = clamp((cam.speed - BASE_SPEED) / (stepSpeed(4) - BASE_SPEED), 0, 1);
      const list = seated();

      drawScene(g, ctx, world, view, alpha, {
        backdrop: 'city',
        drawTile: (g2, _tile, col, row, rect) => drawRoofCell(g2, theme, sky, col, row, rect),
        under: (g2) => {
          for (const p of world.state.platforms) if (p.tag === 'cradle') drawCradle(g2, theme, lerp(p.px, p.x, alpha), lerp(p.py, p.y, alpha), p.w, p.h);
          drawSpeedLines(g2, theme, shown, fast, shown.x);
        },
        bodies: {
          size: AVATAR_SCALE,
          expression: (body, player) => {
            const r = runners.get(body.id);
            if (!player.connected) return 'asleep';
            if (!r) return undefined;
            if (now - r.bumpAt < 450) return 'hit';
            if (now - r.streakAt < 900) return 'cheer';
            if (r.leaping) return 'happy';
            return undefined;
          },
        },
        over: (g2) => {
          // Runners off the roofs: dropping back in under an umbrella, or asleep above the pack.
          for (const r of list) {
            if (r.state !== 'drop' && r.state !== 'away') continue;
            const p = floatPos(r, now);
            const size = BODY_H * AVATAR_SCALE;
            const sway = Math.sin(now / 260 + r.player.index) * 0.12;
            const fade = dropFade(r, now);
            g2.save();
            g2.globalAlpha = fade;
            drawUmbrella(g2, theme, r.player.color, p.x, p.y - size * 0.28, size * 1.25, sway);
            g2.restore();
            ctx.drawAvatar(g2, r.player, p.x, p.y, size, { expression: r.player.connected ? 'idle' : 'asleep', rotation: sway * 0.5, alpha: fade });
          }
        },
        tags: false,
      });

      // Name tags: over runners' heads and under floaters' feet, the leader's first (tags.ts
      // keeps them apart and by their runners). A streak's badge sits beside its tag.
      const scale = 0.8;
      const font = 28 * scale;
      const tagH = font * 1.5;
      g.save();
      g.font = `${theme['weight-display']} ${font}px ${theme['font-display']}`;
      const tagged = [...list].filter((r) => r.state !== 'fall').sort((a, b) => order.indexOf(a.player.id) - order.indexOf(b.player.id));
      const size = BODY_H * AVATAR_SCALE;
      const tags = tagged.map((r) => {
        const onRoof = r.state === 'run';
        const p = onRoof ? { x: lerp(r.body.px, r.body.x, alpha), y: lerp(r.body.py, r.body.y, alpha) } : floatPos(r, now);
        // The kit stands avatars on the box's floor.
        const at = worldToStage(view.camera, view.viewport, { x: p.x, y: onRoof ? p.y + BODY_H / 2 - size - 22 : p.y + size / 2 + 22 });
        const label = onRoof ? streakLabel(r.tally.inRow) : '';
        const half = (g.measureText(r.player.name).width + font * 1.1) / 2;
        return { r, at, label, half, tag: { rect: { x: at.x - half - 3, y: at.y - tagH / 2 - 3, w: half * 2 + (label ? 56 : 0) + 6, h: tagH + 6 }, up: onRoof } };
      });
      placeTags(
        tags.map((t) => t.tag),
        clear,
      ).forEach((rect, i) => {
        if (!rect) return;
        const { r, at, label, half } = tags[i]!;
        const y = rect.y + 3 + tagH / 2;
        ctx.hud.nameTag(g, r.player, at.x, y, { scale, alpha: dropFade(r, now) });
        if (label) drawBadge(g, theme, label, at.x + half + 26, y, 0.8, clamp(1 - (now - r.streakAt) / 400, 0, 1));
      });
      g.restore();
    };

    return {
      start() {
        // A refresh in the last break comes back to a game already played.
        if (run > RUNS) finishGame();
        else beginRun();
      },
      update() {
        if (stage === 'running') update();
      },
      render,
      destroy() {
        dead = true;
        runners.clear();
      },
    };
  },
});

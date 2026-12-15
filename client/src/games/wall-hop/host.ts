// Wall Hop: climb a shaft by hopping from wall to wall while lava rises below.
// One tap, one hop. Spikes, slick stone and sliders knock climbers down; the
// lava never falls more than four hops behind the highest climber, so racing
// ahead pushes it onto everyone else. Last one climbing wins the round. A
// point per 10 m marker, a point per gem, three for a round win; three rounds.
//
// Everyone climbs the same shaft and passes through everyone else. The TV
// shows it as up to four copies side by side at one camera height, each copy
// with its own climbers, so a crowd never piles onto two walls. The rules are
// in climb.ts, the shaft's pieces in pieces.ts and shaft.ts, the sums in
// score.ts. Each round is saved as it starts and again as it ends (with the
// next round's number): a host refresh mid-round replays the round (same
// shaft, from its seed) with the earlier rounds' points kept; one in a break
// goes on to the next round, or after the last one to the results.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { ControllerScreen } from '../../../../shared/controller.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, lerp, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { cellRect, createCamera, drawNameTags, drawScene, playArea, updateCamera, viewOf } from '../_platform-kit/index.ts';
import type { Body, CameraState, View } from '../_platform-kit/index.ts';
import { MARKER_LABEL_H, SPLASH_MS, drawCliff, drawGem, drawLava, drawMarkerLabel, drawMarkerLine, drawSlick, drawSlider } from './art.ts';
import type { Splash } from './art.ts';
import { AVATAR_PX, BODY_DRAW, LAVA_REACH, bodyOf, climbing, createClimb, lavaSpeed, lavaTop, metres, removeClimber, stepClimb, tap } from './climb.ts';
import type { Climb, Climber } from './climb.ts';
import { manifest } from './manifest.ts';
import { TILE_PX } from './pieces.ts';
import { MARKER_PX, buildShaft } from './shaft.ts';
import { MAX_COPIES, ROUNDS, WIN_BONUS, awardsFor, copyCount, copyViews, deal, placementsBy } from './score.ts';
import type { Tally } from './score.ts';

export interface Saved {
  /** The round to play, from 1; past ROUNDS once the last round is played (a refresh then goes to the results). */
  round: number;
  /** The game's seed; each round's shaft is built from it and the round number. */
  seed: number;
  /** Points banked from the rounds already played, by player id. */
  points: Record<PlayerId, number>;
  /** For the awards. */
  bestM: Record<PlayerId, number>;
  gems: Record<PlayerId, number>;
}

/** The lava's surface sits this far down the stage: the world scrolls past it. */
export const LAVA_STAGE_Y = 990;
/**
 * A climber's feet are never drawn higher up the stage than this: while the lava
 * waits at the start, a leader racing ahead pulls the view up with them (the lava
 * then sits lower, or below the stage, until it catches up). Past the wait the
 * lava keeps leaders lower than this, so it does not come into play.
 */
export const LEAD_FEET_Y = 350;
/** No round lasts longer: whoever is still climbing then shares the win. */
export const ROUND_LIMIT_MS = 100_000;
const BREAK_MS = 2600;
/** Music turns tense once the lava rises this fast on its own. */
const TENSE_SPEED = 250;
const GEM_SIZE = 40;
/** Climbers who went in sink for this long. */
const SINK_MS = 600;
/** The lava's surge sounds at most this often. */
const WHOOSH_GAP_MS = 4000;
/** "Sam is out": only while each climber has a copy of their own, and one at a time. */
const OUT_BANNER_MS = 1600;

/** The shaft's seed for a round: fixed by the game's seed, so a refresh rebuilds the same shaft. */
export function roundSeed(seed: number, round: number): number {
  return (seed + round * 7919) >>> 0;
}

type Stage = 'climbing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 2);
    const tallies = new Map<PlayerId, Tally>();
    for (const p of ctx.players) {
      tallies.set(p.id, { id: p.id, points: resume?.points[p.id] ?? 0, bestM: resume?.bestM[p.id] ?? 0, gems: resume?.gems[p.id] ?? 0 });
    }
    let climb: Climb | null = null;
    let cam: CameraState | null = null;
    let views = copyViews(1);
    let stage: Stage = 'climbing';
    let roundSize = 0;
    /** Places given this round, by player. */
    const places = new Map<PlayerId, number>();
    /** Where climbers went in, on the game clock: world x and their copy. */
    let splashes: { x: number; copy: number; at: number }[] = [];
    /** When each climber who went in did, on the game clock, for the sinking. */
    const sankAt = new Map<PlayerId, number>();
    let started = false;
    let tense = false;
    let topMarker = 0;
    let lastWhoosh = -1e9;
    let outBannerAt = -1e9;
    /** The lava's surface before the last step, for drawing between steps. */
    let lavaWas = 0;
    let dead = false;

    const seated = (): Player[] => ctx.players.filter((p) => tallies.has(p.id));
    const note = (id: PlayerId): number | undefined => {
      const p = ctx.player(id);
      return p ? colorIndex(p.color.id) : undefined;
    };
    /** Points so far, this round's included. */
    const total = (id: PlayerId): number => {
      const c = climb?.climbers.get(id);
      return (tallies.get(id)?.points ?? 0) + (c && stage === 'climbing' ? c.markers + c.gems : 0);
    };

    // --- Phones ---

    const climbScreen = (id: PlayerId): ControllerScreen => ({
      template: 'tap',
      zone: { type: 'tap', id: 'hop', label: 'Hop' },
      status: { type: 'status', id: 'state', score: total(id) },
    });
    const outScreen = (id: PlayerId, place: number | undefined): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', text: 'Lava', score: total(id), tone: 'bad', ...(place ? { place } : {}) },
    });
    const winScreen = (id: PlayerId): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', score: total(id), tone: 'good' },
    });
    /** The game is played (a refresh in the last break): the place until the results. */
    const doneScreen = (id: PlayerId, place: number, crowd: boolean): ControllerScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', score: total(id), ...(crowd ? { place } : {}), ...(crowd && place === 1 ? { icon: 'crown' as const, tone: 'good' as const } : {}) },
    });

    /** The strip shows from GO: not over how-to-play or the countdown. */
    const showScores = (): void => {
      if (!started) return;
      ctx.hud.scores(seated().map((p) => ({ playerId: p.id, value: total(p.id), out: climb?.climbers.get(p.id)?.out ?? false })));
    };

    // --- Rounds ---

    /** The lava's surface on LAVA_STAGE_Y, unless that would draw the leader's feet above LEAD_FEET_Y. */
    const placeCamera = (): void => {
      if (!climb || !cam || !views[0]) return;
      const middle = views[0].y + views[0].h / 2;
      cam.x = climb.level.width / 2;
      cam.y = lavaTop(climb) - (LAVA_STAGE_Y - middle) / cam.zoom;
      const feet = climbing(climb).map((c) => {
        const b = bodyOf(climb!, c.id);
        return b ? b.y + b.h / 2 : Infinity;
      });
      if (feet.length > 0) cam.y = Math.min(cam.y, Math.min(...feet) - (LEAD_FEET_Y - middle) / cam.zoom);
    };

    /** Builds the round's shaft and puts everyone on its floor, so the TV shows it during the countdown too. */
    const setUpRound = (): void => {
      const players = seated();
      climb = createClimb(buildShaft(roundSeed(seed, Math.min(round, ROUNDS))), deal(players.map((p) => p.id)));
      // Under the score strip, however many rows it wraps to.
      views = copyViews(copyCount(players.length), playArea({ players: players.length }).y);
      cam = createCamera(climb.world, { mode: 'scroll', axis: 'y', dir: -1, speed: 0, zoom: 1, viewport: views[0] });
      placeCamera();
      cam.px = cam.x;
      cam.py = cam.y;
      stage = 'climbing';
      roundSize = players.length;
      places.clear();
      sankAt.clear();
      splashes = [];
      topMarker = 0;
      outBannerAt = -1e9;
      lavaWas = lavaTop(climb);
    };

    const save = (): void => {
      const byId = <K extends keyof Tally>(key: K): Record<PlayerId, Tally[K]> =>
        Object.fromEntries([...tallies.values()].map((t) => [t.id, t[key]])) as Record<PlayerId, Tally[K]>;
      ctx.checkpoint({ round, seed, points: byId('points'), bestM: byId('bestM'), gems: byId('gems') });
    };

    const beginRound = (): void => {
      setUpRound();
      const players = seated();
      if (tense) ctx.audio.music('action');
      tense = false;
      save();
      for (const p of players) ctx.controller.set(p, climbScreen(p.id));
      showScores();
    };

    /** Ends the round. `winners` is empty when one player was climbing alone. */
    const finishRound = (winners: Climber[]): void => {
      if (!started || stage !== 'climbing' || !climb) return;
      // Bank this round's points while `total` still counts them.
      for (const c of climb.climbers.values()) {
        const t = tallies.get(c.id);
        if (!t) continue;
        t.points += c.markers + c.gems + (winners.includes(c) ? WIN_BONUS : 0);
        t.bestM = Math.max(t.bestM, metres(c.best));
        t.gems += c.gems;
      }
      stage = 'break';
      // Nothing moves in the break: draw everything where it stopped, not between the last two steps.
      if (cam) {
        cam.px = cam.x;
        cam.py = cam.y;
      }
      lavaWas = lavaTop(climb);
      for (const b of climb.world.state.bodies) {
        b.px = b.x;
        b.py = b.y;
      }
      for (const c of winners) {
        const p = ctx.player(c.id);
        if (!p) continue;
        ctx.controller.set(p, winScreen(c.id));
        ctx.controller.buzz(p, 'win');
      }
      showScores();
      ctx.audio.sfx('round-end');
      const alone = [...climb.climbers.values()][0];
      const first = winners[0] ? ctx.player(winners[0].id) : undefined;
      if (winners.length === 1 && first) ctx.hud.banner(`${first.name} wins`, { player: first, tone: 'good' });
      else if (winners.length > 1) ctx.hud.banner('Shared win', { tone: 'good' });
      else if (alone && roundSize <= 1) ctx.hud.banner(`${metres(alone.best)} m`, { player: ctx.player(alone.id) });
      // Saved before the break, with the round win banked: a refresh now goes on to the next round, or to the results.
      round += 1;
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
      // Not before GO: a player leaving during how-to-play or the countdown is simply dealt out at GO.
      if (!started || stage !== 'climbing' || !climb) return;
      const all = [...climb.climbers.values()];
      const left = all.filter((c) => !c.out);
      if (roundSize <= 1 || all.length === 0) {
        if (left.length === 0) finishRound([]);
      } else if (left.length === 0) {
        // The last ones went in together: they share the win.
        const last = Math.max(...all.map((c) => c.outAt));
        finishRound(all.filter((c) => c.outAt === last));
      } else if (left.length === 1) {
        finishRound(left);
      }
    };

    const finishGame = (): void => {
      stage = 'over';
      const list = [...tallies.values()];
      ctx.end({ placements: placementsBy(list, (t) => t.points), awards: list.length > 0 ? awardsFor(list) : [] });
    };

    // --- Input and players ---

    ctx.input.on('hop', 'down', (player) => {
      if (!started || stage !== 'climbing' || !climb) return;
      tap(climb, player.id);
    });

    ctx.on('playerLeft', (player) => {
      tallies.delete(player.id);
      places.delete(player.id);
      if (climb) removeClimber(climb, player.id);
      showScores();
      checkRoundEnd();
    });

    // --- The step ---

    const handle = (): void => {
      if (!climb) return;
      lavaWas = lavaTop(climb);
      const events = stepClimb(climb, 1000 / 60);
      const wentIn: Player[] = [];
      let scored = false;
      for (const e of events) {
        if (e.type === 'surge') {
          if (e.on && ctx.time.now() - lastWhoosh > WHOOSH_GAP_MS) {
            lastWhoosh = ctx.time.now();
            ctx.audio.sfx('whoosh', { gain: 0.5 });
          }
          continue;
        }
        const p = ctx.player(e.id);
        if (!p) continue;
        switch (e.type) {
          case 'hop':
            ctx.audio.sfx('jump', { color: note(e.id), gain: 0.45 });
            break;
          case 'hold':
            break;
          case 'hurt':
            ctx.audio.sfx('hit', { color: note(e.id) });
            ctx.controller.buzz(p, 'hit');
            break;
          case 'gem':
            ctx.audio.sfx('pickup', { color: note(e.id) });
            ctx.controller.patch(p, 'state', { score: total(e.id) });
            scored = true;
            break;
          case 'marker':
            if (e.markers > topMarker) {
              topMarker = e.markers;
              ctx.audio.sfx('score', { gain: 0.45 });
            }
            ctx.controller.patch(p, 'state', { score: total(e.id) });
            scored = true;
            break;
          case 'out': {
            wentIn.push(p);
            const body = bodyOf(climb, e.id);
            const c = climb.climbers.get(e.id);
            if (body && c) splashes.push({ x: body.x, copy: c.copy, at: ctx.time.now() });
            sankAt.set(e.id, ctx.time.now());
            ctx.audio.sfx('eliminated', { color: note(e.id) });
            ctx.controller.buzz(p, 'lose');
            break;
          }
        }
      }
      if (wentIn.length > 0) {
        // Everyone who went in on this step shares the place.
        const still = climbing(climb).length;
        const place = still + 1;
        for (const c of climb.climbers.values()) {
          if (!c.out || places.has(c.id)) continue;
          places.set(c.id, place);
          const p = ctx.player(c.id);
          if (p) ctx.controller.set(p, outScreen(c.id, roundSize > 1 ? place : undefined));
        }
        // A banner only while the copies are one climber each, one at a time, and not when the round ends with it
        // ("Sam wins" says it). Past that the strip dims them and the splash shows it: the TV's top stays clear.
        const now = ctx.time.now();
        if (roundSize > 1 && roundSize <= MAX_COPIES && still > 1 && now - outBannerAt >= OUT_BANNER_MS) {
          outBannerAt = now;
          const one = wentIn.length === 1 ? wentIn[0] : undefined;
          if (one) ctx.hud.banner(`${one.name} is out`, { player: one, tone: 'bad', ms: OUT_BANNER_MS });
          else ctx.hud.banner(`${wentIn.length} out`, { tone: 'bad', ms: OUT_BANNER_MS });
        }
      }
      if (wentIn.length > 0 || scored) showScores();
      splashes = splashes.filter((s) => ctx.time.now() - s.at < SPLASH_MS);
    };

    setUpRound();
    if (round > ROUNDS) {
      // A refresh in the last break: the game is played; the phones show their places until the results at GO.
      stage = 'over';
      const crowd = tallies.size > 1;
      let ahead = 0;
      for (const tier of placementsBy([...tallies.values()], (t) => t.points)) {
        for (const id of tier) {
          const p = ctx.player(id);
          if (p) ctx.controller.set(p, doneScreen(id, ahead + 1, crowd));
        }
        ahead += tier.length;
      }
    } else for (const p of seated()) ctx.controller.set(p, climbScreen(p.id));

    // --- The frame ---

    /** The view of one copy, between the last two steps. */
    const copyView = (copy: number, alpha: number): View | null => (cam && views[copy] ? viewOf(cam, alpha, views[copy]) : null);

    const drawUnder = (g: CanvasRenderingContext2D, view: View, now: number): void => {
      if (!climb) return;
      const t = ctx.theme;
      const level = climb.level;
      const top = view.camera.y - view.viewport.h / 2 / view.camera.zoom;
      const bottom = view.camera.y + view.viewport.h / 2 / view.camera.zoom;
      // Markers: every 10 m from the floor.
      const first = Math.max(1, Math.ceil((climb.floorTop - bottom) / MARKER_PX));
      for (let k = first; climb.floorTop - k * MARKER_PX > top; k++) {
        drawMarkerLine(g, t, TILE_PX, level.width - 2 * TILE_PX, climb.floorTop - k * MARKER_PX);
      }
      // Slick stone: the wall cells in view.
      const slick = climb.world.tiles.byName['slick'];
      const r0 = Math.max(0, Math.floor(top / TILE_PX));
      const r1 = Math.min(level.rows - 1, Math.ceil(bottom / TILE_PX));
      for (let row = r0; row <= r1; row++) {
        for (const col of [0, level.cols - 1]) {
          if (climb.world.state.cells[row * level.cols + col] === slick) drawSlick(g, t, cellRect(climb.world, col, row), now, row + col, col === 0 ? 1 : -1);
        }
      }
      // Sliders.
      for (const pl of climb.world.state.platforms) {
        if (pl.tag !== 'slider' || pl.y > bottom || pl.y + pl.h < top) continue;
        drawSlider(g, t, { x: pl.x, y: pl.y, w: pl.w, h: pl.h }, pl.x < level.width / 2 ? 1 : -1);
      }
      // Gems, and the ones just taken popping.
      for (const gem of climb.gems) {
        if (gem.y < top - GEM_SIZE || gem.y > bottom + GEM_SIZE) continue;
        if (gem.takenBy === null) drawGem(g, t, gem.x, gem.y, GEM_SIZE, now);
        else if (climb.world.state.time - gem.takenAt < 300) drawGem(g, t, gem.x, gem.y, GEM_SIZE, now, (climb.world.state.time - gem.takenAt) / 300);
      }
    };

    /** Climbers who went in, sinking into the lava in their own copy. Stage coordinates. */
    const drawSinking = (g: CanvasRenderingContext2D, alpha: number): void => {
      if (!climb) return;
      const time = ctx.time.now();
      for (const c of climb.climbers.values()) {
        const at0 = sankAt.get(c.id);
        if (!c.out || at0 === undefined || time - at0 > SINK_MS) continue;
        const view = copyView(c.copy, alpha);
        const body = bodyOf(climb, c.id);
        const p = ctx.player(c.id);
        if (!view || !body || !p) continue;
        const k = (time - at0) / SINK_MS;
        // The same size and place as the kit draws a climber (feet on the box's floor), sinking from there.
        const at = worldToStage(view.camera, view.viewport, { x: body.x, y: body.y + body.h / 2 - AVATAR_PX / 2 + k * 50 });
        ctx.drawAvatar(g, p, at.x, at.y, AVATAR_PX * view.camera.zoom, { expression: 'hit', alpha: 1 - k, rotation: k * 0.6 });
      }
    };

    const expression = (body: Body, player: Player) => {
      const c = climb?.climbers.get(body.id);
      if (!player.connected) return 'asleep' as const;
      if (!c) return undefined;
      const now = climb!.world.state.time;
      if (now < c.dazedUntil || now - c.hurtAt < 500) return 'hit' as const;
      if (stage !== 'climbing' && !c.out) return 'cheer' as const;
      // Worried within a hop of the lava.
      if (climb && lavaTop(climb) - (body.y + body.h / 2) < LAVA_REACH / 4) return 'hit' as const;
      return undefined;
    };

    return {
      start() {
        started = true;
        // A refresh in the last break comes back to a game already played.
        if (round > ROUNDS) finishGame();
        else beginRound();
      },

      update() {
        if (!started || stage !== 'climbing' || !climb || !cam) return;
        handle();
        updateCamera(cam, climb.world, [], 1000 / 60);
        placeCamera();
        if (!tense && lavaSpeed(climb.world.state.time) >= TENSE_SPEED) {
          tense = true;
          ctx.audio.music('tense');
        }
        checkRoundEnd();
        if (stage === 'climbing' && climb.world.state.time >= ROUND_LIMIT_MS) finishRound(climbing(climb));
      },

      render(g, alpha) {
        const t = ctx.theme;
        const camY = cam ? cam.py + (cam.y - cam.py) * alpha : 0;
        drawCliff(g, t, STAGE_WIDTH, STAGE_HEIGHT, camY);
        if (!climb || !cam) return;
        const now = ctx.time.now();
        const shown = views.map((_, i) => copyView(i, alpha)!);
        const first = shown[0]!;
        // The lava between the last two steps, like the camera: on LAVA_STAGE_Y, or lower while a leader pulls the view up.
        const lavaY = worldToStage(first.camera, first.viewport, { x: 0, y: lerp(lavaWas, lavaTop(climb), alpha) }).y;
        shown.forEach((view, i) => {
          drawScene(g, ctx, climb!.world, view, alpha, {
            backdrop: 'cave',
            tileColors: (tile) => (tile.look === 'spikes' ? { fill: t.warn, edge: t.bad } : undefined),
            under: (gg) => drawUnder(gg, view, now),
            bodies: { size: BODY_DRAW, show: (b) => climb?.climbers.get(b.id)?.copy === i, expression },
            tags: false,
          });
        });
        drawSinking(g, alpha);
        const stageSplashes: Splash[] = [];
        for (const s of splashes) {
          const view = shown[s.copy];
          if (view) stageSplashes.push({ x: worldToStage(view.camera, view.viewport, { x: s.x, y: 0 }).x, at: s.at });
        }
        drawLava(g, t, lavaY, STAGE_WIDTH, STAGE_HEIGHT, now, climb.surging ? 1 : 0, stageSplashes);
        shown.forEach((view, i) => {
          drawNameTags(g, ctx, climb!.world, view, alpha, { size: BODY_DRAW, show: (b) => b.active && climb?.climbers.get(b.id)?.copy === i });
        });
        // Marker numbers on the first copy's left wall, whole, under the score strip (the copies' top) and above the lava.
        const top = first.camera.y - first.viewport.h / 2 / first.camera.zoom;
        for (let k = 1; climb.floorTop - k * MARKER_PX > top; k++) {
          const y = worldToStage(first.camera, first.viewport, { x: 0, y: climb.floorTop - k * MARKER_PX }).y;
          if (y > lavaY - 20 || y < first.viewport.y + MARKER_LABEL_H / 2) continue;
          drawMarkerLabel(g, t, first.viewport.x + TILE_PX / 2, y, String(k * 10));
        }
      },

      destroy() {
        dead = true;
        climb = null;
        cam = null;
        tallies.clear();
      },
    };
  },
});

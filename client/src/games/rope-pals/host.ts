// Rope Pals: crews of 2 to 4 tied together in a chain climb to the summit.
// Grab holds on (a peg, the hook, rock) or braces on the ground; the others
// swing from you, land with Grab, or swing up level with you and get hauled up
// beside you. Ropes keep their length. Bigger groups split into crews that race
// on their own copies of the level, side by side.
//
// The rules of climbing live in climb.ts (one crew on one copy, no ctx); the
// scoring in scoring.ts. This file deals with the platform: crews, phones, the
// level clock, camps and resets, the score strip, checkpoints and drawing.
// A checkpoint is taken at every level start, every lit camp and every crew
// that gets up, so a host refresh puts each crew back at its last camp.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, withCamera } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  BODY_SIZE,
  FULL_VIEW,
  PLAY_AREA,
  createCamera,
  drawBackdrop,
  drawBodies,
  drawMarker,
  drawNameTags,
  drawPlatforms,
  drawTiles,
  drawZones,
  formTeams,
  getBody,
  getLink,
  makeTileset,
  parseLevel,
  playArea,
  snapCamera,
  splitViews,
  thingRect,
  thingsOf,
  updateCamera,
  viewOf,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, Level, Tileset, View } from '../_platform-kit/index.ts';
import {
  drawCampFlag,
  drawCracks,
  drawCrewBadge,
  drawFist,
  drawHook,
  drawPegGhost,
  drawRaceBar,
  drawRope,
  drawSlick,
  drawSummit,
  drawWire,
} from './art.ts';
import type { RaceLane } from './art.ts';
import {
  createClimb,
  crewIsUp,
  holdPoint,
  hooks,
  passedCamp,
  placeCrew,
  progress,
  removeClimber,
  setAwake,
  spawnSpots,
  spotsIn,
  stepClimb,
} from './climb.ts';
import type { Climb, ClimbEvent, Pad } from './climb.ts';
import { LEVELS, LEVEL_COLS, ROPE_TILES } from './levels.ts';
import { manifest } from './manifest.ts';
import { climbScreen, levelScreen, timeScreen, upScreen, waitScreen } from './phone.ts';
import type { PhoneState } from './phone.ts';
import { awards, levelPlaces, levelPoints, liveVotes, placements, starsFor, votesNeeded } from './scoring.ts';
import type { Tally } from './scoring.ts';
import {
  AVATAR_SIZE,
  BREAK_MS,
  BRITTLE_MS,
  CATCH_SPEED,
  HURRY_MS,
  LEVEL_MS,
  M,
  MIN_AVATAR_PX,
  RACE_BAR_DROP,
  RACE_BAR_GAP,
  RACE_BAR_W,
  RESET_HOLD_MS,
  SAVE_EVERY_MS,
  SOLO_TILE_PX,
  TAG_MIN_SCALE,
  TAG_SCALE,
  TENSE_MS,
  VOTE_MS,
} from './tuning.ts';

type Stats = Omit<Tally, 'id'>;

export interface Saved {
  /** The level being played: an index into LEVELS. Past the last one: the game is over (saved in the last break). */
  level: number;
  /** The game started as one crew: stars, everyone shares the place. */
  solo: boolean;
  /** Crews in rope order. Players not in one wait for the next level. */
  crews: PlayerId[][];
  /** Each crew's last lit camp (-1: the start). */
  camps: number[];
  /** Ms into the level each crew got up; null while climbing. */
  up: (number | null)[];
  /** Ms left on the level clock (the short clock in a hurry). */
  leftMs: number;
  /** Ms of the level gone: climb times count from the level's start, hurry or not. 0 at a level's start. */
  elapsedMs?: number;
  /** A crew is up and the others are on the short clock. */
  hurry: boolean;
  tallies: Record<PlayerId, Stats>;
}

interface Seat {
  player: Player;
  tally: Tally;
}

interface Crew {
  /** The number on the TV, from 1. */
  n: number;
  ids: PlayerId[];
  climb: Climb | null;
  cam: CameraState | null;
  camp: number;
  upAt: number | null;
  place: number;
  votes: Map<PlayerId, number>;
  /** Ms Reset has been held, per player; -1 after a vote until it is let go. */
  holding: Map<PlayerId, number>;
  shownVotes: number;
}

type Stage = 'ready' | 'climbing' | 'break' | 'over';

const TILES: Tileset = makeTileset(ROPE_TILES);
const parsed = new Map<number, Level>();
const levelAt = (i: number): Level => {
  let level = parsed.get(i);
  if (!level) {
    level = parseLevel(LEVELS[i]!, TILES);
    parsed.set(i, level);
  }
  return level;
};

/** Camps of a level from the bottom up, as climb.ts orders them. */
const campsOf = (level: Level) => thingsOf(level, 'camp').sort((p, q) => q.y - p.y);

const emptyStats = (): Stats => ({ points: 0, timeMs: 0, catches: 0, anchorMs: 0, swung: 0 });

/**
 * The TV for `count` crews of `players` in all: the area the columns and the
 * race bar share, a column per crew, the race bar, and the camera zoom that
 * keeps every avatar at least MIN_AVATAR_PX drawn. The area clears the score
 * strip however many rows it wraps to (the kit's playArea). One crew's column
 * is centred, away from the clock; two or three crews' columns reach the right
 * side, so they start under the clock. The race bar always starts under it.
 */
export function layoutFor(count: number, players: number, levelWidth: number, tile: number): { area: Rect; views: Rect[]; zoom: number; bar: Rect } {
  const area = playArea({ players, clock: count > 1 });
  const barTop = Math.max(area.y, playArea({ players, clock: true }).y) + RACE_BAR_DROP;
  const bar = { x: area.x + area.w - RACE_BAR_W, y: barTop, w: RACE_BAR_W, h: area.y + area.h - barTop };
  if (count === 1) {
    const w = LEVEL_COLS * SOLO_TILE_PX;
    return { area, views: splitViews(1, w / area.h, area), zoom: SOLO_TILE_PX / tile, bar };
  }
  const cols = { ...area, w: area.w - RACE_BAR_W - RACE_BAR_GAP };
  const gap = 24;
  const colW = (cols.w - gap * (count - 1)) / count;
  const views = splitViews(count, colW / cols.h, cols, gap);
  const fit = views[0]!.w / levelWidth;
  return { area, views, zoom: Math.max(fit, MIN_AVATAR_PX / (BODY_SIZE * AVATAR_SIZE)), bar };
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const levelCount = Math.min(LEVELS.length, Math.max(1, Number(ctx.options.levels ?? LEVELS.length) || LEVELS.length));
    let levelIndex = Math.min(resume?.level ?? 0, levelCount - 1);
    // Refreshed in the break after the last level: the results are all that is left.
    const overAtStart = (resume?.level ?? 0) >= levelCount;

    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, { player, tally: { id: player.id, ...emptyStats(), ...(resume?.tallies[player.id] ?? {}) } });
    }
    const inSeatOrder = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);

    const makeCrew = (ids: PlayerId[], i: number): Crew => ({
      n: i + 1,
      ids,
      climb: null,
      cam: null,
      camp: -1,
      upAt: null,
      place: 0,
      votes: new Map(),
      holding: new Map(),
      shownVotes: 0,
    });

    // Saves from before elapsedMs: the level clock's own reckoning.
    const resumedElapsed = resume ? (resume.elapsedMs ?? LEVEL_MS - resume.leftMs) : 0;
    // Resumed mid-level, every crew keeps its copy and its number until the next level, even one a kick emptied.
    let keepCrews = !!resume && resumedElapsed > 0;
    let crews: Crew[] = [];
    if (resume) {
      crews = resume.crews.map((ids, i) => {
        const crew = makeCrew(
          ids.filter((id) => seats.has(id)),
          i,
        );
        crew.camp = resume.camps[i] ?? -1;
        crew.upAt = resume.up[i] ?? null;
        // One left on their own can't climb: they wait.
        if (crew.ids.length < 2 && crew.upAt === null) crew.ids = [];
        return crew;
      });
      if (crews.every((c) => c.ids.length === 0)) crews = [];
    }
    if (crews.length === 0) {
      keepCrews = false;
      crews = formTeams(inSeatOrder().map((s) => s.player.id), { random: ctx.random }).map(makeCrew);
    }
    const solo = resume?.solo ?? crews.length === 1;

    let stage: Stage = 'ready';
    let dead = false;
    let levelStart = 0;
    let endsAt = 0;
    let hurry = resume?.hurry ?? false;
    let tense = false;
    let savedAt = 0;
    let views: Rect[] = [];
    let bar: Rect = PLAY_AREA;
    let level: Level = levelAt(levelIndex);

    const crewOf = (id: PlayerId): Crew | undefined => crews.find((c) => c.ids.includes(id));
    const note = (id: PlayerId): { color: number } | undefined => {
      const p = seats.get(id)?.player;
      return p ? { color: colorIndex(p.color.id) } : undefined;
    };
    const phone = (seat: Seat): PhoneState => ({ points: seat.tally.points, level: levelIndex + 1, levels: levelCount });

    /** A seat's stats with what its current climb has added. */
    const statsOf = (seat: Seat): Stats => {
      const c = crewOf(seat.player.id)?.climb?.climbers.get(seat.player.id);
      const t = seat.tally;
      return {
        points: t.points,
        timeMs: t.timeMs,
        catches: t.catches + (c?.catches ?? 0),
        anchorMs: t.anchorMs + (c?.anchorMs ?? 0),
        swung: t.swung + (c?.swung ?? 0),
      };
    };
    /** Moves a climb's stats into the tallies (the climb is about to go). */
    const foldStats = (crew: Crew): void => {
      for (const id of crew.ids) {
        const seat = seats.get(id);
        const c = crew.climb?.climbers.get(id);
        if (!seat || !c) continue;
        seat.tally.catches += c.catches;
        seat.tally.anchorMs += c.anchorMs;
        seat.tally.swung += c.swung;
        c.catches = 0;
        c.anchorMs = 0;
        c.swung = 0;
      }
    };

    /** `next`: saved as the start of the next level (in the break, once this level's points are in). */
    const save = (next = false): void => {
      savedAt = ctx.time.now();
      ctx.checkpoint({
        level: next ? levelIndex + 1 : levelIndex,
        solo,
        crews: crews.map((c) => [...c.ids]),
        camps: crews.map((c) => (next ? -1 : c.camp)),
        up: crews.map((c) => (next ? null : c.upAt)),
        leftMs: stage === 'climbing' && !next ? Math.max(0, endsAt - ctx.time.now()) : LEVEL_MS,
        elapsedMs: stage === 'climbing' && !next ? ctx.time.now() - levelStart : 0,
        hurry: next ? false : hurry,
        tallies: Object.fromEntries(inSeatOrder().map((s) => [s.player.id, statsOf(s)])),
      });
    };

    const showScores = (): void => {
      ctx.hud.scores(
        inSeatOrder().map((s) => {
          // Dimmed: sitting this level out, without a crew.
          const crew = crewOf(s.player.id);
          return { playerId: s.player.id, value: s.tally.points, out: stage === 'climbing' && !crew };
        }),
      );
    };

    // --- Laying out the TV ---

    const bodiesOf = (crew: Crew): Body[] =>
      crew.climb ? crew.ids.map((id) => getBody(crew.climb!.world, id)).filter((b): b is Body => !!b) : [];

    // --- Levels ---

    /** Builds the level's copies and gives everyone their controller. The clock starts in goLevel. */
    const setupLevel = (): void => {
      // A level from its start deals new crews if a kick broke one, so nobody waits.
      if (!keepCrews) reform();
      keepCrews = false;
      level = levelAt(levelIndex);
      const shape = layoutFor(crews.length, seats.size, level.width, level.tile);
      views = shape.views;
      bar = shape.bar;
      const zoom = shape.zoom;
      const camps = campsOf(level);
      const summit = thingsOf(level, 'summit')[0];
      const seed = ctx.random.int(1, 2 ** 31 - 1);
      const places = levelPlaces(crews.map((c) => c.upAt));
      crews.forEach((crew, i) => {
        crew.place = places[i] ?? 0;
        const startIn = crew.upAt !== null && summit ? thingRect(summit) : crew.camp >= 0 && camps[crew.camp] ? thingRect(camps[crew.camp]!) : null;
        crew.climb = createClimb(level, crew.ids, { seed: seed + i, area: startIn });
        crew.cam = createCamera(crew.climb.world, { mode: 'follow', viewport: views[i] ?? FULL_VIEW, zoom, margin: 2 * level.tile, rate: 4 });
        snapCamera(crew.cam, crew.climb.world, bodiesOf(crew));
        crew.votes.clear();
        crew.holding.clear();
        crew.shownVotes = 0;
        for (const id of crew.ids) {
          const p = seats.get(id)?.player;
          if (p && !p.connected) setAwake(crew.climb, id, false);
        }
      });
      for (const seat of seats.values()) {
        const crew = crewOf(seat.player.id);
        if (!crew) ctx.controller.set(seat.player, waitScreen(phone(seat)));
        else if (crew.upAt !== null) ctx.controller.set(seat.player, upScreen(phone(seat), solo ? null : crew.place || null, solo ? starsFor(crew.upAt, LEVELS[levelIndex]!.par) : null));
        else ctx.controller.set(seat.player, climbScreen(phone(seat)));
      }
    };

    /** GO: the level clock starts (or carries on after a refresh, `elapsedMs` into the level). */
    const goLevel = (leftMs: number, elapsedMs: number): void => {
      const now = ctx.time.now();
      levelStart = now - elapsedMs;
      endsAt = now + leftMs;
      stage = 'climbing';
      tense = false;
      ctx.hud.timer({ endsAt, totalMs: hurry ? HURRY_MS : LEVEL_MS });
      save();
      showScores();
    };

    const resetCrew = (crew: Crew, fell: boolean): void => {
      if (!crew.climb) return;
      const camps = crew.climb.camps;
      const spots = crew.camp >= 0 && camps[crew.camp] ? spotsIn(thingRect(camps[crew.camp]!), crew.ids.length) : spawnSpots(level, crew.ids.length);
      placeCrew(crew.climb, spots);
      if (crew.cam) snapCamera(crew.cam, crew.climb.world, bodiesOf(crew));
      ctx.audio.sfx(fell ? 'fall' : 'whoosh');
      for (const id of crew.ids) ctx.controller.buzz(id, fell ? 'hit' : 'tap');
    };

    const crewUp = (crew: Crew, now: number): void => {
      crew.upAt = now - levelStart;
      crew.place = levelPlaces(crews.map((c) => c.upAt))[crews.indexOf(crew)] ?? 1;
      const stars = starsFor(crew.upAt, LEVELS[levelIndex]!.par);
      for (const id of crew.ids) {
        const seat = seats.get(id);
        if (!seat) continue;
        ctx.controller.set(seat.player, upScreen(phone(seat), solo ? null : crew.place, solo ? stars : null));
        ctx.controller.buzz(seat.player, 'win');
      }
      ctx.audio.sfx('goal');
      ctx.hud.banner(solo || crews.length === 1 ? 'Top' : `Crew ${crew.n} up`, { tone: 'good' });
      const climbing = crews.filter((c) => c.climb && c.upAt === null && c.ids.length >= 2);
      if (!hurry && climbing.length > 0 && endsAt - now > HURRY_MS) {
        hurry = true;
        endsAt = now + HURRY_MS;
        ctx.hud.timer({ endsAt, totalMs: HURRY_MS });
      }
      save();
      showScores();
    };

    const finishLevel = (): void => {
      if (stage !== 'climbing') return;
      stage = 'break';
      const ups = crews.map((c) => c.upAt);
      const points = levelPoints(ups);
      const par = LEVELS[levelIndex]!.par;
      crews.forEach((crew, i) => {
        foldStats(crew);
        for (const id of crew.ids) {
          const seat = seats.get(id);
          if (!seat) continue;
          seat.tally.points += solo ? starsFor(crew.upAt, par) : points[i]!;
          seat.tally.timeMs += crew.upAt ?? LEVEL_MS;
          if (crew.upAt === null) ctx.controller.set(seat.player, timeScreen(phone(seat)));
          else ctx.controller.patch(seat.player, 'state', { score: seat.tally.points });
        }
      });
      // Anyone waiting without a crew sat this level out.
      for (const seat of seats.values()) if (!crewOf(seat.player.id)) seat.tally.timeMs += LEVEL_MS;
      // The points are in: a refresh in the break goes on to the next level (or the results).
      save(true);
      ctx.hud.timer(null);
      ctx.audio.sfx('round-end');
      if (tense) ctx.audio.music('chill');
      showScores();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (levelIndex + 1 >= levelCount || seats.size < 2) {
          finishGame();
          return;
        }
        levelIndex += 1;
        reform();
        hurry = false;
        for (const crew of crews) {
          crew.camp = -1;
          crew.upAt = null;
          crew.place = 0;
        }
        for (const seat of seats.values()) ctx.controller.set(seat.player, levelScreen(phone(seat)));
        save();
        // The card runs on real time: the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Level ${levelIndex + 1}`, { subtitle: LEVELS[levelIndex]!.name }).then(() => {
          if (dead || stage !== 'break') return;
          setupLevel();
          goLevel(LEVEL_MS, 0);
        });
      });
    };

    /** Crews stay together unless a kick broke one up; then everyone is dealt into fresh crews. */
    const reform = (): void => {
      const all = inSeatOrder().map((s) => s.player.id);
      const placed = crews.flatMap((c) => c.ids);
      if (crews.every((c) => c.ids.length >= 2) && placed.length === all.length) return;
      crews = formTeams(all, { random: ctx.random }).map(makeCrew);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const tallies = inSeatOrder().map((s) => ({ id: s.player.id, ...statsOf(s) }));
      ctx.end({ placements: placements(tallies, solo), awards: awards(tallies, M) });
    };

    const checkLevelEnd = (now: number): void => {
      if (stage !== 'climbing') return;
      const climbing = crews.filter((c) => c.climb && c.upAt === null && c.ids.length >= 2);
      if (climbing.length === 0 || now >= endsAt) finishLevel();
    };

    // --- Each step ---

    const padOf = (id: PlayerId): Pad => {
      const p = seats.get(id)?.player;
      if (!p) return { x: 0, y: 0, grab: false };
      const a = ctx.input.axis(p, 'move');
      return { x: a.x, y: a.y, grab: ctx.input.held(p, 'grab') || ctx.input.pressed(p, 'grab') };
    };

    const onEvents = (crew: Crew, events: ClimbEvent[]): void => {
      let fell = false;
      for (const e of events) {
        if (e.type === 'grab') {
          ctx.audio.sfx('tap', { ...note(e.id), gain: 0.7 });
          ctx.controller.buzz(e.id, 'tap');
        } else if (e.type === 'hop' || e.type === 'pull-up' || e.type === 'haul') {
          ctx.audio.sfx('jump', { ...note(e.id), gain: 0.6 });
          if (e.type === 'haul') ctx.controller.buzz(e.id, 'tap');
        } else if (e.type === 'catch') {
          ctx.audio.sfx('hit', { ...note(e.faller), gain: 0.7 });
          ctx.controller.buzz(e.faller, 'hit');
        } else if (e.type === 'stop') {
          ctx.audio.sfx('bounce', { gain: 0.5 });
        } else if (e.type === 'brittle') {
          ctx.audio.sfx('crumble');
        } else if (e.type === 'pit') {
          fell = true;
        }
      }
      if (fell) resetCrew(crew, true);
    };

    const stepVotes = (crew: Crew, now: number): void => {
      if (!crew.climb) return;
      const awake = crew.ids.filter((id) => crew.climb!.climbers.get(id)?.awake && seats.get(id)?.player.connected);
      for (const id of crew.ids) {
        const p = seats.get(id)?.player;
        if (!p) continue;
        if (!ctx.input.held(p, 'reset')) {
          crew.holding.set(id, 0);
          continue;
        }
        const held = crew.holding.get(id) ?? 0;
        if (held < 0) continue;
        const next = held + STEP_MS;
        crew.holding.set(id, next);
        if (next >= RESET_HOLD_MS) {
          crew.votes.set(id, now);
          crew.holding.set(id, -1);
          ctx.audio.sfx('select', note(id));
        }
      }
      const live = liveVotes(crew.votes, awake, now, VOTE_MS);
      const need = votesNeeded(awake.length);
      if (live.length > 0 && live.length >= need) {
        crew.votes.clear();
        resetCrew(crew, false);
      }
      const shown = crew.votes.size === 0 ? 0 : live.length;
      if (shown !== crew.shownVotes) {
        crew.shownVotes = shown;
        for (const id of crew.ids) ctx.controller.patch(id, 'reset', { pips: shown > 0 ? { filled: shown, total: need } : null });
      }
    };

    // --- Players ---

    ctx.on('playerLeft', (player) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      seats.delete(player.id);
      const crew = crewOf(player.id);
      if (crew) {
        if (crew.climb) removeClimber(crew.climb, player.id);
        crew.ids = crew.ids.filter((id) => id !== player.id);
        crew.votes.delete(player.id);
        crew.holding.delete(player.id);
        // One left on their own can't climb: they wait for the next level's crews.
        if (crew.ids.length === 1 && crew.upAt === null && stage !== 'over') {
          const last = crew.ids[0]!;
          if (crew.climb) removeClimber(crew.climb, last);
          crew.ids = [];
          const lone = seats.get(last);
          if (lone) ctx.controller.set(lone.player, waitScreen(phone(lone)));
        }
      }
      showScores();
      if (stage === 'climbing') {
        save();
        checkLevelEnd(ctx.time.now());
      }
    });

    ctx.on('playerDisconnected', (player) => {
      const crew = crewOf(player.id);
      if (crew?.climb) setAwake(crew.climb, player.id, false);
    });
    ctx.on('playerReconnected', (player) => {
      const crew = crewOf(player.id);
      if (crew?.climb) setAwake(crew.climb, player.id, true);
    });

    // --- Drawing ---

    const lerp = (b: Body, alpha: number): { x: number; y: number } => ({ x: b.px + (b.x - b.px) * alpha, y: b.py + (b.y - b.py) * alpha });

    const drawFurniture = (g: CanvasRenderingContext2D, crew: Crew, alpha: number): void => {
      const climb = crew.climb!;
      const t = ctx.theme;
      const world = climb.world;
      const tile = world.level.tile;
      const now = world.state.time;
      if (climb.summit) drawSummit(g, t, thingRect(climb.summit), tile, now);
      climb.camps.forEach((camp, i) => drawCampFlag(g, t, camp.x - camp.w / 2 + tile * 0.3, camp.y + camp.h / 2, tile, i <= crew.camp, now));
      const held = (kind: 'peg' | 'hook', id: string): boolean => [...climb.climbers.values()].some((c) => c.hold?.kind === kind && c.hold.id === id);
      for (const hook of hooks(climb)) {
        const first = hook.stops[0]!;
        const last = hook.stops[hook.stops.length - 1]!;
        drawWire(g, t, { x: first.x + hook.w / 2, y: first.y + hook.h / 2 }, { x: last.x + hook.w / 2, y: last.y + hook.h / 2 }, tile);
        const hx = hook.px + (hook.x - hook.px) * alpha + hook.w / 2;
        const hy = hook.py + (hook.y - hook.py) * alpha + hook.h / 2;
        drawHook(g, t, hx, hy, tile, held('hook', hook.id));
      }
      for (const peg of climb.pegs) {
        if (peg.goneUntil > now) {
          drawPegGhost(g, t, peg.x, peg.y, tile);
          continue;
        }
        drawMarker(g, t, 'anchor', peg.x, peg.y, tile * 0.6, { on: held('peg', peg.id) });
        if (peg.brittle) drawCracks(g, t, peg.x, peg.y, tile * 0.6, peg.crackedAt === null ? 0 : Math.min(1, (now - peg.crackedAt) / BRITTLE_MS), now);
      }
    };

    const drawCrew = (g: CanvasRenderingContext2D, crew: Crew, alpha: number, view: View): void => {
      const climb = crew.climb!;
      const t = ctx.theme;
      const world = climb.world;
      const px = 1 / view.camera.zoom;
      const now = world.state.time;
      const up = crew.upAt !== null;
      withCamera(g, view.camera, view.viewport, () => {
        drawZones(g, t, world, view, 'back');
        drawTiles(g, t, world, view, {
          drawTile: (g2, tile, _col, _row, r) => {
            if (tile.name === 'slick') drawSlick(g2, t, r);
          },
        });
        drawPlatforms(g, t, world, view, alpha);
        drawFurniture(g, crew, alpha);
        for (const rope of climb.ropes) {
          const a = getBody(world, rope.a);
          const b = getBody(world, rope.b);
          const link = getLink(world, rope.id);
          if (!a || !b || !link) continue;
          drawRope(g, t, lerp(a, alpha), lerp(b, alpha), link.length, rope.atStop || now - rope.stopAt < 300, now, px);
        }
        drawBodies(g, ctx, world, view, alpha, {
          size: AVATAR_SIZE,
          minPx: MIN_AVATAR_PX,
          expression: (body, player) => {
            if (!player.connected) return 'asleep';
            if (up) return 'cheer';
            if (!body.pinned && !body.ground && body.vy > CATCH_SPEED) return 'hit';
            return climb.climbers.get(body.id)?.hold ? 'happy' : undefined;
          },
        });
        for (const id of crew.ids) {
          const c = climb.climbers.get(id);
          const p = seats.get(id)?.player;
          if (!c?.hold || !p) continue;
          const hand = holdPoint(climb, c.hold);
          if (hand) drawFist(g, hand.x, hand.y, p.color, px);
        }
        drawZones(g, t, world, view, 'front');
      });
      // Up at the summit the crew stands in a huddle, cheering: no tags piled on top of each other.
      if (!up) drawNameTags(g, ctx, world, view, alpha, { size: AVATAR_SIZE, minPx: MIN_AVATAR_PX, scale: TAG_SCALE, minScale: TAG_MIN_SCALE });
    };

    const raceLanes = (): RaceLane[] =>
      crews
        .filter((c) => c.climb)
        .map((crew) => {
          const climb = crew.climb!;
          return {
            crew: crew.n,
            place: crew.upAt !== null ? crew.place || 1 : 0,
            camps: climb.camps.map((camp, i) => ({ at: progress(climb, camp.y + camp.h / 2 - BODY_SIZE / 2), lit: i <= crew.camp })),
            members: crew.ids
              .map((id) => ({ player: seats.get(id)?.player, body: getBody(climb.world, id) }))
              .filter((m): m is { player: Player; body: Body } => !!m.player && !!m.body)
              .map((m) => ({ player: m.player, at: progress(climb, m.body.y) })),
          };
        });

    // --- Start ---

    setupLevel();

    return {
      start() {
        if (overAtStart) {
          finishGame();
          return;
        }
        goLevel(resume?.leftMs ?? LEVEL_MS, resumedElapsed);
      },

      update() {
        // Once a level ends its copies stand still: nobody drops off a hold while the phones say Time.
        if (stage !== 'climbing') return;
        const now = ctx.time.now();
        for (const crew of crews) {
          if (!crew.climb || crew.ids.length === 0) continue;
          const live = crew.upAt === null;
          const pads = new Map<string, Pad>();
          if (live) for (const id of crew.ids) pads.set(id, padOf(id));
          onEvents(crew, stepClimb(crew.climb, pads, STEP_MS));
          if (crew.cam) updateCamera(crew.cam, crew.climb.world, bodiesOf(crew), STEP_MS);
          if (!live) continue;
          stepVotes(crew, now);
          const passed = passedCamp(crew.climb);
          if (passed > crew.camp) {
            crew.camp = passed;
            ctx.audio.sfx('chime');
            save();
          }
          if (crewIsUp(crew.climb)) crewUp(crew, now);
        }
        if (stage !== 'climbing') return;
        if (now - savedAt >= SAVE_EVERY_MS) save();
        if (!tense && endsAt - now <= TENSE_MS) {
          tense = true;
          ctx.audio.music('tense');
        }
        checkLevelEnd(now);
      },

      render(g, stepAlpha) {
        const t = ctx.theme;
        // Only a running level moves between steps; a still one is drawn where it stopped.
        const alpha = stage === 'climbing' ? stepAlpha : 1;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
        const shown = crews.filter((c) => c.climb && c.cam);
        // One crew: its scenery fills the stage either side of its column.
        if (crews.length === 1 && shown[0]) drawBackdrop(g, t, viewOf(shown[0].cam!, alpha, FULL_VIEW), 'hills');
        for (const crew of crews) {
          if (!crew.climb || !crew.cam) continue;
          const view = viewOf(crew.cam, alpha);
          drawBackdrop(g, t, view, 'hills');
          if (crew.ids.length > 0) drawCrew(g, crew, alpha, view);
          else {
            // A kick broke this crew up mid-level: its copy stands empty, faded, until the next level.
            g.save();
            g.globalAlpha = 0.55;
            g.fillStyle = t['world-bg'];
            g.fillRect(view.viewport.x, view.viewport.y, view.viewport.w, view.viewport.h);
            g.restore();
          }
          // A frame round the column.
          g.save();
          g.beginPath();
          g.roundRect(view.viewport.x, view.viewport.y, view.viewport.w, view.viewport.h, t['radius-m']);
          g.lineWidth = t['outline-width'];
          g.strokeStyle = t.outline;
          g.stroke();
          g.restore();
          const need = votesNeeded(crew.ids.filter((id) => seats.get(id)?.player.connected).length);
          if (crews.length > 1 || crew.shownVotes > 0) {
            drawCrewBadge(g, t, view.viewport.x + 14, view.viewport.y + 14, crews.length > 1 ? crew.n : null, crew.shownVotes, need, crew.upAt !== null);
          }
        }
        drawRaceBar(g, t, bar, raceLanes(), (player, x, y, size) => ctx.drawAvatar(g, player, x, y, size, { expression: player.connected ? 'idle' : 'asleep' }));
      },

      destroy() {
        dead = true;
        for (const crew of crews) {
          crew.climb = null;
          crew.cam = null;
        }
        seats.clear();
      },
    };
  },
});

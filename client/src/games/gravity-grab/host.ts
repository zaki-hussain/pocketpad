// Gravity Grab (client/src/games/gravity-grab/DESIGN.md): a side-view arena on
// one screen. Everyone walks the floor or the ceiling under their own gravity;
// Flip turns yours over, and anyone touching you flips with you. Gaps in the
// floor and ceiling open onto the void, spikes line some surfaces: catch a
// rival in the wrong spot, flip, and drop them. Three hearts a round, last one
// standing wins it, three rounds on three arenas, most points wins.
//
// The platform kit runs the bodies, gravity, tiles, movers, camera and
// drawing; rules.ts holds the game's own rules (grabs, credit, hearts, points);
// arenas.ts the levels; art.ts the extra drawing. This file joins them to the
// SDK: phones, the score strip, rounds, checkpoints. A checkpoint at each
// round's start and end holds the round to play and the points: a host refresh
// replays the round under way, or goes on to the next one (or the results)
// from the break.

import type { ControllerScreen, MessageScreen } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, lerp, withCamera } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  AVATAR_MIN_PX,
  RUN_ACCEL,
  TAG_MIN_SCALE,
  TILE,
  addBody,
  bodiesNear,
  createCamera,
  createWorld,
  crumbleTile,
  drawScene,
  getBody,
  makeTileset,
  parseLevel,
  playArea,
  readPad,
  removeBody,
  setGravity,
  setTile,
  stepWorld,
  teleport,
  thingsOf,
  tileAt,
  updateCamera,
  viewOf,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, Level, Tuning, World, WorldEvent } from '../_platform-kit/index.ts';
import { ARENA_ASPECT, ARENA_TILES, HELD_SPIKES, arenaFor } from './arenas.ts';
import { drawBoots, drawCap, drawDizzy, drawHalo, drawHeartRow, drawPop, drawRing, drawVoidCell } from './art.ts';
import { manifest } from './manifest.ts';
import {
  BACK_MS,
  CRUMBLE_EVERY_MS,
  FLIP_REST_MS,
  HEARTS,
  Match,
  ROUNDS,
  ROUND_MS,
  crumbleDue,
  crumblePlan,
  farthestSpot,
  startSpots,
  surfaceSpots,
} from './rules.ts';
import type { Spot, Totals, Way } from './rules.ts';

export interface Saved extends Totals {
  /** The round to play, from 1. */
  round: number;
}

// ---------------------------------------------------------------------------
// The feel, in world units (a tile is TILE), so both arena sizes play alike.
// ---------------------------------------------------------------------------

export const WORLD_TUNING: Partial<Tuning> = {
  gravity: 45 * TILE,
  fallGravity: 1,
  maxFall: 18 * TILE,
  runSpeed: 6 * TILE,
  airAccel: 0.7 * RUN_ACCEL,
  bodyContact: 'soft',
};
/** A player's box, square so it turns with gravity. */
export const BODY = Math.round(0.8 * TILE);
/** The avatar is drawn this many times the box. */
export const AVATAR_SCALE = 1.45;
/** A flip takes along anyone whose box is this close to the flipper's. */
export const GRAB_REACH = Math.round(0.3 * TILE);
/** Landings faster than this make a sound. */
const LOUD_LANDING = 9 * TILE;
const BREAK_MS = 2600;
const TENSE_AT_MS = ROUND_MS - 10_000;
const EFFECT_MS = 900;

// ---------------------------------------------------------------------------
// Room on the TV. The arena is framed whole in the kit's playArea, clear of
// the round clock and of the score strip at its widest. It is worked out once,
// from the players at the start, so it never moves; leavers only shrink the
// strip. The widest strip a game can reach: up to 8 players, two-digit points
// (at most 3 x (7 x 3 + 3) = 72) and hearts; from 9, three digits (12 players
// could reach 108) and no hearts.
// ---------------------------------------------------------------------------

/**
 * A strip cell with points to 99 and three hearts, full size (up to 8
 * players), measured on the TV: Arcade 298, Midnight 293, Cute 291,
 * Sketchbook 287. Four to a row: 5-8 players take two rows.
 */
export const STRIP_CELL = 300;
/**
 * From this many players the strip leaves the hearts out: with them its small
 * cells (255-264 wide at two digits) wrap to a third row at 11-12 players,
 * which would take 80 px (a tenth) off the arena's height. Each player's
 * hearts then show past their name tag, and on their phone.
 */
export const HEARTS_OFF_FROM = 9;

/** Whether the score strip shows hearts with this many players. */
export const stripHearts = (players: number): boolean => players < HEARTS_OFF_FROM;

/** Where the arena goes on the TV with this many players. */
export function arenaView(players: number): Rect {
  const cell = stripHearts(players) ? { cellWidth: STRIP_CELL } : { digits: 3 };
  return playArea({ players, ...cell, clock: true, aspect: ARENA_ASPECT });
}

/** The kit's name tags: their scale at zoom 1, and how far past the head their far edge is at scale 1 (22 out, 42 tall). */
const TAG_SCALE = 0.8;
const TAG_REACH = 43;
/** Hearts by an avatar: half a heart, and the gap from the name tag, in stage pixels. */
const HEART_S = 7;
const HEART_GAP = 3;

// ---------------------------------------------------------------------------
// The crumbling ends, on the kit's world.
// ---------------------------------------------------------------------------

/** The round's crumble steps: those that take some of the floor or the ceiling. */
export function arenaCrumblePlan(world: World): number[][] {
  const { cols, rows } = world.level;
  return crumblePlan(cols, (col) => [0, rows - 1].some((row) => tileAt(world, col, row).name === 'ground'));
}

/** Cracks the floor and ceiling in these columns, and any spikes standing on them: they shake, flash and go together. */
export function crackColumns(world: World, cols: readonly number[]): void {
  const rows = world.level.rows;
  const sides = [
    { row: 0, held: 1 },
    { row: rows - 1, held: rows - 2 },
  ];
  for (const col of cols) {
    for (const side of sides) {
      if (tileAt(world, col, side.row).name !== 'ground') continue;
      setTile(world, col, side.row, 'crack');
      crumbleTile(world, col, side.row);
      const spikes = HELD_SPIKES[tileAt(world, col, side.held).name];
      if (!spikes) continue;
      setTile(world, col, side.held, spikes);
      crumbleTile(world, col, side.held);
    }
  }
}

type Stage = 'ready' | 'playing' | 'break' | 'over';

interface Ring {
  x: number;
  y: number;
  color: PlayerColor;
  at: number;
}
interface Pop {
  id: PlayerId;
  x: number;
  y: number;
  at: number;
}
interface Tumble {
  player: Player;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 1 when falling down the screen, -1 up. */
  down: number;
  at: number;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const players = new Map<PlayerId, Player>(ctx.players.map((p) => [p.id, p]));
    const match = new Match([...players.keys()], resume);
    const tiles = makeTileset(ARENA_TILES);
    let level: Level | null = null;
    let world: World | null = null;
    let cam: CameraState | null = null;
    let large = false;
    let stage: Stage = 'ready';
    let roundStart = 0;
    /** The round's crumble steps (columns), and how many have gone. */
    let plan: number[][] = [];
    let crumbled = 0;
    let tense = false;
    let winners: PlayerId[] = [];
    let dead = false;
    /** Flip presses since the last step, in order. */
    const flips: PlayerId[] = [];
    const rings: Ring[] = [];
    const pops: Pop[] = [];
    const tumbles: Tumble[] = [];
    const heartsInStrip = stripHearts(ctx.players.length);
    const viewport = arenaView(ctx.players.length);

    const sorted = (): Player[] => [...players.values()].sort((a, b) => a.index - b.index);
    const note = (p: Player): { color: number } => ({ color: colorIndex(p.color.id) });
    const bodyOf = (id: PlayerId): Body | undefined => (world ? getBody(world, id) : undefined);
    const wayOf = (id: PlayerId): Way => (bodyOf(id)?.gravity === 'up' ? 'up' : 'down');
    /** A server time `ms` of game time from now, for a button's `cooldownUntil`. */
    const serverIn = (ms: number): number => ctx.time.timerBar('flip', ms).endsAt;

    // --- Phones ---

    const heartsOf = (id: PlayerId) => ({ filled: match.get(id)?.hearts ?? 0, total: HEARTS });
    const pointsOf = (id: PlayerId): number => match.get(id)?.points ?? 0;
    const playScreen = (p: Player): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move', mode: 'horizontal' },
      right: [{ type: 'button', id: 'flip', label: 'Flip', icon: 'rotate', cooldownMs: FLIP_REST_MS }],
      status: { type: 'status', id: 'state', hearts: heartsOf(p.id), score: pointsOf(p.id) },
    });
    const outScreen = (p: Player, place: number, text: string): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', place, text, tone: 'bad', score: pointsOf(p.id) },
    });
    const winScreen = (p: Player): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', tone: 'good', score: pointsOf(p.id) },
    });
    const nextScreen = (p: Player): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: `Round ${round}`, score: pointsOf(p.id), busy: true },
    });

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((p) => ({
          playerId: p.id,
          value: pointsOf(p.id),
          ...(heartsInStrip ? { hearts: heartsOf(p.id) } : {}),
          out: stage === 'playing' && !!match.get(p.id)?.out,
        })),
      );
    };

    // --- Rounds ---

    /** Builds the round's arena and puts everyone in it; play starts with startPlay. */
    const setupRound = (): void => {
      const pick = arenaFor(round, players.size);
      large = pick.large;
      level = parseLevel(pick.source, tiles);
      world = createWorld(level, { seed: ctx.random.int(1, 2 ** 31 - 1), tuning: WORLD_TUNING });
      match.startRound();
      const spawns: Spot[] = thingsOf(level, 'spawn').map((s) => ({ x: s.x, y: s.y, way: s.row <= 1 ? 'up' : 'down' }));
      const spots = startSpots(
        players.size,
        spawns.filter((s) => s.way === 'down'),
        spawns.filter((s) => s.way === 'up'),
      );
      const half = level.width / 2;
      ctx.random.shuffle(sorted()).forEach((p, i) => {
        const spot = spots[i]!;
        const body = addBody(world!, { id: p.id, x: spot.x, y: spot.y, w: BODY, h: BODY, gravity: spot.way, facing: spot.x < half ? 1 : -1 });
        body.angle = spot.way === 'up' ? Math.PI : 0;
      });
      cam = createCamera(world, { mode: 'fit', viewport });
      plan = arenaCrumblePlan(world);
      crumbled = 0;
      winners = [];
      flips.length = 0;
      rings.length = 0;
      pops.length = 0;
      tumbles.length = 0;
      // The score strip waits for GO: during the how-to-play screen it would cover the title.
      for (const p of players.values()) ctx.controller.set(p, playScreen(p));
    };

    const startPlay = (): void => {
      stage = 'playing';
      roundStart = ctx.time.now();
      ctx.checkpoint({ round, ...match.totals() });
      ctx.hud.timer({ endsAt: roundStart + ROUND_MS, totalMs: ROUND_MS });
      if (tense) ctx.audio.music('action');
      tense = false;
      showScores();
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.end({ placements: match.placements(), awards: match.awards() });
    };

    /** Ends the round: several winners when the clock ran out, none for a draw. */
    const finishRound = (ids: PlayerId[]): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      winners = ids;
      flips.length = 0;
      ctx.hud.timer(null);
      match.winRound(ids);
      for (const id of ids) {
        const p = players.get(id);
        if (!p) continue;
        ctx.controller.set(p, winScreen(p));
        ctx.controller.buzz(p, 'win');
      }
      const first = players.get(ids[0] ?? '');
      if (ids.length === 1 && first) ctx.hud.banner(`${first.name} wins`, { player: first, tone: 'good' });
      else if (ids.length > 1) ctx.hud.banner('Shared win', { tone: 'good' });
      else ctx.hud.banner('Draw');
      ctx.audio.sfx('round-end');
      showScores();
      // Saved before the break: a refresh now goes on to the next round, or to the results.
      round += 1;
      ctx.checkpoint({ round, ...match.totals() });
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (round > ROUNDS || players.size < 2) {
          finishGame();
          return;
        }
        for (const p of players.values()) ctx.controller.set(p, nextScreen(p));
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`, { subtitle: arenaFor(round, players.size).arena.name }).then(() => {
          if (dead || stage !== 'break') return;
          setupRound();
          startPlay();
        });
      });
    };

    const checkRoundEnd = (now: number): void => {
      if (stage !== 'playing') return;
      const result = match.roundResult(now - roundStart);
      if (result) finishRound(result.winners);
    };

    // --- Flips, drops and coming back ---

    const near = (id: PlayerId): PlayerId[] => {
      const body = bodyOf(id);
      if (!body || !world) return [];
      return bodiesNear(world, body, GRAB_REACH)
        .filter((b) => b.kind === 'player')
        .map((b) => b.id);
    };

    const applyFlips = (now: number): void => {
      if (flips.length === 0) return;
      for (const r of match.flip(flips.splice(0), now, wayOf, near)) {
        const body = bodyOf(r.by);
        const p = players.get(r.by);
        if (!body || !p) continue;
        setGravity(body, r.to);
        rings.push({ x: body.x, y: body.y, color: p.color, at: now });
        ctx.audio.sfx('whoosh', note(p));
        for (const id of r.grabbed) {
          const grabbed = bodyOf(id);
          const gp = players.get(id);
          if (!grabbed || !gp) continue;
          setGravity(grabbed, r.to);
          // Locked for the dizziness, or the rest of their own flip if that runs longer.
          ctx.controller.patch(gp, 'flip', { cooldownUntil: serverIn(match.lockedUntil(id) - now) });
          ctx.controller.buzz(gp, 'hit');
        }
        if (r.grabbed.length > 0) ctx.audio.sfx('push', note(p));
      }
    };

    const dropPlayer = (id: PlayerId, now: number, how: 'hazard' | 'out'): void => {
      if (stage !== 'playing' || !level) return;
      const p = players.get(id);
      const body = bodyOf(id);
      if (!p || !body || !body.active) return;
      const result = match.drop(id, now);
      if (!result) return;
      body.active = false;
      const down = body.gravity === 'up' ? -1 : 1;
      const y = clamp(body.y, 0, level.height);
      // Spikes throw you back a little first; a gap just swallows you.
      tumbles.push({ player: p, x: body.x, y, vx: body.vx * 0.4, vy: how === 'hazard' ? -down * 7 * TILE : down * 10 * TILE, down, at: now });
      if (how === 'out') rings.push({ x: body.x, y, color: p.color, at: now });
      ctx.audio.sfx('fall', note(p));
      const dropper = result.by ? players.get(result.by) : undefined;
      if (dropper) {
        const db = bodyOf(dropper.id);
        pops.push({ id: dropper.id, x: db?.x ?? body.x, y: db?.y ?? body.y, at: now });
        ctx.controller.patch(dropper, 'state', { score: pointsOf(dropper.id) });
        ctx.controller.buzz(dropper, 'tap');
      }
      if (result.out) {
        ctx.controller.set(p, outScreen(p, result.place, dropper ? `by ${dropper.name}` : 'Fell'));
        ctx.controller.buzz(p, 'lose');
        ctx.audio.sfx('eliminated', note(p));
        for (const other of result.shared) {
          const op = players.get(other);
          if (op) ctx.controller.patch(op, 'state', { place: result.place });
        }
        if (match.standing().length >= 2) ctx.hud.banner(`${p.name} is out`, { player: p, tone: 'bad', ms: 1500 });
      } else {
        ctx.controller.patch(p, 'state', { hearts: heartsOf(id) });
        ctx.controller.patch(p, 'flip', { cooldownUntil: serverIn(BACK_MS) });
        ctx.controller.buzz(p, 'hit');
      }
      showScores();
    };

    /** Dropped players with hearts left come back on safe ground, as far from rivals as can be. */
    const comeBack = (now: number): void => {
      if (!world || !level) return;
      const w = world;
      const lv = level;
      for (const id of match.dueBack(now)) {
        const body = bodyOf(id);
        const p = players.get(id);
        if (!body || !p) continue;
        let spots = surfaceSpots(lv.cols, lv.rows, lv.tile, (col, row) => tileAt(w, col, row).name);
        if (spots.length === 0) spots = thingsOf(lv, 'spawn').map((s) => ({ x: s.x, y: s.y, way: s.row <= 1 ? 'up' : 'down' }));
        const rivals = w.state.bodies.filter((b) => b.active && b.id !== id);
        const spot = spots[farthestSpot(spots, rivals)];
        if (!spot) continue;
        teleport(body, spot.x, spot.y);
        setGravity(body, spot.way);
        body.angle = spot.way === 'up' ? Math.PI : 0;
        body.facing = spot.x < lv.width / 2 ? 1 : -1;
        body.active = true;
        match.back(id, now);
        ctx.controller.patch(p, 'flip', { cooldownUntil: null });
      }
    };

    /** From 40 s the floor and ceiling fall away from both ends, a column at a time, with any spikes on them. */
    const crumble = (now: number): void => {
      if (!world || !level) return;
      const due = crumbleDue(now - roundStart, large ? CRUMBLE_EVERY_MS.large : CRUMBLE_EVERY_MS.small, plan.length);
      while (crumbled < due) {
        crackColumns(world, plan[crumbled]!);
        if (crumbled === 0) ctx.hud.banner('Closing in', { tone: 'warn' });
        ctx.audio.sfx('crumble');
        crumbled += 1;
      }
    };

    const handle = (e: WorldEvent, now: number): void => {
      if (e.type === 'land') {
        const p = players.get(e.body);
        if (!p) return;
        match.landed(e.body);
        if (e.speed > LOUD_LANDING) ctx.audio.sfx('bounce', { ...note(p), gain: 0.45 });
      } else if (e.type === 'hazard' || e.type === 'crush') {
        dropPlayer(e.body, now, 'hazard');
      } else if (e.type === 'out') {
        dropPlayer(e.body, now, 'out');
      }
    };

    // --- Input and players ---

    ctx.input.on('flip', 'down', (player) => {
      if (stage === 'playing') flips.push(player.id);
    });

    ctx.on('playerLeft', (player) => {
      if (!players.delete(player.id)) return;
      match.remove(player.id);
      if (world && getBody(world, player.id)) removeBody(world, player.id);
      for (let i = tumbles.length - 1; i >= 0; i--) if (tumbles[i]!.player.id === player.id) tumbles.splice(i, 1);
      showScores();
      checkRoundEnd(ctx.time.now());
    });

    // A refresh in the break after the last round comes back to a game already played: on to the results.
    const played = round > ROUNDS;
    if (!played) setupRound();

    // --- The frame ---

    return {
      start() {
        if (played) finishGame();
        else startPlay();
      },

      update(dt) {
        if (!world || stage === 'ready' || stage === 'over') return;
        const now = ctx.time.now();
        const ms = dt * 1000;
        for (const p of players.values()) {
          const body = bodyOf(p.id);
          if (!body) continue;
          if (stage === 'playing' && body.active) readPad(ctx.input, p, body, { move: 'move', jump: null });
          else body.move = 0;
        }
        if (stage === 'playing') applyFlips(now);
        for (const e of stepWorld(world, ms)) handle(e, now);
        if (stage === 'playing') {
          comeBack(now);
          crumble(now);
          if (!tense && now - roundStart >= TENSE_AT_MS) {
            tense = true;
            ctx.audio.music('tense');
          }
          checkRoundEnd(now);
        }
        if (cam && world) updateCamera(cam, world, [], ms);
        const old = now - EFFECT_MS;
        for (const list of [rings, pops, tumbles] as { at: number }[][]) {
          while (list.length > 0 && list[0]!.at < old) list.shift();
        }
      },

      render(g, alpha) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!world || !cam || !level) return;
        const w = world;
        const lv = level;
        const now = ctx.time.now();
        const size = BODY * AVATAR_SCALE;
        const at = (b: Body): { x: number; y: number } => ({ x: lerp(b.px, b.x, alpha), y: lerp(b.py, b.y, alpha) });

        const view = viewOf(cam, alpha);
        drawScene(g, ctx, w, view, alpha, {
          backdrop: 'plain',
          // A tile about to fall flashes.
          tileColors: (tile) => (tile.crumble && Math.floor(now / 140) % 2 === 0 ? { fill: t.warn } : undefined),
          under: (gg) => {
            for (const row of [0, lv.rows - 1]) {
              for (let col = 1; col < lv.cols - 1; col++) {
                if (tileAt(w, col, row).kind === 'empty') drawVoidCell(gg, t, col * lv.tile, row * lv.tile, lv.tile, lv.tile, col * 31 + row);
              }
            }
            for (const pl of w.state.platforms) {
              if (pl.tag !== 'cap-left' && pl.tag !== 'cap-right') continue;
              drawCap(gg, t, lerp(pl.px, pl.x, alpha), lerp(pl.py, pl.y, alpha), pl.w, pl.h, pl.tag === 'cap-left' ? 'left' : 'right');
            }
            for (const b of w.state.bodies) {
              const p = players.get(b.id);
              const f = match.get(b.id);
              if (!b.active || !p || !f) continue;
              const pos = at(b);
              const grabber = f.tag ? players.get(f.tag.by) : undefined;
              if (grabber) drawHalo(gg, grabber.color, pos.x, pos.y, size * 0.6, now);
              drawBoots(gg, p.color, pos.x, pos.y, b.angle, b.w, b.h, b.facing);
            }
          },
          over: (gg) => {
            for (const r of rings) drawRing(gg, r.color, r.x, r.y, (now - r.at) / 380, size);
            for (const tb of tumbles) {
              const s = (now - tb.at) / 1000;
              const k = (now - tb.at) / EFFECT_MS;
              if (k >= 1) continue;
              const x = tb.x + tb.vx * s;
              const y = tb.y + tb.vy * s + 0.5 * tb.down * 40 * TILE * s * s;
              ctx.drawAvatar(gg, tb.player, x, y, size, { expression: 'hit', rotation: tb.down * s * 9, alpha: 1 - k * k });
            }
            for (const b of w.state.bodies) {
              const f = match.get(b.id);
              if (!b.active || !f || now >= f.dizzyUntil) continue;
              const pos = at(b);
              const up = b.gravity === 'up' ? 1 : -1;
              drawDizzy(gg, t, pos.x, pos.y + up * size * 0.55, size, now);
            }
          },
          bodies: {
            size: AVATAR_SCALE,
            expression: (b, p) => {
              if (!p.connected) return undefined;
              if (stage === 'break' && winners.includes(p.id)) return 'cheer';
              const f = match.get(p.id);
              return f && (f.tag || now < f.dizzyUntil) ? 'hit' : undefined;
            },
            // Blinks while safe after coming back.
            alpha: (b) => {
              const f = match.get(b.id);
              return f && now < f.safeUntil ? (Math.floor(now / 110) % 2 === 0 ? 0.35 : 0.9) : 1;
            },
          },
        });

        // After the name tags, and past them (away from the feet), so nothing hides
        // anything: each player's hearts in big games, then the "+1"s.
        const zoom = view.camera.zoom;
        const px = 1 / zoom;
        const tag = clamp(TAG_SCALE * zoom, Math.min(TAG_SCALE, TAG_MIN_SCALE), TAG_SCALE);
        /** Where the name tag ends, away from the feet; `out` is -1 up the screen, 1 down. */
        const pastTag = (b: Body, x: number, y: number): { x: number; y: number; out: 1 | -1 } => {
          const out = b.gravity === 'up' ? 1 : -1;
          const avatar = Math.max(Math.max(b.w, b.h) * AVATAR_SCALE, AVATAR_MIN_PX * px);
          const head = y - (out * b.h) / 2 + out * avatar;
          return { x, y: head + out * TAG_REACH * tag * px, out };
        };
        withCamera(g, view.camera, view.viewport, () => {
          for (const b of w.state.bodies) {
            const f = match.get(b.id);
            if (heartsInStrip || !b.active || !f || f.out) continue;
            const pos = at(b);
            const end = pastTag(b, pos.x, pos.y);
            drawHeartRow(g, t, end.x, end.y + end.out * (HEART_GAP + HEART_S) * px, f.hearts, HEARTS, HEART_S * px);
          }
          for (const pop of pops) {
            const p = players.get(pop.id);
            if (!p) continue;
            const b = bodyOf(pop.id);
            const pos = b?.active ? at(b) : pop;
            const end = b ? pastTag(b, pos.x, pos.y) : { x: pos.x, y: pos.y - size, out: -1 as const };
            const beyond = (heartsInStrip ? 0 : HEART_GAP + HEART_S * 2) * px + size * 0.36;
            drawPop(g, t, p.color, end.x, end.y + end.out * beyond, (now - pop.at) / EFFECT_MS, size, end.out);
          }
        });
      },

      destroy() {
        dead = true;
        world = null;
        level = null;
        cam = null;
        players.clear();
        rings.length = 0;
        pops.length = 0;
        tumbles.length = 0;
      },
    };
  },
});

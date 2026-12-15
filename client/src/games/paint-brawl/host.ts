// Paint Brawl: two sides, Left and Right, paint one floor in their side's colour
// with paint blasters. Walking paints the floor under you; Fire throws a blob
// that splats where it lands. Hit by the other side's paint (a blob, or the
// splash of a paint bucket) and you are flung back to your base. Each round is
// a minute; the side with more floor takes it, and two round wins take the game.
// The smaller side, when they are uneven, paints bigger.
//
// On the TV: the whole floor under a side bar (in the score strip's place) that
// shows each side's share growing in from its end, with a notch at half way.
//
// The rules live in rules.ts and the drawing in art.ts; this file deals with the
// platform: phones, the HUD, rounds, checkpoints. Each round starts from a
// checkpoint, so a host refresh replays the round with the earlier wins kept.

import type { ControllerScreen, IconId, Meter, MessageScreen } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, ease } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  PaintLayer,
  drawBases,
  drawBlaster,
  drawBlob,
  drawBlocks,
  drawBubble,
  drawBucket,
  drawBurst,
  drawCountdown,
  drawDrips,
  drawFlightTrail,
  drawFrame,
  drawReveal,
  drawSideBar,
  drawTeamRing,
  viewFor,
} from './art.ts';
import type { BarSide, RevealSide, View } from './art.ts';
import { manifest } from './manifest.ts';
import {
  AMMO,
  BLOB_RADIUS,
  BODY,
  BUCKET_LIFE_MS,
  FLY_MS,
  LAYOUTS,
  SIDES,
  SPLAT_MS,
  World,
  arenaSize,
  buildArena,
  dealSides,
  evenSides,
  gameWinner,
  homeSpots,
  otherSide,
  roundWinner,
  sideCounts,
} from './rules.ts';
import type { Painter, RuleEvents, Side, Sides } from './rules.ts';

export interface Saved {
  /** The round to play next, from 1. Past the end, or with a side on two wins: the game is over. */
  round: number;
  /** How many players the floor was sized for, so a refresh brings back the same floor. */
  size: number;
  sides: Record<PlayerId, Side>;
  wins: Record<Side, number>;
  /** Each side's share of the floor at the ends of rounds, added up: splits level round wins. */
  floor: Record<Side, number>;
  /** Rounds played so far. */
  played: number;
  /** Rivals each player sent home, for the award. */
  splats: Record<PlayerId, number>;
  /** Cells each player turned to their side's colour (trail, blobs, buckets), for the award. */
  turned: Record<PlayerId, number>;
  /** The last round's result, so a refresh once the game is decided can show it until the results. */
  last?: { winner: Side | 0; share: Record<Side, number> };
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

export const ROUND_MS = 60_000;
/** Round wins that take the game. */
export const WIN_ROUNDS = 2;
/** Draws could stretch it out: after this many rounds, the game is decided on what there is. */
export const MAX_ROUNDS = 3;
/** Music turns tense and the clock ticks for the last this-many ms. */
export const FINAL_MS = 10_000;
/** The last this-many ms count down big over the floor. */
export const BIG_COUNT_MS = 5000;
/** From the whistle to the reveal starting. */
const HUSH_MS = 700;
/** The reveal's shares sweeping in, then the winners popping up. */
const SWEEP_MS = 1500;
const PODIUM_MS = 700;
/** From the whistle to the next round's card (or the results). */
export const BREAK_MS = 6200;
/** A painter is drawn this many cells across: the body plus a little. */
const DRAWN = BODY * 2.35;
/** How near the top or bottom wall, in cells, the middle of a flying painter may come. */
const FLY_MARGIN = DRAWN * 0.55;
/** The smallest name tag scale (of the HUD's 28 px tag). */
export const TAG_MIN = 0.72;

const SIDE_NAME: Record<Side, string> = { 1: 'Left', 2: 'Right' };
const SIDE_ICON: Record<Side, IconId> = { 1: 'arrow-left', 2: 'arrow-right' };

interface Seat {
  player: Player;
  side: Side;
  painter: Painter | null;
  /** Rivals sent home in rounds already over. */
  splats: number;
  /** Cells turned to their side's colour in rounds already over. */
  turned: number;
}

/** `decided`: the host refreshed after the deciding whistle; the last result shows until start() goes to the results. */
type Stage = 'playing' | 'reveal' | 'decided' | 'over';

/** A share as a whole percentage, never shown as 0% when there is some. */
const percent = (share: number): string => `${Math.max(share > 0 ? 1 : 0, Math.round(share * 100))}%`;

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const size = resume?.size ?? ctx.players.length;
    const { cols, rows } = arenaSize(size);
    const view: View = viewFor(cols, rows);
    let round = resume?.round ?? 1;
    const wins: Record<Side, number> = { 1: resume?.wins[1] ?? 0, 2: resume?.wins[2] ?? 0 };
    const floorTotal: Record<Side, number> = { 1: resume?.floor[1] ?? 0, 2: resume?.floor[2] ?? 0 };
    let played = resume?.played ?? 0;

    // Sides: dealt once, kept for the game. After a refresh they come back from the checkpoint.
    const ids = ctx.players.map((p) => p.id);
    const sides: Sides = {};
    if (resume) {
      for (const id of ids) if (resume.sides[id] === 1 || resume.sides[id] === 2) sides[id] = resume.sides[id];
      for (const id of ids) {
        if (sides[id]) continue;
        const counts = sideCounts(sides);
        sides[id] = counts[1] <= counts[2] ? 1 : 2;
      }
    } else Object.assign(sides, dealSides(ids, ctx.random));

    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        side: sides[player.id]!,
        painter: null,
        splats: resume?.splats[player.id] ?? 0,
        turned: resume?.turned?.[player.id] ?? 0,
      });
    }

    let world: World | null = null;
    /** True between building a round's world and starting it: the first is built in `create`, for the countdown's frame. */
    let prepared = false;
    let stage: Stage = 'playing';
    let roundEnd = 0;
    let lastTick = 0;
    let whistleAt = 0;
    /** When the floor stopped (the whistle, or a side emptying): painters hold still from then on. */
    let stoppedAt = 0;
    let shownAt = 0;
    /** The last round's result, for the reveal and the phones. */
    let result: { winner: Side | 0; share: Record<Side, number> } | null = resume?.last ?? null;
    /** Who moved across when the sides were evened out, to show at the round's start. */
    let swapped: Seat[] = [];
    /** The side bar's shares, eased towards the real ones. */
    const bar: Record<Side, number> = { 1: 0, 2: 0 };
    let dead = false;
    const layer = new PaintLayer((w, h) => {
      const doc = (ctx.stage.canvas as Partial<HTMLCanvasElement>).ownerDocument;
      if (!doc) return null;
      const canvas = doc.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      return canvas;
    });

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const onSide = (side: Side): Seat[] => sorted().filter((s) => s.side === side);
    const note = (s: Seat | undefined): { color?: number } => (s ? { color: colorIndex(s.player.color.id) } : {});
    const seatOf = (p: Painter | null): Seat | undefined => (p ? seats.get(p.id) : undefined);
    const decided = (): boolean => wins[1] >= WIN_ROUNDS || wins[2] >= WIN_ROUNDS || round > MAX_ROUNDS;
    const saved = (): Saved => ({
      round,
      size,
      sides: Object.fromEntries(sorted().map((s) => [s.player.id, s.side])),
      wins: { ...wins },
      floor: { ...floorTotal },
      played,
      splats: Object.fromEntries(sorted().map((s) => [s.player.id, s.splats])),
      turned: Object.fromEntries(sorted().map((s) => [s.player.id, s.turned])),
      ...(result ? { last: { winner: result.winner, share: { ...result.share } } } : {}),
    });

    // --- Phones ---

    const winsMeter = (side: Side): Meter => ({ filled: Math.min(wins[side], WIN_ROUNDS), total: WIN_ROUNDS });
    const playScreen = (s: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'fire', label: 'Fire', icon: 'fire', pips: { filled: s.painter?.ammo ?? AMMO, total: AMMO } }],
      status: { type: 'status', id: 'state', icon: SIDE_ICON[s.side], title: SIDE_NAME[s.side], pips: winsMeter(s.side) },
    });
    const waitScreen = (): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'clock', title: 'Time up', busy: true },
    });
    const resultScreen = (s: Seat): MessageScreen => {
      const share = result ? percent(result.share[s.side]) : undefined;
      const base = { type: 'status' as const, id: 'state', pips: winsMeter(s.side), ...(share ? { text: share } : {}) };
      if (result?.winner === s.side) return { template: 'message', status: { ...base, icon: 'crown', title: 'Round win', tone: 'good' } };
      if (result?.winner === 0) return { template: 'message', status: { ...base, icon: SIDE_ICON[s.side], title: 'Draw' } };
      return { template: 'message', status: { ...base, icon: SIDE_ICON[s.side], title: 'Beaten', tone: 'bad' } };
    };

    // --- What the rules report ---

    const events: RuleEvents = {
      fire(p) {
        ctx.audio.sfx('shoot', { ...note(seatOf(p)), gain: 0.5 });
      },
      ammo(p) {
        const s = seatOf(p);
        if (!s || stage !== 'playing') return;
        ctx.controller.patch(s.player, 'fire', { pips: { filled: p.ammo, total: AMMO } });
      },
      hit(victim, by, how) {
        const s = seatOf(victim);
        const hitter = seatOf(by);
        ctx.audio.sfx('hit', { ...note(hitter), gain: how === 'bucket' ? 0.8 : 1 });
        if (s) {
          ctx.controller.buzz(s.player, 'hit');
          ctx.controller.patch(s.player, 'fire', { disabled: true });
          ctx.controller.patch(s.player, 'state', { title: 'Splat', text: hitter ? `by ${hitter.player.name}` : null, tone: 'bad' });
        }
        if (hitter) ctx.controller.buzz(hitter.player, 'tap');
      },
      fly() {
        ctx.audio.sfx('whoosh', { gain: 0.5 });
      },
      land(p) {
        const s = seatOf(p);
        if (!s || stage !== 'playing') return;
        ctx.controller.patch(s.player, 'fire', { disabled: null });
        ctx.controller.patch(s.player, 'state', { title: SIDE_NAME[s.side], text: null, tone: null });
      },
      shielded() {
        ctx.audio.sfx('bounce', { gain: 0.5 });
      },
      bucketShown() {
        ctx.audio.sfx('bounce', { gain: 0.6 });
      },
      bucketTaken(p) {
        const s = seatOf(p);
        ctx.audio.sfx('pickup', note(s));
        ctx.audio.sfx('explode', { ...note(s), gain: 0.8 });
        if (s) ctx.controller.buzz(s.player, 'win');
      },
    };

    // --- Rounds ---

    /** A fresh floor with this round's blocks, everyone on their base. Sides two apart are evened out first. */
    const setUpRound = (): void => {
      const order = sorted().map((s) => s.player.id);
      const moved = evenSides(sides, order);
      swapped = moved.map((id) => seats.get(id)!).filter(Boolean);
      for (const s of seats.values()) s.side = sides[s.player.id]!;
      const arena = buildArena(size, LAYOUTS[(round - 1) % LAYOUTS.length]!);
      world = new World(arena, ctx.random.fork(), events, ctx.time.now());
      for (const side of SIDES) {
        const list = onSide(side);
        const homes = homeSpots(arena, side, list.length);
        list.forEach((s, i) => {
          s.painter = world!.add(s.player.id, s.player.index + 1, side, homes[i]!);
          s.painter.asleep = !s.player.connected;
        });
      }
      bar[1] = 0;
      bar[2] = 0;
      result = null;
      shownAt = 0;
      prepared = true;
      // The round's screens go out now: before the countdown after a refresh, so no phone is left on Time up.
      for (const s of seats.values()) ctx.controller.set(s.player, playScreen(s));
    };

    const beginRound = (): void => {
      if (!prepared) setUpRound();
      prepared = false;
      stage = 'playing';
      roundEnd = ctx.time.now() + ROUND_MS;
      lastTick = 0;
      ctx.checkpoint(saved());
      ctx.hud.scores(null);
      ctx.hud.timer({ endsAt: roundEnd, totalMs: ROUND_MS });
      if (round > 1) ctx.audio.music('action');
      for (const s of swapped) ctx.hud.banner(`${s.player.name} swaps`, { player: s.player, ms: 1800 });
      swapped = [];
    };

    /** Time is up: everything stops, the floor is counted and saved, and the reveal plays. */
    const endRound = (): void => {
      if (stage !== 'playing' || !world) return;
      stage = 'reveal';
      world.freeze();
      whistleAt = ctx.time.now();
      stoppedAt = whistleAt;
      const floor = world.floor;
      const winner = roundWinner(floor.counts);
      result = { winner, share: { 1: floor.share(1), 2: floor.share(2) } };
      if (winner) wins[winner] += 1;
      floorTotal[1] += floor.share(1);
      floorTotal[2] += floor.share(2);
      played += 1;
      for (const s of seats.values()) {
        s.turned += s.painter?.painted ?? 0;
        s.splats += s.painter?.splats ?? 0;
        if (s.painter) {
          s.painter.painted = 0;
          s.painter.splats = 0;
        }
      }
      // Saved straight away, so a refresh during the reveal goes on to the next round.
      round += 1;
      ctx.checkpoint(saved());
      ctx.hud.timer(null);
      ctx.audio.sfx('timer-end');
      for (const s of seats.values()) ctx.controller.set(s.player, waitScreen());

      ctx.time.after(HUSH_MS, () => {
        if (dead || stage !== 'reveal') return;
        ctx.audio.sfx('reveal');
      });
      ctx.time.after(HUSH_MS + SWEEP_MS, () => {
        if (dead || stage !== 'reveal') return;
        shownAt = ctx.time.now();
        for (const s of seats.values()) {
          ctx.controller.set(s.player, resultScreen(s));
          ctx.controller.buzz(s.player, winner === s.side ? 'win' : winner === 0 ? 'tap' : 'lose');
        }
        if (winner) {
          ctx.hud.banner(`${SIDE_NAME[winner]} wins`, { tone: 'good' });
          const first = onSide(winner)[0];
          ctx.audio.sfx('win', note(first));
        } else {
          ctx.hud.banner('Draw');
          ctx.audio.sfx('round-end');
        }
      });
      ctx.time.after(BREAK_MS, () => {
        if (dead || stage !== 'reveal') return;
        if (decided()) {
          finishGame(null);
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`, { subtitle: `${wins[1]} – ${wins[2]}` }).then(() => {
          if (!dead && stage === 'reveal') beginRound();
        });
      });
    };

    /** The end: the winning side shares first place. `forfeit` is the side left standing when the other emptied. */
    const finishGame = (forfeit: Side | null): void => {
      if (stage === 'over') return;
      const midRound = stage === 'playing';
      stage = 'over';
      world?.freeze();
      if (midRound) stoppedAt = ctx.time.now();
      const winner = forfeit ?? gameWinner(wins, floorTotal);
      const list = sorted();
      const placements: PlayerId[][] = [];
      if (winner) {
        for (const side of [winner, otherSide(winner)]) {
          const group = list.filter((s) => s.side === side).map((s) => s.player.id);
          if (group.length > 0) placements.push(group);
        }
      } else placements.push(list.map((s) => s.player.id));

      // A round cut short by a side emptying counts what was done in it.
      const splats = (s: Seat): number => s.splats + (midRound ? (s.painter?.splats ?? 0) : 0);
      const turned = (s: Seat): number => s.turned + (midRound ? (s.painter?.painted ?? 0) : 0);
      const awards: Award[] = [];
      const top = list.slice().sort((a, b) => splats(b) - splats(a) || a.player.index - b.player.index)[0];
      if (top && splats(top) > 0) awards.push({ playerId: top.player.id, title: 'Most splats', value: String(splats(top)) });
      const painter = list.slice().sort((a, b) => turned(b) - turned(a) || a.player.index - b.player.index)[0];
      if (painter && turned(painter) > 0) awards.push({ playerId: painter.player.id, title: 'Most floor', value: String(turned(painter)) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('fire', 'down', (player) => {
      const p = seats.get(player.id)?.painter;
      if (!p || !world || stage !== 'playing') return;
      world.fire(p, ctx.time.now());
    });

    // A sleeping player's side counts one fewer for the smaller side's boost.
    ctx.on('playerDisconnected', (player) => {
      const p = seats.get(player.id)?.painter;
      if (p) p.asleep = true;
    });
    ctx.on('playerReconnected', (player) => {
      const p = seats.get(player.id)?.painter;
      if (p) p.asleep = false;
    });

    ctx.on('playerLeft', (player) => {
      const s = seats.get(player.id);
      if (!s) return;
      seats.delete(player.id);
      delete sides[player.id];
      world?.remove(player.id);
      // Decided before a refresh: the results come at GO anyway.
      if (stage === 'over' || stage === 'decided') return;
      // A side left empty: the other side takes the game. Below the minimum the platform ends it instead.
      const counts = sideCounts(sides);
      if (seats.size >= manifest.minPlayers && (counts[1] === 0 || counts[2] === 0)) finishGame(counts[1] > 0 ? 1 : 2);
    });

    // The countdown's frame shows the floor and everyone on their bases, and the phones have the round's screens.
    // Refreshed after the deciding whistle: the last result stays up (TV and phones) until GO goes to the results.
    if (!decided()) setUpRound();
    else {
      stage = 'decided';
      if (result) {
        bar[1] = result.share[1];
        bar[2] = result.share[2];
      }
      for (const s of seats.values()) ctx.controller.set(s.player, resultScreen(s));
    }

    // --- Drawing helpers ---

    const toX = (x: number): number => view.x + x * view.zoom;
    const toY = (y: number): number => view.y + y * view.zoom;

    /** Where someone flying home is, and the arc behind them. `k` is 0 to 1 through the flight. */
    const flight = (p: Painter, k: number): { x: number; y: number } => {
      const e = ease.inOutQuad(clamp(k, 0, 1));
      const dist = Math.hypot(p.home.x - p.fromX, p.home.y - p.fromY);
      // Up and over, kept inside the floor: near the top wall the arc dips instead.
      // The highest an arc of height h from a to b reaches stays FLY_MARGIN off the wall while h <= (√(a−m) + √(b−m))² / 4.
      const want = dist * 0.3 + 3;
      const room = (a: number, b: number): number => (Math.sqrt(Math.max(0, a - FLY_MARGIN)) + Math.sqrt(Math.max(0, b - FLY_MARGIN))) ** 2 / 4;
      const up = room(p.fromY, p.home.y);
      const height = up >= Math.min(want, 2.5) ? Math.min(want, up) : -Math.min(want, room(rows - p.fromY, rows - p.home.y));
      const lift = height * 4 * e * (1 - e);
      return { x: toX(p.fromX + (p.home.x - p.fromX) * e), y: toY(p.fromY + (p.home.y - p.fromY) * e - lift) };
    };

    const barSide = (g: CanvasRenderingContext2D, side: Side): BarSide => ({
      side,
      share: bar[side],
      wins: wins[side],
      faces: onSide(side).map((s) => (x: number, y: number, sz: number) => {
        const down = !!s.painter && world !== null && world.down(s.painter);
        ctx.drawAvatar(g, s.player, x, y, sz, { expression: !s.player.connected ? 'asleep' : down ? 'hit' : 'idle', alpha: down ? 0.45 : 1 });
      }),
    });

    const revealSide = (g: CanvasRenderingContext2D, side: Side): RevealSide => ({
      side,
      share: result?.share[side] ?? 0,
      won: result?.winner === side,
      faces: onSide(side).map((s) => (x: number, y: number, sz: number, happy: boolean) => ctx.drawAvatar(g, s.player, x, y, sz, { expression: happy ? 'happy' : 'idle' })),
    });

    return {
      start() {
        if (decided()) {
          // Refreshed during the last reveal: the game was already decided.
          finishGame(null);
          return;
        }
        beginRound();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        if (stage === 'playing') {
          for (const s of seats.values()) {
            if (!s.painter) continue;
            const stick = ctx.input.axis(s.player, 'move');
            world.steer(s.painter, stick.x, stick.y);
          }
        }
        world.step(dt, now);

        const rate = Math.min(1, dt * 8);
        for (const side of SIDES) bar[side] += (world.floor.share(side) - bar[side]) * rate;

        if (stage !== 'playing') return;
        const left = roundEnd - now;
        if (left <= FINAL_MS) {
          const second = Math.ceil(left / 1000);
          if (second !== lastTick && second > 0) {
            if (lastTick === 0) ctx.audio.music('tense');
            lastTick = second;
            ctx.audio.sfx('tick', { gain: second <= 3 ? 1 : 0.7 });
          }
        }
        if (left <= 0) endRound();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        drawFrame(g, t, view);
        if (!world) {
          // Refreshed after the deciding whistle: the last round's reveal, until the results.
          drawSideBar(g, t, barSide(g, 1), barSide(g, 2));
          if (result) drawReveal(g, t, view, 1, revealSide(g, 1), revealSide(g, 2), 1, 1, now);
          return;
        }
        const w = world;
        // Once the floor has stopped, so has everyone on it: no spinning, wobbling or bobbing through the reveal.
        const still = stage === 'playing' ? now : stoppedAt;
        layer.draw(g, w.floor, t, view);
        drawBases(g, t, view, w.arena, still);
        drawBlocks(g, t, view, w.arena);

        const z = view.zoom;
        const size = DRAWN * z;
        if (w.bucket) {
          const age = still - w.bucket.born;
          drawBucket(g, t, toX(w.bucket.x), toY(w.bucket.y), z * 2.6, age, BUCKET_LIFE_MS - age);
        }

        const list = sorted().filter((s) => s.painter);
        const standing = list.filter((s) => s.painter!.phase !== 'fly').sort((a, b) => a.painter!.y - b.painter!.y);
        const flying = list.filter((s) => s.painter!.phase === 'fly');

        for (const s of standing) {
          const p = s.painter!;
          drawTeamRing(g, t, toX(p.x), toY(p.y) + size * 0.4, size, s.side, p.phase === 'splat' ? 0.5 : 1);
        }
        for (const s of standing) {
          const p = s.painter!;
          const x = toX(p.x);
          const y = toY(p.y);
          const splat = p.phase === 'splat';
          const step = p.pace > 0.1 && !splat ? Math.sin(still / 75 + p.seat) : 0;
          const kick = Math.max(0, 1 - (still - p.lastShotAt) / 140);
          const hand = { x: x + p.dirX * size * 0.36, y: y + size * 0.14 + p.dirY * size * 0.16 };
          const behind = p.dirY < -0.35;
          if (!splat && behind) drawBlaster(g, t, hand.x, hand.y, size, p.dirX, p.dirY, s.side, kick);
          const winner = stage === 'reveal' && shownAt > 0 && result?.winner === s.side;
          ctx.drawAvatar(g, s.player, x, y - Math.abs(step) * size * 0.06, size, {
            expression: !s.player.connected ? 'asleep' : splat ? 'hit' : winner || kick > 0 ? 'happy' : 'idle',
            ring: true,
            flip: p.dirX < 0,
            rotation: splat ? Math.sin(still / 60) * 0.15 : step * 0.06,
            scaleX: splat ? 1.16 : 1 - Math.abs(step) * 0.04,
            scaleY: splat ? 0.82 : 1 + Math.abs(step) * 0.05,
          });
          if (splat) drawDrips(g, t, x, y, size, otherSide(s.side), p.seat, 1);
          else if (!behind) drawBlaster(g, t, hand.x, hand.y, size, p.dirX, p.dirY, s.side, kick);
          if (w.safe(p, still)) drawBubble(g, t, x, y, size, p.safeUntil - still, still);
        }

        for (const b of w.blobs) drawBlob(g, t, toX(b.x), toY(b.y) - size * 0.1, b.vx, b.vy, Math.max(6, BLOB_RADIUS * z), b.side);
        // Droplets stay on the floor, clear of the faces under the bar.
        g.save();
        g.beginPath();
        g.rect(view.x, view.y, view.w, view.h);
        g.clip();
        for (const b of w.bursts) drawBurst(g, t, toX(b.x), toY(b.y), b.radius * z, b.side, now - b.at, b.kind);
        g.restore();

        // Flung home: up and over on an arc, spinning, with a trail of dots.
        for (const s of flying) {
          const p = s.painter!;
          const k = (still - p.downAt - SPLAT_MS) / FLY_MS;
          const trail = [];
          for (let i = 0; i < 10; i++) trail.push(flight(p, k - 0.4 + i * 0.04));
          drawFlightTrail(g, t, trail, size, s.side);
          const at = flight(p, k);
          const sz = size * (1 - 0.2 * Math.sin(Math.PI * clamp(k, 0, 1)));
          ctx.drawAvatar(g, s.player, at.x, at.y, sz, { expression: 'hit', ring: true, rotation: k * Math.PI * 2 * (s.side === 1 ? -1 : 1) });
          drawDrips(g, t, at.x, at.y, sz, otherSide(s.side), p.seat, 1 - k * 0.6);
        }

        // Name tags above the head, or under the feet along the top wall, clear of the faces under the bar.
        // Never under TAG_MIN, about 20 px, even on the twelve-player floor.
        const tag = { scale: clamp(0.36 + z * 0.014, TAG_MIN, 0.85) };
        for (const s of standing) {
          const x = toX(s.painter!.x);
          const y = toY(s.painter!.y);
          const above = y - size * 0.72;
          ctx.hud.nameTag(g, s.player, x, above < view.y + size * 0.1 ? y + size * 0.8 : above, tag);
        }
        for (const s of flying) {
          const p = s.painter!;
          const at = flight(p, (still - p.downAt - SPLAT_MS) / FLY_MS);
          ctx.hud.nameTag(g, s.player, at.x, Math.max(view.y + size * 0.1, at.y - size * 0.66), tag);
        }

        drawSideBar(g, t, barSide(g, 1), barSide(g, 2));

        if (stage === 'playing') {
          const left = roundEnd - now;
          if (left <= BIG_COUNT_MS && left > 0) drawCountdown(g, t, view, Math.ceil(left / 1000), 1 - (left / 1000 - Math.floor(left / 1000) || 1));
        } else if (stage === 'reveal' && result) {
          const since = now - whistleAt - HUSH_MS;
          if (since > -HUSH_MS * 0.5) {
            const fade = Math.min(1, (since + HUSH_MS * 0.5) / 300);
            const leaving = clamp((now - whistleAt - (BREAK_MS - 400)) / 400, 0, 1);
            drawReveal(g, t, view, fade * (1 - leaving), revealSide(g, 1), revealSide(g, 2), since / SWEEP_MS, shownAt > 0 ? (now - shownAt) / PODIUM_MS : 0, now);
          }
        }
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

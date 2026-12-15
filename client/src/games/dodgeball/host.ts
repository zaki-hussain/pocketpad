// Dodgeball (client/src/games/dodgeball/DESIGN.md): two teams on a split court.
// Throw at the other side; press Catch as a ball reaches you to catch it, and
// the thrower is out and your first benched teammate comes back. A team with
// nobody left on court loses the round. First to three round wins.
//
// The rules, the catch judging included, live in world.ts; this file deals with
// the platform: teams, phones, the score strip, rounds, checkpoints and drawing.
// Each round starts with a checkpoint, so a host refresh replays the round from
// its start; each round's end saves the next one, so a refresh in the break goes
// on to it, or to the results once the match is decided.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, IconId, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, ease } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { benchSeat, drawAim, drawBall, drawBench, drawBurst, drawCourt, drawCue, drawHeart, drawMitts, drawTeamRing, drawWins, teamColor } from './art.ts';
import { manifest } from './manifest.ts';
import {
  CATCH_LOCK_MS,
  CHARGE_MS,
  CLOSE_STEPS,
  HOLD_LIMIT_MS,
  HOLD_WARN_MS,
  PLAYER_RADIUS,
  World,
  ballCount,
  chargeOf,
} from './world.ts';
import type { Dodger, OutHow, Team, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** Each player's side: 0 left, 1 right. */
  teams: Record<PlayerId, Team>;
  /** Round wins, left then right. */
  wins: [number, number];
  /** Opponents knocked out by a throw, for the awards. */
  hits: Record<PlayerId, number>;
  catches: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds unless the name says otherwise.
// ---------------------------------------------------------------------------

export const WIN_ROUNDS = 3;
/** Draws could go on for ever: after this many rounds, more round wins takes it. */
export const MAX_ROUNDS = 7;
export const ROUND_MS = 90_000;
/** The back walls step in from here, one step every CLOSE_EVERY_MS. */
export const CLOSE_FROM_MS = 50_000;
export const CLOSE_EVERY_MS = 8000;
/** The strip about to close flashes this long first. */
export const CLOSE_WARN_MS = 2000;
/** A player whose phone has gone drops their ball after this long. */
export const DROP_ASLEEP_MS = 3000;
const BREAK_MS = 2600;
const AVATAR_SIZE = 72;
const BENCH_SIZE = 58;
/** How long the tumble from the court to the bench takes. */
const TUMBLE_MS = 650;
/** The last player out on a side sees "Out" this long before "Round lost". */
const OUT_HOLD_MS = 1200;
/** Name tags, on court and on the bench: about 20 px high. */
const TAG_SCALE = 0.72;
/**
 * From this many players the score strip can wrap to a second row (two-digit
 * scores), down to about y 210 at the left. The scene then shrinks a little
 * toward the bottom of the stage, so the court stays clear of it. Fixed for the game.
 */
const CROWD = 11;
const CROWD_SCALE = 0.96;
const CROWD_PIVOT = { x: 960, y: 1010 } as const;

export const SIDE_NAMES = ['Left', 'Right'] as const;

interface Seat {
  player: Player;
  team: Team;
  hits: number;
  catches: number;
  dodger: Dodger | null;
  /** When Throw went down, while it is held: draws the aim arrow. */
  chargeFrom: number | null;
  /** When the phone went, while it is gone. */
  asleepSince: number | null;
  /** When their phone was told they were out, this round. */
  outShownAt: number;
}

type Stage = 'ready' | 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const wins: [number, number] = resume ? [resume.wins[0], resume.wins[1]] : [0, 0];
    const seats = new Map<PlayerId, Seat>();
    ctx.players.forEach((player, i) => {
      seats.set(player.id, {
        player,
        team: resume?.teams[player.id] ?? ((i % 2) as Team),
        hits: resume?.hits[player.id] ?? 0,
        catches: resume?.catches[player.id] ?? 0,
        dodger: null,
        chargeFrom: null,
        asleepSince: null,
        outShownAt: -Infinity,
      });
    });
    let world: World | null = null;
    let stage: Stage = 'ready';
    const crowded = ctx.players.length >= CROWD;
    let roundStart = 0;
    let lastTick = -1;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const members = (team: Team): Seat[] => sorted().filter((s) => s.team === team);
    const seatOf = (d: Dodger | null): Seat | undefined => (d ? seats.get(d.id) : undefined);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- Phones ---

    const sideIcon = (seat: Seat): IconId => (seat.team === 0 ? 'arrow-left' : 'arrow-right');
    const winsMeter = (seat: Seat) => ({ filled: Math.min(wins[seat.team], WIN_ROUNDS), total: WIN_ROUNDS });

    const courtScreen = (seat: Seat, hasBall: boolean): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [
        { type: 'button', id: 'throw', label: 'Throw', icon: 'throw', chargeMs: CHARGE_MS, disabled: !hasBall },
        { type: 'button', id: 'catch', label: 'Catch', icon: 'shield', variant: 'secondary', cooldownMs: CATCH_LOCK_MS },
      ],
      status: { type: 'status', id: 'state', icon: sideIcon(seat), pips: winsMeter(seat) },
    });
    const outScreen = (seat: Seat, by: Seat | undefined, how: OutHow): MessageScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        title: how === 'caught' ? 'Caught' : 'Out',
        tone: 'bad',
        pips: winsMeter(seat),
        ...(by ? { text: `by ${by.player.name}` } : {}),
      },
    });
    const endScreen = (seat: Seat, winner: Team | null): MessageScreen => ({
      template: 'message',
      status:
        winner === null
          ? { type: 'status', id: 'state', title: 'Draw', pips: winsMeter(seat) }
          : winner === seat.team
            ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', pips: winsMeter(seat), tone: 'good' }
            : { type: 'status', id: 'state', title: 'Round lost', pips: winsMeter(seat), tone: 'bad' },
    });

    /** The strip: the left team, then the right, each in seat order. Each shows their knock-outs. */
    const showScores = (): void => {
      ctx.hud.scores(
        [...members(0), ...members(1)].map((s) => ({
          playerId: s.player.id,
          value: s.hits + s.catches,
          out: stage === 'playing' && !!s.dodger && s.dodger.status !== 'in',
        })),
      );
    };

    // --- What the world reports ---

    const events: WorldEvents = {
      out(d, by, how) {
        const seat = seats.get(d.id);
        if (!seat) return;
        const thrower = seatOf(by);
        if (thrower && how === 'hit') {
          thrower.hits += 1;
          ctx.controller.buzz(thrower.player, 'hit');
        }
        seat.chargeFrom = null;
        ctx.controller.set(seat.player, outScreen(seat, thrower, how));
        seat.outShownAt = ctx.time.now();
        ctx.controller.buzz(seat.player, 'lose');
        ctx.audio.sfx('eliminated', note(seat));
        showScores();
      },
      caught(catcher) {
        const seat = seats.get(catcher.id);
        if (!seat) return;
        seat.catches += 1;
        ctx.controller.buzz(seat.player, 'win');
        ctx.hud.banner(`${seat.player.name} catches`, { player: seat.player, tone: 'good', ms: 1600 });
        showScores();
      },
      back(d) {
        const seat = seats.get(d.id);
        if (!seat || stage !== 'playing') return;
        ctx.controller.set(seat.player, courtScreen(seat, !!d.ball));
        ctx.controller.buzz(seat.player, 'turn');
        ctx.audio.sfx('jump', note(seat));
        showScores();
      },
      holding(d) {
        const seat = seats.get(d.id);
        if (!seat || d.status !== 'in' || stage !== 'playing') return;
        if (!d.ball) seat.chargeFrom = null;
        ctx.controller.patch(seat.player, 'throw', { disabled: !d.ball });
      },
      miss(d) {
        ctx.audio.sfx('whoosh', { ...note(seats.get(d.id)), gain: 0.6 });
      },
      sound(name, d) {
        const quiet = name === 'bounce' || name === 'pickup';
        ctx.audio.sfx(name, { ...note(seatOf(d ?? null)), ...(quiet ? { gain: 0.6 } : {}) });
      },
    };

    // --- Rounds ---

    /** Teams more than one apart (after kicks): the bigger side's last seat moves across. */
    const rebalance = (): void => {
      for (;;) {
        const left = members(0);
        const right = members(1);
        if (Math.abs(left.length - right.length) < 2) return;
        const from = left.length > right.length ? left : right;
        from[from.length - 1]!.team = from === left ? 1 : 0;
      }
    };

    /** A fresh court: players at their back walls, balls on the centre line, phones ready. */
    const setupRound = (practice: boolean): void => {
      rebalance();
      world = new World(events);
      for (const team of [0, 1] as const) {
        const list = members(team);
        list.forEach((seat, k) => {
          const spot = world!.lineUp(team, k, list.length);
          seat.dodger = world!.addDodger(seat.player.id, team, spot.x, spot.y);
          seat.chargeFrom = null;
          seat.asleepSince = null;
          seat.outShownAt = -Infinity;
        });
      }
      const n0 = members(0).length;
      const n1 = members(1).length;
      world.spare = [n0 < n1 ? 1 : 0, n1 < n0 ? 1 : 0];
      world.addCentreBalls(ballCount(seats.size));
      lastTick = -1;
      // Before GO, Throw is live so people can try the charge on the how-to screen.
      for (const seat of seats.values()) ctx.controller.set(seat.player, courtScreen(seat, practice));
      // The score strip waits for GO: before it, the how-to screen has the top of the TV.
    };

    /** The match so far, to play on from round `next`. */
    const save = (next: number): Saved => ({
      round: next,
      teams: Object.fromEntries(sorted().map((s) => [s.player.id, s.team])),
      wins: [wins[0], wins[1]],
      hits: Object.fromEntries(sorted().map((s) => [s.player.id, s.hits])),
      catches: Object.fromEntries(sorted().map((s) => [s.player.id, s.catches])),
    });

    /** A side has its round wins, or the last round has been played. */
    const decided = (): boolean => Math.max(wins[0], wins[1]) >= WIN_ROUNDS || round > MAX_ROUNDS;

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      stage = 'playing';
      roundStart = ctx.time.now();
      for (const seat of seats.values()) ctx.controller.patch(seat.player, 'throw', { disabled: !seat.dodger?.ball });
      ctx.hud.timer({ endsAt: roundStart + ROUND_MS, totalMs: ROUND_MS });
      ctx.checkpoint(save(round));
      showScores();
    };

    /** Ends the round: `winner` is null for a draw. */
    const finishRound = (winner: Team | null): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      if (world) world.warning = false;
      ctx.hud.timer(null);
      if (winner !== null) {
        wins[winner] += 1;
        ctx.hud.banner(`${SIDE_NAMES[winner]} wins`, { tone: 'good' });
      } else {
        ctx.hud.banner('Draw');
      }
      // A refresh in the break goes on to the next round, or to the results.
      ctx.checkpoint(save(round + 1));
      const now = ctx.time.now();
      const ended = round;
      for (const seat of seats.values()) {
        seat.chargeFrom = null;
        const tell = (): void => {
          ctx.controller.set(seat.player, endScreen(seat, winner));
          if (winner !== null) ctx.controller.buzz(seat.player, seat.team === winner ? 'win' : 'lose');
        };
        // Just knocked out (the last of their side): "Out, by Sam" first.
        const shown = now - seat.outShownAt;
        if (shown >= OUT_HOLD_MS) tell();
        else
          ctx.time.after(OUT_HOLD_MS - shown, () => {
            if (!dead && stage === 'break' && round === ended && seats.has(seat.player.id)) tell();
          });
      }
      ctx.audio.sfx('round-end');
      showScores();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        round += 1;
        if (seats.size < 2 || decided()) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`, { subtitle: `${wins[0]} – ${wins[1]}` }).then(() => {
          if (dead || stage !== 'break') return;
          setupRound(false);
          beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'playing' || !world) return;
      const left = world.standing(0);
      const right = world.standing(1);
      if (left === 0 || right === 0) finishRound(left === right ? null : left === 0 ? 1 : 0);
      else if (ctx.time.now() - roundStart >= ROUND_MS) finishRound(left === right ? null : left > right ? 0 : 1);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ids = (team: Team): PlayerId[] => members(team).map((s) => s.player.id);
      const placements = (wins[0] === wins[1] ? [[...ids(0), ...ids(1)]] : wins[0] > wins[1] ? [ids(0), ids(1)] : [ids(1), ids(0)]).filter((g) => g.length > 0);
      const best = (key: 'hits' | 'catches'): Seat | undefined => sorted().sort((a, b) => b[key] - a[key])[0];
      const awards = [];
      const hitter = best('hits');
      const catcher = best('catches');
      if (hitter && hitter.hits > 0) awards.push({ playerId: hitter.player.id, title: 'Most hits', value: String(hitter.hits) });
      if (catcher && catcher.catches > 0) awards.push({ playerId: catcher.player.id, title: 'Most catches', value: String(catcher.catches) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('throw', 'down', (player) => {
      const seat = seats.get(player.id);
      if (!seat?.dodger || stage !== 'playing' || !seat.dodger.ball) return;
      seat.chargeFrom = ctx.time.now();
    });
    ctx.input.on('throw', 'up', (player, event) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      seat.chargeFrom = null;
      if (!seat.dodger || !world || stage !== 'playing') return;
      world.throwBall(seat.dodger, event.ms, ctx.time.now());
    });
    ctx.input.on('catch', 'down', (player) => {
      const seat = seats.get(player.id);
      if (!seat?.dodger || !world || stage !== 'playing') return;
      world.press(seat.dodger, ctx.time.now());
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.removeDodger(player.id);
      showScores();
      checkRoundEnd();
    });

    setupRound(true);

    // --- Drawing helpers ---

    /** Where a benched player sits: after the spare's heart, if the team still has one. */
    const benchSpot = (d: Dodger): { x: number; y: number } => {
      const list = world!.bench[d.team];
      const k = Math.max(0, list.indexOf(d)) + (world!.spare[d.team] > 0 ? 1 : 0);
      return benchSeat(d.team, k);
    };

    return {
      start() {
        // Refreshed after the deciding round: straight to the results.
        if (decided()) finishGame();
        else beginRound();
      },

      update(dt) {
        if (stage !== 'playing' || !world) return;
        const now = ctx.time.now();
        for (const seat of seats.values()) {
          const d = seat.dodger;
          if (!d) continue;
          const stick = ctx.input.axis(seat.player, 'move');
          world.move(d, stick.x, stick.y, dt, now);
          // A phone gone for a while lets go of its ball, so it isn't stuck out of play.
          d.asleep = !seat.player.connected;
          if (seat.player.connected) seat.asleepSince = null;
          else {
            seat.asleepSince ??= now;
            if (d.ball && now - seat.asleepSince >= DROP_ASLEEP_MS) world.dropBall(d);
          }
        }
        world.step(dt, now);

        const t = now - roundStart;
        if (world.closed < CLOSE_STEPS) {
          const closeAt = CLOSE_FROM_MS + world.closed * CLOSE_EVERY_MS;
          if (t >= closeAt - CLOSE_WARN_MS && !world.warning) {
            world.warning = true;
            if (world.closed === 0) ctx.hud.banner('Closing in', { tone: 'warn' });
          }
          if (t >= closeAt) {
            world.closeStep();
            ctx.audio.sfx('crumble');
          }
        }
        const left = Math.ceil((ROUND_MS - t) / 1000);
        if (left <= 10 && left > 0 && left !== lastTick) {
          lastTick = left;
          ctx.audio.sfx('tick');
        }

        checkRoundEnd();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!world) return;
        g.save();
        if (crowded) {
          g.translate(CROWD_PIVOT.x, CROWD_PIVOT.y);
          g.scale(CROWD_SCALE, CROWD_SCALE);
          g.translate(-CROWD_PIVOT.x, -CROWD_PIVOT.y);
        }
        const tag = TAG_SCALE / (crowded ? CROWD_SCALE : 1);
        drawCourt(g, t, world.closed, world.warning, now);
        drawWins(g, t, 0, wins[0], WIN_ROUNDS);
        drawWins(g, t, 1, wins[1], WIN_ROUNDS);
        for (const team of [0, 1] as const) {
          drawBench(g, t, team);
          if (world.spare[team] > 0) {
            const seat = benchSeat(team, 0);
            drawHeart(g, t, seat.x, seat.y, 40, teamColor(t, team));
          }
        }

        const list = sorted().filter((s) => s.dodger);
        const onCourt = list.filter((s) => s.dodger!.status === 'in');
        const winner = stage === 'break' ? (world.standing(0) === 0 ? 1 : world.standing(1) === 0 ? 0 : null) : null;

        // The bench: knocked-out players sitting in the order they come back.
        const benched = list.filter((s) => s.dodger!.status !== 'in');
        for (const s of benched) {
          const d = s.dodger!;
          const seat = benchSpot(d);
          const k = clamp((now - d.outAt) / TUMBLE_MS, 0, 1);
          const e = ease.outCubic(k);
          // The tumble from where they were hit to their seat.
          const x = d.x + (seat.x - d.x) * e;
          const y = d.y + (seat.y - d.y) * e - Math.sin(k * Math.PI) * 120;
          const size = AVATAR_SIZE + (BENCH_SIZE - AVATAR_SIZE) * e;
          const due = d.status === 'due';
          ctx.drawAvatar(g, s.player, x, y + (due ? -Math.abs(Math.sin(now / 120)) * 10 : 0), size, {
            expression: !s.player.connected ? 'asleep' : due ? 'happy' : 'hit',
            rotation: k < 1 ? (1 - k) * Math.PI * 2 * (d.team === 0 ? -1 : 1) : 0,
            alpha: due || k < 1 ? 1 : 0.8,
          });
        }

        // Loose balls on the floor.
        for (const ball of world.balls) if (ball.state === 'loose') drawBall(g, t, ball.x, ball.y);

        // Rings on the floor, then the cue rings round anyone a ball is coming for.
        for (const s of onCourt) drawTeamRing(g, t, s.team, s.dodger!.x, s.dodger!.y, now < s.dodger!.safeUntil ? 0.5 : 1);
        const cues = world.cues(now);
        for (const c of cues) if (!c.stuck) drawCue(g, t, c.dodger.x, c.dodger.y, c.leftMs / c.totalMs, false, c.ball.team ?? 0, now);

        // Players, back to front.
        const stuckOn = new Set(cues.filter((c) => c.stuck).map((c) => c.dodger));
        for (const s of onCourt.slice().sort((a, b) => a.dodger!.y - b.dodger!.y)) {
          const d = s.dodger!;
          const safe = now < d.safeUntil;
          const bob = d.moving ? Math.sin(now / 55) * 0.05 : 0;
          const cheer = winner === s.team || now - d.caughtAt < 800;
          if (s.chargeFrom !== null && d.ball) drawAim(g, t, d.x, d.y, world.aim(d), chargeOf(now - s.chargeFrom), s.player.color);
          ctx.drawAvatar(g, s.player, d.x, d.y - 4, AVATAR_SIZE, {
            expression: !s.player.connected ? 'asleep' : stuckOn.has(d) ? 'hit' : cheer ? 'cheer' : now - d.thrownAt < 300 ? 'happy' : 'idle',
            flip: Math.cos(d.facing) < 0,
            scaleY: 1 + bob,
            scaleX: 1 - bob,
            alpha: safe ? 0.45 + 0.45 * (Math.sin(now / 45) > 0 ? 1 : 0) : 1,
          });
          if (world.inStance(d, now)) drawMitts(g, t, d.x, d.y, s.player.color, clamp((now - d.pressAt) / 30, 0, 1));
          const ball = d.ball;
          if (ball) {
            const held = now - ball.heldAt;
            const blink = held > HOLD_LIMIT_MS - HOLD_WARN_MS && Math.sin(now / 50) < 0;
            drawBall(g, t, ball.x, ball.y, { alpha: blink ? 0.35 : 1 });
          }
        }

        // Balls in flight, and balls stuck on a player waiting for a late catch.
        for (const ball of world.balls) {
          if (ball.state === 'live') drawBall(g, t, ball.x, ball.y, { trail: { vx: ball.vx, vy: ball.vy, team: ball.team ?? 0 } });
          else if (ball.state === 'stuck') {
            const len = Math.hypot(ball.ox, ball.oy) || 1;
            drawBall(g, t, ball.x, ball.y, { squash: { nx: -ball.ox / len, ny: -ball.oy / len, amount: 1 }, scale: 1.1 });
          }
        }
        for (const c of cues) if (c.stuck) drawCue(g, t, c.dodger.x, c.dodger.y, c.leftMs / c.totalMs, true, c.ball.team ?? 0, now);

        for (const b of world.bursts) drawBurst(g, t, b, now);

        for (const s of onCourt) ctx.hud.nameTag(g, s.player, s.dodger!.x, s.dodger!.y + PLAYER_RADIUS + 22, { scale: tag });
        for (const s of benched) {
          const d = s.dodger!;
          if (now - d.outAt < TUMBLE_MS) continue;
          const seat = benchSpot(d);
          ctx.hud.nameTag(g, s.player, seat.x, seat.y + BENCH_SIZE / 2 + 10, { scale: tag });
        }
        g.restore();
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

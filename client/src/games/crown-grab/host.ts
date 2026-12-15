// Crown Grab: one crown in a courtyard. Whoever holds it scores a point a
// second; a shove that lands on the holder takes it. The holder slows as the
// crown grows heavy, and the overall leader carries it at its heaviest, more so
// in the final stretch, so trailing players can always catch up by running.
// Three rounds of a minute, a new courtyard each; most crown time wins.
//
// The rules live in world.ts; this file deals with the platform: phones, the
// score strip, rounds, checkpoints and drawing. Each round starts with a
// checkpoint, so a host refresh replays the round with the earlier points kept.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen, PartPatch, StatusPanelPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { AvatarExpression } from '../../../../shared/avatar.ts';
import { defineGame } from '../../sdk/game.ts';
import { ease, lerp } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { CROWN_SIZE, drawBurst, drawCourt, drawCrown, drawCushion, drawDaze, drawGrace, drawLunge, drawSpotlight } from './art.ts';
import { courtFor } from './courts.ts';
import { manifest } from './manifest.ts';
import { BURST_MS, CROWN_LIFT, SHOVE_COOLDOWN_MS, World } from './world.ts';
import type { Runner, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** Crown time in ms, by player id. */
  points: Record<PlayerId, number>;
  /** Crowns taken from another player. */
  steals: Record<PlayerId, number>;
  /** The longest single hold, in ms. */
  longest: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds unless the name says otherwise.
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
export const ROUND_MS = 60_000;
/** The last stretch of the last round: the leader's crown gets heavier still. */
export const FINAL_STRETCH_MS = 20_000;
/** The last seconds of every round tick. */
const TICK_FROM_MS = 5000;
const BREAK_MS = 2600;
const AVATAR_SIZE = 76;
/** Name tags: this big up to `TAG_ROOMY` players, smaller (never under 0.72, about 20 px) in a crowd. */
const TAG_SCALE = 0.9;
const TAG_SCALE_CROWD = 0.8;
const TAG_ROOMY = 6;
/** How far below a runner's centre its name tag sits, unless that would leave the TV-safe area. */
const TAG_DROP = 52;
/** How long the crown takes to fly from one head to another. */
const FLY_MS = 260;

interface Seat {
  player: Player;
  runner: Runner;
  /** What the phone shows now, so it is patched only when something changes. */
  shown: Shown;
}

interface Shown {
  score: number;
  /** 0 while everyone is level: no place is shown. */
  place: number;
  holding: boolean;
  /** Shove is off while dazed, so a press never spends the cooldown for nothing. */
  dazed: boolean;
}

type Stage = 'ready' | 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    let stage: Stage = 'ready';
    let roundStart = 0;
    let lastTick = -1;
    let scoresKey = '';
    let dead = false;
    const seats = new Map<PlayerId, Seat>();

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const seconds = (seat: Seat): number => Math.floor(seat.runner.points / 1000);
    /** A player's place on whole seconds, or 0 while everyone is level (nobody is first then). */
    const placeOf = (seat: Seat): number => {
      const all = [...seats.values()];
      if (all.every((s) => seconds(s) === seconds(seat))) return 0;
      return 1 + all.filter((s) => seconds(s) > seconds(seat)).length;
    };
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- What the world reports ---

    const events: WorldEvents = {
      took(runner, from) {
        const seat = seats.get(runner.id);
        if (seat) ctx.controller.buzz(seat.player, 'turn');
        const robbed = from ? seats.get(from.id) : undefined;
        if (robbed) ctx.controller.buzz(robbed.player, 'hit');
        syncPhones();
      },
      shoved(runner) {
        const seat = seats.get(runner.id);
        if (seat) ctx.controller.buzz(seat.player, 'hit');
      },
      sound(name, runner) {
        const seat = runner ? seats.get(runner.id) : undefined;
        ctx.audio.sfx(name, { ...note(seat), ...(name === 'whoosh' ? { gain: 0.5 } : {}) });
      },
    };

    const world = new World(courtFor(round), events);
    for (const player of ctx.players) {
      const runner = world.add(player.id, {
        points: resume?.points[player.id] ?? 0,
        steals: resume?.steals[player.id] ?? 0,
        longest: resume?.longest[player.id] ?? 0,
      });
      seats.set(player.id, { player, runner, shown: { score: -1, place: -1, holding: false, dazed: false } });
    }

    // --- Phones ---

    const statusOf = (seat: Seat): StatusPanelPart => {
      const holding = world.crown.holder === seat.runner;
      const place = placeOf(seat);
      return { type: 'status', id: 'state', score: seconds(seat), ...(place > 0 ? { place } : {}), ...(holding ? { icon: 'crown', tone: 'good' } : {}) };
    };
    const shownNow = (seat: Seat): Shown => ({
      score: seconds(seat),
      place: placeOf(seat),
      holding: world.crown.holder === seat.runner,
      dazed: world.dazed(seat.runner, ctx.time.now()),
    });
    const playScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'shove', label: 'Shove', icon: 'push', cooldownMs: SHOVE_COOLDOWN_MS, ...(seat.shown.dazed ? { disabled: true } : {}) }],
      status: statusOf(seat),
    });
    /** Between rounds: points and place, and the crown only for a sole leader. */
    const breakScreen = (seat: Seat): MessageScreen => {
      const place = placeOf(seat);
      const lead = soleLeader() === seat;
      return { template: 'message', status: { type: 'status', id: 'state', score: seconds(seat), ...(place > 0 ? { place } : {}), ...(lead ? { icon: 'crown', tone: 'good' } : {}) } };
    };

    /** Patches each phone when its points, place, crown or daze change. */
    function syncPhones(): void {
      if (stage !== 'playing') return;
      for (const seat of seats.values()) {
        const now = shownNow(seat);
        const was = seat.shown;
        if (now.score !== was.score || now.place !== was.place || now.holding !== was.holding) {
          const patch: PartPatch<StatusPanelPart> = {};
          if (now.score !== was.score) patch.score = now.score;
          if (now.place !== was.place) patch.place = now.place > 0 ? now.place : null;
          if (now.holding !== was.holding) {
            patch.icon = now.holding ? 'crown' : null;
            patch.tone = now.holding ? 'good' : null;
          }
          ctx.controller.patch(seat.player, 'state', patch);
        }
        if (now.dazed !== was.dazed) ctx.controller.patch(seat.player, 'shove', { disabled: now.dazed });
        seat.shown = now;
      }
    }

    const showScores = (): void => {
      const entries = sorted().map((s) => ({ playerId: s.player.id, value: seconds(s) }));
      const key = entries.map((e) => `${e.playerId}:${e.value}`).join(',');
      if (key === scoresKey) return;
      scoresKey = key;
      ctx.hud.scores(entries);
    };

    /** The player strictly ahead on whole seconds, if there is one. */
    const soleLeader = (): Seat | null => {
      const ranked = sorted().sort((a, b) => seconds(b) - seconds(a));
      if (ranked.length === 0 || seconds(ranked[0]!) === 0) return null;
      if (ranked.length > 1 && seconds(ranked[1]!) === seconds(ranked[0]!)) return null;
      return ranked[0]!;
    };

    // --- Rounds ---

    /** Places everyone for the round and gives out the controllers. Before GO for round 1. */
    const setupRound = (): void => {
      world.startRound(
        courtFor(round),
        ctx.random.shuffle(sorted()).map((s) => s.runner),
        ctx.time.now(),
      );
      for (const seat of seats.values()) {
        seat.shown = shownNow(seat);
        ctx.controller.set(seat.player, playScreen(seat));
      }
    };

    /** The totals so far, to play on from round `next` (past the last round: straight to the results). */
    const save = (next: number): Saved => ({
      round: next,
      points: Object.fromEntries(sorted().map((s) => [s.player.id, s.runner.points])),
      steals: Object.fromEntries(sorted().map((s) => [s.player.id, s.runner.steals])),
      longest: Object.fromEntries(sorted().map((s) => [s.player.id, s.runner.longest])),
    });

    const beginRound = (): void => {
      stage = 'playing';
      roundStart = ctx.time.now();
      lastTick = -1;
      ctx.checkpoint(save(round));
      ctx.hud.timer({ endsAt: roundStart + ROUND_MS, totalMs: ROUND_MS });
      showScores();
    };

    const finishRound = (): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      // A refresh in the break goes on to the next round, or to the results.
      ctx.checkpoint(save(round + 1));
      ctx.hud.timer(null);
      ctx.hud.banner('Time');
      ctx.audio.sfx('round-end');
      showScores();
      const lead = soleLeader();
      for (const seat of seats.values()) {
        ctx.controller.set(seat.player, breakScreen(seat));
        if (seat === lead) ctx.controller.buzz(seat.player, 'win');
      }
      ctx.time.after(BREAK_MS, () => {
        if (dead || stage !== 'break') return;
        if (round >= ROUNDS || seats.size < 2) {
          finishGame();
          return;
        }
        round += 1;
        const lead = soleLeader();
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`, lead ? { subtitle: `${lead.player.name} leads` } : {}).then(() => {
          if (dead || stage !== 'break') return;
          setupRound();
          beginRound();
        });
      });
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ranked = sorted().sort((a, b) => seconds(b) - seconds(a) || b.runner.steals - a.runner.steals);
      const placements: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && seconds(last) === seconds(s) && last.runner.steals === s.runner.steals) placements[placements.length - 1]!.push(s.player.id);
        else placements.push([s.player.id]);
        last = s;
      }
      const best = (value: (s: Seat) => number): Seat | undefined => ranked.slice().sort((a, b) => value(b) - value(a))[0];
      const thief = best((s) => s.runner.steals);
      const reign = best((s) => s.runner.longest);
      const awards = [];
      if (thief && thief.runner.steals > 0) awards.push({ playerId: thief.player.id, title: 'Most steals', value: String(thief.runner.steals) });
      if (reign && reign.runner.longest >= 1000) awards.push({ playerId: reign.player.id, title: 'Longest reign', value: `${Math.floor(reign.runner.longest / 1000)} s` });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('shove', 'down', (player) => {
      const seat = seats.get(player.id);
      if (!seat || stage !== 'playing') return;
      world.shove(seat.runner, ctx.time.now());
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world.remove(player.id, ctx.time.now());
      showScores();
      syncPhones();
    });

    // Refreshed after the last round: nothing is left to play, so the game ends
    // here, in create, and the results follow with no countdown.
    if (round > ROUNDS) finishGame();
    else setupRound();

    // --- The frame ---

    return {
      start() {
        beginRound();
      },

      update(dt) {
        if (stage === 'over') return;
        const now = ctx.time.now();
        for (const seat of seats.values()) {
          // A phone that has gone stands asleep, and drops the crown.
          const asleep = !seat.player.connected;
          if (asleep !== seat.runner.asleep) world.sleep(seat.runner, asleep, now);
          const stick = stage === 'playing' ? ctx.input.axis(seat.player, 'move') : { x: 0, y: 0 };
          world.steer(seat.runner, stick.x, stick.y);
        }
        world.step(dt, now, stage === 'playing');
        if (stage !== 'playing') return;

        const left = roundStart + ROUND_MS - now;
        if (round === ROUNDS && left <= FINAL_STRETCH_MS && !world.finalStretch) {
          world.finalStretch = true;
          ctx.audio.music('tense');
          ctx.audio.sfx('boost');
        }
        if (left > 0 && left <= TICK_FROM_MS) {
          const second = Math.ceil(left / 1000);
          if (second !== lastTick) {
            lastTick = second;
            ctx.audio.sfx('tick');
          }
        }
        syncPhones();
        showScores();
        if (left <= 0) finishRound();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        drawCourt(g, t, world.court, world.finalStretch ? 0.55 + 0.35 * Math.sin(now / 160) : 0);
        drawCushion(g, t);

        const crown = world.crown;
        const holder = crown.holder;
        const flying = crown.from && now - crown.from.at < FLY_MS ? crown.from : null;
        const flight = (x: number, y: number): { x: number; y: number } => {
          if (!flying) return { x, y };
          const k = ease.outCubic((now - flying.at) / FLY_MS);
          return { x: lerp(flying.x, x, k), y: lerp(flying.y, y, k) - Math.sin(k * Math.PI) * 90 };
        };

        if (holder) drawSpotlight(g, t, holder.x, holder.y + 30, 64);
        if (!holder) {
          // Loose on the floor (or on its cushion), bobbing gently.
          const at = flight(crown.x, crown.y - 16 + Math.sin(now / 260) * 3);
          drawCrown(g, t, at.x, at.y, CROWN_SIZE, now, { tilt: Math.sin(now / 400) * 0.1 });
        }

        // Back to front, and the holder over everyone, so a crowd never hides whose head the crown is on.
        const list = sorted().sort((a, b) => Number(a.runner === holder) - Number(b.runner === holder) || a.runner.y - b.runner.y);
        for (const s of list) {
          const r = s.runner;
          const dazed = world.dazed(r, now);
          const lunging = world.lunging(r, now);
          const isHolder = r === holder;
          if (lunging) drawLunge(g, t, r.x, r.y, Math.atan2(r.lungeY, r.lungeX), s.player.color.base);
          if (isHolder && world.inGrace(now)) drawGrace(g, t, r.x, r.y, (crown.graceUntil - now) / crown.graceMs, now, crown.boost);
          const moving = Math.hypot(r.vx, r.vy) > 40;
          const expression: AvatarExpression = !s.player.connected
            ? 'asleep'
            : dazed
              ? 'hit'
              : isHolder
                ? stage === 'playing' || stage === 'ready'
                  ? 'happy'
                  : 'cheer'
                : 'idle';
          ctx.drawAvatar(g, s.player, r.x, r.y - (moving ? Math.abs(Math.sin(r.walked / 22)) * 5 : 0), AVATAR_SIZE, {
            expression,
            flip: Math.cos(r.facing) < -0.1,
            rotation: moving && !lunging ? Math.sin(r.walked / 22) * 0.07 : 0,
            scaleX: lunging ? 1.16 : 1,
            scaleY: lunging ? 0.88 : 1,
            shadow: t['world-shadow'],
            alpha: s.player.connected ? 1 : 0.75,
          });
          if (dazed) drawDaze(g, t, r.x, r.y - AVATAR_SIZE * 0.6, now);
        }
        // Tags under the feet, lifted over them at the bottom wall so they stay inside the TV-safe area.
        const scale = list.length <= TAG_ROOMY ? TAG_SCALE : TAG_SCALE_CROWD;
        const lowest = ctx.stage.safe.y + ctx.stage.safe.h - 21 * scale - 2;
        for (const s of list) ctx.hud.nameTag(g, s.player, s.runner.x, Math.min(s.runner.y + TAG_DROP, lowest), { scale });

        // The crown goes over everything: it is the one thing everyone looks for.
        if (holder) {
          const weight = world.weight(now);
          const size = CROWN_SIZE * (1 + 0.6 * weight);
          const leader = world.leader() === holder;
          const at = flight(holder.x, holder.y - CROWN_LIFT - (size - CROWN_SIZE) * 0.35 + Math.sin(now / 220) * 3);
          drawCrown(g, t, at.x, at.y, size, now, {
            band: seats.get(holder.id)?.player.color.base,
            rays: leader ? 1 : 0,
            pulse: leader && world.finalStretch ? 1 : 0,
            tilt: Math.sin(now / 300) * 0.08,
          });
        }
        for (const b of world.bursts) drawBurst(g, t, b, now, BURST_MS);
      },

      destroy() {
        dead = true;
        seats.clear();
      },
    };
  },
});

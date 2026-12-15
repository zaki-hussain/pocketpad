// Bumper Boats: round boats in a paddling pool with a drain whirlpool in the
// middle. The stick steers, Boost rams. The water swirls and pulls everyone in;
// a boat whose centre reaches the eye spins down the drain and is out for the
// round. A hard ram knocks a boat's motor out for a moment, and the tyres round
// the rim throw a knocked boat back towards the middle. From 30 s the whirlpool
// grows. Each boat that goes in gives a point to every boat still afloat, and
// one more to whoever rammed it in. Three rounds; most points wins.
//
// The rules live in pool.ts; this file deals with the platform: phones, the
// score strip, rounds, checkpoints and drawing. Each round starts with a
// checkpoint, so a host refresh replays the round with the points kept.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawAnchor, drawBoat, drawDizzy, drawPool, drawRipples, drawWake } from './art.ts';
import { manifest } from './manifest.ts';
import { BOAT_RADIUS, BOOST_COOLDOWN_MS, GROW_FROM_S, GROW_TO_S, HARD_HIT, KNOCK_MS, Pool, SINK_MS, poolRadius, spawnSpots } from './pool.ts';
import type { Boat, PoolEvents, Sinking } from './pool.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  points: Record<PlayerId, number>;
  dunks: Record<PlayerId, number>;
  /** Close calls: times a boat got back out of the foam ring. */
  saves: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
/** Boats still afloat after this long share the round. */
export const ROUND_LIMIT_S = 100;
const BREAK_MS = 2600;
const RIDER_SIZE = 56;
/** A boat flung by the tyres grows by this much at the top of its hop, and rises this many px. */
const HOP_SCALE = 0.3;
const HOP_RISE = 26;
/** A boat's phone buzzes for a hard ram at most this often. */
const BUZZ_GAP_MS = 400;
/** A pile-up makes at most one bump sound this often, and one tyre sound. */
const BUMP_SOUND_GAP_MS = 90;
/** A banner for a boat going in shows this long, and no other comes meanwhile. */
const BANNER_MS = 1500;
/** While a boat stays inside the foam ring its phone buzzes again this often. */
const PULL_BUZZ_MS = 900;
/** Name tags: bigger while there is room. */
const tagScale = (players: number): number => (players <= 4 ? 0.95 : players <= 8 ? 0.82 : 0.72);
/** The pool's middle: centred across, halfway down the room under the score strip. */
export const POOL_X = 960;
export const POOL_Y = 590;

interface Seat {
  player: Player;
  points: number;
  dunks: number;
  saves: number;
  /** Place in this round, given on going in (1 for the winner). */
  place: number;
  boat: Boat | null;
  buzzAt: number;
  /** When its phone last buzzed for the pull. */
  pullAt: number;
}

type Stage = 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        dunks: resume?.dunks[player.id] ?? 0,
        saves: resume?.saves[player.id] ?? 0,
        place: 0,
        boat: null,
        buzzAt: -1e9,
        pullAt: -1e9,
      });
    }
    const radius = poolRadius(seats.size);
    let pool: Pool | null = null;
    let stage: Stage = 'playing';
    let started = false;
    let roundStart = 0;
    let roundSize = 0;
    let warned = false;
    let dead = false;
    let bumpSoundAt = -1e9;
    let bannerAt = -1e9;
    let tyreSoundAt = -1e9;
    /** The boats that went in on the latest step: if they were the last, they share a drawn round. */
    let lastSunk: Seat[] = [];

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const afloat = (): Seat[] => sorted().filter((s) => s.boat && !s.boat.out);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- Phones ---

    const playScreen = (seat: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'steer' },
      right: [{ type: 'button', id: 'boost', label: 'Boost', icon: 'boost', cooldownMs: BOOST_COOLDOWN_MS }],
      status: { type: 'status', id: 'state', score: seat.points },
    });
    const outScreen = (seat: Seat, text: string): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', text, place: seat.place, score: seat.points, tone: 'bad' },
    });
    const endScreen = (seat: Seat, won: boolean): MessageScreen => ({
      template: 'message',
      status: won
        ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', score: seat.points, tone: 'good' }
        : { type: 'status', id: 'state', title: 'Draw', place: 1, score: seat.points },
    });
    const showPoints = (seat: Seat): void => ctx.controller.patch(seat.player, 'state', { score: seat.points });
    /** Inside the foam ring the status turns to a warning: Boost's icon, Pull. */
    const showPull = (seat: Seat, inside: boolean): void =>
      ctx.controller.patch(seat.player, 'state', inside ? { icon: 'boost', title: 'Pull', tone: 'warn' } : { icon: null, title: null, tone: null });

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.points, out: stage === 'playing' && !!s.boat?.out })));
    };

    // --- What the pool reports ---

    const onSunk = (list: readonly Sinking[]): void => {
      if (stage !== 'playing') return;
      const left = afloat();
      lastSunk = [];
      // Everyone still afloat scores one for each boat gone in.
      for (const seat of left) {
        seat.points += list.length;
        showPoints(seat);
      }
      for (const { boat, by } of list) {
        const seat = seats.get(boat.id);
        if (!seat) continue;
        lastSunk.push(seat);
        seat.place = left.length + 1;
        const rammer = by && by.id !== boat.id ? seats.get(by.id) : undefined;
        if (rammer) {
          rammer.points += 1;
          rammer.dunks += 1;
        }
        ctx.controller.set(seat.player, outScreen(seat, rammer ? `by ${rammer.player.name}` : 'Sucked in'));
        // The last boats going in together draw the round: their phones say so when it ends.
        if (left.length > 0) ctx.controller.buzz(seat.player, 'lose');
        ctx.audio.sfx('fall', note(seat));
        if (rammer) {
          showPoints(rammer);
          ctx.controller.buzz(rammer.player, 'hit');
          ctx.audio.sfx('score', { ...note(rammer), gain: 0.7 });
        }
        // One banner at a time, so a busy pool isn't buried under them.
        const now = ctx.time.now();
        if (left.length >= 2 && now - bannerAt >= BANNER_MS) {
          bannerAt = now;
          ctx.hud.banner(rammer ? `${rammer.player.name} dunks ${seat.player.name}` : `${seat.player.name} sunk`, { player: seat.player, tone: 'bad', ms: BANNER_MS });
        }
      }
      showScores();
    };

    const buzzHit = (boat: Boat): void => {
      const seat = seats.get(boat.id);
      const now = ctx.time.now();
      if (!seat || now - seat.buzzAt < BUZZ_GAP_MS) return;
      seat.buzzAt = now;
      ctx.controller.buzz(seat.player, 'hit');
    };

    const events: PoolEvents = {
      sunk: onSunk,
      bump(a, b, speed, rammer) {
        if (stage === 'over') return;
        const hard = speed >= HARD_HIT;
        if (hard && stage === 'playing') for (const boat of [a, b]) if (boat !== rammer) buzzHit(boat);
        // A pile-up shuffling makes one sound now and then, not one per contact.
        const now = ctx.time.now();
        if (now - bumpSoundAt < BUMP_SOUND_GAP_MS) return;
        bumpSoundAt = now;
        const who = seats.get((rammer ?? a).id);
        ctx.audio.sfx(hard ? 'hit' : 'bounce', { ...note(who), gain: hard ? clamp(speed / 520, 0.6, 1) : 0.45 });
      },
      knock(boat, by) {
        if (stage === 'over') return;
        ctx.audio.sfx('kick', { ...note(seats.get(by.id)), gain: 0.9 });
        if (stage === 'playing') buzzHit(boat);
      },
      boost(boat) {
        // A Boost pressed while knocked out fires late: the phone's cooldown ring starts again from now.
        const seat = seats.get(boat.id);
        if (!seat || stage !== 'playing') return;
        ctx.audio.sfx('boost', note(seat));
        ctx.controller.patch(seat.player, 'boost', { cooldownUntil: ctx.time.serverNow() + BOOST_COOLDOWN_MS });
      },
      tyre(_boat, speed) {
        const now = ctx.time.now();
        if (speed <= 150 || stage === 'over' || now - tyreSoundAt < BUMP_SOUND_GAP_MS) return;
        tyreSoundAt = now;
        ctx.audio.sfx('bounce', { gain: clamp(speed / 900, 0.35, 0.8) });
      },
      foam(boat, inside) {
        const seat = seats.get(boat.id);
        if (!seat || stage !== 'playing' || boat.out) return;
        showPull(seat, inside);
        if (inside) {
          seat.pullAt = ctx.time.now();
          ctx.controller.buzz(seat.player, 'turn');
        }
      },
      closeCall(boat) {
        const seat = seats.get(boat.id);
        if (!seat || stage !== 'playing') return;
        seat.saves += 1;
        ctx.audio.sfx('pickup', { ...note(seat), gain: 0.6 });
      },
    };

    // --- Rounds ---

    /** A fresh pool with every boat in its spot, and the phones ready to steer. */
    const setupRound = (): void => {
      const fresh = new Pool(POOL_X, POOL_Y, radius, events);
      const order = sorted();
      const spots = spawnSpots(fresh, order.length, round);
      order.forEach((seat, i) => {
        const spot = spots[i]!;
        seat.boat = fresh.addBoat(seat.player.id, spot.x, spot.y, spot.heading);
        seat.place = 0;
      });
      pool = fresh;
      stage = 'playing';
      warned = false;
      lastSunk = [];
      roundSize = seats.size;
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
    };

    /** A resume point: a refresh from here plays round `next`, with the points so far. */
    const save = (next: number): void => {
      ctx.checkpoint({
        round: next,
        points: Object.fromEntries(sorted().map((s) => [s.player.id, s.points])),
        dunks: Object.fromEntries(sorted().map((s) => [s.player.id, s.dunks])),
        saves: Object.fromEntries(sorted().map((s) => [s.player.id, s.saves])),
      });
    };

    /** GO for the round: the drain opens and the round is saved. */
    const beginRound = (): void => {
      if (seats.size < 2 || !pool || round > ROUNDS) {
        finishGame();
        return;
      }
      roundStart = ctx.time.now();
      pool.begin(roundStart);
      showScores();
      save(round);
    };

    /** Ends the round. `winners` are the boats still afloat: one wins it, several (at the time limit) share it, none is a draw. */
    const finishRound = (winners: Seat[]): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      pool?.close();
      const [only] = winners;
      if (only && winners.length === 1) {
        only.place = 1;
        ctx.controller.set(only.player, endScreen(only, true));
        ctx.controller.buzz(only.player, 'win');
        ctx.hud.banner(`${only.player.name} wins`, { player: only.player, tone: 'good' });
      } else {
        // Several afloat at the time limit share the round; none afloat, the last ones in share it.
        for (const seat of winners.length > 0 ? winners : lastSunk) {
          if (!seats.has(seat.player.id)) continue;
          seat.place = 1;
          ctx.controller.set(seat.player, endScreen(seat, false));
        }
        ctx.hud.banner('Draw');
      }
      ctx.audio.sfx('round-end');
      showScores();
      // A refresh during the break goes on with the next round (or straight to the results).
      save(round + 1);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || round >= ROUNDS) {
          finishGame();
          return;
        }
        round += 1;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (dead || stage !== 'break') return;
          setupRound();
          beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'playing' || !started) return;
      const left = afloat();
      if (left.length <= 1 && (roundSize >= 2 || left.length === 0)) finishRound(left);
      else if (ctx.time.now() - roundStart >= ROUND_LIMIT_S * 1000) finishRound(left);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ranked = sorted().sort((a, b) => b.points - a.points || b.dunks - a.dunks);
      const placements: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.points === s.points && last.dunks === s.dunks) placements[placements.length - 1]!.push(s.player.id);
        else placements.push([s.player.id]);
        last = s;
      }
      const best = (key: 'dunks' | 'saves'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const dunks = best('dunks');
      const saves = best('saves');
      const awards = [];
      if (dunks && dunks.dunks > 0) awards.push({ playerId: dunks.player.id, title: 'Most dunks', value: String(dunks.dunks) });
      if (saves && saves.saves > 0) awards.push({ playerId: saves.player.id, title: 'Close calls', value: String(saves.saves) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('boost', 'down', (player) => {
      const seat = seats.get(player.id);
      const boat = seat?.boat;
      if (!seat || !boat || !pool || stage !== 'playing' || !started) return;
      if (pool.boost(boat, ctx.time.now())) ctx.audio.sfx('boost', note(seat));
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      pool?.removeBoat(player.id);
      showScores();
      checkRoundEnd();
    });

    setupRound();

    // --- The frame ---

    return {
      start() {
        started = true;
        beginRound();
      },

      update(dt) {
        if (stage === 'over' || !pool) return;
        const now = ctx.time.now();
        for (const seat of seats.values()) {
          const boat = seat.boat;
          if (!boat || boat.out) continue;
          boat.anchored = !seat.player.connected;
          const stick = stage === 'playing' ? ctx.input.axis(seat.player, 'steer') : { x: 0, y: 0 };
          pool.steer(boat, stick.x, stick.y);
        }
        pool.step(dt, now);
        if (stage !== 'playing') return;
        for (const seat of seats.values()) {
          const boat = seat.boat;
          if (!boat || boat.out || boat.foamSince < 0 || now - seat.pullAt < PULL_BUZZ_MS) continue;
          seat.pullAt = now;
          ctx.controller.buzz(seat.player, 'turn');
        }
        if (!warned && now - roundStart >= GROW_FROM_S * 1000) {
          warned = true;
          ctx.hud.banner('Whirlpool grows', { tone: 'warn' });
          ctx.audio.sfx('whoosh');
        }
        checkRoundEnd();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!pool) return;
        const into = (now - roundStart) / 1000;
        drawPool(g, t, pool, now, stage === 'playing' && started && into >= GROW_FROM_S && into < GROW_TO_S);

        const list = sorted().filter((s) => s.boat);
        // Boats going down the drain, spiralling in as they shrink.
        for (const s of list) {
          const b = s.boat!;
          if (!b.out) continue;
          const p = (now - b.outAt) / SINK_MS;
          if (p < 0 || p >= 1) continue;
          const a = Math.atan2(b.sinkY - pool.cy, b.sinkX - pool.cx) - p * p * 5;
          const d = Math.hypot(b.sinkX - pool.cx, b.sinkY - pool.cy) * (1 - p);
          const x = pool.cx + Math.cos(a) * d;
          const y = pool.cy + Math.sin(a) * d;
          const scale = 1 - 0.75 * p;
          drawBoat(g, t, x, y, b.heading - p * 6, b.spin + p * 14, s.player.color, { wobble: 0, since: 0, scale, alpha: 1 - 0.5 * p });
          ctx.drawAvatar(g, s.player, x, y - 4 * scale, RIDER_SIZE * scale, { expression: 'hit', alpha: 1 - 0.5 * p, rotation: -p * 6 });
        }

        // Boats flung by the tyres are in the air: drawn last, bigger and higher, their shadow left on the water.
        const lift = (s: Seat): number => pool!.hopHeight(s.boat!, now);
        const alive = list.filter((s) => !s.boat!.out).sort((a, b) => Math.sign(lift(a)) - Math.sign(lift(b)) || a.boat!.y - b.boat!.y);
        for (const s of alive) {
          const b = s.boat!;
          const up = lift(s);
          g.beginPath();
          g.ellipse(b.x + 4, b.y + 9, (BOAT_RADIUS + 4) * (1 - 0.2 * up), (BOAT_RADIUS - 2) * (1 - 0.2 * up), 0, 0, Math.PI * 2);
          g.fillStyle = t['world-shadow'];
          g.fill();
        }
        for (const s of alive) {
          const b = s.boat!;
          if (lift(s) === 0) drawWake(g, t, b.x, b.y, b.vx, b.vy, clamp(1 - (now - b.boostAt) / 500, 0, 1), now);
        }
        for (const s of alive) {
          const b = s.boat!;
          const up = lift(s);
          const size = 1 + HOP_SCALE * up;
          const y = b.y - HOP_RISE * up;
          const since = (now - b.bumpAt) / 1000;
          drawBoat(g, t, b.x, y, b.heading, b.spin, s.player.color, { wobble: clamp(1 - since / 0.45, 0, 1), since, scale: size });
          const winner = stage === 'break' && s.place === 1;
          const knocked = now < b.knockedUntil || b.heldAt > -1e9;
          const expression = !s.player.connected
            ? 'asleep'
            : winner
              ? 'cheer'
              : since < 0.35 || knocked || b.foamSince >= 0
                ? 'hit'
                : now - b.boostAt < 500
                  ? 'happy'
                  : 'idle';
          ctx.drawAvatar(g, s.player, b.x, y - 4 * size, RIDER_SIZE * size, { expression });
          if (b.anchored) drawAnchor(g, t, b.x, b.y);
          if (knocked) drawDizzy(g, t, b.x, y - RIDER_SIZE * 0.7 * size, now, b.heldAt > -1e9 ? 1 : clamp((b.knockedUntil - now) / (KNOCK_MS * 0.3), 0, 1));
        }
        drawRipples(g, t, pool.ripples, now);
        const scale = tagScale(roundSize);
        for (const s of alive) ctx.hud.nameTag(g, s.player, s.boat!.x, s.boat!.y + BOAT_RADIUS + 4 + 21 * scale, { scale });
      },

      destroy() {
        dead = true;
        seats.clear();
        pool = null;
      },
    };
  },
});

// Boom Toss (PLAN 6.9): lob bombs round a walled arena, a fresh one each round.
// The stick walks and aims; hold Throw to wind up, let go to lob a bomb the way
// you face, further the longer you held. It lands, fizzes for a second and
// bursts; walls stop the blast, crates break and may leave a power-up. A blast
// costs a heart, your own included; three hearts each. After 90 seconds the
// arena closes in, ring by ring. Last one standing wins the round; best of three.
//
// The rules live in world.ts; this file deals with the platform: phones, the
// score strip, rounds, checkpoints and drawing. Each round's start and end is a
// checkpoint with the next arena's seed: a host refresh mid-round replays that
// round in the same arena, and one in the break keeps the round just won.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, IconId, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { createRandom } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { ARENA, makeLayout } from './arena.ts';
import { drawAim, drawArena, drawBlast, drawBlocked, drawBomb, drawBurst, drawFacing, drawHearts, drawPickup, drawPowerBadge, drawScorch, drawShield, heartsWidth } from './art.ts';
import { manifest } from './manifest.ts';
import { BLAST_SHOW_MS, CHARGE_MS, FUSE_MS, HEARTS, PICKUP_LIFE_MS, POWER_MS, TIMED_POWERS, World } from './world.ts';
import type { Bomber, HitHow, PowerKind, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** The round's arena: the same seed gives the same arena. */
  seed: number;
  /** Round wins, by player id. */
  wins: Record<PlayerId, number>;
  /** Hearts taken from others, for the tie-break and the awards. */
  hits: Record<PlayerId, number>;
  /** Crates broken, for the awards. */
  crates: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

/** First to two round wins: best of three at two players. */
export const WIN_ROUNDS = 2;
/** Draws could go on for ever: after this many rounds, most wins takes it. */
export const MAX_ROUNDS = 5;
export const SHRINK_START_S = 90;
export const SHRINK_EVERY_S = 4;
/** Rings that close, from the outside in. What is left is a strip three tiles high in the middle. */
export const RINGS_TO_CLOSE = 5;
/** The ring flashes this long before it closes. */
export const WARN_S = 2.5;
/** Still more than one standing after this: most hearts wins, or a draw. */
export const ROUND_LIMIT_S = 115;
const BREAK_MS = 2600;
const AVATAR_SIZE = 64;

/** The phone icon for each power: the same picture as the pickup on the TV. */
export const POWER_ICONS: Record<PowerKind, IconId> = {
  shield: 'shield',
  blast: 'fire',
  double: 'bomb',
  speed: 'bolt',
  bouncy: 'kick',
};

interface Seat {
  player: Player;
  wins: number;
  hits: number;
  crates: number;
  /** Place in this round, given when knocked out (1 for the winner). */
  place: number;
  bomber: Bomber | null;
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
        wins: resume?.wins[player.id] ?? 0,
        hits: resume?.hits[player.id] ?? 0,
        crates: resume?.crates[player.id] ?? 0,
        place: 0,
        bomber: null,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'playing';
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    let roundStart = 0;
    let roundSize = 0;
    /** Bombers knocked out in the same moment share the best of their places. */
    let together: { at: number; seats: Seat[] } = { at: -1, seats: [] };
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const standing = (): Seat[] => [...seats.values()].filter((s) => s.bomber && !s.bomber.out);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- Phones ---

    /** Every power held, each with the icon its pickup shows on the TV. Null for none. */
    const powerIcons = (bomber: Bomber): IconId[] | null => {
      const now = ctx.time.now();
      const held: IconId[] = [];
      if (bomber.shield) held.push(POWER_ICONS.shield);
      for (const p of TIMED_POWERS) if (now < bomber.until[p]) held.push(POWER_ICONS[p]);
      return held.length > 0 ? held : null;
    };
    const winsMeter = (seat: Seat) => ({ filled: Math.min(seat.wins, WIN_ROUNDS), total: WIN_ROUNDS });
    const bombPips = (bomber: Bomber) => {
      const now = ctx.time.now();
      return { filled: world ? world.ready(bomber, now) : 1, total: world ? world.capacity(bomber, now) : 1 };
    };

    const playScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'throw', label: 'Throw', icon: 'bomb', chargeMs: CHARGE_MS, pips: { filled: 1, total: 1 } }],
      status: { type: 'status', id: 'state', hearts: { filled: HEARTS, total: HEARTS }, pips: winsMeter(seat) },
    });
    const outScreen = (seat: Seat, text: string | undefined): MessageScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        title: 'Out',
        place: seat.place,
        hearts: { filled: 0, total: HEARTS },
        pips: winsMeter(seat),
        tone: 'bad',
        ...(text ? { text } : {}),
      },
    });
    const endScreen = (seat: Seat, won: boolean): MessageScreen => ({
      template: 'message',
      status: won
        ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', pips: winsMeter(seat), tone: 'good' }
        : { type: 'status', id: 'state', title: 'Draw', pips: winsMeter(seat) },
    });

    const timeScreen = (seat: Seat): MessageScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        icon: 'clock',
        title: 'Time',
        place: seat.place,
        hearts: { filled: seat.bomber?.hearts ?? 0, total: HEARTS },
        pips: winsMeter(seat),
      },
    });

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((s) => ({
          playerId: s.player.id,
          value: s.wins,
          hearts: { filled: s.bomber ? s.bomber.hearts : HEARTS, total: HEARTS },
          out: stage === 'playing' && !!s.bomber?.out,
        })),
      );
    };

    // --- What the world reports ---

    const knockedOut = (seat: Seat, by: Seat | undefined, how: HitHow): void => {
      const bomber = seat.bomber!;
      const left = standing().length;
      seat.place = left + 1;
      if (bomber.outAt !== together.at) together = { at: bomber.outAt, seats: [] };
      for (const other of together.seats) {
        other.place = seat.place;
        ctx.controller.patch(other.player, 'state', { place: seat.place });
      }
      together.seats.push(seat);
      const text = how === 'own' ? 'Own bomb' : how === 'ring' ? 'Caught' : by ? `by ${by.player.name}` : undefined;
      ctx.controller.set(seat.player, outScreen(seat, text));
      ctx.controller.buzz(seat.player, 'lose');
      // With a crowd, only the last few are called out: early ones would stack up over the arena.
      if (left >= 2 && left <= 5) ctx.hud.banner(`${seat.player.name} is out`, { player: seat.player, tone: 'bad', ms: 1500 });
    };

    const events: WorldEvents = {
      hit(bomber, by, how) {
        const seat = seats.get(bomber.id);
        if (!seat) return;
        const thrower = by ? seats.get(by.id) : undefined;
        if (thrower && thrower !== seat) {
          thrower.hits += 1;
          ctx.controller.buzz(thrower.player, 'tap');
        }
        if (bomber.out) knockedOut(seat, thrower, how);
        else {
          ctx.controller.patch(seat.player, 'state', { hearts: { filled: bomber.hearts, total: HEARTS } });
          ctx.controller.buzz(seat.player, 'hit');
        }
        showScores();
      },
      bombs(bomber) {
        const seat = seats.get(bomber.id);
        if (!seat || bomber.out || stage !== 'playing') return;
        ctx.controller.patch(seat.player, 'throw', { pips: bombPips(bomber) });
      },
      power(bomber) {
        const seat = seats.get(bomber.id);
        if (!seat || bomber.out || stage !== 'playing') return;
        ctx.controller.patch(seat.player, 'state', { icons: powerIcons(bomber) });
      },
      crate(by) {
        const seat = by ? seats.get(by.id) : undefined;
        if (seat) seat.crates += 1;
      },
      shielded(bomber) {
        const seat = seats.get(bomber.id);
        if (seat) ctx.controller.buzz(seat.player, 'turn');
      },
      sound(name, bomber, gain) {
        const seat = bomber ? seats.get(bomber.id) : undefined;
        ctx.audio.sfx(name, { ...note(seat), ...(gain !== undefined ? { gain } : {}) });
      },
    };

    // --- Rounds ---

    const save = (): void => {
      ctx.checkpoint({
        round,
        seed,
        wins: Object.fromEntries(sorted().map((s) => [s.player.id, s.wins])),
        hits: Object.fromEntries(sorted().map((s) => [s.player.id, s.hits])),
        crates: Object.fromEntries(sorted().map((s) => [s.player.id, s.crates])),
      });
    };
    /** Someone has the rounds to win, or the last round is played. `round` is the next one to play. */
    const decided = (): boolean => Math.max(0, ...[...seats.values()].map((s) => s.wins)) >= WIN_ROUNDS || round > MAX_ROUNDS;

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      const layout = makeLayout(createRandom(seed), seats.size);
      world = new World(layout, events, createRandom(seed ^ 0x5bd1e995));
      const centre = { x: ARENA.x + ARENA.w / 2, y: ARENA.y + ARENA.h / 2 };
      // A different spot each round.
      ctx.random.shuffle(sorted()).forEach((seat, i) => {
        const spot = layout.spawns[i % layout.spawns.length]!;
        seat.bomber = world!.addBomber(seat.player.id, spot.x, spot.y, Math.atan2(centre.y - spot.y, centre.x - spot.x));
        seat.place = 0;
      });
      stage = 'playing';
      roundStart = ctx.time.now();
      roundSize = seats.size;
      together = { at: -1, seats: [] };
      save();
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
      ctx.hud.timer(null);
      showScores();
    };

    /** Ends the round: `winner` is null for a draw, between the seats in `drawn`. */
    const finishRound = (winner: Seat | null, drawn: Seat[] = []): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      if (world) world.warning = -1;
      ctx.hud.timer(null);
      const top = winner ? [winner] : drawn.filter((s) => seats.has(s.player.id));
      for (const seat of top) seat.place = 1;
      if (winner) {
        winner.wins += 1;
        ctx.controller.set(winner.player, endScreen(winner, true));
        ctx.controller.buzz(winner.player, 'win');
        ctx.hud.banner(`${winner.player.name} wins`, { player: winner.player, tone: 'good' });
      } else {
        for (const seat of top) ctx.controller.set(seat.player, endScreen(seat, false));
        ctx.hud.banner('Draw');
      }
      // At the time limit others may still be standing, with fewer hearts: they share the next place.
      for (const seat of standing()) {
        if (top.includes(seat)) continue;
        seat.place = top.length + 1;
        ctx.controller.set(seat.player, timeScreen(seat));
      }
      ctx.audio.sfx('round-end');
      showScores();
      round += 1;
      seed = ctx.random.int(1, 2 ** 31 - 1);
      save();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || decided()) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'playing') return;
      const left = standing();
      if (left.length <= 1 && (roundSize >= 2 || left.length === 0)) {
        // None left: the last ones went out together (a ring, or one blast), a draw between them.
        finishRound(left[0] ?? null, together.seats);
        return;
      }
      if (ctx.time.now() - roundStart < ROUND_LIMIT_S * 1000) return;
      // Time: the one with the most hearts left takes it, if only one has that many.
      const most = Math.max(...left.map((s) => s.bomber!.hearts));
      const leaders = left.filter((s) => s.bomber!.hearts === most);
      finishRound(leaders.length === 1 ? leaders[0]! : null, leaders);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.hud.timer(null);
      const ranked = sorted().sort((a, b) => b.wins - a.wins || b.hits - a.hits);
      const placements: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.wins === s.wins && last.hits === s.hits) placements[placements.length - 1]!.push(s.player.id);
        else placements.push([s.player.id]);
        last = s;
      }
      const best = (key: 'hits' | 'crates'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const hits = best('hits');
      const crates = best('crates');
      const awards = [];
      if (hits && hits.hits > 0) awards.push({ playerId: hits.player.id, title: 'Most hits', value: String(hits.hits) });
      if (crates && crates.crates > 0) awards.push({ playerId: crates.player.id, title: 'Most crates', value: String(crates.crates) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    /** Let go with nothing to throw: a soft thud on the TV and a tick on the phone. */
    const empty = (seat: Seat): void => {
      ctx.audio.sfx('error', { ...note(seat), gain: 0.5 });
      ctx.controller.buzz(seat.player, 'tap');
    };

    ctx.input.on('throw', 'down', (player) => {
      const bomber = seats.get(player.id)?.bomber;
      if (!bomber || !world || stage !== 'playing' || bomber.aimFrom >= 0) return;
      world.aim(bomber, ctx.time.now());
    });
    ctx.input.on('throw', 'up', (player) => {
      const seat = seats.get(player.id);
      const bomber = seat?.bomber;
      if (!seat || !bomber || !world) return;
      if (stage !== 'playing' || bomber.out || bomber.aimFrom < 0) {
        world.cancelAim(bomber);
        return;
      }
      const now = ctx.time.now();
      // Charged by the game clock, as the guide showed, so time in a pause does not count.
      if (!world.throw(bomber, now - bomber.aimFrom, now)) empty(seat);
    });

    /**
     * The phone's Throw against the wind-up. While the game is frozen a press or
     * a let-go is lost; `held` has the truth. A wind-up whose button is up is
     * dropped without a throw; a button held down winds up. With no bomb ready
     * it charges all the same, as the phone's meter does, but the guide and the
     * bomb in hand only show once a bomb is back.
     */
    const reconcileAim = (): void => {
      if (!world || stage !== 'playing') return;
      const now = ctx.time.now();
      for (const seat of seats.values()) {
        const bomber = seat.bomber;
        if (!bomber || bomber.out) continue;
        const held = ctx.input.held(seat.player, 'throw');
        if (!held) {
          if (bomber.aimFrom >= 0) world.cancelAim(bomber);
          continue;
        }
        if (bomber.aimFrom < 0) world.aim(bomber, now);
      }
    };

    ctx.on('playerDisconnected', (player) => {
      const bomber = seats.get(player.id)?.bomber;
      if (bomber && world) world.cancelAim(bomber);
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.removeBomber(player.id);
      showScores();
      checkRoundEnd();
    });

    // --- The frame ---

    return {
      start() {
        // A refresh in the last break comes back to a game already won.
        if (decided()) finishGame();
        else beginRound();
      },

      paused(paused) {
        if (!paused) reconcileAim();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        reconcileAim();
        if (stage === 'playing') {
          for (const seat of seats.values()) {
            if (!seat.bomber || seat.bomber.out) continue;
            const stick = ctx.input.axis(seat.player, 'move');
            world.move(seat.bomber, stick.x, stick.y, dt, now);
          }
        } else {
          for (const seat of seats.values()) if (seat.bomber) seat.bomber.moving = 0;
        }
        world.step(dt, now, stage === 'playing');
        if (stage !== 'playing') return;

        const t = (now - roundStart) / 1000;
        if (world.closed < RINGS_TO_CLOSE) {
          const closeAt = SHRINK_START_S + world.closed * SHRINK_EVERY_S;
          if (t >= closeAt - WARN_S && world.warning < 0) {
            world.warning = world.closed;
            if (world.closed === 0) {
              ctx.hud.banner('Closing in', { tone: 'warn' });
              ctx.hud.timer({ endsAt: roundStart + ROUND_LIMIT_S * 1000, totalMs: (ROUND_LIMIT_S - SHRINK_START_S + WARN_S) * 1000 });
            }
          }
          if (t >= closeAt) {
            world.closeRing(now);
            ctx.audio.sfx('crumble');
          }
        }

        checkRoundEnd();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!world) return;
        drawArena(g, t, world.cells, world.warning, now);
        for (const b of world.bursts) if (b.kind === 'scorch') drawScorch(g, t, b, now);
        for (const p of world.pickups) drawPickup(g, t, p.kind, p.x, p.y, now - p.born, PICKUP_LIFE_MS - (now - p.born));

        const colorOf = (id: string) => seats.get(id)?.player.color ?? { base: t['world-item'], dark: t.outline };
        for (const bomb of world.bombs) {
          if (bomb.flying) continue;
          drawBomb(g, t, bomb.x, bomb.y, colorOf(bomb.owner.id), now, { fuse: Math.max(0, (bomb.burstAt - now) / FUSE_MS) });
        }

        const list = sorted().filter((s) => s.bomber);
        const alive = list.filter((s) => !s.bomber!.out).sort((a, b) => a.bomber!.y - b.bomber!.y);
        // Aim guides lie on the floor, under everyone. Only with a bomb ready to throw.
        const plans = new Map<Seat, ReturnType<World['plan']>>();
        for (const s of alive) {
          const b = s.bomber!;
          if (!world.winding(b, now)) continue;
          const plan = world.plan(b, now - b.aimFrom, now);
          plans.set(s, plan);
          if (plan) drawAim(g, t, b.x, b.y, plan, world.blastRadius(b, now), s.player.color, now);
          else drawBlocked(g, t, b.x, b.y, b.facing);
        }
        // Blasts go under the bombers, so a hit face and a knocked-out float show through.
        for (const blast of world.blasts) drawBlast(g, t, blast, (now - blast.at) / BLAST_SHOW_MS);

        // The knocked out float away.
        for (const s of list) {
          const b = s.bomber!;
          if (!b.out) continue;
          const fade = 1 - (now - b.outAt) / 1000;
          if (fade > 0) ctx.drawAvatar(g, s.player, b.x, b.y - 10 - (1 - fade) * 60, AVATAR_SIZE, { expression: 'hit', alpha: fade, rotation: (1 - fade) * 0.8 });
        }

        for (const s of alive) {
          const b = s.bomber!;
          drawFacing(g, t, b.x, b.y + 8, b.facing, s.player.color);
          const blink = now < b.safeUntil && Math.floor(now / 90) % 2 === 0;
          const bob = b.moving > 0 ? Math.abs(Math.sin(b.walked / 18)) * 6 : 0;
          const winner = stage === 'break' && s.place === 1;
          const expression = !s.player.connected ? 'asleep' : winner ? 'cheer' : now - b.lastHitAt < 700 ? 'hit' : now - b.lastThrowAt < 300 ? 'happy' : 'idle';
          ctx.drawAvatar(g, s.player, b.x, b.y - 8 - bob, AVATAR_SIZE, {
            expression,
            flip: Math.cos(b.facing) < -0.2,
            alpha: blink ? 0.35 : 1,
            shadow: t['world-shadow'],
          });
          // Winding up: a bomb held out in front, growing with the charge.
          if (plans.has(s)) {
            const charge = world.aimCharge(b, now);
            const shake = charge >= 1 ? Math.sin(now / 30) * 2 : 0;
            drawBomb(g, t, b.x + Math.cos(b.facing) * 30 + shake, b.y - 30 + Math.sin(b.facing) * 10, s.player.color, now, { fuse: null, scale: 0.6 + 0.3 * charge, shadow: false });
          }
          if (b.shield) drawShield(g, t, b.x, b.y - 8, now);
        }

        for (const bomb of world.bombs) {
          if (!bomb.flying) continue;
          drawBomb(g, t, bomb.x, bomb.y, colorOf(bomb.owner.id), now, { fuse: null, lift: world.heightOf(bomb, now) });
        }
        for (const b of world.bursts) drawBurst(g, t, b, now);

        // Under each bomber: hearts, then a badge for each power held. Name tags go on last.
        for (const s of alive) {
          const b = s.bomber!;
          const powers: { kind: PowerKind; left: number | null; total: number }[] = [];
          if (b.shield) powers.push({ kind: 'shield', left: null, total: 1 });
          for (const p of TIMED_POWERS) if (now < b.until[p]) powers.push({ kind: p, left: b.until[p] - now, total: POWER_MS[p] });
          const row = heartsWidth(HEARTS) + powers.length * 34;
          const rowX = b.x - row / 2;
          drawHearts(g, t, rowX + heartsWidth(HEARTS) / 2, b.y + 38, b.hearts, HEARTS);
          powers.forEach((p, i) => drawPowerBadge(g, t, p.kind, rowX + heartsWidth(HEARTS) + 22 + i * 34, b.y + 38, p.left, p.total));
        }
        for (const s of alive) ctx.hud.nameTag(g, s.player, s.bomber!.x, s.bomber!.y - 56, { scale: 0.72 });
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

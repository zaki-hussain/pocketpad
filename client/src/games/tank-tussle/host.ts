// Tank Tussle (PLAN 6.3): little tanks in a walled arena, a fresh one each round.
// The stick drives and aims; Fire sends a shot that bounces off three walls.
// A tank holds three shots, which refill after it holds fire for a while. One hit and a tank is out; the last tank
// running wins the round. After a minute the arena closes in, ring by ring.
// Pickups now and then: a shield, triple shot, speed. First to three round wins.
//
// The rules live in world.ts; this file deals with the platform: phones, the
// score strip, rounds, checkpoints and drawing. Each round starts with a
// checkpoint holding the arena's seed, so a host refresh replays the round in the
// same arena; each round's end saves the wins and the next round's seed, so a
// refresh in the break plays on from the next round (or goes to the results).

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen, IconId, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { createRandom } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { ARENA, makeLayout } from './arena.ts';
import { ammoWidth, drawAmmo, drawArena, drawBurst, drawPickup, drawPowerBadge, drawShield, drawShot, drawTank } from './art.ts';
import { manifest } from './manifest.ts';
import { AMMO, PICKUP_KINDS, PICKUP_LIFE_MS, SPEED_MS, TRIPLE_MS, World } from './world.ts';
import type { KnockOut, Tank, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** The round's arena: the same seed gives the same arena. */
  seed: number;
  /** Round wins, by player id. */
  wins: Record<PlayerId, number>;
  /** Tanks knocked out, for the tie-break and the awards. */
  hits: Record<PlayerId, number>;
  /** Knock-outs with a shot that bounced first. */
  tricks: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

export const WIN_ROUNDS = 3;
/** Draws could go on for ever: after this many rounds, most wins takes it. */
export const MAX_ROUNDS = 7;
export const SHRINK_START_S = 60;
export const SHRINK_EVERY_S = 7;
/** Rings that close, from the outside in. What is left is a strip in the middle. */
export const RINGS_TO_CLOSE = 6;
/** The ring flashes this long before it closes. */
export const WARN_S = 2.5;
/** Still more than one tank running after this: a draw. */
export const ROUND_LIMIT_S = 110;
export const PICKUP_FIRST_MS = 7000;
export const PICKUP_GAP_MS: readonly [number, number] = [9000, 13_000];
export const MAX_PICKUPS = 2;
const BREAK_MS = 2600;
const RIDER_SIZE = 50;

interface Seat {
  player: Player;
  wins: number;
  hits: number;
  tricks: number;
  /** Place in this round, given when knocked out (1 for the winner). */
  place: number;
  tank: Tank | null;
}

type Stage = 'fighting' | 'break' | 'over';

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
        tricks: resume?.tricks[player.id] ?? 0,
        place: 0,
        tank: null,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'fighting';
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    let roundStart = 0;
    let roundSize = 0;
    let nextPickupAt = 0;
    /** Tanks knocked out in the same moment share the best of their places. */
    let together: { at: number; seats: Seat[] } = { at: -1, seats: [] };
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const running = (): Seat[] => [...seats.values()].filter((s) => s.tank && !s.tank.out);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- Phones ---

    /** Every power the tank holds, each with the icon its pickup shows on the TV. Null for none. */
    const powerIcons = (tank: Tank): IconId[] | null => {
      const now = ctx.time.now();
      const held: IconId[] = [];
      if (tank.shield) held.push('shield');
      if (now < tank.tripleUntil) held.push('triple');
      if (now < tank.speedUntil) held.push('bolt');
      return held.length > 0 ? held : null;
    };
    const winsMeter = (seat: Seat) => ({ filled: Math.min(seat.wins, WIN_ROUNDS), total: WIN_ROUNDS });

    const driveScreen = (seat: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'drive' },
      right: [{ type: 'button', id: 'fire', label: 'Fire', icon: 'fire', pips: { filled: AMMO, total: AMMO } }],
      status: { type: 'status', id: 'state', pips: winsMeter(seat) },
    });
    const outScreen = (seat: Seat, text: string | undefined): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', place: seat.place, pips: winsMeter(seat), tone: 'bad', ...(text ? { text } : {}) },
    });
    const endScreen = (seat: Seat, won: boolean): MessageScreen => ({
      template: 'message',
      status: won
        ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', pips: winsMeter(seat), tone: 'good' }
        : { type: 'status', id: 'state', title: 'Draw', pips: winsMeter(seat) },
    });

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.wins, out: stage === 'fighting' && !!s.tank?.out })));
    };

    // --- What the world reports ---

    const onKnockOut = (tank: Tank, by: Tank | null, how: KnockOut): void => {
      const seat = seats.get(tank.id);
      if (!seat) return;
      const left = running().length;
      seat.place = left + 1;
      if (tank.outAt !== together.at) together = { at: tank.outAt, seats: [] };
      for (const other of together.seats) {
        other.place = seat.place;
        ctx.controller.patch(other.player, 'state', { place: seat.place });
      }
      together.seats.push(seat);
      const shooter = by ? seats.get(by.id) : undefined;
      if (shooter) {
        shooter.hits += 1;
        if (how === 'bounce') shooter.tricks += 1;
        ctx.controller.buzz(shooter.player, 'hit');
      }
      const text = how === 'own' ? 'Own shot' : how === 'ring' ? 'Caught' : shooter ? `by ${shooter.player.name}` : undefined;
      ctx.controller.set(seat.player, outScreen(seat, text));
      ctx.controller.buzz(seat.player, 'lose');
      if (left >= 2) ctx.hud.banner(`${seat.player.name} is out`, { player: seat.player, tone: 'bad', ms: 1500 });
      showScores();
    };

    const events: WorldEvents = {
      knockOut: onKnockOut,
      ammo(tank) {
        const seat = seats.get(tank.id);
        if (!seat || tank.out || stage !== 'fighting' || !world) return;
        ctx.controller.patch(seat.player, 'fire', { pips: { filled: world.ready(tank), total: AMMO } });
      },
      power(tank) {
        const seat = seats.get(tank.id);
        if (!seat || tank.out || stage !== 'fighting') return;
        ctx.controller.patch(seat.player, 'state', { icons: powerIcons(tank) });
      },
      sound(name, tank) {
        const seat = tank ? seats.get(tank.id) : undefined;
        const quiet = name === 'shoot' || name === 'bounce';
        ctx.audio.sfx(name, { ...note(seat), ...(quiet ? { gain: 0.6 } : {}) });
      },
    };

    // --- Rounds ---

    /** The totals so far, to play on from round `next` in the arena `nextSeed` makes. */
    const save = (next: number, nextSeed: number): Saved => ({
      round: next,
      seed: nextSeed,
      wins: Object.fromEntries(sorted().map((s) => [s.player.id, s.wins])),
      hits: Object.fromEntries(sorted().map((s) => [s.player.id, s.hits])),
      tricks: Object.fromEntries(sorted().map((s) => [s.player.id, s.tricks])),
    });
    /** No more rounds: someone has won enough, the rounds ran out, or too few are left. */
    const gameOver = (): boolean => {
      const top = Math.max(0, ...[...seats.values()].map((s) => s.wins));
      return seats.size < 2 || top >= WIN_ROUNDS || round > MAX_ROUNDS;
    };

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      const layout = makeLayout(createRandom(seed));
      world = new World(layout, events);
      const centre = { x: ARENA.x + ARENA.w / 2, y: ARENA.y + ARENA.h / 2 };
      // A different corner each round.
      ctx.random.shuffle(sorted()).forEach((seat, i) => {
        const spot = layout.spawns[i % layout.spawns.length]!;
        seat.tank = world!.addTank(seat.player.id, spot.x, spot.y, Math.atan2(centre.y - spot.y, centre.x - spot.x));
        seat.place = 0;
      });
      stage = 'fighting';
      roundStart = ctx.time.now();
      roundSize = seats.size;
      nextPickupAt = roundStart + PICKUP_FIRST_MS;
      ctx.checkpoint(save(round, seed));
      for (const seat of seats.values()) ctx.controller.set(seat.player, driveScreen(seat));
      showScores();
    };

    /** Ends the round: `winner` is null for a draw. */
    const finishRound = (winner: Seat | null): void => {
      if (stage !== 'fighting') return;
      stage = 'break';
      if (world) world.warning = -1;
      if (winner) {
        winner.wins += 1;
        winner.place = 1;
        ctx.controller.set(winner.player, endScreen(winner, true));
        ctx.controller.buzz(winner.player, 'win');
        ctx.hud.banner(`${winner.player.name} wins`, { player: winner.player, tone: 'good' });
      } else {
        for (const seat of running()) ctx.controller.set(seat.player, endScreen(seat, false));
        ctx.hud.banner('Draw');
      }
      ctx.audio.sfx('round-end');
      showScores();
      // A refresh in the break plays on from the next round, in the arena it will have.
      const nextSeed = ctx.random.int(1, 2 ** 31 - 1);
      ctx.checkpoint(save(round + 1, nextSeed));
      ctx.time.after(BREAK_MS, () => {
        if (dead || stage !== 'break') return;
        round += 1;
        if (gameOver()) {
          finishGame();
          return;
        }
        seed = nextSeed;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'fighting') return;
      const left = running();
      if (left.length <= 1 && (roundSize >= 2 || left.length === 0)) finishRound(left[0] ?? null);
      else if (ctx.time.now() - roundStart >= ROUND_LIMIT_S * 1000) finishRound(null);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ranked = sorted().sort((a, b) => b.wins - a.wins || b.hits - a.hits);
      const placements: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.wins === s.wins && last.hits === s.hits) placements[placements.length - 1]!.push(s.player.id);
        else placements.push([s.player.id]);
        last = s;
      }
      const best = (key: 'hits' | 'tricks'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const hits = best('hits');
      const tricks = best('tricks');
      const awards = [];
      if (hits && hits.hits > 0) awards.push({ playerId: hits.player.id, title: 'Most hits', value: String(hits.hits) });
      if (tricks && tricks.tricks > 0) awards.push({ playerId: tricks.player.id, title: 'Trick shots', value: String(tricks.tricks) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('fire', 'down', (player) => {
      const tank = seats.get(player.id)?.tank;
      if (!tank || !world || stage !== 'fighting') return;
      world.fire(tank, ctx.time.now());
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.removeTank(player.id);
      showScores();
      checkRoundEnd();
    });

    // Refreshed after the deciding round: nothing is left to play, so the game
    // ends here, in create, and the results follow with no countdown.
    if (gameOver()) finishGame();

    // --- The frame ---

    return {
      start() {
        beginRound();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        if (stage === 'fighting') {
          for (const seat of seats.values()) {
            if (!seat.tank || seat.tank.out) continue;
            const stick = ctx.input.axis(seat.player, 'drive');
            world.drive(seat.tank, stick.x, stick.y, dt, now);
          }
        }
        world.step(dt, now, stage === 'fighting');
        if (stage !== 'fighting') return;

        const t = (now - roundStart) / 1000;
        if (world.closed < RINGS_TO_CLOSE) {
          const closeAt = SHRINK_START_S + world.closed * SHRINK_EVERY_S;
          if (t >= closeAt - WARN_S && world.warning < 0) {
            world.warning = world.closed;
            if (world.closed === 0) ctx.hud.banner('Closing in', { tone: 'warn' });
          }
          if (t >= closeAt) {
            world.closeRing(now);
            ctx.audio.sfx('crumble');
          }
        }

        if (now >= nextPickupAt) {
          nextPickupAt = now + ctx.random.int(PICKUP_GAP_MS[0], PICKUP_GAP_MS[1]);
          const spot = world.pickups.length < MAX_PICKUPS ? world.pickupSpot(ctx.random) : null;
          if (spot) world.addPickup(ctx.random.pick(PICKUP_KINDS), spot.x, spot.y, now);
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

        for (const p of world.pickups) drawPickup(g, t, p.kind, p.x, p.y, now - p.born, PICKUP_LIFE_MS - (now - p.born));

        const list = sorted().filter((s) => s.tank);
        // Wrecks lie on the floor; the rider fades away.
        for (const s of list) {
          const tank = s.tank!;
          if (!tank.out) continue;
          drawTank(g, t, tank.x, tank.y, tank.heading, s.player.color, { rolled: tank.rolled, recoil: 0, triple: false, wreck: true, alpha: 0.85 });
          const fade = 1 - (now - tank.outAt) / 900;
          if (fade > 0) ctx.drawAvatar(g, s.player, tank.x, tank.y - 6 - (1 - fade) * 40, RIDER_SIZE * 0.9, { expression: 'hit', alpha: fade });
        }

        for (const s of list) {
          const tank = s.tank!;
          if (tank.out) continue;
          g.beginPath();
          g.ellipse(tank.x + 4, tank.y + 10, 40, 30, 0, 0, Math.PI * 2);
          g.fillStyle = t['world-shadow'];
          g.fill();
        }

        for (const shot of world.shots) {
          const owner = seats.get(shot.owner.id)?.player.color ?? { base: t['world-item'], dark: t.outline };
          drawShot(g, t, shot.x, shot.y, shot.vx, shot.vy, owner);
        }

        const alive = list.filter((s) => !s.tank!.out).sort((a, b) => a.tank!.y - b.tank!.y);
        for (const s of alive) {
          const tank = s.tank!;
          drawTank(g, t, tank.x, tank.y, tank.heading, s.player.color, {
            rolled: tank.rolled,
            recoil: Math.max(0, 1 - (now - tank.lastShotAt) / 140),
            triple: now < tank.tripleUntil,
          });
          // Speed: little streaks off the back.
          if (now < tank.speedUntil) {
            g.strokeStyle = t['world-item'];
            g.lineWidth = 5;
            g.lineCap = 'round';
            g.globalAlpha = 0.8;
            for (const side of [-14, 0, 14]) {
              const bx = tank.x - Math.cos(tank.heading) * 44 - Math.sin(tank.heading) * side;
              const by = tank.y - Math.sin(tank.heading) * 44 + Math.cos(tank.heading) * side;
              const len = 14 + 8 * Math.sin(now / 60 + side);
              g.beginPath();
              g.moveTo(bx, by);
              g.lineTo(bx - Math.cos(tank.heading) * len, by - Math.sin(tank.heading) * len);
              g.stroke();
            }
            g.globalAlpha = 1;
          }
          const winner = stage === 'break' && s.place === 1;
          ctx.drawAvatar(g, s.player, tank.x, tank.y - 6, RIDER_SIZE, {
            expression: !s.player.connected ? 'asleep' : winner ? 'happy' : now - tank.lastShotAt < 300 ? 'happy' : 'idle',
          });
          if (tank.shield) drawShield(g, t, tank.x, tank.y, now);
          // Under the tank: its shots, then a badge for each power that runs out.
          const powers = [
            ...(now < tank.tripleUntil ? [{ kind: 'triple' as const, left: tank.tripleUntil - now, total: TRIPLE_MS }] : []),
            ...(now < tank.speedUntil ? [{ kind: 'speed' as const, left: tank.speedUntil - now, total: SPEED_MS }] : []),
          ];
          const row = ammoWidth(AMMO) + powers.length * 44;
          const rowX = tank.x - row / 2;
          drawAmmo(g, t, rowX + ammoWidth(AMMO) / 2, tank.y + 50, world.ready(tank), AMMO, world.charge(tank, now), s.player.color);
          powers.forEach((p, i) => drawPowerBadge(g, t, p.kind, rowX + ammoWidth(AMMO) + 28 + i * 44, tank.y + 50, p.left, p.total));
        }
        for (const s of alive) ctx.hud.nameTag(g, s.player, s.tank!.x, s.tank!.y - 52, { scale: 0.72 });

        for (const b of world.bursts) drawBurst(g, t, b, now);
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

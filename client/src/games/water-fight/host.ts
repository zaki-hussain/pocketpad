// Water Fight: toy squirters in a back garden, a fresh garden each round.
// The stick walks and aims; hold Squirt for a stream of drops while the tank
// lasts, and refill on the paving round a fountain. Each drop that lands is a
// little soak, soak slows you, and soaked through you're out. A towel now and
// then dries you off; from a minute in, rain soaks everyone so every round ends.
// Last one dry wins the round; first to two round wins.
//
// The rules live in world.ts and the gardens in garden.ts; this file deals with
// the platform: phones, the score strip, rounds, checkpoints and drawing. Each
// round is a checkpoint with the garden's seed, so a host refresh replays the
// round in the same garden; a round just finished is saved at once with the next
// round's seed and the win, so a refresh in the break goes on to the next round
// (or the results) rather than replaying it.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen, MessageScreen, Tone } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { createRandom } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawDrips, drawDrop, drawGarden, drawMeters, drawPuddle, drawRain, drawSplash, drawSquirter, drawTowel } from './art.ts';
import { makeGarden } from './garden.ts';
import type { Garden } from './garden.ts';
import { manifest } from './manifest.ts';
import { HEARTS, PIPS, PLAYER_R, SOAK_OUT, SOAK_PER_HEART, START_CALM_MS, TANK, TOWEL_LIFE_MS, World, heartsOf, pipsOf } from './world.ts';
import type { SoakedBy, Soaker, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. Past MAX_ROUNDS, or once someone has WIN_ROUNDS, the results are next. */
  round: number;
  /** The round's garden: the same seed gives the same garden. */
  seed: number;
  /** Round wins, by player id. */
  wins: Record<PlayerId, number>;
  /** Players soaked through by this player's drops: the tie-break and an award. */
  outs: Record<PlayerId, number>;
  /** Drops that landed on a rival, for an award. */
  landed: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

export const WIN_ROUNDS = 2;
/** Draws and spread-out wins could go on: after this many rounds, most wins takes it. */
export const MAX_ROUNDS = 4;
export const RAIN_AT_S = 60;
/** Soak a second when the rain starts, and how much more every RAIN_EVERY_S. */
export const RAIN_START = 0.5;
export const RAIN_STEP = 0.25;
export const RAIN_EVERY_S = 10;
/** Anyone still dry after this shares a draw. A backstop: the rain ends rounds by about 95 s. */
export const ROUND_LIMIT_S = 110;
export const TOWEL_FIRST_MS = 15_000;
export const TOWEL_GAP_MS: readonly [number, number] = [12_000, 16_000];
/** A phone being squirted buzzes at most this often. */
export const HIT_BUZZ_MS = 600;
const BREAK_MS = 2600;
const AVATAR = 52;
/** Half the width of the meters under a player. */
const METERS_HALF = 60;
/** From a player's feet down to the middle of their tank dots, and down to the bottom of the meters' pill (garden units). */
const METERS_AT = 42;
const METERS_BOTTOM = METERS_AT + 34;
/** From a player's feet up to the top of their avatar, where the name tag sits (garden units). */
const HEAD = 34;
/** Space at the top of the stage for the score strip and the clock: nothing of the game goes above it. */
const TOP = 204;
/** The garden's margin at the sides (garden units). */
const SIDE = 22;
/** Name tags on the TV, by the garden's size (so by player count): never under 0.72 (about 20 px type), bigger when there is room. */
const tagScale = (garden: Garden): number => (garden.cols <= 18 ? 1 : garden.cols <= 22 ? 0.85 : 0.75);
/** A name tag's height on the stage: the shared tag is 1.5 times its 28 px type. */
const tagHeight = (garden: Garden): number => 28 * tagScale(garden) * 1.5;

interface Seat {
  player: Player;
  wins: number;
  outs: number;
  landed: number;
  /** Place in this round, given when soaked (1 for the winner). */
  place: number;
  soaker: Soaker | null;
  /** What the phone shows now, so it is only patched on a change. */
  shownPips: number;
  shownHearts: number;
  lastBuzzAt: number;
}

type Stage = 'ready' | 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        wins: resume?.wins[player.id] ?? 0,
        outs: resume?.outs[player.id] ?? 0,
        landed: resume?.landed[player.id] ?? 0,
        place: 0,
        soaker: null,
        shownPips: PIPS,
        shownHearts: HEARTS,
        lastBuzzAt: -1e9,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'ready';
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    let roundStart = 0;
    let roundSize = 0;
    let nextTowelAt = 0;
    let rainSince = -1;
    /** Players soaked in the same moment share the best of their places. */
    let together: { at: number; seats: Seat[] } = { at: -1, seats: [] };
    /** The phones' Squirt is on again after the start's calm. */
    let calmOver = false;
    /** Who was soaked this step: named once the step is over, unless the round ended with it. */
    let soakedNote: Seat | null = null;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const dry = (): Seat[] => [...seats.values()].filter((s) => s.soaker && !s.soaker.out);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- Phones ---

    const winsMeter = (seat: Seat) => ({ filled: Math.min(seat.wins, WIN_ROUNDS), total: WIN_ROUNDS });
    const toneOf = (hearts: number): Tone => (hearts <= 1 ? 'warn' : 'neutral');

    /** Squirt starts disabled: the calm at the start of a round. */
    const playScreen = (seat: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'squirt', label: 'Squirt', pips: { filled: PIPS, total: PIPS }, disabled: true }],
      status: { type: 'status', id: 'state', hearts: { filled: HEARTS, total: HEARTS }, pips: winsMeter(seat), tone: 'neutral' },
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
    /** Every round played (a refresh in the last break): the place, until the results. */
    const doneScreen = (seat: Seat, place: number): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', place, ...(place === 1 ? { icon: 'crown' as const } : {}), pips: winsMeter(seat) },
    });

    const showTank = (seat: Seat): void => {
      const soaker = seat.soaker;
      if (!soaker || soaker.out || stage === 'over') return;
      const pips = pipsOf(soaker);
      const empty = soaker.water < 1;
      const wasEmpty = seat.shownPips === 0;
      if (pips === seat.shownPips) return;
      if (pips === PIPS && seat.shownPips < PIPS) ctx.controller.buzz(seat.player, 'tap');
      seat.shownPips = pips;
      ctx.controller.patch(seat.player, 'squirt', {
        pips: { filled: pips, total: PIPS },
        ...(empty !== wasEmpty ? { label: empty ? 'Empty' : 'Squirt' } : {}),
      });
    };
    const showHearts = (seat: Seat): void => {
      const soaker = seat.soaker;
      if (!soaker || soaker.out || stage === 'over') return;
      const hearts = heartsOf(soaker);
      if (hearts === seat.shownHearts) return;
      seat.shownHearts = hearts;
      ctx.controller.patch(seat.player, 'state', { hearts: { filled: hearts, total: HEARTS }, tone: toneOf(hearts) });
    };

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.wins, out: stage === 'playing' && !!s.soaker?.out })));
    };

    // --- What the world reports ---

    const onSoaked = (soaker: Soaker, by: Soaker | null, how: SoakedBy): void => {
      const seat = seats.get(soaker.id);
      if (!seat) return;
      const left = dry().length;
      seat.place = left + 1;
      if (soaker.outAt !== together.at) together = { at: soaker.outAt, seats: [] };
      for (const other of together.seats) {
        other.place = seat.place;
        ctx.controller.patch(other.player, 'state', { place: seat.place });
      }
      together.seats.push(seat);
      const shooter = by ? seats.get(by.id) : undefined;
      if (shooter) {
        shooter.outs += 1;
        ctx.controller.buzz(shooter.player, 'hit');
      }
      const text = how === 'rain' ? 'Rain' : shooter ? `by ${shooter.player.name}` : undefined;
      ctx.controller.set(seat.player, outScreen(seat, text));
      ctx.controller.buzz(seat.player, 'lose');
      soakedNote = seat;
      showScores();
    };

    const events: WorldEvents = {
      hit(target, by) {
        const shooter = seats.get(by.id);
        if (shooter) shooter.landed += 1;
        const seat = seats.get(target.id);
        if (!seat) return;
        showHearts(seat);
        const now = ctx.time.now();
        if (!target.out && now - seat.lastBuzzAt >= HIT_BUZZ_MS) {
          seat.lastBuzzAt = now;
          ctx.controller.buzz(seat.player, 'hit');
        }
      },
      soaked: onSoaked,
      tank(soaker) {
        const seat = seats.get(soaker.id);
        if (seat && stage === 'playing') showTank(seat);
      },
      dried(soaker) {
        const seat = seats.get(soaker.id);
        if (seat) showHearts(seat);
      },
      sound(name, soaker) {
        const seat = soaker ? seats.get(soaker.id) : undefined;
        const gain = name === 'throw' ? 0.45 : name === 'hit' || name === 'error' ? 0.6 : undefined;
        ctx.audio.sfx(name, { ...note(seat), ...(gain !== undefined ? { gain } : {}) });
      },
    };

    // --- Rounds ---

    /** Builds the round's garden and puts everyone in it, with a fresh controller. */
    const prepareRound = (): void => {
      const garden = makeGarden(createRandom(seed), seats.size);
      world = new World(garden, events, createRandom(seed ^ 0x5eed));
      const centre = { x: garden.w / 2, y: garden.h / 2 };
      // A different start spot each round.
      ctx.random.shuffle(sorted()).forEach((seat, i) => {
        const spot = garden.spawns[i % garden.spawns.length]!;
        seat.soaker = world!.addSoaker(seat.player.id, spot.x, spot.y, Math.atan2(centre.y - spot.y, centre.x - spot.x));
        seat.place = 0;
        seat.shownPips = PIPS;
        seat.shownHearts = HEARTS;
        seat.lastBuzzAt = -1e9;
      });
      together = { at: -1, seats: [] };
      soakedNote = null;
      rainSince = -1;
      calmOver = false;
      stage = 'ready';
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
    };

    /** The round to play next (or being played), its garden, and the wins and stats so far. */
    const save = (): void => {
      ctx.checkpoint({
        round,
        seed,
        wins: Object.fromEntries(sorted().map((s) => [s.player.id, s.wins])),
        outs: Object.fromEntries(sorted().map((s) => [s.player.id, s.outs])),
        landed: Object.fromEntries(sorted().map((s) => [s.player.id, s.landed])),
      });
    };

    /** The game is won, or every round is played. */
    const decided = (): boolean => round > MAX_ROUNDS || Math.max(0, ...[...seats.values()].map((s) => s.wins)) >= WIN_ROUNDS;

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      stage = 'playing';
      roundStart = ctx.time.now();
      roundSize = seats.size;
      nextTowelAt = roundStart + TOWEL_FIRST_MS;
      world!.calmUntil = roundStart + START_CALM_MS;
      save();
      ctx.hud.timer({ endsAt: roundStart + RAIN_AT_S * 1000, totalMs: RAIN_AT_S * 1000 });
      ctx.audio.music('action');
      showScores();
    };

    /** Ends the round: `winner` is null for a draw. */
    const finishRound = (winner: Seat | null): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      ctx.hud.timer(null);
      if (winner) {
        winner.wins += 1;
        winner.place = 1;
        ctx.controller.set(winner.player, endScreen(winner, true));
        ctx.controller.buzz(winner.player, 'win');
        ctx.hud.banner(`${winner.player.name} wins`, { player: winner.player, tone: 'good' });
      } else {
        // Still dry at the backstop, or the last ones soaked in the same moment.
        const drawn = dry().length > 0 ? dry() : together.seats.filter((s) => seats.has(s.player.id));
        for (const seat of drawn) ctx.controller.set(seat.player, endScreen(seat, false));
        ctx.hud.banner('Draw');
      }
      ctx.audio.sfx('round-end');
      showScores();
      // Saved before the break: a refresh now goes on to the next round, or to the results.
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
          if (dead || stage !== 'break') return;
          prepareRound();
          beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage === 'playing') {
        const left = dry();
        if (left.length <= 1 && (roundSize >= 2 || left.length === 0)) finishRound(left[0] ?? null);
        else if (ctx.time.now() - roundStart >= ROUND_LIMIT_S * 1000) finishRound(null);
      }
      const named = soakedNote;
      soakedNote = null;
      if (named && stage === 'playing') ctx.hud.banner(`${named.player.name} is soaked`, { player: named.player, tone: 'bad', ms: 1500 });
    };

    /** Best first: by round wins, then soak-outs; still equal shares the place. */
    const ranking = (): Seat[][] => {
      const ranked = sorted().sort((a, b) => b.wins - a.wins || b.outs - a.outs);
      const tiers: Seat[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.wins === s.wins && last.outs === s.outs) tiers[tiers.length - 1]!.push(s);
        else tiers.push([s]);
        last = s;
      }
      return tiers;
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.hud.timer(null);
      const tiers = ranking();
      const ranked = tiers.flat();
      const placements: PlayerId[][] = tiers.map((tier) => tier.map((s) => s.player.id));
      const best = (key: 'outs' | 'landed'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const outs = best('outs');
      const landed = best('landed');
      const awards = [];
      if (outs && outs.outs > 0) awards.push({ playerId: outs.player.id, title: 'Top soaker', value: String(outs.outs) });
      if (landed && landed.landed > 0) awards.push({ playerId: landed.player.id, title: 'Sharp shot', value: String(landed.landed) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('squirt', 'down', (player) => {
      const soaker = seats.get(player.id)?.soaker;
      if (!soaker || !world || stage !== 'playing') return;
      world.press(soaker, ctx.time.now());
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.removeSoaker(player.id);
      showScores();
      checkRoundEnd();
    });

    prepareRound();
    /** A refresh in the last break: the game is played. The phones show their places until the results. */
    const resumedDone = decided();
    if (resumedDone) {
      let ahead = 0;
      for (const tier of ranking()) {
        for (const s of tier) ctx.controller.set(s.player, doneScreen(s, ahead + 1));
        ahead += tier.length;
      }
    }

    // --- The frame ---

    /**
     * Where the garden sits on the stage: scaled to fill the space under the
     * score strip, with room above for the name tag of a player at the top hedge
     * and below for the meters of one at the bottom, all inside the safe area.
     */
    const view = (): { k: number; x: number; y: number } => {
      const garden = world!.garden;
      const safe = ctx.stage.safe;
      const area = { x: safe.x, y: TOP, w: safe.w, h: safe.y + safe.h - TOP };
      const tagH = tagHeight(garden);
      const above = HEAD - PLAYER_R;
      const below = METERS_BOTTOM - PLAYER_R;
      const k = Math.min(area.w / (garden.w + SIDE * 2), (area.h - tagH - 2) / (garden.h + above + below));
      const tall = garden.h * k + (above + below) * k + tagH + 2;
      return { k, x: area.x + (area.w - garden.w * k) / 2, y: area.y + (area.h - tall) / 2 + tagH + 2 + above * k };
    };

    return {
      start() {
        if (resumedDone) finishGame();
        else beginRound();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        const live = stage === 'playing';
        if (live) {
          for (const seat of seats.values()) {
            const soaker = seat.soaker;
            if (!soaker || soaker.out) continue;
            const stick = ctx.input.axis(seat.player, 'move');
            world.walk(soaker, stick.x, stick.y, dt);
            world.hold(soaker, ctx.input.held(seat.player, 'squirt'));
          }
        }
        world.step(dt, now, live);
        if (!live) return;
        if (!calmOver && now >= world.calmUntil) {
          calmOver = true;
          for (const seat of seats.values()) if (seat.soaker && !seat.soaker.out) ctx.controller.patch(seat.player, 'squirt', { disabled: false });
        }

        const t = (now - roundStart) / 1000;
        if (t >= RAIN_AT_S) {
          if (rainSince < 0) {
            rainSince = now;
            world.towels = [];
            ctx.hud.timer(null);
            ctx.hud.banner('Rain', { tone: 'warn' });
            ctx.audio.sfx('whoosh');
            ctx.audio.music('tense');
          }
          world.rain = RAIN_START + RAIN_STEP * Math.floor((t - RAIN_AT_S) / RAIN_EVERY_S);
          for (const seat of seats.values()) showHearts(seat);
        } else if (now >= nextTowelAt) {
          nextTowelAt = now + ctx.random.int(TOWEL_GAP_MS[0], TOWEL_GAP_MS[1]);
          const spot = world.towels.length === 0 ? world.towelSpot(ctx.random) : null;
          if (spot) world.addTowel(spot.x, spot.y, now);
        }

        checkRoundEnd();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!world) return;
        const garden = world.garden;
        const v = view();
        g.save();
        g.translate(v.x, v.y);
        g.scale(v.k, v.k);
        drawGarden(g, t, garden, now);
        const rain = rainSince < 0 ? 0 : Math.min(1, (now - rainSince) / 1500);
        drawRain(g, t, garden.w, garden.h, now, rain, 'ground');

        for (const towel of world.towels) drawTowel(g, t, towel.x, towel.y, now - towel.born, TOWEL_LIFE_MS - (now - towel.born));

        const list = sorted().filter((s) => s.soaker);
        // Soaked players sit in a big puddle, fading.
        for (const s of list) {
          const soaker = s.soaker!;
          if (!soaker.out) continue;
          const fade = Math.max(0.4, 1 - (now - soaker.outAt) / 1200);
          drawPuddle(g, t, soaker.x, soaker.y + 4, 1.3);
          ctx.drawAvatar(g, s.player, soaker.x, soaker.y + 6, AVATAR, { expression: 'hit', alpha: fade, scaleY: 0.82, scaleX: 1.08 });
        }

        const alive = list.filter((s) => !s.soaker!.out).sort((a, b) => a.soaker!.y - b.soaker!.y);
        for (const s of alive) drawPuddle(g, t, s.soaker!.x, s.soaker!.y, s.soaker!.soak / SOAK_OUT);

        for (const drop of world.drops) {
          const owner = seats.get(drop.owner.id)?.player.color ?? { base: t['world-item'], dark: t.outline };
          drawDrop(g, t, drop.x, drop.y, drop.vx, drop.vy, owner);
        }

        for (const s of alive) {
          const soaker = s.soaker!;
          const color = s.player.color;
          const wet = soaker.soak / SOAK_OUT;
          const bob = Math.abs(Math.sin(soaker.walked / 22)) * 4;
          const behind = Math.sin(soaker.facing) < -0.35;
          const hands = { x: soaker.x, y: soaker.y + 8 - bob };
          const full = soaker.water / TANK;
          if (behind) drawSquirter(g, t, hands.x, hands.y, soaker.facing, color, full, soaker.squirting, now);
          const winner = stage === 'break' && s.place === 1;
          const expression = !s.player.connected ? 'asleep' : winner ? 'cheer' : now - soaker.lastHitAt < 280 ? 'hit' : soaker.squirting ? 'happy' : 'idle';
          ctx.drawAvatar(g, s.player, soaker.x, soaker.y - 6 - bob, AVATAR, { expression, flip: Math.cos(soaker.facing) < -0.2 });
          if (!behind) drawSquirter(g, t, hands.x, hands.y, soaker.facing, color, full, soaker.squirting, now);
          if (wet > 0) drawDrips(g, t, soaker.x, soaker.y - bob, wet, now, s.player.index);
          // Under each player: their tank as dots, and how dry they still are as hearts.
          // Always just under them (the view leaves room below the bottom hedge), kept inside the garden's width.
          const mx = Math.max(METERS_HALF, Math.min(garden.w - METERS_HALF, soaker.x));
          drawMeters(g, t, mx, soaker.y + METERS_AT, pipsOf(soaker), PIPS, (SOAK_OUT - soaker.soak) / SOAK_PER_HEART, HEARTS, color, now);
        }

        for (const splash of world.splashes) drawSplash(g, t, splash, now, splash.owner ? (seats.get(splash.owner)?.player.color ?? null) : null);
        drawRain(g, t, garden.w, garden.h, now, rain, 'sky');
        g.restore();
        // Name tags last, on the stage itself, so their size does not shrink with a big garden.
        const tagH = tagHeight(garden);
        for (const s of alive) ctx.hud.nameTag(g, s.player, v.x + s.soaker!.x * v.k, v.y + (s.soaker!.y - HEAD) * v.k - tagH / 2 - 2, { scale: tagScale(garden) });
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

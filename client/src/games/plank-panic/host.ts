// Plank Panic (PLAN 6.8): walkways of planks over a drop. Everyone walks with a
// little slide, and Push shoves whoever is right in front. Falling off costs a
// life; with lives left you come back, safe for a moment. Sections of walkway
// flash and crumble from the outside in as the round goes on. Last one standing
// wins the round; first to two round wins, or the best after three rounds.
//
// The rules live in world.ts and the maps in maps.ts; this file deals with the
// platform: phones, the score strip, rounds, checkpoints and drawing. A round's
// start and end are checkpoints: a host refresh mid-round replays the round on
// the same map, and one in the break goes on to the next round (or the results)
// with the round just played counted.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { PIT, drawDebris, drawEffects, drawFootShadow, drawLives, drawMitts, drawPit, drawPlanks, drawPointer, drawSafe } from './art.ts';
import { manifest } from './manifest.ts';
import { MAPS, buildLayout, spawnsFor } from './maps.ts';
import { FALL_MS, LIVES, PUSH_ARC, PUSH_COOLDOWN_MS, PUSH_REACH, SPEED, World } from './world.ts';
import type { FallCause, Walker, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. Past ROUNDS, or with WIN_ROUNDS won, the game is decided: on to the results. */
  round: number;
  /** The maps in the order they are played, as places in MAPS. */
  maps: number[];
  /** Round wins, by player id. */
  wins: Record<PlayerId, number>;
  /** Rivals outlasted over the rounds played: the tie-break after wins. */
  outlasted: Record<PlayerId, number>;
  /** Rivals pushed off, for the awards. */
  knockoffs: Record<PlayerId, number>;
  /** Pushes that shoved someone, for the awards. */
  shoves: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

/** Best of three: two round wins take the game, and there are three rounds at most. */
export const WIN_ROUNDS = 2;
export const ROUNDS = 3;
/** Still more than one standing after this: most lives left wins the round, or a draw. */
export const ROUND_LIMIT_S = 100;
const BREAK_MS = 2600;
/** "Name is out" banners show once this many or fewer are left, and only when no other banner is up. */
const OUT_BANNER_LEFT = 5;
const OUT_BANNER_MS = 1500;
/** How long the platform shows a banner by default. */
const BANNER_MS = 2200;
/** How big a walker is drawn. */
export const WALKER_SIZE = 76;
/** A walker stands with its feet on its spot: the avatar's middle is this much of its size above them. */
export const FEET_K = 0.35;
/** Name tags: their scale, and how far above the avatar's middle (in avatar sizes) they sit, just clear of a hat. */
export const TAG_SCALE = 0.8;
export const TAG_RISE = 0.8;
/** Lives dots sit this far below the feet, under the foot shadow. */
export const LIVES_DROP = 20;

interface Seat {
  player: Player;
  wins: number;
  outlasted: number;
  knockoffs: number;
  shoves: number;
  /** Place in this round, given when out (1 for the winner). */
  place: number;
  walker: Walker | null;
}

type Stage = 'ready' | 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const maps = resume?.maps ?? ctx.random.shuffle(MAPS.map((_, i) => i));
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        wins: resume?.wins[player.id] ?? 0,
        outlasted: resume?.outlasted[player.id] ?? 0,
        knockoffs: resume?.knockoffs[player.id] ?? 0,
        shoves: resume?.shoves[player.id] ?? 0,
        place: 0,
        walker: null,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'ready';
    let roundStart = 0;
    let roundSize = 0;
    /** Walkers out in the same moment share the best of their places. */
    let together: { at: number; seats: Seat[] } = { at: -1, seats: [] };
    /** A banner is up until then (game clock): "is out" waits its turn rather than stack over the map. */
    let bannerUntil = -1;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    /** Everyone still in the round: standing, or falling with a life left. */
    const inRound = (): Seat[] => [...seats.values()].filter((s) => s.walker && s.walker.state !== 'out');
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);
    const lives = (seat: Seat): number => seat.walker?.lives ?? LIVES;

    // --- Phones ---

    const winsMeter = (seat: Seat) => ({ filled: Math.min(seat.wins, WIN_ROUNDS), total: WIN_ROUNDS });
    const playScreen = (seat: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'push', label: 'Push', icon: 'push', cooldownMs: PUSH_COOLDOWN_MS }],
      status: { type: 'status', id: 'state', hearts: { filled: lives(seat), total: LIVES }, pips: winsMeter(seat) },
    });
    const outScreen = (seat: Seat, text: string): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', place: seat.place, text, hearts: { filled: 0, total: LIVES }, pips: winsMeter(seat), tone: 'bad' },
    });
    const endScreen = (seat: Seat, how: 'win' | 'draw' | 'time'): MessageScreen => ({
      template: 'message',
      status:
        how === 'win'
          ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', pips: winsMeter(seat), tone: 'good' }
          : { type: 'status', id: 'state', ...(how === 'time' ? { icon: 'clock' as const } : {}), title: how === 'draw' ? 'Draw' : 'Time', place: seat.place, pips: winsMeter(seat) },
    });
    /** After a refresh in the last break: the game is decided, and the phones show their places until the results. */
    const doneScreen = (seat: Seat, place: number): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', place, ...(place === 1 ? { icon: 'crown' as const } : {}), pips: winsMeter(seat) },
    });

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((s) => ({
          playerId: s.player.id,
          value: s.wins,
          hearts: { filled: lives(s), total: LIVES },
          out: stage === 'playing' && s.walker?.state === 'out',
        })),
      );
    };

    // --- What the world reports ---

    const outText = (cause: FallCause, by: Seat | undefined): string => {
      if (cause === 'pushed' && by) return `by ${by.player.name}`;
      return cause === 'crumbled' ? 'Crumbled' : 'Fell';
    };

    const knockOut = (seat: Seat, cause: FallCause, by: Seat | undefined): void => {
      const walker = seat.walker!;
      const left = inRound().length;
      seat.place = left + 1;
      if (walker.fellAt !== together.at) together = { at: walker.fellAt, seats: [] };
      for (const other of together.seats) {
        other.place = seat.place;
        ctx.controller.patch(other.player, 'state', { place: seat.place });
      }
      together.seats.push(seat);
      ctx.controller.set(seat.player, outScreen(seat, outText(cause, by)));
      ctx.controller.buzz(seat.player, 'lose');
      ctx.audio.sfx('eliminated', note(seat));
      // Near the end only, one at a time: with a crowd the strip shows who is gone, and a stack of banners would hide the top planks.
      const now = ctx.time.now();
      if (left >= 2 && left <= OUT_BANNER_LEFT && now >= bannerUntil) {
        ctx.hud.banner(`${seat.player.name} is out`, { player: seat.player, tone: 'bad', ms: OUT_BANNER_MS });
        bannerUntil = now + OUT_BANNER_MS;
      }
    };

    const events: WorldEvents = {
      fell(walker, cause, by) {
        const seat = seats.get(walker.id);
        if (!seat || stage !== 'playing') return;
        ctx.audio.sfx('fall', note(seat));
        const pusher = by ? seats.get(by.id) : undefined;
        if (pusher) {
          pusher.knockoffs += 1;
          ctx.controller.buzz(pusher.player, 'win');
        }
        if (walker.state === 'out') {
          knockOut(seat, cause, pusher);
        } else {
          ctx.controller.buzz(seat.player, 'hit');
          ctx.controller.patch(seat.player, 'state', { hearts: { filled: walker.lives, total: LIVES }, title: 'Fell', tone: 'warn' });
          ctx.controller.patch(seat.player, 'push', { disabled: true });
        }
        showScores();
      },
      respawned(walker) {
        const seat = seats.get(walker.id);
        if (!seat || stage !== 'playing') return;
        ctx.audio.sfx('whoosh', { ...note(seat), gain: 0.6 });
        ctx.controller.patch(seat.player, 'state', { title: null, tone: null, icon: 'shield' });
        ctx.controller.patch(seat.player, 'push', { disabled: null });
      },
      safeEnded(walker) {
        const seat = seats.get(walker.id);
        if (!seat || stage !== 'playing') return;
        ctx.controller.patch(seat.player, 'state', { icon: null });
      },
      pushed(by, hit, blocked) {
        const seat = seats.get(by.id);
        if (!seat) return;
        ctx.audio.sfx('push', { ...note(seat), gain: hit.length > 0 ? 1 : 0.5 });
        if (hit.length > 0) seat.shoves += 1;
        for (const other of hit) {
          const target = seats.get(other.id);
          if (target) ctx.controller.buzz(target.player, 'hit');
        }
        if (blocked.length > 0) ctx.audio.sfx('bounce', { gain: 0.7 });
      },
      warning(wave) {
        if (stage !== 'playing') return;
        if (wave === 0) {
          ctx.hud.banner('Crumbling', { tone: 'warn' });
          bannerUntil = ctx.time.now() + BANNER_MS;
        }
        ctx.audio.sfx('tick', { gain: 0.7 });
      },
      crumbled() {
        if (stage !== 'playing') return;
        ctx.audio.sfx('crumble');
      },
    };

    // --- Rounds ---

    /** The round's map with everyone on their spawn, ready to go. Done before the countdown too, so people can find themselves. */
    const setUpRound = (): World => {
      const layout = buildLayout(MAPS[maps[(round - 1) % maps.length]!]!);
      const fresh = new World(layout, ctx.time.now(), events);
      // Seats fill the spawns in order, so any two players start as mirror images; who goes where is a draw.
      const spots = spawnsFor(layout, seats.size);
      ctx.random.shuffle(sorted()).forEach((seat, i) => {
        const spot = spots[i]!;
        seat.walker = fresh.addWalker(seat.player.id, spot.x, spot.y);
        seat.place = 0;
      });
      return fresh;
    };

    /** The round to play next (or being played), the maps, and the wins and stats so far. */
    const save = (): void => {
      const all = sorted();
      ctx.checkpoint({
        round,
        maps,
        wins: Object.fromEntries(all.map((s) => [s.player.id, s.wins])),
        outlasted: Object.fromEntries(all.map((s) => [s.player.id, s.outlasted])),
        knockoffs: Object.fromEntries(all.map((s) => [s.player.id, s.knockoffs])),
        shoves: Object.fromEntries(all.map((s) => [s.player.id, s.shoves])),
      });
    };

    /** The game is over: one player left, every round played, or someone has the round wins it takes. */
    const decided = (): boolean => seats.size < 2 || round > ROUNDS || Math.max(0, ...[...seats.values()].map((s) => s.wins)) >= WIN_ROUNDS;

    /** Best first, by round wins then rivals outlasted; equal shares the place. */
    const ranking = (): Seat[][] => {
      const ranked = sorted().sort((a, b) => b.wins - a.wins || b.outlasted - a.outlasted);
      const tiers: Seat[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.wins === s.wins && last.outlasted === s.outlasted) tiers[tiers.length - 1]!.push(s);
        else tiers.push([s]);
        last = s;
      }
      return tiers;
    };

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      // The first round was set up before the countdown; later ones are set up now.
      if (stage !== 'ready' || !world) world = setUpRound();
      roundStart = ctx.time.now();
      world.start = roundStart;
      stage = 'playing';
      roundSize = seats.size;
      together = { at: -1, seats: [] };
      bannerUntil = -1;
      save();
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
      ctx.hud.timer({ endsAt: roundStart + ROUND_LIMIT_S * 1000, totalMs: ROUND_LIMIT_S * 1000 });
      showScores();
    };

    /** Places for everyone still in at the end of the round, by lives left; equal lives share a place. */
    const placeSurvivors = (left: Seat[]): void => {
      const ranked = left.slice().sort((a, b) => lives(b) - lives(a));
      ranked.forEach((seat, i) => {
        const first = ranked.findIndex((s) => lives(s) === lives(seat));
        seat.place = first === i ? i + 1 : ranked[first]!.place;
      });
    };

    /** Ends the round: `winner` is null for a draw. */
    const finishRound = (winner: Seat | null): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      const left = inRound();
      placeSurvivors(left);
      if (winner) {
        winner.wins += 1;
        winner.place = 1;
        ctx.controller.set(winner.player, endScreen(winner, 'win'));
        ctx.controller.buzz(winner.player, 'win');
        ctx.hud.banner(`${winner.player.name} wins`, { player: winner.player, tone: 'good' });
      } else {
        ctx.hud.banner('Draw');
      }
      // A draw is shared by those level at the top: the survivors with the most lives at the time limit, or the
      // last ones out together. Any other survivor is told the time ran out, with its place.
      const drawn = winner ? [] : left.length > 0 ? left.filter((s) => s.place === 1) : together.seats.filter((s) => seats.has(s.player.id));
      for (const seat of drawn) ctx.controller.set(seat.player, endScreen(seat, 'draw'));
      for (const seat of left) if (seat !== winner && !drawn.includes(seat)) ctx.controller.set(seat.player, endScreen(seat, 'time'));
      for (const seat of seats.values()) seat.outlasted += Math.max(0, roundSize - Math.max(1, seat.place));
      ctx.audio.sfx('round-end');
      ctx.hud.timer(null);
      showScores();
      // Saved before the break: a refresh now goes on to the next round, or to the results.
      round += 1;
      save();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (decided()) {
          finishGame();
          return;
        }
        const next = MAPS[maps[(round - 1) % maps.length]!]!;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`, { subtitle: next.name }).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'playing') return;
      const left = inRound();
      if (left.length === 0 || (left.length === 1 && roundSize >= 2)) {
        finishRound(left[0] ?? null);
        return;
      }
      if (ctx.time.now() - roundStart < ROUND_LIMIT_S * 1000) return;
      const most = Math.max(...left.map(lives));
      const best = left.filter((s) => lives(s) === most);
      finishRound(best.length === 1 ? best[0]! : null);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.hud.timer(null);
      const tiers = ranking();
      const placements: PlayerId[][] = tiers.map((tier) => tier.map((s) => s.player.id));
      const ranked = tiers.flat();
      const best = (key: 'knockoffs' | 'shoves'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const knocks = best('knockoffs');
      const shoves = best('shoves');
      const awards = [];
      if (knocks && knocks.knockoffs > 0) awards.push({ playerId: knocks.player.id, title: 'Most knock-offs', value: String(knocks.knockoffs) });
      if (shoves && shoves.shoves > 0) awards.push({ playerId: shoves.player.id, title: 'Most shoves', value: String(shoves.shoves) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('push', 'down', (player) => {
      const walker = seats.get(player.id)?.walker;
      if (!walker || !world || stage !== 'playing') return;
      world.push(walker, ctx.time.now());
    });

    // The score strip draws a sleeping face only when it is given the scores, so give them again.
    ctx.on('playerDisconnected', () => showScores());
    ctx.on('playerReconnected', () => showScores());

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.removeWalker(player.id);
      showScores();
      checkRoundEnd();
    });

    /** A refresh in the last break: the game is decided, and goes straight on to the results. */
    const resumedDone = resume !== undefined && decided();
    // The map is up behind the countdown, and phones get their controller now, to try during how-to-play.
    // With nothing left to play, the drop stays empty until the results.
    if (!resumedDone) world = setUpRound();
    if (resumedDone) {
      let ahead = 0;
      for (const tier of ranking()) {
        for (const s of tier) ctx.controller.set(s.player, doneScreen(s, ahead + 1));
        ahead += tier.length;
      }
    } else {
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
    }

    // --- The frame ---

    /** Where a walker's feet are drawn this frame: a little ahead of its last step while the round runs. */
    const feetOf = (w: Walker, alpha: number): { x: number; y: number } => {
      const moving = stage === 'playing';
      return { x: w.x + (moving ? (w.vx * alpha) / 60 : 0), y: w.y + (moving ? (w.vy * alpha) / 60 : 0) };
    };
    const BODY = WALKER_SIZE * FEET_K;

    const drawWalker = (g: CanvasRenderingContext2D, seat: Seat, alpha: number, now: number): void => {
      const w = seat.walker!;
      const { x, y } = feetOf(w, alpha);
      const t = ctx.theme;
      const safe = now < w.safeUntil;
      const back = clamp((now - w.backAt) / 300, 0, 1);
      // Dropping back in from above: big and faint, then landing.
      const size = WALKER_SIZE * (1.5 - 0.5 * back);
      // It stands with its feet on (x, y), where the fall line is.
      const body = y - size * FEET_K;
      drawFootShadow(g, t, x, y, WALKER_SIZE * (0.6 + 0.4 * back));
      drawPointer(g, t, x, y, w.facing, seat.player.color, 0.9 * back);
      const pushK = (now - w.pushAt) / 300;
      if (pushK >= 0 && pushK < 1) drawMitts(g, t, x, body, w.facing, pushK, seat.player.color);
      const stunned = now < w.stunUntil;
      const winner = stage === 'break' && seat.place === 1;
      const blink = safe && Math.floor((w.safeUntil - now) / 120) % 2 === 0 ? 0.5 : 1;
      ctx.drawAvatar(g, seat.player, x, body, size, {
        expression: !seat.player.connected ? 'asleep' : winner ? 'cheer' : stunned ? 'hit' : pushK >= 0 && pushK < 1 ? 'happy' : 'idle',
        flip: Math.cos(w.facing) < 0,
        rotation: stunned ? Math.sin(now / 40) * 0.18 : clamp(w.vx / SPEED, -1, 1) * 0.1,
        scaleX: stunned ? 1.08 : 1,
        scaleY: stunned ? 0.92 : 1,
        alpha: blink * (0.4 + 0.6 * back),
      });
      if (safe) drawSafe(g, t, x, y - BODY, WALKER_SIZE, now);
      drawLives(g, t, x, y + LIVES_DROP, w.lives, LIVES, seat.player.color);
    };

    /** A walker going over the edge: it shrinks away into the drop, spinning. */
    const drawFaller = (g: CanvasRenderingContext2D, seat: Seat, now: number): void => {
      const w = seat.walker!;
      const k = (now - w.fellAt) / FALL_MS;
      if (k < 0 || k >= 1) return;
      const ease = k * k;
      ctx.drawAvatar(g, seat.player, w.x, w.y - BODY + ease * 46, WALKER_SIZE * (1 - 0.72 * ease), {
        expression: seat.player.connected ? 'hit' : 'asleep',
        rotation: (w.vx >= 0 ? 1 : -1) * ease * 2.4,
        alpha: 1 - ease * 0.85,
      });
    };

    return {
      start() {
        if (resumedDone) finishGame();
        else beginRound();
      },

      update(dt) {
        if (stage !== 'playing' || !world) return;
        for (const seat of seats.values()) {
          if (!seat.walker || seat.walker.state !== 'standing') continue;
          const stick = ctx.input.axis(seat.player, 'move');
          world.steer(seat.walker, stick.x, stick.y);
        }
        world.step(dt, ctx.time.now());
        checkRoundEnd();
      },

      render(g, alpha) {
        const t = ctx.theme;
        const now = ctx.time.now();
        drawPit(g, t, ctx.stage.width, ctx.stage.height, now);
        if (!world) return;
        const push = { reach: PUSH_REACH, arc: PUSH_ARC };
        const list = sorted().filter((s) => s.walker);
        // Below the planks: whoever is falling, and the rings where they went.
        drawEffects(g, t, world.effects.filter((e) => e.kind === 'drop'), now, push, FALL_MS, BODY);
        // Fallers drop into the pit, so they never show past its rim.
        g.save();
        g.beginPath();
        g.rect(PIT.x, PIT.y, PIT.w, PIT.h);
        g.clip();
        for (const s of list) if (s.walker!.state !== 'standing') drawFaller(g, s, now);
        g.restore();
        drawPlanks(g, t, world.planks, now);
        drawDebris(g, t, world.planks, now);
        const up = list.filter((s) => s.walker!.state === 'standing').sort((a, b) => a.walker!.y - b.walker!.y);
        for (const s of up) drawWalker(g, s, alpha, now);
        drawEffects(g, t, world.effects.filter((e) => e.kind !== 'drop'), now, push, FALL_MS, BODY);
        for (const s of up) {
          const at = feetOf(s.walker!, alpha);
          ctx.hud.nameTag(g, s.player, at.x, at.y - BODY - WALKER_SIZE * TAG_RISE, { scale: TAG_SCALE });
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

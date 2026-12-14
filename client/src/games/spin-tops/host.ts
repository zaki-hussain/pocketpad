// Spin Tops: battling tops in a bowl (DESIGN.md). Steer to ram; Boost gives
// spin back and dashes. Spin is your health and the rim is the danger: slow to a
// stop, or get knocked over the rim, and you're out. Every top you outlast is a
// point, and the last one spinning gets two more. At 60 s spin starts to drain
// fast; at 90 s the most spin takes the round.
//
// The rules live in world.ts; this file deals with the platform: phones, the
// score strip, rounds, checkpoints and drawing. Each round is a checkpoint with
// its seed, so a host refresh replays the round from the same start.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, createRandom, ease } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { RING_RADIUS, SPARK_MS, drawBowl, drawSpark, drawSpinRing, drawTop, wobbleOffset } from './art.ts';
import type { Scrape, Spark } from './art.ts';
import { manifest } from './manifest.ts';
import { BOOST_COOLDOWN_MS, CX, CY, DASH_SPEED, OUT_SHOW_MS, SPIN_MAX, WOBBLE_BELOW, World, bowlRadius, spawnSpots } from './world.ts';
import type { Top, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  /** The round's start: the same seed gives the same places round the bowl. */
  seed: number;
  points: Record<PlayerId, number>;
  /** Tops knocked out, for the tie-break and the award. */
  kos: Record<PlayerId, number>;
  /** Most spin taken from a rival in one clash. */
  hardest: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

export const DEFAULT_ROUNDS = 3;
export const WIND_DOWN_S = 60;
export const ROUND_LIMIT_S = 90;
/** Points for the last top spinning, on top of one for each top it outlasted. */
export const WIN_BONUS = 2;
/** Spin pips on the phone: one for each fifth of full spin. */
export const SPIN_PIPS = 5;
/** A clash that costs this much spin buzzes the phone. */
export const BUZZ_LOSS = 6;
const BREAK_MS = 2600;
const RIDER_SIZE = 52;
const DROP_MS = 550;

interface Seat {
  player: Player;
  points: number;
  kos: number;
  hardest: number;
  /** Place in this round, given when out (1 for the winner); 0 while spinning. */
  place: number;
  top: Top | null;
  /** What the phone shows now, so it is only patched on a change. */
  shownPips: number;
  shownWarn: boolean;
}

type Stage = 'ready' | 'fighting' | 'break' | 'over';

export const spinPips = (spin: number): number => clamp(Math.ceil((spin / SPIN_MAX) * SPIN_PIPS), 0, SPIN_PIPS);

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const rounds = clamp(Math.round(Number(ctx.options.rounds ?? DEFAULT_ROUNDS)) || DEFAULT_ROUNDS, 1, 5);
    let round = resume?.round ?? 1;
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        kos: resume?.kos[player.id] ?? 0,
        hardest: resume?.hardest[player.id] ?? 0,
        place: 0,
        top: null,
        shownPips: SPIN_PIPS,
        shownWarn: false,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'ready';
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    let roundStart = 0;
    /** When the tops dropped in, or -1 before the first GO. */
    let droppedAt = -1;
    let roundSize = 0;
    let windDown = false;
    let tense = false;
    const sparks: Spark[] = [];
    const scrapes: Scrape[] = [];
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- Phones ---

    const playStatus = (seat: Seat): StatusPanelPart => {
      const spin = seat.top?.spin ?? SPIN_MAX;
      return {
        type: 'status',
        id: 'state',
        icon: 'rotate',
        pips: { filled: spinPips(spin), total: SPIN_PIPS },
        score: seat.points,
        tone: spin < WOBBLE_BELOW ? 'warn' : 'neutral',
      };
    };
    const playScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'steer' },
      right: [{ type: 'button', id: 'boost', label: 'Boost', icon: 'boost', cooldownMs: BOOST_COOLDOWN_MS }],
      status: playStatus(seat),
    });
    const outScreen = (seat: Seat, text: string): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Out', place: seat.place, text, tone: 'bad', score: seat.points },
    });
    const overScreen = (seat: Seat, title: 'Round win' | 'Time up' | 'Draw'): MessageScreen => ({
      template: 'message',
      status:
        title === 'Round win'
          ? { type: 'status', id: 'state', icon: 'crown', title, tone: 'good', score: seat.points }
          : { type: 'status', id: 'state', title, place: seat.place, score: seat.points },
    });

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.points, out: stage === 'fighting' && !!s.top?.out })));
    };

    /** Spin pips and the low-spin tone, patched only when they change. */
    const syncPhones = (): void => {
      for (const seat of seats.values()) {
        const top = seat.top;
        if (!top || top.out) continue;
        const pips = spinPips(top.spin);
        const warn = top.spin < WOBBLE_BELOW;
        if (pips === seat.shownPips && warn === seat.shownWarn) continue;
        seat.shownPips = pips;
        seat.shownWarn = warn;
        ctx.controller.patch(seat.player, 'state', { pips: { filled: pips, total: SPIN_PIPS }, tone: warn ? 'warn' : 'neutral' });
      }
    };

    // --- What the world reports ---

    const events: WorldEvents = {
      clash(a, b, lossA, lossB, x, y, speed) {
        const now = ctx.time.now();
        const sa = seats.get(a.id);
        const sb = seats.get(b.id);
        const power = clamp(speed / DASH_SPEED, 0, 1);
        sparks.push({ x, y, at: now, power, colors: [sa?.player.color.base, sb?.player.color.base].filter((c): c is string => !!c) });
        ctx.audio.sfx('hit', { ...note(power > 0.5 ? (lossB > lossA ? sa : sb) : undefined), gain: 0.35 + 0.65 * power });
        // The one who came at the other dealt the damage.
        if (sa && b.hitBy === a.id && b.hitAt === now) sa.hardest = Math.max(sa.hardest, Math.round(lossB));
        if (sb && a.hitBy === b.id && a.hitAt === now) sb.hardest = Math.max(sb.hardest, Math.round(lossA));
        if (sa && lossA >= BUZZ_LOSS) ctx.controller.buzz(sa.player, 'hit');
        if (sb && lossB >= BUZZ_LOSS) ctx.controller.buzz(sb.player, 'hit');
      },
      scrape(top, angle) {
        scrapes.push({ angle, at: ctx.time.now() });
        ctx.audio.sfx('bounce', { ...note(seats.get(top.id)), gain: 0.5 });
      },
    };

    // --- Rounds ---

    /** Builds the bowl and places the tops; phones get their controls. False if there are too few to play. */
    const prepareRound = (): boolean => {
      if (seats.size < 2) {
        finishGame();
        return false;
      }
      const rng = createRandom(seed);
      const order = rng.shuffle(sorted());
      world = new World(bowlRadius(order.length), events);
      const spots = spawnSpots(order.length, world.radius, rng.angle());
      order.forEach((seat, i) => {
        seat.top = world!.addTop(seat.player.id, spots[i]!.x, spots[i]!.y, seat.player.index);
        seat.place = 0;
        seat.shownPips = SPIN_PIPS;
        seat.shownWarn = false;
      });
      roundSize = order.length;
      windDown = false;
      sparks.length = 0;
      scrapes.length = 0;
      stage = 'ready';
      // The score strip waits for GO: before it, the how-to screen is showing.
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
      return true;
    };

    /** GO for a round: the clock, the checkpoint and the drop-in. */
    const launchRound = (): void => {
      stage = 'fighting';
      roundStart = ctx.time.now();
      droppedAt = roundStart;
      const record = (key: 'points' | 'kos' | 'hardest'): Record<PlayerId, number> => Object.fromEntries(sorted().map((s) => [s.player.id, s[key]]));
      ctx.checkpoint({ round, seed, points: record('points'), kos: record('kos'), hardest: record('hardest') });
      ctx.hud.timer({ endsAt: roundStart + ROUND_LIMIT_S * 1000, totalMs: ROUND_LIMIT_S * 1000 });
      if (tense) {
        tense = false;
        ctx.audio.music('action');
      }
      showScores();
    };

    /** Tops that went out in one step share the best of their places. */
    const takeOut = (gone: Top[]): void => {
      if (!world) return;
      const left = world.live();
      const place = left.length + 1;
      for (const top of gone) {
        const seat = seats.get(top.id);
        if (!seat || !top.out) continue;
        seat.place = place;
        const by = top.out.by ? seats.get(top.out.by) : undefined;
        if (by && by !== seat) {
          by.kos += 1;
          ctx.controller.buzz(by.player, 'hit');
        }
        const text = by && by !== seat ? `by ${by.player.name}` : top.out.how === 'rim' ? 'Fell out' : 'Stopped';
        ctx.audio.sfx(top.out.how === 'rim' ? 'fall' : 'eliminated', note(seat));
        ctx.controller.set(seat.player, outScreen(seat, text));
        ctx.controller.buzz(seat.player, 'lose');
        if (left.length >= 2) ctx.hud.banner(`${seat.player.name} is out`, { player: seat.player, tone: 'bad', ms: 1500 });
      }
      // Every top still spinning outlasted these.
      for (const top of left) {
        const seat = seats.get(top.id);
        if (!seat) continue;
        seat.points += gone.length;
        ctx.controller.patch(seat.player, 'state', { score: seat.points });
      }
      showScores();
    };

    /** Ends the round. `winner` is null for a draw. */
    const finishRound = (winner: Seat | null): void => {
      if (stage !== 'fighting' || !world) return;
      stage = 'break';
      world.calm = true;
      ctx.hud.timer(null);
      if (winner) {
        winner.points += WIN_BONUS;
        winner.place = 1;
        ctx.controller.set(winner.player, overScreen(winner, 'Round win'));
        ctx.controller.buzz(winner.player, 'win');
        ctx.hud.banner(`${winner.player.name} wins`, { player: winner.player, tone: 'good' });
      } else {
        ctx.hud.banner('Draw');
      }
      for (const seat of seats.values()) {
        if (seat === winner || !seat.top) continue;
        // Still spinning at the bell, or out together last: the place they share.
        if (!seat.top.out) ctx.controller.set(seat.player, overScreen(seat, seat.place === 1 ? 'Draw' : 'Time up'));
        else if (!winner && seat.place === 1) ctx.controller.set(seat.player, overScreen(seat, 'Draw'));
      }
      ctx.audio.sfx('round-end');
      showScores();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || round >= rounds) {
          finishGame();
          return;
        }
        round += 1;
        seed = ctx.random.int(1, 2 ** 31 - 1);
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break' && prepareRound()) launchRound();
        });
      });
    };

    /** The bell at 90 s: the tops still spinning are placed by spin left. */
    const timeUp = (live: Top[]): void => {
      const ranked = live
        .map((top) => ({ seat: seats.get(top.id)!, spin: Math.ceil(top.spin) }))
        .filter((r) => r.seat)
        .sort((a, b) => b.spin - a.spin);
      let last = Number.NaN;
      ranked.forEach((r, i) => {
        if (r.spin !== last) r.seat.place = i + 1;
        else r.seat.place = ranked[i - 1]!.seat.place;
        last = r.spin;
      });
      for (const r of ranked) r.seat.points += ranked.filter((o) => o.spin < r.spin).length;
      const first = ranked.filter((r) => r.seat.place === 1);
      finishRound(first.length === 1 ? first[0]!.seat : null);
    };

    const checkRoundEnd = (now: number): void => {
      if (stage !== 'fighting' || !world) return;
      const live = world.live();
      if (live.length <= 1 && (roundSize >= 2 || live.length === 0)) finishRound(live[0] ? (seats.get(live[0].id) ?? null) : null);
      else if (now - roundStart >= ROUND_LIMIT_S * 1000) timeUp(live);
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.hud.timer(null);
      const ranked = sorted().sort((a, b) => b.points - a.points || b.kos - a.kos);
      const placements: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.points === s.points && last.kos === s.kos) placements[placements.length - 1]!.push(s.player.id);
        else placements.push([s.player.id]);
        last = s;
      }
      const best = (key: 'kos' | 'hardest'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const kos = best('kos');
      const hardest = best('hardest');
      const awards = [];
      if (kos && kos.kos > 0) awards.push({ playerId: kos.player.id, title: 'Most knock-outs', value: String(kos.kos) });
      if (hardest && hardest.hardest > 0) awards.push({ playerId: hardest.player.id, title: 'Hardest hit', value: `${hardest.hardest}%` });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('boost', 'down', (player) => {
      const top = seats.get(player.id)?.top;
      if (!top || top.out || !world || stage !== 'fighting') return;
      const stick = ctx.input.axis(player, 'steer');
      world.steer(top, stick.x, stick.y);
      if (world.boost(top, ctx.time.now())) ctx.audio.sfx('boost', note(seats.get(player.id)));
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      const top = world?.removeTop(player.id);
      // It pops away.
      if (top && !top.out) sparks.push({ x: top.x, y: top.y, at: ctx.time.now(), power: 0.7, colors: [] });
      showScores();
      checkRoundEnd(ctx.time.now());
    });

    if (seats.size >= 2) prepareRound();

    // --- The frame ---

    return {
      start() {
        if (!world && !prepareRound()) return;
        launchRound();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        for (const seat of seats.values()) {
          const top = seat.top;
          if (!top || top.out) continue;
          const stick = stage === 'fighting' ? ctx.input.axis(seat.player, 'steer') : { x: 0, y: 0 };
          world.steer(top, stick.x, stick.y);
        }
        const gone = world.step(dt, now);
        if (stage === 'fighting' && gone.length > 0) takeOut(gone);

        while (sparks.length > 0 && now - sparks[0]!.at > SPARK_MS) sparks.shift();
        while (scrapes.length > 0 && now - scrapes[0]!.at > 500) scrapes.shift();
        if (stage !== 'fighting') return;

        syncPhones();
        if (!windDown && now - roundStart >= WIND_DOWN_S * 1000) {
          windDown = true;
          world.windDown = true;
          tense = true;
          ctx.hud.banner('Wind down', { tone: 'warn' });
          ctx.audio.music('tense');
        }
        checkRoundEnd(now);
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (!world) return;
        drawBowl(g, t, CX, CY, world.radius, now, scrapes, windDown && stage === 'fighting');

        const list = sorted().filter((s) => s.top);

        // Tops that went out: sailing off past the rim, or tipping over.
        for (const s of list) {
          const top = s.top!;
          if (!top.out) continue;
          const p = (now - top.out.at) / OUT_SHOW_MS;
          if (p >= 1) continue;
          if (top.out.how === 'rim') {
            const scale = 1 - 0.55 * p;
            drawTop(g, t, top.x, top.y, s.player.color, { turn: top.turn, spin: top.spin, seat: top.seat, scale, alpha: 1 - p }, now);
            ctx.drawAvatar(g, s.player, top.x, top.y - 6 * scale, RIDER_SIZE * scale, { expression: 'hit', alpha: 1 - p });
          } else {
            const lean = 1 - 0.5 * ease.outQuad(Math.min(1, p * 2.2));
            drawTop(g, t, top.x, top.y, s.player.color, { turn: top.turn, spin: 0, seat: top.seat, lean, alpha: 1 - p * p }, now);
            ctx.drawAvatar(g, s.player, top.x, top.y - 6 - p * 44, RIDER_SIZE, { expression: 'hit', alpha: 1 - p });
          }
        }

        const drop = droppedAt < 0 ? 1 : clamp((now - droppedAt) / DROP_MS, 0, 1);
        const lift = (1 - ease.outBounce(drop)) * 90;
        const alive = list.filter((s) => !s.top!.out).sort((a, b) => a.top!.y - b.top!.y);
        for (const s of alive) {
          const top = s.top!;
          const off = wobbleOffset(top.spin, top.seat, now);
          const x = top.x + off.x;
          const y = top.y + off.y - lift;
          const dashing = now < top.dashUntil + 120;
          drawTop(g, t, x, y, s.player.color, { turn: top.turn, spin: top.spin, seat: top.seat, dash: dashing ? { x: top.vx, y: top.vy } : null }, now);
          drawSpinRing(g, t, x, y, top.spin, s.player.color, now);
          const expression = !s.player.connected
            ? 'asleep'
            : stage === 'break' && s.place === 1
              ? 'cheer'
              : now - top.bumpAt < 350 || top.spin < 15
                ? 'hit'
                : dashing
                  ? 'happy'
                  : 'idle';
          ctx.drawAvatar(g, s.player, x, y - 6, RIDER_SIZE, { expression });
        }

        for (const spark of sparks) drawSpark(g, t, spark, now);

        for (const s of alive) {
          const top = s.top!;
          ctx.hud.nameTag(g, s.player, top.x, top.y - lift - RING_RADIUS - 24, { scale: 0.72 });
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

// Spin Tops: battling tops in a bowl (DESIGN.md). Steer to ram; Boost gives
// spin back and dashes. Spin is your health and the rim is the danger: slow to a
// stop, or get knocked over the rim, and you're out. Every top you outlast is a
// point, and the last one spinning gets two more. At 60 s spin starts to drain
// fast; at 90 s the most spin takes the round.
//
// The rules live in world.ts; this file deals with the platform: phones, the
// score strip, rounds, checkpoints and drawing. Each round is a checkpoint with
// its seed, so a host refresh replays the round from the same start; each round's
// end is one too, so a refresh in the break keeps the round just played.
//
// Nothing the HUD lays over the stage covers the bowl: it sits under the score
// strip however that wraps, and the game's words (Wind down, who won) are drawn
// on the bowl's floor, under the tops, instead of as banners.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, createRandom, ease } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { RIM_WIDTH, RING_RADIUS, RING_WIDTH, SPARK_MS, drawBowl, drawSpark, drawSpinRing, drawTop, drawWord, wobbleOffset, wordFill } from './art.ts';
import type { Scrape, Spark } from './art.ts';
import { manifest } from './manifest.ts';
import { BOOST_COOLDOWN_MS, CX, CY, DASH_SPEED, OUT_SHOW_MS, SPIN_MAX, WOBBLE_BELOW, World, bowlRadius, spawnSpots } from './world.ts';
import type { Top, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. Past the last round: the game is decided. */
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
/**
 * After the platform's GO: tops land and the GO card clears (900 ms) before
 * anyone can move. Rounds 2 on have no platform countdown: they get our own
 * Ready for READY_MS, then GO.
 */
export const CALM_MS = 1000;
export const READY_MS = 1500;
const GO_SHOW_MS = 700;
const BREAK_MS = 2600;
const RIDER_SIZE = 52;
const DROP_MS = 550;
/** A word on the bowl's floor (Wind down) shows this long. */
const WORD_MS = 2600;
/** Name tags: full size up to this many players, shrinking to TAG_MIN at twelve. */
const TAG_ROOMY = 4;
export const TAG_MIN = 0.72;

// ---------------------------------------------------------------------------
// Where the bowl goes: under the score strip, clear of the clock, inside the safe area
// ---------------------------------------------------------------------------

/**
 * The score strip as the host lays it out (runner.css), measured on the TV
 * under every theme: 54 down, 1534 wide, cells wrapping into rows 12 apart;
 * cells 80 tall, or 68 with more than 8 players, widening with each digit of
 * the score (the widest theme's widths, so a row here never holds more than on
 * the TV). `clear` is the cells' drop shadow and a little air under the last row.
 */
const STRIP = { top: 54, width: 1534, gap: 12, tall: 80, short: 68, many: 8, cell: 118, digit: 27, cellSmall: 98, digitSmall: 22, clear: 16 } as const;
/** The round clock's left edge (top right). The bowl stays left of it. */
export const CLOCK_LEFT = 1682;
/** The air left under the strip in `stripBottom`; a name tag may go up into it. */
const STRIP_AIR = 8;
/** The bottom of the TV-safe area. */
export const SAFE_BOTTOM = 1026;

/** Where the score strip ends, with air under it, for this many cells with scores of this many digits. */
export function stripBottom(players: number, digits: number): number {
  const small = players > STRIP.many;
  const cell = small ? STRIP.cellSmall + STRIP.digitSmall * digits : STRIP.cell + STRIP.digit * digits;
  const perRow = Math.max(1, Math.floor((STRIP.width + STRIP.gap) / (cell + STRIP.gap)));
  const rows = Math.ceil(players / perRow);
  return STRIP.top + rows * (small ? STRIP.short : STRIP.tall) + (rows - 1) * STRIP.gap + STRIP.clear;
}

/** The most points anyone can end with: every rival outlasted, and the win, every round. */
export const maxPoints = (players: number, rounds: number): number => rounds * (players - 1 + WIN_BONUS);

export interface BowlPlace {
  /** The bowl's middle. */
  cx: number;
  cy: number;
  /** Where the strip ends: nothing of the bowl goes above it. */
  top: number;
  /** The biggest bowl (inner radius) that fits, rim and all. */
  maxRadius: number;
}

/**
 * The bowl's place for a whole game, set from the players at the start: the
 * count only falls, so the strip never grows and the bowl never moves. As near
 * the stage's middle as it can be with its rim under the strip and inside the
 * safe area; a bowl too big for that room is made smaller.
 */
export function bowlPlace(players: number, rounds: number): BowlPlace {
  const top = stripBottom(players, String(maxPoints(players, rounds)).length);
  const outer = Math.min(bowlRadius(players) + RIM_WIDTH, (SAFE_BOTTOM - top) / 2);
  const cy = clamp(CY, top + outer, SAFE_BOTTOM - outer);
  return { cx: CX, cy, top, maxRadius: Math.min(cy - top, SAFE_BOTTOM - cy) - RIM_WIDTH };
}

/** Name tags as big as the crowd leaves room for. */
export const tagScale = (players: number): number => clamp(1 - ((1 - TAG_MIN) * (players - TAG_ROOMY)) / (12 - TAG_ROOMY), TAG_MIN, 1);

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

/** ready: placed, before GO. calm: dropping in after GO, nobody moves yet. */
type Stage = 'ready' | 'calm' | 'fighting' | 'break' | 'over';

/** A word on the bowl's floor: Wind down, or the round's result. */
interface FloorWord {
  text: string;
  /** A player's colour, `warn`, or `plain` (the theme's pale word colour). */
  fill: string | 'warn' | 'plain';
  at: number;
  until: number;
}

export const spinPips = (spin: number): number => clamp(Math.ceil((spin / SPIN_MAX) * SPIN_PIPS), 0, SPIN_PIPS);

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const rounds = clamp(Math.round(Number(ctx.options.rounds ?? DEFAULT_ROUNDS)) || DEFAULT_ROUNDS, 1, 5);
    let round = resume?.round ?? 1;
    const place = bowlPlace(ctx.players.length, rounds);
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
    /** When the calm ends and the fight starts. */
    let fightAt = 0;
    /** This round has our own Ready and GO (rounds 2 on), and when GO showed (-1: not yet). */
    let ownGo = false;
    let goAt = -1;
    let roundSize = 0;
    let windDown = false;
    let tense = false;
    let word: FloorWord | null = null;
    /** Name tags grow as the bowl empties: the size shown, easing to the size for the tops still spinning. */
    let tagSize = 1;
    let tagAt = 0;
    const sparks: Spark[] = [];
    const scrapes: Scrape[] = [];
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);

    // --- Phones ---

    const playStatus = (seat: Seat): StatusPanelPart => {
      const spin = seat.top?.spin ?? SPIN_MAX;
      const low = spin < WOBBLE_BELOW;
      return {
        type: 'status',
        id: 'state',
        icon: 'rotate',
        ...(low ? { title: 'Low' } : {}),
        pips: { filled: spinPips(spin), total: SPIN_PIPS },
        score: seat.points,
        tone: low ? 'warn' : 'neutral',
      };
    };
    /** Boost stays off until the fight starts, so an early press never starts the phone's cooldown ring. */
    const playScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'steer' },
      right: [{ type: 'button', id: 'boost', label: 'Boost', icon: 'boost', cooldownMs: BOOST_COOLDOWN_MS, ...(stage === 'fighting' ? {} : { disabled: true }) }],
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
        ctx.controller.patch(seat.player, 'state', { pips: { filled: pips, total: SPIN_PIPS }, tone: warn ? 'warn' : 'neutral', title: warn ? 'Low' : null });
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
      world = new World(Math.min(bowlRadius(order.length), place.maxRadius), events, place.cx, place.cy);
      const spots = spawnSpots(order.length, world.radius, rng.angle(), place.cx, place.cy);
      order.forEach((seat, i) => {
        seat.top = world!.addTop(seat.player.id, spots[i]!.x, spots[i]!.y, seat.player.index);
        seat.place = 0;
        seat.shownPips = SPIN_PIPS;
        seat.shownWarn = false;
      });
      roundSize = order.length;
      windDown = false;
      word = null;
      tagSize = tagScale(order.length);
      sparks.length = 0;
      scrapes.length = 0;
      stage = 'ready';
      // The score strip waits for GO: before it, the how-to screen is showing.
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
      return true;
    };

    const save = (): void => {
      const record = (key: 'points' | 'kos' | 'hardest'): Record<PlayerId, number> => Object.fromEntries(sorted().map((s) => [s.player.id, s[key]]));
      ctx.checkpoint({ round, seed, points: record('points'), kos: record('kos'), hardest: record('hardest') });
    };

    /**
     * A round begins: the checkpoint, the score strip and the drop-in. Nobody
     * moves until the calm is over: after the platform's GO (`own` false) the
     * tops land and its GO card clears; otherwise our own Ready, then GO.
     */
    const launchRound = (own: boolean): void => {
      const now = ctx.time.now();
      stage = 'calm';
      world!.calm = true;
      droppedAt = now;
      ownGo = own;
      goAt = -1;
      fightAt = now + (own ? READY_MS : CALM_MS);
      save();
      if (own) ctx.audio.sfx('countdown-1');
      if (tense) {
        tense = false;
        ctx.audio.music('action');
      }
      showScores();
    };

    /** The calm is over: sticks and Boost work, spin drains, and the clock starts. */
    const beginFight = (now: number): void => {
      stage = 'fighting';
      world!.calm = false;
      roundStart = now;
      ctx.hud.timer({ endsAt: roundStart + ROUND_LIMIT_S * 1000, totalMs: ROUND_LIMIT_S * 1000 });
      for (const seat of seats.values()) ctx.controller.patch(seat.player, 'boost', { disabled: null });
      if (ownGo) {
        goAt = now;
        ctx.audio.sfx('countdown-go');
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
        // No banner (it would cover the bowl): the top leaves with its name tag on.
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
      const now = ctx.time.now();
      if (winner) {
        winner.points += WIN_BONUS;
        winner.place = 1;
        ctx.controller.set(winner.player, overScreen(winner, 'Round win'));
        ctx.controller.buzz(winner.player, 'win');
        word = { text: `${winner.player.name} wins`, fill: winner.player.color.base, at: now, until: Infinity };
      } else {
        word = { text: 'Draw', fill: 'plain', at: now, until: Infinity };
      }
      for (const seat of seats.values()) {
        if (seat === winner || !seat.top) continue;
        // Still spinning at the bell, or out together last: the place they share.
        if (!seat.top.out) ctx.controller.set(seat.player, overScreen(seat, seat.place === 1 ? 'Draw' : 'Time up'));
        else if (!winner && seat.place === 1) ctx.controller.set(seat.player, overScreen(seat, 'Draw'));
      }
      ctx.audio.sfx('round-end');
      showScores();
      // Saved now, points and all: a refresh in the break goes on to the next round.
      round += 1;
      seed = ctx.random.int(1, 2 ** 31 - 1);
      save();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || round > rounds) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break' && prepareRound()) launchRound(true);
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
      if (hardest && hardest.hardest > 0) awards.push({ playerId: hardest.player.id, title: 'Hardest hit', value: `-${hardest.hardest} spin` });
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

    // A refresh in the last break comes back to a game already decided.
    if (seats.size >= 2 && round <= rounds) prepareRound();

    // --- The frame ---

    return {
      start() {
        if (round > rounds) {
          finishGame();
          return;
        }
        if (!world && !prepareRound()) return;
        launchRound(false);
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        if (stage === 'calm' && now >= fightAt) beginFight(now);
        if (stage === 'ready' || stage === 'calm') {
          // Landing, and waiting for GO: every top spins where it is.
          world.idle(dt);
          return;
        }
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
          word = { text: 'Wind down', fill: 'warn', at: now, until: now + WORD_MS };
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
        const { cx, cy, radius } = world;
        drawBowl(g, t, cx, cy, radius, now, scrapes, windDown && stage === 'fighting');

        // A word on the floor, under the tops, so it never hides one.
        if (word && now < word.until) {
          const fade = Math.min((now - word.at) / 180, (word.until - now) / 400, 1);
          const fill = word.fill === 'warn' ? t.warn : word.fill === 'plain' ? wordFill(t) : word.fill;
          drawWord(g, t, word.text, cx, cy + radius * 0.46, 92, fill, { alpha: fade, scale: 0.85 + 0.15 * ease.outBack(clamp((now - word.at) / 260, 0, 1)), maxWidth: radius * 1.45 });
        }

        const list = sorted().filter((s) => s.top);
        const live = list.filter((s) => !s.top!.out).length;
        tagSize += (tagScale(live) - tagSize) * clamp((now - tagAt) / 400, 0, 1);
        tagAt = now;
        /** Name tags sit above the spin ring, but never up under the score strip. */
        const tagY = (y: number): number => Math.max(y - RING_RADIUS - RING_WIDTH / 2 - 6 - 21 * tagSize, place.top - STRIP_AIR + 21 * tagSize);
        const tags: { seat: Seat; x: number; y: number; alpha: number }[] = [];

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
          // Its name goes with it: who is out, without a banner over the bowl.
          tags.push({ seat: s, x: top.x, y: tagY(top.y), alpha: 1 - p * p });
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
          tags.push({ seat: s, x: top.x, y: tagY(top.y - lift), alpha: 1 });
        }

        for (const spark of sparks) drawSpark(g, t, spark, now);

        for (const tag of tags) ctx.hud.nameTag(g, tag.seat.player, tag.x, tag.y, { scale: tagSize, alpha: tag.alpha });

        // Rounds 2 on: our own Ready while the tops land, then GO. Nothing moves under them.
        if (stage === 'calm' && ownGo) {
          const k = clamp((now - droppedAt) / 260, 0, 1);
          drawWord(g, t, 'Ready', cx, cy, 150, wordFill(t), { alpha: k, scale: 1.5 - 0.5 * ease.outBack(k) });
        } else if (goAt >= 0 && now - goAt < GO_SHOW_MS) {
          const k = (now - goAt) / GO_SHOW_MS;
          drawWord(g, t, 'GO', cx, cy, 220, wordFill(t), { alpha: 1 - ease.inQuad(k), scale: 0.7 + 0.5 * ease.outBack(Math.min(1, k * 2.5)) });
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

// Lane Dash (DESIGN.md): a sprint down a straight three-lane track, seen side-on
// and scrolling sideways. Everyone runs by themselves; the stick flicks between
// lanes or eases off, and Boost spends a boost grabbed on the way. Moving into a
// rival alongside barges them a lane further, maybe into a crate. A rolling drum
// chases the pack from the left: whoever it catches is out of the heat. Heats
// score one point for each runner placed behind you, plus one for finishing.
//
// The rules live in race.ts and the track in track.ts; this file deals with the
// platform: phones, the score strip, heats, checkpoints and drawing. Each heat
// is a checkpoint with the track's seed, so a host refresh replays the heat on
// the same track; a heat is saved again as it ends, with the next heat's seed,
// so a refresh in the break goes on to the next heat, or to the results.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, createRandom } from '../../sdk/helpers.ts';
import type { AvatarDrawOptions, Player } from '../../sdk/types.ts';
import {
  PILL_ABOVE,
  PILL_HALF,
  RUNNER_SIZE,
  TAG_ABOVE,
  TAG_BELOW,
  drawBurst,
  drawPlacePill,
  drawProgress,
  drawProgressDot,
  drawRoller,
  drawShadow,
  drawStreak,
  drawTrack,
  hopEase,
  hopLift,
  laneY,
  progressX,
  stripBottom,
  tagScale,
} from './art.ts';
import { manifest } from './manifest.ts';
import { BODY, FINISH_SCREEN_X, HOP_MS, MAX_BOOSTS, Race, TUMBLE_MS } from './race.ts';
import type { RaceEvents, Runner } from './race.ts';
import { makeTrack } from './track.ts';
import type { Track } from './track.ts';

export interface Saved {
  /** The heat to run, from 1; past the last heat, the game is played and goes to the results. */
  heat: number;
  /** The heat's track: the same seed gives the same track and, in heat 1, the same grid. */
  seed: number;
  /** Points from the heats already run, by player id. */
  points: Record<PlayerId, number>;
  /** Heats won, for the tie-break. */
  wins: Record<PlayerId, number>;
  /** For the awards. */
  barges: Record<PlayerId, number>;
  grabs: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

export const DEFAULT_HEATS = 3;
/** A backstop: the roller always reaches the line well before this. */
export const HEAT_LIMIT_MS = 90_000;
const BREAK_MS = 2800;
/** How often phones hear their place in the heat. */
const PLACE_EVERY_MS = 300;
/** How long a caught runner takes to tumble away. */
const FLING_MS = 900;
/** How long a finisher's place shows over their head. */
const PILL_MS = 2200;

/** A runner as drawn this frame. `row` is where its name tag goes: 0 under its feet, 1 over its head. */
interface Drawn {
  seat: Seat;
  r: Runner;
  x: number;
  y: number;
  lift: number;
  row: number;
}

interface Seat {
  player: Player;
  points: number;
  wins: number;
  barges: number;
  grabs: number;
}

type Stage = 'ready' | 'running' | 'break' | 'over';

const ordinal = (n: number): string => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const heats = clamp(Math.round(Number(ctx.options.heats ?? DEFAULT_HEATS)) || DEFAULT_HEATS, 1, 5);
    let heat = resume?.heat ?? 1;
    /** The track of the heat being run, or of the next one once a heat has ended. */
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        wins: resume?.wins[player.id] ?? 0,
        barges: resume?.barges[player.id] ?? 0,
        grabs: resume?.grabs[player.id] ?? 0,
      });
    }
    let track: Track | null = null;
    let race: Race | null = null;
    let stage: Stage = 'ready';
    let heatStart = 0;
    let locked = false;
    let nextPlacesAt = 0;
    let prevCam = 0;
    const shownPlace = new Map<PlayerId, number>();
    let dead = false;
    let ended = false;
    // Fixed for the game, from the field at the start: the strip's rows and the tags' size.
    /** Where the score strip ends: name tags and place pills keep below it. */
    const skyTop = stripBottom(ctx.players.length);
    const tagSize = tagScale(ctx.players.length);

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const runnerOf = (seat: Seat): Runner | undefined => race?.runners.get(seat.player.id);
    const note = (r: Runner): { color: number } | undefined => {
      const seat = seats.get(r.id);
      return seat ? { color: colorIndex(seat.player.color.id) } : undefined;
    };

    // --- Phones ---

    /** The Boost button's pips, and dimmed with none left. */
    const boostState = (r: Runner | undefined) => ({ pips: { filled: r?.boosts ?? 0, total: MAX_BOOSTS }, disabled: (r?.boosts ?? 0) === 0 });

    const runScreen = (seat: Seat, place: number | undefined): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'boost', label: 'Boost', icon: 'boost', ...boostState(runnerOf(seat)) }],
      status: { type: 'status', id: 'state', score: seat.points, ...(place ? { place } : {}) },
    });
    // No place with Caught: the last one caught with nobody across the line would read "1st".
    const caughtScreen = (seat: Seat): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'skull', title: 'Caught', score: seat.points, tone: 'bad' },
    });
    const finishScreen = (seat: Seat, r: Runner): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: r.place === 1 ? 'crown' : 'trophy', title: 'Finish', place: r.place, score: seat.points, tone: 'good' },
    });
    const breakScreen = (seat: Seat): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: `Heat ${heat}`, score: seat.points, busy: true },
    });
    /** After the last heat, until the results: the game's place. */
    const doneScreen = (seat: Seat, place: number): MessageScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        ...(seats.size > 1 ? { place } : {}),
        ...(seats.size > 1 && place === 1 ? { icon: 'crown' as const } : {}),
        score: seat.points,
      },
    });

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((s) => ({
          playerId: s.player.id,
          value: s.points,
          out: stage === 'running' && runnerOf(s)?.state === 'caught',
        })),
      );
    };

    // --- What the race reports ---

    const events: RaceEvents = {
      hop() {
        ctx.audio.sfx('whoosh', { gain: 0.25 });
      },
      barge(by, victim) {
        ctx.audio.sfx('push', note(by));
        const seat = seats.get(victim.id);
        if (seat) ctx.controller.buzz(seat.player, 'hit');
      },
      pinned(victim) {
        ctx.audio.sfx('bounce', note(victim));
        const seat = seats.get(victim.id);
        if (seat) ctx.controller.buzz(seat.player, 'hit');
      },
      clash(a, b) {
        ctx.audio.sfx('bounce', { gain: 0.7 });
        for (const r of [a, b]) {
          const seat = seats.get(r.id);
          if (seat) ctx.controller.buzz(seat.player, 'hit');
        }
      },
      crash(r) {
        ctx.audio.sfx('hit', note(r));
        ctx.audio.sfx('crumble', { gain: 0.5 });
        const seat = seats.get(r.id);
        if (seat) ctx.controller.buzz(seat.player, 'hit');
      },
      grab(r) {
        ctx.audio.sfx('pickup', note(r));
        const seat = seats.get(r.id);
        if (!seat) return;
        ctx.controller.buzz(seat.player, 'tap');
        ctx.controller.patch(seat.player, 'boost', boostState(r));
      },
      boost(r) {
        ctx.audio.sfx('boost', note(r));
        const seat = seats.get(r.id);
        if (seat) ctx.controller.patch(seat.player, 'boost', boostState(r));
      },
      finish(runners) {
        ctx.audio.sfx('lap');
        for (const r of runners) {
          const seat = seats.get(r.id);
          if (!seat) continue;
          ctx.controller.set(seat.player, finishScreen(seat, r));
          ctx.controller.buzz(seat.player, r.place === 1 ? 'win' : 'tap');
        }
      },
      caught(runners) {
        ctx.audio.sfx('eliminated');
        for (const r of runners) {
          const seat = seats.get(r.id);
          if (!seat) continue;
          ctx.controller.set(seat.player, caughtScreen(seat));
          ctx.controller.buzz(seat.player, 'lose');
        }
        showScores();
      },
    };

    // --- Heats ---

    /** The starting order, front row first: a draw in heat 1, then the fewest points at the front. */
    const gridOrder = (): PlayerId[] => {
      const list = sorted();
      if (heat === 1) return createRandom(seed + 1).shuffle(list).map((s) => s.player.id);
      return list.sort((a, b) => a.points - b.points || a.player.index - b.player.index).map((s) => s.player.id);
    };

    /** Lays out the heat on the grid and hands out controllers; it starts at GO. */
    const setUpHeat = (): void => {
      track = makeTrack(createRandom(seed), Math.max(1, seats.size));
      race = new Race(track, gridOrder(), events);
      prevCam = race.camera;
      stage = 'ready';
      locked = false;
      nextPlacesAt = 0;
      shownPlace.clear();
      const places = race.standings();
      for (const seat of seats.values()) {
        const place = places.get(seat.player.id);
        if (place) shownPlace.set(seat.player.id, place);
        ctx.controller.set(seat.player, runScreen(seat, seats.size > 1 ? place : undefined));
      }
      // The score strip waits for GO: it would sit over the how-to-play screen.
    };

    /** The heat to run next (or being run), its track, and everything banked. */
    const save = (): void => {
      const record = (pick: (s: Seat) => number): Record<PlayerId, number> => Object.fromEntries(sorted().map((s) => [s.player.id, pick(s)]));
      ctx.checkpoint({
        heat,
        seed,
        points: record((s) => s.points),
        wins: record((s) => s.wins),
        barges: record((s) => s.barges),
        grabs: record((s) => s.grabs),
      });
    };

    const beginHeat = (): void => {
      if (seats.size === 0) {
        finishGame();
        return;
      }
      stage = 'running';
      heatStart = ctx.time.now();
      save();
      if (heat > 1) ctx.audio.music('action');
      showScores();
    };

    const finishHeat = (): void => {
      if (stage !== 'running' || !race) return;
      stage = 'break';
      const list = [...race.runners.values()];
      const winners: Seat[] = [];
      for (const r of list) {
        const seat = seats.get(r.id);
        if (!seat) continue;
        const behind = list.filter((o) => o.place > r.place).length;
        seat.points += behind + (r.state === 'finished' ? 1 : 0);
        seat.barges += r.barges;
        seat.grabs += r.grabs;
        if (r.state === 'finished' && r.place === 1) {
          seat.wins += 1;
          winners.push(seat);
        }
        ctx.controller.patch(seat.player, 'state', { score: seat.points });
      }
      showScores();
      ctx.audio.sfx('round-end');
      if (list.length === 1) {
        const seat = seats.get(list[0]!.id);
        const made = list[0]!.state === 'finished';
        ctx.hud.banner(made ? 'Finish' : 'Caught', { tone: made ? 'good' : 'bad', ...(seat ? { player: seat.player } : {}) });
      } else if (winners.length === 1) {
        ctx.hud.banner(`${winners[0]!.player.name} wins`, { player: winners[0]!.player, tone: 'good' });
      } else if (winners.length > 1) {
        ctx.hud.banner('Shared win', { tone: 'good' });
      } else {
        ctx.hud.banner('All caught', { tone: 'bad' });
      }
      // Saved before the break: a refresh now goes on to the next heat, or to the results.
      heat += 1;
      seed = ctx.random.int(1, 2 ** 31 - 1);
      save();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (heat > heats || seats.size === 0) {
          finishGame();
          return;
        }
        for (const seat of seats.values()) ctx.controller.set(seat.player, breakScreen(seat));
        const ranked = sorted().sort((a, b) => b.points - a.points);
        const leader = ranked.length > 1 && ranked[0]!.points > ranked[1]!.points ? ranked[0]! : null;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Heat ${heat}`, leader ? { subtitle: `${leader.player.name} leads` } : {}).then(() => {
          if (dead || stage !== 'break') return;
          setUpHeat();
          beginHeat();
        });
      });
    };

    /** Everyone by points, then heat wins; equal on both share a place. */
    const placements = (): PlayerId[][] => {
      const ranked = sorted().sort((a, b) => b.points - a.points || b.wins - a.wins);
      const tiers: PlayerId[][] = [];
      let last: Seat | null = null;
      for (const s of ranked) {
        if (last && last.points === s.points && last.wins === s.wins) tiers[tiers.length - 1]!.push(s.player.id);
        else tiers.push([s.player.id]);
        last = s;
      }
      return tiers;
    };

    const finishGame = (): void => {
      if (ended) return;
      ended = true;
      stage = 'over';
      const ranked = sorted().sort((a, b) => b.points - a.points || b.wins - a.wins);
      const best = (key: 'barges' | 'grabs'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const barger = best('barges');
      const grabber = best('grabs');
      const awards = [];
      if (barger && barger.barges > 0) awards.push({ playerId: barger.player.id, title: 'Most barges', value: String(barger.barges) });
      if (grabber && grabber.grabs > 0) awards.push({ playerId: grabber.player.id, title: 'Most boosts', value: String(grabber.grabs) });
      ctx.end({ placements: placements(), awards });
    };

    /** Phones hear their place in the heat now and then, when it changes. */
    const patchPlaces = (): void => {
      if (!race || seats.size < 2) return;
      const places = race.standings();
      for (const seat of seats.values()) {
        const r = runnerOf(seat);
        const place = places.get(seat.player.id);
        if (!r || r.state !== 'running' || !place || shownPlace.get(seat.player.id) === place) continue;
        shownPlace.set(seat.player.id, place);
        ctx.controller.patch(seat.player, 'state', { place });
      }
    };

    // --- Input and players ---

    ctx.input.on('boost', 'down', (player) => {
      if (stage !== 'running' || !race) return;
      race.useBoost(player.id, ctx.time.now());
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      race?.remove(player.id);
      shownPlace.delete(player.id);
      if (stage !== 'ready') showScores();
      if (stage === 'running' && race?.over) finishHeat();
    });

    if (heat > heats) {
      // A refresh in the last break: the game is played; the phones show their places until the results.
      stage = 'over';
      track = makeTrack(createRandom(seed), Math.max(1, seats.size));
      race = new Race(track, gridOrder(), events);
      prevCam = race.camera;
      let ahead = 0;
      for (const tier of placements()) {
        for (const id of tier) ctx.controller.set(seats.get(id)!.player, doneScreen(seats.get(id)!, ahead + 1));
        ahead += tier.length;
      }
      showScores();
    } else setUpHeat();

    // --- The frame ---

    /** Where a runner is drawn: across the screen, its lane (in between while hopping) and the hop's lift. */
    const placeOf = (r: Runner, cam: number, alpha: number, now: number) => {
      const x = r.prevX + (r.x - r.prevX) * alpha - cam;
      const h = (now - r.hopAt) / HOP_MS;
      let lane = h < 1 ? r.fromLane + (r.lane - r.fromLane) * hopEase(h) : r.lane;
      const lift = h < 1 ? hopLift(h) : 0;
      const b = (now - r.bounceAt) / 220;
      if (b >= 0 && b < 1) lane += r.bounceDir * 0.16 * Math.sin(b * Math.PI);
      // Boosting straight through someone: a leapfrog over their head.
      const over = r.passing ? race?.runners.get(r.passing) : undefined;
      const leap = over ? Math.max(0, Math.cos((Math.PI / 2) * Math.min(1, Math.abs(r.x - over.x) / BODY))) * 70 : 0;
      return { x, lane, y: laneY(lane), lift: Math.max(lift, leap) };
    };

    const drawRunner = (g: CanvasRenderingContext2D, seat: Seat, r: Runner, x: number, y: number, lift: number, rollerAt: number, now: number): void => {
      if (!race) return;
      const t = ctx.theme;
      if (r.state === 'caught') {
        // Tossed up and back by the roller.
        const s = (now - r.doneAt) / 1000;
        ctx.drawAvatar(g, seat.player, x - 220 * s, y - 20 - 700 * s + 900 * s * s, RUNNER_SIZE, {
          expression: 'hit',
          rotation: -9 * s,
          alpha: Math.max(0, 1 - (now - r.doneAt) / FLING_MS),
        });
        return;
      }
      const tumbling = race.tumbling(r, now);
      const stumbling = now < r.stumbleUntil;
      const boosting = race.boosting(r, now);
      const phase = r.x / 52;
      const stride = tumbling ? 0 : Math.abs(Math.sin(phase));
      drawShadow(g, t, x, y, 1 - lift / 120);
      if (boosting) drawStreak(g, x - 26, y - 10 - lift, seat.player.color, 150, 0.55);
      const options: AvatarDrawOptions = {
        rotation: 0.1 + (boosting ? 0.1 : 0) + (r.easing ? -0.1 : 0),
        scaleX: 1 - 0.05 * stride,
        scaleY: 1 + 0.05 * stride,
      };
      if (tumbling) {
        const k = 1 - (r.tumbleUntil - now) / TUMBLE_MS;
        options.rotation = k * Math.PI * 2;
        options.scaleX = 1;
        options.scaleY = 1;
      } else if (stumbling) {
        options.rotation = 0.28 * Math.sin(now / 45);
      }
      const nearRoller = r.state === 'running' && x - rollerAt < 170;
      options.expression = !seat.player.connected
        ? 'asleep'
        : tumbling || stumbling || nearRoller
          ? 'hit'
          : r.state === 'finished'
            ? 'cheer'
            : boosting
              ? 'happy'
              : 'idle';
      if (!tumbling && now < r.crateSafeUntil && Math.floor(now / 90) % 2 === 0) options.alpha = 0.45;
      const hopUp = tumbling ? Math.sin((1 - (r.tumbleUntil - now) / TUMBLE_MS) * Math.PI) * 50 : 0;
      ctx.drawAvatar(g, seat.player, x, y - 6 - lift - stride * 7 - hopUp, RUNNER_SIZE, options);
    };

    /**
     * Name tags under each runner, or over its head when the tag before it in
     * the lane is in the way; never up under the score strip. A runner
     * leapfrogging someone has its tag over its head, and the one under it
     * below; a runner just across the line has its place over its head
     * instead, and its tag under it.
     */
    const drawTags = (g: CanvasRenderingContext2D, list: Drawn[], now: number): void => {
      const t = ctx.theme;
      const size = 28 * tagSize;
      g.save();
      g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
      const leaping = new Set(list.filter((e) => e.r.passing).map((e) => e.r.id));
      const under = new Set(list.map((e) => e.r.passing).filter((id) => id !== null));
      for (let lane = 0; lane < 3; lane++) {
        const inLane = list.filter((e) => e.r.lane === lane).sort((a, b) => a.x - b.x);
        let below = -Infinity;
        let above = -Infinity;
        for (const e of inLane) {
          const w = g.measureText(e.seat.player.name).width + size * 1.1;
          const left = e.x - w / 2;
          const useBelow =
            !leaping.has(e.r.id) && (under.has(e.r.id) || pillShows(e.r, now) || left >= below + 6 || (left < above + 6 && below <= above));
          e.row = useBelow ? 0 : 1;
          if (useBelow) below = e.x + w / 2;
          else above = e.x + w / 2;
        }
      }
      g.restore();
      for (const e of list) {
        const y = e.y + (e.row === 0 ? TAG_BELOW : TAG_ABOVE - e.lift);
        ctx.hud.nameTag(g, e.seat.player, e.x, Math.max(y, skyTop + size * 0.75), { scale: tagSize });
        if (!pillShows(e.r, now)) continue;
        const fade = Math.min(1, (PILL_MS - (now - e.r.doneAt)) / 300);
        drawPlacePill(g, ctx.theme, e.x, Math.max(e.y + PILL_ABOVE - e.lift, skyTop + PILL_HALF), ordinal(e.r.place), fade);
      }
    };

    /** A finisher's place shows over its head for a moment, when there is a field to be placed in. */
    const pillShows = (r: Runner, now: number): boolean => r.state === 'finished' && now - r.doneAt <= PILL_MS && seats.size > 1;

    return {
      start() {
        // A refresh in the last break comes back to a game already played.
        if (heat > heats) finishGame();
        else beginHeat();
      },

      update(dt) {
        if (stage === 'over' || stage === 'ready' || !race) return;
        const now = ctx.time.now();
        prevCam = race.camera;
        if (stage === 'running') {
          for (const seat of seats.values()) {
            const stick = ctx.input.axis(seat.player, 'move');
            race.steer(seat.player.id, stick.x, stick.y, now);
          }
        }
        race.step(dt, now);
        if (stage !== 'running') return;
        if (!locked && race.camera >= race.finishX - FINISH_SCREEN_X) {
          // The finish is in sight: the camera stops, and the last dash begins.
          locked = true;
          ctx.audio.music('tense');
        }
        if (now >= nextPlacesAt) {
          nextPlacesAt = now + PLACE_EVERY_MS;
          patchPlaces();
        }
        if (race.over) finishHeat();
        else if (now - heatStart >= HEAT_LIMIT_MS) {
          race.forceEnd(now);
          finishHeat();
        }
      },

      render(g, alpha) {
        const t = ctx.theme;
        const { width, height } = ctx.stage;
        if (!race || !track) {
          g.fillStyle = t['world-bg'];
          g.fillRect(0, 0, width, height);
          return;
        }
        const now = ctx.time.now();
        const moving = stage === 'running' || stage === 'break';
        const a = moving ? alpha : 0;
        const cam = prevCam + (race.camera - prevCam) * a;
        drawTrack(g, t, track, cam, width, height, now, skyTop);
        const rollerAt = race.rollerX - cam;

        const list: Drawn[] = [];
        for (const seat of seats.values()) {
          const r = runnerOf(seat);
          if (!r) continue;
          const p = placeOf(r, cam, a, now);
          if (p.x > width + 90) continue;
          if (r.state === 'caught' && now - r.doneAt > FLING_MS) continue;
          list.push({ seat, r, x: p.x, y: p.y, lift: p.lift, row: 0 });
        }
        list.sort((p, q) => p.y - q.y || p.x - q.x);
        for (const e of list) drawRunner(g, e.seat, e.r, e.x, e.y, e.lift, rollerAt, now);

        drawRoller(g, t, rollerAt, race.rollerX, now);
        for (const b of race.bursts) drawBurst(g, t, b.kind, b.x - cam, laneY(b.lane) - 24, now - b.at);

        drawTags(
          g,
          list.filter((e) => e.r.state !== 'caught'),
          now,
        );

        drawProgress(g, t, race.rollerX, race.finishX);
        const dots = sorted()
          .map((s) => ({ s, r: runnerOf(s) }))
          .filter((d) => d.r && d.r.state !== 'caught')
          .sort((p, q) => p.r!.x - q.r!.x);
        for (const d of dots) drawProgressDot(g, t, progressX(d.r!.x, race.finishX), d.s.player.color, d.s.player.connected ? 1 : 0.5);
      },

      destroy() {
        dead = true;
        seats.clear();
        race = null;
        track = null;
      },
    };
  },
});

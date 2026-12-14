// Kickabout (PLAN 6.4): top-down football with a bouncy ball, two teams.
//
// After GO the sides are shown on the pitch and everyone can swap on their
// phone for a few seconds; then the sides are evened out and the match kicks
// off. Kick: tap for a quick kick, hold to charge a harder one. Dash: a short
// burst on a cooldown that barges people aside. A match runs for a few minutes
// on one clock; level at the end goes to golden goal, and a golden goal that
// never comes is a draw. The winning side shares first place.
//
// The rules live in world.ts and teams.ts; this file deals with the platform:
// phones, the clock, kick-offs, checkpoints and drawing. Every kick-off is a
// checkpoint, so a host refresh replays from the last kick-off with the score
// and the clock as they were then.

import type { ChoiceListPart, ControllerScreen, FormScreen, MessageScreen } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, ease } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawBall, drawBallShadow, drawBurst, drawDash, drawGoal, drawGoalBurst, drawPitch, drawRing, drawScoreboard } from './art.ts';
import { manifest } from './manifest.ts';
import { evenSides, fromHalfway, lineUp, sideCounts } from './teams.ts';
import type { Sides } from './teams.ts';
import { CHARGE_MS, DASH_COOLDOWN_MS, DASH_MS, SIDES, World, otherSide } from './world.ts';
import type { Kicker, Side, WorldEvents } from './world.ts';

export interface Saved {
  /** `teams`: sides were being picked. `play`: from the last kick-off. */
  phase: 'teams' | 'play';
  sides: Record<PlayerId, Side>;
  score: Record<Side, number>;
  /** Clock left at that kick-off, ms. */
  leftMs: number;
  /** In golden goal: the next goal wins. */
  golden: boolean;
  goals: Record<PlayerId, number>;
  saves: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

/** How long sides can be picked before kick-off. */
export const TEAMS_MS = 10_000;
/** Once everyone has picked, kick-off comes this soon. */
export const TEAMS_EARLY_MS = 1500;
/** Players walk back to their places before a kick-off. */
export const KICKOFF_MS = 1100;
/** From a goal to the next kick-off. The clock runs on. */
export const GOAL_BREAK_MS = 2600;
/** A golden goal that never comes: a draw after this. */
export const GOLDEN_MS = 60_000;
/** From the final whistle to the results. */
export const END_MS = 2600;
/** The music turns tense for the last stretch. */
const TENSE_MS = 20_000;
/** While play runs, the clock is saved this often, so a refresh in a long goalless spell loses little. */
export const SAVE_EVERY_MS = 10_000;
const AVATAR_SIZE = 84;
/** The avatar stands this far above the middle of its ring. */
const LIFT = 24;

const SIDE_NAME: Record<Side, string> = { left: 'Left', right: 'Right' };

interface Seat {
  player: Player;
  kicker: Kicker;
  goals: number;
  saves: number;
  /** When they last picked a side, -1 for never. */
  pickedAt: number;
  /** Their place for the next kick-off, and where they walk from. */
  homeX: number;
  homeY: number;
  fromX: number;
  fromY: number;
  kickedAt: number;
  shovedAt: number;
}

type Stage = 'teams' | 'kickoff' | 'play' | 'goal' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const matchMs = Number(ctx.options.minutes ?? 3) * 60_000;
    const score: Record<Side, number> = { left: resume?.score.left ?? 0, right: resume?.score.right ?? 0 };
    let golden = resume?.golden ?? false;
    /** Clock left when the next kick-off is played. */
    let leftMs = resume?.leftMs ?? matchMs;
    /** When the clock runs out, on the game clock; null until the first kick-off is played. */
    let endsAt: number | null = null;
    let stage: Stage = resume?.phase === 'play' ? 'kickoff' : 'teams';
    let stageAt = 0;
    let dead = false;
    let tense = false;
    let lastGoal: { into: Side; at: number; scorer: Seat | null } | null = null;
    let winner: Side | null = null;
    let savedAt = 0;
    const cancels: (() => void)[] = [];

    const seats = new Map<PlayerId, Seat>();
    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const onSide = (side: Side): Seat[] => sorted().filter((s) => s.kicker.side === side);
    const note = (seat: Seat): { color: number } => ({ color: colorIndex(seat.player.color.id) });
    const now = (): number => ctx.time.now();

    const events: WorldEvents = {
      kick(k, charge) {
        const seat = seats.get(k.id);
        if (!seat) return;
        seat.kickedAt = now();
        ctx.audio.sfx('kick', { ...note(seat), gain: 0.55 + 0.45 * charge });
        ctx.controller.buzz(seat.player, 'tap');
      },
      dash(k) {
        const seat = seats.get(k.id);
        if (seat) ctx.audio.sfx('whoosh', { ...note(seat), gain: 0.5 });
      },
      shove(k) {
        const seat = seats.get(k.id);
        if (!seat) return;
        seat.shovedAt = now();
        ctx.audio.sfx('push', { ...note(seat), gain: 0.7 });
        ctx.controller.buzz(seat.player, 'hit');
      },
      bounce(speed, post) {
        if (speed < 260) return;
        ctx.audio.sfx(post ? 'hit' : 'bounce', { gain: clamp(speed / 1600, 0.2, post ? 0.9 : 0.6) });
      },
      save(k) {
        const seat = seats.get(k.id);
        if (!seat || stage !== 'play') return;
        seat.saves += 1;
        ctx.hud.banner(`${seat.player.name} saves`, { player: seat.player, tone: 'good', ms: 1400 });
        ctx.audio.sfx('pickup', note(seat));
        ctx.controller.buzz(seat.player, 'win');
      },
      goal(into, by, own) {
        onGoal(into, by ? (seats.get(by.id) ?? null) : null, own);
      },
    };
    const world = new World(events);

    // --- Sides ---

    // Fresh: dealt in a shuffled order, so the sides differ every game. Back
    // from a refresh: as saved, with anyone who has left since gone.
    const ids = ctx.players.map((p) => p.id);
    const dealt: Sides = {};
    if (resume) {
      for (const id of ids) {
        const side = resume.sides[id];
        if (side) dealt[id] = side;
      }
      for (const id of ids) {
        if (dealt[id]) continue;
        const counts = sideCounts(dealt);
        dealt[id] = counts.left <= counts.right ? 'left' : 'right';
      }
      evenSides(dealt);
    } else {
      ctx.random.shuffle(ids).forEach((id, i) => {
        dealt[id] = i % 2 === 0 ? 'left' : 'right';
      });
    }
    for (const player of ctx.players) {
      const kicker = world.addKicker(player.id, dealt[player.id] ?? 'left', 0, 0);
      seats.set(player.id, {
        player,
        kicker,
        goals: resume?.goals[player.id] ?? 0,
        saves: resume?.saves[player.id] ?? 0,
        pickedAt: -1,
        homeX: 0,
        homeY: 0,
        fromX: 0,
        fromY: 0,
        kickedAt: -1e9,
        shovedAt: -1e9,
      });
    }

    /** Works out everyone's place for a kick-off, in seat order on each side. */
    const placeHomes = (): void => {
      for (const side of SIDES) {
        const list = onSide(side);
        const spots = lineUp(side, list.length);
        list.forEach((seat, i) => {
          seat.homeX = spots[i]!.x;
          seat.homeY = spots[i]!.y;
        });
      }
    };
    placeHomes();
    for (const seat of seats.values()) {
      seat.kicker.x = seat.homeX;
      seat.kicker.y = seat.homeY;
    }

    const sidesNow = (): Sides => Object.fromEntries(sorted().map((s) => [s.player.id, s.kicker.side]));
    const setSide = (seat: Seat, side: Side): void => {
      seat.kicker.side = side;
      seat.kicker.faceX = side === 'left' ? 1 : -1;
      seat.kicker.faceY = 0;
    };

    // --- Phones ---

    const scoreText = (): string => `${score.left} – ${score.right}`;

    const playScreen = (seat: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [
        { type: 'button', id: 'kick', label: 'Kick', icon: 'kick', chargeMs: CHARGE_MS },
        { type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', cooldownMs: DASH_COOLDOWN_MS },
      ],
      status: { type: 'status', id: 'state', title: scoreText(), text: SIDE_NAME[seat.kicker.side] },
    });

    /** Everyone else's side, as the avatars shown on each option. */
    const peerPicks = (seat: Seat): Record<string, PlayerId[]> => ({
      left: onSide('left').filter((s) => s !== seat).map((s) => s.player.id),
      right: onSide('right').filter((s) => s !== seat).map((s) => s.player.id),
    });
    const teamPart = (seat: Seat): ChoiceListPart => ({
      type: 'choice',
      id: 'team',
      options: [
        { id: 'left', label: 'Left', icon: 'arrow-left' },
        { id: 'right', label: 'Right', icon: 'arrow-right' },
      ],
      selected: [seat.kicker.side],
      peerPicks: peerPicks(seat),
      layout: 'grid',
    });
    const teamsScreen = (seat: Seat, left: number): FormScreen => ({
      template: 'form',
      prompt: { text: 'Your side' },
      timer: ctx.time.timerBar('clock', TEAMS_MS, left),
      content: teamPart(seat),
    });
    const endScreen = (seat: Seat): MessageScreen => {
      const side = seat.kicker.side;
      const status =
        winner === null
          ? { type: 'status' as const, id: 'state', title: 'Draw', text: scoreText() }
          : winner === side
            ? { type: 'status' as const, id: 'state', icon: 'trophy' as const, title: 'Win', text: scoreText(), tone: 'good' as const }
            : { type: 'status' as const, id: 'state', title: 'Beaten', text: scoreText(), tone: 'bad' as const };
      return { template: 'message', status };
    };

    const patchScore = (): void => {
      for (const seat of seats.values()) ctx.controller.patch(seat.player, 'state', { title: scoreText(), text: SIDE_NAME[seat.kicker.side] });
    };

    // Phones are ready to try out before GO.
    for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));

    const save = (phase: Saved['phase']): void => {
      const list = sorted();
      savedAt = now();
      ctx.checkpoint({
        phase,
        sides: sidesNow(),
        score: { ...score },
        leftMs: Math.max(0, Math.round(leftMs)),
        golden,
        goals: Object.fromEntries(list.map((s) => [s.player.id, s.goals])),
        saves: Object.fromEntries(list.map((s) => [s.player.id, s.saves])),
      });
    };

    const later = (ms: number, fn: () => void): void => {
      cancels.push(ctx.time.after(ms, () => {
        if (!dead) fn();
      }));
    };
    const cancelAll = (): void => {
      for (const cancel of cancels.splice(0)) cancel();
    };

    // --- Picking sides ---

    let teamsEndsAt = 0;
    let earlyEnd = false;

    const beginTeams = (): void => {
      stage = 'teams';
      stageAt = now();
      teamsEndsAt = stageAt + TEAMS_MS;
      save('teams');
      ctx.hud.timer({ endsAt: teamsEndsAt, totalMs: TEAMS_MS });
      for (const seat of seats.values()) ctx.controller.set(seat.player, teamsScreen(seat, TEAMS_MS));
      later(TEAMS_MS, endTeams);
    };

    /** Tells every phone who is on which side now. */
    const showPicks = (): void => {
      for (const seat of seats.values()) {
        ctx.controller.patch(seat.player, 'team', { selected: [seat.kicker.side], peerPicks: peerPicks(seat) });
      }
    };

    const checkAllPicked = (): void => {
      if (stage !== 'teams' || earlyEnd || seats.size === 0) return;
      if ([...seats.values()].every((s) => s.pickedAt >= 0)) {
        earlyEnd = true;
        later(TEAMS_EARLY_MS, endTeams);
        // The clocks on the TV and the phones jump to the early end.
        teamsEndsAt = now() + TEAMS_EARLY_MS;
        ctx.hud.timer({ endsAt: teamsEndsAt, totalMs: TEAMS_MS });
        const clock = ctx.time.timerBar('clock', TEAMS_MS, TEAMS_EARLY_MS);
        for (const seat of seats.values()) ctx.controller.patch(seat.player, 'clock', { endsAt: clock.endsAt, durationMs: clock.durationMs });
      }
    };

    const pickSide = (seat: Seat, side: Side): void => {
      if (stage !== 'teams') return;
      seat.pickedAt = now();
      if (seat.kicker.side !== side) {
        setSide(seat, side);
        placeHomes();
        ctx.audio.sfx('select', note(seat));
      }
      ctx.controller.buzz(seat.player, 'tap');
      showPicks();
      checkAllPicked();
    };

    /** Evens the sides out, then tells anyone moved. `moveFirst` lists who should move first. */
    const evenOut = (moveFirst: string[]): void => {
      const sides = sidesNow();
      const moved = evenSides(sides, moveFirst);
      for (const id of moved) {
        const seat = seats.get(id);
        if (!seat) continue;
        setSide(seat, sides[id]!);
        ctx.hud.banner(`${seat.player.name} swaps`, { player: seat.player, ms: 1800 });
        ctx.controller.buzz(seat.player, 'turn');
      }
      if (moved.length > 0) {
        placeHomes();
        if (stage === 'teams') showPicks();
        else if (stage !== 'over') patchScore();
      }
    };

    const endTeams = (): void => {
      if (stage !== 'teams') return;
      cancelAll();
      // Who moves first: anyone who never picked, then the latest pickers.
      const never = sorted().filter((s) => s.pickedAt < 0).reverse();
      const pickers = sorted().filter((s) => s.pickedAt >= 0).sort((a, b) => b.pickedAt - a.pickedAt);
      evenOut([...never, ...pickers].map((s) => s.player.id));
      kickOff();
    };

    // --- Kick-offs, goals and the clock ---

    const kickOff = (): void => {
      stage = 'kickoff';
      stageAt = now();
      if (endsAt !== null) leftMs = Math.max(0, endsAt - now());
      placeHomes();
      for (const seat of seats.values()) {
        seat.fromX = seat.kicker.x;
        seat.fromY = seat.kicker.y;
      }
      world.resetBall();
      world.live = false;
      save('play');
      // Only phones not on the gamepad yet get it. After a goal they already are, and a
      // fresh screen would drop a Kick still held through the break.
      for (const seat of seats.values()) {
        if (ctx.controller.get(seat.player)?.template === 'gamepad') continue;
        ctx.controller.set(seat.player, playScreen(seat));
      }
      patchScore();
      if (endsAt === null) {
        // The clock shows full until the first kick-off is played.
        ctx.hud.timer({ endsAt: now() + KICKOFF_MS + leftMs, totalMs: golden ? GOLDEN_MS : matchMs });
      }
      later(KICKOFF_MS, () => {
        if (stage !== 'kickoff') return;
        stage = 'play';
        stageAt = now();
        for (const seat of seats.values()) {
          seat.kicker.x = seat.homeX;
          seat.kicker.y = seat.homeY;
        }
        world.live = true;
        if (endsAt === null) {
          endsAt = now() + leftMs;
          ctx.hud.timer({ endsAt, totalMs: golden ? GOLDEN_MS : matchMs });
        }
        ctx.audio.sfx('countdown-go', { gain: 0.6 });
      });
    };

    const onGoal = (into: Side, scorer: Seat | null, own: boolean): void => {
      if (stage !== 'play') return;
      const scoring = otherSide(into);
      score[scoring] += 1;
      if (scorer && !own) scorer.goals += 1;
      stage = 'goal';
      stageAt = now();
      lastGoal = { into, at: now(), scorer };
      if (own && scorer) ctx.hud.banner('Own goal', { player: scorer.player, tone: 'bad' });
      else if (scorer) ctx.hud.banner(`${scorer.player.name} scores`, { player: scorer.player, tone: 'good' });
      else ctx.hud.banner('Goal', { tone: 'good' });
      ctx.audio.sfx('goal', scorer && !own ? note(scorer) : {});
      if (scorer && !own) ctx.controller.buzz(scorer.player, 'win');
      patchScore();
      later(GOAL_BREAK_MS, () => {
        if (stage !== 'goal') return;
        if (golden) finish(scoring);
        else if (endsAt !== null && now() >= endsAt) fullTime();
        else kickOff();
      });
    };

    /** The clock has run out. */
    const fullTime = (): void => {
      if (stage === 'over') return;
      if (golden) {
        finish(null);
        return;
      }
      if (score.left !== score.right) {
        finish(score.left > score.right ? 'left' : 'right');
        return;
      }
      // Level: the next goal wins. Play runs straight on, or kicks off after a goal.
      golden = true;
      leftMs = GOLDEN_MS;
      endsAt = now() + GOLDEN_MS;
      ctx.hud.timer({ endsAt, totalMs: GOLDEN_MS });
      ctx.hud.banner('Golden goal', { tone: 'warn' });
      ctx.audio.sfx('whoosh');
      if (!tense) {
        tense = true;
        ctx.audio.music('tense');
      }
      if (stage === 'play') save('play');
      else kickOff();
    };

    const finish = (side: Side | null): void => {
      if (stage === 'over') return;
      stage = 'over';
      stageAt = now();
      winner = side;
      world.live = false;
      cancelAll();
      ctx.hud.timer(null);
      ctx.hud.banner(side === null ? 'Draw' : 'Full time', side === null ? {} : { tone: 'good' });
      ctx.audio.sfx('round-end');
      for (const seat of seats.values()) {
        ctx.controller.set(seat.player, endScreen(seat));
        if (side !== null) ctx.controller.buzz(seat.player, seat.kicker.side === side ? 'win' : 'lose');
      }
      later(END_MS, () => ctx.end({ placements: placements(), awards: awards() }));
    };

    const placements = (): PlayerId[][] => {
      const all = sorted();
      if (winner === null) return all.length > 0 ? [all.map((s) => s.player.id)] : [];
      const groups = [onSide(winner), onSide(otherSide(winner))].map((list) => list.map((s) => s.player.id));
      return groups.filter((g) => g.length > 0);
    };

    const awards = (): Award[] => {
      const out: Award[] = [];
      const best = (key: 'goals' | 'saves'): Seat | undefined => sorted().sort((a, b) => b[key] - a[key])[0];
      const goals = best('goals');
      const saves = best('saves');
      if (goals && goals.goals > 0) out.push({ playerId: goals.player.id, title: 'Most goals', value: String(goals.goals) });
      if (saves && saves.saves > 0) out.push({ playerId: saves.player.id, title: 'Most saves', value: String(saves.saves) });
      return out;
    };

    // --- Input and players ---

    ctx.input.on('kick', 'down', (player) => {
      const seat = seats.get(player.id);
      if (seat && (stage === 'play' || stage === 'kickoff')) world.press(seat.kicker, now());
    });
    ctx.input.on('kick', 'up', (player, event) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      if (stage === 'play') world.release(seat.kicker, event.ms, now());
      else world.letGo(seat.kicker);
    });
    ctx.input.on('dash', 'down', (player) => {
      const seat = seats.get(player.id);
      if (seat && stage === 'play') world.dash(seat.kicker, now());
    });
    ctx.input.on('team', 'choose', (player, event) => {
      const seat = seats.get(player.id);
      const side = event.ids[0];
      if (seat && (side === 'left' || side === 'right')) pickSide(seat, side);
    });

    ctx.on('playerDisconnected', (player) => {
      const seat = seats.get(player.id);
      if (seat) world.letGo(seat.kicker);
    });

    ctx.on('playerLeft', (player) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      seats.delete(player.id);
      world.removeKicker(player.id);
      if (stage === 'over') return;
      // Keep the sides playable: move whoever is nearest the halfway line.
      const byHalfway = sorted().sort((a, b) => fromHalfway(a.kicker.x) - fromHalfway(b.kicker.x));
      evenOut(byHalfway.map((s) => s.player.id));
      placeHomes();
      if (stage === 'teams') {
        showPicks();
        checkAllPicked();
      }
    });

    // --- The frame ---

    const glide = (dt: number): void => {
      const k = 1 - Math.exp(-9 * dt);
      for (const seat of seats.values()) {
        seat.kicker.x += (seat.homeX - seat.kicker.x) * k;
        seat.kicker.y += (seat.homeY - seat.kicker.y) * k;
      }
    };

    return {
      start() {
        if (stage === 'kickoff') kickOff();
        else beginTeams();
      },

      update(dt) {
        const t = now();
        if (stage === 'teams') {
          glide(dt);
          return;
        }
        if (stage === 'kickoff') {
          const k = ease.inOutCubic(clamp((t - stageAt) / (KICKOFF_MS * 0.8), 0, 1));
          for (const seat of seats.values()) {
            seat.kicker.x = seat.fromX + (seat.homeX - seat.fromX) * k;
            seat.kicker.y = seat.fromY + (seat.homeY - seat.fromY) * k;
          }
          return;
        }
        for (const seat of seats.values()) {
          if (stage === 'over') {
            world.steer(seat.kicker, 0, 0);
            continue;
          }
          const stick = ctx.input.axis(seat.player, 'move');
          world.steer(seat.kicker, stick.x, stick.y);
        }
        world.step(dt, t);
        if (stage !== 'play' || endsAt === null) return;
        if (!tense && !golden && endsAt - t <= TENSE_MS) {
          tense = true;
          ctx.audio.music('tense');
        }
        if (t >= endsAt) {
          fullTime();
        } else if (t - savedAt >= SAVE_EVERY_MS) {
          // Picked up again from a kick-off, with the clock as it is now.
          leftMs = endsAt - t;
          save('play');
        }
      },

      render(g) {
        const th = ctx.theme;
        const t = now();
        g.fillStyle = th['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);

        const goalAge = lastGoal ? (t - lastGoal.at) / 1000 : Infinity;
        const flash = lastGoal && goalAge < 1.2 ? { side: lastGoal.into, k: 1 - goalAge / 1.2 } : null;
        drawPitch(g, th, flash);
        for (const side of SIDES) {
          const bulge = lastGoal && lastGoal.into === side && goalAge < 1.4 ? Math.sin(goalAge * 18) * (1 - goalAge / 1.4) : 0;
          drawGoal(g, th, side, bulge);
        }

        // Players and the ball, back to front.
        const ball = world.ball;
        const ballAlpha = stage === 'kickoff' ? clamp((t - stageAt) / 500, 0, 1) : 1;
        type Thing = { y: number; draw: () => void };
        const things: Thing[] = [];
        const list = sorted();
        for (const seat of list) {
          const k = seat.kicker;
          things.push({
            y: k.y,
            draw: () => {
              const charge = stage === 'play' ? world.charge(k, t) : 0;
              drawRing(g, th, k.x, k.y, k.side, charge, seat.player.color, seat.player.connected ? 1 : 0.6);
              if (t < k.dashUntil + 120) drawDash(g, th, k.x, k.y, k.dashX, k.dashY, clamp((k.dashUntil + 120 - t) / (DASH_MS + 120), 0, 1));
              const speed = Math.hypot(k.vx, k.vy);
              const bob = stage === 'play' || stage === 'goal' ? Math.sin(k.ran / 16) * Math.min(1, speed / 300) : 0;
              const celebrating = (stage === 'goal' && lastGoal && k.side !== lastGoal.into) || (stage === 'over' && winner === k.side);
              const sad = (stage === 'goal' && lastGoal && k.side === lastGoal.into) || (stage === 'over' && winner !== null && winner !== k.side);
              const expression = !seat.player.connected
                ? 'asleep'
                : celebrating
                  ? 'cheer'
                  : t - seat.shovedAt < 500 || sad
                    ? 'hit'
                    : t - seat.kickedAt < 350 || (seat.pickedAt >= 0 && stage === 'teams' && t - seat.pickedAt < 400)
                      ? 'happy'
                      : 'idle';
              const hop = celebrating ? Math.abs(Math.sin((t - stageAt) / 140 + seat.player.index)) * 16 : 0;
              const kick = clamp(1 - (t - seat.kickedAt) / 180, 0, 1);
              ctx.drawAvatar(g, seat.player, k.x, k.y - LIFT - Math.abs(bob) * 5 - hop, AVATAR_SIZE, {
                expression,
                flip: k.faceX < 0,
                scaleX: 1 + 0.1 * kick,
                scaleY: 1 - 0.1 * kick + 0.03 * bob,
                rotation: k.faceX * kick * 0.25,
              });
            },
          });
        }
        things.push({
          y: ball.y,
          draw: () => {
            g.globalAlpha = ballAlpha;
            drawBallShadow(g, th, ball.x, ball.y);
            g.globalAlpha = 1;
            drawBall(g, th, ball.x, ball.y, ball.vx, ball.vy, ball.rolled, ballAlpha);
          },
        });
        things.sort((a, b) => a.y - b.y);
        for (const thing of things) thing.draw();

        for (const b of world.bursts) drawBurst(g, th, b, t);
        if (lastGoal) {
          const scorer = lastGoal.scorer;
          drawGoalBurst(g, th, lastGoal.into, otherSide(lastGoal.into), scorer ? scorer.player.color : null, goalAge);
        }

        for (const seat of list) {
          ctx.hud.nameTag(g, seat.player, seat.kicker.x, seat.kicker.y - LIFT - AVATAR_SIZE * 0.66, { scale: 0.7 });
        }

        if (stage === 'teams') {
          const counts = sideCounts(sidesNow());
          drawScoreboard(g, th, counts.left, counts.right, 'teams', t, null);
        } else {
          const pop = lastGoal && stage === 'goal' ? { side: otherSide(lastGoal.into), at: lastGoal.at } : null;
          drawScoreboard(g, th, score.left, score.right, golden ? 'golden' : 'play', t, pop);
        }
      },

      destroy() {
        dead = true;
        cancelAll();
        seats.clear();
      },
    };
  },
});

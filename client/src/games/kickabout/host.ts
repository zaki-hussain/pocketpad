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
// phones, the clock, kick-offs, checkpoints and drawing. Picking sides saves the
// picks and its clock; play saves at every goal, every kick-off and every 10 s,
// so a host refresh kicks off again with the score and the clock as they were;
// the final whistle saves the result.

import type { ChoiceListPart, ControllerScreen, FormScreen, MessageScreen, StatusPanelPart } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, ease } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawBall, drawBallShadow, drawBurst, drawCallout, drawDash, drawGoal, drawGoalBurst, drawPitch, drawRing, drawScoreboard } from './art.ts';
import { manifest } from './manifest.ts';
import { evenSides, fromHalfway, lineUp, sideCounts } from './teams.ts';
import type { Sides } from './teams.ts';
import { CHARGE_MS, DASH_MS, PITCH, SIDES, World, otherSide } from './world.ts';
import type { Kicker, Side, WorldEvents } from './world.ts';

export interface Saved {
  /** `teams`: sides were being picked. `play`: kick off again. `over`: the final whistle has gone. */
  phase: 'teams' | 'play' | 'over';
  sides: Record<PlayerId, Side>;
  score: Record<Side, number>;
  /** Match clock left, ms. */
  leftMs: number;
  /** In golden goal: the next goal wins. */
  golden: boolean;
  goals: Record<PlayerId, number>;
  saves: Record<PlayerId, number>;
  /** While picking sides: time left to pick, and when each player last tapped and last changed side, in ms since picking began. */
  teamsLeftMs?: number;
  picked?: Record<PlayerId, number>;
  switched?: Record<PlayerId, number>;
  /** Once over: the winning side, or null for a draw. */
  winner?: Side | null;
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
/** While sides are picked, the picking clock is saved this often. */
const TEAMS_SAVE_MS = 2000;
/** How long a message under the scoreboard stays. */
const CALLOUT_MS = 1700;
const AVATAR_SIZE = 84;
/** The avatar stands this far above the middle of its ring. */
const LIFT = 24;
const TAG_SCALE = 0.76;

const SIDE_NAME: Record<Side, string> = { left: 'Left', right: 'Right' };

interface Seat {
  player: Player;
  kicker: Kicker;
  goals: number;
  saves: number;
  /** When they last tapped a side on the phone; null for never. */
  pickedAt: number | null;
  /** While sides are picked: when they swapped off the side they were dealt, null while on it. */
  switchedAt: number | null;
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
    let stage: Stage = resume?.phase === 'teams' || !resume ? 'teams' : 'kickoff';
    let stageAt = 0;
    let dead = false;
    let tense = false;
    let lastGoal: { into: Side; at: number; scorer: Seat | null } | null = null;
    /** When golden goal began, for the scoreboard's pop. */
    let goldenAt = -1e9;
    let winner: Side | null = resume?.winner ?? null;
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
        if (!seat) return;
        ctx.audio.sfx('whoosh', { ...note(seat), gain: 0.5 });
        if (ctx.controller.get(seat.player)?.template === 'gamepad') ctx.controller.patch(seat.player, 'dash', dashLock(seat));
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
        say(`${seat.player.name} saves`, { player: seat.player, tone: 'good', ms: 1400 });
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
    // from a refresh: as saved, with anyone who has left since gone, and evened
    // out again unless sides were still being picked.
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
      if (resume.phase !== 'teams') evenSides(dealt);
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
        pickedAt: null,
        switchedAt: null,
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

    /** The score as one player sees it: their side's goals first. */
    const scoreText = (seat: Seat): string => `${score[seat.kicker.side]} – ${score[otherSide(seat.kicker.side)]}`;
    /** The phone's strip: an arrow the way they attack, the score their side first, coloured by who leads. */
    const statusOf = (seat: Seat): Omit<StatusPanelPart, 'type' | 'id'> => {
      const mine = score[seat.kicker.side];
      const theirs = score[otherSide(seat.kicker.side)];
      return {
        icon: seat.kicker.side === 'left' ? 'arrow-right' : 'arrow-left',
        title: scoreText(seat),
        text: SIDE_NAME[seat.kicker.side],
        tone: mine > theirs ? 'good' : mine < theirs ? 'bad' : 'neutral',
      };
    };

    /**
     * Dash's lock on the phone, on the server clock: until the game's own cooldown
     * ends. Only the game starts it (no `cooldownMs`, which the phone would start
     * on every press), so a press the game ignored never locks the button. A lock
     * that has already ended still shows the empty ring.
     */
    const dashLock = (seat: Seat): { cooldownUntil: number } => ({
      cooldownUntil: ctx.time.serverNow() + Math.max(0, seat.kicker.dashReadyAt - now()),
    });

    /** The pad. Before GO on a fresh game the sides are not settled yet, so it shows no side. */
    const playScreen = (seat: Seat, withStatus = true): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [
        { type: 'button', id: 'kick', label: 'Kick', icon: 'kick', chargeMs: CHARGE_MS },
        { type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', ...dashLock(seat) },
      ],
      ...(withStatus ? { status: { type: 'status' as const, id: 'state', ...statusOf(seat) } } : {}),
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
          ? { type: 'status' as const, id: 'state', title: 'Draw', text: scoreText(seat) }
          : winner === side
            ? { type: 'status' as const, id: 'state', icon: 'trophy' as const, title: 'Win', text: scoreText(seat), tone: 'good' as const }
            : { type: 'status' as const, id: 'state', title: 'Beaten', text: scoreText(seat), tone: 'bad' as const };
      return { template: 'message', status };
    };

    const patchScore = (): void => {
      for (const seat of seats.values()) ctx.controller.patch(seat.player, 'state', statusOf(seat));
    };

    // Phones are ready to try out before GO. A fresh game deals its sides again
    // whenever the host changes an option, so the pad names no side until GO.
    // Back from a refresh after the final whistle, they keep the result.
    for (const seat of seats.values()) {
      ctx.controller.set(seat.player, resume?.phase === 'over' ? endScreen(seat) : playScreen(seat, resume !== undefined));
    }

    // --- Messages under the scoreboard ---
    // A short pill between the scoreboard and the pitch, one at a time, so the
    // play area stays clear (the HUD's banners would sit over the top of the pitch).

    interface Callout {
      text: string;
      player: Player | null;
      tone: 'good' | 'bad' | 'warn' | 'neutral';
      ms: number;
      /** When it went up, once it is showing. */
      from: number;
    }
    const callouts: Callout[] = [];
    const say = (text: string, options: { player?: Player | null; tone?: Callout['tone']; ms?: number } = {}): void => {
      // Anything still waiting is old news by now.
      callouts.splice(1);
      callouts.push({ text, player: options.player ?? null, tone: options.tone ?? 'neutral', ms: options.ms ?? CALLOUT_MS, from: -1 });
    };
    /** The message showing now, if any, with how far through it is. */
    const callout = (t: number): Callout | null => {
      while (callouts.length > 0) {
        const head = callouts[0]!;
        if (head.from < 0) head.from = t;
        // A newer one waiting cuts the current one short, after a moment to read it.
        const until = callouts.length > 1 ? Math.min(head.from + head.ms, head.from + 900) : head.from + head.ms;
        if (t < until) return head;
        callouts.shift();
      }
      return null;
    };

    // --- Checkpoints ---

    const save = (phase: Saved['phase']): void => {
      const list = sorted();
      savedAt = now();
      const state: Saved = {
        phase,
        sides: sidesNow(),
        score: { ...score },
        leftMs: Math.max(0, Math.round(leftMs)),
        golden,
        goals: Object.fromEntries(list.map((s) => [s.player.id, s.goals])),
        saves: Object.fromEntries(list.map((s) => [s.player.id, s.saves])),
      };
      if (phase === 'teams') {
        state.teamsLeftMs = Math.max(0, Math.round(teamsEndsAt - now()));
        state.picked = Object.fromEntries(list.flatMap((s) => (s.pickedAt === null ? [] : [[s.player.id, Math.round(s.pickedAt - stageAt)]])));
        state.switched = Object.fromEntries(list.flatMap((s) => (s.switchedAt === null ? [] : [[s.player.id, Math.round(s.switchedAt - stageAt)]])));
      }
      if (phase === 'over') state.winner = winner;
      ctx.checkpoint(state);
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
    // Each phone shows the side its player is on, ticked, and the faces on each
    // side. The ticked side is their pick, tapped or dealt: a tap on the other
    // side swaps, a tap on their own says they are ready. When everyone has
    // tapped, or the time is up, the sides are evened out: those who swapped go
    // back first, the latest swap first; only then anyone else, from the last seat.

    let teamsEndsAt = 0;
    let earlyEnd = false;

    const beginTeams = (): void => {
      stage = 'teams';
      // Back from a refresh: the picks and the time left, as saved.
      const left = resume?.phase === 'teams' ? Math.max(TEAMS_EARLY_MS, Math.min(TEAMS_MS, resume.teamsLeftMs ?? TEAMS_MS)) : TEAMS_MS;
      stageAt = now() - (TEAMS_MS - left);
      teamsEndsAt = now() + left;
      if (resume?.phase === 'teams') {
        for (const seat of seats.values()) {
          const picked = resume.picked?.[seat.player.id];
          const switched = resume.switched?.[seat.player.id];
          if (picked !== undefined) seat.pickedAt = stageAt + picked;
          if (switched !== undefined) seat.switchedAt = stageAt + switched;
        }
      }
      save('teams');
      ctx.hud.timer({ endsAt: teamsEndsAt, totalMs: TEAMS_MS });
      for (const seat of seats.values()) ctx.controller.set(seat.player, teamsScreen(seat, left));
      later(left, endTeams);
      checkAllPicked();
    };

    /** Tells every phone who is on which side now. */
    const showPicks = (): void => {
      for (const seat of seats.values()) {
        ctx.controller.patch(seat.player, 'team', { selected: [seat.kicker.side], peerPicks: peerPicks(seat) });
      }
    };

    const checkAllPicked = (): void => {
      if (stage !== 'teams' || earlyEnd || seats.size === 0) return;
      if ([...seats.values()].every((s) => s.pickedAt !== null)) {
        earlyEnd = true;
        const left = Math.min(TEAMS_EARLY_MS, Math.max(0, teamsEndsAt - now()));
        later(left, endTeams);
        // The clocks on the TV and the phones jump to the early end.
        teamsEndsAt = now() + left;
        ctx.hud.timer({ endsAt: teamsEndsAt, totalMs: TEAMS_MS });
        const clock = ctx.time.timerBar('clock', TEAMS_MS, left);
        for (const seat of seats.values()) ctx.controller.patch(seat.player, 'clock', { endsAt: clock.endsAt, durationMs: clock.durationMs });
      }
    };

    const pickSide = (seat: Seat, side: Side): void => {
      if (stage !== 'teams') return;
      seat.pickedAt = now();
      if (seat.kicker.side !== side) {
        // Off the side dealt (or back on it).
        seat.switchedAt = seat.switchedAt === null ? now() : null;
        setSide(seat, side);
        placeHomes();
        ctx.audio.sfx('select', note(seat));
      }
      ctx.controller.buzz(seat.player, 'tap');
      showPicks();
      checkAllPicked();
      save('teams');
    };

    /** Evens the sides out, then tells anyone moved. `moveFirst` lists who should move first. */
    const evenOut = (moveFirst: string[]): void => {
      const sides = sidesNow();
      const moved = evenSides(sides, moveFirst);
      const names: Seat[] = [];
      for (const id of moved) {
        const seat = seats.get(id);
        if (!seat) continue;
        setSide(seat, sides[id]!);
        names.push(seat);
        ctx.controller.buzz(seat.player, 'turn');
      }
      if (names.length === 1) say(`${names[0]!.player.name} swaps`, { player: names[0]!.player });
      else if (names.length === 2) say(`${names[0]!.player.name} and ${names[1]!.player.name} swap`);
      else if (names.length > 2) say(`${names.length} players swap`);
      if (moved.length > 0) {
        placeHomes();
        if (stage === 'teams') showPicks();
        else if (stage !== 'over') patchScore();
      }
    };

    const endTeams = (): void => {
      if (stage !== 'teams') return;
      cancelAll();
      // Who moves first: those who swapped, the latest first; then the rest, from the last seat.
      const all = sorted();
      const swapped = all.filter((s) => s.switchedAt !== null).sort((a, b) => b.switchedAt! - a.switchedAt!);
      const stayed = all.filter((s) => s.switchedAt === null).reverse();
      evenOut([...swapped, ...stayed].map((s) => s.player.id));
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
      if (own && scorer) say('Own goal', { player: scorer.player, tone: 'bad', ms: 2200 });
      else if (scorer) say(`${scorer.player.name} scores`, { player: scorer.player, tone: 'good', ms: 2200 });
      else say('Goal', { tone: 'good', ms: 2200 });
      ctx.audio.sfx('goal', scorer && !own ? note(scorer) : {});
      if (scorer && !own) ctx.controller.buzz(scorer.player, 'win');
      patchScore();
      // Saved at once, so a refresh in the break keeps the goal.
      if (golden) {
        winner = scoring;
        save('over');
      } else {
        // The clock runs on through the break: saved as it will be at the next kick-off.
        if (endsAt !== null) leftMs = Math.max(0, endsAt - now() - GOAL_BREAK_MS);
        save('play');
      }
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
      goldenAt = now();
      leftMs = GOLDEN_MS;
      endsAt = now() + GOLDEN_MS;
      ctx.hud.timer({ endsAt, totalMs: GOLDEN_MS });
      // The scoreboard itself turns to "Golden goal", with a pop.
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
      save('over');
      ctx.hud.timer(null);
      say(side === null ? 'Draw' : 'Full time', { tone: side === null ? 'neutral' : 'good', ms: END_MS + 1000 });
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

    // A kick's power is the charge the game saw build, never the phone's hold time:
    // a pause, a goal break or a shove clears it, and `holdKicks` starts it again
    // from nothing while Kick stays down.
    ctx.input.on('kick', 'down', (player) => {
      const seat = seats.get(player.id);
      if (seat && stage === 'play') world.press(seat.kicker, now());
    });
    ctx.input.on('kick', 'up', (player) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      if (stage === 'play') world.release(seat.kicker, now());
      else world.letGo(seat.kicker);
    });

    /** Matches each charge to whether Kick is down on the phone now. */
    const holdKicks = (t: number): void => {
      for (const seat of seats.values()) {
        const k = seat.kicker;
        const held = stage === 'play' && seat.player.connected && ctx.input.held(seat.player, 'kick');
        if (!held) {
          if (k.chargeFrom !== null) world.letGo(k);
        } else if (k.chargeFrom === null && t >= k.shovedUntil) {
          world.press(k, t);
        }
      }
    };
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

    // Name tags sit over the heads, nudged apart where players bunch up, and
    // under the feet of anyone up against the top boards (the scoreboard and the
    // clock live above them). Each tag eases to its place, so they never jump.
    const tagDy = new Map<PlayerId, number>();
    let lastFrame = 0;
    const frameDt = (t: number): number => {
      const dt = clamp((t - lastFrame) / 1000, 0, 0.1);
      lastFrame = t;
      return dt;
    };
    const drawTags = (g: CanvasRenderingContext2D, list: Seat[], dt: number): void => {
      const th = ctx.theme;
      const size = 28 * TAG_SCALE;
      const h = size * 1.5;
      g.save();
      g.font = `${th['weight-display']} ${size}px ${th['font-display']}`;
      const above = LIFT + AVATAR_SIZE * 0.66;
      const below = 44;
      const tags = list.map((seat) => {
        const k = seat.kicker;
        const over = k.y - above;
        const y = over - h / 2 < PITCH.y - 4 ? k.y + below : over;
        return { seat, x: k.x, y, w: g.measureText(seat.player.name).width + size * 1.1 };
      });
      g.restore();
      // Push overlapping tags apart, a few rounds; the higher one goes up, but
      // never above the boards, into the strip under the scoreboard.
      const top = PITCH.y - 4 + h / 2;
      for (let round = 0; round < 6; round++) {
        let moved = false;
        for (let i = 0; i < tags.length; i++) {
          for (let j = i + 1; j < tags.length; j++) {
            const a = tags[i]!;
            const b = tags[j]!;
            if (Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + 4) continue;
            const gap = h + 3 - Math.abs(a.y - b.y);
            if (gap <= 0) continue;
            const up = a.y < b.y || (a.y === b.y && a.seat.kicker.y <= b.seat.kicker.y) ? a : b;
            const down = up === a ? b : a;
            const rise = Math.min(gap / 2, Math.max(0, up.y - top));
            up.y -= rise;
            down.y += gap - rise;
            moved = true;
          }
        }
        if (!moved) break;
      }
      const ease = 1 - Math.exp(-14 * dt);
      for (const tag of tags) {
        const id = tag.seat.player.id;
        const want = tag.y - tag.seat.kicker.y;
        const had = tagDy.get(id);
        // A tag flipping above or below the player jumps; small nudges ease.
        const dy = had === undefined || Math.abs(want - had) > 60 ? want : had + (want - had) * ease;
        tagDy.set(id, dy);
        ctx.hud.nameTag(g, tag.seat.player, tag.x, tag.seat.kicker.y + dy, { scale: TAG_SCALE });
      }
    };

    const glide = (dt: number): void => {
      const k = 1 - Math.exp(-9 * dt);
      for (const seat of seats.values()) {
        seat.kicker.x += (seat.homeX - seat.kicker.x) * k;
        seat.kicker.y += (seat.homeY - seat.kicker.y) * k;
      }
    };

    return {
      start() {
        if (resume?.phase === 'over') finish(resume.winner ?? null);
        else if (resume?.phase === 'play' && resume.leftMs <= 0) fullTime();
        else if (stage === 'kickoff') kickOff();
        else beginTeams();
      },

      paused(paused) {
        if (!paused && !dead) holdKicks(now());
      },

      update(dt) {
        const t = now();
        if (stage === 'teams') {
          glide(dt);
          // The picks are saved as they come; the clock now and then.
          if (t - savedAt >= TEAMS_SAVE_MS) save('teams');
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
          // Read as a press since the last step, so a press made while the game
          // stood still (paused, or the host away) dashes on the resume.
          if (stage === 'play' && ctx.input.pressed(seat.player, 'dash')) world.dash(seat.kicker, t);
        }
        holdKicks(t);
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
                    : t - seat.kickedAt < 350 || (seat.pickedAt !== null && stage === 'teams' && t - seat.pickedAt < 400)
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

        drawTags(g, list, frameDt(t));

        const said = callout(t);
        if (stage === 'teams') {
          const counts = sideCounts(sidesNow());
          drawScoreboard(g, th, counts.left, counts.right, 'teams', t, null);
        } else {
          const pop = lastGoal && stage === 'goal' ? { side: otherSide(lastGoal.into), at: lastGoal.at } : null;
          drawScoreboard(g, th, score.left, score.right, golden ? 'golden' : 'play', t, pop, said ? null : t - goldenAt);
        }
        if (said) drawCallout(g, th, said.text, said.player?.color ?? null, said.tone, t - said.from, said.ms);
      },

      destroy() {
        dead = true;
        cancelAll();
        seats.clear();
      },
    };
  },
});

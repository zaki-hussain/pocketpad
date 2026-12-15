// Tug of War (PLAN 6.12): two teams on one rope over a mud pit. Everyone taps
// their phone in time with a drum; the rules in rules.ts judge each player on
// the gaps between their own taps, so steady beats strong and mashing tires
// you out. A round ends when the marker crosses a team's line, or after 45
// seconds with the team ahead taking it. Best of three; the beat gets a little
// faster each round.
//
// The beat is kept on the game clock. Phones get it as a tap-zone `beat` on
// the server clock (ctx.time.beat), sent afresh at every round, after a pause,
// and whenever the two clocks drift apart (a host tab that stalls).
//
// Each round starts from a checkpoint, and so does the break after it: a host
// refresh replays the current round with the round wins kept, after its card.
//
// Where everyone stands, and their name tags, is worked out in layout.ts.

import type { AvatarExpression } from '../../../../shared/avatar.ts';
import type { ControllerScreen, StatusPanelPart, Tone } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  BEAT_Y,
  CENTRE_X,
  DRUM_R,
  GROUND_Y,
  LINE_DIST,
  MUD_DROP,
  PANEL_Y,
  PIT_HALF,
  drawBeatTrack,
  drawDrum,
  drawField,
  drawHands,
  drawLine,
  drawMarker,
  drawMud,
  drawRope,
  drawRoundPanel,
  drawSparkle,
  drawSplash,
  drawSweat,
} from './art.ts';
import { HEAVE_TO, TAG_FONT, avatarSize, frontGap, planTags, sinkDepth, spacing as teamSpacing, standX, tagWidth, tagX, tagY } from './layout.ts';
import type { TagSpot } from './layout.ts';
import { manifest } from './manifest.ts';
import { MAX_ROUNDS, ROUND_MS, Rope, TEAMS, WINS_NEEDED, awards, balanceTeams, matchOver, placements, rebalance, tempoFor } from './rules.ts';
import type { Feel, Puller, Team, Wins } from './rules.ts';

export interface Saved {
  /** The round to play, from 1. */
  round: number;
  wins: Wins;
  teams: Record<PlayerId, Team>;
  /** Taps, judged taps and the sum of their quality, for the awards. */
  stats: Record<PlayerId, [number, number, number]>;
}

// ---------------------------------------------------------------------------
// Tuning. Stage pixels and milliseconds.
// ---------------------------------------------------------------------------

/** After a round: the winners' victory heave, then the next round's card. */
export const BREAK_MS = 3000;
/** The phones' beat is sent again when it has drifted this far from the TV's. */
export const DRIFT_MS = 40;
/** At GO and after a pause, when it is this far out. */
const SETTLE_MS = 4;

/** Words on the phone for how the player is pulling. */
const MOOD_WORDS: Record<Feel | 'tired' | 'idle', { text: string | null; tone: Tone }> = {
  start: { text: null, tone: 'neutral' },
  idle: { text: null, tone: 'neutral' },
  beat: { text: 'On beat', tone: 'good' },
  fast: { text: 'Too fast', tone: 'warn' },
  slow: { text: 'Too slow', tone: 'warn' },
  uneven: { text: 'Keep steady', tone: 'warn' },
  tired: { text: 'Tired', tone: 'bad' },
};

const SIDE_NAME: Record<Team, string> = { 1: 'Left', 2: 'Right' };
const TEAM_TOKEN = { 1: 'team-1', 2: 'team-2' } as const;

/** The card before a round: its number, and word that the beat is faster than the last. */
export function roundCard(round: number): [string, { subtitle?: string }] {
  return [`Round ${round}`, round > 1 && tempoFor(round) < tempoFor(round - 1) ? { subtitle: 'Faster beat' } : {}];
}

/** How each player looks on the TV, kept between frames. */
interface View {
  player: Player;
  /** Shown position across the stage; it follows the rope. */
  x: number;
  /** The last tap, for the tug and squash. */
  tugAt: number;
  tugBy: number;
  /** The last tap on the beat, for a sparkle. */
  sparkleAt: number;
  inPit: boolean;
  /** What the phone's status says now. */
  mood: Feel | 'tired' | 'idle';
  /** The team they pulled for in the last round, for its result: they may have swapped sides since. */
  roundTeam: Team;
  /** Their name tag's width at scale 1, measured at the last frame. */
  tagWidth: number;
}

interface Blob {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  born: number;
}

type Stage = 'ready' | 'pulling' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const wins: Wins = { 1: resume?.wins[1] ?? 0, 2: resume?.wins[2] ?? 0 };
    const rope = new Rope(tempoFor(round));
    const views = new Map<PlayerId, View>();
    /** Seat order: who moves first when the teams need evening up is the last in it. */
    const order = (): PlayerId[] => [...rope.pullers.keys()].sort((a, b) => (ctx.player(a)?.index ?? 0) - (ctx.player(b)?.index ?? 0));

    // Teams: drawn at random and balanced, or as they were before a refresh.
    const ids = ctx.players.map((p) => p.id);
    const teams = balanceTeams(ids, ctx.random);
    if (resume) {
      const sizes = { 1: 0, 2: 0 };
      for (const id of ids) {
        const team = resume.teams[id];
        if (team === 1 || team === 2) {
          teams.set(id, team);
          sizes[team] += 1;
        } else teams.delete(id);
      }
      for (const id of ids) {
        if (teams.has(id)) continue;
        const team: Team = sizes[1] <= sizes[2] ? 1 : 2;
        teams.set(id, team);
        sizes[team] += 1;
      }
    }
    rebalance(teams, ids);
    for (const player of ctx.players) {
      const puller = rope.add(player.id, teams.get(player.id)!);
      const saved = resume?.stats[player.id];
      if (saved) [puller.taps, puller.judged, puller.qualitySum] = saved;
      puller.active = player.connected;
      views.set(player.id, { player, x: CENTRE_X, tugAt: -1e9, tugBy: 0, sparkleAt: -1e9, inPit: false, mood: 'idle', roundTeam: puller.team, tagWidth: 0 });
    }

    let stage: Stage = 'ready';
    let dead = false;
    let roundStart = 0;
    let lastBeatAt = -1e9;
    let nextBeatAt = 0;
    let beats = 0;
    /** Server time minus game time when the phones' beat was last sent. */
    let beatOffset = 0;
    /** Check the phones' beat against the TV's at the next step: after GO and after a pause. */
    let beatCheck = false;
    let driftCheckAt = 0;
    let winner: Team | 0 = 0;
    let endedAt = 0;
    let heaveFrom = 0;
    let popAt = -1e9;
    let stir = 0;
    let blobs: Blob[] = [];

    const sortedPullers = (): Puller[] => order().map((id) => rope.pullers.get(id)!);
    const teamOf = (team: Team): Puller[] => sortedPullers().filter((p) => p.team === team);

    // --- Phones ---

    /** The beat as the phones count it: the next TV beat, on the server clock. */
    const phoneBeat = (): { at: number; everyMs: number } => {
      const until = stage === 'pulling' ? Math.max(0, nextBeatAt - ctx.time.now()) : 0;
      const beat = ctx.time.beat(rope.periodMs, until);
      beatOffset = beat.at - (ctx.time.now() + until);
      return beat;
    };

    const pullStatus = (p: Puller): StatusPanelPart => {
      const words = MOOD_WORDS[views.get(p.id)?.mood ?? 'idle'];
      return {
        type: 'status',
        id: 'state',
        icon: 'crown',
        pips: { filled: wins[p.team], total: WINS_NEEDED },
        ...(words.text ? { text: words.text } : {}),
        tone: words.tone,
      };
    };

    const pullScreen = (p: Puller, beat: { at: number; everyMs: number }): ControllerScreen => ({
      template: 'tap',
      zone: { type: 'tap', id: 'pull', label: 'Pull', team: p.team, beat },
      status: pullStatus(p),
    });

    /** The round's result, for the team they pulled for in it. */
    const resultScreen = (p: Puller): ControllerScreen => {
      const team = views.get(p.id)?.roundTeam ?? p.team;
      const pips = { filled: wins[team], total: WINS_NEEDED };
      if (winner === 0) return { template: 'message', status: { type: 'status', id: 'state', title: 'Draw', pips, tone: 'neutral' } };
      if (winner === team) return { template: 'message', status: { type: 'status', id: 'state', icon: 'crown', title: 'Round won', pips, tone: 'good' } };
      return { template: 'message', status: { type: 'status', id: 'state', title: 'Round lost', pips, tone: 'bad' } };
    };

    const giveControllers = (): void => {
      const beat = phoneBeat();
      for (const p of rope.pullers.values()) ctx.controller.set(p.id, pullScreen(p, beat));
    };

    /** Sends the beat again, lined up with the TV's: after a pause, or when the clocks drift. */
    const resendBeat = (): void => {
      if (stage !== 'pulling') return;
      const beat = phoneBeat();
      ctx.controller.patch([...rope.pullers.keys()], 'pull', { beat });
    };

    const save = (nextRound: number): void => {
      ctx.checkpoint({
        round: nextRound,
        wins: { ...wins },
        teams: Object.fromEntries([...rope.pullers.values()].map((p) => [p.id, p.team])),
        stats: Object.fromEntries([...rope.pullers.values()].map((p) => [p.id, [p.taps, p.judged, p.qualitySum]])),
      });
    };

    // --- Rounds ---

    const placeViews = (): void => {
      for (const view of views.values()) view.x = targetX(view.player.id);
    };

    const beginRound = (): void => {
      rope.resetRound(tempoFor(round));
      stage = 'pulling';
      winner = 0;
      roundStart = ctx.time.now();
      // The first beat lands one period in, so the dots have somewhere to come from.
      nextBeatAt = roundStart + rope.periodMs;
      lastBeatAt = -1e9;
      beats = 0;
      driftCheckAt = roundStart + 1000;
      beatCheck = true;
      blobs = [];
      for (const view of views.values()) {
        view.mood = 'idle';
        view.inPit = false;
        view.tugAt = -1e9;
        view.sparkleAt = -1e9;
      }
      placeViews();
      save(round);
      giveControllers();
      ctx.hud.timer({ endsAt: roundStart + ROUND_MS, totalMs: ROUND_MS });
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const teamMap = new Map([...rope.pullers.values()].map((p) => [p.id, p.team] as const));
      ctx.end({
        placements: placements(teamMap, wins, order()),
        awards: awards([...rope.pullers.values()].map((p) => ({ id: p.id, taps: p.taps, judged: p.judged, qualitySum: p.qualitySum }))),
      });
    };

    const finishRound = (team: Team | 0): void => {
      if (stage !== 'pulling') return;
      stage = 'break';
      winner = team;
      endedAt = ctx.time.now();
      heaveFrom = rope.marker;
      if (team !== 0) {
        wins[team] += 1;
        popAt = endedAt;
      }
      ctx.hud.timer(null);
      for (const view of views.values()) view.roundTeam = rope.pullers.get(view.player.id)?.team ?? view.roundTeam;
      for (const p of rope.pullers.values()) {
        ctx.controller.set(p.id, resultScreen(p));
        if (team !== 0) ctx.controller.buzz(p.id, p.team === team ? 'win' : 'lose');
      }
      ctx.audio.sfx('round-end');
      ctx.hud.banner(team === 0 ? 'Draw' : `${SIDE_NAME[team]} wins`, { tone: team === 0 ? 'neutral' : 'good' });
      const over = matchOver(wins, round);
      // A refresh during the break goes on to the next round with this one counted.
      save(round + 1);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (over) {
          finishGame();
          return;
        }
        round += 1;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(...roundCard(round)).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    // --- Input and players ---

    ctx.input.on('pull', 'down', (player) => {
      if (stage !== 'pulling') return;
      const now = ctx.time.now();
      const judgement = rope.tap(player.id, now);
      const view = views.get(player.id);
      const puller = rope.pullers.get(player.id);
      if (!judgement || !view || !puller) return;
      view.tugAt = now;
      view.tugBy = judgement.quality * puller.stamina;
      if (judgement.feel === 'beat') view.sparkleAt = now;
    });

    ctx.on('playerLeft', (player) => {
      rope.remove(player.id);
      views.delete(player.id);
      // Even the teams up again: someone from the bigger side swaps over.
      const map = new Map([...rope.pullers.values()].map((p) => [p.id, p.team] as const));
      for (const id of rebalance(map, order())) {
        const puller = rope.pullers.get(id)!;
        puller.team = map.get(id)!;
        puller.breakRun();
        const who = ctx.player(id);
        if (who) ctx.hud.banner(`${who.name} swaps sides`, { player: who });
        // Before GO and mid-round the phone turns the new team's colour at once. In a break it
        // keeps the result of the team it pulled for, and gets the new colour with the next round.
        if (stage === 'ready' || stage === 'pulling') ctx.controller.set(id, pullScreen(puller, phoneBeat()));
        ctx.controller.buzz(id, 'turn');
      }
    });

    ctx.on('playerDisconnected', (player) => rope.setActive(player.id, false));
    ctx.on('playerReconnected', (player) => rope.setActive(player.id, true));

    // Phones get their controller now, so they can practise on the beat before GO.
    giveControllers();

    // --- Layout ---

    const perTeam = (): number => Math.max(1, ...TEAMS.map((team) => teamOf(team).length));
    const size = (): number => avatarSize(perTeam());
    /** Half the widest back player's tag, so it too stays inside the safe area. */
    const backTag = (): number =>
      Math.max(
        0,
        ...TEAMS.map((team) => {
          const back = teamOf(team).at(-1);
          return back ? (views.get(back.id)?.tagWidth ?? 0) / 2 : 0;
        }),
      );
    const spacing = (): number => teamSpacing(perTeam(), ctx.stage.safe, backTag());
    const ropeY = (): number => GROUND_Y - size() * 0.33;

    /** Where the marker is drawn: the rope's, or the victory heave after a round. */
    const markerAt = (): number => {
      if (stage !== 'break' && stage !== 'over') return rope.marker;
      if (winner === 0) return rope.marker;
      const k = clamp((ctx.time.now() - endedAt) / 900, 0, 1);
      const eased = 1 - (1 - k) * (1 - k);
      const to = winner === 1 ? -HEAVE_TO : HEAVE_TO;
      return heaveFrom + (to - heaveFrom) * eased;
    };

    function targetX(id: PlayerId): number {
      const puller = rope.pullers.get(id);
      if (!puller) return CENTRE_X;
      const rank = teamOf(puller.team).indexOf(puller);
      return standX(puller.team, rank, markerAt(), size(), spacing());
    }

    /** How deep a player at `x` has sunk into the mud, 0..1. */
    const sunk = (x: number): number => clamp((PIT_HALF - 12 - Math.abs(x - CENTRE_X)) / 46, 0, 1);

    const splash = (x: number, big: boolean): void => {
      const now = ctx.time.now();
      const n = big ? 12 : 6;
      for (let i = 0; i < n; i++) {
        blobs.push({
          x: x + ctx.random.float(-30, 30),
          y: GROUND_Y + MUD_DROP,
          vx: ctx.random.float(-260, 260),
          vy: -ctx.random.float(big ? 380 : 240, big ? 780 : 520),
          r: ctx.random.float(6, big ? 16 : 11),
          born: now,
        });
      }
      stir = 1;
    };

    // --- The frame ---

    return {
      start() {
        // The drum is the music: a loop at its own tempo would only confuse the beat.
        ctx.audio.music(null);
        if (matchOver(wins, round - 1) || round > MAX_ROUNDS) {
          finishGame();
          return;
        }
        if (resume && round > 1) {
          // Back from a refresh into a later round (or the break before it): its card first, as between rounds.
          void ctx.hud.interstitial(...roundCard(round)).then(() => {
            if (!dead && stage === 'ready') beginRound();
          });
          return;
        }
        beginRound();
      },

      paused(isPaused) {
        if (isPaused) {
          // The clock stops; a gap across the pause means nothing.
          rope.breakRuns();
          return;
        }
        // Phones count beats on the server clock, which ran on: line them up again at the
        // first step, once the game clock is moving (the loop's first frame only finds its feet).
        beatCheck = true;
      },

      update(dt) {
        if (stage === 'over') return;
        const now = ctx.time.now();

        if (stage === 'pulling') {
          // A hair of slack: sixty steps a second do not add up to whole milliseconds exactly.
          while (now + 0.5 >= nextBeatAt) {
            lastBeatAt = nextBeatAt;
            nextBeatAt += rope.periodMs;
            ctx.audio.sfx('kick', { gain: beats % 4 === 0 ? 1 : 0.72 });
            beats += 1;
          }
          if (beatCheck || now >= driftCheckAt) {
            const offset = ctx.time.beat(rope.periodMs, 0).at - now;
            if (Math.abs(offset - beatOffset) > (beatCheck ? SETTLE_MS : DRIFT_MS)) resendBeat();
            beatCheck = false;
            driftCheckAt = now + 1000;
          }
          const crossed = rope.step(dt);
          // Tell each phone how it is pulling, when that changes.
          for (const puller of rope.pullers.values()) {
            const view = views.get(puller.id);
            if (!view) continue;
            const mood = puller.mood(now, rope.periodMs);
            if (mood === view.mood) continue;
            view.mood = mood;
            const words = MOOD_WORDS[mood];
            ctx.controller.patch(puller.id, 'state', { text: words.text, tone: words.tone });
          }
          if (crossed !== null) finishRound(crossed);
          else if (now - roundStart >= ROUND_MS) finishRound(rope.leader());
        } else {
          for (const p of rope.pullers.values()) p.step(dt);
        }

        // Everyone follows the rope; somebody who changed sides walks over.
        for (const view of views.values()) {
          const target = targetX(view.player.id);
          view.x += (target - view.x) * (1 - Math.exp(-12 * dt));
          const inPit = sunk(view.x) > 0.25;
          if (inPit && !view.inPit) {
            splash(view.x, stage === 'break');
            if (stage === 'break') ctx.audio.sfx('fall', { gain: 0.8 });
          }
          view.inPit = inPit;
        }
        for (const b of blobs) {
          b.vy += 1800 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
        }
        blobs = blobs.filter((b) => now - b.born < 1100 && b.y < ctx.stage.height + 40);
        stir = Math.max(0, stir - dt * 1.2);
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        drawField(g, t, ctx.stage.width, ctx.stage.height);

        const S = size();
        const RY = ropeY();
        const marker = markerAt();
        const markerX = CENTRE_X + marker * LINE_DIST;
        const wave = Math.sin(now / 260);
        drawLine(g, t, CENTRE_X - LINE_DIST, 'team-1', RY - S * 0.9, -1, wave);
        drawLine(g, t, CENTRE_X + LINE_DIST, 'team-2', RY - S * 0.9, 1, -wave);

        // The drum and its beat dots, and the round wins above.
        const pulling = stage === 'pulling';
        const hit = pulling ? Math.exp(-(now - lastBeatAt) / 140) : 0;
        drawBeatTrack(g, t, CENTRE_X, BEAT_Y, nextBeatAt - now, rope.periodMs, pulling);
        drawDrum(g, t, CENTRE_X, BEAT_Y, DRUM_R, hit > 0.02 ? hit : 0);
        const pop = clamp(1 - (now - popAt) / 700, 0, 1);
        for (const team of TEAMS) {
          const x = CENTRE_X + (team === 1 ? -1 : 1) * 190;
          drawRoundPanel(g, t, x, PANEL_Y, TEAM_TOKEN[team], wins[team], WINS_NEEDED, winner === team ? pop : 0);
        }

        // The rope runs from behind one team to behind the other.
        const list = [...views.values()].sort((a, b) => a.x - b.x);
        const safe = ctx.stage.safe;
        const x0 = Math.max(safe.x, Math.min(markerX - frontGap(S), ...list.map((v) => v.x)) - S * 0.55);
        const x1 = Math.min(safe.x + safe.w, Math.max(markerX + frontGap(S), ...list.map((v) => v.x)) + S * 0.55);
        drawRope(g, t, x0, x1, RY, marker * LINE_DIST);

        // Players, back of each team first, leaning on the rope.
        const drawn = [...views.values()].sort((a, b) => Math.abs(b.x - markerX) - Math.abs(a.x - markerX));
        const poses = new Map<PlayerId, { x: number; y: number; side: number }>();
        for (const view of drawn) {
          const puller = rope.pullers.get(view.player.id);
          if (!puller) continue;
          const side = puller.team === 1 ? -1 : 1;
          const tug = Math.exp(-(now - view.tugAt) / 120) * view.tugBy;
          const depth = sinkDepth(sunk(view.x), S, RY);
          const x = view.x + side * tug * 16;
          let y = RY + depth;
          let lean = side * (0.18 + 0.22 * clamp(puller.force, 0, 1.2) / 1.2 + 0.08 * tug);
          let expression: AvatarExpression = 'idle';
          if (!view.player.connected) expression = 'asleep';
          else if (stage === 'break' || stage === 'over') {
            if (winner === view.roundTeam) {
              expression = 'cheer';
              y -= Math.abs(Math.sin((now - endedAt) / 140)) * 16;
              lean = side * 0.42;
            } else if (winner !== 0) {
              expression = 'hit';
              lean = -side * 0.2;
            }
          } else if (puller.tired) expression = 'hit';
          else if (puller.streak >= 2 && now - view.tugAt < rope.periodMs * 2.2) expression = 'happy';
          ctx.drawAvatar(g, view.player, x, y, S, {
            expression,
            rotation: lean,
            scaleX: 1 + 0.05 * tug,
            scaleY: 1 - 0.07 * tug,
            shadow: depth > 2 ? undefined : t[TEAM_TOKEN[puller.team]],
          });
          poses.set(view.player.id, { x, y, side });
        }
        // Hands on the rope over everyone, so a crowded team still shows every grip.
        for (const view of drawn) {
          const pose = poses.get(view.player.id);
          if (pose) drawHands(g, t, pose.x - pose.side * S * 0.36, RY, view.player.color.base, view.player.color.dark, S);
        }

        // The mud closes over anyone dragged in; then the marker and the splashes.
        drawMud(g, t, now, stir);
        drawMarker(g, t, markerX, RY, clamp(rope.velocity * 4, -1, 1) + Math.sin(now / 300) * 0.15);
        for (const b of blobs) drawSplash(g, t, b.x, b.y, b.r, clamp(1 - (now - b.born) / 1100, 0, 1));

        // Sparkles for taps on the beat, sweat for the tired.
        for (const view of drawn) {
          const pose = poses.get(view.player.id);
          const puller = rope.pullers.get(view.player.id);
          if (!pose || !puller || !view.player.connected) continue;
          const head = pose.y - S * 0.62;
          const age = now - view.sparkleAt;
          if (stage === 'pulling' && age < 380) {
            const k = age / 380;
            drawSparkle(g, t, pose.x - pose.side * S * 0.1, head - 18 * k, 14 + 10 * (1 - k), 1 - k);
          }
          if (stage === 'pulling' && puller.tired) {
            const bob = (now / 500 + view.player.index * 0.3) % 1;
            drawSweat(g, t, pose.x + pose.side * S * 0.36, pose.y - S * 0.36 + bob * 16, 7, 1 - bob * 0.6);
            drawSweat(g, t, pose.x - pose.side * S * 0.1, head + 8 + ((bob + 0.5) % 1) * 14, 6, 0.9);
          }
        }

        // Name tags last, under the feet, in staggered rows when a team is crowded. Measured as
        // the HUD draws them, so the rows and size can keep every tag clear of the others.
        g.save();
        g.font = `${t['weight-display']} ${TAG_FONT}px ${t['font-display']}`;
        for (const view of views.values()) view.tagWidth = tagWidth(g.measureText(view.player.name).width);
        g.restore();
        const spots: (TagSpot & { view: View })[] = [];
        for (const team of TEAMS) {
          teamOf(team).forEach((puller, rank) => {
            const view = views.get(puller.id);
            if (view) spots.push({ side: team, rank, width: view.tagWidth, view });
          });
        }
        const { rows, scale } = planTags(spots, S, spacing(), safe);
        for (const spot of spots) {
          const x = tagX(spot.view.x, spot.width, scale, safe);
          ctx.hud.nameTag(g, spot.view.player, x, tagY(spot.rank % rows, scale), { scale });
        }
      },

      destroy() {
        dead = true;
        views.clear();
        blobs = [];
      },
    };
  },
});

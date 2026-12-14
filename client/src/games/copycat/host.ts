// Copycat (PLAN 6.7): draw, pass, copy. Everyone draws the prompt they were
// dealt; the drawings are passed on and each player copies the one they are
// handed, with less time at every pass, so the copies drift. The TV then plays
// each chain as a flipbook from the original to the wreck, and everyone votes
// for their favourite chain on their phone. A vote is a point for the player
// who started that chain.
//
// Built on the doodle kit (`_doodle-kit`): PassingOrder says who works on which
// chain, `drawingPhase` runs each private step (screens, clock, the "who has
// finished" panel, fallbacks), the Album plays the flipbooks and lays out the
// board to vote from, and `choicePhase` runs the vote. The rules (steps, times,
// what a player is handed, the album's pace, scores) are in rules.ts.
//
// Secrets: while people draw, the TV shows only the panel (who has finished and
// the clock) and the row of steps. A phone is only ever sent its own prompt or
// the one drawing it is to copy, until the album has shown everything.
//
// Checkpoints: at every step, at every chain of the album, at the vote, at the
// results, on every answer, and every few seconds while a clock runs, so a host
// refresh carries on in the same step with the answers already in.

import type { AvatarSpec } from '../../../../shared/avatar.ts';
import { DRAW_PAD_PAPER } from '../../../../shared/controller.ts';
import type { ControllerScreen, Drawing } from '../../../../shared/controller.ts';
import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  Album,
  BELOW_HUD,
  COPYCAT_PROMPTS,
  PassingOrder,
  STATUS_ID,
  chainOptions,
  choicePhase,
  compactDrawing,
  copyScreen,
  dealFrom,
  drawScreen,
  drawingPhase,
  isBlankDrawing,
  voteScreen,
  watchScreen,
} from '../_doodle-kit/index.ts';
import type { Chain, PassingState, PhaseSnapshot, PrivatePhase } from '../_doodle-kit/index.ts';
import { drawSteps } from './art.ts';
import { manifest } from './manifest.ts';
import {
  RESULTS_MS,
  VOTE_MS,
  albumChains,
  albumPace,
  countVotes,
  handFor,
  leadersOf,
  paceFactor,
  placementsFor,
  pointsFor,
  startChains,
  stepCount,
  stepMs,
  stepSeconds,
  strokesBy,
} from './rules.ts';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** Width / height of every pad: wide, so the drawing to copy and the pad both fit an upright phone. */
export const PAD_ASPECT = 4 / 3;
/** The card between two steps, and the one before the album. Real time. */
export const PASS_CARD_MS = 1600;
export const ALBUM_CARD_MS = 1800;
/** While a clock runs, the game saves this often, so a host refresh gives back little time. */
export const SAVE_EVERY_MS = 5000;

/** The row of steps along the bottom of the TV while people draw. */
const STEPS_H = 110;
/** The row of voters under the vote board. */
const VOTERS_H = 150;
/** With more players than this the score strip may wrap to a second row, down to about y 226 (the guide). */
const STRIP_ONE_ROW = 5;
const BELOW_TWO_ROWS = 240;

// ---------------------------------------------------------------------------
// The checkpoint
// ---------------------------------------------------------------------------

export type Stage = 'draw' | 'album' | 'vote' | 'results';

/** Who started the game, so the album can still show the name and face of someone who left. */
export interface CastMember {
  id: PlayerId;
  index: number;
  name: string;
  avatar: AvatarSpec;
}

export interface Saved {
  stage: Stage;
  /** The step being drawn, from 0 (the first drawing). */
  step: number;
  /** Steps in this game. */
  steps: number;
  order: PassingState;
  /** One chain per player who started, owners in seat order; drawings compacted. */
  chains: Chain[];
  cast: CastMember[];
  /** The step in progress: game time left and the drawings already in. Null before it starts. */
  phase: PhaseSnapshot<Drawing> | null;
  /** The chain the album is on. */
  albumFrom: number;
  /** The vote in progress. Null before it starts. */
  vote: PhaseSnapshot<string[]> | null;
  /** Every confirmed vote, once the vote is over. */
  ballots: Record<PlayerId, string[]> | null;
}

type Showing = Stage | 'pass';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const pace = paceFactor(ctx.options.pace);
    const safe = ctx.stage.safe;

    // Everyone who started, kept after they leave (the album still names them).
    const cast = new Map<PlayerId, Player>(ctx.players.map((p) => [p.id, p]));
    for (const m of resume?.cast ?? []) {
      if (!cast.has(m.id)) cast.set(m.id, { id: m.id, index: m.index, name: m.name, avatar: m.avatar, color: playerColor(m.avatar.color), connected: false });
    }
    const castList = (): CastMember[] =>
      [...cast.values()].sort((a, b) => a.index - b.index).map((p) => ({ id: p.id, index: p.index, name: p.name, avatar: p.avatar }));

    const ids = ctx.players.map((p) => p.id);
    const order = resume ? PassingOrder.load(resume.order) : new PassingOrder(ids, stepCount(ids.length), ctx.random);
    // Anyone who left while the host was away is given nothing more.
    for (const id of order.players) if (order.has(id) && !ctx.player(id)) order.remove(id);
    const steps = resume?.steps ?? order.steps;
    const chains: Chain[] = resume?.chains ?? startChains(order.players, dealFrom(ctx.random, COPYCAT_PROMPTS, order.players.length));
    const plan = Array.from({ length: steps }, (_, s) => stepSeconds(s, pace));

    let showing: Showing = resume?.stage ?? 'draw';
    let step = resume?.step ?? 0;
    let albumFrom = resume?.albumFrom ?? 0;
    let ballots: Record<PlayerId, string[]> | null = resume?.ballots ?? null;
    /** The step being drawn; kept after it ends, so its panel stays up under the pass card. */
    let phase: PrivatePhase<Drawing> | null = null;
    /** Compacted drawings already in this step, for the checkpoint. */
    let answers = new Map<PlayerId, Drawing>();
    let vote: PrivatePhase<string[]> | null = null;
    let votesIn = new Map<PlayerId, string[]>();
    let album: Album | null = null;
    /** The chains in the album and on the vote board. */
    let shown: Chain[] = albumChains(chains);
    let points = new Map<PlayerId, number>();
    /** The votes have been counted (once per page load). */
    let counted = false;
    let ended = false;
    let dead = false;

    const save = (): void => {
      if (ended) return;
      ctx.checkpoint({
        stage: showing === 'pass' ? 'draw' : showing,
        step,
        steps,
        order: order.save(),
        chains,
        cast: castList(),
        phase: showing === 'draw' && phase?.running ? { leftMs: phase.leftMs(), answers: Object.fromEntries(answers) } : null,
        albumFrom,
        vote: showing === 'vote' && vote?.running ? { leftMs: vote.leftMs(), answers: Object.fromEntries(votesIn) } : null,
        ballots,
      });
    };

    // --- Phones ---

    const pad = { aspect: PAD_ASPECT, bg: DRAW_PAD_PAPER };
    const warmUpScreen = (): ControllerScreen => drawScreen({ prompt: 'Warm up', pad: { ...pad, live: false } });
    const passScreen = (): ControllerScreen => watchScreen({ icon: 'arrow-right', title: 'Pass' });
    const resultScreen = (player: Player, top: readonly PlayerId[]): ControllerScreen => {
      const won = top.includes(player.id);
      return {
        template: 'message',
        status: { type: 'status', id: STATUS_ID, icon: won ? 'crown' : 'heart', title: won ? 'Top chain' : 'Votes', score: points.get(player.id) ?? 0, tone: won ? 'good' : 'neutral' },
      };
    };

    // --- Steps: draw, then copy, copy, ... ---

    const beginStep = (snapshot: PhaseSnapshot<Drawing> | null = null): void => {
      showing = 'draw';
      answers = new Map(Object.entries(snapshot?.answers ?? {}));
      const chainOf = new Map<PlayerId, Chain>(order.assignments(step).map((a) => [a.player, chains[a.chain]!]));
      phase?.destroy();
      phase = drawingPhase(ctx, {
        title: step === 0 ? 'Draw!' : 'Copy!',
        durationMs: stepMs(step, pace),
        players: ctx.players.filter((p) => chainOf.has(p.id)),
        aspect: PAD_ASPECT,
        bg: DRAW_PAD_PAPER,
        resume: snapshot ?? undefined,
        // Only what this player is handed: the newest drawing of their chain, or
        // its prompt when nobody has drawn on it yet. Never both.
        screen: (player, timer) => {
          const chain = chainOf.get(player.id);
          const hand = chain ? handFor(chain) : null;
          if (hand?.kind === 'copy') return copyScreen({ drawing: hand.drawing, timer, pad: { bg: DRAW_PAD_PAPER } });
          if (hand?.kind === 'draw') return drawScreen({ prompt: hand.prompt, timer, pad });
          return watchScreen({ timer });
        },
        onAnswer: (player, drawing) => {
          answers.set(player.id, compactDrawing(drawing));
          save();
        },
        onEnd: (drawings) => endStep(drawings, chainOf),
      });
      phase.start();
      ctx.controller.buzz('all', 'turn');
      save();
    };

    const endStep = (drawings: ReadonlyMap<PlayerId, Drawing>, chainOf: ReadonlyMap<PlayerId, Chain>): void => {
      if (dead || showing !== 'draw') return;
      for (const [id, drawing] of drawings) {
        const chain = chainOf.get(id);
        // A blank page stays out: the next player copies the last real drawing (or draws the prompt).
        if (chain && !isBlankDrawing(drawing)) chain.entries.push({ kind: 'drawing', author: id, drawing: answers.get(id) ?? compactDrawing(drawing) });
      }
      answers = new Map();
      ctx.audio.sfx('whoosh');
      if (step + 1 >= steps) {
        startAlbum(0);
        return;
      }
      step += 1;
      showing = 'pass';
      ctx.controller.set('all', passScreen());
      save();
      // The card runs on real time: the game may have been quit meanwhile.
      void ctx.hud.interstitial('Pass!', { subtitle: `${stepSeconds(step, pace)} s`, ms: PASS_CARD_MS }).then(() => {
        if (!dead && showing === 'pass') beginStep();
      });
    };

    // --- The album ---

    const makeAlbum = (): Album => {
      const timing = albumPace(shown.length);
      return new Album(ctx, shown, {
        style: 'flipbook',
        entryMs: (entry) => (entry.kind === 'text' ? timing.textMs : timing.flipMs),
        holdMs: timing.holdMs,
        player: (id) => cast.get(id),
        onChainStart: (i) => {
          albumFrom = i;
          save();
        },
        onDone: () => {
          if (!dead && showing === 'album') startVote();
        },
      });
    };

    const startAlbum = (from: number): void => {
      showing = 'album';
      albumFrom = from;
      shown = albumChains(chains);
      if (shown.length === 0) {
        finish();
        return;
      }
      album?.destroy();
      album = makeAlbum();
      ctx.controller.set('all', watchScreen());
      save();
      void ctx.hud.interstitial('Album', { ms: ALBUM_CARD_MS }).then(() => {
        if (!dead && showing === 'album') album?.play(from);
      });
    };

    // --- The vote ---

    const startVote = (snapshot: PhaseSnapshot<string[]> | null = null): void => {
      showing = 'vote';
      album ??= makeAlbum();
      album.overview();
      votesIn = new Map(Object.entries(snapshot?.answers ?? {}));
      // Nobody is offered their own chain; someone with nothing to vote for just watches.
      const voters = ctx.players.filter((p) => chainOptions(shown, p.id).length > 0);
      for (const p of ctx.players) if (!voters.includes(p)) ctx.controller.set(p, watchScreen());
      vote?.destroy();
      vote = choicePhase(ctx, {
        title: 'Vote!',
        durationMs: VOTE_MS,
        players: voters,
        resume: snapshot ?? undefined,
        screen: (player, timer) => voteScreen({ options: chainOptions(shown, player.id), timer }),
        onAnswer: (player, ids) => {
          votesIn.set(player.id, ids);
          save();
        },
        onEnd: (picks) => showResults(Object.fromEntries(picks)),
      });
      vote.start();
      ctx.hud.timer({ endsAt: ctx.time.now() + vote.leftMs(), totalMs: VOTE_MS });
      ctx.hud.banner('Vote!');
      ctx.controller.buzz(voters, 'turn');
      save();
    };

    // --- Results ---

    const showResults = (picks: Record<PlayerId, string[]>): void => {
      if (dead || counted) return;
      counted = true;
      showing = 'results';
      ballots = picks;
      ctx.hud.timer(null);
      album ??= makeAlbum();
      album.overview();
      const votes = countVotes(Object.entries(picks), shown);
      shown.forEach((chain, i) => album!.mark(i, null, votes.get(chain.id) ?? []));
      const here = ctx.players.map((p) => p.id);
      points = pointsFor(here, votes, shown);
      ctx.hud.scores(ctx.players.map((p) => ({ playerId: p.id, value: points.get(p.id) ?? 0 })));
      const top = leadersOf(here, points);
      const winner = top.length === 1 ? ctx.player(top[0]!) : undefined;
      if (winner) ctx.hud.banner(`${winner.name} wins`, { player: winner, tone: 'good' });
      else if (top.length > 1) ctx.hud.banner('Shared win', { tone: 'good' });
      ctx.audio.sfx('win');
      for (const p of ctx.players) ctx.controller.set(p, resultScreen(p, top));
      if (top.length > 0) ctx.controller.buzz(top, 'win');
      save();
      ctx.time.after(RESULTS_MS, finish);
    };

    function finish(): void {
      if (dead || ended) return;
      ended = true;
      const here = ctx.players.map((p) => p.id);
      const awards: Award[] = [];
      // Cosmetic, and only for a clear leader.
      const mostVotes = leadersOf(here, points);
      if (mostVotes.length === 1) awards.push({ playerId: mostVotes[0]!, title: 'Most votes', value: String(points.get(mostVotes[0]!)) });
      const strokes = strokesBy(chains);
      const mostStrokes = leadersOf(here, strokes);
      if (mostStrokes.length === 1) awards.push({ playerId: mostStrokes[0]!, title: 'Most strokes', value: String(strokes.get(mostStrokes[0]!)) });
      ctx.end({ placements: placementsFor(here, points), awards });
    }

    // --- Players ---

    ctx.on('playerLeft', (player) => {
      // Their chain goes on without them; the phase in progress drops them.
      order.remove(player.id);
      answers.delete(player.id);
      votesIn.delete(player.id);
      if (showing === 'results') {
        points.delete(player.id);
        ctx.hud.scores(ctx.players.map((p) => ({ playerId: p.id, value: points.get(p.id) ?? 0 })));
      }
      save();
    });

    // Before GO the phones show a pad to warm up on. After a host refresh they
    // keep what they had until the step carries on, so a drawing in progress stays put.
    if (!resume) ctx.controller.set('all', warmUpScreen());

    // --- The TV ---

    const panelArea: Rect = { x: safe.x, y: BELOW_HUD, w: safe.w, h: safe.y + safe.h - STEPS_H - BELOW_HUD };
    const stepsArea: Rect = { x: safe.x, y: safe.y + safe.h - STEPS_H, w: safe.w, h: STEPS_H };
    const boardArea: Rect = { x: safe.x, y: BELOW_HUD, w: safe.w, h: safe.y + safe.h - VOTERS_H - BELOW_HUD };
    const votersArea: Rect = { x: safe.x, y: safe.y + safe.h - VOTERS_H, w: safe.w, h: VOTERS_H };
    /** Below the score strip, which the results show; the album before that has the whole safe area below the HUD. */
    const resultsArea = (): Rect | undefined => {
      if (showing !== 'results' || ctx.players.length <= STRIP_ONE_ROW) return undefined;
      return { x: safe.x, y: BELOW_TWO_ROWS, w: safe.w, h: safe.y + safe.h - BELOW_TWO_ROWS };
    };

    return {
      start() {
        ctx.time.every(SAVE_EVERY_MS, () => {
          if ((showing === 'draw' && phase?.running) || (showing === 'vote' && vote?.running)) save();
        });
        switch (resume?.stage ?? 'draw') {
          case 'draw':
            beginStep(resume?.phase ?? null);
            break;
          case 'album':
            startAlbum(albumFrom);
            break;
          case 'vote':
            startVote(resume?.vote ?? null);
            break;
          case 'results':
            showResults(ballots ?? {});
            break;
        }
      },

      render(g) {
        const t = ctx.theme;
        if (showing === 'draw' || showing === 'pass') {
          // Only who has finished, the clock and the steps: never a drawing or a prompt.
          phase?.render(g, panelArea);
          drawSteps(g, t, plan, step, stepsArea);
        } else if (album) {
          album.render(g, showing === 'vote' ? boardArea : resultsArea());
          if (showing === 'vote') vote?.panel.render(g, votersArea, 'row');
        }
      },

      destroy() {
        dead = true;
        phase?.destroy();
        vote?.destroy();
        album?.destroy();
        phase = null;
        vote = null;
        album = null;
      },
    };
  },
});

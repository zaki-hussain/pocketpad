// Copycat (PLAN 6.7): draw, pass, copy. Everyone draws the prompt they were
// dealt; the drawings are passed on and each player copies the one they are
// handed, with less time at every pass, so the copies drift. The TV then plays
// each chain as a flipbook from the original to the wreck, and everyone votes
// for their favourite chain on their phone. A vote is a point for the player
// who started that chain.
//
// Built on the doodle kit (`_doodle-kit`): PassingOrder says who works on which
// chain, `drawingPhase` runs each private step (screens, clock, the "who has
// finished" panel, fallbacks), the Album plays the flipbooks, and `choicePhase`
// runs the vote. The board to vote from, and the voters under it, are drawn by
// board.ts. The rules (steps, times, what a player is handed, the album's
// pace, scores) are in rules.ts. DESIGN.md says how it plays.
//
// Each step's pad has its own part id (`stepPadId`). A phone keeps its pad when
// a new screen has the same layout and ids, so with one id for every step a
// phone that dropped across a step boundary would carry its old picture (or a
// Done it pressed offline) into the next step. With a new id per step it
// builds a fresh pad, and the step listens only to its own id; a host refresh
// within a step keeps the id, so the picture in progress stays. The warm-up pad
// before GO is PAD_ID, another id again.
//
// Secrets: while people draw, the TV shows only the panel (who has finished and
// the clock) and the row of steps. A phone is only ever sent its own prompt or
// the one drawing it is to copy, until the album has shown everything.
//
// Checkpoints: at every step, at every page of the album, at the vote, at the
// results, on every answer, and every few seconds while a clock runs, so a host
// refresh carries on in the same step with the answers already in, or on the
// album page it was showing.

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
  COPYCAT_PROMPTS,
  PassingOrder,
  STATUS_ID,
  boardArea,
  chainOptions,
  choicePhase,
  compactDrawing,
  copyScreen,
  dealFrom,
  drawScreen,
  drawingPhase,
  fontOf,
  isBlankDrawing,
  stepPadId,
  voteScreen,
  watchScreen,
} from '../_doodle-kit/index.ts';
import type { Chain, PassingState, PhaseSnapshot, PrivatePhase } from '../_doodle-kit/index.ts';
import { drawSteps } from './art.ts';
import { BADGE_ROOM, BADGE_W, FACES_H, MIN_TEXT, VOTERS_H, boardLayout, drawBoard, drawVoters, nameMeasure, voterTagsFit } from './board.ts';
import type { BoardCell, BoardChain } from './board.ts';
import { manifest } from './manifest.ts';
import {
  RESULTS_MS,
  VOTE_MS,
  albumChains,
  albumPace,
  albumPages,
  chainAt,
  countVotes,
  drawingsOf,
  handFor,
  lastDrawing,
  leadersOf,
  paceFactor,
  placementsFor,
  pointsFor,
  promptOf,
  resumedPageMs,
  startChains,
  stepCount,
  stepMs,
  stepSeconds,
  strokesBy,
} from './rules.ts';
import type { AlbumSpot } from './rules.ts';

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
/**
 * The boards start below the HUD's banners ("Vote!", "Ana wins": from y 196,
 * at least 92 tall, with their lift), so a banner never covers a prompt or a
 * vote count. That is also below the score strip's second row (y 226).
 */
export const BELOW_BANNER = 312;
/** Between the vote board and the voters. */
const VOTERS_GAP = 14;
/** The prompt over the album's pages. */
const ALBUM_TITLE = 56;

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
  /** How far into it: pages showing (0 before the first), or its page count + 1 once it is laid out for its hold. */
  albumPage: number;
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
    let albumPage = resume?.albumPage ?? 0;
    let ballots: Record<PlayerId, string[]> | null = resume?.ballots ?? null;
    /** The step being drawn; kept after it ends, so its panel stays up under the pass card. */
    let phase: PrivatePhase<Drawing> | null = null;
    /** Saves again once the step's phase has dealt with a player who left (it keeps their drawing). */
    let stopSavingLeavers: (() => void) | null = null;
    let vote: PrivatePhase<string[]> | null = null;
    let votesIn = new Map<PlayerId, string[]>();
    let album: Album | null = null;
    /** The chains in the album and on the vote board. */
    let shown: Chain[] = albumChains(chains);
    /** Votes each chain got, by chain id, once counted. */
    let tally: Map<string, number> | null = null;
    /** When the board popped in (game clock). */
    let boardSince = 0;
    let points = new Map<PlayerId, number>();
    /** The votes have been counted (once per page load). */
    let counted = false;
    let ended = false;
    let dead = false;

    /**
     * The step in progress for the checkpoint: the phase's own snapshot, so the
     * drawings it kept from players who left (finished, or a picture so far)
     * are in it too; drawings compacted, as the chains store them.
     */
    const stepSnapshot = (p: PrivatePhase<Drawing>): PhaseSnapshot<Drawing> => {
      const snap = p.snapshot();
      return { leftMs: snap.leftMs, answers: Object.fromEntries(Object.entries(snap.answers).map(([id, d]) => [id, compactDrawing(d)])) };
    };

    const save = (): void => {
      if (ended) return;
      ctx.checkpoint({
        stage: showing === 'pass' ? 'draw' : showing,
        step,
        steps,
        order: order.save(),
        chains,
        cast: castList(),
        phase: showing === 'draw' && phase?.running ? stepSnapshot(phase) : null,
        albumFrom,
        albumPage,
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
      // The chain every seat works on at this step, those who have left too: a
      // drawing the phase kept from a leaver (after a host refresh as well) goes on their chain.
      const seats = order.save();
      const chainOf = new Map<PlayerId, Chain>();
      for (const id of seats.players) {
        const chain = chainAt(seats, id, step);
        if (chain !== null) chainOf.set(id, chains[chain]!);
      }
      phase?.destroy();
      stopSavingLeavers?.();
      const id = stepPadId(step);
      phase = drawingPhase(ctx, {
        title: step === 0 ? 'Draw!' : 'Copy!',
        durationMs: stepMs(step, pace),
        players: ctx.players.filter((p) => order.has(p.id) && chainOf.has(p.id)),
        // Only this step's pad counts: events from an older step's pad are not heard.
        partId: id,
        aspect: PAD_ASPECT,
        bg: DRAW_PAD_PAPER,
        resume: snapshot ?? undefined,
        // Only what this player is handed: the newest drawing of their chain, or
        // its prompt when nobody has drawn on it yet. Never both.
        screen: (player, timer) => {
          const chain = chainOf.get(player.id);
          const hand = chain ? handFor(chain) : null;
          if (hand?.kind === 'copy') return copyScreen({ drawing: hand.drawing, timer, pad: { id, bg: DRAW_PAD_PAPER } });
          if (hand?.kind === 'draw') return drawScreen({ prompt: hand.prompt, timer, pad: { ...pad, id } });
          return watchScreen({ timer });
        },
        onAnswer: () => save(),
        onEnd: (drawings) => endStep(drawings, chainOf),
      });
      phase.start();
      // After the phase's own listener (registered by start), so the snapshot has what it kept.
      stopSavingLeavers = ctx.on('playerLeft', () => save());
      ctx.controller.buzz('all', 'turn');
      save();
    };

    const endStep = (drawings: ReadonlyMap<PlayerId, Drawing>, chainOf: ReadonlyMap<PlayerId, Chain>): void => {
      if (dead || showing !== 'draw') return;
      for (const [id, drawing] of drawings) {
        const chain = chainOf.get(id);
        // A blank page stays out: the next player copies the last real drawing (or draws the prompt).
        if (chain && !isBlankDrawing(drawing)) chain.entries.push({ kind: 'drawing', author: id, drawing: compactDrawing(drawing) });
      }
      stopSavingLeavers?.();
      stopSavingLeavers = null;
      ctx.audio.sfx('whoosh');
      if (step + 1 >= steps) {
        startAlbum();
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

    /**
     * Flipbooks of the drawings only: the prompt is written over the pages
     * (the TV draws it), never shown as a page of its own. `spot`: where a host
     * refresh left it, so the album picks up on that page.
     */
    const makeAlbum = (spot: AlbumSpot | null): Album => {
      const timing = albumPace(shown.length);
      const pages = albumPages(shown);
      return new Album(ctx, pages, {
        style: 'flipbook',
        titles: false,
        entryMs: (_entry, k, chain) => resumedPageMs(spot, pages.indexOf(chain), k) ?? timing.flipMs,
        holdMs: timing.holdMs,
        player: (id) => cast.get(id),
        onChainStart: (i) => {
          albumFrom = i;
          albumPage = 0;
        },
        onEntry: (_i, k) => {
          albumPage = k + 1;
          save();
        },
        onChainShown: (i) => {
          albumPage = pages[i]!.entries.length + 1;
          save();
        },
        onDone: () => {
          if (!dead && showing === 'album') startVote();
        },
      });
    };

    /** The album from the start, after its card; or, after a host refresh, straight on from where it was. */
    const startAlbum = (spot: AlbumSpot | null = null): void => {
      showing = 'album';
      shown = albumChains(chains);
      if (shown.length === 0) {
        finish();
        return;
      }
      album?.destroy();
      album = makeAlbum(spot);
      ctx.controller.set('all', watchScreen());
      if (spot) {
        album.play(spot.chain);
        return;
      }
      albumFrom = 0;
      albumPage = 0;
      save();
      void ctx.hud.interstitial('Album', { ms: ALBUM_CARD_MS }).then(() => {
        if (!dead && showing === 'album') album?.play(0);
      });
    };

    // --- The vote ---

    const startVote = (snapshot: PhaseSnapshot<string[]> | null = null): void => {
      showing = 'vote';
      album?.destroy();
      boardSince = ctx.time.now();
      votesIn = new Map(Object.entries(snapshot?.answers ?? {}));
      // Nobody is offered their own chain; someone with nothing to vote for just
      // watches. The owner of a chain who has left is still named on it.
      const named = { ctx, known: (id: PlayerId) => cast.get(id) };
      const voters = ctx.players.filter((p) => chainOptions(shown, p.id).length > 0);
      for (const p of ctx.players) if (!voters.includes(p)) ctx.controller.set(p, watchScreen());
      vote?.destroy();
      vote = choicePhase(ctx, {
        title: 'Vote!',
        durationMs: VOTE_MS,
        players: voters,
        resume: snapshot ?? undefined,
        screen: (player, timer) => voteScreen({ options: chainOptions(shown, player.id, named), timer }),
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
      boardSince = ctx.time.now();
      const votes = countVotes(Object.entries(picks), shown);
      tally = new Map(shown.map((chain) => [chain.id, votes.get(chain.id)?.length ?? 0]));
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

    // Below the score strip, as it wraps for this many players (the kit's boardArea), and the boards below the banners too.
    const bottom = safe.y + safe.h;
    const top = boardArea(ctx).y;
    const boardTop = Math.max(top, BELOW_BANNER);
    const panelArea: Rect = { x: safe.x, y: top, w: safe.w, h: bottom - STEPS_H - top };
    const stepsArea: Rect = { x: safe.x, y: bottom - STEPS_H, w: safe.w, h: STEPS_H };
    const albumArea: Rect = { x: safe.x, y: top + ALBUM_TITLE * 1.4, w: safe.w, h: bottom - top - ALBUM_TITLE * 1.4 };

    /** The voters, as they are now (a player who dropped shows asleep). */
    const voters = (): Player[] => (vote ? vote.players().map((p) => ctx.player(p.id) ?? p) : []);
    /** The vote board over the voters' row (faces only when their name tags would not fit); the results board down to the bottom. */
    const boardAreas = (g: CanvasRenderingContext2D): { board: Rect; voters: Rect | null } => {
      if (showing === 'results') return { board: { x: safe.x, y: boardTop + BADGE_ROOM, w: safe.w, h: bottom - boardTop - BADGE_ROOM }, voters: null };
      const rowH = voterTagsFit(voters().map((p) => p.name), safe.w, nameMeasure(g, ctx.theme)) ? VOTERS_H : FACES_H;
      return {
        board: { x: safe.x, y: boardTop, w: safe.w, h: bottom - rowH - VOTERS_GAP - boardTop },
        voters: { x: safe.x, y: bottom - rowH, w: safe.w, h: rowH },
      };
    };
    // The board's layout measures every prompt: worked out again only when the area or the font changes.
    let layoutKey = '';
    let layout: BoardCell[] = [];
    const boardCells = (g: CanvasRenderingContext2D, area: Rect): BoardCell[] => {
      const t = ctx.theme;
      // The results board keeps room beside each card for its votes.
      const badge = tally ? BADGE_W : 0;
      const key = `${shown.length}|${area.x},${area.y},${area.w},${area.h}|${badge}|${t['font-display']}|${t['weight-display']}`;
      if (key !== layoutKey) {
        g.save();
        g.font = fontOf(t, MIN_TEXT);
        layout = boardLayout(shown.map(promptOf), area, PAD_ASPECT, (text) => g.measureText(text).width, badge);
        g.restore();
        layoutKey = key;
      }
      return layout;
    };
    const boardChains = (): BoardChain[] =>
      shown.map((chain) => ({
        prompt: promptOf(chain),
        first: drawingsOf(chain)[0]?.drawing ?? null,
        last: lastDrawing(chain)?.drawing ?? null,
        votes: tally ? (tally.get(chain.id) ?? 0) : null,
      }));

    /** The prompt of the chain the album is on, over its pages. */
    const drawAlbumTitle = (g: CanvasRenderingContext2D): void => {
      const on = album?.state().chain ?? -1;
      const chain = on >= 0 ? shown[on] : undefined;
      if (!chain) return;
      const t = ctx.theme;
      g.save();
      g.font = fontOf(t, ALBUM_TITLE);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = t['on-bg'];
      g.fillText(promptOf(chain), safe.x + safe.w / 2, top + ALBUM_TITLE * 0.62);
      g.restore();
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
            // Straight on from the page it was showing: no Album card again.
            startAlbum({ chain: albumFrom, page: albumPage });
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
        } else if (showing === 'album') {
          drawAlbumTitle(g);
          album?.render(g, albumArea);
        } else {
          const areas = boardAreas(g);
          drawBoard(g, t, boardChains(), boardCells(g, areas.board), ctx.time.now(), boardSince);
          if (areas.voters && vote) drawVoters(ctx, g, voters(), (p) => vote!.has(p.id), areas.voters);
        }
      },

      destroy() {
        dead = true;
        stopSavingLeavers?.();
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

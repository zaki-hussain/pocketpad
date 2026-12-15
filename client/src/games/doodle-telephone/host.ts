// Doodle Telephone (PLAN 6.7): everyone writes a prompt, then the chains are
// passed round: draw the words you are handed, describe the drawing you are
// handed, draw that description, and so on, up to eight steps. Then the album
// shows every chain on the TV, one at a time, and players like the entries they
// love. Every like is a point for whoever wrote or drew it.
//
// The rules (steps, who does what, likes and points) are in rules.ts; the
// passing order, the private phases, the phone forms and the album come from
// the doodle kit. Secrets: while people write and draw, the TV shows only the
// clock and who has finished, and each phone is only ever handed the one entry
// it works from. Nobody is handed their own chain again before the album.
//
// Checkpoints: at the start and end of every step, as each answer comes in,
// every few seconds through a step, and through the album. A host refresh
// carries on in the same step with the answers and pictures so far, or at the
// same chain of the album with the likes so far. Everyone who started is saved
// too (the cast), so the album still shows the face and name of someone who
// left before the refresh.
//
// Words typed but not sent: the text field sends them as a draft as they are
// typed (to the host only), and at the time-out the latest draft counts.
//
// A player who leaves or is kicked keeps what they gave this step: a finished
// drawing or words, else a picture so far or a draft. Each drawing step has a
// pad of its own (`stepPadId`), so a phone that drops across a step cannot
// carry its last picture, or a Done pressed offline, into the next one.
//
// A drawing in progress over a host refresh: the phones are left as they are
// until GO, then get the same draw screen again with no `value`, so the pad
// keeps its picture and sends it all again (its resend), which the live board
// takes without blinking. The picture saved for each drawer (unthinned) goes
// back on the live board only, so a phone that never comes back still gives
// it at the time-out, and a phone that comes back after a drop gets it as its
// pad's `value` (the kit's `onReturn` restore). A thinned copy is never sent
// back to a pad: its points differ, so the pad would take it as a new picture
// and drop the newer strokes.

import type { AvatarSpec } from '../../../../shared/avatar.ts';
import { DRAW_PAD_PAPER } from '../../../../shared/controller.ts';
import type { ChoiceOption, ControllerScreen, Drawing, TimerBarPart } from '../../../../shared/controller.ts';
import { colorIndex, playerColor } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  Album,
  BELOW_HUD,
  DonePanel,
  LiveDrawings,
  PICK_ID,
  PROMPT_LENGTH,
  REVEAL_DRAWING_MS,
  REVEAL_TEXT_MS,
  PassingOrder,
  TELEPHONE_PROMPTS,
  TEXT_ID,
  TIMER_ID,
  cloneDrawing,
  compactDrawing,
  dealFrom,
  describeScreen,
  drawScreen,
  drawingPhase,
  entryOptions,
  isBlankDrawing,
  leaders,
  likeScreen,
  placementsFromPoints,
  sanitizeText,
  stepPadId,
  textPhase,
  watchScreen,
  writeScreen,
} from '../_doodle-kit/index.ts';
import type { Chain, PassingState, PhaseSnapshot, PrivatePhase } from '../_doodle-kit/index.ts';
import { drawSteps, drawTable } from './art.ts';
import { manifest } from './manifest.ts';
import {
  CARD_MS,
  LIKES_DONE_MS,
  LIKE_MS,
  PAD_ASPECT,
  PASS_MS,
  albumChains,
  handedEntry,
  jobsFor,
  likersOf,
  mainTask,
  plannedTask,
  pointsFromLikes,
  selectionOf,
  setLikes,
  stepCount,
  stepMs,
  taskTimes,
  topEntry,
  unstarted,
} from './rules.ts';
import type { Job, Likes, Task } from './rules.ts';

/** Who started the game, so the album can still show the name and face of someone who left. */
export interface CastMember {
  id: PlayerId;
  index: number;
  name: string;
  avatar: AvatarSpec;
}

/** The checkpoint: everything needed to carry on after a host refresh. Plain JSON. */
export interface Saved {
  order: PassingState;
  /** Every chain so far, drawings compacted. */
  chains: Chain[];
  /** The step being played; the step count once the album is on. */
  step: number;
  /** Answers already in for the step being played. */
  draw: PhaseSnapshot<Drawing> | null;
  text: PhaseSnapshot<string> | null;
  /** Pictures so far of those still drawing, unthinned (they may go back to a pad as its `value`). */
  sketches: Record<PlayerId, Drawing>;
  /** Words typed but not sent by those still writing. */
  drafts: Record<PlayerId, string>;
  /** Who does what in the step being played, as it started (players who left since included). */
  jobs: Job[];
  /** The album's chain on show (index into the chains it shows); null before the album. */
  album: number | null;
  /** How many of that chain's entries were on show; its entry count + 1 once it was shown in full. */
  albumShown: number;
  likes: Likes;
  /** Everyone who started, in seat order. */
  cast: CastMember[];
}

/** How often a step is saved while it runs (its clock, the pictures so far), ms. */
export const STEP_SAVE_MS = 5000;
/** Likes are saved this long after they change, so a burst of taps is one save. */
const LIKE_SAVE_MS = 1000;
/** From this many players the score strip can wrap to a second row, ending about y 210. */
const STRIP_WRAPS_FROM = 6;
/** Where the album starts below a two-row score strip. */
const BELOW_TWO_ROWS = 222;

/** Over the avatars while a step runs. */
export const STEP_TITLES: Record<Task, string> = { write: 'Write!', draw: 'Draw!', describe: 'Describe!' };
/** The card between steps. */
export const STEP_CARDS: Record<Task, string> = { write: 'Write', draw: 'Draw', describe: 'Describe' };
export const ALBUM_CARD = 'Album';
/** The like list's confirm button. */
export const LIKES_DONE_LABEL = 'Done';

/** One step being played: who does what, the phases that collect it, and the TV's panel. */
interface StepRun {
  step: number;
  jobs: Map<PlayerId, Job>;
  panel: DonePanel;
  live: LiveDrawings | null;
  draw: PrivatePhase<Drawing> | null;
  text: PrivatePhase<string> | null;
  /** Who started the step with a job and has left since (also before a host refresh). */
  gone: Map<PlayerId, Job>;
  /** The latest words typed but not sent, by player. */
  drafts: Map<PlayerId, string>;
  /** Answers by player, once each phase has ended. */
  drawn: Map<PlayerId, Drawing> | null;
  written: Map<PlayerId, string> | null;
  ended: boolean;
}

/** Likes being given on one chain of the album. */
interface Liking {
  chain: number;
  /** Who has something to like on this chain, and who has pressed Done. */
  voters: Set<PlayerId>;
  done: Set<PlayerId>;
  cancel: () => void;
  /** Everyone is done: the album moves on in a moment. */
  closing: boolean;
}

type Mode = 'steps' | 'passing' | 'album' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const times = taskTimes(Number(ctx.options.draw));
    // Players who leave stay known here (and over a host refresh), so the album still shows their name and face.
    const everyone = new Map<PlayerId, Player>(ctx.players.map((p) => [p.id, p]));
    for (const m of resume?.cast ?? []) {
      if (!everyone.has(m.id)) everyone.set(m.id, { id: m.id, index: m.index, name: m.name, avatar: m.avatar, color: playerColor(m.avatar.color), connected: false });
    }
    const cast: CastMember[] = [...everyone.values()]
      .sort((a, b) => a.index - b.index)
      .map(({ id, index, name, avatar }) => ({ id, index, name, avatar }));

    let order: PassingOrder;
    let chains: Chain[];
    if (resume) {
      order = PassingOrder.load(resume.order);
      chains = resume.chains;
      // Anyone who left while the host was away is out of the rotation now.
      for (const id of order.players) if (order.has(id) && !ctx.player(id)) order.remove(id);
    } else {
      const ids = ctx.players.map((p) => p.id);
      order = new PassingOrder(ids, stepCount(ids.length, Number(ctx.options.steps)), ctx.random);
      chains = order.players.map((owner) => ({ id: owner, owner, entries: [] }));
    }
    /** The plan of the game, for the row of steps on the TV. */
    const plan: Task[] = Array.from({ length: order.steps }, (_, i) => plannedTask(i));

    let step = resume?.step ?? 0;
    let likes: Likes = resume?.likes ?? {};
    let mode: Mode = 'steps';
    let run: StepRun | null = null;
    let album: Album | null = null;
    let shown: Chain[] = [];
    let albumAt: number | null = resume?.album ?? null;
    let albumShown = resume?.albumShown ?? 0;
    let liking: Liking | null = null;
    let likeSave: (() => void) | null = null;
    let dead = false;

    const seatOrder = (ids: Iterable<PlayerId>): Player[] =>
      [...ids]
        .map((id) => ctx.player(id))
        .filter((p): p is Player => p !== undefined)
        .sort((a, b) => a.index - b.index);

    // --- Checkpoints ---

    const sketches = (r: StepRun): Record<PlayerId, Drawing> => {
      const out: Record<PlayerId, Drawing> = {};
      if (!r.live || !r.draw) return out;
      for (const [id, job] of r.jobs) {
        if (job.task !== 'draw' || r.draw.has(id)) continue;
        // A copy at once: the board's picture may change in place with the next event.
        const drawing = r.live.drawing(id);
        if (!isBlankDrawing(drawing)) out[id] = cloneDrawing(drawing);
      }
      return out;
    };

    const save = (): void => {
      if (dead || mode === 'over') return;
      const current = run && !run.ended && mode === 'steps' ? run : null;
      const drawSnap = current?.draw?.snapshot() ?? null;
      ctx.checkpoint({
        order: order.save(),
        chains,
        step,
        draw: drawSnap && {
          leftMs: drawSnap.leftMs,
          answers: Object.fromEntries(Object.entries(drawSnap.answers).map(([id, d]) => [id, compactDrawing(d)])),
        },
        text: current?.text?.snapshot() ?? null,
        sketches: current ? sketches(current) : {},
        drafts: current ? Object.fromEntries(current.drafts) : {},
        jobs: current ? [...current.jobs.values(), ...current.gone.values()] : [],
        album: mode === 'album' ? albumAt : null,
        albumShown: mode === 'album' ? albumShown : 0,
        likes,
        cast,
      });
    };

    // --- Phones ---

    /**
     * The form for one job: only the one entry it works from goes to the phone.
     * The draw pad never gets a `value` here: after a host refresh it keeps its
     * own picture and sends it again (see the header).
     */
    const formFor = (s: number, job: Job, timer: TimerBarPart): ControllerScreen => {
      const handed = handedEntry(chains, job);
      if (job.task === 'draw') {
        const prompt = handed?.kind === 'text' ? handed.text : '';
        return drawScreen({ prompt, timer, pad: { id: stepPadId(s), aspect: PAD_ASPECT } });
      }
      const screen =
        job.task === 'describe' && handed?.kind === 'drawing'
          ? describeScreen({ drawing: handed.drawing, timer, maxLength: PROMPT_LENGTH })
          : writeScreen({ timer, maxLength: PROMPT_LENGTH });
      // What is typed reaches the host as it is typed (not shown anywhere), so unsent words still count at the time-out.
      if (screen.content.type === 'text') screen.content.draft = true;
      return screen;
    };

    // --- Steps ---

    const beginStep = (s: number, saved?: Saved): void => {
      step = s;
      mode = 'steps';
      const jobs = jobsFor(order, chains, s);
      const byPlayer = new Map(jobs.map((job) => [job.player, job]));
      const durationMs = stepMs(jobs, times);
      const title = STEP_TITLES[mainTask(jobs)];
      const panel = new DonePanel(ctx, { title, players: seatOrder(byPlayer.keys()) });
      const here = saved?.step === s ? saved : undefined;
      const r: StepRun = {
        step: s,
        jobs: byPlayer,
        panel,
        live: null,
        draw: null,
        text: null,
        gone: new Map((here?.jobs ?? []).filter((j) => !byPlayer.has(j.player) && !ctx.player(j.player)).map((j) => [j.player, j])),
        drafts: new Map(Object.entries(here?.drafts ?? {})),
        drawn: null,
        written: null,
        ended: false,
      };
      run = r;

      const drawers = seatOrder(jobs.filter((j) => j.task === 'draw').map((j) => j.player));
      const writers = seatOrder(jobs.filter((j) => j.task !== 'draw').map((j) => j.player));
      // Someone who left while the host was away keeps their picture so far or their draft, as on leaving.
      const goneSketches: Record<PlayerId, Drawing> = {};
      const goneDrafts: Record<PlayerId, string> = {};
      for (const [id, job] of r.gone) {
        const sketch = here?.sketches?.[id];
        const draft = r.drafts.get(id);
        if (job.task === 'draw' && sketch && !isBlankDrawing(sketch)) goneSketches[id] = sketch;
        if (job.task !== 'draw' && draft) goneDrafts[id] = draft;
      }
      const drawSaved = here?.draw ? { leftMs: here.draw.leftMs, answers: { ...goneSketches, ...here.draw.answers } } : undefined;
      const textSaved = here?.text ? { leftMs: here.text.leftMs, answers: { ...goneDrafts, ...here.text.answers } } : undefined;
      // One clock: a part that ended early (everyone in) saved 0 left, so the other's time is the step's.
      const leftMs = drawSaved && textSaved ? Math.max(drawSaved.leftMs, textSaved.leftMs) : (drawSaved?.leftMs ?? textSaved?.leftMs ?? durationMs);
      panel.timer({ endsAt: ctx.time.now() + leftMs, totalMs: durationMs });

      // When some draw and some write in one step, two phases run on one clock: only
      // the drawing one ticks, so the countdown is not heard twice.
      const both = drawers.length > 0 && writers.length > 0;
      const answered = (player: Player, quiet = false): void => {
        panel.finish(player.id);
        if (quiet) ctx.audio.sfx('ready', { color: colorIndex(player.color.id) });
        save();
      };
      const partEnded = (): void => {
        if (r !== run || r.ended) return;
        if ((r.draw && !r.drawn) || (r.text && !r.written)) return;
        endStep(r);
      };

      /** Pictures so far saved before a host refresh, for those who have not finished. */
      const kept: Record<PlayerId, Drawing> = here?.sketches ?? {};
      if (drawers.length > 0) {
        const live = new LiveDrawings({ aspect: PAD_ASPECT, bg: DRAW_PAD_PAPER, time: ctx.time });
        r.live = live;
        r.draw = drawingPhase(ctx, {
          players: drawers,
          durationMs,
          title,
          // This step's pad only: a phone back from a drop cannot send an older step's picture or Done into it.
          partId: stepPadId(s),
          live,
          aspect: PAD_ASPECT,
          bg: DRAW_PAD_PAPER,
          resume: drawSaved,
          screen: (player, timer) => formFor(s, byPlayer.get(player.id)!, timer),
          onAnswer: (player) => answered(player),
          onEnd: (answers) => {
            r.drawn = answers;
            partEnded();
          },
        });
      }
      if (writers.length > 0) {
        r.text = textPhase(ctx, {
          players: writers,
          durationMs,
          title,
          maxLength: PROMPT_LENGTH,
          resume: textSaved,
          sounds: !both,
          screen: (player, timer) => formFor(s, byPlayer.get(player.id)!, timer),
          // Not sent by the time-out, or gone: the words typed so far count.
          fallback: (player) => r.drafts.get(player.id),
          leaver: (player, answer) => answer ?? r.drafts.get(player.id),
          onAnswer: (player) => answered(player, both),
          onEnd: (answers) => {
            r.written = answers;
            partEnded();
          },
        });
      }
      for (const id of [...Object.keys(drawSaved?.answers ?? {}), ...Object.keys(textSaved?.answers ?? {})]) panel.finish(id);

      r.draw?.start();
      r.text?.start();
      // The phase gave each drawer a fresh page as it handed out the screens: put back
      // the pictures saved before a refresh, on the board only (never as a pad's value).
      if (r.live && r.draw) {
        for (const p of drawers) {
          const sketch = kept[p.id];
          if (sketch && !r.draw.has(p.id) && !isBlankDrawing(sketch)) r.live.set(p.id, sketch);
        }
      }
      if (jobs.length === 0) endStep(r);
      // Saved once the clocks run, so the time left is the phase's own.
      save();
    };

    /** Chains nobody started (their player left, or wrote nothing) get a prompt from the list. */
    const dealPrompts = (): void => {
      const missing = unstarted(chains);
      if (missing.length === 0) return;
      const used = chains.flatMap((c) => c.entries.filter((e) => e.kind === 'text').map((e) => (e.kind === 'text' ? e.text : '')));
      const dealt = dealFrom(ctx.random, TELEPHONE_PROMPTS, missing.length, used);
      missing.forEach((c, i) => {
        const text = dealt[i];
        if (text) chains[c]!.entries.push({ kind: 'text', author: null, text });
      });
    };

    const endStep = (r: StepRun): void => {
      if (r.ended) return;
      r.ended = true;
      r.panel.timer(null);
      // A blank page or no words: the chain skips this player and goes on from its last entry.
      for (const [id, drawing] of r.drawn ?? []) {
        const job = r.jobs.get(id) ?? r.gone.get(id);
        if (job?.task !== 'draw' || isBlankDrawing(drawing)) continue;
        chains[job.chain]!.entries.push({ kind: 'drawing', author: id, drawing: compactDrawing(drawing) });
      }
      for (const [id, raw] of r.written ?? []) {
        const job = r.jobs.get(id) ?? r.gone.get(id);
        const text = sanitizeText(raw, PROMPT_LENGTH);
        if (!job || job.task === 'draw' || !text) continue;
        chains[job.chain]!.entries.push({ kind: 'text', author: id, text });
      }
      if (r.step === 0) dealPrompts();
      r.draw?.destroy();
      r.text?.destroy();

      step = r.step + 1;
      mode = 'passing';
      ctx.controller.set('all', watchScreen());
      ctx.audio.sfx('whoosh');
      save();
      const next = step;
      ctx.time.after(PASS_MS, () => {
        if (dead || mode !== 'passing' || step !== next) return;
        const last = next >= order.steps;
        const card = last ? ALBUM_CARD : STEP_CARDS[mainTask(jobsFor(order, chains, next))];
        // The card runs on real time: the game may have been quit while it showed.
        void ctx.hud.interstitial(card, { ms: CARD_MS }).then(() => {
          if (dead || mode !== 'passing' || step !== next) return;
          if (last) startAlbum(0);
          else beginStep(next);
        });
      });
    };

    // --- The album ---

    const showScores = (): void => {
      const points = pointsFromLikes(chains, likes);
      ctx.hud.scores(seatOrder(everyone.keys()).map((p) => ({ playerId: p.id, value: points.get(p.id) ?? 0 })));
    };

    const saveLikesSoon = (): void => {
      if (likeSave) return;
      likeSave = ctx.time.after(LIKE_SAVE_MS, () => {
        likeSave = null;
        save();
      });
    };

    const closeLikes = (i: number): void => {
      if (!liking || liking.chain !== i || !album) return;
      liking.cancel();
      liking = null;
      ctx.hud.timer(null);
      albumAt = i + 1;
      albumShown = 0;
      save();
      album.next();
    };

    const checkAllLiked = (): void => {
      const l = liking;
      if (!l || l.closing) return;
      // A phone that has dropped cannot press Done: nobody waits for it.
      for (const id of l.voters) if (!l.done.has(id) && ctx.player(id)?.connected) return;
      l.closing = true;
      l.cancel();
      l.cancel = ctx.time.after(LIKES_DONE_MS, () => closeLikes(l.chain));
    };

    /**
     * The entries of a chain a player may like. Someone who has left is no longer
     * on the phones' roster, so their entries are shown by name (and a pencil for
     * a drawing) rather than by a face the phone cannot draw.
     */
    const likeOptions = (chain: Chain, viewer: PlayerId): ChoiceOption[] => entryOptions(chain, viewer, { ctx, known: (id) => everyone.get(id) });

    const openLikes = (i: number): void => {
      const chain = shown[i];
      if (!chain) return;
      const timer = ctx.time.timerBar(TIMER_ID, LIKE_MS);
      const l: Liking = { chain: i, voters: new Set(), done: new Set(), cancel: ctx.time.after(LIKE_MS, () => closeLikes(i)), closing: false };
      liking = l;
      for (const p of ctx.players) {
        const options = likeOptions(chain, p.id);
        if (options.length === 0) {
          ctx.controller.set(p, watchScreen({ timer }));
          continue;
        }
        l.voters.add(p.id);
        const screen = likeScreen({ options, timer, selected: selectionOf(likes, chain, p.id) });
        // A Done to press, so the album moves on once everyone has liked what they want.
        // Without one, the list sends its choice on every tap.
        if (screen.content.type === 'choice') screen.content.submitLabel = LIKES_DONE_LABEL;
        ctx.controller.set(p, screen);
      }
      ctx.controller.buzz([...l.voters], 'turn');
      ctx.hud.timer({ endsAt: ctx.time.now() + LIKE_MS, totalMs: LIKE_MS });
      checkAllLiked();
    };

    /**
     * The album from chain `from`. After a host refresh, `upTo` is how many of
     * that chain's entries were on show: they show again at once, and the
     * reveal goes on from the last of them.
     */
    const startAlbum = (from: number, upTo = 0): void => {
      mode = 'album';
      step = order.steps;
      shown = albumChains(chains);
      albumAt = from;
      albumShown = upTo;
      if (from >= shown.length) {
        finish();
        return;
      }
      save();
      album = new Album(ctx, shown, {
        style: 'reveal',
        holdMs: null,
        player: (id) => everyone.get(id),
        entryMs: (entry, k, chain) => {
          if (chain === shown[from] && k < upTo - 1) return 0;
          return entry.kind === 'text' ? REVEAL_TEXT_MS : REVEAL_DRAWING_MS;
        },
        onChainStart: (i) => {
          albumAt = i;
          albumShown = 0;
          ctx.controller.set('all', watchScreen());
          save();
        },
        onEntry: (_i, k) => {
          albumShown = k + 1;
          save();
        },
        onChainShown: (i) => {
          albumShown = (shown[i]?.entries.length ?? 0) + 1;
          save();
          openLikes(i);
        },
        onDone: () => finish(),
      });
      // Likes given before a host refresh show again.
      shown.forEach((chain, c) => {
        chain.entries.forEach((_, e) => {
          const by = likersOf(likes, chain, e);
          if (by.length > 0) album!.mark(c, e, by);
        });
      });
      showScores();
      album.play(from);
    };

    // Words being typed, kept for the time-out (never shown anywhere before the album).
    ctx.input.on(TEXT_ID, 'draft', (player, event) => {
      const r = run;
      if (mode !== 'steps' || !r || r.ended || !r.text?.running || r.text.has(player.id)) return;
      if (r.jobs.get(player.id)?.task === 'draw') return;
      const text = sanitizeText(event.text, PROMPT_LENGTH);
      if (text) r.drafts.set(player.id, text);
      else r.drafts.delete(player.id);
    });

    ctx.input.on(PICK_ID, (player, event) => {
      const l = liking;
      if (mode !== 'album' || !l || !album || (event.n !== 'pick' && event.n !== 'choose')) return;
      const chain = shown[l.chain];
      if (!chain || !l.voters.has(player.id)) return;
      const before = new Set(selectionOf(likes, chain, player.id));
      const changed = setLikes(likes, chain, player.id, event.ids);
      for (const e of changed) {
        album.mark(l.chain, e, likersOf(likes, chain, e));
        const author = chain.entries[e]?.author;
        const added = !before.has(String(e));
        const who = author ? everyone.get(author) : undefined;
        if (added) ctx.audio.sfx('score', { color: who ? colorIndex(who.color.id) : undefined, gain: 0.6 });
      }
      if (changed.length > 0) {
        showScores();
        saveLikesSoon();
      }
      // Done is a choose; any change after it is a pick, and the player is not done after all.
      if (event.n === 'choose') l.done.add(player.id);
      else if (changed.length > 0) l.done.delete(player.id);
      checkAllLiked();
    });

    // --- The end ---

    const finish = (): void => {
      if (mode === 'over') return;
      mode = 'over';
      liking?.cancel();
      liking = null;
      likeSave?.();
      ctx.hud.timer(null);
      const points = pointsFromLikes(chains, likes);
      const ids = ctx.players.map((p) => p.id);
      const awards: Award[] = leaders(ids, points).map((id) => ({ playerId: id, title: 'Most likes', value: String(points.get(id) ?? 0) }));
      const doodle = topEntry(chains, likes, 'drawing');
      if (doodle && ctx.player(doodle.author)) awards.push({ playerId: doodle.author, title: 'Best doodle', value: String(doodle.likes) });
      const words = topEntry(chains, likes, 'text');
      if (words && ctx.player(words.author)) awards.push({ playerId: words.author, title: 'Best line', value: String(words.likes) });
      ctx.end({ placements: placementsFromPoints(ids, points), awards });
    };

    // --- Players ---

    ctx.on('playerLeft', (player) => {
      if (order.has(player.id)) order.remove(player.id);
      // Their picture so far stays on the live board: the drawing phase keeps it as their drawing.
      if (run && !run.ended) run.panel.remove(player.id);
      if (liking) {
        liking.voters.delete(player.id);
        liking.done.delete(player.id);
        checkAllLiked();
      }
      if (mode === 'album') showScores();
    });

    ctx.on('playerDisconnected', () => checkAllLiked());

    ctx.on('playerReconnected', (player) => {
      // The like screen comes back as it was first sent: put this player's likes back on it.
      const l = liking;
      const chain = l ? shown[l.chain] : undefined;
      if (l && chain && l.voters.has(player.id)) ctx.controller.patch(player, PICK_ID, { selected: selectionOf(likes, chain, player.id) });
    });

    // Something to doodle on while the rules are read; nothing drawn here is kept.
    // After a host refresh mid-step the phones keep what they had until GO, when
    // the step carries on with the same screens: a picture or words in progress stay put.
    if (!resume) ctx.controller.set('all', drawScreen({ prompt: 'Warm up', pad: { live: false, aspect: PAD_ASPECT } }));
    else if (step >= order.steps) ctx.controller.set('all', watchScreen());

    /** Where the panel of who has finished goes: above the row of steps. */
    const panelArea = (): Rect => {
      const safe = ctx.stage.safe;
      return { x: safe.x, y: BELOW_HUD, w: safe.w, h: safe.y + safe.h - BELOW_HUD - 110 };
    };
    /** Where the album goes: below the score strip, which takes two rows in a big room. */
    const albumArea = (): Rect => {
      const safe = ctx.stage.safe;
      const top = Math.max(safe.y, everyone.size >= STRIP_WRAPS_FROM ? BELOW_TWO_ROWS : BELOW_HUD);
      return { x: safe.x, y: top, w: safe.w, h: safe.y + safe.h - top };
    };

    return {
      start() {
        ctx.hud.scores(null);
        // Through a step, the clock and the pictures so far are saved now and then, so a
        // refresh carries on where it was.
        ctx.time.every(STEP_SAVE_MS, () => {
          const r = run;
          if (mode === 'steps' && r && !r.ended) save();
        });
        if (step >= order.steps) startAlbum(albumAt ?? 0, albumShown);
        else beginStep(step, resume);
      },

      render(g) {
        const t = ctx.theme;
        drawTable(g, t, ctx.stage.width, ctx.stage.height);
        if (mode === 'album' || mode === 'over') {
          album?.render(g, albumArea());
          return;
        }
        run?.panel.render(g, panelArea());
        const safe = ctx.stage.safe;
        const bob = (ctx.time.now() % 1400) / 1400;
        drawSteps(g, t, plan, Math.min(step, plan.length), ctx.stage.width / 2, safe.y + safe.h - 46, bob);
      },

      destroy() {
        dead = true;
        run?.draw?.destroy();
        run?.text?.destroy();
        run = null;
        album?.destroy();
        album = null;
        liking?.cancel();
        liking = null;
        likeSave?.();
      },
    };
  },
});

// Doodle Demo: every piece of the doodle kit in one short game, so it can be
// played and looked at on the dev wall. Development builds only.
//
//   1. Draw    everyone draws a dealt prompt          drawingPhase + drawScreen
//   2. Copy    everyone copies someone else's drawing  PassingOrder + copyScreen
//   3. Describe (3+ players) what the copy shows       textPhase + describeScreen
//   4. Replay  the first drawings redraw on the TV     Replay + drawEntry
//   5. Album   one or two chains revealed, with likes  Album 'reveal' + likeScreen
//              then one or two as flipbooks             Album 'flipbook'
//   6. Vote    favourite chain, the board on the TV    choicePhase + voteScreen + overview
//              and a row of who has voted              DonePanel 'row'
//   7. End     points for votes on your chain          tally + placementsFromPoints
//
// The TV never shows a drawing while people are drawing: only who has finished.
//
// A host refresh carries on where it was: a step or the vote with the answers
// already in and the time it had left (saved as they come and every few
// seconds); the replay and the album from their start. Phones are left as
// they are until GO, so a drawing in progress stays on its pad, and the pad
// sends it to the host again at GO.

import type { AvatarSpec } from '../../../../shared/avatar.ts';
import type { Drawing } from '../../../../shared/controller.ts';
import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  Album,
  COPYCAT_PROMPTS,
  PICK_ID,
  PassingOrder,
  Replay,
  TIMER_ID,
  blankDrawing,
  boardArea,
  chainOptions,
  choicePhase,
  compactDrawing,
  copyScreen,
  dealFrom,
  describeScreen,
  drawEntry,
  drawScreen,
  drawingPhase,
  entryOptions,
  leaders,
  likeScreen,
  placementsFromPoints,
  replayDuration,
  stepPadId,
  tally,
  textPhase,
  voteScreen,
  watchScreen,
} from '../_doodle-kit/index.ts';
import type { Chain, PassingState, PhaseSnapshot, PrivatePhase } from '../_doodle-kit/index.ts';
import { manifest } from './manifest.ts';

type Stage = 'steps' | 'replay' | 'album' | 'vote' | 'over';

interface Saved {
  stage: Stage;
  step: number;
  order: PassingState;
  chains: Chain[];
  /** Everyone who started, so the replay and album still name those who left before a refresh. */
  cast: { id: PlayerId; index: number; name: string; avatar: AvatarSpec }[];
  /** The step or vote in progress: time left and the answers in (drawings compacted). */
  phase?: PhaseSnapshot<Drawing | string | string[]> | null;
}

/** Replays start this far apart on the TV. */
const REPLAY_STAGGER_MS = 700;
const REPLAY_MAX_MS = 2400;
const LIKE_MS = 6000;
const VOTE_MS = 15_000;
const RESULT_MS = 3500;
/** How often a step or the vote in progress is saved, so a refresh keeps its clock. */
const SAVE_EVERY_MS = 5000;

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const seconds = Number(ctx.options.seconds) || 25;
    // Everyone who started, kept after they leave (and over a refresh) so the album still has their name and face.
    const everyone = new Map<PlayerId, Player>(ctx.players.map((p) => [p.id, p]));
    for (const m of resume?.cast ?? []) {
      if (!everyone.has(m.id)) everyone.set(m.id, { ...m, color: playerColor(m.avatar.color), connected: false });
    }
    const cast = [...everyone.values()].map(({ id, index, name, avatar }) => ({ id, index, name, avatar }));
    // On the phones, a player who has left is shown by the name kept here.
    const faces = { ctx, known: (id: PlayerId) => everyone.get(id) };
    const ids = ctx.players.map((p) => p.id);
    const order = resume ? PassingOrder.load(resume.order) : new PassingOrder(ids, Math.min(ids.length, 3), ctx.random);
    // Anyone who left while the host was away is given nothing more.
    for (const id of order.players) if (order.has(id) && !ctx.player(id)) order.remove(id);
    const prompts = dealFrom(ctx.random, COPYCAT_PROMPTS, order.chains);
    const chains: Chain[] =
      resume?.chains ??
      order.players.map((owner, i) => ({ id: owner, owner, entries: [{ kind: 'text' as const, author: null, text: prompts[i]! }] }));

    let stage: Stage = resume?.stage ?? 'steps';
    let step = resume?.step ?? 0;
    let dead = false;
    let phase: PrivatePhase<Drawing> | PrivatePhase<string> | PrivatePhase<string[]> | null = null;
    /** Answers in so far in the step or vote running, for the checkpoint. */
    let answers: Record<PlayerId, Drawing | string | string[]> = {};
    /** The step or vote to carry on after a host refresh, used once. */
    let carry: PhaseSnapshot<Drawing | string | string[]> | null = resume?.phase ?? null;
    let album: Album | null = null;
    let replays: { chain: number; entry: number; replay: Replay }[] = [];
    const stops: (() => void)[] = [];

    // Before GO everyone watches. After a host refresh mid-step the phones keep
    // what they had until the step carries on at GO, so a drawing stays put.
    if (!resume || resume.stage !== 'steps') ctx.controller.set('all', watchScreen());

    const save = (): void => {
      const running = phase?.running && (stage === 'steps' || stage === 'vote');
      ctx.checkpoint({ stage, step, order: order.save(), chains, cast, phase: running ? { leftMs: phase!.leftMs(), answers } : null });
    };
    /** The saved step or vote, once: only the first one after a refresh carries on. */
    const takeCarry = <T,>(): PhaseSnapshot<T> | undefined => {
      const snapshot = carry as PhaseSnapshot<T> | null;
      carry = null;
      return snapshot ?? undefined;
    };
    const chainAt = (index: number): Chain => chains[index]!;

    /** Shows a card between parts; it runs on real time, so check the game is still on after. */
    const card = (title: string, then: () => void): void => {
      void ctx.hud.interstitial(title, { ms: 1400 }).then(() => {
        if (!dead) then();
      });
    };

    // --- 1 to 3: the private steps ---------------------------------------------

    const runStep = (): void => {
      stage = 'steps';
      answers = {};
      if (step >= order.steps) return startReplay();
      const jobs = order.assignments(step);
      const kind = step === 2 ? 'describe' : 'draw';
      const ms = Math.round((step === 0 ? 1 : step === 1 ? 0.7 : 0.6) * seconds * 1000);
      const workers = jobs
        .filter(({ chain }) => kind === 'draw' || chainAt(chain).entries.at(-1)?.kind === 'drawing')
        .map(({ player }) => ctx.player(player))
        .filter((p): p is Player => p !== undefined);
      const lastOf = (player: Player) => chainAt(order.chainOf(player.id, step)!).entries.at(-1)!;
      const next = (): void => {
        step += 1;
        phase = null;
        ctx.controller.set('all', watchScreen());
        runStep();
      };
      const snapshot = takeCarry<Drawing | string>();
      if (snapshot) answers = { ...snapshot.answers };
      const add = (player: PlayerId, entry: Chain['entries'][number]): void => {
        const chain = order.chainOf(player, step);
        if (chain !== null) chainAt(chain).entries.push(entry);
      };
      if (kind === 'draw') {
        // A pad of its own for each step: a phone that drops across the change cannot send the last one's picture.
        const pad = { id: stepPadId(step) };
        phase = drawingPhase(ctx, {
          partId: pad.id,
          players: workers,
          durationMs: ms,
          title: step === 0 ? 'Draw!' : 'Copy!',
          resume: snapshot as PhaseSnapshot<Drawing> | undefined,
          screen: (player, timer) => {
            const last = lastOf(player);
            return last.kind === 'drawing' ? copyScreen({ drawing: last.drawing, timer, pad }) : drawScreen({ prompt: last.text, timer, pad });
          },
          onAnswer: (player, drawing) => {
            answers[player.id] = compactDrawing(drawing);
            save();
          },
          onEnd: (drawings) => {
            for (const [id, d] of drawings) add(id, { kind: 'drawing', author: id, drawing: compactDrawing(d) });
            next();
          },
        });
      } else {
        phase = textPhase(ctx, {
          players: workers,
          durationMs: ms,
          title: 'Describe!',
          resume: snapshot as PhaseSnapshot<string> | undefined,
          screen: (player, timer) => {
            const last = lastOf(player);
            return describeScreen({ drawing: last.kind === 'drawing' ? last.drawing : blankDrawing(), timer });
          },
          onAnswer: (player, text) => {
            answers[player.id] = text;
            save();
          },
          onEnd: (texts) => {
            for (const [id, text] of texts) add(id, { kind: 'text', author: id, text });
            next();
          },
        });
      }
      for (const p of ctx.players) if (!workers.includes(p)) ctx.controller.set(p, watchScreen());
      phase.start();
      save();
    };

    // --- 4: the first drawings, redrawn ----------------------------------------

    const startReplay = (): void => {
      stage = 'replay';
      save();
      ctx.controller.set('all', watchScreen());
      card('Replay', () => {
        replays = [];
        chains.forEach((chain, i) => {
          const entry = chain.entries.findIndex((e) => e.kind === 'drawing');
          const first = chain.entries[entry];
          if (!first || first.kind !== 'drawing') return;
          const durationMs = Math.min(REPLAY_MAX_MS, replayDuration(first.drawing));
          replays.push({ chain: i, entry, replay: new Replay(ctx.time, first.drawing, { durationMs, delayMs: replays.length * REPLAY_STAGGER_MS }) });
        });
        const total = replays.length * REPLAY_STAGGER_MS + REPLAY_MAX_MS + 1500;
        ctx.time.after(total, () => {
          if (!dead) startAlbum();
        });
      });
    };

    // --- 5: the album ------------------------------------------------------------

    const startAlbum = (): void => {
      stage = 'album';
      save();
      const n = chains.length;
      const revealCount = n <= 3 ? 1 : 2;
      const flipCount = Math.max(1, Math.min(2, n - revealCount));
      const revealed = chains.slice(0, revealCount);
      const flipped = n > revealCount ? chains.slice(revealCount, revealCount + flipCount) : chains.slice(0, 1);
      const likes = new Map<PlayerId, string[]>();
      let current = 0;

      card('Album', () => {
        const reveal = new Album(ctx, revealed, {
          style: 'reveal',
          holdMs: null,
          player: (id) => everyone.get(id),
          onChainStart: (i) => {
            current = i;
            likes.clear();
            ctx.controller.set('all', watchScreen());
          },
          onChainShown: (i) => {
            const timer = ctx.time.timerBar(TIMER_ID, LIKE_MS);
            for (const p of ctx.players) ctx.controller.set(p, likeScreen({ options: entryOptions(revealed[i]!, p.id, faces), timer }));
            ctx.time.after(LIKE_MS, () => {
              if (!dead && album === reveal) reveal.next();
            });
          },
          onDone: () => {
            ctx.controller.set('all', watchScreen());
            album = new Album(ctx, flipped, { style: 'flipbook', player: (id) => everyone.get(id), onDone: () => startVote() });
            album.play();
          },
        });
        stops.push(
          ctx.input.on(PICK_ID, 'pick', (player, e) => {
            if (album !== reveal) return;
            likes.set(player.id, e.ids);
            const chain = revealed[current]!;
            chain.entries.forEach((_, k) => {
              const by = [...likes].filter(([, picked]) => picked.includes(String(k))).map(([id]) => id);
              reveal.mark(current, k, by);
            });
          }),
        );
        album = reveal;
        reveal.play();
      });
    };

    // --- 6 and 7: the vote and the end -------------------------------------------

    const startVote = (): void => {
      stage = 'vote';
      answers = {};
      const snapshot = takeCarry<string[]>();
      if (snapshot) answers = { ...snapshot.answers };
      const board = new Album(ctx, chains, { style: 'reveal', player: (id) => everyone.get(id) });
      board.overview();
      album = board;
      phase = choicePhase(ctx, {
        durationMs: VOTE_MS,
        title: 'Vote!',
        resume: snapshot,
        screen: (player, timer) => voteScreen({ options: chainOptions(chains, player.id, faces), timer }),
        onAnswer: (player, ids) => {
          answers[player.id] = ids;
          save();
        },
        onEnd: (ballots) => {
          phase = null;
          ctx.hud.timer(null);
          const votes = tally(ballots, { skip: (voter, id) => id === voter });
          chains.forEach((chain, i) => {
            const by = [...ballots].filter(([voter, ids]) => voter !== chain.id && ids.includes(chain.id)).map(([voter]) => voter);
            board.mark(i, null, by);
          });
          // A refresh during the result carries on from a vote with no time left and these ballots.
          ctx.checkpoint({ stage: 'vote', step, order: order.save(), chains, cast, phase: { leftMs: 0, answers: Object.fromEntries(ballots) } });
          stage = 'over';
          ctx.controller.set('all', watchScreen());
          ctx.audio.sfx('reveal');
          ctx.time.after(RESULT_MS, () => {
            if (dead) return;
            const points = new Map(ctx.players.map((p) => [p.id, votes.get(p.id) ?? 0]));
            const playing = ctx.players.map((p) => p.id);
            ctx.end({
              placements: placementsFromPoints(playing, points),
              awards: leaders(playing, points).map((id) => ({ playerId: id, title: 'Most votes', value: String(points.get(id)) })),
            });
          });
        },
      });
      phase.start();
      save();
      // The row of voters has no clock: the HUD's shows the time left.
      ctx.hud.timer({ endsAt: ctx.time.now() + phase.leftMs(), totalMs: VOTE_MS });
    };

    ctx.on('playerLeft', (player) => {
      order.remove(player.id);
      delete answers[player.id];
    });

    // --- The TV ------------------------------------------------------------------

    const drawReplays = (g: CanvasRenderingContext2D, box: Rect): void => {
      const n = replays.length;
      if (n === 0) return;
      let cols = 1;
      let size = 0;
      for (let c = 1; c <= n; c++) {
        const rows = Math.ceil(n / c);
        const s = Math.min(box.w / c, box.h / rows);
        if (s > size) {
          size = s;
          cols = c;
        }
      }
      const rows = Math.ceil(n / cols);
      replays.forEach(({ chain, entry, replay }, i) => {
        const row = Math.floor(i / cols);
        const inRow = Math.min(cols, n - row * cols);
        const x = box.x + (box.w - inRow * size) / 2 + (i - row * cols) * size;
        const y = box.y + (box.h - rows * size) / 2 + row * size;
        const e = chainAt(chain).entries[entry]!;
        drawEntry(ctx, g, e, { x: x + 14, y: y + 14, w: size - 28, h: size - 28 }, {
          author: e.author ? (everyone.get(e.author) ?? null) : null,
          row: e.author !== null,
          progress: replay.progress(),
          seed: i,
        });
      });
    };

    return {
      start() {
        ctx.time.every(SAVE_EVERY_MS, () => {
          if (!dead && phase?.running) save();
        });
        if (stage === 'steps') runStep();
        else if (stage === 'replay') startReplay();
        else if (stage === 'album') startAlbum();
        else startVote();
      },

      render(g) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        const box = boardArea(ctx);
        if (stage === 'steps') phase?.render(g);
        else if (stage === 'replay') drawReplays(g, box);
        else if (stage === 'album') album?.render(g, box);
        else if (stage === 'vote' || stage === 'over') {
          const strip = 150;
          album?.render(g, { x: box.x, y: box.y, w: box.w, h: box.h - strip - 16 });
          phase?.panel.render(g, { x: box.x, y: box.y + box.h - strip, w: box.w, h: strip }, 'row');
        }
      },

      destroy() {
        dead = true;
        phase?.destroy();
        album?.destroy();
        for (const stop of stops) stop();
      },
    };
  },
});

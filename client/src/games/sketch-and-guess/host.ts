// Sketch & Guess (PLAN 6.7): players take turns as the artist. The artist picks
// one of three words on their phone and draws it; the strokes appear live on
// the TV while everyone else types guesses. The rules are in rules.ts; this
// file joins them to the platform and the doodle kit: the phones, the TV, the
// sounds and the checkpoints.
//
// What stays secret, and where it is kept so:
//   - the three words and the word itself go to the artist's phone only
//     (`screenFor`, which builds every screen from `match.view`, the rules'
//     view of what each phone may know);
//   - the TV shows hint letters and blanks (`hintSlots` of the letters given
//     away) until the turn is over, and only then the word (`match.tvWord()`);
//   - a right guess shows as "Sam got it!" and nothing else, a close one is
//     told to that guesser alone, and the feed of wrong guesses only takes
//     guesses nowhere near the word (`judgeGuess`);
//   - nothing is spoken.

import { DRAW_PAD_PAPER } from '../../../../shared/controller.ts';
import type { ControllerScreen, Drawing, StatusPanelPart, TimerBarPart } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  DonePanel,
  GUESS_LENGTH,
  LiveDrawings,
  PAD_ID,
  PICK_ID,
  STATUS_ID,
  TEXT_ID,
  TIMER_ID,
  WordDealer,
  blankDrawing,
  cloneDrawing,
  doneScreen,
  drawScreen,
  drawSheet,
  guessPatch,
  guessScreen,
  hintSlots,
  hintText,
  isBlankDrawing,
  isCloseGuess,
  isCorrectGuess,
  leaders,
  normalizeGuess,
  pickWordScreen,
  placementsFromPoints,
  revealOrder,
  sanitizeText,
  stripSize,
  watchScreen,
} from '../_doodle-kit/index.ts';
import { bodyFont, clipText, displayFont, drawBubble, drawCardBack, drawHintTiles, drawPencil, drawTick, pop } from './art.ts';
import { manifest } from './manifest.ts';
import { ARTIST_MAX, CLOSE_NOTE_MS, DRAW_SECONDS, FEED_SIZE, GUESS_MAX, Match, PICK_MS, passesFor } from './rules.ts';
import type { MatchSave, Phase } from './rules.ts';

/**
 * The checkpoint: the match, the words dealt so far, the picture on the board
 * (whole, not thinned, so the board can hold it through the pad's resend after
 * a host refresh), and whether the artist pressed Done.
 */
export interface Saved extends MatchSave {
  usedWords: string[];
  drawing: Drawing | null;
  artistDone?: boolean;
}

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** The draw pad's shape (width / height): square suits a phone held upright and the TV's board. */
export const BOARD_ASPECT = 1;
/** The picture so far is saved at most this often while it changes, and the clock at least this often. */
export const SAVE_EVERY_MS = 1_000;
export const SAVE_CLOCK_MS = 5_000;
/** Ticks for the last seconds of a drawing, and the tense music from here. */
export const TICK_FROM_S = 5;
export const TENSE_FROM_S = 10;
/** An award shared by more players than this is not given. */
export const MAX_SHARED_AWARD = 2;
/** Shown in the empty guess box after a close guess. */
export const CLOSE_NOTE = 'Close!';
/** The oldest wrong guesses in the TV's feed fade to this, and no lower: still readable in every theme. */
export const FEED_FADE_MIN = 0.78;

/**
 * Where everything goes on the TV. From seven players the score strip may wrap
 * onto a second row (sooner with a wide theme font, such as Arcade's), so
 * everything starts lower.
 */
/** The most one player can score in a game: the most a guess or a drawing gets, once a turn. */
export function maxScore(playerCount: number, passes: number): number {
  return Math.max(GUESS_MAX, ARTIST_MAX) * playerCount * passes;
}

export function layout(playerCount: number): { board: Rect; hint: Rect; artist: Rect; feed: Rect; row: Rect } {
  const top = playerCount > 6 ? 250 : 196;
  const bottom = 1016;
  const size = bottom - top;
  const board = { x: 110, y: top, w: size, h: size };
  const x = board.x + size + 64;
  const w = 1824 - x;
  return {
    board,
    hint: { x, y: top, w, h: 124 },
    artist: { x, y: top + 140, w, h: 132 },
    feed: { x, y: top + 290, w, h: bottom - 140 - (top + 290) },
    row: { x, y: bottom - 124, w, h: 124 },
  };
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const drawMs = Number(ctx.options.seconds ?? DRAW_SECONDS.default) * 1000;
    const passes = Number(ctx.options.rounds ?? passesFor(ctx.players.length));
    // A player can score at most 10 a turn, and every player has a turn each pass.
    stripSize(ctx, { digits: maxScore(ctx.players.length, passes) >= 100 ? 3 : 2 });
    const dealer = new WordDealer(ctx.random, { used: resume?.usedWords });
    // With the game clock the board keeps its picture through the pad's resend
    // (after a drop, or at GO after a host refresh) instead of blinking blank.
    const live = new LiveDrawings({ aspect: BOARD_ASPECT, bg: DRAW_PAD_PAPER, time: ctx.time });
    /** The guessers' "who got it" row for this turn. */
    let panel: DonePanel | null = null;
    /** The phase's timer bar on the phones. */
    let timer: TimerBarPart | undefined;
    /** When each hint letter came out (slot index -> game time), for the pop on the TV. */
    const poppedAt = new Map<number, number>();
    let revealAt = 0;
    let artistDone = false;
    /** The name of an artist who left during their turn, for the reveal. */
    let leftArtist = '';
    /** The checkpoint says the artist had pressed Done (a host refresh mid-drawing). */
    let resumedDone = resume?.phase === 'draw' && resume.artistDone === true;
    let lastSecond = -1;
    let lastSave = -Infinity;
    let savedVersion = -1;
    let dead = false;

    const name = (id: PlayerId | null): string => (id ? (ctx.player(id)?.name ?? '') : '');
    const seated = (): Player[] => [...ctx.players].sort((a, b) => a.index - b.index);
    const pointsOf = (id: PlayerId): number => match.points.get(id) ?? 0;

    // --- Phones ---------------------------------------------------------------

    const status = (part: Omit<StatusPanelPart, 'type' | 'id'>): StatusPanelPart => ({ type: 'status', id: STATUS_ID, ...part });

    /** The hint in the guess box. The kit holds a word's blanks together (no-break spaces inside a word). */
    const phoneHint = (): string => hintText(match.word(), match.shownPositions());

    /** Every screen is built from what the rules say this phone may know. */
    const screenFor = (player: Player): ControllerScreen => {
      const now = ctx.time.now();
      const view = match.view(player.id, now);
      switch (view.kind) {
        case 'pick':
          return pickWordScreen({ words: view.words, timer });
        case 'watch':
          return watchScreen({ timer, text: `${name(view.artist)} picks`, icon: 'pencil' });
        case 'draw':
          if (artistDone) return doneScreen({ timer, title: view.word });
          // No value: a pad that already has a picture (a host refresh) keeps
          // it and sends it all again. Only a phone coming back gets one
          // (playerReconnected).
          return drawScreen({ prompt: view.word, timer, pad: { aspect: BOARD_ASPECT } });
        case 'guess':
          return guessScreen({ timer, hint: phoneHint(), note: view.close ? CLOSE_NOTE : undefined, maxLength: GUESS_LENGTH });
        case 'got':
          return { template: 'message', timer, status: status({ icon: 'check', title: 'Got it', text: `+${view.points}`, tone: 'good', score: pointsOf(player.id) }) };
        case 'result':
          if (view.role === 'artist') {
            return { template: 'message', status: status({ icon: 'pencil', title: `+${view.points}`, tone: view.points > 0 ? 'good' : 'neutral', score: pointsOf(player.id) }) };
          }
          if (view.role === 'got') {
            return { template: 'message', status: status({ icon: 'check', title: 'Got it', text: `+${view.points}`, tone: 'good', score: pointsOf(player.id) }) };
          }
          return { template: 'message', status: status({ icon: 'tv', title: 'Missed', score: pointsOf(player.id) }) };
        case 'none':
          return watchScreen({});
      }
    };

    /** A new screen for one phone: only when its part in the game changes (a phase, got it, back from a drop). */
    const show = (player: Player): void => {
      ctx.controller.set(player, screenFor(player));
    };

    /**
     * A guesser's box with the latest hint and note, changed in place. Nothing
     * else touches a guesser's screen while they are still guessing.
     */
    const refreshGuess = (player: Player): void => {
      const now = ctx.time.now();
      if (match.phase !== 'draw' || match.view(player.id, now).kind !== 'guess') return;
      ctx.controller.patch(player, TEXT_ID, guessPatch({ hint: phoneHint(), note: match.closeNote(player.id, now) ? CLOSE_NOTE : undefined }));
    };

    const showAll = (): void => {
      for (const player of ctx.players) show(player);
    };

    const showScores = (): void => {
      ctx.hud.scores(seated().map((p) => ({ playerId: p.id, value: pointsOf(p.id) })));
    };

    // --- Checkpoints ----------------------------------------------------------

    const save = (): void => {
      const now = ctx.time.now();
      const state = match.save(now);
      if (!state) return;
      const artist = match.artist;
      const drawing = artist && state.phase !== 'pick' ? cloneDrawing(live.drawing(artist)) : null;
      ctx.checkpoint({ ...state, usedWords: dealer.used(), drawing, artistDone: state.phase === 'draw' && artistDone });
      lastSave = now;
      savedVersion = artist ? live.version(artist) : -1;
    };

    // --- The match ------------------------------------------------------------

    const newPanel = (): DonePanel => {
      const guessers = match.guessers().map((id) => ctx.player(id)).filter((p): p is Player => p !== undefined);
      const next = new DonePanel(ctx, { players: guessers });
      for (const id of match.guessed.keys()) next.finish(id);
      return next;
    };

    const onPhase = (phase: Phase, resumed: boolean): void => {
      if (dead) return;
      // Back from a host refresh the phase carries on quietly: no sound or buzz a second time.
      const sfx: typeof ctx.audio.sfx = (...args) => {
        if (!resumed) ctx.audio.sfx(...args);
      };
      const now = ctx.time.now();
      const artist = match.artist ? ctx.player(match.artist) : undefined;
      lastSecond = -1;
      switch (phase) {
        case 'pick':
          live.reset();
          leftArtist = '';
          artistDone = false;
          resumedDone = false;
          poppedAt.clear();
          panel = newPanel();
          timer = ctx.time.timerBar(TIMER_ID, PICK_MS, match.leftMs(now));
          showAll();
          ctx.hud.timer({ endsAt: match.phaseEnds, totalMs: PICK_MS });
          ctx.audio.music('chill');
          sfx('whoosh');
          if (artist && !resumed) ctx.controller.buzz(artist, 'turn');
          save();
          return;
        case 'draw':
          // Back from a host refresh after the artist pressed Done: still done.
          artistDone = resumedDone;
          resumedDone = false;
          panel ??= newPanel();
          for (const position of match.shownPositions()) poppedAt.set(position, -1e9);
          timer = ctx.time.timerBar(TIMER_ID, drawMs, match.leftMs(now));
          for (const player of ctx.players) show(player);
          ctx.hud.timer({ endsAt: match.phaseEnds, totalMs: drawMs });
          sfx('chime');
          save();
          return;
        case 'reveal':
          timer = undefined;
          // Back from a refresh, the word and the list are up at once, without popping in again.
          revealAt = resumed ? now - 3_000 : now;
          panel ??= newPanel();
          showAll();
          ctx.hud.timer(null);
          ctx.audio.music('chill');
          sfx(match.endReason === 'time' ? 'timer-end' : 'round-end');
          if (!resumed) {
            ctx.time.after(500, () => {
              if (!dead && match.phase === 'reveal') ctx.audio.sfx('reveal');
            });
          }
          save();
          return;
        case 'over':
          finish();
          return;
        default:
          return;
      }
    };

    const match: Match = new Match({
      players: seated().map((p) => p.id),
      drawMs,
      passes,
      random: ctx.random,
      words: { deal: () => dealer.deal(), revealOrder: (word) => revealOrder(word, ctx.random) },
      judge: { normalize: normalizeGuess, correct: isCorrectGuess, close: isCloseGuess },
      resume,
      events: {
        phase: onPhase,
        hint: () => {
          const now = ctx.time.now();
          const positions = match.shownPositions();
          const latest = positions.at(-1);
          if (latest !== undefined) poppedAt.set(latest, now);
          for (const id of match.guessers()) {
            const player = ctx.player(id);
            if (player) refreshGuess(player);
          }
          ctx.audio.sfx('pickup', { gain: 0.7 });
          save();
        },
        gotIt: (id, _points, gain) => {
          const player = ctx.player(id);
          if (!player) return;
          // Done for the turn: their box goes, so nothing more they send can count.
          show(player);
          // No banner: it would cover the drawing and the hint while others guess.
          // The feed says "got it!" and the row below ticks them off.
          panel?.finish(id);
          ctx.audio.sfx('score', { color: colorIndex(player.color.id) });
          ctx.controller.buzz(player, 'win');
          const artist = match.artist ? ctx.player(match.artist) : undefined;
          if (artist && gain > 0) ctx.controller.buzz(artist, 'tap');
          showScores();
          save();
        },
        close: (id) => {
          const player = ctx.player(id);
          if (!player) return;
          refreshGuess(player);
          ctx.controller.buzz(player, 'tap');
          ctx.time.after(CLOSE_NOTE_MS + 50, () => {
            const again = ctx.player(id);
            if (!dead && again) refreshGuess(again);
          });
        },
        skipped: (id) => {
          const player = ctx.player(id);
          if (player) ctx.hud.banner(`${player.name} is away`, { player });
        },
      },
    });

    // --- Input and players ----------------------------------------------------

    ctx.input.on(PICK_ID, 'choose', (player, e) => {
      const word = e.ids[0];
      if (word !== undefined) match.choose(player.id, word, ctx.time.now());
    });

    ctx.input.on(TEXT_ID, 'text', (player, e) => {
      const text = sanitizeText(e.text, GUESS_LENGTH);
      if (text) match.guess(player.id, text, ctx.time.now());
    });

    live.listen(ctx.input, PAD_ID, (player, event) => {
      if (player.id !== match.artist || match.phase !== 'draw' || artistDone) return;
      if (event.n === 'drawing') {
        // Done: the picture is final; the artist keeps the word and the clock.
        artistDone = true;
        show(player);
        save();
      } else if (event.n === 'undo' || event.n === 'clear') {
        save();
      }
    });
    // Each finished line is saved, so a host refresh loses at most the one being
    // drawn. (A line's end changes nothing on the sheet, so `listen` skips it.)
    ctx.input.on(PAD_ID, 'stroke-end', (player) => {
      if (player.id === match.artist && match.phase === 'draw' && !artistDone) save();
    });

    ctx.on('playerLeft', (player) => {
      panel?.remove(player.id);
      const wasArtist = player.id === match.artist;
      if (wasArtist) leftArtist = player.name;
      match.leave(player.id, ctx.time.now());
      // An artist who leaves mid-drawing: their picture stays up for the reveal
      // (the next turn clears the board).
      if (!wasArtist) live.remove(player.id);
      showScores();
    });

    ctx.on('playerDisconnected', (player) => {
      match.setConnected(player.id, false, ctx.time.now());
    });

    ctx.on('playerReconnected', (player) => {
      match.setConnected(player.id, true, ctx.time.now());
      // The platform has already put their last screen back, patches (the
      // latest hint) included. A pad that kept its picture sends it all again;
      // a phone that reloaded gets the picture so far as the pad's value. It
      // is the board's copy, never thinned: the pad knows its own strokes in
      // it (a line cut short included), so it is never taken for a new picture.
      if (match.phase !== 'draw' || player.id !== match.artist || artistDone) return;
      const picture = live.drawing(player.id);
      const screen = ctx.controller.get(player);
      if (isBlankDrawing(picture) || screen?.template !== 'form' || screen.content.type !== 'draw') return;
      ctx.controller.patch(player, PAD_ID, { value: cloneDrawing(picture) });
    });

    for (const player of ctx.players) if (!player.connected) match.setConnected(player.id, false, 0);
    if (resume?.drawing) {
      // On the TV until the artist's pad sends its own picture again at GO.
      const artist = resume.order[resume.turn];
      if (artist) live.set(artist, resume.drawing);
    }

    // Before GO: a pad to try out (nothing is sent), or a pause screen when
    // coming back. Back in the middle of a drawing, the phones keep what they
    // had until GO: another screen first would lose the picture on the pad.
    if (!resume) ctx.controller.set('all', drawScreen({ prompt: 'Try it', pad: { live: false, aspect: BOARD_ASPECT } }));
    else if (resume.phase !== 'draw') ctx.controller.set('all', watchScreen({}));

    // --- The end --------------------------------------------------------------

    function finish(): void {
      const ids = seated().map((p) => p.id);
      const points = match.standings();
      const awards: { playerId: PlayerId; title: string; value?: string }[] = [];
      const drawn = new Map(ids.map((id) => [id, match.drawn.get(id) ?? 0]));
      // Shared by more than MAX_SHARED_AWARD, it says little and crowds the podium off the screen.
      const top = leaders(ids, drawn);
      if (top.length <= MAX_SHARED_AWARD) for (const id of top) awards.push({ playerId: id, title: 'Top artist', value: String(drawn.get(id)) });
      let quickest: PlayerId | null = null;
      for (const id of ids) {
        const ms = match.fastest.get(id);
        if (ms !== undefined && (quickest === null || ms < match.fastest.get(quickest)!)) quickest = id;
      }
      if (quickest) awards.push({ playerId: quickest, title: 'Quickest guess', value: `${(match.fastest.get(quickest)! / 1000).toFixed(1)}s` });
      ctx.end({ placements: placementsFromPoints(ids, points), awards });
    }

    // --- The TV ---------------------------------------------------------------

    /** "2 / 6" at the right of the artist's area. */
    const drawTurnCount = (g: CanvasRenderingContext2D, t: ThemeTokens, area: Rect): void => {
      const { number, total } = match.turnOf();
      g.font = displayFont(t, 40);
      g.fillStyle = t['on-bg-soft'];
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillText(`${number} / ${total}`, area.x + area.w, area.y + area.h * 0.42);
    };

    const drawArtist = (g: CanvasRenderingContext2D, t: ThemeTokens, area: Rect, artist: Player, now: number): void => {
      const size = Math.min(area.h * 0.78, 112);
      const x = area.x + size * 0.62;
      const y = area.y + area.h * 0.42;
      const bob = Math.sin(now / 260) * 4;
      ctx.drawAvatar(g, artist, x, y + bob, size, { expression: artist.connected ? 'happy' : 'asleep', rotation: Math.sin(now / 520) * 0.05 });
      drawPencil(g, t, x + size * 0.7, y + size * 0.42, size * 0.8, Math.sin(now / 180) * 0.12);
      ctx.hud.nameTag(g, artist, x, y + size * 0.62);
      drawTurnCount(g, t, area);
    };

    /** The shared name tag to the right of `x`, centred on `y`; returns where it ends. */
    const tagAfter = (g: CanvasRenderingContext2D, t: ThemeTokens, player: Player, x: number, y: number, scale: number): number => {
      // The same measure the shared tag uses: its type size, plus padding.
      const size = 28 * scale;
      g.font = displayFont(t, size);
      const w = g.measureText(player.name).width + size * 1.1;
      ctx.hud.nameTag(g, player, x + w / 2, y, { scale });
      return x + w;
    };

    const drawFeed = (g: CanvasRenderingContext2D, t: ThemeTokens, area: Rect, now: number): void => {
      const entries = match.feed.filter((e) => ctx.player(e.playerId));
      const rowH = area.h / FEED_SIZE;
      const avatar = Math.min(rowH * 0.9, 64);
      const h = Math.min(rowH * 0.78, 62);
      entries.forEach((entry, i) => {
        const player = ctx.player(entry.playerId)!;
        // Newest at the bottom; older ones drift up and fade.
        const slot = FEED_SIZE - entries.length + i;
        const y = area.y + rowH * (slot + 0.5);
        const k = pop(now, entry.at, 260, 0.6);
        const age = entries.length - 1 - i;
        g.save();
        g.globalAlpha = Math.max(FEED_FADE_MIN, 1 - age * 0.05);
        g.translate(area.x, y);
        g.scale(k, k);
        ctx.drawAvatar(g, player, avatar / 2, 0, avatar, { expression: entry.kind === 'got' ? 'happy' : player.connected ? 'idle' : 'asleep' });
        const left = tagAfter(g, t, player, avatar + 10, 0, 1) + 26;
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        if (entry.kind === 'got') {
          const label = 'got it!';
          g.font = displayFont(t, 34);
          const w = g.measureText(label).width + h + 34;
          drawBubble(g, t, { x: left, y: -h / 2, w, h }, t.surface, t.good);
          drawTick(g, t, left + h * 0.52, 0, h * 0.56);
          g.fillStyle = t.ink;
          g.fillText(label, left + h * 0.95, 2);
        } else {
          g.font = bodyFont(t, 34);
          const text = clipText(g, entry.text, area.w - left - 44);
          const w = g.measureText(text).width + 40;
          drawBubble(g, t, { x: left, y: -h / 2, w, h }, t.surface);
          g.fillStyle = t.ink;
          g.fillText(text, left + 20, 2);
        }
        g.restore();
      });
    };

    const drawResults = (g: CanvasRenderingContext2D, t: ThemeTokens, area: Rect, artist: Player | undefined, now: number): void => {
      const rows: { player: Player; points: number; artist: boolean }[] = [];
      if (artist) rows.push({ player: artist, points: match.artistGain, artist: true });
      for (const [id, points] of match.guessed) {
        const player = ctx.player(id);
        if (player) rows.push({ player, points, artist: false });
      }
      // How the turn ended, over the list (banners would cover the word).
      const title =
        match.endReason === 'all'
          ? 'Everyone got it!'
          : match.endReason === 'artist-away' && artist
            ? `${artist.name} is away`
            : match.endReason === 'artist-left' && leftArtist
              ? `${leftArtist} left`
              : match.endReason === 'time' && match.guessed.size === 0
              ? 'Nobody got it'
              : null;
      if (title) {
        g.save();
        g.globalAlpha = Math.min(1, Math.max(0, (now - revealAt - 150) / 250));
        g.font = displayFont(t, 44);
        g.fillStyle = match.endReason === 'all' ? t.good : t['on-bg'];
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(clipText(g, title, area.w), area.x, area.y + 28);
        g.restore();
        area = { x: area.x, y: area.y + 76, w: area.w, h: area.h - 76 };
      }
      const columns = rows.length > 6 ? 2 : 1;
      const perColumn = Math.ceil(rows.length / columns);
      const rowH = Math.min(area.h / Math.max(perColumn, 1), 76);
      const colW = area.w / columns;
      rows.forEach((row, i) => {
        const col = Math.floor(i / perColumn);
        const x = area.x + col * colW;
        const y = area.y + rowH * ((i % perColumn) + 0.5);
        const k = pop(now, revealAt + 300 + i * 120, 300, 0.4);
        g.save();
        g.translate(x, y);
        g.scale(k, k);
        const size = rowH * 0.86;
        ctx.drawAvatar(g, row.player, size / 2, 0, size, { expression: 'happy' });
        if (row.artist) drawPencil(g, t, size * 0.95, size * 0.36, size * 0.6);
        const right = tagAfter(g, t, row.player, size + 14, 0, 1);
        g.font = displayFont(t, Math.min(48, rowH * 0.62));
        g.fillStyle = row.points > 0 ? t.good : t['on-bg-soft'];
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(`+${row.points}`, right + 18, 2);
        g.restore();
      });
    };

    const drawPick = (g: CanvasRenderingContext2D, t: ThemeTokens, now: number): void => {
      const L = layout(ctx.players.length);
      const artist = match.artist ? ctx.player(match.artist) : undefined;
      const sheet = drawSheet(g, t, blankDrawing(BOARD_ASPECT, DRAW_PAD_PAPER), L.board, { tilt: -0.012 });
      const cx = sheet.x + sheet.w / 2;
      const cy = sheet.y + sheet.h / 2;
      const card = sheet.w * 0.2;
      for (let i = 0; i < 3; i += 1) {
        const lift = Math.max(0, Math.sin(now / 300 - i * 0.9)) * 14;
        drawCardBack(g, t, cx + (i - 1) * card * 0.95, sheet.y + sheet.h * 0.24 - lift, card * 0.78, card * 1.05, (i - 1) * 0.16);
      }
      // The artist once, big on the board; beside it only the turn count.
      if (artist) {
        const size = sheet.w * 0.34;
        ctx.drawAvatar(g, artist, cx, cy + sheet.h * 0.12 + Math.sin(now / 300) * 6, size, { expression: artist.connected ? 'happy' : 'asleep' });
        ctx.hud.nameTag(g, artist, cx, cy + sheet.h * 0.12 + size * 0.66, { scale: 1.3 });
        drawTurnCount(g, t, L.artist);
      }
      panel?.render(g, L.row, 'row');
    };

    const drawBoard = (g: CanvasRenderingContext2D, t: ThemeTokens, now: number): void => {
      const L = layout(ctx.players.length);
      const artistId = match.artist;
      const artist = artistId ? ctx.player(artistId) : undefined;
      const drawing = artistId ? live.drawing(artistId) : blankDrawing(BOARD_ASPECT, DRAW_PAD_PAPER);
      drawSheet(g, t, drawing, L.board, { tip: match.phase === 'draw', tilt: -0.012 });
      const word = match.tvWord();
      if (word !== null) {
        const all = [...word].map((_, i) => i);
        drawHintTiles(g, t, hintSlots(word, all), L.hint, { now, poppedAt: new Map(all.map((i) => [i, revealAt + i * 50])), solved: true });
      } else {
        drawHintTiles(g, t, hintSlots(match.word(), match.shownPositions()), L.hint, { now, poppedAt });
      }
      if (artist) drawArtist(g, t, L.artist, artist, now);
      if (match.phase === 'reveal') {
        // The results list says who got it, so it takes the "who got it" row's room too.
        drawResults(g, t, { x: L.feed.x, y: L.feed.y, w: L.feed.w, h: L.row.y + L.row.h - L.feed.y }, artist, now);
      } else {
        drawFeed(g, t, L.feed, now);
        panel?.render(g, L.row, 'row');
      }
    };

    return {
      start() {
        showScores();
        match.begin(ctx.time.now());
      },

      update() {
        const now = ctx.time.now();
        match.tick(now);
        // Picking and the reveal: the time left, so a host refresh carries on from it.
        if ((match.phase === 'pick' || match.phase === 'reveal') && now - lastSave >= SAVE_EVERY_MS) save();
        if (match.phase !== 'draw') return;
        const second = Math.ceil(match.leftMs(now) / 1000);
        if (second !== lastSecond) {
          lastSecond = second;
          if (second >= 1 && second <= TICK_FROM_S) ctx.audio.sfx('tick');
          if (second === TENSE_FROM_S) ctx.audio.music('tense');
        }
        const artist = match.artist;
        const changed = artist !== null && live.version(artist) !== savedVersion;
        if ((changed && now - lastSave >= SAVE_EVERY_MS) || now - lastSave >= SAVE_CLOCK_MS) save();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        if (match.phase === 'pick') drawPick(g, t, now);
        else if (match.phase === 'draw' || match.phase === 'reveal') drawBoard(g, t, now);
      },

      destroy() {
        dead = true;
        panel = null;
        live.reset();
      },
    };
  },
});

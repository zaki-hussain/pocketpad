// Colour Gates: a side-view puzzle for a crew. Each player's gates are in
// their colour and mark, and only they walk through them; standing on their
// plate opens those gates (and raises their lifts) for everyone. The level is
// done when the whole crew stands in the exit. Five levels; bigger groups split
// into crews that race copies of the same levels side by side.
//
// The rules of one copy live in rules.ts, on the platform kit's world. This
// file deals with the platform: crews, phones, the race, the score strip,
// checkpoints and drawing.

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen, GamepadScreen, MessageScreen, StatusPanelPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { STEP_MS, clamp, worldToStage } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import {
  TAG_MIN_SCALE,
  bodyRect,
  createCamera,
  drawMarker,
  drawScene,
  getBody,
  inView,
  readPad,
  snapCamera,
  thingRect,
  updateCamera,
  viewOf,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, View } from '../_platform-kit/index.ts';
import {
  drawBadge,
  drawBigText,
  drawBurst,
  drawCard,
  drawCornerTag,
  drawExitSlots,
  drawGateTile,
  drawLabel,
  drawLevelPips,
  drawLiftBand,
  drawPlateMark,
  drawPointer,
  drawVote,
  levelPipsWidth,
  paintOf,
} from './art.ts';
import type { Paint } from './art.ts';
import { formCrews, markOf } from './crews.ts';
import { AVATAR_SCALE, MIN_AVATAR_PX, POINTER_PX, fanOut, layoutFor, stackTags } from './layout.ts';
import type { CopyLayout } from './layout.ts';
import { LEVELS } from './levels.ts';
import type { CrewSize } from './levels.ts';
import { manifest } from './manifest.ts';
import {
  castVote,
  counted,
  createCopy,
  crewSize,
  liftsOf,
  loadLevel,
  memberInSlot,
  memberOf,
  removeMember,
  setAsleep,
  stepCopy,
  votesNeeded,
  votesNow,
} from './rules.ts';
import type { Copy, CopyEvent, Member } from './rules.ts';
import { awards, placeOf, placements } from './scoring.ts';
import type { CrewStanding } from './scoring.ts';

export interface Saved {
  /** Each crew in slot order. Players who have left stay listed, so slots never move. */
  crews: PlayerId[][];
  /** The size each crew started with: which version of the levels it plays. */
  sizes: CrewSize[];
  /** The level each crew is on (0-based); LEVELS.length once it has cleared them all. */
  levels: number[];
  cleared: number[];
  /** Game ms of each crew's last clear. */
  clearedAt: number[];
  helps: Record<PlayerId, number>;
  firstHome: Record<PlayerId, number>;
  /** Game ms played when this was saved: the clock carries on from here after a refresh. */
  elapsed: number;
  /** Game ms when the first crew finished (the last call started); null before. */
  lastCallAt: number | null;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

/** The whole game stops here, whatever is left. */
export const GAME_CAP_MS = 10 * 60_000;
/** After the first crew finishes, the others get this long. */
export const LAST_CALL_MS = 60_000;
/** The TV clock shows for the last this-long of the cap. */
export const CLOCK_SHOWN_MS = 60_000;
/** The "Level 2" card on a copy before play. */
export const CARD_MS = 1500;
/** The first card waits this long after the start, for the platform's GO to go. */
export const FIRST_CARD_DELAY_MS = 900;
/** The pause after a level clears. */
export const CLEAR_MS = 2500;
/** Hold Reset this long to vote. */
export const RESET_HOLD_MS = 800;

type Phase = 'card' | 'play' | 'clear' | 'done' | 'empty';

interface Run {
  index: number;
  copy: Copy;
  phase: Phase;
  phaseAt: number;
  cleared: number;
  clearedAt: number;
  layout: CopyLayout;
  cam: CameraState;
  /** Votes shown on the phones, to patch only on change. */
  shownVotes: number;
  shownNeeded: number;
}

type Stage = 'playing' | 'over';

const ordinal = (n: number): string => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const total = LEVELS.length;
    const offset = resume?.elapsed ?? 0;
    /** Game time across refreshes. */
    const clock = (): number => offset + ctx.time.now();

    const crews: PlayerId[][] = resume?.crews.map((c) => [...c]) ?? formCrews(ctx.players, ctx.random);
    const sizes: CrewSize[] = resume?.sizes.slice() ?? crews.map((c) => crewSize(c.length));
    const helps: Record<PlayerId, number> = { ...(resume?.helps ?? {}) };
    const firstHome: Record<PlayerId, number> = { ...(resume?.firstHome ?? {}) };
    let lastCallAt: number | null = resume?.lastCallAt ?? null;
    let stage: Stage = 'playing';
    let tense = false;

    function crewBodies(run: Run): Body[] {
      return run.copy.members.map((m) => (m.gone ? undefined : getBody(run.copy.world, m.id))).filter((b): b is Body => !!b);
    }

    // Sized once, for everyone the game starts with, so the views never move.
    const layout = layoutFor(crews.length, crews.flat().length);
    const runs: Run[] = crews.map((crew, index) => {
      const levelIndex = Math.min(resume?.levels[index] ?? 0, total - 1);
      const copy = createCopy(crew, levelIndex, sizes[index]!);
      const run: Run = {
        index,
        copy,
        phase: 'card',
        phaseAt: 0,
        cleared: resume?.cleared[index] ?? 0,
        clearedAt: resume?.clearedAt[index] ?? -1,
        layout: layout.copies[index]!,
        cam: null as unknown as CameraState,
        shownVotes: -1,
        shownNeeded: -1,
      };
      if (run.cleared >= total) run.phase = 'done';
      // Players who left before the refresh are gone for good; those already
      // disconnected are asleep from now.
      for (const m of copy.members) {
        const p = ctx.player(m.id);
        if (!p) removeMember(copy, m.id);
        else if (!p.connected) setAsleep(copy, m.id, true, clock());
      }
      run.cam = makeCamera(run);
      return run;
    });
    for (const run of runs) if (run.copy.members.every((m) => m.gone)) run.phase = 'empty';

    function makeCamera(run: Run): CameraState {
      const l = run.layout;
      const cam =
        l.mode === 'fit'
          ? createCamera(run.copy.world, { mode: 'fit', viewport: l.view })
          : createCamera(run.copy.world, { mode: 'follow', viewport: l.view, zoom: l.zoom, minZoom: l.zoom, maxZoom: l.zoom });
      snapCamera(cam, run.copy.world, crewBodies(run));
      return cam;
    }

    const runOf = (id: PlayerId): Run | undefined => runs.find((r) => r.copy.members.some((m) => m.id === id));
    const playerIn = (m: Member): Player | undefined => (m.gone ? undefined : ctx.player(m.id));
    const paintSlot = (copy: Copy, slot: number): Paint => {
      const m = memberInSlot(copy, slot);
      return paintOf(m ? playerIn(m)?.color : undefined, ctx.theme);
    };
    const note = (id: PlayerId): { color: number } | undefined => {
      const p = ctx.player(id);
      return p ? { color: colorIndex(p.color.id) } : undefined;
    };
    const standings = (): CrewStanding[] =>
      runs.map((r) => ({ members: r.copy.members.filter((m) => !m.gone && ctx.player(m.id)).map((m) => m.id), cleared: r.cleared, clearedAt: r.clearedAt }));

    // --- Phones ---

    const statusOf = (run: Run, m: Member): StatusPanelPart => ({
      type: 'status',
      id: 'state',
      icon: markOf(m.slot),
      pips: { filled: run.cleared, total },
      ...(run.copy.home.has(m.id) && run.phase === 'play' ? { title: 'Home', tone: 'good' as const } : {}),
    });

    const playScreen = (run: Run, m: Member): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move', mode: 'horizontal' },
      right: [
        { type: 'button', id: 'jump', label: 'Jump', icon: 'go' },
        {
          type: 'button',
          id: 'reset',
          label: 'Reset',
          icon: 'undo',
          variant: 'secondary',
          chargeMs: RESET_HOLD_MS,
          pips: { filled: votesNow(run.copy, clock()), total: votesNeeded(run.copy) },
        },
      ],
      status: statusOf(run, m),
    });

    const doneScreen = (run: Run): MessageScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        icon: 'trophy',
        title: 'Done',
        pips: { filled: run.cleared, total },
        ...(runs.length > 1 ? { place: placeOf(standings(), run.index) } : {}),
        tone: 'good',
      },
    });

    const screenFor = (run: Run, m: Member): ControllerScreen => (run.phase === 'done' ? doneScreen(run) : playScreen(run, m));

    const sendScreens = (run: Run): void => {
      for (const m of run.copy.members) if (!m.gone && ctx.player(m.id)) ctx.controller.set(m.id, screenFor(run, m));
      run.shownVotes = votesNow(run.copy, clock());
      run.shownNeeded = votesNeeded(run.copy);
    };

    const patchStatus = (run: Run, m: Member): void => {
      if (m.gone || !ctx.player(m.id) || run.phase === 'done') return;
      const s = statusOf(run, m);
      ctx.controller.patch(m.id, 'state', { pips: s.pips, title: s.title ?? null, tone: s.tone ?? null });
    };

    const patchVotes = (run: Run): void => {
      const votes = votesNow(run.copy, clock());
      const needed = votesNeeded(run.copy);
      if (votes === run.shownVotes && needed === run.shownNeeded) return;
      run.shownVotes = votes;
      run.shownNeeded = needed;
      if (run.phase === 'done') return;
      for (const m of run.copy.members) {
        if (!m.gone && ctx.player(m.id)) ctx.controller.patch(m.id, 'reset', { pips: { filled: votes, total: needed } });
      }
    };

    // The score strip waits for the game to start, so it never covers the intro.
    let started = false;
    const showScores = (): void => {
      if (!started) return;
      const entries = [];
      for (const p of ctx.players) {
        const run = runOf(p.id);
        if (!run) continue;
        entries.push({ playerId: p.id, value: run.cleared });
      }
      ctx.hud.scores(entries);
    };

    // --- Saving ---

    const save = (): void => {
      ctx.checkpoint({
        crews: runs.map((r) => r.copy.members.map((m) => m.id)),
        sizes: runs.map((r) => r.copy.size),
        // In the pause after a clear the crew is already bound for the next level.
        levels: runs.map((r) => (r.cleared >= total ? total : r.phase === 'clear' ? r.copy.levelIndex + 1 : r.copy.levelIndex)),
        cleared: runs.map((r) => r.cleared),
        clearedAt: runs.map((r) => r.clearedAt),
        helps: { ...helps },
        firstHome: { ...firstHome },
        elapsed: clock(),
        lastCallAt,
      });
    };

    // --- Levels and the race ---

    /** The card, then play. `delay`: the card waits (the first level waits for GO). */
    const beginLevel = (run: Run, delay = 0): void => {
      run.phase = 'card';
      run.phaseAt = clock() + delay;
      snapCamera(run.cam, run.copy.world, crewBodies(run));
      sendScreens(run);
    };

    const onCleared = (run: Run): void => {
      if (run.phase !== 'play') return;
      const now = clock();
      run.cleared += 1;
      run.clearedAt = now;
      run.phase = 'clear';
      run.phaseAt = now;
      if (run.copy.firstHome) firstHome[run.copy.firstHome] = (firstHome[run.copy.firstHome] ?? 0) + 1;
      ctx.audio.sfx(run.cleared >= total ? 'win' : 'score');
      for (const m of run.copy.members) {
        if (m.gone || !ctx.player(m.id)) continue;
        ctx.controller.buzz(m.id, 'win');
        patchStatus(run, m);
      }
      showScores();
      save();
    };

    const afterClear = (run: Run): void => {
      if (run.cleared >= total) {
        run.phase = 'done';
        run.phaseAt = clock();
        if (runs.length > 1 && lastCallAt === null) {
          lastCallAt = clock();
          ctx.hud.banner('Last call', { tone: 'warn' });
          ctx.audio.sfx('goal');
        }
        sendScreens(run);
        // Places can shift as crews finish: refresh every finished crew's phones.
        for (const other of runs) if (other !== run && other.phase === 'done') sendScreens(other);
        save();
        return;
      }
      loadLevel(run.copy, run.copy.levelIndex + 1);
      run.cam = makeCamera(run);
      beginLevel(run);
      save();
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.hud.timer(null);
      const stats = ctx.players.map((p) => ({ id: p.id, index: p.index, helps: helps[p.id] ?? 0, firstHome: firstHome[p.id] ?? 0 }));
      ctx.end({ placements: placements(standings()), awards: awards(stats) });
    };

    const checkEnd = (): void => {
      if (stage !== 'playing') return;
      const now = clock();
      const live = runs.filter((r) => r.phase !== 'empty');
      if (live.length === 0 || live.every((r) => r.phase === 'done')) return finishGame();
      if (lastCallAt !== null && now >= lastCallAt + LAST_CALL_MS) return finishGame();
      if (now >= GAME_CAP_MS) return finishGame();
      const endsAt = Math.min(GAME_CAP_MS, lastCallAt !== null ? lastCallAt + LAST_CALL_MS : Infinity);
      if (endsAt - now <= CLOCK_SHOWN_MS && !tense) {
        tense = true;
        ctx.audio.music('tense');
        const totalMs = lastCallAt !== null && endsAt === lastCallAt + LAST_CALL_MS ? LAST_CALL_MS : CLOCK_SHOWN_MS;
        ctx.hud.timer({ endsAt: endsAt - offset, totalMs });
      }
    };

    // --- What a copy reports ---

    const onEvent = (run: Run, e: CopyEvent): void => {
      switch (e.type) {
        case 'jump':
          ctx.audio.sfx('jump', { ...note(e.id), gain: 0.45 });
          break;
        case 'plate': {
          const m = memberInSlot(run.copy, e.slot);
          if (e.on) ctx.audio.sfx('select', { ...(m ? note(m.id) : {}), gain: 0.7 });
          if (e.on && m && !m.gone && ctx.player(m.id)) ctx.controller.buzz(m.id, 'tap');
          break;
        }
        case 'gate':
          if (e.open && !run.copy.neutral[e.slot]) ctx.audio.sfx('whoosh', { gain: 0.5 });
          break;
        case 'lift':
          if (e.up) ctx.audio.sfx('boost', { gain: 0.4 });
          break;
        case 'home': {
          ctx.audio.sfx('ready', note(e.id));
          const m = memberOf(run.copy, e.id);
          if (m) patchStatus(run, m);
          break;
        }
        case 'away': {
          const m = memberOf(run.copy, e.id);
          if (m) patchStatus(run, m);
          break;
        }
        case 'help':
          helps[e.helper] = (helps[e.helper] ?? 0) + 1;
          break;
        case 'land':
          if (e.speed > 900) ctx.audio.sfx('bounce', { gain: 0.3 });
          break;
        case 'cleared':
          onCleared(run);
          break;
      }
    };

    // --- Input and players ---

    ctx.input.on('reset', 'up', (player, event) => {
      if (stage !== 'playing' || event.ms < RESET_HOLD_MS - 80) return;
      const run = runOf(player.id);
      if (!run || run.phase !== 'play') return;
      const result = castVote(run.copy, player.id, clock());
      if (result.reset) {
        ctx.audio.sfx('whoosh');
        snapCamera(run.cam, run.copy.world, crewBodies(run));
        for (const m of run.copy.members) patchStatus(run, m);
      } else {
        ctx.audio.sfx('tick', note(player.id));
      }
      patchVotes(run);
    });

    ctx.on('playerLeft', (player) => {
      const run = runOf(player.id);
      if (!run) return;
      removeMember(run.copy, player.id);
      if (run.copy.members.every((m) => m.gone)) run.phase = 'empty';
      patchVotes(run);
      showScores();
      checkEnd();
    });
    ctx.on('playerDisconnected', (player) => {
      const run = runOf(player.id);
      if (run) setAsleep(run.copy, player.id, true, clock());
    });
    ctx.on('playerReconnected', (player) => {
      const run = runOf(player.id);
      if (!run) return;
      setAsleep(run.copy, player.id, false, clock());
      patchVotes(run);
    });

    for (const run of runs) sendScreens(run);

    // --- Drawing ---

    const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

    const drawRun = (g: CanvasRenderingContext2D, run: Run, alpha: number): void => {
      const t = ctx.theme;
      const copy = run.copy;
      const now = clock();
      const view: View = viewOf(run.cam, alpha);
      const tile = copy.level.tile;
      const slotPaint = [0, 1, 2, 3, 4].map((s) => (s === 0 ? null : paintSlot(copy, s)));

      // Members standing on one spot are drawn fanned out, their tags stacked.
      const bodies = crewBodies(run);
      const fan = fanOut(
        bodies.map((b) => ({ x: lerp(b.px, b.x, alpha), y: lerp(b.py, b.y, alpha) })),
        bodies[0]?.w ?? tile,
        bodies[0]?.h ?? tile,
      );
      const shift = (sign: number): void =>
        bodies.forEach((b, i) => {
          b.x += sign * fan[i]!;
          b.px += sign * fan[i]!;
        });
      shift(1);
      try {
        drawScene(g, ctx, copy.world, view, alpha, {
          tags: false,
          backdrop: 'plain',
          drawTile: (gg, tl, _col, _row, rect) => {
            const slot = Number(tl.tag);
            if (!slot) return;
            drawGateTile(gg, t, rect, slotPaint[slot]!, markOf(slot), copy.openness[slot] ?? 0);
          },
          under: (gg) => {
            for (const plate of copy.plates) {
              const slot = Number(plate.props['slot']);
              if (slot > copy.members.length) continue;
              const r = thingRect(plate);
              const on = !!copy.held[slot];
              drawMarker(gg, t, 'plate', r.x + r.w / 2, r.y + r.h - tile * 0.12, tile * 0.8, { on, color: slotPaint[slot]!.base });
              drawPlateMark(gg, t, r.x + r.w / 2, r.y + r.h, tile, slotPaint[slot]!, markOf(slot), on, now);
            }
            for (const slot of [1, 2, 3, 4]) {
              for (const lift of liftsOf(copy, slot)) {
                const x = lerp(lift.px, lift.x, alpha);
                const y = lerp(lift.py, lift.y, alpha);
                drawLiftBand(gg, t, { x, y, w: lift.w, h: lift.h }, slotPaint[slot]!, markOf(slot), !!copy.lifting[slot]);
              }
            }
            if (copy.exit) {
              const r = thingRect(copy.exit);
              const needed = counted(copy, now);
              const full = needed.length > 0 && needed.every((m) => copy.home.has(m.id));
              drawMarker(gg, t, 'exit', r.x + r.w / 2, r.y + r.h / 2, Math.min(r.w, r.h), { on: full || copy.cleared });
              drawExitSlots(
                gg,
                t,
                r,
                copy.members.map((m) => ({
                  paint: slotPaint[m.slot]!,
                  mark: markOf(m.slot),
                  home: copy.home.has(m.id),
                  counted: needed.includes(m),
                })),
                tile,
              );
            }
          },
          over: (gg) => {
            for (const m of copy.members) {
              const body = m.gone ? undefined : getBody(copy.world, m.id);
              if (!body) continue;
              const x = lerp(body.px, body.x, alpha);
              const y = lerp(body.py, body.y, alpha);
              const half = (body.w * AVATAR_SCALE) / 2;
              drawBadge(gg, t, x + half * 0.82, y - half * 0.72, tile * 0.22, slotPaint[m.slot]!, markOf(m.slot));
              if ((copy.votes.get(m.id) ?? -1) > now && run.phase === 'play') drawVote(gg, t, x - half * 0.82, y - half * 0.72, tile * 0.2);
            }
          },
          bodies: {
            size: AVATAR_SCALE,
            expression: (body, player) => (!player.connected ? 'asleep' : copy.home.has(body.id) || run.phase === 'clear' || run.phase === 'done' ? 'happy' : undefined),
          },
        });
        drawTags(g, view, bodies, alpha);
      } finally {
        shift(-1);
      }

      // Members outside a following view: a pointer at its edge with their face.
      if (run.layout.mode === 'follow') {
        const inset = POINTER_PX * 0.5 + 12;
        for (const m of copy.members) {
          const body = m.gone ? undefined : getBody(copy.world, m.id);
          const player = playerIn(m);
          if (!body || !player || inView(run.cam, bodyRect(body), -body.w / 2)) continue;
          const p = worldToStage(view.camera, view.viewport, { x: body.x, y: body.y });
          const v = view.viewport;
          const cx = clamp(p.x, v.x + inset, v.x + v.w - inset);
          const cy = clamp(p.y, v.y + inset, v.y + v.h - inset);
          drawPointer(g, t, cx, cy, Math.atan2(p.y - cy, p.x - cx), POINTER_PX * 0.55);
          ctx.drawAvatar(g, player, cx, cy, POINTER_PX, { expression: player.connected ? 'idle' : 'asleep' });
        }
      }

      const v = run.layout.view;
      const small = run.layout.mode === 'follow';
      if (run.phase !== 'done') drawCornerTag(g, t, `${Math.min(copy.levelIndex + 1, total)}/${total}`, v.x + 14, v.y + 14, small ? 30 : 34);

      // The level card, and the clear.
      const age = now - run.phaseAt;
      const big = small ? 84 : 128;
      if (run.phase === 'card' && age >= 0) {
        const k = Math.min(1, age / 220);
        const fade = age > CARD_MS - 300 ? Math.max(0, (CARD_MS - age) / 300) : 1;
        drawBigText(g, t, `Level ${copy.levelIndex + 1}`, v.x + v.w / 2, v.y + v.h / 2, big, fade, 0.7 + 0.3 * k);
      } else if (run.phase === 'clear') {
        if (copy.exit) {
          const r = thingRect(copy.exit);
          const p = worldToStage(view.camera, view.viewport, { x: r.x + r.w / 2, y: r.y + r.h / 2 });
          g.save();
          g.beginPath();
          g.rect(v.x, v.y, v.w, v.h);
          g.clip();
          drawBurst(g, p.x, p.y, age, copy.members.filter((m) => !m.gone).map((m) => slotPaint[m.slot]!), run.index + copy.levelIndex * 7);
          g.restore();
        }
        drawBigText(g, t, 'Clear', v.x + v.w / 2, v.y + v.h / 2, big, 1, 0.8 + 0.2 * Math.min(1, age / 200));
      } else if (run.phase === 'done') {
        g.save();
        g.fillStyle = t.overlay;
        g.globalAlpha = 0.5;
        g.fillRect(v.x, v.y, v.w, v.h);
        g.restore();
        const place = runs.length > 1 ? ordinal(placeOf(standings(), run.index)) : 'Done';
        drawBigText(g, t, place, v.x + v.w / 2, v.y + v.h / 2, big, 1);
      } else if (run.phase === 'empty') {
        g.save();
        g.fillStyle = t.overlay;
        g.globalAlpha = 0.6;
        g.fillRect(v.x, v.y, v.w, v.h);
        g.restore();
      }
    };

    /**
     * Name tags as the kit draws them (just above the head, no smaller than its
     * floor), except that a bunch's tags stack one above another.
     */
    const drawTags = (g: CanvasRenderingContext2D, view: View, bodies: readonly Body[], alpha: number): void => {
      const vp = view.viewport;
      const zoom = view.camera.zoom;
      const scale = clamp(0.8 * zoom, Math.min(0.8, TAG_MIN_SCALE), 0.8);
      const text = 28 * scale;
      const row = text * 1.5 + 4;
      const t = ctx.theme;
      g.save();
      g.font = `${t['weight-display']} ${text}px ${t['font-display']}`;
      const tags = bodies.flatMap((b) => {
        const player = ctx.player(b.id);
        if (!player || !b.active) return [];
        const size = Math.max(Math.max(b.w, b.h) * AVATAR_SCALE, MIN_AVATAR_PX / zoom);
        const head = worldToStage(view.camera, vp, { x: lerp(b.px, b.x, alpha), y: lerp(b.py, b.y, alpha) + b.h / 2 - size });
        return [{ player, x: head.x, y: head.y - 22 * scale, w: g.measureText(player.name).width + text * 1.1 + 4 }];
      });
      const rows = stackTags(tags, row);
      g.beginPath();
      g.rect(vp.x, vp.y, vp.w, vp.h);
      g.clip();
      tags.forEach((tag, i) => ctx.hud.nameTag(g, tag.player, tag.x, tag.y - rows[i]! * row, { scale }));
      g.restore();
    };

    /** Faces of a crew in a row, each with its badge, centred on (cx, cy). */
    const drawCrewRow = (g: CanvasRenderingContext2D, run: Run, cx: number, cy: number, size: number): void => {
      const t = ctx.theme;
      const live = run.copy.members;
      const gap = size * 1.18;
      live.forEach((m, i) => {
        const x = cx + (i - (live.length - 1) / 2) * gap;
        const player = playerIn(m);
        if (!player) {
          drawBadge(g, t, x, cy, size * 0.22, paintSlot(run.copy, m.slot), markOf(m.slot));
          return;
        }
        const home = run.copy.home.has(m.id) || run.phase === 'done';
        ctx.drawAvatar(g, player, x, cy, size, { expression: !player.connected ? 'asleep' : home ? 'happy' : 'idle' });
        drawBadge(g, t, x + size * 0.4, cy - size * 0.38, size * 0.2, paintSlot(run.copy, m.slot), markOf(m.slot));
      });
    };

    const drawPanel = (g: CanvasRenderingContext2D, run: Run, r: Rect): void => {
      const t = ctx.theme;
      drawCard(g, t, r);
      drawCrewRow(g, run, r.x + r.w / 2, r.y + r.h * 0.36, 64);
      const pr = 14;
      const pw = levelPipsWidth(pr, total);
      drawLevelPips(g, t, r.x + (r.w - pw) / 2 + pr, r.y + r.h * 0.72, pr, run.cleared, total, run.phase === 'done' ? null : run.copy.levelIndex);
      if (run.phase === 'done' && runs.length > 1) drawLabel(g, t, ordinal(placeOf(standings(), run.index)), r.x + r.w / 2, r.y + r.h * 0.88, 36, 'center');
    };

    const drawBoard = (g: CanvasRenderingContext2D, r: Rect): void => {
      const t = ctx.theme;
      drawCard(g, t, r);
      const rowH = r.h / runs.length;
      const pr = 14;
      const pw = levelPipsWidth(pr, total);
      runs.forEach((run, i) => {
        const cy = r.y + rowH * (i + 0.5);
        drawCrewRow(g, run, r.x + r.w * 0.3, cy, 58);
        drawLevelPips(g, t, r.x + r.w * 0.66, cy, pr, run.cleared, total, run.phase === 'done' ? null : run.copy.levelIndex);
        if (run.phase === 'done') drawLabel(g, t, ordinal(placeOf(standings(), run.index)), r.x + r.w * 0.66 + pw + 24, cy, 34);
      });
    };

    return {
      start() {
        started = true;
        for (const run of runs) {
          if (run.phase === 'done' || run.phase === 'empty') continue;
          beginLevel(run, FIRST_CARD_DELAY_MS);
        }
        showScores();
        save();
      },

      update() {
        if (stage !== 'playing') return;
        const now = clock();
        for (const run of runs) {
          if (run.phase === 'card' && now - run.phaseAt >= CARD_MS) {
            run.phase = 'play';
            run.phaseAt = now;
          }
          if (run.phase === 'play') {
            for (const m of run.copy.members) {
              const body = m.gone ? undefined : getBody(run.copy.world, m.id);
              const player = playerIn(m);
              if (body && player) readPad(ctx.input, player, body);
            }
            for (const e of stepCopy(run.copy, STEP_MS, now)) {
              onEvent(run, e);
              if (stage !== 'playing') return;
            }
            patchVotes(run);
          } else if (run.phase === 'clear' && now - run.phaseAt >= CLEAR_MS) {
            afterClear(run);
          }
          updateCamera(run.cam, run.copy.world, crewBodies(run), STEP_MS);
        }
        checkEnd();
      },

      render(g, alpha) {
        const t = ctx.theme;
        g.fillStyle = runs.length > 1 ? t.bg : t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        for (const run of runs) {
          drawRun(g, run, alpha);
          if (run.layout.panel) drawPanel(g, run, run.layout.panel);
        }
        if (layout.board) drawBoard(g, layout.board);
        // The view edges, so copies read as separate windows.
        if (runs.length > 1) {
          for (const run of runs) {
            const v = run.layout.view;
            g.lineWidth = Math.max(3, t['outline-width'] * 1.5);
            g.strokeStyle = t.outline;
            g.strokeRect(v.x, v.y, v.w, v.h);
          }
        }
      },

      destroy() {
        stage = 'over';
        runs.length = 0;
      },
    };
  },
});

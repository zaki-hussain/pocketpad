// Block Builders: crews of up to four build to the door before the water rises.
// Each player carries one kind of block; a level needs both of its kinds. The
// crews race the same six levels side by side; the game ends when a crew clears
// the sixth, or after eight minutes.
//
// The rules of one crew's copy live in copy.ts; this file deals with the
// platform: crews, phones, the score strip, sounds, checkpoints and drawing.
// A checkpoint is saved at GO, at every clear, flood and fresh try, and every
// few seconds for the clock, so a host refresh restarts each crew's current
// level with its retries, and the clock, kept.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { STEP_MS, worldToStage } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { AVATAR_MIN_PX, AVATAR_SCALE, BODY_SIZE, TAG_MIN_SCALE, createCamera, drawScene, formTeams, getBody, playArea, splitViews, viewOf } from '../_platform-kit/index.ts';
import type { Backdrop, CameraState, View } from '../_platform-kit/index.ts';
import { chipHeight, chipWidth, drawBadge, drawBlock, drawBoard, drawBubble, drawDoor, drawGhost, drawHeld, drawNoRoom, drawSill, drawWord, layoutLabels } from './art.ts';
import type { BoardRow } from './art.ts';
import {
  active,
  cellOfBody,
  createCopy,
  ghostOf,
  levelOf,
  member,
  nextLevel,
  placeBlock,
  removeMember,
  sleep,
  startTry,
  stepCopy,
  voteReset,
  voters,
  votesNeededFor,
  wake,
} from './copy.ts';
import type { Copy, CopyEvent } from './copy.ts';
import { LEVELS } from './levels.ts';
import { manifest } from './manifest.ts';
import { MOVE, PLACE_IDS, RESET, RESET_HOLD_MS, STATUS, endScreen, kindButton, levelStatus, playScreen } from './phone.ts';
import type { StatusLine } from './phone.ts';
import { awardsOf, compareCrews, placementsOf } from './score.ts';

// ---------------------------------------------------------------------------
// Tuning. Ms unless the name says otherwise.
// ---------------------------------------------------------------------------

/** The longest game. */
export const GAME_MS = 8 * 60_000;
/** The pause on a copy after a clear, and after a flood or reset. */
export const CLEAR_PAUSE_MS = 2500;
export const FLOOD_PAUSE_MS = 2000;
/** How often the clock is saved during play, so a host refresh loses at most this much of it. */
export const CLOCK_SAVE_MS = 3000;
/** Most players on one copy. */
export const CREW_MAX = 4;

/**
 * Where each crew's copy is drawn on the TV, for `players` in `copies` crews:
 * clear of the score strip, however many rows it wraps to, and of the clock.
 * With three crews, a 2x2 grid with the race board in the fourth cell. Each view
 * is a little wider than its level, so an avatar against a side wall stays whole.
 */
export function crewViews(players: number, copies: number): { views: Rect[]; board: Rect | null } {
  const { width, height } = levelOf(0);
  const layout = (margin: number): { views: Rect[]; board: Rect | null } => {
    // Each view shows the level and `margin` beyond each side wall.
    const aspect = (width + margin * 2) / height;
    // The shape that is fitted: two copies side by side are twice as wide.
    const area = playArea({ players, clock: true, aspect: copies === 2 ? aspect * 2 : aspect });
    const rects = splitViews(copies === 3 ? 4 : copies, aspect, area);
    return { views: rects.slice(0, copies), board: copies === 3 ? rects[3]! : null };
  };
  // The margin depends on the zoom and the zoom on the margin: widen until it is enough.
  let margin = 0;
  let out = layout(margin);
  for (let i = 0; i < 8; i += 1) {
    const need = sideMargin(out.views[0]!.h / height);
    if (need <= margin) break;
    margin = need;
    out = layout(margin);
  }
  return out;
}

/** A sleeper's bubble, as a multiple of the body's height (its radius). */
export const BUBBLE_R = 0.95;

/**
 * World units a copy shows beyond each side wall at this zoom, so that an avatar
 * against the wall (drawn larger than its body, and never under AVATAR_MIN_PX)
 * or a sleeper's bubble there stays whole, with 4 px to spare.
 */
export function sideMargin(zoom: number): number {
  const avatar = Math.max(BODY_SIZE * AVATAR_SCALE, AVATAR_MIN_PX / zoom) / 2;
  const bubble = BODY_SIZE * BUBBLE_R * 1.05;
  return Math.max(avatar, bubble) - BODY_SIZE / 2 + 4 / zoom;
}
/** Sticks inside this read as still. */
const DEADZONE = 0.18;
/** Room between a name tag and the chips beside it. */
const LABEL_SPACE = 6;
/** How fast a block drops into place, in world units per ms (30 tiles a second). */
const DROP_SPEED = (30 * 64) / 1000;
const BACKDROPS: readonly Backdrop[] = ['hills', 'hills', 'cave', 'sky', 'city', 'sky'];

export interface SavedCrew {
  ids: PlayerId[];
  /** The level to play (LEVELS.length: all cleared). */
  level: number;
  /** Game ms of each clear. */
  cleared: number[];
  /** Floods and resets on the current level, so the water stays slower after a refresh. */
  tries: number;
}

export interface Saved {
  crews: SavedCrew[];
  stats: Record<PlayerId, { placed: number; lifts: number }>;
  /** Game ms played when this was saved. */
  elapsed: number;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const base = resume?.elapsed ?? 0;
    /** The game's own clock: carries on from the checkpoint after a host refresh. */
    const clock = (): number => base + ctx.time.now();
    const stats = new Map<PlayerId, { placed: number; lifts: number }>();
    for (const p of ctx.players) stats.set(p.id, { placed: resume?.stats[p.id]?.placed ?? 0, lifts: resume?.stats[p.id]?.lifts ?? 0 });

    // --- Crews ---

    const here = new Set(ctx.players.map((p) => p.id));
    let lists: PlayerId[][];
    if (resume && resume.crews.length > 0) {
      lists = resume.crews.map((c) => c.ids.filter((id) => here.has(id)));
      const placed = new Set(lists.flat());
      for (const p of ctx.players) {
        if (placed.has(p.id)) continue;
        // Nobody should be missing, but if so: onto the smallest crew.
        lists.reduce((a, b) => (b.length < a.length ? b : a)).push(p.id);
      }
    } else {
      lists = formTeams(
        ctx.players.map((p) => p.id),
        { random: ctx.random, max: CREW_MAX },
      );
    }
    const awake = (id: PlayerId): boolean => ctx.player(id)?.connected ?? false;
    const copies: Copy[] = lists.map((ids, i) => {
      const saved = resume?.crews[i];
      const level = Math.min(saved?.level ?? 0, LEVELS.length - 1);
      const copy = createCopy(i, ids, awake, level, clock());
      copy.cleared = saved?.cleared.slice() ?? [];
      copy.tries = saved && saved.level === level ? (saved.tries ?? 0) : 0;
      if (ids.length === 0) copy.phase = 'gone';
      else if (saved && saved.level >= LEVELS.length) copy.phase = 'won';
      return copy;
    });
    const many = copies.length > 1;
    const copyOf = new Map<PlayerId, Copy>();
    for (const c of copies) for (const m of c.members) copyOf.set(m.id, c);

    // --- Views: one per crew; with three, the fourth cell holds the race board. ---

    // Worked out once: late joiners wait, so the strip never grows, and the views never move.
    const { views, board: boardRect } = crewViews(ctx.players.length, copies.length);
    const cams: CameraState[] = copies.map((c, i) => createCamera(c.world, { mode: 'fit', viewport: views[i]! }));

    let over = false;
    let dead = false;
    let started = false;
    let lastTick = -1;
    let savedAt = 0;

    // --- Phones ---

    const statusOf = (copy: Copy): StatusLine => {
      switch (copy.phase) {
        case 'cleared':
          return { title: 'Cleared', tone: 'good' };
        case 'flooded':
          return copy.cause === 'reset' ? { title: 'Reset', tone: 'warn' } : { title: 'Flooded', tone: 'bad' };
        default:
          return levelStatus(copy.level, many ? copy.crew + 1 : null);
      }
    };

    const showPhone = (copy: Copy, id: PlayerId): void => {
      const m = member(copy, id);
      if (!m || over) return;
      // Live during how-to-play too, so people can try the controls; presses count from GO.
      const enabled = copy.phase === 'play' && m.awake && !m.bubble;
      ctx.controller.set(id, playScreen(m.hands, m.kind, statusOf(copy), enabled));
    };
    const showCrew = (copy: Copy): void => {
      for (const m of copy.members) showPhone(copy, m.id);
    };
    /** After a placement: only the button changes. */
    const patchHand = (copy: Copy, id: PlayerId, hand: number): void => {
      const m = member(copy, id);
      const h = m?.hands[hand];
      if (!m || !h) return;
      const b = kindButton(PLACE_IDS[hand]!, h.kind, h, copy.phase === 'play');
      ctx.controller.patch(id, PLACE_IDS[hand]!, { pips: b.pips ?? null, disabled: b.disabled ?? false });
    };

    const showScores = (): void => {
      const entries = ctx.players.map((p) => {
        const copy = copyOf.get(p.id);
        return { playerId: p.id, value: copy ? copy.cleared.length : 0 };
      });
      ctx.hud.scores(entries);
    };

    const note = (id: PlayerId): { color: number } | undefined => {
      const p = ctx.player(id);
      return p ? { color: colorIndex(p.color.id) } : undefined;
    };

    // --- Checkpoints and the end ---

    const save = (): void => {
      ctx.checkpoint({
        crews: copies.map((c) => ({
          ids: c.members.map((m) => m.id),
          level: c.phase === 'cleared' || c.phase === 'won' ? Math.min(LEVELS.length, c.level + 1) : c.level,
          cleared: c.cleared.slice(),
          tries: c.phase === 'cleared' || c.phase === 'won' ? 0 : c.tries,
        })),
        stats: Object.fromEntries([...stats].filter(([id]) => ctx.player(id)).map(([id, s]) => [id, { ...s }])),
        elapsed: clock(),
      });
      savedAt = clock();
    };

    const finish = (): void => {
      if (over) return;
      over = true;
      ctx.hud.timer(null);
      const tallies = copies.map((c) => ({ members: c.members.map((m) => m.id), cleared: c.cleared }));
      const placements = placementsOf(tallies);
      const awards = awardsOf(ctx.players.map((p) => ({ id: p.id, placed: stats.get(p.id)?.placed ?? 0, lifts: stats.get(p.id)?.lifts ?? 0 })));
      placements.forEach((group, i) => {
        for (const id of group) {
          const copy = copyOf.get(id);
          ctx.controller.set(id, endScreen(i + 1, copy?.cleared.length ?? 0, i === 0 && (copy?.cleared.length ?? 0) > 0));
        }
      });
      ctx.end({ placements, awards });
    };

    // --- What a copy reports ---

    /** Runs `fn` after `ms` if the copy is still in the same phase it was in. */
    const later = (copy: Copy, ms: number, fn: () => void): void => {
      const phase = copy.phase;
      const at = copy.phaseAt;
      ctx.time.after(ms, () => {
        if (dead || over || copy.phase !== phase || copy.phaseAt !== at) return;
        fn();
      });
    };

    const onEvents = (copy: Copy, events: readonly CopyEvent[]): void => {
      for (const e of events) {
        switch (e.type) {
          case 'placed': {
            const s = stats.get(e.by);
            if (s) {
              s.placed += 1;
              s.lifts += e.lifted.length;
            }
            ctx.audio.sfx('bounce', note(e.by));
            if (e.lifted.length > 0) ctx.audio.sfx('jump', { gain: 0.8 });
            break;
          }
          case 'noRoom':
            ctx.audio.sfx('error', { gain: 0.6 });
            ctx.controller.buzz(e.by, 'tap');
            break;
          case 'vote':
            ctx.audio.sfx('select');
            break;
          case 'bubble':
            ctx.audio.sfx('whoosh', { gain: 0.6 });
            break;
          case 'flooded':
            ctx.audio.sfx(e.cause === 'reset' ? 'crumble' : 'fall');
            for (const m of copy.members) ctx.controller.buzz(m.id, 'lose');
            showCrew(copy);
            // The try counts now: a refresh in the pause keeps the slower water.
            save();
            later(copy, FLOOD_PAUSE_MS, () => {
              startTryAgain(copy);
            });
            break;
          case 'cleared': {
            const last = copy.level + 1 >= LEVELS.length;
            ctx.audio.sfx(last ? 'win' : 'goal');
            for (const m of copy.members) ctx.controller.buzz(m.id, 'win');
            showCrew(copy);
            showScores();
            save();
            later(copy, CLEAR_PAUSE_MS, () => {
              nextLevel(copy, clock());
              if (copy.phase === 'won') {
                finish();
                return;
              }
              showCrew(copy);
            });
            break;
          }
        }
      }
    };

    /** A fresh try after a flood: tries already counts it, so the water is slower. */
    const startTryAgain = (copy: Copy): void => {
      startTry(copy, clock());
      showCrew(copy);
      save();
    };

    // --- Input ---

    const place = (player: Player, hand: number): void => {
      const copy = copyOf.get(player.id);
      if (!copy || !started || over) return;
      const e = placeBlock(copy, player.id, hand, clock());
      if (!e) return;
      onEvents(copy, [e]);
      if (e.type === 'placed') patchHand(copy, player.id, hand);
    };
    ctx.input.on(PLACE_IDS[0], 'down', (player) => place(player, 0));
    ctx.input.on(PLACE_IDS[1], 'down', (player) => place(player, 1));
    ctx.input.on(RESET, 'up', (player, e) => {
      const copy = copyOf.get(player.id);
      if (!copy || !started || over || e.ms < RESET_HOLD_MS - 60) return;
      onEvents(copy, voteReset(copy, player.id, clock()));
    });

    // --- Players ---

    const passed = (copy: Copy, heir: PlayerId | null): void => {
      if (heir) showPhone(copy, heir);
    };
    ctx.on('playerDisconnected', (player) => {
      const copy = copyOf.get(player.id);
      if (!copy) return;
      passed(copy, sleep(copy, player.id));
    });
    ctx.on('playerReconnected', (player) => {
      const copy = copyOf.get(player.id);
      if (!copy) return;
      wake(copy, player.id);
      showPhone(copy, player.id);
    });
    ctx.on('playerLeft', (player) => {
      const copy = copyOf.get(player.id);
      copyOf.delete(player.id);
      stats.delete(player.id);
      if (!copy) return;
      const before = new Map(copy.members.map((m) => [m.id, m.hands.reduce((n, h) => n + h.left, 0)]));
      removeMember(copy, player.id);
      for (const m of copy.members) if (m.hands.reduce((n, h) => n + h.left, 0) !== before.get(m.id)) showPhone(copy, m.id);
      showScores();
      if (copies.every((c) => c.phase === 'gone')) finish();
    });

    // Phones show the real controls during the how-to-play screen.
    for (const c of copies) showCrew(c);

    // --- Drawing ---

    const drawCopy = (g: CanvasRenderingContext2D, copy: Copy, cam: CameraState, alpha: number): void => {
      const t = ctx.theme;
      const view: View = viewOf(cam, alpha);
      const world = copy.world;
      const tile = world.level.tile;
      const now = clock();
      const time = world.state.time;
      drawScene(g, ctx, world, view, alpha, {
        backdrop: BACKDROPS[copy.level] ?? 'hills',
        drawTile: () => {},
        under: (gg) => {
          drawSill(gg, t, copy.sillY, world.level.width, tile);
          drawDoor(gg, t, copy.exit, tile, copy.phase === 'cleared' || copy.phase === 'won');
          for (const b of copy.blocks) {
            const dy = -Math.max(0, b.fell * tile - (time - b.at) * DROP_SPEED);
            drawBlock(gg, t, b, ctx.player(b.owner)?.color ?? null, tile, dy);
          }
          if (copy.phase !== 'play' || !started) return;
          for (const m of active(copy)) {
            const p = ctx.player(m.id);
            const body = getBody(world, m.id);
            if (!p || !body || !m.hands.some((h) => h.left > 0)) continue;
            // A ghost for each kind they carry (two after inheriting a crewmate's blocks).
            let any = false;
            m.hands.forEach((h, i) => {
              const land = h.left > 0 ? ghostOf(copy, m.id, i) : null;
              if (!land) return;
              any = true;
              drawGhost(gg, t, land.cells, p.color, tile, now);
            });
            if (!any) {
              const at = cellOfBody(world, body);
              drawNoRoom(gg, t, at.col + body.facing, at.row, tile);
            }
          }
        },
        over: (gg) => {
          for (const m of copy.members) {
            const body = m.bubble ? getBody(world, m.id) : undefined;
            if (body) drawBubble(gg, t, body.x, body.y, body.h * BUBBLE_R, now);
          }
        },
        bodies: {
          inactive: true,
          expression: (body, player) => {
            const m = member(copy, body.id);
            if (!player.connected) return 'asleep';
            if (copy.phase === 'cleared' || copy.phase === 'won') return 'cheer';
            if (copy.phase === 'flooded' && copy.cause !== 'reset') return 'hit';
            if (m && now - m.placedAt < 300) return 'happy';
            return undefined;
          },
        },
        // Drawn below, stacked with what each player carries.
        tags: false,
      });

      // Over each head: the name tag, with what the player carries beside it. Stage
      // coordinates, so both stay readable in the smallest split; crewmates standing
      // together get their labels stacked, and every label stays inside the view.
      const zoom = view.camera.zoom;
      const chipH = chipHeight(zoom);
      const chipW = chipWidth(chipH);
      const tagScale = Math.min(0.8, Math.max(TAG_MIN_SCALE, 0.8 * zoom));
      // The shared tag: 28 px type at scale 1, a pill 1.5 times that tall.
      const tagSize = 28 * tagScale;
      const avatarPx = Math.max(BODY_SIZE * AVATAR_SCALE * zoom, AVATAR_MIN_PX);
      g.save();
      g.font = `${t['weight-display']} ${tagSize}px ${t['font-display']}`;
      const labels = copy.members.flatMap((m) => {
        const body = getBody(world, m.id);
        const p = ctx.player(m.id);
        if (!body || !p || (!body.active && !m.bubble)) return [];
        const x = body.px + (body.x - body.px) * alpha;
        const y = body.py + (body.y - body.py) * alpha;
        const feet = worldToStage(view.camera, view.viewport, { x, y: y + body.h / 2 });
        const held = m.awake ? m.hands : [];
        const tagW = g.measureText(p.name).width + tagSize * 1.1;
        const w = tagW + held.length * (chipW + LABEL_SPACE);
        const h = Math.max(tagSize * 1.5, held.length > 0 ? chipH : 0);
        return [{ p, held, tagW, box: { x: feet.x, head: feet.y - avatarPx, w, h } }];
      });
      g.restore();
      const spots = layoutLabels(
        labels.map((l) => l.box),
        view.viewport,
        avatarPx,
      );
      labels.forEach((l, i) => {
        const at = spots[i]!;
        const left = at.x - l.box.w / 2;
        const cy = at.y + l.box.h / 2;
        ctx.hud.nameTag(g, l.p, left + l.tagW / 2, cy, { scale: tagScale });
        l.held.forEach((h, k) => drawHeld(g, t, h.kind, h.left, l.p.color, left + l.tagW + LABEL_SPACE + chipW / 2 + k * (chipW + LABEL_SPACE), cy, chipH));
      });

      const live = voters(copy, now).length;
      drawBadge(
        g,
        t,
        view.viewport,
        many ? `Crew ${copy.crew + 1}` : null,
        copy.cleared.length,
        LEVELS.length,
        copy.phase === 'won' ? -1 : copy.level,
        copy.phase === 'play' && live > 0 ? { have: live, need: votesNeededFor(copy) } : null,
      );
      const k = (now - copy.phaseAt) / 400;
      if (copy.phase === 'cleared') drawWord(g, t, view.viewport, 'Cleared', 'good', k);
      else if (copy.phase === 'flooded') drawWord(g, t, view.viewport, copy.cause === 'reset' ? 'Reset' : 'Flooded', copy.cause === 'reset' ? 'warn' : 'bad', k);
      else if (copy.phase === 'won') drawWord(g, t, view.viewport, 'Done', 'good', 1);
    };

    const boardRows = (): BoardRow[] =>
      copies
        .filter((c) => c.phase !== 'gone')
        .slice()
        .sort((a, b) => compareCrews({ members: [], cleared: a.cleared }, { members: [], cleared: b.cleared }) || a.crew - b.crew)
        .map((c) => ({
          label: `Crew ${c.crew + 1}`,
          cleared: c.cleared.length,
          current: c.phase === 'won' ? -1 : c.level,
          members: c.members.flatMap((m) => {
            const p = ctx.player(m.id);
            if (!p) return [];
            return [(g: CanvasRenderingContext2D, x: number, y: number, size: number) => ctx.drawAvatar(g, p, x, y, size, { expression: p.connected ? 'idle' : 'asleep' })];
          }),
        }));

    return {
      start() {
        started = true;
        ctx.hud.timer({ endsAt: ctx.time.now() + Math.max(0, GAME_MS - base), totalMs: GAME_MS });
        // The water starts with GO.
        for (const c of copies) if (c.phase === 'play') startTry(c, clock());
        for (const c of copies) showCrew(c);
        showScores();
        save();
        // Back from a refresh after a crew had already finished.
        if (copies.some((c) => c.phase === 'won')) finish();
      },

      update() {
        if (over || !started) return;
        const now = clock();
        if (now >= GAME_MS) {
          finish();
          return;
        }
        if (now - savedAt >= CLOCK_SAVE_MS) save();
        const secs = Math.ceil((GAME_MS - now) / 1000);
        if (secs <= 10 && secs !== lastTick) {
          lastTick = secs;
          ctx.audio.sfx('tick');
        }
        for (const copy of copies) {
          if (copy.phase !== 'play') continue;
          const events = stepCopy(
            copy,
            (id) => {
              const x = ctx.input.axis(id, MOVE).x;
              return Math.abs(x) < DEADZONE ? 0 : x;
            },
            STEP_MS,
            now,
          );
          if (events.length > 0) onEvents(copy, events);
          if (over) return;
        }
      },

      render(g, alpha) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        copies.forEach((copy, i) => {
          drawCopy(g, copy, cams[i]!, alpha);
          if (copy.phase !== 'gone') return;
          // Everyone in this crew left: out of the race, dimmed.
          const vp = cams[i]!.viewport;
          g.save();
          g.globalAlpha = 0.65;
          g.fillStyle = t['world-bg'];
          g.fillRect(vp.x, vp.y, vp.w, vp.h);
          g.restore();
        });
        if (boardRect) drawBoard(g, t, boardRect, boardRows(), LEVELS.length);
      },

      destroy() {
        dead = true;
        copies.length = 0;
      },
    };
  },
});

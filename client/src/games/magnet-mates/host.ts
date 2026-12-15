// Magnet Mates (DESIGN.md): everyone is a magnet. Same poles push, opposite
// poles pull; flip yours to boost, fling and tow mates and crates over walls
// and gaps until the whole team stands in the exit. Six levels. Two to four
// players are one team; bigger groups split into teams that race on their own
// copies of the same levels, side by side.
//
// The rules of one copy live in room.ts (on the platform kit), the magnet rule
// in magnets.ts, teams and results in race.ts. This file deals with the
// platform: phones, the score strip, the level flow per team, checkpoints and
// drawing.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, worldToStage } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { CameraState, TileType, View } from '../_platform-kit/index.ts';
import { BODY_SIZE, createCamera, drawMarker, drawScene, formTeams, playArea, splitViews, thingRect, viewOf } from '../_platform-kit/index.ts';
import {
  drawClockBar,
  drawCopyCard,
  drawExitLights,
  drawFieldLine,
  drawFlag,
  drawFlipRing,
  drawLevelPips,
  drawOpenGate,
  drawPlate,
  drawPoleBadge,
  drawPoleRing,
  drawPuff,
  drawVoteMark,
} from './art.ts';
import { LEVELS, LEVEL_COUNT, poleOfTag } from './levels.ts';
import { manifest } from './manifest.ts';
import { clearedScreen, doneScreen, playScreen, poleButton, timeUpScreen, votePips, waitScreen } from './phone.ts';
import {
  awards,
  clearedCount,
  creditClear,
  dealInto,
  finishLevel,
  isThrough,
  leaveTeam,
  mergeLoners,
  newStats,
  newTeam,
  placements,
  standings,
  teamFromWaiting,
  teamWithRoom,
  votesNeeded,
} from './race.ts';
import type { Saved, Stats, TeamProgress, Waiting } from './race.ts';
import { Room } from './room.ts';
import type { RoomEvent, StickReader } from './room.ts';
import {
  AVATAR_SCALE,
  CLEARED_MS,
  FLIP_RING_MS,
  LAST_CALL_MS,
  LEVEL_CARD_MS,
  LEVEL_COLS,
  LEVEL_MS,
  LEVEL_ROWS,
  MAGNET_RANGE,
  MIN_AVATAR_PX,
  PUFF_MS,
  RESET_HOLD_MS,
  SAVE_EVERY_MS,
  SAVE_LAST_CALL_MS,
} from './tuning.ts';

export type { Saved } from './race.ts';

type CopyStage = 'card' | 'play' | 'cleared' | 'time' | 'done';

/** One team's copy of the level on the TV. */
interface Copy {
  team: TeamProgress;
  room: Room | null;
  stage: CopyStage;
  /** Game ms (across refreshes) when the stage began. */
  stageAt: number;
  /** Game ms when the level's clock runs out. */
  endsAt: number;
  camera: CameraState | null;
  /** The viewport the camera was made for. */
  viewport: Rect | null;
  /** Where kicked members vanished, in the room's world, and the room's time then. */
  puffs: { x: number; y: number; at: number }[];
}

/** The kit's avatar size for a camera zoom: never under MIN_AVATAR_PX on screen. */
export function avatarScale(zoom: number): number {
  return Math.max(AVATAR_SCALE, MIN_AVATAR_PX / (BODY_SIZE * Math.max(zoom, 1e-6)));
}

const ORDINALS = ['1st', '2nd', '3rd', '4th'];

export interface CopyLayout {
  /** Where the copies fit: clear of the score strip, however many rows it wraps to, and of the round clock. */
  area: Rect;
  views: Rect[];
  /** In a race, each copy's header band just above its level (faces, level pips, clock bar); null for one team. */
  headers: (Rect | null)[];
  /** The race board's cell, beside the third copy. */
  spare: Rect | null;
}

/** A race copy's header band above its level, and the gap under it. */
const HEADER_H = 48;
const HEADER_GAP = 4;

/**
 * The copies on the TV for this many players (the score strip's cells): one
 * copy beside or under the round clock, which shows its level clock; two side
 * by side; three in a 2 x 2 grid with the race board in the fourth cell. In a
 * race each cell is a header band over its level, never on the level's
 * ceiling, where a mate up top would run into it.
 */
export function copyLayout(players: number, copies: number): CopyLayout {
  const aspect = LEVEL_COLS / LEVEL_ROWS;
  if (copies <= 1) {
    const area = playArea({ players, clock: true, aspect });
    return { area, views: splitViews(1, aspect, area), headers: [null], spare: null };
  }
  // A race shows the clock only for the last call; keep clear of it all the same.
  const area = playArea({ players, clock: true });
  const count = copies === 3 ? 4 : copies;
  // A cell is a level and its band: its shape depends on the level's size, so settle it in a few passes.
  let cells = splitViews(count, aspect, area);
  for (let pass = 0; pass < 4; pass++) {
    const w = cells[0]?.w ?? area.w;
    cells = splitViews(count, w / (w / aspect + HEADER_H + HEADER_GAP), area);
  }
  const views: Rect[] = [];
  const headers: Rect[] = [];
  for (const cell of cells.slice(0, copies)) {
    const w = Math.min(cell.w, (cell.h - HEADER_H - HEADER_GAP) * aspect);
    const x = cell.x + (cell.w - w) / 2;
    headers.push({ x, y: cell.y, w, h: HEADER_H });
    views.push({ x, y: cell.y + HEADER_H + HEADER_GAP, w, h: w / aspect });
  }
  return { area, views, headers, spare: copies === 3 ? (cells[3] ?? null) : null };
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const base = resume?.elapsed ?? 0;
    const elapsed = (): number => base + ctx.time.now();
    const seatOrder = (): PlayerId[] => ctx.players.map((p) => p.id);

    // --- Teams ---

    let teams: TeamProgress[];
    /** Players left alone in a race with no team to join (DESIGN.md "Joining"). */
    let waiting: Waiting[] = [];
    if (resume) {
      teams = resume.teams.map((t) => ({ ...t, members: t.members.filter((id) => ctx.player(id)), cleared: [...t.cleared] }));
      const placed = (id: PlayerId): boolean => teams.some((t) => t.members.includes(id));
      waiting = (resume.waiting ?? []).filter((w) => ctx.player(w.id) && !placed(w.id)).map((w) => ({ ...w }));
      // Anyone who left while the host was away: their team may be down to one.
      waiting.push(...mergeLoners(teams));
      // Every level starts again after a refresh: those waiting are dealt in now.
      for (const team of teams) dealInto(team, waiting);
      for (let team = teamFromWaiting(waiting); team; team = teamFromWaiting(waiting)) teams.push(team);
    } else {
      teams = formTeams(seatOrder(), { max: 4, random: ctx.random }).map((m) => newTeam(m));
    }
    const stats: Record<PlayerId, Stats> = {};
    for (const p of ctx.players) {
      // A save from before players kept their own record: their team's is theirs.
      const team = resume?.teams.find((t) => t.members.includes(p.id));
      const own = team ? { levels: clearedCount(team), lastClearAt: team.lastClearAt } : {};
      const s: Stats = { ...newStats(), ...own, ...(resume?.stats[p.id] ?? {}) };
      // Older saves kept only a count: take their team's cleared levels as theirs.
      s.done ??= team ? team.cleared.flatMap((c, i) => (c ? [i] : [])) : [];
      s.levels = Math.min(LEVEL_COUNT, s.levels);
      stats[p.id] = s;
    }
    const levelsOf = (id: PlayerId): number => stats[id]?.levels ?? 0;
    let lastCallEndsAt: number | null = resume?.lastCallEndsAt ?? null;
    let over = false;
    let lastDoneAt = -1;
    let savedAt = 0;

    const copyFor = (team: TeamProgress): Copy => ({ team, room: null, stage: 'card', stageAt: 0, endsAt: 0, camera: null, viewport: null, puffs: [] });
    const copies: Copy[] = teams.map(copyFor);
    const copyOf = (id: PlayerId): Copy | undefined => copies.find((c) => c.team.members.includes(id));
    const single = (): boolean => copies.length === 1;

    const reader: StickReader = {
      stick: (id) => ctx.input.axis(id, 'move'),
      awake: (id) => ctx.player(id)?.connected ?? false,
    };
    const note = (id: PlayerId | undefined): { color: number } | undefined => {
      const p = id ? ctx.player(id) : undefined;
      return p ? { color: colorIndex(p.color.id) } : undefined;
    };

    // --- Phones and the score strip ---

    const playView = (copy: Copy, id: PlayerId) => {
      const room = copy.room;
      const awake = copy.team.members.filter((m) => reader.awake(m)).length;
      return playScreen({
        pole: room?.poles[id] ?? 1,
        cleared: levelsOf(id),
        votes: room ? copy.team.members.filter((m) => room.votes.has(m) && reader.awake(m)).length : 0,
        needed: votesNeeded(awake),
        home: room?.inside.has(id) ?? false,
      });
    };

    const phonesFor = (copy: Copy): void => {
      for (const id of copy.team.members) {
        if (copy.stage === 'done') ctx.controller.set(id, doneScreen(levelsOf(id), null));
        else if (copy.stage === 'cleared') ctx.controller.set(id, clearedScreen(levelsOf(id)));
        else if (copy.stage === 'time') ctx.controller.set(id, timeUpScreen(levelsOf(id)));
        else ctx.controller.set(id, playView(copy, id));
      }
    };
    const waitPhones = (): void => {
      for (const w of waiting) ctx.controller.set(w.id, waitScreen(levelsOf(w.id)));
    };

    const showScores = (): void => {
      ctx.hud.scores(
        ctx.players.map((p) => ({ playerId: p.id, value: levelsOf(p.id), out: false })),
      );
    };

    const save = (): void => {
      savedAt = elapsed();
      ctx.checkpoint({
        teams: teams.map((t) => ({ ...t, members: [...t.members], cleared: [...t.cleared] })),
        stats: Object.fromEntries(Object.entries(stats).map(([id, s]) => [id, { ...s }])),
        elapsed: elapsed(),
        lastCallEndsAt,
        waiting: waiting.map((w) => ({ ...w })),
      });
    };

    // --- The level flow, per copy ---

    const beginLevel = (copy: Copy): void => {
      const now = elapsed();
      if (isThrough(copy.team)) {
        copy.stage = 'done';
        copy.stageAt = now;
        lastDoneAt = now;
        phonesFor(copy);
        return;
      }
      // Anyone waiting for a team joins one with room as it starts a level.
      dealInto(copy.team, waiting);
      copy.room = new Room(copy.team.level, copy.team.members, ctx.random.int(1, 2 ** 31 - 1));
      copy.camera = null;
      copy.puffs = [];
      copy.stage = 'card';
      copy.stageAt = now;
      copy.endsAt = now + LEVEL_CARD_MS + LEVEL_MS;
      phonesFor(copy);
      showScores();
      save();
    };

    const startPlay = (copy: Copy): void => {
      copy.stage = 'play';
      copy.stageAt = elapsed();
      if (single()) ctx.hud.timer({ endsAt: copy.endsAt - base, totalMs: LEVEL_MS });
    };

    const leaveLevel = (copy: Copy, cleared: boolean): void => {
      const now = elapsed();
      if (cleared && !isThrough(copy.team)) creditClear(stats, copy.team, now);
      finishLevel(copy.team, cleared, now);
      copy.stage = cleared ? 'cleared' : 'time';
      copy.stageAt = now;
      if (single() && lastCallEndsAt === null) ctx.hud.timer(null);
      ctx.audio.sfx(cleared ? 'goal' : 'timer-end');
      for (const id of copy.team.members) ctx.controller.buzz(id, cleared ? 'win' : 'lose');
      phonesFor(copy);
      showScores();
      // The clear is kept even if the host refreshes during the card.
      save();
    };

    /** After every copy has stepped: the first team through gives the rest a last call (not teams through together). */
    const lastCall = (): void => {
      if (lastCallEndsAt !== null || copies.length < 2) return;
      const done = copies.filter((c) => c.stage === 'done').length;
      if (done > 0 && done < copies.length) {
        lastCallEndsAt = elapsed() + LAST_CALL_MS;
        ctx.hud.banner('Last call', { tone: 'warn' });
        ctx.hud.timer({ endsAt: lastCallEndsAt - base, totalMs: LAST_CALL_MS });
        save();
      }
    };

    const finishGame = (): void => {
      if (over) return;
      over = true;
      ctx.hud.timer(null);
      const everyone = [...teams.flatMap((t) => t.members), ...waiting.map((w) => w.id)];
      ctx.end({ placements: standings(everyone, stats), awards: awards(stats, seatOrder()) });
    };

    const handle = (copy: Copy, events: readonly RoomEvent[]): void => {
      for (const e of events) {
        switch (e.type) {
          case 'sound':
            ctx.audio.sfx(e.name, note(e.who));
            break;
          case 'home':
            ctx.controller.patch(e.id, 'state', e.inside ? { title: 'Home', tone: 'good' } : { title: null, tone: null });
            break;
          case 'fell':
            ctx.controller.buzz(e.id, 'hit');
            break;
          case 'launch':
            if (stats[e.by]) stats[e.by]!.launches += 1;
            break;
          case 'tow':
            if (stats[e.by]) stats[e.by]!.tows += 1;
            break;
          case 'votes':
            for (const id of copy.team.members) ctx.controller.patch(id, 'reset', { pips: votePips(e.votes, e.needed) ?? null });
            break;
          case 'reset':
            // The room's clock starts again from 0: old puffs would play again.
            copy.puffs = [];
            ctx.audio.sfx('whoosh');
            for (const id of copy.team.members) {
              ctx.controller.patch(id, 'pole', poleButton(copy.room?.poles[id] ?? 1));
              ctx.controller.patch(id, 'state', { title: null, tone: null });
            }
            break;
          case 'cleared':
            break;
        }
      }
    };

    // --- Input ---

    ctx.input.on('pole', 'down', (player) => {
      const copy = copyOf(player.id);
      if (!copy?.room || copy.stage !== 'play') return;
      if (!copy.room.flip(player.id)) return;
      if (stats[player.id]) stats[player.id]!.flips += 1;
      ctx.controller.patch(player, 'pole', poleButton(copy.room.poles[player.id]!));
      ctx.audio.sfx('select', note(player.id));
      ctx.controller.buzz(player, 'tap');
    });

    ctx.input.on('reset', 'up', (player, event) => {
      const copy = copyOf(player.id);
      if (!copy?.room || copy.stage !== 'play' || event.ms < RESET_HOLD_MS * 0.9) return;
      handle(copy, copy.room.vote(player.id, reader));
    });

    // --- Players coming and going ---

    ctx.on('playerLeft', (player) => {
      const wasWaiting = waiting.findIndex((w) => w.id === player.id);
      if (wasWaiting >= 0) {
        waiting.splice(wasWaiting, 1);
        showScores();
        if (!over) save();
        return;
      }
      const before = copyOf(player.id);
      const body = before?.room?.body(player.id) ?? before?.room?.ghost(player.id);
      if (before?.room && body) before.puffs.push({ x: body.x, y: body.y, at: before.room.now });
      before?.room?.remove(player.id);
      const out = leaveTeam(teams, player.id);
      const lone = out.moved?.id ?? out.waiting?.id;
      if (lone !== undefined) before?.room?.remove(lone);
      if (out.closed !== null) copies.splice(out.closed, 1);
      if (out.moved) {
        const target = copies[out.moved.to];
        if (target) {
          if (target.room && target.stage !== 'done') target.room.join(out.moved.id);
          phonesFor(target);
        }
      }
      if (out.waiting) {
        waiting.push(out.waiting);
        // Two waiting and no team with room: they make a team of their own.
        if (teamWithRoom(teams) < 0) {
          for (let team = teamFromWaiting(waiting); team; team = teamFromWaiting(waiting)) {
            teams.push(team);
            const copy = copyFor(team);
            copies.push(copy);
            beginLevel(copy);
          }
          if (copies.length > 1 && lastCallEndsAt === null) ctx.hud.timer(null);
        }
        waitPhones();
      }
      if (before && before.room && before.team.members.length > 0) {
        const awake = before.team.members.filter((m) => reader.awake(m));
        handle(before, [{ type: 'votes', votes: awake.filter((m) => before.room!.votes.has(m)).length, needed: votesNeeded(awake.length) }]);
      }
      showScores();
      // A race down to one copy: its level clock moves to the shared HUD timer.
      const last = copies[0];
      if (out.closed !== null && single() && last?.stage === 'play' && lastCallEndsAt === null) {
        ctx.hud.timer({ endsAt: last.endsAt - base, totalMs: LEVEL_MS });
      }
      if (copies.length > 0 && copies.every((c) => c.stage === 'done')) lastDoneAt = elapsed();
      if (!over) save();
    });

    // A drop or a return changes the votes a reset needs (sleepers don't count).
    const recount = (player: { id: PlayerId }): void => {
      const copy = copyOf(player.id);
      if (copy?.room && copy.stage === 'play') handle(copy, copy.room.recount(reader));
    };
    ctx.on('playerDisconnected', recount);
    ctx.on('playerReconnected', recount);

    // --- Phones are ready before GO ---

    for (const copy of copies) {
      if (isThrough(copy.team)) {
        copy.stage = 'done';
        continue;
      }
      copy.room = new Room(copy.team.level, copy.team.members, ctx.random.int(1, 2 ** 31 - 1));
    }
    for (const copy of copies) phonesFor(copy);
    waitPhones();

    // --- Drawing ---

    const cameraFor = (copy: Copy, viewport: Rect): CameraState | null => {
      if (!copy.room) return null;
      const same = copy.viewport && copy.viewport.x === viewport.x && copy.viewport.y === viewport.y && copy.viewport.w === viewport.w && copy.viewport.h === viewport.h;
      if (!copy.camera || !same) {
        copy.camera = createCamera(copy.room.world, { mode: 'fit', viewport });
        copy.viewport = { ...viewport };
      }
      return copy.camera;
    };

    /** The level's rectangle on the stage. */
    const levelRect = (view: View, room: Room): Rect => {
      const a = worldToStage(view.camera, view.viewport, { x: 0, y: 0 });
      const b = worldToStage(view.camera, view.viewport, { x: room.level.width, y: room.level.height });
      return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
    };

    const drawRoom = (g: CanvasRenderingContext2D, copy: Copy, view: View, alpha: number): void => {
      const room = copy.room!;
      const t = ctx.theme;
      const zoom = view.camera.zoom;
      const px = 1 / Math.max(zoom, 1e-6);
      const scale = avatarScale(zoom);
      const size = BODY_SIZE * scale;
      const time = room.now;
      const lerp = (a: number, b: number): number => a + (b - a) * alpha;

      drawScene(g, ctx, room.world, view, alpha, {
        backdrop: 'plain',
        drawTile: (gg: CanvasRenderingContext2D, tile: TileType, _col: number, _row: number, rect: Rect) => {
          const pole = poleOfTag(tile.tag);
          if (pole !== 0) drawPlate(gg, t, rect, pole);
          else if (tile.name === 'gate-open') drawOpenGate(gg, t, rect);
        },
        under: (gg) => {
          for (const pad of room.pads) {
            const r = thingRect(pad);
            drawMarker(gg, t, 'plate', r.x + r.w / 2, r.y + r.h * 0.8, r.w * 0.9, { on: room.isPadDown(pad.id) });
          }
          room.flags.forEach((flag, i) => drawFlag(gg, t, thingRect(flag), i <= room.flag, px));
          if (room.exit) {
            const r = thingRect(room.exit);
            drawMarker(gg, t, 'exit', r.x + r.w / 2, r.y + r.h / 2, Math.max(r.w, r.h), { on: room.inside.size > 0 });
            drawExitLights(
              gg,
              t,
              r,
              room.members.map((id) => {
                const p = ctx.player(id);
                return { color: p?.color.base ?? t['world-item'], dark: p?.color.dark ?? t.outline, on: room.inside.has(id) };
              }),
              px,
            );
          }
          for (const link of room.links) drawFieldLine(gg, t, link, time, px);
          for (const id of room.members) {
            const b = room.body(id);
            const at = room.flippedAt[id];
            if (!b || at === undefined) continue;
            drawFlipRing(gg, t, lerp(b.px, b.x), lerp(b.py, b.y), MAGNET_RANGE, (time - at) / FLIP_RING_MS, room.poles[id]!, px);
          }
        },
        over: (gg) => {
          for (const c of room.crates()) {
            const b = c.body;
            drawPoleBadge(gg, t, lerp(b.px, b.x), lerp(b.py, b.y), Math.max(16 * px, b.w * 0.3), c.pole);
          }
          for (const id of room.members) {
            const b = room.body(id);
            const pole = room.poles[id];
            if (!b || !pole) continue;
            // The kit stands a bigger avatar on the box's floor: ring its drawn centre.
            const x = lerp(b.px, b.x);
            const y = lerp(b.py, b.y) + b.h / 2 - size / 2;
            drawPoleRing(gg, t, x, y, size * 0.56, Math.max(5 * px, size * 0.07), pole, 0.9);
            drawPoleBadge(gg, t, x + size * 0.42, y - size * 0.42, Math.max(15 * px, size * 0.2), pole);
            if (room.votes.has(id) && reader.awake(id)) drawVoteMark(gg, t, x - size * 0.42, y - size * 0.42, Math.max(15 * px, size * 0.2));
          }
          for (const p of copy.puffs) drawPuff(gg, t, p.x, p.y, size * 0.6, (time - p.at) / PUFF_MS);
        },
        bodies: {
          size: AVATAR_SCALE,
          minPx: MIN_AVATAR_PX,
          // A sleeper stays where they dropped, ghosted (the kit fades a switched-off body), out of play.
          inactive: true,
          show: (body) => body.active || room.asleep.has(body.id),
          expression: (body) => (room.inside.has(body.id) ? 'happy' : undefined),
        },
      });
    };

    const drawHeader = (g: CanvasRenderingContext2D, copy: Copy, area: Rect): void => {
      const t = ctx.theme;
      const now = elapsed();
      const h = Math.min(56, area.h);
      const y = area.y + h / 2;
      const face = Math.round(h * 0.8);
      let x = area.x + 8;
      for (const id of copy.team.members) {
        const p = ctx.player(id);
        if (!p) continue;
        ctx.drawAvatar(g, p, x + face / 2, y, face, { expression: p.connected ? 'idle' : 'asleep' });
        x += face + 6;
      }
      x += 12;
      x += drawLevelPips(g, t, x, y, Math.max(8, h * 0.18), copy.team.cleared, copy.team.level) + 20;
      if (copy.stage === 'play' || copy.stage === 'card') {
        const left = (copy.endsAt - now) / LEVEL_MS;
        drawClockBar(g, t, { x, y: y - 8, w: Math.min(220, area.x + area.w - x - 16), h: 16 }, Math.min(1, left));
      }
    };

    const drawCards = (g: CanvasRenderingContext2D, copy: Copy, area: Rect): void => {
      const now = elapsed();
      const t = ctx.theme;
      const k = (ms: number): number => (now - copy.stageAt) / ms;
      if (copy.stage === 'card') {
        const n = copy.team.level + 1;
        drawCopyCard(g, t, area, 'level', `Level ${n}`, LEVELS[copy.team.level]?.name ?? '', k(LEVEL_CARD_MS));
      } else if (copy.stage === 'cleared') {
        drawCopyCard(g, t, area, 'cleared', 'Cleared', '', Math.min(k(CLEARED_MS), 0.5));
      } else if (copy.stage === 'time') {
        drawCopyCard(g, t, area, 'time', 'Time', '', Math.min(k(CLEARED_MS), 0.5));
      } else if (copy.stage === 'done') {
        drawCopyCard(g, t, area, 'done', 'Done', `${clearedCount(copy.team)}/${LEVEL_COUNT}`, 0.5);
      }
    };

    const drawRaceBoard = (g: CanvasRenderingContext2D, area: Rect): void => {
      const t = ctx.theme;
      const groups = placements(teams);
      const rowH = Math.min(96, area.h / Math.max(copies.length, 1));
      copies.forEach((copy, i) => {
        const y = area.y + area.h / 2 - (copies.length * rowH) / 2 + i * rowH + rowH / 2;
        const place = groups.findIndex((gr) => gr.includes(copy.team.members[0] ?? '')) + 1;
        g.save();
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = t['on-bg'];
        g.font = `${t['weight-display']} 40px ${t['font-display']}`;
        g.fillText(ORDINALS[place - 1] ?? '', area.x + 60, y);
        g.restore();
        let x = area.x + 120;
        for (const id of copy.team.members) {
          const p = ctx.player(id);
          if (!p) continue;
          ctx.drawAvatar(g, p, x + 26, y, 52, { expression: p.connected ? 'idle' : 'asleep' });
          x += 58;
        }
        drawLevelPips(g, t, x + 16, y, 11, copy.team.cleared, copy.team.level);
      });
    };

    return {
      start() {
        const now = elapsed();
        for (const copy of copies) {
          if (copy.stage === 'done') continue;
          copy.stage = 'card';
          copy.stageAt = now;
          copy.endsAt = now + LEVEL_CARD_MS + LEVEL_MS;
        }
        if (lastCallEndsAt !== null) ctx.hud.timer({ endsAt: lastCallEndsAt - base, totalMs: LAST_CALL_MS });
        showScores();
        save();
      },

      update() {
        if (over) return;
        const now = elapsed();
        for (const copy of copies.slice()) {
          if (copy.stage === 'card') {
            if (now - copy.stageAt >= LEVEL_CARD_MS) startPlay(copy);
          } else if (copy.stage === 'play' && copy.room) {
            handle(copy, copy.room.update(reader));
            if (copy.room.cleared) leaveLevel(copy, true);
            else if (now >= copy.endsAt) leaveLevel(copy, false);
          } else if (copy.stage === 'cleared' || copy.stage === 'time') {
            if (now - copy.stageAt >= CLEARED_MS) beginLevel(copy);
          }
        }
        if (copies.length === 0) return;
        lastCall();
        // A long level is saved now and then too, so a refresh keeps the awards earned in it;
        // the last call often, so a refresh doesn't give its clock back the time since.
        if (now - savedAt >= (lastCallEndsAt !== null ? SAVE_LAST_CALL_MS : SAVE_EVERY_MS)) save();
        if (copies.every((c) => c.stage === 'done')) {
          if (now - lastDoneAt >= CLEARED_MS) finishGame();
        } else if (lastCallEndsAt !== null && now >= lastCallEndsAt) {
          finishGame();
        }
      },

      render(g, alpha) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
        if (copies.length === 0) return;
        const { area, views, headers, spare } = copyLayout(ctx.players.length, copies.length);
        copies.forEach((copy, i) => {
          const viewport = views[i] ?? area;
          const camera = cameraFor(copy, viewport);
          let lr: Rect;
          if (camera && copy.room) {
            const view = viewOf(camera, alpha);
            drawRoom(g, copy, view, alpha);
            lr = levelRect(view, copy.room);
          } else {
            // A team through before a refresh has no room left to show: its card stands on a
            // plain panel the size of a level, so the copy still says Done.
            lr = splitViews(1, LEVEL_COLS / LEVEL_ROWS, viewport)[0] ?? viewport;
            g.fillStyle = t['world-void'];
            g.fillRect(lr.x, lr.y, lr.w, lr.h);
          }
          const header = headers[i] ?? null;
          if (header) drawHeader(g, copy, header);
          else drawLevelPips(g, t, lr.x + 16, lr.y + Math.min(36, lr.h * 0.05), 10, copy.team.cleared, copy.team.level);
          drawCards(g, copy, lr);
        });
        if (spare) drawRaceBoard(g, spare);
      },

      destroy() {
        over = true;
        copies.length = 0;
      },
    };
  },
});

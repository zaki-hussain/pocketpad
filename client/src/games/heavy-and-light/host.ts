// Heavy & Light: crews of big Heavies and small Lights work through six
// side-view rooms together. Heavies hold plates down and break cracked floor;
// Lights jump high, fit through vents and reach the switches. Every room needs
// both, and the whole crew in the door. Bigger groups split into crews that
// race on their own copies of the same room, side by side.
//
// The rules of a room are in room.ts, on the platform kit's world; this file
// deals with the platform: crews and roles, phones, the clock, points, reset
// votes, players leaving, checkpoints and drawing. Every room is a checkpoint,
// so a host refresh replays the room from its start.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { STEP_MS, lerp, worldToStage } from '../../sdk/helpers.ts';
import { TILE, createCamera, drawScene, formTeams, getBody, readPad, removeBody, shakeCamera, updateCamera, viewOf } from '../_platform-kit/index.ts';
import type { Body, CameraState, View } from '../_platform-kit/index.ts';
import { drawBoard, drawCrewPanel, drawFurniture, drawPieceTile, drawRoleWord, drawRoomFrame, font, roleWordWidth } from './art.ts';
import type { CrewCard } from './art.ts';
import { drawBadge } from './card.ts';
import { RESET_HOLD_MS, liveVotes, mergeLoners, rolesFor, votesNeeded } from './crews.ts';
import type { Role } from './crews.ts';
import { areaFor, layoutFor, spreadRow } from './layout.ts';
import type { Layout } from './layout.ts';
import { ROOMS } from './levels.ts';
import { manifest } from './manifest.ts';
import { buildRoom, resetRoom, stepRoom } from './room.ts';
import type { CrewRoom, RoomEvent } from './room.ts';
import { awardsFrom, emptyStats, placementsFor, pointsForClear } from './scoring.ts';
import type { Stats } from './scoring.ts';
import { JUMP, MOVE, RESET, doneScreen, playScreen, roleScreen, timeScreen, waitingScreen } from './screens.ts';

export interface Saved {
  /** The room to play, 0-based. */
  room: number;
  /** Seeds each room's worlds. */
  seed: number;
  /** Player ids, crew by crew, in crew order. */
  crews: string[][];
  points: Record<PlayerId, number>;
  /** Total time over the rooms played, ms. */
  ms: Record<PlayerId, number>;
  /** Rooms cleared so far, per player. */
  cleared: Record<PlayerId, boolean[]>;
  stats: Record<PlayerId, Stats>;
}

// ---------------------------------------------------------------------------
// Tuning, ms.
// ---------------------------------------------------------------------------

export const ROOM_MS = 150_000;
/** Once the first crew is through, the others have this long. */
export const HURRY_MS = 30_000;
/** Role words under everyone at the start of a room, and the card before each room after the first. */
export const INTRO_MS = 3000;
export const ROLE_CARD_MS = 3000;
const BREAK_MS = 2600;
/** Avatars are never drawn smaller than this on the TV, in stage pixels. */
export const MIN_AVATAR_PX = 56;
/** Avatars are drawn this many times their body's box (its longer side). */
export const AVATAR_SCALE = 1.1;
/** Role badges on the TV, stage pixels across. */
export const BADGE_PX = 34;
/** Name tags in the rooms never shrink below this scale (about 21 px). */
export const TAG_MIN_SCALE = 0.75;
/** Role words in the rooms, px: never smaller than this. */
export const ROLE_WORD_PX = 28;

interface Crew {
  ids: PlayerId[];
  roles: Map<PlayerId, Role>;
  room: CrewRoom | null;
  cam: CameraState | null;
  /** When each member's reset vote was cast. */
  votes: Map<PlayerId, number>;
  /** How long each member has held Reset, and whether that hold has voted. */
  holds: Map<PlayerId, number>;
  voted: Set<PlayerId>;
  shownVotes: number;
  shownNeed: number;
  /** The step it cleared this room on, and its place; null while still in. */
  doneStep: number | null;
  place: number | null;
}

type Stage = 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    /** How many rooms this game plays: all six, or the first three. */
    const roomCount = ctx.options.rooms === '3' ? 3 : ROOMS.length;
    let roomIndex = resume?.room ?? 0;
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const points = new Map<PlayerId, number>();
    const ms = new Map<PlayerId, number>();
    const cleared = new Map<PlayerId, boolean[]>();
    const stats = new Map<PlayerId, Stats>();
    for (const p of ctx.players) {
      points.set(p.id, resume?.points[p.id] ?? 0);
      ms.set(p.id, resume?.ms[p.id] ?? 0);
      cleared.set(p.id, [...(resume?.cleared[p.id] ?? [])]);
      stats.set(p.id, { ...emptyStats(), ...(resume?.stats[p.id] ?? {}) });
    }

    let crews: Crew[] = [];
    let layout: Layout = layoutFor(1, areaFor(1, ctx.players.length));
    let stage: Stage = 'break';
    let roomStart = 0;
    let deadline = 0;
    let introUntil = 0;
    /** When the first crew got through, in a race: the rest are in a hurry. */
    let hurrySince: number | null = null;
    let steps = 0;
    /** The rooms are built for `roomIndex` (false in the pause before the next room is set up). */
    let ready = true;
    /** GO has been given. */
    let started = false;
    let dead = false;
    /** A refresh after the last room's end: nothing is left to play. */
    const finished = roomIndex >= roomCount;

    const here = (id: PlayerId): boolean => !!ctx.player(id);
    const crewOf = (id: PlayerId): Crew | undefined => crews.find((c) => c.ids.includes(id));
    const roleOf = (id: PlayerId): Role => crewOf(id)?.roles.get(id) ?? 'light';
    const note = (id: PlayerId): { color: number } | undefined => {
      const p = ctx.player(id);
      return p ? { color: colorIndex(p.color.id) } : undefined;
    };
    const racing = (): boolean => crews.length > 1;

    // --- Crews ---

    const newCrew = (ids: PlayerId[]): Crew => ({
      ids,
      roles: new Map(),
      room: null,
      cam: null,
      votes: new Map(),
      holds: new Map(),
      voted: new Set(),
      shownVotes: 0,
      shownNeed: 0,
      doneStep: null,
      place: null,
    });

    /** Crews for the coming room: leavers gone, a player left alone moved in with others. */
    const formCrews = (from: PlayerId[][] | null): void => {
      const present = ctx.players.map((p) => p.id);
      let groups = from ? mergeLoners(from.map((c) => c.filter(here))) : null;
      if (!groups || groups.length === 0) groups = formTeams(present, { random: ctx.random });
      crews = groups.map(newCrew);
    };

    /** Each crew's room for `roomIndex`, with roles dealt for it. */
    const buildRooms = (): void => {
      for (const crew of crews) buildCrewRoom(crew);
      layout = layoutFor(crews.length, areaFor(crews.length, ctx.players.length));
      crews.forEach((crew, i) => {
        if (crew.room) crew.cam = createCamera(crew.room.world, { mode: 'fit', viewport: layout.rooms[i]! });
      });
    };

    const buildCrewRoom = (crew: Crew): void => {
      crew.roles = rolesFor(crew.ids, roomIndex);
      crew.votes.clear();
      crew.holds.clear();
      crew.voted.clear();
      crew.shownVotes = 0;
      crew.shownNeed = 0;
      crew.doneStep = null;
      crew.place = null;
      if (crew.ids.length < 2) {
        crew.room = null;
        crew.cam = null;
        return;
      }
      crew.room = buildRoom(
        roomIndex,
        crew.ids.map((id) => ({ id, role: crew.roles.get(id)! })),
        seed,
      );
    };

    // --- Phones and the score strip ---

    const sendPlay = (crew: Crew): void => {
      for (const id of crew.ids) {
        if (crew.room) ctx.controller.set(id, playScreen(roleOf(id), points.get(id) ?? 0));
        else ctx.controller.set(id, waitingScreen());
      }
    };

    const showScores = (): void => {
      ctx.hud.scores(crews.flatMap((c) => c.ids.map((id) => ({ playerId: id, value: points.get(id) ?? 0, out: !c.room }))));
    };

    /** Saves the game as it stands, to go on from the start of room `room`. */
    const save = (room = roomIndex): void => {
      const rec = <T>(m: Map<PlayerId, T>): Record<PlayerId, T> => Object.fromEntries([...m].filter(([id]) => here(id)));
      ctx.checkpoint({
        room,
        seed,
        crews: crews.map((c) => [...c.ids]),
        points: rec(points),
        ms: rec(ms),
        cleared: rec(cleared),
        stats: rec(stats),
      });
    };

    // --- Rooms ---

    const startRoom = (): void => {
      const now = ctx.time.now();
      stage = 'playing';
      roomStart = now;
      deadline = now + ROOM_MS;
      introUntil = now + INTRO_MS;
      hurrySince = null;
      save();
      for (const crew of crews) sendPlay(crew);
      ctx.hud.timer({ endsAt: deadline, totalMs: ROOM_MS });
      ctx.audio.music('chill');
      showScores();
    };

    const finishRoom = (): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      ready = false;
      let late = false;
      for (const crew of crews) {
        if (crew.room?.cleared) continue;
        // A crew down to one player had no room to finish: not late, just not through.
        if (crew.room) late = true;
        for (const id of crew.ids) {
          ms.set(id, (ms.get(id) ?? 0) + ROOM_MS);
          cleared.get(id)?.push(false);
          if (crew.room) {
            ctx.controller.set(id, timeScreen(points.get(id) ?? 0));
            ctx.controller.buzz(id, 'lose');
          }
        }
      }
      if (late) {
        ctx.hud.banner('Time', { tone: 'warn' });
        ctx.audio.sfx('timer-end');
      }
      ctx.audio.sfx('round-end');
      ctx.hud.timer(null);
      hurrySince = null;
      ctx.audio.music('chill');
      showScores();
      // The room's result is kept: a refresh in the break goes on with the next room.
      seed = ctx.random.int(1, 2 ** 31 - 1);
      save(roomIndex + 1);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (roomIndex + 1 >= roomCount) {
          finishGame();
          return;
        }
        roomIndex += 1;
        formCrews(crews.map((c) => c.ids));
        buildRooms();
        ready = true;
        for (const crew of crews) {
          for (const id of crew.ids) {
            ctx.controller.set(id, crew.room ? roleScreen(roleOf(id), roomIndex + 1) : waitingScreen());
            ctx.controller.buzz(id, 'turn');
          }
        }
        showScores();
        // The card runs on real time: the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Room ${roomIndex + 1}`, { subtitle: ROOMS[roomIndex]!.name, ms: ROLE_CARD_MS }).then(() => {
          if (!dead && stage === 'break') startRoom();
        });
      });
    };

    const allThrough = (): boolean => crews.every((c) => !c.room || c.room.cleared);

    const crewCleared = (crew: Crew): void => {
      const now = ctx.time.now();
      const before = crews.filter((c) => c !== crew && c.doneStep !== null && c.doneStep < steps).length;
      const firstClear = crews.every((c) => c === crew || c.doneStep === null);
      crew.doneStep = steps;
      crew.place = before + 1;
      const gain = pointsForClear(before, crews.length);
      const took = now - roomStart;
      for (const id of crew.ids) {
        points.set(id, (points.get(id) ?? 0) + gain);
        ms.set(id, (ms.get(id) ?? 0) + took);
        cleared.get(id)?.push(true);
        ctx.controller.set(id, doneScreen(racing() ? crew.place : null, points.get(id) ?? 0));
        ctx.controller.buzz(id, 'win');
      }
      const first = crew.room?.firstIn;
      const firstStats = first ? stats.get(first) : undefined;
      if (firstStats) firstStats.firstIn += 1;
      ctx.audio.sfx('goal');
      if (racing() && firstClear && !allThrough()) {
        deadline = Math.min(deadline, now + HURRY_MS);
        ctx.hud.timer({ endsAt: deadline, totalMs: HURRY_MS });
        hurrySince = now;
        ctx.audio.music('tense');
      } else if (!racing()) {
        ctx.hud.banner('Cleared', { tone: 'good' });
      }
      showScores();
      if (allThrough()) finishRoom();
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ids = ctx.players.map((p) => p.id);
      const placements = placementsFor(ids, (id) => ({ points: points.get(id) ?? 0, ms: ms.get(id) ?? 0 }));
      ctx.end({ placements, awards: awardsFrom(stats, ids) });
    };

    // --- What a room reports ---

    const onEvents = (crew: Crew, events: readonly RoomEvent[]): void => {
      for (const e of events) {
        switch (e.type) {
          case 'jump':
            ctx.audio.sfx('jump', { ...note(e.id), gain: 0.45 });
            break;
          case 'land':
            if (roleOf(e.id) === 'heavy' && e.speed > 600 && crew.cam) {
              shakeCamera(crew.cam, 5);
              ctx.audio.sfx('bounce', { gain: 0.3 });
            }
            break;
          case 'press':
            if (e.on) ctx.audio.sfx(e.kind === 'plate' ? 'push' : 'tap', { gain: 0.6 });
            break;
          case 'piece':
            if (e.kind === 'fan') {
              if (e.on) ctx.audio.sfx('boost', { gain: 0.5 });
            } else ctx.audio.sfx('whoosh', { gain: 0.5 });
            break;
          case 'crack':
            ctx.audio.sfx('crumble');
            if (crew.cam) shakeCamera(crew.cam, 8);
            break;
          case 'fall':
            ctx.audio.sfx('fall', note(e.id));
            ctx.controller.buzz(e.id, 'hit');
            break;
          case 'door':
            if (e.inside) {
              ctx.audio.sfx('score', { ...note(e.id), gain: 0.6 });
              ctx.controller.buzz(e.id, 'tap');
            }
            break;
          case 'clear':
            crewCleared(crew);
            break;
          case 'back':
            break;
        }
      }
    };

    // --- Reset votes ---

    const awake = (id: PlayerId): boolean => ctx.player(id)?.connected ?? false;
    /** Votes a reset needs: from those awake, so a crew with someone asleep can still reset. */
    const needOf = (crew: Crew): number => votesNeeded(Math.max(1, crew.ids.filter(awake).length));

    const showVotes = (crew: Crew, now: number): void => {
      const live = liveVotes(crew.votes, now);
      for (const id of [...crew.votes.keys()]) if (!live.includes(id)) crew.votes.delete(id);
      const cast = live.filter(awake).length;
      const need = needOf(crew);
      if (cast === crew.shownVotes && need === crew.shownNeed) return;
      crew.shownVotes = cast;
      crew.shownNeed = need;
      for (const id of crew.ids) ctx.controller.patch(id, RESET, { pips: cast > 0 ? { filled: cast, total: need } : null });
    };

    const readResets = (crew: Crew, now: number): void => {
      if (!crew.room) return;
      for (const id of crew.ids) {
        if (ctx.input.held(id, RESET)) {
          const held = (crew.holds.get(id) ?? 0) + STEP_MS;
          crew.holds.set(id, held);
          if (held >= RESET_HOLD_MS && !crew.voted.has(id)) {
            crew.voted.add(id);
            crew.votes.set(id, now);
            ctx.audio.sfx('tap', note(id));
          }
        } else {
          crew.holds.delete(id);
          crew.voted.delete(id);
        }
      }
      showVotes(crew, now);
      if (crew.shownVotes > 0 && crew.shownVotes >= crew.shownNeed) {
        resetRoom(crew.room);
        crew.votes.clear();
        showVotes(crew, now);
        ctx.audio.sfx('reveal');
        for (const id of crew.ids) ctx.controller.buzz(id, 'hit');
      }
    };

    // --- Players ---

    ctx.on('playerLeft', (player) => {
      const crew = crewOf(player.id);
      if (!crew) return;
      crew.ids = crew.ids.filter((id) => id !== player.id);
      crew.votes.delete(player.id);
      crew.holds.delete(player.id);
      if (stage === 'over') return;
      if (crew.room && crew.room.cleared) {
        // Through already: the avatar just goes.
        removeBody(crew.room.world, player.id);
        crew.room.members = crew.room.members.filter((m) => m.id !== player.id);
      } else if ((stage === 'playing' && crew.room) || (stage === 'break' && ready)) {
        // The room starts again in the version for the crew's new size.
        const i = crews.indexOf(crew);
        buildCrewRoom(crew);
        crew.cam = crew.room ? createCamera(crew.room.world, { mode: 'fit', viewport: layout.rooms[i]! }) : null;
        if (stage === 'playing' || !started) sendPlay(crew);
        else for (const id of crew.ids) ctx.controller.set(id, crew.room ? roleScreen(roleOf(id), roomIndex + 1) : waitingScreen());
      }
      showScores();
      if (stage === 'playing' && allThrough()) finishRoom();
    });

    // --- Start ---

    formCrews(resume ? resume.crews : null);
    if (finished) {
      crews = [];
      for (const p of ctx.players) ctx.controller.set(p.id, doneScreen(null, points.get(p.id) ?? 0));
    } else {
      buildRooms();
      for (const crew of crews) sendPlay(crew);
    }

    // --- Drawing ---

    const expression = (body: Body): 'happy' | undefined => {
      const crew = crewOf(body.id);
      return crew?.room?.cleared ? 'happy' : undefined;
    };

    /** The avatar's size on screen, as the kit draws it: a multiple of the box, never under the floor. */
    const avatarPx = (body: Body, view: View): number => Math.max(Math.max(body.w, body.h) * AVATAR_SCALE * view.camera.zoom, MIN_AVATAR_PX);

    const drawRoom = (g: CanvasRenderingContext2D, crew: Crew, alpha: number, now: number): void => {
      const room = crew.room!;
      const t = ctx.theme;
      const view = viewOf(crew.cam!, alpha);
      const colorOf = (id: string): string | undefined => ctx.player(id)?.color.base;
      drawScene(g, ctx, room.world, view, alpha, {
        backdrop: 'plain',
        drawTile: (gg, tile, col, row, r) => drawPieceTile(gg, t, room, tile, col, row, r),
        under: (gg) => drawFurniture(gg, t, room, colorOf, now, alpha),
        bodies: { size: AVATAR_SCALE, minPx: MIN_AVATAR_PX, expression },
        tags: { scale: 0.8, minScale: TAG_MIN_SCALE },
      });
      // Role badges beside each avatar, level with its middle (the name tag is over the head), and the role words for the first moments of a room.
      const intro = Math.max(0, Math.min(1, (introUntil - now) / 400));
      const vp = view.viewport;
      g.save();
      g.beginPath();
      g.rect(vp.x, vp.y, vp.w, vp.h);
      g.clip();
      const words: { role: Role; x: number; y: number }[] = [];
      for (const m of room.members) {
        const body = getBody(room.world, m.id);
        if (!body || !body.active) continue;
        const px = avatarPx(body, view);
        const x = lerp(body.px, body.x, alpha);
        const y = lerp(body.py, body.y, alpha);
        const feet = worldToStage(view.camera, vp, { x, y: y + body.h / 2 });
        drawBadge(g, t, m.role, feet.x - px * 0.5 - BADGE_PX * 0.2, feet.y - px * 0.45, BADGE_PX);
        words.push({ role: m.role, x: feet.x, y: feet.y });
      }
      if (intro > 0 && words.length > 0) {
        // In a row along the floor under the start door, pushed apart, each pill on the floor tile.
        const tilePx = TILE * view.camera.zoom;
        const size = Math.max(ROLE_WORD_PX, Math.min(34, tilePx * 0.5));
        const h = Math.max(size * 1.2, Math.min(size * 1.4, tilePx - 4));
        const xs = spreadRow(words.map((w) => ({ x: w.x, w: roleWordWidth(g, t, w.role, size, h) })), vp.x + 4, vp.x + vp.w - 4, 6);
        words.forEach((w, i) => drawRoleWord(g, t, w.role, xs[i]!, w.y + tilePx / 2, size, intro, h));
      }
      g.restore();
    };

    const cardOf = (crew: Crew, i: number): CrewCard => {
      const members = crew.ids.map((id) => ({ player: ctx.player(id)!, role: roleOf(id) })).filter((m) => m.player);
      const lead = crew.ids[0];
      return {
        label: `Crew ${i + 1}`,
        members,
        points: Math.max(0, ...crew.ids.map((id) => points.get(id) ?? 0)),
        rooms: lead ? [...(cleared.get(lead) ?? [])] : [],
        total: roomCount,
        votes: crew.room && !crew.room.cleared && crew.shownVotes > 0 ? { filled: crew.shownVotes, total: crew.shownNeed } : null,
      };
    };

    return {
      start() {
        started = true;
        if (finished) finishGame();
        else startRoom();
      },

      update() {
        if (stage === 'over') return;
        steps += 1;
        const now = ctx.time.now();
        for (const crew of crews) {
          const room = crew.room;
          if (!room || !crew.cam) continue;
          const live = stage === 'playing' && !room.cleared;
          for (const id of crew.ids) {
            const body = getBody(room.world, id);
            if (!body) continue;
            if (live && body.active) readPad(ctx.input, id, body, { move: MOVE, jump: JUMP });
            else {
              body.move = 0;
              body.jumpHeld = false;
            }
          }
          if (live) readResets(crew, now);
          const events = stepRoom(room, STEP_MS, (id) => ctx.player(id)?.connected ?? false, stats);
          if (stage === 'playing') onEvents(crew, events);
          updateCamera(crew.cam, room.world, [], STEP_MS);
        }
        if (stage === 'playing' && now >= deadline) finishRoom();
      },

      render(g, alpha) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t.bg;
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        crews.forEach((crew, i) => {
          const rect = layout.rooms[i];
          if (!rect) return;
          if (crew.room && crew.cam) drawRoom(g, crew, alpha, now);
          else {
            g.fillStyle = t['world-bg'];
            g.fillRect(rect.x, rect.y, rect.w, rect.h);
            g.fillStyle = t['ink-soft'];
            g.font = font(t, 40);
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText('Waiting', rect.x + rect.w / 2, rect.y + rect.h / 2);
          }
          const hurry = stage === 'playing' && hurrySince !== null && crew.room && !crew.room.cleared ? Math.min(1, (now - hurrySince) / 250) : 0;
          drawRoomFrame(g, t, rect, racing() ? `Crew ${i + 1}` : null, !!crew.room?.cleared, racing() ? crew.place : null, hurry);
          const panel = layout.panels[i];
          if (panel) drawCrewPanel(g, ctx, panel, cardOf(crew, i));
        });
        if (layout.board) drawBoard(g, ctx, layout.board, crews.map(cardOf));
      },

      destroy() {
        dead = true;
        crews = [];
      },
    };
  },
});


// Kit Demo: the platform kit played for real, for looking at it on the dev
// wall under every theme. Three rounds (or one, by the View option):
//   shared  everyone in one room, a following camera
//   teams   one copy of the room per team of up to four, side by side
//   run     an auto-scrolling runner: fall behind the screen's edge and you are out
// Gems score 1, the swinging gem 3, the exit 5. The lever opens the gate.
// The Backdrop option shows one backdrop in every round, for looking at them.

import { colorIndex } from '../../../../../shared/palette.ts';
import { defineGame } from '../../../sdk/game.ts';
import { STEP_MS } from '../../../sdk/helpers.ts';
import type { Rect } from '../../../sdk/helpers.ts';
import type { Player } from '../../../sdk/types.ts';
import { addBody, getBody, launch } from '../bodies.ts';
import type { Body } from '../bodies.ts';
import { FULL_VIEW, createCamera, holdInView, isBehind, playArea, splitViews, updateCamera, viewOf } from '../camera.ts';
import type { CameraState } from '../camera.ts';
import { drawMarker, drawScene } from '../draw.ts';
import type { Backdrop } from '../draw.ts';
import { parseLevel, thingRect, thingsOf } from '../level.ts';
import type { Level, Thing } from '../level.ts';
import { addLink } from '../links.ts';
import { readPad } from '../pad.ts';
import { formTeams } from '../teams.ts';
import { makeTileset } from '../tiles.ts';
import { TILE } from '../tuning.ts';
import { bodiesIn, createWorld, fillTiles, stepWorld } from '../world.ts';
import type { World } from '../world.ts';
import { DEMO_LEVEL, DEMO_TILES, RUN_LEVEL } from './levels.ts';
import { manifest } from './manifest.ts';

type Mode = 'shared' | 'teams' | 'run';

interface Saved {
  round: number;
  scores: Record<string, number>;
}

/** One copy of a level and the players in it. */
interface Copy {
  world: World;
  level: Level;
  cam: CameraState;
  ids: string[];
  open: boolean;
  /** Gem id -> game ms it comes back; absent while it is there. */
  taken: Map<string, number>;
  swingBackAt: number;
  done: string[];
}

const ROUND_MS = 45_000;
const RUN_MS = 60_000;
const GEM = 1;
const SWING_GEM = 3;
const EXIT = 5;
const GEM_BACK_MS = 8000;
const SWING_SIZE = 40;
const BACKDROPS: readonly Backdrop[] = ['plain', 'hills', 'city', 'cave', 'sky'];

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const view = String(ctx.options.view ?? 'all');
    const modes: Mode[] = view === 'shared' || view === 'teams' || view === 'run' ? [view] : ['shared', 'teams', 'run'];
    const scores = new Map<string, number>(ctx.players.map((p) => [p.id, resume?.scores[p.id] ?? 0]));
    const tiles = makeTileset(DEMO_TILES);
    const demo = parseLevel(DEMO_LEVEL, tiles);
    const course = parseLevel(RUN_LEVEL, tiles);
    let round = resume?.round ?? 0;
    let copies: Copy[] = [];
    let mode: Mode = modes[0]!;
    let stopTimer: (() => void) | null = null;
    let ended = false;
    /** Run mode: ids in the order they went out. */
    let outOrder: string[] = [];

    ctx.controller.set('all', {
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'jump', label: 'Jump', icon: 'go' }],
    });

    const player = (id: string): Player | undefined => ctx.player(id);
    /** A player's signature note for a sound, if they are still here. */
    const tone = (id: string): number | undefined => {
      const p = player(id);
      return p ? colorIndex(p.color.id) : undefined;
    };
    const add = (id: string, points: number): void => {
      scores.set(id, (scores.get(id) ?? 0) + points);
      showScores();
    };
    const showScores = (): void => {
      const out = new Set(mode === 'run' ? outOrder : []);
      const ranked = [...scores.entries()].filter(([id]) => player(id)).sort((a, b) => b[1] - a[1]);
      ctx.hud.scores(ranked.map(([id, value]) => ({ playerId: id, value, out: out.has(id) })));
    };

    const spawnAt = (level: Level, i: number): { x: number; y: number } => {
      const spawns = thingsOf(level, 'spawn');
      const s = spawns[i % spawns.length]!;
      const layer = Math.floor(i / spawns.length);
      return { x: s.x + (layer % 2 === 0 ? 1 : -1) * layer * 12, y: s.y };
    };

    const makeCopy = (level: Level, ids: string[], viewport: Rect): Copy => {
      const world = createWorld(level, {
        seed: ctx.random.int(1, 2 ** 30),
        tuning: { bodyContact: mode === 'run' ? 'none' : 'stand', stepUp: 16 },
        hooks: { contact: (a, b) => (a.kind === 'other' || b.kind === 'other' ? 'none' : undefined) },
      });
      ids.forEach((id, i) => {
        const at = spawnAt(level, i);
        addBody(world, { id, x: at.x, y: at.y - 8 });
      });
      const anchor = thingsOf(level, 'anchor')[0];
      if (anchor) {
        const gem = addBody(world, { id: 'swing', x: anchor.x - 3 * TILE, y: anchor.y + 2.5 * TILE, w: SWING_SIZE, h: SWING_SIZE, kind: 'other', control: 'free' });
        addLink(world, { id: 'swing', a: gem.id, x: anchor.x, y: anchor.y, length: 4 * TILE });
      }
      const cam =
        mode === 'teams'
          ? createCamera(world, { mode: 'fit', viewport })
          : mode === 'run'
            ? createCamera(world, { mode: 'scroll', axis: 'x', speed: 260, accel: 9, maxSpeed: 520, viewport })
            : createCamera(world, { mode: 'follow', viewport, minZoom: 0.55, maxZoom: 1, margin: 3 * TILE });
      return { world, level, cam, ids, open: false, taken: new Map(), swingBackAt: 0, done: [] };
    };

    const startRound = (): void => {
      mode = modes[round]!;
      outOrder = [];
      const ids = ctx.players.map((p) => p.id);
      if (mode === 'teams') {
        const teams = formTeams(ids, { max: 4 });
        const views = splitViews(teams.length, demo.width / demo.height, playArea({ players: ids.length, clock: true }));
        copies = teams.map((team, i) => makeCopy(demo, team, views[i]!));
      } else {
        copies = [makeCopy(mode === 'run' ? course : demo, ids, FULL_VIEW)];
      }
      const ms = mode === 'run' ? RUN_MS : ROUND_MS;
      ctx.hud.timer({ endsAt: ctx.time.now() + ms, totalMs: ms });
      ctx.hud.banner(mode === 'shared' ? 'Shared' : mode === 'teams' ? 'Teams' : 'Run');
      stopTimer?.();
      stopTimer = ctx.time.after(ms, endRound);
      showScores();
      ctx.checkpoint({ round, scores: Object.fromEntries(scores) });
    };

    const endRound = (): void => {
      if (ended) return;
      if (mode === 'run') {
        // The last ones standing score most.
        const standing = copies[0]!.ids.filter((id) => !outOrder.includes(id));
        for (const id of standing) add(id, EXIT);
        outOrder.forEach((id, i) => add(id, Math.min(EXIT - 1, i)));
      }
      round += 1;
      if (round < modes.length) {
        startRound();
        return;
      }
      ended = true;
      stopTimer?.();
      const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
      const placements: string[][] = [];
      let last = Number.NaN;
      for (const [id, value] of ranked) {
        if (value === last) placements[placements.length - 1]!.push(id);
        else placements.push([id]);
        last = value;
      }
      ctx.end({ placements });
    };

    const respawn = (copy: Copy, body: Body): void => {
      const at = spawnAt(copy.level, copy.ids.indexOf(body.id));
      body.x = at.x;
      body.y = at.y;
      body.px = at.x;
      body.py = at.y;
      body.vx = 0;
      body.vy = 0;
      ctx.audio.sfx('fall');
      const p = player(body.id);
      if (p) ctx.controller.buzz(p, 'hit');
    };

    const knockOut = (copy: Copy, body: Body): void => {
      if (!body.active) return;
      body.active = false;
      outOrder.push(body.id);
      ctx.audio.sfx('eliminated');
      const p = player(body.id);
      if (p) ctx.controller.buzz(p, 'lose');
      showScores();
      if (copy.ids.every((id) => outOrder.includes(id) || copy.done.includes(id))) endRound();
    };

    const finish = (copy: Copy, body: Body): void => {
      body.active = false;
      copy.done.push(body.id);
      add(body.id, EXIT);
      ctx.audio.sfx('score', { color: tone(body.id) });
      const p = player(body.id);
      if (p) {
        ctx.controller.buzz(p, 'win');
        ctx.hud.banner(p.name, { player: p, tone: 'good' });
      }
      if (copies.every((c) => c.ids.every((id) => c.done.includes(id) || outOrder.includes(id) || !getBody(c.world, id)?.active))) endRound();
    };

    const stepCopy = (copy: Copy): void => {
      const { world, level } = copy;
      const now = ctx.time.now();
      for (const id of copy.ids) {
        const body = getBody(world, id);
        if (body?.active) readPad(ctx.input, id, body);
      }
      for (const e of stepWorld(world, STEP_MS)) {
        if (e.type === 'jump' && e.body !== 'swing') ctx.audio.sfx('jump', { gain: 0.5, color: tone(e.body) });
        else if (e.type === 'crumble') ctx.audio.sfx('crumble', { gain: 0.6 });
        else if (e.type === 'hazard' || e.type === 'out') {
          const body = getBody(world, e.body);
          if (!body || body.kind !== 'player' || !body.active) continue;
          if (mode === 'run') knockOut(copy, body);
          else respawn(copy, body);
        }
      }
      const players = world.state.bodies.filter((b) => b.kind === 'player' && b.active);

      // The lever opens the gate for good.
      const lever = thingsOf(level, 'switch')[0];
      const gate = thingsOf(level, 'gate')[0];
      if (lever && gate && !copy.open && bodiesIn(world, thingRect(lever)).some((b) => b.kind === 'player')) {
        copy.open = true;
        fillTiles(world, gate, 'empty');
        ctx.audio.sfx('confirm');
      }
      // Gems.
      for (const gem of thingsOf(level, 'gem')) {
        const back = copy.taken.get(gem.id);
        if (back !== undefined) {
          if (now >= back) copy.taken.delete(gem.id);
          continue;
        }
        const who = bodiesIn(world, gemRect(gem)).find((b) => b.kind === 'player');
        if (!who) continue;
        copy.taken.set(gem.id, now + GEM_BACK_MS);
        add(who.id, GEM);
        ctx.audio.sfx('pickup', { color: tone(who.id) });
      }
      const swing = getBody(world, 'swing');
      if (swing) {
        if (!swing.active && now >= copy.swingBackAt) {
          swing.active = true;
          launch(swing, 0, 400);
        } else if (swing.active) {
          const who = swing.contacts.map((id) => getBody(world, id)).find((b) => b?.kind === 'player' && b.active);
          if (who) {
            swing.active = false;
            copy.swingBackAt = now + GEM_BACK_MS;
            add(who.id, SWING_GEM);
            ctx.audio.sfx('pickup', { color: tone(who.id) });
          }
        }
      }
      // The exit.
      for (const exit of thingsOf(level, 'exit')) {
        for (const b of bodiesIn(world, thingRect(exit))) if (b.kind === 'player' && b.active) finish(copy, b);
      }
      // The camera, and the runner's screen edge.
      if (mode === 'run') {
        holdInView(copy.cam, world, players, { push: true });
        for (const b of players) if (b.active && isBehind(copy.cam, b, 8)) knockOut(copy, b);
      }
      const live = players.filter((b) => b.active);
      updateCamera(copy.cam, world, live.length > 0 ? live : world.state.bodies.filter((b) => b.kind === 'player'), STEP_MS);
    };

    const gemRect = (gem: Thing): Rect => ({ x: gem.x - 18, y: gem.y - 18, w: 36, h: 36 });

    ctx.on('playerLeft', (p) => {
      scores.delete(p.id);
      for (const copy of copies) {
        const body = getBody(copy.world, p.id);
        if (body) body.active = false;
        copy.ids = copy.ids.filter((id) => id !== p.id);
      }
      showScores();
    });

    const backdrops: Record<Mode, Backdrop> = { shared: 'hills', teams: 'cave', run: 'city' };
    const chosen = String(ctx.options.backdrop ?? 'auto');
    const backdropOf = (m: Mode): Backdrop => (BACKDROPS.includes(chosen as Backdrop) ? (chosen as Backdrop) : backdrops[m]);

    return {
      start() {
        startRound();
      },

      update() {
        if (ended) return;
        for (const copy of [...copies]) stepCopy(copy);
      },

      render(g, alpha) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        const now = ctx.time.now();
        for (const copy of copies) {
          const { world, level } = copy;
          drawScene(g, ctx, world, viewOf(copy.cam, alpha), alpha, {
            backdrop: backdropOf(mode),
            bodies: {
              inactive: true,
              alpha: (b) => (copy.done.includes(b.id) ? 0.8 : 1),
              expression: (b) => (copy.done.includes(b.id) ? 'happy' : b.hazard ? 'hit' : undefined),
            },
            under: (gg) => {
              for (const exit of thingsOf(level, 'exit')) {
                drawMarker(gg, t, 'exit', exit.x, exit.y - 8, TILE * 1.2, { on: copy.open || mode === 'run' });
                // A plate before the door, down once someone is through.
                drawMarker(gg, t, 'plate', exit.x - TILE, exit.y, TILE * 0.8, { on: copy.done.length > 0 });
              }
              const lever = thingsOf(level, 'switch')[0];
              if (lever) drawMarker(gg, t, 'switch', lever.x, lever.y, TILE, { on: copy.open });
              for (const lamp of thingsOf(level, 'lamp')) drawMarker(gg, t, 'lamp', lamp.x, lamp.y, TILE * 0.8, { on: copy.open });
              for (const anchor of thingsOf(level, 'anchor')) drawMarker(gg, t, 'anchor', anchor.x, anchor.y, TILE * 0.6);
              for (const gem of thingsOf(level, 'gem')) {
                if (copy.taken.has(gem.id)) continue;
                const bob = Math.sin(now / 300 + gem.col) * 4;
                drawMarker(gg, t, 'pickup', gem.x, gem.y + bob, TILE * 0.6);
              }
            },
            over: (gg) => {
              const swing = getBody(world, 'swing');
              if (swing?.active) drawMarker(gg, t, 'pickup', swing.px + (swing.x - swing.px) * alpha, swing.py + (swing.y - swing.py) * alpha, SWING_SIZE * 1.3, { color: t.warn });
            },
          });
        }
      },

      destroy() {
        stopTimer?.();
        copies = [];
      },
    };
  },
});

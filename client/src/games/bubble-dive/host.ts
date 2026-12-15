// Bubble Dive: an underwater cave scrolls past and every diver rides in an air
// bubble. Hold to swell it and rise, let go to sink; ride the currents; grab
// pearls. Urchins and jellies pop a bubble and spill its pearls for others to
// grab. Three caves; most pearls wins. Nobody is ever knocked out.
//
// The rules of one cave are in dive.ts on the platform kit; this file runs the
// caves, the phones, the HUD and the sound, and draws the scene. A checkpoint
// is saved at each cave's start and at its end (naming the next cave): a host
// refresh replays the cave being dived, goes on to the next one from a break,
// or to the results from the last break, with the pearls kept so far.

import type { ControllerScreen } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_WIDTH, clamp, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { viewOf } from '../_platform-kit/camera.ts';
import { TAG_MIN_SCALE, drawTiles, drawZones } from '../_platform-kit/draw.ts';
import { drawBubbleBack, drawBubbleFront, drawBurst, drawClam, drawFizz, drawGain, drawHaul, drawHaulPanel, drawJelly, drawPearl, drawUrchin, drawWater } from './art.ts';
import { Dive } from './dive.ts';
import type { DiveEvent, Diver } from './dive.ts';
import { manifest } from './manifest.ts';
import {
  CAVES,
  DIVER_DRAWN,
  SAFE_MS,
  TILE_SIZE,
  WATER_BOTTOM,
  WATER_TOP,
  awards,
  caveSeconds,
  clamOpenness,
  placements,
} from './rules.ts';
import type { Tally } from './rules.ts';

export interface Saved {
  /** The cave to play, from 1; CAVES + 1 once the last one is over (a refresh goes to the results). */
  cave: number;
  /** Orders the sections of every cave. */
  seed: number;
  /** From the caves already played, by player id. */
  pearls: Record<PlayerId, number>;
  clams: Record<PlayerId, number>;
  thefts: Record<PlayerId, number>;
}

/** The pause after a cave, with each diver's haul shown, before the next card. */
export const BREAK_MS = 2600;
/** The music turns tense for the last stretch of the last cave. */
export const TENSE_MS = 10_000;
/** The zone's part id on every phone. */
export const SWIM = 'swim';
/** Name tags sit this far above a diver's centre (world units, so it scales with the cave). */
export const TAG_LIFT = DIVER_DRAWN * 0.68;
/** Name tags' scale at 1:1; smaller with the cave, but never under the kit's 20 px floor. */
export const TAG_SCALE = 0.8;

/** The tag scale for a cave drawn at `zoom`: as the kit draws tags, never under its 20 px floor. */
export function tagScale(zoom: number): number {
  return clamp(TAG_SCALE * zoom, TAG_MIN_SCALE, TAG_SCALE);
}

const GAIN_MS = 900;
const BURST_MS = 450;
const FIZZ_EVERY_MS = 80;
const FIZZ_MS = 700;
/** The hauls at a cave's end: at most this tall a line (stage px), each line this long after the one before. */
const HAUL_LINE = 66;
const HAUL_STAGGER_MS = 70;
const HAUL_IN_MS = 220;

type Stage = 'ready' | 'diving' | 'break' | 'over';

interface Seat {
  player: Player;
  pearls: number;
  clams: number;
  thefts: number;
}

interface Look {
  /** 0 shrunk, 1 swollen: eases towards holding. */
  swell: number;
  fizz: { x: number; y: number; r: number; at: number }[];
  lastFizz: number;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let cave = clamp(resume?.cave ?? 1, 1, CAVES + 1);
    /** Refreshed in the last break: every cave is played, and start() goes to the results. */
    const played = cave > CAVES;
    const seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        pearls: resume?.pearls[player.id] ?? 0,
        clams: resume?.clams[player.id] ?? 0,
        thefts: resume?.thefts[player.id] ?? 0,
      });
    }
    const looks = new Map<PlayerId, Look>();
    let stage: Stage = 'ready';
    let dive: Dive | null = null;
    let caveStart = 0;
    let caveMs = 0;
    let breakAt = 0;
    let tense = false;
    let dead = false;
    const gains: { text: string; color: string; x: number; y: number; at: number; size: number }[] = [];
    const bursts: { color: string; x: number; y: number; at: number }[] = [];

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const note = (s: Seat): number => colorIndex(s.player.color.id);
    const pearlsOf = (s: Seat): number => dive?.diver(s.player.id)?.pearls ?? s.pearls;

    // --- Phones ---

    /** `off`: between caves, the zone is off and the title names the next cave (none after the last). */
    const diveScreen = (s: Seat, off?: { next: number | null }): ControllerScreen => ({
      template: 'tap',
      zone: off ? { type: 'tap', id: SWIM, label: 'Hold', disabled: true } : { type: 'tap', id: SWIM, label: 'Hold' },
      status: off?.next ? { type: 'status', id: 'state', title: `Cave ${off.next}`, score: pearlsOf(s) } : { type: 'status', id: 'state', score: pearlsOf(s) },
    });

    const showScores = (): void => {
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: pearlsOf(s) })));
    };

    // --- Caves ---

    /** A fresh cave with everyone at the start, hovering. Drawn under the score strip for this many divers. */
    const setUpCave = (): void => {
      dive = new Dive(
        Math.min(cave, CAVES),
        seed,
        sorted().map((s) => ({ id: s.player.id, index: s.player.index, pearls: s.pearls, clams: s.clams, thefts: s.thefts, asleep: !s.player.connected })),
      );
      looks.clear();
      for (const s of seats.values()) looks.set(s.player.id, { swell: 0, fizz: [], lastFizz: 0 });
      gains.length = 0;
      bursts.length = 0;
      for (const s of seats.values()) ctx.controller.set(s.player, diveScreen(s));
      // The strip waits for the dive: during the how-to it would sit on the title.
    };

    const record = <K extends 'pearls' | 'clams' | 'thefts'>(key: K): Record<PlayerId, number> =>
      Object.fromEntries(sorted().map((s) => [s.player.id, s[key]]));

    /** The cave to play next (CAVES + 1: none) and the totals kept so far. */
    const save = (): void => {
      ctx.checkpoint({ cave, seed, pearls: record('pearls'), clams: record('clams'), thefts: record('thefts') });
    };

    const beginCave = (): void => {
      stage = 'diving';
      caveStart = ctx.time.now();
      caveMs = caveSeconds(cave, dive!.travel) * 1000;
      save();
      ctx.hud.timer({ endsAt: caveStart + caveMs, totalMs: caveMs });
      showScores();
    };

    /** Copies a cave's totals back to the seats. */
    const keep = (): void => {
      for (const s of seats.values()) {
        const d = dive?.diver(s.player.id);
        if (!d) continue;
        s.pearls = d.pearls;
        s.clams = d.clams;
        s.thefts = d.thefts;
      }
    };

    const finishCave = (): void => {
      if (stage !== 'diving' || !dive) return;
      stage = 'break';
      breakAt = ctx.time.now();
      dive.rest();
      keep();
      ctx.hud.timer(null);
      ctx.audio.sfx('round-end');
      // Saved now: a refresh in the break goes on to the next cave, or to the results.
      cave += 1;
      save();
      for (const s of seats.values()) ctx.controller.set(s.player, diveScreen(s, { next: cave <= CAVES ? cave : null }));
      showScores();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (cave > CAVES) {
          finishGame();
          return;
        }
        // The card runs on real time: the game may have been quit while it showed.
        void ctx.hud.interstitial(`Cave ${cave}`).then(() => {
          if (dead || stage !== 'break') return;
          setUpCave();
          beginCave();
        });
      });
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      keep();
      const tallies: Tally[] = sorted().map((s) => ({ id: s.player.id, index: s.player.index, pearls: s.pearls, clams: s.clams, thefts: s.thefts }));
      ctx.end({ placements: placements(tallies), awards: awards(tallies) });
    };

    // --- What the cave says happened ---

    const onEvent = (e: DiveEvent): void => {
      if (e.type === 'end') {
        finishCave();
        return;
      }
      const s = seats.get(e.diver);
      if (!s) return;
      const now = ctx.time.now();
      if (e.type === 'pearl') {
        ctx.audio.sfx(e.big ? 'score' : 'pickup', { color: note(s), gain: e.big ? 1 : 0.6 });
        ctx.controller.buzz(s.player, e.big ? 'win' : 'tap');
        ctx.controller.patch(s.player, 'state', { score: pearlsOf(s) });
        gains.push({ text: `+${e.value}`, color: s.player.color.base, x: e.x, y: e.y, at: now, size: e.big ? 64 : 40 });
        if (e.big) ctx.hud.banner('Big pearl', { player: s.player, tone: 'good', ms: 1400 });
        showScores();
      } else if (e.type === 'pop') {
        ctx.audio.sfx('hit', { color: note(s) });
        ctx.controller.buzz(s.player, 'hit');
        ctx.controller.patch(s.player, 'state', { score: pearlsOf(s), text: 'Popped', tone: 'bad' });
        bursts.push({ color: s.player.color.base, x: e.x, y: e.y, at: now });
        const popped = dive?.diver(s.player.id)?.poppedAt;
        ctx.time.after(SAFE_MS, () => {
          // Only the latest pop clears the word, and only while still diving.
          if (dead || dive?.diver(s.player.id)?.poppedAt !== popped || stage !== 'diving') return;
          ctx.controller.patch(s.player, 'state', { text: null, tone: null });
        });
        showScores();
      } else if (e.type === 'current') {
        if (e.kind === 'vent') ctx.audio.sfx('boost', { gain: 0.35 });
        else ctx.audio.sfx('whoosh', { gain: e.kind === 'forward' ? 0.45 : 0.3 });
      }
    };

    // --- Players ---

    ctx.on('playerLeft', (player) => {
      seats.delete(player.id);
      looks.delete(player.id);
      dive?.remove(player.id);
      showScores();
    });
    ctx.on('playerDisconnected', (player) => dive?.setAsleep(player.id, true));
    ctx.on('playerReconnected', (player) => dive?.setAsleep(player.id, false));

    setUpCave();
    if (played) {
      // A refresh in the last break: the caves are played; the results come at start().
      dive!.rest();
      for (const s of seats.values()) ctx.controller.set(s.player, diveScreen(s, { next: null }));
    }

    // --- The frame ---

    const drawDiver = (g: CanvasRenderingContext2D, s: Seat, d: Diver, alpha: number, now: number): void => {
      const body = dive?.body(d.id);
      const look = looks.get(d.id);
      if (!body || !look) return;
      const t = ctx.theme;
      const x = body.px + (body.x - body.px) * alpha;
      const y = body.py + (body.y - body.py) * alpha;
      const asleep = d.asleep || !s.player.connected;
      const ms = dive!.time;
      const safe = ms < d.safeUntil && !asleep;
      const blink = safe && Math.floor((d.safeUntil - ms) / 110) % 2 === 0 ? 0.45 : 1;
      const fade = asleep ? 0.5 : blink;
      const r = (DIVER_DRAWN / 2) * (0.9 + 0.16 * look.swell);
      const tumbling = ms < d.tumbleUntil;
      const rotation = tumbling ? ((ms - d.poppedAt) / 90) % (Math.PI * 2) : clamp(body.vy / 1500, -0.3, 0.3);
      const expression = asleep ? 'asleep' : ms - d.poppedAt < 700 ? 'hit' : d.holding ? 'happy' : 'idle';
      drawFizz(g, t, look.fizz.map((f) => ({ x: f.x, y: f.y, r: f.r, k: (now - f.at) / FIZZ_MS })));
      drawBubbleBack(g, t, x, y, r, fade);
      ctx.drawAvatar(g, s.player, x, y + 4, DIVER_DRAWN * 0.82, { expression, rotation, alpha: asleep ? 0.75 : blink });
      drawBubbleFront(g, t, s.player.color.base, x, y, r, { alpha: fade, wobble: look.swell, time: now + s.player.index * 97 });
    };

    /**
     * Each diver's haul for the cave just ended, one line per diver (avatar and
     * +N, most first), popping in one after another on the side of the screen
     * away from the pack, so bunched divers can't hide them.
     */
    const drawHauls = (g: CanvasRenderingContext2D, divers: readonly { s: Seat; d: Diver; x: number }[], top: number, bottom: number, now: number): void => {
      if (divers.length === 0) return;
      const t = ctx.theme;
      const lines = divers.slice().sort((a, b) => b.d.cavePearls - a.d.cavePearls || a.d.index - b.d.index);
      const line = Math.min(HAUL_LINE, (bottom - top - HAUL_LINE / 2) / lines.length);
      const packX = divers.reduce((sum, v) => sum + v.x, 0) / divers.length;
      const x = packX < STAGE_WIDTH / 2 ? STAGE_WIDTH * 0.66 : STAGE_WIDTH * 0.2;
      const y0 = (top + bottom) / 2 - (line * (lines.length - 1)) / 2;
      drawHaulPanel(g, t, x - line * 0.7, y0 - line * 0.6, line * 3, line * (lines.length + 0.2), clamp((now - breakAt) / HAUL_IN_MS, 0, 1));
      lines.forEach(({ s, d }, i) => {
        const k = clamp((now - breakAt - i * HAUL_STAGGER_MS) / HAUL_IN_MS, 0, 1);
        if (k <= 0) return;
        const pop = 0.7 + 0.3 * k;
        const y = y0 + i * line;
        const text = d.cavePearls < 0 ? `${d.cavePearls}` : `+${d.cavePearls}`;
        ctx.drawAvatar(g, s.player, x, y, line * 0.78 * pop, { expression: d.cavePearls > 0 ? 'happy' : 'idle', alpha: k });
        drawHaul(g, t, text, s.player.color.base, x + line * 0.55, y, line * 0.62 * pop, k);
      });
    };

    return {
      start() {
        if (played) finishGame();
        else beginCave();
      },

      update() {
        if (!dive || stage === 'over' || stage === 'ready') return;
        const events = dive.step((id) => ctx.input.held(id, SWIM));
        for (const e of events) onEvent(e);

        // Looks: bubbles swell while held and fizz trails behind.
        const now = ctx.time.now();
        for (const d of dive.list()) {
          const look = looks.get(d.id);
          const body = dive.body(d.id);
          if (!look || !body) continue;
          look.swell += ((d.holding ? 1 : 0) - look.swell) * 0.12;
          if (d.holding && now - look.lastFizz >= FIZZ_EVERY_MS) {
            look.lastFizz = now;
            look.fizz.push({ x: body.x - 10 + ((now / 7) % 20), y: body.y + DIVER_DRAWN * 0.42, r: 5 + ((now / 13) % 6), at: now });
          }
          for (const f of look.fizz) f.y -= 40 / 60;
          while (look.fizz.length > 0 && now - look.fizz[0]!.at > FIZZ_MS) look.fizz.shift();
        }
        while (gains.length > 0 && now - gains[0]!.at > GAIN_MS) gains.shift();
        while (bursts.length > 0 && now - bursts[0]!.at > BURST_MS) bursts.shift();

        if (stage === 'diving' && cave === CAVES && !tense && caveStart + caveMs - now <= TENSE_MS) {
          tense = true;
          ctx.audio.music('tense');
        }
      },

      render(g, alpha) {
        const t = ctx.theme;
        if (!dive) {
          g.fillStyle = t['world-bg'];
          g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
          return;
        }
        const now = ctx.time.now();
        const time = dive.time;
        const view = viewOf(dive.camera, alpha);
        const seen = dive.view();
        const inSight = (x: number, pad = TILE_SIZE * 2): boolean => x > seen.x - pad && x < seen.x + seen.w + pad;
        const world = dive.world;
        const order = dive.list();

        drawWater(g, t, view.viewport, view.camera.x, time);
        withCamera(g, view.camera, view.viewport, () => {
          drawZones(g, t, world, view, 'back');
          drawTiles(g, t, world, view, {
            drawTile: (g2, tile, _col, _row, rect) => {
              if (tile.name === 'urchin') drawUrchin(g2, t, rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w, time);
            },
          });
          for (const p of world.state.platforms) {
            if (p.tag !== 'jelly') continue;
            const x = p.px + (p.x - p.px) * alpha + p.w / 2;
            if (!inSight(x)) continue;
            drawJelly(g, t, x, p.py + (p.y - p.py) * alpha + p.h / 2, p.w * 1.4, time);
          }
          for (const c of dive!.clams) {
            if (inSight(c.x)) drawClam(g, t, c.x, c.y, TILE_SIZE * 1.6, clamOpenness(c, time), !c.taken, time);
          }
          for (const p of dive!.pearls) {
            if (!p.taken && inSight(p.x)) drawPearl(g, t, p.x, p.y, time);
          }
          for (const d of order) {
            const s = seats.get(d.id);
            if (s) drawDiver(g, s, d, alpha, now);
          }
          for (const b of bursts) drawBurst(g, t, b.color, b.x, b.y, DIVER_DRAWN / 2, (now - b.at) / BURST_MS);
          for (const gain of gains) drawGain(g, t, gain.text, gain.color, gain.x, gain.y, (now - gain.at) / GAIN_MS, gain.size);
        });
        const zoom = view.camera.zoom;
        const scale = tagScale(zoom);
        const atStage: { s: Seat; d: Diver; x: number; y: number }[] = [];
        for (const d of order) {
          const body = dive.body(d.id);
          const s = seats.get(d.id);
          if (!body || !s) continue;
          const at = worldToStage(view.camera, view.viewport, { x: body.px + (body.x - body.px) * alpha, y: body.py + (body.y - body.py) * alpha });
          atStage.push({ s, d, x: at.x, y: at.y });
          ctx.hud.nameTag(g, s.player, at.x, at.y - TAG_LIFT * zoom, { scale, alpha: d.asleep ? 0.6 : 1 });
        }
        if (stage === 'break') drawHauls(g, atStage, view.viewport.y + WATER_TOP * zoom, view.viewport.y + WATER_BOTTOM * zoom, now);
      },

      destroy() {
        dead = true;
        dive = null;
        seats.clear();
        looks.clear();
      },
    };
  },
});


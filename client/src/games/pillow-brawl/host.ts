// Pillow Brawl: everyone on a log raft with a pillow. Tap Swing to bop, hold it
// to wind up a wallop; every hit adds a dizzy star, and stars make the next hit
// throw further. Knock rivals overboard to score a splash; whoever goes in swims
// back and climbs on. The raft tips with its load, swells roll across it, and
// the last 15 s of each 60 s round are a storm. Three rounds, three rafts; most
// splashes wins.
//
// The rules live in world.ts and the rafts in rafts.ts; this file deals with the
// platform: phones, the score strip, rounds, checkpoints and drawing. Each round's
// start and end is a checkpoint: a host refresh mid-round replays the round on the
// same raft, and one in the break goes on to the next round (or the results).

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp, createRandom, damp, ease } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { drawEffect, drawPillow, drawPost, drawRaft, drawRipple, drawRubberRing, drawSmear, drawStars, drawSwell, drawWater, drawWedge } from './art.ts';
import { manifest } from './manifest.ts';
import { CENTRE, RAFT_ORDER, WATER, makeRaft, spawnSpots, viewZoom, waterAt } from './rafts.ts';
import { BODY_RADIUS, CLIMB_MS, EFFECT_MS, FULL_MS, SPLASH_MS, SWELL_ACCEL, SWING_SHOW_MS, WALLOP, World } from './world.ts';
import type { Brawler, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. It also picks the raft. Past ROUNDS: the game is over. */
  round: number;
  /** Splashes scored, by player id. */
  splashes: Record<PlayerId, number>;
  /** Times in the water, for the tie-break. */
  falls: Record<PlayerId, number>;
  /** Quick bops landed, and fully wound wallops landed, for the awards. */
  bops: Record<PlayerId, number>;
  wallops: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
export const ROUND_MS = 60_000;
/** The last part of each round is a storm. */
export const STORM_MS = 15_000;
export const SWELL_FIRST_MS = 8000;
export const SWELL_GAP_MS: readonly [number, number] = [10_000, 14_000];
export const STORM_GAP_MS = 4500;
export const STORM_POWER = 1.3;
/** The phone's own rests, a little longer than the game's (world.ts), for lag. */
export const SWING_REST_MS = 380;
export const DASH_REST_MS = 1400;
const BREAK_MS = 2600;
const AVATAR = 58;
const SWIM_AVATAR = 56;
/** Name tags at full zoom (nine or more players); a closer view makes them bigger. */
const TAG_SCALE = 0.72;
/** The HUD's banner hangs down to about here, so at a round's end the view moves the raft clear of it. */
const BANNER_CLEAR = 330;
/** The bottom of the water on screen, which that move keeps in view. */
const WATER_BOTTOM = WATER.y + WATER.h;

/** Places, best first: most splashes, then fewest falls; players equal on both share a place. */
export function placementsOf(players: readonly { id: PlayerId; splashes: number; falls: number }[]): PlayerId[][] {
  const ranked = players.slice().sort((a, b) => b.splashes - a.splashes || a.falls - b.falls);
  const placements: PlayerId[][] = [];
  ranked.forEach((p, i) => {
    const prev = ranked[i - 1];
    if (prev && prev.splashes === p.splashes && prev.falls === p.falls) placements[placements.length - 1]!.push(p.id);
    else placements.push([p.id]);
  });
  return placements;
}

/** A name tag's box, centred on (x, y). */
export interface TagBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * How far to move each tag up (negative) or down so that none overlap and all
 * stay between `top` and `bottom`: where two would overlap, the higher goes up
 * and the lower down, or all one way when the other is against the edge; a few
 * passes over all.
 */
export function spreadTags(tags: readonly TagBox[], top = -Infinity, bottom = Infinity): number[] {
  const lo = (t: TagBox): number => top + t.h / 2;
  const hi = (t: TagBox): number => bottom - t.h / 2;
  const want = tags.map((t) => clamp(t.y, lo(t), hi(t)) - t.y);
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < tags.length; i++) {
      for (let j = i + 1; j < tags.length; j++) {
        const a = tags[i]!;
        const b = tags[j]!;
        if (Math.abs(a.x - b.x) >= (a.w + b.w) / 2) continue;
        const ay = a.y + want[i]!;
        const by = b.y + want[j]!;
        const gap = (a.h + b.h) / 2 - Math.abs(ay - by);
        if (gap <= 0) continue;
        // Level (both held at an edge): the one that wanted to be higher goes up.
        const [up, down] = ay < by || (ay === by && a.y <= b.y) ? [i, j] : [j, i];
        const total = gap + 0.5;
        const roomUp = Math.max(0, tags[up]!.y + want[up]! - lo(tags[up]!));
        const roomDown = Math.max(0, hi(tags[down]!) - (tags[down]!.y + want[down]!));
        const rise = Math.min(roomUp, Math.max(total / 2, total - roomDown));
        want[up] = want[up]! - rise;
        want[down] = want[down]! + Math.min(roomDown, total - rise);
      }
    }
  }
  return want;
}

interface Seat {
  player: Player;
  splashes: number;
  falls: number;
  bops: number;
  wallops: number;
  body: Brawler | null;
}

type Stage = 'ready' | 'playing' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        splashes: resume?.splashes[player.id] ?? 0,
        falls: resume?.falls[player.id] ?? 0,
        bops: resume?.bops[player.id] ?? 0,
        wallops: resume?.wallops[player.id] ?? 0,
        body: null,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'ready';
    let roundStart = 0;
    let nextSwellAt = 0;
    let storm = false;
    let stormAt = 0;
    let breakAt = 0;
    /** How close the TV looks this round (viewZoom). */
    let zoom = 1;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);
    const better = (a: Seat, b: Seat): number => b.splashes - a.splashes || a.falls - b.falls;
    /** Place in the standings so far: equal splashes and falls share it. */
    const placeOf = (seat: Seat): number => 1 + [...seats.values()].filter((s) => better(s, seat) < 0).length;

    // --- Phones ---

    const brawlScreen = (seat: Seat): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [
        { type: 'button', id: 'swing', label: 'Swing', icon: 'throw', chargeMs: FULL_MS, cooldownMs: SWING_REST_MS },
        { type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', cooldownMs: DASH_REST_MS },
      ],
      status: { type: 'status', id: 'state', score: seat.splashes },
    });
    const timeScreen = (seat: Seat): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', title: 'Time', score: seat.splashes, place: placeOf(seat) },
    });
    /** In the water: no swinging, and Dash becomes the big Paddle. After a fall the strip also says who did it. */
    const showInWater = (seat: Seat, splash: { by: Seat | null } | null): void => {
      ctx.controller.patch(seat.player, 'swing', { disabled: true });
      ctx.controller.patch(seat.player, 'dash', { label: 'Paddle', variant: 'primary' });
      if (splash) ctx.controller.patch(seat.player, 'state', { title: 'Splash', text: splash.by ? `by ${splash.by.player.name}` : null, tone: 'warn' });
    };
    const showAboard = (seat: Seat): void => {
      ctx.controller.patch(seat.player, 'swing', { disabled: null });
      ctx.controller.patch(seat.player, 'dash', { label: 'Dash', variant: 'secondary' });
      ctx.controller.patch(seat.player, 'state', { title: null, text: null, tone: null });
    };

    /** The strip, which also shows who is away; hidden until the first GO. */
    const showScores = (): void => {
      if (stage !== 'playing' && stage !== 'break') return;
      ctx.hud.scores(sorted().map((s) => ({ playerId: s.player.id, value: s.splashes })));
    };

    // --- What the world reports ---

    const events: WorldEvents = {
      hit(by, target, kind, full) {
        const hitter = seats.get(by.id);
        const struck = seats.get(target.id);
        if (hitter && kind === 'bop') hitter.bops += 1;
        if (hitter && kind === 'wallop' && full) hitter.wallops += 1;
        if (struck) ctx.controller.buzz(struck.player, 'hit');
      },
      splash(brawler, by) {
        const seat = seats.get(brawler.id);
        if (!seat) return;
        seat.falls += 1;
        const scorer = by ? seats.get(by.id) : undefined;
        if (scorer) {
          scorer.splashes += 1;
          ctx.controller.patch(scorer.player, 'state', { score: scorer.splashes });
          ctx.controller.buzz(scorer.player, 'tap');
          ctx.audio.sfx('score', note(scorer));
        }
        showInWater(seat, { by: scorer ?? null });
        ctx.controller.buzz(seat.player, 'lose');
        showScores();
      },
      aboard(brawler) {
        const seat = seats.get(brawler.id);
        if (!seat || stage === 'break' || stage === 'over') return;
        showAboard(seat);
        showScores();
      },
      sound(name, brawler, gain) {
        const seat = brawler ? seats.get(brawler.id) : undefined;
        ctx.audio.sfx(name, { ...note(seat), ...(gain !== undefined ? { gain } : {}) });
      },
    };

    // --- Rounds ---

    /** Builds the round's raft and puts everyone on it, a place further round each round. */
    const setupRound = (): void => {
      const order = sorted();
      const raft = makeRaft(RAFT_ORDER[(round - 1) % RAFT_ORDER.length]!, order.length);
      zoom = viewZoom(order.length);
      world = new World(raft, events, createRandom(round * 7919 + order.length), waterAt(zoom));
      const spots = spawnSpots(raft, order.length);
      const now = ctx.time.now();
      order.forEach((seat, i) => {
        const spot = spots[(i + round - 1) % spots.length]!;
        seat.body = world!.add(seat.player.id, spot.x, spot.y, Math.atan2(CENTRE.y - spot.y, CENTRE.x - spot.x));
        ctx.controller.set(seat.player, brawlScreen(seat));
        if (!seat.player.connected) {
          world!.sleep(seat.body, now);
          showInWater(seat, null);
        }
      });
      stage = 'ready';
    };

    /** Saves the totals so far, with `next` the round a refresh plays. */
    const save = (next: number): void => {
      const all = sorted();
      const record = (key: 'splashes' | 'falls' | 'bops' | 'wallops'): Record<PlayerId, number> => Object.fromEntries(all.map((s) => [s.player.id, s[key]]));
      ctx.checkpoint({ round: next, splashes: record('splashes'), falls: record('falls'), bops: record('bops'), wallops: record('wallops') });
    };

    /** GO for the round: the clock, the first swell, the checkpoint. */
    const goRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      stage = 'playing';
      roundStart = ctx.time.now();
      nextSwellAt = roundStart + SWELL_FIRST_MS;
      storm = false;
      ctx.hud.timer({ endsAt: roundStart + ROUND_MS, totalMs: ROUND_MS });
      save(round);
      showScores();
    };

    const finishRound = (): void => {
      if (stage !== 'playing') return;
      stage = 'break';
      breakAt = ctx.time.now();
      ctx.hud.timer(null);
      for (const seat of seats.values()) ctx.controller.set(seat.player, timeScreen(seat));
      // The same order as the results, but level on splashes reads as a tie.
      const ranked = sorted().sort(better);
      const top = ranked[0];
      const last = round >= ROUNDS;
      if (top && (!ranked[1] || ranked[1].splashes < top.splashes)) {
        ctx.hud.banner(`${top.player.name} ${last ? 'wins' : 'leads'}`, { player: top.player, tone: 'good' });
        if (last) ctx.controller.buzz(top.player, 'win');
      } else {
        ctx.hud.banner('Tied');
      }
      ctx.audio.sfx('round-end');
      if (storm) ctx.audio.music('action');
      // The round is decided: a refresh from here goes on with the next one.
      save(round + 1);
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (last || seats.size < 2) {
          finishGame();
          return;
        }
        round += 1;
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (dead || stage !== 'break') return;
          setupRound();
          goRound();
        });
      });
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ranked = sorted().sort(better);
      const placements = placementsOf(ranked.map((s) => ({ id: s.player.id, splashes: s.splashes, falls: s.falls })));
      const awards: Award[] = [];
      const most = (key: 'bops' | 'wallops'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const bops = most('bops');
      const wallops = most('wallops');
      if (bops && bops.bops > 0) awards.push({ playerId: bops.player.id, title: 'Most bops', value: String(bops.bops) });
      if (wallops && wallops.wallops > 0) awards.push({ playerId: wallops.player.id, title: 'Wallops', value: String(wallops.wallops) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    const bodyOf = (player: Player): Brawler | null => (stage === 'playing' ? (seats.get(player.id)?.body ?? null) : null);

    ctx.input.on('swing', 'down', (player) => {
      const b = bodyOf(player);
      if (b && world) world.windUp(b, ctx.time.now());
    });
    ctx.input.on('swing', 'up', (player, event) => {
      const b = bodyOf(player);
      if (b && world) world.release(b, event.ms, ctx.time.now());
    });
    ctx.input.on('dash', 'down', (player) => {
      const b = bodyOf(player);
      if (!b || !world) return;
      const stick = ctx.input.axis(player, 'move');
      world.steer(b, stick.x, stick.y);
      world.dash(b, ctx.time.now());
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.remove(player.id, ctx.time.now());
      showScores();
    });
    ctx.on('playerDisconnected', (player) => {
      const seat = seats.get(player.id);
      if (!seat?.body || !world || stage === 'over') return;
      world.sleep(seat.body, ctx.time.now());
      if (stage !== 'break') showInWater(seat, null);
      showScores();
    });
    ctx.on('playerReconnected', (player) => {
      const seat = seats.get(player.id);
      if (!seat?.body || !world || stage === 'over') return;
      world.wake(seat.body, ctx.time.now());
      showScores();
    });

    // A refresh after the last round comes back to a game already played.
    if (round <= ROUNDS) setupRound();

    // --- Drawing ---

    const inkOf = (id: string): Player['color'] | null => seats.get(id)?.player.color ?? null;

    const drawBrawler = (g: CanvasRenderingContext2D, seat: Seat, b: Brawler, now: number): void => {
      const t = ctx.theme;
      const ink = seat.player.color;
      const awake = seat.player.connected;
      if (b.state === 'climb') {
        const u = Math.min(1, (now - b.stateAt) / CLIMB_MS);
        const hop = Math.sin(Math.PI * u);
        ctx.drawAvatar(g, seat.player, b.x, b.y - 10 - hop * 26, AVATAR * (0.85 + 0.15 * u), { expression: 'happy', shadow: t['world-shadow'] });
        return;
      }
      const stunned = now < b.stunUntil;
      const sinceHit = now - b.hitAt;
      const squash = sinceHit < 260 ? 0.2 * (1 - sinceHit / 260) : 0;
      const safe = now < b.safeUntil;
      const blink = safe && Math.floor(now / 110) % 2 === 0 ? 0.45 : 1;
      const expression = !awake ? 'asleep' : stunned ? 'hit' : now - b.landedAt < 500 ? 'happy' : 'idle';

      // Where the pillow is: at its side, raised behind for a wallop, or sweeping round.
      let angle = b.facing + 1.15;
      let dist = 40;
      let size = 0.8;
      let swinging = false;
      const sw = b.swing;
      if (sw && now - sw.at < SWING_SHOW_MS) {
        const u = (now - sw.at) / SWING_SHOW_MS;
        angle = sw.facing + sw.arc - 2 * sw.arc * ease.outCubic(u);
        dist = sw.reach * 0.62;
        size = sw.kind === 'wallop' ? 1.2 : 0.95;
        swinging = true;
      } else if (b.windAt !== null) {
        const charge = world!.charge(b, now);
        angle = b.facing + 2.5 + (charge >= 1 ? Math.sin(now / 35) * 0.12 : 0);
        dist = 30;
        size = 0.95 + 0.25 * charge;
      }
      const px = b.x + Math.cos(angle) * dist;
      const py = b.y - 10 + Math.sin(angle) * dist * 0.8;
      const pillow = (): void => {
        g.globalAlpha = blink;
        drawPillow(g, t, px, py, angle + Math.PI / 2, ink, size);
        g.globalAlpha = 1;
      };
      if (sw && swinging) drawSmear(g, t, b.x, b.y - 10, sw.facing, sw.arc, sw.reach, (now - sw.at) / SWING_SHOW_MS, sw.kind === 'wallop', ink);
      const behind = Math.sin(angle) < 0;
      if (behind) pillow();
      ctx.drawAvatar(g, seat.player, b.x, b.y - 10, AVATAR, {
        expression,
        shadow: t['world-shadow'],
        scaleX: 1 + squash,
        scaleY: 1 - squash,
        flip: Math.cos(b.facing) < -0.2,
        alpha: blink,
      });
      if (!behind) pillow();
      drawStars(g, t, b.x, b.y - 10 - AVATAR * 0.8, b.stars, now);
    };

    const drawInWater = (g: CanvasRenderingContext2D, seat: Seat, b: Brawler, now: number): void => {
      const t = ctx.theme;
      const bob = Math.sin(now / 380 + seat.player.index) * 3;
      const water = b.y + 12;
      let sink = 0;
      let expression: 'hit' | 'idle' | 'asleep' = now - b.stateAt < 1000 ? 'hit' : 'idle';
      if (b.state === 'splash') sink = ((now - b.stateAt) / SPLASH_MS) * 24;
      if (b.state === 'asleep') {
        expression = 'asleep';
        drawRubberRing(g, t, b.x, water + bob * 0.5);
      }
      g.save();
      g.beginPath();
      g.rect(b.x - 80, b.y - 140, 160, 140 + 12 + bob * 0.5);
      g.clip();
      ctx.drawAvatar(g, seat.player, b.x, b.y - 4 + bob + sink, SWIM_AVATAR, { expression });
      g.restore();
      if (b.state !== 'asleep') drawRipple(g, t, b.x, water + bob * 0.5, now);
    };

    /**
     * The view: this round's zoom, and at a round's end, if the banner would
     * cover the raft's top, a glide down and a touch out, so the raft's top
     * clears the banner and the water's bottom stays where it was on screen.
     */
    const camera = (now: number): { z: number; dy: number } => {
      if (!world || (stage !== 'break' && stage !== 'over')) return { z: zoom, dy: 0 };
      if (CENTRE.y - world.raft.hh * zoom >= BANNER_CLEAR) return { z: zoom, dy: 0 };
      /** From the middle down to the bottom of the water the screen shows, in the world. */
      const below = (WATER_BOTTOM - CENTRE.y) / zoom;
      const z = (WATER_BOTTOM - BANNER_CLEAR) / (below + world.raft.hh);
      const dy = WATER_BOTTOM - CENTRE.y - below * z;
      const u = ease.outCubic(clamp((now - breakAt) / 600, 0, 1));
      return { z: zoom + (z - zoom) * u, dy: dy * u };
    };

    /** How far each tag is nudged up or down to keep clear of the others, eased so tags don't jump. */
    const tagShift = new Map<PlayerId, number>();
    let tagsAt = 0;
    /** Name tags in screen space under everyone, kept on screen and pushed apart where they would overlap. */
    const drawTags = (g: CanvasRenderingContext2D, list: Seat[], cam: { z: number; dy: number }, now: number): void => {
      const t = ctx.theme;
      // Never under the floor, even while the view eases out at a round's end.
      const scale = TAG_SCALE * Math.max(1, cam.z);
      const size = 28 * scale;
      g.save();
      g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
      const tags = list.map((seat) => {
        const b = seat.body!;
        const dry = b.state === 'aboard' || b.state === 'climb';
        const w = g.measureText(seat.player.name).width + size * 1.1 + 8;
        return {
          seat,
          x: clamp(CENTRE.x + (b.x - CENTRE.x) * cam.z, w / 2 + 8, ctx.stage.width - w / 2 - 8),
          y: CENTRE.y + cam.dy + (b.y + (dry ? 36 : 40) - CENTRE.y) * cam.z,
          w,
          h: size * 1.5 + 6,
        };
      });
      g.restore();
      const top = 150;
      const bottom = ctx.stage.height - 6;
      const wants = spreadTags(tags, top, bottom);
      const dt = clamp((now - tagsAt) / 1000, 0, 0.1);
      tagsAt = now;
      tags.forEach((tag, i) => {
        const id = tag.seat.player.id;
        const want = wants[i]!;
        const shift = damp(tagShift.get(id) ?? want, want, 14, dt);
        tagShift.set(id, shift);
        const y = clamp(tag.y + shift, top + tag.h / 2, bottom - tag.h / 2);
        ctx.hud.nameTag(g, tag.seat.player, tag.x, y, { scale });
      });
    };

    return {
      start() {
        if (round > ROUNDS) finishGame();
        else goRound();
      },

      update(dt) {
        if (stage !== 'playing' || !world) return;
        const now = ctx.time.now();
        for (const seat of seats.values()) {
          if (!seat.body) continue;
          const stick = ctx.input.axis(seat.player, 'move');
          world.steer(seat.body, stick.x, stick.y);
        }
        world.step(dt, now);

        const t = now - roundStart;
        if (!storm && t >= ROUND_MS - STORM_MS) {
          storm = true;
          stormAt = now;
          ctx.hud.banner('Storm', { tone: 'warn' });
          ctx.audio.music('tense');
          nextSwellAt = Math.min(nextSwellAt, now + 1200);
        }
        if (now >= nextSwellAt && t < ROUND_MS - 2000) {
          world.startSwell(ctx.random.angle(), now, storm ? STORM_POWER : 1);
          nextSwellAt = now + (storm ? STORM_GAP_MS : ctx.random.int(SWELL_GAP_MS[0], SWELL_GAP_MS[1]));
        }
        if (t >= ROUND_MS) finishRound();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        drawWater(g, t, ctx.stage.width, ctx.stage.height, now, storm ? Math.min(1, (now - stormAt) / 1500) : 0);
        if (!world) return;
        const cam = camera(now);
        g.save();
        g.translate(CENTRE.x, CENTRE.y + cam.dy);
        g.scale(cam.z, cam.z);
        g.translate(-CENTRE.x, -CENTRE.y);
        const crest = world.crest(now);
        if (world.swell && crest !== null) drawSwell(g, t, world.swell, crest, now);
        const push = world.swellPush(now);
        const lift = world.swell ? Math.hypot(push.x, push.y) / (SWELL_ACCEL * world.swell.power) : 0;
        drawRaft(g, t, world.raft, world.tilt, lift, now);

        const list = sorted().filter((s) => s.body);
        const wet = list.filter((s) => s.body!.state === 'swim' || s.body!.state === 'splash' || s.body!.state === 'asleep');
        const dry = list.filter((s) => s.body!.state === 'aboard' || s.body!.state === 'climb');
        for (const s of wet.sort((a, b) => a.body!.y - b.body!.y)) drawInWater(g, s, s.body!, now);

        // On deck: wind-up wedges under everyone, then bodies and posts from the back.
        for (const s of dry) {
          const b = s.body!;
          if (b.state !== 'aboard' || b.windAt === null || now - b.windAt < 120) continue;
          drawWedge(g, t, b.x, b.y, b.facing, WALLOP.arc, WALLOP.reach + BODY_RADIUS * 0.5, world.charge(b, now), s.player.color, now);
        }
        const things: { y: number; draw: () => void }[] = [
          ...world.raft.posts.map((post) => ({ y: post.y, draw: () => drawPost(g, t, post, now) })),
          ...dry.map((s) => ({ y: s.body!.y, draw: () => drawBrawler(g, s, s.body!, now) })),
        ];
        for (const thing of things.sort((a, b) => a.y - b.y)) thing.draw();

        for (const e of world.effects) drawEffect(g, t, e, now, EFFECT_MS, inkOf);
        g.restore();
        drawTags(g, list, cam, now);
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

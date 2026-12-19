// Cannon Islands: a row of islands, one cannon fort each. Everyone aims with
// their phone (the stick nudges angle and power; the strip shows the numbers,
// the TV the barrel and a guide line), then every cannon fires at once. Bursts carve craters and cost hearts;
// from volley 3 the islands crumble at the edges. Out with no hearts or no
// ground. Three rounds; points for hits and for outlasting. See DESIGN.md.
//
// The rules live in world.ts and the stick's stepping in aim.ts; this file
// deals with the platform. Every aim phase is a checkpoint, so a host refresh
// picks up at the aim it was in, with the islands as they were. A round is
// also saved as it ends, with the next round's seed and its points banked, so
// a refresh in the break goes on to the next round (or the results).

import { colorIndex } from '../../../../shared/palette.ts';
import type { ButtonPart, ControllerScreen, MessageScreen, StatusPanelPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import { createRandom } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { freshNudge, nudge } from './aim.ts';
import type { Nudge } from './aim.ts';
import {
  FORT_TOP,
  WIND_X,
  WIND_Y,
  drawAim,
  drawBarrel,
  drawCrumbleWarning,
  drawFort,
  drawFx,
  drawHearts,
  drawLand,
  drawPath,
  drawPennant,
  drawReady,
  drawSea,
  drawShot,
  drawSky,
  drawSpark,
  drawWind,
  fxLife,
  heartsPlate,
  skyTop,
} from './art.ts';
import type { Fx } from './art.ts';
import { manifest } from './manifest.ts';
import { CRUMBLE_FROM, HEARTS, SEA_Y, STAGE_W, World, aimLabel, clampAngle, clampPower, makeLayout, nextWind, startAim } from './world.ts';
import type { Cannon, Layout, OutHow, Shot, WorldEvents } from './world.ts';

export interface SavedCannon {
  island: number;
  hearts: number;
  angle: number;
  power: number;
  out: boolean;
  /** Place in this round once out, else 0. */
  place: number;
  /** Once out: how, and whose shot took the last heart. */
  how?: OutHow | null;
  by?: string | null;
}

export interface Saved {
  /** The round being played, from 1; past ROUNDS, the results are next. */
  round: number;
  /**
   * The volley whose aim this is, from 1. 0: the round has not begun (saved as
   * the last one ended), so its row is built afresh from `seed`, and the
   * fields about the row are empty.
   */
  volley: number;
  /** The round's islands: the same seed and count give the same row. */
  seed: number;
  count: number;
  wind: number;
  /** The ground as it is now, craters and crumbling included. */
  top: number[];
  crumbled: number;
  cannons: Record<PlayerId, SavedCannon>;
  points: Record<PlayerId, number>;
  /** Hearts knocked off rivals. */
  hits: Record<PlayerId, number>;
  /** Hearts lost to their own shots. */
  oops: Record<PlayerId, number>;
  /** Longest hit on a rival, in pixels. */
  longest: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
export const FIRST_AIM_MS = 10_000;
export const AIM_MS = 8000;
/** Everyone ready: the volley goes this long after. */
export const READY_GRACE_MS = 600;
/** The phones warn this long before the aim ends. */
export const WARN_MS = 3000;
export const SWING_MS = 400;
export const SETTLE_MS = 1200;
const BREAK_MS = 2600;
/** Aim updates to a phone, at most this often while the stick is held. */
const AIM_PATCH_MS = 50;
const SINK_MS = 1400;
/** Ten pixels to a metre, for the Long shot award. */
const PX_PER_M = 10;
/** Name tags: full size in a single row, this in the two staggered rows of a crowded row. */
const TAG_CROWDED = 0.86;
/** Hearts over a fort: at least this many pixels, more on bigger forts. */
const HEART_MIN = 22;

type Stage = 'idle' | 'aim' | 'swing' | 'flight' | 'settle' | 'break' | 'over';

interface Seat {
  player: Player;
  points: number;
  hits: number;
  oops: number;
  longest: number;
  cannon: Cannon | null;
  /** Place in this round once out, else 0. */
  place: number;
  outVolley: number;
  outAt: number;
  ready: boolean;
  warned: boolean;
  nudge: Nudge;
  /** The aim the phone was last sent, and when. */
  sent: string;
  sentAt: number;
  /** The aim of the shot in this volley, for the swing and the recoil. Null if it held fire. */
  fired: number | null;
  firedAt: number;
  hitAt: number;
  /** Ground the fort is drawn on, eased towards the real ground. */
  drawY: number;
  /** The barrel's angle as drawn, eased towards the aim. */
  drawAngle: number;
  /** Last volley's path, as dots while aiming. */
  path: number[] | null;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    let volley = resume?.volley ?? 1;
    let seed = resume?.seed ?? ctx.random.int(1, 2 ** 31 - 1);
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        points: resume?.points[player.id] ?? 0,
        hits: resume?.hits[player.id] ?? 0,
        oops: resume?.oops[player.id] ?? 0,
        longest: resume?.longest[player.id] ?? 0,
        cannon: null,
        place: 0,
        outVolley: 0,
        outAt: -1e9,
        ready: false,
        warned: false,
        nudge: freshNudge(),
        sent: '',
        sentAt: -1e9,
        fired: null,
        firedAt: -1e9,
        hitAt: -1e9,
        drawY: SEA_Y,
        drawAngle: 90,
        path: null,
      });
    }
    let layout: Layout | null = null;
    let world: World | null = null;
    let stage: Stage = 'idle';
    let stageAt = 0;
    let aimEndsAt = 0;
    let allReadySince = -1;
    let ticked = 0;
    let windSince = -1e9;
    let drift = 0;
    let fx: Fx[] = [];
    const fxRandom = createRandom(seed ^ 0x5eed);
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const standing = (): Seat[] => sorted().filter((s) => s.cannon && !s.cannon.out);
    const note = (seat: Seat): { color: number } => ({ color: colorIndex(seat.player.color.id) });
    const seatOf = (id: string): Seat | undefined => seats.get(id);

    // --- Phones ---

    const fireButton = (seat: Seat, disabled = false): ButtonPart =>
      seat.ready
        ? { type: 'button', id: 'fire', label: 'Ready', icon: 'check', variant: 'secondary', ...(disabled ? { disabled } : {}) }
        : { type: 'button', id: 'fire', label: 'Fire', icon: 'fire', ...(disabled ? { disabled } : {}) };

    const aimText = (c: Cannon): { icon?: 'arrow-left' | 'arrow-right'; title: string; text: string } => {
      const { side, elevation } = aimLabel(c.angle);
      return { ...(side ? { icon: side === 'left' ? ('arrow-left' as const) : ('arrow-right' as const) } : {}), title: `${elevation}°`, text: `${c.power}%` };
    };

    const aimStatus = (seat: Seat): StatusPanelPart => {
      const c = seat.cannon!;
      return { type: 'status', id: 'state', ...aimText(c), hearts: { filled: c.hearts, total: HEARTS } };
    };

    const aimScreen = (seat: Seat, disabled = false): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'aim' },
      right: [fireButton(seat, disabled)],
      status: aimStatus(seat),
    });

    const outScreen = (seat: Seat): MessageScreen => {
      const c = seat.cannon;
      const by = c?.by ? seats.get(c.by) : undefined;
      const text = !c || c.how === 'sunk' || !c.by ? 'Sunk' : c.by === seat.player.id ? 'Own shot' : by ? `by ${by.player.name}` : 'Sunk';
      return { template: 'message', status: { type: 'status', id: 'state', title: 'Out', place: seat.place, text, tone: 'bad', score: seat.points } };
    };

    /** Sends the aim to the phone, at most every AIM_PATCH_MS unless `now` is forced. */
    const sendAim = (seat: Seat, force: boolean): void => {
      const c = seat.cannon;
      if (!c) return;
      const shown = `${c.angle}/${c.power}`;
      if (shown === seat.sent) return;
      const t = ctx.time.now();
      if (!force && t - seat.sentAt < AIM_PATCH_MS) return;
      seat.sent = shown;
      seat.sentAt = t;
      const a = aimText(c);
      ctx.controller.patch(seat.player, 'state', { icon: a.icon ?? null, title: a.title, text: a.text });
    };

    const showScores = (): void => {
      ctx.hud.scores(
        sorted().map((s) => ({
          playerId: s.player.id,
          value: s.points,
          ...(s.cannon ? { hearts: { filled: s.cannon.out ? 0 : s.cannon.hearts, total: HEARTS } } : {}),
          out: !!s.cannon?.out,
        })),
      );
    };

    /** The players in finishing order, those level on points and hits together. */
    const tiers = (): Seat[][] => {
      const out: Seat[][] = [];
      for (const s of sorted().sort((a, b) => b.points - a.points || b.hits - a.hits)) {
        const last = out.at(-1)?.[0];
        if (last && last.points === s.points && last.hits === s.hits) out.at(-1)!.push(s);
        else out.push([s]);
      }
      return out;
    };

    /** Every round played (a refresh in the last break): the place and points, until the results. */
    const doneScreen = (seat: Seat, place: number): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', ...(place === 1 ? { icon: 'crown' as const } : {}), place, score: seat.points },
    });

    // --- What the world reports ---

    const events: WorldEvents = {
      burst(shot: Shot, x: number, y: number) {
        const owner = seatOf(shot.owner);
        if (owner) fx.push({ kind: 'burst', x, y, at: ctx.time.now(), color: owner.player.color, k: world?.k ?? 1 });
        ctx.audio.sfx('explode', { ...(owner ? note(owner) : {}), gain: 0.8 });
      },
      splash(_shot: Shot, x: number) {
        fx.push({ kind: 'splash', x, at: ctx.time.now() });
        ctx.audio.sfx('fall', { gain: 0.35 });
      },
      hit(cannon: Cannon, shooterId: string) {
        const victim = seatOf(cannon.id);
        const shooter = seatOf(shooterId);
        if (!victim) return;
        victim.hitAt = ctx.time.now();
        if (shooterId === cannon.id) victim.oops += 1;
        else if (shooter) {
          shooter.hits += 1;
          shooter.points += 1;
          if (shooter.cannon) shooter.longest = Math.max(shooter.longest, Math.abs(shooter.cannon.x - cannon.x));
        }
        ctx.audio.sfx('hit', note(victim));
        ctx.controller.buzz(victim.player, 'hit');
        if (!cannon.out) ctx.controller.patch(victim.player, 'state', { hearts: { filled: cannon.hearts, total: HEARTS } });
        showScores();
      },
      out(cannon: Cannon) {
        const seat = seatOf(cannon.id);
        if (!seat) return;
        seat.outVolley = volley;
        seat.outAt = ctx.time.now();
        // For now: worse than everyone still standing. Those out in the same volley share the best of it at the volley's end.
        seat.place = standing().length + 1;
        ctx.controller.set(seat.player, outScreen(seat));
        ctx.controller.buzz(seat.player, 'lose');
        ctx.audio.sfx(cannon.how === 'sunk' ? 'fall' : 'eliminated', note(seat));
        showScores();
      },
      fell(x0: number, x1: number, top: number) {
        const at = ctx.time.now();
        const n = Math.max(2, Math.min(6, Math.round((x1 - x0) / 8)));
        for (let i = 0; i < n; i++) {
          fx.push({
            kind: 'chunk',
            x: x0 + ((i + 0.5) / n) * (x1 - x0),
            y: top + fxRandom.float(0, Math.max(1, SEA_Y - top - 10)),
            vx: fxRandom.float(-50, 50),
            vy: fxRandom.float(-120, -20),
            spin: fxRandom.float(-6, 6),
            size: fxRandom.float(10, 18),
            at: at + i * 40,
          });
        }
      },
    };

    // --- Rounds and volleys ---

    const buildWorld = (count: number, crumbled: number, top?: number[]): World => {
      layout = makeLayout(count, createRandom(seed));
      if (top) layout.top = top.slice();
      const w = new World(layout, events, crumbled);
      return w;
    };

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      const order = sorted();
      const n = order.length;
      world = buildWorld(n, 0);
      // The row shifts a third of the way along each round, so nobody keeps an end.
      const shift = ((round - 1) * Math.max(1, Math.floor(n / 3))) % n;
      order.forEach((seat, i) => {
        const island = (i + shift) % n;
        const aim = startAim(world!.islands[island]!.cx);
        seat.cannon = world!.addCannon(seat.player.id, island, aim.angle, aim.power);
        seat.place = 0;
        seat.outVolley = 0;
        seat.path = null;
        seat.drawY = seat.cannon.ground;
      });
      volley = 1;
      world.wind = nextWind(ctx.random, null);
      fx = [];
      beginAim();
    };

    /** After a host refresh: the round as the checkpoint left it, at the start of that volley's aim. */
    const restore = (saved: Saved): void => {
      world = buildWorld(saved.count, saved.crumbled, saved.top);
      world.wind = saved.wind;
      for (const seat of sorted()) {
        const c = saved.cannons[seat.player.id];
        if (!c) continue;
        seat.cannon = world.addCannon(seat.player.id, c.island, c.angle, c.power, c.hearts);
        seat.drawY = seat.cannon.ground;
        if (c.out) {
          seat.cannon.out = true;
          seat.cannon.how = c.how ?? 'sunk';
          seat.cannon.by = c.by ?? null;
          seat.place = c.place;
          // The phone may still show its aim, or nothing: it gets its Out card back.
          ctx.controller.set(seat.player, outScreen(seat));
        }
      }
      if (standing().length <= 1) {
        // Everyone else was kicked meanwhile: this round is over.
        stage = 'aim';
        finishRound(standing()[0] ?? null);
        return;
      }
      beginAim();
    };

    const stats = (): Pick<Saved, 'points' | 'hits' | 'oops' | 'longest'> => {
      const of = (key: 'points' | 'hits' | 'oops' | 'longest'): Record<PlayerId, number> => Object.fromEntries(sorted().map((s) => [s.player.id, s[key]]));
      return { points: of('points'), hits: of('hits'), oops: of('oops'), longest: of('longest') };
    };

    /** The aim being played, with the islands as they are. */
    const save = (): void => {
      if (!world) return;
      const cannons: Record<PlayerId, SavedCannon> = {};
      for (const s of sorted()) {
        const c = s.cannon;
        if (c) cannons[s.player.id] = { island: c.island, hearts: c.hearts, angle: c.angle, power: c.power, out: c.out, place: s.place, ...(c.out ? { how: c.how, by: c.by } : {}) };
      }
      ctx.checkpoint({ round, volley, seed, count: world.islands.length, wind: world.wind, top: world.top.slice(), crumbled: world.crumbled, cannons, ...stats() });
    };

    /** A round just ended: the next one (or the results), its seed, and the points banked. */
    const saveBreak = (): void => {
      ctx.checkpoint({ round, volley: 0, seed, count: 0, wind: 0, top: [], crumbled: 0, cannons: {}, ...stats() });
    };

    const beginAim = (): void => {
      if (!world) return;
      stage = 'aim';
      const now = ctx.time.now();
      stageAt = now;
      aimEndsAt = now + (volley === 1 ? FIRST_AIM_MS : AIM_MS);
      allReadySince = -1;
      ticked = 0;
      windSince = now;
      ctx.audio.sfx('whoosh');
      for (const seat of standing()) {
        seat.ready = false;
        seat.warned = false;
        seat.fired = null;
        seat.nudge = freshNudge();
        seat.sent = `${seat.cannon!.angle}/${seat.cannon!.power}`;
        ctx.controller.set(seat.player, aimScreen(seat));
      }
      if (volley === CRUMBLE_FROM) ctx.hud.banner('Crumbling', { tone: 'warn', ms: 1600 });
      ctx.hud.timer({ endsAt: aimEndsAt, totalMs: aimEndsAt - now });
      showScores();
      save();
    };

    /** The aim is over: barrels swing out, then every cannon still in, whose phone is here, fires. */
    const launch = (): void => {
      if (stage !== 'aim') return;
      stage = 'swing';
      stageAt = ctx.time.now();
      ctx.hud.timer(null);
      for (const seat of standing()) {
        sendAim(seat, true);
        ctx.controller.patch(seat.player, 'fire', { disabled: true });
        if (seat.warned) ctx.controller.patch(seat.player, 'state', { tone: null });
        seat.fired = seat.player.connected ? seat.cannon!.angle : null;
        if (seat.fired !== null) seat.path = null;
      }
    };

    const volleyGoes = (): void => {
      if (!world) return;
      stage = 'flight';
      const now = ctx.time.now();
      stageAt = now;
      const firing = standing().filter((s) => s.fired !== null);
      const shots = world.fire(firing.map((s) => s.player.id));
      firing.forEach((seat, i) => {
        seat.firedAt = now;
        const c = seat.cannon!;
        const m = world!.muzzle(c);
        fx.push({ kind: 'flash', x: m.x, y: m.y, at: now, angle: c.angle, k: world!.k });
        // One shot each, a few ms apart in seat order: a broadside of everyone's own notes.
        if (i === 0) ctx.audio.sfx('shoot', note(seat));
        else ctx.time.after(i * 30, () => !dead && ctx.audio.sfx('shoot', { ...note(seat), gain: 0.8 }));
      });
      for (const shot of shots) {
        const seat = seatOf(shot.owner);
        if (seat) seat.path = shot.path;
      }
    };

    const beginSettle = (): void => {
      if (!world) return;
      stage = 'settle';
      stageAt = ctx.time.now();
      if (volley >= CRUMBLE_FROM) {
        world.crumble();
        ctx.audio.sfx('crumble');
      }
      closeVolley();
    };

    /** Places and points for the cannons that went out in this volley; maybe the round's end. */
    const closeVolley = (): void => {
      const left = standing();
      const gone = sorted().filter((s) => s.cannon?.out && s.outVolley === volley);
      if (gone.length > 0) {
        const shared = left.length + 1;
        for (const s of gone) {
          s.place = shared;
          ctx.controller.patch(s.player, 'state', { place: shared });
        }
        // Every cannon still standing outlasted each one that went.
        for (const s of left) {
          s.points += gone.length;
          ctx.controller.patch(s.player, 'state', { hearts: { filled: s.cannon!.hearts, total: HEARTS } });
        }
        if (left.length >= 2) ctx.hud.banner(gone.length === 1 ? `${gone[0]!.player.name} sunk` : `${gone.length} sunk`, { tone: 'bad', ms: 1500, ...(gone.length === 1 ? { player: gone[0]!.player } : {}) });
        showScores();
      }
      if (left.length <= 1) finishRound(left[0] ?? null);
    };

    const nextVolley = (): void => {
      if (!world) return;
      // Belt and braces: a round with one cannon left is over, whatever ended it.
      if (standing().length <= 1) {
        finishRound(standing()[0] ?? null);
        return;
      }
      volley += 1;
      world.wind = nextWind(ctx.random, world.wind);
      beginAim();
    };

    /** Ends the round: `winner` is null when the last cannons went out together. */
    const finishRound = (winner: Seat | null): void => {
      if (stage === 'break' || stage === 'over' || stage === 'idle') return;
      stage = 'break';
      stageAt = ctx.time.now();
      ctx.hud.timer(null);
      // Anything still in the air (a kick ended it mid-volley) is gone.
      if (world) world.shots = [];
      if (winner) {
        winner.place = 1;
        ctx.controller.set(winner.player, { template: 'message', status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', tone: 'good', score: winner.points } });
        ctx.controller.buzz(winner.player, 'win');
        ctx.hud.banner(`${winner.player.name} wins`, { player: winner.player, tone: 'good' });
      } else {
        for (const s of sorted().filter((q) => q.cannon?.out && q.outVolley === volley)) {
          ctx.controller.set(s.player, { template: 'message', status: { type: 'status', id: 'state', title: 'Draw', place: s.place, score: s.points } });
        }
        ctx.hud.banner('Draw');
      }
      ctx.audio.sfx('round-end');
      showScores();
      // Saved before the break: a refresh now goes on to the next round, or to the results.
      round += 1;
      seed = ctx.random.int(1, 2 ** 31 - 1);
      saveBreak();
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || round > ROUNDS) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      ctx.hud.timer(null);
      const ranks = tiers();
      const placements: PlayerId[][] = ranks.map((tier) => tier.map((s) => s.player.id));
      const ranked = ranks.flat();
      const best = (key: 'hits' | 'oops' | 'longest'): Seat | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
      const awards = [];
      const hits = best('hits');
      if (hits && hits.hits > 0) awards.push({ playerId: hits.player.id, title: 'Most hits', value: String(hits.hits) });
      const far = best('longest');
      if (far && far.longest > 0) awards.push({ playerId: far.player.id, title: 'Long shot', value: `${Math.round(far.longest / PX_PER_M)} m` });
      const oops = best('oops');
      if (oops && oops.oops > 0) awards.push({ playerId: oops.player.id, title: 'Oops', value: String(oops.oops) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('fire', 'down', (player) => {
      const seat = seats.get(player.id);
      if (stage !== 'aim' || !seat?.cannon || seat.cannon.out || seat.ready) return;
      seat.ready = true;
      sendAim(seat, true);
      ctx.controller.patch(player, 'fire', { label: 'Ready', icon: 'check', variant: 'secondary' });
      if (seat.warned) ctx.controller.patch(player, 'state', { tone: null });
      ctx.audio.sfx('ready', note(seat));
    });

    ctx.on('playerLeft', (player) => {
      const seat = seats.get(player.id);
      if (!seat) return;
      seats.delete(player.id);
      world?.removeCannon(player.id);
      showScores();
      if (standing().length > 1) return;
      // One cannon or none left: the round is over, whatever part of it this is.
      if (stage === 'swing' || stage === 'flight') {
        // The volley ends here; those it already took out get their places and points.
        if (world) world.shots = [];
        closeVolley();
      } else if (stage === 'aim' || stage === 'settle') finishRound(standing()[0] ?? null);
    });

    // The score strip shows who is asleep.
    ctx.on('playerDisconnected', () => stage !== 'idle' && stage !== 'over' && showScores());
    ctx.on('playerReconnected', () => stage !== 'idle' && stage !== 'over' && showScores());

    // --- The aim phase, step by step ---

    const aimStep = (now: number, dtMs: number): void => {
      for (const seat of standing()) {
        const c = seat.cannon!;
        const stick = ctx.input.axis(seat.player, 'aim');
        const steps = nudge(seat.nudge, stick.x, stick.y, dtMs);
        if (steps > 0) {
          if (seat.nudge.axis === 'x') c.angle = clampAngle(c.angle - seat.nudge.dir * steps);
          else c.power = clampPower(c.power - seat.nudge.dir * steps);
          if (seat.ready) {
            seat.ready = false;
            ctx.controller.patch(seat.player, 'fire', { label: 'Fire', icon: 'fire', variant: null });
          }
        }
        sendAim(seat, seat.nudge.axis === null);
      }
      const left = aimEndsAt - now;
      if (left <= WARN_MS) {
        for (const seat of standing()) {
          if (seat.warned || seat.ready || !seat.player.connected) continue;
          seat.warned = true;
          ctx.controller.patch(seat.player, 'state', { tone: 'warn' });
          ctx.controller.buzz(seat.player, 'turn');
        }
        const second = Math.ceil(left / 1000);
        if (second > 0 && second <= 3 && second !== ticked) {
          ticked = second;
          ctx.audio.sfx('tick');
        }
      }
      const here = standing().filter((s) => s.player.connected);
      if (here.length > 0 && here.every((s) => s.ready)) {
        if (allReadySince < 0) allReadySince = now;
        if (now - allReadySince >= READY_GRACE_MS) launch();
      } else allReadySince = -1;
      if (stage === 'aim' && now >= aimEndsAt) launch();
    };

    // --- The frame ---

    /** Where the barrel points: the live aim while aiming, the shot's aim until the next, upright between rounds. */
    const barrelAngle = (seat: Seat): number => {
      const c = seat.cannon;
      if (!c || stage === 'idle' || stage === 'break') return 90;
      if (stage === 'aim') return c.angle;
      return seat.fired ?? c.angle;
    };

    if (round > ROUNDS) {
      // A refresh in the last break: every round is played. The phones show places until the results.
      let ahead = 0;
      for (const tier of tiers()) {
        for (const s of tier) ctx.controller.set(s.player, doneScreen(s, ahead + 1));
        ahead += tier.length;
      }
      showScores();
    }

    return {
      start() {
        if (round > ROUNDS) finishGame();
        else if (!resume || resume.volley === 0) beginRound();
        else restore(resume);
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        drift += (world.wind * 40 + 10) * dt;
        for (const seat of seats.values()) {
          if (!seat.cannon) continue;
          seat.drawY += (seat.cannon.ground - seat.drawY) * Math.min(1, dt * 10);
          seat.drawAngle += (barrelAngle(seat) - seat.drawAngle) * Math.min(1, dt * 20);
        }
        if (fx.length > 0) fx = fx.filter((f) => now - f.at < fxLife(f));
        if (stage === 'aim') aimStep(now, dt * 1000);
        else if (stage === 'swing') {
          if (now - stageAt >= SWING_MS) volleyGoes();
        } else if (stage === 'flight') {
          world.step(dt);
          if (world.shots.length === 0) beginSettle();
        } else if (stage === 'settle') {
          if (now - stageAt >= SETTLE_MS) nextVolley();
        }
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        drawSky(g, t, drift);
        if (!world || !layout) return;
        const k = world.k;
        const size = layout.avatar;

        // While aiming, last volley's paths, to correct from.
        // The sky shows under the score strip, which is taller for more players.
        const top = skyTop(world.islands.length);
        if (stage === 'aim') for (const s of sorted()) if (s.path && s.cannon && !s.cannon.out) drawPath(g, s.path, s.player.color, top);

        const due = stage === 'aim' && volley >= CRUMBLE_FROM ? world.nextSlices() : [];
        drawLand(g, t, world.top, due, now);
        drawCrumbleWarning(g, t, world.top, due, now);

        const order = sorted()
          .filter((s) => s.cannon)
          .sort((a, b) => a.cannon!.island - b.cannon!.island);
        const showing = order.filter((s) => !s.cannon!.out || now - s.outAt < SINK_MS);
        for (const s of showing) {
          const c = s.cannon!;
          const sinking = c.out ? Math.min(1, (now - s.outAt) / SINK_MS) : 0;
          const gy = s.drawY + sinking * sinking * 220;
          g.save();
          if (sinking > 0) {
            g.translate(c.x, gy);
            g.rotate((c.x < STAGE_W / 2 ? -1 : 1) * sinking * 0.9);
            g.translate(-c.x, -gy);
            g.globalAlpha = 1 - sinking * 0.5;
          }
          const angle = s.drawAngle;
          const recoil = stage === 'flight' ? Math.max(0, 1 - (now - s.firedAt) / 160) : 0;
          drawPennant(g, t, c.x, gy, k, world.wind, s.player.color, now);
          drawBarrel(g, t, c.x, gy - 30 * k, s.player.color, { k, angle, recoil });
          const expression = !s.player.connected
            ? 'asleep'
            : c.out || now - s.hitAt < 700
              ? 'hit'
              : stage === 'break' && s.place === 1
                ? 'cheer'
                : stage === 'aim' && s.ready
                  ? 'happy'
                  : 'idle';
          ctx.drawAvatar(g, s.player, c.x, gy - 26 * k - size * 0.2, size, { expression });
          drawFort(g, t, c.x, gy, s.player.color, k);
          if (stage === 'aim' && s.ready) drawSpark(g, t, c.x + 30 * k, gy - 30 * k, 9 * k, now);
          g.restore();
        }

        drawSea(g, t, now, world.wind);

        for (const shot of world.shots) {
          const seat = seatOf(shot.owner);
          if (seat) drawShot(g, t, shot.x, shot.y, shot.path, seat.player.color, top);
        }
        for (const f of fx) drawFx(g, t, f, now);

        // Hearts on a plate over each fort, clear of the pennant's pole and the upright barrel.
        const heart = Math.max(HEART_MIN, 20 * k);
        const plate = heartsPlate(HEARTS, heart);
        for (const s of showing) {
          const c = s.cannon!;
          if (c.out) continue;
          drawHearts(g, t, c.x, s.drawY - FORT_TOP * k - 4 - plate.h / 2, c.hearts, HEARTS, heart);
          const head = s.drawY - 26 * k - size * 0.7;
          if (stage === 'aim' && s.ready) drawReady(g, t, c.x + size * 0.46, head + 10, 14, now);
        }

        // While aiming, everyone's aim: which way each barrel points, and how hard.
        if (stage === 'aim') {
          for (const s of showing) {
            const c = s.cannon!;
            if (c.out || !s.player.connected) continue;
            const m = world.muzzle(c, s.drawAngle);
            const muzzle = { x: m.x, y: m.y + (s.drawY - c.ground) };
            drawAim(g, t, muzzle.x, muzzle.y, s.drawAngle, c.power, s.player.color, k);
          }
        }

        drawWind(g, t, WIND_X, WIND_Y, world.wind, windSince, now);

        // Name tags in the sea: one row at full size, or two staggered rows when the row is crowded.
        const crowded = world.islands.length > 6;
        for (const s of showing) {
          const c = s.cannon!;
          const row = crowded && c.island % 2 === 1 ? 1 : 0;
          const alpha = c.out ? Math.max(0, 1 - (now - s.outAt) / SINK_MS) : 1;
          ctx.hud.nameTag(g, s.player, c.x, crowded ? SEA_Y + 30 + row * 44 : SEA_Y + 50, { scale: crowded ? TAG_CROWDED : 1, alpha });
        }
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
        layout = null;
        fx = [];
      },
    };
  },
});

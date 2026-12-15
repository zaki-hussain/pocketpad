// Kart Dash (PLAN 6.5): top-down kart racing, a few laps on one of three tracks.
// Tilt steers; hold Go, tap Brake, fire Boost. Leaving the road slows you down,
// karts bump, boost pads and boxes speed you up, and gates round the track stop
// shortcuts. Placement is the finishing order; when the first kart finishes the
// rest have a little while to get home, and a race that drags on is called on
// a time limit, the unfinished placed by how far they got.
//
// The race itself is in race.ts (no platform calls, no drawing) on the track in
// tracks.ts; this file connects it to the phones, the HUD and checkpoints, and
// draws it: split screen for two to four karts, one whole-track view otherwise.
// A checkpoint is saved at GO, at every lap anyone finishes and every few
// seconds, with how far each kart had got, so a host refresh puts everyone
// back near where they were; and with the result the moment the race is over,
// so a refresh then goes straight to the results.

import { colorIndex } from '../../../../shared/palette.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { defineGame } from '../../sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, clamp, visibleWorld, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Camera, Rect } from '../../sdk/helpers.ts';
import type { GameInstance, Player } from '../../sdk/types.ts';
import {
  SEAT,
  drawArrow,
  drawBoostsHeld,
  drawBox,
  drawKart,
  drawMinimap,
  drawMissedGate,
  drawPad,
  drawPill,
  drawPlaceBadge,
  drawTrack,
  font,
  ordinal,
  pillWidth,
} from './art.ts';
import { manifest } from './manifest.ts';
import { MAX_BOOSTS, Race } from './race.ts';
import type { Kart, RaceEvents } from './race.ts';
import { trackById } from './tracks.ts';
import { CLOCK_BOTTOM, CLOCK_LEFT, chaseCamera, followChase, layoutFor, quietSpot, wholeCamera } from './views.ts';
import type { ChaseCamera, Layout } from './views.ts';

export interface Saved {
  track: string;
  laps: number;
  /** The race clock when this was saved, ms since GO. */
  elapsedMs: number;
  /** Seat order shuffled once for the starting grid. */
  grid: PlayerId[];
  /** Gates each kart had passed (see race.ts): how far round the race it was. */
  gates: Record<PlayerId, number>;
  /** Finishing places so far; 0 while still racing. */
  places: Record<PlayerId, number>;
  /** For the awards. */
  bestLap: Record<PlayerId, number>;
  bumps: Record<PlayerId, number>;
  boosts: Record<PlayerId, number>;
  /** The race clock when the first kart finished; -1 before. */
  firstFinishMs: number;
  /** Running order when saved, so karts that had passed the same gate line up again in that order. */
  order?: PlayerId[];
  /** Saved the moment the race is over: a refresh before the results goes straight to them, with nothing raced again. */
  result?: { placements: PlayerId[][]; awards: Award[] };
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

/** Once the first kart is home, the rest have this long. */
export const GRACE_MS = 20_000;
/** No race runs longer than this; the unfinished are placed by how far they got. */
export function raceLimitMs(laps: number): number {
  return 20_000 + laps * 40_000;
}
/** The TV shows the clock for the last stretch before the limit. */
const LIMIT_WARN_MS = 20_000;
/** After the race is over, karts roll to a stop for this long before the results. */
const END_PAUSE_MS = 2600;
/** Phones get a new place at most this often, so a close fight does not flicker. */
const PHONE_EVERY_MS = 400;
/** The score strip is reordered at most this often. */
const STRIP_EVERY_MS = 250;
/** Besides at every lap, the race is saved this often, so a refresh loses little. */
const SAVE_EVERY_MS = 2000;
/** How long a notice ("Final lap", a win) stays up in the whole-track view. */
const NOTICE_MS = 2600;
/** How big a kart looks in the whole-track view, on the stage. */
const WHOLE_KART_PX = 64;

interface Seat {
  player: Player;
  kart: Kart;
  /** The view following this kart in split screen. */
  camera: ChaseCamera | null;
  /** What the phone was last told, to send only changes. */
  told: { place: number; lap: number; wrong: boolean; missed: boolean; boosts: number };
  /** For the screen when the time runs out. */
  place: number;
}

type Stage = 'racing' | 'ending' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const trackId = String(resume?.track ?? ctx.options.track ?? 'ring');
    const laps = clamp(Math.round(Number(resume?.laps ?? ctx.options.laps ?? 3)) || 3, 1, 9);
    const track = trackById(trackId);
    const seats = new Map<PlayerId, Seat>();
    /** The result, once the race is over (or it was over when the host refreshed). */
    let result: NonNullable<Saved['result']> | null = resume?.result ?? null;
    let stage: Stage = result ? 'ending' : 'racing';
    let started = false;
    let dead = false;
    /** The game clock at GO, and the race clock it stood for (non-zero after a refresh). */
    let goAt = 0;
    const offset = resume?.elapsedMs ?? 0;
    let firstFinishMs = resume?.firstFinishMs ?? -1;
    let clockShown = false;
    let finalLapCalled = false;
    let lastPhones = -Infinity;
    let lastStrip = -Infinity;
    let stripKey = '';
    const limitMs = raceLimitMs(laps);

    const raceNow = (): number => (started ? offset + (ctx.time.now() - goAt) : offset);
    /** A race-clock time on the game clock, for the TV's countdown. */
    const onGameClock = (raceMs: number): number => goAt + (raceMs - offset);
    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const note = (kart: Kart): { color: number } | undefined => {
      const seat = seats.get(kart.id);
      return seat ? { color: colorIndex(seat.player.color.id) } : undefined;
    };

    // --- The race and what it reports ---

    /**
     * Big news. In split screen it is the HUD's banner, between the views. In the
     * whole-track view that banner would sit over the start line, so it is a pill
     * in the quietest part of the picture instead.
     */
    let notice: { text: string; player: Player | null; tone: 'warn' | 'good'; at: number } | null = null;
    const notices: string[] = [];
    const announce = (text: string, o: { player?: Player; tone: 'warn' | 'good' }): void => {
      if (layoutFor(seats.size, track, field).mode === 'split') {
        ctx.hud.banner(text, o.player ? { player: o.player, tone: o.tone } : { tone: o.tone });
        return;
      }
      notice = { text, player: o.player ?? null, tone: o.tone, at: ctx.time.now() };
      notices.push(text);
    };

    const events: RaceEvents = {
      lap(kart, lap) {
        const seat = seats.get(kart.id);
        if (!seat) return;
        ctx.audio.sfx('lap', note(kart));
        ctx.controller.buzz(seat.player, 'tap');
        if (!finalLapCalled && lap === laps - 1 && laps > 1) {
          finalLapCalled = true;
          announce('Final lap', { tone: 'warn' });
          ctx.audio.music('tense');
        }
        tellPhone(seat, true);
        save();
      },
      finish(kart, place) {
        const seat = seats.get(kart.id);
        if (!seat) return;
        seat.place = place;
        ctx.audio.sfx(place === 1 ? 'win' : 'score', note(kart));
        ctx.controller.buzz(seat.player, 'win');
        ctx.controller.set(seat.player, finishScreen(place));
        if (firstFinishMs < 0) {
          firstFinishMs = kart.finishAt;
          if (seats.size > 1) announce(`${seat.player.name} wins`, { player: seat.player, tone: 'good' });
        }
        save();
        showStrip(true);
      },
      boost(kart) {
        ctx.audio.sfx('boost', { ...note(kart), gain: 0.7 });
      },
      pickup(kart) {
        const seat = seats.get(kart.id);
        ctx.audio.sfx('pickup', note(kart));
        if (seat) tellBoosts(seat);
      },
      bump(_a, _b, force) {
        ctx.audio.sfx('bounce', { gain: clamp(force / 500, 0.25, 0.8) });
      },
      crash(kart, force) {
        const seat = seats.get(kart.id);
        ctx.audio.sfx('hit', { ...note(kart), gain: clamp(force / 600, 0.25, 0.7) });
        if (seat && force > 300) ctx.controller.buzz(seat.player, 'hit');
      },
    };

    const race = new Race(track, laps, events);
    const G = track.gates.length;

    // The grid: a fresh shuffle each race, kept in the checkpoint.
    const grid = (resume?.grid ?? ctx.random.shuffle(ctx.players).map((p) => p.id)).filter((id) => ctx.player(id));
    for (const player of ctx.players) if (!grid.includes(player.id)) grid.push(player.id);
    // After a refresh, karts that had got going start again just past the last gate they passed,
    // grouped by that gate: whoever had gone further starts in front.
    const groups = new Map<string, PlayerId[]>();
    const savedGates = (id: PlayerId): number => resume?.gates[id] ?? 0;
    // Level on gates, whoever was ahead when saved goes in front (older saves: grid order).
    const ahead = (id: PlayerId): number => {
      const i = resume?.order?.indexOf(id) ?? -1;
      return i >= 0 ? i : grid.length + grid.indexOf(id);
    };
    const placeOf = (id: PlayerId): number => resume?.places[id] ?? 0;
    for (const id of [...grid].sort((a, b) => savedGates(b) - savedGates(a) || placeOf(a) - placeOf(b) || ahead(a) - ahead(b))) {
      const gates = savedGates(id);
      const key = gates <= 0 ? 'grid' : gates >= race.finishGates ? 'home' : String((gates - 1) % G);
      groups.set(key, [...(groups.get(key) ?? []), id]);
    }
    for (const ids of groups.values()) {
      ids.forEach((id, slot) => {
        const player = ctx.player(id)!;
        const kart = race.addKart(id, slot, savedGates(id));
        const place = resume?.places[id] ?? 0;
        if (kart.finished) race.restoreFinish(kart, place > 0 ? place : race.finishers.length + 1);
        kart.bestLapMs = resume?.bestLap[id] ?? 0;
        kart.bumps = resume?.bumps[id] ?? 0;
        kart.boostsUsed = resume?.boosts[id] ?? 0;
        seats.set(id, { player, kart, camera: null, told: { place: 0, lap: 0, wrong: false, missed: false, boosts: 0 }, place: kart.place });
      });
    }
    if (laps > 1 && [...seats.values()].some((s) => race.lapOf(s.kart) >= laps)) finalLapCalled = true;
    /** Karts at the start: there are never more, so the views are laid out for this many all race. */
    const field = seats.size;

    const save = (): void => {
      if (dead) return;
      const all = sorted();
      const of = (pick: (s: Seat) => number): Record<PlayerId, number> => Object.fromEntries(all.map((s) => [s.player.id, pick(s)]));
      ctx.checkpoint({
        track: track.spec.id,
        laps,
        elapsedMs: Math.round(raceNow()),
        grid,
        gates: of((s) => s.kart.gates),
        places: of((s) => s.kart.place),
        bestLap: of((s) => Math.round(s.kart.bestLapMs)),
        bumps: of((s) => s.kart.bumps),
        boosts: of((s) => s.kart.boostsUsed),
        firstFinishMs: Math.round(firstFinishMs),
        order: race.standings().map((k) => k.id),
        ...(result ? { result } : {}),
      });
    };

    // --- Phones ---

    const statusFor = (seat: Seat, place: number): StatusPanelPart => {
      const k = seat.kart;
      // A missed gate first: the player has to go back for it.
      const note = k.missed
        ? { text: 'Missed', tone: 'warn' as const }
        : race.wrongWay(k)
          ? { text: 'Wrong way', tone: 'warn' as const }
          : { text: `Lap ${race.lapOf(k)}/${laps}` };
      return { type: 'status', id: 'state', place, ...note };
    };
    const boostButton = (kart: Kart) =>
      ({
        type: 'button',
        id: 'boost',
        label: 'Boost',
        icon: 'boost',
        pips: { filled: kart.boosts, total: MAX_BOOSTS },
        disabled: kart.boosts <= 0,
      }) as const;
    const driveScreen = (seat: Seat, place: number): GamepadScreen => ({
      template: 'gamepad',
      left: { type: 'tilt', id: 'steer', axes: 'x' },
      right: [
        { type: 'button', id: 'go', label: 'Go', icon: 'go' },
        { type: 'button', id: 'brake', label: 'Brake', icon: 'brake', variant: 'secondary' },
        boostButton(seat.kart),
      ],
      status: statusFor(seat, place),
    });
    const finishScreen = (place: number): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: place === 1 ? 'crown' : 'trophy', title: 'Finished', place, tone: 'good' },
    });
    const timeScreen = (place: number): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'clock', title: 'Time', place },
    });

    /** Sends a racing phone its place, lap and the wrong-way warning, if any changed. */
    const tellPhone = (seat: Seat, force = false, places = race.places()): void => {
      if (seat.kart.finished || stage !== 'racing') return;
      const place = places.get(seat.player.id) ?? 1;
      const lap = race.lapOf(seat.kart);
      const wrong = race.wrongWay(seat.kart);
      const missed = seat.kart.missed;
      const told = seat.told;
      if (!force && told.place === place && told.lap === lap && told.wrong === wrong && told.missed === missed) return;
      if (missed && !told.missed) ctx.controller.buzz(seat.player, 'hit');
      seat.told = { ...told, place, lap, wrong, missed };
      const status = statusFor(seat, place);
      ctx.controller.patch(seat.player, 'state', { place, text: status.text ?? null, tone: status.tone ?? null });
    };
    const tellBoosts = (seat: Seat): void => {
      if (seat.kart.finished || stage !== 'racing' || seat.told.boosts === seat.kart.boosts) return;
      seat.told.boosts = seat.kart.boosts;
      const b = boostButton(seat.kart);
      ctx.controller.patch(seat.player, 'boost', { pips: b.pips, disabled: b.disabled });
    };

    // --- The score strip: everyone in race order, with their lap (or place, once home) ---

    const showStrip = (force = false): void => {
      const order = race.standings();
      const entries = order
        .map((kart) => seats.get(kart.id))
        .filter((s): s is Seat => !!s)
        .map((s) => ({ playerId: s.player.id, value: s.kart.finished ? ordinal(s.kart.place) : `${race.lapOf(s.kart)}/${laps}` }));
      const key = entries.map((e) => `${e.playerId}:${e.value}`).join(' ');
      if (!force && key === stripKey) return;
      stripKey = key;
      ctx.hud.scores(entries);
    };

    // --- The end ---

    const finishRace = (timeUp: boolean): void => {
      if (stage !== 'racing') return;
      stage = 'ending';
      ctx.hud.timer(null);
      // Finishers by place; the rest by how far they got, level progress sharing a place.
      const order = race.standings();
      const placements: PlayerId[][] = [];
      let last = Number.NaN;
      for (const kart of order) {
        const p = race.progress(kart);
        if (p === last) placements[placements.length - 1]!.push(kart.id);
        else placements.push([kart.id]);
        last = p;
      }
      placements.forEach((group, i) => {
        const place = placements.slice(0, i).reduce((n, g) => n + g.length, 0) + 1;
        for (const id of group) {
          const seat = seats.get(id);
          if (!seat || seat.kart.finished) continue;
          seat.place = place;
          ctx.controller.set(seat.player, timeScreen(place));
          ctx.controller.buzz(seat.player, 'lose');
        }
      });
      if (timeUp) announce('Time', { tone: 'warn' });
      ctx.audio.sfx('round-end');
      showStrip(true);
      // Saved before the pause: a refresh now goes straight to these results.
      const over = { placements, awards: awardsFor(order) };
      result = over;
      save();
      ctx.time.after(END_PAUSE_MS, () => {
        if (dead) return;
        stage = 'over';
        ctx.end(over);
      });
    };

    const awardsFor = (order: Kart[]): Award[] => {
      const awards: Award[] = [];
      const timed = order.filter((k) => k.bestLapMs > 0).sort((a, b) => a.bestLapMs - b.bestLapMs);
      const fastest = timed[0];
      if (fastest) awards.push({ playerId: fastest.id, title: 'Fastest lap', value: `${(fastest.bestLapMs / 1000).toFixed(1)}s` });
      if (order.length > 1) {
        const bumper = order.slice().sort((a, b) => b.bumps - a.bumps)[0];
        if (bumper && bumper.bumps > 0) awards.push({ playerId: bumper.id, title: 'Most bumps', value: String(bumper.bumps) });
      }
      const booster = order.slice().sort((a, b) => b.boostsUsed - a.boostsUsed)[0];
      if (booster && booster.boostsUsed > 0) awards.push({ playerId: booster.id, title: 'Most boosts', value: String(booster.boostsUsed) });
      return awards;
    };

    const checkEnd = (): void => {
      if (stage !== 'racing' || !started) return;
      const now = raceNow();
      const karts = [...race.karts.values()];
      if (karts.length > 0 && karts.every((k) => k.finished)) {
        finishRace(false);
        return;
      }
      // The clock: from the first finish, or near the time limit, whichever ends sooner.
      const graceEnd = firstFinishMs >= 0 ? firstFinishMs + GRACE_MS : Infinity;
      const end = Math.min(graceEnd, limitMs);
      if (now >= end) {
        finishRace(true);
        return;
      }
      if (!clockShown && (graceEnd < Infinity || now >= limitMs - LIMIT_WARN_MS)) {
        clockShown = true;
        const total = graceEnd < limitMs ? GRACE_MS : LIMIT_WARN_MS;
        ctx.hud.timer({ endsAt: onGameClock(end), totalMs: total });
      }
    };

    // --- Input and players ---

    ctx.input.on('boost', 'down', (player) => {
      const seat = seats.get(player.id);
      if (!seat || !started || stage !== 'racing') return;
      if (race.useBoost(seat.kart, raceNow())) tellBoosts(seat);
    });

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      race.removeKart(player.id);
      showStrip(true);
      checkEnd();
    });

    // The place each player got, when the race was already over before a refresh.
    const resultPlace = (id: PlayerId): number => {
      const groups = result?.placements ?? [];
      const i = groups.findIndex((g) => g.includes(id));
      return i < 0 ? 0 : groups.slice(0, i).reduce((n, g) => n + g.length, 0) + 1;
    };
    for (const seat of seats.values()) {
      const places = race.places();
      const place = places.get(seat.player.id) ?? 1;
      seat.told = { place, lap: race.lapOf(seat.kart), wrong: false, missed: false, boosts: seat.kart.boosts };
      if (seat.kart.finished) ctx.controller.set(seat.player, finishScreen(seat.kart.place));
      else if (result) {
        seat.place = resultPlace(seat.player.id) || place;
        ctx.controller.set(seat.player, timeScreen(seat.place));
      } else ctx.controller.set(seat.player, driveScreen(seat, place));
    }

    // --- Drawing ---

    /** Each kart and how it should look, sorted so nearer the bottom of the view draws last. */
    const expressionOf = (seat: Seat): 'asleep' | 'happy' | 'hit' | 'idle' | 'cheer' => {
      const k = seat.kart;
      if (!seat.player.connected) return 'asleep';
      if (k.finished) return k.place === 1 ? 'cheer' : 'happy';
      if (Math.abs(k.wobble) > 0.12) return 'hit';
      if (race.boosting(k, raceNow())) return 'happy';
      return 'idle';
    };

    /**
     * Draws the race through one camera into `viewport`: the track and karts in
     * the world, then drivers, name tags and badges upright on the stage.
     */
    const drawWorld = (
      g: CanvasRenderingContext2D,
      cam: Camera,
      viewport: Rect,
      o: { scale: number; focus: Seat | null; badges: boolean; tagScale: number },
    ): void => {
      const t = ctx.theme;
      const now = raceNow();
      const list = sorted();
      withCamera(g, cam, viewport, () => {
        drawTrack(g, t, track, visibleWorld(cam, viewport), cam.zoom);
        for (const pad of track.pads) drawPad(g, t, pad, now);
        for (const box of race.boxes) drawBox(g, t, box, now);
        // A gate someone missed, across the road in their colour, until they go back for it.
        for (const seat of list) {
          if (seat.kart.missed && !seat.kart.finished && (!o.focus || o.focus === seat)) drawMissedGate(g, t, track, race.nextGate(seat.kart), seat.player.color, now);
        }
        for (const seat of list) {
          const k = seat.kart;
          drawKart(
            g,
            t,
            { x: k.x, y: k.y, heading: k.heading + k.wobble, color: seat.player.color, scale: o.scale, steer: k.controls.steer, boosting: race.boosting(k, now), rolled: k.rolled, alpha: k.finished && stage === 'racing' ? 0.75 : 1 },
            now,
          );
        }
      });
      // Drivers sit upright in their seats, nearest the bottom drawn last.
      const size = 52 * o.scale * cam.zoom;
      const placed = list
        .map((seat) => {
          const k = seat.kart;
          const at = worldToStage(cam, viewport, { x: k.x + Math.cos(k.heading) * SEAT * o.scale, y: k.y + Math.sin(k.heading) * SEAT * o.scale });
          return { seat, x: at.x, y: at.y - size * 0.22 };
        })
        .sort((a, b) => a.y - b.y);
      g.save();
      g.beginPath();
      g.rect(viewport.x, viewport.y, viewport.w, viewport.h);
      g.clip();
      const avatar = ({ seat, x, y }: (typeof placed)[number]): void =>
        ctx.drawAvatar(g, seat.player, x, y, size, { expression: expressionOf(seat), ring: true, alpha: seat.kart.finished && stage === 'racing' ? 0.8 : 1 });
      for (const p of placed) if (p.seat !== o.focus) avatar(p);
      const places = race.places();
      for (const { seat, x, y } of placed) {
        if (seat === o.focus) continue;
        const tagY = y - size * 0.78;
        ctx.hud.nameTag(g, seat.player, x, tagY, { scale: o.tagScale });
        if (o.badges) {
          // The place, just left of the name tag (which is as wide as the shared tag draws it).
          g.font = font(t, 28 * o.tagScale);
          const r = 24 * o.tagScale;
          const half = (g.measureText(seat.player.name).width + 28 * o.tagScale * 1.1) / 2;
          drawPlaceBadge(g, t, x - half - r + 2, tagY, seat.kart.finished ? seat.kart.place : (places.get(seat.player.id) ?? 1), r);
        }
      }
      // A kart that missed a gate: "Missed" on the gate in its colour, and an arrow from the kart back to it.
      for (const { seat, x, y } of placed) {
        const k = seat.kart;
        if (!k.missed || k.finished || stage !== 'racing' || (o.focus && o.focus !== seat)) continue;
        const gate = race.nextGate(k);
        const at = worldToStage(cam, viewport, { x: gate.x, y: gate.y });
        const color = seat.player.color;
        // "Missed" just off the end of the gate (whichever end is nearer the middle of the view), clear of the mark.
        const out = track.halfWidth + 120;
        const ends = [1, -1].map((d) => worldToStage(cam, viewport, { x: gate.x + gate.ty * out * d, y: gate.y - gate.tx * out * d }));
        const mid = { x: viewport.x + viewport.w / 2, y: viewport.y + viewport.h / 2 };
        const label = ends.sort((a, b) => Math.hypot(a.x - mid.x, a.y - mid.y) - Math.hypot(b.x - mid.x, b.y - mid.y))[0]!;
        if (label.x > viewport.x + 80 && label.x < viewport.x + viewport.w - 80 && label.y > viewport.y + 30 && label.y < viewport.y + viewport.h - 30) {
          drawPill(g, t, 'Missed', label.x, label.y - 22, { size: 40, fill: color.base, ink: color.on, edge: color.dark, align: 'center' });
        }
        const angle = Math.atan2(at.y - y, at.x - x);
        const reach = o.focus ? 110 : size * 1.3;
        const ax = clamp(x + Math.cos(angle) * reach, viewport.x + 50, viewport.x + viewport.w - 50);
        const ay = clamp(y + Math.sin(angle) * reach, viewport.y + 50, viewport.y + viewport.h - 50);
        drawArrow(g, t, ax, ay, angle, o.focus ? 60 : Math.max(48, size * 0.95), color.base, now);
      }
      // A view's own driver is never hidden behind someone else's name.
      const own = placed.find((p) => p.seat === o.focus);
      if (own) avatar(own);
      g.restore();
    };

    /** The whole track on the stage, framed in `view` (the world still fills the screen round it). */
    const drawWhole = (g: CanvasRenderingContext2D, view: Rect): void => {
      const t = ctx.theme;
      const cam = wholeCamera(track, view);
      // Draw on the whole stage, with the track still centred in `view`.
      const stageView = { x: 0, y: 0, w: STAGE_WIDTH, h: STAGE_HEIGHT };
      const full = { ...cam, x: cam.x - (view.x + view.w / 2 - STAGE_WIDTH / 2) / cam.zoom, y: cam.y - (view.y + view.h / 2 - STAGE_HEIGHT / 2) / cam.zoom };
      const scale = Math.max(1, WHOLE_KART_PX / (62 * cam.zoom));
      // Name tags as large as there is room for: bigger with fewer karts.
      drawWorld(g, full, stageView, { scale, focus: null, badges: seats.size > 1, tagScale: seats.size <= 5 ? 0.86 : 0.74 });
      // One kart alone: its lap, in the corner away from the sound button.
      if (seats.size === 1) {
        const seat = [...seats.values()][0]!;
        if (!seat.kart.finished) {
          const warn = seat.kart.missed || race.wrongWay(seat.kart);
          const label = seat.kart.missed ? 'Missed' : race.wrongWay(seat.kart) ? 'Wrong way' : `Lap ${race.lapOf(seat.kart)}/${laps}`;
          drawPill(g, t, label, ctx.stage.safe.x, ctx.stage.safe.y + ctx.stage.safe.h - 64, {
            size: 40,
            fill: warn ? t.warn : t['world-item'],
            ink: t.outline,
            edge: t.outline,
          });
        }
      }
      // News, in the quietest part of the picture (the banner's place is over the start line).
      if (notice) {
        const age = ctx.time.now() - notice.at;
        if (age > NOTICE_MS) notice = null;
        else {
          const spot = worldToStage(full, stageView, quietSpot(track));
          const pop = age < 220 ? 0.7 + 0.3 * (age / 220) : 1;
          g.save();
          g.globalAlpha = age > NOTICE_MS - 300 ? Math.max(0, (NOTICE_MS - age) / 300) : 1;
          g.translate(spot.x, spot.y);
          g.scale(pop, pop);
          const p = notice.player;
          drawPill(g, t, notice.text, 0, -42, {
            size: 60,
            fill: p ? p.color.base : notice.tone === 'good' ? t.good : t.warn,
            ink: p ? p.color.on : t.outline,
            edge: p ? p.color.dark : t.outline,
            align: 'center',
          });
          g.restore();
        }
      }
    };

    /** One kart's view in split screen: its camera, then its place and lap in the corner. */
    const drawSplitView = (g: CanvasRenderingContext2D, seat: Seat, view: Rect, places: Map<string, number>): void => {
      const t = ctx.theme;
      seat.camera ??= chaseCamera(seat.kart, view);
      g.fillStyle = t['world-bg'];
      g.fillRect(view.x, view.y, view.w, view.h);
      drawWorld(g, seat.camera, view, { scale: 1, focus: seat, badges: false, tagScale: 0.84 });
      const k = seat.kart;
      // Its place and lap in the top corner on the TV's outer side, clear of the minimap and inside the safe area.
      const safe = ctx.stage.safe;
      const top = view.y + 18;
      const place = k.finished ? k.place : (places.get(seat.player.id) ?? 1);
      const placeText = ordinal(place);
      const lapText = `Lap ${race.lapOf(k)}/${laps}`;
      const placeW = pillWidth(g, t, placeText, 52, 22);
      const lapW = k.finished ? 0 : pillWidth(g, t, lapText, 36) + 14;
      // Boosts carried: a bolt each, after the lap.
      const held = k.finished ? 0 : k.boosts;
      const heldW = held > 0 ? 14 + held * 30 : 0;
      const onRight = view.x + view.w / 2 > STAGE_WIDTH / 2;
      const right = Math.min(view.x + view.w - 20, safe.x + safe.w, top < CLOCK_BOTTOM ? CLOCK_LEFT - 12 : Infinity);
      const left = onRight ? right - (46 + placeW + lapW + heldW) : Math.max(view.x + 20, safe.x);
      drawPill(g, t, placeText, left + 46, top, { size: 52, fill: seat.player.color.base, ink: seat.player.color.on, edge: seat.player.color.dark, padX: 22 });
      ctx.drawAvatar(g, seat.player, left + 34, top + 36, 64, { expression: expressionOf(seat) });
      if (!k.finished) drawPill(g, t, lapText, left + 46 + placeW + 14, top + 10, { size: 36, fill: t['world-item'], ink: t.outline, edge: t.outline });
      if (held > 0) drawBoostsHeld(g, t, left + 46 + placeW + lapW + 14 + held * 15, top + 37, held, 13);
      // Big news in the middle of the view.
      const cx = view.x + view.w / 2;
      const cy = view.y + view.h * 0.36;
      if (k.finished) {
        drawPill(g, t, 'Finished', cx, cy - 40, { size: 64, fill: t['world-item'], ink: t.outline, edge: t.outline, align: 'center' });
      } else if (k.missed && stage === 'racing') {
        drawPill(g, t, 'Missed', cx, cy - 40, { size: 56, fill: t.warn, ink: t.outline, edge: t.outline, align: 'center' });
      } else if (race.wrongWay(k) && stage === 'racing') {
        drawPill(g, t, 'Wrong way', cx, cy - 40, { size: 56, fill: t.warn, ink: t.outline, edge: t.outline, align: 'center' });
      }
      // A frame in the player's colour, so each view is plainly theirs.
      g.lineWidth = 8;
      g.strokeStyle = seat.player.color.base;
      g.strokeRect(view.x + 4, view.y + 4, view.w - 8, view.h - 8);
    };

    let layout: Layout = layoutFor(seats.size, track, field);

    const instance: GameInstance & { readonly race: Race; readonly notices: readonly string[] } = {
      /** The race itself, for tests and development tools. Not part of the SDK. */
      race,
      /** News shown in the whole-track view (in split screen it is the HUD's banner), oldest first. For tests. */
      notices,

      start() {
        started = true;
        goAt = ctx.time.now();
        if (result) {
          // The host refreshed after the race was over: on to the results it had, nothing raced again.
          showStrip(true);
          stage = 'over';
          ctx.end(result);
          return;
        }
        save();
        ctx.time.every(SAVE_EVERY_MS, () => {
          if (stage === 'racing') save();
        });
        showStrip(true);
        if (firstFinishMs >= 0 || raceNow() >= limitMs - LIMIT_WARN_MS) checkEnd();
      },

      update(dt) {
        if (stage === 'over') return;
        // The game clock has already moved on for this step.
        const now = raceNow();
        for (const seat of seats.values()) {
          const k = seat.kart;
          if (stage === 'racing' && !k.finished) {
            const p = seat.player;
            k.controls.steer = clamp(ctx.input.axis(p, 'steer').x, -1, 1);
            k.controls.go = ctx.input.held(p, 'go');
            k.controls.brake = ctx.input.held(p, 'brake');
          } else {
            k.controls = { steer: 0, go: false, brake: false };
          }
        }
        race.step(dt, now);
        layout = layoutFor(seats.size, track, field);
        if (layout.mode === 'split') {
          sorted().forEach((seat, i) => {
            const view = layout.views[i];
            if (!view) return;
            if (seat.camera) followChase(seat.camera, seat.kart, view, dt);
            else seat.camera = chaseCamera(seat.kart, view);
          });
        }
        if (stage !== 'racing') return;
        if (now - lastPhones >= PHONE_EVERY_MS) {
          lastPhones = now;
          const places = race.places();
          for (const seat of seats.values()) tellPhone(seat, false, places);
        }
        if (now - lastStrip >= STRIP_EVERY_MS) {
          lastStrip = now;
          showStrip();
        }
        checkEnd();
      },

      render(g) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        layout = layoutFor(seats.size, track, field);
        if (layout.mode === 'whole') {
          drawWhole(g, layout.views[0]!);
          return;
        }
        const places = race.places();
        sorted().forEach((seat, i) => {
          const view = layout.views[i];
          if (view) drawSplitView(g, seat, view, places);
        });
        if (layout.minimap) {
          const leader = race.standings()[0];
          drawMinimap(
            g,
            t,
            track,
            layout.minimap,
            sorted().map((s) => ({ x: s.kart.x, y: s.kart.y, color: s.player.color, lead: s.kart === leader, dim: s.kart.finished })),
          );
        }
      },

      destroy() {
        dead = true;
        seats.clear();
      },
    };
    return instance;
  },
});

// Paint Grab (PLAN 6.11): everyone runs around one floor leaving paint in their
// own colour, and painting over someone else's colour steals that floor. Dash is
// a short burst on a cooldown, and dashing into someone stuns them for a moment.
// Now and then a splat drops in: whoever takes it paints a big circle round it.
// Three rounds of a minute; each round gives points by place (3, 2, 1), and most
// points wins. The floor grows with the player count.
//
// On the TV: the whole floor, each colour's share live in a bar under the score
// strip, a big countdown for the last ten seconds (the bar is covered then), and
// the bar revealed big at the end of each round.
//
// The rules live in rules.ts and the drawing in art.ts; this file deals with the
// platform: phones, the HUD, rounds, checkpoints. Each round starts from a
// checkpoint, so a host refresh replays the round with the earlier points kept.
// A player who leaves is gone at once, and their paint fades off the floor.

import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ControllerScreen, MessageScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Player } from '../../sdk/types.ts';
import { DRAWN, NAME_TAG_HEIGHT, PaintLayer, TAG_LIFT, drawCountdown, drawDizzy, drawFrame, drawPickup, drawReveal, drawShareBar, drawSplatBurst, layoutFor, tagScale } from './art.ts';
import type { BarEntry, Podium } from './art.ts';
import { manifest } from './manifest.ts';
import { DASH_COOLDOWN_MS, DASH_GRACE_MS, PICKUP_LIFE_MS, ROUND_POINTS, World, arenaSize, rankGame, rankRound, spawnSpots } from './rules.ts';
import type { Painter, RoundResult, RuleEvents } from './rules.ts';

export interface Saved {
  /** The round to play next, from 1. Past the last round: the game is over. */
  round: number;
  /** How many players the floor was sized for, so a refresh brings back the same floor. */
  size: number;
  /** Points from the rounds played, by player id. */
  points: Record<PlayerId, number>;
  /** Floor held at the ends of rounds, added up: splits equal points. */
  floor: Record<PlayerId, number>;
  /** Cells taken from other players, each counted once a round, added up over the rounds: for the award. */
  stolen: Record<PlayerId, number>;
  /** Each player's biggest splat, in cells, for the award. */
  splat: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Milliseconds.
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
export const ROUND_MS = 60_000;
/** The big countdown, with the share bar covered, for the last this-many ms. */
export const FINAL_MS = 10_000;
/** From the whistle to the reveal starting. */
const HUSH_MS = 700;
/** The reveal's bar filling, then the scorers popping up. */
const SWEEP_MS = 1500;
const PODIUM_MS = 700;
/** From the whistle to the next round's card (or the results). */
const BREAK_MS = 6200;
/** The most points anyone can have: how wide the score strip's numbers get. */
const MOST_POINTS = ROUNDS * Math.max(...ROUND_POINTS);

interface Seat {
  player: Player;
  /** On the floor: the player's index + 1. Never changes. */
  seat: number;
  painter: Painter | null;
  points: number;
  floor: number;
  stolen: number;
  splat: number;
  /** This round's result, once it is over. */
  result: RoundResult | null;
  /** The share the bar shows, easing towards the real one. */
  barShare: number;
  /** Whether the phone's Dash is locked (disabled, while stunned) now, as last sent. */
  locked: boolean;
}

type Stage = 'playing' | 'reveal' | 'over';

/** A share as a whole percentage, never shown as 0% when there is some. */
const percent = (share: number): string => `${Math.max(share > 0 ? 1 : 0, Math.round(share * 100))}%`;

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const size = resume?.size ?? ctx.players.length;
    const { cols, rows } = arenaSize(size);
    // Worked out once from the players the floor was sized for, so nothing moves mid-game.
    const layout = layoutFor(cols, rows, size, String(MOST_POINTS).length);
    const { view } = layout;
    let round = resume?.round ?? 1;
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        seat: player.index + 1,
        painter: null,
        points: resume?.points[player.id] ?? 0,
        floor: resume?.floor[player.id] ?? 0,
        stolen: resume?.stolen[player.id] ?? 0,
        splat: resume?.splat[player.id] ?? 0,
        result: null,
        barShare: 0,
        locked: false,
      });
    }
    /** Each seat's colour, kept after a player leaves so their paint can fade in it. */
    const colors: (PlayerColor | undefined)[] = [];
    for (const s of seats.values()) colors[s.seat] = s.player.color;

    let world: World | null = null;
    /** True between building a round's world and starting it: round one is built in `create`, for the countdown's frame. */
    let prepared = false;
    let stage: Stage = 'playing';
    let roundEnd = 0;
    let lastTick = 0;
    let whistleAt = 0;
    let shownAt = 0;
    let bursts: { x: number; y: number; at: number; color: PlayerColor; radius: number }[] = [];
    let dead = false;
    const layer = new PaintLayer((w, h) => {
      const doc = (ctx.stage.canvas as Partial<HTMLCanvasElement>).ownerDocument;
      if (!doc) return null;
      const canvas = doc.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      return canvas;
    });

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const note = (s: Seat): { color: number } => ({ color: colorIndex(s.player.color.id) });
    const seatOf = (p: Painter): Seat | undefined => seats.get(p.id);
    const saved = (): Saved => {
      const each = (key: 'points' | 'floor' | 'stolen' | 'splat'): Record<PlayerId, number> => Object.fromEntries(sorted().map((s) => [s.player.id, s[key]]));
      return { round, size, points: each('points'), floor: each('floor'), stolen: each('stolen'), splat: each('splat') };
    };

    // --- Phones ---

    const playScreen = (s: Seat): ControllerScreen => ({
      template: 'gamepad',
      left: { type: 'joystick', id: 'move' },
      right: [{ type: 'button', id: 'dash', label: 'Dash', icon: 'dash', cooldownMs: DASH_COOLDOWN_MS }],
      status: { type: 'status', id: 'state', score: s.points },
    });
    const waitScreen = (): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', icon: 'clock', title: 'Time up', busy: true },
    });
    const resultScreen = (s: Seat): MessageScreen => {
      const r = s.result;
      if (!r) return { template: 'message', status: { type: 'status', id: 'state', score: s.points } };
      const text = percent(r.cells / (cols * rows));
      return {
        template: 'message',
        status:
          r.place === 1 && r.cells > 0
            ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', text, score: s.points, tone: 'good' }
            : { type: 'status', id: 'state', place: r.place, text, score: s.points },
      };
    };

    const showScores = (): void => {
      const ranked = sorted().sort((a, b) => b.points - a.points || a.player.index - b.player.index);
      ctx.hud.scores(ranked.map((s) => ({ playerId: s.player.id, value: s.points })));
    };

    // --- What the rules report ---

    const events: RuleEvents = {
      dash(p) {
        const s = seatOf(p);
        if (!s) return;
        ctx.audio.sfx('boost', { ...note(s), gain: 0.55 });
        coolDash(s);
      },
      stun(victim, by) {
        const s = seatOf(victim);
        const hitter = seatOf(by);
        if (s) {
          ctx.audio.sfx('hit', note(s));
          ctx.controller.buzz(s.player, 'hit');
          ctx.controller.patch(s.player, 'state', { title: 'Stunned', tone: 'bad' });
          syncDash(s);
        }
        if (hitter) ctx.controller.buzz(hitter.player, 'tap');
      },
      recover(p) {
        const s = seatOf(p);
        if (!s || stage !== 'playing') return;
        ctx.controller.patch(s.player, 'state', { title: null, tone: null });
        syncDash(s);
      },
      pickupShown() {
        ctx.audio.sfx('bounce', { gain: 0.6 });
      },
      pickupTaken(p, pickup) {
        const s = seatOf(p);
        if (!s || !world) return;
        ctx.audio.sfx('explode', { ...note(s), gain: 0.8 });
        ctx.controller.buzz(s.player, 'win');
        bursts.push({ x: pickup.x, y: pickup.y, at: ctx.time.now(), color: s.player.color, radius: world.splatRadius });
      },
      splat(p, cells) {
        const s = seatOf(p);
        if (s) s.splat = Math.max(s.splat, cells);
      },
    };

    /** Dash is locked on the phone while its player is stunned. */
    function syncDash(s: Seat): void {
      if (stage !== 'playing' || !world || !s.painter) return;
      const lock = world.stunned(s.painter, ctx.time.now());
      if (lock === s.locked) return;
      s.locked = lock;
      ctx.controller.patch(s.player, 'dash', { disabled: lock ? true : null });
    }

    /**
     * Tells the phone when Dash is really ready, on the server clock, ending a
     * little after the host would take a press. The phone draws its own ring the
     * moment it is pressed; this one survives what that loses: a phone that comes
     * back or reloads gets it with its screen, and phones hold it still through a
     * pause, as the game clock stands still.
     */
    function coolDash(s: Seat): void {
      if (stage !== 'playing' || !s.painter) return;
      const left = s.painter.readyAt - ctx.time.now();
      if (left > 0) ctx.controller.patch(s.player, 'dash', { cooldownUntil: Math.round(ctx.time.serverNow() + left + DASH_GRACE_MS) });
    }

    // --- Rounds ---

    /** A fresh floor, everyone on a start spot (a different one each round). */
    const setUpRound = (): void => {
      world = new World(cols, rows, ctx.random.fork(), events, ctx.time.now(), size);
      const list = sorted();
      const spots = ctx.random.shuffle(spawnSpots(cols, rows, list.length));
      list.forEach((s, i) => {
        s.painter = world!.add(s.player.id, s.seat, spots[i]!.x, spots[i]!.y);
        s.result = null;
        s.barShare = 0;
      });
      bursts = [];
      prepared = true;
    };

    const beginRound = (): void => {
      if (!prepared) setUpRound();
      prepared = false;
      stage = 'playing';
      roundEnd = ctx.time.now() + ROUND_MS;
      lastTick = 0;
      ctx.checkpoint(saved());
      for (const s of seats.values()) {
        ctx.controller.set(s.player, playScreen(s));
        s.locked = false;
      }
      ctx.hud.timer({ endsAt: roundEnd, totalMs: ROUND_MS });
      if (round > 1) ctx.audio.music('action');
      showScores();
    };

    /** Time is up: everything stops, the points are counted and saved, and the reveal plays. */
    const endRound = (): void => {
      if (stage !== 'playing' || !world) return;
      stage = 'reveal';
      world.frozen = true;
      whistleAt = ctx.time.now();
      // The scorers pop up only once this round's reveal has filled.
      shownAt = 0;
      const results = rankRound(sorted().map((s) => ({ id: s.player.id, cells: world!.floor.counts[s.seat]! })));
      for (const r of results) {
        const s = seats.get(r.id)!;
        s.result = r;
        s.points += r.points;
        s.floor += r.cells;
        s.stolen += s.painter?.stolen ?? 0;
      }
      // Saved straight away, so a refresh during the reveal goes on to the next round.
      round += 1;
      ctx.checkpoint(saved());
      ctx.hud.timer(null);
      ctx.audio.sfx('timer-end');
      for (const s of seats.values()) ctx.controller.set(s.player, waitScreen());

      ctx.time.after(HUSH_MS, () => {
        if (dead || stage !== 'reveal') return;
        ctx.audio.sfx('reveal');
      });
      ctx.time.after(HUSH_MS + SWEEP_MS, () => {
        if (dead || stage !== 'reveal') return;
        shownAt = ctx.time.now();
        const winners = sorted().filter((s) => s.result?.place === 1 && s.result.cells > 0);
        for (const s of seats.values()) {
          ctx.controller.set(s.player, resultScreen(s));
          ctx.controller.buzz(s.player, winners.includes(s) ? 'win' : 'tap');
        }
        if (winners.length === 1) {
          const w = winners[0]!;
          ctx.hud.banner(`${w.player.name} wins`, { player: w.player, tone: 'good' });
          ctx.audio.sfx('win', note(w));
        } else {
          ctx.hud.banner(winners.length > 1 ? 'Shared win' : 'Draw', { tone: 'good' });
          ctx.audio.sfx('round-end');
        }
        showScores();
      });
      ctx.time.after(BREAK_MS, () => {
        if (dead || stage !== 'reveal') return;
        if (round > ROUNDS || seats.size < 2) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`).then(() => {
          if (!dead && stage === 'reveal') beginRound();
        });
      });
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const list = sorted();
      const placements = rankGame(list.map((s) => ({ id: s.player.id, points: s.points, floor: s.floor })));
      const best = (key: 'stolen' | 'splat'): Seat | undefined => list.slice().sort((a, b) => b[key] - a[key] || a.player.index - b.player.index)[0];
      const awards = [];
      const thief = best('stolen');
      // Shown as the floor stolen in an average round: each cell counts once a round, so never past 100%.
      const played = Math.max(1, Math.min(round - 1, ROUNDS));
      if (thief && thief.stolen > 0) awards.push({ playerId: thief.player.id, title: 'Most floor stolen', value: percent(thief.stolen / (played * cols * rows)) });
      const splatter = best('splat');
      if (splatter && splatter.splat > 0) awards.push({ playerId: splatter.player.id, title: 'Biggest splat', value: percent(splatter.splat / (cols * rows)) });
      ctx.end({ placements, awards });
    };

    // --- Input and players ---

    ctx.input.on('dash', 'down', (player) => {
      const p = seats.get(player.id)?.painter;
      if (!p || !world || stage !== 'playing') return;
      world.dash(p, ctx.time.now());
    });

    // A phone that comes back gets its screen again, and with it a fresh Dash cooldown.
    ctx.on('playerReconnected', (player) => {
      const s = seats.get(player.id);
      if (s) coolDash(s);
    });

    ctx.on('playerLeft', (player) => {
      const s = seats.get(player.id);
      if (!s) return;
      seats.delete(player.id);
      world?.remove(player.id);
      showScores();
    });

    // The countdown's frame shows the floor and everyone on their start spots.
    if (round <= ROUNDS) setUpRound();

    // --- Drawing helpers ---

    const toX = (x: number): number => view.x + x * view.zoom;
    const toY = (y: number): number => view.y + y * view.zoom;

    /**
     * Each colour's share, biggest first, as the bar shows it now. Only the
     * widths ease; the order follows them, so segments never overlap and two
     * colours swap places at the moment they are the same width.
     */
    const barEntries = (g: CanvasRenderingContext2D): BarEntry[] => {
      let from = 0;
      return sorted()
        .filter((s) => s.barShare > 0.0005)
        .sort((a, b) => b.barShare - a.barShare || a.player.index - b.player.index)
        .map((s) => {
          const entry = { color: s.player.color, from, share: s.barShare, face: (x: number, y: number, size: number) => ctx.drawAvatar(g, s.player, x, y, size) };
          from += s.barShare;
          return entry;
        });
    };

    return {
      start() {
        if (round > ROUNDS) {
          // Refreshed during the last reveal: the game was already decided.
          finishGame();
          return;
        }
        beginRound();
      },

      paused(on) {
        // Phones held their Dash rings through the pause; a fresh one keeps the saved screens right too.
        if (!on) for (const s of seats.values()) coolDash(s);
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        if (stage === 'playing') {
          for (const s of seats.values()) {
            if (!s.painter) continue;
            const stick = ctx.input.axis(s.player, 'move');
            world.steer(s.painter, stick.x, stick.y);
          }
        }
        world.step(dt, now);
        for (const s of seats.values()) syncDash(s);

        // The share bar eases towards the real shares.
        const rate = Math.min(1, dt * 9);
        for (const s of seats.values()) s.barShare += (world.floor.share(s.seat) - s.barShare) * rate;

        if (stage !== 'playing') return;
        const left = roundEnd - now;
        if (left <= FINAL_MS) {
          const second = Math.ceil(left / 1000);
          if (second !== lastTick && second > 0) {
            if (lastTick === 0) ctx.audio.music('tense');
            lastTick = second;
            ctx.audio.sfx('tick', { gain: second <= 3 ? 1 : 0.7 });
          }
        }
        if (left <= 0) endRound();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        drawFrame(g, t, view);
        if (!world) return;
        layer.draw(g, world.floor, colors, t, view);

        const z = view.zoom;
        if (world.pickup) {
          const age = now - world.pickup.born;
          drawPickup(g, t, toX(world.pickup.x), toY(world.pickup.y), z * 2.2, age, PICKUP_LIFE_MS - age);
        }
        bursts = bursts.filter((b) => now - b.at < 600);
        for (const b of bursts) drawSplatBurst(g, t, toX(b.x), toY(b.y), b.radius * z, b.color, now - b.at);

        const list = sorted().filter((s) => s.painter);
        const order = list.slice().sort((a, b) => a.painter!.y - b.painter!.y);
        const size = DRAWN * z;
        for (const s of order) {
          const p = s.painter!;
          const x = toX(p.x);
          const y = toY(p.y);
          g.beginPath();
          g.ellipse(x, y + size * 0.4, size * 0.34, size * 0.11, 0, 0, Math.PI * 2);
          g.fillStyle = t['world-shadow'];
          g.fill();
        }
        for (const s of order) {
          const p = s.painter!;
          const x = toX(p.x);
          const y = toY(p.y);
          const stunned = world.stunned(p, now);
          const dashing = world.dashing(p, now);
          if (dashing) {
            // A streak of ghosts behind a dash.
            for (let i = 3; i >= 1; i--) {
              g.beginPath();
              g.arc(x - p.dashX * i * z * 0.9, y - p.dashY * i * z * 0.9, size * (0.36 - i * 0.05), 0, Math.PI * 2);
              g.fillStyle = s.player.color.light;
              g.globalAlpha = 0.55 - i * 0.12;
              g.fill();
            }
            g.globalAlpha = 1;
          }
          const step = p.pace > 0.1 && !stunned ? Math.sin(now / 75 + s.seat) : 0;
          const winner = stage === 'reveal' && shownAt > 0 && s.result?.place === 1;
          // Safe from stuns for a while after waking: drawn see-through, pulsing.
          const guarded = !stunned && now < p.guardUntil && stage === 'playing';
          ctx.drawAvatar(g, s.player, x, y - Math.abs(step) * size * 0.06, size, {
            alpha: guarded ? 0.6 + 0.25 * Math.cos(now / 90) : 1,
            expression: !s.player.connected ? 'asleep' : stunned ? 'hit' : winner || dashing ? 'happy' : 'idle',
            flip: p.dirX < 0,
            rotation: stunned ? Math.sin(now / 70) * 0.28 : dashing ? p.dashX * 0.22 : step * 0.06,
            scaleX: dashing ? 1.12 : 1 - Math.abs(step) * 0.04,
            scaleY: dashing ? 0.9 : 1 + Math.abs(step) * 0.05,
          });
          if (stunned) drawDizzy(g, t, x, y - size * 0.55, size, now);
        }
        // Names last, so a crowd never hides whose avatar is whose. Each sits over its
        // own avatar: the layout leaves room for it at the top wall, clear of the share bar.
        const tag = tagScale(z);
        const highest = layout.top + (NAME_TAG_HEIGHT * tag) / 2;
        for (const s of order) {
          const p = s.painter!;
          ctx.hud.nameTag(g, s.player, toX(p.x), Math.max(highest, toY(p.y) - size * TAG_LIFT), { scale: tag });
        }

        // The share bar: live, covered for the final seconds, and back once the reveal has filled.
        const hidden = (stage === 'playing' && roundEnd > 0 && roundEnd - now <= FINAL_MS) || (stage === 'reveal' && now < whistleAt + HUSH_MS + SWEEP_MS);
        drawShareBar(g, t, layout.bar, barEntries(g), hidden, now);

        if (stage === 'playing') {
          const left = roundEnd - now;
          if (left <= FINAL_MS && left > 0) drawCountdown(g, t, view, Math.ceil(left / 1000), 1 - (left / 1000 - Math.floor(left / 1000) || 1));
        } else if (stage === 'reveal') {
          const since = now - whistleAt - HUSH_MS;
          if (since > -HUSH_MS * 0.5) {
            const total = cols * rows;
            const reveal = sorted()
              .filter((s) => s.result && s.result.cells > 0)
              .sort((a, b) => b.result!.cells - a.result!.cells || a.player.index - b.player.index)
              .map((s) => ({ color: s.player.color, share: s.result!.cells / total }));
            const podium: Podium[] = sorted()
              .filter((s) => s.result && s.result.points > 0)
              .sort((a, b) => a.result!.place - b.result!.place || a.player.index - b.player.index)
              .map((s) => ({
                color: s.player.color,
                share: s.result!.cells / total,
                points: s.result!.points,
                place: s.result!.place,
                face: (x: number, y: number, sz: number, happy: boolean, alpha: number) => ctx.drawAvatar(g, s.player, x, y, sz, { expression: happy ? 'happy' : 'idle', alpha }),
              }));
            const fade = Math.min(1, (since + HUSH_MS * 0.5) / 300);
            const leaving = Math.min(1, Math.max(0, (now - whistleAt - (BREAK_MS - 400)) / 400));
            drawReveal(g, t, view, fade * (1 - leaving), reveal, since / SWEEP_MS, podium, shownAt > 0 ? (now - shownAt) / PODIUM_MS : 0);
          }
        }
      },

      destroy() {
        dead = true;
        seats.clear();
        world = null;
      },
    };
  },
});

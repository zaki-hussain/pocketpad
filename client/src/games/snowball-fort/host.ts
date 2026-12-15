// Snowball Fort: two sides, Left and Right, each in a snow fort with a frozen
// creek between them. Walk with the stick; hold Throw to plant your feet and
// wind up (the stick aims, the landing ring slides out), let go to lob. A
// snowball is only low as it comes down: then it hits a wall block (a layer
// off) or an enemy (a heart off). No hearts left and you are buried. A side
// with nobody standing loses the round; from 60 s the walls thaw, and at 90 s
// the side with more of its hearts left wins. First side to two round wins.
//
// The rules live in world.ts, the sides in teams.ts; this file deals with the
// platform: phones, the score strip, rounds, checkpoints and drawing. Each round
// is saved as it starts, so a host refresh replays it in the same fort, and
// again as it ends with the win counted, so a refresh in the break goes on to
// the next round (or, after the deciding win, to the results).

import { colorIndex } from '../../../../shared/palette.ts';
import type { ControllerScreen, MessageScreen, StatusPanelPart } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { defineGame } from '../../sdk/game.ts';
import type { Player } from '../../sdk/types.ts';
import {
  drawAimArc,
  drawBall,
  drawBallShadow,
  drawBlock,
  drawField,
  drawHandBall,
  drawHearts,
  drawLanding,
  drawMound,
  drawPennants,
  drawPuff,
  drawSplat,
  drawTeamRing,
} from './art.ts';
import { BLOCK, FIELD, FORTS, rival, spawnSpots } from './field.ts';
import type { Side } from './field.ts';
import { manifest } from './manifest.ts';
import { dealSides, edgeFor, evenSides, sideCounts } from './teams.ts';
import type { Sides } from './teams.ts';
import { World } from './world.ts';
import type { Edge, Snowballer, WorldEvents } from './world.ts';

export interface Saved {
  /** The round to play, from 1. Once the game is decided (a side on WIN_ROUNDS, or past MAX_ROUNDS), the results are next. */
  round: number;
  /** The forts in play order, as indexes into FORTS: round n is played in forts[(n - 1) % length]. */
  forts: number[];
  /** Who is on which side: 1 is Left, 2 is Right. */
  sides: Record<PlayerId, Side>;
  /** Round wins, Left then Right. */
  wins: [number, number];
  /** Hearts knocked off enemies, for the Most hits award. */
  hits: Record<PlayerId, number>;
  /** Wall layers knocked off, for the Wall breaker award. */
  walls: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Tuning. Seconds unless the name says ms.
// ---------------------------------------------------------------------------

export const WIN_ROUNDS = 2;
/** Draws could go on for ever: after this many rounds, most wins takes it. */
export const MAX_ROUNDS = 5;
/** The walls start to thaw: a layer off every block, every THAW_EVERY_S. */
export const THAW_S = 60;
export const THAW_EVERY_S = 4;
/** Both sides still standing now: the larger share of hearts left wins. */
export const ROUND_LIMIT_S = 90;
const BREAK_MS = 2600;
/**
 * The score strip's room for one row (stage px), and a cell's width with
 * `n` hearts (about 113 + 40n, measured under the four themes, gaps 12).
 */
const STRIP_ROOM = 1510;
const stripCell = (n: number): number => 113 + 40 * n + 12;
const AVATAR = 64;
/** How far above the feet an avatar's middle is drawn. */
const STAND = 26;
/** Name tags: 0.8 is about 22 px; out players' tags never smaller than the platform's 0.72 (about 20 px). */
const TAG_SCALE = 0.8;
const OUT_TAG_SCALE = 0.72;
/** A tag never reaches above the field's snow bank, into the pennants, the clock or the score strip. */
const TAG_CEILING = FIELD.y - 16;

export const SIDE_NAME: Record<Side, string> = { 1: 'Left', 2: 'Right' };

interface Seat {
  player: Player;
  side: Side;
  hits: number;
  walls: number;
  guy: Snowballer | null;
  /** This round's place, by the order of going out: everyone still standing, plus one. */
  place: number;
}

type Stage = 'fighting' | 'break' | 'over';

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    let round = resume?.round ?? 1;
    const forts = resume?.forts?.filter((i) => FORTS[i]).length ? resume.forts.filter((i) => FORTS[i]) : ctx.random.shuffle(FORTS.map((_, i) => i));
    const wins: Record<Side, number> = { 1: resume?.wins[0] ?? 0, 2: resume?.wins[1] ?? 0 };
    const dealt = dealSides(ctx.random.shuffle(ctx.players.map((p) => p.id)));
    const seats = new Map<PlayerId, Seat>();
    for (const player of ctx.players) {
      seats.set(player.id, {
        player,
        side: resume?.sides[player.id] ?? dealt[player.id] ?? 1,
        hits: resume?.hits[player.id] ?? 0,
        walls: resume?.walls[player.id] ?? 0,
        guy: null,
        place: 0,
      });
    }
    let world: World | null = null;
    let stage: Stage = 'fighting';
    let roundStart = 0;
    let nextThawAt = 0;
    let thawed = false;
    let tense = false;
    let lastWinner: Side | null = null;
    let dead = false;

    const sorted = (): Seat[] => [...seats.values()].sort((a, b) => a.player.index - b.player.index);
    const onSide = (side: Side): Seat[] => sorted().filter((s) => s.side === side);
    const sides = (): Sides => Object.fromEntries([...seats.values()].map((s) => [s.player.id, s.side]));
    const note = (seat: Seat | undefined): { color: number } | undefined => (seat ? { color: colorIndex(seat.player.color.id) } : undefined);
    const edgeOf = (side: Side): Edge => {
      const counts = sideCounts(sides());
      return edgeFor(counts[side], counts[rival(side)]);
    };

    /** Sides two or more apart (after kicks) are evened out, last seat first. */
    const evenOut = (): void => {
      const now = sides();
      for (const id of evenSides(now, sorted().map((s) => s.player.id))) {
        const seat = seats.get(id);
        if (seat) seat.side = now[id]!;
      }
    };

    const save = (): Saved => ({
      round,
      forts,
      sides: sides(),
      wins: [wins[1], wins[2]],
      hits: Object.fromEntries(sorted().map((s) => [s.player.id, s.hits])),
      walls: Object.fromEntries(sorted().map((s) => [s.player.id, s.walls])),
    });

    // --- Phones ---

    const hearts = (seat: Seat) => {
      if (seat.guy) return { filled: seat.guy.hearts, total: seat.guy.maxHearts };
      const edge = edgeOf(seat.side);
      return { filled: edge.hearts, total: edge.hearts };
    };
    const winsMeter = (seat: Seat) => ({ filled: Math.min(wins[seat.side], WIN_ROUNDS), total: WIN_ROUNDS });
    const sideStatus = (seat: Seat): StatusPanelPart => ({
      type: 'status',
      id: 'state',
      icon: seat.side === 1 ? 'arrow-left' : 'arrow-right',
      title: SIDE_NAME[seat.side],
      hearts: hearts(seat),
      pips: winsMeter(seat),
    });

    const playScreen = (seat: Seat): ControllerScreen => {
      const edge = seat.guy ?? edgeOf(seat.side);
      return {
        template: 'gamepad',
        left: { type: 'joystick', id: 'move' },
        right: [{ type: 'button', id: 'throw', label: 'Throw', icon: 'throw', chargeMs: edge.chargeMs, cooldownMs: edge.reloadMs }],
        status: sideStatus(seat),
      };
    };
    const outScreen = (seat: Seat, by: string | undefined): MessageScreen => ({
      template: 'message',
      status: {
        type: 'status',
        id: 'state',
        icon: seat.side === 1 ? 'arrow-left' : 'arrow-right',
        title: 'Out',
        place: seat.place,
        tone: 'bad',
        pips: winsMeter(seat),
        ...(by ? { text: `by ${by}` } : {}),
      },
    });
    /** A refresh after the deciding win: the side's place until the results. */
    const doneScreen = (seat: Seat, place: number): MessageScreen => ({
      template: 'message',
      status: { type: 'status', id: 'state', ...(place === 1 ? { icon: 'crown' as const } : {}), place, pips: winsMeter(seat) },
    });
    const endScreen = (seat: Seat, how: 'win' | 'lost' | 'draw'): MessageScreen => ({
      template: 'message',
      status:
        how === 'win'
          ? { type: 'status', id: 'state', icon: 'crown', title: 'Round win', pips: winsMeter(seat), tone: 'good' }
          : how === 'lost'
            ? { type: 'status', id: 'state', title: 'Round lost', pips: winsMeter(seat), tone: 'bad' }
            : { type: 'status', id: 'state', title: 'Draw', pips: winsMeter(seat) },
    });

    /**
     * The strip: Left's players, then Right's, each with their hearts. When
     * the hearts would wrap the strip onto a second row (above 6 players, or
     * 6 with a side's extra hearts), over the pennants and the field, it shows
     * faces only; the hearts are still under everyone on the field.
     */
    const showScores = (): void => {
      const list = [...onSide(1), ...onSide(2)];
      const withHearts = list.reduce((w, s) => w + stripCell(hearts(s).total), -12) <= STRIP_ROOM;
      ctx.hud.scores(
        list.map((s) => ({
          playerId: s.player.id,
          hearts: withHearts ? hearts(s) : undefined,
          out: !!s.guy?.out,
        })),
      );
    };

    // --- What the world reports ---

    const events: WorldEvents = {
      thrown(p) {
        ctx.audio.sfx('throw', { ...note(seats.get(p.id)), gain: 0.6 });
      },
      hit(target, by) {
        const seat = seats.get(target.id);
        const thrower = seats.get(by.id);
        if (thrower) {
          thrower.hits += 1;
          ctx.controller.buzz(thrower.player, 'tap');
        }
        ctx.audio.sfx('hit', note(thrower));
        if (!seat) return;
        if (target.out) {
          // Everyone still standing, plus one; whoever went out in this same step shares it.
          seat.place = (world ? world.standing(1).length + world.standing(2).length : 0) + 1;
          for (const other of seats.values()) {
            if (other !== seat && other.guy?.out && other.guy.outAt === target.outAt && other.place > seat.place) {
              other.place = seat.place;
              ctx.controller.patch(other.player, 'state', { place: seat.place });
            }
          }
          ctx.controller.set(seat.player, outScreen(seat, thrower?.player.name));
          ctx.controller.buzz(seat.player, 'lose');
          ctx.audio.sfx('eliminated', note(seat));
          if (world && world.standing(seat.side).length > 0) ctx.hud.banner(`${seat.player.name} is out`, { player: seat.player, tone: 'bad', ms: 1500 });
        } else {
          ctx.controller.patch(seat.player, 'state', { hearts: hearts(seat) });
          ctx.controller.buzz(seat.player, 'hit');
        }
        showScores();
      },
      block(block, by) {
        const seat = by ? seats.get(by.id) : undefined;
        if (seat) seat.walls += 1;
        if (!by) return; // the thaw has its own sound
        if (block.layers === 0) ctx.audio.sfx('crumble', note(seat));
        else ctx.audio.sfx('bounce', { ...note(seat), gain: 0.5 });
      },
    };

    // --- Rounds ---

    const beginRound = (): void => {
      if (seats.size < 2) {
        finishGame();
        return;
      }
      evenOut();
      const fort = FORTS[forts[(round - 1) % forts.length]!]!;
      world = new World(fort, events);
      for (const side of [1, 2] as const) {
        const list = onSide(side);
        const spots = spawnSpots(side, list.length);
        const edge = edgeOf(side);
        list.forEach((seat, i) => {
          seat.guy = world!.addPlayer(seat.player.id, side, spots[i]!.x, spots[i]!.y, edge);
          seat.place = 0;
        });
      }
      stage = 'fighting';
      lastWinner = null;
      roundStart = ctx.time.now();
      nextThawAt = roundStart + THAW_S * 1000;
      thawed = false;
      if (tense) {
        ctx.audio.music('action');
        tense = false;
      }
      ctx.checkpoint(save());
      for (const seat of seats.values()) ctx.controller.set(seat.player, playScreen(seat));
      ctx.hud.timer({ endsAt: roundStart + ROUND_LIMIT_S * 1000, totalMs: ROUND_LIMIT_S * 1000 });
      showScores();
    };

    /** Ends the round: `winner` is null for a draw. */
    const finishRound = (winner: Side | null): void => {
      if (stage !== 'fighting') return;
      stage = 'break';
      lastWinner = winner;
      ctx.hud.timer(null);
      if (world) {
        for (const p of world.players.values()) world.cancel(p);
        for (const b of world.balls) world.puffs.push({ kind: 'ground', x: b.x, y: b.y, h: b.h, at: ctx.time.now() });
        world.balls = [];
      }
      if (winner) {
        wins[winner] += 1;
        ctx.hud.banner(`${SIDE_NAME[winner]} wins`, { tone: 'good' });
        for (const seat of seats.values()) {
          if (seat.side === winner) {
            ctx.controller.set(seat.player, endScreen(seat, 'win'));
            ctx.controller.buzz(seat.player, 'win');
          } else if (seat.guy && !seat.guy.out) {
            ctx.controller.set(seat.player, endScreen(seat, 'lost'));
          }
        }
      } else {
        ctx.hud.banner('Draw');
        for (const seat of seats.values()) if (seat.guy && !seat.guy.out) ctx.controller.set(seat.player, endScreen(seat, 'draw'));
      }
      ctx.audio.sfx('round-end');
      showScores();
      // Saved before the break, the win counted: a refresh now goes on to the next round, or to the results.
      round += 1;
      ctx.checkpoint(save());
      ctx.time.after(BREAK_MS, () => {
        if (dead) return;
        if (seats.size < 2 || decided()) {
          finishGame();
          return;
        }
        // The card runs on real time, so the game may have been quit meanwhile.
        void ctx.hud.interstitial(`Round ${round}`, { subtitle: `${SIDE_NAME[1]} ${wins[1]} – ${wins[2]} ${SIDE_NAME[2]}` }).then(() => {
          if (!dead && stage === 'break') beginRound();
        });
      });
    };

    /** A side has its WIN_ROUNDS, or every round has been played. */
    const decided = (): boolean => Math.max(wins[1], wins[2]) >= WIN_ROUNDS || round > MAX_ROUNDS;

    /** Each side's place in the game: the side with more round wins first; level, both first. */
    const sidePlace = (side: Side): number => (wins[side] >= wins[rival(side)] ? 1 : 2);

    /** At the time limit: the side with the larger share of its starting hearts left. */
    const byHeartsLeft = (): Side | null => {
      const sum = (side: Side) => {
        let left = 0;
        let full = 0;
        for (const s of onSide(side)) {
          left += s.guy?.hearts ?? 0;
          full += s.guy?.maxHearts ?? 0;
        }
        return { left, full };
      };
      const a = sum(1);
      const b = sum(2);
      const lhs = a.left * b.full;
      const rhs = b.left * a.full;
      return lhs === rhs ? null : lhs > rhs ? 1 : 2;
    };

    const checkRoundEnd = (): void => {
      if (stage !== 'fighting' || !world) return;
      const counts = sideCounts(sides());
      if (counts[1] === 0 || counts[2] === 0) {
        // A whole side has left the room.
        finishRound(counts[1] === 0 && counts[2] === 0 ? null : counts[1] === 0 ? 2 : 1);
        return;
      }
      const left = world.standing(1).length;
      const right = world.standing(2).length;
      if (left === 0 || right === 0) finishRound(left === 0 && right === 0 ? null : left === 0 ? 2 : 1);
      else if (ctx.time.now() - roundStart >= ROUND_LIMIT_S * 1000) finishRound(byHeartsLeft());
    };

    const finishGame = (): void => {
      if (stage === 'over') return;
      stage = 'over';
      const ids = (side: Side): PlayerId[] => onSide(side).map((s) => s.player.id);
      const groups: PlayerId[][] =
        wins[1] === wins[2] ? [[...ids(1), ...ids(2)]] : wins[1] > wins[2] ? [ids(1), ids(2)] : [ids(2), ids(1)];
      const placements = groups.filter((g) => g.length > 0);
      const best = (key: 'hits' | 'walls'): Seat | undefined => sorted().sort((a, b) => b[key] - a[key])[0];
      const awards = [];
      const hits = best('hits');
      const walls = best('walls');
      if (hits && hits.hits > 0) awards.push({ playerId: hits.player.id, title: 'Most hits', value: String(hits.hits) });
      if (walls && walls.walls > 0) awards.push({ playerId: walls.player.id, title: 'Wall breaker', value: String(walls.walls) });
      ctx.end({ placements, awards });
    };

    // --- Players ---

    ctx.on('playerLeft', (player) => {
      if (!seats.delete(player.id)) return;
      world?.removePlayer(player.id);
      showScores();
      checkRoundEnd();
    });

    ctx.on('playerDisconnected', (player) => {
      const guy = seats.get(player.id)?.guy;
      if (guy && world) world.cancel(guy);
    });

    // Phones get their controllers now, so they can try them on the how-to screen.
    // After a refresh that came after the deciding win, they keep their side's place until the results.
    const over = decided();
    for (const seat of seats.values()) ctx.controller.set(seat.player, over ? doneScreen(seat, sidePlace(seat.side)) : playScreen(seat));

    // --- The frame ---

    return {
      start() {
        if (over) finishGame();
        else beginRound();
      },

      update(dt) {
        if (stage === 'over' || !world) return;
        const now = ctx.time.now();
        if (stage === 'fighting') {
          for (const seat of seats.values()) {
            const guy = seat.guy;
            if (!guy || guy.out) continue;
            // Held is the truth, even across a pause; pressed catches a tap shorter than a step.
            const held = ctx.input.held(seat.player, 'throw');
            if (guy.aimFrom >= 0) {
              if (!held) {
                if (seat.player.connected) world.release(guy, now);
                else world.cancel(guy);
              }
            } else if ((held || ctx.input.pressed(seat.player, 'throw')) && seat.player.connected && world.press(guy, now) && !held) {
              world.release(guy, now);
            }
            const stick = ctx.input.axis(seat.player, 'move');
            world.walk(guy, stick.x, stick.y, dt);
          }
        }
        world.step(dt, now);
        if (stage !== 'fighting') return;

        if (now >= nextThawAt) {
          if (!thawed) {
            thawed = true;
            tense = true;
            ctx.hud.banner('Thaw', { tone: 'warn' });
            ctx.audio.music('tense');
            ctx.audio.sfx('whoosh');
          }
          if (world.thaw(now) > 0) ctx.audio.sfx('crumble', { gain: 0.6 });
          nextThawAt += THAW_EVERY_S * 1000;
        }

        checkRoundEnd();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        drawField(g, t);
        const standing = world ? { 1: world.standing(1).length, 2: world.standing(2).length } : null;
        drawPennants(g, t, wins, WIN_ROUNDS, stage === 'break' ? lastWinner : null, now, standing);
        if (!world) return;
        const w = world;
        const colorOf = (id: string) => seats.get(id)?.player.color ?? { base: t['world-item'], dark: t.outline };

        // On the ground: splats, heaps, shadows, the rings under standing players.
        for (const s of w.splats) drawSplat(g, t, s.x, s.y, now - s.at, 5000);
        for (const b of w.blocks) if (b.layers <= 0) drawBlock(g, t, b, now);
        for (const b of w.balls) drawBallShadow(g, t, b.x, b.y, b.h);
        const aims = sorted().flatMap((s) => {
          const path = s.guy ? w.aimPath(s.guy, now) : null;
          return path && s.guy ? [{ seat: s, guy: s.guy, path }] : [];
        });
        for (const s of sorted()) if (s.guy && !s.guy.out) drawTeamRing(g, t, s.guy.x, s.guy.y, s.side);

        // Blocks and players, back to front.
        type Thing = { y: number; draw: () => void };
        const things: Thing[] = [];
        for (const b of w.blocks) if (b.layers > 0) things.push({ y: b.y + BLOCK, draw: () => drawBlock(g, t, b, now) });
        for (const s of sorted()) {
          const guy = s.guy;
          if (!guy) continue;
          things.push({
            y: guy.y,
            draw: () => {
              if (guy.out) {
                ctx.drawAvatar(g, s.player, guy.x, guy.y - 30, AVATAR * 0.9, { expression: 'hit', alpha: 0.9 });
                drawMound(g, t, guy.x, guy.y + 4);
                return;
              }
              const winding = guy.aimFrom >= 0;
              const safe = now < guy.safeUntil;
              const won = stage === 'break' && lastWinner === s.side;
              const waddle = !winding && stage === 'fighting' ? Math.sin(guy.walked / 14) * 0.08 : 0;
              ctx.drawAvatar(g, s.player, guy.x, guy.y - STAND, AVATAR, {
                expression: !s.player.connected ? 'asleep' : safe ? 'hit' : won ? 'cheer' : winding ? 'happy' : 'idle',
                flip: Math.cos(guy.facing) < 0,
                rotation: waddle,
                scaleX: winding ? 1.05 : 1,
                scaleY: winding ? 0.93 : 1,
                alpha: safe && Math.floor(now / 90) % 2 === 0 ? 0.55 : 1,
              });
              if (stage === 'fighting' && (winding || now >= guy.reloadUntil)) {
                drawHandBall(g, t, guy.x, guy.y, guy.facing, winding ? w.charge(guy, now) : null, s.player.color, now);
              }
            },
          });
        }
        things.sort((a, b) => a.y - b.y);
        for (const thing of things) thing.draw();

        // Landing rings over the walls and players, so no wall hides where a snowball will come down.
        for (const b of w.balls) drawLanding(g, t, b.ring, colorOf(b.owner.id), 0.5, 0, now);
        for (const a of aims) drawLanding(g, t, a.path.end, a.seat.player.color, 0.95, w.charge(a.guy, now) >= 1 ? 1 : 0, now);

        // In the air: snowballs, puffs, and the arcs of throws being wound up.
        for (const b of [...w.balls].sort((a, c) => a.y - c.y)) drawBall(g, t, b.x, b.y, b.h, colorOf(b.owner.id));
        for (const p of w.puffs) drawPuff(g, t, p, now);
        for (const a of aims) drawAimArc(g, t, a.path.sx, a.path.sy, a.path.tx, a.path.ty, a.path.arc, a.path.end, a.seat.player.color);

        // Hearts and name tags last, so nothing hides whose avatar is whose. A tag
        // goes over the head, or under the feet (and hearts) near the top edge.
        const tagAt = (above: number, below: number, scale: number): number => (above - 21 * scale < TAG_CEILING ? below : above);
        for (const s of sorted()) {
          const guy = s.guy;
          if (!guy) continue;
          if (guy.out) {
            ctx.hud.nameTag(g, s.player, guy.x, tagAt(guy.y - 72, guy.y + 40, OUT_TAG_SCALE), { scale: OUT_TAG_SCALE, alpha: 0.55 });
            continue;
          }
          drawHearts(g, t, guy.x, guy.y + 30, guy.hearts, guy.maxHearts);
          ctx.hud.nameTag(g, s.player, guy.x, tagAt(guy.y - STAND - 46, guy.y + 62, TAG_SCALE), { scale: TAG_SCALE });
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

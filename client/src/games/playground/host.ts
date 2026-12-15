// Playground: everyone runs around one arena collecting stars. It uses a little
// of everything a game gets from the platform, so it doubles as the example to
// copy: a controller from the kit, polled and event input, the HUD, sounds,
// a checkpoint, and placements at the end.

import { colorIndex } from '../../../../shared/palette.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { manifest } from './manifest.ts';

interface Saved {
  /** Stars per player id. */
  stars: Record<string, number>;
  leftMs: number;
}

interface Runner {
  player: Player;
  x: number;
  y: number;
  /** Seconds left in the air. */
  hop: number;
  hops: number;
  stars: number;
  facing: number;
}

interface Star {
  x: number;
  y: number;
  age: number;
}

const SIZE = 120;
const SPEED = 520;
const TURBO = 1.6;
const HOP_SECONDS = 0.45;
const HOP_HEIGHT = 90;
const STAR_RADIUS = 34;
const REACH = SIZE / 2 + STAR_RADIUS;
/** Under the score strip at 11-12 players (two rows, to about y 210) and the clock (to y 198). */
const ARENA_TOP = 214;
/** One long phase: a save this often means a refresh loses only a few seconds. */
const SAVE_EVERY_MS = 10_000;

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const totalMs = Number(ctx.options.seconds) * 1000;
    const speed = SPEED * (ctx.options.turbo === true ? TURBO : 1);
    // The arena: the TV-safe area below the score strip and the round clock.
    const safe = ctx.stage.safe;
    const arena = { x: safe.x, y: ARENA_TOP, w: safe.w, h: safe.y + safe.h - ARENA_TOP };
    const stars: Star[] = [];
    let leader: string | null = null;

    const runners = new Map<string, Runner>();
    ctx.players.forEach((player, i) => {
      const angle = (i / ctx.players.length) * Math.PI * 2;
      runners.set(player.id, {
        player,
        x: arena.x + arena.w / 2 + Math.cos(angle) * 300,
        y: arena.y + arena.h / 2 + Math.sin(angle) * 220,
        hop: 0,
        hops: 0,
        stars: resume?.stars[player.id] ?? 0,
        facing: 1,
      });
    });

    const status = (r: Runner) => ({ type: 'status' as const, id: 'stars', score: r.stars });
    for (const r of runners.values()) {
      ctx.controller.set(r.player, {
        template: 'gamepad',
        left: { type: 'joystick', id: 'move' },
        right: [{ type: 'button', id: 'hop', label: 'Hop', icon: 'flap' }],
        status: status(r),
      });
    }

    const showScores = (): void => {
      const ranked = [...runners.values()].sort((a, b) => b.stars - a.stars);
      ctx.hud.scores(ranked.map((r) => ({ playerId: r.player.id, value: r.stars })));
    };

    const addStar = (): void => {
      if (stars.length >= runners.size + 2) return;
      stars.push({ x: ctx.random.float(arena.x + 60, arena.x + arena.w - 60), y: ctx.random.float(arena.y + 60, arena.y + arena.h - 60), age: 0 });
    };

    ctx.input.on('hop', 'down', (player) => {
      const r = runners.get(player.id);
      if (!r || r.hop > 0) return;
      r.hop = HOP_SECONDS;
      r.hops += 1;
      ctx.audio.sfx('jump', { color: colorIndex(player.color.id) });
      ctx.controller.buzz(player, 'tap');
    });
    ctx.on('playerLeft', (player) => {
      runners.delete(player.id);
      showScores();
    });

    /** When the game ends, on the game clock: set at GO. */
    let endsAt = 0;
    /** The resume point: the stars so far and the time left. */
    const save = (): void => {
      const stars = Object.fromEntries([...runners.values()].map((r) => [r.player.id, r.stars]));
      ctx.checkpoint({ stars, leftMs: Math.max(0, endsAt - ctx.time.now()) });
    };

    const finish = (): void => {
      const ranked = [...runners.values()].sort((a, b) => b.stars - a.stars);
      const placements: string[][] = [];
      let last = Number.NaN;
      for (const r of ranked) {
        if (r.stars === last) placements[placements.length - 1]!.push(r.player.id);
        else placements.push([r.player.id]);
        last = r.stars;
      }
      const bounciest = [...runners.values()].sort((a, b) => b.hops - a.hops)[0];
      ctx.end({
        placements,
        awards: bounciest && bounciest.hops > 0 ? [{ playerId: bounciest.player.id, title: 'Most hops', value: String(bounciest.hops) }] : [],
      });
    };

    return {
      start() {
        const leftMs = resume?.leftMs ?? totalMs;
        endsAt = ctx.time.now() + leftMs;
        save();
        ctx.time.every(SAVE_EVERY_MS, save);
        ctx.hud.timer({ endsAt, totalMs });
        showScores();
        for (let i = 0; i < 3; i++) addStar();
        ctx.time.every(900, addStar);
        ctx.time.after(leftMs, finish);
        if (leftMs > 10_000) ctx.time.after(leftMs - 10_000, () => ctx.hud.banner('10 left', { tone: 'warn' }));
      },

      update(dt) {
        for (const star of stars) star.age += dt;
        for (const r of runners.values()) {
          const stick = ctx.input.axis(r.player, 'move');
          r.x = clamp(r.x + stick.x * speed * dt, arena.x + SIZE / 2, arena.x + arena.w - SIZE / 2);
          r.y = clamp(r.y + stick.y * speed * dt, arena.y + SIZE / 2, arena.y + arena.h - SIZE * 1.05);
          if (Math.abs(stick.x) > 0.2) r.facing = Math.sign(stick.x);
          r.hop = Math.max(0, r.hop - dt);
          // Stars are on the ground: no grabbing one mid-hop.
          if (r.hop > 0) continue;
          for (let i = stars.length - 1; i >= 0; i--) {
            const star = stars[i]!;
            if (Math.hypot(star.x - r.x, star.y - r.y) > REACH) continue;
            stars.splice(i, 1);
            r.stars += 1;
            ctx.audio.sfx('pickup', { color: colorIndex(r.player.color.id) });
            ctx.controller.patch(r.player, 'stars', { score: r.stars });
            ctx.controller.buzz(r.player, 'tap');
            showScores();
            const top = [...runners.values()].sort((a, b) => b.stars - a.stars);
            const first = top[0]!;
            if (first.player.id !== leader && (top.length < 2 || first.stars > top[1]!.stars)) {
              leader = first.player.id;
              ctx.hud.banner(`${first.player.name} leads`, { player: first.player });
            }
          }
        }
      },

      render(g) {
        const t = ctx.theme;
        g.fillStyle = t['world-bg'];
        g.fillRect(0, 0, ctx.stage.width, ctx.stage.height);
        g.beginPath();
        g.roundRect(arena.x, arena.y, arena.w, arena.h, t['radius-l'] * 2);
        g.fillStyle = t['world-ground'];
        g.fill();
        g.lineWidth = t['outline-width'] * 2;
        g.strokeStyle = t['world-line'];
        g.stroke();

        for (const star of stars) {
          const grow = Math.min(1, star.age * 5);
          const radius = STAR_RADIUS * grow * (1 + Math.sin(star.age * 5) * 0.06);
          g.beginPath();
          for (let i = 0; i < 10; i++) {
            const a = -Math.PI / 2 + (i * Math.PI) / 5;
            const d = i % 2 === 0 ? radius : radius * 0.5;
            g.lineTo(star.x + Math.cos(a) * d, star.y + Math.sin(a) * d);
          }
          g.closePath();
          g.fillStyle = t['world-item'];
          g.fill();
          g.lineWidth = t['outline-width'] * 1.5;
          g.lineJoin = 'round';
          g.strokeStyle = t.outline;
          g.stroke();
        }

        // Further down the screen is nearer the camera.
        const order = [...runners.values()].sort((a, b) => a.y - b.y);
        for (const r of order) {
          const air = r.hop > 0 ? Math.sin((1 - r.hop / HOP_SECONDS) * Math.PI) : 0;
          g.beginPath();
          g.ellipse(r.x, r.y + SIZE * 0.46, SIZE * 0.36 * (1 - air * 0.35), SIZE * 0.11 * (1 - air * 0.35), 0, 0, Math.PI * 2);
          g.fillStyle = t['world-shadow'];
          g.fill();
          ctx.drawAvatar(g, r.player, r.x, r.y - air * HOP_HEIGHT, SIZE, {
            expression: !r.player.connected ? 'asleep' : air > 0 ? 'happy' : 'idle',
            flip: r.facing < 0,
            scaleY: 1 + air * 0.12,
            scaleX: 1 - air * 0.08,
          });
        }
        // Names go on last, so a crowd never hides whose avatar is whose.
        for (const r of order) ctx.hud.nameTag(g, r.player, r.x, r.y + SIZE * 0.7);
      },

      destroy() {
        stars.length = 0;
        runners.clear();
      },
    };
  },
});

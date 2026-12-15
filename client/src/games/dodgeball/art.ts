// Dodgeball's drawing: the court, benches, balls, mitts, cue rings and little
// bursts. Every colour that is not a player's comes from the theme; the two
// sides use the tokens `team-1` and `team-2`.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';
import { BALL_RADIUS, CLOSE_STEP_PX, COURT, MID_X, PLAYER_RADIUS } from './world.ts';
import type { Burst, Team } from './world.ts';

type G = CanvasRenderingContext2D;

/** The side's colour. */
export function teamColor(t: ThemeTokens, team: Team): string {
  return team === 0 ? t['team-1'] : t['team-2'];
}

/** The benches, outside each back wall. */
export const BENCH = {
  w: 150,
  y: COURT.y + 30,
  h: COURT.h - 60,
  /** Centre x of a team's bench. */
  x: (team: Team): number => (team === 0 ? COURT.x - 125 : COURT.x + COURT.w + 125),
};
/** Where the `k`th player on a bench sits. */
export function benchSeat(team: Team, k: number): { x: number; y: number } {
  const step = Math.min(118, (BENCH.h - 90) / 5);
  return { x: BENCH.x(team), y: BENCH.y + 62 + k * step };
}

// ---------------------------------------------------------------------------
// The court
// ---------------------------------------------------------------------------

/**
 * The floor, the lines, each half's back strip in its team colour, and the part
 * closed off behind each back wall. `warning` flashes the strip about to close.
 */
export function drawCourt(g: G, t: ThemeTokens, closed: number, warning: boolean, now: number): void {
  const ow = t['outline-width'];
  // A raised frame round the court.
  g.beginPath();
  g.roundRect(COURT.x - 18, COURT.y - 18, COURT.w + 36, COURT.h + 36, t['radius-l']);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = ow * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();

  g.fillStyle = t['world-ground'];
  g.fillRect(COURT.x, COURT.y, COURT.w, COURT.h);
  // Broad floor boards, alternating, for a gym-floor feel.
  g.fillStyle = t['world-ground-2'];
  const board = COURT.h / 10;
  for (let i = 1; i < 10; i += 2) g.fillRect(COURT.x, COURT.y + i * board, COURT.w, board);

  // Closed off: sunk out of play.
  const shut = closed * CLOSE_STEP_PX;
  if (shut > 0) {
    g.fillStyle = t['world-void'];
    g.fillRect(COURT.x, COURT.y, shut, COURT.h);
    g.fillRect(COURT.x + COURT.w - shut, COURT.y, shut, COURT.h);
  }
  // About to close: the next strip flashes.
  if (warning) {
    g.fillStyle = t.warn;
    g.globalAlpha = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(now / 90));
    g.fillRect(COURT.x + shut, COURT.y, CLOSE_STEP_PX, COURT.h);
    g.fillRect(COURT.x + COURT.w - shut - CLOSE_STEP_PX, COURT.y, CLOSE_STEP_PX, COURT.h);
    g.globalAlpha = 1;
  }

  // Each team's back strip, in its colour.
  const strip = 16;
  g.fillStyle = teamColor(t, 0);
  g.fillRect(COURT.x + shut, COURT.y, strip, COURT.h);
  g.fillStyle = teamColor(t, 1);
  g.fillRect(COURT.x + COURT.w - shut - strip, COURT.y, strip, COURT.h);

  // Lines: the centre line, a centre circle and the attack lines.
  g.strokeStyle = t['world-line'];
  g.lineCap = 'round';
  g.lineWidth = 10;
  g.beginPath();
  g.moveTo(MID_X, COURT.y + 6);
  g.lineTo(MID_X, COURT.y + COURT.h - 6);
  g.stroke();
  g.lineWidth = 5;
  g.beginPath();
  g.arc(MID_X, COURT.y + COURT.h / 2, 90, 0, TAU);
  g.stroke();
  g.setLineDash([18, 16]);
  for (const x of [MID_X - 300, MID_X + 300]) {
    g.beginPath();
    g.moveTo(x, COURT.y + 10);
    g.lineTo(x, COURT.y + COURT.h - 10);
    g.stroke();
  }
  g.setLineDash([]);
}

/** A team's bench: a long seat outside its back wall. */
export function drawBench(g: G, t: ThemeTokens, team: Team): void {
  const x = BENCH.x(team) - BENCH.w / 2;
  g.beginPath();
  g.roundRect(x, BENCH.y, BENCH.w, BENCH.h, t['radius-l']);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // A band of team colour along the top, so the bench reads as that side's.
  g.save();
  g.beginPath();
  g.roundRect(x, BENCH.y, BENCH.w, BENCH.h, t['radius-l']);
  g.clip();
  g.fillStyle = teamColor(t, team);
  g.fillRect(x, BENCH.y, BENCH.w, 18);
  g.restore();
}

export function drawHeart(g: G, t: ThemeTokens, x: number, y: number, size: number, fill: string): void {
  const s = size / 2;
  g.beginPath();
  g.moveTo(x, y + s * 0.9);
  g.bezierCurveTo(x - s * 1.6, y - s * 0.1, x - s * 0.7, y - s * 1.3, x, y - s * 0.45);
  g.bezierCurveTo(x + s * 0.7, y - s * 1.3, x + s * 1.6, y - s * 0.1, x, y + s * 0.9);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
}

/** A team's round wins: pips above its half. */
export function drawWins(g: G, t: ThemeTokens, team: Team, wins: number, total: number): void {
  const r = 15;
  const gap = 42;
  const y = COURT.y - 42;
  const width = (total - 1) * gap;
  const cx = team === 0 ? COURT.x + COURT.w * 0.25 : COURT.x + COURT.w * 0.75;
  for (let i = 0; i < total; i++) {
    const x = cx - width / 2 + i * gap;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    if (i < wins) {
      g.fillStyle = teamColor(t, team);
      g.fill();
      g.lineWidth = t['outline-width'];
      g.strokeStyle = t.outline;
      g.stroke();
    } else {
      // Still to win: a hollow ring in the backdrop's soft ink, which reads on any backdrop.
      g.fillStyle = t['on-bg-soft'];
      g.globalAlpha = 0.25;
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = Math.max(4, t['outline-width']);
      g.strokeStyle = t['on-bg-soft'];
      g.stroke();
    }
  }
}

// ---------------------------------------------------------------------------
// Players' extras
// ---------------------------------------------------------------------------

/** The side's ring on the floor under a player. */
export function drawTeamRing(g: G, t: ThemeTokens, team: Team, x: number, y: number, alpha = 1): void {
  g.globalAlpha = alpha;
  g.beginPath();
  g.ellipse(x, y + PLAYER_RADIUS * 0.75, PLAYER_RADIUS * 1.15, PLAYER_RADIUS * 0.5, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  g.lineWidth = 7;
  g.strokeStyle = teamColor(t, team);
  g.stroke();
  g.globalAlpha = 1;
}

/** Mitts up: two little gloves in the player's colour above their head. */
export function drawMitts(g: G, t: ThemeTokens, x: number, y: number, color: PlayerColor, lift: number): void {
  for (const side of [-1, 1]) {
    const mx = x + side * (PLAYER_RADIUS + 6);
    const my = y - PLAYER_RADIUS * 0.55 - lift * 14;
    g.beginPath();
    g.ellipse(mx, my, 14, 16, side * 0.3, 0, TAU);
    g.fillStyle = color.base;
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = color.dark;
    g.stroke();
    // The thumb.
    g.beginPath();
    g.ellipse(mx - side * 11, my + 4, 6, 8, side * 0.6, 0, TAU);
    g.fill();
    g.stroke();
  }
}

/** The aim arrow while Throw is held: longer as it charges. */
export function drawAim(g: G, t: ThemeTokens, x: number, y: number, angle: number, charge: number, color: PlayerColor): void {
  const from = PLAYER_RADIUS + 22;
  const len = 50 + 90 * charge;
  const ax = Math.cos(angle);
  const ay = Math.sin(angle);
  g.lineCap = 'round';
  g.lineWidth = 12;
  g.strokeStyle = t.outline;
  g.beginPath();
  g.moveTo(x + ax * from, y + ay * from);
  g.lineTo(x + ax * (from + len), y + ay * (from + len));
  g.stroke();
  g.lineWidth = 7;
  g.strokeStyle = color.base;
  g.stroke();
  // The head.
  const tip = { x: x + ax * (from + len + 14), y: y + ay * (from + len + 14) };
  g.beginPath();
  g.moveTo(tip.x, tip.y);
  g.lineTo(tip.x - ax * 24 - ay * 15, tip.y - ay * 24 + ax * 15);
  g.lineTo(tip.x - ax * 24 + ay * 15, tip.y - ay * 24 - ax * 15);
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
}

/**
 * The cue ring round a player. On its way: it closes onto their outline at the
 * moment of impact, in the thrower's team colour. Stuck: a warn ring that
 * drains round them until the ball counts.
 */
export function drawCue(g: G, t: ThemeTokens, x: number, y: number, fraction: number, stuck: boolean, team: Team, now: number): void {
  const rest = PLAYER_RADIUS + 10;
  if (stuck) {
    g.lineWidth = 9;
    g.strokeStyle = t.warn;
    g.beginPath();
    g.arc(x, y, rest + 4, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(fraction, 0, 1));
    g.stroke();
    return;
  }
  const r = rest + 90 * clamp(fraction, 0, 1);
  g.globalAlpha = 0.45 + 0.55 * (1 - fraction);
  g.lineWidth = 7;
  g.strokeStyle = teamColor(t, team);
  g.setLineDash([16, 10]);
  g.lineDashOffset = -now / 20;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  // The target it closes onto.
  g.lineWidth = 3;
  g.globalAlpha = 0.5;
  g.beginPath();
  g.arc(x, y, rest, 0, TAU);
  g.stroke();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Balls
// ---------------------------------------------------------------------------

export interface BallLook {
  /** A live ball's trail, in its thrower's team colour. */
  trail?: { vx: number; vy: number; team: Team };
  /** Stuck on a player: squashed along this direction (from the ball to the player). */
  squash?: { nx: number; ny: number; amount: number };
  alpha?: number;
  scale?: number;
}

export function drawBall(g: G, t: ThemeTokens, x: number, y: number, look: BallLook = {}): void {
  const r = BALL_RADIUS * (look.scale ?? 1);
  g.globalAlpha = look.alpha ?? 1;
  if (look.trail) {
    const speed = Math.hypot(look.trail.vx, look.trail.vy) || 1;
    const ux = look.trail.vx / speed;
    const uy = look.trail.vy / speed;
    const len = clamp(speed * 0.09, 40, 140);
    const grad = g.createLinearGradient(x, y, x - ux * len, y - uy * len);
    grad.addColorStop(0, teamColor(t, look.trail.team));
    grad.addColorStop(1, t['world-ground']);
    g.beginPath();
    g.moveTo(x + uy * r * 0.9, y - ux * r * 0.9);
    g.lineTo(x - ux * len, y - uy * len);
    g.lineTo(x - uy * r * 0.9, y + ux * r * 0.9);
    g.closePath();
    g.fillStyle = grad;
    g.fill();
  }
  // Shadow.
  g.beginPath();
  g.ellipse(x + 3, y + r * 0.8, r * 0.95, r * 0.4, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();

  g.save();
  g.translate(x, y);
  if (look.squash) {
    const a = Math.atan2(look.squash.ny, look.squash.nx);
    g.rotate(a);
    g.scale(1 - 0.35 * look.squash.amount, 1 + 0.25 * look.squash.amount);
    g.rotate(-a);
  }
  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  // The seam: a playground ball's stripe.
  g.beginPath();
  g.ellipse(0, 0, r * 0.45, r * 0.95, 0.5, -Math.PI / 2, Math.PI / 2);
  g.lineWidth = Math.max(2, t['outline-width'] * 0.7);
  g.stroke();
  g.restore();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Bursts
// ---------------------------------------------------------------------------

export function drawBurst(g: G, t: ThemeTokens, b: Burst, now: number): void {
  const age = (now - b.at) / 900;
  if (age < 0 || age > 1) return;
  const fade = 1 - age;
  g.globalAlpha = fade;
  g.lineCap = 'round';
  if (b.kind === 'catch') {
    // A star of rays and a ring in the catcher's team colour.
    g.strokeStyle = teamColor(t, b.team);
    g.lineWidth = 9;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      const r0 = 40 + 60 * age;
      const r1 = r0 + 30 * fade;
      g.beginPath();
      g.moveTo(b.x + Math.cos(a) * r0, b.y + Math.sin(a) * r0);
      g.lineTo(b.x + Math.cos(a) * r1, b.y + Math.sin(a) * r1);
      g.stroke();
    }
    g.lineWidth = 6;
    g.beginPath();
    g.arc(b.x, b.y, 30 + 90 * age, 0, TAU);
    g.stroke();
  } else if (b.kind === 'hit') {
    g.fillStyle = t['world-item'];
    g.strokeStyle = t.outline;
    g.lineWidth = t['outline-width'];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + 0.4;
      const d = 30 + 70 * age;
      g.beginPath();
      g.arc(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d, 10 * fade + 3, 0, TAU);
      g.fill();
      g.stroke();
    }
  } else if (b.kind === 'back') {
    g.strokeStyle = teamColor(t, b.team);
    g.lineWidth = 8;
    g.beginPath();
    g.arc(b.x, b.y, 30 + 70 * age, 0, TAU);
    g.stroke();
  } else {
    // A missed catch: a little swish over the head.
    g.strokeStyle = t['world-line'];
    g.lineWidth = 6;
    g.beginPath();
    g.arc(b.x, b.y - 10, PLAYER_RADIUS + 18 + 20 * age, Math.PI * 1.15, Math.PI * 1.85);
    g.stroke();
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  // Drawn on a 640-high board as wide as the card needs.
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  g.fillStyle = t['world-ground-2'];
  for (let i = 1; i < 5; i += 2) g.fillRect(0, i * 128, W, 128);
  g.fillStyle = t['team-1'];
  g.fillRect(0, 0, 44, 640);
  g.fillStyle = t['team-2'];
  g.fillRect(W - 44, 0, 44, 640);
  g.strokeStyle = t['world-line'];
  g.lineWidth = 22;
  g.beginPath();
  g.moveTo(W / 2, 0);
  g.lineTo(W / 2, 640);
  g.stroke();
  g.lineWidth = 12;
  g.beginPath();
  g.arc(W / 2, 320, 220, 0, TAU);
  g.stroke();

  const ring = (x: number, y: number, team: Team): void => {
    g.beginPath();
    g.ellipse(x, y + 140, 190, 70, 0, 0, TAU);
    g.fillStyle = t['world-shadow'];
    g.fill();
    g.lineWidth = 20;
    g.strokeStyle = teamColor(t, team);
    g.stroke();
  };
  const left = { x: W * 0.3, y: 330 };
  const right = { x: W * 0.7, y: 330 };
  ring(left.x, left.y, 0);
  ring(right.x, right.y, 1);
  drawAvatar(g, { color: 'tangerine', body: 'bean', face: 'cheeky', extra: 'cap' }, left.x, left.y, 300, { expression: 'happy' });
  drawAvatar(g, { color: 'teal', body: 'round', face: 'wide', extra: 'none' }, right.x, right.y, 300, { expression: 'idle' });
  g.save();
  g.translate(right.x, right.y + 20);
  g.scale(4, 4);
  drawMitts(g, t, 0, 0, playerColor('teal'), 1);
  g.restore();
  g.save();
  g.translate(W * 0.56, 230);
  g.scale(5, 5);
  drawBall(g, t, 0, 0, { trail: { vx: 900, vy: 60, team: 0 } });
  g.restore();
  g.restore();
}

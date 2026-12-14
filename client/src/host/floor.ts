// The lobby floor (PLAN 5.4): one canvas beside the join card where everyone's
// avatar wanders on their phone's lobby stick, bumps softly into the others and
// knocks a ball about. The world is playground.ts; this draws it, steps it at
// 60 Hz while the lobby is on screen, and plays a soft bump and kick.
//
// Players are drawn with the shared canvas avatar and name tag, in their own
// colours; everything else comes from the theme tokens, read again whenever the
// theme changes.

import './floor.css';

import { playerColor } from '../../../shared/palette.ts';
import type { AvatarExpression } from '../../../shared/avatar.ts';
import type { PlayerId, PlayerPublic, RoomSnapshot } from '../../../shared/protocol.ts';
import type { ThemeTokens } from '../../../shared/theme.ts';
import type { SfxName, SfxOptions } from '../audio/index.ts';
import { drawAvatar } from '../avatar/index.ts';
import { themeTokens } from '../design/index.ts';
import type { Player } from '../sdk/types.ts';
import { h } from '../ui/index.ts';
import { drawNameTag } from './hud.ts';
import { AVATAR_SIZE, BALL_RADIUS, MAX_SPEED, Playground, TAG_HEIGHT } from './playground.ts';
import type { Body, PlaygroundEvent } from './playground.ts';

/** The floor's size on the stage, as host.css lays the lobby out. Measured again when shown. */
export const FLOOR_WIDTH = 1212;
export const FLOOR_HEIGHT = 866;

const STEP = 1 / 60;
/** A late joiner drops in from above. */
const DROP_S = 0.5;
const DROP_HEIGHT = 300;
const LAND_S = 0.22;
const LEAVE_S = 0.24;
const BUMP_S = 0.32;
const KICK_S = 0.5;
/** Standing tags that would overlap slide apart, up and down, this quickly (per second). */
const TAG_EASE = 12;

export interface FrameClock {
  request(callback: (time: number) => void): number;
  cancel(handle: number): void;
}

export interface FloorOptions {
  /** Plays a sound from the shared palette. */
  sfx?(name: SfxName, options?: SfxOptions): void;
  /** An avatar on the floor was clicked. */
  onPick?(playerId: PlayerId): void;
  /** For tests. Default: the browser's animation frames. */
  clock?: FrameClock;
}

export interface Floor {
  readonly el: HTMLElement;
  readonly playground: Playground;
  readonly running: boolean;
  /** Brings the floor in line with a room snapshot. */
  sync(room: RoomSnapshot): void;
  /** A player's lobby stick, each axis -1 to 1. */
  input(playerId: PlayerId, x: number, y: number): void;
  /** Every stick back to the middle (the link to the phones dropped). */
  clearInput(): void;
  /** Starts the world and the drawing. */
  start(): void;
  /** Stops both at once. Avatars keep their places for next time. */
  stop(): void;
  /** Moves the world on by `seconds`, in fixed steps. The loop uses it; so do tests. */
  advance(seconds: number): PlaygroundEvent[];
  dispose(): void;
}

interface Leaving {
  body: Body;
  player: Player;
  t: number;
}

/** A name tag where it belongs: its centre, half its width, and whether its avatar is standing still. */
export interface TagBox {
  x: number;
  y: number;
  half: number;
  still: boolean;
}

/**
 * How far each tag should slide up (negative) or down so that the tags of
 * avatars standing side by side do not cover each other: of two that overlap,
 * the lower moves down and the upper up, each kept between `top` and `bottom`
 * (tag centres). Tags of moving avatars stay put; they are only passing.
 */
export function spreadTags(tags: readonly TagBox[], top: number, bottom: number): number[] {
  const shifts = tags.map(() => 0);
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < tags.length; i++) {
      const a = tags[i]!;
      if (!a.still) continue;
      for (let j = i + 1; j < tags.length; j++) {
        const b = tags[j]!;
        if (!b.still || Math.abs(a.x - b.x) >= a.half + b.half + 4) continue;
        const dy = b.y + shifts[j]! - (a.y + shifts[i]!);
        const need = TAG_HEIGHT + 4 - Math.abs(dy);
        if (need <= 0.5) continue;
        const down = dy > 0 || (dy === 0 && j > i) ? 1 : -1;
        shifts[i]! -= (down * need) / 2;
        shifts[j]! += (down * need) / 2;
        moved = true;
      }
    }
    tags.forEach((tag, i) => {
      shifts[i] = Math.max(top - tag.y, Math.min(bottom - tag.y, shifts[i]!));
    });
    if (!moved) break;
  }
  return shifts;
}

function browserClock(): FrameClock {
  return {
    request: (callback) => requestAnimationFrame(callback),
    cancel: (handle) => cancelAnimationFrame(handle),
  };
}

/** A room player as the shared avatar and name-tag helpers take it. */
function asPlayer(p: PlayerPublic, index: number): Player {
  return { id: p.id, index, name: p.name, avatar: p.avatar, color: playerColor(p.avatar.color), connected: p.connected };
}

export function createFloor(options: FloorOptions = {}): Floor {
  const clock = options.clock ?? browserClock();
  const canvas = h('canvas', { class: 'host-floor__canvas', width: FLOOR_WIDTH, height: FLOOR_HEIGHT, 'aria-hidden': 'true' });
  const el = h('section', { class: 'host-floor', 'aria-label': 'Floor', 'data-running': 'false' }, canvas);
  const playground = new Playground(FLOOR_WIDTH, FLOOR_HEIGHT);
  // happy-dom and very old browsers have no 2D context; the world still runs.
  let g: CanvasRenderingContext2D | null = null;
  try {
    g = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  } catch {
    g = null;
  }

  const players = new Map<PlayerId, Player>();
  /** Sticks as last heard, kept even while stopped so a held stick is not lost. */
  const sticks = new Map<PlayerId, { x: number; y: number }>();
  let leaving: Leaving[] = [];
  let running = false;
  let disposed = false;
  let frame = 0;
  let last: number | null = null;
  let spare = 0;
  /** Device pixels per floor pixel. */
  let pixels = 1;
  let theme: ThemeTokens | null = null;
  let themeFor: string | undefined;
  let hover: PlayerId | null = null;
  let seconds = 0;
  /** How far each standing tag has slid up or down, out of its neighbour's way. */
  const tagShift = new Map<PlayerId, number>();

  const tokens = (): ThemeTokens | null => {
    if (typeof document === 'undefined') return null;
    const id = document.documentElement.dataset.theme ?? '';
    if (!theme || themeFor !== id) {
      themeFor = id;
      try {
        theme = themeTokens();
      } catch {
        theme = null;
      }
    }
    return theme;
  };

  /** Reads the floor's size and how big it is on the glass. Only when shown or resized, never per frame. */
  const measure = (): void => {
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width > 0 && height > 0) playground.resize(width, height);
    const box = canvas.getBoundingClientRect();
    const scale = box.width > 0 ? box.width / playground.width : 1;
    const ratio = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
    pixels = Math.max(0.5, Math.min(2.5, scale * ratio));
    const w = Math.round(playground.width * pixels);
    const hh = Math.round(playground.height * pixels);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== hh) canvas.height = hh;
  };

  const onResize = (): void => {
    if (running) measure();
  };

  // --- Sound ---

  const sound = (events: PlaygroundEvent[]): void => {
    if (!options.sfx) return;
    for (const event of events) {
      try {
        if (event.type === 'bump') options.sfx('bounce', { gain: Math.min(0.42, 0.16 + event.speed / 1400) });
        else options.sfx('kick', { gain: Math.min(0.45, 0.18 + event.speed / 3000) });
      } catch {
        // Sound must never stop the floor.
      }
    }
  };

  // --- World ---

  const advance = (time: number): PlaygroundEvent[] => {
    const events: PlaygroundEvent[] = [];
    spare += time;
    while (spare >= STEP) {
      spare -= STEP;
      seconds += STEP;
      for (const e of playground.step(STEP)) events.push(e);
    }
    for (const leaver of leaving) leaver.t += time;
    leaving = leaving.filter((leaver) => leaver.t < LEAVE_S);
    return events;
  };

  // --- Drawing ---

  const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, hh: number, r: number): void => {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, hh, r);
    else ctx.rect(x, y, w, hh);
  };

  const drawFloor = (ctx: CanvasRenderingContext2D, t: ThemeTokens): void => {
    const W = playground.width;
    const H = playground.height;
    const line = Math.max(2, t['outline-width'] * 2);
    const lip = Math.max(4, t.lip * 2);
    const radius = Math.max(8, t['radius-l'] * 2);
    // The mat: a raised panel like the join card beside it, in the world's colours.
    roundRect(ctx, line / 2, line / 2 + lip, W - line, H - line - lip, radius);
    ctx.fillStyle = t['world-wall-edge'];
    ctx.fill();
    roundRect(ctx, line / 2, line / 2, W - line, H - line - lip, radius);
    ctx.fillStyle = t['world-ground'];
    ctx.fill();
    ctx.save();
    ctx.clip();
    // A round rug in the middle, where the ball starts.
    const walk = playground.walk();
    const cy = (walk.top + walk.bottom) / 2;
    ctx.fillStyle = t['world-ground-2'];
    ctx.beginPath();
    ctx.ellipse(W / 2, cy, H * 0.3, H * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = line;
    ctx.strokeStyle = t['world-line'];
    ctx.setLineDash([line * 3, line * 3]);
    ctx.beginPath();
    ctx.ellipse(W / 2, cy, H * 0.3 - line * 3, H * 0.24 - line * 3, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    roundRect(ctx, line / 2, line / 2, W - line, H - line - lip, radius);
    ctx.lineWidth = line;
    ctx.strokeStyle = t['world-wall-edge'];
    ctx.stroke();
  };

  const drawShadow = (ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string, alpha: number): void => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const drawBall = (ctx: CanvasRenderingContext2D, t: ThemeTokens): void => {
    const ball = playground.ball;
    const r = BALL_RADIUS;
    ctx.save();
    ctx.translate(ball.x, ball.y);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = t['world-item'];
    ctx.fill();
    // Two seams that turn as it rolls.
    ctx.save();
    ctx.clip();
    ctx.rotate(ball.roll / r);
    ctx.lineWidth = Math.max(2, t['outline-width']);
    ctx.strokeStyle = t['world-line'];
    ctx.beginPath();
    ctx.arc(-r * 1.25, 0, r * 0.95, -0.9, 0.9);
    ctx.moveTo(r * 1.25 + Math.cos(Math.PI - 0.9) * r * 0.95, Math.sin(Math.PI - 0.9) * r * 0.95);
    ctx.arc(r * 1.25, 0, r * 0.95, Math.PI - 0.9, Math.PI + 0.9);
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(3, t['outline-width'] * 1.6);
    ctx.strokeStyle = t.outline;
    ctx.stroke();
    ctx.restore();
  };

  interface Pose {
    x: number;
    y: number;
    lift: number;
    scaleX: number;
    scaleY: number;
    rotation: number;
    alpha: number;
    expression: AvatarExpression;
  }

  const poseOf = (body: Body): Pose => {
    let scaleX = 1;
    let scaleY = 1;
    let rotation = 0;
    let lift = 0;
    let alpha = 1;
    const speed = Math.hypot(body.vx, body.vy);
    if (body.driven && speed > 30) {
      // A bouncy step.
      const phase = body.stride / 26;
      lift = Math.abs(Math.sin(phase)) * 7;
      scaleY = 1 + Math.sin(phase * 2) * 0.045;
      scaleX = 1 - Math.sin(phase * 2) * 0.03;
      rotation = Math.max(-1, Math.min(1, body.vx / MAX_SPEED)) * 0.1 + Math.sin(phase) * 0.04;
    } else {
      // Standing: a slow breath, out of step with the others.
      const breath = Math.sin(seconds * 2.1 + body.spot * 1.7);
      scaleY = 1 + breath * 0.014;
      scaleX = 1 - breath * 0.01;
    }
    if (body.sinceBump < BUMP_S) {
      const s = 1 - body.sinceBump / BUMP_S;
      scaleX *= 1 + 0.13 * s;
      scaleY *= 1 - 0.11 * s;
    }
    if (body.age < DROP_S) {
      const fall = 1 - body.age / DROP_S;
      lift = fall * fall * DROP_HEIGHT;
      alpha = Math.min(1, (body.age / DROP_S) * 2.5);
      scaleY *= 1 + fall * 0.12;
      scaleX *= 1 - fall * 0.08;
    } else if (body.age < DROP_S + LAND_S) {
      const s = 1 - (body.age - DROP_S) / LAND_S;
      scaleX *= 1 + 0.2 * s;
      scaleY *= 1 - 0.17 * s;
    }
    let expression: AvatarExpression = 'idle';
    if (!body.connected) expression = 'asleep';
    else if (body.sinceBump < BUMP_S) expression = 'hit';
    else if (body.sinceKick < KICK_S || (body.driven && speed > 30)) expression = 'happy';
    return { x: body.x, y: body.y, lift, scaleX, scaleY, rotation, alpha, expression };
  };

  /** Feet sit on the floor; drawAvatar takes the middle of the body. Squash keeps the feet down. */
  const feet = AVATAR_SIZE * 0.34;

  const drawBody = (ctx: CanvasRenderingContext2D, body: Body, player: Player, pose: Pose): void => {
    const y = pose.y - pose.lift + feet * (1 - pose.scaleY);
    drawAvatar(ctx, player.avatar, pose.x, y, AVATAR_SIZE, {
      expression: pose.expression,
      flip: body.facing < 0,
      scaleX: pose.scaleX,
      scaleY: pose.scaleY,
      rotation: pose.rotation,
      alpha: pose.alpha,
    });
  };

  const draw = (dt: number): void => {
    if (!g) return;
    const t = tokens();
    if (!t) return;
    const ctx = g;
    ctx.setTransform(pixels, 0, 0, pixels, 0, 0);
    ctx.clearRect(0, 0, playground.width, playground.height);
    drawFloor(ctx, t);

    const shadow = t['world-shadow'];
    const ball = playground.ball;
    drawShadow(ctx, ball.x + 3, ball.y + BALL_RADIUS * 0.8, BALL_RADIUS * 0.9, BALL_RADIUS * 0.32, shadow, 1);
    const poses = new Map<Body, Pose>();
    for (const body of playground.bodies) {
      const pose = poseOf(body);
      poses.set(body, pose);
      // The shadow stays on the floor and grows as a dropping avatar nears it.
      const near = 1 - Math.min(1, pose.lift / DROP_HEIGHT);
      drawShadow(ctx, body.x, body.y + feet, AVATAR_SIZE * 0.24 * (0.5 + near * 0.5), AVATAR_SIZE * 0.06 * (0.5 + near * 0.5), shadow, 0.35 + near * 0.65);
    }

    // Back to front, the ball among them.
    const order: Array<Body | null> = [...playground.bodies, null];
    order.sort((a, b) => (a ? a.y : ball.y + BALL_RADIUS - feet) - (b ? b.y : ball.y + BALL_RADIUS - feet));
    for (const body of order) {
      if (!body) {
        drawBall(ctx, t);
        continue;
      }
      const player = players.get(body.id);
      if (player) drawBody(ctx, body, player, poses.get(body)!);
    }
    for (const leaver of leaving) {
      const s = Math.max(0, 1 - leaver.t / LEAVE_S);
      drawAvatar(ctx, leaver.player.avatar, leaver.body.x, leaver.body.y - feet * (1 - s), AVATAR_SIZE * (0.3 + 0.7 * s), {
        expression: 'hit',
        alpha: s,
        flip: leaver.body.facing < 0,
      });
    }

    // Name tags last, so a crowd never hides whose avatar is whose. A long name
    // by a wall slides inward, so it is never cut off; tags of avatars standing
    // side by side slide apart, up and down, so both can be read.
    const tags: Array<TagBox & { body: Body; player: Player }> = [];
    for (const body of playground.bodies) {
      const player = players.get(body.id);
      if (!player) continue;
      const half = tagHalf(ctx, player.name, t);
      const still = !body.driven && Math.hypot(body.vx, body.vy) < 30 && body.age >= DROP_S;
      tags.push({ body, player, half, x: playground.tagCentre(body.x, half * 2), y: body.y + feet + 26, still });
    }
    const shifts = spreadTags(tags, TAG_HEIGHT / 2 + 4, playground.height - Math.max(4, t.lip * 2) - TAG_HEIGHT / 2 - 4);
    const ease = dt > 0 ? 1 - Math.exp(-TAG_EASE * dt) : 1;
    tags.forEach((tag, i) => {
      const was = tagShift.get(tag.body.id) ?? 0;
      const shift = was + (shifts[i]! - was) * ease;
      tagShift.set(tag.body.id, shift);
      const alpha = tag.body.age < DROP_S ? Math.min(1, tag.body.age / DROP_S) : 1;
      drawNameTag(ctx, tag.player, tag.x, tag.y + shift, t, { alpha });
    });
    if (tagShift.size > tags.length) for (const id of tagShift.keys()) if (!playground.body(id)) tagShift.delete(id);
  };

  /** How wide a player's tag is drawn, for placing newcomers where both tags can be read. */
  const tagWidth = (name: string): number => {
    const t = tokens();
    if (g && t) return tagHalf(g, name, t) * 2;
    return name.length * 17 + 28 * 1.1;
  };

  /** Half the width of a name tag, as drawNameTag will draw it (28 px type). */
  const tagWidths = new Map<string, number>();
  let tagFont = '';
  const tagHalf = (ctx: CanvasRenderingContext2D, name: string, t: ThemeTokens): number => {
    const font = `${t['weight-display']} 28px ${t['font-display']}`;
    if (font !== tagFont) {
      tagFont = font;
      tagWidths.clear();
    }
    let half = tagWidths.get(name);
    if (half === undefined) {
      ctx.save();
      ctx.font = font;
      half = (ctx.measureText(name).width + 28 * 1.1) / 2;
      ctx.restore();
      tagWidths.set(name, half);
    }
    return half;
  };

  // --- Loop ---

  const loop = (time: number): void => {
    frame = 0;
    if (!running || disposed) return;
    if (!el.isConnected) {
      // Taken off the page without being stopped: let the page go.
      stopLoop();
      return;
    }
    const dt = last === null ? 0 : Math.min(0.1, Math.max(0, (time - last) / 1000));
    last = time;
    sound(advance(dt));
    draw(dt);
    frame = clock.request(loop);
  };

  const stopLoop = (): void => {
    if (frame) clock.cancel(frame);
    frame = 0;
    last = null;
    spare = 0;
  };

  // --- Pointer: click an avatar to see them (and kick them) ---

  const toFloor = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = canvas.getBoundingClientRect();
    if (!(box.width > 0) || !(box.height > 0)) return { x: -1, y: -1 };
    return { x: ((event.clientX - box.left) / box.width) * playground.width, y: ((event.clientY - box.top) / box.height) * playground.height };
  };
  canvas.addEventListener('click', (event) => {
    const at = toFloor(event);
    const body = playground.hit(at.x, at.y);
    if (body) options.onPick?.(body.id);
  });
  canvas.addEventListener('pointermove', (event) => {
    const at = toFloor(event);
    const next = playground.hit(at.x, at.y)?.id ?? null;
    if (next === hover) return;
    hover = next;
    canvas.style.cursor = next ? 'pointer' : '';
  });
  canvas.addEventListener('pointerleave', () => {
    hover = null;
    canvas.style.cursor = '';
  });

  if (typeof window !== 'undefined') window.addEventListener('resize', onResize);
  // Tags measured before the theme's font arrived are measured again.
  const onFonts = (): void => tagWidths.clear();
  const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
  fonts?.addEventListener?.('loadingdone', onFonts);

  return {
    el,
    playground,
    get running() {
      return running;
    },
    sync(room) {
      const result = playground.sync(room.players.map((p) => ({ id: p.id, connected: p.connected, tag: tagWidth(p.name) })));
      room.players.forEach((p, index) => {
        const was = players.get(p.id);
        players.set(p.id, asPlayer(p, was?.index ?? index));
      });
      for (const body of result.left) {
        const player = players.get(body.id);
        players.delete(body.id);
        sticks.delete(body.id);
        // Seen off with a quick shrink, only if anyone is watching.
        if (player && running) leaving.push({ body, player, t: 0 });
      }
      for (const id of result.joined) {
        const stick = sticks.get(id);
        if (stick) playground.setStick(id, stick.x, stick.y);
      }
      for (const p of room.players) if (!p.connected) sticks.delete(p.id);
    },
    input(playerId, x, y) {
      sticks.set(playerId, { x, y });
      playground.setStick(playerId, x, y);
    },
    clearInput() {
      sticks.clear();
      playground.clearSticks();
    },
    start() {
      if (running || disposed) return;
      running = true;
      el.dataset.running = 'true';
      measure();
      // Sticks held while the floor was away still count.
      for (const [id, stick] of sticks) playground.setStick(id, stick.x, stick.y);
      stopLoop();
      draw(0);
      frame = clock.request(loop);
    },
    stop() {
      if (!running) return;
      running = false;
      el.dataset.running = 'false';
      stopLoop();
      leaving = [];
      // Anyone mid-stride stops where they are.
      playground.halt();
    },
    advance,
    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      stopLoop();
      if (typeof window !== 'undefined') window.removeEventListener('resize', onResize);
      fonts?.removeEventListener?.('loadingdone', onFonts);
      el.remove();
    },
  };
}

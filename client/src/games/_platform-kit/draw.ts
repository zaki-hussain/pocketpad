// Drawing a side-view world on the TV, from the theme's tokens only: a
// parallax backdrop, tiles, movers, zones, links, bodies as their players'
// avatars, and the shared name tags on top. Only what the view shows is drawn,
// so long levels cost nothing extra.
//
// Used by: every group P game. Pass the game's own `ctx` as `art`.
//
//   render(g, alpha) {
//     drawScene(g, ctx, world, viewOf(cam, alpha), alpha, {
//       backdrop: 'city',
//       under: (g) => drawSwitches(g),                       // world coordinates, behind the bodies
//       tileColors: (tile) => (tile.tag ? gateColours(tile.tag) : undefined),   // a gate in its player's colour
//       drawTile: (g, tile, col, row, r) => drawPlacedBlock(g, tile, r),        // tiles with look 'custom'
//       bodies: { expression: (body, player) => (stunned(body) ? 'hit' : undefined) },
//     });
//   }
//
// Order inside drawScene: backdrop, zones behind (currents, wind, water's
// depth), tiles, movers, `under`, links, bodies, zones in front (water's veil
// and surface, lava), `over`, then name tags in stage coordinates so they stay
// readable at any zoom. Each piece is exported for a game that needs its own
// order.
//
// Token use, as in Flutter Rush, the first side-view game: world-ground for the
// sky (shaded with world-void in a cave), world-ground-2 for the parallax
// shapes and crates, world-wall and world-wall-edge for solid tiles and
// outlines, world-line for planks, ropes and markings, world-item for spikes
// and pickups, world-void for water, lava and pits, world-shadow for shading,
// world-bg past the level's edge; good,
// bad and warn for marker states. Player colours appear only through
// `tileColors`, markers' `color` and the avatars. Outlines are
// `outline-width` thick at zoom 1 and scale with the world.

import type { AvatarExpression } from '../../../../shared/avatar.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { TAU, clamp, lerp, visibleWorld, withCamera, worldToStage } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { GameContext, Player } from '../../sdk/types.ts';
import { gravityVector } from './bodies.ts';
import type { Body, Dir } from './bodies.ts';
import type { View } from './camera.ts';
import { linkEnd } from './links.ts';
import { tileTypeAt } from './physics.ts';
import type { TileType } from './tiles.ts';
import type { World } from './world.ts';

/** Smallest avatar on screen by default, in stage pixels: readable from the sofa in a small split view. */
export const AVATAR_MIN_PX = 56;
/**
 * Smallest name tag scale by default, however far the camera zooms out. The
 * shared tag's type is 28 px at scale 1, so 0.72 keeps it at about 20 px: the
 * floor every game's name tags keep to (Tank Tussle and the rest), readable
 * from the sofa. A game goes below it only by passing its own `minScale`.
 */
export const TAG_MIN_SCALE = 0.72;
/** Avatar size as a multiple of the body's box, by default. */
export const AVATAR_SCALE = 1.3;
/** The cave backdrop: how far world-void shades its open space, and its near rocks. */
const CAVE_SHADE = 0.3;
const CAVE_ROCK = 0.22;
/** Water: world-void behind the bodies, and a lighter veil over them. */
const WATER_DEPTH = 0.3;
const WATER_VEIL = 0.14;
/** How deep lava's glow reaches under its surface. */
const LAVA_GLOW = 60;

/** What drawing needs from the game: pass `ctx`. */
export type KitArt = Pick<GameContext, 'theme' | 'drawAvatar' | 'hud' | 'player'>;

/**
 * Parallax shapes behind the level, in theme colours. `plain` is the flat sky
 * (world-ground); hills, city and sky add shapes in world-ground-2; cave shades
 * the space with world-void and hangs darker rock from top and bottom.
 */
export type Backdrop = 'plain' | 'hills' | 'city' | 'cave' | 'sky';

/** Colours for one tile, overriding its look's token colours. */
export interface TileColors {
  fill?: string;
  edge?: string;
}

export interface BodyDrawOptions {
  /** An expression for a player's avatar; undefined: the kit's choice (asleep while disconnected, else idle). */
  expression?: (body: Body, player: Player) => AvatarExpression | undefined;
  /** 0..1, e.g. a ghost while respawning. Default 1. */
  alpha?: (body: Body) => number;
  /** Avatar size as a multiple of the body's box. Default 1.3. */
  size?: number;
  /**
   * Smallest avatar on screen, in stage pixels, however far the camera zooms
   * out (small split views). Default AVATAR_MIN_PX. 0: no floor.
   */
  minPx?: number;
  /** The avatar's pale sticker ring, for busy backdrops. Default false. */
  ring?: boolean;
  /** Draw inactive bodies too (faded). Default false. */
  inactive?: boolean;
  /** Which bodies to draw at all (one world shown in several viewports, each with its own bodies). Default: all. */
  show?: (body: Body) => boolean;
}

export interface NameTagOptions {
  /** Tag scale at zoom 1; it shrinks with the zoom down to `minScale`. Default 0.8. */
  scale?: number;
  /** The smallest tag scale, however far the camera zooms out. Default TAG_MIN_SCALE. */
  minScale?: number;
  /** Avatar size options used for the body, so the tag sits just above the drawn head. */
  size?: number;
  minPx?: number;
  /** Which bodies get a tag. Default: every active player body. */
  show?: (body: Body) => boolean;
}

export interface SceneOptions {
  /** Default 'plain'. */
  backdrop?: Backdrop;
  tileColors?: (tile: TileType, col: number, row: number) => TileColors | undefined;
  /** Draws tiles whose look is 'custom', in world coordinates; `rect` is the cell. */
  drawTile?: (g: CanvasRenderingContext2D, tile: TileType, col: number, row: number, rect: Rect) => void;
  /** World coordinates, after tiles and movers, before bodies: switches, gates, pickups. */
  under?: (g: CanvasRenderingContext2D) => void;
  /** World coordinates, after bodies and water, before name tags: effects. */
  over?: (g: CanvasRenderingContext2D) => void;
  bodies?: BodyDrawOptions;
  /** false: no name tags. */
  tags?: boolean | NameTagOptions;
}

/** Everything, in the order in the header, clipped to the view. */
export function drawScene(g: CanvasRenderingContext2D, art: KitArt, world: World, view: View, alpha: number, options: SceneOptions = {}): void {
  const t = art.theme;
  const vp = view.viewport;
  g.save();
  g.beginPath();
  g.rect(vp.x, vp.y, vp.w, vp.h);
  g.clip();
  drawBackdrop(g, t, view, options.backdrop ?? 'plain');
  withCamera(g, view.camera, vp, () => {
    drawOutside(g, t, world, view);
    drawZones(g, t, world, view, 'back');
    drawTiles(g, t, world, view, options);
    drawPlatforms(g, t, world, view, alpha);
    options.under?.(g);
    drawLinks(g, t, world, alpha);
    drawBodies(g, art, world, view, alpha, options.bodies ?? {});
    drawZones(g, t, world, view, 'front');
    options.over?.(g);
  });
  if (options.tags !== false) {
    const tagOptions: NameTagOptions = typeof options.tags === 'object' ? { ...options.tags } : {};
    if (tagOptions.size === undefined && options.bodies?.size !== undefined) tagOptions.size = options.bodies.size;
    if (tagOptions.minPx === undefined && options.bodies?.minPx !== undefined) tagOptions.minPx = options.bodies.minPx;
    drawNameTags(g, art, world, view, alpha, tagOptions);
  }
  g.restore();
}

/** The backdrop for a view: the sky, then two layers of shapes moving slower than the world. Stage coordinates (draws itself into the viewport). */
export function drawBackdrop(g: CanvasRenderingContext2D, theme: ThemeTokens, view: View, style: Backdrop): void {
  const vp = view.viewport;
  const cam = view.camera;
  g.save();
  g.beginPath();
  g.rect(vp.x, vp.y, vp.w, vp.h);
  g.clip();
  g.fillStyle = theme['world-ground'];
  g.fillRect(vp.x, vp.y, vp.w, vp.h);
  const cave = style === 'cave';
  if (cave) {
    // Rock all round: the open space in shade, so it reads as a hollow, never as land or sky.
    g.globalAlpha = CAVE_SHADE;
    g.fillStyle = theme['world-void'];
    g.fillRect(vp.x, vp.y, vp.w, vp.h);
    g.globalAlpha = 1;
  }
  if (style !== 'plain') {
    // Shapes a shade lighter than the sky; in a cave, darker rock in the gloom.
    g.fillStyle = cave ? theme['world-void'] : theme['world-ground-2'];
    const k = Math.max(0.35, cam.zoom);
    // Two layers, the far one paler and slower.
    for (const [factor, alpha, size] of [
      [0.12, 0.5, 1.4],
      [0.3, 1, 1],
    ] as const) {
      g.globalAlpha = cave ? alpha * CAVE_ROCK : alpha;
      const ox = cam.x * factor * cam.zoom;
      const oy = cam.y * factor * cam.zoom;
      drawLayer(g, style, vp, ox, oy, size * k, factor);
    }
    g.globalAlpha = 1;
  }
  g.restore();
}

/** The tiles the view shows, crumbling ones shaking. World coordinates (inside withCamera). */
export function drawTiles(
  g: CanvasRenderingContext2D,
  theme: ThemeTokens,
  world: World,
  view: View,
  options: Pick<SceneOptions, 'tileColors' | 'drawTile'> = {},
): void {
  const { level, state } = world;
  const t = level.tile;
  const seen = visibleWorld(view.camera, view.viewport);
  const c0 = Math.max(0, Math.floor(seen.x / t) - 1);
  const c1 = Math.min(level.cols - 1, Math.floor((seen.x + seen.w) / t) + 1);
  const r0 = Math.max(0, Math.floor(seen.y / t) - 1);
  const r1 = Math.min(level.rows - 1, Math.floor((seen.y + seen.h) / t) + 1);
  const shaking = new Map<number, number>();
  for (const k of state.crumbling) {
    if (k.gone) continue;
    const ms = world.tiles.types[k.tile]?.crumble?.ms ?? 1;
    shaking.set(k.row * level.cols + k.col, clamp((state.time - k.at) / ms, 0, 1));
  }
  const line = theme['outline-width'] * 2;
  for (let row = r0; row <= r1; row += 1) {
    for (let col = c0; col <= c1; col += 1) {
      const type = world.tiles.types[state.cells[row * level.cols + col]!];
      if (!type || type.look === 'none') continue;
      const x = col * t;
      const y = row * t;
      const colors = options.tileColors?.(type, col, row);
      if (type.look === 'custom') {
        options.drawTile?.(g, type, col, row, { x, y, w: t, h: t });
        continue;
      }
      const shake = shaking.get(row * level.cols + col);
      if (shake !== undefined) {
        g.save();
        g.translate(Math.sin(state.time * 0.09 + col * 1.7) * 3 * (0.4 + shake), 0);
      }
      drawTile(g, theme, world, type, col, row, x, y, t, line, colors, shake ?? 0);
      if (shake !== undefined) g.restore();
    }
  }
  // A soft shine along the open tops of ground and brick, one strip per run, so walkable surfaces read at once.
  const rad = Math.min(theme['radius-s'] * 1.2, t * 0.3);
  const inset = line * 1.2 + rad * 0.3;
  g.save();
  g.globalAlpha = 0.35;
  g.fillStyle = theme['world-ground-2'];
  for (let row = r0; row <= r1; row += 1) {
    let start = -1;
    for (let col = c0; col <= c1 + 1; col += 1) {
      const type = col <= c1 ? world.tiles.types[state.cells[row * level.cols + col]!] : undefined;
      const lit = !!type && massLook(type) && openSide(world, type, col, row - 1);
      if (lit && start < 0) start = col;
      if (lit || start < 0) continue;
      const first = world.tiles.types[state.cells[row * level.cols + start]!]!;
      const last = world.tiles.types[state.cells[row * level.cols + col - 1]!]!;
      const x0 = start * t + (openSide(world, first, start - 1, row) ? inset : 0);
      const x1 = col * t - (openSide(world, last, col, row) ? inset : 0);
      if (x1 > x0) {
        g.beginPath();
        g.roundRect(x0, row * t + line * 1.2, x1 - x0, Math.min(14, t * 0.2), 4);
        g.fill();
      }
      start = -1;
    }
  }
  g.restore();
}

/** Movers the view shows (look 'none' is skipped). World coordinates. */
export function drawPlatforms(g: CanvasRenderingContext2D, theme: ThemeTokens, world: World, view: View, alpha: number): void {
  const line = theme['outline-width'] * 2;
  for (const p of world.state.platforms) {
    if (p.look === 'none') continue;
    const x = lerp(p.px, p.x, alpha);
    const y = lerp(p.py, p.y, alpha);
    if (p.look === 'block') {
      crate(g, theme, x, y, p.w, p.h, line);
      continue;
    }
    const h = Math.min(p.h, Math.max(18, world.level.tile * 0.3));
    if (p.kind === 'solid' && p.h > h + 2) {
      // A solid mover deeper than a plank: drawn whole, so nobody expects to walk under it.
      g.beginPath();
      g.roundRect(x + line / 2, y + line / 2, p.w - line, p.h - line, theme['radius-s']);
      g.fillStyle = theme['world-wall'];
      g.fill();
      g.lineWidth = line;
      g.strokeStyle = theme['world-wall-edge'];
      g.stroke();
    }
    g.beginPath();
    g.roundRect(x + line / 2, y + line / 2, p.w - line, h - line, Math.min(theme['radius-s'], h / 2));
    g.fillStyle = theme['world-line'];
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = theme['world-wall-edge'];
    g.stroke();
  }
}

/**
 * Zones: 'back' draws currents, wind and the depth of water, behind the tiles;
 * 'front' draws water's veil, ripples and surface, and lava, over the bodies.
 * World coordinates.
 */
export function drawZones(g: CanvasRenderingContext2D, theme: ThemeTokens, world: World, view: View, layer: 'back' | 'front'): void {
  const time = world.state.time;
  const line = theme['outline-width'] * 2;
  for (const z of world.state.zones) {
    if (z.look === 'none' || z.w <= 0 || z.h <= 0) continue;
    const back = z.look === 'current' || z.look === 'wind';
    const water = z.look === 'water';
    if (!water && back !== (layer === 'back')) continue;
    g.save();
    g.beginPath();
    g.rect(z.x, z.y, z.w, z.h);
    g.clip();
    if (water && layer === 'back') {
      // The depth, behind the bodies: the pool reads at once, and a swimmer inside stays bright.
      g.globalAlpha = WATER_DEPTH;
      g.fillStyle = theme['world-void'];
      g.fillRect(z.x, z.y, z.w, z.h);
    } else if (back) {
      const len = Math.hypot(z.flowX, z.flowY);
      const ux = len > 0 ? z.flowX / len : 1;
      const uy = len > 0 ? z.flowY / len : 0;
      const spacing = 70;
      const travel = ((time / 1000) * Math.max(60, len)) % spacing;
      g.strokeStyle = theme['world-line'];
      g.lineWidth = line;
      g.lineCap = 'round';
      g.globalAlpha = z.look === 'wind' ? 0.35 : 0.5;
      const span = Math.hypot(z.w, z.h);
      const cx = z.x + z.w / 2;
      const cy = z.y + z.h / 2;
      for (let a = -span; a <= span; a += spacing) {
        for (let b = -span; b <= span; b += spacing * 0.8) {
          const shift = (Math.abs(Math.round(b / spacing)) % 2) * spacing * 0.5;
          const px = cx + ux * (a + travel + shift) - uy * b;
          const py = cy + uy * (a + travel + shift) + ux * b;
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(px + ux * 26, py + uy * 26);
          g.stroke();
        }
      }
    } else {
      const lava = z.look === 'lava';
      g.globalAlpha = lava ? 0.92 : WATER_VEIL;
      g.fillStyle = theme['world-void'];
      g.fillRect(z.x, z.y, z.w, z.h);
      if (lava) {
        // A glow under the surface, fading with depth, so lava never reads as a plain pit.
        g.fillStyle = theme.bad;
        const band = Math.min(z.h, LAVA_GLOW);
        for (const [deep, a] of [
          [1, 0.25],
          [0.6, 0.35],
          [0.3, 0.5],
        ] as const) {
          g.globalAlpha = a;
          g.fillRect(z.x, z.y, z.w, band * deep);
        }
      }
      g.globalAlpha = 1;
      if (water) {
        // Ripples drifting along under the surface, so water never reads as a pit.
        g.strokeStyle = theme['world-item'];
        g.lineWidth = line * 0.7;
        g.lineCap = 'round';
        g.globalAlpha = 0.28;
        g.beginPath();
        for (let row = 1, y = z.y + 34; y < z.y + z.h - 10; row += 1, y += 46) {
          const drift = (time * 0.012 * (row % 2 === 0 ? 1 : -1) + row * 53) % 150;
          for (let x = z.x - 150 + drift; x < z.x + z.w; x += 150) {
            g.moveTo(x, y);
            g.lineTo(x + 34, y);
          }
        }
        g.stroke();
        g.globalAlpha = 1;
      }
      // The surface: a gentle wave along the top, dark under light so it reads on any ground.
      g.beginPath();
      for (let x = z.x; x <= z.x + z.w + 8; x += 8) {
        const y = z.y + Math.sin(x * 0.03 + time * 0.004) * 4;
        if (x === z.x) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      if (!lava) {
        g.lineWidth = line * 1.6;
        g.strokeStyle = theme['world-wall-edge'];
        g.globalAlpha = 0.55;
        g.stroke();
      }
      g.lineWidth = line;
      g.strokeStyle = lava ? theme.bad : theme['world-item'];
      g.globalAlpha = lava ? 1 : 0.8;
      g.stroke();
      if (lava) {
        g.fillStyle = theme.warn;
        for (let i = 0; i < z.w / 90; i += 1) {
          const bx = z.x + ((i * 97 + time * 0.02) % z.w);
          const phase = (time * 0.0015 + i * 0.37) % 1;
          g.globalAlpha = 1 - phase;
          g.beginPath();
          g.arc(bx, z.y + 10 + (1 - phase) * 30, 3 + phase * 5, 0, TAU);
          g.fill();
        }
      }
    }
    g.restore();
  }
}

/** Links as ropes, rods and springs. World coordinates. */
export function drawLinks(g: CanvasRenderingContext2D, theme: ThemeTokens, world: World, alpha: number): void {
  for (const l of world.state.links) {
    const a = world.state.bodies.find((b) => b.id === l.a);
    const end = linkEnd(world, l);
    if (!a || !end || !a.active) continue;
    const ax = lerp(a.px, a.x, alpha);
    const ay = lerp(a.py, a.y, alpha);
    let bx = end.x;
    let by = end.y;
    if (l.b !== null) {
      const b = world.state.bodies.find((o) => o.id === l.b);
      if (b && !b.active) continue;
      if (b) {
        bx = lerp(b.px, b.x, alpha);
        by = lerp(b.py, b.y, alpha);
      }
    } else if (l.on !== null) {
      const p = world.state.platforms.find((pl) => pl.id === l.on);
      if (p) {
        bx = lerp(p.px, p.x, alpha) + l.x;
        by = lerp(p.py, p.y, alpha) + l.y;
      }
    }
    const thick = l.mode === 'rod' ? 9 : 7;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    if (l.mode === 'spring') {
      const n = 10;
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      g.moveTo(ax, ay);
      for (let i = 1; i < n; i += 1) {
        const k = i / n;
        const side = (i % 2 === 0 ? 1 : -1) * 10;
        g.lineTo(ax + dx * k + nx * side, ay + dy * k + ny * side);
      }
      g.lineTo(bx, by);
    } else {
      // A rope sags a little when slack.
      const dist = Math.hypot(bx - ax, by - ay);
      const sag = l.mode === 'rope' ? Math.max(0, l.length - dist) * 0.5 : 0;
      g.moveTo(ax, ay);
      g.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + sag, bx, by);
    }
    g.strokeStyle = theme['world-wall-edge'];
    g.lineWidth = thick;
    g.stroke();
    g.strokeStyle = theme['world-line'];
    g.lineWidth = thick * 0.45;
    g.stroke();
  }
}

/**
 * Bodies: players as their avatars (turned to their gravity, facing their way,
 * squashed on landing and stretched on take-off), boxes as crates; 'other'
 * bodies are left to the game. World coordinates.
 */
export function drawBodies(g: CanvasRenderingContext2D, art: KitArt, world: World, view: View, alpha: number, options: BodyDrawOptions = {}): void {
  const t = art.theme;
  const zoom = view.camera.zoom;
  const line = t['outline-width'] * 2;
  const time = world.state.time;
  for (const b of world.state.bodies) {
    if (!b.active && !options.inactive) continue;
    if (options.show && !options.show(b)) continue;
    const x = lerp(b.px, b.x, alpha);
    const y = lerp(b.py, b.y, alpha);
    const fade = (options.alpha?.(b) ?? 1) * (b.active ? 1 : 0.4);
    if (b.kind === 'box') {
      g.globalAlpha = fade;
      crate(g, t, x - b.w / 2, y - b.h / 2, b.w, b.h, line);
      g.globalAlpha = 1;
      continue;
    }
    if (b.kind !== 'player') continue;
    const player = art.player(b.id);
    if (!player) continue;
    const size = avatarSize(b, zoom, options.size, options.minPx);
    // Squash on landing, stretch on take-off.
    let sx = 1;
    let sy = 1;
    const sinceLand = time - b.landedAt;
    const sinceJump = time - b.jumpedAt;
    if (sinceLand >= 0 && sinceLand < 170) {
      const k = clamp(b.landSpeed / 1400, 0, 1) * 0.28 * (1 - sinceLand / 170);
      sx += k;
      sy -= k;
    } else if (sinceJump >= 0 && sinceJump < 150) {
      const k = 0.16 * (1 - sinceJump / 150);
      sx -= k * 0.7;
      sy += k;
    }
    // Feet on the box's floor, whatever the size and squash.
    const gv = gravityVector(b.gravity);
    const drop = gv.x === 0 ? b.h / 2 - (size * sy) / 2 : b.w / 2 - (size * sy) / 2;
    const flip = (b.facing < 0) !== (b.gravity === 'up');
    art.drawAvatar(g, player, x + gv.x * drop, y + gv.y * drop, size, {
      expression: options.expression?.(b, player) ?? (player.connected ? 'idle' : 'asleep'),
      rotation: b.angle,
      scaleX: sx,
      scaleY: sy,
      flip,
      alpha: fade,
      ...(options.ring ? { ring: true } : {}),
    });
  }
}

/** The shared name tags, above each head (away from its gravity). Stage coordinates: call outside withCamera. */
export function drawNameTags(g: CanvasRenderingContext2D, art: KitArt, world: World, view: View, alpha: number, options: NameTagOptions = {}): void {
  const vp = view.viewport;
  const zoom = view.camera.zoom;
  const base = options.scale ?? 0.8;
  const scale = clamp(base * zoom, Math.min(base, options.minScale ?? TAG_MIN_SCALE), base);
  g.save();
  g.beginPath();
  g.rect(vp.x, vp.y, vp.w, vp.h);
  g.clip();
  for (const b of world.state.bodies) {
    if (b.kind !== 'player') continue;
    if (options.show ? !options.show(b) : !b.active) continue;
    const player = art.player(b.id);
    if (!player) continue;
    const x = lerp(b.px, b.x, alpha);
    const y = lerp(b.py, b.y, alpha);
    const size = avatarSize(b, zoom, options.size, options.minPx);
    const gv = gravityVector(b.gravity);
    const feet = gv.x === 0 ? b.h / 2 : b.w / 2;
    // The head is the far side from the feet; the tag goes past it on screen.
    const head = worldToStage(view.camera, vp, { x: x + gv.x * (feet - size), y: y + gv.y * (feet - size) });
    const gap = 22 * scale;
    const below = b.gravity === 'up';
    art.hud.nameTag(g, player, head.x, below ? head.y + gap : head.y - gap, { scale });
  }
  g.restore();
}

/** Level furniture every puzzle game shares, so they look like sisters. */
export type MarkerKind = 'exit' | 'switch' | 'plate' | 'pickup' | 'anchor' | 'lamp';

export interface MarkerOptions {
  /** Open exit, thrown switch, pressed plate, lit lamp. Default false. */
  on?: boolean;
  /** A colour of the game's, such as a player's colour for something only they can use. Default: tokens. */
  color?: string;
  alpha?: number;
}

/** A marker centred on (x, y), `size` across, in whatever coordinates `g` is in. */
export function drawMarker(
  g: CanvasRenderingContext2D,
  theme: ThemeTokens,
  kind: MarkerKind,
  x: number,
  y: number,
  size: number,
  options: MarkerOptions = {},
): void {
  const line = Math.max(2, theme['outline-width'] * 2 * (size / 64));
  const on = options.on ?? false;
  const edge = theme['world-wall-edge'];
  g.save();
  g.globalAlpha *= options.alpha ?? 1;
  g.lineWidth = line;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = edge;
  const r = size / 2;
  if (kind === 'exit') {
    // A door: an arch, dark when shut, open and bright when on.
    const w = size * 0.72;
    const h = size;
    const left = x - w / 2;
    const top = y - h / 2;
    g.beginPath();
    g.moveTo(left, top + h);
    g.lineTo(left, top + w / 2);
    g.arc(x, top + w / 2, w / 2, Math.PI, 0);
    g.lineTo(left + w, top + h);
    g.closePath();
    g.fillStyle = options.color ?? (on ? theme.good : theme['world-void']);
    g.fill();
    g.stroke();
    if (on) {
      g.globalAlpha *= 0.5;
      g.fillStyle = theme['world-item'];
      g.beginPath();
      g.arc(x, top + w / 2, w * 0.28, 0, TAU);
      g.fill();
    } else {
      g.fillStyle = theme['world-line'];
      g.beginPath();
      g.arc(left + w * 0.72, top + h * 0.6, line, 0, TAU);
      g.fill();
    }
  } else if (kind === 'switch') {
    // A lever on a base, thrown to the right when on.
    const baseW = size * 0.7;
    const baseH = size * 0.22;
    const angle = on ? 0.6 : -0.6;
    const tipX = x + Math.sin(angle) * size * 0.55;
    const tipY = y + r - baseH - Math.cos(angle) * size * 0.55;
    g.beginPath();
    g.moveTo(x, y + r - baseH);
    g.lineTo(tipX, tipY);
    g.lineWidth = line * 1.6;
    g.strokeStyle = edge;
    g.stroke();
    g.beginPath();
    g.arc(tipX, tipY, size * 0.13, 0, TAU);
    g.fillStyle = options.color ?? (on ? theme.good : theme.warn);
    g.fill();
    g.lineWidth = line;
    g.stroke();
    g.beginPath();
    g.roundRect(x - baseW / 2, y + r - baseH, baseW, baseH, baseH / 2);
    g.fillStyle = theme['world-wall'];
    g.fill();
    g.stroke();
  } else if (kind === 'plate') {
    // A pressure plate: raised when free, flush and lit when pressed.
    const w = size;
    const h = size * (on ? 0.12 : 0.24);
    g.beginPath();
    g.roundRect(x - w / 2, y + r - h, w, h, Math.min(h / 2, 6));
    g.fillStyle = options.color ?? (on ? theme.good : theme['world-line']);
    g.fill();
    g.stroke();
  } else if (kind === 'pickup') {
    // A gem.
    g.beginPath();
    g.moveTo(x, y - r * 0.9);
    g.lineTo(x + r * 0.7, y - r * 0.2);
    g.lineTo(x, y + r * 0.9);
    g.lineTo(x - r * 0.7, y - r * 0.2);
    g.closePath();
    g.fillStyle = options.color ?? theme['world-item'];
    g.fill();
    // The lower facet in shade, so a light gem still reads on light ground.
    g.save();
    g.globalAlpha *= 0.45;
    g.fillStyle = theme['world-wall-edge'];
    g.beginPath();
    g.moveTo(x - r * 0.7, y - r * 0.2);
    g.lineTo(x + r * 0.7, y - r * 0.2);
    g.lineTo(x, y + r * 0.9);
    g.closePath();
    g.fill();
    g.restore();
    g.beginPath();
    g.moveTo(x, y - r * 0.9);
    g.lineTo(x + r * 0.7, y - r * 0.2);
    g.lineTo(x, y + r * 0.9);
    g.lineTo(x - r * 0.7, y - r * 0.2);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.moveTo(x - r * 0.7, y - r * 0.2);
    g.lineTo(x + r * 0.7, y - r * 0.2);
    g.lineWidth = line * 0.6;
    g.stroke();
  } else if (kind === 'anchor') {
    // A ring to grab.
    g.beginPath();
    g.arc(x, y, r * 0.55, 0, TAU);
    g.lineWidth = line * 2.2;
    g.strokeStyle = edge;
    g.stroke();
    g.lineWidth = line * 1.1;
    g.strokeStyle = options.color ?? (on ? theme.good : theme['world-line']);
    g.stroke();
  } else {
    // A lamp: a bulb, with rays when lit.
    if (on) {
      g.strokeStyle = options.color ?? theme.warn;
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * TAU;
        g.beginPath();
        g.moveTo(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62);
        g.lineTo(x + Math.cos(a) * r * 0.95, y + Math.sin(a) * r * 0.95);
        g.stroke();
      }
      g.strokeStyle = edge;
    }
    g.beginPath();
    g.arc(x, y, r * 0.42, 0, TAU);
    g.fillStyle = on ? (options.color ?? theme.warn) : theme['world-wall'];
    g.fill();
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Inside
// ---------------------------------------------------------------------------

/** The avatar's size in world units: a multiple of the box, never under `minPx` on screen. */
function avatarSize(b: Body, zoom: number, size = AVATAR_SCALE, minPx = AVATAR_MIN_PX): number {
  const want = Math.max(b.w, b.h) * size;
  return zoom > 0 && minPx > 0 ? Math.max(want, minPx / zoom) : want;
}

/** Past the level's edges: world-bg, so the level's shape reads in a fit view. */
function drawOutside(g: CanvasRenderingContext2D, theme: ThemeTokens, world: World, view: View): void {
  const seen = visibleWorld(view.camera, view.viewport);
  const { width, height, edges } = world.level;
  g.fillStyle = theme['world-bg'];
  const pad = 2;
  if (seen.x < 0 && edges.left === 'solid') g.fillRect(seen.x - pad, seen.y - pad, -seen.x + pad, seen.h + pad * 2);
  if (seen.x + seen.w > width && edges.right === 'solid') g.fillRect(width, seen.y - pad, seen.x + seen.w - width + pad, seen.h + pad * 2);
  if (seen.y < 0 && edges.top === 'solid') g.fillRect(seen.x - pad, seen.y - pad, seen.w + pad * 2, -seen.y + pad);
  if (seen.y + seen.h > height && edges.bottom === 'solid') g.fillRect(seen.x - pad, height, seen.w + pad * 2, seen.y + seen.h - height + pad);
}

/** A cheap repeatable number from a few integers (no Math.random in the kit). */
function hash(a: number, b = 0): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** One parallax layer of a backdrop, in stage coordinates. */
function drawLayer(g: CanvasRenderingContext2D, style: Backdrop, vp: Rect, ox: number, oy: number, k: number, factor: number): void {
  const seed = Math.round(factor * 100);
  if (style === 'hills') {
    const radius = 260 * k;
    const spacing = 520 * k;
    const base = vp.y + vp.h - (factor < 0.2 ? 0.18 : 0.02) * vp.h - oy * 0.15;
    const first = Math.floor((ox - radius) / spacing);
    for (let i = first; i * spacing - ox < vp.w + radius; i += 1) {
      const cx = vp.x + i * spacing - ox;
      const rr = radius * (0.75 + hash(i, seed) * 0.5);
      g.beginPath();
      g.arc(cx, base + rr * 0.45, rr, Math.PI, 0);
      g.lineTo(cx + rr, vp.y + vp.h);
      g.lineTo(cx - rr, vp.y + vp.h);
      g.fill();
    }
    g.fillRect(vp.x, base + radius * 0.4, vp.w, vp.y + vp.h - base);
  } else if (style === 'city') {
    const spacing = 150 * k;
    const first = Math.floor(ox / spacing) - 1;
    const ground = vp.y + vp.h - oy * 0.1;
    for (let i = first; i * spacing - ox < vp.w + spacing; i += 1) {
      const left = vp.x + i * spacing - ox;
      const tall = (factor < 0.2 ? 0.45 : 0.3) * vp.h * (0.5 + hash(i, seed));
      const w = spacing * (0.7 + hash(i, seed + 1) * 0.28);
      g.fillRect(left, ground - tall, w, tall + vp.h);
      if (hash(i, seed + 2) > 0.5) g.fillRect(left + w * 0.3, ground - tall - 30 * k, w * 0.16, 30 * k);
    }
  } else if (style === 'cave') {
    const spacing = 170 * k;
    const first = Math.floor(ox / spacing) - 1;
    for (let i = first; i * spacing - ox < vp.w + spacing; i += 1) {
      const cx = vp.x + i * spacing - ox;
      const top = (factor < 0.2 ? 0.3 : 0.18) * vp.h * (0.4 + hash(i, seed));
      const bottom = (factor < 0.2 ? 0.3 : 0.18) * vp.h * (0.4 + hash(i, seed + 3));
      const w = spacing * (0.5 + hash(i, seed + 1) * 0.4);
      g.beginPath();
      g.moveTo(cx - w / 2, vp.y);
      g.lineTo(cx, vp.y + top);
      g.lineTo(cx + w / 2, vp.y);
      g.fill();
      g.beginPath();
      g.moveTo(cx - w / 2, vp.y + vp.h);
      g.lineTo(cx, vp.y + vp.h - bottom);
      g.lineTo(cx + w / 2, vp.y + vp.h);
      g.fill();
    }
  } else if (style === 'sky') {
    const spacingX = 420 * k;
    const spacingY = 300 * k;
    const fx = Math.floor(ox / spacingX) - 1;
    const fy = Math.floor(oy / spacingY) - 1;
    for (let i = fx; i * spacingX - ox < vp.w + spacingX; i += 1) {
      for (let j = fy; j * spacingY - oy < vp.h + spacingY; j += 1) {
        if (hash(i * 31 + j, seed) < 0.45) continue;
        const cx = vp.x + i * spacingX - ox + hash(i, j + seed) * spacingX * 0.5;
        const cy = vp.y + j * spacingY - oy + hash(j, i + seed) * spacingY * 0.5;
        const r = 38 * k * (0.7 + hash(i + j, seed) * 0.6);
        g.beginPath();
        g.arc(cx, cy, r, 0, TAU);
        g.arc(cx + r * 1.1, cy + r * 0.25, r * 0.8, 0, TAU);
        g.arc(cx - r * 1.05, cy + r * 0.3, r * 0.7, 0, TAU);
        g.fill();
        g.fillRect(cx - r * 1.05, cy + r * 0.3, r * 2.15, r * 0.7);
      }
    }
  }
}

/** Looks that merge with each other into one mass, outlined only where open. */
function massLook(type: TileType | undefined): boolean {
  return !!type && (type.look === 'ground' || type.look === 'brick');
}

function neighbour(world: World, col: number, row: number): TileType {
  return tileTypeAt(world, col, row);
}

/** True where the side is open: outline it. Past a solid edge counts as closed. */
function openSide(world: World, type: TileType, col: number, row: number): boolean {
  const n = neighbour(world, col, row);
  if (n.name === 'invisible' && n.look === 'none' && n.kind === 'solid') return false;
  return !(massLook(type) && massLook(n));
}

function drawTile(
  g: CanvasRenderingContext2D,
  theme: ThemeTokens,
  world: World,
  type: TileType,
  col: number,
  row: number,
  x: number,
  y: number,
  t: number,
  line: number,
  colors: TileColors | undefined,
  shake: number,
): void {
  const edge = colors?.edge ?? theme['world-wall-edge'];
  switch (type.look) {
    case 'ground':
    case 'brick': {
      const top = openSide(world, type, col, row - 1);
      const bottom = openSide(world, type, col, row + 1);
      const left = openSide(world, type, col - 1, row);
      const right = openSide(world, type, col + 1, row);
      const rad = Math.min(theme['radius-s'] * 1.2, t * 0.3);
      const tl = top && left ? rad : 0;
      const tr = top && right ? rad : 0;
      const br = bottom && right ? rad : 0;
      const bl = bottom && left ? rad : 0;
      // Fill a hair past closed sides so neighbours meet without a seam.
      const ex = 0.6;
      const fx = x - (left ? 0 : ex);
      const fy = y - (top ? 0 : ex);
      const fw = t + (left ? 0 : ex) + (right ? 0 : ex);
      const fh = t + (top ? 0 : ex) + (bottom ? 0 : ex);
      g.beginPath();
      g.roundRect(fx, fy, fw, fh, [tl, tr, br, bl]);
      g.fillStyle = colors?.fill ?? theme['world-wall'];
      g.fill();
      if (type.look === 'brick') {
        g.save();
        g.clip();
        g.strokeStyle = edge;
        g.lineWidth = line * 0.4;
        g.globalAlpha = 0.55;
        g.beginPath();
        for (let k = 1; k < 2; k += 1) {
          g.moveTo(x, y + (t * k) / 2);
          g.lineTo(x + t, y + (t * k) / 2);
        }
        const shift = (row % 2) * (t / 2);
        g.moveTo(x + t / 2 - shift / 2, y);
        g.lineTo(x + t / 2 - shift / 2, y + t / 2);
        g.moveTo(x + (shift === 0 ? 0 : t / 2) + t / 4, y + t / 2);
        g.lineTo(x + (shift === 0 ? 0 : t / 2) + t / 4, y + t);
        g.stroke();
        g.restore();
      }
      // Outline the open sides only.
      g.strokeStyle = edge;
      g.lineWidth = line;
      g.lineCap = 'round';
      const h = line / 2;
      g.beginPath();
      if (top) {
        g.moveTo(x + tl, y + h);
        g.lineTo(x + t - tr, y + h);
      }
      if (right) {
        g.moveTo(x + t - h, y + tr);
        g.lineTo(x + t - h, y + t - br);
      }
      if (bottom) {
        g.moveTo(x + t - br, y + t - h);
        g.lineTo(x + bl, y + t - h);
      }
      if (left) {
        g.moveTo(x + h, y + t - bl);
        g.lineTo(x + h, y + tl);
      }
      g.stroke();
      g.beginPath();
      if (tl) g.arc(x + tl, y + tl, tl - h, Math.PI, Math.PI * 1.5);
      if (tr) {
        g.moveTo(x + t - tr, y + h);
        g.arc(x + t - tr, y + tr, tr - h, Math.PI * 1.5, TAU);
      }
      if (br) {
        g.moveTo(x + t - h, y + t - br);
        g.arc(x + t - br, y + t - br, br - h, 0, Math.PI / 2);
      }
      if (bl) {
        g.moveTo(x + bl, y + t - h);
        g.arc(x + bl, y + t - bl, bl - h, Math.PI / 2, Math.PI);
      }
      g.stroke();
      return;
    }
    case 'platform': {
      const h = Math.max(14, t * 0.26);
      const joinL = neighbour(world, col - 1, row).look === 'platform';
      const joinR = neighbour(world, col + 1, row).look === 'platform';
      const r = Math.min(theme['radius-s'], h / 2);
      g.beginPath();
      g.roundRect(x + (joinL ? -0.6 : line / 2), y + line / 2, t + (joinL ? 0.6 : -line / 2) + (joinR ? 0.6 : -line / 2), h - line, [joinL ? 0 : r, joinR ? 0 : r, joinR ? 0 : r, joinL ? 0 : r]);
      g.fillStyle = colors?.fill ?? theme['world-line'];
      g.fill();
      g.strokeStyle = edge;
      g.lineWidth = line;
      g.beginPath();
      g.moveTo(x + (joinL ? 0 : r), y + line / 2);
      g.lineTo(x + t - (joinR ? 0 : r), y + line / 2);
      g.moveTo(x + (joinL ? 0 : r), y + h - line / 2);
      g.lineTo(x + t - (joinR ? 0 : r), y + h - line / 2);
      if (!joinL) {
        g.moveTo(x + r, y + line / 2);
        g.arc(x + r, y + h / 2, h / 2 - line / 2, Math.PI * 1.5, Math.PI / 2, true);
      }
      if (!joinR) {
        g.moveTo(x + t - r, y + line / 2);
        g.arc(x + t - r, y + h / 2, h / 2 - line / 2, Math.PI * 1.5, Math.PI / 2);
      }
      g.stroke();
      return;
    }
    case 'spikes': {
      spikes(g, theme, x, y, t, type.facing ?? 'up', line, colors);
      return;
    }
    case 'crumble': {
      g.beginPath();
      g.roundRect(x + line / 2, y + line / 2, t - line, t - line, theme['radius-s']);
      g.fillStyle = colors?.fill ?? theme['world-ground-2'];
      g.fill();
      g.strokeStyle = edge;
      g.lineWidth = line;
      g.stroke();
      // Cracks, deeper as it shakes.
      g.lineWidth = line * 0.6;
      g.beginPath();
      g.moveTo(x + t * 0.2, y + t * 0.3);
      g.lineTo(x + t * 0.45, y + t * 0.5);
      g.lineTo(x + t * 0.35, y + t * 0.8);
      g.moveTo(x + t * 0.45, y + t * 0.5);
      g.lineTo(x + t * (0.7 + shake * 0.15), y + t * 0.4);
      if (shake > 0.3) {
        g.moveTo(x + t * 0.7, y + t * 0.4);
        g.lineTo(x + t * 0.8, y + t * 0.75);
      }
      g.stroke();
      return;
    }
    case 'block': {
      crate(g, theme, x, y, t, t, line, colors);
      return;
    }
    case 'gate': {
      g.fillStyle = theme['world-shadow'];
      g.fillRect(x, y, t, t);
      const bars = 3;
      const bw = t * 0.14;
      for (let i = 0; i < bars; i += 1) {
        const bx = x + ((i + 0.5) * t) / bars - bw / 2;
        g.beginPath();
        g.roundRect(bx, y - 0.5, bw, t + 1, bw / 2);
        g.fillStyle = colors?.fill ?? theme['world-line'];
        g.fill();
        g.strokeStyle = edge;
        g.lineWidth = line * 0.6;
        g.stroke();
      }
      const openUp = neighbour(world, col, row - 1).look !== 'gate';
      const openDown = neighbour(world, col, row + 1).look !== 'gate';
      g.fillStyle = edge;
      if (openUp) g.fillRect(x, y, t, line * 1.2);
      if (openDown) g.fillRect(x, y + t - line * 1.2, t, line * 1.2);
      return;
    }
    case 'panel': {
      g.beginPath();
      g.roundRect(x + line / 2, y + line / 2, t - line, t - line, theme['radius-s'] * 0.6);
      g.fillStyle = colors?.fill ?? theme['world-ground-2'];
      g.fill();
      g.strokeStyle = edge;
      g.lineWidth = line;
      g.stroke();
      return;
    }
    default:
      return;
  }
}

/** A row of three spikes along the side of the cell they stand on, pointing `facing`. */
function spikes(g: CanvasRenderingContext2D, theme: ThemeTokens, x: number, y: number, t: number, facing: Dir, line: number, colors: TileColors | undefined): void {
  g.save();
  g.translate(x + t / 2, y + t / 2);
  g.rotate(facing === 'up' ? 0 : facing === 'down' ? Math.PI : facing === 'left' ? -Math.PI / 2 : Math.PI / 2);
  const n = 3;
  const w = t / n;
  const h = t * 0.62;
  const base = t / 2;
  g.beginPath();
  for (let i = 0; i < n; i += 1) {
    const left = -t / 2 + i * w;
    g.moveTo(left + line * 0.3, base);
    g.lineTo(left + w / 2, base - h);
    g.lineTo(left + w - line * 0.3, base);
  }
  g.closePath();
  g.fillStyle = colors?.fill ?? theme['world-item'];
  g.fill();
  g.strokeStyle = colors?.edge ?? theme['world-wall-edge'];
  g.lineWidth = line * 0.8;
  g.lineJoin = 'round';
  g.stroke();
  g.fillStyle = colors?.edge ?? theme['world-wall-edge'];
  g.fillRect(-t / 2, base - line, t, line);
  g.restore();
}

/** A crate: boxes, block tiles, block movers. */
function crate(g: CanvasRenderingContext2D, theme: ThemeTokens, x: number, y: number, w: number, h: number, line: number, colors?: TileColors): void {
  const edge = colors?.edge ?? theme['world-wall-edge'];
  g.beginPath();
  g.roundRect(x + line / 2, y + line / 2, w - line, h - line, theme['radius-s'] * 0.6);
  g.fillStyle = colors?.fill ?? theme['world-ground-2'];
  g.fill();
  g.strokeStyle = edge;
  g.lineWidth = line;
  g.stroke();
  const inset = Math.min(w, h) * 0.18;
  g.lineWidth = line * 0.7;
  g.beginPath();
  g.rect(x + inset, y + inset, w - inset * 2, h - inset * 2);
  g.moveTo(x + inset, y + h - inset);
  g.lineTo(x + w - inset, y + inset);
  g.stroke();
}

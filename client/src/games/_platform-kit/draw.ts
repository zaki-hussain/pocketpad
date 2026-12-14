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
// Order inside drawScene: backdrop, zones behind (currents, wind), tiles,
// movers, `under`, links, bodies, zones in front (water, lava), `over`, then
// name tags in stage coordinates so they stay readable at any zoom. Each piece
// is exported for a game that needs its own order.
//
// Token use: world-bg and world-ground-2 for the backdrop, world-wall and
// world-wall-edge for solid tiles, world-ground for walkable surfaces,
// world-line for planks and markings, world-void for lava and pits,
// world-item for pickups and crates, world-shadow for shading; good, bad and
// warn for marker states. Player colours appear only through `tileColors`,
// markers' `color` and the avatars.

import type { AvatarExpression } from '../../../../shared/avatar.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { GameContext, Player } from '../../sdk/types.ts';
import type { Body } from './bodies.ts';
import type { View } from './camera.ts';
import type { TileType } from './tiles.ts';
import type { World } from './world.ts';

/** What drawing needs from the game: pass `ctx`. */
export type KitArt = Pick<GameContext, 'theme' | 'drawAvatar' | 'hud' | 'player'>;

/** Parallax shapes behind the level, in theme colours. `plain` is the flat world-bg. */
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
  /** The avatar's pale sticker ring, for busy backdrops. Default false. */
  ring?: boolean;
  /** Draw inactive bodies too (faded). Default false. */
  inactive?: boolean;
}

export interface NameTagOptions {
  /** Default 0.8, smaller in small views. */
  scale?: number;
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
  throw new Error('platform-kit: not built yet');
}

/** The backdrop for a view: world-bg, then two layers of shapes moving slower than the world. Stage coordinates (draws itself into the viewport). */
export function drawBackdrop(g: CanvasRenderingContext2D, theme: ThemeTokens, view: View, style: Backdrop): void {
  throw new Error('platform-kit: not built yet');
}

/** The tiles the view shows, crumbling ones shaking. World coordinates (inside withCamera). */
export function drawTiles(
  g: CanvasRenderingContext2D,
  theme: ThemeTokens,
  world: World,
  view: View,
  options: Pick<SceneOptions, 'tileColors' | 'drawTile'> = {},
): void {
  throw new Error('platform-kit: not built yet');
}

/** Movers the view shows (look 'none' is skipped). World coordinates. */
export function drawPlatforms(g: CanvasRenderingContext2D, theme: ThemeTokens, world: World, view: View, alpha: number): void {
  throw new Error('platform-kit: not built yet');
}

/** Zones: 'back' draws currents and wind, 'front' draws water and lava over the bodies. World coordinates. */
export function drawZones(g: CanvasRenderingContext2D, theme: ThemeTokens, world: World, view: View, layer: 'back' | 'front'): void {
  throw new Error('platform-kit: not built yet');
}

/** Links as ropes, rods and springs. World coordinates. */
export function drawLinks(g: CanvasRenderingContext2D, theme: ThemeTokens, world: World, alpha: number): void {
  throw new Error('platform-kit: not built yet');
}

/**
 * Bodies: players as their avatars (turned to their gravity, facing their way,
 * squashed on landing and stretched on take-off), boxes as crates; 'other'
 * bodies are left to the game. World coordinates.
 */
export function drawBodies(g: CanvasRenderingContext2D, art: KitArt, world: World, view: View, alpha: number, options: BodyDrawOptions = {}): void {
  throw new Error('platform-kit: not built yet');
}

/** The shared name tags, above each head (away from its gravity). Stage coordinates: call outside withCamera. */
export function drawNameTags(g: CanvasRenderingContext2D, art: KitArt, world: World, view: View, alpha: number, options: NameTagOptions = {}): void {
  throw new Error('platform-kit: not built yet');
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
  throw new Error('platform-kit: not built yet');
}

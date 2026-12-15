// The platform kit: what the side-view games of group P share. Game code like
// theirs, on the frozen SDK, with the same rules: theme colours only, avatars
// through drawAvatar, no Date or Math.random. The world never touches ctx or
// the DOM, so levels can be built, stepped and tested headlessly.
//
// Import from this file:  import { createWorld, stepWorld, ... } from '../_platform-kit/index.ts';
//
//   tuning.ts     the feel: named constants, Tuning (world-wide and per body), jumpFor()
//   tiles.ts      tile types: empty, solid, one-way, hazard; looks, tags, crumbling
//   level.ts      levels as text: a grid, a legend, things with ids, links; parse, validate, stitch
//   world.ts      plain-data state, the fixed step, events, hooks, tiles changed at run time, queries
//   bodies.ts     players, boxes: gravity four ways, jumps, wall jumps, contacts and touches
//   platforms.ts  movers that carry riders: on paths, sent to stops, aimed by the game
//   zones.ts      water, lava, currents and wind; rising liquid
//   links.ts      ropes, rods and springs, body to point or body to body
//   camera.ts     fit, follow and auto-scroll cameras; edge rules; shake; split views
//   draw.ts       the scene from tokens: backdrop, tiles, movers, zones, avatars, name tags, markers
//   pad.ts        a phone's stick and jump button onto a body
//   teams.ts      teams for puzzle levels played as racing copies
//   levels/sample.ts  a level using every feature (import it from there)
//
// A game in outline:
//
//   create   const level = parseLevel(LEVEL, makeTileset(MY_TILES));
//            const world = createWorld(level, { seed, tuning: { ... }, hooks: { solidFor, forces } });
//            thingsOf(level, 'spawn').forEach((s, i) => addBody(world, { id: ctx.players[i]!.id, x: s.x, y: s.y }));
//            const cam = createCamera(world, { mode: 'fit' });   // or 'follow', or 'scroll' for runners
//   update   for (const p of ctx.players) readPad(ctx.input, p, getBody(world, p.id)!);
//            for (const e of stepWorld(world, STEP_MS)) { ... 'land', 'hazard', 'touch', 'out' ... }
//            updateCamera(cam, world, world.state.bodies, STEP_MS);
//            if (bodiesIn(world, thingRect(exit)).length === team.length) win();
//   render   drawScene(g, ctx, world, viewOf(cam, alpha), alpha, { backdrop: 'hills', under: drawMyThings });
//   save     ctx.checkpoint({ ..., world: saveWorld(world) })  ->  createWorld(level, { state: resume.world })
//
// Room on the TV: PLAY_AREA is the TV-safe area under a one-row score strip.
// The strip wraps to two rows at 11-12 players (at 8 with three-digit scores,
// sooner with hearts), and the round clock reaches below its first row in the
// top-right corner: use playArea({ players: ctx.players.length, clock: true })
// instead, for splitViews or a viewport, so nothing is drawn under either.
//
// Generic pieces the kit runs itself: bodies, gravity and jumping, tiles and
// collision, crumbling, movers, boxes, body contact, zones, links, cameras,
// drawing. Hooks the game fills in (WorldHooks in world.ts): solidFor
// (per-body solidity), contact (how two bodies meet), forces (magnets,
// thrust), constrain (constraints of its own), canPush.

export * from './tuning.ts';
export * from './tiles.ts';
export * from './level.ts';
export * from './world.ts';
export * from './bodies.ts';
export * from './platforms.ts';
export * from './zones.ts';
export * from './links.ts';
export * from './camera.ts';
export * from './draw.ts';
export * from './pad.ts';
export * from './teams.ts';

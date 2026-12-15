// The frozen surface of SDK version 1 (PLAN 9.2, docs/game-builder-guide.md).
//
// Games are built against this in parallel, so it must not move under them.
// Version 1 only grows: a new optional field, helper, part, sound or icon is
// fine, and nothing is removed or changes meaning. Any change at all fails
// here (a type-check error for the interfaces, a test failure for the lists),
// so it is always made on purpose: update the list, the guide, and tell the
// game builders.

import { describe, expect, it } from 'vitest';

import { MUSIC_MOODS, SFX_NAMES } from '../../client/src/audio/index.ts';
import * as game from '../../client/src/sdk/game.ts';
import * as helpers from '../../client/src/sdk/helpers.ts';
import type {
  AvatarDrawOptions,
  GameAudio,
  GameContext,
  GameController,
  GameDefinition,
  GameInput,
  GameInstance,
  GameManifest,
  GameTime,
  HudKit,
  HudScore,
  Player,
  Stage,
} from '../../client/src/sdk/types.ts';
import type { AvatarSpec } from '../../shared/avatar.ts';
import { BUZZ_PATTERNS, DRAW_PAD_INKS, DRAW_PAD_PAPER, DRAW_PAD_SIZES, ICON_IDS, MAX_ACTION_BUTTONS, PART_TYPES, TEMPLATE_IDS } from '../../shared/controller.ts';
import type { ScreenOptions, TapZonePart } from '../../shared/controller.ts';
import type { GameResult } from '../../shared/scoring.ts';
import { THEME_TOKEN_NAMES } from '../../shared/theme.ts';

/** Every key of `T`, optional ones included: an object of this type must name them all and nothing else. */
type Keys<T> = { [K in keyof T]-?: true };

// A key added to or removed from any of these is a type error below.
const surface = {
  context: {
    players: true,
    player: true,
    options: true,
    theme: true,
    stage: true,
    controller: true,
    input: true,
    time: true,
    audio: true,
    hud: true,
    random: true,
    drawAvatar: true,
    on: true,
    checkpoint: true,
    end: true,
  } satisfies Keys<GameContext>,
  instance: { start: true, update: true, render: true, paused: true, destroy: true } satisfies Keys<GameInstance>,
  definition: { manifest: true, create: true } satisfies Keys<GameDefinition>,
  manifest: {
    id: true,
    name: true,
    pitch: true,
    category: true,
    minPlayers: true,
    maxPlayers: true,
    minutes: true,
    parts: true,
    howTo: true,
    options: true,
    utility: true,
    music: true,
    thumbnail: true,
  } satisfies Keys<GameManifest>,
  player: { id: true, index: true, name: true, avatar: true, color: true, connected: true } satisfies Keys<Player>,
  // Renamed `accessory` to `extra` before any Phase 3 game existed, to match the phone's Extras tab.
  avatarSpec: { color: true, body: true, face: true, extra: true } satisfies Keys<AvatarSpec>,
  stage: { width: true, height: true, safe: true, canvas: true, overlay: true, begin: true, toStage: true, onResize: true, reset: true } satisfies Keys<Stage>,
  controller: { set: true, patch: true, buzz: true, get: true } satisfies Keys<GameController>,
  input: { axis: true, held: true, pressed: true, released: true, on: true } satisfies Keys<GameInput>,
  // `beat` added after the freeze, for Tug of War; `serverNow` for cooldowns set on the server clock.
  time: { now: true, after: true, every: true, timerBar: true, beat: true, serverNow: true } satisfies Keys<GameTime>,
  audio: { sfx: true, music: true, say: true } satisfies Keys<GameAudio>,
  // `top` added after the freeze: where the strip and the clock end, so games stop guessing.
  hud: { scores: true, timer: true, banner: true, interstitial: true, nameTag: true, top: true, frame: true, destroy: true } satisfies Keys<HudKit>,
  hudScore: { playerId: true, value: true, hearts: true, out: true } satisfies Keys<HudScore>,
  avatar: { expression: true, rotation: true, scaleX: true, scaleY: true, flip: true, alpha: true, ring: true, shadow: true } satisfies Keys<AvatarDrawOptions>,
  result: { placements: true, awards: true } satisfies Keys<GameResult>,
  // `beat` and `team` added after the freeze, for Tug of War.
  tapZone: { type: true, id: true, label: true, icon: true, disabled: true, beat: true, team: true } satisfies Keys<TapZonePart>,
  // Added after the freeze: a silent phone while the screen is up (Mafia's night).
  screenOptions: { quiet: true } satisfies Keys<ScreenOptions>,
};

describe('SDK version 1', () => {
  it('is version 1', () => {
    expect(game.SDK_VERSION).toBe(1);
    expect(Object.keys(surface.context)).toHaveLength(15);
  });

  it('keeps its helpers', () => {
    expect(Object.keys(helpers).sort()).toEqual(
      [
        'STAGE_HEIGHT', 'STAGE_WIDTH', 'STEP_HZ', 'STEP_MS', 'STEP_SECONDS', 'TAU',
        'add', 'addScaled', 'angleDelta', 'angleOf', 'approach', 'approachAngle', 'boundsOf',
        'circleCircleHit', 'circleRectHit', 'circleSegmentHit', 'circlesOverlap', 'clamp', 'clampLength',
        'closestPointOnRect', 'closestPointOnSegment', 'createRandom', 'cross', 'damp', 'distance', 'distanceSq',
        'distanceToSegment', 'dot', 'ease', 'fitStage', 'followCamera', 'frameCamera', 'fromAngle', 'invLerp',
        'length', 'lengthSq', 'lerp', 'lerpAngle', 'lerpVec', 'normalize', 'perp', 'pointInCircle', 'pointInRect',
        'pulse', 'pushOut', 'rectsOverlap', 'reflect', 'remap', 'rotate', 'safeArea', 'scale', 'separateCircles',
        'splitViewports', 'stageToWorld', 'sub', 'vec', 'visibleWorld', 'withCamera', 'worldToStage', 'wrapAngle',
      ].sort(),
    );
    expect(Object.keys(game).sort()).toEqual(
      ['CheckpointStore', 'MAX_HOW_TO', 'SDK_VERSION', 'availability', 'createRegistry', 'defineGame', 'manifestProblems', 'resolveOptions', 'stepperRange'].sort(),
    );
  });

  it('keeps its controller templates, parts, icons and buzzes', () => {
    expect(TEMPLATE_IDS).toEqual(['gamepad', 'tap', 'form', 'message']);
    expect(PART_TYPES).toEqual(['tap', 'button', 'joystick', 'tilt', 'choice', 'text', 'draw', 'card', 'status', 'timer']);
    expect(MAX_ACTION_BUTTONS).toBe(3);
    expect(BUZZ_PATTERNS).toEqual(['tap', 'hit', 'win', 'lose', 'turn']);
    expect(ICON_IDS).toEqual([
      'bolt', 'fire', 'kick', 'dash', 'push', 'throw', 'bomb', 'go', 'brake', 'boost', 'flap', 'steer',
      'heart', 'star', 'shield', 'skull', 'ghost', 'crown', 'trophy', 'clock', 'zzz',
      'check', 'cross', 'pencil', 'eraser', 'undo', 'trash', 'send', 'dice',
      'moon', 'sun', 'eye', 'eye-closed', 'tv', 'phone', 'rotate', 'lock', 'sound', 'mute', 'arrow-left', 'arrow-right',
      // Added after the freeze: additions only go on the end.
      'triple', 'bounce', 'joystick', 'centre', 'pillow', 'drop', 'splash', 'whirlpool', 'catch', 'grab',
    ]);
  });

  it("keeps the draw pad's defaults (added after the freeze)", () => {
    expect(DRAW_PAD_INKS.length).toBeGreaterThan(1);
    for (const ink of [...DRAW_PAD_INKS, DRAW_PAD_PAPER]) expect(ink).toMatch(/^#[0-9a-f]{6}$/);
    expect(DRAW_PAD_SIZES.length).toBeGreaterThan(0);
  });

  it('keeps its theme tokens (ctx.theme)', () => {
    expect(THEME_TOKEN_NAMES).toEqual([
      'bg', 'bg-2', 'on-bg', 'on-bg-soft', 'surface', 'surface-2', 'surface-edge', 'ink', 'ink-soft', 'outline',
      'accent', 'accent-edge', 'on-accent', 'good', 'bad', 'warn',
      // Added after the freeze, for team games.
      'team-1', 'team-2',
      'overlay',
      'world-bg', 'world-ground', 'world-ground-2', 'world-wall', 'world-wall-edge', 'world-void', 'world-line', 'world-item', 'world-shadow',
      'radius-s', 'radius-m', 'radius-l', 'radius-pill', 'outline-width', 'lip', 'wobble', 'glow', 'shadow-soft',
      'font-display', 'font-body', 'weight-display', 'weight-body', 'weight-bold',
      'dur-fast', 'dur', 'dur-slow', 'ease-spring', 'ease-out',
    ]);
  });

  it('keeps its sounds and music', () => {
    expect(SFX_NAMES).toEqual([
      'tap', 'select', 'confirm', 'error', 'your-turn', 'toast', 'chime', 'join', 'leave', 'ready',
      'countdown-3', 'countdown-2', 'countdown-1', 'countdown-go', 'tick', 'timer-end', 'round-end', 'win', 'eliminated',
      'pause', 'resume', 'whoosh', 'reveal', 'night', 'day',
      'hit', 'pickup', 'score', 'jump', 'shoot', 'bounce', 'explode', 'kick', 'goal', 'push', 'throw', 'fall', 'crumble', 'boost', 'lap',
    ]);
    expect(MUSIC_MOODS).toEqual(['bouncy', 'action', 'chill', 'tense']);
  });
});

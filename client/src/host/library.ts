// The game library on the lobby (PLAN 5.2): the card for one game, and the
// planned games as stand-in cards.
//
// A card is drawn from the SDK's `GameManifest` and dimmed by the SDK's
// `availability`. The real registry comes from runner.ts; `demoRegistry` adds the
// planned library to it behind the `?demo` flag, so the layout can be judged
// before the games exist.

import type { IconId, PartType } from '../../../shared/controller.ts';
import { COLOR_IDS } from '../../../shared/palette.ts';
import type { ThemeTokens } from '../../../shared/theme.ts';
import { AVATAR_EXTRAS, AVATAR_BODIES, AVATAR_FACES } from '../../../shared/avatar.ts';
import { drawAvatar } from '../avatar/index.ts';
import { iconMarkup, themeTokens } from '../design/index.ts';
import { availability, createRegistry } from '../sdk/game.ts';
import type { GameManifest, GameOption, GameRegistry, StepperOption } from '../sdk/types.ts';
import { h } from '../ui/index.ts';
import './library-card.css';

/** "2–8", or "4" when the range is one number. */
export function playerRange(manifest: GameManifest): string {
  return manifest.minPlayers === manifest.maxPlayers ? String(manifest.minPlayers) : `${manifest.minPlayers}–${manifest.maxPlayers}`;
}

/** The planned library (PLAN 6). None of these can be loaded. */
export const DEMO_MANIFESTS: readonly GameManifest[] = [
  { id: 'timer', name: 'Timer', pitch: 'A countdown for the room', category: 'utility', minPlayers: 0, maxPlayers: 12, parts: [], howTo: [], utility: true },
  { id: 'flutter-rush', name: 'Flutter Rush', pitch: 'Tap to fly through the gaps', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['tap'], howTo: [] },
  { id: 'tank-tussle', name: 'Tank Tussle', pitch: 'Bounce shots, last tank wins', category: 'arcade', minPlayers: 2, maxPlayers: 8, minutes: 5, parts: ['joystick', 'button'], howTo: [] },
  { id: 'kickabout', name: 'Kickabout', pitch: 'Two teams, one bouncy ball', category: 'arcade', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'kart-dash', name: 'Kart Dash', pitch: 'Tilt to steer, three laps', category: 'arcade', minPlayers: 1, maxPlayers: 8, minutes: 4, parts: ['tilt', 'button'], howTo: [] },
  { id: 'mafia', name: 'Mafia', pitch: 'Find them before nightfall', category: 'party', minPlayers: 5, maxPlayers: 12, minutes: 20, parts: ['card', 'choice'], howTo: [] },
  { id: 'copycat', name: 'Copycat', pitch: 'Copy the copy, faster', category: 'drawing', minPlayers: 3, maxPlayers: 12, minutes: 8, parts: ['draw', 'choice'], howTo: [] },
  { id: 'doodle-telephone', name: 'Doodle Telephone', pitch: 'Draw it, describe it, repeat', category: 'drawing', minPlayers: 4, maxPlayers: 12, minutes: 10, parts: ['draw', 'text'], howTo: [] },
  { id: 'sketch-and-guess', name: 'Sketch & Guess', pitch: 'One draws, everyone guesses', category: 'drawing', minPlayers: 3, maxPlayers: 12, minutes: 10, parts: ['draw', 'text'], howTo: [] },
  { id: 'plank-panic', name: 'Plank Panic', pitch: 'Shove rivals off the beams', category: 'arcade', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'boom-toss', name: 'Boom Toss', pitch: 'Lob bombs, grab power-ups', category: 'arcade', minPlayers: 2, maxPlayers: 12, minutes: 5, parts: ['joystick', 'button'], howTo: [] },
  { id: 'paint-grab', name: 'Paint Grab', pitch: 'Paint the floor, steal it back', category: 'arcade', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'tug-of-war', name: 'Tug of War', pitch: 'Pull in rhythm, not in a rush', category: 'arcade', minPlayers: 2, maxPlayers: 12, minutes: 3, parts: ['tap'], howTo: [] },
  // Phase 3 extras (designs to come from their builders).
  { id: 'flip-run', name: 'Flip Run', pitch: 'Flip gravity, keep up', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['tap'], howTo: [] },
  { id: 'rooftop-rush', name: 'Rooftop Rush', pitch: 'Hop the roofs, keep up', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['tap'], howTo: [] },
  { id: 'swing-rush', name: 'Swing Rush', pitch: 'Grab, swing, let go', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['button'], howTo: [] },
  { id: 'wall-hop', name: 'Wall Hop', pitch: 'Bounce up, the lava rises', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['tap'], howTo: [] },
  { id: 'bubble-dive', name: 'Bubble Dive', pitch: 'Rise, sink, grab pearls', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['tap'], howTo: [] },
  { id: 'balloon-drift', name: 'Balloon Drift', pitch: 'Float up, dodge the spikes', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['joystick'], howTo: [] },
  { id: 'lane-dash', name: 'Lane Dash', pitch: 'Switch lanes, barge rivals', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['joystick'], howTo: [] },
  { id: 'bounce-ball', name: 'Bounce Ball', pitch: 'Squash, spring, keep moving', category: 'arcade', minPlayers: 1, maxPlayers: 12, minutes: 3, parts: ['tap'], howTo: [] },
  { id: 'gravity-grab', name: 'Gravity Grab', pitch: 'Flip gravity, drop rivals', category: 'arcade', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'colour-gates', name: 'Colour Gates', pitch: 'Open the way for each other', category: 'puzzle', minPlayers: 2, maxPlayers: 12, minutes: 10, parts: ['joystick', 'button'], howTo: [] },
  { id: 'heavy-and-light', name: 'Heavy & Light', pitch: 'Big and small, both needed', category: 'puzzle', minPlayers: 2, maxPlayers: 12, minutes: 10, parts: ['joystick', 'button'], howTo: [] },
  { id: 'magnet-mates', name: 'Magnet Mates', pitch: 'Pull, push, cross together', category: 'puzzle', minPlayers: 2, maxPlayers: 12, minutes: 10, parts: ['joystick', 'button'], howTo: [] },
  { id: 'rope-pals', name: 'Rope Pals', pitch: 'Tied together, climb together', category: 'puzzle', minPlayers: 2, maxPlayers: 12, minutes: 10, parts: ['joystick', 'button'], howTo: [] },
  { id: 'twist-maze', name: 'Twist Maze', pitch: 'Turn the maze, get out', category: 'puzzle', minPlayers: 2, maxPlayers: 12, minutes: 8, parts: ['joystick', 'button'], howTo: [] },
  { id: 'light-and-shadow', name: 'Light & Shadow', pitch: 'Flip the lamps, find the path', category: 'puzzle', minPlayers: 2, maxPlayers: 12, minutes: 10, parts: ['joystick', 'button'], howTo: [] },
  { id: 'escape-crew', name: 'Escape Crew', pitch: 'Share clues, beat the clock', category: 'puzzle', minPlayers: 2, maxPlayers: 8, minutes: 15, parts: ['card', 'choice'], howTo: [] },
  { id: 'block-builders', name: 'Block Builders', pitch: 'Build it before the flood', category: 'puzzle', minPlayers: 2, maxPlayers: 12, minutes: 8, parts: ['joystick', 'button'], howTo: [] },
  { id: 'pillow-brawl', name: 'Pillow Brawl', pitch: 'Knock them off the raft', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'snowball-fort', name: 'Snowball Fort', pitch: 'Lob snow, hide behind walls', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 5, parts: ['joystick', 'button'], howTo: [] },
  { id: 'bumper-boats', name: 'Bumper Boats', pitch: 'Ram rivals into the whirlpool', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'dodgeball', name: 'Dodgeball', pitch: 'Throw, dodge, catch', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 5, parts: ['joystick', 'button'], howTo: [] },
  { id: 'water-fight', name: 'Water Fight', pitch: 'Squirt, refill, stay dry', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'crown-grab', name: 'Crown Grab', pitch: 'Keep the crown the longest', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'cannon-islands', name: 'Cannon Islands', pitch: 'Aim, fire, mind the wind', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 6, parts: ['joystick', 'button'], howTo: [] },
  { id: 'spin-tops', name: 'Spin Tops', pitch: 'Keep spinning, stay in', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'crumble-floor', name: 'Crumble Floor', pitch: 'The floor falls behind you', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
  { id: 'paint-brawl', name: 'Paint Brawl', pitch: 'Two teams, paint blasters', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 5, parts: ['joystick', 'button'], howTo: [] },
  { id: 'crack-up', name: 'Crack Up', pitch: 'Every step cracks the floor', category: 'battle', minPlayers: 2, maxPlayers: 12, minutes: 4, parts: ['joystick', 'button'], howTo: [] },
];

/** The real library followed by the planned games it does not have yet. */
export function demoRegistry(real: GameRegistry): GameRegistry {
  const planned = DEMO_MANIFESTS.filter((manifest) => !real.get(manifest.id)).map((manifest) => ({
    manifest,
    load: () => Promise.reject(new Error(`${manifest.name} is not built yet`)),
  }));
  return createRegistry([...real.list(), ...planned]);
}

// ---------------------------------------------------------------------------
// Glyphs. The shared icon set has no joystick, button, tap or people icon, so
// these are drawn here in the same style (24 grid, round 2.4 strokes).
// ---------------------------------------------------------------------------

const FILL = 'fill="currentColor" stroke="none"';
const GLYPHS = {
  people:
    `<circle cx="9" cy="8.4" r="3.5"/><path d="M2.8 19.6c.6-3.7 3-5.6 6.2-5.6s5.6 1.9 6.2 5.6"/>` +
    `<circle cx="17.4" cy="9.6" r="2.6"/><path d="M18 14.4c2 .5 3.2 2.1 3.6 4.6"/>`,
  joystick: `<path d="M5 19.6h14M12 19.6v-9"/><circle cx="12" cy="7" r="3.8" ${FILL}/>`,
  button: `<circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="4.3" ${FILL}/>`,
  tap: `<circle cx="12" cy="12" r="3.4" ${FILL}/><path d="M6.4 6.4a8 8 0 0 0 0 11.2M17.6 6.4a8 8 0 0 1 0 11.2"/>`,
  text: `<path d="M4 5.4h16v10.2h-8.4l-4.4 4v-4H4z"/><path d="M8.4 10.5h7.2"/>`,
} as const;
export type GlyphId = keyof typeof GLYPHS;

export function glyphMarkup(id: GlyphId, label?: string): string {
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
  return (
    `<svg class="pp-icon" data-glyph="${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ` +
    `stroke-linecap="round" stroke-linejoin="round" ${a11y}>${GLYPHS[id]}</svg>`
  );
}

/** How each controller part shows on a card. Passive parts (status, timer) are left out. */
const PART_MARKS: Partial<Record<PartType, { glyph?: GlyphId; icon?: IconId; label: string }>> = {
  tap: { glyph: 'tap', label: 'Tap' },
  button: { glyph: 'button', label: 'Buttons' },
  joystick: { glyph: 'joystick', label: 'Joystick' },
  tilt: { icon: 'rotate', label: 'Tilt' },
  choice: { icon: 'check', label: 'Choices' },
  text: { glyph: 'text', label: 'Typing' },
  draw: { icon: 'pencil', label: 'Drawing' },
  card: { icon: 'eye', label: 'Secret' },
};

const MINUTES_OPTION = /^min(ute)?s?$/i;

/**
 * How long a game runs, for its card: the range of a Minutes option the host
 * can set (a stepper named so, with fixed bounds), else the typical `minutes`.
 */
export function minutesLabel(entry: GameManifest): string | null {
  const isMinutes = (option: GameOption): option is StepperOption =>
    option.type === 'stepper' && (MINUTES_OPTION.test(option.id) || MINUTES_OPTION.test(option.label));
  const option = entry.options?.find(isMinutes);
  if (option && typeof option.min === 'number' && typeof option.max === 'number') {
    return option.min === option.max ? `${option.min} min` : `${option.min}–${option.max} min`;
  }
  return entry.minutes === undefined ? null : `${entry.minutes} min`;
}

export function partMarkup(part: PartType): string {
  const mark = PART_MARKS[part];
  if (!mark) return '';
  return mark.glyph ? glyphMarkup(mark.glyph, mark.label) : mark.icon ? iconMarkup(mark.icon, { label: mark.label }) : '';
}

// ---------------------------------------------------------------------------
// Card art
// ---------------------------------------------------------------------------

/** Twice the card's art strip, so it stays sharp when the stage is scaled up. */
const ART_WIDTH = 776;
const ART_HEIGHT = 184;

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value >>> 0;
}

/** Stand-in art for a game with no thumbnail: a little crowd on the game board, different per game. */
export function drawDefaultArt(g: CanvasRenderingContext2D, width: number, height: number, theme: ThemeTokens, seedText: string): void {
  let seed = hash(seedText) || 1;
  const next = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;

  g.fillStyle = theme['world-ground'];
  g.fillRect(0, 0, width, height);
  g.fillStyle = theme['world-ground-2'];
  for (let i = 0; i < 7; i++) {
    const r = height * (0.12 + next() * 0.3);
    g.beginPath();
    g.arc(next() * width, next() * height, r, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = theme['world-line'];
  g.fillRect(0, height * 0.86, width, height * 0.14);

  const count = 4;
  const first = Math.floor(next() * COLOR_IDS.length);
  const size = height * 0.95;
  for (let i = 0; i < count; i++) {
    const color = COLOR_IDS[(first + i * 3) % COLOR_IDS.length]!;
    const x = width * (0.16 + (0.68 * i) / (count - 1)) + (next() - 0.5) * width * 0.04;
    const y = height * (0.56 + (next() - 0.5) * 0.1);
    drawAvatar(g, { color, body: pick(AVATAR_BODIES), face: pick(AVATAR_FACES), extra: pick(AVATAR_EXTRAS) }, x, y, size, {
      expression: i % 2 ? 'happy' : 'idle',
      rotation: (next() - 0.5) * 0.25,
    });
  }
}

/** The card's art strip, and a way to paint it again in the theme showing now. */
function art(entry: GameManifest): { holder: HTMLElement; paint(): void } {
  const holder = h('span', { class: 'host-game__art' });
  if (typeof entry.thumbnail === 'string') {
    holder.append(h('img', { src: entry.thumbnail, alt: '', draggable: 'false' }));
    return { holder, paint: () => {} };
  }
  const thumbnail = entry.thumbnail;
  const canvas = h('canvas', { width: ART_WIDTH, height: ART_HEIGHT });
  holder.append(canvas);
  // happy-dom and very old browsers have no 2D context; the card still works without art.
  const g = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  const paint = (): void => {
    if (!g) return;
    // Each painting starts from a clear canvas and leaves no state behind for the next.
    g.save();
    try {
      g.clearRect(0, 0, ART_WIDTH, ART_HEIGHT);
      const theme = themeTokens();
      if (thumbnail) thumbnail(g, ART_WIDTH, ART_HEIGHT, theme);
      else drawDefaultArt(g, ART_WIDTH, ART_HEIGHT, theme, entry.id);
    } catch {
      /* art is decoration: never let it stop the lobby */
    } finally {
      g.restore();
    }
  };
  paint();
  return { holder, paint };
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

export interface LibraryCard {
  el: HTMLButtonElement;
  manifest: GameManifest;
  /** Dims or restores the card for the number of connected players. */
  setPlayers(players: number): void;
  /** A little shake, for a pick that does not fit. */
  refuse(): void;
  /** Paints the art again in the theme showing now (it is drawn in the theme's colours). */
  redraw(): void;
}

export function libraryCard(entry: GameManifest, onPick: (manifest: GameManifest, fits: boolean) => void): LibraryCard {
  const meta = h('span', { class: 'host-game__meta' });
  if (!entry.utility) {
    const players = h('span', { class: 'host-game__players' });
    players.innerHTML = glyphMarkup('people', 'Players');
    players.append(playerRange(entry));
    meta.append(players);
  }
  const minutes = minutesLabel(entry);
  if (minutes) {
    const time = h('span', { class: 'host-game__time' });
    time.innerHTML = iconMarkup('clock', { label: 'Minutes' });
    time.append(minutes);
    meta.append(time);
  }
  // Each part once: a part listed twice (two buttons) is for the how-to-play diagram.
  const marks = [...new Set(entry.parts)].map(partMarkup).join('');
  if (marks) {
    const parts = h('span', { class: 'host-game__parts' });
    parts.innerHTML = marks;
    meta.append(parts);
  }

  const strip = art(entry);
  const el = h(
    'button',
    { type: 'button', class: 'host-game', 'data-game': entry.id },
    strip.holder,
    h('span', { class: 'host-game__name' }, entry.name),
    h('span', { class: 'host-game__pitch' }, entry.pitch),
    meta.childElementCount ? meta : null,
  );

  let ok = true;
  el.addEventListener('click', () => onPick(entry, ok));
  return {
    el,
    manifest: entry,
    setPlayers(players) {
      ok = availability(entry, players).ok;
      el.dataset.fits = String(ok);
      el.setAttribute('aria-disabled', String(!ok));
    },
    refuse() {
      el.classList.remove('is-refused');
      // Reading a layout property restarts the animation when it is refused twice in a row.
      void el.offsetWidth;
      el.classList.add('is-refused');
    },
    redraw: strip.paint,
  };
}

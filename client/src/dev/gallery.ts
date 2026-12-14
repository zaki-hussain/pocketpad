// Dev-only gallery of the design system: tokens, type, every UI part, every
// icon and a sheet of avatars. Open /gallery.html while `pnpm dev` runs.
//
//   ?view=tv      host sizing on the backdrop (default on wide windows)
//   ?view=phone   phone sizing on the neutral page
//   ?only=avatars show one section (tokens, colours, buttons, parts, overlays, icons, avatars, world)
//   ?theme=<id>   switch theme
//   ?still=1      no animation, for screenshots

import { AVATAR_ACCESSORIES, AVATAR_BODIES, AVATAR_EXPRESSIONS, AVATAR_FACES } from '../../../shared/avatar.ts';
import type { AvatarSpec } from '../../../shared/avatar.ts';
import { COLOR_IDS, PLAYER_COLORS } from '../../../shared/palette.ts';
import type { ColorId } from '../../../shared/palette.ts';
import { THEME_TOKENS, THEME_TOKEN_NAMES, isThemeId } from '../../../shared/theme.ts';
import { avatarSvg, drawAvatar } from '../avatar/index.ts';
import { applyTheme, icon, setPlayerColor, themeTokens } from '../design/index.ts';
import { ALL_ICONS } from '../design/icons.ts';
import {
  backdrop,
  button,
  card,
  confetti,
  h,
  meter,
  modal,
  playerChip,
  stepper,
  textField,
  timerBar,
  timerClock,
  toast,
  toggle,
} from '../ui/index.ts';
import type { Child } from '../ui/index.ts';

const params = new URLSearchParams(location.search);
const view = params.get('view') ?? (innerWidth >= 1000 ? 'tv' : 'phone');
const only = params.get('only');
const theme = params.get('theme');
if (isThemeId(theme)) applyTheme(theme);
// ?still=1 freezes animation, so a headless screenshot shows the resting state.
if (params.has('still')) {
  const style = document.createElement('style');
  style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
  document.head.append(style);
}

const root = document.querySelector<HTMLDivElement>('#gallery')!;
root.className = view === 'tv' ? 'pp-backdrop pp-tv' : 'pp-surface';
root.style.cssText = 'position:relative;min-height:100vh;padding:1.5em;display:flex;flex-direction:column;gap:1.75em';
if (view === 'tv') root.append(backdrop());

const row = (...children: Child[]): HTMLDivElement => {
  const el = h('div', {}, ...children);
  el.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:0.75em 1em';
  return el;
};
const col = (...children: Child[]): HTMLDivElement => {
  const el = h('div', {}, ...children);
  el.style.cssText = 'display:flex;flex-direction:column;gap:0.75em';
  return el;
};
const surface = (...children: Child[]): HTMLDivElement => {
  const el = card({}, col(...children));
  return el;
};
const dark = (...children: Child[]): HTMLDivElement => {
  const el = h('div', { class: 'pp-backdrop' }, col(...children));
  el.style.cssText = 'padding:1.25em;border-radius:var(--r-l)';
  return el;
};
function section(id: string, title: string, ...children: Child[]): void {
  if (only && only !== id) return;
  const el = h('section', {}, h('h2', { class: 'pp-title' }, title), ...children);
  el.style.cssText = 'position:relative;display:flex;flex-direction:column;gap:0.75em';
  root.append(el);
}
const spec = (color: ColorId, i = 0): AvatarSpec => ({
  color,
  body: AVATAR_BODIES[i % AVATAR_BODIES.length]!,
  face: AVATAR_FACES[i % AVATAR_FACES.length]!,
  accessory: AVATAR_ACCESSORIES[i % AVATAR_ACCESSORIES.length]!,
});
const NAMES = ['Sam', 'Priya', 'Jo', 'Mateo', 'Aiko', 'Lena', 'Omar', 'Zed', 'Nia', 'Bea', 'Kofi', 'Ines', 'Max', 'Tess'];

// ---- Tokens and type ----
{
  const swatch = (name: string): HTMLElement => {
    const chip = h('div', {});
    chip.style.cssText = `width:3.2em;height:3.2em;border-radius:var(--r-s);background:var(--${name});border:var(--ow) solid var(--soft-edge)`;
    const el = h('div', {}, chip, h('div', { class: 'pp-small' }, name));
    el.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:0.3em;width:5.5em;text-align:center';
    return el;
  };
  const colours = THEME_TOKEN_NAMES.filter((n) => THEME_TOKENS[n] === 'color');
  const type = col(
    h('div', { class: 'pp-display' }, 'Pocketpad 123'),
    h('div', { class: 'pp-title' }, 'Pick a game'),
    h('div', { class: 'pp-label' }, 'Ready'),
    h('div', { class: 'pp-body' }, 'Tap to flap. Last one flying wins.'),
    h('div', { class: 'pp-small' }, 'Round 2'),
  );
  section('tokens', 'Tokens', row(...colours.map(swatch)), type);
}

// ---- Player colours ----
{
  const tile = (id: ColorId, onDark: boolean): HTMLElement => {
    const c = PLAYER_COLORS.find((p) => p.id === id)!;
    const el = h('div', {}, avatarSvg(spec(id), { size: '3em', ring: onDark }), h('span', {}, c.name));
    el.style.cssText =
      `display:flex;flex-direction:column;align-items:center;gap:0.2em;width:6.4em;padding:0.6em 0.2em;` +
      `border-radius:var(--r-m);font:var(--weight-display) 0.68em var(--font-display);` +
      `background:${c.base};color:${c.on};border:var(--ow) solid ${c.dark};box-shadow:0 var(--lp) 0 ${c.dark}`;
    return el;
  };
  const strip = (onDark: boolean): HTMLElement => row(...COLOR_IDS.map((id) => tile(id, onDark)));
  const bare = (ring: boolean): HTMLElement => row(...COLOR_IDS.map((id, i) => avatarSvg(spec(id, i), { size: '3.4em', ring })));
  section('colours', 'Players', dark(strip(true), bare(false), bare(true)), surface(strip(false), bare(false)));
}

// ---- Buttons ----
{
  const set = (): HTMLElement =>
    col(
      row(
        button({ label: 'Start', size: 'l' }),
        button({ label: 'Join', variant: 'soft', size: 'l' }),
      ),
      row(
        button({ label: 'Play' }),
        button({ label: 'Back', variant: 'soft', icon: 'arrow-left' }),
        button({ label: 'Kick', variant: 'danger' }),
        button({ label: 'Skip', variant: 'ghost', iconEnd: 'arrow-right' }),
        button({ label: 'Play', disabled: true }),
      ),
      row(
        button({ label: 'Mute', size: 's', icon: 'mute', variant: 'soft' }),
        button({ icon: 'dice', variant: 'soft', ariaLabel: 'Random' }),
        button({ icon: 'lock', ariaLabel: 'Lock' }),
        button({ icon: 'sound', variant: 'ghost', ariaLabel: 'Sound' }),
      ),
    );
  const players = row(
    ...(['cherry', 'honey', 'teal', 'cobalt', 'orchid', 'snow'] as ColorId[]).map((id, i) => {
      const b = button({ label: ['Fire', 'Ready', 'Kick', 'Push', 'Throw', 'Done'][i]!, variant: 'player', icon: (['bolt', 'check', 'kick', 'push', 'bomb', 'check'] as const)[i] });
      setPlayerColor(b, id);
      return b;
    }),
  );
  const pressed = button({ label: 'Pressed', variant: 'player' });
  setPlayerColor(pressed, 'tangerine');
  pressed.classList.add('is-pressed');
  section('buttons', 'Buttons', dark(set()), surface(set(), players, row(pressed)));
}

// ---- Parts ----
{
  const chips = (onDark: boolean): HTMLElement =>
    col(
      row(
        playerChip({ name: 'Sam', avatar: spec('cherry', 0) }).el,
        playerChip({ name: 'Priya', avatar: spec('teal', 1), state: 'ready' }).el,
        playerChip({ name: 'Jo', avatar: spec('honey', 2), score: 24 }).el,
        playerChip({ name: 'Mateo', avatar: spec('cobalt', 3), state: 'asleep' }).el,
        playerChip({ name: 'Aiko', avatar: spec('orchid', 4), state: 'out' }).el,
        playerChip({ name: 'Lena', avatar: spec('snow', 5), size: 's' }).el,
      ),
      onDark &&
        row(
          ...COLOR_IDS.slice(0, 7).map(
            (id, i) => playerChip({ name: NAMES[i]!, avatar: spec(id, i + 2), layout: 'stack', state: i === 3 ? 'asleep' : i === 5 ? 'ready' : 'idle' }).el,
          ),
        ),
    );

  const bar = timerBar();
  bar.show(14000, 20000);
  const lowBar = timerBar();
  lowBar.show(3000, 20000);
  const clock = timerClock();
  clock.show(42000, 60000);
  const lowClock = timerClock();
  lowClock.show(4000, 60000);
  const longClock = timerClock();
  longClock.show(125000, 300000);
  const live = timerClock();
  live.start(Date.now() + 90000, 90000);
  const timers = (): HTMLElement => {
    const holder = col(bar.el.cloneNode(true), lowBar.el.cloneNode(true), row(clock.el.cloneNode(true), lowClock.el.cloneNode(true), longClock.el.cloneNode(true)));
    holder.style.minWidth = '14em';
    return holder;
  };
  const mine = (...children: Child[]): HTMLElement => {
    const el = col(...children);
    setPlayerColor(el, 'tangerine');
    return el;
  };

  const forms = (): HTMLElement =>
    col(
      textField({ placeholder: 'Name', maxLength: 12, big: true }),
      textField({ value: 'A cat in a hat', maxLength: 40 }),
      row(toggle({ label: 'Doctor', value: true }).el, toggle({ label: 'Detective' }).el),
      row(stepper({ value: 2, min: 1, max: 5 }).el, meter({ filled: 2, total: 3 }).el, meter({ filled: 3, total: 5, icon: 'bolt' }).el),
    );

  section(
    'parts',
    'Parts',
    dark(chips(true), timers(), row(live.el)),
    surface(chips(false), mine(timers(), forms())),
    row(card({ title: 'Flutter Rush', pad: 's' }, h('div', { class: 'pp-soft' }, '1–12 players')), card({ title: 'Nested' }, card({ flat: true, pad: 's' }, 'Flat card'))),
  );
}

// ---- Overlays ----
{
  const stage = (): HTMLDivElement => {
    const el = h('div', { class: 'pp-backdrop' });
    el.style.cssText = 'position:relative;flex:1 1 16em;height:13em;border-radius:var(--r-l);overflow:hidden';
    return el;
  };
  const toasts = stage();
  const dialog = stage();
  const kick = (dismissable: boolean): void => {
    const m = modal({
      title: 'Kick Sam?',
      actions: [button({ label: 'Keep', variant: 'soft', onPress: () => m.close() }), button({ label: 'Kick', variant: 'danger', onPress: () => m.close() })],
      parent: dialog,
      dismissable,
    });
  };
  section(
    'overlays',
    'Overlays',
    row(
      button({ label: 'Toast', variant: 'soft', onPress: () => toast('Sam is back', { icon: 'check', tone: 'good', parent: toasts }) }),
      button({ label: 'Modal', variant: 'soft', onPress: () => kick(true) }),
      button({ label: 'Confetti', variant: 'soft', onPress: () => confetti({ parent: toasts }) }),
    ),
    row(toasts, dialog),
  );
  if (!only || only === 'overlays') {
    toast('Sam is back', { icon: 'check', tone: 'good', parent: toasts, ms: 0 });
    toast('Room locked', { icon: 'lock', parent: toasts, ms: 0 });
    toast('Sam left', { icon: 'cross', tone: 'bad', parent: toasts, ms: 0 });
    kick(false);
  }
}

// ---- Icons ----
{
  const cell = (id: (typeof ALL_ICONS)[number]): HTMLElement => {
    const el = h('div', {}, icon(id, { size: '2.2em' }), h('div', { class: 'pp-small' }, id));
    el.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:0.3em;width:5.6em;text-align:center';
    return el;
  };
  section('icons', 'Icons', dark(row(...ALL_ICONS.map(cell))), surface(row(...ALL_ICONS.map(cell)), row(...ALL_ICONS.map((id) => icon(id)))));
}

// ---- Avatars ----
{
  const big = row(...AVATAR_BODIES.map((body, i) => avatarSvg({ color: COLOR_IDS[(i * 2 + 1) % 14]!, body, face: AVATAR_FACES[i]!, accessory: 'none' }, { size: 300 })));
  const faces = row(...AVATAR_FACES.map((face, i) => avatarSvg({ color: COLOR_IDS[(i * 3) % 14]!, body: 'round', face, accessory: 'none' }, { size: '5em' })));
  const hats = row(
    ...AVATAR_ACCESSORIES.map((accessory, i) => avatarSvg({ color: COLOR_IDS[(i + 4) % 14]!, body: AVATAR_BODIES[i % 6]!, face: 'dots', accessory }, { size: '5em' })),
  );
  const hatsOnAll = col(
    ...AVATAR_BODIES.map((body) =>
      row(...AVATAR_ACCESSORIES.map((accessory, i) => avatarSvg({ color: COLOR_IDS[(i + 1) % 14]!, body, face: 'beam', accessory }, { size: '3.6em' }))),
    ),
  );
  const moods = col(
    ...(['honey', 'cobalt'] as ColorId[]).map((color, k) =>
      row(...AVATAR_EXPRESSIONS.map((expression, i) => avatarSvg({ color, body: AVATAR_BODIES[(i + k) % 6]!, face: 'dots', accessory: k ? 'cap' : 'none' }, { size: '5em', expression }))),
    ),
  );
  const small = row(...COLOR_IDS.map((id, i) => avatarSvg(spec(id, i + 3), { size: 48 })));
  const sheet = col(
    ...AVATAR_BODIES.map((body, b) =>
      row(...COLOR_IDS.map((id, i) => avatarSvg({ color: id, body, face: AVATAR_FACES[(i + b) % 8]!, accessory: AVATAR_ACCESSORIES[(i + b * 3) % 10]! }, { size: '3.4em', ring: true }))),
    ),
  );

  // The canvas renderer, next to the SVG one, on a game board.
  const canvas = document.createElement('canvas');
  const tokens = themeTokens();
  const W = 1400;
  const H = 300;
  canvas.width = W * 2;
  canvas.height = H * 2;
  canvas.style.cssText = `width:100%;max-width:${W}px;border-radius:var(--r-l)`;
  const g = canvas.getContext('2d')!;
  g.scale(2, 2);
  g.fillStyle = tokens['world-ground'];
  g.fillRect(0, 0, W, H);
  g.fillStyle = tokens['world-ground-2'];
  for (let x = 0; x < W; x += 200) g.fillRect(x, 0, 100, H);
  g.fillStyle = tokens['world-wall'];
  g.strokeStyle = tokens['world-wall-edge'];
  g.lineWidth = 4;
  g.beginPath();
  g.roundRect(600, 190, 220, 70, 16);
  g.fill();
  g.stroke();
  COLOR_IDS.forEach((id, i) => {
    drawAvatar(g, spec(id, i), 60 + i * 98, 90, 96, { shadow: tokens['world-shadow'], expression: AVATAR_EXPRESSIONS[i % 5] });
    drawAvatar(g, spec(id, i + 1), 60 + i * 98, 215, 56, { shadow: tokens['world-shadow'], rotation: (i - 6) * 0.08, scaleY: i % 2 ? 0.9 : 1.08 });
  });

  section('avatars', 'Avatars', surface(big, faces, hats, moods, small), dark(sheet, small.cloneNode(true)), surface(hatsOnAll), canvas);
}

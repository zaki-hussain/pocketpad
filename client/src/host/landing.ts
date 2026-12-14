// The landing page at `/`: Start a game or Join a game. Laptops, TVs and phones
// all arrive here, so it is one centred column that grows with the window
// instead of the fixed host stage.

import '../design/index.ts';
import './host.css';

import type { AvatarSpec } from '../../../shared/avatar.ts';
import { avatarSvg } from '../avatar/index.ts';
import { backdrop, button, h } from '../ui/index.ts';

export interface LandingOptions {
  onStart(): void;
  onJoin(): void;
}

/**
 * How much bigger than phone size the page is drawn: 1 on a phone, 2 on a
 * 1920 x 1080 screen (the same as the host stage), and never past 3.
 */
export function landingScale(width: number, height: number): number {
  return Math.min(3, Math.max(1, Math.min(width / 960, height / 540)));
}

/** A phone is narrow or held upright: it most likely wants to join, not host. */
export function looksLikePhone(width: number, height: number): boolean {
  return width < 700 || height > width * 1.2;
}

const CREW: AvatarSpec[] = [
  { color: 'cherry', body: 'bean', face: 'wide', accessory: 'cap' },
  { color: 'tangerine', body: 'drop', face: 'beam', accessory: 'glasses' },
  { color: 'honey', body: 'star', face: 'wink', accessory: 'none' },
  { color: 'teal', body: 'square', face: 'fangs', accessory: 'horns' },
  { color: 'sky', body: 'round', face: 'dots', accessory: 'propeller' },
];

export function mountLanding(root: HTMLElement, options: LandingOptions): { dispose(): void } {
  const phone = looksLikePhone(window.innerWidth, window.innerHeight);
  const crew = h('div', { class: 'host-landing__crew', 'aria-hidden': 'true' });
  CREW.forEach((spec, i) => {
    const avatar = avatarSvg(spec, { ring: true, expression: i % 2 ? 'happy' : 'idle' });
    avatar.style.animationDelay = `${-i * 0.45}s`;
    crew.append(avatar);
  });

  const start = button({ label: 'Start a game', size: 'l', variant: phone ? 'soft' : 'primary', onPress: options.onStart });
  const join = button({ label: 'Join a game', size: 'l', variant: phone ? 'primary' : 'soft', onPress: options.onJoin });
  const actions = h('div', { class: 'host-landing__actions' }, ...(phone ? [join, start] : [start, join]));

  const page = h(
    'main',
    { class: 'host-landing pp-backdrop pp-tv' },
    backdrop(),
    h('div', { class: 'host-landing__body' }, crew, h('h1', { class: 'host-landing__logo' }, 'Pocketpad'), actions),
  );

  const resize = (): void => {
    const scale = landingScale(window.innerWidth, window.innerHeight);
    page.style.setProperty('--scale', scale.toFixed(3));
    page.style.fontSize = `${(16 * scale).toFixed(2)}px`;
  };
  resize();
  window.addEventListener('resize', resize);
  root.append(page);

  return {
    dispose() {
      window.removeEventListener('resize', resize);
      page.remove();
    },
  };
}

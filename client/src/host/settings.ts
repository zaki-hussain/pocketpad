// Host settings (PLAN 5.2): theme, volumes, full screen, lock room, end session.
// Volumes are this browser's own and are saved locally; theme and lock belong to
// the room and go through the server.

import { THEMES, THEME_IDS } from '../../../shared/theme.ts';
import type { ThemeId } from '../../../shared/theme.ts';
import { pageStorage } from '../net/index.ts';
import type { StorageLike } from '../net/index.ts';
import { button, h, modal, toggle } from '../ui/index.ts';
import type { ModalHandle } from '../ui/index.ts';

// ---------------------------------------------------------------------------
// Saved preferences
// ---------------------------------------------------------------------------

export const PREFS_KEY = 'pocketpad:host-prefs';

export interface HostPrefs {
  /** Music volume, 0 to 1. */
  music: number;
  /** Sound volume, 0 to 1. */
  sfx: number;
  /** Everything silent: the sound button in the corner. */
  muted: boolean;
}

export const DEFAULT_PREFS: HostPrefs = { music: 0.7, sfx: 1, muted: false };

function volume(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

export function loadPrefs(storage: StorageLike | null = pageStorage()): HostPrefs {
  try {
    const raw = storage?.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const saved = JSON.parse(raw) as Partial<Record<keyof HostPrefs, unknown>> | null;
    return { music: volume(saved?.music, DEFAULT_PREFS.music), sfx: volume(saved?.sfx, DEFAULT_PREFS.sfx), muted: saved?.muted === true };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: HostPrefs, storage: StorageLike | null = pageStorage()): void {
  try {
    storage?.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* private mode or a full disk: the setting just lasts for this visit */
  }
}

// ---------------------------------------------------------------------------
// Full screen
// ---------------------------------------------------------------------------

export function isFullscreen(): boolean {
  return typeof document !== 'undefined' && document.fullscreenElement != null;
}

/** Enters or leaves full screen. Must be called from a click. Resolves to the new state. */
export async function setFullscreen(on: boolean): Promise<boolean> {
  try {
    if (on && !isFullscreen()) await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    else if (!on && isFullscreen()) await document.exitFullscreen?.();
  } catch {
    /* refused by the browser: nothing to do */
  }
  return isFullscreen();
}

// ---------------------------------------------------------------------------
// The settings panel
// ---------------------------------------------------------------------------

export interface SettingsState {
  theme: ThemeId;
  locked: boolean;
  prefs: HostPrefs;
}

export interface SettingsActions {
  onTheme(theme: ThemeId): void;
  onLock(locked: boolean): void;
  onPrefs(prefs: HostPrefs, changed: keyof HostPrefs): void;
  onEnd(): void;
  /** The panel has closed, however that happened. */
  onClose?(): void;
}

export interface SettingsPanel extends ModalHandle {
  /** Keeps the panel in step when the room changes while it is open. */
  sync(state: Pick<SettingsState, 'theme' | 'locked'>): void;
}

function row(label: string, control: HTMLElement): HTMLElement {
  return h('div', { class: 'host-setting' }, h('span', { class: 'host-setting__label' }, label), control);
}

function slider(label: string, value: number, onInput: (value: number) => void): HTMLInputElement {
  const el = h('input', { class: 'host-range', type: 'range', min: 0, max: 100, step: 5, 'aria-label': label });
  const paint = (): void => el.style.setProperty('--p', String(Number(el.value) / 100));
  el.value = String(Math.round(value * 100));
  paint();
  el.addEventListener('input', () => {
    paint();
    onInput(Number(el.value) / 100);
  });
  return el;
}

export function openSettings(parent: HTMLElement, state: SettingsState, actions: SettingsActions): SettingsPanel {
  const prefs: HostPrefs = { ...state.prefs };

  const themeButtons = new Map<ThemeId, HTMLButtonElement>();
  const themes = h('div', { class: 'host-segments', role: 'radiogroup', 'aria-label': 'Theme' });
  const showTheme = (theme: ThemeId): void => {
    for (const [id, el] of themeButtons) el.setAttribute('aria-checked', String(id === theme));
  };
  for (const id of THEME_IDS) {
    const el = h('button', { type: 'button', class: 'host-segment', role: 'radio' }, THEMES[id].name);
    el.addEventListener('click', () => {
      showTheme(id);
      actions.onTheme(id);
    });
    themeButtons.set(id, el);
    themes.append(el);
  }
  showTheme(state.theme);

  const music = slider('Music', prefs.music, (value) => {
    prefs.music = value;
    actions.onPrefs({ ...prefs }, 'music');
  });
  const sound = slider('Sound', prefs.sfx, (value) => {
    prefs.sfx = value;
    actions.onPrefs({ ...prefs }, 'sfx');
  });
  const lock = toggle({ value: state.locked, ariaLabel: 'Lock room', onChange: actions.onLock });
  const full = toggle({
    value: isFullscreen(),
    ariaLabel: 'Full screen',
    onChange: (on) => void setFullscreen(on).then((now) => full.set(now)),
  });
  const onFullscreenChange = (): void => full.set(isFullscreen());
  document.addEventListener('fullscreenchange', onFullscreenChange);

  let confirm: ModalHandle | null = null;
  const end = button({
    label: 'End session',
    variant: 'danger',
    onPress: () => {
      confirm = modal({
        title: 'End session?',
        parent,
        actions: [
          button({ label: 'Keep playing', variant: 'soft', onPress: () => confirm?.close() }),
          button({
            label: 'End',
            variant: 'danger',
            onPress: () => {
              confirm?.close();
              panel.close();
              actions.onEnd();
            },
          }),
        ],
        onClose: () => {
          confirm = null;
        },
      });
    },
  });

  const panel = modal({
    title: 'Settings',
    parent,
    body: [
      row('Theme', themes),
      row('Music', music),
      row('Sound', sound),
      row('Lock room', lock.el),
      row('Full screen', full.el),
    ],
    actions: [end, button({ label: 'Done', onPress: () => panel.close() })],
    onClose: () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      confirm?.close();
      actions.onClose?.();
    },
  });
  panel.el.classList.add('host-settings');

  return {
    ...panel,
    sync(next) {
      showTheme(next.theme);
      lock.set(next.locked);
    },
  };
}

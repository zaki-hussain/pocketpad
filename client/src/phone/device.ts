// What the phone app asks of the device (PLAN 4.3): the lock-down, a screen
// that stays on, full screen, vibration and the saved mute setting. Behind an
// interface so the flow can be tested without a real phone.

import { TEMPLATE_ORIENTATION } from '../../../shared/controller.ts';
import type { TemplateId } from '../../../shared/controller.ts';
import { lockPhone } from '../design/index.ts';
import { pageStorage } from '../net/index.ts';

export interface Device {
  /** Stops the page behaving like a document. Returns the undo. */
  lock(): () => void;
  /** Keeps the screen on while true. Re-acquired by itself when the page comes back. */
  holdAwake(on: boolean): void;
  /** Asks for full screen. Must be called inside a tap. Does nothing where unsupported. */
  fullscreen(): void;
  vibrate(pattern: number | number[]): void;
  reload(): void;
  getMuted(): boolean;
  setMuted(muted: boolean): void;
  dispose(): void;
}

const MUTE_KEY = 'pocketpad:muted';

interface WakeSentinel {
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

interface WakeNavigator {
  wakeLock?: { request(type: 'screen'): Promise<WakeSentinel> };
  vibrate?(pattern: number | number[]): boolean;
}

export function browserDevice(): Device {
  const nav = navigator as unknown as WakeNavigator;
  let wanted = false;
  let sentinel: WakeSentinel | null = null;
  let asking = false;

  // The browser drops a wake lock whenever the page is hidden, so it is asked
  // for again each time the page is shown.
  const acquire = (): void => {
    if (!wanted || sentinel || asking || document.visibilityState !== 'visible' || !nav.wakeLock) return;
    asking = true;
    nav.wakeLock.request('screen').then(
      (lock) => {
        asking = false;
        if (!wanted) {
          void lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
        lock.addEventListener('release', () => {
          if (sentinel === lock) sentinel = null;
        });
      },
      () => {
        asking = false; // refused (battery saver, not a secure page): carry on without
      },
    );
  };
  document.addEventListener('visibilitychange', acquire);

  return {
    lock: lockPhone,
    holdAwake(on) {
      wanted = on;
      if (on) {
        acquire();
        return;
      }
      const held = sentinel;
      sentinel = null;
      void held?.release().catch(() => {});
    },
    fullscreen() {
      const el = document.documentElement;
      if (document.fullscreenElement || typeof el.requestFullscreen !== 'function') return;
      try {
        void el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      } catch {
        // some browsers throw instead of rejecting
      }
    },
    vibrate(pattern) {
      try {
        nav.vibrate?.(pattern);
      } catch {
        // not allowed before the first tap
      }
    },
    reload() {
      location.reload();
    },
    getMuted() {
      try {
        return pageStorage()?.getItem(MUTE_KEY) === '1';
      } catch {
        return false;
      }
    },
    setMuted(muted) {
      try {
        const storage = pageStorage();
        if (muted) storage?.setItem(MUTE_KEY, '1');
        else storage?.removeItem(MUTE_KEY);
      } catch {
        // storage blocked: the setting lasts for this visit only
      }
    },
    dispose() {
      document.removeEventListener('visibilitychange', acquire);
      this.holdAwake(false);
    },
  };
}

/**
 * True when a controller wants landscape but the browser is in portrait, which
 * is when the controller is drawn turned and the phone is held on its side.
 */
export function isSideways(template: TemplateId | null | undefined, width = window.innerWidth, height = window.innerHeight): boolean {
  return template != null && TEMPLATE_ORIENTATION[template] === 'landscape' && height > width;
}

// Light audio entry for phones: the sound palette only. No music, no narration,
// so none of that code reaches a phone. The host entry (index.ts) builds on this.

import type { SoundSetId, ThemeId } from '../../../shared/theme.ts';
import { THEMES } from '../../../shared/theme.ts';
import { AudioEngine } from './engine.ts';
import type { EngineOptions } from './engine.ts';
import { SfxPlayer } from './palette.ts';
import type { SfxName, SfxOptions } from './palette.ts';

export { SFX_NAMES, isSfxName } from './palette.ts';
export type { SfxName, SfxOptions } from './palette.ts';
export { signatureDegree } from './scale.ts';
export type { EngineOptions } from './engine.ts';

export interface PhoneAudio {
  /** The synth underneath, for the host entry and for tests. */
  readonly engine: AudioEngine;
  /** Starts audio; must be called from inside a tap, click or key press. */
  unlock(): Promise<boolean>;
  /** Unlocks on the first gesture anywhere, and again after a phone lock. Returns a remover. */
  unlockOnGesture(target?: EventTarget): () => void;
  /** Plays a sound. False when it was dropped: a too-fast repeat, or no audio. */
  sfx(name: SfxName, options?: SfxOptions): boolean;
  /** Switches the sound set to match a theme. */
  setTheme(theme: ThemeId): void;
  setSoundSet(id: SoundSetId): void;
  /** Sound volume, 0 to 1. */
  setSfxVolume(volume: number): void;
  readonly sfxVolume: number;
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  dispose(): void;
}

export function createPhoneAudio(options: EngineOptions = {}): PhoneAudio {
  const engine = new AudioEngine(options);
  const player = new SfxPlayer(engine);
  return {
    engine,
    unlock: () => engine.unlock(),
    unlockOnGesture: (target) => engine.unlockOnGesture(target),
    sfx: (name, o) => player.play(name, o),
    setTheme: (theme) => engine.setSoundSet(THEMES[theme]?.soundSet ?? 'pluck'),
    setSoundSet: (id) => engine.setSoundSet(id),
    setSfxVolume: (v) => engine.setSfxVolume(v),
    get sfxVolume() {
      return engine.sfxLevel;
    },
    setMuted: (m) => engine.setMuted(m),
    get muted() {
      return engine.muted;
    },
    dispose: () => engine.dispose(),
  };
}

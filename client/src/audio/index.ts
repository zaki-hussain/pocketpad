// Full audio entry for the host screen (PLAN 7.5): the sound palette, generated
// music and spoken narration. Phones import ./phone.ts instead.
//
//   const audio = createHostAudio();
//   audio.unlockOnGesture();          // browsers need a click before any sound
//   audio.music('bouncy');
//   audio.sfx('join', { color: 3 });
//   await audio.say('Everyone, close your eyes.');

import { Music } from './music.ts';
import type { MusicMood } from './music.ts';
import { createPhoneAudio } from './phone.ts';
import type { EngineOptions } from './engine.ts';
import type { PhoneAudio } from './phone.ts';

export { MUSIC_MOODS, isMusicMood } from './music.ts';
export type { MusicMood } from './music.ts';
export { SFX_NAMES, isSfxName, createPhoneAudio, signatureDegree } from './phone.ts';
export type { SfxName, SfxOptions, PhoneAudio, EngineOptions } from './phone.ts';

export interface SayOptions {
  /** Speaking speed; 1 is the voice's normal pace. */
  rate?: number;
  pitch?: number;
  /** Language to prefer when picking a voice, such as `en` or `en-GB`. */
  lang?: string;
}

export interface HostAudio extends PhoneAudio {
  /** Changes the music on the next beat. `null` fades it out. */
  music(mood: MusicMood | null): void;
  readonly mood: MusicMood | null;
  /** Music volume, 0 to 1. */
  setMusicVolume(volume: number): void;
  readonly musicVolume: number;
  /**
   * Speaks a line and resolves when it has finished. Lines queue up in order and
   * the music drops right down while one is spoken. Where the browser has no
   * speech, a soft chime plays instead and the promise still resolves.
   */
  say(text: string, options?: SayOptions): Promise<void>;
  /** Cuts off the current line and clears the queue. */
  stopSpeech(): void;
  /** True when the browser can speak. Resolves after the voice list has loaded. */
  canSpeak(): Promise<boolean>;
}

/** The part of a browser voice the picker looks at. */
export interface VoiceLike {
  name: string;
  lang: string;
  default?: boolean;
  localService?: boolean;
}

/**
 * Picks the most natural voice for a language. Prefers an exact language match,
 * then voices the browser marks as natural or enhanced, and avoids the robotic
 * system fallbacks. Null when there is no voice at all.
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], lang = 'en-GB'): V | null {
  const want = lang.toLowerCase().replace('_', '-');
  const base = want.split('-')[0]!;
  let best: V | null = null;
  let bestScore = -Infinity;
  for (const v of voices) {
    const vLang = v.lang.toLowerCase().replace('_', '-');
    let score = 0;
    if (vLang === want) score += 120;
    else if (vLang.split('-')[0] === base) score += 100;
    if (/natural|neural|premium|enhanced|siri/i.test(v.name)) score += 30;
    if (/google/i.test(v.name)) score += 15;
    if (/female|samantha|serena|karen|moira|libby|sonia|aria|jenny|daniel/i.test(v.name)) score += 6;
    if (v.default) score += 4;
    if (/compact|espeak|festival|pico|robot/i.test(v.name)) score -= 40;
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

interface SpeechGlobals {
  speechSynthesis?: SpeechSynthesis;
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  navigator?: { language?: string };
}

/** How far the music drops under speech. */
const SPEECH_DUCK = 0.2;
/** How long the fallback chime stands in for a spoken line, in milliseconds. */
const CHIME_MS = 900;

export function createHostAudio(options: EngineOptions = {}): HostAudio {
  const base = createPhoneAudio(options);
  const engine = base.engine;
  const music = new Music(engine);
  const g = globalThis as SpeechGlobals;

  let queue: Promise<void> = Promise.resolve();
  let generation = 0;
  let voicesReady: Promise<SpeechSynthesisVoice[]> | null = null;

  function loadVoices(): Promise<SpeechSynthesisVoice[]> {
    const synth = g.speechSynthesis;
    if (!synth || !g.SpeechSynthesisUtterance) return Promise.resolve([]);
    if (voicesReady) return voicesReady;
    const ready = new Promise<SpeechSynthesisVoice[]>((resolve) => {
      const now = synth.getVoices();
      if (now.length) return resolve(now);
      // Voices load in the background in most browsers; give them a moment.
      const done = (): void => {
        clearTimeout(timer);
        synth.removeEventListener?.('voiceschanged', done);
        resolve(synth.getVoices());
      };
      const timer = setTimeout(done, 1000);
      synth.addEventListener?.('voiceschanged', done);
    });
    voicesReady = ready;
    // An empty answer is not remembered: the list may simply not have arrived yet.
    void ready.then((voices) => {
      if (!voices.length && voicesReady === ready) voicesReady = null;
    });
    return ready;
  }

  function chime(): Promise<void> {
    base.sfx('chime');
    return new Promise((resolve) => setTimeout(resolve, CHIME_MS));
  }

  async function speak(text: string, o: SayOptions, mine: number): Promise<void> {
    if (mine !== generation || !text.trim()) return;
    const synth = g.speechSynthesis;
    const Utterance = g.SpeechSynthesisUtterance;
    const voices = await loadVoices();
    if (mine !== generation) return;
    const voice = pickVoice(voices, o.lang ?? g.navigator?.language ?? 'en-GB');
    if (!synth || !Utterance || !voice) return chime();

    const release = engine.holdDuck(SPEECH_DUCK);
    try {
      const ok = await new Promise<boolean>((resolve) => {
        const u = new Utterance(text);
        u.voice = voice;
        u.lang = voice.lang;
        u.rate = o.rate ?? 0.95;
        u.pitch = o.pitch ?? 1;
        u.volume = engine.muted ? 0 : Math.max(0.05, engine.sfxLevel);
        // Some browsers never fire `end`; never leave the game waiting on a voice.
        const timer = setTimeout(() => resolve(true), 4000 + text.length * 110);
        u.onend = () => {
          clearTimeout(timer);
          resolve(true);
        };
        u.onerror = (event) => {
          clearTimeout(timer);
          const reason = (event as { error?: string }).error;
          resolve(reason === 'interrupted' || reason === 'canceled');
        };
        synth.speak(u);
      });
      if (!ok && mine === generation) await chime();
    } finally {
      release();
    }
  }

  return {
    ...base,
    // Spreading copies getters as plain values, so the live ones are restated.
    get sfxVolume() {
      return engine.sfxLevel;
    },
    get muted() {
      return engine.muted;
    },
    music: (mood) => music.set(mood),
    get mood() {
      return music.mood;
    },
    setMusicVolume: (v) => engine.setMusicVolume(v),
    get musicVolume() {
      return engine.musicLevel;
    },
    say(text, o = {}) {
      const mine = generation;
      const run = (): Promise<void> => speak(text, o, mine);
      queue = queue.then(run, run);
      return queue;
    },
    stopSpeech() {
      generation++;
      g.speechSynthesis?.cancel();
    },
    canSpeak: async () => pickVoice(await loadVoices()) !== null,
    dispose() {
      generation++;
      g.speechSynthesis?.cancel();
      music.dispose();
      base.dispose();
    },
  };
}

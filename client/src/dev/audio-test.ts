// Dev page for the audio engine (client/audio-test.html): buttons to hear every
// sound and mood, and a measurement pass that renders each one through an
// offline audio context and reports its level. `?measure` runs the pass on load
// and leaves the result on `window.__audioReport` for a headless browser.

import '../design/tokens.css';
import { COLOR_IDS } from '../../../shared/palette.ts';
import type { SoundSetId } from '../../../shared/theme.ts';
import { AudioEngine, SOUND_SETS } from '../audio/engine.ts';
import { MUSIC_MOODS, SFX_NAMES, createHostAudio } from '../audio/index.ts';
import type { MusicMood, SfxName } from '../audio/index.ts';
import { Music } from '../audio/music.ts';
import { SfxPlayer } from '../audio/palette.ts';
import { degreeToHz } from '../audio/scale.ts';

const SET_IDS = Object.keys(SOUND_SETS) as SoundSetId[];
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// --- Listening ---

const audio = createHostAudio();
audio.unlockOnGesture();

const setSelect = $<HTMLSelectElement>('set');
for (const id of SET_IDS) setSelect.add(new Option(id, id));
setSelect.onchange = () => audio.setSoundSet(setSelect.value as SoundSetId);

const sfxVolume = $<HTMLInputElement>('sfx-volume');
const musicVolume = $<HTMLInputElement>('music-volume');
sfxVolume.value = String(audio.sfxVolume);
musicVolume.value = String(audio.musicVolume);
sfxVolume.oninput = () => audio.setSfxVolume(Number(sfxVolume.value));
musicVolume.oninput = () => audio.setMusicVolume(Number(musicVolume.value));

const mute = $<HTMLButtonElement>('mute');
mute.onclick = () => {
  audio.setMuted(!audio.muted);
  mute.classList.toggle('on', audio.muted);
};

const moodButtons = new Map<MusicMood | null, HTMLButtonElement>();
for (const mood of [...MUSIC_MOODS, null]) {
  const b = document.createElement('button');
  b.textContent = mood ?? 'stop';
  b.onclick = () => {
    audio.music(mood);
    for (const [m, other] of moodButtons) other.classList.toggle('on', m === mood && mood !== null);
  };
  moodButtons.set(mood, b);
  $('moods').append(b);
}

const color = $<HTMLInputElement>('color');
for (const name of SFX_NAMES) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => audio.sfx(name, { color: Number(color.value) });
  $('sounds').append(b);
}

$('lobby').onclick = () => {
  COLOR_IDS.slice(0, 12).forEach((_, i) => setTimeout(() => audio.sfx('join', { color: i }), i * 350));
};

$('countdown').onclick = () => {
  const now = audio.engine.now;
  (['countdown-3', 'countdown-2', 'countdown-1', 'countdown-go'] as SfxName[]).forEach((name, i) => {
    audio.sfx(name, { at: now + 0.1 + i });
  });
};

$('say').onclick = () => void audio.say($<HTMLInputElement>('line').value);
void audio.canSpeak().then((can) => {
  $('voice').textContent = can ? '' : 'no voice here: chime';
});

// --- Measuring ---

const RATE = 44100;
const db = (x: number): number => (x > 0 ? Math.round(200 * Math.log10(x)) / 10 : -999);

interface Level {
  /** Highest sample, dBFS. */
  peak: number;
  /** Loudest 50 ms, RMS dBFS. */
  loud: number;
  /** Whole-span RMS, dBFS. */
  rms: number;
  /** Seconds until the sound has died below -60 dBFS. */
  len: number;
}

function level(buffer: AudioBuffer, from = 0, to = buffer.duration): Level {
  const a = Math.floor(from * RATE);
  const b = Math.min(buffer.length, Math.floor(to * RATE));
  const win = Math.floor(RATE * 0.05);
  let peak = 0;
  let loud = 0;
  let sum = 0;
  let last = a;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    let winSum = 0;
    for (let i = a; i < b; i++) {
      const v = data[i]!;
      const abs = Math.abs(v);
      if (abs > peak) peak = abs;
      if (abs > 0.001) last = Math.max(last, i);
      sum += v * v;
      winSum += v * v;
      if (i - a >= win) {
        const old = data[i - win]!;
        winSum -= old * old;
      }
      if (i - a >= win - 1) loud = Math.max(loud, winSum / win);
    }
  }
  const n = Math.max(1, (b - a) * buffer.numberOfChannels);
  return { peak: db(peak), loud: db(Math.sqrt(Math.max(0, loud))), rms: db(Math.sqrt(sum / n)), len: Math.round(((last - a) / RATE) * 100) / 100 };
}

async function render(seconds: number, set: SoundSetId, build: (engine: AudioEngine, ctx: OfflineAudioContext) => void): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const engine = new AudioEngine({ context: ctx, soundSet: set });
  build(engine, ctx);
  return ctx.startRendering();
}

/** Fundamental of a steady tone, from its upward zero crossings. */
function pitch(buffer: AudioBuffer, from: number, to: number): number {
  const data = buffer.getChannelData(0);
  const a = Math.floor(from * RATE);
  const b = Math.floor(to * RATE);
  let first = -1;
  let lastCross = -1;
  let count = 0;
  for (let i = a + 1; i < b; i++) {
    if (data[i - 1]! <= 0 && data[i]! > 0) {
      const frac = -data[i - 1]! / (data[i]! - data[i - 1]!);
      const t = i - 1 + frac;
      if (first < 0) first = t;
      else count++;
      lastCross = t;
    }
  }
  return count > 0 ? (count * RATE) / (lastCross - first) : 0;
}

/**
 * How loud each kind of sound is meant to be, as the loudest 50 ms in RMS dBFS.
 * Small sounds that repeat all game sit low, ordinary feedback in the middle,
 * and the few big moments on top.
 */
const TARGET = { small: -26.5, mid: -21.5, big: -18.5 } as const;
const SMALL: readonly SfxName[] = ['tap', 'select', 'toast', 'tick', 'jump', 'bounce', 'shoot', 'push', 'throw', 'whoosh'];
const BIG: readonly SfxName[] = ['countdown-3', 'countdown-2', 'countdown-1', 'countdown-go', 'timer-end', 'round-end', 'win', 'goal', 'explode', 'night', 'day'];
const tierOf = (name: SfxName): keyof typeof TARGET => (SMALL.includes(name) ? 'small' : BIG.includes(name) ? 'big' : 'mid');

export interface AudioReport {
  sfx: Record<string, Record<string, Level>>;
  join: { lowest: number; highest: number };
  music: Record<string, Record<string, Level & { quietestSecond: number; loudestSecond: number }>>;
  musicFullVolume: Record<string, Level>;
  stress: Level;
  duck: { before: number; during: number; after: number };
  handover: { before: number; quietestQuarter: number; peak: number; after: number };
  muted: number;
  pitch: { expected: number; measured: number }[];
  speech: { available: boolean; voices: number };
  problems: string[];
}

async function measure(): Promise<AudioReport> {
  const problems: string[] = [];
  const check = (what: string, l: Level): void => {
    if (l.peak < -45) problems.push(`${what}: silent (peak ${l.peak} dBFS)`);
    if (l.peak > -1) problems.push(`${what}: clipping risk (peak ${l.peak} dBFS)`);
  };

  // Every sound in every sound set.
  const sfx: AudioReport['sfx'] = {};
  for (const set of SET_IDS) {
    sfx[set] = {};
    for (const name of SFX_NAMES) {
      const buffer = await render(3.5, set, (engine) => new SfxPlayer(engine).play(name, { at: 0.05, color: 6 }));
      const l = level(buffer);
      sfx[set]![name] = l;
      check(`${set}/${name}`, l);
      if (l.len > 3.3) problems.push(`${set}/${name}: still sounding after 3.3 s`);
    }
  }

  // The signature note of every colour.
  const joins: number[] = [];
  for (let color = 0; color < COLOR_IDS.length; color++) {
    const buffer = await render(1.5, 'pluck', (engine) => new SfxPlayer(engine).play('join', { at: 0.05, color }));
    joins.push(level(buffer).loud);
  }

  // Every mood in every sound set, at the default music volume.
  const music: AudioReport['music'] = {};
  const musicFullVolume: AudioReport['musicFullVolume'] = {};
  const seconds = 14;
  for (const set of SET_IDS) {
    music[set] = {};
    for (const mood of MUSIC_MOODS) {
      const buffer = await render(seconds, set, (engine) => {
        const m = new Music(engine);
        m.set(mood);
        m.pump(seconds);
      });
      const whole = level(buffer, 1, seconds);
      let quietest = 0;
      let loudest = -999;
      for (let s = 1; s + 1 <= seconds; s++) {
        const r = level(buffer, s, s + 1).rms;
        quietest = Math.min(quietest, r);
        loudest = Math.max(loudest, r);
      }
      music[set]![mood] = { ...whole, quietestSecond: quietest, loudestSecond: loudest };
      check(`${set}/music ${mood}`, whole);
      if (quietest < -60) problems.push(`${set}/music ${mood}: a silent second (${quietest} dBFS)`);
    }
  }
  for (const mood of MUSIC_MOODS) {
    const buffer = await render(seconds, 'pluck', (engine) => {
      engine.setMusicVolume(1);
      const m = new Music(engine);
      m.set(mood);
      m.pump(seconds);
    });
    musicFullVolume[mood] = level(buffer, 1, seconds);
    check(`music ${mood} at full volume`, musicFullVolume[mood]!);
  }

  // Everything at once, as loud as it goes: the limiter must hold.
  const stressBuffer = await render(4, 'chip', (engine) => {
    engine.setMusicVolume(1);
    const m = new Music(engine);
    m.set('action');
    m.pump(4);
    const stamp = (at: number): void => {
      // A fresh player per sound so the repeat gap does not thin the pile.
      for (let color = 0; color < COLOR_IDS.length; color++) new SfxPlayer(engine).play('join', { at, color });
      for (const name of ['win', 'explode', 'countdown-go', 'goal', 'hit', 'round-end'] as SfxName[]) new SfxPlayer(engine).play(name, { at });
    };
    stamp(1);
    stamp(1.5);
  });
  const stress = level(stressBuffer);
  if (stress.peak > -0.5) problems.push(`stress: the limiter let through ${stress.peak} dBFS`);

  // Ducking, as rendered: the music level before, during and after a dip.
  const duckBuffer = await (async () => {
    const ctx = new OfflineAudioContext(2, 12 * RATE, RATE);
    const engine = new AudioEngine({ context: ctx, soundSet: 'pluck' });
    const m = new Music(engine);
    m.set('action');
    m.pump(12);
    void ctx.suspend(5).then(() => {
      engine.duck(0.4, 2);
      void ctx.resume();
    });
    return ctx.startRendering();
  })();
  const duck = {
    before: level(duckBuffer, 2.5, 4.5).rms,
    during: level(duckBuffer, 5.3, 6.9).rms,
    after: level(duckBuffer, 8.5, 10.5).rms,
  };
  if (!(duck.during < duck.before - 5)) problems.push(`duck: music only dropped ${Math.round((duck.before - duck.during) * 10) / 10} dB`);
  if (Math.abs(duck.after - duck.before) > 2.5) problems.push('duck: music did not come back');

  // A mood change, as rendered: no hole and no spike where one mood hands over to the next.
  const handoverBuffer = await (async () => {
    const ctx = new OfflineAudioContext(2, 10 * RATE, RATE);
    const engine = new AudioEngine({ context: ctx, soundSet: 'pluck' });
    const m = new Music(engine);
    m.set('bouncy');
    m.pump(4.2);
    void ctx.suspend(4).then(() => {
      m.set('tense');
      m.pump(10);
      void ctx.resume();
    });
    return ctx.startRendering();
  })();
  let quietestQuarter = 0;
  for (let t = 3.5; t < 6; t += 0.25) quietestQuarter = Math.min(quietestQuarter, level(handoverBuffer, t, t + 0.25).rms);
  const handover = {
    before: level(handoverBuffer, 1.5, 3.5).rms,
    quietestQuarter,
    peak: level(handoverBuffer, 3.5, 6).peak,
    after: level(handoverBuffer, 6, 9).rms,
  };
  if (handover.quietestQuarter < -50) problems.push(`mood change: a hole of ${handover.quietestQuarter} dBFS`);
  if (handover.peak > level(handoverBuffer, 0, 3.5).peak + 4) problems.push(`mood change: a spike of ${handover.peak} dBFS`);

  // Mute is silence.
  const mutedBuffer = await render(2, 'pluck', (engine) => {
    engine.setMuted(true);
    new SfxPlayer(engine).play('win', { at: 0.05 });
  });
  const muted = level(mutedBuffer).peak;
  if (muted > -90) problems.push(`mute: ${muted} dBFS got through`);

  // Pitch as rendered: a pure-sine bloop must land on its scale note.
  const pitches: AudioReport['pitch'] = [];
  for (const degree of [-2, 0, 4, 7, 11]) {
    const expected = degreeToHz(degree);
    const buffer = await render(1, 'soft', (engine) => {
      engine.tone({ at: 0.05, hz: expected, dur: 0.6, timbre: { ...SOUND_SETS.soft.tone, partial: undefined } });
    });
    const measured = Math.round(pitch(buffer, 0.1, 0.4) * 100) / 100;
    pitches.push({ expected: Math.round(expected * 100) / 100, measured });
    if (Math.abs(1200 * Math.log2(measured / expected)) > 5) problems.push(`pitch: degree ${degree} rendered at ${measured} Hz, not ${expected}`);
  }

  // Levels across the palette: every sound within 3 dB of the level meant for its kind.
  for (const set of SET_IDS) {
    for (const name of SFX_NAMES) {
      const off = sfx[set]![name]!.loud - TARGET[tierOf(name)];
      if (Math.abs(off) > 3) problems.push(`${set}/${name}: ${off > 0 ? '+' : ''}${Math.round(off * 10) / 10} dB from its ${tierOf(name)} target`);
    }
  }

  const voices = 'speechSynthesis' in globalThis ? speechSynthesis.getVoices().length : 0;
  return {
    sfx,
    join: { lowest: Math.min(...joins), highest: Math.max(...joins) },
    music,
    musicFullVolume,
    stress,
    duck,
    handover,
    muted,
    pitch: pitches,
    speech: { available: await audio.canSpeak(), voices },
    problems,
  };
}

function show(report: AudioReport): void {
  const out = $('report');
  const cell = (v: string | number): string => `<td>${v}</td>`;
  let html = `<pre class="${report.problems.length ? 'bad' : ''}">${report.problems.length ? report.problems.join('\n') : 'No problems.'}</pre>`;
  html += '<table><tr><th>sound</th>' + SET_IDS.map((s) => `<th>${s} peak</th><th>loud</th>`).join('') + '<th>len</th></tr>';
  for (const name of SFX_NAMES) {
    html += `<tr><td>${name}</td>` + SET_IDS.map((s) => cell(report.sfx[s]![name]!.peak) + cell(report.sfx[s]![name]!.loud)).join('') + cell(report.sfx.pluck![name]!.len) + '</tr>';
  }
  html += '</table><table><tr><th>music</th>' + SET_IDS.map((s) => `<th>${s} peak</th><th>rms</th>`).join('') + '</tr>';
  for (const mood of MUSIC_MOODS) {
    html += `<tr><td>${mood}</td>` + SET_IDS.map((s) => cell(report.music[s]![mood]!.peak) + cell(report.music[s]![mood]!.rms)).join('') + '</tr>';
  }
  html += `</table><pre>${JSON.stringify({ join: report.join, stress: report.stress, duck: report.duck, handover: report.handover, muted: report.muted, pitch: report.pitch, speech: report.speech }, null, 1)}</pre>`;
  out.innerHTML = html;
}

declare global {
  interface Window {
    __audioReport?: AudioReport;
    __audioMeasure?: () => Promise<AudioReport>;
    __audio?: typeof audio;
  }
}

window.__audioMeasure = measure;
window.__audio = audio;
$('measure').onclick = () => void measure().then(show);
if (new URLSearchParams(location.search).has('measure')) {
  void measure().then((report) => {
    window.__audioReport = report;
    show(report);
  });
}

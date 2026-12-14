// Sketch & Guess played through the harness: what each phone is sent, what the
// TV draws and says, checkpoints, and players coming and going. The secrets get
// the closest look: the word and the three words to pick from must reach the
// artist's phone and nobody else, until the word is revealed on the TV.

import { afterEach, describe, expect, it, vi } from 'vitest';

// Until the doodle kit's bodies are merged, the parts of it this game calls
// are stood in for by small versions of the documented behaviour. Once the kit
// is built, the real thing is used. `drawSheet` is always watched, so a test
// can see which picture the TV drew.
vi.mock('../../client/src/games/_doodle-kit/index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../client/src/games/_doodle-kit/index.ts')>();
  const built = (() => {
    try {
      actual.normalizeGuess('a');
      return true;
    } catch {
      return false;
    }
  })();
  if (built) return { ...actual, drawSheet: vi.fn(actual.drawSheet) };

  type Drawing = import('../../shared/controller.ts').Drawing;
  type PartEvent = import('../../shared/controller.ts').PartEvent;
  type Player = import('../../client/src/sdk/types.ts').Player;
  const normalizeGuess = (text: string): string =>
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const edits = (a: string, b: string): number => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) {
        d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
      }
    return d[a.length]![b.length]!;
  };
  const clone = (d: Drawing): Drawing => ({ v: 1, aspect: d.aspect, bg: d.bg, strokes: d.strokes.map((s) => ({ c: s.c, w: s.w, p: [...s.p] })) });
  class LiveDrawings {
    private readonly pages = new Map<string, { drawing: Drawing; open: boolean; done: boolean; version: number }>();
    private readonly o: { aspect?: number; bg?: string };
    constructor(o: { aspect?: number; bg?: string } = {}) {
      this.o = o;
    }
    private page(id: string) {
      let p = this.pages.get(id);
      if (!p) this.pages.set(id, (p = { drawing: actual.blankDrawing(this.o.aspect ?? 1, this.o.bg ?? ''), open: false, done: false, version: 0 }));
      return p;
    }
    apply(id: string, e: PartEvent): boolean {
      const p = this.page(id);
      if (p.done) return false;
      switch (e.n) {
        case 'stroke-start':
          p.drawing.strokes.push({ c: e.c, w: e.w, p: [e.x, e.y] });
          p.open = true;
          break;
        case 'stroke-add':
          if (!p.open) return false;
          p.drawing.strokes.at(-1)!.p.push(...e.p);
          break;
        case 'stroke-end':
          p.open = false;
          break;
        case 'undo':
          p.drawing.strokes.pop();
          break;
        case 'clear':
          p.drawing.strokes = [];
          break;
        case 'drawing':
          p.drawing = clone(e.drawing);
          p.done = true;
          break;
        default:
          return false;
      }
      p.version += 1;
      return true;
    }
    listen(input: import('../../client/src/sdk/types.ts').GameInput, partId: string, onChange?: (player: Player, e: PartEvent) => void): () => void {
      return input.on(partId, (player, e) => {
        if (this.apply(player.id, e)) onChange?.(player, e);
      });
    }
    drawing(id: string): Drawing {
      return this.page(id).drawing;
    }
    finished(id: string): boolean {
      return this.page(id).done;
    }
    version(id: string): number {
      return this.page(id).version;
    }
    tip(): null {
      return null;
    }
    set(id: string, d: Drawing): void {
      const p = this.page(id);
      p.drawing = clone(d);
      p.done = false;
      p.version += 1;
    }
    reset(id?: string): void {
      if (id === undefined) this.pages.clear();
      else this.pages.delete(id);
    }
    remove(id: string): void {
      this.pages.delete(id);
    }
  }
  class DonePanel {
    private players: Player[];
    private readonly ticked = new Set<string>();
    private readonly ctx: import('../../client/src/games/_doodle-kit/index.ts').KitContext;
    constructor(ctx: import('../../client/src/games/_doodle-kit/index.ts').KitContext, o: { players?: readonly Player[] } = {}) {
      this.ctx = ctx;
      this.players = [...(o.players ?? ctx.players)];
    }
    setPlayers(p: readonly Player[]): void {
      this.players = [...p];
    }
    setTitle(): void {}
    timer(): void {}
    finish(id: string, f = true): void {
      if (f) this.ticked.add(id);
      else this.ticked.delete(id);
    }
    isFinished(id: string): boolean {
      return this.ticked.has(id);
    }
    allFinished(): boolean {
      return this.players.every((p) => this.ticked.has(p.id));
    }
    remove(id: string): void {
      this.players = this.players.filter((p) => p.id !== id);
    }
    render(g: CanvasRenderingContext2D, area: { x: number; y: number; w: number; h: number }): void {
      this.players.forEach((p, i) => this.ctx.drawAvatar(g, p, area.x + 60 * i, area.y, 56, { expression: !p.connected ? 'asleep' : this.ticked.has(p.id) ? 'happy' : 'idle' }));
    }
  }
  const PAD_ID = 'pad';
  const TEXT_ID = 'text';
  const PICK_ID = 'pick';
  const STATUS_ID = 'state';
  return {
    ...actual,
    normalizeGuess,
    isCorrectGuess: (g: string, w: string) => normalizeGuess(g) === normalizeGuess(w) && normalizeGuess(w) !== '',
    isCloseGuess: (g: string, w: string) => {
      const a = normalizeGuess(g);
      const b = normalizeGuess(w);
      return b.length >= 4 && a !== b && edits(a, b) <= (b.length >= 8 ? 2 : 1);
    },
    revealOrder: (word: string, random: import('../../client/src/sdk/helpers.ts').Random) =>
      random.shuffle([...word].map((c, i) => (/[\p{L}\p{N}]/u.test(c) ? i : -1)).filter((i) => i >= 0)),
    hintSlots: (word: string, shown: Iterable<number>) => {
      const s = new Set(shown);
      return [...word].map((c, i) => (c === ' ' ? ' ' : !/[\p{L}\p{N}]/u.test(c) || s.has(i) ? c : null));
    },
    hintText: (word: string, shown: Iterable<number>) => {
      const s = new Set(shown);
      return word
        .split(' ')
        .map((part, w) => [...part].map((c, i) => (s.has(word.split(' ').slice(0, w).join(' ').length + (w ? 1 : 0) + i) ? c : '_')).join(' '))
        .join('   ');
    },
    sanitizeText: (raw: unknown, max = 120) => {
      if (typeof raw !== 'string') return null;
      const t = [...raw.replace(/\s+/g, ' ').trim()].slice(0, max).join('');
      return t || null;
    },
    compactDrawing: (d: Drawing) => clone(d),
    WordDealer: class {
      private readonly random: import('../../client/src/sdk/helpers.ts').Random;
      private readonly dealt: string[];
      constructor(random: import('../../client/src/sdk/helpers.ts').Random, o: { used?: readonly string[] } = {}) {
        this.random = random;
        this.dealt = [...(o.used ?? [])];
      }
      deal(): [string, string, string] {
        const pick = (list: readonly string[]): string => {
          const fresh = list.filter((w) => !this.dealt.includes(w));
          const word = this.random.pick(fresh.length ? fresh : list);
          this.dealt.push(word);
          return word;
        };
        return [pick(actual.SKETCH_WORDS.easy), pick(actual.SKETCH_WORDS.medium), pick(actual.SKETCH_WORDS.hard)];
      }
      used(): string[] {
        return [...this.dealt];
      }
    },
    LiveDrawings,
    DonePanel,
    drawSheet: vi.fn((_g: unknown, _t: unknown, d: Drawing | null, area: { x: number; y: number; w: number; h: number }) => actual.fitSheet(d?.aspect ?? 1, area)),
    drawScreen: (o: { prompt: string; timer?: unknown; pad?: Record<string, unknown> }) => {
      const { live = true, ...pad } = o.pad ?? {};
      return { template: 'form', prompt: { text: o.prompt, icon: 'pencil' }, timer: o.timer, content: { type: 'draw', id: PAD_ID, live, ...pad } };
    },
    // As agreed for the kit: a fixed prompt, and the hint on the text part, where a patch can change it.
    guessScreen: (o: { timer?: unknown; hint?: string; maxLength?: number; locked?: boolean } = {}) => ({
      template: 'form',
      prompt: { text: 'Guess', icon: 'pencil' },
      timer: o.timer,
      content: { type: 'text', id: TEXT_ID, maxLength: o.maxLength ?? 24, repeat: true, ...(o.hint ? { placeholder: o.hint } : {}), ...(o.locked ? { locked: true } : {}) },
    }),
    pickWordScreen: (o: { words: readonly string[]; timer?: unknown }) => ({
      template: 'form',
      prompt: { text: 'Pick', icon: 'pencil' },
      timer: o.timer,
      content: { type: 'choice', id: PICK_ID, options: o.words.map((w) => ({ id: w, label: w })) },
    }),
    doneScreen: (o: { timer?: unknown; title?: string } = {}) => ({ template: 'message', timer: o.timer, status: { type: 'status', id: STATUS_ID, icon: 'check', title: o.title ?? 'Done', tone: 'good' } }),
    watchScreen: (o: { timer?: unknown; title?: string; text?: string; icon?: string } = {}) => ({
      template: 'message',
      timer: o.timer,
      status: { type: 'status', id: STATUS_ID, icon: o.icon ?? 'tv', title: o.title ?? 'Watch', ...(o.text ? { text: o.text } : {}) },
    }),
    placementsFromPoints: (players: readonly string[], points: ReadonlyMap<string, number>) => {
      const ranked = [...players].sort((a, b) => (points.get(b) ?? 0) - (points.get(a) ?? 0));
      const out: string[][] = [];
      let last = Number.NaN;
      for (const id of ranked) {
        const p = points.get(id) ?? 0;
        if (p === last) out.at(-1)!.push(id);
        else out.push([id]);
        last = p;
      }
      return out;
    },
    leaders: (players: readonly string[], points: ReadonlyMap<string, number>) => {
      const best = Math.max(0, ...players.map((id) => points.get(id) ?? 0));
      return best > 0 ? players.filter((id) => (points.get(id) ?? 0) === best) : [];
    },
  };
});

import * as kit from '../../client/src/games/_doodle-kit/index.ts';
import { PAD_ID, PICK_ID, TEXT_ID } from '../../client/src/games/_doodle-kit/index.ts';
import game, { BOARD_ASPECT, CLOSE_NOTE } from '../../client/src/games/sketch-and-guess/host.ts';
import type { Saved } from '../../client/src/games/sketch-and-guess/host.ts';
import { ARTIST_AWAY_MS, GRACE_MS, PICK_MS, hintTimes } from '../../client/src/games/sketch-and-guess/rules.ts';
import type { Drawing, FormScreen, MessageScreen } from '../../shared/controller.ts';
import { DRAW_PAD_PAPER } from '../../shared/controller.ts';
import { nullContext, playGame, settle } from './harness.ts';
import { player } from '../sdk/fakes.ts';

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
  vi.mocked(kit.drawSheet).mockClear();
});

// --- The TV's text: every string drawn on the canvas ---------------------------------

/** A canvas that records the text drawn on it. */
function recordingContext(texts: string[]): CanvasRenderingContext2D {
  const base = nullContext();
  return new Proxy(base, {
    get(target, key) {
      if (key === 'fillText' || key === 'strokeText') return (text: unknown) => void texts.push(String(text));
      return Reflect.get(target, key);
    },
    set(target, key, value) {
      return Reflect.set(target, key, value);
    },
  });
}

interface Game extends Play {
  /** Text drawn on the TV in the last frame. */
  frame: string[];
  /** Every text the TV has drawn, banners and the score strip too, and every line spoken. */
  tvText(): string;
}

function start(players: number | ReturnType<typeof player>[] = 4, o: { seed?: number; resume?: Saved; options?: Record<string, number> } = {}): Game {
  const t = playGame<Saved>(game, { players, seed: o.seed ?? 7, resume: o.resume, options: o.options });
  active.push(t);
  const frame: string[] = [];
  const all: string[] = [];
  const g = recordingContext(frame);
  t.stage.begin = () => {
    all.push(...frame);
    frame.length = 0;
    t.stage.frames += 1;
    t.stage.onBegin?.();
    return g;
  };
  t.go();
  return Object.assign(t, {
    frame,
    tvText: () => [...all, ...frame, ...t.hud.banners, ...t.hud.interstitials, ...t.said, JSON.stringify(t.hud.scores), (t.stage.overlay as { textContent?: string }).textContent ?? ''].join('\n'),
  });
}

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const form = (t: Play, id: string): FormScreen => {
  const screen = t.screen(id);
  expect(screen?.template).toBe('form');
  return screen as FormScreen;
};
const message = (t: Play, id: string): MessageScreen => {
  const screen = t.screen(id);
  expect(screen?.template).toBe('message');
  return screen as MessageScreen;
};
/** Who draws now: the phone with the pick list or the draw pad. */
const artistOf = (t: Play, players: string[]): string => {
  const found = players.find((id) => {
    const s = t.screen(id);
    return s?.template === 'form' && (s.content.type === 'choice' || s.content.type === 'draw');
  });
  if (!found) throw new Error('nobody is drawing');
  return found;
};
const choicesOf = (t: Play, id: string): string[] => {
  const content = form(t, id).content;
  if (content.type !== 'choice') throw new Error('not picking');
  return content.options.map((o) => o.id);
};
/** The artist picks the first of their words. Returns the artist and the word. */
const pick = (t: Play, players: string[], index = 0): { artist: string; word: string; choices: string[] } => {
  const artist = artistOf(t, players);
  const choices = choicesOf(t, artist);
  const word = choices[index]!;
  t.link.event(artist, PICK_ID, { n: 'choose', ids: [word] });
  return { artist, word, choices };
};
const guess = (t: Play, id: string, text: string): void => t.link.event(id, TEXT_ID, { n: 'text', text });
/** The word appears on its own (not as part of a longer one: "house" in "lighthouse"). */
const mentions = (text: string, word: string): boolean => new RegExp(`(?<![\\p{L}])${word.toLowerCase()}(?![\\p{L}])`, 'u').test(text.toLowerCase());
/** Everything ever sent to a phone, as one string. */
const sentTo = (t: Play, id: string): string => JSON.stringify(t.link.to(id)).toLowerCase();
const stroke = (t: Play, artist: string, points: number[]): void => {
  t.link.event(artist, PAD_ID, { n: 'stroke-start', c: '#2b2140', w: 8, x: points[0]!, y: points[1]! });
  t.link.event(artist, PAD_ID, { n: 'stroke-add', p: points.slice(2) });
  t.link.event(artist, PAD_ID, { n: 'stroke-end' });
};
const lastSheet = (): Drawing | null => (vi.mocked(kit.drawSheet).mock.calls.at(-1)?.[2] as Drawing | null | undefined) ?? null;
/** Single letters drawn on the TV in the last frame: hint tiles. */
const tiles = (t: Game): string[] => t.frame.filter((s) => /^\p{L}$/u.test(s));

// ---------------------------------------------------------------------------

describe('Sketch & Guess: phones', () => {
  it('gives everyone a pad to try before GO, with no word on it', () => {
    const t = playGame<Saved>(game, { players: 3 });
    active.push(t);
    for (const id of ids(3)) {
      const screen = t.screen(id) as FormScreen;
      expect(screen.template).toBe('form');
      expect(screen.content).toMatchObject({ type: 'draw', aspect: BOARD_ASPECT });
      expect((screen.content as { live?: boolean }).live).toBeFalsy();
    }
  });

  it('gives the artist three words to pick from, and everyone else something to watch', () => {
    const t = start(4);
    const artist = artistOf(t, ids(4));
    const choices = choicesOf(t, artist);
    expect(choices).toHaveLength(3);
    expect(new Set(choices).size).toBe(3);
    expect(kit.SKETCH_WORDS.easy).toContain(choices[0]);
    expect(kit.SKETCH_WORDS.medium).toContain(choices[1]);
    expect(kit.SKETCH_WORDS.hard).toContain(choices[2]);
    expect(form(t, artist).timer).toBeDefined();
    for (const id of ids(4).filter((x) => x !== artist)) {
      expect(message(t, id).timer).toBeDefined();
      for (const w of choices) expect(sentTo(t, id)).not.toContain(w);
    }
    for (const w of choices) expect(t.tvText().toLowerCase()).not.toContain(w);
  });

  it('hands the artist the pad with the word, and the guessers the guess box', () => {
    const t = start(4);
    const { artist, word, choices } = pick(t, ids(4), 1);
    const pad = form(t, artist);
    expect(pad.prompt?.text).toBe(word);
    expect(pad.content).toMatchObject({ type: 'draw', id: PAD_ID, aspect: BOARD_ASPECT });
    expect((pad.content as { live?: boolean }).live).not.toBe(false);
    for (const id of ids(4).filter((x) => x !== artist)) {
      expect(form(t, id).content).toMatchObject({ type: 'text', id: TEXT_ID });
      for (const w of choices) expect(sentTo(t, id)).not.toContain(w);
    }
  });

  it('picks a word for an artist who does not, when the time runs out', () => {
    const t = start(3);
    const artist = artistOf(t, ids(3));
    const choices = choicesOf(t, artist);
    t.run(PICK_MS + 200);
    expect(choices).toContain(form(t, artist).prompt?.text);
  });

  it('gives the artist only one pick', () => {
    const t = start(3);
    const { artist, word, choices } = pick(t, ids(3), 0);
    t.link.event(artist, PICK_ID, { n: 'choose', ids: [choices[2]!] });
    expect(form(t, artist).prompt?.text).toBe(word);
  });
});

describe('Sketch & Guess: the TV', () => {
  it('draws the strokes live as they come', () => {
    const t = start(3);
    const { artist } = pick(t, ids(3));
    t.run(100);
    expect(lastSheet()?.strokes ?? []).toHaveLength(0);
    stroke(t, artist, [100, 100, 200, 200, 300, 150]);
    t.run(50);
    expect(lastSheet()?.strokes).toHaveLength(1);
    expect(lastSheet()?.bg).toBe(DRAW_PAD_PAPER);
    stroke(t, artist, [400, 400, 500, 500]);
    t.run(50);
    expect(lastSheet()?.strokes).toHaveLength(2);
  });

  it('shows blanks for the word, and only the hint letters given away', () => {
    const t = start(3, { options: { seconds: 60 } });
    const { word } = pick(t, ids(3), 2);
    const letters = [...word].filter((c) => /\p{L}/u.test(c)).length;
    t.run(100);
    expect(tiles(t)).toEqual([]);
    const times = hintTimes(letters, 60_000);
    t.run(times[0]! + 100);
    expect(tiles(t)).toHaveLength(1);
    t.run(times.at(-1)! - times[0]!);
    expect(tiles(t)).toHaveLength(times.length);
    expect(tiles(t).length).toBeLessThan(letters);
    expect(t.tvText().toLowerCase()).not.toContain(word.replace(/\s+/g, ''));
    expect(t.tvText().toLowerCase()).not.toContain(word);
  });

  it('reveals the word on the TV once the turn is over', () => {
    const t = start(3, { options: { seconds: 40 } });
    const { word } = pick(t, ids(3));
    t.run(40_000 + GRACE_MS + 200);
    expect(tiles(t).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
  });

  it('shows wrong guesses in the feed, but never a right or close one', () => {
    const t = start(4);
    const { artist, word } = pick(t, ids(4), 0);
    const [a, b, c] = ids(4).filter((x) => x !== artist) as [string, string, string];
    guess(t, a, 'zebra crossing');
    t.run(50);
    expect(t.frame).toContain('zebra crossing');
    guess(t, b, word.toUpperCase());
    guess(t, c, `${word}s`);
    guess(t, c, `big ${word}`);
    t.run(50);
    const text = t.tvText().toLowerCase();
    expect(text).not.toContain(word);
    expect(t.hud.banners).toContain(`P${b.slice(1)} got it!`);
    expect(t.frame).toContain('got it!');
  });

  it('keeps a guess sent after the word was found, or after the turn, out of the feed', () => {
    const t = start(3, { options: { seconds: 40 } });
    const { artist, word } = pick(t, ids(3));
    const [a, b] = ids(3).filter((x) => x !== artist) as [string, string];
    guess(t, a, word);
    // Sent from the old screen, a moment later: dropped, never shown.
    t.link.event(a, TEXT_ID, { n: 'text', text: word }, t.link.screensTo(a).at(-2)!.rev);
    t.link.event(a, TEXT_ID, { n: 'text', text: 'apple pie' }, t.link.screensTo(a).at(-2)!.rev);
    t.run(40_000 + GRACE_MS + 200);
    guess(t, b, word);
    t.link.event(b, TEXT_ID, { n: 'text', text: word }, t.link.screensTo(b).at(-2)!.rev);
    t.link.event(b, TEXT_ID, { n: 'text', text: 'apple pie' }, t.link.screensTo(b).at(-2)!.rev);
    t.run(100);
    const all = t.tvText().toLowerCase();
    expect(all).not.toContain('apple pie');
    expect(t.hud.banners.filter((x) => x.endsWith('got it!'))).toEqual([`P${a.slice(1)} got it!`]);
    // The reveal is the one place the word shows.
    expect(tiles(t).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
  });

  it('never speaks', () => {
    const t = start(3, { options: { seconds: 40 } });
    pick(t, ids(3));
    t.run(45_000);
    expect(t.said).toEqual([]);
  });

  it('draws an artist whose phone dropped asleep', () => {
    const t = start(3);
    const { artist } = pick(t, ids(3));
    t.link.disconnect(artist);
    t.run(100);
    expect(t.avatarOf(artist)?.options.expression).toBe('asleep');
    t.link.reconnect(artist);
    t.run(100);
    expect(t.avatarOf(artist)?.options.expression).not.toBe('asleep');
  });
});

describe('Sketch & Guess: guessing', () => {
  it('scores a right guess, says who got it and nothing more, and closes that guesser\'s box', () => {
    const t = start(4);
    const { artist, word } = pick(t, ids(4));
    const [a, b, c] = ids(4).filter((x) => x !== artist) as [string, string, string];
    t.run(5_000);
    guess(t, a, word);
    t.run(50);
    const done = message(t, a);
    expect(done.status).toMatchObject({ title: 'Got it', tone: 'good' });
    expect(done.status.score).toBeGreaterThan(0);
    expect(t.hud.banners).toContain(`P${a.slice(1)} got it!`);
    expect(t.sfx).toContain('score');
    const strip = t.hud.scores.at(-1)!;
    expect(strip.find((s) => s.playerId === a)?.value).toBeGreaterThan(0);
    expect(strip.find((s) => s.playerId === artist)?.value).toBeGreaterThan(0);
    for (const id of [b, c]) {
      expect(sentTo(t, id)).not.toContain(word);
      expect(form(t, id).content.type).toBe('text');
    }
    expect(sentTo(t, a)).not.toContain(`"${word}"`);
    expect(t.tvText().toLowerCase()).not.toContain(word);
  });

  it('scores a quicker guess higher', () => {
    const t = start(4);
    const { artist, word } = pick(t, ids(4));
    const [a, b] = ids(4).filter((x) => x !== artist) as [string, string];
    t.run(5_000);
    guess(t, a, word);
    t.run(40_000);
    guess(t, b, word);
    t.run(50);
    const value = (id: string): number => Number(t.hud.scores.at(-1)!.find((s) => s.playerId === id)?.value);
    expect(value(a)).toBeGreaterThan(value(b));
  });

  it('tells a close guess to that guesser alone, then clears it', () => {
    const t = start(4);
    const { artist, word } = pick(t, ids(4), 1);
    const [a, b] = ids(4).filter((x) => x !== artist) as [string, string];
    const before = t.link.screensTo(a).length;
    guess(t, a, `${word}x`);
    t.run(50);
    expect(form(t, a).content).toMatchObject({ type: 'text', placeholder: CLOSE_NOTE });
    // Patched in place: a guess already on its way still counts.
    expect(t.link.screensTo(a).length).toBe(before);
    expect(sentTo(t, b)).not.toContain('close');
    expect(t.tvText().toLowerCase()).not.toContain('close');
    expect(t.tvText().toLowerCase()).not.toContain(`${word}x`);
    t.run(3_000);
    expect((form(t, a).content as { placeholder?: string }).placeholder).not.toBe(CLOSE_NOTE);
  });

  it('never takes a guess from the artist', () => {
    const t = start(3);
    const { artist, word } = pick(t, ids(3));
    t.link.event(artist, TEXT_ID, { n: 'text', text: word });
    t.run(50);
    expect(t.hud.banners).toEqual([]);
    expect(form(t, artist).content.type).toBe('draw');
  });

  it('changes the hint on a guesser\'s phone in place', () => {
    const t = start(3, { options: { seconds: 60 } });
    const { artist, word } = pick(t, ids(3), 2);
    const guesser = ids(3).find((x) => x !== artist)!;
    const hint = (): string => String((form(t, guesser).content as { placeholder?: string }).placeholder);
    const letters = [...word].filter((c) => /\p{L}/u.test(c)).length;
    expect(hint().replace(/[^_]/g, '')).toHaveLength(letters);
    t.run(hintTimes(letters, 60_000)[0]! + 200);
    expect(hint().replace(/[^_]/g, '')).toHaveLength(letters - 1);
    expect(t.link.patchesTo(guesser).some((p) => p.partId === TEXT_ID)).toBe(true);
  });

  it('counts a guess sent just before a hint letter came out', () => {
    const t = start(3, { options: { seconds: 60 } });
    const { artist, word } = pick(t, ids(3), 2);
    const guesser = ids(3).find((x) => x !== artist)!;
    const letters = [...word].filter((c) => /\p{L}/u.test(c)).length;
    const first = hintTimes(letters, 60_000)[0]!;
    t.run(first - 100);
    // The phone sends from the screen it has; the hint lands before the guess arrives.
    const rev = t.link.revOf(guesser);
    t.run(300);
    expect(t.link.patchesTo(guesser).length).toBeGreaterThan(0);
    t.link.event(guesser, TEXT_ID, { n: 'text', text: word }, rev);
    t.run(50);
    expect(t.hud.banners).toContain(`P${guesser.slice(1)} got it!`);
  });

  it('counts a guess sent just before "Close!" showed', () => {
    const t = start(3);
    const { artist, word } = pick(t, ids(3), 1);
    const guesser = ids(3).find((x) => x !== artist)!;
    const rev = t.link.revOf(guesser);
    guess(t, guesser, `${word}x`);
    t.run(50);
    t.link.event(guesser, TEXT_ID, { n: 'text', text: word }, rev);
    t.run(50);
    expect(t.hud.banners).toContain(`P${guesser.slice(1)} got it!`);
  });

  it('does not send guessers a new screen when a hint letter comes out', () => {
    const t = start(3, { options: { seconds: 60 } });
    const { artist, word } = pick(t, ids(3), 2);
    const guesser = ids(3).find((x) => x !== artist)!;
    const before = t.link.screensTo(guesser).length;
    const letters = [...word].filter((c) => /\p{L}/u.test(c)).length;
    t.run(hintTimes(letters, 60_000).at(-1)! + 200);
    expect(t.link.screensTo(guesser).length).toBe(before);
    expect(sentTo(t, guesser)).not.toContain(word);
  });

  it('ends the turn when everyone has it, and shows each phone its result without the word', () => {
    const t = start(4);
    const { artist, word } = pick(t, ids(4));
    const guessers = ids(4).filter((x) => x !== artist);
    for (const id of guessers) guess(t, id, word);
    t.run(100);
    expect(t.hud.banners).toContain('Everyone got it!');
    expect(message(t, artist).status.icon).toBe('pencil');
    for (const id of guessers) {
      expect(message(t, id).status.title).toBe('Got it');
      expect(sentTo(t, id)).not.toContain(word);
    }
    expect(tiles(t).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
  });

  it('tells a guesser who missed, without the word', () => {
    const t = start(3, { options: { seconds: 40 } });
    const { word } = pick(t, ids(3));
    t.run(40_000 + GRACE_MS + 200);
    const missed = ids(3).filter((id) => message(t, id).status.title === 'Missed');
    expect(missed).toHaveLength(2);
    for (const id of missed) expect(sentTo(t, id)).not.toContain(word);
  });

  it('lets the artist finish early and keep the word in view', () => {
    const t = start(3);
    const { artist, word } = pick(t, ids(3));
    stroke(t, artist, [100, 100, 300, 300]);
    const drawing: Drawing = { v: 1, aspect: BOARD_ASPECT, bg: DRAW_PAD_PAPER, strokes: [{ c: '#2b2140', w: 8, p: [100, 100, 300, 300] }] };
    t.link.event(artist, PAD_ID, { n: 'drawing', drawing });
    t.run(100);
    expect(message(t, artist).status.title).toBe(word);
    expect(lastSheet()?.strokes).toHaveLength(1);
    expect(form(t, ids(3).find((x) => x !== artist)!).content.type).toBe('text');
  });
});

describe('Sketch & Guess: whole games', () => {
  /** Plays to the end: each artist picks, draws a line, and one guesser in two gets it. */
  async function playThrough(t: Game, n: number): Promise<{ artists: string[] }> {
    const artists: string[] = [];
    /** Who was dealt each word. */
    const dealtTo = new Map<string, Set<string>>();
    let turns = 0;
    await t.runUntil(() => {
      if (t.session.state === 'ended') return true;
      const drawing = ids(n).find((id) => t.screen(id)?.template === 'form' && (t.screen(id) as FormScreen).content.type === 'choice');
      if (drawing) {
        artists.push(drawing);
        for (const w of choicesOf(t, drawing)) dealtTo.set(w, (dealtTo.get(w) ?? new Set()).add(drawing));
        const { word } = pick(t, ids(n));
        stroke(t, drawing, [100, 100, 900, 900]);
        ids(n)
          .filter((id) => id !== drawing)
          .forEach((id, i) => guess(t, id, i % 2 === 0 ? word : 'nothing like it'));
        turns += 1;
      }
      return false;
    }, 3_600_000);
    await settle();
    expect(turns).toBe(artists.length);
    // No phone was ever sent a word it was not dealt as the artist.
    for (const [w, owners] of dealtTo) for (const id of ids(n)) if (!owners.has(id)) expect(mentions(sentTo(t, id), w)).toBe(false);
    expect(t.said).toEqual([]);
    return { artists };
  }

  it('plays a whole game at three players, each drawing twice', async () => {
    const t = start(3, { options: { seconds: 40 } });
    const { artists } = await playThrough(t, 3);
    expect(artists).toHaveLength(6);
    for (const id of ids(3)) expect(artists.filter((a) => a === id)).toHaveLength(2);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(ids(3));
    expect(outcome.result.awards?.some((a) => a.title === 'Top artist')).toBe(true);
    expect(outcome.result.awards?.some((a) => a.title === 'Quickest guess')).toBe(true);
  });

  it('plays a whole game at twelve players, each drawing once', async () => {
    const t = start(12, { options: { seconds: 40 } });
    const { artists } = await playThrough(t, 12);
    expect(new Set(artists).size).toBe(12);
    expect(artists).toHaveLength(12);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements.flat().sort()).toEqual(ids(12).sort());
  });
});

describe('Sketch & Guess: checkpoints', () => {
  it('saves at every phase and while drawing, and a host refresh carries on the same turn with the same word and picture', () => {
    const t = start(4, { options: { seconds: 60 } });
    expect(t.saved()?.phase).toBe('pick');
    const { artist, word } = pick(t, ids(4));
    expect(t.saved()?.phase).toBe('draw');
    const [a, b] = ids(4).filter((x) => x !== artist) as [string, string];
    t.run(3_000);
    stroke(t, artist, [100, 100, 200, 200, 300, 100]);
    stroke(t, artist, [500, 500, 600, 600]);
    guess(t, a, word);
    t.run(2_000);
    const saved = t.saved()!;
    expect(saved.word).toBe(word);
    expect(saved.drawing?.strokes).toHaveLength(2);
    expect(saved.guessed[a]).toBeGreaterThan(0);

    // The host page reloads: a new session from the checkpoint.
    const back = start(4, { resume: JSON.parse(JSON.stringify(saved)) as Saved, seed: 99, options: { seconds: 60 } });
    const pad = form(back, artist);
    expect(pad.prompt?.text).toBe(word);
    expect((pad.content as { value?: Drawing }).value?.strokes).toHaveLength(2);
    expect(message(back, a).status.title).toBe('Got it');
    expect(form(back, b).content.type).toBe('text');
    back.run(100);
    expect(lastSheet()?.strokes).toHaveLength(2);
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === a)?.value).toBe(saved.points[a]);
    // The clock goes on from where it was saved.
    expect(back.saved()!.leftMs).toBe(saved.leftMs);
    expect(saved.leftMs).toBeLessThan(60_000 - 2_000);
    for (const id of [a, b]) expect(sentTo(back, id)).not.toContain(word);
    // The words dealt are remembered, so the next turn deals fresh ones.
    expect(back.saved()!.usedWords).toEqual(saved.usedWords);
  });

  it('comes back to a pick with the same three words', () => {
    const t = start(3);
    const artist = artistOf(t, ids(3));
    const choices = choicesOf(t, artist);
    t.run(2_000);
    const back = start(3, { resume: t.saved()!, seed: 1 });
    expect(choicesOf(back, artist)).toEqual(choices);
  });
});

describe('Sketch & Guess: players coming and going', () => {
  it('takes a kicked guesser out at once', () => {
    const t = start(4);
    const { artist } = pick(t, ids(4));
    const gone = ids(4).find((x) => x !== artist)!;
    t.link.remove(gone);
    t.run(50);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).not.toContain(gone);
    expect(t.saved()!.order).toContain(gone);
  });

  it('ends the turn at once when the artist is kicked, and reveals the word', () => {
    const t = start(4);
    const { artist, word } = pick(t, ids(4));
    t.link.remove(artist);
    t.run(100);
    const rest = ids(4).filter((x) => x !== artist);
    for (const id of rest) expect(message(t, id).status.title).toBe('Missed');
    expect(tiles(t).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
  });

  it('waits a little for an artist whose phone dropped, and gives the pad back with the picture', () => {
    const t = start(3);
    const { artist, word } = pick(t, ids(3));
    stroke(t, artist, [100, 100, 900, 900]);
    t.link.disconnect(artist);
    t.run(ARTIST_AWAY_MS / 2);
    t.link.reconnect(artist);
    t.run(50);
    const pad = form(t, artist);
    expect(pad.prompt?.text).toBe(word);
    expect((pad.content as { value?: Drawing }).value?.strokes).toHaveLength(1);
  });

  it('ends the turn of an artist who stays away', () => {
    const t = start(3);
    const { artist } = pick(t, ids(3));
    t.link.disconnect(artist);
    t.run(ARTIST_AWAY_MS + 200);
    expect(t.hud.banners).toContain(`P${artist.slice(1)} is away`);
    expect(message(t, ids(3).find((x) => x !== artist)!).status.title).toBe('Missed');
  });

  it('gives a guesser who comes back the guess box', () => {
    const t = start(3);
    const { artist } = pick(t, ids(3));
    const guesser = ids(3).find((x) => x !== artist)!;
    t.link.disconnect(guesser);
    t.run(2_000);
    t.link.reconnect(guesser);
    t.run(50);
    expect(form(t, guesser).content.type).toBe('text');
    expect(t.link.screensTo(guesser).at(-1)!.screen).toMatchObject({ template: 'form', content: { type: 'text' } });
  });

  it('leaves a late joiner out of the game', () => {
    const t = start(3);
    pick(t, ids(3));
    t.link.join(player('p9'));
    t.run(100);
    expect(t.screen('p9')).toBeNull();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).not.toContain('p9');
  });

  it('keeps going through a skipped turn when the artist is away while picking', () => {
    const t = start(4);
    const first = artistOf(t, ids(4));
    t.link.disconnect(first);
    t.run(PICK_MS + 200);
    expect(t.hud.banners).toContain(`P${first.slice(1)} is away`);
    const next = artistOf(t, ids(4));
    expect(next).not.toBe(first);
    expect(form(t, next).content.type).toBe('choice');
  });
});

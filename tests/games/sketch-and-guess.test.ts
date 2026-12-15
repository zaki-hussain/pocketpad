// Sketch & Guess played through the harness: what each phone is sent, what the
// TV draws and says, checkpoints, and players coming and going. The secrets get
// the closest look: the word and the three words to pick from must reach the
// artist's phone and nobody else, until the word is revealed on the TV.

import { afterEach, describe, expect, it, vi } from 'vitest';

// The real doodle kit, with `drawSheet` watched so a test can see which
// picture the TV drew.
vi.mock('../../client/src/games/_doodle-kit/index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../client/src/games/_doodle-kit/index.ts')>();
  return { ...actual, drawSheet: vi.fn(actual.drawSheet) };
});

import * as kit from '../../client/src/games/_doodle-kit/index.ts';
import { PAD_ID, PICK_ID, TEXT_ID } from '../../client/src/games/_doodle-kit/index.ts';
import game, { BOARD_ASPECT, CLOSE_NOTE, layout, maxScore } from '../../client/src/games/sketch-and-guess/host.ts';
import { playArea } from '../../client/src/games/_platform-kit/camera.ts';
import type { Saved } from '../../client/src/games/sketch-and-guess/host.ts';
import { hintLayout } from '../../client/src/games/sketch-and-guess/art.ts';
import { ARTIST_AWAY_MS, GRACE_MS, PICK_MS, REVEAL_MS, hintTimes, judgeGuess } from '../../client/src/games/sketch-and-guess/rules.ts';
import { SKETCH_WORDS } from '../../client/src/games/_doodle-kit/words.ts';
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
const gotIts = (t: Game): number => t.frame.filter((x) => x === 'got it!').length;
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
    // Two letters dropped: not "Close!", but kept off the TV all the same.
    const letters = [...word.replace(/[^\p{L}]/gu, '')];
    const typo = letters.length >= 5 ? letters.filter((_, i) => i !== 1 && i !== 3).join('') : `${letters.slice(1).join('')}x`;
    guess(t, c, typo);
    t.run(50);
    const text = t.tvText().toLowerCase();
    expect(text).not.toContain(word);
    expect(text).not.toContain(typo);
    // The feed says who got it, never what they typed.
    expect(gotIts(t)).toBe(1);
    expect(t.hud.banners).toEqual([]);
  });

  it('keeps a guess sent after the word was found, or after the turn, out of the feed', () => {
    const t = start(3, { options: { seconds: 40 } });
    const { artist, word } = pick(t, ids(3));
    const [a, b] = ids(3).filter((x) => x !== artist) as [string, string];
    guess(t, a, word);
    // Sent from the old screen, a moment later: dropped, never shown.
    t.link.event(a, TEXT_ID, { n: 'text', text: word }, t.link.screensTo(a).at(-2)!.rev);
    t.link.event(a, TEXT_ID, { n: 'text', text: 'apple pie' }, t.link.screensTo(a).at(-2)!.rev);
    t.run(50);
    expect(gotIts(t)).toBe(1);
    t.run(40_000 + GRACE_MS + 200);
    guess(t, b, word);
    t.link.event(b, TEXT_ID, { n: 'text', text: word }, t.link.screensTo(b).at(-2)!.rev);
    t.link.event(b, TEXT_ID, { n: 'text', text: 'apple pie' }, t.link.screensTo(b).at(-2)!.rev);
    t.run(100);
    const all = t.tvText().toLowerCase();
    expect(all).not.toContain('apple pie');
    expect(message(t, b).status.title).toBe('Missed');
    // The reveal is the one place the word shows.
    expect(tiles(t).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
  });

  it('never speaks', () => {
    const t = start(3, { options: { seconds: 40 } });
    pick(t, ids(3));
    t.run(45_000);
    expect(t.said).toEqual([]);
  });

  it('draws the artist once while they pick', () => {
    const t = start(4);
    const artist = artistOf(t, ids(4));
    t.run(100);
    const color = t.link.players.find((p) => p.id === artist)!.avatar.color;
    expect(t.drawn().filter((d) => d.color === color)).toHaveLength(1);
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
    expect(gotIts(t)).toBe(1);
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
    expect(message(t, guesser).status.title).toBe('Got it');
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
    expect(message(t, guesser).status.title).toBe('Got it');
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
    expect(t.frame).toContain('Everyone got it!');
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
    expect(t.frame).toContain('Nobody got it');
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
  /** Plays to the end: each artist picks, draws a line, and one guesser in two gets it (or all, with `everyone`). */
  async function playThrough(t: Game, n: number, everyone = false): Promise<{ artists: string[] }> {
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
          .forEach((id, i) => guess(t, id, everyone || i % 2 === 0 ? word : 'nothing like it'));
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
    // Every artist made the same here, so nobody is Top artist.
    expect(outcome.result.awards?.some((a) => a.title === 'Top artist')).toBe(false);
    expect(outcome.result.awards?.some((a) => a.title === 'Quickest guess')).toBe(true);
  }, 30_000);

  it('plays a whole game at twelve players, each drawing once', async () => {
    const t = start(12, { options: { seconds: 40 } });
    const { artists } = await playThrough(t, 12);
    expect(new Set(artists).size).toBe(12);
    expect(artists).toHaveLength(12);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements.flat().sort()).toEqual(ids(12).sort());
  }, 30_000);

  it('names the Top artist: the one whose drawings were got most', async () => {
    const t = start(3, { options: { seconds: 40, rounds: 1 } });
    const artists: string[] = [];
    await t.runUntil(() => {
      if (t.session.state === 'ended') return true;
      const drawing = ids(3).find((id) => t.screen(id)?.template === 'form' && (t.screen(id) as FormScreen).content.type === 'choice');
      if (drawing) {
        const { word } = pick(t, ids(3));
        // The first artist is got by both, the second by one, the third by nobody.
        ids(3)
          .filter((id) => id !== drawing)
          .forEach((id, i) => guess(t, id, i < 2 - artists.length ? word : 'nothing like it'));
        artists.push(drawing);
      }
      return false;
    }, 600_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.awards?.filter((a) => a.title === 'Top artist')).toEqual([{ playerId: artists[0], title: 'Top artist', value: '10' }]);
  }, 30_000);

  it('gives no Top artist when more than two artists share the most, so the podium keeps its room', async () => {
    const t = start(6, { options: { seconds: 40 } });
    await playThrough(t, 6, true);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.awards?.filter((a) => a.title === 'Top artist')).toEqual([]);
    expect(outcome.result.awards?.filter((a) => a.title === 'Quickest guess')).toHaveLength(1);
  }, 30_000);
});

describe('Sketch & Guess: the TV under the score strip', () => {
  it('keeps everything below the strip, even when scores reach three digits', () => {
    for (let n = 3; n <= 12; n += 1) {
      const digits = maxScore(n, 3) >= 100 ? 3 : 2;
      const L = layout(n);
      for (const area of [L.board, L.hint, L.artist]) expect(area.y, `${n} players`).toBeGreaterThanOrEqual(playArea({ players: n, digits }).y);
    }
    expect(maxScore(10, 1)).toBe(100);
    expect(maxScore(4, 2)).toBeLessThan(100);
  });
});

describe('Sketch & Guess: every word in the list', () => {
  const all = [...SKETCH_WORDS.easy, ...SKETCH_WORDS.medium, ...SKETCH_WORDS.hard];
  const real = { normalize: kit.normalizeGuess, correct: kit.isCorrectGuess, close: kit.isCloseGuess };

  it('fits its hint tiles on one or two lines, every letter 28 px or more, at 3 and at 12 players', () => {
    expect(all.length).toBeGreaterThan(400);
    for (const players of [3, 12]) {
      const area = layout(players).hint;
      for (const word of all) {
        const slots = kit.hintSlots(word, [...word].map((_, i) => i));
        const fit = hintLayout(slots, area);
        expect(fit.lines.length, word).toBeLessThanOrEqual(2);
        expect(fit.letterPx, `${word} at ${players}`).toBeGreaterThanOrEqual(28);
        expect(fit.tile * Math.max(...fit.lines.map((l) => l.reduce((n, w) => n + w.length, 0) + (l.length - 1) * 0.55))).toBeLessThanOrEqual(area.w + 0.01);
      }
    }
    expect(hintLayout(kit.hintSlots('rock paper scissors', []), layout(3).hint).lines).toHaveLength(2);
  });

  it('never shows a guess two letters short of the word on the TV', () => {
    let tried = 0;
    for (const word of all) {
      const n = kit.normalizeGuess(word);
      if (n.length < 4) continue;
      for (let i = 0; i < n.length; i += 1) {
        for (let j = i + 1; j < n.length; j += 1) {
          const typo = n.slice(0, i) + n.slice(i + 1, j) + n.slice(j + 1);
          if (typo.length < 3) continue;
          tried += 1;
          expect(judgeGuess(typo, word, real), `${typo} on ${word}`).not.toBe('wrong');
        }
      }
    }
    expect(tried).toBeGreaterThan(10_000);
  });

  it('puts the hint in the guess box with a word\'s blanks held together', () => {
    const t = start(3, { options: { seconds: 60 } });
    const artist = artistOf(t, ids(3));
    const choices = choicesOf(t, artist);
    t.link.event(artist, PICK_ID, { n: 'choose', ids: [choices[0]!] });
    t.run(50);
    const guesser = ids(3).find((x) => x !== artist)!;
    const hint = (form(t, guesser).content as { placeholder?: string }).placeholder!;
    const words = choices[0]!.split(/\s+/);
    const parts = hint.split('   ');
    expect(parts).toHaveLength(words.length);
    for (const [i, part] of parts.entries()) {
      expect(part).not.toContain(' ');
      expect(part.split('\u00a0')).toHaveLength([...words[i]!].length);
    }
  });
});

describe('Sketch & Guess: checkpoints', () => {
  it('saves every finished line at once, so a refresh loses at most the one being drawn', () => {
    const t = start(3, { options: { seconds: 60 } });
    const { artist } = pick(t, ids(3));
    t.run(2_000);
    stroke(t, artist, [100, 100, 200, 200]);
    t.run(100);
    stroke(t, artist, [300, 300, 400, 400]);
    stroke(t, artist, [500, 500, 600, 600]);
    t.run(20);
    expect(t.saved()?.drawing?.strokes).toHaveLength(3);
    t.link.event(artist, PAD_ID, { n: 'undo' });
    t.run(20);
    expect(t.saved()?.drawing?.strokes).toHaveLength(2);
  });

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

    // The host page reloads: a new session from the checkpoint. The artist's
    // phone is sent nothing but the pad again, with no picture: the pad keeps
    // its own (another screen first would lose it) and sends it all again.
    const back = start(4, { resume: JSON.parse(JSON.stringify(saved)) as Saved, seed: 99, options: { seconds: 60 } });
    expect(back.link.screensTo(artist)).toHaveLength(1);
    const pad = form(back, artist);
    expect(pad.prompt?.text).toBe(word);
    expect((pad.content as { value?: Drawing }).value).toBeUndefined();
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

  it('keeps an artist who pressed Done done after a host refresh', () => {
    const t = start(3, { options: { seconds: 60 } });
    const { artist, word } = pick(t, ids(3));
    stroke(t, artist, [100, 100, 300, 300]);
    const drawing: Drawing = { v: 1, aspect: BOARD_ASPECT, bg: DRAW_PAD_PAPER, strokes: [{ c: '#2b2140', w: 8, p: [100, 100, 300, 300] }] };
    t.link.event(artist, PAD_ID, { n: 'drawing', drawing });
    t.run(100);
    expect(t.saved()?.artistDone).toBe(true);
    const back = start(3, { resume: JSON.parse(JSON.stringify(t.saved())) as Saved, seed: 5, options: { seconds: 60 } });
    expect(message(back, artist).status.title).toBe(word);
    back.run(100);
    expect(lastSheet()?.strokes).toHaveLength(1);
    // The next turn starts fresh: its artist gets the pad.
    for (const id of ids(3).filter((x) => x !== artist)) guess(back, id, word);
    back.run(7_000);
    const next = artistOf(back, ids(3));
    back.link.event(next, PICK_ID, { n: 'choose', ids: [choicesOf(back, next)[0]!] });
    back.run(100);
    expect(form(back, next).content.type).toBe('draw');
  });

  it('holds the picture on the TV through the pad\'s resend after a host refresh, and gives a phone back the whole picture', () => {
    const t = start(3, { options: { seconds: 60 } });
    const { artist } = pick(t, ids(3));
    const lines = [
      [100, 100, 200, 200, 300, 100],
      [500, 500, 600, 600],
    ];
    for (const line of lines) stroke(t, artist, line);
    t.run(100);
    // Saved whole, not thinned, so the resend can be matched against it.
    expect(t.saved()!.drawing!.strokes.map((x) => x.p)).toEqual(lines);
    const back = start(3, { resume: JSON.parse(JSON.stringify(t.saved())) as Saved, seed: 9, options: { seconds: 60 } });
    back.run(100);
    expect(lastSheet()?.strokes).toHaveLength(2);
    const padValues = (): (Drawing | undefined)[] =>
      back.link
        .patchesTo(artist)
        .filter((x) => x.partId === PAD_ID)
        .map((x) => (x.patch as { value?: Drawing }).value);
    // A phone that reloads before its pad has sent anything gets the saved copy, whole.
    back.link.disconnect(artist);
    back.run(50);
    back.link.reconnect(artist);
    back.run(50);
    expect(padValues().map((v) => v?.strokes.map((x) => x.p))).toEqual([lines]);
    // The pad's resend at GO: clear, then every stroke again, a few ms apart.
    // The board keeps its whole picture while they come in.
    back.link.event(artist, PAD_ID, { n: 'clear' });
    back.link.event(artist, PAD_ID, { n: 'stroke-start', c: '#2b2140', w: 8, x: 100, y: 100 });
    back.run(50);
    expect(lastSheet()?.strokes.map((x) => x.p)).toEqual(lines);
    back.link.event(artist, PAD_ID, { n: 'stroke-add', p: lines[0]!.slice(2) });
    back.link.event(artist, PAD_ID, { n: 'stroke-end' });
    back.run(50);
    expect(lastSheet()?.strokes.map((x) => x.p)).toEqual(lines);
    stroke(back, artist, lines[1]!);
    back.run(50);
    expect(lastSheet()?.strokes.map((x) => x.p)).toEqual(lines);
    // After the resend, the same: the pad's own strokes, patched onto its pad.
    back.link.disconnect(artist);
    back.run(50);
    back.link.reconnect(artist);
    back.run(50);
    expect(padValues()).toHaveLength(2);
    expect(padValues()[1]?.strokes.map((x) => x.p)).toEqual(lines);
  });

  it('comes back to the reveal after a host refresh between turns, without playing the turn again or losing its points', () => {
    const t = start(3, { options: { seconds: 40, rounds: 1 } });
    const { artist, word } = pick(t, ids(3));
    stroke(t, artist, [100, 100, 300, 300]);
    for (const id of ids(3).filter((x) => x !== artist)) guess(t, id, word);
    t.run(100);
    const saved = t.saved()!;
    expect(saved.phase).toBe('reveal');
    expect(saved.points[artist]).toBeGreaterThan(0);
    const back = start(3, { resume: JSON.parse(JSON.stringify(saved)) as Saved, seed: 3, options: { seconds: 40, rounds: 1 } });
    back.run(100);
    expect(tiles(back).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
    expect(lastSheet()?.strokes).toHaveLength(1);
    for (const id of ids(3)) expect(back.hud.scores.at(-1)!.find((x) => x.playerId === id)?.value).toBe(saved.points[id]);
    // Then the next artist's turn, not this one again.
    back.run(7_000);
    expect(artistOf(back, ids(3))).not.toBe(artist);
    expect(back.saved()!.turn).toBe(saved.turn + 1);
    expect(back.saved()!.points).toEqual(saved.points);
  });

  it('goes to the results after a host refresh in the last reveal, with every point', async () => {
    const t = start(3, { options: { seconds: 40, rounds: 1 } });
    for (let turn = 0; turn < 3; turn += 1) {
      const { artist, word } = pick(t, ids(3));
      // One guesser gets it each turn, so the scores differ; the turn ends on time.
      guess(t, ids(3).find((x) => x !== artist)!, word);
      t.run(40_000 + GRACE_MS + 100);
      if (turn < 2) t.run(7_000);
    }
    const saved = t.saved()!;
    expect(saved.phase).toBe('reveal');
    expect(saved.turn).toBe(2);
    const back = start(3, { resume: JSON.parse(JSON.stringify(saved)) as Saved, seed: 4, options: { seconds: 40, rounds: 1 } });
    await back.runUntil(() => back.ended.length > 0, 20_000);
    const outcome = back.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements).toEqual(kit.placementsFromPoints(ids(3), new Map(Object.entries(saved.points))));
    // Nobody was asked to pick a word again.
    for (const id of ids(3)) expect(back.link.screensTo(id).some((x) => x.screen?.template === 'form' && x.screen.content.type === 'choice')).toBe(false);
  });

  it('comes back to a pick with the time it had left, without its sound again', () => {
    const t = start(3);
    t.run(6_000);
    const saved = t.saved()!;
    expect(saved.phase).toBe('pick');
    expect(saved.leftMs).toBeLessThanOrEqual(PICK_MS - 5_000);
    const back = start(3, { resume: JSON.parse(JSON.stringify(saved)) as Saved, seed: 2 });
    back.run(100);
    const timer = back.hud.timers.at(-1)!;
    expect(timer.endsAt - back.ctx.time.now()).toBeLessThanOrEqual(saved.leftMs);
    expect(timer.endsAt - back.ctx.time.now()).toBeGreaterThan(saved.leftMs - 500);
    expect(back.sfx).not.toContain('whoosh');
  });

  it('comes back to a reveal with the time it had left, without its sounds again', () => {
    const t = start(3, { options: { seconds: 40 } });
    const { artist, word } = pick(t, ids(3));
    for (const id of ids(3).filter((x) => x !== artist)) guess(t, id, word);
    t.run(3_500);
    const saved = t.saved()!;
    expect(saved.phase).toBe('reveal');
    expect(saved.leftMs).toBeLessThanOrEqual(REVEAL_MS - 2_500);
    const back = start(3, { resume: JSON.parse(JSON.stringify(saved)) as Saved, seed: 2, options: { seconds: 40 } });
    back.run(1_000);
    expect(back.sfx.filter((x) => x === 'reveal' || x === 'round-end' || x === 'timer-end')).toEqual([]);
    expect(tiles(back).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
    back.run(saved.leftMs);
    expect(back.saved()!.phase).toBe('pick');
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
    stroke(t, artist, [100, 100, 300, 300]);
    const name = t.ctx.player(artist)!.name;
    t.link.remove(artist);
    t.run(100);
    const rest = ids(4).filter((x) => x !== artist);
    for (const id of rest) expect(message(t, id).status.title).toBe('Missed');
    expect(tiles(t).join('').toLowerCase()).toBe(word.replace(/[^\p{L}]/gu, ''));
    // The room is told why, and the picture stays up until the next turn.
    t.run(500);
    expect(t.frame).toContain(`${name} left`);
    expect(lastSheet()?.strokes).toHaveLength(1);
    expect(t.hud.scores.at(-1)!.some((s) => s.playerId === artist)).toBe(false);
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
    // Patched onto the pad it has, not a new screen, so nothing it sends is dropped.
    expect(t.link.patchesTo(artist).at(-1)?.partId).toBe(PAD_ID);
    // The pad's own repair, clear and every stroke again: the board keeps the whole picture throughout.
    t.link.event(artist, PAD_ID, { n: 'clear' });
    t.link.event(artist, PAD_ID, { n: 'stroke-start', c: '#2b2140', w: 8, x: 100, y: 100 });
    t.run(50);
    expect(lastSheet()?.strokes.map((x) => x.p)).toEqual([[100, 100, 900, 900]]);
    t.link.event(artist, PAD_ID, { n: 'stroke-add', p: [900, 900] });
    t.link.event(artist, PAD_ID, { n: 'stroke-end' });
    t.run(50);
    expect(lastSheet()?.strokes.map((x) => x.p)).toEqual([[100, 100, 900, 900]]);
  });

  it('ends the turn of an artist who stays away', () => {
    const t = start(3);
    const { artist } = pick(t, ids(3));
    t.link.disconnect(artist);
    t.run(ARTIST_AWAY_MS + 200);
    expect(t.frame).toContain(`P${artist.slice(1)} is away`);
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

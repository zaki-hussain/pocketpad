// Copycat on the real session with fake phones (tests/games/harness.ts): the
// screens each phone is sent, what the TV draws, whole games at three and
// twelve players, the vote and its ties, checkpoints and refreshes, and
// players who leave, drop out or arrive late. The secrets of PLAN 6.7 are
// checked from the outside: what reaches each phone, and what the TV draws.

import { afterEach, describe, expect, it } from 'vitest';

import game, { BELOW_BANNER, PAD_ASPECT } from '../../client/src/games/copycat/host.ts';
import { stepPadId as padId } from '../../client/src/games/_doodle-kit/screens.ts';
import type { Saved } from '../../client/src/games/copycat/host.ts';
import { RESULTS_MS, VOTE_MS, albumPace } from '../../client/src/games/copycat/rules.ts';
import { COPYCAT_PROMPTS } from '../../client/src/games/_doodle-kit/words.ts';
import type { Chain, DrawingEntry } from '../../client/src/games/_doodle-kit/types.ts';
import type { ControllerScreen, Drawing, FormScreen, PartEvent } from '../../shared/controller.ts';
import type { GameResult } from '../../shared/scoring.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;
type Options = Parameters<typeof playGame<Saved>>[1];
const active: Play[] = [];

/** A game, not started yet: the phones have their screens from `create`. */
function open(o: Options = {}): Play {
  const t = playGame(game, o);
  active.push(t);
  return t;
}

function start(o: Options = {}): Play {
  const t = open(o);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

const seats = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

// --- Phones -------------------------------------------------------------------

/** A different ink for every player and step, so any drawing says who drew it and when. */
const inkOf = (id: string, step: number): string => `#${Number(id.slice(1)).toString(16).padStart(2, '0')}${step.toString(16).padStart(2, '0')}ab`;
const TEST_INK = /^#[0-9a-f]{4}ab$/;

function scribble(ink: string): Drawing {
  return { v: 1, aspect: PAD_ASPECT, bg: '#ffffff', strokes: [{ c: ink, w: 18, p: [100, 100, 300, 260, 520, 140, 700, 400] }] };
}

/** A pad with a clock: a real step, not the warm-up pad. */
function padOf(screen: ControllerScreen | null): FormScreen | null {
  return screen?.template === 'form' && screen.content.type === 'draw' && screen.timer ? screen : null;
}

function voteOf(screen: ControllerScreen | null): FormScreen | null {
  return screen?.template === 'form' && screen.content.type === 'choice' ? screen : null;
}

function optionIds(screen: FormScreen): string[] {
  return screen.content.type === 'choice' ? screen.content.options.map((o) => o.id) : [];
}

interface PhoneRules {
  /** Leave this phone alone for now. */
  idle?(id: string): boolean;
  /** The ids to confirm on a vote; null: no vote. Default the first option. */
  vote?(id: string, options: string[]): string[] | null;
}

/**
 * Plays every phone in the room: hands in a scribble on each pad it is given
 * (once per screen) and votes. Call it from `runUntil`.
 */
function phones(t: Play, rules: PhoneRules = {}): () => void {
  const answered = new Map<string, number>();
  return () => {
    if (t.session.state !== 'running') return;
    for (const p of t.link.players) {
      const rev = t.link.revOf(p.id);
      const screen = t.screen(p.id);
      if (rev === undefined || answered.get(p.id) === rev || rules.idle?.(p.id)) continue;
      const pad = padOf(screen);
      const ballot = voteOf(screen);
      if (pad) {
        answered.set(p.id, rev);
        t.link.event(p.id, pad.content.id, { n: 'drawing', drawing: scribble(inkOf(p.id, t.saved()!.step)) });
      } else if (ballot) {
        answered.set(p.id, rev);
        const ids = rules.vote ? rules.vote(p.id, optionIds(ballot)) : optionIds(ballot).slice(0, 1);
        if (ids) t.link.event(p.id, ballot.content.id, { n: 'choose', ids });
      }
    }
  };
}

/** The last checkpoint of each game, kept by the helpers below: the session forgets it at the end. */
const lastSaved = new WeakMap<Play, Saved>();
function remember(t: Play): void {
  const saved = t.saved();
  if (saved) lastSaved.set(t, saved);
}

async function playToEnd(t: Play, rules: PhoneRules = {}, limitMs = 900_000): Promise<GameResult> {
  const play = phones(t, rules);
  await t.runUntil(() => {
    remember(t);
    play();
    return t.session.state === 'ended';
  }, limitMs);
  await settle();
  const outcome = t.ended[0]!;
  expect(outcome.type).toBe('finished');
  if (outcome.type !== 'finished') throw new Error('aborted');
  return outcome.result;
}

/** The last checkpoint the game saved, after it has ended too. */
const finalSave = (t: Play): Saved => lastSaved.get(t)!;

/**
 * Plays until the game is in `stage` (a drawing step: that step, under way),
 * and stops before answering anything there.
 */
async function playUntil(t: Play, stage: Saved['stage'], step?: number, rules: PhoneRules = {}): Promise<void> {
  const play = phones(t, rules);
  const reached = (): boolean => {
    const saved = t.saved();
    if (!saved || saved.stage !== stage || (step !== undefined && saved.step !== step)) return false;
    if (stage === 'draw') return saved.phase !== null;
    if (stage === 'vote') return saved.vote !== null;
    return true;
  };
  await t.runUntil(() => {
    remember(t);
    if (reached()) return true;
    play();
    return false;
  }, 900_000);
}

/** Lets `ms` of game time pass, promises included (the HUD's cards). */
async function wait(t: Play, ms: number): Promise<void> {
  const until = t.ctx.time.now() + ms;
  await t.runUntil(() => t.ctx.time.now() >= until, ms + 5000);
}

// --- What reached whom -------------------------------------------------------------

/** Every drawing and every string anywhere in a value. */
function scan(value: unknown, found: { drawings: Drawing[]; strings: string[] }): void {
  if (typeof value === 'string') found.strings.push(value);
  else if (Array.isArray(value)) for (const item of value) scan(item, found);
  else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.strokes) && record.v === 1) found.drawings.push(record as unknown as Drawing);
    for (const item of Object.values(record)) scan(item, found);
  }
}

/** What one phone has been sent so far: screens and patches. */
function received(t: Play, id: string): { drawings: Drawing[]; strings: string[] } {
  const found = { drawings: [] as Drawing[], strings: [] as string[] };
  scan(t.link.to(id), found);
  return found;
}

const inksIn = (drawings: readonly Drawing[]): Set<string> => new Set(drawings.flatMap((d) => d.strokes.map((s) => s.c.toLowerCase())));
const drawingEntries = (chain: Chain): DrawingEntry[] => chain.entries.filter((e): e is DrawingEntry => e.kind === 'drawing');
const promptOfChain = (chain: Chain): string => (chain.entries[0]?.kind === 'text' ? chain.entries[0].text : '');

/** What the TV draws: every text, and every colour a shape is filled or stroked with. */
function recordTv(t: Play): { texts: string[]; colours: Set<string>; clear(): void } {
  const g = t.stage.g as unknown as Record<string, unknown>;
  const log = {
    texts: [] as string[],
    colours: new Set<string>(),
    clear() {
      log.texts.length = 0;
      log.colours.clear();
    },
  };
  g.fillText = (text: unknown) => void log.texts.push(String(text));
  g.strokeText = (text: unknown) => void log.texts.push(String(text));
  g.stroke = () => void log.colours.add(String(g.strokeStyle).toLowerCase());
  g.fill = () => void log.colours.add(String(g.fillStyle).toLowerCase());
  g.fillRect = () => void log.colours.add(String(g.fillStyle).toLowerCase());
  return log;
}

// -------------------------------------------------------------------------------------

describe('Copycat: phones', () => {
  it('gives every phone a pad to warm up on before GO, then its own prompt to draw', () => {
    const t = open({ players: 3 });
    for (const id of seats(3)) {
      const screen = t.screen(id) as FormScreen;
      expect(screen.template).toBe('form');
      expect(screen.content.type).toBe('draw');
      expect(screen.timer).toBeUndefined();
      expect(screen.prompt?.drawing).toBeUndefined();
    }
    t.go();
    const chains = t.saved()!.chains;
    const prompts = new Set<string>();
    for (const id of seats(3)) {
      const pad = padOf(t.screen(id))!;
      expect(pad).not.toBeNull();
      expect(pad.timer!.durationMs).toBe(60_000);
      expect(pad.prompt?.drawing).toBeUndefined();
      expect(COPYCAT_PROMPTS).toContain(pad.prompt?.text);
      expect(pad.prompt?.text).toBe(promptOfChain(chains.find((c) => c.owner === id)!));
      prompts.add(pad.prompt!.text!);
    }
    // Different prompts for different people, while the list lasts.
    expect(prompts.size).toBe(Math.min(3, COPYCAT_PROMPTS.length));
  });

  it('hands each copier only the drawing before theirs, with less time at every pass', async () => {
    const t = start({ players: 3 });
    const seen: number[] = [];
    for (let step = 0; step < 3; step++) {
      await playUntil(t, 'draw', step);
      const pads = seats(3).map((id) => padOf(t.screen(id))!);
      seen.push(pads[0]!.timer!.durationMs);
      if (step === 0) continue;
      const chains = t.saved()!.chains;
      for (const id of seats(3)) {
        const pad = padOf(t.screen(id))!;
        // A copy screen: a drawing and no words of the prompt.
        expect(pad.prompt?.drawing).toBeDefined();
        expect(COPYCAT_PROMPTS).not.toContain(pad.prompt?.text);
        const inks = inksIn([pad.prompt!.drawing!]);
        expect(inks.size).toBe(1);
        const [ink] = [...inks];
        // It is the newest drawing of some chain, by someone else, from the step before.
        const chain = chains.find((c) => drawingEntries(c).at(-1)?.drawing.strokes[0]?.c.toLowerCase() === ink)!;
        expect(chain).toBeDefined();
        expect(drawingEntries(chain)).toHaveLength(step);
        expect(drawingEntries(chain).map((e) => e.author)).not.toContain(id);
        expect(ink).toBe(inkOf(drawingEntries(chain).at(-1)!.author!, step - 1));
      }
    }
    expect(seen).toEqual([60_000, 40_000, 25_000]);
  });

  it('follows the Pace option', async () => {
    const t = start({ players: 3, options: { pace: 'relaxed' } });
    expect(padOf(t.screen('p1'))!.timer!.durationMs).toBe(90_000);
    await playUntil(t, 'draw', 1);
    expect(padOf(t.screen('p1'))!.timer!.durationMs).toBe(60_000);
  });

  it('never offers a player their own chain, and a forged vote for it counts for nothing', async () => {
    const t = start({ players: 3 });
    const offered = new Map<string, string[]>();
    const result = await playToEnd(t, {
      vote: (id, options) => {
        offered.set(id, options);
        // p1 forges a vote for itself; p2 and p3 vote for each other.
        return id === 'p1' ? ['p1'] : [id === 'p2' ? 'p3' : 'p2'];
      },
    });
    for (const id of seats(3)) {
      expect(offered.get(id)).toBeDefined();
      expect(offered.get(id)).not.toContain(id);
      expect(offered.get(id)).toHaveLength(2);
    }
    expect(result.placements).toEqual([['p2', 'p3'], ['p1']]);
  });

  it('tells each phone how its chain did at the end', async () => {
    const t = start({ players: 3 });
    const play = phones(t, { vote: (id) => [id === 'p1' ? 'p2' : id === 'p2' ? 'p3' : 'p2'] });
    await t.runUntil(() => {
      play();
      return t.saved()?.stage === 'results';
    }, 900_000);
    const status = (id: string) => (t.screen(id) as Extract<ControllerScreen, { template: 'message' }>).status;
    expect(status('p2')).toMatchObject({ icon: 'crown', score: 2, tone: 'good' });
    expect(status('p3')).toMatchObject({ icon: 'heart', score: 1 });
    expect(status('p1')).toMatchObject({ icon: 'heart', score: 0 });
    expect(t.hud.banners.at(-1)).toBe('P2 wins');
  });
});

describe('Copycat: whole games', () => {
  it('plays a whole game at three players: draw, two copies, the album, the vote, the results', async () => {
    const t = start({ players: 3 });
    const result = await playToEnd(t);
    expect(result.placements.flat().sort()).toEqual(seats(3));
    expect(t.hud.interstitials).toEqual(['Pass!', 'Pass!', 'Album']);

    // The last checkpoint is the results, with every chain whole.
    expect(finalSave(t).stage).toBe('results');
    const chains = finalSave(t).chains;
    expect(chains).toHaveLength(3);
    for (const chain of chains) {
      const authors = drawingEntries(chain).map((e) => e.author);
      expect(authors).toHaveLength(3);
      expect(authors[0]).toBe(chain.owner);
      expect(new Set(authors).size).toBe(3);
    }
  });

  it('plays a whole game at twelve players: six steps of 60, 40, 25, 15, 8 and 8 seconds', async () => {
    const t = start({ players: 12 });
    const times: number[] = [];
    const play = phones(t);
    await t.runUntil(() => {
      remember(t);
      const pad = padOf(t.screen('p7'));
      if (pad) times[t.saved()!.step] = pad.timer!.durationMs;
      play();
      return t.session.state === 'ended';
    }, 1_200_000);
    await settle();
    expect(times).toEqual([60_000, 40_000, 25_000, 15_000, 8_000, 8_000]);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(seats(12).sort());
    const chains = finalSave(t).chains;
    expect(chains).toHaveLength(12);
    for (const chain of chains) {
      const authors = drawingEntries(chain).map((e) => e.author);
      expect(authors).toHaveLength(6);
      expect(new Set(authors).size).toBe(6);
    }
  });

  it('ranks by votes, ties sharing a place, with an award only for a clear leader', async () => {
    const t = start({ players: 4 });
    const votes: Record<string, string> = { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p2' };
    const result = await playToEnd(t, { vote: (id) => [votes[id]!] });
    expect(result.placements).toEqual([
      ['p1', 'p2'],
      ['p3', 'p4'],
    ]);
    expect(result.awards?.find((a) => a.title === 'Most votes')).toBeUndefined();
  });

  it('gives the clear winner the Most votes award', async () => {
    const t = start({ players: 3 });
    const result = await playToEnd(t, { vote: (id) => [id === 'p1' ? 'p3' : id === 'p2' ? 'p3' : 'p1'] });
    expect(result.placements).toEqual([['p3'], ['p1'], ['p2']]);
    expect(result.awards).toContainEqual({ playerId: 'p3', title: 'Most votes', value: '2' });
  });

  it('ends with nobody ahead when nobody votes', async () => {
    const t = start({ players: 3 });
    const result = await playToEnd(t, { vote: () => null });
    expect(result.placements).toEqual([['p1', 'p2', 'p3']]);
  });
});

describe('Copycat: secrets', () => {
  it('sends each phone only its own prompt and the one drawing it copies at each step, until the album', async () => {
    const n = 5;
    const t = start({ players: n });
    await playUntil(t, 'album');
    const chains = t.saved()!.chains;
    const ownPrompt = new Map(chains.map((c) => [c.owner!, promptOfChain(c)]));
    const prompts = new Set(chains.map(promptOfChain));
    for (const id of seats(n)) {
      const got = received(t, id);
      // Words: no prompt but their own.
      for (const text of got.strings) if (prompts.has(text)) expect(text).toBe(ownPrompt.get(id));
      // Drawings: their own, and exactly the ones they were handed to copy.
      const handed = new Set<string>();
      for (const chain of chains) {
        const entries = drawingEntries(chain);
        entries.forEach((entry, k) => {
          if (k > 0 && entry.author === id) handed.add(entries[k - 1]!.drawing.strokes[0]!.c.toLowerCase());
        });
      }
      const foreign = [...inksIn(got.drawings)].filter((ink) => !ink.startsWith(inkOf(id, 0).slice(0, 3)));
      expect(new Set(foreign)).toEqual(handed);
      expect(handed.size).toBe(Math.min(n, 6) - 1);
    }
  });

  it('never shows a drawing or a prompt on the TV while people draw, and shows them in the album', async () => {
    const t = start({ players: 4 });
    const tv = recordTv(t);
    const prompts = t.saved()!.chains.map(promptOfChain);
    await playUntil(t, 'album');
    // Up to here: the panel and the steps only.
    for (const text of tv.texts) for (const prompt of prompts) expect(text).not.toContain(prompt);
    expect([...tv.colours].filter((c) => TEST_INK.test(c))).toEqual([]);
    for (const line of [...t.hud.banners, ...t.hud.interstitials, ...t.said]) for (const prompt of prompts) expect(line).not.toContain(prompt);
    expect(t.stage.frames).toBeGreaterThan(100);

    // The album does show them: the recorder sees the inks once it plays.
    tv.clear();
    await wait(t, 12_000);
    expect([...tv.colours].filter((c) => TEST_INK.test(c)).length).toBeGreaterThan(0);
  });

  it('shows everyone taking part on the TV while they draw, and only them', async () => {
    const t = start({ players: 4 });
    t.run(1000);
    const drawn = t.drawn().map((d) => d.color);
    for (const p of t.link.players) expect(drawn).toContain(p.avatar.color);
  });
});

describe('Copycat: refreshes, leavers and latecomers', () => {
  it('saves every step and carries on after a host refresh with the drawings already in', async () => {
    const t = start({ players: 3 });
    await playUntil(t, 'draw', 1);
    const handedBefore = new Map(['p2', 'p3'].map((id) => [id, JSON.stringify(padOf(t.screen(id))!.prompt!.drawing)]));
    // p1 hands in its copy; p2 and p3 are still drawing.
    t.link.event('p1', padOf(t.screen('p1'))!.content.id, { n: 'drawing', drawing: scribble(inkOf('p1', 1)) });
    t.run(200);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ stage: 'draw', step: 1 });
    expect(Object.keys(saved.phase!.answers)).toEqual(['p1']);
    expect(saved.phase!.leftMs).toBeLessThanOrEqual(40_000);

    const back = start({ players: 3, resume: saved });
    // p1 waits; the others are handed the same drawings as before the refresh.
    expect(padOf(back.screen('p1'))).toBeNull();
    for (const id of ['p2', 'p3']) expect(JSON.stringify(padOf(back.screen(id))!.prompt!.drawing)).toBe(handedBefore.get(id));
    expect(padOf(back.screen('p2'))!.timer!.durationMs).toBe(40_000);
    await playUntil(back, 'draw', 2);
    const chains = back.saved()!.chains;
    for (const chain of chains) expect(drawingEntries(chain)).toHaveLength(2);
    expect(chains.flatMap((c) => drawingEntries(c)).filter((e) => e.author === 'p1')).toHaveLength(2);
  });

  it('resumes the album on the page it was showing, then the vote and the results', async () => {
    const t = start({ players: 3 });
    const play = phones(t);
    await t.runUntil(() => {
      play();
      return t.saved()?.stage === 'album' && t.saved()!.albumFrom === 1 && t.saved()!.albumPage === 2;
    }, 900_000);
    const back = start({ players: 3, resume: t.saved()! });
    // Straight on, with no Album card again: the second page of the second chain is showing.
    expect(back.hud.interstitials).toEqual([]);
    expect(back.saved()).toMatchObject({ stage: 'album', albumFrom: 1, albumPage: 2 });
    // It has a page's time; then the third page, the hold, and the next chain.
    const { flipMs, holdMs } = albumPace(3);
    back.run(flipMs + 50);
    expect(back.saved()).toMatchObject({ albumFrom: 1, albumPage: 3 });
    back.run(flipMs + holdMs - 150);
    expect(back.saved()!.albumFrom).toBe(1);
    back.run(200);
    expect(back.saved()).toMatchObject({ albumFrom: 2, albumPage: 1 });
    await playUntil(back, 'vote');
    for (const id of seats(3)) expect(voteOf(back.screen(id))).not.toBeNull();

    // A vote in, then a refresh: it is kept.
    back.link.event('p1', voteOf(back.screen('p1'))!.content.id, { n: 'choose', ids: ['p2'] });
    back.run(200);
    expect(back.saved()!.vote!.answers).toEqual({ p1: ['p2'] });
    const again = start({ players: 3, resume: back.saved()! });
    expect(voteOf(again.screen('p1'))).toBeNull();
    expect(voteOf(again.screen('p2'))).not.toBeNull();
    const result = await playToEnd(again, { vote: (id) => [id === 'p2' ? 'p3' : 'p2'] });
    expect(result.placements).toEqual([['p2'], ['p3'], ['p1']]);

    // And a refresh on the results counts the same votes again.
    const results = finalSave(again);
    expect(results.stage).toBe('results');
    const last = start({ players: 3, resume: results });
    await last.runUntil(() => last.session.state === 'ended', RESULTS_MS + 2000);
    await settle();
    const outcome = last.ended[0]!;
    expect(outcome.type === 'finished' && outcome.result.placements).toEqual([['p2'], ['p3'], ['p1']]);
  });

  it('keeps the chains whole when a player leaves mid-game', async () => {
    const t = start({ players: 4 });
    await playUntil(t, 'draw', 1);
    t.link.remove('p4');
    t.run(200);
    expect(t.session.state).toBe('running');
    const result = await playToEnd(t);
    expect(result.placements.flat().sort()).toEqual(['p1', 'p2', 'p3']);
    const chains = finalSave(t).chains;
    expect(chains).toHaveLength(4);
    for (const chain of chains) {
      const authors = drawingEntries(chain).map((e) => e.author);
      // Every chain goes on; nobody draws on one twice; p4 never again after leaving.
      expect(authors.length).toBeGreaterThanOrEqual(2);
      expect(new Set(authors).size).toBe(authors.length);
      expect(authors.indexOf('p4')).toBeLessThanOrEqual(0);
    }
  });

  it('has the next player start the chain of someone who left before drawing it', async () => {
    const t = start({ players: 4 });
    const p4Prompt = promptOfChain(t.saved()!.chains.find((c) => c.owner === 'p4')!);
    t.link.remove('p4');
    await playUntil(t, 'draw', 1);
    const chain = t.saved()!.chains.find((c) => c.owner === 'p4')!;
    expect(drawingEntries(chain)).toHaveLength(0);
    // Somebody is given its prompt to draw, not a drawing to copy.
    const starters = ['p1', 'p2', 'p3'].filter((id) => padOf(t.screen(id))!.prompt?.drawing === undefined);
    expect(starters).toHaveLength(1);
    expect(padOf(t.screen(starters[0]!))!.prompt?.text).toBe(p4Prompt);
    await playToEnd(t);
    expect(drawingEntries(finalSave(t).chains.find((c) => c.owner === 'p4')!)[0]!.author).toBe(starters[0]);
  });

  it('keeps blank pages out of the chains: the next player copies the drawing before, or draws the prompt', async () => {
    const t = start({ players: 4 });
    // p1 draws nothing at the first step, p2 nothing at the second.
    const blank = { idle: (id: string) => (id === 'p1' && t.saved()?.step === 0) || (id === 'p2' && t.saved()?.step === 1) };
    const handed = (id: string): string | undefined => {
      const pad = padOf(t.screen(id))!;
      return pad.prompt?.drawing ? [...inksIn([pad.prompt.drawing])][0] : pad.prompt?.text;
    };
    const p1Prompt = promptOfChain(t.saved()!.chains.find((c) => c.owner === 'p1')!);
    await playUntil(t, 'draw', 1, blank);
    expect(drawingEntries(t.saved()!.chains.find((c) => c.owner === 'p1')!)).toHaveLength(0);
    expect(seats(4).filter((id) => handed(id) === p1Prompt)).toHaveLength(1);
    const p2Hand = handed('p2');
    await playUntil(t, 'draw', 2, blank);
    // Whoever has p2's chain now is handed what p2 was: no blank page to copy.
    const next = seats(4).filter((id) => handed(id) === p2Hand);
    expect(next).toHaveLength(1);
    expect(next[0]).not.toBe('p2');
    for (const id of seats(4)) {
      const drawing = padOf(t.screen(id))!.prompt?.drawing;
      if (drawing) expect(drawing.strokes.length).toBeGreaterThan(0);
    }
    await playToEnd(t);
    const entries = finalSave(t).chains.flatMap(drawingEntries);
    expect(entries.length).toBe(4 * 4 - 2);
    for (const entry of entries) expect(entry.drawing.strokes.length).toBeGreaterThan(0);
  });

  it('drops the ballot of a player kicked during the vote, and leaves them out of the placements', async () => {
    const t = start({ players: 4 });
    await playUntil(t, 'vote');
    // p4 votes for p1, then is kicked. Then p1 and p3 vote for p2, and p2 for p3.
    t.link.event('p4', voteOf(t.screen('p4'))!.content.id, { n: 'choose', ids: ['p1'] });
    t.run(200);
    expect(t.saved()!.vote!.answers).toHaveProperty('p4');
    t.link.remove('p4');
    t.run(200);
    expect(t.saved()!.vote!.answers).not.toHaveProperty('p4');
    const result = await playToEnd(t, { vote: (id) => [id === 'p1' ? 'p2' : id === 'p2' ? 'p3' : 'p2'] });
    expect(result.placements).toEqual([['p2'], ['p3'], ['p1']]);
    // Its chain stayed on the board, with every drawing in it.
    expect(finalSave(t).chains.find((c) => c.owner === 'p4')).toBeDefined();
  });

  it('takes a player kicked on the results off the score strip and out of the placements', async () => {
    const t = start({ players: 4 });
    await playUntil(t, 'results', undefined, { vote: (id) => [id === 'p4' ? 'p1' : 'p4'] });
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toContain('p4');
    t.link.remove('p4');
    t.run(200);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2', 'p3']);
    const result = await playToEnd(t);
    expect(result.placements).toEqual([['p1'], ['p2', 'p3']]);
  });

  it('carries on after a host refresh on the pass card, with the step just drawn kept', async () => {
    const t = start({ players: 3 });
    for (const id of seats(3)) t.link.event(id, padId(0), { n: 'drawing', drawing: scribble(inkOf(id, 0)) });
    // `run` lets no promise in, so the game stays on the pass card.
    t.run(2000);
    expect(t.hud.interstitials).toEqual(['Pass!']);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ stage: 'draw', step: 1, phase: null });
    for (const chain of saved.chains) expect(drawingEntries(chain)).toHaveLength(1);
    const back = start({ players: 3, resume: saved });
    for (const id of seats(3)) expect(padOf(back.screen(id))!.prompt?.drawing).toBeDefined();
    expect(padOf(back.screen('p1'))!.timer!.durationMs).toBe(40_000);
  });

  it('draws a player whose phone has gone asleep, and gives their pad back with the picture so far', () => {
    const t = start({ players: 3 });
    const ink = '#2456ec';
    t.link.event('p2', padId(0), { n: 'stroke-start', c: ink, w: 18, x: 100, y: 100 });
    t.link.event('p2', padId(0), { n: 'stroke-add', p: [200, 150, 300, 220] });
    t.link.event('p2', padId(0), { n: 'stroke-end' });
    t.run(200);
    t.link.disconnect('p2');
    t.run(500);
    const p2 = t.link.players.find((p) => p.id === 'p2')!;
    expect(t.drawn().find((d) => d.color === p2.avatar.color)?.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(200);
    const pad = padOf(t.screen('p2'))!;
    expect(pad.content.type === 'draw' && pad.content.value?.strokes.map((s) => s.c)).toEqual([ink]);
  });

  it('gives each step its own pad, and hears only the pad of the step', async () => {
    const t = start({ players: 3 });
    // The warm-up pad before GO is another pad again, so its scribble stays out of step 0.
    expect(t.link.screensTo('p1')[0]!.screen).toMatchObject({ content: { type: 'draw', id: 'pad' } });
    expect(padOf(t.screen('p1'))!.content.id).toBe(padId(0));
    await playUntil(t, 'draw', 1);
    for (const id of seats(3)) expect(padOf(t.screen(id))!.content.id).toBe(padId(1));
    // A host refresh within the step keeps the id, so a phone keeps the picture it has.
    const back = start({ players: 3, resume: t.saved()! });
    for (const id of seats(3)) expect(padOf(back.screen(id))!.content.id).toBe(padId(1));
  });

  it('keeps the picture of the last step out of the next when a phone drops across the boundary', async () => {
    const t = start({ players: 3 });
    const ink = '#2456ec';
    const strokes: PartEvent[] = [
      { n: 'stroke-start', c: ink, w: 18, x: 100, y: 100 },
      { n: 'stroke-add', p: [200, 150, 300, 220] },
      { n: 'stroke-end' },
    ];
    // The pad p1 draws on in step 0: everything the phone sends below goes to it.
    const pad0 = padOf(t.screen('p1'))!.content.id;
    for (const e of strokes) t.link.event('p1', pad0, e);
    for (const id of ['p2', 'p3']) t.link.event(id, pad0, { n: 'drawing', drawing: scribble(inkOf(id, 0)) });
    t.link.disconnect('p1');
    await playUntil(t, 'draw', 1, { idle: () => true });
    // Step 0 has p1's picture so far.
    const byP1 = (): DrawingEntry[] => t.saved()!.chains.flatMap((c) => drawingEntries(c).filter((e) => e.author === 'p1'));
    expect(byP1().map((e) => e.drawing.strokes.map((s) => s.c))).toEqual([[ink]]);
    // Back in step 1, the phone still on step 0's pad sends its picture again,
    // and the Done it pressed offline: none of it is heard.
    t.link.reconnect('p1');
    t.run(100);
    for (const e of [{ n: 'clear' } as PartEvent, ...strokes]) t.link.event('p1', pad0, e);
    t.link.event('p1', pad0, { n: 'drawing', drawing: scribble(ink) });
    t.run(200);
    expect(t.saved()!.phase!.answers.p1).toBeUndefined();
    // p1 draws nothing in step 1: a blank page, so nothing of theirs is added.
    await playUntil(t, 'draw', 2, { idle: (id) => id === 'p1' });
    expect(byP1()).toHaveLength(1);
  });

  for (const refresh of [false, true]) {
    it(`keeps the drawings of a player kicked mid-drawing and of one who left after Done${refresh ? ', over a host refresh in the same step' : ''}`, async () => {
      const t = start({ players: 5 });
      const pad0 = padOf(t.screen('p1'))!.content.id;
      // p4 draws without pressing Done, and is kicked.
      const ink = '#2456ec';
      t.link.event('p4', pad0, { n: 'stroke-start', c: ink, w: 18, x: 100, y: 100 });
      t.link.event('p4', pad0, { n: 'stroke-add', p: [200, 150, 300, 220] });
      t.link.event('p4', pad0, { n: 'stroke-end' });
      t.run(100);
      t.link.remove('p4');
      t.run(100);
      // p5 hands in, then leaves.
      t.link.event('p5', pad0, { n: 'drawing', drawing: scribble(inkOf('p5', 0)) });
      t.run(100);
      t.link.remove('p5');
      t.run(100);
      let game = t;
      if (refresh) {
        const saved = JSON.parse(JSON.stringify(t.saved())) as Saved;
        expect(Object.keys(saved.phase!.answers).sort()).toEqual(['p4', 'p5']);
        game = start({ players: seats(3).map((id) => player(id)), resume: saved });
        game.run(100);
      }
      for (const id of seats(3)) game.link.event(id, padId(0), { n: 'drawing', drawing: scribble(inkOf(id, 0)) });
      await playUntil(game, 'draw', 1);
      // Step 0 drew each player's own chain: the leavers' drawings are on theirs.
      const chains = game.saved()!.chains;
      const drawn = (owner: string): DrawingEntry[] => drawingEntries(chains.find((c) => c.owner === owner)!);
      expect(drawn('p4').map((e) => [e.author, e.drawing.strokes.map((s) => s.c)])).toEqual([['p4', [ink]]]);
      expect(drawn('p5').map((e) => [e.author, e.drawing.strokes.map((s) => s.c)])).toEqual([['p5', [inkOf('p5', 0)]]]);
      // The three still in carry on; the leavers are given nothing more.
      for (const id of seats(3)) expect(padOf(game.screen(id))!.content.id).toBe(padId(1));
      expect(game.screen('p4')).toBeNull();
    });
  }

  it('keeps a late joiner out as a spectator', async () => {
    const t = start({ players: 3 });
    t.link.join(player('p9', { spectating: true }));
    t.run(500);
    expect(t.ctx.players.map((p) => p.id)).toEqual(seats(3));
    expect(t.screen('p9')).toBeNull();
    const result = await playToEnd(t);
    expect(result.placements.flat()).not.toContain('p9');
  });

  it('stops when fewer than three players are left', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });

  it('keeps the vote and results boards below the banners, every prompt on them', async () => {
    const t = start({ players: 12 });
    const g = t.stage.g as unknown as Record<string, unknown>;
    let texts: { text: string; y: number }[] = [];
    g.fillText = (text: unknown, _x: number, y: number) => void texts.push({ text: String(text), y });
    const prompts = t.saved()!.chains.map(promptOfChain);
    await playUntil(t, 'vote');
    for (const stage of ['vote', 'results'] as const) {
      if (stage === 'results') await playUntil(t, 'results');
      expect(t.hud.banners.at(-1)).toMatch(stage === 'vote' ? /^Vote!$/ : / wins$|^Shared win$/);
      t.run(1500);
      texts = [];
      t.run(50);
      // The prompts are on cards: each word somewhere on the board.
      for (const prompt of prompts) for (const word of prompt.split(' ')) expect(texts.some((x) => x.text.split(' ').includes(word))).toBe(true);
      // Nothing on the TV starts above the banners' bottom edge.
      expect(Math.min(...texts.map((x) => x.y))).toBeGreaterThanOrEqual(BELOW_BANNER);
    }
  });

  it('gives everyone the vote with its clock on the TV', async () => {
    const t = start({ players: 3 });
    await playUntil(t, 'vote');
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: VOTE_MS });
  });
});

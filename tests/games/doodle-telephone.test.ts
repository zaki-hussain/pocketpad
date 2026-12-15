// Doodle Telephone, played through the harness: fake phones write, draw,
// describe and like; the test reads what each phone was sent, what the TV drew,
// and what the game reported. The rules alone are in doodle-telephone-rules.test.ts.

import { afterEach, describe, expect, it } from 'vitest';

import { PICK_ID, PROMPT_LENGTH, REVEAL_DRAWING_MS, REVEAL_TEXT_MS, TEXT_ID, stepPadId } from '../../client/src/games/_doodle-kit/index.ts';
import game, { STEP_SAVE_MS, STEP_TITLES } from '../../client/src/games/doodle-telephone/host.ts';
import type { Saved } from '../../client/src/games/doodle-telephone/host.ts';
import { LIKE_MS, MAX_STEPS, WRITE_MS, albumChains, stepCount } from '../../client/src/games/doodle-telephone/rules.ts';
import type { ControllerScreen, Drawing, FormScreen } from '../../shared/controller.ts';
import type { PlayerId } from '../../shared/protocol.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(game, o);
  active.push(t);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

/** The pad of the step being played: each drawing step has its own. */
const pad = (t: Play): string => stepPadId(t.saved()!.step);

const ids = (n: number): PlayerId[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

type Asked = 'write' | 'draw' | 'describe' | 'like' | null;

/** What a phone is being asked to do. */
function asked(screen: ControllerScreen | null): Asked {
  if (!screen || screen.template !== 'form') return null;
  const form = screen as FormScreen;
  if (form.content.type === 'draw') return 'draw';
  if (form.content.type === 'choice') return 'like';
  if (form.content.type === 'text') return form.prompt?.drawing ? 'describe' : 'write';
  return null;
}
const isWork = (s: ControllerScreen | null): boolean => {
  const a = asked(s);
  return a === 'write' || a === 'draw' || a === 'describe';
};

/** A picture in one ink: each player draws in their own, so a test can tell whose picture went where. */
const INKS: Record<string, string> = Object.fromEntries(ids(12).map((id, i) => [id, `#a1b2${(16 + i).toString(16).padStart(2, '0')}`]));
function picture(ink: string, strokes = 2): Drawing {
  return {
    v: 1,
    aspect: 1,
    bg: '#ffffff',
    strokes: Array.from({ length: strokes }, (_, k) => ({ c: ink, w: 12, p: [100 + k * 50, 120, 400, 300 + k * 40, 700, 260] })),
  };
}
/** One word per player and step, so it can be found anywhere it shows up. */
const word = (id: PlayerId, step: number): string => `zq${id}s${step}x`;

interface Log {
  /** What each phone was handed at each step: a text or a drawing's ink. */
  handed: Map<PlayerId, string[]>;
  /** Every word and ink put into the game, by whom. */
  made: Map<string, PlayerId>;
}

/**
 * Plays every step: everyone still in answers their form (words or a picture
 * in their ink). Returns what each was handed. `skip` leaves a phone silent.
 */
async function playSteps(t: Play, players: PlayerId[], steps: number, skip: (id: PlayerId, step: number) => boolean = () => false): Promise<Log> {
  const log: Log = { handed: new Map(players.map((id) => [id, []])), made: new Map() };
  /** The game's step when this was called: `s` counts from here. */
  const s0 = t.saved()?.step ?? 0;
  for (let s = 0; s < steps; s++) {
    const here = players.filter((id) => t.ctx.player(id));
    await t.runUntil(() => here.every((id) => isWork(t.screen(id)) || skip(id, s)), 120_000);
    for (const id of here) {
      const screen = t.screen(id) as FormScreen;
      const what = asked(screen);
      if (what === 'draw') log.handed.get(id)!.push(screen.prompt!.text!);
      if (what === 'describe') log.handed.get(id)!.push(screen.prompt!.drawing!.strokes[0]!.c.toLowerCase());
      if (skip(id, s)) continue;
      if (what === 'draw') {
        log.made.set(INKS[id]!.toLowerCase(), id);
        t.link.event(id, pad(t), { n: 'drawing', drawing: picture(INKS[id]!) });
      } else {
        log.made.set(word(id, s), id);
        t.link.event(id, TEXT_ID, { n: 'text', text: word(id, s) });
      }
    }
    await t.runUntil(() => here.every((id) => !isWork(t.screen(id)) || !t.ctx.player(id)), 200_000);
    // The step is over once its end is saved (or the game is).
    await t.runUntil(() => (t.saved()?.step ?? Number.POSITIVE_INFINITY) > s0 + s, 200_000);
  }
  return log;
}

/** Waits for each chain's like screens and has every phone pick with `pick`. */
async function playAlbum(t: Play, pick: (viewer: PlayerId, options: { id: string; playerId?: string; label?: string }[]) => string[]): Promise<void> {
  let lastRev = new Map<PlayerId, number>();
  while (t.ended.length === 0) {
    await t.runUntil(() => t.ended.length > 0 || t.ctx.players.some((p) => asked(t.screen(p.id)) === 'like' && t.link.revOf(p.id) !== lastRev.get(p.id)), 200_000);
    await settle();
    if (t.ended.length > 0) break;
    const next = new Map<PlayerId, number>();
    for (const p of t.ctx.players) {
      const screen = t.screen(p.id);
      next.set(p.id, t.link.revOf(p.id) ?? -1);
      if (asked(screen) !== 'like') continue;
      const content = (screen as FormScreen).content as { options: { id: string; playerId?: string; label?: string }[] };
      const ids = pick(p.id, content.options);
      t.link.event(p.id, PICK_ID, { n: 'pick', ids });
      t.link.event(p.id, PICK_ID, { n: 'choose', ids });
    }
    lastRev = next;
    await t.runUntil(() => t.ended.length > 0 || t.ctx.players.every((p) => asked(t.screen(p.id)) !== 'like' || t.link.revOf(p.id) !== lastRev.get(p.id)), 200_000);
  }
  await settle();
}

/** Records what the TV draws: every text, and every colour a line or a fill is given. */
function watchTv(t: Play): { texts: string[]; colours: string[]; clear(): void } {
  const out = { texts: [] as string[], colours: [] as string[], clear: () => {} };
  out.clear = () => {
    out.texts.length = 0;
    out.colours.length = 0;
  };
  const g = t.stage.g as unknown as Record<string, unknown>;
  const text = (s: unknown): void => void out.texts.push(String(s));
  g.fillText = text;
  g.strokeText = text;
  for (const key of ['strokeStyle', 'fillStyle', 'shadowColor']) {
    let value: unknown = '#000000';
    Object.defineProperty(g, key, {
      configurable: true,
      get: () => value,
      set: (v: unknown) => {
        value = v;
        if (typeof v === 'string') out.colours.push(v.toLowerCase());
      },
    });
  }
  return out;
}

describe('Doodle Telephone', () => {
  it('gives every phone a pad to warm up on, then the prompt to write at GO', () => {
    const t = playGame(game, { players: 4 });
    active.push(t);
    expect(asked(t.screen('p1'))).toBe('draw');
    t.go();
    t.run(100);
    for (const id of ids(4)) {
      const screen = t.screen(id) as FormScreen;
      expect(asked(screen)).toBe('write');
      expect(screen.timer?.durationMs).toBe(WRITE_MS);
      expect((screen.content as { maxLength: number }).maxLength).toBeLessThanOrEqual(PROMPT_LENGTH);
    }
    expect(t.saved()?.step).toBe(0);
  });

  it('passes each prompt on to be drawn, and each drawing on to be described, never back to its owner', async () => {
    const t = start({ players: 4 });
    const log = await playSteps(t, ids(4), 3);
    for (const id of ids(4)) {
      const [prompt, ink] = log.handed.get(id)!;
      // Step 1: someone else's prompt. Step 2: someone else's drawing, not one they made.
      expect(log.made.get(prompt!)).toBeDefined();
      expect(log.made.get(prompt!)).not.toBe(id);
      expect(log.made.get(ink!)).not.toBe(id);
    }
    // Two steps' handings never come from the same chain twice for anyone.
    const chains = t.saved()!.chains;
    for (const id of ids(4)) {
      const own = chains.find((c) => c.owner === id)!;
      const ownWords = own.entries.flatMap((e) => (e.kind === 'text' ? [e.text] : [e.drawing.strokes[0]!.c.toLowerCase()]));
      for (const h of log.handed.get(id)!) expect(ownWords).not.toContain(h);
    }
    for (const c of chains) expect(c.entries.map((e) => e.kind)).toEqual(['text', 'drawing', 'text']);
  });

  for (const n of [4, 12]) {
    it(`plays a whole game of ${n}, album and likes included, and places players by likes`, async () => {
      const t = start({ players: n });
      const steps = stepCount(n);
      expect(steps).toBe(Math.min(n, MAX_STEPS));
      await playSteps(t, ids(n), steps);
      // Everyone likes everything they can: every entry gets a like from everyone but its author.
      await playAlbum(t, (_viewer, options) => options.map((o) => o.id));
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      // Every player made one entry per chain they were handed, so everyone ties.
      expect(outcome.result.placements).toEqual([ids(n)]);
      expect(outcome.result.awards?.filter((a) => a.title === 'Most likes')).toHaveLength(n);
    }, 60_000);
  }

  it('ranks by likes, with equal likes sharing a place', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 4);
    // Only p2's and p3's work is liked, by everyone who can.
    await playAlbum(t, (_viewer, options) => options.filter((o) => o.playerId === 'p2' || o.playerId === 'p3').map((o) => o.id));
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([
      ['p2', 'p3'],
      ['p1', 'p4'],
    ]);
    const most = outcome.result.awards!.filter((a) => a.title === 'Most likes');
    expect(most.map((a) => a.playerId).sort()).toEqual(['p2', 'p3']);
    // Four entries each (one per chain), each liked by the three others.
    expect(most[0]!.value).toBe('12');
  }, 30_000);

  it('never shows a prompt, a description or a drawing on the TV while people work, and does in the album', async () => {
    const t = start({ players: 5 });
    const tv = watchTv(t);
    const log = await playSteps(t, ids(5), 5);
    const secrets = [...log.made.keys()];
    for (const s of secrets) {
      expect(tv.texts.some((text) => text.toLowerCase().includes(s))).toBe(false);
      expect(tv.colours).not.toContain(s);
      expect(t.hud.banners.join(' ').toLowerCase()).not.toContain(s);
      expect(t.hud.interstitials.join(' ').toLowerCase()).not.toContain(s);
      expect(t.said.join(' ').toLowerCase()).not.toContain(s);
    }
    // The titles are the only words over the panel.
    expect(tv.texts.some((text) => Object.values(STEP_TITLES).includes(text))).toBe(true);
    // Once the album runs, the same watcher sees the work: so it would have seen a leak.
    tv.clear();
    await t.runUntil(() => tv.colours.includes(INKS.p1!.toLowerCase()), 60_000);
    await t.runUntil(() => tv.texts.some((text) => text.includes(word('p1', 0))), 60_000);
  }, 30_000);

  it('sends each phone only the one entry it works from', async () => {
    const t = start({ players: 5 });
    const log = await playSteps(t, ids(5), 5);
    for (const id of ids(5)) {
      const sent = JSON.stringify(t.link.to(id)).toLowerCase();
      const handed = new Set(log.handed.get(id)!);
      for (const [secret, author] of log.made) {
        if (handed.has(secret)) continue;
        // Never someone else's work it was not handed, and never its own work back.
        expect({ id, secret, author, found: sent.includes(secret) }).toEqual({ id, secret, author, found: false });
      }
    }
  }, 30_000);

  it('skips a blank page: the next player draws the same words instead', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 1);
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'draw'));
    const promptOf = new Map(ids(4).map((id) => [id, (t.screen(id) as FormScreen).prompt!.text!]));
    for (const id of ids(4)) {
      const drawing = id === 'p1' ? { v: 1 as const, aspect: 1, bg: '#ffffff', strokes: [] } : picture(INKS[id]!);
      t.link.event(id, pad(t), { n: 'drawing', drawing });
    }
    await t.runUntil(() => ids(4).every((id) => isWork(t.screen(id))));
    const drawers = ids(4).filter((id) => asked(t.screen(id)) === 'draw');
    expect(drawers).toHaveLength(1);
    expect((t.screen(drawers[0]!) as FormScreen).prompt!.text).toBe(promptOf.get('p1'));
    expect(ids(4).filter((id) => asked(t.screen(id)) === 'describe')).toHaveLength(3);
  });

  it('skips a silent describer: the next player describes the same drawing', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 2);
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'describe'));
    const inkOf = new Map(ids(4).map((id) => [id, (t.screen(id) as FormScreen).prompt!.drawing!.strokes[0]!.c.toLowerCase()]));
    // p1 writes nothing and runs out of time; the others describe.
    for (const id of ['p2', 'p3', 'p4']) t.link.event(id, TEXT_ID, { n: 'text', text: word(id, 2) });
    await t.runUntil(() => ids(4).every((id) => isWork(t.screen(id))), 120_000);
    const describers = ids(4).filter((id) => asked(t.screen(id)) === 'describe');
    expect(describers).toHaveLength(1);
    expect((t.screen(describers[0]!) as FormScreen).prompt!.drawing!.strokes[0]!.c.toLowerCase()).toBe(inkOf.get('p1'));
    expect(ids(4).filter((id) => asked(t.screen(id)) === 'draw')).toHaveLength(3);
    // The chain p1 missed holds no entry by them, nor an empty one.
    expect(t.saved()!.chains.flatMap((c) => c.entries).some((e) => e.author === 'p1' && e.kind === 'text' && e.text !== word('p1', 0))).toBe(false);
  }, 30_000);

  it('deals a prompt from the list to a player who writes nothing', async () => {
    const t = start({ players: 4 });
    const log = await playSteps(t, ids(4), 2, (id, s) => id === 'p2' && s === 0);
    expect(log.handed.get('p2')).toHaveLength(1);
    const saved = t.saved()!;
    const p2Chain = saved.chains.find((c) => c.owner === 'p2')!;
    expect(p2Chain.entries[0]).toMatchObject({ kind: 'text', author: null });
    expect(p2Chain.entries[1]).toMatchObject({ kind: 'drawing' });
  }, 30_000);

  it('keeps player text short and tidy: long words, emoji, right-to-left and control characters', async () => {
    const t = start({ players: 4 });
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'write'));
    const texts: Record<string, string> = {
      p1: 'Supercalifragilisticexpialidociousnessesxyz-and-more-and-more',
      p2: '🐉🍕🐉🍕 👩‍👩‍👧‍👦 eating pizza 🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕🍕',
      p3: 'قطة ترتدي قبعة ‮reversed‬ cat',
      p4: 'a\u0000b​c   \n\t  d',
    };
    for (const id of ids(4)) t.link.event(id, TEXT_ID, { n: 'text', text: texts[id]! });
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'draw'));
    for (const c of t.saved()!.chains) {
      const entry = c.entries[0]!;
      if (entry.kind !== 'text') throw new Error('not text');
      expect([...new Intl.Segmenter().segment(entry.text)].length).toBeLessThanOrEqual(PROMPT_LENGTH);
      expect(entry.text).not.toMatch(/[\u0000-\u001f​‪-‮]/);
    }
  });

  it('carries on after a host refresh mid-step: answers in stay in, the clock goes on, the rest get their form back', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 1);
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'draw'));
    const prompts = new Map(ids(4).map((id) => [id, (t.screen(id) as FormScreen).prompt!.text]));
    t.link.event('p1', pad(t), { n: 'drawing', drawing: picture(INKS.p1!) });
    t.run(12_000);
    const saved = t.saved()!;
    expect(saved.step).toBe(1);
    expect(Object.keys(saved.draw!.answers)).toEqual(['p1']);

    const again = start({ players: 4, resume: JSON.parse(JSON.stringify(saved)) as Saved });
    again.run(100);
    expect(asked(again.screen('p1'))).toBeNull();
    for (const id of ['p2', 'p3', 'p4']) {
      const screen = again.screen(id) as FormScreen;
      expect(asked(screen)).toBe('draw');
      expect(screen.prompt!.text).toBe(prompts.get(id));
      // Saved every few seconds: the clock goes on from at least 7 of the 12 seconds gone.
      expect(screen.timer!.durationMs - (screen.timer!.endsAt - again.link.now)).toBeGreaterThan(7_000);
    }
    for (const id of ['p2', 'p3', 'p4']) again.link.event(id, pad(again), { n: 'drawing', drawing: picture(INKS[id]!) });
    await again.runUntil(() => ids(4).every((id) => asked(again.screen(id)) === 'describe'));
    const after = again.saved()!;
    expect(after.step).toBe(2);
    expect(after.chains.every((c) => c.entries.length === 2)).toBe(true);
  }, 30_000);

  // Points on a straight run: a thinned copy (compactDrawing) drops the middle ones,
  // so a pad handed one would take it for a new picture and lose its newer strokes.
  const straight = [200, 200, 260, 200, 320, 200, 380, 200, 440, 200];

  /** p2 draws one straight stroke, streamed live, then the step is saved. */
  async function sketchThenSave(t: Play): Promise<Saved> {
    await playSteps(t, ids(4), 1);
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'draw'));
    t.link.event('p2', pad(t), { n: 'stroke-start', c: INKS.p2!, w: 12, x: straight[0]!, y: straight[1]! });
    t.link.event('p2', pad(t), { n: 'stroke-add', p: straight.slice(2) });
    t.link.event('p2', pad(t), { n: 'stroke-end' });
    t.run(6_000);
    return JSON.parse(JSON.stringify(t.saved())) as Saved;
  }

  it('saves a picture so far unthinned, and after a host refresh sends the draw screen again with no value', async () => {
    const t = start({ players: 4 });
    const saved = await sketchThenSave(t);
    expect(saved.sketches.p2?.strokes).toEqual([{ c: INKS.p2!, w: 12, p: straight }]);

    const again = playGame(game, { players: 4, resume: saved });
    active.push(again);
    // Before GO nothing replaces what the phones show: the pad keeps its picture.
    for (const id of ids(4)) expect(again.screen(id)).toBeNull();
    again.go();
    again.run(100);
    for (const id of ids(4)) {
      const screen = again.screen(id) as FormScreen;
      expect(asked(screen)).toBe('draw');
      expect((screen.content as { value?: Drawing }).value).toBeUndefined();
    }
    for (const { screen } of again.link.screensTo('p2')) {
      if (screen?.template === 'form' && screen.content.type === 'draw') expect(screen.content.value).toBeUndefined();
    }
  });

  it('keeps the saved picture of a phone that never sends it again, and takes the newer one from a phone that does', async () => {
    const t = start({ players: 4 });
    const saved = await sketchThenSave(t);
    const again = start({ players: 4, resume: saved });
    again.run(100);
    // p3's pad sends its picture again at GO, with a stroke drawn after the save; p2's never does.
    const p3 = { c: INKS.p3!, w: 12 };
    again.link.event('p3', pad(again), { n: 'clear' });
    again.link.event('p3', pad(again), { n: 'stroke-start', ...p3, x: 100, y: 100 });
    again.link.event('p3', pad(again), { n: 'stroke-add', p: [500, 500, 600, 520] });
    again.link.event('p3', pad(again), { n: 'stroke-end' });
    for (const id of ['p1', 'p4']) again.link.event(id, pad(again), { n: 'drawing', drawing: picture(INKS[id]!) });
    await again.runUntil(() => (again.saved()?.step ?? 0) >= 2, 120_000);
    const entries = again.saved()!.chains.flatMap((c) => c.entries);
    const byP2 = entries.find((e) => e.author === 'p2' && e.kind === 'drawing');
    const byP3 = entries.find((e) => e.author === 'p3' && e.kind === 'drawing');
    expect(byP2).toMatchObject({ drawing: { strokes: [{ c: INKS.p2!, w: 12 }] } });
    expect(byP3).toMatchObject({ drawing: { strokes: [{ c: INKS.p3!, w: 12, p: [100, 100, 500, 500, 600, 520] }] } });
  }, 30_000);

  it('puts the unthinned picture back on a phone that comes back after a host refresh', async () => {
    const t = start({ players: 4 });
    const saved = await sketchThenSave(t);
    const again = start({ players: 4, resume: saved });
    again.run(100);
    // p2's phone was away while the host came back, so it never sent its picture again.
    again.link.disconnect('p2');
    again.run(200);
    again.link.reconnect('p2');
    again.run(200);
    const screen = again.screen('p2') as FormScreen;
    expect(asked(screen)).toBe('draw');
    expect((screen.content as { value?: Drawing }).value?.strokes).toEqual([{ c: INKS.p2!, w: 12, p: straight }]);
  });

  it('still names a player who left before a host refresh in the album', async () => {
    const t = start({ players: 5 });
    await playSteps(t, ids(5), 2);
    t.link.remove('p3');
    t.run(500);
    const saved = JSON.parse(JSON.stringify(t.saved())) as Saved;
    expect(saved.cast.map((m) => m.id)).toEqual(ids(5));
    // The host comes back without p3 in the room.
    const rest = ['p1', 'p2', 'p4', 'p5'];
    const again = start({ players: rest.map((id) => player(id)), resume: saved });
    await playSteps(again, rest, stepCount(5) - 2);
    expect(again.saved()!.cast.map((m) => m.id).sort()).toEqual(ids(5));
    // The album shows p3's prompt with their face, asleep.
    const p3 = player('p3').avatar.color;
    await again.runUntil(() => again.drawn().some((d) => d.color === p3), 120_000);
    expect(again.drawn().find((d) => d.color === p3)!.options.expression).toBe('asleep');
  }, 60_000);

  it('carries on after a host refresh in the album, at the same chain, with the likes so far', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 4);
    await t.runUntil(() => ids(4).some((id) => asked(t.screen(id)) === 'like'), 120_000);
    const options = ((t.screen('p1') as FormScreen).content as { options: { id: string }[] }).options;
    t.link.event('p1', PICK_ID, { n: 'pick', ids: [options[0]!.id] });
    t.run(2_000);
    const saved = t.saved()!;
    expect(saved.album).toBe(0);
    expect(Object.values(saved.likes).flat()).toEqual(['p1']);
    const again = start({ players: 4, resume: JSON.parse(JSON.stringify(saved)) as Saved });
    await again.runUntil(() => asked(again.screen('p1')) === 'like', 120_000);
    expect(((again.screen('p1') as FormScreen).content as { selected?: string[] }).selected).toEqual([options[0]!.id]);
    expect(again.hud.scores.at(-1)?.reduce((sum, s) => sum + Number(s.value ?? 0), 0)).toBe(1);
  }, 30_000);

  it('drops a player who leaves mid-step at once, and the chains go on without them', async () => {
    const t = start({ players: 5 });
    await playSteps(t, ids(5), 1);
    await t.runUntil(() => ids(5).every((id) => asked(t.screen(id)) === 'draw'));
    t.link.remove('p3');
    for (const id of ['p1', 'p2', 'p4', 'p5']) t.link.event(id, pad(t), { n: 'drawing', drawing: picture(INKS[id]!) });
    // The step ends with the four answers; nobody waits for p3.
    await t.runUntil(() => ['p1', 'p2', 'p4', 'p5'].every((id) => isWork(t.screen(id))), 10_000);
    const rest = ['p1', 'p2', 'p4', 'p5'];
    await playSteps(t, rest, stepCount(5) - 2);
    // p3's chain went on without them, with their prompt still at its head.
    const chains = t.saved()!.chains;
    const theirs = chains.find((c) => c.owner === 'p3')!;
    expect(theirs.entries[0]!.author).toBe('p3');
    expect(theirs.entries.length).toBeGreaterThan(2);
    // p3 left before drawing: their prompt is all they made.
    expect(chains.flatMap((c) => c.entries).filter((e) => e.author === 'p3')).toEqual([theirs.entries[0]]);
    // In the album p3's prompt can still be liked: shown by name, as the phones no longer know their face.
    const seen: { id: string; playerId?: string; label?: string }[] = [];
    await playAlbum(t, (_viewer, options) => {
      seen.push(...options);
      return [];
    });
    expect(seen.some((o) => o.playerId === 'p3')).toBe(false);
    expect(seen.some((o) => o.label === player('p3').name)).toBe(true);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.flat().sort()).toEqual(rest);
  }, 30_000);

  it('draws a disconnected player asleep and puts their picture so far back when they return', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 1);
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'draw'));
    t.link.event('p2', pad(t), { n: 'stroke-start', c: INKS.p2!, w: 12, x: 100, y: 100 });
    t.link.event('p2', pad(t), { n: 'stroke-add', p: [200, 200, 300, 260] });
    t.link.event('p2', pad(t), { n: 'stroke-end' });
    t.link.disconnect('p2');
    t.run(200);
    expect(t.avatarOf('p2')?.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(200);
    const screen = t.screen('p2') as FormScreen;
    expect(asked(screen)).toBe('draw');
    expect((screen.content as { value?: Drawing }).value?.strokes.length).toBe(1);
    expect(t.avatarOf('p2')?.options.expression).not.toBe('asleep');
  });

  it('leaves a late joiner out: no controller, no chain', async () => {
    const t = start({ players: 4 });
    t.run(500);
    t.link.join({ ...t.link.players[0]!, id: 'p9', name: 'Late', joinOrder: 9, avatar: { ...t.link.players[0]!.avatar, color: 'snow' } });
    t.run(500);
    expect(t.screen('p9')).toBeNull();
    await playSteps(t, ids(4), 1);
    expect(t.saved()!.chains.map((c) => c.owner)).toEqual(ids(4));
  });

  /** What each player put into the chains, as texts and drawings. */
  const madeBy = (t: Play, id: PlayerId): { texts: string[]; drawings: Drawing[] } => {
    const entries = t.saved()!.chains.flatMap((c) => c.entries.filter((e) => e.author === id));
    return { texts: entries.flatMap((e) => (e.kind === 'text' ? [e.text] : [])), drawings: entries.flatMap((e) => (e.kind === 'drawing' ? [e.drawing] : [])) };
  };
  /** The chain a player works on in the step being played. */
  const chainOf = (t: Play, id: PlayerId): number => t.saved()!.jobs.find((j) => j.player === id)!.chain;

  it('keeps the drawing of a player who leaves after Done, and the picture so far of one kicked mid-drawing', async () => {
    const t = start({ players: 6 });
    await playSteps(t, ids(6), 1);
    await t.runUntil(() => ids(6).every((id) => asked(t.screen(id)) === 'draw'));
    const chains = { p3: chainOf(t, 'p3'), p4: chainOf(t, 'p4') };
    t.link.event('p3', pad(t), { n: 'drawing', drawing: picture(INKS.p3!) });
    t.run(100);
    t.link.remove('p3');
    t.link.event('p4', pad(t), { n: 'stroke-start', c: INKS.p4!, w: 12, x: 100, y: 100 });
    t.link.event('p4', pad(t), { n: 'stroke-add', p: [300, 300, 500, 320] });
    t.link.event('p4', pad(t), { n: 'stroke-end' });
    t.run(100);
    t.link.remove('p4');
    for (const id of ['p1', 'p2', 'p5', 'p6']) t.link.event(id, pad(t), { n: 'drawing', drawing: picture(INKS[id]!) });
    await t.runUntil(() => t.saved()!.step === 2);
    const after = t.saved()!.chains;
    expect(after[chains.p3]!.entries.at(-1)).toMatchObject({ kind: 'drawing', author: 'p3', drawing: { strokes: [{ c: INKS.p3! }, { c: INKS.p3! }] } });
    expect(after[chains.p4]!.entries.at(-1)).toMatchObject({ kind: 'drawing', author: 'p4', drawing: { strokes: [{ c: INKS.p4!, p: [100, 100, 300, 300, 500, 320] }] } });
    // The game goes on with the four still in.
    await t.runUntil(() => ['p1', 'p2', 'p5', 'p6'].every((id) => asked(t.screen(id)) === 'describe'));
  }, 30_000);

  it('keeps the drawing of a leaver over a host refresh, and the picture so far of one who left while the host was away', async () => {
    const t = start({ players: 6 });
    await playSteps(t, ids(6), 1);
    await t.runUntil(() => ids(6).every((id) => asked(t.screen(id)) === 'draw'));
    const chains = { p3: chainOf(t, 'p3'), p4: chainOf(t, 'p4') };
    t.link.event('p3', pad(t), { n: 'drawing', drawing: picture(INKS.p3!) });
    t.run(100);
    t.link.remove('p3');
    t.link.event('p4', pad(t), { n: 'stroke-start', c: INKS.p4!, w: 12, x: 100, y: 100 });
    t.link.event('p4', pad(t), { n: 'stroke-add', p: [300, 300, 500, 320] });
    t.link.event('p4', pad(t), { n: 'stroke-end' });
    t.run(STEP_SAVE_MS + 100);
    const saved = JSON.parse(JSON.stringify(t.saved())) as Saved;
    expect(Object.keys(saved.draw!.answers)).toEqual(['p3']);
    expect(saved.sketches.p4).toBeDefined();
    // The host reloads; p4 has gone meanwhile.
    const rest = ['p1', 'p2', 'p5', 'p6'];
    const again = start({ players: rest.map((id) => player(id)), resume: saved });
    again.run(100);
    for (const id of rest) again.link.event(id, pad(again), { n: 'drawing', drawing: picture(INKS[id]!) });
    await again.runUntil(() => again.saved()!.step === 2);
    const after = again.saved()!.chains;
    expect(after[chains.p3]!.entries.at(-1)).toMatchObject({ kind: 'drawing', author: 'p3' });
    expect(after[chains.p4]!.entries.at(-1)).toMatchObject({ kind: 'drawing', author: 'p4', drawing: { strokes: [{ c: INKS.p4! }] } });
  }, 30_000);

  it('counts the words typed but not sent when the time runs out, never showing them before the album', async () => {
    const t = start({ players: 5 });
    await playSteps(t, ids(5), 2);
    await t.runUntil(() => ids(5).every((id) => asked(t.screen(id)) === 'describe'));
    // The field reports what is typed.
    for (const id of ids(5)) expect(((t.screen(id) as FormScreen).content as { draft?: boolean }).draft).toBe(true);
    const tv = watchTv(t);
    t.link.event('p1', TEXT_ID, { n: 'draft', text: 'a cat' });
    t.link.event('p1', TEXT_ID, { n: 'draft', text: 'zqdraftp1x on a mat' });
    // p2 typed, then deleted it all.
    t.link.event('p2', TEXT_ID, { n: 'draft', text: 'zqgonep2x' });
    t.link.event('p2', TEXT_ID, { n: 'draft', text: '' });
    // p3 sends: what it sent counts.
    t.link.event('p3', TEXT_ID, { n: 'draft', text: 'zqhalfp3x' });
    t.link.event('p3', TEXT_ID, { n: 'text', text: word('p3', 2) });
    // p4 typed, then is kicked: the words so far still count.
    t.link.event('p4', TEXT_ID, { n: 'draft', text: 'zqdraftp4x' });
    t.link.event('p5', TEXT_ID, { n: 'text', text: word('p5', 2) });
    t.run(100);
    t.link.remove('p4');
    await t.runUntil(() => t.saved()!.step === 3, 120_000);
    expect(madeBy(t, 'p1').texts).toContain('zqdraftp1x on a mat');
    expect(madeBy(t, 'p2').texts).not.toContain('zqgonep2x');
    expect(madeBy(t, 'p2').texts).toHaveLength(1);
    expect(madeBy(t, 'p3').texts).toContain(word('p3', 2));
    expect(madeBy(t, 'p3').texts).not.toContain('zqhalfp3x');
    expect(madeBy(t, 'p4').texts).toContain('zqdraftp4x');
    expect(tv.texts.join(' ')).not.toMatch(/zq(draft|gone|half)/);
  }, 30_000);

  it('keeps a draft over a host refresh and counts it at the time-out', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 2);
    await t.runUntil(() => ids(4).every((id) => asked(t.screen(id)) === 'describe'));
    t.link.event('p1', TEXT_ID, { n: 'draft', text: 'zqdraftp1x' });
    for (const id of ['p2', 'p3', 'p4']) t.link.event(id, TEXT_ID, { n: 'text', text: word(id, 2) });
    t.run(STEP_SAVE_MS + 100);
    const saved = JSON.parse(JSON.stringify(t.saved())) as Saved;
    expect(saved.drafts).toEqual({ p1: 'zqdraftp1x' });
    const again = start({ players: 4, resume: saved });
    await again.runUntil(() => again.saved()!.step === 3, 120_000);
    expect(madeBy(again, 'p1').texts).toContain('zqdraftp1x');
  }, 30_000);

  it('carries on after a host refresh in the album from the entry it was showing', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 4);
    await t.runUntil(() => t.saved()?.album === 0 && t.saved()!.albumShown === 3, 120_000);
    const saved = JSON.parse(JSON.stringify(t.saved())) as Saved;
    const chain = albumChains(saved.chains)[0]!;
    expect(chain.entries.length).toBe(4);
    const again = playGame(game, { players: 4, resume: saved });
    active.push(again);
    const tv = watchTv(again);
    again.go();
    const from = again.link.now;
    again.run(200);
    // The three entries on show are back at once, the third replaying.
    const third = chain.entries[2]!;
    expect(third.kind).toBe('text');
    expect(tv.texts).toContain(third.kind === 'text' ? third.text : '');
    expect(again.saved()!.albumShown).toBe(3);
    // The likes open once the third and fourth have had their time, not the whole chain's again.
    await again.runUntil(() => asked(again.screen('p1')) === 'like', 60_000);
    const took = again.link.now - from;
    expect(took).toBeGreaterThanOrEqual(REVEAL_TEXT_MS + REVEAL_DRAWING_MS);
    expect(took).toBeLessThan(REVEAL_TEXT_MS * 2 + REVEAL_DRAWING_MS);
  }, 30_000);

  it('times the like window and moves on once everyone is done', async () => {
    const t = start({ players: 4 });
    await playSteps(t, ids(4), 4);
    await t.runUntil(() => ids(4).some((id) => asked(t.screen(id)) === 'like'), 120_000);
    const voters = ids(4).filter((id) => asked(t.screen(id)) === 'like');
    const first = t.screen(voters[0]!) as FormScreen;
    expect(first.timer!.durationMs).toBe(LIKE_MS);
    expect(first.content).toMatchObject({ type: 'choice', live: true, min: 0, submitLabel: 'Done' });
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: LIKE_MS });
    const rev = new Map(voters.map((id) => [id, t.link.revOf(id)]));
    const optionsOf = (id: PlayerId): { id: string }[] => ((t.screen(id) as FormScreen).content as { options: { id: string }[] }).options;
    // Likes alone (no Done) keep the window open...
    for (const id of voters) t.link.event(id, PICK_ID, { n: 'pick', ids: [optionsOf(id)[0]!.id] });
    t.run(LIKE_MS / 2);
    expect(voters.every((id) => t.link.revOf(id) === rev.get(id))).toBe(true);
    // ...and once everyone presses Done, the album moves on at once.
    for (const id of voters) t.link.event(id, PICK_ID, { n: 'choose', ids: [optionsOf(id)[0]!.id] });
    t.run(1500);
    expect(voters.every((id) => t.link.revOf(id) !== rev.get(id))).toBe(true);
    expect(voters.every((id) => asked(t.screen(id)) !== 'like')).toBe(true);
  }, 30_000);
});

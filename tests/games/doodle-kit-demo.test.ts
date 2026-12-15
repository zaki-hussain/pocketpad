// The doodle kit's demo game, played end to end on the test harness with
// scripted phones: every kit piece together, at 3 and 12 players, with a
// player leaving, a host refresh, and no drawing on the TV while people draw.

import { describe, expect, it } from 'vitest';
import type { ChoiceOption, ControllerScreen, Drawing } from '../../shared/controller.ts';
import game from '../../client/src/games/doodle-demo/host.ts';
import { GONE_ICON, PICK_ID, TEXT_ID, stepPadId } from '../../client/src/games/_doodle-kit/index.ts';

/** The first step's pad: each drawing step has its own. */
const PAD0 = stepPadId(0);
import type { Chain } from '../../client/src/games/_doodle-kit/index.ts';
import { player } from '../sdk/fakes.ts';
import { playGame } from './harness.ts';

const INK = '#ff00aa';
const picture: Drawing = { v: 1, aspect: 1, bg: '#ffffff', strokes: [{ c: INK, w: 12, p: [100, 100, 900, 900] }] };

type Run = ReturnType<typeof playGame<{ stage: string; step: number; chains: Chain[] }>>;

/**
 * Answers whatever form each phone shows, once per screen: a drawing (streamed,
 * then Done, except `streamOnly` players who never press Done), a text, a pick.
 */
function phones(t: Run, streamOnly: string[] = []) {
  const seen = new Map<string, number>();
  return (): void => {
    for (const p of t.link.players) {
      const rev = t.link.revOf(p.id);
      const screen: ControllerScreen | null = t.screen(p.id);
      if (rev === undefined || seen.get(p.id) === rev || !screen || screen.template !== 'form') continue;
      seen.set(p.id, rev);
      const c = screen.content;
      if (c.type === 'draw') {
        t.link.event(p.id, c.id, { n: 'stroke-start', c: INK, w: 12, x: 100, y: 100 });
        t.link.event(p.id, c.id, { n: 'stroke-add', p: [900, 900] });
        t.link.event(p.id, c.id, { n: 'stroke-end' });
        if (!streamOnly.includes(p.id)) t.link.event(p.id, c.id, { n: 'drawing', drawing: picture });
      } else if (c.type === 'text') {
        t.link.event(p.id, TEXT_ID, { n: 'text', text: `words from ${p.id}` });
      } else if (c.type === 'choice' && c.options.length > 0) {
        const first = c.options[0]!.id;
        t.link.event(p.id, PICK_ID, c.live ? { n: 'pick', ids: [first] } : { n: 'choose', ids: [first] });
      }
    }
  };
}

/** Watches what the TV draws, and remembers whether a player's ink showed while the private steps ran. */
function watchTv(t: Run) {
  let ink = false;
  let inkDuringSteps = false;
  const g = new Proxy({} as Record<string | symbol, unknown>, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return (s: string) => ({ width: String(s).length * 10 });
      return () => {};
    },
    set(target, key, value) {
      target[key] = value;
      if ((key === 'strokeStyle' || key === 'fillStyle') && value === INK) {
        ink = true;
        if ((t.saved()?.stage ?? 'steps') === 'steps') inkDuringSteps = true;
      }
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const begin = t.stage.begin.bind(t.stage);
  t.stage.begin = () => {
    begin();
    return g;
  };
  return { shown: () => ink, duringSteps: () => inkDuringSteps };
}

/** Plays to the end; returns the last checkpoint the game saved (the platform forgets it at the end). */
async function playThrough(t: Run, during: (() => void)[] = []): Promise<{ stage: string; step: number; chains: Chain[] }> {
  const answer = phones(t, ['p2']);
  let last = t.saved();
  await t.runUntil(() => {
    answer();
    for (const f of during) f();
    last = t.saved() ?? last;
    return t.session.state === 'ended' || t.ended.length > 0;
  }, 600_000);
  return last!;
}

describe('the doodle demo', () => {
  for (const n of [3, 12]) {
    it(`plays end to end with ${n} players`, async () => {
      const t = playGame(game, { players: n, options: { seconds: 20 }, seed: n }) as Run;
      const tv = watchTv(t);
      t.go();
      const first = t.screen('p1');
      expect(first).toMatchObject({ template: 'form', content: { type: 'draw', live: true } });
      const saved = await playThrough(t);
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      expect(outcome.result.placements.flat().sort()).toEqual(t.link.players.map((p) => p.id).sort());
      // Every chain: the prompt, a drawing, a copy and a description, each by someone else.
      expect(saved.stage).toBe('vote');
      for (const chain of saved.chains) {
        expect(chain.entries.map((e) => e.kind)).toEqual(['text', 'drawing', 'drawing', 'text']);
        const authors = chain.entries.slice(1).map((e) => e.author);
        expect(new Set(authors).size).toBe(3);
        expect(authors[0]).toBe(chain.owner);
      }
      // p2 never pressed Done: its streamed picture was kept.
      const byP2 = saved.chains.flatMap((c) => c.entries).filter((e) => e.author === 'p2' && e.kind === 'drawing');
      expect(byP2.length).toBe(2);
      for (const e of byP2) if (e.kind === 'drawing') expect(e.drawing.strokes[0]!.p).toEqual([100, 100, 900, 900]);
      expect(tv.shown()).toBe(true);
      expect(tv.duringSteps()).toBe(false);
      expect(t.sfx).toEqual(expect.arrayContaining(['ready', 'reveal', 'whoosh']));
    }, 60_000);
  }

  it('carries on when a player leaves mid-game', async () => {
    const t = playGame(game, { players: 12, options: { seconds: 20 }, seed: 4 }) as Run;
    t.go();
    let gone = false;
    const saved = await playThrough(t, [
      () => {
        if (!gone && (t.saved()?.step ?? 0) === 1) {
          gone = true;
          t.link.remove('p5');
        }
      },
    ]);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat()).not.toContain('p5');
    expect(outcome.result.placements.flat()).toHaveLength(11);
    // p5's own chain went on without them; p5's entries stay in the chains.
    const chains = saved.chains;
    expect(chains.find((c) => c.owner === 'p5')!.entries.length).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it('leaves the phones alone on a refresh mid-step, and keeps the answers in and the time left', async () => {
    const t = playGame(game, { players: 4, options: { seconds: 20 }, seed: 3 }) as Run;
    t.go();
    t.link.event('p1', PAD0, { n: 'drawing', drawing: picture });
    t.link.event('p2', PAD0, { n: 'stroke-start', c: INK, w: 12, x: 300, y: 300 });
    t.link.event('p2', PAD0, { n: 'stroke-add', p: [400, 400] });
    t.run(6000);
    const saved = JSON.parse(JSON.stringify(t.saved()));
    expect(saved.stage).toBe('steps');
    expect(Object.keys(saved.phase.answers)).toEqual(['p1']);
    expect(saved.phase.leftMs).toBeLessThanOrEqual(15_000);

    const again = playGame(game, { players: 4, options: { seconds: 20 }, seed: 9, resume: saved }) as Run;
    // Before GO nothing replaces what the phones show: p2's pad keeps its picture.
    for (const p of again.link.players) expect(again.screen(p.id)).toBeNull();
    again.go();
    // p1 is still done; p2 draws on, against the time that was left.
    expect(again.screen('p1')).toMatchObject({ template: 'message', status: { title: 'Done' } });
    const form = again.screen('p2');
    expect(form).toMatchObject({ template: 'form', content: { type: 'draw' } });
    if (form?.template !== 'form') return;
    expect(form.timer!.endsAt - again.link.now).toBeCloseTo(saved.phase.leftMs, -2);
    // At GO p2's pad sends its picture again; nobody presses Done this time.
    again.link.event('p2', PAD0, { n: 'clear' });
    again.link.event('p2', PAD0, { n: 'stroke-start', c: INK, w: 12, x: 300, y: 300 });
    again.link.event('p2', PAD0, { n: 'stroke-add', p: [400, 400, 500, 450] });
    again.link.event('p2', PAD0, { n: 'stroke-end' });
    await again.runUntil(() => (again.saved()?.step ?? 0) >= 1, 60_000);
    const chains = again.saved()!.chains;
    const drawingBy = (id: string) => chains.flatMap((c) => c.entries).find((e) => e.author === id && e.kind === 'drawing');
    expect(drawingBy('p1')).toMatchObject({ drawing: { strokes: picture.strokes } });
    expect(drawingBy('p2')).toMatchObject({ drawing: { strokes: [{ c: INK, w: 12, p: [300, 300, 400, 400, 500, 450] }] } });
  }, 60_000);

  it('still names a player who left before a host refresh in the replay, the album and the phones', async () => {
    const t = playGame(game, { players: 4, options: { seconds: 20 }, seed: 5 }) as Run;
    t.go();
    const answer = phones(t);
    await t.runUntil(() => {
      answer();
      return (t.saved()?.step ?? 0) >= 1;
    }, 120_000);
    // The owner of the first chain leaves: it is the first one the album reveals.
    const gone = (t.saved()!.chains as Chain[])[0]!.owner!;
    const stay = ['p1', 'p2', 'p3', 'p4'].filter((id) => id !== gone);
    t.link.remove(gone);
    t.run(500);
    const saved = JSON.parse(JSON.stringify(t.saved()));
    // The host comes back without them in the room.
    const again = playGame(game, { players: stay.map((id) => player(id)), options: { seconds: 20 }, seed: 9, resume: saved }) as Run;
    again.go();
    const answerAgain = phones(again);
    await again.runUntil(() => {
      answerAgain();
      return again.saved()?.stage === 'replay';
    }, 120_000);
    // The replay draws every first drawing with its author, theirs too (asleep).
    again.run(6000);
    const faces = again.drawn();
    expect(faces.map((f) => f.color)).toContain(player(gone).avatar.color);
    expect(faces.find((f) => f.color === player(gone).avatar.color)!.options.expression).toBe('asleep');
    // On the phones' like lists they are a name, never a blank row the phone has no face for.
    const options: ChoiceOption[] = [];
    await again.runUntil(() => {
      for (const id of stay) {
        const s = again.screen(id);
        if (s?.template === 'form' && s.content.type === 'choice') options.push(...s.content.options);
      }
      answerAgain();
      return again.ended.length > 0;
    }, 300_000);
    expect(options.some((o) => o.playerId === gone)).toBe(false);
    expect(options.some((o) => o.label === player(gone).name && o.icon === GONE_ICON)).toBe(true);
    for (const o of options) expect(o.playerId !== undefined || !!o.label).toBe(true);
  }, 60_000);

  it('picks up from a checkpoint after a host refresh', async () => {
    const t = playGame(game, { players: 4, options: { seconds: 20 }, seed: 2 }) as Run;
    t.go();
    const answer = phones(t);
    // Saved as the describing step starts, before anyone has answered it.
    await t.runUntil(() => {
      if ((t.saved()?.step ?? 0) >= 2) return true;
      answer();
      return false;
    }, 120_000);
    const saved = JSON.parse(JSON.stringify(t.saved()));
    expect(saved.stage).toBe('steps');
    const again = playGame(game, { players: 4, options: { seconds: 20 }, seed: 9, resume: saved }) as Run;
    again.go();
    // Straight back to the describing step, with the chains as they were.
    expect(again.screen('p1')).toMatchObject({ template: 'form', content: { type: 'text' } });
    const end = await playThrough(again);
    expect(again.ended[0]!.type).toBe('finished');
    expect(end.chains.map((c) => c.entries.length)).toEqual([4, 4, 4, 4]);
  }, 60_000);
});

// Escape Crew on the real session with fake phones: crews, the keypad, clue
// cards, jams, hints, hand-overs, last call, kicks, checkpoints, whole games,
// and the secret: a clue only ever reaches its holder's phone.

import { describe, expect, it } from 'vitest';
import type { ChoiceListPart, ControllerScreen, FormScreen, PartEvent } from '../../shared/controller.ts';
import type { PlayerId } from '../../shared/protocol.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import game, { BREAK_MS, HANDOVER_MS, HINT_HOLD_MS, HINT_MS, JAM_MS, LAST_CALL_MS, OPEN_MS, crewMap } from '../../client/src/games/escape-crew/host.ts';
import type { Saved } from '../../client/src/games/escape-crew/host.ts';
import { manifest } from '../../client/src/games/escape-crew/manifest.ts';
import { clockText, crewCount, fewestCrews, formCrews, mostCrews, rankCrews } from '../../client/src/games/escape-crew/crews.ts';
import { SCENE, SIDE_LABEL_W, panelRects, sceneBox } from '../../client/src/games/escape-crew/art.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';
import { dressLock, ruleText } from '../../client/src/games/escape-crew/puzzle.ts';
import type { Lock, Sym } from '../../client/src/games/escape-crew/puzzle.ts';
import { ROOMS } from '../../client/src/games/escape-crew/rooms.ts';
import { nullContext, playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;

const ids = (n: number): PlayerId[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** The lock a crew is on, in its own symbols, from the last checkpoint. */
function lockOf(t: Play, crew: number): Lock {
  const s = t.saved()!;
  const base = ROOMS[s.rooms[s.room]!]!.locks[s.crews[crew]!.lock]!;
  return dressLock(base, crewMap(s.seed, s.room, crew));
}

/** The keypad on a phone, if it has one. */
function keypad(screen: ControllerScreen | null): ChoiceListPart | null {
  return screen?.template === 'form' && screen.content.type === 'choice' ? screen.content : null;
}

/** The clue texts a phone shows: its card, or the keyholder's prompt. */
function cluesOn(screen: ControllerScreen | null): string[] {
  if (screen?.template !== 'form') return [];
  const text = screen.content.type === 'card' && screen.content.id === 'clue' ? screen.content.text : screen.content.type === 'choice' ? screen.prompt?.text : undefined;
  return text ? text.split(' · ') : [];
}

function keyholderOf(t: Play, crew: number): PlayerId | null {
  for (const id of t.saved()!.crews[crew]!.members) if (keypad(t.screen(id))) return id;
  return null;
}

/** Taps a code the way the kit reports it: a `pick` per tap (ids in option order), then `choose`. */
function tap(t: Play, who: PlayerId, code: readonly Sym[]): void {
  const pad = keypad(t.screen(who))!;
  const order = pad.options.map((o) => o.id);
  for (let k = 1; k <= code.length; k++) {
    const chosen = order.filter((id) => code.slice(0, k).includes(id as Sym));
    t.link.event(who, pad.id, { n: 'pick', ids: chosen });
    if (k === code.length) t.link.event(who, pad.id, { n: 'choose', ids: chosen });
  }
}

/** Starts a game and runs into the first room. */
async function begin(players: number | PlayerId[], options: Record<string, number> = {}, seed = 5): Promise<Play> {
  const t = playGame(game, { players: typeof players === 'number' ? players : undefined, options, seed });
  t.go();
  await t.runUntil(() => (t.saved()?.crews ?? []).length > 0 && keyholderOf(t, 0) !== null);
  return t;
}

/** The game has ended (its checkpoint is cleared then). */
const over = (t: Play): boolean => t.ended.length > 0 || t.saved() === null;

/** Waits until every crew still inside has a keypad for its current lock. */
async function ready(t: Play): Promise<void> {
  await t.runUntil(() => {
    const s = t.saved();
    if (!s || t.ended.length > 0) return true;
    return s.crews.every((c, i) => c.members.length === 0 || c.escapedMs !== null || (keypad(t.screen(keyholderOf(t, i) ?? '')) && keyholderOf(t, i) !== null));
  });
}

/** Every crew opens its current lock. */
function openAll(t: Play, only?: number[]): void {
  const s = t.saved()!;
  s.crews.forEach((c, i) => {
    if (only && !only.includes(i)) return;
    if (c.members.length === 0 || c.escapedMs !== null) return;
    const holder = keyholderOf(t, i);
    if (holder) tap(t, holder, lockOf(t, i).answer);
  });
}

/** Plays every room through, every crew opening each lock at once. */
async function playThrough(t: Play): Promise<void> {
  for (let guard = 0; guard < 40 && !over(t); guard++) {
    await ready(t);
    if (over(t)) break;
    openAll(t);
    await t.runUntil(() => t.ended.length > 0 || keypadsGone(t), 20_000);
  }
  await t.runUntil(() => t.ended.length > 0, 60_000);
}

const keypadsGone = (t: Play): boolean => over(t) || t.saved()!.crews.every((_, i) => keyholderOf(t, i) === null);

/** This crew has a keypad for this lock. */
const atLock = (t: Play, crew: number, lock: number): boolean => !over(t) && t.saved()!.crews[crew]!.lock === lock && keyholderOf(t, crew) !== null;

describe('Escape Crew crews', () => {
  it('crews of at most four, at least two each, up to four copies', () => {
    expect([2, 3, 4, 5, 8, 9, 12].map(fewestCrews)).toEqual([1, 1, 1, 2, 2, 3, 3]);
    expect([2, 3, 4, 5, 8, 9, 12].map(mostCrews)).toEqual([1, 1, 2, 2, 4, 4, 4]);
    expect(crewCount(12, 4)).toBe(4);
    expect(crewCount(12, 9)).toBe(4);
    expect(crewCount(12, 1)).toBe(3);
    expect(crewCount(5, undefined)).toBe(2);
  });

  it('deals sizes within one of each other, each crew in seat order', () => {
    const crews = formCrews(ids(11), 3, createRandom(3));
    expect(crews.map((c) => c.length).sort()).toEqual([3, 4, 4]);
    expect(new Set(crews.flat()).size).toBe(11);
    for (const c of crews) expect(c).toEqual([...c].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
  });

  it('ranks by rooms escaped, then time; equal to the second share a place', () => {
    expect(rankCrews([{ escapes: 2, ms: 300_000 }, { escapes: 3, ms: 500_000 }, { escapes: 2, ms: 300_400 }, { escapes: 1, ms: 1 }])).toEqual([[1], [0, 2], [3]]);
    expect(clockText(161_000)).toBe('2:41');
    expect(clockText(5_000)).toBe('0:05');
  });

  it('the manifest: a puzzle game for 2 to 12, with Rooms and Crews', () => {
    expect(manifest.id).toBe('escape-crew');
    expect(manifest.category).toBe('puzzle');
    expect([manifest.minPlayers, manifest.maxPlayers]).toEqual([2, 12]);
    expect(manifest.parts).toEqual(expect.arrayContaining(['card', 'choice']));
    expect(manifest.options?.map((o) => o.id)).toEqual(['rooms', 'crews']);
    for (const line of manifest.howTo) expect(line.split(' ').length).toBeLessThanOrEqual(4);
  });
});

describe('Escape Crew TV layout', () => {
  it.each([1, 2, 3, 4])('%i copies: panels inside the safe area, under the strip, never overlapping', (n) => {
    const safe = safeArea();
    const rects = panelRects(n, safe);
    expect(rects).toHaveLength(n);
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(safe.x);
      expect(r.x + r.w).toBeLessThanOrEqual(safe.x + safe.w + 0.01);
      expect(r.y).toBeGreaterThanOrEqual(150);
      expect(r.y + r.h).toBeLessThanOrEqual(safe.y + safe.h + 0.01);
      const box = sceneBox(r, n > 1);
      expect(box.x).toBeGreaterThanOrEqual(r.x - 0.01);
      expect(box.x + SCENE.w * box.k).toBeLessThanOrEqual(r.x + r.w + 0.01);
      expect(box.y + SCENE.h * box.k).toBeLessThanOrEqual(r.y + r.h + 0.01);
      // A side label has its room on the outer side of the scene.
      if (r.side === 'left') expect(box.x - r.x).toBeGreaterThanOrEqual(SIDE_LABEL_W - 0.01);
      if (r.side === 'right') expect(r.x + r.w - (box.x + SCENE.w * box.k)).toBeGreaterThanOrEqual(SIDE_LABEL_W - 0.01);
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = rects[i]!;
      const b = rects[j]!;
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  });

  it('four copies: labels beside the panels make each scene bigger than with labels above', () => {
    const safe = safeArea();
    const rects = panelRects(4, safe);
    expect(rects.map((r) => r.side)).toEqual(['left', 'right', 'left', 'right']);
    const beside = sceneBox(rects[0]!, true).k;
    const above = sceneBox({ ...rects[0]!, side: 'top' }, true).k;
    expect(beside).toBeGreaterThan(above * 1.1);
    // Each pair of scenes meets in the middle of the stage.
    const left = sceneBox(rects[0]!, true);
    const right = sceneBox(rects[1]!, true);
    expect(right.x - (left.x + SCENE.w * left.k)).toBeCloseTo(24, 5);
  });
});

describe('Escape Crew phones', () => {
  it('before GO each phone shows its crew', () => {
    const t = playGame(game, { players: 6, options: { crews: 2 }, seed: 2 });
    for (const id of ids(6)) {
      const s = t.screen(id) as FormScreen;
      expect(s.template).toBe('form');
      expect(s.content.type).toBe('card');
      const card = s.content as Extract<FormScreen['content'], { type: 'card' }>;
      expect(card.text).toMatch(/^Crew [12]$/);
      expect(card.players).toContain(id);
      expect(card.players).toHaveLength(3);
    }
  });

  it('in a room: one keyholder per crew with the keypad, everyone else a clue card, all with the clock and Hint', async () => {
    const t = await begin(8, { crews: 2 });
    const s = t.saved()!;
    expect(s.crews).toHaveLength(2);
    s.crews.forEach((crew, i) => {
      const lock = lockOf(t, i);
      const holders = crew.members.filter((id) => keypad(t.screen(id)));
      expect(holders).toHaveLength(1);
      const pad = keypad(t.screen(holders[0]!))!;
      expect(pad).toMatchObject({ live: true, min: lock.answer.length, max: lock.answer.length, layout: 'grid' });
      expect(pad.options.map((o) => o.id).sort()).toEqual([...lock.keys].sort());
      for (const o of pad.options) expect(o.icon).toBe(o.id);
      for (const id of crew.members) {
        const screen = t.screen(id) as FormScreen;
        expect(screen.timer?.type).toBe('timer');
        expect(screen.action).toMatchObject({ id: 'hint', label: 'Hint', chargeMs: HINT_HOLD_MS });
        expect(cluesOn(screen).length).toBeGreaterThan(0);
        if (id !== holders[0]) expect(screen.content).toMatchObject({ type: 'card', id: 'clue' });
      }
      // Together the crew holds every clue of the lock, each once.
      const all = crew.members.flatMap((id) => cluesOn(t.screen(id))).sort();
      expect(all).toEqual(lock.clues.map((c) => ruleText(c, lock.answer.length)).sort());
    });
  });

  it('the keyholder role moves round the crew from lock to lock', async () => {
    const t = await begin(3);
    const seen: PlayerId[] = [];
    for (let lock = 0; lock < 3; lock++) {
      await ready(t);
      seen.push(keyholderOf(t, 0)!);
      openAll(t);
      await t.runUntil(() => keypadsGone(t), 5000);
    }
    expect(new Set(seen).size).toBe(3);
  });

  it('a right code opens the lock: a moment of Open, then the next lock', async () => {
    const t = await begin(2);
    openAll(t);
    expect(t.sfx).toContain('reveal');
    for (const id of ids(2)) expect((t.screen(id) as { status?: { title?: string } }).status?.title).toBe('Open');
    t.run(OPEN_MS + 50);
    expect(t.saved()!.crews[0]!.lock).toBe(1);
    expect(keyholderOf(t, 0)).not.toBeNull();
  });

  it('a wrong code jams the keypad, then clears it', async () => {
    const t = await begin(2);
    const holder = keyholderOf(t, 0)!;
    const lock = lockOf(t, 0);
    const wrong = [...lock.answer].reverse();
    tap(t, holder, wrong);
    expect(t.sfx).toContain('error');
    expect(keypad(t.screen(holder))!.locked).toBe(true);
    // Taps while jammed are ignored.
    tap(t, holder, lock.answer);
    expect(t.saved()!.crews[0]!.lock).toBe(0);
    t.run(JAM_MS + 50);
    const pad = keypad(t.screen(holder))!;
    expect(pad.locked).toBeFalsy();
    expect(pad.selected).toEqual([]);
    tap(t, holder, lock.answer);
    expect(t.sfx).toContain('reveal');
  });

  it('a key tapped again comes back off the row', async () => {
    const t = await begin(2);
    const holder = keyholderOf(t, 0)!;
    const lock = lockOf(t, 0);
    const pad = keypad(t.screen(holder))!;
    const order = pad.options.map((o) => o.id);
    const stray = lock.keys.find((k) => !lock.answer.includes(k))!;
    const pick = (set: string[]): void => t.link.event(holder, pad.id, { n: 'pick', ids: order.filter((id) => set.includes(id)) });
    pick([lock.answer[0]!]);
    pick([lock.answer[0]!, stray]);
    pick([lock.answer[0]!]);
    for (let k = 2; k <= lock.answer.length; k++) pick(lock.answer.slice(0, k));
    const full = order.filter((id) => lock.answer.includes(id as Sym));
    t.link.event(holder, pad.id, { n: 'choose', ids: full });
    expect(t.sfx).not.toContain('error');
    expect(t.sfx).toContain('reveal');
  });

  it('Hint: every present crewmate holds it, and one slot is shown for 30 s', async () => {
    const t = await begin(3);
    const crew = t.saved()!.crews[0]!.members;
    t.link.event(crew[0]!, 'hint', { n: 'down' });
    t.link.event(crew[0]!, 'hint', { n: 'up', ms: 300 });
    expect((t.screen(crew[0]!) as FormScreen).action!.pips).toEqual({ filled: 0, total: 3 });
    t.link.event(crew[0]!, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    expect((t.screen(crew[1]!) as FormScreen).action!.pips).toEqual({ filled: 1, total: 3 });
    // Someone away does not hold the vote up.
    t.link.disconnect(crew[2]!);
    t.link.event(crew[1]!, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    expect(t.sfx).toContain('chime');
    const s = t.saved()!.crews[0]!;
    expect(s.hints).toBe(1);
    expect(s.penaltyMs).toBe(HINT_MS);
    expect((t.screen(crew[0]!) as FormScreen).action!.pips).toEqual({ filled: 0, total: 2 });
  });

  it('no more hints than all but one slot', async () => {
    const t = await begin(2);
    const crew = t.saved()!.crews[0]!.members;
    const len = lockOf(t, 0).answer.length;
    for (let i = 0; i < len + 2; i++) for (const id of crew) t.link.event(id, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    expect(t.saved()!.crews[0]!.hints).toBe(len - 1);
    expect((t.screen(crew[0]!) as FormScreen).action!.disabled).toBe(true);
  });

  it('a keyholder away for a while passes the keypad on; clues stay where they were', async () => {
    const t = await begin(3);
    const holder = keyholderOf(t, 0)!;
    const before = new Map(ids(3).map((id) => [id, cluesOn(t.screen(id))]));
    t.link.disconnect(holder);
    t.run(HANDOVER_MS - 500);
    expect(keyholderOf(t, 0)).toBe(holder);
    t.run(800);
    const next = keyholderOf(t, 0);
    expect(next).not.toBeNull();
    expect(next).not.toBe(holder);
    for (const id of ids(3)) expect(cluesOn(t.screen(id))).toEqual(before.get(id));
    t.link.reconnect(holder);
    t.run(100);
    expect(keyholderOf(t, 0)).toBe(next);
    expect(t.screen(holder)).toMatchObject({ content: { type: 'card', id: 'clue' } });
  });

  it('a disconnected player is drawn asleep', async () => {
    const t = await begin(3);
    t.link.disconnect('p2');
    t.run(50);
    expect(t.avatarOf('p2')?.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(50);
    expect(t.avatarOf('p2')?.options.expression).not.toBe('asleep');
  });

  it('time up: the crew is locked in, and the next room follows', async () => {
    const t = await begin(2, { rooms: 2 });
    const first = t.saved()!.rooms[0]!;
    await t.runUntil(() => (t.screen('p1') as { status?: { title?: string } }).status?.title === 'Locked in', ROOMS[first]!.minutes * 60_000 + 2000);
    expect(t.sfx).toContain('timer-end');
    expect(t.saved()!.room).toBe(1);
    await t.runUntil(() => keyholderOf(t, 0) !== null, BREAK_MS + 5000);
    // Room 1 starts at GO and is named by a banner; later rooms get a card.
    expect(t.hud.banners[0]).toBe(ROOMS[first]!.name);
    expect(t.hud.interstitials).toEqual(['Room 2']);
  });
});

describe('Escape Crew races', () => {
  it('the first crew out starts last call for the rest', async () => {
    const t = await begin(4, { crews: 2 });
    for (let lock = 0; lock < 3; lock++) {
      await ready(t);
      openAll(t, [0]);
      if (lock < 2) await t.runUntil(() => keyholderOf(t, 0) === null, 3000);
    }
    expect(t.hud.banners).toContain('Crew 1 out');
    const timer = t.hud.timers.at(-1)!;
    expect(timer.endsAt - t.ctx.time.now()).toBeLessThanOrEqual(LAST_CALL_MS);
    expect(t.saved()!.lastCall).toBe(true);
    for (const id of t.saved()!.crews[0]!.members) expect((t.screen(id) as { status?: { title?: string } }).status?.title).toBe('Escaped');
    await t.runUntil(() => (t.screen(t.saved()!.crews[1]!.members[0]!) as { status?: { title?: string } }).status?.title === 'Locked in', LAST_CALL_MS + 2000);
  });

  it('a whole game at the most players: four crews of three, placed by escapes and time', async () => {
    const t = await begin(12, { crews: 4, rooms: 1 });
    const crews = t.saved()!.crews.map((c) => c.members);
    expect(crews.map((c) => c.length)).toEqual([3, 3, 3, 3]);
    // Crew 1 is quickest, then 2 and 3 together, and crew 4 is locked in.
    for (let lock = 0; lock < 3; lock++) {
      await t.runUntil(() => atLock(t, 0, lock), 5000);
      openAll(t, [0]);
      t.run(2000);
      await t.runUntil(() => atLock(t, 1, lock) && atLock(t, 2, lock), 5000);
      openAll(t, [1, 2]);
    }
    await t.runUntil(() => t.ended.length > 0, LAST_CALL_MS + BREAK_MS + 5000);
    await settle();
    const result = t.ended[0]!;
    expect(result.type).toBe('finished');
    if (result.type !== 'finished') return;
    expect(result.result.placements).toEqual([crews[0], [...crews[1]!, ...crews[2]!], crews[3]]);
    // Every crew that got out of every room with no slip has a clean run.
    expect(result.result.awards?.filter((a) => a.title === 'Clean run').map((a) => a.playerId)).toEqual([...crews[0]!, ...crews[1]!, ...crews[2]!]);
    expect(result.result.awards?.find((a) => a.title === 'Fastest lock')?.playerId).toBeDefined();
  });
});

describe('Escape Crew levels', () => {
  it('a scripted crew of two escapes every room', async () => {
    const t = await begin(2, { rooms: 6 });
    expect(t.saved()!.rooms).toEqual([0, 1, 2, 3, 4, 5]);
    await playThrough(t);
    await settle();
    const result = t.ended[0]!;
    expect(result.type).toBe('finished');
    if (result.type !== 'finished') return;
    expect(result.result.placements).toEqual([['p1', 'p2']]);
    expect(t.hud.interstitials).toHaveLength(5);
    expect(result.result.awards?.map((a) => a.title)).toEqual(['Fastest lock', 'Clean run', 'Clean run']);
  });

  it.each([3, 4])('a scripted crew of %i escapes every room', async (n) => {
    const t = await begin(n, { rooms: 6 }, 11);
    await playThrough(t);
    await settle();
    expect(t.ended[0]?.type).toBe('finished');
  });
});

describe('Escape Crew players leaving and the host refreshing', () => {
  it('a kicked player leaves at once; their clues are dealt again over the rest', async () => {
    const t = await begin(4);
    const lock = lockOf(t, 0);
    const all = lock.clues.map((c) => ruleText(c, lock.answer.length)).sort();
    t.link.remove('p2');
    t.run(50);
    expect(t.saved()!.crews[0]!.members).not.toContain('p2');
    const held = ['p1', 'p3', 'p4'].flatMap((id) => cluesOn(t.screen(id))).sort();
    expect(held).toEqual(all);
    expect(t.drawn().length).toBe(3);
    // The crew can still get out.
    openAll(t);
    expect(t.sfx).toContain('reveal');
  });

  it('a crew emptied by kicks leaves the race', async () => {
    const t = await begin(4, { crews: 2 });
    const [a, b] = t.saved()!.crews[1]!.members;
    t.link.remove(a!);
    t.link.remove(b!);
    t.run(50);
    expect(t.saved()!.crews[1]!.members).toEqual([]);
    for (let lock = 0; lock < 3; lock++) {
      await ready(t);
      openAll(t);
      await t.runUntil(() => keypadsGone(t), 5000);
    }
    // Only crew 1 was left in: the room ends at once, no last call.
    expect(t.saved()!.room).toBe(1);
    expect(t.saved()!.lastCall).toBe(false);
  });

  it('a checkpoint at every lock, and a refresh resumes in the same room and lock with the same clues', async () => {
    const t = await begin(3, { rooms: 2 });
    openAll(t);
    t.run(OPEN_MS + 50);
    await ready(t);
    const saved = t.saved()!;
    expect(saved.crews[0]!.lock).toBe(1);
    const clues = new Map(ids(3).map((id) => [id, cluesOn(t.screen(id))]));
    const holder = keyholderOf(t, 0);

    const again = playGame(game, { players: 3, options: { rooms: 2 }, seed: 99, resume: saved });
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null);
    expect(again.saved()!.rooms).toEqual(saved.rooms);
    expect(again.saved()!.crews[0]!.lock).toBe(1);
    expect(keyholderOf(again, 0)).toBe(holder);
    for (const id of ids(3)) expect(cluesOn(again.screen(id))).toEqual(clues.get(id));
    expect(Math.abs(again.saved()!.leftMs - saved.leftMs)).toBeLessThan(2000);
  });

  it('a refresh between rooms goes straight on to the next room; after the last, the game ends', async () => {
    const t = await begin(2, { rooms: 1 });
    for (let lock = 0; lock < 3; lock++) {
      await ready(t);
      openAll(t);
      await t.runUntil(() => keypadsGone(t), 5000);
    }
    const saved = t.saved()!;
    expect(saved.room).toBe(1);
    const again = playGame(game, { players: 2, options: { rooms: 1 }, resume: saved });
    again.go();
    await settle();
    expect(again.ended[0]?.type).toBe('finished');
  });
});

describe('Escape Crew secrets', () => {
  /** Every individual clue text each phone has ever been sent, from the relays themselves. */
  function sentTo(t: Play, id: PlayerId): string {
    return JSON.stringify(t.link.to(id));
  }

  /** The clue texts of every lock a crew could have been dealt in this room, in its own symbols. */
  function crewTexts(t: Play, crew: number): Set<string> {
    const s = t.saved()!;
    const room = ROOMS[s.rooms[s.room]!]!;
    const map = crewMap(s.seed, s.room, crew);
    return new Set(room.locks.flatMap((l) => dressLock(l, map).clues.map((c) => ruleText(c, l.answer.length))));
  }

  it('each clue reaches only its holder: never a teammate, another crew, the TV, a banner or a card', async () => {
    const t = await begin(12, { crews: 4, rooms: 1 });
    // Record the text the TV draws.
    const drawnText: string[] = [];
    const g = nullContext();
    (t.stage as unknown as { g: unknown }).g = new Proxy(g, {
      get(target, key) {
        if (key === 'fillText' || key === 'strokeText') return (text: string) => void drawnText.push(String(text));
        return Reflect.get(target, key);
      },
    });
    const everyone = ids(12);
    const crews = t.saved()!.crews.map((c) => c.members);
    for (let lock = 0; lock < 3; lock++) {
      await ready(t);
      t.run(500);
      // Each player's clues for this lock, on their phone now.
      const mine = new Map(everyone.map((id) => [id, cluesOn(t.screen(id))]));
      crews.forEach((members, ci) => {
        const own = crewTexts(t, ci);
        for (const id of members) {
          for (const clue of mine.get(id)!) {
            // Never on a teammate's phone, now or ever.
            for (const mate of members.filter((m) => m !== id)) expect(sentTo(t, mate)).not.toContain(clue);
            // Never on another crew's phone, unless it happens to be one of that crew's own clues too.
            crews.forEach((others, cj) => {
              if (cj === ci || crewTexts(t, cj).has(clue)) return;
              for (const o of others) expect(sentTo(t, o)).not.toContain(clue);
            });
            expect(own.has(clue)).toBe(true);
            expect(drawnText.join('\n')).not.toContain(clue);
            expect(t.hud.banners.join('\n')).not.toContain(clue);
            expect(t.hud.interstitials.join('\n')).not.toContain(clue);
          }
        }
      });
      // A broadcast to every phone never carries a clue.
      const broadcast = JSON.stringify(t.link.sent.filter(({ to }) => to === '*' || Array.isArray(to)).map(({ d }) => d));
      for (const clue of [...mine.values()].flat()) expect(broadcast).not.toContain(clue);
      openAll(t);
      await t.runUntil(() => keypadsGone(t), 5000);
    }
    expect(drawnText.length).toBeGreaterThan(0);
  });

  it('only a kick moves a clue: not a disconnect, a hand-over, a hint, a jam or a host refresh', async () => {
    const t = await begin(4);
    const crew = t.saved()!.crews[0]!.members;
    const snapshot = (p: Play): Map<PlayerId, string[]> => new Map(crew.map((id) => [id, cluesOn(p.screen(id))]));
    const first = snapshot(t);
    const same = (p: Play): void => {
      for (const id of crew) if (p.ctx.player(id)) expect(cluesOn(p.screen(id)), id).toEqual(first.get(id));
    };

    // A hand-over.
    const holder = keyholderOf(t, 0)!;
    t.link.disconnect(holder);
    t.run(HANDOVER_MS + 200);
    expect(keyholderOf(t, 0)).not.toBe(holder);
    same(t);
    t.link.reconnect(holder);
    t.run(100);
    same(t);
    // A jam.
    tap(t, keyholderOf(t, 0)!, [...lockOf(t, 0).answer].reverse());
    t.run(JAM_MS + 100);
    same(t);
    // A hint.
    for (const id of crew) t.link.event(id, 'hint', { n: 'up', ms: HINT_HOLD_MS } as PartEvent);
    expect(t.saved()!.crews[0]!.hints).toBe(1);
    same(t);
    // A host refresh.
    const again = playGame(game, { players: 4, resume: t.saved()!, seed: 1234 });
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null);
    same(again);
    // A kick: now the rest share the kicked player's clues.
    const gone = crew.find((id) => id !== keyholderOf(again, 0))!;
    again.link.remove(gone);
    again.run(50);
    const lock = lockOf(again, 0);
    const held = crew.filter((id) => id !== gone).flatMap((id) => cluesOn(again.screen(id)));
    expect(held.sort()).toEqual(lock.clues.map((c) => ruleText(c, lock.answer.length)).sort());
    for (const clue of first.get(gone)!) expect(held).toContain(clue);
  });
});

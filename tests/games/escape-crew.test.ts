// Escape Crew on the real session with fake phones: crews, the keypad, clue
// lists, jams, hints, hand-overs, last call, kicks, checkpoints, whole games,
// and the secret: a clue only ever reaches its holder's phone.

import { describe, expect, it } from 'vitest';
import type { ChoiceListPart, ControllerScreen, FormScreen, PartEvent } from '../../shared/controller.ts';
import type { PlayerId } from '../../shared/protocol.ts';
import type { Player } from '../../client/src/sdk/types.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import game, { BREAK_MS, HANDOVER_MS, HINT_HOLD_MS, HINT_MS, JAM_GROWTH, JAM_MAX_MS, JAM_MS, LAST_CALL_MS, OPEN_MS, crewLock } from '../../client/src/games/escape-crew/host.ts';
import type { Saved } from '../../client/src/games/escape-crew/host.ts';
import { manifest } from '../../client/src/games/escape-crew/manifest.ts';
import { clockText, crewCount, fewestCrews, formCrews, mostCrews, rankCrews } from '../../client/src/games/escape-crew/crews.ts';
import { CLOCK, MIN_ICON_PX, MIN_TEXT_PX, SCENE, SIDE_LABEL_W, TAG_MIN_SCALE, TOP_LABEL_H, drawPanel, panelRects, panelTop, sceneBox } from '../../client/src/games/escape-crew/art.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';
import { estimateStripBottom } from '../../client/src/host/hud-layout.ts';
import { ruleText, solve } from '../../client/src/games/escape-crew/puzzle.ts';
import type { Lock, Sym } from '../../client/src/games/escape-crew/puzzle.ts';
import { ROOMS } from '../../client/src/games/escape-crew/rooms.ts';
import { TEST_THEME, nullContext, playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;

const ids = (n: number): PlayerId[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** A crew's own draw of a lock in this game. */
function drawnLock(s: Saved, crew: number, lock: number): Lock {
  return crewLock(ROOMS[s.rooms[s.room]!]!.locks[lock]!, s.seed, s.room, crew, lock);
}

/** The lock a crew is on, its own draw, from the last checkpoint. */
function lockOf(t: Play, crew: number): Lock {
  const s = t.saved()!;
  return drawnLock(s, crew, s.crews[crew]!.lock);
}

/** The keypad on a phone, if it has one. */
function keypad(screen: ControllerScreen | null): ChoiceListPart | null {
  return screen?.template === 'form' && screen.content.type === 'choice' && screen.content.id.startsWith('keys-') ? screen.content : null;
}

/** The list of clues on a phone that is not the keyholder's. */
function clueList(screen: ControllerScreen | null): ChoiceListPart | null {
  return screen?.template === 'form' && screen.content.type === 'choice' && screen.content.id.startsWith('clues-') ? screen.content : null;
}

/** The clue texts a phone shows: its list, or the keyholder's prompt. */
function cluesOn(screen: ControllerScreen | null): string[] {
  const list = clueList(screen);
  if (list) return list.options.map((o) => o.label ?? '');
  if (!keypad(screen)) return [];
  const text = (screen as FormScreen).prompt?.text;
  return text ? text.replace(/\u00a0/g, ' ').split(' · ') : [];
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

/** Text as read: the keyholder's clues keep each one whole with no-break spaces. */
const plain = (text: string): string => text.replace(/\u00a0/g, ' ');

/** Every clue text of a lock, as phones show them. */
const textsOf = (lock: Lock): string[] => lock.clues.map((c) => ruleText(c, lock.answer.length));

/** The clue texts of `lock` this phone has been shown on any screen since relay number `since`. */
function seenSince(t: Play, id: PlayerId, lock: Lock, since = 0): Set<string> {
  const all = new Set(textsOf(lock));
  const seen = new Set<string>();
  const mine = t.link.sent.slice(since).filter(({ to }) => to === '*' || to === id || (Array.isArray(to) && to.includes(id)));
  for (const { d } of mine) {
    if (d[0] !== 's') continue;
    for (const text of cluesOn(d[1] as ControllerScreen | null)) if (all.has(text)) seen.add(text);
  }
  return seen;
}

/** How many codes fit what someone knows. */
const codesFor = (lock: Lock, texts: Iterable<string>): number => {
  const known = new Set(texts);
  return solve(lock, lock.clues.filter((c) => known.has(ruleText(c, lock.answer.length)))).length;
};

/** Records every piece of text the TV draws from now on. */
function watchTv(t: Play): string[] {
  const drawn: string[] = [];
  const g = nullContext();
  (t.stage as unknown as { g: unknown }).g = new Proxy(g, {
    get(target, key) {
      if (key === 'fillText' || key === 'strokeText') return (text: string) => void drawn.push(String(text));
      return Reflect.get(target, key);
    },
  });
  return drawn;
}

/** A game resumed at any room and lock, one crew of these players. */
function at(roomIndex: number, lock: number, players: PlayerId[], seed = 21): Play {
  const minutes = ROOMS[roomIndex]!.minutes * 60_000;
  const saved: Saved = {
    rooms: [roomIndex],
    room: 0,
    seed,
    crews: [{ members: players, escapes: 0, timeMs: 0, slips: 0, lock, hints: 0, penaltyMs: 0, escapedMs: null, keyholder: null }],
    elapsedMs: 0,
    leftMs: minutes,
    totalMs: minutes,
    lastCall: false,
    fastest: null,
  };
  return playGame(game, { players: players.length, options: { rooms: 1 }, resume: saved, seed });
}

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
  const safe = safeArea();

  /**
   * A canvas that remembers the scale it draws at, so text, tags and symbols
   * can be measured on the stage. A symbol is drawn on a 24-unit grid scaled to
   * its size: every scale after the scene's own is one.
   */
  function measuringContext() {
    const texts: { text: string; px: number; x: number; y: number }[] = [];
    const icons: number[] = [];
    const stack: { k: number; x: number; y: number }[] = [];
    let m = { k: 1, x: 0, y: 0 };
    let scales = 0;
    let font = '';
    const base = nullContext();
    const g = new Proxy(base, {
      get(target, key) {
        if (key === 'save') return () => void stack.push({ ...m });
        if (key === 'restore') return () => void (m = stack.pop() ?? m);
        if (key === 'translate') return (x: number, y: number) => void (m = { ...m, x: m.x + x * m.k, y: m.y + y * m.k });
        if (key === 'scale')
          return (k: number) => {
            m = { ...m, k: m.k * k };
            if (scales++ > 0) icons.push(24 * m.k);
          };
        if (key === 'font') return font;
        if (key === 'fillText') return (text: string, x: number, y: number) => void texts.push({ text: String(text), px: Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 0) * m.k, x: m.x + x * m.k, y: m.y + y * m.k });
        return Reflect.get(target, key);
      },
      set(target, key, value) {
        if (key === 'font') font = String(value);
        return Reflect.set(target, key, value);
      },
    });
    return { g, texts, icons };
  }

  /** The strip's bottom for this many players, as the test harness estimates it (no clock yet when panels are placed). */
  const stripFor = (players: number): number => estimateStripBottom(Array.from({ length: players }, (_, i) => ({ playerId: `p${i}`, value: 0 })));

  const member = (i: number, name: string): { player: Player; key: boolean } => ({
    player: { id: `p${i}`, index: i, name, connected: true } as unknown as Player,
    key: i === 0,
  });

  /** Every player count, every crew count the host may pick. */
  const cases = Array.from({ length: 11 }, (_, i) => i + 2).flatMap((n) => Array.from({ length: mostCrews(n) - fewestCrews(n) + 1 }, (_, j) => [n, fewestCrews(n) + j] as const));

  it('panels start under the HUD as measured; two or three crews side by side also clear the clock', () => {
    for (const hud of [54, 140, 202, 232]) {
      for (let n = 1; n <= 4; n++) expect(panelTop(hud, n)).toBeGreaterThanOrEqual(hud);
      for (const n of [2, 3]) expect(panelTop(hud, n) + TOP_LABEL_H).toBeGreaterThanOrEqual(CLOCK.bottom + CLOCK.clear);
    }
    // One crew, or four in a grid, leave the clock's corner alone: no room lost under a short strip.
    expect(panelTop(140, 1)).toBe(140);
    expect(panelTop(140, 4)).toBe(140);
  });

  it.each(cases)('%i players in %i crews: panels inside the safe area, under the strip, clear of the clock, never overlapping', (players, n) => {
    const strip = stripFor(players);
    const rects = panelRects(n, safe, panelTop(strip, n));
    expect(rects).toHaveLength(n);
    const clock = { x: CLOCK.left - CLOCK.clear, y: 0, w: 1920, h: CLOCK.bottom + CLOCK.clear };
    const clear = (b: { x: number; y: number; w: number; h: number }): boolean => b.x + b.w <= clock.x || b.y >= clock.h;
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(safe.x);
      expect(r.x + r.w).toBeLessThanOrEqual(safe.x + safe.w + 0.01);
      expect(r.y).toBeGreaterThanOrEqual(strip);
      expect(r.y + r.h).toBeLessThanOrEqual(safe.y + safe.h + 0.01);
      const box = sceneBox(r, n > 1);
      expect(box.x).toBeGreaterThanOrEqual(r.x - 0.01);
      expect(box.x + SCENE.w * box.k).toBeLessThanOrEqual(r.x + r.w + 0.01);
      expect(box.y + SCENE.h * box.k).toBeLessThanOrEqual(r.y + r.h + 0.01);
      expect(clear({ x: box.x, y: box.y, w: SCENE.w * box.k, h: SCENE.h * box.k })).toBe(true);
      // A side label has its room on the outer side of the scene.
      if (r.side === 'left') expect(box.x - r.x).toBeGreaterThanOrEqual(SIDE_LABEL_W - 0.01);
      if (r.side === 'right') expect(r.x + r.w - (box.x + SCENE.w * box.k)).toBeGreaterThanOrEqual(SIDE_LABEL_W - 0.01);
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = rects[i]!;
      const b = rects[j]!;
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }

    // Drawn with every room's every lock and the longest names: text, labels and tags measured on the stage.
    const size = Math.ceil(players / n);
    const names = ['Maximiliano1', 'Wilhelmina22', 'Bartholomew3', 'Christopher4'];
    for (const room of ROOMS) {
      for (const [li, base] of room.locks.entries()) {
        const lock = crewLock(base, 1, 0, 0, li);
        rects.forEach((rect, ci) => {
          const { g, texts, icons } = measuringContext();
          const tags: { x: number; y: number; scale: number; name: string }[] = [];
          const view = {
            room, label: n > 1 ? `Crew ${ci + 1}` : null, lock, keys: lock.keys, lockIndex: 0, entry: [], hints: 0, jammed: false,
            flashAge: -1, openAge: -1, hintAge: -1, opening: false, escapeAge: -1, lockedIn: false, time: null,
            members: names.slice(0, size).map((name, i) => member(i, name)), empty: false, started: true,
          };
          drawPanel(g, TEST_THEME as never, rect, view, 0, { avatar: () => {}, tag: (_g, p, x, y, scale) => void tags.push({ x, y, scale, name: p.name }) });
          for (const tx of texts) {
            expect(tx.px, tx.text).toBeGreaterThanOrEqual(28);
            expect(tx.y - tx.px / 2).toBeGreaterThanOrEqual(strip);
            expect(clear({ x: tx.x, y: tx.y - tx.px / 2, w: tx.text.length * tx.px * 0.6, h: tx.px })).toBe(true);
          }
          // Every symbol: the keys, the slots, the frames, the board and the wheel.
          expect(icons.length).toBeGreaterThanOrEqual(lock.keys.length);
          for (const px of icons) expect(px).toBeGreaterThanOrEqual(MIN_ICON_PX - 0.01);
          const box = sceneBox(rect, n > 1);
          for (const tag of tags) {
            expect(tag.scale).toBeGreaterThanOrEqual(TAG_MIN_SCALE);
            const h = 28 * tag.scale * 1.5;
            const w = tag.name.length * 10 + 28 * tag.scale * 1.1;
            expect(tag.y - h / 2).toBeGreaterThanOrEqual(box.y);
            expect(tag.y + h / 2).toBeLessThanOrEqual(box.y + SCENE.h * box.k + 0.01);
            expect(tag.y + h / 2).toBeLessThanOrEqual(safe.y + safe.h + 0.01);
            // A long name at either end of the crew stays inside its scene.
            expect(tag.x - w / 2, tag.name).toBeGreaterThanOrEqual(box.x);
            expect(tag.x + w / 2, tag.name).toBeLessThanOrEqual(box.x + SCENE.w * box.k);
          }
          expect(tags).toHaveLength(size);
          if (lock.frames) expect(texts.filter((tx) => /^\d$/.test(tx.text))).toHaveLength(lock.frames.length);
          if (n > 1) expect(texts.some((tx) => tx.text === `Crew ${ci + 1}`)).toBe(true);
        });
      }
    }
  });

  it('frame numbers and symbols grow as the scene shrinks, never under the floor', () => {
    expect(MIN_TEXT_PX).toBeGreaterThanOrEqual(28);
    expect(MIN_ICON_PX).toBeGreaterThanOrEqual(28);
    expect(TAG_MIN_SCALE).toBeGreaterThanOrEqual(0.72);
  });

  it('four copies: labels beside the panels make each scene bigger than with labels above', () => {
    const rects = panelRects(4, safe, panelTop(stripFor(8), 4));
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

  it('in a room: one keyholder per crew with the keypad, everyone else a list of clues, all with the clock and Hint', async () => {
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
        if (id === holders[0]) continue;
        // One clue to a row, every row ticked and nothing to tap.
        const list = clueList(screen)!;
        expect(list).toMatchObject({ layout: 'list', locked: true, min: list.options.length, max: list.options.length });
        expect(list.selected).toEqual(list.options.map((o) => o.id));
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

  it('hints are counted per lock: a new lock starts with none shown and a full allowance', async () => {
    const t = await begin(2);
    const crew = t.saved()!.crews[0]!.members;
    const vote = (): void => {
      for (const id of crew) t.link.event(id, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    };
    const len = lockOf(t, 0).answer.length;
    for (let i = 0; i < len; i++) vote();
    expect(t.saved()!.crews[0]!.hints).toBe(len - 1);
    openAll(t);
    await t.runUntil(() => atLock(t, 0, 1), 5000);
    const next = lockOf(t, 0).answer.length;
    expect(t.saved()!.crews[0]!.hints).toBe(0);
    expect((t.screen(crew[0]!) as FormScreen).action!.disabled).toBeFalsy();
    for (let i = 0; i < next; i++) vote();
    expect(t.saved()!.crews[0]!.hints).toBe(next - 1);
    // The time each hint costs still adds up over the room.
    expect(t.saved()!.crews[0]!.penaltyMs).toBe((len - 1 + next - 1) * HINT_MS);
  });

  it('no more hints than all but one slot', async () => {
    const t = await begin(2);
    const crew = t.saved()!.crews[0]!.members;
    const len = lockOf(t, 0).answer.length;
    for (let i = 0; i < len + 2; i++) for (const id of crew) t.link.event(id, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    expect(t.saved()!.crews[0]!.hints).toBe(len - 1);
    expect((t.screen(crew[0]!) as FormScreen).action!.disabled).toBe(true);
  });

  it('nobody calls a Hint alone: with everyone else away it needs a second vote, and a crew of one may', async () => {
    const t = await begin(6, { crews: 2 });
    const [a, b, c] = t.saved()!.crews[0]!.members as [PlayerId, PlayerId, PlayerId];
    t.link.disconnect(b);
    t.link.disconnect(c);
    t.run(50);
    t.link.event(a, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    t.run(50);
    expect(t.saved()!.crews[0]!.hints).toBe(0);
    expect(t.sfx).not.toContain('chime');
    expect((t.screen(a) as FormScreen).action!.pips).toEqual({ filled: 1, total: 2 });
    // Someone back: their vote makes two, and the hint comes.
    t.link.reconnect(b);
    t.run(50);
    t.link.event(b, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    t.run(50);
    expect(t.saved()!.crews[0]!.hints).toBe(1);
    // Down to one by kicks (another crew plays on): that player holds every clue, so they may.
    t.link.remove(b);
    t.link.remove(c);
    t.run(50);
    expect(cluesOn(t.screen(a)).sort()).toEqual(textsOf(lockOf(t, 0)).sort());
    expect((t.screen(a) as FormScreen).action!.pips).toEqual({ filled: 0, total: 1 });
    t.link.event(a, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    t.run(50);
    expect(t.saved()!.crews[0]!.hints).toBe(2);
  });

  it('a crew of two with one phone asleep gets no hint', async () => {
    const t = await begin(2);
    t.link.disconnect('p2');
    t.run(50);
    for (let i = 0; i < 3; i++) t.link.event('p1', 'hint', { n: 'up', ms: HINT_HOLD_MS });
    t.run(50);
    expect(t.saved()!.crews[0]!.hints).toBe(0);
  });

  it('each further wrong code on a lock jams longer, up to a limit; a new lock starts short again', async () => {
    const t = await begin(2);
    const lock = lockOf(t, 0);
    const wrong = [...lock.answer].reverse();
    const jams: number[] = [];
    for (let k = 0; k < 4; k++) {
      tap(t, keyholderOf(t, 0)!, wrong);
      jams.push(await t.runUntil(() => keypad(t.screen(keyholderOf(t, 0)!))?.locked !== true, 30_000));
    }
    const expected = [0, 1, 2, 3].map((k) => Math.min(JAM_MAX_MS, JAM_MS * JAM_GROWTH ** k));
    jams.forEach((ms, k) => expect(Math.abs(ms - expected[k]!)).toBeLessThan(50));
    tap(t, keyholderOf(t, 0)!, lock.answer);
    await t.runUntil(() => atLock(t, 0, 1), 5000);
    tap(t, keyholderOf(t, 0)!, [...lockOf(t, 0).answer].reverse());
    expect(Math.abs((await t.runUntil(() => keypad(t.screen(keyholderOf(t, 0)!))?.locked !== true, 30_000)) - JAM_MS)).toBeLessThan(50);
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
    expect(clueList(t.screen(holder))).not.toBeNull();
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
    // Every room is named by a card before its locks; no banner over a lock.
    expect(t.hud.interstitials).toEqual(['Room 1', 'Room 2']);
    expect(t.hud.banners).not.toContain(ROOMS[first]!.name);
  });

  it('room 1: its card comes before any keypad or clue; then the locks', async () => {
    let card = -1;
    const t = playGame(game, { players: 3, seed: 4 });
    const sentAtCard: number[] = [];
    const interstitial = t.ctx.hud.interstitial.bind(t.ctx.hud);
    t.ctx.hud.interstitial = (title, opts) => {
      card = t.ctx.time.now();
      sentAtCard.push(t.link.sent.length);
      return interstitial(title, opts);
    };
    t.go();
    await t.runUntil(() => (t.saved()?.crews ?? []).length > 0 && keyholderOf(t, 0) !== null);
    expect(card).toBeGreaterThanOrEqual(0);
    expect(t.hud.interstitials[0]).toBe('Room 1');
    const before = JSON.stringify(t.link.sent.slice(0, sentAtCard[0]));
    expect(before).not.toContain('keys-');
    expect(before).not.toContain('clues-');
    expect(t.hud.banners).toEqual([]);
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
    // One banner over the panels, for the crews still inside; crew 1's own panel shows its escape.
    expect(t.hud.banners).toEqual(['Last call']);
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
    expect(t.hud.interstitials).toEqual([1, 2, 3, 4, 5, 6].map((n) => `Room ${n}`));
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
  it('a kicked player leaves at once; the rest keep their own clues and share theirs', async () => {
    const t = await begin(4);
    const lock = lockOf(t, 0);
    const before = new Map(ids(4).map((id) => [id, cluesOn(t.screen(id))]));
    t.link.remove('p2');
    t.run(50);
    expect(t.saved()!.crews[0]!.members).not.toContain('p2');
    const rest = ['p1', 'p3', 'p4'];
    expect(rest.flatMap((id) => cluesOn(t.screen(id))).sort()).toEqual(textsOf(lock).sort());
    for (const id of rest) for (const clue of before.get(id)!) expect(cluesOn(t.screen(id))).toContain(clue);
    // As even as a fresh deal.
    const sizes = rest.map((id) => cluesOn(t.screen(id)).length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    expect(t.drawn().length).toBe(3);
    // The crew can still get out.
    openAll(t);
    expect(t.sfx).toContain('reveal');
  });

  describe.each(ROOMS.map((room, r) => ({ room: room.name, r })))('$room: kicks never leave anyone able to open a lock alone', ({ r }) => {
    it.each([0, 1, 2])('lock %i, from a crew of four down to one, through a host refresh', async (lockIndex) => {
      const crew = ids(4);
      let t = at(r, lockIndex, crew);
      t.go();
      await t.runUntil(() => keyholderOf(t, 0) !== null);
      const lock = lockOf(t, 0);
      // What each phone has been shown of this lock, over every session.
      const known = new Map<PlayerId, Set<string>>(crew.map((id) => [id, new Set()]));
      const learn = (p: Play): void => {
        for (const id of crew) for (const text of seenSince(p, id, lock)) known.get(id)!.add(text);
      };
      const check = (p: Play, left: PlayerId[]): void => {
        learn(p);
        for (const id of left) {
          expect(seenSince(p, id, lock).size).toBeGreaterThan(0);
          if (left.length === 1) continue;
          // Never more than the bigger half, never fewer than six codes left to guess from.
          expect(cluesOn(p.screen(id)).length).toBeLessThanOrEqual(Math.ceil(lock.clues.length / 2));
          expect(codesFor(lock, known.get(id)!), `${id} of ${left.length}`).toBeGreaterThanOrEqual(6);
        }
        expect(left.flatMap((id) => cluesOn(p.screen(id))).sort()).toEqual(textsOf(lock).sort());
      };
      check(t, crew);
      // The keyholder first, then someone else; a host refresh in between.
      const holder = keyholderOf(t, 0)!;
      t.link.remove(holder);
      t.run(50);
      let left = crew.filter((id) => id !== holder);
      check(t, left);
      const hands = new Map(left.map((id) => [id, cluesOn(t.screen(id))]));
      t = playGame(game, { players: 4, options: { rooms: 1 }, resume: t.saved()!, seed: 77 });
      t.link.remove(holder);
      t.go();
      await t.runUntil(() => keyholderOf(t, 0) !== null);
      for (const id of left) expect(cluesOn(t.screen(id)), id).toEqual(hands.get(id));
      check(t, left);
      const next = left.find((id) => id !== keyholderOf(t, 0))!;
      t.link.remove(next);
      t.run(50);
      left = left.filter((id) => id !== next);
      check(t, left);
      // The two left can still get out together.
      tap(t, keyholderOf(t, 0)!, lock.answer);
      expect(t.sfx).toContain('reveal');
    });
  });

  it('someone kicked while the host was away: the refreshed game hands their clues to the rest', async () => {
    const t = await begin(4);
    const lock = lockOf(t, 0);
    const before = new Map(ids(4).map((id) => [id, cluesOn(t.screen(id))]));
    const gone = ids(4).find((id) => id !== keyholderOf(t, 0))!;
    const again = playGame(game, { players: 4, resume: t.saved()!, seed: 5 });
    again.link.remove(gone);
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null);
    const rest = ids(4).filter((id) => id !== gone);
    expect(rest.flatMap((id) => cluesOn(again.screen(id))).sort()).toEqual(textsOf(lock).sort());
    for (const id of rest) for (const clue of before.get(id)!) expect(cluesOn(again.screen(id))).toContain(clue);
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

  it('a wrong code is saved at once: a refresh keeps the slip, the jam under way, how long the next one is, and the time on the lock', async () => {
    const t = await begin(2, { rooms: 1 }, 8);
    const lock = lockOf(t, 0);
    const wrong = [...lock.answer].reverse();
    const pad = (p: Play): ChoiceListPart | null => keypad(p.screen(keyholderOf(p, 0) ?? ''));
    t.run(5000);
    tap(t, keyholderOf(t, 0)!, wrong);
    // Saved there and then, not at the next regular save.
    const saved = t.saved()!;
    expect(saved.crews[0]).toMatchObject({ slips: 1, wrongs: 1, lock: 0 });
    expect(Math.abs(saved.crews[0]!.jamMs! - JAM_MS)).toBeLessThan(60);
    expect(Math.abs(saved.crews[0]!.lockMs! - 5000)).toBeLessThan(60);

    const again = playGame(game, { players: 2, options: { rooms: 1 }, resume: saved, seed: 9 });
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null);
    expect(again.hud.banners).toEqual([]);
    expect(again.hud.interstitials).toEqual([]);
    // The jam goes on for what was left of it.
    expect(pad(again)!.locked).toBe(true);
    const rest = await again.runUntil(() => pad(again)?.locked !== true, 30_000);
    expect(Math.abs(rest - saved.crews[0]!.jamMs!)).toBeLessThan(60);
    // The next wrong code jams as long as a second one.
    tap(again, keyholderOf(again, 0)!, wrong);
    expect(again.saved()!.crews[0]!.slips).toBe(2);
    expect(Math.abs((await again.runUntil(() => pad(again)?.locked !== true, 30_000)) - JAM_MS * JAM_GROWTH)).toBeLessThan(60);
    // Fastest lock counts the time before the refresh too.
    const spent = again.ctx.time.now();
    tap(again, keyholderOf(again, 0)!, lock.answer);
    // An open lock is saved at once too.
    expect(again.saved()!.crews[0]).toMatchObject({ lock: 1, hints: 0, slips: 2 });
    expect(again.saved()!.crews[0]!.wrongs ?? 0).toBe(0);
    expect(again.saved()!.fastest!.ms).toBeGreaterThanOrEqual(saved.crews[0]!.lockMs! + spent - 60);
    // The slips made before the refresh still cost Clean run.
    await playThrough(again);
    await settle();
    const result = again.ended[0]!;
    expect(result.type).toBe('finished');
    if (result.type === 'finished') expect(result.result.awards?.map((a) => a.title)).not.toContain('Clean run');
  });

  it.each([
    ['right', true],
    ['swapped', false],
  ])('a refresh keeps the keys tapped so far, in order (first two %s)', async (_, right) => {
    const t = await begin(2, { rooms: 1 }, 8);
    const lock = lockOf(t, 0);
    const holder = keyholderOf(t, 0)!;
    const pad = keypad(t.screen(holder))!;
    const inOrder = (code: readonly Sym[]): string[] => pad.options.map((o) => o.id).filter((id) => code.includes(id as Sym));
    const typed = right ? lock.answer.slice(0, 2) : [lock.answer[1]!, lock.answer[0]!];
    t.link.event(holder, pad.id, { n: 'pick', ids: inOrder(typed.slice(0, 1)) });
    t.link.event(holder, pad.id, { n: 'pick', ids: inOrder(typed) });
    expect(t.saved()!.crews[0]!.entry).toEqual(typed);

    const again = playGame(game, { players: 2, options: { rooms: 1 }, resume: t.saved()!, seed: 9 });
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null);
    const h = keyholderOf(again, 0)!;
    expect(h).toBe(holder);
    const back = keypad(again.screen(h))!;
    expect([...back.selected!].sort()).toEqual([...typed].sort());
    // The rest of the answer: it opens only if the keys tapped before the refresh were in the right order.
    const rest = lock.answer.slice(2);
    for (let k = 1; k <= rest.length; k++) again.link.event(h, back.id, { n: k === rest.length ? 'choose' : 'pick', ids: inOrder([...typed, ...rest.slice(0, k)]) });
    expect(again.sfx).toContain(right ? 'reveal' : 'error');
    expect(again.saved()!.crews[0]!.slips).toBe(right ? 0 : 1);
  });

  it('a hint is saved at once, and a refresh keeps how many this lock has had', async () => {
    const t = await begin(2, { rooms: 1 }, 8);
    for (const id of t.saved()!.crews[0]!.members) t.link.event(id, 'hint', { n: 'up', ms: HINT_HOLD_MS });
    expect(t.saved()!.crews[0]).toMatchObject({ hints: 1, slips: 1, penaltyMs: HINT_MS });
    const again = playGame(game, { players: 2, options: { rooms: 1 }, resume: t.saved()!, seed: 9 });
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null);
    expect(again.saved()!.crews[0]).toMatchObject({ hints: 1, slips: 1, penaltyMs: HINT_MS });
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
    // Nothing left to play: it ends as it is made, before any GO, with nothing drawn or sent.
    const again = playGame(game, { players: 2, options: { rooms: 1 }, resume: saved });
    await settle();
    expect(again.ended[0]?.type).toBe('finished');
    expect(again.hud.interstitials).toEqual([]);
    expect(again.link.sent.some(({ d }) => d[0] === 's' && JSON.stringify(d).includes('keys-'))).toBe(false);
  });
});

describe('Escape Crew refreshes between rooms', () => {
  it('a refresh in the break keeps the room just finished and goes on to the next; after the last room, the results', async () => {
    const t = await begin(4, { crews: 2, rooms: 2 }, 17);
    const crews = t.saved()!.crews.map((c) => c.members);
    // Crew 1 gets out of room 1; crew 2 is locked in after last call.
    for (let lock = 0; lock < 3; lock++) {
      await t.runUntil(() => atLock(t, 0, lock), 5000);
      openAll(t, [0]);
    }
    await t.runUntil(() => t.saved()!.room === 1, LAST_CALL_MS + 5000);
    const saved = t.saved()!;
    expect(saved.crews.map((c) => c.escapes)).toEqual([1, 0]);
    expect(saved.crews[1]!.timeMs).toBe(ROOMS[saved.rooms[0]!]!.minutes * 60_000);
    expect(saved.fastest).not.toBeNull();

    const again = playGame(game, { players: 4, options: { crews: 2, rooms: 2 }, resume: saved, seed: 1 });
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null && keyholderOf(again, 1) !== null);
    // Room 2 from its first lock: room 1 is not played again, and its escape still counts.
    expect(again.saved()!.room).toBe(1);
    expect(again.saved()!.crews.map((c) => [c.lock, c.escapes, c.escapedMs])).toEqual([
      [0, 1, null],
      [0, 0, null],
    ]);
    const strip = again.hud.scores.at(-1)!;
    for (const id of crews[0]!) expect(strip.find((e) => e.playerId === id)?.value).toBe(1);
    for (const id of crews[1]!) expect(strip.find((e) => e.playerId === id)?.value).toBe(0);
    // Nothing is replayed over the locks: no card, no banner.
    again.run(3000);
    expect(again.hud.banners).toEqual([]);
    expect(again.hud.interstitials).toEqual([]);

    // Both get out of room 2; a refresh in the break after it goes straight to the results.
    for (let lock = 0; lock < 3; lock++) {
      await again.runUntil(() => atLock(again, 0, lock) && atLock(again, 1, lock), 5000);
      openAll(again);
    }
    await again.runUntil(() => again.saved()?.room === 2, 5000);
    const last = again.saved()!;
    expect(last.crews.map((c) => c.escapes)).toEqual([2, 1]);
    const third = playGame(game, { players: 4, options: { crews: 2, rooms: 2 }, resume: last, seed: 2 });
    await settle();
    const result = third.ended[0]!;
    expect(result.type).toBe('finished');
    if (result.type !== 'finished') return;
    expect(result.result.placements).toEqual([crews[0], crews[1]]);
    // The game left running ends the same way.
    await again.runUntil(() => again.ended.length > 0, BREAK_MS + 2000);
    await settle();
    const same = again.ended[0]!;
    expect(same.type === 'finished' && same.result.placements).toEqual([crews[0], crews[1]]);
  });
});

describe('Escape Crew secrets', () => {
  /** Everything each phone has ever been sent, from the relays themselves. */
  function sentTo(t: Play, id: PlayerId): string {
    return plain(JSON.stringify(t.link.to(id)));
  }

  /** The clue texts of every lock a crew could have been dealt in this room, from its own draws. */
  function crewTexts(t: Play, crew: number): Set<string> {
    const s = t.saved()!;
    return new Set([0, 1, 2].flatMap((i) => textsOf(drawnLock(s, crew, i))));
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
      const broadcast = plain(JSON.stringify(t.link.sent.filter(({ to }) => to === '*' || Array.isArray(to)).map(({ d }) => d)));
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

  it('through phone reloads, drops, the host link going, a kick and a host refresh, each phone is only ever sent its own clues', async () => {
    const t = await begin(8, { crews: 2 }, 13);
    const tv = watchTv(t);
    const crews = t.saved()!.crews.map((c) => c.members);
    const locks = [lockOf(t, 0), lockOf(t, 1)];
    const everyone = crews.flat();
    const handsOn = (p: Play): Map<PlayerId, Set<string>> => new Map(everyone.filter((id) => p.ctx.player(id)).map((id) => [id, new Set(cluesOn(p.screen(id)))]));
    /** Every phone was shown its own hand and nothing else, and no other hand's text is anywhere in its messages. */
    const onlyOwn = (p: Play, hands: Map<PlayerId, Set<string>>): void => {
      crews.forEach((members, ci) => {
        for (const id of members) {
          const own = hands.get(id);
          if (!own) continue;
          for (const text of seenSince(p, id, locks[ci]!)) expect(own.has(text), `${id} saw ${text}`).toBe(true);
          const raw = plain(JSON.stringify(p.link.to(id)));
          for (const [other, texts] of hands) if (other !== id) for (const text of texts) if (!own.has(text)) expect(raw, `${id} got ${other}'s ${text}`).not.toContain(text);
        }
      });
      const tvText = [...tv, ...p.hud.banners, ...p.hud.interstitials].join('\n');
      for (const texts of hands.values()) for (const text of texts) expect(tvText).not.toContain(text);
    };
    const hands = handsOn(t);
    for (const id of everyone) expect(hands.get(id)!.size).toBeGreaterThan(0);

    // A phone reloads; the keyholder drops long enough to lose the keypad and comes back;
    // a phone in the other crew drops and returns; the host's own link goes and comes back.
    t.link.refresh(crews[0]!.find((id) => id !== keyholderOf(t, 0))!);
    const holder = keyholderOf(t, 0)!;
    t.link.disconnect(holder);
    t.run(HANDOVER_MS + 200);
    t.link.reconnect(holder);
    t.link.disconnect(crews[1]![0]!);
    t.run(500);
    t.link.reconnect(crews[1]![0]!);
    t.link.hostDown();
    t.run(500);
    t.link.hostUp();
    t.run(200);
    expect(handsOn(t)).toEqual(hands);
    onlyOwn(t, hands);

    // A kick: the kicked phone hears nothing more, the rest of its crew keep their
    // own clues and take its share, and the other crew sees none of it.
    const gone = crews[0]!.find((id) => id !== keyholderOf(t, 0))!;
    const since = t.link.sent.length;
    t.link.remove(gone);
    t.run(100);
    const after = handsOn(t);
    expect(after.has(gone)).toBe(false);
    const goneAfter = plain(JSON.stringify(t.link.sent.slice(since).filter(({ to }) => to === gone || to === '*' || (Array.isArray(to) && to.includes(gone)))));
    for (const text of textsOf(locks[0]!)) expect(goneAfter).not.toContain(text);
    for (const id of crews[0]!.filter((m) => m !== gone)) for (const text of hands.get(id)!) expect(after.get(id)!.has(text)).toBe(true);
    for (const id of crews[1]!) expect(after.get(id)).toEqual(hands.get(id));
    onlyOwn(t, after);

    // The host refreshes: every phone gets back exactly the hand it had.
    const again = playGame(game, { players: 8, options: { crews: 2 }, resume: t.saved()!, seed: 3 });
    const tv2 = watchTv(again);
    again.link.remove(gone);
    again.go();
    await again.runUntil(() => keyholderOf(again, 0) !== null && keyholderOf(again, 1) !== null);
    again.run(500);
    expect(handsOn(again)).toEqual(after);
    tv.push(...tv2);
    onlyOwn(again, after);
    expect(tv2.length).toBeGreaterThan(0);
  });
});

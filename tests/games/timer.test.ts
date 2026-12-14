// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import timer, { DEFAULT_MS, parseTime } from '../../client/src/games/timer/host.ts';
import type { Saved } from '../../client/src/games/timer/host.ts';
import type { MessageScreen, TimerBarPart } from '../../shared/controller.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(timer, o);
  active.push(t);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
  vi.useRealTimers();
});

const click = (t: Play, text: string): void => {
  const el = [...t.stage.overlay.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`no button "${text}"`);
  el.click();
};
const labels = (t: Play): string[] => [...t.stage.overlay.querySelectorAll('.tmr__actions button')].map((b) => b.textContent!.trim());
const clockOf = (t: Play, id = 'p1'): TimerBarPart => (t.screen(id) as MessageScreen).timer!;
const key = (k: string): void => void window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k === ' ' ? 'Space' : k }));

describe('parseTime', () => {
  it('reads minutes, m:ss and seconds', () => {
    expect(parseTime('5')).toBe(300_000);
    expect(parseTime('5m')).toBe(300_000);
    expect(parseTime(' 2:30 ')).toBe(150_000);
    expect(parseTime('0:45')).toBe(45_000);
    expect(parseTime('90s')).toBe(90_000);
    expect(parseTime('99:59')).toBe(5_999_000);
  });

  it('refuses what is not a time', () => {
    for (const bad of ['', 'abc', '0', '0:00', '1:60', '100', '6000s', '1:2:3', '-1']) expect(parseTime(bad)).toBeNull();
  });
});

describe('Timer', () => {
  it('starts on a minute, with every phone showing the full clock', () => {
    const t = start();
    expect(labels(t)).toEqual(['Start']);
    for (const id of ['p1', 'p2', 'p3']) {
      const clock = clockOf(t, id);
      expect(clock).toMatchObject({ look: 'clock', durationMs: DEFAULT_MS, pausedLeftMs: DEFAULT_MS });
    }
    // No music over a board game.
    expect(t.music.at(-1)).toBeNull();
  });

  it('works with nobody in the room', () => {
    const t = start({ players: 0 });
    click(t, '30 s');
    click(t, 'Start');
    t.run(31_000);
    expect(t.sfx).toContain('timer-end');
  });

  it('counts down, ticks the last ten seconds, and chimes at zero', () => {
    const t = start();
    click(t, '30 s');
    expect(clockOf(t)).toMatchObject({ durationMs: 30_000, pausedLeftMs: 30_000 });
    click(t, 'Start');
    expect(labels(t)).toEqual(['Pause', 'Restart', 'Reset']);
    // Running on the phones: a deadline on the server clock, no frozen time.
    expect(clockOf(t).pausedLeftMs).toBeUndefined();
    expect(clockOf(t).endsAt).toBe(t.link.now + 30_000);

    t.run(19_000);
    expect(t.sfx.filter((s) => s === 'tick')).toEqual([]);
    t.run(10_500);
    expect(t.sfx.filter((s) => s === 'tick')).toHaveLength(10);
    expect(t.sfx).not.toContain('timer-end');
    t.run(1_000);
    expect(t.sfx.filter((s) => s === 'timer-end')).toHaveLength(1);
    expect(labels(t)).toEqual(['Restart', 'Reset']);
    expect(clockOf(t).pausedLeftMs).toBe(0);
    expect((t.screen('p1') as MessageScreen).status.title).toBe("Time's up");
    expect(t.link.to('p1').filter((d) => d[0] === 'b')).toEqual([['b', 'turn']]);
    // It stays done; nothing more plays.
    t.run(5_000);
    expect(t.sfx.filter((s) => s === 'timer-end')).toHaveLength(1);
  });

  it('pauses and resumes where it was, on the TV and the phones', () => {
    const t = start();
    click(t, 'Start');
    t.run(20_000);
    click(t, 'Pause');
    expect(clockOf(t).pausedLeftMs).toBeCloseTo(40_000, -2);
    expect((t.screen('p1') as MessageScreen).status.title).toBe('Paused');
    t.run(60_000);
    expect(t.sfx).not.toContain('timer-end');
    click(t, 'Resume');
    expect(clockOf(t).endsAt - t.link.now).toBeCloseTo(40_000, -2);
    t.run(40_500);
    expect(t.sfx).toContain('timer-end');
  });

  it('resets to the chosen length, and restarts from the top', () => {
    const t = start();
    click(t, '2 min');
    click(t, 'Start');
    t.run(30_000);
    click(t, 'Reset');
    expect(labels(t)).toEqual(['Start']);
    expect(clockOf(t).pausedLeftMs).toBe(120_000);
    click(t, 'Start');
    t.run(50_000);
    click(t, 'Restart');
    expect(labels(t)).toEqual(['Pause', 'Restart', 'Reset']);
    expect(clockOf(t).endsAt - t.link.now).toBe(120_000);
  });

  it('takes a typed time, and shakes at one it cannot read', () => {
    const t = start();
    const field = t.stage.overlay.querySelector<HTMLInputElement>('.tmr__field')!;
    field.value = '3:15';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(clockOf(t).durationMs).toBe(195_000);
    expect(t.stage.overlay.querySelector('[aria-checked="true"]')).toBeNull();
    field.value = 'soon';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(field.classList.contains('is-wrong')).toBe(true);
    expect(t.sfx).toContain('error');
    expect(clockOf(t).durationMs).toBe(195_000);
  });

  it('answers Space and Enter, but not while the host has paused the room', () => {
    const t = start();
    key('Enter');
    expect(labels(t)[0]).toBe('Pause');
    key(' ');
    expect(labels(t)[0]).toBe('Resume');
    t.session.setPaused(true);
    key(' ');
    expect(labels(t)[0]).toBe('Resume');
    t.session.setPaused(false);
    key(' ');
    expect(labels(t)[0]).toBe('Pause');
  });

  it('stands still while the host has paused the room', () => {
    const t = start();
    click(t, '30 s');
    click(t, 'Start');
    t.run(10_000);
    t.session.setPaused(true);
    t.run(60_000);
    t.session.setPaused(false);
    t.run(19_000);
    expect(t.sfx).not.toContain('timer-end');
    t.run(1_500);
    expect(t.sfx).toContain('timer-end');
  });

  it('gives someone who walks in the countdown too', () => {
    const t = start();
    click(t, 'Start');
    t.link.join(player('p7', { spectating: true }));
    expect(clockOf(t, 'p7')).toMatchObject({ look: 'clock', durationMs: DEFAULT_MS });
    expect(clockOf(t, 'p7').pausedLeftMs).toBeUndefined();
  });

  it('saves where it is, and comes back after a refresh with the time that passed', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t = start();
    click(t, '5 min');
    click(t, 'Start');
    // The host's wall clock moves with the game's.
    t.run(60_000);
    vi.setSystemTime(Date.now() + 60_000);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ durationMs: 300_000, phase: 'running' });
    expect(saved.endsAtWall! - Date.now()).toBeCloseTo(240_000, -2);

    // Ten seconds of reloading later.
    const back = start({ resume: { ...saved, endsAtWall: saved.endsAtWall! - 10_000 } });
    expect(labels(back)).toEqual(['Pause', 'Restart', 'Reset']);
    const left = clockOf(back).endsAt - back.link.now;
    expect(left).toBeGreaterThan(225_000);
    expect(left).toBeLessThan(235_000);
  });

  it('comes back paused, or done if it ran out while the page was away', () => {
    const paused = start({ resume: { durationMs: 60_000, phase: 'paused', leftMs: 12_000 } });
    expect(labels(paused)).toEqual(['Resume', 'Restart', 'Reset']);
    expect(clockOf(paused).pausedLeftMs).toBe(12_000);

    const late = start({ resume: { durationMs: 60_000, phase: 'running', leftMs: 5_000, endsAtWall: Date.now() - 1_000 } });
    expect(labels(late)).toEqual(['Restart', 'Reset']);
  });

  it('goes back to the library with no points', async () => {
    const t = start();
    click(t, 'Back');
    await settle();
    expect(t.ended).toEqual([{ type: 'finished', result: { placements: [] }, deltas: [] }]);
  });
});

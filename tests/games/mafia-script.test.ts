import { describe, expect, it } from 'vitest';

import { NARRATION, PACING } from '../../client/src/games/mafia/script.ts';
import type { Lines, NarrationStep } from '../../client/src/games/mafia/script.ts';

const steps = Object.entries(NARRATION) as [NarrationStep, Lines][];
const all = steps.flatMap(([step, lines]) => lines.map((line) => ({ step, ...line })));

/** The placeholders each step may use; every other step uses none. */
const PLACEHOLDERS: Partial<Record<NarrationStep, string>> = { killed: '{name}', votedOut: '{name}', replayNight: '{n}' };

const words = (text: string): number => text.trim().split(/\s+/).length;
const withoutPlaceholder = (step: NarrationStep, text: string): string => {
  const p = PLACEHOLDERS[step];
  return p ? text.split(p).join('Sam') : text;
};

describe('Mafia narration', () => {
  it('has three to five different variants for every step', () => {
    for (const [step, lines] of steps) {
      expect(lines.length, step).toBeGreaterThanOrEqual(3);
      expect(lines.length, step).toBeLessThanOrEqual(5);
      expect(new Set(lines.map((l) => l.say)).size, `${step} repeats a line`).toBe(lines.length);
    }
  });

  it('shows one to three words on the TV', () => {
    for (const { step, show } of all) {
      expect(words(show), `${step}: ${show}`).toBeGreaterThanOrEqual(1);
      expect(words(show), `${step}: ${show}`).toBeLessThanOrEqual(3);
    }
  });

  it('uses placeholders only where they are filled in', () => {
    for (const { step, say, show } of all) {
      const allowed = PLACEHOLDERS[step];
      for (const text of [say, show]) {
        for (const found of text.match(/\{[^}]*\}/g) ?? []) expect(found, `${step}: ${text}`).toBe(allowed);
      }
      if (allowed) {
        expect(say, step).toContain(allowed);
        expect(show, step).toContain(allowed);
      }
    }
  });

  it('speaks only plain words a synthesiser says well', () => {
    for (const { step, say, show } of all) {
      const spoken = withoutPlaceholder(step, say);
      expect(spoken, `${step}: digits or symbols`).toMatch(/^[A-Za-z ,.'?!]+$/);
      expect(spoken, `${step}: ends without punctuation`).toMatch(/[.?!]$/);
      expect(spoken, `${step}: abbreviation`).not.toMatch(/\b[A-Z]{2,}\b/);
      expect(withoutPlaceholder(step, show), `${step}: show`).toMatch(/^[A-Za-z ,'?!]+$/);
    }
  });

  it('keeps every spoken line short', () => {
    for (const { step, say } of all) expect(words(say), `${step}: ${say}`).toBeLessThanOrEqual(14);
  });

  it('keeps the tone friendly', () => {
    const harsh = /\b(kill\w*|dead|die[sd]?|dying|death|murder\w*|blood\w*|guns?|knife|knives|shoot\w*|shot|stab\w*|weapons?|body|corpse|grave)\b/i;
    for (const { step, say, show } of all) expect(`${say} ${show}`, step).not.toMatch(harsh);
  });

  it('keeps the eyes-closed calls instantly clear', () => {
    const calls: [NarrationStep, string][] = [
      ['nightFalls', 'Everyone, close your eyes.'],
      ['mafiaWake', 'Mafia, open your eyes.'],
      ['mafiaSleep', 'Mafia, close your eyes.'],
      ['doctorWake', 'Doctor, open your eyes.'],
      ['doctorSleep', 'Doctor, close your eyes.'],
      ['detectiveWake', 'Detective, open your eyes.'],
      ['detectiveSleep', 'Detective, close your eyes.'],
      ['dawn', 'Everyone, open your eyes.'],
    ];
    for (const [step, phrase] of calls) for (const { say } of NARRATION[step]) expect(say, step).toContain(phrase);
  });

  it('gives no secrets away', () => {
    const text = (step: NarrationStep): string[] => NARRATION[step].map((l) => `${l.say} ${l.show}`);
    // These calls play even when the player is out.
    for (const step of ['doctorWake', 'doctorSleep', 'detectiveWake', 'detectiveSleep'] as const) {
      for (const t of text(step)) expect(t, step).not.toMatch(/\b(if|still|anyone|there|alive|left|remain\w*|thank\w*)\b/i);
    }
    // Plays after a save and after no pick alike.
    for (const t of text('quietNight')) expect(t).not.toMatch(/\b(sav\w*|safe\w*|doctor|protect\w*|rescu\w*|heal\w*|luck\w*|miss\w*)\b/i);
    // Morning and vote news never name a role for the player who is out, nor who did it.
    for (const step of ['killed', 'quietNight', 'votedOut', 'noMajority', 'discuss'] as const) {
      for (const t of text(step)) expect(t, step).not.toMatch(/\b(doctor|detective|villager\w*|innocent|guilty)\b/i);
    }
    for (const t of text('votedOut')) expect(t).not.toMatch(/\bmafia\b/i);
  });
});

describe('Mafia pacing', () => {
  it('is in positive whole milliseconds, with each minimum below its maximum', () => {
    for (const [key, ms] of Object.entries(PACING)) {
      expect(Number.isInteger(ms), key).toBe(true);
      expect(ms, key).toBeGreaterThan(0);
    }
    expect(PACING.emptyStepMinMs).toBeLessThan(PACING.emptyStepMaxMs);
    expect(PACING.discussBaseMs).toBeLessThan(PACING.discussMaxMs);
  });

  it('never makes an empty Doctor or Detective step outlast a real one', () => {
    expect(PACING.emptyStepMaxMs).toBeLessThanOrEqual(PACING.doctorPickMs);
    expect(PACING.emptyStepMaxMs).toBeLessThanOrEqual(PACING.detectivePickMs);
  });

  // A rough model of a typical game: 8 players, 2 Mafia, Doctor and Detective on,
  // someone taken every night and voted out every day, over after the third vote
  // (7, 5 and 3 players alive at the three discussions). The voice at rate 0.95
  // says about 140 words a minute. `share` is how much of each pick and vote
  // timer is used before everyone presses Done; discussions run in full.
  const MS_PER_WORD = 430;
  const spoken = (step: NarrationStep): number => {
    const lines = NARRATION[step];
    const avg = lines.reduce((t, l) => t + words(l.say), 0) / lines.length;
    return avg * MS_PER_WORD + PACING.afterLineMs;
  };
  const night = (share: number): number =>
    spoken('nightFalls') +
    PACING.eyesClosedMs +
    spoken('mafiaWake') +
    share * PACING.mafiaPickMs +
    spoken('mafiaSleep') +
    PACING.eyesClosedMs +
    spoken('doctorWake') +
    share * PACING.doctorPickMs +
    spoken('doctorSleep') +
    PACING.eyesClosedMs +
    spoken('detectiveWake') +
    share * PACING.detectivePickMs +
    spoken('detectiveSleep') +
    PACING.eyesClosedMs +
    spoken('dawn');
  const day = (alive: number, share: number): number =>
    spoken('killed') +
    spoken('discuss') +
    Math.min(PACING.discussMaxMs, PACING.discussBaseMs + alive * PACING.discussPerPlayerMs) +
    spoken('vote') +
    share * PACING.voteMs +
    PACING.revealMs +
    spoken('votedOut');
  const game = (share: number): number =>
    spoken('roles') +
    PACING.rolesMs +
    [7, 5, 3].reduce((t, alive) => t + night(share) + day(alive, share), 0) +
    spoken('townWins') +
    spoken('replay') +
    3 * PACING.replayNightMs;
  const MINUTE = 60_000;

  it('keeps a night brisk for the people with their eyes shut', () => {
    expect(night(2 / 3)).toBeLessThan(2 * MINUTE);
    expect(night(1)).toBeLessThan(2.5 * MINUTE);
  });

  it('lasts about 15 to 25 minutes for a typical 8-player game of three nights', () => {
    expect(game(2 / 3)).toBeGreaterThanOrEqual(15 * MINUTE);
    expect(game(2 / 3)).toBeLessThanOrEqual(25 * MINUTE);
    expect(game(1)).toBeLessThanOrEqual(25 * MINUTE);
  });
});

// Kit-demo samples for the text part. kit-demo.ts lists them after its own.
//
//   text-guess     Sketch & Guess: a guessing box with hint letters; it stays open
//   text-write     Doodle Telephone: write a prompt; it locks after the send
//   text-describe  Doodle Telephone: describe the drawing in the prompt
//   text-locked    what a phone shows after a reconnect once the text is in
//
// The pretend host answers like the games would: a right guess ("house")
// buzzes `win` and closes the box (`locked`, no value, as Sketch & Guess does),
// and every fourth guess buzzes too; a prompt or description is patched back as
// `value` with `locked`, so a reconnect shows it. While a text sample shows, it also patches
// the timer every few seconds, as a host keeping clocks in step would: what is
// being typed must survive that.

import type { TimerBarPart } from '../../../../shared/controller.ts';
import type { KitDemoApi, KitSamples } from './types.ts';

const TEXT_SAMPLES = new Set(['guess', 'text-guess', 'text-write', 'text-describe', 'text-locked']);
const ANSWER = 'house';

let guesses = 0;
/** The timer of the sample on show, patched again every few seconds. */
let clock: { endsAt: number; durationMs: number } | null = null;

function timer(durationMs: number, leftMs: number): TimerBarPart {
  return { type: 'timer', id: 't', endsAt: Date.now() + leftMs, durationMs };
}

/** A timer for the sample, which a live host would patch now and then with the same end time. */
function ticking(api: KitDemoApi, durationMs: number, leftMs: number): TimerBarPart {
  const part = timer(durationMs, leftMs);
  if (!clock) {
    setInterval(() => {
      if (clock && TEXT_SAMPLES.has(api.current()) && api.current() !== 'guess') api.patch('t', { ...clock });
    }, 4000);
  }
  clock = { endsAt: part.endsAt, durationMs };
  return part;
}

export const textSamples: KitSamples = {
  samples: {
    'text-guess': (api) => {
      guesses = 0;
      return {
        template: 'form',
        prompt: { text: 'H _ _ S E', icon: 'pencil' },
        timer: ticking(api, 70_000, 52_000),
        content: { type: 'text', id: 'guess', maxLength: 24, placeholder: 'Your guess', repeat: true, submitLabel: 'Guess' },
      };
    },
    'text-write': (api) => {
      return {
        template: 'form',
        prompt: { text: 'Write', icon: 'pencil' },
        timer: ticking(api, 45_000, 38_000),
        content: { type: 'text', id: 'prompt', maxLength: 60, placeholder: 'A cat on a bike', submitLabel: 'Done' },
      };
    },
    'text-describe': (api) => {
      return {
        template: 'form',
        prompt: { text: 'Describe it', drawing: api.doodle },
        timer: ticking(api, 60_000, 41_000),
        content: { type: 'text', id: 'describe', maxLength: 80, placeholder: 'What is it?', submitLabel: 'Done' },
      };
    },
    'text-locked': () => ({
      template: 'form',
      prompt: { text: 'Write', icon: 'pencil' },
      content: { type: 'text', id: 'prompt', maxLength: 60, value: 'A cat riding a bike', locked: true },
    }),
  },

  onEvent(part, event, api) {
    if (!TEXT_SAMPLES.has(api.current()) || event.n !== 'text') return;
    if (part === 'guess') {
      guesses += 1;
      const right = event.text.toLowerCase() === ANSWER;
      if (right || guesses % 4 === 0) api.buzz('win');
      // Guessed it: the box closes, showing the guess.
      if (right && api.current() === 'text-guess') api.patch(part, { locked: true });
      return;
    }
    // A prompt or a description is in: the game keeps it, so a reconnect shows it locked.
    api.patch(part, { value: event.text, locked: true });
  },
};

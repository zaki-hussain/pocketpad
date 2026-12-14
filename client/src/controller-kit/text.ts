// Text input (PLAN 4.1, `TextInputPart` in shared/controller.ts): short text
// and a send button. Sketch & Guess guesses with it (`repeat`: it clears and
// stays open after each send); Doodle Telephone writes prompts and describes
// drawings with it (it locks after the send, showing what was sent).
//
// What the player is typing is theirs: a patch or the same screen sent again
// (a timer, a reconnect) never wipes it. Only a new `value` from the game does.
// After a send the part locks itself until the game answers; the game keeps it
// locked by patching `{ locked: true, value }` (which a reconnect then shows).
//
// The on-screen keyboard: while the field has focus the runtime fits the
// controller into what the keyboard leaves visible (`keyboardCut` in
// geometry.ts). In a form with this part the prompt gives way first, so the
// field and its button always fit (text.css).

import './text.css';

import type { TextInputPart } from '../../../shared/controller.ts';
import { MAX_TEXT_INPUT_LENGTH } from '../../../shared/limits.ts';
import { icon } from '../design/index.ts';
import { h } from '../ui/index.ts';
import { registerPart } from './runtime.ts';
import type { PartFactory } from './runtime.ts';

/** Sends a guessing box keeps on show, newest first. */
const TRAIL = 3;

/** Most characters the part lets through: its own limit, never above the platform's. */
export function textLimit(part: Pick<TextInputPart, 'maxLength'>): number {
  const n = Math.floor(Number(part.maxLength));
  return Number.isFinite(n) ? Math.max(0, Math.min(n, MAX_TEXT_INPUT_LENGTH)) : MAX_TEXT_INPUT_LENGTH;
}

/**
 * What a send carries: runs of spaces and line breaks made one space, trimmed,
 * and cut to the limit in characters, the same way the host tidies it.
 */
export function cleanText(raw: string, limit: number): string {
  return [...raw.replace(/\s+/g, ' ').trim()].slice(0, Math.max(0, limit)).join('').trim();
}

/** Restarts a one-shot CSS animation. */
function replay(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

export const textInput: PartFactory<TextInputPart> = (initial, ctx) => {
  let part = initial;
  /** The `value` last taken from the game. The same one again keeps what is being typed. */
  let given: string | undefined;
  /** What was sent, once a send has locked the part (no `repeat`). */
  let sent: string | null = null;
  /** The last text sent, so a lock from the game can show it as sent. */
  let lastSent: string | null = null;
  const recent: string[] = [];

  const field = h('textarea', {
    class: 'ppk-text__field',
    rows: 1,
    autocomplete: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'send',
    inputmode: 'text',
  });
  const left = h('span', { class: 'ppk-text__left', 'aria-hidden': 'true' });
  const box = h('label', { class: 'ppk-text__box' }, field, left);
  const mark = h('span', { class: 'ppk-text__mark', 'aria-hidden': 'true' });
  const shownText = h('span', { class: 'ppk-text__shown-text' });
  const shown = h('div', { class: 'ppk-text__shown' }, mark, shownText);
  const sendLabel = h('span', { class: 'ppk-btn__label' });
  const send = h(
    'button',
    { class: 'ppk-btn ppk-btn--primary ppk-text__send', type: 'button' },
    h('span', { class: 'ppk-btn__icon' }, icon('send')),
    sendLabel,
  );
  const trail = h('div', { class: 'ppk-text__trail' });
  const el = h('div', { class: 'ppk-text' }, h('div', { class: 'ppk-text__row' }, box, shown, send), trail);

  const locked = (): boolean => part.locked === true || sent !== null;

  /** Grows the field with its text, up to the few lines CSS allows. */
  const autosize = (): void => {
    field.style.height = '';
    const needed = field.scrollHeight;
    if (needed > 0) field.style.height = `${needed}px`;
  };

  /** Everything that follows from the text in the field. */
  const sync = (): void => {
    const limit = textLimit(part);
    const remaining = limit - field.value.length;
    const near = remaining <= Math.max(3, Math.ceil(limit * 0.2));
    left.textContent = near ? String(Math.max(0, remaining)) : '';
    left.hidden = !near;
    el.classList.toggle('is-full', remaining <= 0);
    // Off, not disabled: a tap on it still lands here, keeps the keyboard up, and shakes the field.
    const off = locked() || cleanText(field.value, limit) === '';
    send.classList.toggle('is-off', off);
    send.setAttribute('aria-disabled', String(off));
    autosize();
  };

  const renderTrail = (fresh: boolean): void => {
    trail.replaceChildren(
      ...recent.map((text, i) => h('span', { class: i === 0 && fresh ? 'ppk-text__sent is-new' : 'ppk-text__sent' }, text)),
    );
  };

  const render = (): void => {
    const limit = textLimit(part);
    field.maxLength = limit;
    field.placeholder = part.placeholder ?? '';
    field.setAttribute('aria-label', part.placeholder || part.submitLabel || 'Text');
    // A guess is a word or two: no capital to surprise anyone. Sentences start with one.
    field.setAttribute('autocapitalize', part.repeat ? 'off' : 'sentences');
    sendLabel.textContent = part.submitLabel ?? 'Send';
    el.classList.toggle('is-repeat', part.repeat === true);

    const isLocked = locked();
    el.classList.toggle('is-locked', isLocked);
    if (isLocked && document.activeElement === field) field.blur();
    // Disabled, so a locked field can never be focused and bring the keyboard up.
    field.disabled = isLocked;
    if (isLocked) {
      const text = sent ?? part.value ?? cleanText(field.value, limit);
      shownText.textContent = text;
      const done = text !== '' && (text === lastSent || Boolean(part.value));
      mark.replaceChildren(icon(done ? 'check' : 'lock'));
      mark.dataset.mark = done ? 'done' : 'locked';
    }
    sync();
  };

  /** Takes new props: the first, a patch, or the same screen sent again. */
  const take = (next: TextInputPart, first: boolean): void => {
    part = next;
    if (first || next.value !== given) {
      // The game set the text on purpose: show it, whatever was being typed.
      given = next.value;
      field.value = (next.value ?? '').replace(/[\r\n]+/g, ' ');
    }
    // A send locks the part only until the game says otherwise. A game that kept
    // the text sends it back `locked`; a screen sent again without that may mean
    // the send was lost to a dropped connection, so the field opens again with
    // the text still in it, ready to send.
    if (!first) sent = null;
    render();
  };

  const nudge = (): void => {
    replay(box, 'is-shaking');
    ctx.sfx('error');
  };

  const submit = (): void => {
    if (locked()) return;
    const text = cleanText(field.value, textLimit(part));
    if (!text) {
      nudge();
      return;
    }
    ctx.emit({ n: 'text', text });
    lastSent = text;
    ctx.vibrate(12);
    if (part.repeat) {
      ctx.sfx('whoosh');
      field.value = '';
      recent.unshift(text);
      recent.length = Math.min(recent.length, TRAIL);
      renderTrail(true);
      sync();
    } else {
      ctx.sfx('confirm');
      sent = text;
      render();
      replay(el, 'is-sent');
    }
  };

  // Enter can come as a line break rather than a key: a phone keyboard partway
  // through a word does that (Android). Either way it sends.
  const isBreak = (inputType: string | undefined): boolean => inputType === 'insertLineBreak' || inputType === 'insertParagraph';
  field.addEventListener('beforeinput', (event) => {
    if (isBreak(event.inputType) && event.cancelable) {
      event.preventDefault();
      submit();
      return;
    }
    // Typing past the limit: the field refuses it, and the count says why.
    const full = field.value.length >= field.maxLength && field.selectionStart === field.selectionEnd;
    if (full && event.inputType.startsWith('insert')) replay(left, 'is-bumped');
  });
  field.addEventListener('input', (event) => {
    // A pasted line break becomes a space, as it would on the way out anyway.
    if (/[\r\n]/.test(field.value)) {
      const at = field.selectionStart;
      field.value = field.value.replace(/[\r\n]+/g, ' ');
      if (typeof at === 'number') field.setSelectionRange(at, at);
    }
    sync();
    if (isBreak((event as InputEvent).inputType)) submit();
  });
  field.addEventListener('keydown', (event) => {
    // Keys typed here belong to the field, not to shortcuts further up the page.
    event.stopPropagation();
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  });

  // Pressing Send must not take focus from the field: a guessing box keeps its
  // keyboard up for the next guess, and the button stays where the thumb is.
  send.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (!send.classList.contains('is-off')) send.classList.add('is-pressed');
  });
  send.addEventListener('mousedown', (event) => event.preventDefault());
  const unpress = (): void => send.classList.remove('is-pressed');
  send.addEventListener('pointerup', unpress);
  send.addEventListener('pointercancel', unpress);
  send.addEventListener('pointerleave', unpress);
  send.addEventListener('click', () => submit());

  take(initial, true);
  return {
    el,
    update: (next) => take(next, false),
    // A field holds nothing that needs letting go; keeping its focus keeps the keyboard up.
    resize: autosize,
    destroy() {
      if (document.activeElement === field) field.blur();
    },
  };
};

/** Registers this part. Called once by the kit's index. */
export function registerText(): void {
  registerPart('text', textInput);
}

// Text input (PLAN 4.1, `TextInputPart` in shared/controller.ts): short text
// and a send button. Sketch & Guess guesses with it (`repeat`: it clears and
// stays open after each send); Doodle Telephone writes prompts and describes
// drawings with it (it locks after the send, showing what was sent).
//
// What the player is typing is theirs: a patch or the same screen sent again
// (a timer, a reconnect) never wipes it. Only a new `value` from the game does.
// After a send the part locks itself until the game answers; the game keeps it
// locked by patching `{ locked: true, value }` (which a reconnect then shows).
// The same screen sent again without `locked` reopens it, the text still in
// it: the platform sends every screen again when an answer may have been lost
// (at GO, after practising; when the host's link returns). A send that could
// not go at all (`emit` false) never locks: the field shakes and keeps the text.
//
// With `draft` the part also tells the game what is being typed, unsent: a
// `draft` event at most every DRAFT_MS while the words change (the latest
// always goes), and again when the screen comes again (the game may have lost
// it: a host refresh, the link back). Doodle Telephone counts the last draft
// as the words of a player whose time ran out before they pressed Send.
//
// Characters are counted as the host counts them, in code points, so an emoji
// is one; the limit never splits what reads as one character (an emoji with
// its joins and skin tone), it refuses the whole of it.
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

/** With `draft`, what is typed goes to the game at most this often, ms; the latest always goes. */
export const DRAFT_MS = 400;

/** Most characters the part lets through: its own limit, never above the platform's. */
export function textLimit(part: Pick<TextInputPart, 'maxLength'>): number {
  const n = Math.floor(Number(part.maxLength));
  return Number.isFinite(n) ? Math.max(0, Math.min(n, MAX_TEXT_INPUT_LENGTH)) : MAX_TEXT_INPUT_LENGTH;
}

/** Characters as the host counts them: code points, so 😀 is one. */
export function countChars(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

const graphemes: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/**
 * `text` cut to at most `limit` characters, never inside what reads as one (an
 * emoji with its joins and skin tone): that is left out whole.
 */
export function cutChars(text: string, limit: number): string {
  if (countChars(text) <= limit) return text;
  const pieces = graphemes ? Array.from(graphemes.segment(text), (s) => s.segment) : [...text];
  let out = '';
  let n = 0;
  for (const piece of pieces) {
    const size = countChars(piece);
    if (n + size > limit) break;
    out += piece;
    n += size;
  }
  return out;
}

/**
 * What a send carries: runs of spaces and line breaks made one space, trimmed,
 * and cut to the limit in characters, the same way the host tidies it.
 */
export function cleanText(raw: string, limit: number): string {
  return cutChars(raw.replace(/\s+/g, ' ').trim(), Math.max(0, limit)).trim();
}

/** Restarts a one-shot CSS animation. */
function replay(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** The second UTF-16 half of a character: a cut just before it would break the character. */
const isLowHalf = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

export const textInput: PartFactory<TextInputPart> = (initial, ctx) => {
  let part = initial;
  /** The `value` last taken from the game. The same one again keeps what is being typed. */
  let given: string | undefined;
  /** What was sent, once a send has locked the part (no `repeat`). */
  let sent: string | null = null;
  /** The last text that went, so a lock from the game can show it as sent. */
  let lastSent: string | null = null;
  const recent: string[] = [];
  /** The field's text as last let through, to tell what an edit added. */
  let kept = '';
  /** An input method is building a character: leave the field alone until it is done. */
  let composing = false;
  /** `draft`: the words the game was last told (null: not known to have them), and the report waiting to go. */
  let drafted: string | null = null;
  let draftTimer: ReturnType<typeof setTimeout> | null = null;

  const field = h('textarea', {
    class: 'ppk-text__field',
    rows: 1,
    dir: 'auto',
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
  // `auto`: Arabic or Hebrew reads from the right, the mark on that side too.
  const shown = h('div', { class: 'ppk-text__shown', dir: 'auto' }, mark, shownText);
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

  /** Sets the field's text from here (not typed): nothing to check against the limit. */
  const setField = (text: string): void => {
    field.value = text;
    kept = text;
  };

  /**
   * Keeps the field within the limit after an edit: what was there stays, and
   * of what the edit added only whole characters that fit. True when it cut.
   */
  const fit = (): boolean => {
    const limit = textLimit(part);
    const value = field.value;
    if (countChars(value) <= limit) {
      kept = value;
      return false;
    }
    const old = kept;
    let start = 0;
    while (start < old.length && start < value.length && old[start] === value[start]) start += 1;
    if (start > 0 && start < value.length && isLowHalf(value.charCodeAt(start))) start -= 1;
    let end = 0;
    while (end < old.length - start && end < value.length - start && old[old.length - 1 - end] === value[value.length - 1 - end]) end += 1;
    if (end > 0 && isLowHalf(value.charCodeAt(value.length - end))) end -= 1;
    const head = value.slice(0, start);
    const tail = value.slice(value.length - end);
    const room = limit - countChars(head) - countChars(tail);
    const added = cutChars(value.slice(start, value.length - end), Math.max(0, room));
    field.value = head + added + tail;
    const at = head.length + added.length;
    field.setSelectionRange(at, at);
    kept = field.value;
    return true;
  };

  /** Everything that follows from the text in the field. */
  const sync = (): void => {
    const limit = textLimit(part);
    const remaining = limit - countChars(field.value);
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

  let trailShows = '';
  /** The last few guesses. Locked, the one shown as sent is left out of them. */
  const renderTrail = (fresh: boolean): void => {
    const skip = locked() && recent.length > 0 && shownText.textContent === recent[0];
    const list = skip ? recent.slice(1) : recent;
    const key = list.join('\n');
    if (key === trailShows && !fresh) return;
    trailShows = key;
    trail.replaceChildren(
      ...list.map((text, i) => h('span', { class: i === 0 && fresh ? 'ppk-text__sent is-new' : 'ppk-text__sent', dir: 'auto' }, text)),
    );
  };

  const render = (): void => {
    const limit = textLimit(part);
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
      // A guessing box clears after each send: its last guess is what it shows.
      const typed = cleanText(field.value, limit);
      const text = sent ?? part.value ?? (part.repeat ? (lastSent ?? typed) : typed);
      shownText.textContent = text;
      const done = text !== '' && (text === lastSent || Boolean(part.value));
      mark.replaceChildren(icon(done ? 'check' : 'lock'));
      mark.dataset.mark = done ? 'done' : 'locked';
    }
    renderTrail(false);
    sync();
  };

  /** Tells the game the words so far (`draft`), unless it has them already. */
  const sendDraft = (): void => {
    draftTimer = null;
    if (part.draft !== true || locked()) return;
    const text = cleanText(field.value, textLimit(part));
    if (text === drafted) return;
    // Not gone (the link is down): told again with the next change, or when the screen comes again.
    if (ctx.emit({ n: 'draft', text }) !== false) drafted = text;
  };

  /** A draft goes within DRAFT_MS of a change, however fast the typing. */
  const draftSoon = (): void => {
    if (part.draft !== true || locked() || draftTimer !== null) return;
    draftTimer = setTimeout(sendDraft, DRAFT_MS);
  };

  /** Takes new props: the first, a patch, or the same screen sent again. */
  const take = (next: TextInputPart, first: boolean): void => {
    part = next;
    if (first || next.value !== given) {
      // The game set the text on purpose: show it, whatever was being typed.
      given = next.value;
      setField((next.value ?? '').replace(/[\r\n]+/g, ' '));
    }
    // A send locks the part only until the game says otherwise. A game that kept
    // the text sends it back `locked`; the same screen again without that means
    // the send did not count (practice before GO, or the host away), so the
    // field opens again with the text still in it, ready to send.
    if (!first) sent = null;
    render();
    // Sent again, the screen may be going to a game that lost the draft: tell it again.
    if (!first && part.draft === true && field.value.trim() !== '') {
      drafted = null;
      draftSoon();
    }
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
    // Taken as sent before it goes: the game's answer can come back at once (a
    // right guess closing the box) and must find it.
    const raw = field.value;
    const before = { lastSent, recent: [...recent] };
    lastSent = text;
    if (part.repeat) {
      setField('');
      recent.unshift(text);
      recent.length = Math.min(recent.length, TRAIL);
    } else {
      sent = text;
    }
    if (ctx.emit({ n: 'text', text }) === false) {
      // It could not go (the phone's link is down): nothing shows as sent, and
      // the text stays for another try.
      lastSent = before.lastSent;
      recent.splice(0, recent.length, ...before.recent);
      sent = null;
      setField(raw);
      render();
      nudge();
      ctx.vibrate([40, 50, 40]);
      return;
    }
    ctx.vibrate(12);
    if (part.repeat) {
      ctx.sfx('whoosh');
      renderTrail(!locked());
      sync();
    } else {
      ctx.sfx('confirm');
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
    // Typing past the limit: refused, and the count says why.
    const full = countChars(field.value) >= textLimit(part) && field.selectionStart === field.selectionEnd;
    if (full && event.inputType.startsWith('insert') && event.inputType !== 'insertCompositionText' && event.cancelable) {
      event.preventDefault();
      replay(left, 'is-bumped');
    }
  });
  field.addEventListener('compositionstart', () => {
    composing = true;
  });
  field.addEventListener('compositionend', () => {
    composing = false;
    if (fit()) replay(left, 'is-bumped');
    sync();
    draftSoon();
  });
  field.addEventListener('input', (event) => {
    // A pasted line break becomes a space, as it would on the way out anyway.
    if (/[\r\n]/.test(field.value)) {
      const at = field.selectionStart;
      field.value = field.value.replace(/[\r\n]+/g, ' ');
      if (typeof at === 'number') field.setSelectionRange(at, at);
    }
    if (!composing && !(event as InputEvent).isComposing && fit()) replay(left, 'is-bumped');
    sync();
    if (isBreak((event as InputEvent).inputType)) submit();
    else draftSoon();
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
      if (draftTimer !== null) clearTimeout(draftTimer);
      draftTimer = null;
      if (document.activeElement === field) field.blur();
    },
  };
};

/** Registers this part. Called once by the kit's index. */
export function registerText(): void {
  registerPart('text', textInput);
}

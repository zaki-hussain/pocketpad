// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomAvatar } from '../../shared/avatar.ts';
import type { ControllerScreen, FormScreen, PartEvent, PartId, TextInputPart } from '../../shared/controller.ts';
import { MAX_TEXT_INPUT_LENGTH } from '../../shared/limits.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { createControllerRuntime } from '../../client/src/controller-kit/index.ts';
import type { Box, ControllerClient, ControllerRuntime, ControllerRuntimeOptions } from '../../client/src/controller-kit/index.ts';
import { KEYBOARD_MIN_LEFT, KEYBOARD_MIN_SQUEEZE, keyboardCut, keyboardSqueezed } from '../../client/src/controller-kit/geometry.ts';
import { DRAFT_MS, cleanText, countChars, cutChars, textLimit } from '../../client/src/controller-kit/text.ts';
import { Store } from '../../client/src/net/clients.ts';

// ---------------------------------------------------------------------------
// A fake client, page and visual viewport
// ---------------------------------------------------------------------------

type Viewport = NonNullable<ControllerRuntimeOptions['viewport']>;

/** Stands in for `window.visualViewport`: `keyboard()` shrinks and pans it. */
class FakeViewport implements Viewport {
  offsetTop = 0;
  height: number;
  private listeners: Array<[string, () => void]> = [];
  private readonly page: { width: number; height: number };
  constructor(page: { width: number; height: number }) {
    this.page = page;
    this.height = page.height;
  }
  addEventListener(type: 'resize' | 'scroll', listener: () => void): void {
    this.listeners.push([type, listener]);
  }
  removeEventListener(type: 'resize' | 'scroll', listener: () => void): void {
    this.listeners = this.listeners.filter(([t, l]) => t !== type || l !== listener);
  }
  /** The keyboard covers `px` at the bottom; the browser panned the view down by `pan`. */
  keyboard(px: number, pan = 0): void {
    this.height = this.page.height - px;
    this.offsetTop = pan;
    for (const [type, listener] of [...this.listeners]) if (type === 'resize') listener();
    for (const [type, listener] of [...this.listeners]) if (type === 'scroll') listener();
  }
  get count(): number {
    return this.listeners.length;
  }
}

const PHONE = { width: 390, height: 844 };

function player(id: string, name: string): PlayerPublic {
  return {
    id,
    name,
    avatar: randomAvatar('sky', () => 0.3),
    connected: true,
    session: 1,
    score: 7,
    wins: 0,
    joinOrder: 0,
    ready: false,
    spectating: false,
  };
}

interface Harness {
  runtime: ControllerRuntime;
  mount: HTMLElement;
  /** The page the controller fills: shrink it for a keyboard that resizes the page. */
  page: { width: number; height: number };
  viewport: FakeViewport;
  host(payload: HostToPhone): void;
  events: Array<[PartId, PartEvent, number]>;
  sounds: string[];
  buzzes: Array<number | number[]>;
  /** Whether the phone's link takes events: false, as with the link down. */
  online: boolean;
  /** The game answering an event at once, before the send returns (as the kit demo does). */
  answer: ((partId: PartId, event: PartEvent) => void) | null;
}

let open: Harness[] = [];

function start(): Harness {
  const listeners = new Set<(payload: HostToPhone) => void>();
  const room = new Store<RoomSnapshot | null>({
    code: '123456',
    phase: 'playing',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [player('p0', 'Sam')],
    now: 0,
  } as RoomSnapshot);
  const mount = document.createElement('div');
  document.body.append(mount);
  const page = { ...PHONE };
  const out: Harness = {
    runtime: undefined as unknown as ControllerRuntime,
    mount,
    page,
    viewport: new FakeViewport(page),
    host: (payload) => {
      // Through JSON, as on the wire.
      const copy = JSON.parse(JSON.stringify(payload)) as HostToPhone;
      for (const listener of [...listeners]) listener(copy);
    },
    events: [],
    sounds: [],
    buzzes: [],
    online: true,
    answer: null,
  };
  const client: ControllerClient = {
    onHostMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sendEvent(partId, event, rev) {
      if (!out.online) return false;
      out.events.push([partId, event, rev]);
      out.answer?.(partId, event);
      return true;
    },
    inputs: { set() {}, release() {}, releaseAll() {}, resync() {} },
    serverNow: () => 1_000_000,
    me: () => room.get()?.players[0] ?? null,
    room,
  };
  /** The controller's box: the phone, less whatever the keyboard fit cut off. */
  const fitted = (): Box => {
    const root = mount.querySelector<HTMLElement>('.ppk');
    const top = Number.parseFloat(root?.style.top ?? '') || 0;
    const bottom = Number.parseFloat(root?.style.bottom ?? '') || 0;
    return { x: 0, y: top, width: page.width, height: page.height - top - bottom };
  };
  out.runtime = createControllerRuntime({
    mount,
    client,
    audio: { sfx: (name) => out.sounds.push(name) },
    measure: fitted,
    boxOf: (el) => (el === mount ? { x: 0, y: 0, ...page } : { x: 0, y: 0, width: 0, height: 0 }),
    vibrate: (pattern) => out.buzzes.push(pattern),
    viewport: out.viewport,
  });
  open.push(out);
  return out;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
});

afterEach(() => {
  for (const h of open) {
    h.runtime.dispose();
    h.mount.remove();
  }
  open = [];
  vi.useRealTimers();
});

function form(content: Partial<TextInputPart> = {}, extra: Partial<FormScreen> = {}): ControllerScreen {
  return {
    template: 'form',
    prompt: { text: 'Guess', icon: 'pencil' },
    timer: { type: 'timer', id: 't', endsAt: 1_030_000, durationMs: 60_000 },
    content: { type: 'text', id: 'guess', maxLength: 24, ...content },
    ...extra,
  };
}

const q = <E extends Element = HTMLElement>(h: Harness, selector: string): E => {
  const el = h.mount.querySelector<E>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
};
const field = (h: Harness): HTMLTextAreaElement => q<HTMLTextAreaElement>(h, '.ppk-text__field');
const sendButton = (h: Harness): HTMLButtonElement => q<HTMLButtonElement>(h, '.ppk-text__send');
const part = (h: Harness): HTMLElement => q(h, '.ppk-text');

/** The player types: the field's text becomes `text`. */
function type(h: Harness, text: string, init: InputEventInit = {}): void {
  const f = field(h);
  f.value = text;
  f.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', ...init }));
}

function enter(h: Harness, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init });
  field(h).dispatchEvent(event);
  return event;
}

const texts = (h: Harness): string[] => h.events.filter(([, e]) => e.n === 'text').map(([, e]) => (e as { text: string }).text);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

describe('text helpers', () => {
  it('limits to the part, and never past the platform', () => {
    expect(textLimit({ maxLength: 24 })).toBe(24);
    expect(textLimit({ maxLength: 500 })).toBe(MAX_TEXT_INPUT_LENGTH);
    expect(textLimit({ maxLength: 12.7 })).toBe(12);
    expect(textLimit({ maxLength: -3 })).toBe(0);
    expect(textLimit({ maxLength: Number.NaN })).toBe(MAX_TEXT_INPUT_LENGTH);
  });

  it('counts characters as the host does, an emoji as one, and never cuts one in half', () => {
    expect(countChars('😀😀😀')).toBe(3);
    expect(countChars('abc')).toBe(3);
    const family = '👨‍👩‍👧';
    expect(countChars(family)).toBe(5);
    expect(cutChars(`ab${family}cd`, 6)).toBe('ab');
    expect(cutChars(`ab${family}cd`, 7)).toBe(`ab${family}`);
    expect(cutChars('ab👍🏽👍🏽', 5)).toBe('ab👍🏽');
    expect(cutChars('short', 10)).toBe('short');
    expect(cleanText(`  ${family}  ${family} `, 8)).toBe(family);
  });

  it('tidies a send the way the host does: one space, trimmed, cut by characters', () => {
    expect(cleanText('  big   red\n\tdog  ', 24)).toBe('big red dog');
    expect(cleanText('   ', 24)).toBe('');
    expect(cleanText('abcdef', 4)).toBe('abcd');
    // Cut by characters, not by UTF-16 units: an emoji is never split.
    expect(cleanText('😀😀😀😀', 3)).toBe('😀😀😀');
    // A cut that ends on a space is trimmed again.
    expect(cleanText('abc def', 4)).toBe('abc');
  });
});

// ---------------------------------------------------------------------------
// The part
// ---------------------------------------------------------------------------

describe('text input', () => {
  it('draws a field and a send button, with nothing on the keyboard to surprise a guess', () => {
    const h = start();
    h.host(['s', form({ placeholder: 'Your guess', repeat: true }), 1]);
    expect(h.mount.querySelector('.ppk-missing')).toBeNull();
    const f = field(h);
    expect(f.tagName).toBe('TEXTAREA');
    expect(f.placeholder).toBe('Your guess');
    expect(f.getAttribute('autocomplete')).toBe('off');
    expect(f.getAttribute('autocorrect')).toBe('off');
    expect(f.getAttribute('spellcheck')).toBe('false');
    expect(f.getAttribute('autocapitalize')).toBe('off');
    expect(f.getAttribute('enterkeyhint')).toBe('send');
    expect(sendButton(h).textContent).toBe('Send');
    // Empty: nothing to send yet.
    expect(sendButton(h).getAttribute('aria-disabled')).toBe('true');
  });

  it('starts a written sentence with a capital, labels its button and drops a removed placeholder', () => {
    const h = start();
    h.host(['s', form({ placeholder: 'A cat on a bike', submitLabel: 'Done' }), 1]);
    expect(field(h).getAttribute('autocapitalize')).toBe('sentences');
    expect(sendButton(h).textContent).toBe('Done');
    h.host(['p', 'guess', { placeholder: null, submitLabel: null }, 1]);
    expect(field(h).placeholder).toBe('');
    expect(sendButton(h).textContent).toBe('Send');
  });

  it('holds the field to maxLength, and never past the platform limit', () => {
    const h = start();
    h.host(['s', form({ maxLength: 5 }), 1]);
    type(h, 'abcdefg');
    expect(field(h).value).toBe('abcde');
    expect(q(h, '.ppk-text__left').classList.contains('is-bumped')).toBe(true);
    h.host(['p', 'guess', { maxLength: 999 }, 1]);
    type(h, 'x'.repeat(300));
    expect(field(h).value).toBe('x'.repeat(MAX_TEXT_INPUT_LENGTH));
  });

  it('counts the limit in characters, as the host does: an emoji is one', () => {
    const h = start();
    h.host(['s', form({ maxLength: 24 }), 1]);
    type(h, '😀'.repeat(12));
    expect(field(h).value).toBe('😀'.repeat(12));
    expect(part(h).classList.contains('is-full')).toBe(false);
    type(h, '😀'.repeat(25));
    expect(field(h).value).toBe('😀'.repeat(24));
    expect(q(h, '.ppk-text__left').textContent).toBe('0');
    expect(part(h).classList.contains('is-full')).toBe(true);
    sendButton(h).click();
    expect(texts(h)).toEqual(['😀'.repeat(24)]);
  });

  it('refuses a whole emoji at the limit rather than half of one', () => {
    const h = start();
    const family = '👨‍👩‍👧'; // five characters that read as one
    h.host(['s', form({ maxLength: 6 }), 1]);
    type(h, 'ab');
    type(h, `ab${family}`);
    expect(field(h).value).toBe('ab');
    type(h, 'ab👍🏽');
    expect(field(h).value).toBe('ab👍🏽');
    type(h, 'ab👍🏽👍🏽👍🏽');
    expect(field(h).value).toBe('ab👍🏽👍🏽');
    // Swapping the last emoji for others: what fits goes in, nothing is split.
    type(h, 'ab👍🏽😃😃😃');
    expect(field(h).value).toBe('ab👍🏽😃😃');
    expect(countChars(field(h).value)).toBe(6);
  });

  it('keeps what was there when an edit in the middle goes past the limit', () => {
    const h = start();
    h.host(['s', form({ maxLength: 5 }), 1]);
    type(h, 'abcd');
    type(h, 'abXYZcd');
    expect(field(h).value).toBe('abXcd');
    expect(field(h).selectionStart).toBe(3);
  });

  it('leaves an input method alone while it builds a character, and holds the limit when it is done', () => {
    const h = start();
    h.host(['s', form({ maxLength: 3 }), 1]);
    const f = field(h);
    f.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(h, 'abcd', { isComposing: true, inputType: 'insertCompositionText' });
    expect(f.value).toBe('abcd');
    f.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(f.value).toBe('abc');
  });

  it('refuses a key at the limit before it lands', () => {
    const h = start();
    h.host(['s', form({ maxLength: 3 }), 1]);
    type(h, 'abc');
    const f = field(h);
    f.setSelectionRange(3, 3);
    const key = new InputEvent('beforeinput', { inputType: 'insertText', data: 'd', bubbles: true, cancelable: true });
    f.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    // Replacing a selection is not adding: it goes ahead.
    f.setSelectionRange(0, 3);
    const swap = new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true, cancelable: true });
    f.dispatchEvent(swap);
    expect(swap.defaultPrevented).toBe(false);
  });

  it('writes right to left when the text does: field, sent box and guesses', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    expect(field(h).getAttribute('dir')).toBe('auto');
    expect(q(h, '.ppk-text__shown').getAttribute('dir')).toBe('auto');
    type(h, 'مرحبا!');
    enter(h);
    expect(q(h, '.ppk-text__sent').getAttribute('dir')).toBe('auto');
    expect(q(h, '.ppk-text__sent').textContent).toBe('مرحبا!');
  });

  it('shows the characters left only near the limit, and marks the limit', () => {
    const h = start();
    h.host(['s', form({ maxLength: 20 }), 1]);
    const left = q(h, '.ppk-text__left');
    type(h, 'a house');
    expect(left.hidden).toBe(true);
    type(h, 'a house with a doo');
    expect(left.hidden).toBe(false);
    expect(left.textContent).toBe('2');
    expect(part(h).classList.contains('is-full')).toBe(false);
    type(h, 'a house with a door!');
    expect(left.textContent).toBe('0');
    expect(part(h).classList.contains('is-full')).toBe(true);
  });

  it('sends the trimmed text with tidy spaces, tagged with the revision on show', () => {
    const h = start();
    h.host(['s', form(), 3]);
    type(h, '   big   red dog  ');
    expect(sendButton(h).getAttribute('aria-disabled')).toBe('false');
    sendButton(h).click();
    expect(h.events).toEqual([['guess', { n: 'text', text: 'big red dog' }, 3]]);
    expect(h.sounds).toContain('confirm');
  });

  it('never sends an empty text: Send is off, and it or Enter shakes the field', () => {
    const h = start();
    h.host(['s', form(), 1]);
    field(h).focus();
    type(h, '    ');
    expect(sendButton(h).classList.contains('is-off')).toBe(true);
    enter(h);
    expect(q(h, '.ppk-text__box').classList.contains('is-shaking')).toBe(true);
    q(h, '.ppk-text__box').classList.remove('is-shaking');
    const down = new Event('pointerdown', { bubbles: true, cancelable: true });
    sendButton(h).dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(sendButton(h).classList.contains('is-pressed')).toBe(false);
    sendButton(h).click();
    expect(q(h, '.ppk-text__box').classList.contains('is-shaking')).toBe(true);
    expect(texts(h)).toEqual([]);
    expect(h.sounds).toContain('error');
    // The keyboard stays up for another go.
    expect(document.activeElement).toBe(field(h));
  });

  it('sends on Enter, without a line break, but not while an input method is composing', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    type(h, 'にほん');
    const composing = enter(h, { isComposing: true });
    expect(composing.defaultPrevented).toBe(false);
    expect(texts(h)).toEqual([]);
    const plain = enter(h);
    expect(plain.defaultPrevented).toBe(true);
    expect(texts(h)).toEqual(['にほん']);
  });

  it('sends when Enter comes as a line break rather than a key, as phone keyboards can', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    type(h, 'cat');
    const early = new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true });
    field(h).dispatchEvent(early);
    expect(early.defaultPrevented).toBe(true);
    expect(texts(h)).toEqual(['cat']);
    // Too late to stop: the break went in, so it is taken out and the text sent.
    const f = field(h);
    f.value = 'dog\n';
    f.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', bubbles: true }));
    expect(texts(h)).toEqual(['cat', 'dog']);
    expect(f.value).toBe('');
  });

  it('keeps typed keys from shortcuts further up the page', () => {
    const h = start();
    h.host(['s', form(), 1]);
    const heard: string[] = [];
    const listener = (event: KeyboardEvent): void => void heard.push(event.key);
    window.addEventListener('keydown', listener);
    field(h).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    window.removeEventListener('keydown', listener);
    expect(heard).toEqual([]);
  });

  it('turns a pasted line break into a space', () => {
    const h = start();
    h.host(['s', form(), 1]);
    type(h, 'big\nred dog');
    expect(field(h).value).toBe('big red dog');
  });

  it('cuts a text longer than the limit to it, by characters', () => {
    const h = start();
    // A value can be longer than the field allows; what is sent never is.
    h.host(['s', form({ maxLength: 3, value: '😀😀😀😀😀' }), 1]);
    sendButton(h).click();
    expect(texts(h)).toEqual(['😀😀😀']);
  });

  it('locks after a send: shows what was sent, and takes no more', () => {
    const h = start();
    h.host(['s', form({ submitLabel: 'Done' }), 1]);
    field(h).focus();
    type(h, 'A cat on a bike');
    enter(h);
    expect(texts(h)).toEqual(['A cat on a bike']);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('A cat on a bike');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
    expect(field(h).disabled).toBe(true);
    // The keyboard goes: the field let go of its focus.
    expect(document.activeElement).not.toBe(field(h));
    enter(h);
    sendButton(h).click();
    expect(texts(h)).toEqual(['A cat on a bike']);
  });

  it('with repeat, clears and stays open after each send, showing the last few', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    field(h).focus();
    for (const guess of ['cat', 'dog', 'mouse', 'house']) {
      type(h, guess);
      enter(h);
    }
    expect(texts(h)).toEqual(['cat', 'dog', 'mouse', 'house']);
    expect(field(h).value).toBe('');
    expect(part(h).classList.contains('is-locked')).toBe(false);
    expect(document.activeElement).toBe(field(h));
    const trail = [...h.mount.querySelectorAll('.ppk-text__sent')].map((el) => el.textContent);
    expect(trail).toEqual(['house', 'mouse', 'dog']);
    expect(h.sounds).toContain('whoosh');
  });

  it('shows nothing as sent when the send could not go: the text stays, with the error cue', () => {
    const h = start();
    h.host(['s', form({ submitLabel: 'Done' }), 1]);
    field(h).focus();
    type(h, 'A cat on a bike');
    h.online = false;
    sendButton(h).click();
    expect(texts(h)).toEqual([]);
    expect(part(h).classList.contains('is-locked')).toBe(false);
    expect(part(h).classList.contains('is-sent')).toBe(false);
    expect(field(h).value).toBe('A cat on a bike');
    expect(field(h).disabled).toBe(false);
    expect(document.activeElement).toBe(field(h));
    expect(q(h, '.ppk-text__box').classList.contains('is-shaking')).toBe(true);
    expect(h.sounds).toEqual(['error']);
    expect(h.buzzes).toHaveLength(1);
    // The link is back: the same text goes.
    h.online = true;
    enter(h);
    expect(texts(h)).toEqual(['A cat on a bike']);
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
  });

  it('adds nothing to a guessing box when a guess could not go', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    type(h, 'cat');
    enter(h);
    h.online = false;
    type(h, 'house');
    enter(h);
    expect(field(h).value).toBe('house');
    expect([...h.mount.querySelectorAll('.ppk-text__sent')].map((el) => el.textContent)).toEqual(['cat']);
    expect(h.sounds).toEqual(['whoosh', 'error']);
  });

  it('keeps the focus in the field when Send is pressed, so a guessing keyboard stays up', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    field(h).focus();
    type(h, 'cat');
    const down = new Event('pointerdown', { bubbles: true, cancelable: true });
    const mouse = new Event('mousedown', { bubbles: true, cancelable: true });
    sendButton(h).dispatchEvent(down);
    sendButton(h).dispatchEvent(mouse);
    expect(down.defaultPrevented).toBe(true);
    expect(mouse.defaultPrevented).toBe(true);
    sendButton(h).click();
    expect(texts(h)).toEqual(['cat']);
    expect(document.activeElement).toBe(field(h));
  });

  it('keeps what is being typed through a patch and the same screen sent again', () => {
    const h = start();
    const screen = form({ placeholder: 'Your guess', repeat: true });
    h.host(['s', screen, 1]);
    const f = field(h);
    f.focus();
    type(h, 'hors');
    // A timer patch, and a patch to the part itself.
    h.host(['p', 't', { endsAt: 1_020_000 }, 1]);
    h.host(['p', 'guess', { placeholder: 'Again' }, 1]);
    // The same screen again: same revision, then a new one (a reconnect).
    h.host(['s', screen, 1]);
    h.host(['s', screen, 2]);
    expect(field(h)).toBe(f);
    expect(f.value).toBe('hors');
    expect(document.activeElement).toBe(f);
    // And what is sent carries the new revision.
    type(h, 'horse');
    enter(h);
    expect(h.events).toEqual([['guess', { n: 'text', text: 'horse' }, 2]]);
  });

  it('stays locked when the game keeps the text, through patches and the same screen again', () => {
    const h = start();
    h.host(['s', form(), 1]);
    type(h, 'A cat');
    enter(h);
    // What a game does with a text it has kept.
    h.host(['p', 'guess', { locked: true, value: 'A cat' }, 1]);
    const kept = form({ locked: true, value: 'A cat' });
    h.host(['s', kept, 2]);
    h.host(['p', 't', { pausedLeftMs: 9000 }, 2]);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('A cat');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
    enter(h);
    expect(texts(h)).toEqual(['A cat']);
  });

  it('opens again with the text still in it when the screen comes back unlocked: the send may have been lost', () => {
    const h = start();
    const screen = form();
    h.host(['s', screen, 1]);
    const before = field(h);
    type(h, 'A cat');
    enter(h);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
    // Practice before GO, or the host away: the game never had the text, and
    // the platform sends the same screen again, unlocked.
    h.host(['s', screen, 2]);
    // The same part, updated in place (the runtime's same-layout path), not a new one.
    expect(field(h)).toBe(before);
    expect(part(h).classList.contains('is-locked')).toBe(false);
    expect(field(h).disabled).toBe(false);
    expect(field(h).value).toBe('A cat');
    expect(sendButton(h).classList.contains('is-off')).toBe(false);
    enter(h);
    expect(h.events.map(([, e, rev]) => [e.n, rev])).toEqual([
      ['text', 1],
      ['text', 2],
    ]);
  });

  it('replaces what is typed only when value changes on purpose', () => {
    const h = start();
    h.host(['s', form({ value: 'a dog' }), 1]);
    expect(field(h).value).toBe('a dog');
    type(h, 'a dog on a log');
    // The same value again (a re-send) leaves the typing alone.
    h.host(['s', form({ value: 'a dog' }), 2]);
    expect(field(h).value).toBe('a dog on a log');
    // A new value replaces it.
    h.host(['p', 'guess', { value: 'a frog' }, 2]);
    expect(field(h).value).toBe('a frog');
    // Taking the value away clears the field.
    h.host(['p', 'guess', { value: null }, 2]);
    expect(field(h).value).toBe('');
  });

  it('shows value and locked: the text, and no field', () => {
    const h = start();
    h.host(['s', form({ value: 'A cat riding a bike', locked: true }), 1]);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('A cat riding a bike');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
    expect(field(h).disabled).toBe(true);
    type(h, 'something else');
    enter(h);
    expect(texts(h)).toEqual([]);
  });

  it('shows a lock when locked with nothing sent', () => {
    const h = start();
    h.host(['s', form(), 1]);
    type(h, 'half a gue');
    h.host(['p', 'guess', { locked: true }, 1]);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    // What was typed stays on show, but it was never sent.
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('half a gue');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('locked');
    expect(texts(h)).toEqual([]);
  });

  it('a guessing box locked without a value shows the last guess as sent, and the guesses before it', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    for (const guess of ['cat', 'mouse', 'house']) {
      type(h, guess);
      enter(h);
    }
    type(h, 'ho');
    // Guessed right: the game closes the box.
    h.host(['p', 'guess', { locked: true }, 1]);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('house');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
    expect([...h.mount.querySelectorAll('.ppk-text__sent')].map((el) => el.textContent)).toEqual(['mouse', 'cat']);
    // Open again (the next turn): every guess is back in the trail.
    h.host(['p', 'guess', { locked: false }, 1]);
    expect([...h.mount.querySelectorAll('.ppk-text__sent')].map((el) => el.textContent)).toEqual(['house', 'mouse', 'cat']);
    expect(field(h).value).toBe('ho');
  });

  it('takes an answer that comes back before the send returns: the right guess closes the box', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    h.answer = (partId, event) => {
      if (event.n === 'text' && event.text === 'house') h.host(['p', partId, { locked: true }, 1]);
    };
    type(h, 'cat');
    enter(h);
    type(h, 'house');
    enter(h);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('house');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
    expect([...h.mount.querySelectorAll('.ppk-text__sent')].map((el) => el.textContent)).toEqual(['cat']);
  });

  it('takes a lock that comes back before the send returns, with its value', () => {
    const h = start();
    h.host(['s', form(), 1]);
    h.answer = (partId, event) => {
      if (event.n === 'text') h.host(['p', partId, { locked: true, value: event.text }, 1]);
    };
    type(h, 'A red door');
    enter(h);
    expect(part(h).classList.contains('is-locked')).toBe(true);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('A red door');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
    expect(field(h).disabled).toBe(true);
  });

  it('a guessing box locked before any guess shows a lock and nothing as sent', () => {
    const h = start();
    h.host(['s', form({ repeat: true }), 1]);
    h.host(['p', 'guess', { locked: true }, 1]);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('locked');
    expect(h.mount.querySelectorAll('.ppk-text__sent')).toHaveLength(0);
  });

  it('shows a text the game locked after its send as sent, value or not', () => {
    const h = start();
    h.host(['s', form(), 1]);
    type(h, 'a red door');
    enter(h);
    h.host(['p', 'guess', { locked: true }, 1]);
    expect(q(h, '.ppk-text__shown-text').textContent).toBe('a red door');
    expect(q(h, '.ppk-text__mark').dataset.mark).toBe('done');
  });

  it('opens again when the game unlocks it', () => {
    const h = start();
    h.host(['s', form(), 1]);
    type(h, 'first try');
    enter(h);
    h.host(['p', 'guess', { locked: true, value: 'first try' }, 1]);
    h.host(['p', 'guess', { locked: false }, 1]);
    expect(part(h).classList.contains('is-locked')).toBe(false);
    expect(field(h).disabled).toBe(false);
    expect(field(h).value).toBe('first try');
    type(h, 'second try');
    enter(h);
    expect(texts(h)).toEqual(['first try', 'second try']);
  });

  it('comes back after a reconnect as the game left it: a fresh runtime shows value and locked', () => {
    const before = start();
    before.host(['s', form({ submitLabel: 'Done' }), 1]);
    type(before, 'A cat riding a bike');
    enter(before);
    // The game kept the text: that is what the host sends a returning phone.
    const kept = form({ submitLabel: 'Done', value: texts(before)[0], locked: true });

    const after = start();
    after.host(['s', kept, 5]);
    expect(part(after).classList.contains('is-locked')).toBe(true);
    expect(q(after, '.ppk-text__shown-text').textContent).toBe('A cat riding a bike');
    expect(field(after).disabled).toBe(true);

    // An open box with a value comes back with it, ready to edit.
    const open = start();
    open.host(['s', form({ value: 'a half-written guess' }), 6]);
    expect(part(open).classList.contains('is-locked')).toBe(false);
    expect(field(open).value).toBe('a half-written guess');
  });

  it('lets go of the field when its screen goes away', () => {
    const h = start();
    h.host(['s', form(), 1]);
    field(h).focus();
    expect(document.activeElement).toBe(field(h));
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st', title: 'Got it' } }, 2]);
    expect(h.mount.querySelector('.ppk-text')).toBeNull();
    expect(document.activeElement === null || document.activeElement === document.body).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The on-screen keyboard
// ---------------------------------------------------------------------------

describe('keyboardCut', () => {
  const phone = { x: 0, y: 0, width: 390, height: 844 };

  it('cuts nothing while the box is all in view', () => {
    expect(keyboardCut(phone, { y: 0, height: 844 })).toEqual({ top: 0, bottom: 0 });
    expect(keyboardCut({ x: 0, y: 100, width: 390, height: 600 }, { y: 0, height: 844 })).toEqual({ top: 0, bottom: 0 });
  });

  it('cuts the bottom the keyboard covers', () => {
    expect(keyboardCut(phone, { y: 0, height: 508 })).toEqual({ top: 0, bottom: 336 });
    // A box that starts lower on the page (a bar above the controller).
    expect(keyboardCut({ x: 0, y: 60, width: 390, height: 784 }, { y: 0, height: 508 })).toEqual({ top: 0, bottom: 336 });
  });

  it('cuts the top too when the browser panned the view down', () => {
    expect(keyboardCut(phone, { y: 90, height: 508 })).toEqual({ top: 90, bottom: 246 });
  });

  it('ignores rounding, and rounds a real cut outwards', () => {
    expect(keyboardCut(phone, { y: 0.2, height: 843.6 })).toEqual({ top: 0, bottom: 0 });
    expect(keyboardCut(phone, { y: 0, height: 507.5 })).toEqual({ top: 0, bottom: 337 });
  });

  it('leaves the box alone when too little would be left, or there is nothing to measure', () => {
    expect(keyboardCut(phone, { y: 0, height: KEYBOARD_MIN_LEFT - 1 })).toEqual({ top: 0, bottom: 0 });
    expect(keyboardCut({ x: 0, y: 0, width: 0, height: 0 }, { y: 0, height: 500 })).toEqual({ top: 0, bottom: 0 });
    expect(keyboardCut(phone, { y: 0, height: 0 })).toEqual({ top: 0, bottom: 0 });
  });
});

describe('keyboardSqueezed', () => {
  const rest = { x: 0, y: 0, width: 390, height: 844 };
  it('is the keyboard when the page got a keyboard shorter at the same width', () => {
    expect(keyboardSqueezed(rest, { ...rest, height: 844 - KEYBOARD_MIN_SQUEEZE })).toBe(true);
    expect(keyboardSqueezed(rest, { ...rest, height: 844 - KEYBOARD_MIN_SQUEEZE + 1 })).toBe(false);
    expect(keyboardSqueezed(rest, { ...rest, width: 844, height: 390 })).toBe(false);
    expect(keyboardSqueezed(rest, rest)).toBe(false);
  });
});

describe('keyboard fit', () => {
  const stage = (h: Harness): HTMLElement => q(h, '.ppk-stage');
  const root = (h: Harness): HTMLElement => q(h, '.ppk');

  it('fits the controller above the keyboard while its field has focus', () => {
    const h = start();
    h.host(['s', form(), 1]);
    expect(stage(h).style.height).toBe('844px');
    field(h).focus();
    h.viewport.keyboard(336);
    expect(root(h).dataset.keyboard).toBe('up');
    expect(root(h).style.bottom).toBe('336px');
    expect(stage(h).style.height).toBe('508px');

    // iPhone Safari pans the view to show the field: the top is cut as well.
    h.viewport.keyboard(336, 90);
    expect(root(h).style.top).toBe('90px');
    expect(root(h).style.bottom).toBe('246px');
    expect(stage(h).style.height).toBe('508px');

    // The keyboard goes down.
    h.viewport.keyboard(0);
    expect(root(h).dataset.keyboard).toBeUndefined();
    expect(root(h).style.top).toBe('');
    expect(root(h).style.bottom).toBe('');
    expect(stage(h).style.height).toBe('844px');
  });

  it('lets go of the fit when the field loses focus', () => {
    const h = start();
    h.host(['s', form(), 1]);
    field(h).focus();
    h.viewport.keyboard(300);
    expect(root(h).dataset.keyboard).toBe('up');
    field(h).blur();
    expect(root(h).dataset.keyboard).toBeUndefined();
    expect(stage(h).style.height).toBe('844px');
  });

  it('does nothing while no field in the controller has focus', () => {
    const h = start();
    h.host(['s', form(), 1]);
    h.viewport.keyboard(300);
    expect(root(h).dataset.keyboard).toBeUndefined();
    expect(stage(h).style.height).toBe('844px');
  });

  it('lets go when a send locks the field, and when the screen changes', () => {
    const h = start();
    h.host(['s', form(), 1]);
    field(h).focus();
    h.viewport.keyboard(300);
    type(h, 'A cat');
    enter(h);
    expect(root(h).dataset.keyboard).toBeUndefined();

    h.host(['s', form({ repeat: true }), 2]);
    field(h).focus();
    h.viewport.keyboard(300);
    expect(root(h).dataset.keyboard).toBe('up');
    h.host(['s', { template: 'message', status: { type: 'status', id: 'st', title: 'Got it' } }, 3]);
    expect(root(h).dataset.keyboard).toBeUndefined();
    expect(stage(h).style.height).toBe('844px');
  });

  it('knows the keyboard is up when it shrinks the page itself, as Android can', () => {
    const h = start();
    h.host(['s', form(), 1]);
    field(h).focus();
    // Resize mode: the page gets shorter and the visual viewport with it, so nothing is cut.
    h.page.height = 844 - 300;
    h.viewport.keyboard(0);
    window.dispatchEvent(new Event('resize'));
    expect(root(h).dataset.keyboard).toBe('up');
    expect(root(h).style.top).toBe('');
    expect(root(h).style.bottom).toBe('');
    expect(stage(h).style.height).toBe('544px');
    // The keyboard goes down (the field may keep its focus).
    h.page.height = 844;
    h.viewport.keyboard(0);
    window.dispatchEvent(new Event('resize'));
    expect(root(h).dataset.keyboard).toBeUndefined();
  });

  it('does not take a page that turned, or a field let go of, for the keyboard', () => {
    const h = start();
    h.host(['s', form(), 1]);
    field(h).focus();
    // The phone turns while the field has focus: a new width, so not a keyboard.
    h.page.width = 844;
    h.page.height = 390;
    h.viewport.keyboard(0);
    window.dispatchEvent(new Event('resize'));
    expect(root(h).dataset.keyboard).toBeUndefined();
    // Nothing focused: the page shrinking is just the page.
    field(h).blur();
    h.page.height = 200;
    window.dispatchEvent(new Event('resize'));
    expect(root(h).dataset.keyboard).toBeUndefined();
  });

  it('stops watching the viewport on dispose', () => {
    const h = start();
    expect(h.viewport.count).toBe(2);
    h.runtime.dispose();
    expect(h.viewport.count).toBe(0);
  });
});

describe('text input with draft', () => {
  const drafts = (h: Harness): Array<[string, number]> =>
    h.events.filter(([, e]) => e.n === 'draft').map(([, e, rev]) => [(e as { text: string }).text, rev]);

  it('sends no drafts unless asked', () => {
    const h = start();
    h.host(['s', form(), 1]);
    type(h, 'A cat');
    vi.advanceTimersByTime(DRAFT_MS * 3);
    expect(drafts(h)).toEqual([]);
  });

  it('tells the game what is typed at most every DRAFT_MS, the latest always going', () => {
    const h = start();
    h.host(['s', form({ draft: true }), 1]);
    type(h, 'A');
    type(h, 'A c');
    vi.advanceTimersByTime(DRAFT_MS - 1);
    expect(drafts(h)).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(drafts(h)).toEqual([['A c', 1]]);
    // Typing on without a pause: a draft every DRAFT_MS, each with the words of the moment.
    for (const text of ['A ca', 'A cat', 'A cat o', 'A cat on']) {
      type(h, text);
      vi.advanceTimersByTime(DRAFT_MS / 2);
    }
    expect(drafts(h).map(([text]) => text)).toEqual(['A c', 'A cat', 'A cat on']);
    // Tidied as a send is; the same words again are not sent again.
    type(h, 'A  cat on ');
    vi.advanceTimersByTime(DRAFT_MS);
    expect(drafts(h)).toHaveLength(3);
    // All deleted: the game hears that too.
    type(h, '');
    vi.advanceTimersByTime(DRAFT_MS);
    expect(drafts(h).at(-1)).toEqual(['', 1]);
  });

  it('sends no draft once the words are sent, or the game locks the field', () => {
    const h = start();
    h.host(['s', form({ draft: true }), 1]);
    type(h, 'A cat');
    enter(h);
    vi.advanceTimersByTime(DRAFT_MS * 2);
    expect(drafts(h)).toEqual([]);
    expect(texts(h)).toEqual(['A cat']);

    const g = start();
    g.host(['s', form({ draft: true }), 1]);
    type(g, 'A dog');
    g.host(['p', 'guess', { locked: true }, 1]);
    vi.advanceTimersByTime(DRAFT_MS * 2);
    expect(drafts(g)).toEqual([]);
  });

  it('tells the game again when the screen comes again, as after a host refresh', () => {
    const h = start();
    const screen = form({ draft: true });
    h.host(['s', screen, 1]);
    type(h, 'A cat');
    vi.advanceTimersByTime(DRAFT_MS);
    h.host(['s', screen, 2]);
    vi.advanceTimersByTime(DRAFT_MS);
    expect(drafts(h)).toEqual([
      ['A cat', 1],
      ['A cat', 2],
    ]);
  });

  it('sends a draft that could not go with the next change, or when the screen comes again', () => {
    const h = start();
    const screen = form({ draft: true });
    h.host(['s', screen, 1]);
    h.online = false;
    type(h, 'A cat');
    vi.advanceTimersByTime(DRAFT_MS);
    expect(drafts(h)).toEqual([]);
    h.online = true;
    h.host(['s', screen, 2]);
    vi.advanceTimersByTime(DRAFT_MS);
    expect(drafts(h)).toEqual([['A cat', 2]]);
  });

  it('stops when the part goes', () => {
    const h = start();
    h.host(['s', form({ draft: true }), 1]);
    type(h, 'A cat');
    h.host(['s', { template: 'message', status: { type: 'status', id: 's', title: 'Done' } }, 2]);
    vi.advanceTimersByTime(DRAFT_MS * 2);
    expect(drafts(h)).toEqual([]);
  });
});

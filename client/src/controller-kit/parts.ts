// The first controller parts (PLAN 4.1): tap zone, big button, joystick,
// status panel and timer bar. Each is a factory `(part, ctx) => handle`,
// registered at the bottom. Later waves add theirs the same way.
//
// Colour rule: the screen stays neutral. Only the main button, the stick's
// knob, the avatar's ring and meter fills take the player's colour.

import type {
  ButtonPart,
  JoystickPart,
  Meter,
  StatusPanelPart,
  TapZonePart,
  TiltPart,
  TimerBarPart,
} from '../../../shared/controller.ts';
import { avatarSvg, updateAvatar } from '../avatar/index.ts';
import { icon } from '../design/index.ts';
import { h, meter, timerBar, timerClock } from '../ui/index.ts';
import type { TimerHandle } from '../ui/index.ts';
import { DEFAULT_DEAD_ZONE, clampInto, followOrigin, ordinal, stickValue } from './geometry.ts';
import { registerPart } from './runtime.ts';
import type { PartContext, PartFactory, PartHandle } from './runtime.ts';

/** Captures a pointer so its moves and lift keep arriving here; harmless where unsupported. */
function capture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // The pointer may already be gone.
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// ---------------------------------------------------------------------------
// Tap zone: the whole screen is one button
// ---------------------------------------------------------------------------

export const tapZone: PartFactory<TapZonePart> = (initial, ctx) => {
  let part = initial;
  const face = h('div', { class: 'ppk-tap__face' });
  const caption = h('div', { class: 'ppk-tap__label' });
  // The beat ring sits behind the face and pulses on every beat (`beat`).
  const beatRing = h('div', { class: 'ppk-tap__beat', 'aria-hidden': 'true' });
  const el = h('div', { class: 'ppk-tap', role: 'button' }, beatRing, face, caption);
  let avatar: SVGSVGElement | null = null;
  /** Fingers on the glass. `down` goes out for each; `up` when the last lifts. */
  const fingers = new Set<number>();
  let heldSince = 0;

  const drawFace = (): void => {
    const me = ctx.me();
    if (!me) return;
    const expression = fingers.size > 0 ? 'happy' : 'idle';
    if (avatar) updateAvatar(avatar, me.avatar, { expression });
    else {
      avatar = avatarSvg(me.avatar, { size: '100%', expression });
      face.append(avatar);
    }
  };

  // Beats are counted on the server clock, so every phone pulses with the TV.
  let beatFrame = 0;
  let lastBeat = Number.NaN;
  const beatTick = (): void => {
    beatFrame = 0;
    const beat = part.beat;
    if (!beat || !(beat.everyMs > 0) || part.disabled) return;
    const n = Math.floor((ctx.now() - beat.at) / beat.everyMs);
    if (n !== lastBeat) {
      // The first sighting only finds our place; the pulse waits for a real beat.
      const first = Number.isNaN(lastBeat);
      lastBeat = n;
      if (!first) {
        beatRing.classList.remove('is-on');
        void beatRing.offsetWidth;
        beatRing.classList.add('is-on');
      }
    }
    beatFrame = requestAnimationFrame(beatTick);
  };
  const followBeat = (): void => {
    if (beatFrame) cancelAnimationFrame(beatFrame);
    beatFrame = 0;
    lastBeat = Number.NaN;
    const beat = part.beat;
    beatRing.hidden = !beat;
    if (!beat) return;
    beatRing.style.setProperty('--ppk-beat-ms', `${Math.round(Math.min(480, Math.max(120, beat.everyMs * 0.8)))}ms`);
    beatTick();
  };

  const render = (): void => {
    el.classList.toggle('is-disabled', part.disabled === true);
    if (part.team) el.dataset.team = String(part.team);
    else delete el.dataset.team;
    caption.textContent = '';
    if (part.icon) caption.append(icon(part.icon));
    if (part.label) caption.append(part.label);
    caption.hidden = !part.icon && !part.label;
    drawFace();
    followBeat();
  };

  const lift = (pointerId: number): void => {
    if (!fingers.delete(pointerId) || fingers.size > 0) return;
    el.classList.remove('is-pressed');
    drawFace();
    ctx.emit({ n: 'up', ms: Math.round(now() - heldSince) });
  };

  el.addEventListener('pointerdown', (event) => {
    if (part.disabled || fingers.has(event.pointerId)) return;
    event.preventDefault();
    capture(el, event.pointerId);
    if (fingers.size === 0) heldSince = now();
    fingers.add(event.pointerId);
    // Restart the squash so every tap is felt, even on a held second finger.
    el.classList.remove('is-pressed');
    void el.offsetWidth;
    el.classList.add('is-pressed');
    drawFace();
    ctx.emit({ n: 'down' });
    ctx.sfx('tap');
    ctx.vibrate(8);
  });
  const onLift = (event: PointerEvent): void => lift(event.pointerId);
  el.addEventListener('pointerup', onLift);
  el.addEventListener('pointercancel', onLift);
  el.addEventListener('lostpointercapture', onLift);

  render();
  return {
    el,
    update(next) {
      part = next;
      if (part.disabled) for (const id of [...fingers]) lift(id);
      render();
    },
    release() {
      for (const id of [...fingers]) lift(id);
    },
    roomChanged: drawFace,
    destroy() {
      if (beatFrame) cancelAnimationFrame(beatFrame);
      beatFrame = 0;
    },
  };
};

// ---------------------------------------------------------------------------
// Big button: tap or hold, with a cooldown ring and a charge meter
// ---------------------------------------------------------------------------

const RING_R = 46;
const RING_LENGTH = 2 * Math.PI * RING_R;

export const bigButton: PartFactory<ButtonPart> = (initial, ctx) => {
  let part = initial;
  const ring = h('span', { class: 'ppk-btn__ring', 'aria-hidden': 'true' });
  ring.innerHTML =
    `<svg viewBox="0 0 100 100"><circle class="ppk-btn__ring-track" cx="50" cy="50" r="${RING_R}"/>` +
    `<circle class="ppk-btn__ring-fill" cx="50" cy="50" r="${RING_R}" stroke-dasharray="${RING_LENGTH}"/></svg>`;
  const ringFill = ring.querySelector<SVGCircleElement>('.ppk-btn__ring-fill');
  const glyph = h('span', { class: 'ppk-btn__icon' });
  const label = h('span', { class: 'ppk-btn__label' });
  const pips = h('span', { class: 'ppk-btn__pips' });
  const chargeFill = h('i', {});
  const charge = h('span', { class: 'ppk-btn__charge', 'aria-hidden': 'true' }, chargeFill);
  const top = h('span', { class: 'ppk-btn__top' }, ring, glyph);
  const el = h('button', { class: 'ppk-btn', type: 'button' }, top, label, pips, charge);

  let heldBy: number | null = null;
  let downAt = 0;
  /** Local cooldown, on the page clock. */
  let coolFrom = 0;
  let coolUntil = 0;
  /** A cooldown the game set, on the server clock, and its full length for the ring. */
  let serverCoolUntil = 0;
  let serverCoolLength = 0;
  let frame = 0;

  /** Fraction of the cooldown left, 0 when ready. */
  const cooling = (): number => {
    let left = 0;
    const t = now();
    if (coolUntil > t) left = Math.max(left, (coolUntil - t) / Math.max(1, coolUntil - coolFrom));
    if (serverCoolUntil > 0) {
      const remaining = serverCoolUntil - ctx.now();
      if (remaining > 0) left = Math.max(left, Math.min(1, remaining / Math.max(1, serverCoolLength)));
    }
    return left;
  };

  const paint = (): void => {
    frame = 0;
    const left = cooling();
    el.classList.toggle('is-cooling', left > 0);
    ringFill?.setAttribute('stroke-dashoffset', String(RING_LENGTH * (1 - left)));
    let charged = 0;
    if (heldBy !== null && part.chargeMs) charged = Math.min(1, (now() - downAt) / part.chargeMs);
    chargeFill.style.transform = `scaleX(${charged.toFixed(3)})`;
    el.classList.toggle('is-charged', charged >= 1);
    if (left > 0 || (heldBy !== null && part.chargeMs)) frame = requestAnimationFrame(paint);
  };
  const animate = (): void => {
    if (!frame) frame = requestAnimationFrame(paint);
  };

  const startCooldown = (): void => {
    if (!part.cooldownMs) return;
    coolFrom = now();
    coolUntil = coolFrom + part.cooldownMs;
    paint();
  };

  const render = (): void => {
    el.className = `ppk-btn ppk-btn--${part.variant ?? 'primary'}`;
    if (heldBy !== null) el.classList.add('is-pressed');
    el.disabled = part.disabled === true;
    glyph.textContent = '';
    if (part.icon) glyph.append(icon(part.icon));
    glyph.hidden = !part.icon;
    label.textContent = part.label;
    pips.textContent = '';
    pips.hidden = !part.pips;
    if (part.pips) pips.append(dots(part.pips));
    charge.hidden = !part.chargeMs;
    const hasRing = Boolean(part.cooldownMs || part.cooldownUntil);
    el.classList.toggle('has-ring', hasRing);
    top.hidden = !part.icon && !hasRing;
    const until = part.cooldownUntil ?? 0;
    if (until !== serverCoolUntil) {
      serverCoolUntil = until;
      serverCoolLength = until > 0 ? (part.cooldownMs ?? Math.max(1, until - ctx.now())) : 0;
    }
    paint();
  };

  const lift = (): void => {
    if (heldBy === null) return;
    heldBy = null;
    el.classList.remove('is-pressed');
    ctx.emit({ n: 'up', ms: Math.round(now() - downAt) });
    // A charged action is spent when released; a tap is spent when pressed.
    if (part.chargeMs) startCooldown();
    paint();
  };

  el.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (heldBy !== null || part.disabled || cooling() > 0) return;
    capture(el, event.pointerId);
    heldBy = event.pointerId;
    downAt = now();
    el.classList.add('is-pressed');
    ctx.emit({ n: 'down' });
    ctx.sfx('tap');
    ctx.vibrate(10);
    if (!part.chargeMs) startCooldown();
    animate();
  });
  const onLift = (event: PointerEvent): void => {
    if (event.pointerId === heldBy) lift();
  };
  el.addEventListener('pointerup', onLift);
  el.addEventListener('pointercancel', onLift);
  el.addEventListener('lostpointercapture', onLift);
  // The press is the pointer events; a synthesised click must not do anything more.
  el.addEventListener('click', (event) => event.preventDefault());

  render();
  return {
    el,
    update(next) {
      part = next;
      if (part.disabled) lift();
      render();
    },
    release: lift,
    destroy() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
};

/** A row of filled and empty dots: shots left, bombs carried. */
function dots(value: Meter): HTMLElement {
  const row = h('span', { class: 'ppk-dots', role: 'img', 'aria-label': `${value.filled} / ${value.total}` });
  for (let i = 0; i < value.total; i++) row.append(h('i', { class: i < value.filled ? 'is-on' : '' }));
  return row;
}

// ---------------------------------------------------------------------------
// Joystick: appears under the thumb anywhere in its zone
// ---------------------------------------------------------------------------

export const joystick: PartFactory<JoystickPart> = (initial, ctx) => {
  let part = initial;
  const knob = h('div', { class: 'ppk-stick__knob' });
  const base = h('div', { class: 'ppk-stick__base' }, knob);
  const el = h('div', { class: 'ppk-stick is-idle' }, base);

  let heldBy: number | null = null;
  /** The stick's centre and the thumb, in stage coordinates. */
  let origin = { x: 0, y: 0 };
  let zone = { x: 0, y: 0, width: 0, height: 0 };
  let radius = 56;

  const measure = (): void => {
    zone = ctx.boxOf(el);
    const short = Math.min(zone.width, zone.height);
    radius = short > 0 ? Math.max(40, Math.min(78, short * 0.27)) : 56;
    el.style.setProperty('--ppk-r', `${radius}px`);
  };

  /** Puts the base at a stage point and the knob at an offset from it. */
  const draw = (knobX: number, knobY: number): void => {
    base.style.transform = `translate(${origin.x - zone.x}px, ${origin.y - zone.y}px)`;
    knob.style.transform = `translate(${knobX}px, ${knobY}px)`;
  };

  const rest = (): void => {
    measure();
    origin = { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 };
    draw(0, 0);
  };

  const move = (event: { clientX: number; clientY: number }): void => {
    const thumb = ctx.point(event);
    // A left-right stick ignores how far up or down the thumb has wandered.
    const flat = part.mode === 'horizontal';
    origin = followOrigin(origin.x, origin.y, thumb.x - origin.x, flat ? 0 : thumb.y - origin.y, radius);
    let dx = thumb.x - origin.x;
    let dy = flat ? 0 : thumb.y - origin.y;
    const value = stickValue(dx, dy, radius, { mode: part.mode, deadZone: part.deadZone ?? DEFAULT_DEAD_ZONE });
    // The knob shows where the thumb is, held inside the travel.
    const distance = Math.hypot(dx, dy);
    if (distance > radius) {
      dx = (dx / distance) * radius;
      dy = (dy / distance) * radius;
    }
    draw(dx, dy);
    ctx.axis(value.x, value.y);
  };

  const lift = (): void => {
    if (heldBy === null) return;
    heldBy = null;
    el.classList.add('is-idle');
    ctx.releaseAxis();
    rest();
  };

  el.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (heldBy !== null) return;
    capture(el, event.pointerId);
    heldBy = event.pointerId;
    measure();
    const thumb = ctx.point(event);
    // The stick is born under the thumb, pulled in from the very edge so it stays visible.
    origin = clampInto(thumb.x, thumb.y, zone, radius * 0.6);
    el.classList.remove('is-idle');
    move(event);
  });
  el.addEventListener('pointermove', (event) => {
    if (event.pointerId !== heldBy) return;
    event.preventDefault();
    move(event);
  });
  const onLift = (event: PointerEvent): void => {
    if (event.pointerId === heldBy) lift();
  };
  el.addEventListener('pointerup', onLift);
  el.addEventListener('pointercancel', onLift);
  el.addEventListener('lostpointercapture', onLift);

  const render = (): void => {
    el.dataset.mode = part.mode ?? 'analog';
  };
  render();
  // The zone has no size until it is in the page; the first resize() places the stick.
  rest();

  return {
    el,
    update(next) {
      part = next;
      render();
    },
    release: lift,
    resize() {
      if (heldBy === null) rest();
    },
    destroy() {},
  };
};

/**
 * Stand-in until the tilt part is built: a stick with the same id and axis
 * convention, which is also what tilt falls back to when a phone has no motion
 * sensor (PLAN 4.1). A steering-only tilt becomes a left-right stick.
 */
export const tiltStandIn: PartFactory<TiltPart> = (initial, ctx) => {
  const asStick = (tilt: TiltPart): JoystickPart => ({
    type: 'joystick',
    id: tilt.id,
    mode: tilt.axes === 'xy' ? 'analog' : 'horizontal',
  });
  const stick = joystick(asStick(initial), ctx);
  return {
    el: stick.el,
    update: (next) => stick.update(asStick(next)),
    release: () => stick.release?.(),
    resize: () => stick.resize?.(),
    destroy: () => stick.destroy(),
  };
};

// ---------------------------------------------------------------------------
// Status panel: passive state. A thin strip in gamepad and tap; full size in message.
// ---------------------------------------------------------------------------

export const statusPanel: PartFactory<StatusPanelPart> = (initial, ctx) => {
  const strip = ctx.slot === 'strip';
  const el = h('div', { class: strip ? 'ppk-status ppk-status--strip' : 'ppk-status ppk-status--full' });

  const render = (part: StatusPanelPart): void => {
    el.textContent = '';
    el.dataset.tone = part.tone ?? 'neutral';
    const bits: Array<HTMLElement | SVGElement> = [];
    if (part.place !== undefined) bits.push(h('span', { class: 'ppk-status__place' }, ordinal(part.place)));
    for (const id of [...(part.icon ? [part.icon] : []), ...(part.icons ?? [])]) {
      bits.push(h('span', { class: 'ppk-status__icon' }, icon(id)));
    }
    if (part.title) bits.push(h('span', { class: 'ppk-status__title' }, part.title));
    if (part.text) bits.push(h('span', { class: 'ppk-status__text' }, part.text));
    if (part.hearts) bits.push(meter({ ...part.hearts, icon: 'heart' }).el);
    if (part.pips) bits.push(dots(part.pips));
    if (part.score !== undefined) {
      bits.push(h('span', { class: 'ppk-status__score' }, icon('star'), String(part.score)));
    }
    if (part.busy) bits.push(h('span', { class: 'ppk-busy', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
    el.append(...bits);
  };

  render(initial);
  return { el, update: render, destroy() {} };
};

// ---------------------------------------------------------------------------
// Timer bar: a countdown in step with the host
// ---------------------------------------------------------------------------

export const timerPart: PartFactory<TimerBarPart> = (initial, ctx: PartContext): PartHandle<TimerBarPart> => {
  // The look can change with a patch, so the bar or clock sits in a holder that keeps its place.
  const el = h('div', { class: 'ppk-timer' });
  let look: 'bar' | 'clock' | null = null;
  let shown: TimerHandle | null = null;

  const render = (part: TimerBarPart): void => {
    const want = part.look ?? 'bar';
    if (want !== look || !shown) {
      shown?.stop();
      look = want;
      shown = want === 'clock' ? timerClock({ now: () => ctx.now() }) : timerBar({ now: () => ctx.now() });
      el.dataset.look = want;
      el.replaceChildren(shown.el);
    }
    if (part.pausedLeftMs !== undefined && part.pausedLeftMs !== null) shown.show(part.pausedLeftMs, part.durationMs);
    else shown.start(part.endsAt, part.durationMs);
  };

  render(initial);
  return { el, update: render, destroy: () => shown?.stop() };
};

// ---------------------------------------------------------------------------

/** Registers the parts in this file. Called once by the kit's index. */
export function registerBuiltInParts(): void {
  registerPart('tap', tapZone);
  registerPart('button', bigButton);
  registerPart('joystick', joystick);
  registerPart('tilt', tiltStandIn);
  registerPart('status', statusPanel);
  registerPart('timer', timerPart);
}

// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { AVATAR_ACCESSORIES, AVATAR_BODIES, AVATAR_EXPRESSIONS, AVATAR_FACES } from '../../../shared/avatar.ts';
import { ICON_IDS } from '../../../shared/controller.ts';
import { COLOR_IDS, playerColor } from '../../../shared/palette.ts';
import { PLAYER_VARS } from '../../../shared/theme.ts';
import { avatarLayers, isDeepColor } from '../avatar/model.ts';
import { avatarMarkup, avatarSvg } from '../avatar/svg.ts';
import { iconMarkup } from '../design/icons.ts';
import { button, formatTime, meter, playerChip, stepper, timerBar, toggle } from './index.ts';

// index.ts reaches the design entry, which imports CSS; Vitest treats CSS as empty.

describe('icons', () => {
  it('draws every icon id', () => {
    for (const id of ICON_IDS) {
      const markup = iconMarkup(id);
      expect(markup, id).toContain('<svg');
      expect(markup, id).not.toContain('undefined');
      expect(markup.length, id).toBeGreaterThan(160);
    }
  });
});

describe('avatars', () => {
  it('builds layers for every body, face, accessory and expression', () => {
    for (const body of AVATAR_BODIES) {
      for (const face of AVATAR_FACES) {
        for (const accessory of AVATAR_ACCESSORIES) {
          for (const expression of AVATAR_EXPRESSIONS) {
            const layers = avatarLayers({ color: 'teal', body, face, accessory }, expression);
            expect(layers.length).toBeGreaterThan(5);
            for (const layer of layers) {
              // Absolute commands only, and no broken numbers: both renderers rely on it.
              expect(layer.d).toMatch(/^[MLQCZ0-9 .\-]+$/);
              expect(layer.fill ?? layer.stroke).toBeDefined();
            }
          }
        }
      }
    }
  });

  it('keeps faces readable on deep colours', () => {
    expect(COLOR_IDS.filter(isDeepColor)).toEqual(['cobalt', 'grape', 'cocoa']);
    const deep = avatarLayers({ color: 'cobalt', body: 'round', face: 'dots', accessory: 'none' });
    const pale = avatarLayers({ color: 'honey', body: 'round', face: 'dots', accessory: 'none' });
    expect(deep).not.toBe(pale);
  });

  it('renders SVG in the player colour with an outline', () => {
    const markup = avatarMarkup({ color: 'cherry', body: 'star', face: 'fangs', accessory: 'tophat' }, { size: 48, label: 'Sam' });
    expect(markup).toContain(playerColor('cherry').base);
    expect(markup).toContain('var(--outline');
    expect(markup).toContain('aria-label="Sam"');
    expect(avatarSvg({ color: 'snow', body: 'ghost', face: 'wink', accessory: 'none' }).getAttribute('viewBox')).toBe('0 0 100 100');
  });
});

describe('ui parts', () => {
  it('button reports presses and can be disabled', () => {
    const onPress = vi.fn();
    const el = button({ label: 'Go', icon: 'go', onPress });
    el.click();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(el.textContent).toBe('Go');
    expect(button({ label: 'No', disabled: true }).disabled).toBe(true);
    expect(button({ icon: 'dice', ariaLabel: 'Random' }).className).toContain('pp-btn--icon');
  });

  it('player chip carries the player colour and updates', () => {
    const chip = playerChip({ name: 'Sam', avatar: { color: 'teal', body: 'round', face: 'dots', accessory: 'none' } });
    expect(chip.el.style.getPropertyValue(PLAYER_VARS.base)).toBe(playerColor('teal').base);
    chip.update({ state: 'asleep', score: 7 });
    expect(chip.el.dataset.state).toBe('asleep');
    expect(chip.el.textContent).toContain('7');
    chip.update({ avatar: { color: 'honey', body: 'star', face: 'beam', accessory: 'cap' } });
    expect(chip.el.style.getPropertyValue(PLAYER_VARS.base)).toBe(playerColor('honey').base);
  });

  it('formats remaining time', () => {
    expect(formatTime(42_000)).toBe('42');
    expect(formatTime(41_001)).toBe('42');
    expect(formatTime(125_000)).toBe('2:05');
    expect(formatTime(-5)).toBe('0');
  });

  it('timer bar shows a fixed fraction and flags the last seconds', () => {
    const bar = timerBar();
    bar.show(3000, 12_000);
    expect(bar.el.style.getPropertyValue('--p')).toBe('0.2500');
    expect(bar.el.classList.contains('is-low')).toBe(true);
  });

  it('meter, toggle and stepper hold their values', () => {
    const hearts = meter({ filled: 2, total: 3 });
    expect(hearts.el.querySelectorAll('.is-empty').length).toBe(1);
    hearts.set(0);
    expect(hearts.el.querySelectorAll('.is-empty').length).toBe(3);

    const onChange = vi.fn();
    const t = toggle({ label: 'Doctor', onChange });
    t.el.click();
    expect(onChange).toHaveBeenCalledWith(true);
    expect(t.el.getAttribute('aria-checked')).toBe('true');

    const changed = vi.fn();
    const s = stepper({ value: 1, min: 1, max: 2, onChange: changed });
    const [less, more] = s.el.querySelectorAll('button');
    expect(less!.disabled).toBe(true);
    more!.click();
    expect(changed).toHaveBeenCalledWith(2);
    expect(more!.disabled).toBe(true);
  });
});

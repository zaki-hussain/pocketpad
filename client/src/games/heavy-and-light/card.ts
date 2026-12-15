// Heavy & Light's role badges and its library card. Loaded with the lobby
// (through the manifest), so it stays small and leaves the platform kit out.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Role } from './crews.ts';

type G = CanvasRenderingContext2D;

export const TAU = Math.PI * 2;

/** A weight (Heavy) or a feather (Light) in a round badge, `size` across. */
export function drawBadge(g: G, t: ThemeTokens, role: Role, x: number, y: number, size: number): void {
  const r = size / 2;
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = Math.max(2, size / 12);
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.ink;
  g.strokeStyle = t.ink;
  const k = size / 34;
  g.scale(k, k);
  if (role === 'heavy') {
    // A weight: a small ring on a steep, wide body (not a padlock's box).
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, -9, 3.6, 0, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(-5, -5);
    g.lineTo(5, -5);
    g.lineTo(13, 11);
    g.lineTo(-13, 11);
    g.closePath();
    g.fill();
  } else {
    // A feather: a curved vane with notches cut in its edge, on a quill.
    g.rotate(-0.7);
    g.beginPath();
    g.moveTo(0, -14);
    g.bezierCurveTo(8, -9, 7, 4, 0, 9);
    g.bezierCurveTo(-7, 4, -8, -9, 0, -14);
    g.fill();
    g.strokeStyle = t.surface;
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(0, -11);
    g.lineTo(0, 8);
    g.moveTo(0, -3);
    g.lineTo(7, -7);
    g.moveTo(0, 3);
    g.lineTo(-6.5, -1);
    g.stroke();
    g.strokeStyle = t.ink;
    g.lineWidth = 2.4;
    g.beginPath();
    g.moveTo(0, 8);
    g.lineTo(0, 15);
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  // Laid out on the 776 by 184 card, everything that matters between x 120 and 656.
  const k = height / 184;
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  g.save();
  g.translate((width - 776 * k) / 2, 0);
  g.scale(k, k);
  const floor = 156;
  const block = (x: number, y: number, w: number, h: number): void => {
    g.fillStyle = t['world-wall'];
    g.fillRect(x, y, w, h);
    g.lineWidth = 3;
    g.strokeStyle = t['world-wall-edge'];
    g.strokeRect(x, y, w, h);
  };
  block(-400, floor, 1576, 60);
  // A ledge on the right, with the Light's switch on it.
  const ledge = 92;
  block(470, ledge, 170, 20);
  // The wire from the Heavy's plate to the switch, live.
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = t.good;
  g.globalAlpha = 0.35;
  g.lineWidth = 12;
  g.beginPath();
  g.moveTo(306, floor - 4);
  g.lineTo(306, 30);
  g.lineTo(604, 30);
  g.lineTo(604, ledge - 4);
  g.stroke();
  g.globalAlpha = 1;
  g.lineWidth = 5;
  g.stroke();
  // The plate under the Heavy and the switch under the Light, both held down.
  g.fillStyle = t.good;
  g.strokeStyle = t.outline;
  g.lineWidth = 3;
  g.fillRect(196, floor - 8, 108, 8);
  g.strokeRect(196, floor - 8, 108, 8);
  g.fillRect(522, ledge - 7, 40, 7);
  g.strokeRect(522, ledge - 7, 40, 7);
  drawAvatar(g, { color: 'cobalt', body: 'round', face: 'wide', extra: 'none' }, 250, floor - 62, 124, { expression: 'happy', scaleX: 1.1, scaleY: 0.95 });
  drawAvatar(g, { color: 'honey', body: 'bean', face: 'cheeky', extra: 'cap' }, 542, ledge - 34, 66, { expression: 'happy' });
  drawBadge(g, t, 'heavy', 186, 50, 36);
  drawBadge(g, t, 'light', 506, 34, 28);
  g.restore();
}

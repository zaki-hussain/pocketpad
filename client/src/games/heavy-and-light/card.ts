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
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const tile = 80;
  const floor = 520;
  const block = (x: number, y: number, w: number, h: number): void => {
    g.fillStyle = t['world-wall'];
    g.fillRect(x, y, w, h);
    g.lineWidth = t['outline-width'] * 2;
    g.strokeStyle = t['world-wall-edge'];
    g.strokeRect(x, y, w, h);
  };
  block(-10, floor, W + 20, 200);
  // A high ledge on the right, a gate in the middle.
  block(W * 0.62, 250, tile * 3, tile * 0.7);
  const gx = W * 0.47;
  g.fillStyle = t['world-wall-edge'];
  for (let i = 0; i < 3; i++) g.fillRect(gx + i * 22, floor - 230, 10, 230);
  g.fillRect(gx - 6, floor - 240, 66, 14);
  // A plate under the Heavy, a switch under the Light, and the wire between.
  g.strokeStyle = t.good;
  g.lineWidth = 8;
  g.beginPath();
  g.moveTo(W * 0.24, floor - 6);
  g.lineTo(W * 0.24, 150);
  g.lineTo(W * 0.72, 150);
  g.lineTo(W * 0.72, 250);
  g.stroke();
  // The plate under the Heavy and the switch under the Light, pressed.
  g.fillStyle = t.good;
  g.fillRect(W * 0.24 - 80, floor - 14, 160, 14);
  g.fillRect(W * 0.72 - 32, 250 - 10, 64, 10);
  g.lineWidth = 4;
  g.strokeStyle = t.outline;
  g.strokeRect(W * 0.24 - 80, floor - 14, 160, 14);
  g.strokeRect(W * 0.72 - 32, 250 - 10, 64, 10);
  drawAvatar(g, { color: 'cobalt', body: 'round', face: 'wide', extra: 'none' }, W * 0.24, floor - 120, 230, { expression: 'happy', scaleX: 1.08, scaleY: 0.95 });
  drawAvatar(g, { color: 'honey', body: 'bean', face: 'cheeky', extra: 'cap' }, W * 0.72, 250 - 52, 100, { expression: 'happy' });
  drawBadge(g, t, 'heavy', W * 0.24 - 100, floor - 220, 64);
  drawBadge(g, t, 'light', W * 0.72 - 56, 250 - 100, 52);
  g.restore();
}

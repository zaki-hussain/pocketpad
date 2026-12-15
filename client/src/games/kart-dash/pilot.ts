// A simple driver for a Kart Dash kart: it follows the road a little way ahead,
// brakes for corners it is taking too fast, and fires its boosts on straights.
// The tests use it to drive whole races on every track; it is not part of the
// game a person plays.

import { angleDelta, clamp } from '../../sdk/helpers.ts';
import type { Controls, Kart, Race } from './race.ts';
import { curvature, pointAt } from './tracks.ts';

export interface PilotStyle {
  /** Where across the road to drive, -1 (left edge) to 1 (right edge). Default 0. */
  lane?: number;
  /** How hard it steers towards its target. Default 2.4. */
  gain?: number;
  /** Top speed it aims for as a share of what the kart can do. Default 1. */
  pace?: number;
}

/** What the pilot would do this step: the controls, and whether to fire a boost. */
export function pilot(race: Race, kart: Kart, style: PilotStyle = {}): Controls & { boost: boolean } {
  const track = race.track;
  const speed = Math.max(0, race.forwardSpeed(kart));
  const ahead = 150 + speed * 0.35;
  const at = pointAt(track, kart.s + ahead);
  const across = clamp(style.lane ?? 0, -1, 1) * track.halfWidth * 0.55;
  const tx = at.x - at.ty * across;
  const ty = at.y + at.tx * across;
  const turn = angleDelta(kart.heading, Math.atan2(ty - kart.y, tx - kart.x));
  const steer = clamp(turn * (style.gain ?? 2.4), -1, 1);
  // Slow for what is coming: the sharper the bend ahead, the lower the speed it wants.
  const bend = Math.max(Math.abs(curvature(track, kart.s + ahead * 0.6, 90)), Math.abs(curvature(track, kart.s + ahead * 1.2, 90)));
  const want = Math.min(1, 0.0032 / Math.max(1e-6, bend)) * 470 * (style.pace ?? 1);
  const brake = Math.abs(turn) > 1.3 ? speed > 120 : speed > want + 60;
  const go = !brake && (speed < want || Math.abs(turn) < 0.5);
  const boost = kart.boosts > 0 && bend < 0.0012 && Math.abs(turn) < 0.25;
  return { steer, go, brake, boost };
}

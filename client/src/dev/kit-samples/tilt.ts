// Kit-demo samples for the tilt part. kit-demo.ts lists them after its own
// (its `kart` sample is the default steering tilt with Go, Brake and Boost).
//
//   tilt-xy      two axes (a ball in a well), for a rolling game
//   tilt-locked  steering with no switch to the stick, full lock at 20 degrees
//
// On localhost the page is secure, so tilt waits for readings and falls back
// to the stick after a moment on a computer. Drive it from the console with
//   dispatchEvent(Object.assign(new Event('deviceorientation'), { beta: 0, gamma: -50 }))

import type { KitSamples } from './types.ts';

export const tiltSamples: KitSamples = {
  samples: {
    'tilt-xy': () => ({
      template: 'gamepad',
      left: { type: 'tilt', id: 'roll', axes: 'xy' },
      right: [{ type: 'button', id: 'jump', label: 'Jump', icon: 'go' }],
      status: { type: 'status', id: 'st', score: 4 },
    }),
    'tilt-locked': () => ({
      template: 'gamepad',
      left: { type: 'tilt', id: 'steer', allowSwitch: false, maxAngle: 20 },
      right: [
        { type: 'button', id: 'go', label: 'Go', icon: 'go' },
        { type: 'button', id: 'brake', label: 'Brake', icon: 'brake', variant: 'secondary' },
      ],
      status: { type: 'status', id: 'st', title: 'Lap 1/3', place: 2 },
    }),
  },
  onEvent(part, event, api) {
    if (api.current() === 'tilt-xy' && part === 'jump' && event.n === 'down') api.buzz('tap');
  },
};

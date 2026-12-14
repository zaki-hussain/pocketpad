// Controller kit (PLAN 4): the phone-side runtime and one component per part
// type in shared/controller.ts.
//
//   const runtime = createControllerRuntime({ mount, client, audio });
//   runtime.screen.subscribe((screen) => { /* null: show the waiting view */ });
//
// Built so far: tap zone, big button, joystick, status panel, timer bar, and a
// stick standing in for tilt. Any other part type shows a neutral placeholder
// until its wave registers it:
//
//   registerPart('choice', (part, ctx) => ({ el, update, destroy }));

import { registerBuiltInParts } from './parts.ts';

export { createControllerRuntime, drawingCanvas, isPartRegistered, registerPart } from './runtime.ts';
export type {
  ControllerClient,
  ControllerRuntime,
  ControllerRuntimeOptions,
  PartContext,
  PartFactory,
  PartHandle,
  PartSlot,
} from './runtime.ts';
export { Frame, needsRotation, stickValue } from './geometry.ts';
export type { Box } from './geometry.ts';

registerBuiltInParts();

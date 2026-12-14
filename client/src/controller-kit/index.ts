// Controller kit (PLAN 4): the phone-side runtime and one component per part
// type in shared/controller.ts.
//
//   const runtime = createControllerRuntime({ mount, client, audio });
//   runtime.screen.subscribe((screen) => { /* null: show the waiting view */ });
//
// Built in parts.ts: tap zone, big button, joystick, status panel, timer bar, and
// a stick standing in for tilt. Each later part has a file of its own (tilt.ts,
// choice.ts, card.ts, text.ts, draw.ts) and registers itself from there; a part
// type nobody has registered shows a neutral placeholder:
//
//   registerPart('choice', (part, ctx) => ({ el, update, destroy }));

import { registerCard } from './card.ts';
import { registerChoice } from './choice.ts';
import { registerDraw } from './draw.ts';
import { registerBuiltInParts } from './parts.ts';
import { registerText } from './text.ts';
import { registerTilt } from './tilt.ts';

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
// After the built-in parts, so the real tilt replaces the stand-in.
registerTilt();
registerChoice();
registerCard();
registerText();
registerDraw();

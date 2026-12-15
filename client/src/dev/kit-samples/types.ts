// What a part's own kit-demo samples look like. Each new part keeps its sample
// screens, and the pretend host's answers to them, in its own file here, so the
// part builders never edit the same lines of kit-demo.ts.

import type { BuzzPattern, ControllerScreen, Drawing, PartEvent, PartId, PartPatch } from '../../../../shared/controller.ts';
import type { PlayerPublic } from '../../../../shared/protocol.ts';

/** What the demo's pretend host offers a sample. */
export interface KitDemoApi {
  /** The sample being shown. */
  current(): string;
  /** The other players in the demo room, for player options and avatars. */
  others: readonly PlayerPublic[];
  /** A small finished drawing, for prompts and cards. */
  doodle: Drawing;
  /** Patches one part of the screen being shown. */
  patch(part: PartId, change: PartPatch): void;
  /** Sends a buzz to the phone. */
  buzz(pattern: BuzzPattern): void;
  /** Shows a sample by id. */
  show(id: string): void;
  /** The same screen again with a new revision, as the host does after a reconnect. */
  resend(): void;
}

export interface KitSamples {
  /** Sample screens by id; the id is listed in the demo and usable as `?screen=`. */
  samples: Record<string, (api: KitDemoApi) => ControllerScreen | null>;
  /** Answers input from the phone while one of this part's samples shows. */
  onEvent?(part: PartId, event: PartEvent, api: KitDemoApi): void;
}

// The phone app (PLAN 5.3, 2.5, 4.3): join, customise, wait, and hand the
// screen to the controller when a game puts one up.
//
//   const phone = mountPhone(document.querySelector('#app')!, { code });   // code from the QR link
//   phone.dispose();

import '../design/index.ts';
import './phone.css';
import { createPhoneAudio } from '../audio/phone.ts';
import { createControllerRuntime } from '../controller-kit/index.ts';
import { createPhoneClient } from '../net/index.ts';
import { PhoneApp } from './app.ts';
import { browserDevice } from './device.ts';

export { PhoneApp, roomKind } from './app.ts';
export type { ControllerRuntime, PhoneAudioLike, PhoneClientLike, PhoneDeps } from './app.ts';
export { browserDevice, isSideways } from './device.ts';
export type { Device } from './device.ts';

export interface PhoneOptions {
  /** The room code from the QR link (`/join?code=482913`). Skips the code step. */
  code?: string;
}

export function mountPhone(root: HTMLElement, options: PhoneOptions = {}): { dispose(): void } {
  const client = createPhoneClient();
  const audio = createPhoneAudio();
  const device = browserDevice();
  const app = new PhoneApp(root, options, {
    client,
    audio,
    device,
    createRuntime: (mount) => createControllerRuntime({ mount, client, audio }),
  });
  return {
    dispose() {
      app.dispose();
      device.dispose();
      client.dispose();
      audio.dispose();
    },
  };
}

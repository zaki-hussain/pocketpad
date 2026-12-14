// Dev-only entry for the phone app on its own: /phone.html, or /phone.html?code=482913
// to arrive as if from the QR code. The real site reaches the phone app through
// the router at /join.

import { mountPhone } from '../phone/index.ts';

const code = new URLSearchParams(location.search).get('code') ?? undefined;
const app = document.querySelector<HTMLDivElement>('#app')!;
const phone = mountPhone(app, code ? { code } : {});
// For poking at it from the console and from the browser-driving script.
(window as unknown as { pocketpadPhone: unknown }).pocketpadPhone = phone;

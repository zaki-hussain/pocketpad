#!/usr/bin/env node
// Plays a game on the dev wall in headless Chrome and saves screenshots, so a
// game can be looked at on a machine with no screen.
//
//   node scripts/look.mjs <game-id> [options]
//
//   --url <address>      the dev wall's server (default http://localhost:5173, `corepack pnpm dev`)
//   --bots <n>           bots to add (default 3); they press buttons and steer at random
//   --phones <n>         simulated phones to add (default 1); they stay idle
//   --at <s,s,...>       seconds after Start to take a screenshot (default 3,10,20)
//   --out <folder>       where screenshots go (default /var/tmp/$USER-pocketpad/look)
//   --chrome-port <n>    Chrome's debugging port (default 9333); give each parallel run its own
//   --theme <id>         switch the room to a theme first: cute, midnight, arcade or sketchbook
//
// Prints the runner's state and the score strip at each screenshot, then every
// error the page reported. Exits with 1 if there was one.
//
// Needs Chrome (`google-chrome`, or set CHROME). It keeps its profile inside
// the output folder, so nothing is written to the home directory.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { userInfo } from 'node:os';

const require = createRequire(resolve(import.meta.dirname, '../package.json'));
const WebSocket = require('ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Options -----------------------------------------------------------------

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const game = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
if (!game) {
  console.error('usage: node scripts/look.mjs <game-id> [--url u] [--bots n] [--phones n] [--at s,s] [--out dir] [--chrome-port n] [--theme id]');
  process.exit(2);
}
const url = flag('url', 'http://localhost:5173').replace(/\/$/, '');
const bots = Number(flag('bots', 3));
const phones = Number(flag('phones', 1));
const at = flag('at', '3,10,20').split(',').map(Number).filter((n) => n >= 0);
const out = resolve(flag('out', `/var/tmp/${userInfo().username}-pocketpad/look`));
const port = Number(flag('chrome-port', 9333));
const theme = flag('theme', null);
mkdirSync(out, { recursive: true });

// --- A small Chrome DevTools client ----------------------------------------------

const chrome = spawn(
  process.env.CHROME ?? 'google-chrome',
  [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(out, '.chrome-profile')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    'about:blank',
  ],
  { stdio: 'ignore', env: { ...process.env, HOME: join(out, '.chrome-home') } },
);
const quit = (code) => {
  chrome.kill();
  process.exit(code);
};
process.on('SIGINT', () => quit(130));

let version;
for (let i = 0; i < 60 && !version; i++) {
  try {
    version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  } catch {
    await sleep(200);
  }
}
if (!version) {
  console.error(`Chrome did not start on port ${port}`);
  quit(1);
}

const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((ok, fail) => {
  ws.on('open', ok);
  ws.on('error', fail);
});
let seq = 0;
const waiting = new Map();
const errors = [];
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.id && waiting.has(m.id)) {
    const { ok, fail } = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) fail(new Error(JSON.stringify(m.error)));
    else ok(m.result);
    return;
  }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
    errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  }
});
const call = (method, params = {}, sessionId) =>
  new Promise((ok, fail) => {
    const id = ++seq;
    waiting.set(id, { ok, fail });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
const send = (method, params) => call(method, params, sessionId);
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expression, ms, what) => {
  const end = Date.now() + ms;
  while (!(await evaluate(`!!(${expression})`))) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = join(out, `${name}.png`);
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  return file;
};

// --- The wall ------------------------------------------------------------------

const HOST = `document.querySelector('.wall-host iframe').contentWindow`;
const press = (text, scope = 'document') =>
  evaluate(`(() => {
    const el = [...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled);
    if (el) el.click();
    return !!el;
  })()`);
/** The wall's "+1" buttons: the first adds a phone, the second a bot. */
const addOne = (which) => evaluate(`[...document.querySelectorAll('.wall-group button')].filter((b) => b.textContent.trim() === '+1')[${which}].click()`);

try {
  await send('Page.navigate', { url: `${url}/wall.html` });
  await waitFor(`document.querySelector('.wall-host iframe')`, 15_000, 'the wall');
  await sleep(1500);
  await press('Reset');
  await sleep(1500);
  await waitFor(`${HOST}.document.querySelector('button')`, 15_000, 'the host screen');
  await press('Start a game', `${HOST}.document`);
  await waitFor(`${HOST}.__pocketpad && ${HOST}.__pocketpad.client.code`, 15_000, 'a room');
  if (theme) {
    await evaluate(`${HOST}.__pocketpad.client.setTheme(${JSON.stringify(theme)})`);
    await waitFor(`${HOST}.document.documentElement.dataset.theme === ${JSON.stringify(theme)}`, 10_000, `the ${theme} theme`);
  }
  for (let i = 0; i < phones; i++) {
    await addOne(0);
    await sleep(400);
  }
  for (let i = 0; i < bots; i++) {
    await addOne(1);
    await sleep(250);
  }
  await waitFor(`${HOST}.__pocketpad.room().players.filter((p) => p.connected).length === ${phones + bots}`, 30_000, 'the players');
  await sleep(800);
  const card = `${HOST}.document.querySelector('.host-game[data-game="${game}"]')`;
  if (!(await evaluate(`!!${card}`))) throw new Error(`no game "${game}" in the library, or not available for ${phones + bots} players`);
  await evaluate(`${card}.click()`);
  await sleep(1500);
  await shot(`${game}-intro`);
  // A utility starts at once; a game waits on its how-to-play screen for Start.
  await press('Start', `${HOST}.document`);
  const started = Date.now();
  for (const s of at.sort((a, b) => a - b)) {
    const wait = started + s * 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    const file = await shot(`${game}-${s}s`);
    const state = await evaluate(`${HOST}.__pocketpadRunner?.()?.state ?? null`);
    const strip = await evaluate(`[...${HOST}.document.querySelectorAll('.run-hud__cell')].map((c) => (c.dataset.state === 'out' ? 'out:' : '') + c.textContent.trim()).join(' ')`);
    console.log(`${String(s).padStart(4)} s  ${state ?? '?'}  ${strip}  ${file}`);
  }
} catch (error) {
  errors.push(`look.mjs: ${error.message}`);
  await shot(`${game}-failed`).catch(() => {});
}

if (errors.length > 0) {
  console.log(`\n${errors.length} error(s):`);
  for (const e of errors) console.log(`  ${e}`);
}
ws.close();
quit(errors.length > 0 ? 1 : 0);

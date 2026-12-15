# Pocketpad — build plan

Pocketpad is a party-game platform. One big screen (laptop or TV) hosts a room; everyone else joins from their phone's browser and the phone becomes their controller. No accounts, no installs.

This document is the plan and the handover: section 0 holds the decisions, section 0.1 says what has been built and what comes next, and section 9.8 tells a new session how to pick the work up.

---

## 0. Decisions so far

Nothing is blocking. These were open and are now settled.

| Topic | Decision |
|-------|----------|
| **Hosting** | Cheap or free: either a small AWS Lightsail instance (recommended), or Render's free web service. On a subdomain, over HTTPS, chosen at the first deployment (section 2.2). The address is not built in anywhere: the QR code is made from whatever address the host's browser is on, so the subdomain does not need to be known in advance and can change later with no rebuild. |
| **Where game logic runs** | In the browser tab that is showing on the TV (section 2.1). The host does not play; this is only about where the rules and physics are calculated. |
| **Host drops out** | A running game survives a host connection drop or page refresh. The room waits up to 30 minutes for its host (section 3.5). |
| **Players per room** | Up to 12. |
| **Kart game** | Top-down 2D now, built so a 3D view can be added later without redoing the racing (section 6.5). |
| **Who manages the room** | The host screen only, with mouse and keyboard. Phones carry no management UI. |
| **Themes** | The host can pick a theme. Built through design tokens so it never touches game rules or physics. Four themes: Cute first, then Midnight, Arcade and Sketchbook (section 7.6). |
| **Tooling** | `pnpm` through `corepack`; installing dependencies is approved. |
| **Networking** | Nothing changes in how phones, server and host talk until Phase 4, where it is talked through with the user first: one relay server as now, a server on the host's own computer for local play, or direct phone-to-host links. Games are written against the SDK, so the choice does not touch them. |
| **Out of scope** | Accounts, saved profiles, online play between households, more than one server. |

---

## 0.1 Status

Last updated 2026-12-14. Phases 1 and 2 are merged into `main`, after the user's first play test; their branches, `phase-1-platform` and `phase-2-games`, are kept. Phase 3 is in progress on the branch `phase-3-games`, taken from `main` (see "Phase 3" below); it is not merged into `main` until the user has played it.

**Phase 1 (platform): built, checked, and used by the user in the Phase 2 play test.** Type-check is clean, 488 tests pass, the production build succeeds, a clean clone builds and starts from the documented commands, and the full loop (join by QR link, customise, a Playground round, results, refreshes on both sides, a server restart) was driven in headless Chrome against the production build.

| Piece | Where | State |
|-------|-------|-------|
| Shared contracts | `shared/` | Done |
| Server | `server/` | Done; 56 tests, plus 35 integration tests with the real client |
| Network layer | `client/src/net/` | Done |
| Design system, UI parts, avatars | `client/src/design/`, `ui/`, `avatar/` | Done, Cute theme only |
| Sound engine | `client/src/audio/` | Done; levels measured, not yet heard by a person |
| Game SDK | `client/src/sdk/` | Done |
| Controller kit | `client/src/controller-kit/` | Tap zone, big button, joystick, status panel, timer (a bar, or a clock with digits). Choice, text, draw and card are placeholders; tilt falls back to a joystick |
| Phone app | `client/src/phone/` | Done |
| Host lobby and game runner | `client/src/host/` | Done |
| Playground | `client/src/games/playground/` | A small test game (joystick, one button, stars). Now the annotated example in the builder guide; in development builds only, not in the real library |
| Dev wall | `client/wall.html` | Host view plus simulated phones, bots and keyboard control. Included in the production build at `/wall.html`, not linked from the app |
| Deployment | `deploy/`, README "Deploying" | Commands for any host, Render settings, and setup and update scripts for a Linux box. The scripts have only been syntax-checked |

**Phase 2 (first games, SDK freeze): built, checked, and played by the user on their laptop and phone.** Type-check is clean, 556 tests pass, the production build succeeds, and each game was played on the dev wall in headless Chrome with bots and simulated phones, from the library card to the results and back to the lobby. The user then played both games with their laptop as the TV and their own phone as the controller, and asked for the changes under "First play test" below.

| Piece | Where | State |
|-------|-------|-------|
| Timer | `client/src/games/timer/` | Done. Presets and a typed time, ring and digits on the TV, the same countdown as a clock on every phone, controls on the host screen (mouse and Space), late joiners get the countdown, survives a host refresh on the wall clock |
| Flutter Rush | `client/src/games/flutter-rush/` | Done. 1–12 players, three rounds |
| Tank Tussle | `client/src/games/tank-tussle/` | Done. 2–8 players, first to three round wins. Rules in `world.ts`, arena generation in `arena.ts` |
| SDK version 1 | `client/src/sdk/` | Frozen. `SDK_VERSION = 1`; `tests/sdk/surface.test.ts` lists the frozen surface and fails on any change. Two optional additions since, both from the first play test: the `triple` icon (on the end of `ICON_IDS`) and the status part's `icons` list. One rename, asked for by the user before any Phase 3 game existed: the avatar's `accessory` is now `extra`, to match the phone's Extras tab (protocol and room file are at version 2, so an old page offers a reload and an old room file is ignored). The surface test now holds the avatar's fields too |
| Game-builder guide | `docs/game-builder-guide.md` | Written: the interface, the 6.10 checklist, patterns from the first games, an annotated example, testing |
| Game test harness | `tests/games/harness.ts` | `playGame()` runs a game on the real session with a fake room |
| Headless look | `scripts/look.mjs` | Plays a game on the dev wall in headless Chrome and saves screenshots |

Platform changes made for Phase 2: the timer part has a `clock` look; a utility takes in everyone in the room, late joiners too (the `playerJoined` event); `corepack pnpm dev` takes `PORT` and `VITE_PORT` so copies can run side by side.

**First play test (2026-12-14), the user's laptop and phone.** What changed as a result:

- Host: a sound button in the bottom-right corner (mute, remembered). It shows sound off until the page is clicked: browsers keep sound off until then, so a refresh of `/host` comes up silent. Coming in through the front page's Start button, music plays at once.
- Avatar editor: the wide Body tiles fit their avatars, and the last tab is called Extras, not Hat (it holds glasses and headphones too); the code calls it `extra` as well.
- Flutter Rush: the trail is one smooth streak; dots, even gliding ones, read as clunky.
- Tank Tussle: three shots that refill after a pause, own shots always count, shots bounce off three walls, a triple's outer shots stop at the first wall, ammo dots and power badges on the TV, and every power held shown on the phone. Details below.
- The user found the input lag fine and does not want the networking changed before it has been talked through in Phase 4 (section 0).

**Game details decided while building, worth knowing when testing:**

- *Flutter Rush:* each tower passed is a point for everyone still flying, and a round win is three more. Flyers hover at staggered heights until their first flap (or 1.8 s), so each can find themselves. A round still going at 110 s is a shared win. The trail is one smooth streak that stays where it was left, moves off with the world, and thins and fades over 0.42 s.
- *Tank Tussle (after play testing):* a tank holds 3 shots. Nothing comes back until it has held fire for 3 s; then they come back one every 0.5 s (the user's numbers). Every shot starts that wait over, so firing steadily runs a tank dry instead of living on one shot at a time. At least 0.2 s between shots. Dots under each tank show its shots, and a badge beside them for each power that runs out, with a ring that drains and blinks for its last two seconds. The phone shows every power held, each with the same icon as its pickup (a `triple` icon and the status part's `icons` list were added to the kit for this, after the freeze). A tank's own shot always knocks it out, point blank into a wall too (in random bot play most knock-outs are then self-inflicted; people aiming should do far better). Two shots that meet cancel out. Pickups appear from 7 s, every 9–13 s, at most two at a time: shield (stops one hit), triple shot (8 s; only the middle shot bounces, the outer two stop at the first wall, as asked in play testing), speed (7 s). The arena starts closing at 60 s, one ring every 7 s, six rings; a tank caught by it is out. The last tanks going out together, or two still running at 110 s, is a draw. Ties on round wins are broken by knock-outs; after seven rounds most wins takes it.
- Tuning to check on real phones: Flutter Rush's gravity and flap (`host.ts` constants), and Tank Tussle's turn rate, tank speed and shot speed (`world.ts`). All were set by eye in headless runs.

**Never verified, because it needs real devices or a real host:**

- Phones beyond the one play test on the user's own phone, over plain HTTP, with no complaints about the joystick or buttons: iPhone and Android differences, full screen, vibration, the numeric keypad, safe areas, sound starting after the Join tap. The screen staying awake and tilt need HTTPS; the first is minor, and only Kart Dash uses tilt.
- How the sounds and music balance. The user has heard the host's music; nobody has judged the mix.
- Readability on a real TV from across a room, and how well the 14 colours separate there.
- Entering full screen on the host, and the narration voice outside Chrome.
- HTTPS, WebSockets through a real proxy, the `TRUSTED_PROXIES` values, the deploy scripts on a real server, the Render settings, and whether Render's free tier accepts a custom subdomain.
- Input lag over the internet. In the first play test it felt fine. If action games feel soft once deployed, tune the games' tolerances first; anything in the network layer waits for the Phase 4 talk (section 0).

**Known rough edges and choices worth knowing:**

- The library scrolls: eleven cards (thirteen with Paint Grab and Tug of War) cannot fit at once with text readable from a distance.
- Long names are cut short on the lobby seat once scores show.
- The shared icon set has no gear, joystick, button, tap or people icon; the host library draws five small ones locally in `client/src/host/library.ts`. The `flap` icon is weak.
- Avatars: horns sit awkwardly on the drop and star bodies, and faces are small at 48 px on the star body.
- Name tags in a crowded arena can still cover a neighbour's feet.
- After a host refresh, an action game replays its round from the round-start checkpoint (Playground restarts with zero stars). That is the planned behaviour for action games.
- A phone that leaves while it has no connection waits four seconds for the link; if it does not return, the player stays in the room, asleep, until kicked.
- A first join lands in the avatar customiser; a rejoin lands on the waiting screen. The customiser is available in the lobby only.
- Mute and Leave are on the phone's own screens, not over a live controller.
- Host volume, mute and theme are saved in the browser; a player's mute is saved on the phone.
- In development builds the host exposes `window.__pocketpad` and `window.__pocketpadRunner()` for driving a live room from the console or from a script.

**Phase 3 (the library): in progress.** Run by a lead session, with every wave at once (the user's choice) and one real dependency: the three drawing games start once the doodle kit's API is merged.

- *How it runs.* Each builder is a fresh sub-agent on Opus, in its own worktree on a branch `p3/<name>`. Builder *n* uses ports 3301+*n*, 5301+*n* and Chrome 9401+*n*. Builders run only their own tests; the lead runs the whole suite, type-check and build at every merge. When a builder reports done, a fresh checker (not shown the builder's report) plays the piece on the dev wall under all four themes, runs the 6.10 checklist and hunts for leaked secrets; the lead merges on its findings plus its own look.
- *Set up on `phase-3-games` so parallel builders never edit the same lines:* one CSS file per new theme (`client/src/design/themes/`), one file per sound set (`client/src/audio/sets/`), one file per new kit part (`client/src/controller-kit/{tilt,choice,card,text,draw}.ts`), one kit-demo sample file per part (`client/src/dev/kit-samples/`), and `look.mjs --theme`. Fonts installed for the new themes: Outfit and Inter (Midnight), Pixelify Sans and Chakra Petch (Arcade), Kalam and Patrick Hand (Sketchbook).
- *Content as plain data, written by two content writers:* Mafia's narration script and pacing (`client/src/games/mafia/script.ts`), and the drawing games' words and prompts (`client/src/games/_doodle-kit/words.ts`).
- *Added to Phase 3 by the user:* Paint Grab (6.11), Tug of War (6.12) and the lobby playground (5.4).
- *Optional SDK additions so far in Phase 3:* the tap zone's `beat` and `team`, `ctx.time.beat`, and the theme tokens `team-1` and `team-2` (for Tug of War; Kickabout's team rings use the tokens too); the draw pad's defaults `DRAW_PAD_INKS`, `DRAW_PAD_SIZES` and `DRAW_PAD_PAPER` (so the doodle kit knows a picture's paper before it is done); a screen's `quiet` flag (no sound or vibration from the phone, for Mafia's night, where a tap sound would tell neighbours who is choosing). Platform fixes: the score strip shows a dropped phone asleep without the game resending it. The guide gained what builders found missing, chiefly: change a screen with `patch`, never `set`, while players hold or answer, because a new screen drops what the phone sent from the old one. All recorded in `tests/sdk/surface.test.ts` and the guide. `client/src/games/index.ts` is union-merged (`.gitattributes`), so parallel game branches never conflict there.
- *28 more games, approved by the user* (Flip Run to Crack Up, with a side-view `_platform-kit`): set up on the branch `phase-3-extras` (one folder and planned card each, and the categories `puzzle` and `battle`), then moved by the user to two other leads on other machines, in their own clones (`pocketpad-platform`, `pocketpad-arena`). They come back as branches to merge after this set is in; their designs then join section 6. Library browsing for about 45 games (categories, a player-count filter) stays here, on `p3x/library`.

| Piece | Branch | State |
|-------|--------|-------|
| Private card, tilt, choice list, text input | `p3/card`, `p3/tilt`, `p3/choice`, `p3/text` | Merged (checked; tilt, choice and text after fixes: tilt stops on a blurred page, a re-given vote is sent, scrolling grids start at the top, right-to-left text, emoji at the limit, the drawing stays readable over the keyboard) |
| Midnight, Sketchbook | `p3/theme-midnight`, `p3/theme-sketchbook` | Merged (checked; Midnight after fixes, with Tank Tussle's marks made to show on a dark floor) |
| Lobby playground | `p3/lobby-playground` | Merged (checked, after fixes: the ball can't stick in a corner; the host's ways out land on the library) |
| Boom Toss | `p3/boom-toss` | Merged (checked, after fixes: an aim kept over a pause, draws, bouncy-bomb guide, spawns) |
| Words and prompts, Mafia script | `p3/words`, `p3/mafia-script` | Merged |
| Draw pad, Kart Dash, Kickabout, Paint Grab, Plank Panic | `p3/<id>` | Checked: merge after fixes (strokes drawn offline; a lap counted twice; a kick charge kept over a pause; a goal lost on refresh; awards over 100%; a round lost on refresh). Being fixed |
| Arcade, doodle kit, Tug of War, Mafia, Doodle Telephone, library browsing | `p3/theme-arcade`, `p3/doodle-kit`, `p3/tug-of-war`, `p3/mafia`, `p3/doodle-telephone`, `p3x/library` | Built; being checked |
| Copycat, Sketch & Guess | `p3/copycat`, `p3/sketch-and-guess` | Building, on the doodle kit and the real parts |

Platform fixes found by checkers, all optional additions: every phone gets its screen again at GO and when the host's link returns, so an answer the game never got reopens; a phone still holding a button says so after a drop (`{ n: 'down', again: true }`); a part's `emit` says whether the event could go; the score strip shows a dropped phone asleep by itself; a quit stops the narrator; a button's cooldown on the phone stands still while the game is paused.

**Next, in order:**

1. Phase 3 (9.3), as above. The user tries it at three milestones: parts and themes in, Wave A games in, all games in.
2. Phase 4 (9.4): consistency review under all four themes. The networking talk, HTTPS deployment and the real-device pass are not for now (the user, 2026-12-15).
3. Game feel and balance come from the user's own play sessions, with fixes made live while they play (dev server, so changes show on a refresh).

Trying a build on a real phone before Phase 4 works over plain HTTP on the same wifi (9.6), as in the first play test.

---

## 1. What the product is

### 1.1 The flow

1. Someone opens Pocketpad on a laptop or TV browser and presses **Start a game**. The screen shows a QR code and a 6-digit code.
2. Everyone else opens the same website on their phone and presses **Join a game**, then scans the QR code or types the code.
3. Each person types a name and gets an avatar in a colour nobody else has. They can customise the avatar and change colour, but two people can never hold the same colour.
4. The host screen shows everyone's names and avatars, plus the game library.
5. A game is picked on the host screen. Every phone turns into the controller for that game. The host screen becomes the shared display.
6. When the game ends, results and the session leaderboard are shown, then back to the library.

### 1.2 Rules the whole platform follows

- **No accounts.** Identity lasts as long as the room does.
- **Come back as yourself.** If a phone locks, refreshes or leaves the page, it rejoins as the same player with the same score (section 2.5).
- **Colour means player.** Platform chrome is neutral; vivid colour is reserved for players. Key elements on a player's phone carry their colour so they can match themselves to the big screen.
- **The host screen is in charge.** All management (picking games, options, kicking, pausing) happens there. Phones only join, customise and play.
- **Phones are glanceable.** A controller has at most three large action buttons, usable without looking.
- **Few words.** Never a sentence or paragraph of caption or helper text under a control; it kills the mood. A label is a word or two; icons and motion do the explaining.
- **Fun first.** Moments like the countdown, a win or a knock-out get sound and animation, not a plain number on a screen.
- **Nothing stalls.** Every phase of every game has a timer and a default action, so a disconnected or distracted player never blocks the room.
- **Sister games.** Every game uses the same intro, countdown, results screen, avatars, sounds and controller parts.

---

## 2. Architecture

### 2.1 The three pieces

```
   PHONE (controller)            SERVER (Node)                HOST (big screen)
 ┌────────────────────┐      ┌──────────────────┐      ┌──────────────────────────┐
 │ join + avatar      │      │ rooms by code    │      │ lobby + library          │
 │ controller runtime │◄────►│ roster, colours  │◄────►│ game runner              │
 │ controller kit     │  WS  │ identity tokens  │  WS  │ the running game         │
 │ (renders a layout  │      │ session scores   │      │ (rules + drawing)        │
 │  the host sends)   │      │ message relay    │      │ music + sound            │
 └────────────────────┘      └──────────────────┘      └──────────────────────────┘
```

**Server: thin and game-agnostic.** It knows about rooms, players, colours, tokens, connection state and session scores. It passes messages between the host and the phones. It contains no game code. Rooms are held in memory and mirrored to one small file, so restarting the server does not drop the rooms in progress; there is no database.

**Host: where the game is calculated and drawn.** The host is the screen everyone looks at and nobody plays on it. "Runs the game" means only this: the game's rules and physics are worked out inside that browser tab, rather than on the server. Because the game is calculated in the same place it is drawn, the big screen is smooth. Inputs travel phone → server → host.

**Phone: a generic controller.** The phone contains no game-specific code. The host sends it a description of a controller screen ("joystick on the left, a Fire button on the right"), the phone renders it from the shared controller kit, and sends back what the player does.

Why this split:

- A game is written once, in one place. It never touches networking.
- Reuse of controller parts is enforced by the design: a game can only ask for parts that exist in the kit.
- Reconnection is simple: the platform remembers the last controller screen it sent each player and sends it again.
- The lobby, roster and scores live on the server, so they survive anything that happens to the host tab.
- The server stays small and cheap to run on your own box.

What it costs:

- A running game lives in the host tab, so surviving a refresh needs the checkpoint mechanism in section 3.5.
- Secrets such as Mafia roles are held in the host tab's memory. That is fine: they are only ever sent to the right phone, and shown on the TV only when the game calls for it.
- Input goes through the server, which adds a hop. Games are designed to tolerate 50–100 ms of input delay: generous hitboxes, no frame-perfect mechanics.

### 2.2 Technology

| Area | Choice | Reason |
|------|--------|--------|
| Language | TypeScript everywhere | The message protocol and the game interface are shared types. That is what keeps parallel game builders from drifting apart. |
| Server | Node 22 + the `ws` package. Built to plain JavaScript for production; in development it runs from TypeScript through a small loader, because some Node builds (Debian and Ubuntu packages) have no built-in TypeScript support. | One process serves the built website and the WebSocket on the same address. |
| Client build | Vite | Fast, and loads each game's code only when it is picked. |
| UI | No framework. Small DOM components and CSS variables. | Phone controllers are data-driven already; games draw on canvas. CSS variables are what make themes cheap. |
| Game drawing | Canvas 2D on a fixed 1920×1080 stage, scaled to fit | Every game uses the same coordinates on every TV. |
| Sound | Web Audio, synthesised | No audio files; every sound comes from one palette (section 7.5). |
| QR code | A small bundled encoder | No external service. |
| Fonts | Self-hosted, open licence | Chosen per theme (section 7.6). |
| Tests | Vitest for server and protocol, scripted bot players for integration | Section 9.4. |

**Deployment:** one Node process listening on a port, behind whatever provides HTTPS on your server (a reverse proxy such as Caddy or nginx). The proxy must pass WebSocket connections through. The site address is read from the browser, with an optional `PUBLIC_URL` setting to override it.

**Two acceptable hosts; the choice is made at the first deployment.** Nothing in the code is tied to either.

*AWS Lightsail, smallest Linux instance (recommended).* About $5 a month. Always on, so no wake-up wait, and it has a real disk, so rooms survive a restart. The cost is upkeep: a Linux box to set up once and update occasionally, using the scripts in `deploy/`.

*Render, free web service.* Costs nothing and needs no upkeep. What the free tier means in practice:

- The service goes to sleep after 15 minutes with no traffic at all. WebSocket messages count as traffic, so a room with anyone in it stays awake.
- The first visit after a sleep takes about a minute to wake, and the browser simply waits: the sleeping server is what serves the page, so it cannot show its own "waking up" screen. Serving the site from Cloudflare Pages with only the server on Render would fix that, at the cost of a second thing to deploy; the server address is a build setting so this stays possible.
- A sleep or a new deployment wipes the server's memory and disk. A sleep only happens when nobody is connected, so no room is lost to it; a deployment during a party would drop the rooms, so do not deploy mid-game.
- Free-tier terms change. If this one goes away, any host that keeps one Node process running and allows WebSockets will do.

**Considered and not chosen:**

- Cloudflare Pages: static files only, cannot run the server.
- Cloudflare Workers with Durable Objects: free, never sleeps, but has a hard daily cap that would cut a long joystick-heavy session off mid-game, and needs the server written a different way. It stays a possible swap later, because the server is thin and holds no game code.
- AWS App Runner and Lightsail's container service: App Runner has no documented WebSocket support and is closed to new customers; the container service is only reported, not documented, to carry WebSockets.
- Running the server on the host's own laptop: needs Node installed on it, trips the laptop's firewall prompt, fails on wifi networks that keep devices apart, and has no HTTPS, so tilt and wake-lock would not work.

**How a build gets there:** work is committed locally in this repository, then pushed to a public GitHub repository. Render deploys from that repository on its own; a Lightsail box runs the update script, which pulls from it.

### 2.3 Project layout

```
pocketpad/
  PLAN.md
  shared/            protocol types, limits, colour palette, avatar spec, scoring table
  server/            http + websocket entry, room store, room logic, code generator
  client/
    index.html       landing page: Start a game / Join a game
    src/
      net/           reconnecting socket, saved session, clock sync
      design/        theme tokens, base styles, fonts, icons
      ui/            shared DOM parts used on both screens
      avatar/        avatar spec, SVG renderer, canvas renderer
      audio/         synth engine, sound palette, music sequencer, narration voice
      host/          lobby, library, game runner, intro / countdown / results / pause
      phone/         join flow, avatar customiser, controller runtime, browser guards
      controller-kit/  controller components, layout templates, registry
      sdk/           defineGame, game context, loop, stage, input store, helpers
      games/
        index.ts     the library registry
        timer/  flutter-rush/  tank-tussle/  kickabout/  kart-dash/  mafia/
        copycat/  doodle-telephone/  sketch-and-guess/  plank-panic/  boom-toss/
        paint-grab/  tug-of-war/
        _doodle-kit/ shared code for the three drawing games
      dev/           phone simulator wall, bot players
  tests/
```

### 2.4 Rooms, codes and identity

- **Room code:** six random digits, checked for collisions. The QR code encodes `https://<site>/join?code=482913`, where `<site>` is the address the host's browser is on.
- **Roles:** one host connection and up to 12 player slots.
- **Player record (server):** id, secret token, name (max 12 characters), avatar (colour, body, face, extra), connected flag, session score, wins, join order.
- **Colour uniqueness** is decided by the server. A colour change is a claim; if two phones claim at once, one wins and the other is told the colour is taken. The customiser shows taken colours as locked, with the owner's avatar on them.
- **Kick:** the host selects a player and removes them. Their token is cancelled, their colour is freed, and their phone shows a "removed" screen.
- **Lock room:** a host toggle that stops new joins. With no accounts, a kicked person could otherwise rejoin with the code.
- **Room lifetime:** a room closes when the host presses **End session**. A room whose host has gone is kept waiting and is cleaned up after 30 minutes with no host connected.
- **Abuse limits:** join attempts are rate-limited per address (six digits are guessable), messages have a size cap, and names are always rendered as plain text.

### 2.5 Reconnection

**Phones**

- On joining, the server returns a player id and a secret token. The phone saves `{code, playerId, token}` in local storage.
- When the socket drops, the phone retries with backoff. When the page becomes visible again (unlock, tab switch, back-forward cache), it reconnects immediately.
- On page load, a saved session is tried first. If the room and slot still exist, the player is back: same name, avatar, colour and score.
- A slot is kept for the life of the room, not for a short grace period, because scores must persist.
- After reconnecting, the host re-sends that player's current controller screen and private display. Controller state is always "the latest screen", never a stream of one-off events, so nothing is missed.
- While a player is disconnected their avatar shows as asleep on the host, all their inputs read as zero, and timed phases apply the default action for them.
- **Lost storage** (private browsing, or the QR scanner opened one browser and they later switched to another): joining with the name of a *disconnected* player offers "Rejoin as Sam?".
- **Two tabs:** the newest connection wins; the older tab shows "Moved to another tab".

**Host:** see section 3.5.

### 2.6 Messages

All traffic is JSON over one WebSocket per device. This section is the outline; the exact messages are in `shared/protocol.ts`, which has grown beyond it (a `countdown` phase with a start time, pause, ready and spectating flags, a per-player session counter, numbered and acknowledged commands, and a join nonce).

| Direction | Messages |
|-----------|----------|
| Host → server | create room, resume room, kick, lock, set room phase, set theme, add scores, relay to player(s) |
| Phone → server | join, rejoin, update name/avatar, leave, relay to host |
| Server → everyone | room snapshot (roster, colours, connection state, scores, phase, theme) on every change |
| Server → one device | relayed message, kicked, room closed, error, clock-sync reply |

- **Continuous input** (joystick, tilt) is state: the phone sends the newest value at most 30 times a second, only when it changes, and always sends a final zero. The host keeps the latest value and games read it each frame.
- **Discrete input** (button down/up, submit, choice) is an event and is delivered in order.
- **Timers** are expressed in server time. Each device measures its offset from the server clock on connect, so a countdown reads the same on the TV and on every phone.
- **Room phase** (`lobby`, `intro`, `playing`, `results`) lives on the server, so a phone that joins or reconnects at any moment knows what to show.

---

## 3. How a game plugs in

### 3.1 What a game is

A folder under `client/src/games/<id>/` with:

- `manifest.ts`: id, name, one-line pitch, category, min and max players, typical length, which controller parts it uses (shown as icons in the library), three "how to play" bullets of a few words each, thumbnail, and any **options** the host can set before starting (a toggle, a stepper or a choice).
- `host.ts`: the game itself, exported through `defineGame`.
- Optionally, game-only helpers.

Adding the game to `games/index.ts` puts it in the library. Nothing on the server or the phone changes.

### 3.2 The interface a game is given

The sketch below is the original design and shows the shape. The SDK is now built, frozen as version 1, and has moved on in details, so **the code is the reference**: `client/src/sdk/types.ts` for every type. `docs/game-builder-guide.md` explains it for game builders.

```ts
defineGame({
  manifest,
  create(ctx: GameContext, resume?: Checkpoint): GameInstance,
});

interface GameContext {
  players: Player[];              // id, name, avatar, colour ramp, connected
  options: Record<string, unknown>; // what the host chose on the intro screen
  theme: ThemeTokens;             // every non-player colour and line style comes from here
  stage: Stage;                   // 1920×1080 canvas, plus a clickable DOM layer for host controls
  controller: {
    set(who: PlayerId | 'all', screen: ControllerScreen): void;   // remembered and re-sent on reconnect
    patch(who: PlayerId, partId: string, props: object): void;    // e.g. update hearts or ammo
    buzz(who: PlayerId, pattern: 'tap' | 'hit' | 'win'): void;    // vibration + phone sound
  };
  input: {
    axis(who: PlayerId, partId: string): { x: number; y: number };  // joystick or tilt, latest value
    held(who: PlayerId, partId: string): boolean;
    on(partId: string, handler: (who: Player, event: InputEvent) => void): void;
  };
  audio: {
    sfx(name: SfxName): void;
    music(mood: MusicMood): void;
    say(text: string): Promise<void>;   // spoken narration on the host
  };
  hud: HostKit;                   // name tags, timer bar, score strip, banners, round interstitials
  drawAvatar(g, player, x, y, size, options?): void;
  random: SeededRandom;
  time: { now(): number; after(ms: number, fn: () => void): void };  // stops while paused
  on(event: 'playerLeft' | 'playerDisconnected' | 'playerReconnected', handler): void;
  checkpoint(state: Checkpoint): void;  // save a resume point (section 3.5)
  end(result: GameResult): void;  // placements, team results, optional awards
}

interface GameInstance {
  update?(dt: number): void;      // fixed 60 Hz step, run by the platform
  render?(g: CanvasRenderingContext2D): void;
  destroy(): void;
}
```

### 3.3 What the platform does around every game

The game only implements the middle step. Everything else is shared, which is what makes the library feel like one family.

1. **How to play.** The TV shows the game's three bullets, a diagram of the controller and the game's options for the host to set. Phones show the real controller, live, so people can try it, plus a **Ready** button.
2. **Countdown.** 3, 2, 1, GO as a moment of its own. Each number slams in with squash and stretch and has its own note, rising each time; GO lands on a chord with a burst of confetti. Phones show the same beats.
3. **The game.**
4. **Results.** A shared podium built from the placements the game reports, plus any awards ("Most goals"). Avatars hop onto the podium in reverse order.
5. **Leaderboard.** Session standings with animated rank changes.
6. **Next.** Play again, or back to the library.

Also shared:

- **Pause:** Space or Esc on the host. Resume, quit to lobby, and the player list for kicking.
- **Late joiners** wait as spectators and are included from the next game.
- **Too few players:** a game ends early and cleanly if kicks take it below its minimum.

### 3.4 Scoring and the leaderboard

- A game reports **placements**: an ordered list of groups of players, so ties and teams are natural.
- The platform turns placements into session points from one table in `shared/` (starting point: 1st 10, 2nd 7, 3rd 5, 4th 3, everyone else 1). Team members share their team's placement.
- The leaderboard shows total points and number of wins. It lives on the server for the life of the room.
- Awards are cosmetic and do not add points.

### 3.5 Surviving a host drop

Two different things can happen to the host, and both are covered.

**The connection drops** (a wifi blip, a server restart, the laptop asleep for a while). The host tab is still open and still holds the whole game. The game pauses itself, phones show "Reconnecting…", and play continues where it stopped when the connection returns, however long that takes. No game work is needed for this.

**The page is refreshed or the browser is closed and reopened.** The tab's memory is gone, so the game needs a saved resume point:

- A game calls `ctx.checkpoint(state)` at natural boundaries. The platform stores it in the host browser's local storage, next to the room code and host token.
- On reload, the host reclaims the room from the server (roster, colours and scores are all still there) and restarts the game from its last checkpoint, after a fresh countdown.
- **Turn- and phase-based games** (Mafia, the drawing games, Timer) checkpoint every phase, so they resume in the phase they were in.
- **Action games** checkpoint at the start of each round, so they replay the current round with the match score intact. Saving every tank and bullet mid-flight is not worth the complexity.

The server keeps the room waiting for its host for 30 minutes (section 2.4), so coming back after one minute or twenty works the same.

---

## 4. The controller kit

Shared parts that games compose into a controller screen. A game asks for parts by name; it does not draw its own phone UI.

### 4.1 Parts

| Part | What it does | Used by |
|------|--------------|---------|
| **Tap zone** | The whole screen is one button. Can pulse on a beat and take a team colour. | Flutter Rush, Tug of War |
| **Big button** | Tap or hold. Label and icon. Optional cooldown ring and charge meter. Up to three per screen. | Most action games |
| **Joystick** | Appears under the thumb anywhere in its half of the screen. Analogue, with a dead zone. | Tanks, Kickabout, Plank Panic, Boom Toss, Paint Grab, Kart Dash fallback, lobby playground |
| **Tilt** | Steer by tilting. Handles the permission prompt and calibration; falls back to the joystick if unavailable or declined. | Kart Dash |
| **Choice list** | Pick one or several options. Options can be players (avatar + name), which makes it the voting part. | Mafia, drawing games, team selection |
| **Text input** | Short text with a character limit and a submit button. | Doodle Telephone, Sketch & Guess |
| **Draw pad** | Canvas with a few brush sizes, a small colour set, undo, clear, submit. Sends strokes as compact vector data; can stream live. | The three drawing games |
| **Private card** | Something only this player should see. Has a hold-to-reveal variant so neighbours cannot peek. | Mafia, Sketch & Guess |
| **Status panel** | Passive state: out, waiting, hearts, score, placement. | All |
| **Timer bar** | Countdown synced with the host. | Timed phases |

### 4.2 Layout templates

| Template | Orientation | Shape |
|----------|-------------|-------|
| `gamepad` | Landscape | Joystick or tilt on the left, one to three buttons on the right, thin status strip on top. |
| `tap` | Either | Full-screen tap zone with a status strip. |
| `form` | Portrait | Prompt at the top, one content part (choice, text, draw, card), action at the bottom. |
| `message` | Either | A status panel. |

Every template has the same header: the player's avatar, name and score.

### 4.3 Phone browser behaviour

- **No scroll, zoom or text selection:** fixed-position page, `touch-action: none`, `overscroll-behavior: none`, `user-select: none`, long-press menu and double-tap zoom suppressed, pinch gestures cancelled.
- **Full screen:** requested on the first tap where the browser supports it (Android). iPhone Safari does not allow it for web pages, so layouts use the dynamic viewport height and safe-area insets, and the site ships a web-app manifest so "Add to Home Screen" gives a chrome-free window.
- **Screen stays on:** the Wake Lock API is held while in a room.
- **Orientation:** browsers cannot be forced to rotate, and many phones have rotation locked. A template that wants landscape is drawn rotated when the browser reports portrait, so the player simply holds the phone sideways. Touch positions are mapped through the same rotation.
- **Sound and vibration:** unlocked by the Join tap. Vibration is used where available (Android); iPhones get sound only.
- **Tilt:** needs HTTPS and, on iPhone, a permission tap. The Tilt part owns that flow.

### 4.4 Adding a new part

A part needed by one game is still built in the kit, by the coordinator, so the next game finds it there. Game builders do not create private controller parts.

---

## 5. Shared UI elements

All of these follow the "few words" rule: no explanatory text under a control, labels of a word or two.

### 5.1 Both screens

Buttons (chunky, with a pressed state), cards, avatar, player chip (avatar + name + state), timer (bar and clock), toast, modal, icon set, confetti.

### 5.2 Host screen

- Landing page with **Start a game** and **Join a game**.
- Join card: QR code, the 6-digit code in large type, the site address. A small version stays in the corner of the lobby and the pause screen.
- Player grid: avatars, names, asleep state for disconnected players, kick on selection.
- Game library: cards with thumbnail, name, pitch, player range, length, controller icons. A card is dimmed when the player count does not fit.
- Flow screens: how to play (with game options), ready tracker, countdown, round interstitial, pause, results podium, session leaderboard.
- In-game kit: name tags, score strip, timer, banners.
- Settings: theme, music volume, sound volume, full screen, lock room, end session.
- Sizing: all type is readable from across a room (nothing under 28 px at 1080p) and content stays inside a 5% margin for TVs that crop the edges.

### 5.3 Phone screen

- Code entry: six large digit boxes with the numeric keypad; skipped when arriving from the QR code.
- Name entry.
- Avatar customiser: colour swatches (taken ones locked), body, face, extra, and a dice button for a random look.
- Waiting screen.
- Controller templates (section 4.2).
- Overlays: reconnecting, removed by host, room closed, tilt permission, hold-sideways hint.
- Leave room, behind a hold-to-confirm.

### 5.4 Lobby playground

Added to Phase 3 by the user. Something to do while everyone gathers. Platform work, not a game: it changes the host lobby and the phone's lobby screen.

- **Phone:** the lobby screen gets a small joystick below the player's name, avatar and Ready button, which stay as they are.
- **TV:** avatars wander the lobby floor, bump softly into each other, and can knock a ball about. The room code and QR code always stay visible and unobstructed.
- **Rules:** it stops as soon as the host opens the game library or a game starts. Late joiners drop straight in. Players who never touch the joystick just stand where they appeared. No scoring.
- **Networking:** anything new between phone, server and host is an optional addition only; how networking works is not changed before the Phase 4 talk (section 0).

---

## 6. The game library

Player ranges are starting points to tune in play-testing. Each entry lists the rules, the phone, and the TV.

### 6.1 Timer (utility)

Not a game: a countdown for the room to look at while playing something off-screen, such as a board game.

- **Players:** 0–12. Works with nobody joined.
- **How it works:** on the host screen, pick a preset (30 s, 1, 2, 5, 10 min) or type a time, then start it. Controls are start, pause, reset and restart. Nothing else.
- **TV:** very large digits with a ring that drains. The last ten seconds tick softly; the end is a gentle three-note chime and a slow pulse, not an alarm.
- **Phone:** the same countdown, read-only.
- **Platform notes:** skips how-to-play, ready, results and leaderboard, and awards no points. It is the first thing built on the SDK, as the smallest possible proof that a library entry plugs in.

### 6.2 Flutter Rush (the tap-to-fly game)

- **Players:** 1–12.
- **Rules:** the world scrolls sideways. Tap to flap upward; gravity does the rest. Fly through the gaps in toy-block towers. Hitting a tower or the ground costs a heart (three hearts, with a moment of safety afterwards). Speed rises and gaps narrow over time. Last one flying wins the round. Three rounds; placement is by total points.
- **Phone:** `tap` template. The whole screen is the tap area, with the player's avatar in the middle and their hearts. When out: placement.
- **TV:** one shared side-scrolling scene. Every avatar flies at the same horizontal position with a name tag and a coloured trail; a strip along the top shows hearts per player.
- **Parts:** tap zone, status panel.

### 6.3 Tank Tussle (tanks)

- **Players:** 2–8.
- **Rules:** top-down arena, generated fresh each round (mirrored for fairness, guaranteed to be fully connected, with some breakable crates). The tank drives and aims in the direction of the joystick. Shots bounce off three walls (first built as one; changed after play testing); a tank holds three shots. One hit knocks a tank out. After 60 seconds the arena shrinks to force an ending. Occasional pickups: shield, triple shot, speed. First to three round wins.
- **Phone:** `gamepad` template: joystick, **Fire** button with ammo pips (3 shots, refilled after a pause; see 0.1), and the powers held in the status strip.
- **TV:** the whole map on one screen; round score along the top.
- **Parts:** joystick, big button.

### 6.4 Kickabout (soccer)

- **Players:** 2–12, in two teams.
- **Rules:** top-down pitch with a bouncy ball. Teams are balanced automatically and shown before kick-off; players can swap sides on their phone. **Kick**: tap for a quick kick, hold to charge a harder one. **Dash**: a short burst on a cooldown. Three-minute match; a draw goes to golden goal.
- **Phone:** `gamepad` template: joystick, **Kick**, **Dash**.
- **TV:** the whole pitch, score and clock at the top, goal replays as a short banner. Each player keeps their own colour; the team is shown as a ring under the avatar and by the half they defend.
- **Results:** the winning team shares first place. Awards for most goals and most saves.
- **Parts:** joystick, big button, choice list (team swap).

### 6.5 Kart Dash (kart racing)

- **Players:** 1–8.
- **Rules:** top-down 2D racing, three laps, three tracks. Leaving the track slows you down; karts bump each other; boost pads on the track and a collectable boost. Checkpoints stop shortcuts. Placement by finishing order.
- **Phone:** `gamepad` template. Steering is **tilt** by default with a one-tap switch to the joystick. Buttons: **Go** (hold), **Brake**, **Boost**.
- **TV:** split screen for 2–4 players, each view following one kart, with a shared minimap. For 5–8 players the camera switches to a single whole-track view, since eight split views are unreadable on a TV. Positions and lap counts on each view.
- **Parts:** tilt, joystick, big button.
- **Room for 3D later:** the race itself (karts, track, collisions, laps) is calculated on a flat plane and kept separate from the drawing. A later behind-the-kart 3D view with cute models would draw the same race, with the same phone controls, without rewriting the racing. It is not part of the first build.

### 6.6 Mafia

The TV is the narrator, so nobody has to sit out as moderator. It gives every direction out loud, because people have their eyes closed at night.

- **Players:** 5–12.
- **Host options (set on the host screen before starting):**
  - Number of Mafia: a stepper, pre-set from the player count (1 for 5–6, 2 for 7–9, 3 for 10–12) and capped below half the room.
  - Doctor: on or off.
  - Detective: on or off.
  - With both off, this is the plain game: Mafia and Villagers.
- **Roles:** dealt privately to each phone on a hold-to-reveal card.
- **Night**, spoken by the TV:
  1. "Everyone, close your eyes."
  2. "Mafia, open your eyes." The TV may show who the Mafia are while only they are looking; it never says their names aloud. Each Mafia player picks a victim on their phone and can see the others' picks. Each presses **Done**. When all are done (or the timer ends), the TV clears the names and says "Mafia, close your eyes."
  3. If the Doctor is on: "Doctor, open your eyes." Pick someone to protect, press **Done**, "Doctor, close your eyes."
  4. If the Detective is on: "Detective, open your eyes." Pick someone; their side is shown privately on the phone. **Done**, "Detective, close your eyes."
  5. "Everyone, open your eyes."
  - If the Doctor or Detective has been eliminated, their step still plays with a believable pause, so the silence gives nothing away.
- **Day:** the TV announces what happened. Discussion runs on a timer that players can vote to skip. Then everyone votes on their phone; votes are revealed together on the TV. A majority eliminates; a tie eliminates nobody.
- **Eliminated players:** the phone becomes a ghost view that shows every role. They keep their eyes open and stay quiet.
- **Win:** town wins when all Mafia are out; Mafia win when they equal the town in number.
- **End:** the TV replays the whole game night by night with roles revealed.
- **Phone:** `form` template: private role card, choice list of living players with a **Done** button, status panel. Phones are silent at night.
- **TV:** night and day scenes, the circle of players with eliminated ones marked, directions as large text and as speech, timers, vote reveal.
- **Parts:** private card, choice list, status panel, timer bar, narration voice.

### 6.7 The drawing games

Three library entries that share one kit (`_doodle-kit`): the draw pad, the stroke format, a replay view that redraws a picture stroke by stroke on the TV, and the end-of-game album. During private drawing phases the TV shows only the timer and who has finished, never the drawings.

**Copycat** (draw, pass, copy)

- **Players:** 3–12.
- **Rules:** everyone draws a prompt. Drawings are passed along; each player copies the drawing they receive. The time limit shrinks every pass (60, 40, 25, 15, 8 seconds), so copies get messier. Chains are as long as the player count, up to six passes.
- **End:** the TV plays each chain as a flipbook from the original to the wreck. Everyone votes for their favourite chain on their phone.
- **Scoring:** points for votes.

**Doodle Telephone** (draw, describe, draw)

- **Players:** 4–12.
- **Rules:** everyone writes a prompt. Then turns alternate: draw the prompt you were given, describe the drawing you were given, draw that description, and so on. The passing order is a rotation, so nobody sees their own chain again. Up to eight steps.
- **End:** the album is revealed chain by chain on the TV. Players tap to like entries.
- **Scoring:** points for likes.

**Sketch & Guess** (live drawing and guessing)

- **Players:** 3–12.
- **Rules:** players take turns as the artist. The artist privately picks one of three words and draws; the strokes appear live on the TV. Everyone else types guesses on their phone. Correct guesses are not shown, only "Sam got it!". Letters of the word are revealed as hints over time. Faster guesses score more; the artist scores for each person who gets it. Everyone draws once (twice with four or fewer players).
- **Phone:** the artist gets the draw pad and the private word; guessers get the text input.
- **TV:** the live whiteboard, hint letters, timer, and a feed of who has guessed.

**Parts for all three:** draw pad, text input, choice list, private card, timer bar.

### 6.8 Plank Panic (stay on the beams, push others off)

- **Players:** 2–12.
- **Rules:** top-down map of narrow walkways over a drop. Movement has a little slide to it. **Push** shoves anyone directly in front of you, on a short cooldown. Falling off costs a life (three lives, respawn with a moment of safety). Sections of walkway flash and then crumble as the round goes on. Last one standing wins. Best of three rounds.
- **Phone:** `gamepad` template: joystick, **Push**.
- **TV:** the whole map on one screen, lives per player along the top.
- **Parts:** joystick, big button.

### 6.9 Boom Toss (throw things that explode, with power-ups)

- **Players:** 2–12.
- **Rules:** top-down arena with walls and breakable crates; free movement, not a grid. Hold **Throw** to charge distance, release to lob a bomb in the direction you face. It lands, fuses for a second and bursts. Being caught costs a heart (three hearts). Crates drop power-ups: bigger blast, carry two bombs, speed, shield, bouncy bomb. After 90 seconds the arena shrinks. Last one standing wins. Best of three rounds.
- **Phone:** `gamepad` template: joystick, **Throw** with a charge meter, power-up shown in the status strip.
- **TV:** the whole arena on one screen; hearts and held power-ups along the top.
- **Parts:** joystick, big button.

### 6.10 Rules every game follows

- Players are always drawn with the shared avatar renderer in their own colour, with the shared name tag.
- Every colour and line style that is not a player's comes from the theme tokens, never a fixed value.
- Rounds with elimination are short (under two minutes) so nobody waits long, and an eliminated phone always shows clearly what happened.
- A kicked player is removed from the game immediately; a disconnected player idles and can pick up where they left off.
- The game calls `checkpoint` at every phase or round boundary.
- The game works at its minimum and its maximum player count.
- Only kit parts on the phone; only the shared sound palette; the shared intro, countdown and results.
- Text on either screen is kept to a few words.

### 6.11 Paint Grab (paint the floor, steal it back)

Added to Phase 3 by the user, after 6.10 was written, so the rules above keep their number.

- **Players:** 2–12.
- **Rules:** top-down arena. Each player leaves paint in their colour wherever they go, and painting over someone's colour steals that floor. **Dash**: a short burst on a cooldown; dashing into someone stuns them for a moment. A splat pickup appears now and then and paints a big circle around whoever takes it. Three rounds of 60 seconds; each round gives points by place, and most points wins. The arena grows with the player count.
- **Phone:** `gamepad` template: joystick, **Dash** showing its cooldown.
- **TV:** the whole arena; a live bar along the top showing each colour's share, a big countdown for the last 10 seconds, and the bar revealed at the end of each round.
- **Results:** placed by total points. Awards for most floor stolen and biggest splat.
- **Parts:** joystick, big button, status panel.

### 6.12 Tug of War (pull in rhythm)

Added to Phase 3 by the user, with Paint Grab.

- **Players:** 2–12, in two teams.
- **Rules:** teams are balanced automatically; with uneven teams, the smaller team pulls a bit harder per player. You pull hardest by tapping at a steady pace that matches a drum beat; mashing faster than the beat tires you out, so rhythm beats speed. Each player is judged on the gaps between their own taps, not on when the taps arrive, so phone lag doesn't matter. A round ends when the marker crosses a team's line; after 45 seconds the team ahead wins it. Best of three rounds.
- **Phone:** `tap` template. The whole screen is the pull button, pulsing with the beat in the player's team colour.
- **TV:** side view, with both teams' avatars leaning on the rope, a mud pit in the middle, the beat shown clearly, and round wins at the top.
- **Results:** the winning team shares first place. Awards for best rhythm and most pulls.
- **Parts:** tap zone, status panel.
- **Kit additions made for it (optional, after the freeze):** the tap zone's `beat` (it pulses on the server clock, in step with the TV; built with `ctx.time.beat`) and `team` (drawn in a team colour), and two theme tokens, `team-1` and `team-2`, for the sides of any team game (Kickabout's team rings use them too).

---

## 7. Look, feel and sound

### 7.1 Direction

A friendly, lightweight mobile-game look: chunky rounded shapes, soft colours, squishy buttons, characters with simple faces. Cute without being babyish. One design system drives every screen, so a redesign or a new theme means changing tokens and shared parts, not every game.

### 7.2 Colour

**Neutrals for the default theme** (the platform never uses a vivid colour for itself):

| Token | Value | Use |
|-------|-------|-----|
| Night | `#2A1F4E` | Host background, with a soft gradient to `#3B2A6B` and slow drifting shapes |
| Cream | `#FFF7E8` | Cards and phone background |
| Ink | `#2B2140` | Text and outlines |
| Mist | `#B9B2D6` | Secondary text, disabled states |

**Player colours:** 14 swatches for 12 players, so there is always a free one to switch to. The same in every theme.

Cherry `#FF4D5E`, Tangerine `#FF8A1F`, Honey `#FFC71F`, Lime `#A5DC2F`, Clover `#2FBF5B`, Teal `#12A5A5`, Sky `#45B8FF`, Cobalt `#3D5BF5`, Grape `#8E54E9`, Orchid `#D36BFF`, Bubblegum `#FF6FB5`, Cocoa `#9C6B4A`, Slate `#6F7F99`, Snow `#F4F1EA`.

- Each swatch ships as a ramp: base, dark (outline and button edge), light and the text colour that reads on it.
- Exact values will be tuned on a real TV for separation between neighbours such as Grape, Orchid and Bubblegum.
- Every avatar has an outline, so pale colours stay visible on any background.
- Colour is never the only cue: name tags and avatar shape back it up.

**On the phone:** the screen itself stays neutral. The player's colour appears on particular elements only: their avatar and name chip, the main action buttons, the joystick knob, the selected choice, and timer and meter fills.

### 7.3 Shape, type and motion

- Corner radii of 16 and 24 px; pills for chips. Outlines 3 px.
- Buttons have a solid darker edge underneath and sink into it when pressed.
- In the Cute theme: Fredoka for headings, numbers and buttons; Nunito for body text.
- Motion is short and springy (150–250 ms), with squash-and-stretch on avatars and on big moments such as the countdown. Reduced-motion settings are respected.

### 7.4 Avatars

- Simple blob characters assembled from parts: 6 bodies, 8 faces, 10 extras, in the player's colour.
- One spec, two renderers: SVG for menus and phones, canvas for games. Both support expressions (happy, hit, asleep, cheering).
- Games dress the avatar for their world (in a kart, on a tank hatch, with wings) but the face and colour stay recognisable.

### 7.5 Sound

One synthesised palette so everything sounds like it belongs together.

- **Pitch:** every pitched sound uses notes from one pentatonic scale, in the same key as the music. Any two sounds played together are in tune, and rapid taps make a small melody instead of a repeated blip.
- **Timbre:** soft pops, bloops and plucks with quick fades. No buzzers, no harsh alarms. Errors are a low soft thud.
- **Loudness:** a limiter on the output, a low overall level, and a minimum gap between repeats of the same sound.
- **Phones:** a pop on tap, a two-note rise on confirm, a ping for "your turn", a chime on joining. A mute toggle is in the header.
- **Host:** each player gets a signature note from their colour, played when they join, so a full lobby builds a chord. Shared sounds for the countdown (one rising note per number, a chord on GO), round end, win and elimination.
- **Music (host only):** a light generated loop of plucked notes, soft bass and brushed percussion, with four moods in the same key: `bouncy` (lobby), `action` (arcade games), `chill` (Mafia and drawing), `tense` (final seconds). Music dips under important sounds. Volume and mute are in host settings. It starts after the **Start a game** click, which browsers require before audio can play.
- **Narration voice (host only):** the browser's built-in speech, used by Mafia. Music drops right down while it speaks.

### 7.6 Themes

The host picks a theme in settings and every phone in the room follows.

**How it stays cheap.** A theme is a set of tokens, not a set of artwork:

- neutral colours, fonts, corner and outline style (including how wobbly a line is), shadow or glow, background treatment;
- sound timbre and the instrument set for the music (the key and the notes stay the same).

Games draw everything with shared helpers and take every non-player colour and line style from those tokens. A theme therefore re-skins every game automatically. Game rules, physics, maps and player colours are identical in every theme, and no game ships separate art per theme.

**The themes:**

| Theme | Feel | Tokens in short |
|-------|------|-----------------|
| **Cute** (default, built first) | The friendly look described above. | Plum and cream, rounded fonts, solid button edges, plucked sounds. |
| **Midnight** | Dark and calm, for focus. | Near-black surfaces, thin outlines, a clean geometric font, less motion, softer and sparser sounds. |
| **Arcade** | Loud and retro. | Black background, neon outlines with glow, a pixel display font, square-wave chip sounds. |
| **Sketchbook** | Hand-drawn, like doodles on paper. | Off-white paper with a faint grid, wobbly pencil outlines, flat marker fills, a handwriting font, woody tapping sounds. |

**Order of work.** Tokens are used from the first line of UI, so theming is never a retrofit. Cute ships first. Midnight, Arcade and Sketchbook are added as token sets alongside Phase 3's Wave A (first planned for the polish phase; moved earlier by the user), and each game is checked under all four as it is built. If a game cannot look right under a theme through tokens alone, that game keeps the nearest fit rather than getting custom art.

---

## 8. Things that could go wrong

| Risk | Plan |
|------|------|
| Input lag through the server makes action games feel soft | Design tolerances into each game and measure early with real phones against your server. A direct phone-to-host link can be added behind the network layer if it is ever needed. |
| iPhone limits: no full screen, tilt behind a permission, no vibration | Layouts that work with the browser bar visible; tilt always has a joystick fallback; sound substitutes for vibration. |
| Phones sleeping during slow games (Mafia) | Wake lock, plus reconnection that restores the exact screen. |
| The narration voice differs between browsers, or is missing | Test on the browsers you would host from; pick the best available voice; fall back to distinct chimes with large on-screen text. Recorded lines are a later upgrade. |
| Games drifting apart in look and behaviour when built in parallel | Frozen SDK before parallel work, kit-only phone UI, the checklist in 6.10, a review pass per game. |
| Fourteen colours hard to tell apart on a TV | Tune on real hardware; outlines, shapes and name tags as backup. |
| The free host sleeps when idle, or its free tier changes | Nothing in the code is tied to one host, so moving is a redeploy. The site can be split onto Cloudflare Pages if the wake-up wait matters. |
| A theme makes one game hard to read | Each game is checked under every theme; fixes go into tokens and shared helpers. |

---

## 9. Build order

### 9.1 Phase 1: platform (coordinator)

1. Project scaffold, shared protocol types, server with rooms, codes, tokens, colour claims, relay, scores, and the room file that survives a restart.
2. Design system: theme tokens (Cute), fonts, shared UI parts, avatars, sound engine.
3. Host: landing, lobby, join card, player grid, kick, lock, library shell, settings.
4. Phone: join by QR or code, name, avatar customiser, waiting screen, browser guards, wake lock, reconnection.
5. SDK and game runner: stage, loop, input store, game options, how-to-play, countdown, pause, results, leaderboard, checkpoint and resume.
6. Controller kit, first parts: tap zone, big button, joystick, status panel, timer bar.
7. Development tools: a page that shows a wall of simulated phones next to the host view, and scripted bot players, so any game can be tested by one person with no phones.

**Done when:** a room can be created, joined by several real phones, survive lock and refresh on both sides, and kick works.

### 9.2 Phase 2: prove the plug-in path (coordinator)

Phase 2 is built in a new session on Opus, on a branch `phase-2-games` taken from `phase-1-platform` (Phase 1 is not merged to `main` until the user has tried it; both were merged on 2026-12-14, after the first play test). Timer goes first on its own; Flutter Rush and Tank Tussle can then be built side by side, each in its own folder. Check each game by running it with the dev wall and headless Chrome, not only by its tests.

1. **Timer**: the smallest library entry.
2. **Flutter Rush**: the simplest real game, end to end with scoring.
3. **Tank Tussle**: proves the gamepad template and joystick.
4. Freeze SDK version 1 and write the game-builder guide (the interface, the checklist in 6.10, one annotated example).

### 9.3 Phase 3: the library, in parallel (one sub-agent per game)

The coordinator builds any new kit parts **before** the wave that needs them. Each sub-agent works only inside its own game folder and reports any missing part or SDK gap back to the coordinator instead of working around it.

Each game builder is a **fresh** sub-agent, not a copy of the coordinator's conversation. It works from the game-builder guide written at the end of Phase 2, this plan, and the code. That keeps each builder cheap, and it proves the guide is complete enough for anyone to build a game from. Builders can run on a different model from the coordinator (the user's Fable allowance is limited, so Opus is the intended choice); the coordinator checks every game against the checklist in 6.10 by running it.

| Wave | Kit work first | Games built in parallel |
|------|----------------|-------------------------|
| A | none (joystick and buttons exist; the tap zone's beat and team colour were added for Tug of War). The Midnight, Arcade and Sketchbook themes and the lobby playground (5.4) are built alongside | Kickabout, Plank Panic, Boom Toss, Paint Grab, Tug of War |
| B | Tilt | Kart Dash |
| C | Choice list, private card, narration voice | Mafia |
| D | Draw pad, text input, doodle kit | Copycat, Doodle Telephone, Sketch & Guess |

### 9.4 Phase 4: integration and polish

- Review each game against the checklist in 6.10 and fix inconsistencies.
- Check every game under all four themes (the three extra themes are built in Wave A).
- Automated checks: server room logic and protocol tests; bot-driven runs of join, reconnect, kick, host refresh, and a full round of each game.

**Not for now (the user, 2026-12-15).** These stay in the plan but are not being worked on. The user runs the server themselves for now and has already tested on their own phone.

- Networking: talk it through with the user before deploying (section 0). Nothing in it changes before then.
- Real-device pass on an iPhone and an Android phone with a TV: touch feel, orientation, tilt, sound balance, readability from the sofa.
- Deployment to a subdomain, with HTTPS.

### 9.5 What must be in order and what can overlap

**Strictly in order:**

- The platform comes before any game.
- The SDK freeze (end of Phase 2) comes before sub-agents write game code. A game written against an interface that is still moving gets rewritten.

**Can overlap:**

- Inside Phase 1, the server, the design system (with avatars and sound) and the dev tools do not depend on each other. Sub-agents build them side by side and the coordinator joins them up.
- During Phases 1 and 2, in the background: game content that needs no code. Word and prompt lists for the drawing games, the Mafia narration script, arena, beam-map and track layouts as data, and starting balance numbers.
- After the freeze, the waves in 9.3 overlap: kit parts for a later wave are built while the earlier wave's games are in progress.

### 9.6 How you test

- **On a computer:** the dev wall (`/wall.html`) shows the host view with a wall of simulated phones in one browser window, with bots to fill a room and keyboard control for one phone. Good for rules, flow and looks.
- **Phones without a deployment:** phones on the same wifi can join over plain HTTP at an address they can reach, so tilt and wake-lock will not work. Open the host page at that same address, not `localhost`, so the QR code points somewhere the phone can reach.
- **On real phones, fully:** a deployment on a subdomain. It is the real setup, with HTTPS, so tilt and wake-lock work.
- **Phase 1 checklist**, on the deployed site with two or more phones (or `/wall.html` for a no-phones check):
  1. *Join:* press Start a game, scan the QR code, enter names. Each phone appears on the big screen in a different colour.
  2. *Customise:* change colour, body, face and extras. The big screen updates, and a colour someone else holds shows a lock.
  3. *Phone lock and refresh:* lock a phone for ten seconds, then refresh its page. It returns as the same player without asking for a name.
  4. *Host refresh:* refresh the laptop page in the lobby. Same code, same players, same scores.
  5. *Lock room:* Settings, Lock room, then try to join from another phone. It sees "Locked". Unlock afterwards.
  6. *A round:* pick Playground (on the dev wall; it is in development builds only, so on a deployed site pick Flutter Rush instead), press Ready on every phone, play. The countdown is in step on TV and phones, avatars follow the sticks, then podium, leaderboard, and scores in the lobby.
  7. *Refresh mid-game:* refresh a phone (same player and controller return), then the laptop (the round restarts after a new countdown).
  8. *Kick:* click a player on the big screen, press Kick. That phone shows "Removed" and the seat is gone.
- **Checkpoints for you:** end of Phase 1 (the checklist above), after each game in Phase 2, after each wave in Phase 3, then the full pass in Phase 4. None of these blocks the build; they are the points where trying it is most useful.
- **Reporting to the user:** one summary at each milestone, or when a decision is needed or something has gone wrong. Not a running commentary as each builder finishes.

### 9.7 Git

- The default branch is `main`. Nothing is built directly on it.
- One branch per phase (`phase-1-platform`, …). In Phase 3 each sub-agent works on its own branch and working copy, one per game.
- A branch is merged into `main` when its "done when" is met and you have tried it.
- Commits are made locally as work goes, without waiting for a go-ahead on each one. Pushing to GitHub is done by you, when you want to test or use a build.

### 9.8 Picking this up in a new session

Everything a new session needs is in the repository; nothing depends on an earlier conversation.

1. Read this plan (sections 0, 0.1, 3, 4 and 6.10 first), then `README.md` for commands and conventions.
2. The contracts are in `shared/`. Read `shared/controller.ts` and `shared/protocol.ts` before touching anything that crosses the network.
3. A game is written against `client/src/sdk/` (start at `index.ts` and `types.ts`), as `docs/game-builder-guide.md` describes. `client/src/games/` holds four examples: Playground (the smallest), Timer, Flutter Rush and Tank Tussle.
4. Run `corepack pnpm typecheck`, `test` and `build` before and after any change. Drive real pages with headless Chrome for anything visual; the dev wall is the quickest way to see a game with several players, and `scripts/look.mjs` plays one there and saves screenshots.
5. Work on a branch, commit locally, never push (9.7).
6. After each finished piece, update section 0.1.

Phase 3 builders start from `docs/game-builder-guide.md`, then this plan's entry for their game.

---

## 10. Scope

**Not part of Pocketpad:** accounts, saved profiles, online play between households, more than one server.

**Possible later:**

- A 3D view for Kart Dash (section 6.5).
- Recorded narration for Mafia.
- A direct phone-to-host connection, if input lag ever needs it.

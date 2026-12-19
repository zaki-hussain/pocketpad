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

Last updated 2026-12-15. Phases 1 and 2 are merged into `main`, after the user's first play test. Phase 3 is merged into `main` too, on 2026-12-15, once every piece had passed its checks (the user asked for it to be merged when done, after playing an early test build; see "Phase 3" below). The phase branches are deleted: each phase's end is the second parent of its merge into `main` (Phase 3 `6ace244^2`, Phases 1 and 2 `a99a5a0^2`), and Phase 1's end, which has no merge of its own, is the tag `phase-1`.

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

**Phase 3 (the library): built and checked.** Type-check is clean, 4,355 tests pass (2 skipped: the tests of planned "coming soon" cards, now that every planned game is real) and the production build succeeds. The library has 41 entries: Timer and 40 games, 28 of them added during the phase (6.13–6.40). The user has played an early test build (`phase-3-playtest`), not the finished phase.

| Piece | Where | State |
|-------|-------|-------|
| Private card, tilt, choice list, text input | `client/src/controller-kit/{card,tilt,choice,text}.ts` | Done. Tilt asks for permission, calibrates and has its own switch to a joystick |
| Draw pad | `client/src/controller-kit/draw.ts` | Done. Strokes as compact vectors, streamed live; inks, sizes and paper are SDK defaults |
| Midnight, Sketchbook, Arcade themes | `client/src/design/themes/`, sound sets in `client/src/audio/sets/` | Done, each with its fonts and sound set (7.6) |
| Library browsing | `client/src/host/library-screen.ts`, `library-browse.ts` | Done. A screen of its own from the lobby: a tab per category, a player-count filter, cards three across, arrow keys, a small join card in the corner; it keeps its place over a host refresh |
| Lobby playground | `client/src/host/playground.ts`, `floor.ts` | Done (5.4) |
| Platform kit | `client/src/games/_platform-kit/` | Done; under 14 games (6.41) |
| Doodle kit | `client/src/games/_doodle-kit/` | Done; under the three drawing games (6.7, 6.41) |
| Kickabout, Kart Dash, Mafia, Sketch & Guess, Copycat, Doodle Telephone, Plank Panic, Boom Toss, Paint Grab, Tug of War | `client/src/games/<id>/` | Done (6.4–6.12, with notes where the build differs) |
| Battle games: Paint Brawl, Dodgeball, Snowball Fort, Crumble Floor, Crack Up, Crown Grab, Bumper Boats, Pillow Brawl, Water Fight, Spin Tops, Cannon Islands | `client/src/games/<id>/` | Done (6.13–6.23) |
| Races and runs: Lane Dash, Flip Run, Rooftop Rush, Wall Hop, Swing Rush, Bounce Ball, Balloon Drift, Bubble Dive, Gravity Grab | `client/src/games/<id>/` | Done (6.24–6.32) |
| Puzzle crews: Heavy & Light, Light & Shadow, Magnet Mates, Rope Pals, Colour Gates, Block Builders, Twist Maze, Escape Crew | `client/src/games/<id>/` | Done (6.33–6.40) |

**Phase 3, how it was run.** Run by a lead session, with every wave at once (the user's choice) and one real dependency: the three drawing games start once the doodle kit's API is merged.

- *How it runs.* Each builder is a fresh sub-agent on Opus, in its own worktree on a branch `p3/<name>`. Builder *n* uses ports 3301+*n*, 5301+*n* and Chrome 9401+*n*. Builders run only their own tests; the lead runs the whole suite, type-check and build at every merge. When a builder reports done, a fresh checker (not shown the builder's report) plays the piece on the dev wall under all four themes, runs the 6.10 checklist and hunts for leaked secrets; the lead merges on its findings plus its own look.
- *Set up on `phase-3-games` so parallel builders never edit the same lines:* one CSS file per new theme (`client/src/design/themes/`), one file per sound set (`client/src/audio/sets/`), one file per new kit part (`client/src/controller-kit/{tilt,choice,card,text,draw}.ts`), one kit-demo sample file per part (`client/src/dev/kit-samples/`), and `look.mjs --theme`. Fonts installed for the new themes: Outfit and Inter (Midnight), Pixelify Sans and Chakra Petch (Arcade), Kalam and Patrick Hand (Sketchbook).
- *Content as plain data, written by two content writers:* Mafia's narration script and pacing (`client/src/games/mafia/script.ts`), and the drawing games' words and prompts (`client/src/games/_doodle-kit/words.ts`).
- *Added to Phase 3 by the user:* Paint Grab (6.11), Tug of War (6.12) and the lobby playground (5.4).
- *Optional SDK additions so far in Phase 3:* the tap zone's `beat` and `team`, `ctx.time.beat`, and the theme tokens `team-1` and `team-2` (for Tug of War; Kickabout's team rings use the tokens too); the draw pad's defaults `DRAW_PAD_INKS`, `DRAW_PAD_SIZES` and `DRAW_PAD_PAPER` (so the doodle kit knows a picture's paper before it is done); a screen's `quiet` flag (no sound or vibration from the phone, for Mafia's night, where a tap sound would tell neighbours who is choosing). Platform fixes: the score strip shows a dropped phone asleep without the game resending it. The guide gained what builders found missing, chiefly: change a screen with `patch`, never `set`, while players hold or answer, because a new screen drops what the phone sent from the old one. All recorded in `tests/sdk/surface.test.ts` and the guide. `client/src/games/index.ts` is union-merged (`.gitattributes`), so parallel game branches never conflict there.
- *28 more games, approved by the user* (Flip Run to Crack Up, with a side-view `_platform-kit`): set up on the branch `phase-3-extras` (one folder and planned card each, and the categories `puzzle` and `battle`), then moved by the user to two other leads on other machines, in their own clones (`pocketpad-platform`, `pocketpad-arena`). They come back as branches to merge after this set is in; their designs are now in section 6 (6.13–6.40). Library browsing for about 45 games (categories, a player-count filter) stays here, on `p3x/library`.

The merge log as it stood midway through the phase, kept for its notes on what checkers found (the table above is current):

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
        ...          and the 28 games of 6.13–6.40, one folder each
        _doodle-kit/ shared code for the three drawing games
        _platform-kit/ the side-view world for the platform games (6.41)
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
- *As built in Phase 3:* round games save twice a round. At round start, the round itself; at round end, the round just played counted and the next round to play (round + 1, with its seed). So a refresh mid-round replays that round, a refresh in the break goes on to the next round, and a refresh after the last round finds nothing left to play: the game ends in `create`, and the platform goes straight to the results, with no countdown or GO.
- Some games also save mid-round, where replaying from the round's start would lose too much: Kickabout (every goal, kick-off and 10 s), Kart Dash (every lap anyone finishes and every 2 s), Cannon Islands (every aim), Rope Pals (every camp and 10 s), Magnet Mates (each level start and end and every 10 s), Colour Gates (whenever a crew starts or clears a level), Block Builders (the clock every 3 s, each flood), Escape Crew (every lock and 10 s), and the drawing games (every answer, every few seconds while a clock runs).

What the platform does around a resume:

- A refresh during the results comes back to the results (the podium is saved with the room's score changes already counted).
- Phones keep the screens they had until the game sends new ones, so a draw pad keeps its picture through a host refresh.
- A game whose phones were all on `quiet` screens when it saved (Mafia's night) stays quiet through the resume's countdown: no beeps or buzzes on the phones.
- A hidden TV tab pauses the game until it is shown again (a hidden tab's clock stands still, so a game left running there would take taps it cannot time).

The server keeps the room waiting for its host for 30 minutes (section 2.4), so coming back after one minute or twenty works the same.

---

## 4. The controller kit

Shared parts that games compose into a controller screen. A game asks for parts by name; it does not draw its own phone UI.

### 4.1 Parts

| Part | What it does | Used by |
|------|--------------|---------|
| **Tap zone** | The whole screen is one button. Can pulse on a beat and take a team colour. | Flutter Rush, Tug of War, and most runs in 6.24–6.32 |
| **Big button** | Tap or hold. Label and icon. Optional cooldown ring and charge meter. Up to three per screen. | Most action games |
| **Joystick** | Appears under the thumb anywhere in its half of the screen. Analogue, with a dead zone. | Tanks, Kickabout, Plank Panic, Boom Toss, Paint Grab, Kart Dash fallback, lobby playground, and most games in 6.13–6.40 |
| **Tilt** | Steer by tilting. Handles the permission prompt and calibration; falls back to the joystick if unavailable or declined. | Kart Dash |
| **Choice list** | Pick one or several options. Options can be players (avatar + name), which makes it the voting part. | Mafia, drawing games, team selection |
| **Text input** | Short text with a character limit and a submit button. | Doodle Telephone, Sketch & Guess |
| **Draw pad** | Canvas with a few brush sizes, a small colour set, undo, clear, submit. Sends strokes as compact vector data; can stream live. | The three drawing games |
| **Private card** | Something only this player should see. Has a hold-to-reveal variant so neighbours cannot peek. | Mafia, Escape Crew (Sketch & Guess was planned to use it; as built it does not, see 6.7) |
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
  - *As built:* the score strip takes two rows at most; its cells step down in size until it fits (to 58 px tall at 11–12 players with hearts). Banners hang 16 px below the strip as measured, however it wraps. `ctx.hud.top()` gives a game the stage y just below the strip and the clock, so a game can lay itself out under them (added after the freeze).
  - *As built:* the results show up to three names on each podium step (a bigger tie shows faces only; the leaderboard after it has the names), and at most three award pills, awards with the same title and value sharing one.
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

6.1–6.12 are the first set, as planned; where the build differs, a note says so (*as built* for detail added while building, *changed* where the plan's own words no longer hold). 6.13–6.40 are the 28 games added during Phase 3, and 6.41 the two kits they share. A game whose folder has a `DESIGN.md` describes itself there as built; the plan links it rather than copying it.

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
- **As built (Phase 2):** a tower passed is a point for everyone still flying, a round win three more; a round still going at 110 s is a shared win. Each round's start and end is saved, so a host refresh in the break plays on from the next round. Awards: Most towers, Busiest wings. Tuning in `host.ts` (gravity, flap).

### 6.3 Tank Tussle (tanks)

- **Players:** 2–8.
- **Rules:** top-down arena, generated fresh each round (mirrored for fairness, guaranteed to be fully connected, with some breakable crates). The tank drives and aims in the direction of the joystick. Shots bounce off three walls (first built as one; changed after play testing). One hit knocks a tank out, and a tank's own shot counts. After 60 seconds the arena shrinks to force an ending. Occasional pickups: shield, triple shot, speed. First to three round wins.
- **Ammo (changed after play testing):** a tank holds 3 shots. Nothing comes back until it has held fire for 3 s, then one every 0.5 s; every shot starts the wait again. A triple's middle shot bounces; its two outer shots stop at the first wall.
- **Rounds (as built):** the last tanks going out together, or two still running at 110 s, is a draw; after seven rounds most wins takes it, ties broken by knock-outs. Each round's start and end is saved, so a host refresh in the break plays on from the next round. Awards: Most hits, Trick shots.
- **Phone:** `gamepad` template: joystick, **Fire** button with ammo pips, and every power held in the status strip (see 0.1).
- **TV:** the whole map on one screen; round score along the top; ammo dots and power badges under each tank.
- **Parts:** joystick, big button, status panel.

### 6.4 Kickabout (soccer)

- **Players:** 2–12, in two teams.
- **Rules:** top-down pitch with a bouncy ball. Teams are balanced automatically and shown before kick-off; players can swap sides on their phone. **Kick**: tap for a quick kick, hold to charge a harder one. **Dash**: a short burst on a cooldown that barges people aside. Three-minute match; a draw goes to golden goal.
- **As built:** the side swap is a 10 s pick at GO; then the sides are evened out (swappers moved back first) and the match kicks off. Match length is a host option, **Minutes** 1–5 (default 3). Golden goal lasts up to 60 s; no goal then is a draw. Saved at every goal, every kick-off and every 10 s, so a host refresh kicks off again with the score and clock as they were.
- **Phone:** `gamepad` template: joystick, **Kick**, **Dash**; a choice list for the side pick.
- **TV:** the whole pitch, score and clock at the top, goal replays as a short banner. Each player keeps their own colour; the team is shown as a ring under the avatar and by the half they defend.
- **Results:** the winning team shares first place. Awards for most goals and most saves.
- **Parts:** joystick, big button, choice list (team swap).

### 6.5 Kart Dash (kart racing)

- **Players:** 1–8.
- **Rules:** top-down 2D racing, three laps, three tracks. Leaving the track slows you down; karts bump each other; boost pads on the track and a collectable boost. Checkpoints stop shortcuts. Placement by finishing order.
- **Phone:** `gamepad` template. Steering is **tilt** by default with a one-tap switch to the joystick. Buttons: **Go** (hold), **Brake**, **Boost**.
- **TV:** split screen for 2–4 players, each view following one kart, with a shared minimap. For 5–8 players the camera switches to a single whole-track view, since eight split views are unreadable on a TV. Positions and lap counts on each view.
- **Parts:** tilt (it carries its own switch to a joystick), big button, status panel.
- **As built:** host options **Track** (Ring, Snake, Hairpin) and **Laps** (1–5, default 3). Boxes on the track give a Boost to carry, up to two. Once the first kart finishes the rest have 20 s; a race that drags on ends at a time limit, the unfinished placed by how far they got. Saved at GO, at every lap anyone finishes and every 2 s, so a host refresh puts karts back near where they were. Awards: Fastest lap, Most bumps.
- **Room for 3D later:** the race itself (karts, track, collisions, laps) is calculated on a flat plane and kept separate from the drawing. A later behind-the-kart 3D view with cute models would draw the same race, with the same phone controls, without rewriting the racing. It is not part of the first build.

### 6.6 Mafia

The TV is the narrator, so nobody has to sit out as moderator. It gives every direction out loud, because people have their eyes closed at night.

- **Players:** 5–12.
- **Host options (set on the host screen before starting):**
  - Number of Mafia: a stepper, pre-set from the player count (1 for 5–6, 2 for 7–9, 3 for 10–12). *Changed in the build:* capped at (players − 2) ÷ 2, rounded down (1 at 5, 2 at 6–7, 3 at 8–9, 4 at 10–11, 5 at 12), so one night's kill always leaves the Mafia fewer than the town and no game can end at the first dawn. "Below half the room" let one kill end the game at odd counts.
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
  - If the Doctor or Detective has been eliminated, their step still plays with a believable pause, so the silence gives nothing away. *As built:* each of their steps runs for a length drawn at random from 12 s up to its timer, the same draw whether the player is alive or out, and Done never ends it early.
  - *As built:* Mafia teammates are greyed out on the Mafia's list; the most-picked target goes, a tie is settled at random, and no pick at all takes someone from the town at random. The Detective's card turns into the checked player's face under "Town" or "Mafia".
- **Day:** the TV announces what happened. Discussion runs on a timer that players can vote to skip (*as built:* 100 s plus 12 s per living player, at most 210 s; more than half the living pressing Skip ends it). Then everyone votes on their phone, for a living player or "No one"; votes are revealed together on the TV. *Changed in the build:* most votes is out; a tie for the most, or "No one" having the most, eliminates nobody. (This read "a majority eliminates", but the tie clause only makes sense for most votes.)
- **Eliminated players:** the phone becomes a ghost view that shows every role. They keep their eyes open and stay quiet.
- **Coming and going (as built):** a dropped phone is drawn asleep and nothing waits for it. A kicked player's seat stays empty, any pick of them is undone, and the game ends at once if the kick settles it. Every phase is saved as it starts, and every confirmed answer the moment it is made, so a host refresh never decides anything twice. Awards: Life saver (Doctor), Sharp eye (Detective). Design: [`client/src/games/mafia/DESIGN.md`](client/src/games/mafia/DESIGN.md) (on `p3/mafia` until merged).
- **Win:** town wins when all Mafia are out; Mafia win when they equal the town in number.
- **End:** the TV replays the whole game night by night with roles revealed.
- **Phone:** `form` template: private role card, choice list of living players with a **Done** button, status panel. Phones are silent at night.
- **TV:** night and day scenes, the circle of players with eliminated ones marked, directions as large text and as speech, timers, vote reveal.
- **Parts:** private card, choice list, status panel, timer bar, narration voice.

### 6.7 The drawing games

Three library entries that share one kit (`_doodle-kit`, see 6.41): the draw pad, the stroke format, a replay view that redraws a picture stroke by stroke on the TV, and the end-of-game album. During private drawing phases the TV shows only the timer and who has finished, never the drawings.

*Added in the build:* each drawing step gets its own pad id (the kit's `stepPadId(step)`). A phone keeps its pad when the next screen has the same parts, so with one id a phone that dropped across a step change would send the last step's picture, or a Done pressed offline, into the new step. Copycat does this; Doodle Telephone's branch still uses one id (it is in final checks, 0.1). Sketch & Guess has a pick screen between turns, so one id is safe there.

**Copycat** (draw, pass, copy)

- **Players:** 3–12.
- **Rules:** everyone draws a prompt. Drawings are passed along; each player copies the drawing they receive. The time limit shrinks every pass (60, 40, 25, 15, 8 seconds), so copies get messier. Chains are as long as the player count, up to six passes.
- **End:** the TV plays each chain as a flipbook from the original to the wreck. Everyone votes for their favourite chain on their phone.
- **Scoring:** points for votes.
- **As built:** a host option, **Pace** (×1.5, ×1, ×0.75 on every step; never under 5 s). A blank page is left out of its chain. *Changed:* the album has no prompt page: the prompt is written over the flipbook's pages, because a page of words shrinks to an unreadable thumbnail in the strip. The vote is one tap for a chain listed by its prompt, never your own, 20 s, on a board of Copycat's own; each vote is a point for the chain's starter, and votes for a chain whose starter left score for nobody. Awards: Most votes, Most strokes. Parts: draw pad, choice list, status panel, timer bar. Design: [`client/src/games/copycat/DESIGN.md`](client/src/games/copycat/DESIGN.md).

**Doodle Telephone** (draw, describe, draw)

- **Players:** 4–12.
- **Rules:** everyone writes a prompt. Then turns alternate: draw the prompt you were given, describe the drawing you were given, draw that description, and so on. The passing order is a rotation, so nobody sees their own chain again. Up to eight steps.
- **End:** the album is revealed chain by chain on the TV. Players tap to like entries.
- **Scoring:** points for likes.
- **As built (from the code on `p3/doodle-telephone`; no DESIGN.md yet):** host options **Steps** (4 up to the player count, at most 8) and **Draw time** (45–120 s, default 75). Writing the first prompt 40 s, describing 35 s. A chain that misses a turn (a leaver, a blank page) goes on from its last entry. In the album each chain gets 12 s of likes with a Done button; every like is a point for whoever wrote or drew that entry. Parts: draw pad, text input, choice list.

**Sketch & Guess** (live drawing and guessing)

- **Players:** 3–12.
- **Rules:** players take turns as the artist. The artist privately picks one of three words and draws; the strokes appear live on the TV. Everyone else types guesses on their phone. Correct guesses are not shown, only "Sam got it!". Letters of the word are revealed as hints over time. Faster guesses score more; the artist scores for each person who gets it. Everyone draws once (twice with four or fewer players).
- **Phone:** the artist gets the draw pad and the private word; guessers get the text input.
- **TV:** the live whiteboard, hint letters, timer, and a feed of who has guessed.
- **As built:** host options **Seconds** to draw (40–120, default 80) and **Rounds** (1–3; default 2 with four or fewer players, else 1). The artist picks in 15 s (one is picked for them if time runs out). A right guess scores 10 falling to 2; the artist scores the share of guessers who got it, times 10. A close guess shows "Close!" on that guesser's phone only, never on the TV. *Changed:* the word is the artist's form prompt above the pad, not a private card, because a hold-to-reveal card would hide it while drawing. Awards: Top artist, Quickest guess. Design: [`client/src/games/sketch-and-guess/DESIGN.md`](client/src/games/sketch-and-guess/DESIGN.md).

**Parts for all three:** draw pad, text input, choice list, timer bar. *Changed:* none of the three uses the private card.

### 6.8 Plank Panic (stay on the beams, push others off)

- **Players:** 2–12.
- **Rules:** top-down map of narrow walkways over a drop. Movement has a little slide to it. **Push** shoves anyone directly in front of you, on a short cooldown. Falling off costs a life (three lives, respawn with a moment of safety). Sections of walkway flash and then crumble as the round goes on. Last one standing wins. Best of three rounds.
- **Phone:** `gamepad` template: joystick, **Push**.
- **TV:** the whole map on one screen, lives per player along the top.
- **Parts:** joystick, big button.
- **As built:** four mirrored maps (Crossroads, Ring, Ladder, Islands), a different one each round. Push shoves every rival in a short cone ahead; walking hard into someone knocks them too. A fall within 1 s of a push or knock counts for whoever did it. Crumbling starts at 20 s, a section every 7 s from the outside in; the core never goes. At 100 s the most lives left wins the round. First to two round wins, three rounds at most. Awards: Most knock-offs, Most shoves. Design: [`client/src/games/plank-panic/DESIGN.md`](client/src/games/plank-panic/DESIGN.md).

### 6.9 Boom Toss (throw things that explode, with power-ups)

- **Players:** 2–12.
- **Rules:** top-down arena with walls and breakable crates; free movement, not a grid. Hold **Throw** to charge distance, release to lob a bomb in the direction you face. It lands, fuses for a second and bursts. Being caught costs a heart (three hearts). Crates drop power-ups: bigger blast, carry two bombs, speed, shield, bouncy bomb. After 90 seconds the arena shrinks. Last one standing wins. Best of three rounds.
- **Phone:** `gamepad` template: joystick, **Throw** with a charge meter, power-up shown in the status strip.
- **TV:** the whole arena on one screen; hearts and held power-ups along the top.
- **Parts:** joystick, big button.
- **As built:** a blast costs a heart to everyone in it, the thrower too; walls stop it. The arena closes from 90 s, a ring every 4 s; a round still going at 115 s ends. First to two round wins, five rounds at most when rounds are drawn. Each round's start and end is saved with the next arena's seed. Tuning in `world.ts` and `host.ts`.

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
- **As built:** round points by place are 3, 2, 1; equal total points are split by floor held at the round ends. A stun lasts 1.3 s, then 3.2 s of guard so one chaser can't keep someone down. A splat paints 40% of one player's fair share of the floor (at most 10%). In the last 10 s the share bar is covered until the reveal. A leaver's paint fades off. Design: [`client/src/games/paint-grab/DESIGN.md`](client/src/games/paint-grab/DESIGN.md).

### 6.12 Tug of War (pull in rhythm)

Added to Phase 3 by the user, with Paint Grab.

- **Players:** 2–12, in two teams.
- **Rules:** teams are balanced automatically; with uneven teams, the smaller team pulls harder per player (*changed in the build:* exactly bigger ÷ smaller, counting every member, asleep or not; only a kick stops a player counting, so locking a phone only ever costs its own team). You pull hardest by tapping at a steady pace that matches a drum beat; mashing faster than the beat tires you out, so rhythm beats speed. Each player is judged on the gaps between their own taps, not on when the taps arrive, so phone lag doesn't matter. A round ends when the marker crosses a team's line; after 45 seconds the team ahead wins it. Best of three rounds.
- **Phone:** `tap` template. The whole screen is the pull button, pulsing with the beat in the player's team colour.
- **TV:** side view, with both teams' avatars leaning on the rope, a mud pit in the middle, the beat shown clearly, and round wins at the top.
- **Results:** the winning team shares first place. Awards for best rhythm and most pulls.
- **Parts:** tap zone, status panel.
- **As built:** the drum is 100 beats a minute in round 1, 110 in round 2, 120 after; there is no music, the drum is the music. Phones get the pull screen from the intro, to practise on the beat. Drawn rounds add rounds, five at most. If kicks leave the teams two apart, the last-seated player of the bigger team swaps sides. Known limit: with 10–12 equal players the rope barely moves and the clock decides; `CROWD_POWER` in `rules.ts` is the knob to try. Design: [`client/src/games/tug-of-war/DESIGN.md`](client/src/games/tug-of-war/DESIGN.md).
- **Kit additions made for it (optional, after the freeze):** the tap zone's `beat` (it pulses on the server clock, in step with the TV; built with `ctx.time.beat`) and `team` (drawn in a team colour), and two theme tokens, `team-1` and `team-2`, for the sides of any team game (Kickabout's team rings use them too).

**Phase 3's other games (6.13–6.40).** The 28 games approved by the user during Phase 3, written up from each game's `DESIGN.md`, which holds the detail, the reasons and the full tuning. In all of them, unless the entry says otherwise: late joiners wait as spectators and play from the next game; a kicked player is gone at once and the round's end is checked; a host refresh replays the current round (or level) from its start with earlier ones kept, and each round's end is saved too, so a refresh in the break goes on to the next round, or after the last one to the results; awards are given only when earned; nothing is secret unless the entry has a **Secrets** line. Numbers in "Tuning to try" are starting values, set by eye or by simulated players, to tune in play sessions.

**Battle games (6.13–6.23).** Arenas on one screen for 2–12, with rounds under two minutes, played on the joystick and one or two buttons. Cannon Islands is the odd one out: a side view, fired in volleys.

### 6.13 Paint Brawl (two teams, paint blasters)

The team version of Paint Grab. Design: [`client/src/games/paint-brawl/DESIGN.md`](client/src/games/paint-brawl/DESIGN.md).

- **Players:** 2–12 in two sides, Left and Right, dealt at random and kept all game. The floor grows with the count. The smaller side paints wider and walks faster, by bigger ÷ smaller (at most 2), counting awake players.
- **Rules:** a top-down floor with a base at each end and mirrored blocks (Posts, Crates or Gates, one set per round). You paint the floor you walk on. **Fire** shoots a blob the way you face that splats a disc of paint; the blaster holds 4 and refills after 0.7 s without firing. Hit by the other side's paint, you are flung home to your base, safe for a moment. Now and then a paint bucket on the middle line splashes a big circle and sends caught rivals home.
- **Rounds:** 60 s; more floor takes the round. First to two round wins, three rounds at most; if neither side has two by then, more floor over all rounds wins.
- **Phone:** `gamepad`: joystick (move and aim), **Fire** with pips for blobs; the side and its round wins in the strip.
- **TV:** the whole floor under a side bar that fills from each end, with a notch at half; the last 5 s counted big; at the whistle everything freezes and the bar sweeps to the final shares.
- **Results:** the winning side shares first. Awards: Most splats, Most floor.
- **Joining and leaving:** a leaver's paint stays with the side; a side left empty ends the game; between rounds, sides two apart are evened by moving one player across. A dropped phone stands still, asleep, and can still be splatted.
- **Tuning to try:** walk speed and the small side's boost (`SPEED_POW`), blob speed, range and splat size, blaster refill, the sent-home times, bucket timing and splash size, round length.

### 6.14 Dodgeball (throw, dodge, catch)

Design: [`client/src/games/dodgeball/DESIGN.md`](client/src/games/dodgeball/DESIGN.md).

- **Players:** 2–12 in two teams, dealt by seat. The smaller team starts each round with a spare: its first player out comes straight back. Balls: 3 for 2–4 players, up to 6 for 10–12.
- **Rules:** a court split by a centre line nobody crosses; GO is a rush for the balls on the line. Walk over a ball to pick it up. **Throw**: tap for a normal throw, hold for a faster one; it flies the way you last steered, nudged toward the nearest opponent within 18°. A ball held 6 s throws itself. A live ball reaching an opponent is a hit (they go to the bench) unless they press **Catch** in time: then the thrower is out and the catcher's first benched teammate comes back. A Catch press locks for 2 s.
- **Catch timing:** presses reach the TV 50–150 ms late, so the host judges them generously on both sides of impact: for a tap throw, a press from 110 ms before impact to 30 ms after always counts. A ring shrinking onto the target is the cue.
- **Rounds:** a team with nobody on court loses. The back walls step in from 50 s; at 90 s more players on court wins. First to 3 round wins; after 7 rounds, most wins.
- **Phone:** `gamepad`: joystick, **Throw** (charge), **Catch** (cooldown); side and round wins in the strip. Out: **Out** or **Caught**, "by Sam".
- **TV:** the whole court, team rings under the avatars, benches outside each back wall, round-win pips over each half.
- **Results:** the winning team shares first. Awards: Most hits, Most catches.
- **Joining and leaving:** a kicked player's ball drops; at the next round, teams two apart are evened by moving one across. A dropped phone stands still and can be hit; a ball it holds drops after 3 s.
- **Tuning to try:** the catch windows (early 60 / 40 ms, late 180 / 160 ms for a tap / full charge), throw speeds, aim nudge, hold limit, run speed, when the walls step in.

### 6.15 Snowball Fort (lob snow over the walls)

Design: [`client/src/games/snowball-fort/DESIGN.md`](client/src/games/snowball-fort/DESIGN.md).

- **Players:** 2–12 in two sides, Left and Right. The smaller side gets k = bigger ÷ smaller: round(3k) hearts each (at most 6), and k times faster wind-up and reload.
- **Rules:** each side stays in its half, behind a snow fort, with a frozen creek between. Hold **Throw** to wind up (feet planted, the stick aims, a landing marker slides out); let go to lob. A snowball comes down on the first wall block or enemy it meets: a block loses a layer (the third knocks it down), an enemy loses a heart. A standing block shields whoever is in its shadow. No hearts left: out for the round. **Thaw** at 60 s: walls lose a layer every 4 s. At 90 s the side with the larger share of its starting hearts wins.
- **Rounds:** a side with nobody standing loses. First to 2 round wins; after 5 rounds, most wins. Four mirrored forts (Long wall, Pillars, Zigzag, Corners), one per round.
- **Phone:** `gamepad`: joystick, **Throw** with charge meter and reload ring; side, hearts and round-win pips in the strip.
- **TV:** the field under the score strip; every wind-up draws a dotted arc to a landing ring that shows where it will really land (on the block, dashed, if a wall is in the way), so the target can dodge.
- **Results:** the winning side shares first. Awards: Most hits, Wall breaker.
- **Joining and leaving:** kicks that leave the sides two apart move one player across at the next round, and k is worked out again. A dropped phone stands still, asleep; a wind-up in progress is dropped.
- **Tuning to try:** wind-up time and reach, reload, flight time and arc height, block shadow depth, hearts and the safety after a hit, thaw timing.

### 6.16 Crumble Floor (the floor falls behind you)

Design: [`client/src/games/crumble-floor/DESIGN.md`](client/src/games/crumble-floor/DESIGN.md).

- **Players:** 2–12; the tile board grows with the count (13×7 to 25×13).
- **Rules:** move freely; the tile under you is yours. When you leave it, it shakes and drops 0.65 s later. Stepping onto someone's tile leaves it theirs: when they leave, it drops with anyone on it, a knock-out for them. **Shove** lunges and flings anyone it touches about two and a half tiles. Over a hole or off the board you fall, out for the round. The edge closes from 41 s, a ring every 6 s, so a round always ends (by 59–77 s).
- **Rounds:** +1 for each rival who fell before you, +1 per knock-out; the last one standing takes a round win. Floors in a seeded order: Slab, Isles, Pocked. Host option **Rounds** 1–5 (default 3); most points wins.
- **Phone:** `gamepad`: joystick, **Shove** with its cooldown; points. Out: the place and "by Sam", **Fell** or **Edge**.
- **TV:** the whole board over the void; a ring on each player's own tile; tiles just left shake in the leaver's light colour; the next edge ring blinks.
- **Results:** by points, then round wins. Awards: Most knock-outs, Floor eater.
- **Joining and leaving:** a dropped phone stands still, safe until shoved. A kick that leaves one standing gives them the round.
- **Tuning to try:** walk speed, the drop delay (650 ms) and fall, shove lunge, fling and cooldown, edge timing. To watch: with 12 the field can fall to two in about 15 s, who may stand apart until the edge takes both (a Draw).

### 6.17 Crack Up (every step cracks the floor)

Design: [`client/src/games/crack-up/DESIGN.md`](client/src/games/crack-up/DESIGN.md).

- **Players:** 2–12; the floor grows with the count (11×7 to 21×11).
- **Rules:** stepping on a whole tile cracks it. Stepping onto a cracked tile makes it give way 0.6 s later, and it breaks only if someone is still on it: keep moving and you cross. Walking into someone shakes both your tiles. **Shove** pushes everyone in front about a tile and a half; a slide that ends on a crack can't be steered off in time. **Quakes** from 40 s, every 7 s, break the empty cracks and crack more of the floor; from the third, the tile under anyone standing still goes too. Every round ends by about 85 s.
- **Rounds:** +1 per rival who falls while you stand, +1 per knock-out, +2 for the round win. Host option **Rounds** 1–5 (default 3); from round 2 the floor starts with a few holes and cracks.
- **Phone:** `gamepad`: joystick, **Shove**; points; a buzz when your tile starts to give way. Out: **by Sam**, **Crack**, **Hole** or **Quake**.
- **TV:** whole, cracked and giving-way tiles told apart by shape and height, not colour alone; tiles a quake will break pulse while the floor shudders.
- **Results:** by points, then knock-outs. Awards: Most shoves, Heavy feet.
- **Joining and leaving:** a dropped phone stands still and can be shoved or caught by a quake. A host refresh replays the round from the same seed, on a floor sized for who is still there.
- **Tuning to try:** walk speed, give-way time, shove reach and slide, the knock-out credit window, quake timing and scatter, the floor from round 2.

### 6.18 Crown Grab (keep the crown the longest)

Design: [`client/src/games/crown-grab/DESIGN.md`](client/src/games/crown-grab/DESIGN.md).

- **Players:** 2–12 in one courtyard. Only a new holder's grace grows with the count (1 s at 2, 2 s at 12).
- **Rules:** a point a second while you hold the crown. Touch a loose crown to take it; a **Shove** that lands on the holder takes it. A new holder can't be robbed during the grace and runs faster meanwhile. The crown gets heavier the longer one person holds it (95% speed, down to 80%). Shoves daze anyone else for 0.5 s. Catch-up: the leader (3 s ahead) gets a heavy crown and half the grace; in the last 20 s of round 3 heavier still, while a trailing holder gets up to 2.5 times the grace. Never bonus points.
- **Rounds:** three of 60 s, in three courtyards (Hall, Garden, Court). Most points wins; ties go to more steals.
- **Phone:** `gamepad`: joystick, **Shove** (1.2 s cooldown, off while dazed); points, place and the crown icon while holding.
- **TV:** the crown on the holder's head, banded in their colour, growing as it gets heavier; the leader's crown big and gold-rayed; a draining ring for the grace.
- **Results:** Awards: Most steals, Longest reign.
- **Joining and leaving:** a dropped or kicked holder drops the crown loose, so a sleeper never scores.
- **Tuning to try:** run speed, shove lunge and cooldown, knock-back and daze, grace by count, how fast the crown gets heavy, the leader's penalties, the final stretch.

### 6.19 Bumper Boats (ram rivals into the whirlpool)

Design: [`client/src/games/bumper-boats/DESIGN.md`](client/src/games/bumper-boats/DESIGN.md).

- **Players:** 2–12; the pool grows with the count; seats turn one place a round.
- **Rules:** the water swirls and pulls everything towards the drain, weakly at the rim, hard near the middle; inside the foam ring only a boost gets you out. Steer with the stick. **Boost** is a burst that makes you heavy for a moment: a boosting ram hits hard and knocks the other boat's motor out for 0.5 s. The tyre rim can't put you out; it flings a rammed boat back towards the middle. Reach the eye and you're out. From 30 s the foam ring grows, reaching the rim by 75 s; at 100 s the boats afloat share the round.
- **Rounds:** each boat that goes in gives 1 to every boat still afloat, plus 1 to whoever rammed it in the last 2 s (a dunk). Three rounds; ties go to dunks.
- **Phone:** `gamepad`: joystick, **Boost** (2.5 s cooldown); the strip turns to **Pull** inside the foam ring, with a buzz.
- **TV:** the pool under the score strip, a spiral current, a foam ring of bubbles, inflatable rings with the avatar inside; "Sam dunks Jo" banners, one at a time.
- **Results:** Awards: Most dunks, Close calls (got back out of the foam ring).
- **Joining and leaving:** a kicked boat vanishes and nobody scores. A dropped phone's boat drops anchor: the current leaves it, rams still shove it, and the growing foam ring takes it like anyone.
- **Tuning to try:** engine and drag, the pull, foam ring size and growth, boost speed and mass, bounce restitution, the knock, the dunk window.

### 6.20 Pillow Brawl (knock them off the raft)

Design: [`client/src/games/pillow-brawl/DESIGN.md`](client/src/games/pillow-brawl/DESIGN.md).

- **Players:** 2–12 on one log raft, sized for the count. No lives: whoever falls in swims back.
- **Rules:** tap **Swing** for a quick bop; hold and let go for a wider, harder wallop (its reach shows on the floor, and a bop knocks a wind-up out). Each hit adds dizzy stars (up to 5), and each star makes the next hit throw you further. **Dash** is a short burst that bumps. The raft tips toward bunched weight and swells shove everyone aboard; the last 15 s are a storm. Knocked in within 3 s of a hit is a splash for the hitter; in the water you paddle back and climb aboard.
- **Rounds:** three of 60 s on three rafts (Square, Round with a mast, Long with barrels). Most splashes wins; ties go to fewer falls.
- **Phone:** `gamepad`: joystick, **Swing** (charge), **Dash**, which becomes **Paddle** in the water.
- **TV:** water in every theme (from `team-2`), feathers on hits, dizzy stars and wind-up wedges so who is fragile and who is dangerous reads at a glance; with fewer than nine the view zooms in.
- **Results:** Awards: Most bops, Wallops.
- **Joining and leaving:** a dropped phone floats off asleep in a rubber ring, out of play, score kept; back, it climbs aboard safe. A kick scores for nobody.
- **Tuning to try:** bop and wallop reach and knock, the star multiplier (0.3 a star), dash and paddle, raft tilt, swell strength and timing, the storm.

### 6.21 Water Fight (squirt, refill, stay dry)

Design: [`client/src/games/water-fight/DESIGN.md`](client/src/games/water-fight/DESIGN.md).

- **Players:** 2–12 in a back garden, new each round, sized by the count, with 2–4 fountains.
- **Rules:** hold **Squirt** for a stream while the tank lasts (32 drops; off for the first 1.5 s). You aim where you walk, with a gentle 15° assist towards the closest rival in range. Each drop that lands is a soak; 28 soaks you through and you're out. The wetter you are the slower you walk, and squirting slows you too. Refill on the paving round a fountain, with Squirt let go. A towel now and then dries you off. Rain from 60 s soaks everyone slowly, so a round ends by about 95 s.
- **Rounds:** the last one dry wins the round. First to 2 round wins; after 4 rounds, most wins.
- **Phone:** `gamepad`: joystick, **Squirt** with 8 pips for the tank (**Empty** when dry); 4 hearts for dryness and round-win pips.
- **TV:** the garden under the score strip; drops in the shooter's colour; tank dots and dry hearts under each player; drips and puddles grow as they get wet.
- **Results:** by round wins, then soak-outs. Awards: Top soaker, Sharp shot.
- **Joining and leaving:** a dropped phone stands still, stops squirting, and can still be soaked.
- **Tuning to try:** walk and turn speed, the soak slow-down, drop rate, speed and range, tank size and soak-out, the assist angle, refill rate, towel and rain timing.

### 6.22 Spin Tops (keep spinning, stay in)

Design: [`client/src/games/spin-tops/DESIGN.md`](client/src/games/spin-tops/DESIGN.md).

- **Players:** 2–12 in a bowl that grows with the count. Unlike Bumper Boats, the middle is safe and the rim is the danger.
- **Rules:** tops slide as on ice; the slope pulls every top back towards the middle. Spin runs from 100 to 0 and drains slowly. A clash costs both tops spin, the one rammed far more than the rammer, and fuller spin is heavier. **Boost**: +15 spin and a dash along the stick. A slow top bounces off the rim; a hard hit sends it over. Out at 0 spin or over the rim; the last top to hit you in 3 s gets the knock-out. **Wind down** at 60 s: the drain jumps; at 90 s the tops left are placed by spin.
- **Rounds:** 1 point per top outlasted, 2 more for the last one spinning; a calm second after each GO. Host option **Rounds** 1–5 (default 3); ties go to knock-outs.
- **Phone:** `gamepad`: joystick, **Boost** (4.5 s cooldown); 5 pips for spin, **Low** under 30.
- **TV:** a ring gauge of spin round every top; no HUD banners, which would cover the bowl: words are written on the bowl's floor instead.
- **Results:** Awards: Most knock-outs, Hardest hit.
- **Joining and leaving:** a dropped phone's top keeps spinning with no input; it still drains and can be knocked out.
- **Tuning to try:** steering and grip, the slope's pull, the speed that clears the rim (650 px/s), clash cost and restitution, mass with spin, boost and cooldown, the drain rates.

### 6.23 Cannon Islands (aim, fire, mind the wind)

Design: [`client/src/games/cannon-islands/DESIGN.md`](client/src/games/cannon-islands/DESIGN.md).

- **Players:** 2–12, one island fort each in a row across the sea; seats shift each round.
- **Rules:** a round is a run of volleys. **Aim** (10 s, then 8 s): a new wind shows; everyone sets angle and power on their phone, watching their barrel turn on the TV, and presses Fire to say ready. Then every cannon fires at once, and shots fly under gravity and wind. A burst carves a crater and costs a heart to every cannon in its blast, the shooter's own included. Three hearts; out with none left or no ground under the fort. From volley 3 the islands' edges crumble after each volley, so nothing is left after volley 8.
- **Rounds:** +1 per heart knocked off a rival, +1 to everyone still standing when a cannon goes out. Three rounds; ties go to hits.
- **Phone:** `gamepad` throughout: the stick nudges angle (1°) and power (1%), faster while held; the strip is the only place the aim shows ("52°", "78%"); **Fire** turns to **Ready**.
- **TV:** side view; a wind gauge under the clock; barrels stand upright until the volley; the last volley's paths stay as faint dotted lines to correct from.
- **Results:** Awards: Most hits, Long shot, Oops (own hearts lost).
- **Joining and leaving:** a dropped phone never holds up a volley; it holds fire and can still be hit. A kick checks "all ready" and the round's end again at once. Saved at every aim, so a host refresh resumes at that aim, not the round's start.
- **Secrets:** an aim stays on its player's phone until the volley; the TV shows only who is ready.
- **Tuning to try:** gravity and shot speed, the wind levels, how fast a held stick repeats, blast and crater size, the crumble slice, aim times.

**Arcade races and runs (6.24–6.32).** 1–12 players on one shared course (one player alone is a score run), three rounds unless the entry says otherwise, points carried across them. All but Lane Dash are side views on the platform kit (6.41), and most are played on the `tap` template. Gravity Grab, also on the kit, is a fight on one screen rather than a run.

### 6.24 Lane Dash (switch lanes, barge rivals)

Design: [`client/src/games/lane-dash/DESIGN.md`](client/src/games/lane-dash/DESIGN.md).

- **Players:** 1–12 on one three-lane track; one player is a time trial against the roller.
- **Rules:** everyone runs by themselves; a flick up or down changes lane, pulling back eases off. You can't run through the runner ahead in your lane; you draft behind them. Switching into a lane beside a rival barges them a lane over, or pins them against the rail. Crates crash you for 0.7 s; mud slows. **Boost** (carry up to 3) surges for 1 s and knocks the runner ahead aside or leapfrogs them. A huge roller chases from the left: caught, you're out for the heat. When the finish shows the camera stops, and everyone left races the roller to the line.
- **Heats:** about 45 s each; host option **Heats** 1–5 (default 3). A point for each runner placed behind you and one for finishing. Later heats start in reverse standings.
- **Phone:** `gamepad`: joystick, **Boost** with pips; points and the current place.
- **TV:** a side-on track scrolling right, the three lanes one above the other; a progress line with a dot per runner, the roller and the flag.
- **Results:** by points, then heat wins. Awards: Most barges, Most boosts.
- **Joining and leaving:** a dropped runner keeps running in its lane, asleep; crates, barges and the roller still count.
- **Tuning to try:** run speed, the flick, draft and catch-up, boost, barge and crash times, the roller's speed and leash, crate spacing. Set with a simulated field (`tests/games/lane-dash-field.test.ts`).

### 6.25 Flip Run (flip gravity, keep up)

Design: [`client/src/games/flip-run/DESIGN.md`](client/src/games/flip-run/DESIGN.md).

- **Players:** 1–12 in one corridor; runners pass through each other.
- **Rules:** everyone runs by themselves. A **tap** flips gravity between floor and ceiling, mid-air too. Gaps open onto the void: drop out and you're out. Pillars and slabs hold you while the screen moves on; spikes knock you back. Wholly behind the screen's left edge, you're out. The screen speeds up and the sections get harder.
- **Rounds:** a point per section gate passed, 3 for the last runner in; at 100 s the runners left share the win.
- **Phone:** `tap`: the whole screen is **Flip**. Out: **Fell** or **Left behind**.
- **TV:** one side view; runners upside down on the ceiling; the left edge a dark band with chevrons, with runners near it glowing.
- **Results:** Awards: Most gates, Most flips, Close calls.
- **Joining and leaving:** a dropped runner keeps running, asleep, but can't flip, so the edge usually takes it.
- **Tuning to try:** gravity and the flip kick, the speed curve (420 to 720 px/s), the front line and catch-up, spike knock-back, section tiers. Every tap has a window of at least 0.3 s at top speed (tested).

### 6.26 Rooftop Rush (hop the roofs, keep up)

Design: [`client/src/games/rooftop-rush/DESIGN.md`](client/src/games/rooftop-rush/DESIGN.md).

- **Players:** 1–12 on one skyline; nobody is knocked out.
- **Rules:** everyone runs by themselves. A **tap** hops; still held at 0.12 s it becomes a leap. Small gaps, steps and chimneys want a hop; wide gaps and water tanks a leap; low billboards bonk a leap. Walls stop you, and you catch up at +25% once clear. A fall into the street costs about 2 s: you float back down under an umbrella. The camera speeds up 12% every 10 s.
- **Rounds:** three runs of 50 s. Each new building you land on scores 1 × your streak (×2 after eight in a row, ×3 after sixteen; a fall resets it). The pack is the ranking: runners hold slots on screen by points, the leader at the front.
- **Phone:** `tap`: **Jump**; score and streak. A buzz when a hold turns into a leap.
- **TV:** side view with the kit's parallax city; runners stretch and squash; streak badges by the name tags.
- **Results:** Awards: Longest streak, Big leaper.
- **Joining and leaving:** a dropped runner floats asleep under its umbrella above the pack, scoring nothing, its streak kept.
- **Tuning to try:** hop and leap heights, the leap's hold time, coyote time and jump buffer (for phone lag), the camera's speed steps, catch-up, streak steps, slot spacing.

### 6.27 Wall Hop (bounce up, the lava rises)

Design: [`client/src/games/wall-hop/DESIGN.md`](client/src/games/wall-hop/DESIGN.md).

- **Players:** 1–12 in one shaft. The TV shows it as 1–4 copies side by side at one height (two or three climbers to a copy past four players), so a crowd never piles onto two walls.
- **Rules:** you cling to a wall and slowly slide down; each **tap** hops across to the other wall, gaining height. Spikes knock you back down, slick stone has no grip, sliders move along the wall. Ledges let you rest; gems float mid-shaft. The lava waits 2 s, then rises faster and faster, and surges after anyone more than four hops ahead. Touch it and you're out for the round.
- **Rounds:** a point per 10 m marker, a point per gem, 3 for the last one climbing; at 100 s anyone left shares it.
- **Phone:** `tap`: **Hop**; points. Out: **Lava**.
- **TV:** the rock cliff in copies across the safe area, one lava pool along the bottom, markers every 10 m.
- **Results:** Awards: Highest climb, Most gems.
- **Joining and leaving:** a dropped climber slides like anyone who stops tapping, so the lava usually takes them.
- **Tuning to try:** hop speeds, wall and slick slide, the tap buffer, spike knock, the lava's rise and surge distance.

### 6.28 Swing Rush (grab, swing, let go)

Design: [`client/src/games/swing-rush/DESIGN.md`](client/src/games/swing-rush/DESIGN.md).

- **Players:** 1–12 on one course under a big top; acrobats pass through each other.
- **Rules:** **hold** shoots a rope to the best ring in reach above and you swing; **let go** to fly. Letting go on the forward upswing (20°–65° above level) is a great release: a speed boost and a buzz. On pedestals you run by yourself. Stars along the arcs are a point each. The camera scrolls faster and faster and a curtain sweeps in from the left. The net and the curtain each cost a heart (three) and throw you back into play; out of hearts, you're out.
- **Rounds:** the last one swinging takes 3; at 90 s those left share it. A new course of hand-made chunks each round.
- **Phone:** `tap`: the whole screen is **Grab**; hearts and points.
- **TV:** side view of the tent: roof rail, rings on chains, pedestals, net and curtain; ropes and streaks in each player's colour.
- **Results:** Awards: Best timing (great releases), Longest flight.
- **Joining and leaving:** a dropped phone counts as holding, so it hangs on rather than let go.
- **Tuning to try:** gravity, rope reach and lengths, the speed added per ring and per great release, the great window, camera speed, the curtain's flick and the net's bounce, hearts.

### 6.29 Bounce Ball (squash, spring, keep moving)

Design: [`client/src/games/bounce-ball/DESIGN.md`](client/src/games/bounce-ball/DESIGN.md).

- **Players:** 1–12 on one course; from 5 players each piece adds an upper tier.
- **Rules:** hold anywhere to squash and charge (0.8 s to full); let go to leap forward and up, further the longer you held. No steering in the air. A slab starts shaking when the first ball lands on it, drops a moment later with anyone on it, and grows back 3 s after. Landing on a head from a real fall is a boing. The view slides right, faster through the round. Falling off the bottom costs a heart (three); you drop back on a bubble pad.
- **Rounds:** a point per slab first landed on, 3 for the last ball bouncing; at 75 s those left share it.
- **Phone:** `tap`: **Hold**; hearts and points; a buzz at full charge.
- **TV:** side view of floating clay slabs; balls are the avatars, squashing and stretching; three dots show where a charge will head.
- **Results:** Awards: Most hops, Longest leap, Most boings.
- **Joining and leaving:** a dropped phone floats along the top in a sleep bubble, losing nothing, and can't take the round bonus while anyone is awake.
- **Tuning to try:** charge time, leap length and height, the crumble delay by difficulty, scroll speed, the boing, hearts and safe time.

### 6.30 Balloon Drift (float up, dodge the spikes)

Design: [`client/src/games/balloon-drift/DESIGN.md`](client/src/games/balloon-drift/DESIGN.md).

- **Players:** 1–12 in one shaft that scrolls up by itself; when one balloon is left of two or more, it speeds up.
- **Rules:** a balloon floats up with the view; the stick steers it left and right with a floaty drift. **Puff** is a quick burst up (2 s to refill). Spikes, spike balls, birds and the thorns along the bottom of the view pop you, out until the next round. Plain ledges are safe, but one overhead stops your rise while the view climbs on. Gusts push sideways; balloons bump softly.
- **Rounds:** three shafts of 7, 8 and 9 sections, each faster. +1 to everyone still up per section, +1 for a star, +3 for reaching the sky.
- **Phone:** `gamepad`: joystick (left-right), **Puff**; score. Popped: **Spikes**, **Bird** or **Thorns**.
- **TV:** the shaft between two rock walls under the score strip; a progress rail up the right wall.
- **Results:** Awards: Most stars, Most summits.
- **Joining and leaving:** a dropped balloon floats at cruising height; hazards still pop it.
- **Tuning to try:** the pace per round (150, 175, 200 px/s), float and bob, Puff's lift and refill, steering speed, birds and gusts. The section planner makes sure every spiked doorway can be reached in time; a test pilot climbs 120 shafts.

### 6.31 Bubble Dive (rise, sink, grab pearls)

Design: [`client/src/games/bubble-dive/DESIGN.md`](client/src/games/bubble-dive/DESIGN.md).

- **Players:** 1–12. Crowd pearls appear only with 5 or more divers, so pearls per diver stay about even. Nobody is ever knocked out.
- **Rules:** an underwater cave scrolls past and the divers swim with it. **Hold** to swell your bubble and rise; let go to sink. Currents push forward, back, up or down. A pearl is 1, a big pearl in an open clam 5; first to touch takes it. Urchins and jellies pop your bubble: you spill 3 pearls for anyone to grab and are safe for 1.5 s. The screen's left edge carries stragglers.
- **Rounds:** three caves of about 48 s; most pearls wins.
- **Phone:** `tap`: **Hold**; pearls as the score; **Popped** for 1.5 s.
- **TV:** one cave scrolling right to left; divers in bubbles rimmed in their colour, swelling as they rise; each diver's haul shown as +N at a cave's end.
- **Results:** Awards: Most clams, Pearl thief.
- **Joining and leaving:** a dropped diver's bubble goes faint and floats with the cave; it can't pop or take pearls, and wakes where it is.
- **Tuning to try:** hold and sink forces, water drag, the cave's pace, stream and vent strength, how long clams stay open, the spill.

### 6.32 Gravity Grab (flip gravity, drop rivals)

Design: [`client/src/games/gravity-grab/DESIGN.md`](client/src/games/gravity-grab/DESIGN.md).

- **Players:** 2–12 in one side-view arena on one screen (a bigger arena from 7). Nothing scrolls: a fight for position.
- **Rules:** each player walks the floor or the ceiling under their own gravity; no jump. **Flip** turns your gravity over, and anyone touching you flips with you, dizzy for 0.4 s. Leaving through a gap or landing on spikes costs a heart (three), credited to whoever last flipped you. From 40 s floor and ceiling crumble in from both ends; at 100 s the players left share the round.
- **Rounds:** 1 point per drop, 3 for a round win. Three arenas (Gap Yard, Spike Mill, Drift Deck), each the same turned 180°, so floor and ceiling starts are equally fair.
- **Phone:** `gamepad`: joystick (left-right), **Flip** (1 s rest); hearts and points.
- **TV:** boots on each avatar's falling side; a ring in the flipper's colour and a halo on everyone it grabbed.
- **Results:** by points, then round wins, then drops. Awards: Most drops, Biggest grab, Most saves.
- **Joining and leaving:** a dropped phone stands still, keeps its gravity and can still be grabbed.
- **Tuning to try:** gravity, walking and air control, the flip's rest, dizzy time, grab reach, crumble timing.

**Puzzle crews (6.33–6.40).** Working together. 2–4 players are one crew (or team) on the whole screen; 5–8 make two crews and 9–12 three, as even as possible, and each crew plays its own copy of the same level, side by side, as a race. Each level is built so nobody can finish it alone, and the tests play a scripted solution for crews of 2, 3 and 4; most also search the real rules to show one player can't do it. Where there is a **Reset**, it is a held vote of the crew that puts its copy back to the start (Rope Pals: to its last camp). Crew-mates share their crew's place, so a lone crew shares first. Six of the eight are side views on the platform kit; Twist Maze is top-down on its own, and Escape Crew is played on the phones.

### 6.33 Heavy & Light (big and small, both needed)

Design: [`client/src/games/heavy-and-light/DESIGN.md`](client/src/games/heavy-and-light/DESIGN.md).

- **Players:** 2–12 in crews of 2–4. Each crew has Heavies and Lights (2: one each; 3: 1 and 2; 4: 2 and 2); roles move round every room, so everyone plays both.
- **Rules:** a toy workshop, one screen per room. A **Heavy** is big and slow with a low jump: it holds plates down, breaks cracked floor, pushes crates, and is a step for Lights. A **Light** is small and quick with a high jump: it fits vents, crosses cracks, rides fans and Heavies' heads, and reaches the high switches. Wires from plates and switches light lamps on gates, bridges, lifts and fans. A room is cleared when every awake member stands in the door.
- **Rooms:** six (host option **Rooms**, 3 or 6), 150 s each, 30 s more for the rest once a crew clears. Crews score 3, 2, 1 by clearing order; a lone crew 1 per room. Each room is a chain of four to six hand-offs with a trap or two (a bridge broken too soon, a crate left behind, a Heavy moving on too early), made harder after the first play test.
- **Phone:** `gamepad`: joystick (left-right), **Jump**, **Reset**; the role and crew points in the strip; a role card before each room.
- **TV:** one crew fills the screen; two side by side with a panel under each; three in a 2×2 grid with a race board. Pressed plates light their wires all the way to the lamps.
- **Results:** by points, then total time. Awards: Plate holder, Floor breaker, Switch holder, First in.
- **Joining and leaving:** a kick restarts that crew's room for its new size, roles dealt again; a crew left with one player waits, and crews re-form at the next room. A dropped Heavy keeps its weight, so it still holds a plate.
- **Tuning to try:** each role's body size, run speed and jump, the crack delay, lift, crate and fan speeds, the room clock.

### 6.34 Light & Shadow (flip the lamps, find the path)

Design: [`client/src/games/light-and-shadow/DESIGN.md`](client/src/games/light-and-shadow/DESIGN.md).

- **Players:** 2–12 in teams of 2–4 (Lantern, Candle, Torch). Roles, Light or Shadow, split evenly and change every level.
- **Rules:** glow blocks are lit while a lamp shines on them. Light players stand only on lit blocks and Shadow players only on dark ones; to the other side a block is air. **Flip** at a lever toggles its lamps, and a plate inverts its lamps while someone stands on it, so every flip changes the path for the other side and can drop a teammate. A team clears when every awake member is at their own door, with at least one Light at the sun door and one Shadow at the moon door.
- **Levels:** six, 150 s each; once a team clears, the rest have at most 45 s. A star each for a clear, one more for the first team.
- **Phone:** `gamepad`: joystick, **Jump**, **Flip** (lit near a lever), **Reset**; sun or moon and the role in the strip.
- **TV:** copies laid out by the kit's `splitViews`; lit and dark picked by brightness from each theme's tokens and never told apart by colour alone (beams, rims, star specks).
- **Results:** by stars, then total clear time. Awards: Most flips, First home.
- **Joining and leaving:** a dropped player is out of play and not needed at a door, but a side whose players are all asleep is waited for. A kick that takes a team's last Light or Shadow switches a teammate's side; a player left alone joins the smallest other team.
- **Tuning to try:** run and jump, flip reach, respawn and safety, the level clock and hurry, the reset vote.

### 6.35 Magnet Mates (pull, push, cross together)

Design: [`client/src/games/magnet-mates/DESIGN.md`](client/src/games/magnet-mates/DESIGN.md).

- **Players:** 2–12 in teams of 2–4; poles start alternating along the team.
- **Rules:** everyone is a magnet, + or −, and flips with the button. Same poles push and opposite poles pull, within 4 tiles, between mates, metal crates and fixed plates. A player on their feet is not moved by magnets but still pushes and pulls; to ride a force, hop or step off a ledge. So the moves are team moves: boost a mate over a wall, fling one across a gap, tow one in, hang under plates. A player who isn't touching the phone falls like a stone and is never carried home. Every awake member (two at least) in the exit clears the level.
- **Levels:** six (Step Up to Tower), 2:00 each. In a race each team moves on as it clears; once the first team is through level 6 the rest get 60 s.
- **Phone:** `gamepad`: joystick (walk, up to hop), the flip button labelled **Plus** or **Minus**, **Reset**; levels cleared as pips.
- **TV:** + and − in the `team-1` and `team-2` tints with marks; a field line between every pair in range, dots flowing together for a pull, chevrons apart for a push.
- **Results:** by each player's own levels cleared, then who cleared their last one first. Awards: Launcher, Anchor.
- **Joining and leaving:** a dropped player is ghosted, out of play and not counted, but a team needs two awake to clear. A kick that leaves a racing team with one player deals them into another team, or onto a Wait screen. Saved whenever a team starts or leaves a level and every 10 s.
- **Tuning to try:** walking, air control and gravity, magnet range and force (1.5 g on a player), drag while held, hop height, the flip's rest.

### 6.36 Rope Pals (tied together, climb together)

Design: [`client/src/games/rope-pals/DESIGN.md`](client/src/games/rope-pals/DESIGN.md).

- **Players:** 2–12 in crews of 2–4, tied in a chain (A–B, A–B–C, A–B–C–D). Each link is a bungee of a fixed length: slack under 3 tiles, a hard stop at 4.
- **Rules:** walk, hop, pump to swing (nobody climbs or lets out rope). Hold **Grab** to hold rock or a peg, or to catch a plank a swing carries you over: while held you are an anchor no rope can move, and a fall is caught by whoever is holding. Swing (or hop) up level with a teammate standing above and they haul you up beside them. Slick rock can't be held; brittle pegs drop. Touching the spikes sends the whole crew back to its last camp. A crew is up when every awake member is in the summit zone.
- **Levels:** six (host option **Levels**, 3–6), 120 s each, 30 s more once a crew is up. First up 3, second 2, third 1; a lone crew gets stars for its time.
- **Phone:** `gamepad`: joystick, **Grab**, **Reset**; points and level pips.
- **TV:** a column per crew, scrolling up with it; ropes sag, thin and flash at the stop; a race bar down the right edge.
- **Results:** by points, then total time. Awards: Safe hands, Top anchor, High flyer.
- **Joining and leaving:** a dropped player lets go and hangs limp at half weight, not needed at the summit. A kick closes the chain round the gap. Saved at camps and every 10 s, so a host refresh puts each crew back at its last camp.
- **Tuning to try:** gravity and hop, the link's rest length, stretch and stop, pump force, grab reach, the level clock.

### 6.37 Colour Gates (open the way for each other)

Design: [`client/src/games/colour-gates/DESIGN.md`](client/src/games/colour-gates/DESIGN.md).

- **Players:** 2–12 in crews of 2–4; close colours (Grape and Orchid, Sky and Teal) are kept in different crews. Each member also has a mark (star, heart, moon, bolt), so their gates read by shape as well as colour.
- **Rules:** each player has gates in their colour that only they can walk through. Their plates, pressed only by them, open those gates for everyone and raise the lifts tied to them. Nobody can be hurt; players pass through each other. Every level makes each member hold the way open for someone. All exit slots filled for 0.6 s clears it.
- **Levels:** five. In a race each crew moves on as it clears; the first through level 5 gives the rest 60 s; 10 minutes at most.
- **Phone:** `gamepad`: joystick (left-right), **Jump**, **Reset**; the player's mark and levels cleared.
- **TV:** one crew fills the screen; two in bands one above the other; three in a 2×2 grid with a race board. Gates solid, or dashed when open.
- **Results:** by levels cleared, then who cleared their last one first. Awards: Gatekeeper, First home.
- **Joining and leaving:** a dropped phone keeps its colour: its gates stay shut, its plates stay its own and the exit waits, so the crew waits for them (drawn asleep, so the host can kick). A kicked or departed player's colour goes neutral (gates open, plates work for anyone), and once anyone in a crew has gone, lifts also rise under a rider, so even a crew of one can finish. *Changed in the build:* sleepers used to go neutral after 15 s, which let one player finish alone while the rest put their phones down.
- **Tuning to try:** run and jump, lift speeds, gate time, exit time.

### 6.38 Block Builders (build it before the flood)

Design: [`client/src/games/block-builders/DESIGN.md`](client/src/games/block-builders/DESIGN.md).

- **Players:** 2–12 in crews of 2–4.
- **Rules:** walk left and right and climb one-tile steps; there is no jump, so every gap and ledge has to be built. Each player carries one kind of block: **Brick**, **Plank**, **Post** or **Steps**. **Place** drops one into the column in front of you; a ghost shows where it will land, and a block landing on a crewmate lifts them. Each level uses two kinds, two blocks of each, with gates only the right kind can pass, so both kinds and every holder are needed. Water rises towards the door's sill: touching it, or it reaching the sill, floods the try, the blocks crumble, and the crew tries again with the water a little slower.
- **Levels:** six; a crew moves on as it clears. The game ends when a crew clears level 6, or after 8 minutes.
- **Phone:** `gamepad`: joystick (left-right), the kind's button with pips for blocks left, **Reset**.
- **TV:** blocks in the colour of whoever placed them, so a bridge is a patchwork of the crew; over each head a chip with the kind and count left.
- **Results:** by levels cleared, then who cleared their last one first. Awards: Most blocks, Most lifts.
- **Joining and leaving:** a leaver's or sleeper's blocks pass to the crewmate holding fewest. Water reaching a sleeper lifts them in a bubble instead of flooding the try.
- **Tuning to try:** walk speed, the place cooldown, each level's flood time (60–100 s) and how much a retry slows it, the 8-minute cap.

### 6.39 Twist Maze (turn the maze, get out)

Design: [`client/src/games/twist-maze/DESIGN.md`](client/src/games/twist-maze/DESIGN.md).

- **Players:** 2–12 in teams of 2–4. Top-down, without the platform kit.
- **Rules:** the maze has round turntables (plates), each in one player's colour. Its owner turns it a quarter, always the same way, by standing on one of its switches and pressing **Turn**; riders turn with it. Everyone must stand in the gate together, so the room shouts "Wait!" and "Now!". While an owner stands on a switch, a ghost shows where the plate's path will lie.
- **Levels:** six (host option **Levels**, 3–6), 60–120 s each; in a race the rest get 20 s once a team escapes.
- **Phone:** `gamepad`: joystick, **Turn** (lit on a switch you can use), **Reset**.
- **TV:** plates rimmed in the owner's colour with a turn arrow; dots by the gate filling as players stand in it.
- **Results:** by levels escaped, then total time. Awards: Most turns, First out, Most rides.
- **Joining and leaving:** a dropped or kicked player's switches work for any teammate and the gate stops waiting for them; owners are dealt again at the next level.
- **Tuning to try:** walk speed and corner help, wind-up (0.4 s) and turn (0.6 s), level clocks, the hurry.

### 6.40 Escape Crew (share clues, beat the clock)

Design: [`client/src/games/escape-crew/DESIGN.md`](client/src/games/escape-crew/DESIGN.md).

- **Players:** 2–12 in crews of 2–4; host option **Crews** (at least one per four players, at most four). One crew plays the clock; several race on copies of the same room.
- **Rules:** a timed escape room on the TV, three locks to a room. A lock's code is 3 or 4 symbols from 6–8 keys. Its 4–5 clues are dealt over the crew's phones and every clue is needed, so the code only comes out of talking. Three kinds of lock: *Order* (logic clues), *Code* (a coded message on the TV, the key split over the phones) and *Dial* (a wheel; the phones hold the start and the turns). A keyholder, a different one each lock, taps the code. A wrong code jams the keypad for 4 s, doubling up to 16 s. A **Hint** vote shows one more symbol for +30 s.
- **Rooms:** host option **Rooms** 1–6 (default 3), drawn from six and played easiest first; 4, 5 or 6 minutes each. The first crew out gives the rest 60 s.
- **Phone:** `form`, upright: the keyholder gets the key grid, everyone else a private card with their clue; **Hint** for all.
- **TV:** each crew's room in its own panel: the lock objects, picture frames, boards or wheels, the slots filling as the keyholder taps. Never a clue.
- **Results:** by rooms escaped, then total time. Awards: Fastest lock, Clean run.
- **Joining and leaving:** a dropped player keeps their clue and is left out of Hint votes; a keyholder away 5 s passes the keypad on. A kicked player's clues go to whoever holds fewest. A host refresh comes back to the same lock with the same hands.
- **Secrets:** a clue exists only on its holder's phone. *Changed in the build:* every crew draws each lock on its own: its own code, its own panel order and its own clue pattern from the lock's family, dealt in shuffled order. So another crew's code, panel, hints or overheard clues, or an earlier game of the same room, leave a player exactly the codes their own hand allows. Every hand a player can hold leaves at least 6 codes (3-slot locks 8, 4-slot locks 20–30, dials 6–8).
- **Tuning to try:** room clocks, the last call, jam times, the Hint's cost and votes, how long a keyholder can be away.

### 6.41 The shared game kits

Game code like any game's, on the frozen SDK and under the same rules (theme colours only, the game clock, kit parts on the phones). Their folders start with `_`, so they are not in the library.

**Platform kit** (`client/src/games/_platform-kit/`): the side-view world under 14 games: Flip Run, Rooftop Rush, Wall Hop, Swing Rush, Bounce Ball, Balloon Drift, Bubble Dive, Gravity Grab, Heavy & Light, Light & Shadow, Magnet Mates, Rope Pals, Colour Gates and Block Builders. It gives:

- levels as text (a grid, a legend, things with ids, links), parsed, checked and stitched from pieces;
- a plain-data world on a fixed step, with events (land, hazard, touch, out) and tiles that change or crumble at run time. It never touches `ctx` or the DOM, so levels can be built, stepped and tested headlessly;
- bodies with gravity in any of four directions, jumps with coyote time and a jump buffer, wall jumps and boxes; movers that carry riders; water, lava, currents, wind and rising liquid; ropes, rods and springs;
- fit, follow and auto-scroll cameras, split views for racing copies, and `playArea()`: the room under the score strip and clock for a given player count;
- drawing from theme tokens (backdrops, tiles, movers, zones, avatars, name tags), the phone's stick and jump button onto a body (`readPad`), and `formTeams` for crews;
- hooks a game fills in: per-body solidity (`solidFor`), how two bodies meet, outside forces (magnets), constraints of its own, pushing.

A demo (`_platform-kit/demo/`) and `levels/sample.ts` use every feature.

**Doodle kit** (`client/src/games/_doodle-kit/`): what Copycat, Doodle Telephone and Sketch & Guess share (6.7). It gives:

- the phone forms: draw, copy, describe, write, guess, pick a word, vote, like, done, watch, with `stepPadId` for a pad id per drawing step;
- private phases with a clock, answers and fallbacks (`drawingPhase`), and pictures built from the pad's live strokes;
- the passing order (who works on which chain at each step, with leavers), the TV's "who has finished" panel, drawings shown as sheets of paper, stroke-by-stroke replay, and the album (a flipbook or a reveal);
- making what a phone sends safe to keep and show, compact copies for checkpoints, tallies of votes and likes, dealing words and prompts, judging guesses and hint letters, and the word and prompt lists (`words.ts`).

The Doodle Demo game (development builds only) plays it end to end.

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

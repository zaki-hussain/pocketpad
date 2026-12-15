# Building a Pocketpad game

This guide is for whoever builds one game for the library: a person, or an agent
starting fresh with no other context. With this guide, the plan's entry for your game
(`PLAN.md` section 6) and the code, you have everything you need.

Read first: `PLAN.md` sections 3 (how games plug in), 5 (look and feel), your game's
entry in 6, and 6.10 (the rules every game follows); `README.md` for commands and code
conventions. The SDK's types are in `client/src/sdk/types.ts`, and the controller
screens are in `shared/controller.ts`. The code is the reference. This guide explains it.

Many games are built on the SDK now. Copy from these first:

| Game | Shows |
|------|-------|
| `client/src/games/playground/` | The smallest whole game, annotated in section 8 below. Kept for development only |
| `client/src/games/crown-grab/` | The round loop with a save at each round's end (section 7), rules in a testable `world.ts` |
| `client/src/games/flutter-rush/` | Hearts, knock-outs, placements with ties, awards, a tap-zone phone |
| `client/src/games/tank-tussle/` | The gamepad template, a seeded generated arena, avatars on the library card |
| `client/src/games/kart-dash/` | A race: tilt steering, saves at GO, each lap and every 2 s |
| `client/src/games/heavy-and-light/` | A crew puzzle: levels, asleep players out of play, a scripted solve of every level |
| `client/src/games/timer/` | A utility: no scoring, clickable controls on the host screen, late joiners |

## 1. Ground rules

- **Your game is a folder.** Everything goes in `client/src/games/<id>/`, plus one line in
  `client/src/games/index.ts` and your tests in `tests/games/<id>.test.ts`. Change
  nothing else.
- **SDK version 1 is frozen.** Write against it as it is. If you need something it lacks
  (an SDK feature, a controller part, a sound, an icon), stop and report the gap to
  the coordinator. Do not work around it: no DOM of your own on the phone, no
  networking, no fixed colours, no sounds of your own. "Frozen" means the SDK
  only grows. Additions are optional and nothing changes meaning.
  `tests/sdk/surface.test.ts` holds the frozen surface, so any change shows up there.
- **The game runs on the host.** It never talks to the network and never draws on a
  phone. It describes controller screens, and the kit on the phone draws them. It
  reads input, draws the TV picture, and reports placements at the end.
- **Code conventions:** erasable TypeScript only (no `enum`, `namespace` or
  constructor parameter properties), relative imports ending in `.ts`, `import type`
  for types, no new dependencies.
- **Words on screen:** a few at most. Labels are one or two words. No sentences, no
  helper text under controls.

## 2. What a game is made of

```
client/src/games/<id>/
  manifest.ts   what the library shows; loaded with the lobby, so keep it small
  host.ts       the game: `export default defineGame({...})`, loaded when picked
  ...           anything else the game needs: rules, art, data
```

**`manifest.ts`** exports a `GameManifest`:

```ts
export const manifest: GameManifest = {
  id: 'tank-tussle',                 // the folder name: lowercase, digits, dashes
  name: 'Tank Tussle',
  pitch: 'Bounce shots, last tank wins',  // one line for the library card
  category: 'arcade',                // 'arcade' | 'puzzle' | 'battle' | 'party' | 'drawing' | 'utility' (puzzle: working together; battle: against each other)
  minPlayers: 2,
  maxPlayers: 8,                     // 12 at most
  minutes: 5,                        // typical length, for the card
  parts: ['joystick', 'button', 'status'],  // controller parts used, shown as icons
  howTo: ['Steer to drive and aim', 'Shots bounce 3 times', 'First to 3 rounds'],  // up to 3, a few words each
  music: 'action',                   // 'bouncy' | 'action' | 'chill' | 'tense'
  thumbnail: drawCard,               // (g, width, height, theme) => void, theme colours only
  // options: [...]                  // see below
};
```

`parts` are the controller parts players use, each kind once, shown as icons on the
library card. The how-to card draws its phone from the screen you `set` in `create`
(from `parts` only if there is none), so a two-button phone shows two buttons.
The thumbnail is drawn on a 776×184 canvas, which
the card shows about 92 px tall with the sides cropped: keep what matters between about
x 120 and 656. There is no `ctx` there, so draw avatars with `drawAvatar` from
`client/src/avatar/index.ts`, as Tank Tussle's `art.ts` does.

`options` are settings the host chooses on the how-to-play screen. They arrive as
`ctx.options[id]`:

```ts
options: [
  { type: 'stepper', id: 'seconds', label: 'Seconds', min: 20, max: 90, step: 10, default: 30 },
  { type: 'toggle', id: 'turbo', label: 'Turbo', default: false },
  { type: 'choice', id: 'map', label: 'Map', choices: [{ id: 'small', label: 'Small' }, { id: 'big', label: 'Big' }], default: 'small' },
],
```

A stepper's `min`, `max` and `default` can each be a function of the player count.

**`host.ts`** default-exports `defineGame<Saved>({ manifest, create })`. `Saved` is
the type of your checkpoint data (section 5).

**Registering:** add one entry to `client/src/games/index.ts`:

```ts
{ manifest: tankTussle, load: () => import('./tank-tussle/host.ts') },
```

The library then shows the card. The placeholder card for a planned game in
`client/src/host/library.ts` disappears by itself once a real game with that id exists.

## 3. The life of a game

1. **The host picks the game.** The runner loads `host.ts` and calls
   `create(ctx, resume)`. Here you build the world and give every player a controller
   (`ctx.controller.set`). `resume` is undefined unless the host page was refreshed
   mid-game (section 5).
2. **The runner shows the shared screens**: how-to-play with your options, ready-up,
   and the countdown. They sit over your stage. `render` is called once as the
   countdown begins (and again on a resize), so what `create` builds is the still
   picture behind 3-2-1: build the first round's world there (Paint Grab does).
   `update` does not run yet. A `utility` skips all of these screens.
3. **GO.** The runner calls `start()`, and the game clock starts.
4. **The loop.** `update(dt)` runs at a fixed 60 steps a second, and `dt` is in
   **seconds** (1/60). `render(g, alpha)` runs once per displayed frame. `g` is a
   canvas context scaled to the 1920×1080 stage and already cleared. `alpha` (0–1)
   is how far the frame is into the next step, if you want to smooth motion.
5. **Pause.** The host can pause, and the game pauses by itself while the host is
   offline. While paused, `update` stops and the game clock stands still. Timers you
   made with `ctx.time` wait, and phone timer bars freeze. `paused(true/false)` tells
   you, if you care. A TV tab in the background pauses the game too, until it is back.
6. **The end.** Call `ctx.end({ placements, awards })` once. The runner shows the shared
   podium and the leaderboard, then calls `destroy()`. `destroy` drops your references.
   The stage and the controllers are cleared for you. A TV refresh during the results
   comes back to them.

If a game drops below `minPlayers` (people leave), the platform ends it with no
scores. You don't handle that.

## 4. The context

Everything a game may touch is on `ctx`. The rest of the app is off limits.

### Players

- `ctx.players`: everyone taking part who is still in the room, in seat order. Each
  `Player` has `id`, `index` (the seat, 0-based; it never changes), `name`, `avatar`,
  `color` (a ramp: `base`, `dark` for outlines, `light`, and `on` for text on top),
  and `connected`. The object stays the same while its fields update, so it is safe
  to keep.
- `ctx.player(id)` looks one up.
- `ctx.on(event, handler)`:
  - `playerLeft`: kicked or gone for good. Remove them from the game **now**: their
    avatar, their place in turns, everything. Then check whether the round is over.
  - `playerDisconnected` / `playerReconnected`: the phone locked or dropped. They
    idle: their stick reads zero. Draw their avatar with `expression: 'asleep'` while
    `!player.connected`, read each frame: after a refresh someone may be asleep
    from the start, with no event. Their controller comes back by itself.
    An asleep player is out of play. They never pick anything up (Dodgeball), and in
    a team or puzzle game they hold no plate, anchor or carry nobody, and are not
    needed at the exit (Heavy and Light's door waits only for those awake).
  - `playerJoined`: utilities only. Someone arrived, so give them a controller. In a
    game, late joiners wait for the next game.

### Controllers (`ctx.controller`)

You describe a screen from one of four templates. The kit on the phone draws it, sends
it again after a reconnect, and keeps the state of parts that are still there when you
send the same layout again. The same layout means the same template and the same
part types and ids, so a new question, picture or step needs a new part id (or
`selected: []`, a new `value`): with the old id, the old selection, picture or Done
carries over.

| Template | Phone held | Holds |
|----------|-----------|-------|
| `gamepad` | sideways | `left`: a `joystick` (or `tilt`); `right`: 1–3 `button`s, most important first; optional `status` |
| `tap` | either way | `zone`: one whole-screen `tap` zone; optional `status` |
| `form` | upright | optional `prompt` (text, icon, drawing), optional `timer`; `content`: one `choice`, `text`, `draw` or `card`; optional `action` button |
| `message` | either way | `status`; optional `timer` and `action` |

Parts you will use most (all fields are in `shared/controller.ts`):

- `button`: `{ type: 'button', id, label, icon?, variant?, chargeMs?, cooldownMs?, cooldownUntil?, pips?, disabled? }`.
  It sends `down`, then `up` with `ms`. `ms` is how long it was held and can be longer
  than `chargeMs`, so clamp it. `pips` are small markers on it, such as shots left.
- `joystick`: `{ type: 'joystick', id, mode?: 'analog' | '8way' | 'horizontal', deadZone? }`. Read it with `ctx.input.axis`.
- `tap`: `{ type: 'tap', id, label?, icon?, disabled?, beat?, team? }`. It sends `down` and `up`.
  `beat` pulses the zone in time with the TV: build it with `ctx.time.beat(everyMs, nextInMs?)`,
  and send a fresh one after a pause. `team: 1 | 2` draws the zone in that team's
  colour instead of the player's. Both were added after the freeze, for Tug of War.
- `status`: `{ type: 'status', id, icon?, icons?, title?, text?, tone?, hearts?, pips?, score?, place?, busy? }`.
  `icons` is a list of small icons after `icon`, such as the powers a player holds.
  This is the player's own panel: hearts, points, their place, a word or two.
- `timer`: build it with `ctx.time.timerBar(id, durationMs, leftMs?)`. It is a thin
  bar, or `look: 'clock'` for a ring with digits. It follows the game clock, pauses included.

Calls:

- `set(who, screen)`: `who` is a player, an id, a list, or `'all'`; `null` clears the screen.
- `patch(who, partId, props)` changes a few props of one part without resending the
  screen. `null` removes a prop. A patch for a part that is not on that player's
  screen (they are out, or waiting) is skipped, with a warning in development. Use it
  for frequent changes such as ammo, hearts, score or an icon.
- `buzz(who, pattern)`: `'tap' | 'hit' | 'win' | 'lose' | 'turn'`, a vibration plus a phone sound.
- `get(who)` is the screen a player has now, patches included. Tests use it.

**Patch while players hold or answer, never set.** `set` gives the phone a new screen,
and the platform drops anything the phone sent from the screen it replaced: a button's
`up`, a guess, a vote. So while a button may be held or an answer typed, change things
with `patch` (a hint, ammo, a "Close!"), and keep `set` for the moments the situation
really changes (round start, knocked out, round won, the answer locked).

A screen you `set` in `create` is on the phones during the how-to card, under a Ready
button, for players to try. Nothing a phone sends reaches the game before GO, so
practice input and early answers never count. At GO, and whenever the host's own link
comes back, every phone gets its screen again, unchanged: an answer the game never
received reopens on the phone, and stays shut only where the game patched it
`locked: true`. Events from the copy it replaced still count.

Through a host refresh the phones keep the screens they had until the game sends new
ones (a draw pad keeps its picture). If what they show would mislead after the resume
(a round that is over, a choice already made), send fresh screens in `create`. During
a game the phone's header shows no session score: a player's points in this game go in
their `status`.

Any screen may add `quiet: true`: the phone then makes no sound and no vibration while
it is up (taps, parts and `buzz` alike). Use it where a sound would give a secret away,
such as Mafia's night, and give every player the same so the silence says nothing.
The checkpoint remembers that the phones were quiet, so the countdown after a refresh
is silent on them too. Added after the freeze.

Status `tone` is `'neutral' | 'good' | 'bad' | 'warn'`. Icons are the list `ICON_IDS` in
`shared/controller.ts`; `bounce`, `joystick`, `centre`, `pillow`, `drop`, `splash`,
`whirlpool`, `catch` and `grab` were added after the freeze.

The other parts (fields in `shared/controller.ts`; the header comment of each part's
file in `client/src/controller-kit/` says more):

- `tilt`: `{ type: 'tilt', id, axes?: 'x' | 'xy', maxAngle?, allowSwitch? }`. Read it with
  `ctx.input.axis` like a joystick. The part asks for motion permission, takes the
  way the phone is held when tilt starts as centre, and falls back to a stick where
  there is no sensor or the player declines. `allowSwitch` (default true) lets the
  player swap to the stick for good. A screen with a new layout makes a new tilt
  part, which centres again: keep one layout through a race and `patch` it (Kart Dash).
- `choice`: `{ type: 'choice', id, options, min?, max?, submitLabel?, live?, selected?, peerPicks?, layout?, locked? }`.
  Sends `choose` with the ids, and `pick` on every change when `live`. With `max` 1
  and no `submitLabel` a tap chooses at once; with a `submitLabel` a button confirms.
  An option with `playerId` shows that player: that is a vote; its `icon` shows as a
  small badge on the face (a role, in Mafia's ghost view). `peerPicks` shows
  other players' picks as small faces (Mafia's night). It fits twelve players on a
  small phone and scrolls only past that. To close the question, patch
  `{ locked: true, selected }`. To ask a new one, use a new part id, or send
  `selected: []` with `locked` off: a screen with the same id keeps the old selection.
- `text`: `{ type: 'text', id, maxLength, placeholder?, submitLabel?, repeat?, value?, locked?, draft? }`.
  Sends `text`. Without `repeat` it locks itself after a send, showing what was
  sent; keep it shut by patching `{ locked: true, value }`, or the screen sent again
  at GO or a reconnect reopens it (the answer may never have arrived). With `repeat`
  (guessing) it clears and stays open, with a trail of the last guesses; to close
  it after a right guess, patch `locked: true` and it shows that guess. What a
  player is typing survives patches and reconnects; only a new `value` replaces it.
  `maxLength` counts characters as people see them (an emoji is one).
  With `draft: true` it also sends `draft` with the words typed so far, unsent
  (tidied, maybe empty), at most every `DRAFT_MS` and again when the screen comes
  again: keep the latest and count it when time runs out before Send.
- `card`: `{ type: 'card', id, title?, text?, icon?, tone?, players?, drawing?, reveal? }`.
  Something only this player sees. With `reveal: 'hold'` it stays covered until
  held down, and a covered card looks the same whatever it hides. `players` show
  with their names up to four, and as faces only past that. It emits nothing and
  makes no sound.
- `draw`: `{ type: 'draw', id, colors?, sizes?, bg?, aspect?, live?, submitLabel?, value?, locked? }`.
  A drawing pad with inks, brushes, undo, clear and Done. It emits `drawing` on Done;
  with `live` it also streams `stroke-start`, `stroke-add`, `stroke-end`, `undo` and
  `clear` as they happen. At most 8 inks and 6 brushes (`DRAW_PAD_MAX_INKS`,
  `DRAW_PAD_MAX_SIZES`); extras are ignored. Leave out `colors`, `sizes` or `bg` for
  `DRAW_PAD_INKS`, `DRAW_PAD_SIZES` and `DRAW_PAD_PAPER`, so host code knows a picture's
  paper before it is done.
  - **Done and time-outs:** Done sends the picture but leaves the pad open: lock it
    yourself once you have it. A pad without `live` sends nothing before Done, so in
    a timed round use `live`, or what was drawn but not sent is lost when time runs out.
  - **Drops:** after a drop the pad repairs the host itself: it sends `clear`, then
    every stroke again. Nothing drawn, undone or cleared offline is lost or comes back.
  - **`value`:** while the same screen is up, the pad's own picture wins. A value made
    only of strokes this pad drew is the host catching up; a stroke the pad never drew
    replaces the picture; a blank value never wipes it. Lock and unlock to start over.
    Never send back a thinned copy (`compactDrawing`) of what the player is still
    drawing: its points differ, so it counts as a new picture. Save live pictures
    unthinned, or don't send a value at all and let the pad repair the host.
  - **Resuming after a refresh:** don't show a different screen before sending the draw
    screen again, or the phone's picture is lost.
  - **Painting on the TV:** use `paintInk` from `client/src/controller-kit/ink.ts`
    (CSS-free, the same painter as the phone), so curves match.

### Input (`ctx.input`)

- `axis(who, partId)`: `{ x, y }`, each from -1 to 1, with x to the right and y down. It
  reads (0, 0) at rest and while disconnected. Read it in `update`.
- `held(who, partId)`, `pressed(who, partId)`, `released(who, partId)`: button state,
  with pressed and released counted since the last `update`.
- `on(partId, name?, handler)`: events in order, for example
  `ctx.input.on('fire', 'down', (player) => ...)`. It returns a function that stops listening.

Part ids are yours to choose. The same id on every player's screen is normal.

**Holds across a pause.** While the game is frozen (paused, or the host's link down),
`down` and `up` events are not delivered, but `held` keeps the truth. A game that
starts something on `down` and ends it on `up` (a charge, an aim, a hold to drive) must
check `held` in `update` and in `paused(false)`, and drop a hold whose button is no
longer down, or it stays charging after the resume (Boom Toss found this). After a
drop, a phone still holding a button says so when its screen comes again, and `held`
turns true again without a new `down` reaching your handlers (added after the freeze).
A button's cooldown ring on the phone (`cooldownMs`, `cooldownUntil`) stands still while
the game is paused or the big screen is away, as your game clock does.

### Time (`ctx.time`)

- `now()`: game-clock milliseconds since GO. It stops while paused. Use it for every
  timestamp in game state.
- `after(ms, fn)` and `every(ms, fn)`: game-clock timers that return a cancel function.
  Never use `setTimeout`, `setInterval`, `Date.now()` or `performance.now()` for game
  logic: they keep running through a pause.
- `timerBar(id, durationMs, leftMs?)`: a phone timer part tied to the game clock.
- `beat(everyMs, nextInMs?)`: a `beat` for a tap zone, the next beat `nextInMs` of game
  time from now. Phones count it on the server clock, which does not stop for a
  pause: send a fresh one when the game resumes. One sent in `start()` or
  `paused(false)` runs a frame (17 ms) ahead of the game clock, which first moves on
  the next frame; allow for that when judging taps against it. Added after the freeze.
- `serverNow()`: the server's clock, the one phones count on, only for props set on
  it: a button's `cooldownUntil` is `ctx.time.serverNow() + msLeft`. Phones hold a
  cooldown still while the game is paused, so it ends when yours does. Never use it
  for game logic. Added after the freeze.

### The HUD (`ctx.hud`)

These are shared furniture, so every game looks related:

- `scores(entries | null)`: the strip of players along the top. Each entry is
  `{ playerId, value?, hearts?, out? }`, and `out` dims it. Call it whenever a value changes.
- `timer({ endsAt, totalMs } | null)`: a countdown on the TV, with `endsAt` on the game clock.
- `banner(text, { tone?, player?, ms? })`: a short message that slides in and leaves.
  Examples: "Sam is out", "Sam wins", "Draw", "Closing in".
- `interstitial(title, { subtitle?, ms? })`: a full-screen card between rounds. It
  returns a promise. **It runs on real time**, so the game can be quit while it shows.
  Guard what comes after (see the round loop in section 7).
- `nameTag(g, player, x, y, { scale?, alpha? })`: the shared name tag on the canvas.
  Draw tags after everything else, so a crowd never hides whose avatar is whose.
  At `scale` 1 its text is 28 px. Never go below 0.72 (about 20 px): tags are the one
  exception to the 28 px rule for TV text.
- `top()`: the first stage y below the score strip and the clock, as they are now (the
  strip keeps to two rows at any count). Keep the play area, and anything the game
  draws near the top, below it instead of a fixed number; with neither up it is 54.
  Added after the freeze.

**Where the HUD sits** (measured on the TV under every theme; `runner.css`):

- The strip starts at y 54 and runs from x 96 to x 1630, in cells 80 tall (68 from 9
  players), 12 apart. A cell widens with its value: about 25 px a digit, and 125 px
  for three hearts. It never takes more than two rows: where a third would be needed,
  the cells shrink to 58 px. Under the last row there is a 6 px shadow.

  | The strip shows | One row (to y 134, or 122 from 9 players) | Two rows reach |
  |---|---|---|
  | Scores under 100 | up to 10 players | y 202 at 11-12 |
  | Three-digit scores | up to 7, and at 9 | y 226 at 8, y 202 at 10-12 |
  | Three hearts and a score under 100 | up to 5 | y 226 at 6-8, y 202 at 9-10, y 180 at 11-12 (small cells) |

- The round clock (`timer`) is about x 1682-1824, y 44-186, plus its 6 px shadow.
- Banners hang centred 16 px below the strip as measured, never above y 196 (224 under
  two small rows, 248 under two big ones), 92 px tall, two at most.

`top()` gives the real bottom of all this for the scores now shown. In the test harness
it answers from estimates (the clock counts to y 214), so tests see a little less room.

Size the play area once per game, from the widest the strip can get with your player
count and highest likely value, so it never jumps mid-game (Gravity Grab, which also
leaves hearts out of the strip from 9 players). Platform-kit games get it from the
kit's `playArea()`.

### Drawing

- The stage is always 1920×1080 logical pixels, scaled to fit the screen.
  `ctx.stage.safe` is the area inside the 5% margin that every TV shows. Keep
  anything that matters inside it, and leave the top to the HUD (above). A team game
  may leave the strip out and draw its own scoreboard there (Kickabout).
- Text on the TV is at least 28 px, read from the sofa.
- `ctx.drawAvatar(g, player, x, y, size, options)` draws a player. Options:
  `expression` (`'idle' | 'happy' | 'hit' | 'asleep'` and the rest in `shared/avatar.ts`),
  `rotation`, `scaleX`, `scaleY`, `flip`, `alpha`, `ring`, `shadow`. Players are
  always drawn with this, in their own colour. Dress them for your world (in a tank,
  with wings), but keep the face and colour clear. Leave `ring` out unless you need
  it: a dark theme rings every player on its own (below), and `ring: false` turns that off.
  Anything else you fill in a player's colour on a pale floor needs an edge in
  `color.dark`: Snow is white (Paint Grab rims its paint).
- Theme hooks (optional, not tokens; set in a theme's block, documented in `shared/theme.ts`):
  - `--avatar-paper`: the avatar's eye whites and face lines. Unset, `surface`.
  - `--avatar-ring`: a theme that sets it rings every canvas avatar in that colour, and `ring: true` uses it. Unset, `ring: true` rings in the paper colour.
  - `sparse` on a theme's sound set: the music drops its quick lead 16ths and every percussion hit a mood does not mark `KEEP`.
- `ctx.theme`: every colour that is not a player's comes from here, read each frame
  (the theme can change). For the game world use `world-bg`, `world-ground`,
  `world-ground-2`, `world-wall`, `world-wall-edge`, `world-void`, `world-line`,
  `world-item` and `world-shadow`. Team games use `team-1` and `team-2` for each side
  (added after the freeze). Also `outline`, `good`, `bad`, `warn`, `glow` (0 in
  most themes), `outline-width` and `radius-s/m/l`. The full list is in `shared/theme.ts`.
  `outline` is dark ink in every theme, for keylines around things; a mark drawn
  straight onto the floor needs a colour that stands out from `world-ground` in dark
  themes too, such as `world-item`.
- `ctx.stage.overlay` is a DOM layer over the canvas in the same 1920×1080
  coordinates, and it can be clicked. Use it for host-screen controls (the Timer) or
  text-heavy screens. Build with the helpers in `client/src/ui/` (`button`,
  `textField`, `stepper`, ...). The class `pp-tv` sizes them for a TV. For an icon
  from the shared set, `icon(id)` from `client/src/design/index.ts` gives an SVG for it.
- **Offscreen canvases** (a layer painted once and copied each frame): make one from
  `ctx.stage.canvas.ownerDocument`, and draw without it when that is missing, as it
  is in tests. Paint Grab's `PaintLayer`:

  ```ts
  const doc = (ctx.stage.canvas as Partial<HTMLCanvasElement>).ownerDocument;
  const layer = doc ? Object.assign(doc.createElement('canvas'), { width, height }) : null;
  ```

### Sound (`ctx.audio`)

- `sfx(name, { color?, gain? })` plays a sound from the shared palette (`SFX_NAMES` in
  `client/src/audio/`): `hit`, `pickup`, `score`, `jump`, `shoot`, `bounce`, `explode`,
  `kick`, `goal`, `push`, `throw`, `fall`, `crumble`, `boost`, `lap`, `eliminated`,
  `round-end`, `tick`, `timer-end` and more. Pass
  `color: colorIndex(player.color.id)` (from `shared/palette.ts`) so a player's sound
  plays their own note.
- `music(mood | null)` switches the music. The runner starts the manifest's mood at GO,
  or `'action'` if it names none; a game that wants silence (a beat game) calls
  `music(null)` in `start()`.
- `say(text)` speaks a line on the host. It is for narration (Mafia), not routine events.
  Its promise resolves when the line has been spoken: real time, like an interstitial,
  so guard what follows. In tests it resolves at once, so step with `runUntil`.

### Random (`ctx.random`)

Seeded. Use it instead of `Math.random`, so tests can repeat a game. It offers
`next`, `float`, `int`, `chance`, `sign`, `angle`, `pick`, `shuffle` and `fork`. For
content you must rebuild after a refresh (a generated map), draw a seed, save it in
the checkpoint, and build from `createRandom(seed)` (from `sdk/helpers.ts`).

### Helpers (`client/src/sdk/helpers.ts`)

Vectors, angles (`wrapAngle`, `angleDelta`, `approachAngle`), collision
(`circleRectHit`, `circleCircleHit`, `pushOut`, `separateCircles`, `reflect`),
easing, cameras and split screen (`frameCamera`, `followCamera`, `withCamera`,
`splitViewports`), and `createRandom`. Use them before writing your own.

## 5. Checkpoints and the end

**`ctx.checkpoint(state)`** saves plain JSON. Call it at **every phase or round
boundary**. After a host refresh, `create(ctx, resume)` receives the last checkpoint,
the countdown runs again, and the game picks up from there. For an action game that
means **the round starts over** with the earlier rounds' scores kept. Save what
cannot be rebuilt (round number, points, stats for awards, seeds), not positions.
When to save:

- **When a round begins and when it ends.** At the end, save the next round's number
  with the points won, so a refresh in the break plays on from the next round, and
  one after the last round ends the game at once (below). A
  puzzle saves the same way when a level is cleared. Saving only at the start
  replays or loses the round just won: checkers found it in most games.
- **Every 10 s or so in a long phase**: a match clock, a goalless spell (Kickabout's
  `SAVE_EVERY_MS`).
- **A race**: at GO, at each lap anyone finishes, and every few seconds (Kart Dash).

```ts
ctx.checkpoint({ round, seed, wins: { p1: 1, p2: 0 }, hits: { p1: 2, p2: 0 } });
```

Late joiners stay out after a refresh too: the platform remembers who was playing.

**A resume with nothing left to play** (refreshed in the break after the last round):
call `ctx.end` in `create`. The results then follow at once, with no how-to and no
countdown. A game that ends before GO never gets `start()`.

**`ctx.end({ placements, awards })`**:

- `placements` is a list of groups, best first. Players in a group share the place:
  `[['p1'], ['p2', 'p3']]` puts p1 first and the others joint second. Points for the
  leaderboard are worked out by the platform from the groups.
- `awards` are cosmetic: `{ playerId, title, value? }`, with a title of a few words
  ("Most hits") and a short value ("4"). Only give one that was earned (value above zero).
  The podium shows at most three awards (the same title won by several is grouped),
  and up to three names on a step, so give the two or three that matter most.
- A utility ends with `{ placements: [] }`.

## 6. The checklist

The rules in `PLAN.md` 6.10, plus those learned since. Check each line by running the
game, not only by reading the code.

- [ ] Players are drawn with `ctx.drawAvatar` in their own colour, with `ctx.hud.nameTag`
      at scale 0.72 or more. Other TV text is at least 28 px.
- [ ] Every other colour and line style comes from `ctx.theme`. No hex values or
      `rgb()` in the game, the thumbnail included.
- [ ] In an action game, rounds with knock-outs stay under two minutes (add a time
      limit or something that forces an end). A knocked-out phone shows clearly what
      happened: a `message` screen with `title: 'Out'`, the `place`, `tone: 'bad'`,
      and a word or two on why. (A social game such as Mafia sets its own pace.)
- [ ] A kicked player (`playerLeft`) leaves the game at once. A disconnected player
      idles, is drawn asleep and is out of play, and continues when back.
- [ ] `ctx.checkpoint` is called when each round or level begins and ends, and a
      refresh at any moment, the break included, resumes correctly.
- [ ] It works at `minPlayers` and at `maxPlayers`, and nothing hides under the score
      strip or the clock at the largest count.
- [ ] Phones use only kit parts. Sounds come only from the shared palette. The intro,
      countdown and results are the shared ones.
- [ ] Text on either screen is a few words.
- [ ] Nothing depends on real time: all timing uses `ctx.time`.
- [ ] While a button may be held or an answer typed, phones change by `patch`, not `set`.

## 7. Patterns from the first games

**Keep the rules apart from the platform.** Tank Tussle's `world.ts` holds tanks,
shots and the arena with no `ctx` at all. The host feeds it stick input and the game
clock, and hears back through a small events interface (`knockOut`, `ammo`, `sound`).
The rules can then be tested directly and exactly (`tests/games/tank-tussle.test.ts`).

**The round loop** (Crown Grab's `host.ts`; Tank Tussle and Flutter Rush do the same):

```ts
let round = resume?.round ?? 1;
let stage: 'playing' | 'break' | 'over' = 'playing';
let dead = false;                       // set in destroy()

/** The totals so far, to play on from round `next`. */
const save = (next: number): Saved => ({ round: next, points: ..., steals: ... });

const setupRound = (): void => { /* place everyone, give out the controllers */ };

const beginRound = (): void => {
  // start the round's clock, update the score strip
  stage = 'playing';
  ctx.checkpoint(save(round));
};

const finishRound = (): void => {
  if (stage !== 'playing') return;      // two endings in one frame: only the first counts
  stage = 'break';
  ctx.checkpoint(save(round + 1));      // a refresh in the break plays on from the next round
  ctx.hud.banner('Time');
  ctx.audio.sfx('round-end');
  ctx.time.after(BREAK_MS, () => {
    if (dead || stage !== 'break') return;
    if (round >= ROUNDS) return finishGame();   // first to N wins: test the wins here too
    round += 1;
    // The card runs on real time: the game may have been quit while it showed.
    void ctx.hud.interstitial(`Round ${round}`).then(() => {
      if (dead || stage !== 'break') return;
      setupRound();
      beginRound();
    });
  });
};

// at the end of create: refreshed after the last round, the game ends as it is built
// (results at once, no countdown); otherwise round one is set up for the countdown.
if (round > ROUNDS) finishGame();
else setupRound();

// in the object create returns:
start() {
  beginRound();
},
```

Check for the end of a round at the end of `update`, after everything has moved. Then
two players knocked out in the same step end the round together (a shared place, or
a draw) instead of one of them winning on update order.

**Placements with ties:**

```ts
const ranked = seats.slice().sort((a, b) => b.points - a.points);
const placements: PlayerId[][] = [];
let last = Number.NaN;
for (const s of ranked) {
  if (s.points === last) placements[placements.length - 1]!.push(s.player.id);
  else placements.push([s.player.id]);
  last = s.points;
}
```

**Phones during a round.** Send the full screen when the situation changes (round
start, knocked out, round won). `patch` small things in between (hearts, ammo pips,
score). The message templates the games use:

```ts
{ template: 'message', status: { type: 'status', id: 'state', title: 'Out', place: 3, text: 'by Sam', tone: 'bad' } }
{ template: 'message', status: { type: 'status', id: 'state', icon: 'crown', title: 'Round win', tone: 'good' } }
```

**Fairness.** Spawn players symmetrically and test the rules from every corner. A
check that rounds a position down to a tile treats the bottom-right differently from
the top-left. Tank Tussle measures "caught by the closing arena" against the open
rectangle for that reason.

**Seats and lists.** Keep your own `Map<PlayerId, Seat>` with the `Player` object, the
scores and the game state. Draw in seat order (`player.index`) so the picture is
stable, and sort by y when things overlap.

### Doodle kit

The drawing games (Copycat, Sketch & Guess, Doodle Telephone) share
`client/src/games/_doodle-kit/`: screens, private phases, the live board, the done
panel, sheets, replays and the album. Its `index.ts` says which file does what, and
`client/src/games/doodle-demo/` uses all of it in one short game.

- **Under the strip.** With no area given, the kit draws in `boardArea(ctx)`: the
  safe area below the score strip, as tall as the strip wraps for this game (the
  platform kit's `playArea`: with scores under 100, one row up to 10 players, two
  for 11 and 12). It is fixed the first time it is asked, so nothing jumps when
  someone leaves. Scores of
  100 or more make the cells wider: call `stripSize(ctx, { digits: 3 })` before the
  first frame. Lay out your own boards in `boardArea(ctx)` (or
  `belowHud(stage, { players })`) too. `BELOW_HUD` is only the one-row figure.
- **Pad shape and paper.** `drawingPhase` takes each player's aspect and paper from
  the pad on their screen unless you pass `aspect` and `bg`. A `LiveDrawings` of your
  own needs them in its options (or `reset(id, { aspect, bg })`).
- **One pad id per drawing step.** The phone keeps a pad when the next screen looks
  the same (same template, a prompt, the same part ids). With one id for two drawing
  steps in a row, a phone that drops across the change sends the last step's picture,
  or its Done, into the next. Give each step its own: `stepPadId(step)` as the
  screen's `pad.id` and as `drawingPhase`'s `partId`. The phase only hears its own
  pad, and warns if the screen's pad has another id.
- **`value` on a pad.** Only for a phone that comes back (a reload, a new phone) to
  the picture the host has for it, whole and never thinned (`compactDrawing`).
  `drawingPhase` does this for you (`restore`). Never on a host refresh: the pad still
  has its picture and sends it again at GO, and a value with strokes it never drew
  replaces it.
- **The live board.** Give `LiveDrawings` the game clock: `{ time: ctx.time }`
  (`drawingPhase` does). A resend (`clear`, then every stroke again) keeps the picture
  on show the whole way, and a time-out in the middle keeps all of it. A `clear` with
  no stroke after it blanks the page after `CLEAR_WAIT_MS`; a resend that stops short
  (strokes undone offline) is the picture `RESEND_GAP_MS` after its last stroke.
  Without `time` the waits run on the wall clock, through pauses. A resend never sends
  `drawing`: only Done does.
- **What a leaver gave.** `drawingPhase` keeps the finished drawing of a player who
  leaves or is kicked, or else their picture so far unless blank: `onEnd` can hold
  answers from players no longer in the room (`leaver` changes it). They are in the
  snapshot, and kept again on resume. Any phase takes a `leaver` of its own.
- **Players who left.** Phones only draw players still in the room. Pass
  `{ ctx, known }` to `entryOptions` and `chainOptions` (`known` looks up the cast you
  checkpoint), and the album a `player` lookup that still knows them, so they keep
  their name. `drawEntry` without `author` looks the author up with `ctx.player`; in a
  grid of your own pass `row: entry.author !== null` so every sheet is the same size.
- **The album over a host refresh.** It keeps nothing: no place in the show, no likes
  or votes. Checkpoint the chain it was on and every like and vote; after a refresh,
  `mark` them all again and `play(from)`. To pick up on the entry it was showing, save
  it from `onEntry` and give the entries before it an `entryMs` of 0.
- **Stored chains** hold thinned drawings (`compactDrawing`): smaller checkpoints, the
  same on the TV. Keep them that way, and never send one back to a pad as its `value`.
- **TV text.** Cards never go under 28 px (`TV_TEXT_MIN`) or split a word: what does
  not fit ends on an ellipsis, and so does a name too long for its seat. Keep prompts
  and descriptions to `PROMPT_LENGTH`.

## 8. An annotated example: Playground

`client/src/games/playground/host.ts` is the smallest whole game: everyone runs around
one arena collecting stars for a set time. It is out of the library in real builds but
present in development, so you can play it on the dev wall. The main parts, with notes:

```ts
export default defineGame<Saved>({        // Saved: { stars: Record<string, number>; leftMs: number }
  manifest,
  create(ctx, resume) {
    // Options arrive as plain values, keyed by option id.
    const totalMs = Number(ctx.options.seconds) * 1000;

    // The arena keeps clear of the TV's edges, the score strip and the clock (ARENA_TOP = 214).
    const safe = ctx.stage.safe;
    const arena = { x: safe.x, y: ARENA_TOP, w: safe.w, h: safe.y + safe.h - ARENA_TOP };

    // One record per player. Earlier scores come back from the checkpoint after a refresh.
    const runners = new Map<string, Runner>();
    ctx.players.forEach((player, i) => {
      runners.set(player.id, { player, x: ..., y: ..., stars: resume?.stars[player.id] ?? 0, ... });
    });

    // Controllers are given in create, before the countdown, so phones are ready at GO.
    for (const r of runners.values()) {
      ctx.controller.set(r.player, {
        template: 'gamepad',
        left: { type: 'joystick', id: 'move' },
        right: [{ type: 'button', id: 'hop', label: 'Hop', icon: 'flap' }],
        status: { type: 'status', id: 'stars', score: r.stars },
      });
    }

    // A button press is an event. A player's own note plays, and their phone buzzes.
    ctx.input.on('hop', 'down', (player) => {
      const r = runners.get(player.id);
      if (!r || r.hop > 0) return;
      r.hop = HOP_SECONDS;
      ctx.audio.sfx('jump', { color: colorIndex(player.color.id) });
      ctx.controller.buzz(player, 'tap');
    });

    // Kicked: gone from the game at once.
    ctx.on('playerLeft', (player) => {
      runners.delete(player.id);
      showScores();
    });

    // Placements are groups, best first, so equal scores share a place.
    const finish = (): void => {
      ctx.end({ placements: groupedByStars(), awards: [{ playerId: ..., title: 'Most hops', value: '7' }] });
    };

    return {
      start() {
        // GO: save the resume point, and again every 10 s (one long phase), start the
        // TV timer, schedule the end on the game clock.
        const leftMs = resume?.leftMs ?? totalMs;
        endsAt = ctx.time.now() + leftMs;
        save();                                  // { stars, leftMs: endsAt - ctx.time.now() }
        ctx.time.every(SAVE_EVERY_MS, save);
        ctx.hud.timer({ endsAt, totalMs });
        showScores();
        ctx.time.every(900, addStar);
        ctx.time.after(leftMs, finish);
      },

      update(dt) {
        // dt is in seconds. Sticks are read every step.
        for (const r of runners.values()) {
          const stick = ctx.input.axis(r.player, 'move');
          r.x = clamp(r.x + stick.x * speed * dt, ...);
          r.y = clamp(r.y + stick.y * speed * dt, ...);
          // ...picking up a star:
          //   ctx.controller.patch(r.player, 'stars', { score: r.stars });  only the score changes
          //   ctx.hud.banner(`${name} leads`, { player });                    a few words
        }
      },

      render(g) {
        // Theme colours for the world, the shared avatar for players, name tags last.
        const t = ctx.theme;
        g.fillStyle = t['world-ground'];
        // ...
        for (const r of order) ctx.drawAvatar(g, r.player, r.x, r.y, SIZE, { expression: r.player.connected ? 'idle' : 'asleep' });
        for (const r of order) ctx.hud.nameTag(g, r.player, r.x, r.y + SIZE * 0.7);
      },

      destroy() {
        runners.clear();
      },
    };
  },
});
```

Read the real file for the parts left out here. For rounds, knock-outs and phones that
change mid-game, read Flutter Rush and Tank Tussle next.

## 9. Testing

**Unit tests** for your rules module, if you have one. Build the world directly and
step it with a fake clock (see the "world" tests in `tests/games/tank-tussle.test.ts`).

**Game tests** with the harness in `tests/games/harness.ts`. It runs your game on the
real session with a fake room. There is no browser, and the canvas does nothing.

```ts
import game from '../../client/src/games/my-game/host.ts';
import { playGame, settle } from './harness.ts';

const t = playGame(game, { players: 4 /* or a list */, options: {}, seed: 7, resume: undefined });
t.go();                                    // past the countdown to GO
t.link.axis('p1', 'move', 1, 0);           // a phone pushes its stick right
t.link.event('p1', 'fire', { n: 'down' }); // a phone presses Fire
t.run(1000);                               // one second of game time
t.screen('p1');                            // that phone's screen, patches included
t.avatarOf('p1');                          // where p1's avatar was drawn last frame, with its options
t.hud.scores.at(-1); t.hud.banners;        // what the HUD was asked to show
t.sfx; t.saved();                          // sounds played; the last checkpoint (null once the game has ended)
await t.runUntil(() => t.session.state === 'ended', 300_000);  // lets promises (interstitials) run
await settle(); t.ended[0];                // { type: 'finished', result: { placements, awards } }
t.link.remove('p2'); t.link.disconnect('p3'); t.link.reconnect('p3');
```

Use `runUntil` rather than `run` whenever an interstitial or a spoken line sits
between steps. A long `run` does not let promise callbacks in. Every game should test
at least these: the controllers it sends; a full game at `minPlayers` and at
`maxPlayers` that ends with sensible placements; a checkpoint, then a resume from it,
including one taken in the break and one after the last round (ended before `go()`); a kicked player removed; a disconnected player
shown asleep. A crew puzzle also solves every level with a script, and shows that no
level can be finished with a member idle (checkers search for solo routes and keep
finding them).

**Reaching game state.** Test what players see (`t.screen`, `t.avatarOf`, `t.hud`,
`t.saved()`) and test the rules module directly. If a game test really needs the
game's insides, let the object `create` returns carry a read-only field and wrap the
definition to catch it, as `tests/games/kart-dash.test.ts` does with `race`.

**Looking at it.** Tests do not show what it looks like. Run the dev server and the
headless look script, then open the screenshots:

```
PORT=3301 VITE_PORT=5301 corepack pnpm dev        # pick free ports; the defaults are 3000 and 5173
node scripts/look.mjs my-game --url http://localhost:5301 --bots 7 --phones 1 --at 3,15,40 --chrome-port 9401
```

`look.mjs` opens the dev wall, starts a room, adds the phones and bots, starts your
game, and saves screenshots of the whole wall (the TV and the simulated phones) at
those seconds. It prints the runner state and the score strip each time, then any
page errors. Look at every screenshot, including the phone: are things readable at
TV distance, does the knocked-out phone say what happened, is anything drawn outside
the safe area. Bots steer at random and tap buttons for 40-160 ms (a button with
`chargeMs` for part of its charge), so a hold-to-go game barely moves with them. To
see it played well, or for options, a kick, a refresh or the walk through the results, write
a small driver of your own on the same Chrome pattern, in your temp folder. In a wave
of parallel builders, use the shared dev slots the lead names instead of starting
your own server. The dev wall at `/wall.html` is also what a person uses to try your
game from a laptop.

**Before you hand back:** `corepack pnpm typecheck` and `corepack pnpm build` pass,
your game's tests pass, and the checklist in section 6 holds. In a wave of parallel
builders, run only your own tests (`corepack pnpm vitest run tests/games/<id>*.test.ts
--maxWorkers=2`); the lead runs the whole suite at each merge. Building alone, run it
yourself (`corepack pnpm test`). Editing a source file while `look.mjs` runs reloads
the host mid-game, so take screenshots between edits.

## 10. Handing back

Commit on your own branch, in your own working copy, and never push. Report in a few lines:

- what you built, and anything that differs from your game's entry in `PLAN.md` section 6, with the reason;
- any SDK or kit gap you hit (what you needed, and what you did meanwhile);
- the tuning numbers worth trying on real phones (speeds, timings, sizes).

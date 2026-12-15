# Flip Run (`flip-run`, arcade)

Everyone auto-runs along one long corridor and taps to flip gravity between floor and ceiling. Gaps, spikes and pillars come faster and faster. Drop out of the corridor, or get left behind the screen's left edge, and you're out.

- **Players:** 1–12, in one shared corridor. Runners pass through each other: it is about timing, not shoving. The level is the same at any count; a bigger crowd only means a longer start line and more tags in a bunch (see TV). With one player it is a score run: it ends when they go out or at the time limit, with no win and no win points.
- **Rules:**
  - The screen scrolls right, faster as the round goes on. Runners run by themselves, a little faster than the screen until they reach the front line, then keep its pace, so lost ground is won back slowly.
  - **Tap:** gravity flips. The runner falls to the other surface and runs on it upside down. A tap works any time, mid-air too, so a runner dropping into a gap can flip back out.
  - **Gaps** in the floor or ceiling open onto the void (drawn in `world-void`): drop out of the corridor and you're out.
  - **Pillars and slabs** are solid: running into one holds you while the screen moves on, until you flip past it. Slabs can be run on, top or underside. Bobbing slabs (tier 3) go up and down between half-pillars and always leave a runner's height and a margin by the floor and the ceiling: they get in the way of a flip, never of a runner on a surface.
  - **Spikes** knock you back (hit face, buzz), then you're safe from spikes for a moment.
  - **The edge:** wholly behind the screen's left edge, you're out.
  - The corridor is built from hand-made sections, each ending at a gate. Passing a gate is a point. Later sections are harder.
  - Last runner in wins the round (+3). Runners out in the same step share a place, and the last ones out together share the win. Still running at 100 s: a shared win (alone: **Time**, no win).
  - Three rounds. Most points wins; equal points share a place.
- **Phone:** `tap` template.
  - Running: the whole screen is the zone, **Flip**, in the player's colour; the status strip shows points.
  - Out: `message`, **Out**, place, points, tone bad, and why: **Fell** or **Left behind**.
  - Round won: `message`, crown, **Round win**.
  - Alone and still running at 100 s: `message`, clock, **Time**, points.
- **TV:** one side view, rock above and below, the corridor between, scrolling left.
  - Runners are the shared avatars with a run bob, upside down on the ceiling, turning over mid-flip with a short streak in their colour. Tags above floor runners, below ceiling runners.
  - A bunch on one surface fans out a few pixels behind its front, in seat order, so every colour shows. Tags never cover each other, and stay in the corridor where there is room: front runners' tags sit nearest, others step further out, at most four steps (about 210 px from the avatar). In a bunch too big for that a tag covers as few others as it can rather than drift away. After a flip a tag fades in on the other side as it fades out on the old one (0.15 s), once there is room there, so a runner always has a tag.
  - The left edge is a dark band with chevrons, the void eating the corridor. A runner near it glows warn. How far each runner is from it shows who is in trouble at a glance.
  - Gates: small flags on floor and ceiling at each section's end, lit as runners pass.
  - Score strip (points, out dimmed). Banners: "Sam is out" once 3 or fewer are left (earlier outs show on the strip and phone), "Faster" at each step up, "Sam wins"; alone, "12 gates" when out or "Time" at the limit.
  - Bobbing slabs: the pillars' brick, outlined all round, with chevrons up and down, on a faint dashed track that shows how far they go.
  - At GO the runners stand in a line along the floor in seat order, so each finds themselves; the corridor stays open while the line closes up.
- **Results:** placed by points over three rounds, ties share. Awards when earned: **Most gates**, **Most flips**, **Close calls** (dropped into a gap and flipped back out).
- **Parts:** tap zone, status panel.

## Tuning (stage px and seconds; tiles taken as 64 px until the kit fixes the size)

- Corridor 8 tiles open, 3 tiles of rock above and below (y 168 to 1064). Only rock goes under the score strip: the open corridor (y 360 to 872) is inside the kit's `playArea` at any count, with three-digit scores; no round clock. Runner box 56 square (the kit's size), drawn 81.
- Gravity 4200, fall cap 1500, flip kick 240: across the corridor in about 0.45 s.
- Screen speed 420, +4.5 a second, top 720 (at about 67 s). "Faster" at 20 s and 45 s.
- Front line x 900: 1020 px of look-ahead (1.4 s at top speed). Catch-up +120 a second.
- Start line spaced min(56, 420 / (n − 1)) back from the front line; 4 s of open run-up.
- Spikes: knocked back 200 over 0.3 s, then 1 s safe (blinking). Taps still flip.
- Out: wholly left of x 96 (the safe margin), or wholly outside the rock. Warn glow within 240 of the edge.
- Sections 10–28 tiles long, 6–8 per tier. Tier 1 until 20 s, tiers 1–2 until 45 s, then 2–3; a flat breather every 6. Before each section, plain corridor worth 0.2 s at the pace there. Every needed tap has a window of at least 0.3 s at top speed, most 0.4–1 s, slab sections at four points of the slab's trip (a section test asserts it; the tightest is 383 ms).
- Examples. Tier 1: a 3-wide floor gap, a ceiling gap, a 5-tall pillar, floor spikes. Tier 2: pillars from floor and ceiling in turn, a mid slab with spikes on top. Tier 3: pillars 4 apart, a bobbing slab between half-pillars, floor and ceiling gaps that overlap (flip in the gap).
- Bobbing slabs: 2 tiles thick, 3 wide, travel 2 rows at 160 a second with a 0.25 s rest at each end (2.1 s a trip); at least 2 tiles (128) from the floor and the ceiling. Sections "Bob" (one slab between a floor and a ceiling half-pillar) and "Bob pair" (two slabs going opposite ways).
- 1 point a gate, +3 a round win, 3 rounds, 100 s limit, 2.6 s between rounds.

## Joining

- Late joiners: the platform's waiting screen; they play from the next game.
- Kicked or gone: the runner vanishes with a puff and leaves the score strip at once; then the round-end check runs.
- Disconnected: keeps running, drawn asleep with a grey tag, but cannot flip, so the edge usually takes it. Back in time, the phone shows **Flip** again; too late, **Out**.
- Host refresh: the round restarts from its start (same sections, from the saved seed) after a fresh countdown, earlier rounds' points kept. Checkpoint at each round's start and end (the end saves the next round and its seed, so a refresh in the break keeps the round just played): round, seed, points, gates, flips, close calls.

## Secrets

None. Everything is on the TV.

## Kit use

- Level format: sections as text tile maps in this folder, joined in a seeded order into one long corridor per round. Tiles: rock, spikes (up, down, left, right), empty; drawn by the kit from theme tokens.
- Gravity per body, flipped per runner, with "on the ground" on either surface.
- Tile collisions: rock blocks; the kit reports grounded, blocked-ahead and spike contact.
- Camera: side-scroll moved by the game at its own speed (auto-scroll, no follow).
- Moving platforms: bobbing slabs in two tier-3 sections, never nearer a surface than a runner's height plus a margin, so nobody is crushed (tested over whole trips, both ways up). Look `none`: the game draws them.
- In this folder: auto-run and catch-up, flips, spikes, edge and fall checks, gates and points, the sections and their order, the speed curve, rounds, phones, HUD, art (gates, edge band, upside-down runners, streaks, background), thumbnail. A test finds a flip plan that clears each section at the slowest and the fastest speed (slab sections at four phases), and another measures every tap's window at top speed.

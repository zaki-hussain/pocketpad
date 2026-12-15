# Bounce Ball: design

Side-view arcade game. Everyone is a bouncy ball, drawn as their own avatar. Hold to squash, let go to spring forward: the harder the squash, the longer the leap. The view slides right, and every slab you land on starts to crumble.

## Players
- 1–12, all on one shared course on one screen.
- 1: score attack. The round ends when you are out or at the time cap; slabs still score.
- 2–4: one tier of slabs.
- 5–12: every course piece adds its upper tier, so a crowd has room to spread out and two routes to pick from.

## Rules
- Three rounds. Everyone starts on a long ledge, spaced out in seat order; it crumbles 3 s after GO.
- The view slides right by itself, slowly at first, faster through the round, and keeps up with the front ball once it is 62 % of the way across, gliding, never jumping. Its left edge pushes you along, kept whole in the view.
- Hold anywhere to squash and charge; let go to leap forward and up. A tap is a small hop, a full charge (0.8 s) a long leap; leap length grows evenly with the charge, and holding past full keeps it full. No steering in the air.
- Holding in the air does nothing until you land; still holding at touchdown starts the charge then.
- A slab starts shaking when the first ball lands on it and drops a moment later (1.4 s on easy pieces, less on harder ones), with anyone still on it. It grows back 3 s after that.
- Hitting a slab's side bounces you off it. Balls pass through each other, except landing on a head from a real fall: you bounce up off it (a boing), and the one below squashes for a moment, unharmed.
- Falling off the bottom costs a heart. You drop back in on a bubble pad in the left third of the view, safe for 1.5 s; pads stack upwards when several fall at once, and with every spot taken a ball waits its turn. Three hearts; losing the last is out.
- Points: 1 for each slab you leap onto for the first time. The last ball bouncing gets 3 more for the round; the last ones out in the same step share them. A round still going at 75 s: everyone still in shares them.
- Most points after three rounds wins; equal points share a place.

## Phone
- `tap` template. Zone: **Hold**, with the player's avatar (the kit already squishes it while held). Status strip: hearts and points.
- A `tap` buzz when the charge is full, so the thumb knows it can let go.
- Out: `message`, **Out**, the place (none when playing alone), **Fell**, tone bad. Round win: crown, **Round win**, tone good. Both stay until the next round's controller.

## TV
- One side-view scene sliding right: sky, soft far hills, floating clay slabs over a misty drop. It fills the kit's play area: inside the TV-safe margin, under the score strip however many rows it wraps to, clear of the clock; the course's full height fits it.
- Each ball is the player's avatar, about 84 px, with squash and stretch: it flattens while charging (down to 60 % height), shivers at full charge, stretches in flight, splats on landing. While charging, three dots in the player's colour show the way the leap will head out. Name tags above the balls, drawn last.
- A shaking slab jitters while cracks spread across it, then breaks into crumbs that fall away; a regrowing slab pops up with a wobble.
- Left edge: a soft shadow band, a smooth fade.
- Score strip on top: points and hearts per player, dimmed when out; under the "Round 2" card it already shows the new round's full hearts. The shared timer shows for a round's last 15 s.
- Banners: "Sam is out", "Sam wins", "Shared win"; "Round 2" interstitials.
- Sounds: `jump` on launch (the player's note, louder with charge); `bounce` on landing and boings; `crumble` when a slab drops; `fall` and `hit` for a lost heart; `eliminated`; `round-end`; `tap` for a pop (a kicked ball, a sleep bubble bursting).

## Results
- Placements by total points; equal points share a place.
- Awards, only when earned: **Most hops** (slabs landed), **Longest leap** (in tiles, shown as metres; its own flight, not what the view's edge pushed it), **Most boings**.

## Parts
- Tap zone, status panel.

## Tuning
Starting values; a tile is the kit's tile, assumed 64 px.
- Full charge 800 ms. Leap on level ground 1 tile (tap) to 8 tiles (full), peak 1 to 3.5 tiles, launch angle 60°.
- Late release: up to 150 ms after a slab drops still leaps.
- Scroll 80 px/s at GO, rising to 200 px/s at 60 s.
- Crumble delay by piece, so it shortens through the round as the pieces get harder: easy 1.4 s, medium 1.15 s, hard 0.9 s; shelves 1.15 s. Regrow 3 s.
- Slabs 2–5 tiles wide, gaps 1–4 tiles, steps of up to 2 tiles.
- Hearts 3, safe 1.5 s, bubble pad 2.5 s.
- Boing: needs a fall faster than 400 px/s, bounces back at 75 % (at least 520 px/s); once per head until you land on something else.
- The view keeps the front ball at most 62 % across, catching up at up to 720 px/s (more than the fastest leap). Its trailing edge pushes balls half a tile inside it.
- Bubble pads: a third of the way across, then 1.3 pad widths back towards the edge, three side by side; rows 9, 7 and 5.
- Round cap 75 s, 3 rounds, round bonus 3.

## Joining
- Late joiners watch and play the next game (the platform's spectating).
- Kicked: the ball pops and is gone at once; the round-end check runs.
- Disconnected: the ball floats along the top of the view in a sleep bubble, asleep, losing nothing. Sleepers can't take the round bonus while anyone is awake. The round ends when the last ones awake are out (they share it), or one is awake and nobody sleeps. If every phone drops, the round holds (sleepers losing nothing) until one is back, or the cap: there the sleepers share it.
- Reconnected: the bubble pops and the ball is back on a bubble pad, hearts and points kept.
- Host refresh: mid-round, the round replays from its start with earlier points kept; in the break after a round, the game goes on to the next round (or, after the last, the results). Checkpoint at each round start and as each round ends: the round to play, points, award counts, its course seed.

## Secrets
- None.

## Course
- About 18 hand-made pieces as level data, each 12–20 tiles wide: 6 easy (wide slabs, short gaps), 6 medium (narrow slabs, steps), 6 hard (wide gaps, moving slabs). At round start a seeded shuffle lines up easy, then medium, then hard pieces for the whole round, about 190 tiles. Each piece marks an upper tier used at 5+ players.

## Kit use
- Leans on: the level data format (pieces), solid tiles (jump-through tops for the upper tier, if the kit has them), gravity and bodies (velocity set at launch, a grounded flag), tile collisions (tops, sides, undersides), moving platforms (hard pieces, carrying a ball), the camera scrolling sideways at a speed set each step with the height fixed, and tile drawing from theme tokens.
- In this folder: charge and launch, squash art, crumbling whole slabs and moving slabs, boings, side bounces, bubble pads and sleep bubbles, stitching the course, scoring.
- Needed from the kit, if not already planned: which slab (tile run or platform) a body landed on, and removing and restoring a slab at runtime.

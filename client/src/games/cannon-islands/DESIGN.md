# Cannon Islands

A row of little islands in a choppy sea, one cannon fort each. Everyone aims with
their phone, watching their barrel on the TV, then every cannon fires at once. The wind turns every volley, and the
islands crack and crumble until nobody is left standing.

## Players

- 2 to 12. One island each, evenly across the stage: spacing 1728/n px, at most 560 so
  small games stay central. Avatar 56 px at 12 players, up to 84 px at 4 or fewer.
- Each round the seats shift a third of the way along the row, so nobody keeps an end.

## Rules

- A round is a run of volleys. **Aim** (10 s for a round's first, then 8 s): the new
  wind shows; everyone sets angle and power and presses Fire to say ready; it ends 0.6 s
  after every connected cannon is ready, and anyone not ready fires what they set.
  **Volley**: a 0.4 s pause with the guides gone, then all fire on the same step; shots fly
  under gravity plus wind and pass through each other. **Settle** (1.2 s): marked edges
  fall, cannons left without ground sink.
- A shot bursts on land or a cannon, splashes in the sea, or is lost off the sides. A
  burst carves a crater and costs a heart to every cannon in its blast, the shooter's
  own included. Three hearts; out with none left or with no ground under the cannon.
- From volley 3 a slice falls off both edges of every island after each volley (it
  flashes during that aim). Nothing is left after volley 8: a round ends within ~110 s.
- Aim carries over between volleys; each round starts at 45° towards the middle, 60%.
- Points: +1 per heart knocked off a rival; when a cannon goes out, +1 to every cannon
  still standing. Out in the same volley shares a place. A round ends with one cannon
  or none left. Three rounds; most points wins, ties go to most hits, then share.
- How-to: "Stick: angle and power", "All fire at once", "Mind the wind".

## Phone

- `gamepad` all round, so the phone never flips between volleys.
- Joystick `aim`, nudged in steps: left/right tilts the barrel 1° (over the top to the
  other side), up/down changes power 1%. A flick is one step; holding repeats faster and
  faster. Only the stronger axis counts.
- Status strip, the aim as numbers: `arrow-left`/`arrow-right` for the side
  the barrel leans, title "52°", text "78%", hearts.
- **Fire** (icon `fire`) says ready; it becomes **Ready** (`check`, secondary) until the
  stick moves again. Disabled while shots fly. Last 3 s of aim: strip `warn`, one
  `turn` buzz if not ready. A heart lost buzzes `hit`.
- Out: `message`, **Out**, place, **Sunk** or "by Sam", `bad`. Last standing: crown,
  **Round win**, `good`. Last ones out together: **Draw**.

## TV

- Side view. Sky `world-bg` with clouds drifting downwind; sea `world-void` from y 930
  with a strong waterline and two rows of waves moving downwind (a theme whose void is
  as dark as its sky, Midnight, gets a wash of `world-line` so the sea is its own tone);
  islands a height map of 4 px columns (`world-ground` top, `world-ground-2` rock,
  `world-wall-edge` outline).
- A cannon: a squat fort (`world-wall`) with a band and pennant in the player's colour,
  avatar riding behind; pennants stream downwind. Over the fort, clear of the pole and
  the upright barrel, three hearts (22 px or more) on a `surface` plate, lost ones as
  `ink-soft` outlines.
- Wind gauge in the top right under the clock: 1 to 3 chevrons, a ring when calm,
  swinging to each new wind with a `whoosh`. (Not top centre: with hearts the score
  strip wraps to two rows from 6 players, and the banners drop from y 196.)
- Aiming: every barrel follows its player's aim live (eased, so steps look smooth), with
  a dashed guide on from the muzzle in the player's colour, outlined, ending in an
  arrowhead: (20 + power) × k px long, so power shows as length. Asleep cannons show no
  guide. The barrel keeps its aim through the volley and settle (aims carry over) and
  stands up only in the break between rounds. A ready cannon lights its fuse with
  a `ready` note in its colour. Last volley's paths stay as faint dotted lines in each
  colour to correct from. `hud.timer` counts down; slices due to crumble glow `warn` as a
  band from the sea up past the island's top, with a dashed crack where they break off.
- Volley: a broadside of muzzle flashes, `shoot` in each player's note 30 ms apart.
  Shots are balls in the player's colour with dark outlines and fading trails; one above
  the top shows as a marker on the edge (under the score strip, lower when it wraps). A burst rings in the shooter's colour; a hit
  avatar goes `hit` and a heart pops off. A sunk fort tips into the sea: `fall`, banner
  "Sam sunk" (or "3 sunk").
- Name tags in the sea under each island: full size in one row up to 6 players, 0.86
  (24 px) in two staggered rows past that, so twelve fit. Score strip: points and
  hearts, out cannons dimmed.

## Results

- Placed by total points. Awards when earned: **Most hits** (hearts off rivals),
  **Long shot** (farthest hit, "173 m" at 10 px a metre), **Oops** (own hearts lost).

## Parts

- Joystick, big button, status panel.

## Tuning

- Gravity 380 px/s²; top shot speed 820 px/s (~1770 px at 45° in calm); power 10–100%.
- Wind levels -3 to 3 at 32 px/s² each; a fresh level each volley, never twice running.
- Nudge: counts past 0.5 of the stick, lets go under 0.3; repeats after 0.3 s at 8
  steps/s, rising to 20/s by 1.5 s (a quarter second late letting go overshoots by 5).
  The phone is patched every 50 ms while the stick is held. 90° of turn takes ~5 s.
- Shot radius 9, blast 46, crater 34, cannon hit circle 22 px. Islands 110–240 px high.
  Crumble slice 1/6 of the starting half-width. Flight cap 5.5 s; round break 2.6 s.

## Joining

- Late joiners wait for the next game. Kicked: fort, avatar and any shot in flight vanish
  at once, nobody scores, the island stays; "all ready" is re-checked, and so is the
  round's end, in any part of a volley: with one cannon left the round is over at once
  (shots still in the air vanish; those the volley already took out get their places).
- Disconnected: asleep, holds fire, never holds up a volley, can still be hit. Back: the
  gamepad returns with the aim as it was.
- Host refresh: a checkpoint at every aim start (round, volley, wind, height map, hearts,
  aims, places, how each was put out, points, award stats) resumes at that aim; players
  already out get their Out card again. A round is saved as it ends, with the next
  round's seed and the points banked: a refresh in the break starts the next round on
  that row, or after the last round goes to the results (the phones show places).

## Aims are open

- The TV shows every aim as it is set: barrel angle and a guide whose length is power.
  Only the full arc is left out, so wind and power still have to be judged. (It was
  secret at first; in play nobody could tell where they were pointing.)

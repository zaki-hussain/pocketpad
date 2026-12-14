# Crumble Floor

Every tile falls a moment after you step off it; shove rivals onto holes; last one standing wins.

**The feel.** You eat the floor as you go: every tile anyone leaves drops away behind them. Standing still
costs nothing, so the board is a stand-off until someone spends floor to attack, and the trap is that your
trail is behind you, which is just where a shove sends you. Not Crack Up: no cracks to read and no second
visit; a tile is whole until the one standing on it leaves. Not Plank Panic: an open floor that the players
cut up themselves, and one life a round.

## Players

2–12. The board grows with the count: 13×7 tiles for 2–3, 17×9 for 4–6, 21×11 for 7–9, 25×13 for 10–12,
drawn as large as the TV allows. Two or three is a tight duel; ten or more is a scramble for the middle,
with more knock-outs to score.

## Rules

- A round starts with everyone on a whole tile with whole floor all round it, spread evenly around the board (mirrored).
- Move freely with the stick. The tile under your centre is yours, and shuffling inside it is free. When
  you leave it, it shakes for a moment in your colour and drops. Stepping back on does not save it.
- **Two on one tile**: when either leaves, the tile drops anyway and takes the other with it, unless they
  get off in time. A tile that drops with a rival on it is a knock-out for whoever left it, so sharing
  is a trap you can spring (and walking onto someone's fresh trail is a gift to them).
- **Shove**: a short lunge where the stick points. Anyone you touch is flung back about two and a half
  tiles and can't steer for a moment. Two lunges meeting bounce both back about half a tile, never
  off the tile they lunged onto. The lunge leaves your tile too, and lunging over a hole drops you.
- Your centre over a hole, or off the board: you fall, out for the round.
- The edge closes: the outer ring falls at 41 s, then the next every 6 s, each blinking 2 s first, until
  nothing is left. A round always ends, by 59 s on the smallest board and 77 s on the largest.
- Points each round: +1 for every rival who fell before you, +1 for every rival you knocked in (a fall
  within 2 s of your shove, which comes before a trap). The last one standing takes a round win.
- Falling in the same step shares the place. The final ring taking everyone left is a shared first, no round win.
- Each round is on one of three floors, in a seeded order: **Slab** (whole), **Isles** (blocks joined by
  two-wide bridges, which burn as you cross) and **Pocked** (single holes on a lattice). All mirrored.
- Host option: **Rounds**, 1–5, default 3. Most points after the last round wins.

## Phone

`gamepad`: joystick (`move`) on the left; one button, **Shove** (`push` icon) with its cooldown ring;
status shows the player's points. Knocked in: `message`, **Out**, the round place, `by Sam`, `Fell` or
`Edge`, tone bad. Last one standing: `message`, crown, **Round win**, tone good.

## TV

- The whole board below the score strip: chunky raised tiles over the void, all theme colours.
- A thin ring in your colour on the tile you stand on, so everyone sees what goes when you move.
- Trails: a tile just left shakes, filled with the leaver's light colour, then drops with a few chips. A
  moving player drags a short comet tail in their own colour; a standing one has none.
- The next edge ring blinks in the warn colour before it falls; **Closing in** banner the first time.
- Shove: a squash-and-lunge with a puff, and the hit face on whoever it hits. A fall: the avatar shrinks
  and spins down into the hole. Sounds: `push`, `bounce` (clash), `hit`, `fall`, `crumble` (edge), `eliminated`.
- Score strip with points, the fallen dimmed; the HUD timer runs to the moment the floor is gone.
  **Round N** card between rounds; **Sam wins** or **Draw** banner at the end of each. Name tags drawn last.

## Results

Placed by total points; equal points split by round wins, then shared. Awards: **Most knock-outs**
(count) and **Floor eater** (most tiles dropped by your own steps), only when above zero.

## Parts

Joystick, big button, status panel.

## Tuning

- Walk 3.4 tiles/s, full speed in 0.08 s (crisp, no slide). Body radius 0.28 tile, so two just fit on
  one tile; drawn 0.84.
- A tile drops 650 ms after you leave it, then takes 250 ms to fall. You have left it once your centre
  is 0.1 tile past its border, so wobbling on a border costs nothing.
- Shove: lunge 9 tiles/s for 0.12 s (about 1.1 tiles); fling 9.5 tiles/s, slowing at 18 tiles/s² (about
  2.5 tiles), no steering for 0.3 s; a clash recoils both at 45% (about half a tile, stopping at the
  edge of their tile); cooldown 1.2 s.
- Edge: first ring at 41 s, then one every 6 s, blinking 2 s first.

## Joining

- Late joiners watch and play from the next game (the platform's waiting screen).
- Kicked: gone at once, nothing falls with them; if that leaves one standing, they take the round.
- Disconnected: the stick reads zero, so they stand still, safe until shoved, drawn asleep. Back: their
  controller returns, or the Out screen if they fell meanwhile.
- Host refresh: the round replays from its start, on the same floor, with points and stats kept.

## Secrets

None: everything is on the TV.

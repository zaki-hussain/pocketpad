# Paint Grab: design

Top-down arena (PLAN 6.11). Everyone leaves paint in their own colour wherever they go, and painting over someone's colour steals that floor. Most floor at the whistle wins the round. Its own game: no teams, no weapons, nothing shared with Paint Brawl.

## Players
- 2–12, all on one floor. The floor grows with the player count (`ARENAS` in `rules.ts`, 48×23 cells at 2 to 80×36 at 12).
- Start spots are spread so every start has the same floor nearest to it (within 1% at every count), and shuffled each round.

## Rules
- Three rounds of 60 s. Every cell under a painter's brush (1.5 cells) takes their colour; a cell under two brushes goes to the nearer painter, a dead heat leaves it as it was.
- **Dash**: a burst of 240 ms at three times the speed, on a 3 s cooldown. Dashing into someone stuns them for 1.3 s: knocked back, no moving or painting, Dash locked. After waking they are safe from stuns for 3.2 s, longer than the cooldown, so one chaser can't keep them down. Head on, both go down.
- **Splat**: a paint drop lands now and then (first at 8 s, then every 9–13 s, gone after 12 s), well clear of everyone. Whoever takes it paints a circle round the drop: 40% of one player's fair share of the floor, at most 10% of the floor. Each cell of a splat is settled once, so a rival standing in it doesn't make it flicker or pad the counts.
- Round points by place: 3, 2, 1. Equal floor shares the place; no floor, no points.
- Most points after three rounds wins; equal points are split by all the floor held at the round ends, and equal on both share the place.

## Phone
- `gamepad`: joystick on the left, **Dash** (dash icon) with its cooldown ring on the right, points in the status panel.
- Dash's real cooldown also goes to the phone as `cooldownUntil` on the server clock, on each dash, on resume and on reconnect, ending a little after the host would take a press: a phone that comes back or reloads still shows it.
- Stunned: **Stunned**, tone bad, Dash disabled until they wake.
- At the whistle: clock icon, **Time up**. Once the TV has revealed the round: crown, **Round win**, share, points (tone good), or their place, share and points.

## TV
- The whole floor, as big as fits: inside the TV-safe area, under the share bar and the clock, with room above it for the name tags of painters at the top wall. The layout is worked out once per game from the player count, so nothing moves when someone leaves. From 11 players (or if scores could reach two digits) it leaves room for a second row of the score strip.
- Paint is round blobs with a rim in the player's dark shade. Paint too close to the floor colour (Snow) gets a thick rim and speckles in whichever shade stands out, on the floor and on the bars.
- **Share bar** under the score strip, as wide as it: each colour's share, biggest first, with a face and % on segments wide enough. It eases towards the real shares.
- **Last 10 s**: the bar is covered (sliding stripes and a "?"), a big countdown over the floor, ticks, the tense music.
- **Round end**: everything freezes, phones show **Time up**; then a big bar sweeps across over the floor, biggest share first; only once it has filled do the scorers pop up under it (face, share, +points), the banner ("Sam wins", "Shared win", "Draw") show and the phones hear. The panel fades out, faces with it, before the "Round 2" card.
- Score strip: points, in points order. Name tags over everyone, drawn last, at least 0.74 scale.
- Sounds: `boost` on a dash, `hit` on a stun, `bounce` when a drop lands, `explode` on a splat, `tick` in the last 10 s, `timer-end`, `reveal`, `win` / `round-end`.

## Results
- Placements by points, then floor held.
- Awards, only when earned: **Most floor stolen** (as the share of the floor stolen in an average round; each cell counts once a round per thief, so never past 100%), **Biggest splat** (share of the floor one splat turned).

## Parts
- Joystick, big button, status panel.

## Tuning
In `rules.ts` and `host.ts`; cells are floor squares.
- Speed 9 cells/s; brush 1.5; body 1.25.
- Dash 28 cells/s for 240 ms (about 6.7 cells); cooldown 3000 ms, the host taking a press 250 ms early for lag; reach on contact 0.4.
- Stun 1300 ms, knocked 3.5 cells over 220 ms; guard after waking 3200 ms.
- Splat 40% of a fair share, cap 10% of the floor, grows over 320 ms; pickup radius 1.2, kept 6 cells from painters.
- A leaver's paint fades over 1200 ms.
- Rounds 60 s, countdown from 10 s, points 3/2/1.

## Joining
- Late joiners watch (the platform's "Next round") and play the next game.
- Kicked or left: gone at once, their paint fades off; floor taken from them doesn't count as stolen. Fewer than two left: back to the lobby.
- Disconnected: drawn asleep, standing still; on return their gamepad comes back with Dash's cooldown.
- Host refresh: saved at each round's start and at its whistle. Mid-round, the round starts over with the earlier points kept, on the same floor size. In the break (the reveal or the "Round N" card), the next round starts with the points kept. After the last whistle, straight to the results.

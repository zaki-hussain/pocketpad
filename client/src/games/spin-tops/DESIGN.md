# Spin Tops — design

Battling tops in a bowl. Spin is your health and the rim is the danger: slow to a stop, or get knocked over the rim, and you're out. Last top spinning wins the round.
Not Bumper Boats: here the middle is the safe place. The bowl slopes gently down to it, so fights crowd the centre and knock-outs happen in the outer half.

### Players
- 2–12. The bowl grows with the count (inner radius 320 px at 2, +8 per player, 400 at 12), so 2 is a tight duel and 12 a scrum.
- Tops start evenly round a ring at 0.62 of the radius, the order shuffled each round, and drop in with a bounce at GO.

### Rules
- **Steer** pushes your top around. Tops drift like on ice; the slope pulls every top back toward the middle.
- **Spin** runs from 100 to 0 and drains slowly all the time. A clash costs both tops spin: each loses 2 plus a share of how fast the other came at it, so the one who rams loses little and the one rammed loses a lot.
- **Fuller spin is heavier:** you knock others further, get knocked less, and steer better. Under 30 your top wobbles and grips badly.
- **Boost** (tap): +15 spin and a dash along the stick, on a cooldown. A dash hits hard. With the stick at rest it only spins you up.
- **The rim** bounces back a top that meets it slowly (scraping off a little spin). Faster than steering alone can go, and you fly over. So only a hit, or your own dash aimed at the rim from close by, takes you out.
- **Out:** spin reaches 0 ("Stopped"), or over the rim ("Fell out"). The last top to hit you in the 3 s before gets the knock-out ("by Sam").
- **Wind down** at 60 s: drain jumps (1.5 → 7 a second), so spin runs out even with boosts. At 90 s the tops still going are placed by spin left, and the most spin takes the round (equal whole-number spin shares).
- **Points** each round: 1 for every top you outlast, 2 more for the last one spinning. Tops out in the same step share the better place and the same points; the last two out together is a draw (no bonus).
- Three rounds (host option **Rounds**, 1–5). Most points wins; ties go to more knock-outs, then share the place.

### Phone
- Playing, `gamepad`: joystick `steer`; button **Boost** (`boost` icon, cooldown ring); status strip with the `rotate` icon and 5 pips for spin (one per 20), points as the score, tone `warn` under 30.
- Out, `message`: **Out**, the round place, "Stopped" / "Fell out" / "by Sam", tone bad.
- Round over, `message`: **Round win** with the crown (tone good), **Time up** with the place for the others still spinning at 90 s, or **Draw**.
- Buzz: `hit` when a clash costs 10+ spin, `lose` when out, `win` for the round.

### TV
- One round bowl centred under the score strip: concentric bands of `world-ground` / `world-ground-2`, faint rings and radial ticks in `world-line` (no spiral, so it never reads as a whirlpool), a thick rim in `world-wall` / `world-wall-edge` that flashes `warn` where a top scrapes, `world-void` beyond.
- Each top: a disc in the player's colour with light curved stripes that turn at a speed set by its spin, a `world-shadow` under the tip, the avatar riding on the hub, the name tag last.
- **Spin at a glance:** a ring gauge round every top, filled clockwise from 12 o'clock in the player's colour over a `world-shadow` track; it blinks under 30, the top wobbles round its tip and the stripes visibly slow.
- Clashes throw sparks (`world-item` and both players' colours) and squash the avatars to `hit`; a dash leaves streaks.
- Out: over the rim, the top sails past the edge, shrinking as it falls; stopped, it tips onto its side and fades.
- Score strip: points, dimmed when out. HUD timer to 90 s. Banners: "Sam is out", "Wind down", "Sam wins", "Draw". Music `action`, then `tense` from wind down.
- Library card: two tops clashing in a bowl with sparks, theme colours only.

### Results
- Placements by total points (ties as above). Awards: **Most knock-outs** (count) and **Hardest hit** (most spin taken in one clash), each only when above zero.

### Parts
- Joystick, big button (cooldown), status panel. Sounds: `hit` (clash, louder for harder), `boost`, `bounce` (rim), `fall` (over the rim), `eliminated` (stopped), `round-end`, `win`.
- How-to: "Steer to ram", "Boost to spin up", "Last top spinning wins".

### Tuning (stage px and seconds; all to try on real phones)
- Top radius 36, rider 46, spin ring at 50 px, 8 wide.
- Steer accel 900 px/s² × grip (0.6 + 0.4 × spin/100); steering alone tops out at 420 px/s. Drag 1.2/s.
- Slope pull 0 at the centre to 600 px/s² at the rim. Over the rim when moving out faster than 520 px/s; slower bounces back at 0.5 and costs 5 spin.
- Clash restitution 0.9, plus a 120 px/s sideways spin-off kick. Mass 0.6 + 0.4 × spin/100, ×1.6 while dashing (0.3 s).
- Clash cost: 2 + 0.025 × closing speed (a ram ≈ 12, a dash ≈ 25).
- Boost +15 spin, dash 900 px/s, cooldown 4.5 s. Wobble under 30.
- Drain 1.5/s; 7/s from 60 s; round ends at 90 s at the latest. Knock-out credit window 3 s.

### Joining
- Late joiners watch and join the next game (the platform's rule).
- Kicked: the top pops away at once and the round end is checked; points already earned stay.
- Disconnected: the top keeps spinning with the stick at rest and no boosts, drawn asleep; it still drains and can be knocked out. Back again, the phone gets its current screen (playing or Out).
- Host refresh: a checkpoint at each round start (round, seed, points, knock-outs, hardest hit); the round replays after a fresh countdown.

### Secrets
- None: everything is on the TV.

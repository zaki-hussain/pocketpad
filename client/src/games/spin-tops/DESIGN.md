# Spin Tops — design

Battling tops in a bowl. Spin is your health and the rim is the danger: slow to a stop, or get knocked over the rim, and you're out. Last top spinning wins the round.
Not Bumper Boats: here the middle is the safe place. The bowl slopes gently down to it, so fights crowd the centre and knock-outs happen in the outer half.

### Players
- 2–12. The bowl grows with the count (inner radius 320 px at 2, +8 per player), so 2 is a tight duel and 12 a scrum. It never reaches up under the score strip: from 11 players the strip wraps to two rows, so the bowl sits lower and stops at 378 (the room between the strip and the safe area's bottom). Its place is set once, from the players at the start, and never moves.
- Tops start evenly round a ring at 0.62 of the radius, the order shuffled each round, and drop in with a bounce at GO.
- **A calm start:** after the platform's GO nobody moves for 1 s, while the tops land and the GO card clears (sticks and Boost do nothing, Boost is greyed on the phone). Rounds 2 on have no platform countdown: after the "Round 2" card the tops drop in under a big **Ready** on the bowl, then **GO** (with the countdown sounds) 1.5 s later. The round's clock starts at the fight, not at GO.

### Rules
- **Steer** pushes your top around. Tops drift like on ice; the slope pulls every top back toward the middle.
- **Spin** runs from 100 to 0 and drains slowly all the time. A clash costs both tops spin: each loses 1 plus a share of how fast the other came at it, so the one who rams loses little and the one rammed loses a lot.
- **Fuller spin is heavier:** you knock others further, get knocked less, and steer better. Under 30 your top wobbles and grips badly.
- **Boost** (tap): +15 spin and a dash along the stick, on a cooldown. A dash hits hard. With the stick at rest it only spins you up.
- **The rim** bounces back a top that meets it slowly (scraping off a little spin). Faster than steering alone can go, and you fly over. So only a hit, or your own dash aimed at the rim from close by, takes you out.
- **Out:** spin reaches 0 ("Stopped"), or over the rim ("Fell out"). The last top to hit you in the 3 s before gets the knock-out ("by Sam"), unless it was your own dash that took you over the rim, more than 1 s after that hit: then it is nobody's.
- **Wind down** at 60 s: drain jumps (1.5 → 5 a second), so spin runs out unless you keep boosting. At 90 s the tops still going are placed by spin left, and the most spin takes the round (equal whole-number spin shares).
- **Points** each round: 1 for every top you outlast, 2 more for the last one spinning. Tops out in the same step share the better place and the same points; the last two out together is a draw (no bonus).
- Three rounds (host option **Rounds**, 1–5). Most points wins; ties go to more knock-outs, then share the place.

### Phone
- Playing, `gamepad`: joystick `steer`; button **Boost** (`boost` icon, cooldown ring; greyed until the fight starts); status strip with the `rotate` icon and 5 pips for spin (one per 20), points as the score; under 30 the title **Low** and tone `warn`.
- Out, `message`: **Out**, the round place, "Stopped" / "Fell out" / "by Sam", tone bad.
- Round over, `message`: **Round win** with the crown (tone good), **Time up** with the place for the others still spinning at 90 s, or **Draw**.
- Buzz: `hit` when a clash costs 6+ spin, or for the knock-out, `lose` when out, `win` for the round.

### TV
- One round bowl centred under the score strip: concentric bands of `world-ground` / `world-ground-2`, faint rings and radial ticks in `world-line` (no spiral, so it never reads as a whirlpool), a thick rim in `world-wall` / `world-wall-edge` that flashes `warn` where a top scrapes, `world-void` beyond.
- Each top: a disc in the player's colour with light curved stripes that turn at a speed set by its spin, a `world-shadow` under the tip, the avatar riding on the hub, the name tag last (sized by the tops still spinning: 0.72 in a full twelve, growing to full size by four, easing as tops go out; never up under the score strip).
- **Spin at a glance:** a ring gauge round every top, filled clockwise from 12 o'clock in the player's colour over a `world-shadow` track; it blinks under 30, the top wobbles round its tip and the stripes visibly slow.
- Clashes throw sparks (`world-item` and both players' colours) and squash the avatars to `hit`; a dash leaves streaks.
- Out: over the rim, the top sails past the edge, shrinking as it falls; stopped, it tips onto its side and fades. Its name tag goes with it, so the TV shows who is out.
- Score strip: points, dimmed when out. HUD timer to 90 s. **No HUD banners:** they sit across the top of the bowl, where knock-outs happen. Words are drawn on the bowl's floor instead, under the tops so they never hide one, in the display font with a thick `outline`: **Wind down** (`warn`, 2.6 s), and in the break **Sam wins** (in Sam's colour) or **Draw** (in whichever of `surface`, `on-bg` and `world-item` stands out most from the outline, as do Ready and GO). Music `action`, then `tense` from wind down.
- Library card: two tops clashing in a bowl with sparks, theme colours only.

### Results
- Placements by total points (ties as above). Awards: **Most knock-outs** (count) and **Hardest hit** (most spin taken off a rival in one clash, shown as "-6 spin"), each only when above zero.

### Parts
- Joystick, big button (cooldown), status panel. Sounds: `hit` (clash, louder for harder), `boost`, `bounce` (rim), `fall` (over the rim), `eliminated` (stopped), `round-end`, `win`.
- How-to: "Steer to ram", "Boost to spin up", "Last top spinning wins".

### Tuning (stage px and seconds; all to try on real phones)
Set from simulated rounds (scripted bots), then by eye; numbers in `world.ts` and `host.ts`.
- Top radius 46, rider 52, spin ring at 60 px, 10 wide, with a notch at 12 o'clock.
- Steer accel 700 px/s² × grip (0.6 + 0.4 × spin/100); steering alone tops out at 420 px/s. Drag 1.2/s.
- Slope pull grows with the square of the distance out, to 1300 px/s² at the rim: the middle is nearly flat, and steering outward stalls short of the rim. Over the rim when moving out faster than 650 px/s; slower bounces back at 0.5 and costs 5 spin.
- Clash restitution 1.2 (0.3 for nudges under 80 px/s, which cost nothing), plus a 120 px/s sideways spin-off kick. Mass 0.5 + 0.5 × spin/100, ×2.2 while dashing (0.3 s).
- Clash cost: 1 + 0.007 × how fast the other came at you (a ram ≈ 4, a dash ≈ 6).
- Boost +15 spin, dash 750 px/s (replacing the speed along it), cooldown 4.5 s. Wobble under 30.
- Drain 1.5/s; 5/s from 60 s; round ends at 90 s at the latest. Knock-out credit window 3 s; your own dash over the rim more than 1 s after the hit is nobody's knock-out.
- Calm after the platform's GO 1 s; Ready before our own GO (rounds 2 on) 1.5 s; break between rounds 2.6 s.

### Joining
- Late joiners watch and join the next game (the platform's rule).
- Kicked: the top pops away at once and the round end is checked; points already earned stay.
- Disconnected: the top keeps spinning with the stick at rest and no boosts, drawn asleep; it still drains and can be knocked out. Back again, the phone gets its current screen (playing or Out).
- Host refresh: a checkpoint at each round start and at each round's end (round, seed, points, knock-outs, hardest hit). Mid-round, the round replays from its start after a fresh countdown; in the break, the round just played keeps its points and the next one starts after the countdown; in the last break, straight to the results.

### Secrets
- None: everything is on the TV.

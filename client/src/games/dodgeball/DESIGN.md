# Dodgeball: design

Two teams on a split court. Throw at the other side; press Catch as a ball reaches you to catch it, and the thrower is out.

## Players

- 2–12, in two teams: **Left** (theme token `team-1`) and **Right** (`team-2`). Dealt by seat, alternating, so sizes differ by at most one. Fixed for the match.
- Uneven teams: the smaller team starts every round with one **spare**: the first of them knocked out comes straight back. Drawn as a heart on its bench.
- Balls: clamp(ceil(n / 2) + 1, 3, 6), so 3 for 2–4 players, rising to 6 for 10–12. One court size for every count; the closing walls end small games.

## Rules

- Top-down court split by a centre line nobody crosses. Teams start at their back walls, the balls on the centre line: GO is a rush for them.
- Walk over a loose ball in your half (or on the line) to pick it up. One ball at a time.
- **Throw**: the ball flies the way you last steered, nudged toward the nearest opponent within 18°. Tap for a normal throw, hold for a faster one that is harder to catch. A ball held 6 s throws itself (it blinks for the last 2).
- A thrown ball is **live** until it touches a wall; then it is dead and rolls to a stop, harmless. Live balls pass through teammates and other balls.
- A live ball reaching an opponent, from any side, is **caught** or a **hit** (see Catch timing). Hit: that player goes to their bench and the ball drops dead.
- **Caught**: the thrower is out, the catcher keeps the ball (dropping one already held), and the catcher's first benched teammate comes back.
- **Catch** raises your hands for a moment. A press locks Catch for 2 s, so a mistimed one costs. One press catches one ball.
- Back from the bench: at your own back wall, safe for 1.5 s.
- A team with nobody on court and nobody due back loses the round. From 50 s the back walls step in toward the line. At 90 s more players on court wins; equal is a draw, as is both teams emptying in the same step.
- First to 3 round wins. After 7 rounds, more round wins takes it; still equal, a draw.

## Catch timing

- Presses reach the TV 50–150 ms late and carry no phone time, so the host judges on arrival, generously on both sides of impact. Let *i* be when a live ball first touches a player and *a* when a Catch press arrives: **caught if *a* is from *i* − early to *i* + late.**
- Catching is a timing skill. The window depends on the throw. A tap: early 60 ms, late 180 ms. A full charge: early 40 ms, late 160 ms. In between it slides with the charge.
  - Early side: a press puts the mitts up (60 ms on the TV). A ball touching within its throw's early time of the press is caught at once.
  - Late side: a ball touching someone it doesn't catch sticks to them, squashing, for its late time while a ring closes round them. A press arriving then catches it; otherwise they are out when the ring closes. The late side is longer than the worst lag, so a press on the phone at the moment of impact always counts.
- What always counts, at any lag from 50 to 150 ms: a tap from 110 ms before impact to 30 ms after (140 ms); a full charge from 90 ms before to 10 ms after (100 ms). Only presses outside that band depend on the lag.
- Presses are stamped at the 1/60 s step before they arrive, so the early side gets one step back.
- A press locks Catch for 2 s (the phone draws the ring; the host enforces 1.85 s, so jitter never eats a fair press).
- Timing cue: a live ball due to reach a player draws a ring round them that shrinks onto their outline at impact: from 0.24 s out for a tap, 0.21 s for a full charge. Stepping out of its path clears it.
- Balance, by simulated players on the rules module (reaction ~N(270, 50) ms, lag 50–150 ms): pressing Catch whenever it unlocks without looking catches 10–13% of throws; pressing on seeing the cue ring catches about 82% of taps from 400 px (about 60% at 300 px) and about 55% of full charges from 500 px (about 40% at 400 px, under 10% at 300 px).
- Tested on the rules module with presses delayed 50–150 ms, in fixed steps and seeded jitter, for a tap, a half and a full charge: both ends of each band catch, presses just outside the window do not.

## Phone

- On court, `gamepad`: joystick `move`; **Throw** (`throw` icon, primary, charge 600 ms, disabled with empty hands); **Catch** (`shield` icon, secondary, cooldown 2 s). Status strip: an arrow for your side (`arrow-left` / `arrow-right`) and your team's round wins as pips.
- Out, `message`, tone bad: **Out** "by Sam" when hit, **Caught** "by Sam" when your throw was caught. The last one out on a side sees it for 1.2 s before the round's end screen. Back in: the gamepad returns with a `turn` buzz.
- Round end: **Round win** (crown, good), **Round lost** (bad) or **Draw**.
- How-to card: "Throw at them", "Catch on impact", "Catch: thrower out".

## TV

- The whole court: centre line, each half's back strip in its team colour, a team ring under every avatar.
- Benches outside each back wall: knocked-out players sitting in return order, plus the spare heart.
- Team round wins as team-coloured pips above each half (still to win: hollow rings in `on-bg-soft`); the round timer; the shared score strip with out players dimmed.
- Name tags at 0.72 (about 20 px), on court and on the bench.
- At 11–12 players the score strip can wrap to a second row (two-digit scores); for those games the whole scene is drawn at 0.96 toward the bottom of the stage, so the court stays clear of it.
- Balls in `world-item`; a live ball trails its thrower's team colour; a held ball sits at the holder's side; charging shows an aim arrow.
- Stance: mitts up in the player's colour. Contact: the squash and closing ring, then a catch burst and a "Sam catches" banner, or the avatar (`hit` face) tumbling to the bench.
- Back walls flash `warn` before each step in. Banners: "Closing in", "Left wins", "Right wins", "Draw".
- Sounds: `throw`, `hit`, `eliminated`, `pickup`, `score` (catch), `bounce`, `whoosh` (miss), `jump` (back in), `tick` (last 10 s), `round-end`, `win`.

## Results

- The winning team shares first, the other second; a drawn match puts everyone first.
- Awards: Most hits, Most catches (only when above zero).

## Parts

Joystick, big button (two), status panel.

## Tuning

- Court 1260 × 770 px; avatar 72 px; ball radius 16 px. Run 380 px/s, ×0.45 in a stance.
- Throw 950 px/s on a tap, up to 1500 px/s at full charge; aim nudge 18°; hold limit 6 s; dead balls slow at 1400 px/s².
- Catch: early 60 / 40 ms and late 180 / 160 ms (tap / full charge), press lock 2000 ms (host 1850 ms), cue ring from 0.24 / 0.21 s out.
- Back in 1.2 s after the catch, safe 1.5 s. Round 90 s; walls step in from 50 s, every 8 s, 70 px a side, 4 steps.

## Joining

- Late joiners watch and play the next game.
- Kicked: off the court or bench at once, a held ball drops. At the next round, if teams differ by two or more, the bigger team's last seat moves across (their arrow flips) and the spare is worked out again; a mover is placed with the team they finish on.
- Disconnected: stands still, asleep, and can still be hit; never picks up a ball; a held ball drops after 3 s, out of their reach (toward the middle of their half when a wall or the line is behind them). Back as they were.
- Host refresh: the round replays from its start after a fresh countdown. In the break between rounds it goes on to the next round, or straight to the results once the match is decided (checkpoint, saved as each round starts and ends: round, teams, round wins, hits, catches).

## Secrets

None: everything is on the TV.

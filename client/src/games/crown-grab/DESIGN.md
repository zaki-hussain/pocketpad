# Crown Grab: design

Category `battle`. Card: "Keep the crown the longest". How to play: "Hold the crown to score", "Shove the holder to steal", "Most crown time wins". Music `action`. No host options.

- **Players:** 2–12, in one shared courtyard. The rules stay the same at every count. Only the holder's grace (see Rules) grows with the count, so a crowd of 11 cannot strip a new holder the instant they take the crown.
- **Rules:**
  - Three rounds of 60 s, each in a new courtyard (see TV). Crown time adds up across the rounds.
  - At GO the crown sits on a cushion in the middle. Players start evenly spaced on a circle around it, all the same distance away, so the first grab is a fair race.
  - **Holding:** the holder gets 1 point per second of crown time, from the moment the crown is taken, the grace period included. Points are a plain count of crown time: nothing ever counts double.
  - **Taking:** touching a loose crown takes it. A **Shove** is a short lunge in the direction you face. A shove that lands on the holder takes the crown at once. Bumping into the holder without a shove takes nothing. Bodies push apart softly.
  - **The crown is solid:** nobody can stand under it, so it never sits over another player's face. A shove that reaches the crown reaches its holder.
  - **Grace:** a new holder cannot be robbed for a while (1 s with 2 players, up to 2 s with 12). During it they also run faster (x1.3 on their speed), to break out of the pack. The crown sparkles until the grace runs out.
  - **Heavy crown:** the holder runs at 95% of normal speed. The crown grows heavier the longer one person keeps it, down to 80% after 10 s. It goes back to normal weight when it changes hands, so a long hold always ends up catchable.
  - **Shoves on anyone else:** a shove knocks the other player back and dazes them for 0.5 s. A robbed holder is knocked further back and dazed for 0.8 s. Dazed players cannot move or shove (their Shove button is off). A shove stops at the first body it reaches.
  - **The holder can shove too,** to clear chasers away. If the holder and a chaser shove into each other in the same moment, it is a clash: both bounce back, the crown stays put and nobody is dazed.
  - If two chasers' shoves land in the same step, the one closer to the holder takes the crown.
  - **Leader's crown (catch-up):** the leader is whoever has the most crown time overall, at least 3 s ahead of everyone else. When the leader holds the crown, it starts at its heaviest (80% speed), and their grace is halved.
  - **Final stretch:** in the last 20 s of round 3, the leader's penalties grow: 70% speed and a quarter of the grace. A holder behind the top score gets a longer grace instead, growing with the gap: up to 2.5 times as long at 5 s behind or more. The music turns `tense`. Trailing players get their late chance by catching the leader and keeping the crown longer, never by bonus points.
  - **Winning:** most points after round 3. Equal points: more steals goes first. Still equal: they share the place.
- **Phone:** the `gamepad` template.
  - Left: the joystick.
  - Right: one button, **Shove** (`push` icon, 1.2 s cooldown ring).
  - Shove is off while you are dazed, so a press never spends the cooldown for nothing.
  - Status strip: your points and your place (no place while everyone is level). While you hold the crown: the `crown` icon, in the `good` tone.
  - Buzz: `turn` when you take the crown, `hit` when you are shoved or robbed, `win` to the sole leader when a round ends (nobody, if the lead is shared).
  - Between rounds: a `message` screen with your place and points, and the `crown` icon if you lead alone.
- **TV:** the whole courtyard on one screen, inside the safe area, below the score strip.
  - The floor (a different pattern each round) has a low wall around it, which glows gold in the final stretch.
  - Each round has its own layout, mirrored both ways, with the middle and the start circle always clear: round 1 *Hall* (six round pillars), round 2 *Garden* (four bushy hedges with lanes between them), round 3 *Court* (four planters and two posts). Every corner of the floor is walled off a little, so no crown, tag or streak ever reaches under the HUD's round clock in the top-right corner; all four corners match, so every layout stays mirrored.
  - The crown sits on the holder's head, over any hat, and bobs. It has a band in the holder's colour, keylined, so it reads on any floor and says whose it is. The holder is drawn over everyone else. A soft spotlight sits under the holder. The bigger the crown, the slower its holder: it grows as it gets heavier.
  - The leader's crown is big from the start, with a gold glow and a ring of gold rays behind it. In the final stretch it grows bigger still, and its rays pulse. There is no text for any of this.
  - While the grace lasts, a draining ring circles the holder. A trailing holder's longer grace in the final stretch shows as a wider ring with more sparkles.
  - A steal sends the crown flying from the old holder to the new one (a short arc), with a burst of stars. The robbed player shows the `hit` face, with stars circling while they are dazed.
  - A shove stretches the avatar forward, with short streaks behind it in the shover's colour, keylined.
  - Name tags sit under the feet: 0.9 size up to 6 players, 0.8 above (never under 0.72, about 20 px). At the bottom wall they lift over the feet, to stay inside the TV-safe area.
  - At a glance: the crown shows who holds it, the crown's size shows how long they have held it, the score strip shows everyone's points, and the HUD timer counts down the round.
  - Sounds: `whoosh` (soft, a shove starts), `push` (a shove lands), `hit` (the holder is robbed), `pickup` in the taker's note (crown taken), `bounce` (a clash, or a shove off the grace), `fall` (the crown drops), `tick` (last 5 s), `boost` (the final stretch starts), `round-end`.
  - Round end: a `Time` banner, then a `Round 2` card, with the leader's name under it.
- **Results:** placed by points (ties as in Rules). Awards: **Most steals** (the count) and **Longest reign** (the longest single hold, in seconds). Each is given only when its value is above zero.
- **Parts:** joystick, big button, status panel.

**Tuning** (starting values; all set by eye until someone plays on real phones):

| What | Start |
|------|-------|
| Run speed / body radius / avatar size | 320 px/s / 28 px / 60 px |
| Shove lunge | 0.15 s at 1000 px/s (about 150 px), 1.2 s cooldown, 10 px extra reach |
| Knock-back / daze | 90 px and 0.5 s; for a robbed holder 140 px and 0.8 s |
| Grace | 1000 + 100 × (players − 2) ms, with speed x1.3 |
| Holder speed | 95%, falling by 1.5% a second of holding, down to 80% |
| Leader | at least 3 s ahead: 80% speed, half grace; in the final stretch, 70% and a quarter |
| Rounds / final stretch | 3 × 60 s / the last 20 s of round 3 |
| Final stretch, trailing holder | grace up to x2.5, at 5 s behind the top score or more |
| Crown | 54 px wide (up to x1.6 as it grows heavy), its base 31 px above the holder's centre; solid circle of 30 px radius, 50 px above the holder's centre |
| Walled-off corners | 140 × 72 px each (the clock covers about x ≥ 1676, y ≤ 200 of the stage) |
| Start circle / crown dropped by a sleeper | 300 px radius / 70 px away |

**Joining:**

- Late joiners wait as spectators (the platform's waiting screen) and join from the next game.
- A disconnected player idles, drawn asleep, and can still be pushed around. If they hold the crown, it drops loose 70 px away, so a sleeper never scores. They come back with the same points and their controller.
- A kicked player leaves the courtyard and the strip at once. A crown they held drops loose where they stood.
- A host refresh replays the current round from its start, with points, steals and longest reign as they were when the round began. There is a checkpoint at every round start: `{ round, points, steals, longest }`, and one at every round end for the next round, so a refresh in the break goes on to the next round (after round 3, to the results).

**Secrets:** none. Everything happens on the TV.

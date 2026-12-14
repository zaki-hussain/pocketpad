# Crack Up: design

A floor of slabs over a drop. A tile cracks the moment anyone steps on it and breaks the next time anyone
steps on it, so the floor wears away as people move. Shove rivals onto the cracks; last one standing wins.

**Not Crumble Floor.** Nothing falls on a timer and no trail vanishes behind you. Every tile anyone has
walked on stays up, cracked, as a trap for everyone, you included. Holes open only when someone steps on a
crack. The floor is shared, and reading the cracks (and herding rivals onto them) is the skill.

## Players

- 2 to 12. The floor grows with the count: 11×7 tiles for 2–3, 15×9 for 4–6, 18×10 for 7–9, 21×11 for 10–12 (about 20 to 35 tiles each).
- 2–3 is a duel of routes and feints on a roomy floor. 10–12 is a crowd that wears the floor out in seconds; most falls come from shoves and bumps.

## Rules

- Free movement with the stick, top-down. Players are solid and bump each other.
- You stand on the tile under your feet (your centre). Moving onto a whole tile cracks it. Moving onto a cracked tile breaks it: it drops away with everyone on it. Walking into a hole or off the floor is a fall too.
- At GO each spawn tile cracks under its player, so the tile you stand on is always cracked and you can never step back.
- **Shove** pushes everyone in front of you within reach, on a short cooldown. They slide about a tile and a half and cannot steer for a moment; every tile they slide onto counts as a step (whole cracks, cracked breaks). The shover stays put.
- A fall within 2.5 s of a shove is the shover's knock-out.
- **Edges crack**: at 40 s the outer ring of tiles cracks; 5 s later it breaks and the next ring cracks, and so on inward until nothing is left (70 s at most). A ring pulses before it breaks.
- Last one standing wins the round. Players who fall in the same step share a place; if the last ones fall together, the round is a draw.
- Points each round: +1 for every rival who falls while you stand, +1 for each knock-out, +2 for the round win.
- Three rounds (host option **Rounds**, 1–5). A fresh floor each round, mirrored for fairness; from round 2 it starts with a few holes and pre-cracked tiles. Spawns are spread evenly round the floor, shuffled each round.
- Most points after the last round wins; ties go to knock-outs, then share the place.
- How-to bullets: **Each step cracks a tile**, **Cracked tiles break**, **Shove, stay up**.

## Phone

- `gamepad`: joystick `move`; **Shove** button (`push` icon, cooldown ring); status strip with the player's points.
- Out: `message`, title **Out**, place this round, points, tone bad, and a word on why: **by Sam**, **Crack**, **Hole** or **Edge**.
- Round win: crown and **Round win**. Draw: **Draw**.

## TV

- The whole floor under the score strip (points; fallen players dimmed). The HUD timer counts down to the edges cracking, then a banner **Edges crack**.
- Three tile states told apart by shape and height, not colour alone, so they read under every theme:
  - Whole: one raised slab, `world-ground` top on a `world-wall-edge` lip.
  - Cracked: sits lower with no lip, split into three or four shards with bold jagged `world-void` gaps; `world-ground-2` top.
  - Broken: gone, `world-void`. Breaking: the shards drop, shrink and spin away (0.4 s).
  - The ring about to break pulses a `bad` outline for its last 1.5 s.
- Avatars stand on their tile with a shadow, a small pointer in their colour for the shove direction, and a thin ring at the feet that refills with the shove. Name tags last.
- A shove puffs in front of the shover; the shoved avatar squashes with the `hit` face. A fall shrinks and spins the avatar into the hole.

## Results

- Placements by total points, ties broken by knock-outs, then shared.
- Awards, only when earned: **Most shoves** (knock-outs), **Heavy feet** (most tiles cracked).

## Parts

Joystick, button, status. Sounds: `tap` (quiet, in the player's note) per crack, so walking plays a little tune; `push`, `hit`, `crumble`, `fall`, `eliminated`, `round-end`, `win`.

## Tuning

| What | Start |
|---|---|
| Tile | fits the safe area under the strip, 96 px at most (78 px at 21×11) |
| Avatar | 54 px; body radius 0.3 tile |
| Step-in margin | feet 0.1 tile past a border before the next tile counts, so a nudge on a border never flickers |
| Walk | 2.6 tiles/s, grip 14/s (crisp, a touch of slide) |
| Shove | reach 1.35 tiles, arc ±55°, slide 1.5 tiles, no steering 300 ms, cooldown 900 ms |
| Knock-out credit | 2.5 s |
| Edges | from 40 s, a ring every 5 s, pulse 1.5 s |
| Floor from round 2 | about 6% pre-cracked, 4% holes |
| Fall | 700 ms |

## Joining

- Late joiners wait on the platform's waiting screen and play from the next game.
- Kicked: gone at once, avatar and all; the tiles stay as they are; the round end is checked.
- Disconnected: stands still, drawn asleep, can still be shoved or caught by the edges. Back: the same controller, play on.
- Host refresh: a checkpoint at every round start (round, seed, points, knock-outs, tiles cracked); the round replays on the same floor with scores kept.

## Secrets

None.

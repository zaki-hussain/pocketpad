# Crack Up: design

A floor of slabs over a drop. A tile cracks the moment anyone steps on it and breaks the next time anyone
steps on it, so the floor wears away as people move. Shove rivals onto the cracks; last one standing wins.

**Not Crumble Floor.** Nothing falls on a timer and no trail vanishes behind you. Every tile anyone has
walked on stays up, cracked, as a trap for everyone, you included. Holes open only when someone steps on a
crack. The floor is shared, and reading the cracks (and herding rivals onto them) is the skill. The end
is quakes, not a closing edge: holes open all over the floor at once, and only those who keep moving last.

## Players

- 2 to 12. The floor grows with the count: 11×7 tiles for 2–3, 15×9 for 4–6, 18×10 for 7–9, 21×11 for 10–12 (about 20 to 35 tiles each).
- 2–3 is a duel of routes and feints on a roomy floor. 10–12 is a crowd that wears the floor out in seconds; most falls come from shoves and bumps.

## Rules

- Free movement with the stick, top-down. Players are solid and bump each other.
- You stand on the tile under your feet (your centre). Moving onto a whole tile cracks it. Moving onto a cracked tile breaks it: it drops away with everyone on it. Walking into a hole or off the floor is a fall too.
- At GO each spawn tile cracks under its player, so the tile you stand on is always cracked and you can never step back.
- **Shove** pushes everyone in front of you within reach, on a short cooldown. They slide about a tile and a half and cannot steer for a moment; every tile they slide onto counts as a step (whole cracks, cracked breaks). The shover stays put.
- A fall within 2.5 s of a shove is the shover's knock-out.
- **Quake**: from 40 s, one every 7 s, after the floor shudders for 1.5 s. Each quake, in order:
  1. breaks every cracked tile nobody stands on;
  2. from the third quake, also breaks the cracked tile under each player, unless they stepped onto it during the shudder (a fresh crack), so standing still never lasts;
  3. cracks a seeded, mirrored scatter of the whole tiles left: 10%, 20%, 35%, 50%, 70%, then all of them.
- After the sixth quake no whole tile is left, so the seventh (82 s) breaks the rest: every round ends by about 85 s, at every size. Idle players all fall at the third quake (54 s).
- Last one standing wins the round. Players who fall in the same step share a place; if the last ones fall together, the round is a draw.
- Points each round: +1 for every rival who falls while you stand, +1 for each knock-out, +2 for the round win.
- Three rounds (host option **Rounds**, 1–5). A fresh floor each round, mirrored for fairness; from round 2 it starts with a few holes and pre-cracked tiles. Spawns are spread evenly round the floor, shuffled each round.
- Most points after the last round wins; ties go to knock-outs, then share the place.
- How-to bullets: **Each step cracks a tile**, **Cracked tiles break**, **Shove, stay up**.

## Phone

- `gamepad`: joystick `move`; **Shove** button (`push` icon, cooldown ring); status strip with the player's points.
- Out: `message`, title **Out**, place this round, points, tone bad, and a word on why: **by Sam**, **Crack**, **Hole** or **Quake**.
- Round win: crown and **Round win**. Draw: **Draw**.
- A shudder buzzes every phone whose tile is about to break.

## TV

- The whole floor under the score strip (points; fallen players dimmed). The HUD timer counts down to the next quake. Banner **Quake** as each shudder starts.
- Three tile states told apart by shape and height, not colour alone, so they read under every theme:
  - Whole: one raised slab, `world-ground` top on a `world-wall-edge` lip.
  - Cracked: sits lower with no lip, split into three or four shards with bold jagged `world-void` gaps; `world-ground-2` top.
  - Broken: gone, `world-void`. Breaking: the shards drop, shrink and spin away (0.4 s).
  - Shudder: every tile jitters, harder towards the quake. Tiles the quake will break pulse a `bad` outline (it follows the players live, so stepping off yours clears it); whole tiles it will crack show hairlines.
  - Quake: the floor jolts, the doomed tiles drop together, the new cracks snap open.
- Avatars stand on their tile with a shadow, a small pointer in their colour for the shove direction, and a thin ring at the feet that refills with the shove. Name tags last.
- A shove puffs in front of the shover; the shoved avatar squashes with the `hit` face. A fall shrinks and spins the avatar into the hole.

## Results

- Placements by total points, ties broken by knock-outs, then shared.
- Awards, only when earned: **Most shoves** (knock-outs), **Heavy feet** (most tiles cracked).

## Parts

Joystick, button, status. Sounds: `tap` (quiet, in the player's note) per crack, so walking plays a little tune; `tick` in the shudder; `explode` and `crumble` for a quake; `push`, `hit`, `fall`, `eliminated`, `round-end`, `win`.

## Tuning

| What | Start |
|---|---|
| Tile | fits the safe area under the strip, 96 px at most (72 px at 21×11, set lower for the second row of scores) |
| Avatar | drawn 0.74 tile across; body radius 0.3 tile |
| Step-in margin | feet 0.1 tile past a border before the next tile counts, so a nudge on a border never flickers |
| Walk | 2.6 tiles/s, grip 14/s (crisp, a touch of slide) |
| Shove | reach 1.35 tiles, arc ±55°; slide starts at 7 tiles/s, slowing 15 tiles/s² (about 1.6 tiles); no steering 350 ms; cooldown 900 ms |
| Knock-out credit | 2.5 s |
| Quakes | from 40 s, every 7 s, shudder 1.5 s; under players from the 3rd; scatter 10, 20, 35, 50, 70, 100% |
| Floor from round 2 | about 6% pre-cracked, 4% holes |
| Fall | 700 ms |

## Joining

- Late joiners wait on the platform's waiting screen and play from the next game.
- Kicked: gone at once, avatar and all; the tiles stay as they are; the round end is checked.
- Disconnected: stands still, drawn asleep, can still be shoved or caught by a quake. Back: the same controller, play on.
- Host refresh: a checkpoint at every round start (round, seed, points, knock-outs, tiles cracked); the round replays from the same seed with scores kept (on a floor sized for who is still there).

## Secrets

None.

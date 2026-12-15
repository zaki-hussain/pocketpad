# Crack Up: design

A floor of slabs over a drop. A tile cracks the moment anyone steps on it. Step onto a crack and it gives
way a beat later under whoever is still on it: keep moving and you get across, and it stays cracked; stop on
it, get shoved onto it, or get bumped there, and you go down with it. Shove rivals onto the cracks; last one
standing wins.

**Not Crumble Floor.** Nothing falls on a timer and no trail vanishes behind you: walking never makes a
hole. The first step only cracks a tile, and a crack stays up for good unless someone is on it when it
gives way, so you can stand on your own crack and run over anyone's. A crack is never a hole in disguise:
it is stopping on it that drops you. Holes open only under a fall, and in quakes. The floor is shared, and
reading the cracks (and herding rivals onto them, or bumping into them there) is the skill. The end is
quakes, not a closing edge: holes open all over the floor at once, and only those who keep moving last.

## Players

- 2 to 12. The floor grows with the count: 11×7 tiles for 2–3, 15×9 for 4–6, 18×10 for 7–9, 21×11 for 10–12 (about 20 to 35 tiles each).
- 2–3 is a duel of routes and feints on a roomy floor. 10–12 is a crowd that cracks the whole floor in seconds; most falls come from shoves and bumps.

## Rules

- Free movement with the stick, top-down. Players are solid and bump each other.
- You stand on the tile under your feet (your centre). Moving onto a whole tile cracks it, and you can stand on it. Moving onto a cracked tile makes it **give way** 0.6 s later: if anyone is still on it then, it breaks and drops them; if nobody is, it settles back, still cracked. Each new step onto it starts the beat again. Crossing a tile at a walk takes 0.35 s straight and 0.5 s corner to corner, so anyone who keeps moving gets over. Walking into a hole or off the floor is a fall too.
- **Bump**: walking into another player shakes both your tiles, and both start to give way. Whoever stays put goes down.
- At GO each spawn tile cracks under its player, so the tile you stand on is always cracked: you can stand there, but stepping back onto it later starts it giving.
- **Shove** pushes everyone in front of you within reach, on a short cooldown. They slide about a tile and a half and cannot steer for a moment; every tile they slide onto counts as a step (whole cracks, cracked starts to give). A slide can carry them over a crack, but if it ends on one they cannot steer off it in time. The shover stays put.
- A fall within 2.5 s of a shove is the shover's knock-out. Otherwise a fall from a tile someone else set giving under you is theirs: the one who stepped onto it, or who walked into you (or whoever shoved them).
- **Quake**: from 40 s, one every 7 s, after the floor shudders for 1.5 s. Each quake, in order:
  1. breaks every cracked tile nobody stands on;
  2. from the third quake, also breaks the cracked tile under each player, unless they stepped onto it during the shudder (a fresh crack), so standing still never lasts;
  3. cracks a seeded, mirrored scatter of the whole tiles left: 10%, 20%, 35%, 50%, 70%, then all of them.
- After the sixth quake no whole tile is left, so the seventh (82 s) breaks the rest: every round ends by about 85 s, at every size. Idle players all fall at the third quake (54 s).
- Last one standing wins the round. Players who fall in the same step share a place; if the last ones fall together, the round is a draw.
- Points each round: +1 for every rival who falls while you stand, +1 for each knock-out, +2 for the round win.
- Three rounds (host option **Rounds**, 1–5). A fresh floor each round, mirrored for fairness; from round 2 it starts with a few holes and pre-cracked tiles. Spawns are spread evenly round the floor, shuffled each round.
- Most points after the last round wins; ties go to knock-outs, then share the place.
- How-to bullets: **Each step cracks a tile**, **Cracks give way**, **Shove, stay up**.

## Phone

- `gamepad`: joystick `move`; **Shove** button (`push` icon, cooldown ring); status strip with the player's points.
- Out: `message`, title **Out**, place this round, points, tone bad, and a word on why: **by Sam**, **Crack**, **Hole** or **Quake**.
- Round win: crown and **Round win**. Draw: **Draw**.
- A light buzz when the tile under you starts to give way. From the third quake, a shudder buzzes every phone.

## TV

- The whole floor under the score strip (points; fallen players dimmed), as big as fits: 120 px tiles at 2–3 players, down to 72 px at 10–12. The HUD timer counts down to the next quake. Banner **Quake** once a game, as the first quake strikes; no banner while the floor shudders (it would hide the top rows just as players read them) and none for a fall.
- Three tile states told apart by shape and height, not colour alone, so they read under every theme:
  - Whole: one raised slab, `world-ground` top on a `world-wall-edge` lip.
  - Cracked: sits lower with no lip, `world-ground-2` top, outlined and split into three or four shards by bold jagged lines, both in `ink` (it stands out from the ground in every theme).
  - Giving way: sags, shrinks, darkens and shakes, harder towards the break, its cracks thickening (0.6 s); with nobody left on it, it settles back to cracked.
  - Broken: gone, `world-void`. Breaking: the shards drop, shrink and spin away (0.4 s).
  - Shudder: every tile jitters, harder towards the quake. Tiles the quake will break pulse a `bad` outline (it follows the players live, so stepping off yours clears it); whole tiles it will crack show hairlines.
  - Quake: the floor jolts, the doomed tiles drop together, the new cracks snap open.
- Avatars stand on their tile with a shadow, a small pointer in their colour for the shove direction, and a thin ring at the feet that refills with the shove. Name tags last.
- A shove puffs in front of the shover; the shoved avatar squashes with the `hit` face. A fall shrinks and spins the avatar into the hole.

## Results

- Placements by total points, ties broken by knock-outs, then shared.
- Awards, only when earned: **Most shoves** (knock-outs), **Heavy feet** (most tiles cracked).

## Parts

Joystick, button, status. Sounds: `tap` (quiet, in the player's note) per crack, so walking plays a little tune; `crumble` (quiet) as a crack starts to give way, and with a fall; `tick` in the shudder; `explode` and `crumble` for a quake; `push`, `hit`, `fall`, `round-end`.

## Tuning

| What | Start |
|---|---|
| Tile | fits the safe area under the strip, 128 px at most: 120 px at 11×7, 93 at 15×9, 84 at 18×10, 72 at 21×11 (set lower for the second row of scores) |
| Avatar | drawn 0.74 tile across; body radius 0.3 tile; name tag scale tile/100 px, 0.72 (20 px) to 1 |
| Step-in margin | feet 0.1 tile past a border before the next tile counts, so a nudge on a border never flickers |
| Walk | 2.6 tiles/s, grip 14/s (crisp, a touch of slide) |
| Give way | 600 ms after the last step onto a crack, or a bump; breaks only with someone on it |
| Shove | reach 1.35 tiles, arc ±55°; slide starts at 7 tiles/s, slowing 15 tiles/s² (about 1.6 tiles); no steering 450 ms (the whole slide), or until a crack it ends on gives way; cooldown 900 ms |
| Knock-out credit | 2.5 s |
| Quakes | from 40 s, every 7 s, shudder 1.5 s; under players from the 3rd; scatter 10, 20, 35, 50, 70, 100% |
| Floor from round 2 | about 6% pre-cracked, 4% holes |
| Fall | 700 ms |

## Joining

- Late joiners wait on the platform's waiting screen and play from the next game.
- Kicked: gone at once, avatar and all; the tiles stay as they are; the round end is checked.
- Disconnected: stands still, drawn asleep, can still be shoved, bumped or caught by a quake. Back: the same controller, play on.
- Host refresh: a checkpoint at every round start (round, seed, points, knock-outs, tiles cracked); the round replays from the same seed with scores kept (on a floor sized for who is still there). Another at every round end saves the next round and its seed, so a refresh in the break goes on to the next round, and one after the last round goes straight to the results.

## Secrets

None.

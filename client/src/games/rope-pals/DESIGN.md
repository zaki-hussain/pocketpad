# Rope Pals: design

Tied together, climb together. Puzzle (working together), side view on `_platform-kit`, 2–12 players, about 10 minutes.

- **Players:** 2–12, tied into crews of 2 to 4.
  - Crews: as few as possible, sizes as even as possible, shuffled from the seats at the start and kept all game. 2–4 players make one crew; 5–8 make two (5 = 3+2, 7 = 4+3); 9–12 make three (10 = 4+3+3, 12 = 4+4+4). Points are kept per player, so crews can re-form after a kick (Joining).
  - One crew climbs together against the clock. Two or three crews each climb their own copy of the same level at once, side by side on the TV: a race.
- **Rules:**
  - *The rope* is a chain in crew order, each player tied to the next: 2 = A–B, 3 = A–B–C, 4 = A–B–C–D. The ends are free and middle players hold two ropes; never a loop. Each link is a bungee of a fixed length: slack and sagging under 3 tiles, stretching to a hard stop at 4. It only pulls. Nobody climbs it or lets it out: getting up is swinging.
  - *Stick:* walk; push up to hop (on the ground) or to pull up over a rock lip (holding one). Hanging on a taut rope, left and right pump the swing: a full push with the swing's motion, a third of one against it, so even a stick held one way builds a swing. A swing never loops over the top (pumping stops adding once it would carry you 1.5 above whoever holds you).
  - *Grab (hold):* hold on to any rock or peg you touch, or brace on the ground. While held you are an anchor: pinned, and no rope can move you. Holding Grab in the air catches the next thing you touch, including a plank or rock top a swing carries you up over (you land on it, braced). Letting go with the stick pushed pushes off that way.
  - *Hauled up:* rising (or at the top of a swing) to between 0.2 and 1.2 below a rope neighbour who stands on something, you are pulled up beside them. A swing up level with them does it, and so does a hop from a plank just under them. A fall past them is caught by the rope instead.
  - Rock can be held; slick tiles (shiny stripes) cannot; pegs hang in the air; brittle pegs drop 6 s after being grabbed and come back 5 s later. A fall is caught by whoever is holding. Walking can't lift a teammate: they swing up, or hop, to be hauled.
  - A level is a tall climb. A crew is up when every awake member is in the summit zone, so nobody tops out alone. Touching the spikes at the bottom sends the whole crew back to its last camp.
  - *Camps:* a flag on a ledge, lit when the whole crew has climbed past it.
  - *Reset:* hold Reset (1 s) to vote. A majority of the crew's awake members (at least 2, unless only one is awake) within 8 s sends the crew back to its last camp, or to the start.
  - Each level has 120 s. Once the first crew is up, the others get 30 s more at most. Level points: first crew up 3, second 2, third 1, not up 0; crews up in the same step share the higher.
  - Six levels (host option **Levels**, 3–6). Most points wins; a tie goes to the lower total climb time (not up counts as 120 s), then is shared.
- **Phone:** `gamepad`.
  - Joystick `move`; **Grab** (primary, `lock` icon for now); **Reset** (secondary, `undo` icon, 1 s hold, pips show the votes). Status strip: points, pips for the level reached.
  - Up: message, `crown` (first) or `check`, **Top**, the crew's place this level, tone good; a lone crew gets `star` and its stars as pips instead of a place. Out of time: `clock`, **Time**, warn. Between levels: **Level 3**, busy. Left without a crew: `zzz`, **Wait**, busy.
- **TV:**
  - One column per copy, showing the level's full width and scrolling up with its crew (the camera frames the crew's lowest and highest member). Every layout clears the score strip however many rows it wraps to (the kit's `playArea`). 1 copy: a 12-tile column at 72 px, centred (clear of the clock), scenery either side. 2 or 3 copies reach the right side, so they start under the clock (y 210; y 218 at 11 or 12 players, when the strip wraps to two rows), and stop short of the race bar: 2 are two columns at about 67 px a tile; 3 are three columns at 55 px a tile (about 9.5 tiles across, following the crew sideways too), so every avatar is drawn at least 56 px tall (the camera zooms in rather than shrinking players). Four copies never happen (12 players = 3 crews of 4); if they did, four columns.
  - Ropes sag when slack, thin out when stretched, and flash `warn` at the stop. A holding player shows a small fist on the hold; hangers lean along their rope; faces go `hit` in a fall, `cheer` at the top, `asleep` when away.
  - At a glance: a race bar down the right edge, below the clock (a lane per copy with its members' faces climbing it, its number underneath, camps as ticks, green once up; the summit flag on top), the level timer, the score strip (players sitting a level out without a crew dimmed), a crew number over each column, reset votes as pips over the column, lit camp flags. Name tags over the avatars, their text at least 20 px; none over a crew that is up, which huddles at the summit. Once a level ends its copies stand still until the next.
  - Sound: `jump` hop, pull-up or haul (a haul also buzzes the hauled phone), `tap` grab (own note), `bounce` at the stop, `hit` fall caught, `chime` camp, `goal` up, `crumble` brittle peg, `fall` pit, `whoosh` reset. Music `chill`, `tense` in the last 30 s.
- **Results:** placed by points, then total time; a crew's members share its place. One crew: everyone shares first, and the score strip and the phones (Top, Time) show the crew's stars (3 at the level's par time, 2 within 1.5×, 1 up). Awards, only when earned: **Safe hands** (most falls caught), **Top anchor** (most seconds holding a hanging teammate), **High flyer** (most metres swung on a rope).
- **Parts:** joystick, button (Grab, Reset), status. How-to: "Hold Grab to anchor", "Swing high, Grab to land", "Everyone to the top".

**Tuning** (1 tile = 1 m; starting values)
- Gravity 28 m/s², walk 5 m/s, hop 1.5 m, push-off 5 m/s, air control 6 m/s², speed cap 20 m/s.
- Link rest 3 m, fixed (only a rope re-tied longer after a kick shrinks back to it, at 1 m/s); stiffness 0.03 (about 0.4 m of stretch under one player) to a hard stop at 4 m; 10 link passes per step.
- Pump 15 m/s² while hanging taut (0.35 of it against the swing's motion), pushing everyone hanging free below you too, so a dangling chain swings as one. Pumping with the swing reaches the anchor's level in about 2.5 s (two swings); holding the stick one way, about 3.5 s. Ceiling 1.5 m above the anchor.
- Haul: 0.2–1.2 m below a standing neighbour, rising or falling under 2 m/s; pulled up beside them over 0.26 s.
- Grab reach 0.35 m past the body; a plank or rock top up to 0.6 m under the feet (not in the first 0.15 s of a hop, so a hop with Grab held still reaches a peg). Asleep players weigh half.
- Level 120 s, hurry 30 s; reset hold 1 s, window 8 s; brittle peg 6 s, back after 5 s.

**Joining**
- Late joiners wait for the next game.
- Disconnected: asleep, lets go, hangs limp at half weight; not needed at the summit or in a vote. Back: carries on from wherever the body is.
- Kicked: gone at once, and the chain closes the gap (A–B–C loses B: A–C tied). A player left alone waits; at the next level crews re-form from who is left. A crew with nobody awake runs out of time.
- Host refresh: checkpoint at every level start, every lit camp, every crew up and every 10 s (level, points, times, award counts, crews, each crew's camp, the clock and the time into the level, so climb times stay right in the hurry). The level resumes with each crew at its last camp and the clock about where it was; every copy keeps its number and its place, even one a kick emptied, until the next level. A level's end is saved as the start of the next, so a refresh in the break goes on to it (or to the results). A level that starts fresh deals anyone left waiting back into crews.

**Secrets:** none.

**Kit use**
- Tiles and collisions, gravity and hop, the level format (rock, slick, spikes; markers for spawns, pegs, brittle pegs, camps, summit, hook track), tile drawing from theme tokens, moving platforms (the cable hooks; no vertical lifts, which would crush a rider against a taut rope).
- One world per copy, each drawn into its own viewport by the kit's camera (vertical follow).
- Rope constraints, needed from the kit: links between bodies with a rest length (fixed, except a re-tied rope shrinking back), soft stretch to a hard stop, pull only, pinned bodies and per-body weight, solved in substeps so four players pulling against each other stay steady and never jitter or explode. A moving hold drags a fixed anchor off; two fixed anchors are never forced apart. Ropes don't collide with tiles; they are drawn over the tiles and behind the players, so they stay clear.
- On top, in `rope-pals/`: grip and brace (pinning), pumping, catching planks, hauling, pulling up over lips, camps, reset votes, brittle pegs, crews, the race layout and race bar, rope drawing (unless the kit draws ropes), scoring.

**Levels** (12 tiles wide, 20–28 tall; each solved in the tests by a scripted crew of 2 and of 4)
- Every level is a stack of one swing stage, the only shape the swing physics proved reliable for (a floor or wall inside the swing cuts it short):
  - The crew stands on a 3-wide one-way plank, spread evenly along it (nobody starts behind a teammate); a peg hangs 2.5 above its middle. One hops into it and holds.
  - Another steps off and swings from them, pumping, up through the next plank (2 rows higher, its near end 2.5 across), and catches it with Grab (or lands on it) and braces.
  - The holder lets go, level with the swinger, and is hauled up beside them; the rest hop from the plank below and are hauled up by their neighbour. After a hook, the crew dangles below the rider and pumps up to be hauled.
  - Planks alternate between columns 2–4 and 6–8. Nothing solid comes within 3.5 of a peg; spikes lie 13 rows below the first hold, out of reach of a crew of four dangling.
1. Foothill: two swings to the top.
2. Big Step: three swings beside a slick cliff, a camp after the first.
3. Peg Ladder: five swings, a camp after the second.
4. Cable Car: ride a hook on a wire over to the first plank, crew dangling below, then three swings.
5. High Wire: hook, swing, hook, swing. (Replaces Overhang: a roof's underside cuts every swing short.)
6. Crumble Peak: five swings from brittle pegs beside a slick cliff; swap fast.
- Every level is proven by scripted crews of 2, 3 and 4 in the tests. Any cliff a lone player could reach is slick.
- Bigger groups: every crew climbs its own copy at once; the race bar shows who is ahead. No handicap for a smaller crew (a pair has less to haul, a four has more hands); tune after play.
- No level can be done by one player: each has gaps where one must hold while another swings and grabs, and everyone must reach the summit.

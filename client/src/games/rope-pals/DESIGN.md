# Rope Pals: design

Tied together, climb together. Puzzle (working together), side view on `_platform-kit`, 2–12 players, about 10 minutes.

- **Players:** 2–12, tied into crews of 2 to 4.
  - Crews: as few as possible, sizes as even as possible, shuffled from the seats at the start and kept all game. 2–4 players make one crew; 5–8 make two (5 = 3+2, 7 = 4+3); 9–12 make three (10 = 4+3+3, 12 = 4+4+4). Points are kept per player, so crews can re-form after a kick (Joining).
  - One crew climbs together against the clock. Two or three crews each climb their own copy of the same level at once, side by side on the TV: a race.
- **Rules:**
  - *The rope* is a chain in crew order, each player tied to the next: 2 = A–B, 3 = A–B–C, 4 = A–B–C–D. The ends are free and middle players hold two ropes; never a loop. Each link is a bungee: slack and sagging under 3 tiles, stretching to a hard stop at 4. It only pulls.
  - *Stick:* walk. Push up to hop (on the ground), to climb your rope toward the teammate holding you (hanging), or to pull up over a lip (holding one). Down lets rope back out. Left and right pump a swing.
  - *Grab (hold):* hold on to any rock or peg you touch, or brace on the ground. While held you are an anchor: pinned, and no rope can move you. Holding Grab in the air catches the next thing you touch. Letting go with the stick pushed pushes off that way.
  - Rock can be held; slick tiles (shiny stripes) cannot; pegs hang in the air; brittle pegs drop 2 s after being grabbed. A fall is caught by whoever is holding. Walking can't lift a teammate: hangers climb the rope themselves.
  - A level is a tall climb. A crew is up when every awake member is in the summit zone, so nobody tops out alone. Touching a pit floor sends the whole crew back to its last camp.
  - *Camps:* a flag on a ledge, lit when the whole crew has climbed past it.
  - *Reset:* hold Reset (1 s) to vote. A majority of the crew's awake members (at least 2, unless only one is awake) within 8 s sends the crew back to its last camp, or to the start.
  - Each level has 120 s. Once the first crew is up, the others get 30 s more at most. Level points: first crew up 3, second 2, third 1, not up 0; crews up in the same step share the higher.
  - Six levels (host option **Levels**, 3–6). Most points wins; a tie goes to the lower total climb time (not up counts as 120 s), then is shared.
- **Phone:** `gamepad`.
  - Joystick `move`; **Grab** (primary, `lock` icon for now); **Reset** (secondary, `undo` icon, 1 s hold, pips show the votes). Status strip: points, pips for the level reached.
  - Up: message, `crown` (first) or `check`, **Top**, the crew's place this level, tone good. Out of time: `clock`, **Time**, warn. Between levels: **Level 3**, busy. Left without a crew: **Wait**, busy.
- **TV:**
  - One column per copy, showing the level's full width and scrolling up with its crew (the camera frames the crew's lowest and highest member). 1 copy: a 12-tile column at 72 px, centred, scenery either side. 2: two columns at 70 px. 3: three columns at 46 px. Four copies never happen (12 players = 3 crews of 4); if they did, four columns.
  - Ropes sag when slack, thin out when stretched, and flash `warn` at the stop. A holding player shows a small fist on the hold; hangers lean along their rope; faces go `hit` in a fall, `cheer` at the top, `asleep` when away.
  - At a glance: a race bar down the right edge (one crew badge per copy climbing it, camps as ticks, the summit flag on top), the level timer, the score strip, a crew number over each column, reset votes as pips over the column, lit camp flags.
  - Sound: `jump` hop, `tap` grab (own note), `bounce` at the stop, `hit` fall caught, `chime` camp, `goal` up, `crumble` brittle peg, `fall` pit, `whoosh` reset. Music `chill`, `tense` in the last 30 s.
- **Results:** placed by points, then total time; a crew's members share its place. One crew: everyone shares first, and the score strip and last card show the crew's stars (3 at the level's par time, 2 within 1.5×, 1 up). Awards, only when earned: **Safe hands** (most falls caught), **Top anchor** (most seconds holding a hanging teammate), **Rope climber** (most rope climbed, in metres).
- **Parts:** joystick, button (Grab, Reset), status. How-to: "Hold Grab to anchor", "Swing, climb the rope", "Everyone to the top".

**Tuning** (1 tile = 1 m; starting values)
- Gravity 28 m/s², walk 5 m/s, hop 1.5 m, push-off 4 m/s, air control 6 m/s², speed cap 20 m/s.
- Link rest 3 m, climbable down to 0.8 m at 3 m/s; soft stretch to a hard stop at 4 m; damping along the rope 0.3; 4 substeps of 6 iterations per step.
- Pump 10 m/s² while hanging taut: about 3 pumps to reach the anchor's level, 5 to reach 30° above it. No level asks for more.
- Grab reach 0.35 m past the body. Asleep players weigh half.
- Level 120 s, hurry 30 s; reset hold 1 s, window 8 s; brittle peg 2 s, back after 6 s.

**Joining**
- Late joiners wait for the next game.
- Disconnected: asleep, lets go, hangs limp at half weight; not needed at the summit or in a vote. Back: carries on from wherever the body is.
- Kicked: gone at once, and the chain closes the gap (A–B–C loses B: A–C tied). A player left alone waits; at the next level crews re-form from who is left. A crew with nobody awake runs out of time.
- Host refresh: checkpoint at every level start and every lit camp (level, points, times, award counts, crews, each crew's camp). The level resumes with each crew at its last camp.

**Secrets:** none.

**Kit use**
- Tiles and collisions, gravity and hop, the level format (rock, slick, pit floor; markers for spawns, pegs, brittle pegs, camps, summit, hook track), tile drawing from theme tokens, moving platforms (the cable hook, sliding ledges; no vertical lifts, which would crush a rider against a taut rope).
- One world per copy, each drawn into its own viewport by the kit's camera (vertical follow).
- Rope constraints, needed from the kit: links between bodies with a rest length the game changes every step, soft stretch to a hard stop, pull only, pinned bodies and per-body weight, solved in substeps so four players pulling against each other stay steady and never jitter or explode. A moving hold drags a fixed anchor off; two fixed anchors are never forced apart. Ropes don't collide with tiles; they are drawn behind the rock.
- On top, in `rope-pals/`: grip and brace (pinning), pumping, rope climbing, pulling up over lips, camps, reset votes, brittle pegs, crews, the race layout and race bar, rope drawing (unless the kit draws ropes), scoring.

**Levels** (12 tiles wide, 30–45 tall, one or two camps each; each solved in the tests by a scripted crew of 2 and of 4)
1. Foothill: steps, then a pit with a peg over it; one holds the peg, the other swings across.
2. Big Step: a slick wall too tall to hop; swing up from a peg to the lip, pull up, brace, and the rest climb the rope.
3. Peg Ladder: pegs zig-zag up a slick chimney, too far apart to hop; hold, swing to the next, swap, repeat.
4. Cable Car: a hook rides a wire over a canyon; one catches it, the crew rides across dangling, all let go over the far ledge.
5. Overhang: a roof juts out; grip its underside and swing out round the lip onto the top.
6. Crumble Peak: brittle pegs up to the summit; swap fast.
- Bigger groups: every crew climbs its own copy at once; the race bar shows who is ahead. No handicap for a smaller crew (a pair has less to haul, a four has more hands); tune after play.
- No level can be done by one player: each has gaps where one must hold while another swings and grabs, and everyone must reach the summit.

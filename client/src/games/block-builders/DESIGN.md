# Block Builders: design

Build it before the flood. Side view, working together. Each player carries one kind of block, and the crew builds a bridge or staircase to the door before the water rises.

- **Players:** 2–12, in crews of 2 to 4.
  - 2–4 players are one crew. 5–8 players make two crews and 9–12 make three, so twelve players are three crews of four. Players are shuffled, then dealt round-robin, so crew sizes differ by at most one. Crews stay the same all game.
  - Every crew plays its own copy of the same six levels, as a race.
- **Rules:**
  - Six levels, in order. A crew moves on as soon as it clears one. The game ends when a crew clears level 6, or after 8 minutes.
  - Players walk left and right. Walking into a one-tile step climbs it; there is no jump. Every gap and every higher ledge has to be built. Players pass through each other. The top edge of every level is a ceiling: nobody walks over the grid.
  - **Place** drops one of your blocks into the column in front of you. The block starts level with your feet, or up to two tiles higher if something is in the way, and falls straight down until any part of it rests on something. A ghost always shows where it will land.
  - A block that lands on a crewmate lifts them on top of it.
  - Four kinds of block: **Brick** (1×1), **Plank** (3 wide), **Post** (3 tall) and **Steps** (an L of three cells, its low side towards you). A placed block is solid at once and stays until the try ends.
  - Each level uses two kinds, A and B, and gives the crew a fixed stock of each. The stock is the same whatever the crew's size:
    - Crew of 2: one A and one B, each holding all of their kind.
    - Crew of 3: A, B, A. The two A holders split A's stock; the B holder has all of B.
    - Crew of 4: A, B, A, B. Each kind's stock is split between its two holders.
  - Kinds rotate every level, so everyone plays both roles. Every level has two gates for each of its kinds, each taking one block that the other kind cannot stand in for (a low roof keeps posts and steps out, deep water keeps a post or a brick from making a bridge), and two blocks of each. So every level needs both kinds, nobody can finish one alone, and both holders of a split kind have to place: in crews of 3 and 4, everyone places.
  - A test checks this for every level and crew size with a search over every order of placements. Players in it walk, climb steps, walk off edges and steer while falling, place while falling and over an edge, get lifted by a block, and get pushed out of one the way the kit does it. It finds a way for the whole crew and none for any crew short of a kind or of any one holder.
  - The water rises steadily from the bottom of the level to the door's sill.
    - **Cleared:** every awake member stands in the doorway, on the ground, at the same moment.
    - **Flooded:** the water touches an awake member, or reaches the sill. The blocks crumble and the crew tries again with full stock, the water drained and the flood a little slower.
  - **Reset:** hold to vote. If more than half the awake crew vote within 10 s, the try resets, the same as a flood.
  - **Ranking:** most levels cleared wins. Crews with equal levels are ordered by who cleared their last level first. Anything still equal shares the place.
- **Phone:** `gamepad`, held sideways.
  - Left: joystick, `horizontal`, to walk.
  - Right: **Brick**, **Plank**, **Post** or **Steps** (the kind you carry, with pips for blocks left, disabled at zero), then **Reset** (secondary, `undo` icon, hold for 1 s). An inherited kind (see Joining) arrives as a second kind button between them.
  - Status strip: "Level 3", with "Crew 2" when there are several crews. "Cleared" (good) or "Flooded" (bad) during the pause after a try.
  - On the how-to-play screen this is the real controller, live to try; the game takes presses from GO.
  - The icon set has no block shapes, so the kind buttons carry labels only. Four shape icons would be an optional addition, through the lead.
- **TV:**
  - **Layout:** the copies fill the kit's play area for the player count, with the clock: clear of the score strip (one row or two) and the clock. One crew: one copy. Two crews: two copies side by side. Three crews: a 2×2 grid, with the race board in the fourth cell. There are never four copies. Each view is a little wider than its level, so an avatar or a bubble against a side wall stays whole. The views are fixed for the game.
  - **The level:** each copy frames its whole level (18×10 tiles). The ground is drawn from the theme. The door stands on the highest ledge, a dashed flood line marks its sill, and the kit's water rises below it.
  - **Blocks:** drawn in the colour of whoever placed them and marked by kind (plank grain, brick joint, post bands), so a finished bridge is a patchwork of the crew.
  - **Avatars:** the kit's, never under 56 px on screen (its `minPx` default). Over each head, the name tag with a chip beside it for each kind carried: the kind's shape in the player's colour and the number left. A chip is at least 40 px tall, its digits at least 28 px. Crewmates standing together get their labels stacked, and a label near an edge of the copy moves inside it, so every tag and count stays whole and readable. A dashed ghost in the player's colour sits where each kind they carry would land, or a soft cross when none has room.
  - **At a glance:**
    - Each copy has a corner badge (30 px text): "Crew 2" when there are several crews, then six level dots (cleared ones filled, the current one ringed), then "Reset 1/2" while a vote is open.
    - Score strip: each player's crew's levels cleared. HUD timer: the 8 minutes.
    - Race board (three crews only): one row per crew, with its avatars and level dots, the leader first.
  - **Moments:** on a clear, the door opens, the crew cheers and "Cleared" shows over the copy. On a flood, avatars wear `hit` and "Flooded" shows; a reset shows "Reset".
  - **Sounds:** `bounce` in the player's note when a block lands, `jump` for a lift, `error` for no room, `select` for a vote, `crumble` for a reset, `fall` for a flood, `tick` for the game's last 10 s, `whoosh` when a sleeper is bubbled, `goal` for a clear, `win` at the end.
- **Results:** crews are ranked as above, and members share their crew's place. One crew: everyone shares first. Awards: Most blocks and Most lifts, each only if earned.
- **Parts:** joystick, button (the library card's). The phone also has a status strip.
- **Tuning** (starting values):
  - A tile is one avatar wide, and a level is 18×10 tiles. Walking is 4.5 tiles/s; the kit's step-up is one tile.
  - Place has a 0.35 s cooldown, and a block is drawn falling at 30 tiles/s.
  - The water takes 60–100 s from its start to the sill (Puddles 80, Ditch 90, Cave 100, Stilts 60, Shelf 90, Summit 100). It starts two and a half rows below the start area (Stilts half a row, Cave four and a half), so a crew that stands still is caught after roughly half that. Each retry adds 15%, up to 45%.
  - Stock is two of each kind on every level: exactly what the build needs.
  - Reset is a 1 s hold, and a vote lasts 10 s. The pause is 2.5 s after a clear and 2 s after a flood. The game cap is 8 minutes.
- **Joining:**
  - Late joiners wait for the next game. Stock is dealt among the awake members at the start of every try.
  - **Leaving or kicked:** gone at once. Their blocks pass to the awake crewmate holding the fewest, as a second kind button if the kind differs. Crews are not reshuffled. A crew with nobody left drops out of the race, and its copy goes dim.
  - **Disconnected:** drawn asleep, and they don't count for the door. If the water reaches them, it lifts them in a bubble instead of flooding the try. Their blocks pass on, as above. On reconnecting, they carry on where they are, or beside a crewmate if the water had them, and get blocks again from the next try.
  - **Host refresh:** each crew restarts its current level with a fresh try. Levels cleared, finish times, retries, award counts and the clock are kept. The clock is saved every 3 s, and every flood is saved at once, so a refresh in the pause keeps that try's count.
- **Secrets:** none.
- **Kit use:**
  - **From the kit:** the level data format, ground tiles drawn from theme tokens, tile collisions, and gravity for walking bodies.
  - **Also from the kit:**
    - `setTile` of a custom solid tile: placed blocks are these tiles, drawn by the game.
    - A rising water zone (`rise`, `riseTo`, `liquid`, `hazard`) and its `hazard` event.
    - One world per crew, each drawn into its own viewport by a `fit` camera, from `splitViews` inside `playArea({ players, clock: true, aspect })`.
    - `tune.stepUp` of one tile, and body contact `none`.
  - **Not used:** moving platforms, gravity flip and scrolling.
  - **In this folder:** the block kinds, the drop and ghost rule, lifts, the deal and stock, votes, crews and the race, flood timing per try, the art for blocks, the door, ghosts and water marks, the phone screens and the scoring.
- **Levels:** hand-built for crews of 2–4. A scripted run per level checks that it can be solved by each crew size. Bigger groups play the same levels with the same stock, one copy per crew.
  1. Puddles (Plank, Brick): two deep gaps, a plank over each, then a cave too low for a plank, with a hole that takes both bricks.
  2. Ditch (Post, Brick): a cave too low for posts, with a hole that takes both bricks, then two flooded ditches, a post in each.
  3. Cave (Steps, Brick): a cave too low for steps, with a hole that takes both bricks, then down to a basin and up two cliffs, a flight of steps for each.
  4. Stilts (Plank, Post): two gaps over deep water, a plank over each (a post would stand under the water), then a low tunnel over two ditches, a post dropped into each through a gap in its roof.
  5. Shelf (Post, Steps): two flooded ditches, a post in each, then a wall and the door's shelf, three high each, a flight of steps for each.
  6. Summit (Plank, Steps): two gaps to plank, then a cliff four high, climbed with two flights of steps.

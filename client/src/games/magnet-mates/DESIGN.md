# Magnet Mates

Side view. Everyone is a magnet with a pole, + or −, and flips it with one button. Same poles push, opposite poles pull: mates, metal crates and fixed plates alike. The team boosts, flings and tows each other over walls and gaps, and passes crates across, until all of them stand in the exit. Category `puzzle`, 2-12 players, about 10 minutes.

## Players
- 2-4: one team, one level on the whole TV. Pure co-op.
- 5-12: teams of 2-4, as even as possible, fewest teams: 5 = 3+2, 6 = 3+3, 7 = 4+3, 8 = 4+4, 9 = 3+3+3, 10 = 4+3+3, 11 = 4+4+3, 12 = 4+4+4. Teams are a seeded shuffle and stay together all game. Each team plays its own copy of the same levels; the copies race.
- With 2, both do everything. With 3-4 there are more anchors and longer chains: a boost off a stack of two goes higher, and two can tow a third at once.

## Rules
- **The one rule**: same poles push, opposite poles pull, between any two magnets within 3 tiles of each other. The force is the same anywhere inside that range, and both sides feel it; several magnets add up. Plates never move; a crate weighs two players.
- **Rooted**: a player standing on something with the stick at rest is not moved by magnets, but still pushes and pulls. To ride a force, walk or hop. So nobody can be carried through a level while doing nothing.
- **Moves** (taught by the levels, never written): *boost*: stand on a rooted mate, match poles, hop: up about 4 tiles. *Fling*: a rooted mate behind you at a ledge, same pole, hop off: about 6 tiles across. *Tow*: a rooted mate up or across, opposite pole, hop toward them: pulled in. *Hang*: opposite pole under ceiling plates: cling and shuffle along; flip to drop.
- **Crates**: metal blocks with a printed pole. One player slides a crate but cannot lift it; two together can. Players stand on crates and on each other.
- **Pads and gates**: a pad held down by a player or a crate opens its gate.
- **Hop**: stick up hops 1.2 tiles: enough for a step, never for a wall or a gap.
- **Falls**: a player who drops out of the level pops back after 1 s at the furthest flag a mate has touched (or the start). A lost crate returns to its start after 2 s.
- **Exit**: a door with a light per member. Every awake member inside for 0.6 s clears the level.
- **Reset**: hold Reset to vote. More than half the awake team (2 of 2, 2 of 3, 3 of 4) within 10 s puts the team back at the level's start.
- **A level**: poles start alternating along the team (+, −, +, −). It has 2:00 on its clock; when that runs out the team moves on without it.
- **The game**: six levels in a fixed order. In a race each team moves on the moment it clears a level; when the first team is through level 6, the rest get a 60 s last call.
- **No one-player finishes**: rooted players can't be hauled, every level has a wall or gap that only a mate's boost, fling or tow gets you past, and the exit waits for everyone.

## Phone
- `gamepad`. Left: joystick, `analog` (sideways walks, up hops). Right: the flip button, labelled with the current pole, **+** or **−** (filled in the player's colour for +, plain for −; 0.25 s cooldown), and **Reset** (secondary, `undo`, hold 1 s, pips show votes against votes needed).
- Status strip: pips for levels cleared out of 6; title **Home** (good) while in the exit.
- Level cleared: 2 s `message` with `star`, **Cleared**. Clock ran out: `clock`, **Time** (warn). Team through all six: `trophy`, **Done**.
- A flip buzzes `tap`, a fall `hit`, a clear `win`.
- How-to bullets: "Same poles push", "Opposites pull", "All reach the door".

## TV
- 1 team: the level (24 x 12 tiles, 72 px tiles) fills the stage under the score strip; the shared HUD timer shows the level clock.
- 2 teams: halves side by side, each level at 36 px tiles, with its team's faces, level pips and a clock bar above it.
- 3 teams: a 2 x 2 grid; the fourth cell is the race board (each team's place, faces and pips). Four copies never happen: teams hold up to four.
- Small copies stay readable from the sofa: avatars are never drawn under 58 px (bigger than their bodies, feet on the floor), pole badges never under 30 px across, field lines never under 4 px.
- Poles at a glance: every magnet shows its pole the same way, + in the warm `team-1` tint with a + mark, − in the cool `team-2` tint with a − mark (the theme's two side colours, never a player's). Players wear a ring of the tint and a pole badge by the name tag; crates and plates are faced in it.
- Forces at a glance: each pair in range is joined by a field line, dots flowing together for a pull, chevrons pushing apart for a push. A flip sends a ring out to the 3-tile range. Rooted players show two small pegs under their feet.
- Also: pads sunk or up, gates open or shut, exit lights filling in member colours, reset icons over voters, flags raised. The score strip shows each player's team's levels cleared.

## Results
- One team: the whole team shares first place.
- Several teams: by levels cleared, then who cleared their last one first; team-mates share their team's place; teams equal on both share a place.
- Awards: **Launcher** (most mates boosted or flung), **Anchor** (most mates towed in). Only when above zero.

## Parts
Joystick, big button, status panel.

## Tuning
- Walk 5 tiles/s, 70% control in the air; gravity 40 tiles/s²; hop 1.2 tiles; fall cap 18 tiles/s.
- Avatar 0.8 x 0.95 tiles; crate 1 x 1 tile, mass 2.
- Magnet range 3 tiles centre to centre, hard edge; force 1.5 g on a player, so 0.75 g on a crate (one can't lift it, two can); speed cap 16 tiles/s.
- So: boost about 4 tiles, fling about 6, tow up a wall of 4 or across a gap of 4. Level walls are 4 high, gaps 4 wide.
- Flip cooldown 0.25 s; rooted inside the stick's 0.15 dead zone.
- Exit 0.6 s; cleared card 2 s; level clock 2:00; six levels; last call 60 s; reset hold 1 s, votes last 10 s; respawn 1 s, crates 2 s.

## Joining
- Late joiners watch and play from the next game (platform).
- Kicked: gone at once in a puff; the exit and the vote stop counting them. A race team left with one player joins the smallest other team at its flag; the empty copy closes and the TV re-divides.
- Disconnected: asleep where they stand: rooted, pole frozen, still a magnet (a handy anchor), not counted for the exit or votes, carried to the next level with the team, and back as they were on reconnect.
- Host refresh: each team restarts its current level with a fresh clock; teams, levels cleared, clear times and award counts are kept. Checkpoint whenever any team starts a level.

## Secrets
None. Everything is on the TV.

## Kit use
- Leans on: tiles and tile collision, gravity and jumping (the hop), the level data format, the camera fixed on the whole level and scaled into a viewport, tile drawing from theme tokens.
- Needs from the kit: (1) forces between bodies: bodies with mass that take an outside force each step and report standing and ceiling contact; (2) bodies solid to each other: stand on a mate or a crate, shove a crate, ride what you stand on; (3) gates the game opens and shuts (a moving platform it drives, or a tile it toggles) that stop rather than crush; (4) several independent worlds and cameras at once, one per team.
- Adds in its own folder: the magnet rule (poles, range, rooted), field lines and pole art, plates, crates, pads and gates, flags, the exit, teams, the race, the reset vote, scoring, and the levels as data (the kit's format plus a legend for plates, crates, pads, gates, flags, starts and the exit).

## Levels
One 24 x 12 room each, built for two and playable by three or four: bigger teams run the same chain longer. A scripted test solves every level with teams of 2, 3 and 4.
1. **Step Up**: one wall, 4 high. Boost a mate over; they root on top and tow the rest up.
2. **Wide Gap**: a 4-wide pit. A rooted mate flings the first one over; from there they tow the rest across.
3. **Monkey Bars**: a long pit under − ceiling plates. Be + to hang and shuffle, − to drop; the exit shelf at the end takes a boost and tows.
4. **Crate Pass**: the exit gate's pad is across a wide pit. Fling a mate over, then shove the + crate off the edge (be +) while they pull it across onto the pad (be −).
5. **Heavy Lift**: the gate's pad is on a high shelf, its crate on the floor. Boost a mate up; they pull from above while you push from below, and only together does the crate rise onto the pad.
6. **Tower**: up and across to an exit near the top: a boost and tow onto a ledge, a hang under + plates over a gap, then a last boost and tow.

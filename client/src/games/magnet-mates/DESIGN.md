# Magnet Mates

Side view. Everyone is a magnet with a pole, + or −, and flips it with one button. Same poles push, opposite poles pull: mates, metal crates and fixed plates alike. The team boosts, flings and tows each other over walls and gaps, and passes crates across, until all of them stand in the exit. Category `puzzle`, 2-12 players, about 10 minutes.

## Players
- 2-4: one team, one level on the whole TV. Pure co-op.
- 5-12: teams of 2-4, as even as possible, fewest teams: 5 = 3+2, 6 = 3+3, 7 = 4+3, 8 = 4+4, 9 = 3+3+3, 10 = 4+3+3, 11 = 4+4+3, 12 = 4+4+4. Teams are a seeded shuffle and stay together all game. Each team plays its own copy of the same levels; the copies race.
- With 2, both do everything. With 3-4 there are more anchors and longer chains: a boost off a stack of two goes higher, and two can tow a third at once.

## Rules
- **The one rule**: same poles push, opposite poles pull, between any two magnets within 4 tiles of each other (centre to centre, or to a run of plates' nearest point). The force is the same anywhere inside that range, and both sides feel it; several magnets add up. Plates never move; a crate weighs two players.
- **Rooted**: a player on their feet (on the floor, a crate or a mate), walking or not, is not moved by magnets, but still pushes and pulls. To ride a force, hop or step off a ledge. So nobody can be carried through a level while doing nothing.
- **Held**: a magnet off its feet that anchors (rooted players, plates, a clamped crate) pull at least as hard as its weight floats: no gravity, a little drag, so a tow glides straight in and a hang clings. One anchor holds a player; a crate takes two, or a mate and a plate.
- **Moves** (taught by the levels, never written): *boost*: against a wall with a rooted mate just behind, match poles, hop: up and over a 4-high wall. *Fling*: a rooted mate behind you at a ledge, same pole, hop off: about 6 tiles across. *Tow*: a rooted mate up or across, opposite pole, hop toward them: held and glided in. *Hang*: opposite pole under ceiling plates, hop up or step off under them: cling and shuffle along with the stick; flip to drop.
- **Crates**: metal blocks with a printed pole. One player slides a crate along the floor but cannot lift it; two together can (or one and a plate). A crate pushes a mate who hops beside it. Players stand on crates and on each other.
- **Pads and gates**: a pad held down by a player or a crate opens its gate; a gate shuts once nothing stands in it. A crate that lands on a pad is clamped there for good, as a fixed magnet.
- **Hop**: stick up hops 1.2 tiles: enough for a step, never for a wall or a gap.
- **Falls**: a player who drops out of the level pops back after 1 s at the furthest flag a mate has touched (or the start). A lost crate returns to its start after 2 s.
- **Exit**: a door 3 x 2 tiles with a light per member. Every awake member inside for 0.6 s clears the level.
- **Reset**: hold Reset to vote. More than half the awake team (2 of 2, 2 of 3, 3 of 4) within 10 s puts the team back at the level's start. A sleeper's vote waits; a drop or a return counts again.
- **A level**: poles start alternating along the team (+, −, +, −). It has 2:00 on its clock; when that runs out the team moves on without it.
- **The game**: six levels in a fixed order. In a race each team moves on the moment it clears a level; when the first team is through level 6, the rest get a 60 s last call.
- **No one-player finishes**: rooted players can't be hauled, every level has a wall or gap that only a mate's boost, fling or tow gets you past, and the exit waits for everyone.

## Phone
- `gamepad`. Left: joystick, `analog` (sideways walks, up hops). Right: the flip button, labelled with the current pole, **+** or **−** (filled in the player's colour for +, plain for −; 0.25 s cooldown), and **Reset** (secondary, `undo`, hold 1 s, pips show votes against votes needed).
- Status strip: pips for levels cleared out of 6; title **Home** (good) while in the exit.
- Level cleared: 2 s `message` with `star`, **Cleared**. Clock ran out: `clock`, **Time** (warn). Team through all six: `trophy`, **Done**.
- A flip buzzes `tap`, a fall `hit`, a clear `win`, time up `lose`.
- How-to bullets: "Same poles push", "Opposites pull", "All reach the door".

## TV
- Every copy sits in the kit's `playArea`: clear of the score strip, however many rows it wraps to, and of the round clock.
- 1 team: the level (24 x 12 tiles, 68 px tiles) fills the stage under the round clock, which shows the level clock; level pips sit on its ceiling.
- 2 teams: halves side by side, each level at 35 px tiles, with its team's faces, level pips and a clock bar above it. In a race the round clock shows only the last call.
- 3 teams: a 2 x 2 grid at about 33 px tiles, each header on its level's ceiling; the fourth cell is the race board (each team's place, faces and pips). Four copies never happen: teams hold up to four.
- Small copies stay readable from the sofa: avatars are drawn bigger than their bodies (feet on the floor), never under 58 px; pole badges never under 30 px across, field lines never under 4 px.
- Poles at a glance: every magnet shows its pole the same way, + in the warm `team-1` tint with a + mark, − in the cool `team-2` tint with a − mark (the theme's two side colours, never a player's). Players wear a ring of the tint and a pole badge by the name tag; crates and plates are faced in it.
- Forces at a glance: each pair in range is joined by a field line, dots flowing together for a pull, chevrons pushing apart for a push. A flip sends a ring out to the 4-tile range.
- Also: pads lit or dark, gates open or shut, exit lights filling in member colours, a curled-arrow mark beside each voter's head, flags raised, a puff where a kicked player was. The score strip shows each player's team's levels cleared.

## Results
- One team: the whole team shares first place.
- Several teams: by levels cleared, then who cleared their last one first; team-mates share their team's place; teams equal on both share a place.
- Awards: **Launcher** (most mates boosted or flung), **Anchor** (most mates towed in). Only when above zero.

## Parts
Joystick, big button, status panel.

## Tuning
- Walk 4.7 tiles/s, air control 2400 u/s² with little air braking (a fling carries); gravity 40 tiles/s²; hop 1.2 tiles; fall cap 18 tiles/s; a 0.25-tile step-up at lips.
- Body 0.75 x 0.75 tiles (the kit's), drawn 1.3 times bigger; crate 1 x 1 tile, mass 2, brakes like a sliding block.
- Magnet range 4 tiles, hard edge; force 1.5 g on a player, so 0.75 g on a crate (one can't lift it, two can); held drag 8/s (a tow glides in at about 7.5 tiles/s); speed cap 16 tiles/s.
- So: boost about 4 tiles, fling about 6, tow up a wall of 4 or across a gap of 4. Level walls are 4 high, gaps 4 wide.
- Flip cooldown 0.25 s; stick dead zone 0.2; a hop at 0.55 up.
- Exit 0.6 s; level card 1.5 s, cleared card 2 s; level clock 2:00; six levels; last call 60 s; reset hold 1 s, votes last 10 s; respawn 1 s, crates 2 s.

## Joining
- Late joiners watch and play from the next game (platform).
- Kicked: gone at once in a puff; the exit and the vote stop counting them. A race team left with one player joins the smallest other team at its flag; the empty copy closes and the TV re-divides.
- Disconnected: asleep where they stand: rooted, pole frozen, still a magnet (a handy anchor), not counted for the exit or votes, carried to the next level with the team, and back as they were on reconnect.
- Host refresh: each team restarts its current level with a fresh clock; teams, levels cleared, clear times and award counts are kept. Checkpoint whenever a team starts or leaves a level, when someone leaves, and every 10 s.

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
3. **Monkey Bars**: a long pit under − ceiling plates. Be + to hang and shuffle, − to drop past the pit by a flag; the exit shelf at the end takes a boost and tows.
4. **Crate Lift**: the exit gate's pad is up on a 2-high shelf, the + crate on the floor. Be + to slide the crate to the shelf's foot, hop beside it to be pushed up while those on top (−) pull you in; then two on top (−) lift the crate onto the pad, which clamps it and opens the gate.
5. **Heavy Lift**: the shelf's face is + plates and the − crate waits at its foot. Be − and hop by the crate: it pushes you up, the plates hold you, a mate behind shoves you over. Then one on top (+) and the plates together lift the crate onto the pad.
6. **Tower**: up and across to an exit near the top: a boost and tow onto a ledge, a hang under + plates over a gap, then a last boost and tow.

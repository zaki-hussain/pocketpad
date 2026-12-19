# Heavy & Light: design

A side-view puzzle game set in a toy workshop, played together. Every crew has big **Heavies** and small **Lights**, and every room needs both to reach the door.

- **Players:** 2–12.
  - A crew is 2–4 players. With 2–4 players, one crew plays alone on the whole screen. From 5 players, the group splits into as few crews as possible, with sizes no more than one apart: 5 → 3+2, 6 → 3+3, 7 → 4+3, 8 → 4+4, 9 → 3+3+3, 10 → 4+3+3, 11 → 4+4+3, 12 → 4+4+4. Crews are drawn at random (seeded) at the start and kept for the whole game.
  - Roles: a crew of 2 has 1 Heavy and 1 Light; a crew of 3 has 1 Heavy and 2 Lights; a crew of 4 has 2 Heavies and 2 Lights. Roles move along the crew's order every room, so everyone plays both. In a crew of 3, each player is the Heavy once every three rooms; in a crew of 4, the pairs swap.
- **Rules:**
  - There are six rooms, played in a fixed order, each on a single screen. The host can choose a short game, the first three (option **Rooms**: 3 or 6, default 6). All crews play the same room at the same time, each in its own copy, as a race.
  - **Heavy:** big and slow, with a low jump (up a one-tile step). Holds plates down, breaks cracked floor by standing or landing on it, pushes crates, and is a step for Lights to stand on. Too big for vents, and too heavy for cracked bridges and fans.
  - **Light:** small and quick, with a high jump (three tiles). Fits through vents and one-tile holes, crosses cracked floor safely, rides fans and Heavies' heads, and reaches the high switches. Too light for plates and crates.
  - Heavy things (a Heavy or a crate) press plates and break cracks. A switch is pressed by anything standing on it, but switches always sit where only a Light can get. Both work only while something stands on them.
  - Wires run from plates and switches to lamps on gates, bridges, lifts and fans. A piece works while all of its lamps are lit, and a lamp is lit while any of its wires is live.
  - Players pass through each other; the one exception is that a Light can stand on a Heavy and ride along.
  - The door has one lamp per crew member. The room is cleared when every awake member is standing in the door. Each room pairs an action only a Heavy can do with one only a Light can do, and each unlocks the other, so nobody clears a room alone.
  - Everyone starts at the start door, Heavies on the first spots (the rooms are laid out for that, whichever seats the roles fall on). Falling out of the room, or onto the spikes at the bottom of a pit, puts you back on your spot after 1 s.
  - **Reset:** hold Reset for 1 s to vote. When half the crew's awake members (at least two, or one when only one is awake) have voted within 10 s, that crew's copy of the room restarts; the clock keeps running. A sleeper's vote doesn't count.
  - **Clock:** a room lasts 150 s, and once the first crew clears it, the others get 30 s more. Crews score 3, 2 and 1 by the order they clear in, and 0 if they don't clear. A crew playing alone scores 1 per room cleared.
  - **Winning and ties:** most points wins. Equal points go to the crew with the lower total time (a room not cleared counts as its full time). If that is equal too, the crews share the place.
- **Phone:** the `gamepad` template.
  - Left: the joystick, in `horizontal` mode.
  - Right: **Jump** (primary, `go` icon) and **Reset** (secondary, `undo` icon, a 1 s charge ring; its pips show the crew's votes).
  - Status strip: the role as icon and title, **Heavy** (`brake`, a solid block) or **Light** (`flap`, a wing), plus the crew's points.
  - Before rooms 2–6, a `message` card shows the role in large type for 3 s (while the TV shows the room's card), with a `turn` buzz. Before room 1 the role is at the top of the pad from how-to-play on, and the TV shows the role words (below) for 3 s.
  - After clearing: **Done**, with the place, tone good. A crew left with one player: **Waiting**, busy.
- **TV:**
  - 1 crew: the room fills the stage under the score strip.
  - 2 crews: two rooms side by side. Under each room is that crew's panel: large avatars with role badges, points, rooms cleared and the crew's live reset votes.
  - 3 crews: a 2×2 grid. The fourth cell is the race board: each crew's members, roles, points and rooms cleared.
  - 4 crews: can't happen (12 players make three crews of four). If it ever did, the grid would hold all four, with the race board folded into each room's corner.
  - Heavies are drawn big and wide, with a weight badge; Lights small, with a feather badge. Avatars are drawn 1.1 times their body's box, and never under 56 px on screen (the kit's floor): in split views a Heavy is about 75 px (two crews) or 69 px (three) and a Light 56 px, about twice its body, so it pokes out of a vent. The badges are drawn on the stage at a fixed 34 px, beside each avatar level with its middle (clear of its name tag), whatever the zoom. Name tags never shrink below about 21 px. At the start of each room, room 1 too, every avatar drops in at the start door, with the role words (at least 28 px, the badge before the word) in a row along the floor under them for 3 s, pushed apart so they never overlap.
  - Plates sit in a slot in the floor, wider than their cell: raised and amber while free, flush and green when pressed. Switches are levers on a base, knob amber, thrown right and green when pressed; the lever is outlined so it reads on dark rooms. Lifts run on rails drawn up their whole run, with an arrow on the car for the way it goes, green while it runs.
  - A pressed plate or switch makes its wires glow all the way to the lamps they light, so cause and effect read at a glance.
  - A crew that clears gets a `good` frame round its room, with its place stamped on it.
  - The score strip lists everyone, grouped by crew, valued by crew points. The shared timer shows the room's clock. When the first crew clears, a "Hurry" sign shows on every room still going (top right of its frame, clear of the crew label and the place stamps) until that crew is through or the room ends, and the music turns from chill to tense.
  - Sounds: `jump`, `push` (plate down), `crumble`, `whoosh` (gate, bridge, lift), `boost` (fan), `fall`, `score` (into the door), `goal` (room cleared), `timer-end`.
- **Results:**
  - A single crew shares first place.
  - With several crews, crews are placed by points, with ties broken as in Rules, and every member shares their crew's place.
  - Awards, only when earned: **Plate holder** (most seconds on plates), **Floor breaker** (most cracks broken), **Switch holder** (most seconds on switches) and **First in** (first through the door most often).
- **Parts:** joystick, big button (two), status panel.
- **Tuning:**
  - Rooms are 20×10 tiles: about 82 px a tile with one crew, 43 px for two crews side by side and 39 px for three. The play area is the kit's playArea(), under the round clock and the score strip: from y 210, or y 218 when 11 or 12 players wrap the strip to two rows.
  - Heavy: body 1.4×1.6 tiles (too big for a one-tile gap either way), runs 4.5 tiles/s, jumps 1.3 tiles (a one-tile step, never two), quick to land.
  - Light: body 0.7×0.7 tiles, runs 6 tiles/s, jumps 3.4 tiles (three-tile ledges, never four; five from a Heavy's head), floatier.
  - A big body reaches far in a running jump, so pits that must stop Heavies are six tiles wide, with spikes.
  - A crack breaks 0.12 s after a heavy thing touches it, so a Heavy walking over one drops through.
  - Gates and bridges open or close in 0.25 s. Lifts move 2.5 tiles/s; crates move 2.5 tiles/s when pushed; fans lift Lights at up to 6 tiles/s.
  - Room 150 s, plus 30 s after the first clear. Respawn after 1 s. Reset: hold 1 s; votes last 10 s. Role card: 3 s.
- **Joining:**
  - Late joiners wait as spectators for the next game.
  - A kicked player is removed at once. Their crew's room restarts in the version for its new size, and roles are dealt again.
  - A crew left with one player shows that player **Waiting** until the next room. Then crews are re-formed from everyone left, keeping crews together where possible. If that leaves no crew still playing, the room ends there, with no "Time" (the waiting player's room counts as not cleared).
  - A disconnected player stands still, asleep, and still has their weight: an asleep Heavy keeps a plate down. The door doesn't wait for them, and they count as in when their crew clears. Reconnecting wakes them where they are.
  - A host refresh replays the room from its start, for every crew. The checkpoint, saved at every room start and end, holds the room, crews, role rotation, points, times, award stats and seed: a refresh in the break between rooms goes on with the next room, results kept, and one after the last room goes straight to the results.
- **Secrets:** none; everything is on the TV.
- **Kit use:**
  - From the kit: tiles and tile collisions, the level format, and gravity and jumping, with each body's size, speed, jump and gravity set separately (Heavy against Light). Moving platforms carry the lifts, and Heavies' heads as platforms that Lights ride. The kit draws the tiles from theme tokens.
  - Several worlds at once, one per crew, each drawn in its own viewport by a fixed camera that frames the whole room (no scrolling).
  - Tiles that change during play: gates and bridges switch between solid and empty, and cracked tiles are removed.
  - In my folder: roles, plates, switches, wires and lamps, gates, bridges, cracked floor, crates (only heavy things push them), fans (an upward push on Lights only), the door, crews, reset votes, the split layout, scoring and the art.
  - To check when the API lands: tile changes during play, a body standing on another body, per-body physics, and several worlds at once.
- **Levels** (one line each; *H* is a Heavy, *L* a Light). Each room is a chain of four to six hand-offs with at least one trap, so a crew has to plan the order, not just find the one plate and the one switch:
  1. **Hold Open:** two gates, and the second gate's switch is back on a perch by the start. H holds a plate so L gets through, L holds a switch so H gets through, then H holds a plate so L can go back to that switch, which lets H through the second gate. On the far side H holds the plate that opens a vent, and L crawls a tunnel over the middle room to the door.
  2. **Crack Down:** a cracked bridge over the room below, with the crate between it and the start. L must hop the crate and cross first (a Heavy or the crate breaks it), then hold the switch for the gate below. H pushes the crate onto the bridge so it drops onto the plate that holds the hatch over the door open, and drops after it. H dropping without the crate leaves L no way down.
  3. **Lift Off:** the door is on the top shelf, past a gate. H's plate sends L up on the lift; H's plate under the shelf opens the gate for L. Then the lift has to carry H: H boards, and L, past the gate, holds the switch that sends it up. Last, L holds the gate's own switch for H.
  4. **Vent Run:** a relay between L in a tunnel over the rooms and H below. H opens the vents one by one and L opens H's gates. Both of the first two vents' plates are by the start, so H must stay there until L is past the second; a switch in the first stretch opens H's gate too early, and L is stranded if H takes it.
  5. **Piggyback:** two switches on ledges too high even from a Heavy's head, so the crate goes under: H stands on it and L jumps from H's head. From the first, L holds the gate open while H pushes the crate through onto a plate that keeps it open for L. Then the crate goes on under the second ledge, L climbs again, and holds the gate by the door for H; L walks along the ledge and drops in.
  6. **Top Floor:** H's plate runs the fan and L rides it up. H pushes the crate onto the lift and boards; L sends them up. Up top, the gate needs two plates: the crate goes against the gate, onto one, and H stands on the other; together they also hold the lift up as a bridge. L crosses, hops the crate, and holds the switch past the gate that opens it alone; H pushes the crate through onto the cracked floor, and everyone drops after it to the door. Push the crate the wrong way and it falls back down the shaft.
  - Bigger crews: each piece in the level data lists the crew sizes it appears for. A crew of 3 adds a switch that must be held at the same time as another (a second lamp on a key gate or lift), and a crew of 4 adds plates in the same way, so every member holds something down at least once. Where a second Heavy can stand in for the crate, it may.
  - Each room comes with a scripted solution for crews of 2, 3 and 4, and a test plays each one through the rules: in the scripted order, in the order the game deals that room's roles, and back to front, on two seeds.

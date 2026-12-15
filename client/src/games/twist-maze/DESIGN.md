# Twist Maze (turn the maze, get out)

Top-down and co-operative. The maze has round turntables ("plates"), each in one player's colour. You turn yours by standing on a switch of your colour and pressing **Turn**. Everyone must reach the gate together, so the room shouts: "Wait!", "Now!". Self-contained: no platform kit.

- **Players:** 2–12. Levels are built for teams of 2–4. 2–4 players are one team on one maze; 5–8 make two teams and 9–12 three, each team on its own copy of the same level, racing side by side.
- **Rules:**
  - A level is a grid maze: walls, floor, plates, switches and a gate in the outer wall. Players walk freely (no grid snapping) and pass through each other, so nobody jams a one-tile corridor.
  - A plate is a round 3×3 piece of the maze: wall corners, a floor middle, and four arms that are each open or walled, so it reads as a straight, a bend, a T or a cup. It turns a quarter at a time, always the same way (clockwise or anticlockwise).
  - Each plate belongs to one player and is drawn in their colour, and so are its one or two switches, which a dotted line joins to it. Only the owner can use them: stand on one, press **Turn**, and the plate turns a quarter. Some switches sit on a plate and ride round with it.
  - A turn is a 0.4 s wind-up, then 0.6 s of turning. From the wind-up the rim is sealed: nobody steps on or off. Anyone across the rim when it seals is nudged fully on or fully off, by where their middle is. Riders turn with the plate, walls and all, so a turn can never leave anyone inside a wall.
  - A team escapes the moment all its connected players stand in the gate together. Stepping back out is allowed.
  - Each level has a clock (60–120 s). One team: the level ends on escape or time up. A race: once the first team escapes, the rest get 20 s at most ("Hurry"); the level ends when every team is out or time is up. A failed level scores nothing and play moves on.
  - **Reset:** hold **Reset** to vote. When more than half the team's connected players have voted within 8 s, their copy starts over (players to the starts, plates as at the start). The clock keeps running.
  - 6 levels in order, from level 1 (host option `Levels`, 3–6). A "Level 2" card with the level's name sits between levels.
- **Phone:** `gamepad`.
  - Joystick `move` (analog).
  - **Turn** (`rotate`, the player's colour): lit while standing on a switch you can use or a step from one (250 ms of walking), grey otherwise. A press up to 250 ms early (still walking on, or the plate still settling) waits for it.
  - **Reset** (`undo`, secondary, hold to fill); its pips show the team's live votes.
  - Status strip: levels escaped (the score's own star, no second one); `Safe` with a tick (good) while in the gate.
  - When the level ends: a message, `Escaped` (good, a tick, with the team's place in a race) or `Time` (bad).
- **TV:**
  - The whole maze in theme colours (`world-ground`, `world-wall`, `world-wall-edge`), the gate in `good` (`world-item` is white on the light themes' cream floor).
  - Each plate has a rim in its owner's colour with a curved arrow on it showing which way it turns.
  - Before a turn: while the owner stands on a switch, the rim glows, the dotted line brightens and a tinted ghost of where its path will lie after the turn is drawn over it, so everyone sees what a press would do. On the press the arrow sweeps round the rim and the plate shakes; then it turns smoothly with its riders.
  - The gate shows one empty dot per connected team member; each fills with a player's colour while they stand in it. The dots sit on the wall at both ends of the gate (or on the wall just outside it), where nobody standing in the gate covers them.
  - Shared level timer (music goes `tense` for the last 15 s), shared score strip (levels escaped), name tags last (scale 0.72 at least, about 20 px, up to 1 on big tiles; avatars at least 36 px; a tag that would cover another goes over the head).
  - Splits: one copy fills the area under the score strip; two sit side by side in halves; three in three columns. Four never happen (12 players make three teams of 4); if ever needed, a 2×2 grid. The arrangement goes by the number of teams only, so it stays the same from level to level; each maze is as big as fits its place. The room kept for the strip is set at the start by the player count (two rows from 11 players), and no copy reaches under the clock, so nothing moves mid-game. In a race, a row over each maze: its team's avatars from the maze's left edge, votes at its right; an escaped copy gets a big place badge.
  - Votes to start over: a chip (turn-back arrow and one dot per vote needed) standing in the margin left of a lone maze, or in a race's row over the maze.
  - Race furniture (rows of avatars, place badges, "1st out", Hurry) only while there is more than one team: once kicks leave one team it plays like a lone team, though the final places still go by levels escaped.
  - Sounds: `tick` wind-up, `whoosh` turn, `bounce` as it locks, `pickup` into the gate, `goal` on escape, `timer-end` on time up.
- **Results:**
  - One team: everyone shares first place (it is co-operative).
  - Teams: placed by levels escaped, then by total escape time (less is better); equal teams share a place, and a team's players share its place.
  - Awards, only when earned: Most turns; First out (most often first into the gate); Most rides (times carried on a plate).
- **Parts:** joystick, big button (two), status panel.
- **Tuning** (starting values):
  - Walk 3.4 tiles/s; player radius 0.3 tile; corner help slides a player up to 0.35 tile into an opening.
  - Wind-up 400 ms, turn 600 ms, then 200 ms before that plate can turn again. Turn lights and a press waits 250 ms early.
  - Level clocks 60, 75, 90, 90, 100, 120 s; hurry 20 s.
  - Reset hold 1200 ms; a vote lasts 8 s.
  - Mazes 13×9 to 15×11 tiles; tile size fits the view, at most 96 px (about 40 px with three copies).
- **Joining:**
  - Late joiners wait as spectators and play the next game (platform).
  - Disconnected: drawn asleep, stick reads zero. Their switches work for any teammate (drawn with a neutral dashed ring) and the gate stops waiting for them. Back: they carry on where they stand.
  - Kicked: gone at once; their switches work for any teammate for the rest of the level. At the next level owners are dealt again for the new team size, and a team left with one player joins the smallest other team (if that is full, all teams are dealt again).
  - Kicks that leave one player in the whole game: below the 2-player minimum, so the platform ends the game at once with no scores, and the game stops cleanly (its timers and handlers go quiet). Tested.
  - Host refresh: mid-level, the current level replays from its start with a full clock; earlier results are kept. Between levels it goes on to the next level with the finished one kept; after the last level, straight to the results. Checkpoints at each level's start and end: level, teams, results, award counts.
- **Secrets:** none; everything is on the TV.
- **Levels:** each level has its own map for teams of 2, 3 and 4, on the same idea (Two Ways keeps one set of walls and moves only starts and owners), so every player owns at least one plate.
  1. **Hello Turn**: everyone starts shut in a pen; your switch is in your pen and turns the plate that frees a teammate.
  2. **Ferry**: cup plates carry riders through walls; no owner can ride their own, so owners take turns ferrying each other.
  3. **Crossing**: a straight plate at a crossroads lets teammates down from side pens and then across; its owner turns it while they stand on it, and the pens' own switches open the way on.
  4. **Relay**: a chain of bend plates with their switches on board: everyone climbs on, the owner turns it, and the next plate's owner takes over. The last drop is a cup turned from the bank, so its owner sends the rest down and stays behind, and a ferry turned from below fetches them.
  5. **Two Ways**: two bend plates in one wall turn opposite ways, so one crossing takes a single press and the other two; door plates on a side room and on the gate come first.
  6. **Last Out**: the plate in front of the gate is turned from inside the gate, so its owner must get out first and bring the rest through.
  - Bigger groups: teams of 2–4 from a seeded shuffle dealt round-robin (sizes differ by one at most), each on its own copy of the level, side by side, as a race.
  - Not solo: every player must be in the gate, and each plate turns only for its owner. Tests: a solver shows each level escapable for teams of 2, 3 and 4; a scripted run plays each solution through the real rules; random turns under players never leave anyone in a wall. A solo search, over-approximating what people can do, shows on every level, team size and seat that nobody can watch (each seat's own plates are needed even with every other plate open to anyone, as when their owners sleep) and nobody can get out alone (the rest asleep or kicked, every switch open); a fuzz on the real rules checks a lone walker never gets further than the search says.

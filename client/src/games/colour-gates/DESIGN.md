# Colour Gates

Side view. Every player has gates in their own colour that only they can walk through; plates open them for everyone. The crew opens the way for each other until all of them stand in the exit. Category `puzzle`, 2-12 players, about 10 minutes.

## Players
- 2-4: one crew, one level on the whole TV. Pure co-op.
- 5-12: crews of 2-4, as even as possible, fewest crews: 5 = 3+2, 6 = 3+3, 7 = 4+3, 8 = 4+4, 9 = 3+3+3, 10 = 4+3+3, 11 = 4+4+3, 12 = 4+4+4. Each crew plays its own copy of the same levels; the copies race.
- Crews are drawn by the game (seeded shuffle), then swapped so close colours (Grape/Orchid, Sky/Teal, Cherry/Bubblegum and the like) land in different crews. They stay together all game.
- Each crew member gets a mark by seat order in the crew: star, heart, moon, bolt (all four are kit icons, so the phone can show them).

## Rules
- **Gates**: blocks in a player's colour, with that player's mark on every tile. Solid for everyone except their owner, who walks (or drops) through. Doors, ledges and floors can all be gates.
- **Plates**: floor buttons in a player's colour and mark. Only the owner presses one, by standing on it. While it is pressed, every gate of that colour stands open for everyone, and lifts tied to it rise.
- **Lifts**: neutral moving platforms with a colour band and mark; they rise while that colour's plate is pressed and sink back when it is let go. Anyone rides them. Once someone has left the crew (kicked or gone; not asleep), every lift also rises while a member rides it, so the rest can always get back up.
- **Exit**: an arch with one slot per crew member. A member stands in it to fill their slot; stepping out empties it. All slots full for 0.6 s clears the level.
- Players pass through each other: no stacking, no shoving. There are no pits or hazards; nobody dies.
- A gate never closes on someone standing in it; it waits until they are out.
- **Reset**: any member holds Reset to vote. More than half of the awake crew (2 of 2, 2 of 3, 3 of 4) within 10 s puts the whole crew back at the level's start.
- **A level**: the crew appears at its start spots, a 1.5 s "Level 2" card plays on its copy, then it plays until the exit clears. The first card of a game (or after a refresh) waits 0.9 s for the platform's GO to go.
- **The game**: five levels in a fixed order. In a race, each crew moves on the moment it clears a level. When the first crew clears level 5, the rest get a 60 s last call. Hard cap 10 minutes, with the TV clock shown for the last 60 s.
- **No one-player finishes**: the exit needs every member, asleep or not; only the owner passes a closed gate or presses a plate; every level is built so each member must hold the way open for someone else at least once. Putting phones down changes none of that: the crew waits for its sleepers.

## Phone
- `gamepad`. Left: joystick, `horizontal`. Right: **Jump** (primary, `go` icon), **Reset** (secondary, `undo` icon, hold 0.8 s, pips show votes against votes needed).
- Status strip: the player's mark icon, pips for levels cleared out of 5, title **Home** (good) while in the exit.
- Crew done in a race: `message` with `trophy`, **Done** and the crew's place. Asleep and kicked screens are the platform's.
- How-to bullets: "Your colour lets you through", "Plates open gates", "All reach the exit".

## TV
- 1 crew: the level (24 x 12 tiles, 68 px tiles) fills the stage under the score strip and clear of the round clock; avatars about 69 px.
- 2 crews: two bands, one above the other, each showing the level's full width at 56 px tiles. Its camera follows the crew up and down. Beside each band, a panel with the crew's faces, marks and level pips.
- 3 crews: a 2 x 2 grid at 56 px tiles, each camera following its crew; the fourth cell is the race board (one row per crew: its faces and level pips). Four copies never happen: crews hold up to four, so 12 players make three crews.
- Every view sits in the kit's play area for the players the game starts with: clear of the score strip (two rows at 11-12 players) and of the round clock, and never moving during the game.
- In split views avatars are drawn at least 56 px across (the copies are zoomed rather than shrunk), and a member outside their copy's view shows as a 60 px face with a pointer at its edge.
- Members on one spot (they pass through each other) are drawn fanned out sideways, and name tags that would cover each other stack upwards, so nobody hides behind a crew-mate.
- Each copy shows "3/5" in its corner. The score strip shows each player's crew's levels cleared.
- At a glance: gates solid or dashed-open, plates up or sunk and glowing, exit slots filling in colour, reset icons over voters, last-call clock.
- Each avatar wears its mark as a small badge beside the name tag, so a player can match themselves to their gates by shape as well as colour.

## Results
- One crew: the whole crew shares first place.
- Several crews: by levels cleared, then by who cleared their last level first; crew-mates share their crew's place; crews equal on both share a place.
- Awards: **Gatekeeper** (most times a crew-mate went through your gate while you held it open), **First home** (most levels first into the exit).

## Parts
Joystick, big button, status panel.

## Tuning
- Run 6 tiles/s, full speed in 0.08 s, 70% control in the air.
- Jump peaks at 2.4 tiles after 0.36 s, falls 1.4x faster; 0.1 s grace off ledges, 0.12 s early-press buffer. So 2-tile steps are climbable, 3 tiles need a lift, gaps up to 3 tiles can be jumped.
- Bodies are the kit's 48 px square (0.75 tile), drawn 1.35x so the face reads; one-tile tunnels fit.
- Lifts rest on the floor (nobody can be shut under one), 3 tiles/s up, 2 tiles/s down; a lift stops rather than crush. Gates open or close in 0.2 s. A plate lets go 0.1 s after the feet leave it.
- Exit 0.6 s; level-cleared pause 2.5 s; reset vote hold 0.8 s, lasts 10 s.
- Five levels, 10 min cap, 60 s last call.

## Joining
- Late joiners watch and play from the next game (platform).
- Kicked: gone at once. Their colour goes neutral in their copy: gates stand open, their plates work for anyone, the exit stops waiting for them, and lifts rise under a rider. The rest play on, and a crew of one plays on alone (every version can be finished that way, by any part of the crew left).
- Disconnected: asleep where they stand, drawn asleep (a sleeper on a plate keeps it pressed). Their colour stays theirs however long they sleep: their gates stay shut, their plates stay theirs and the exit waits for them, so the crew waits (the host can kick a sleeper who never comes back). Reconnecting, they carry on where they stand. A player already disconnected when the host refreshes is asleep from the refresh.
- Host refresh: each crew restarts its current level; crews, levels cleared, clear times, awards and time left are kept. Checkpoint whenever any crew starts or clears a level; in the pause after a clear the crew is saved on its next level, so a refresh never replays or skips one.

## Secrets
None. Everything is on the TV.

## Kit use
- Leans on: tiles and tile collision (walls, floors), gravity and jumping, moving platforms (lifts, sent with `sendPlatform`), the level data format, a fit camera for one crew and zoomed follow cameras for split views, tile drawing from theme tokens, `formTeams`.
- Needs from the kit: (1) a per-body solidity test, so a gate tile is solid for all but one body; (2) moving platforms whose target the game sets each step, that stop rather than crush; (3) several independent worlds and cameras at once, one per crew copy.
- Adds in its own folder: gates, plates, lift links, the exit, crews and marks, the reset vote, the race and scoring, the mark art, and the levels as data (the kit's format plus a legend: gates and plates per crew slot, lifts tied to a slot, start spots, exit).

## Levels
Each level is hand-built three times, for crews of 2, 3 and 4. Teams are the crews above; every crew plays the same version for its size. A scripted test solves every version. A search on the real rules and physics (`search.ts`, run by tests/games/colour-gates-need*.test.ts) shows, for every version and member, that some crew-mate cannot reach the exit unless that member holds a plate (walks, jumps held or let go at once, walk-off jumps in coyote time), and that a member left alone can still finish. A sweep of real inputs over every roofed trapdoor keeps its owner at least 8 px short of the far side (16 px short as tuned).
1. **Leapfrog**: a row of gates, one per member, each member's plate just past the next member's gate. Teaches gates and plates.
2. **Lift**: the exit is on a high shelf; plates on the floor lift the others up, and a plate on the shelf brings the last one up.
3. **Trapdoors**: floors made of gates; each owner drops through their own floor into the hall below while the others cross on top, and a lift brings them back. Each stretch is too wide to jump (7 tiles, for 2) or 3 tiles under a brick roof one tile up (for 3 and 4), so its owner cannot help dropping.
4. **Swap**: the crew starts split between two rooms whose gates are each other's colours, and meets at an exit in the middle.
5. **Tower**: three floors and a relay of lifts up both sides; each lift rises on another member's plate (bigger crews add gates at the top and bottom).

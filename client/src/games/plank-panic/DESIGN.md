# Plank Panic (PLAN 6.8)

Stay on the planks, push the others off. 2 to 12 players, best of three rounds.
Numbers are named constants in `world.ts`, `host.ts` and `maps.ts`.

## Rules

- **Maps:** four hand-made walkway maps over a drop (Crossroads, Ring, Ladder,
  Islands), each mirror-symmetric both ways. Every round is on a different map, in
  an order drawn at the start and saved.
- **Walking:** the stick, with a little slide (about 45 px from full speed).
- **Push:** shoves every rival whose feet are within 100 px and 0.9 rad either side
  of where the pusher faces (the drawn sweep is exactly that wide). The pushed one
  slides away and can't steer for 280 ms. A miss lunges the pusher forward. The
  button rests 850 ms (the game takes a push after 700 ms).
- **Knocks:** walking hard into someone (260 px/s or more) knocks them for a moment.
- **Falling:** a walker stands on its feet, where its shadow is. It falls when its
  feet are more than 10 px past every plank. Three lives. It comes back 1.5 s later
  on a lasting plank away from rivals, safe for 2 s (it can't be pushed, the edges
  hold it) or until it pushes.
- **Credit:** a fall within 1 s of a push or a hard knock counts for whoever did it
  ("Out / by Sam", and the Most knock-offs award). A knock by someone who was just
  pushed passes the credit on to their pusher.
- **Crumbling:** sections crumble from the outside in, mirror images together: the
  first at 20 s, then one every 7 s, each flashing and cracking 2.5 s ahead. The
  core never goes. A "Crumbling" banner comes with the first.
- **A round:** the last one standing wins it. At 100 s, the most lives left wins;
  level at the top is a draw.
- **The game:** first to two round wins, three rounds at most. Places go by round
  wins, then rivals outlasted; level shares. Awards: Most knock-offs, Most shoves.

## Spawns

Each map has four spawn orbits: a corner pad (4 spots), the side pads (2), the top
and bottom pads (2), and one more (4). Seats fill them in that order, so two
players start as mirror images through the middle and four in the four corners.
Three players take both side pads and the bottom pad, so each has its nearest rival
as far away. At every count no two start within 152 px (a push and a body).

## The TV

- The whole map on one screen. It is wide and low (planks from y 353 to 987), so a
  walker at the top edge has its name tag (scale 0.8) under the score strip at its
  deepest (two rows of cells with hearts, 6 to 8 players: 226 px plus its shadow)
  and the clock. It is placed once and never moves.
- Lives: hearts in the score strip, and dots under each walker.
- "Name is out" banners only once five or fewer are left, and one at a time.

## Phones

- Playing: joystick, Push with its cooldown, hearts and round-win pips. After a
  fall: "Fell", Push greyed until back; a shield while safe.
- Out: "Out", the place, and why: "by Sam", "Crumbled" or "Fell".
- Round end: "Round win". In a draw, "Draw" for those level at the top (the
  survivors with the most lives at 100 s, or the last ones out in the same moment);
  any other survivor gets "Time" and its place.

## Room events

- A late joiner waits for the next game.
- A dropped phone's walker stands still, asleep on the map and in the strip, and
  carries on when it is back.
- A kicked player leaves the map at once. One left standing ends the round; one
  left in the room ends the game.
- Host refresh: saved at each round's start and end (round, maps, wins and the
  stats for places and awards). Mid-round, the round is played again on its map
  with earlier wins kept. In the break, the next round starts with the round just
  played counted. After the deciding round, the game goes straight to the results
  (the phones show their places meanwhile).

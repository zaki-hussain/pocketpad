# Snowball Fort (design)

Two sides, two snow forts, a frozen creek between them. Lob snowballs over the walls; the walls crumble.

## Players

- 2–12, dealt into two sides at the start (shuffled, then alternately): Left (`team-1`) and Right (`team-2`). 1v1 is a duel, 6v6 a full battle; the field and forts are the same at every count.
- Odd counts leave one side a player short. That side gets an edge, k = bigger side ÷ smaller side: each of its players has round(3k) hearts (at most 6) and winds up and reloads k times faster (3v2: 5 hearts, 1.5× faster).
- Sides stay together for the game. If kicks leave them two or more apart, one player moves across at the next round start, and k is worked out again every round.

## Rules

- Each side stays in its own half; nobody crosses the creek. Walk with the stick.
- Hold **Throw** to wind up: you plant your feet, the stick turns your aim, and the landing marker slides out from you. Let go to lob. A tap is a short lob, a full wind-up reaches deep into the other fort.
- A snowball leaves the hand above every wall and flies in an arc, so it is only low as it comes down. Then it hits the first thing it meets: a wall block (which loses a layer) or an enemy (who loses a heart, gets a small shove and a moment of safety). Teammates are never hit, and a side's own walls never stop its snowballs. Where it lands it splats, hitting any enemy right there.
- So a wall shields whoever hugs it, and shorter walls shield less. Each standing block also casts a shadow away from the thrower, 20 px a layer deep behind it: a snowball that would come down in the shadow clips the block instead, and a player standing in it is never hit by that thrower (a splat beside them, or one that lands just past them, included). Blocks have three layers; the third hit knocks a block down.
- No hearts left: you are out, buried in snow where you stood, placed in the round by going out: everyone still standing, plus one (going out in the same step shares it).
- A side with nobody standing loses the round; both emptied in the same step is a draw.
- **Thaw** at 60 s: every wall loses a layer every 4 s until none is left. At 90 s, the side with the larger share of its starting hearts left wins; equal shares are a draw.
- First side to 2 round wins takes the game; after 5 rounds, most round wins, else a tie.

## Phone

`gamepad`: joystick (walk, and aim while winding up); one button **Throw** (`throw` icon, charge meter, reload ring); status strip with your side (`arrow-left` + **Left**, or `arrow-right` + **Right**), your hearts, and your side's round wins as pips. Out: `message`, **Out**, your place in the round, "by Sam", tone bad. Round end: **Round win** (crown) for the whole winning side, **Round lost** for anyone still standing on the other, or **Draw**.

## TV

- The whole field below the score strip and the round clock, at the same place for every player count: snowy ground, the creek down the middle, a pennant in each side's team colour at the top of its half with how many of the side are still standing (a little figure and a number) and a star per round won.
- Snow walls as raised blocks that visibly lose height and crack with each hit; a fallen block leaves a flat heap.
- Each player: their avatar in their own colour, a ring under the feet in their side's colour, hearts beneath, name tag on top (0.8 scale, about 22 px; 0.72 for players out). Near the top edge the tag goes under the hearts, so no tag reaches the pennants or the clock.
- **Where a held throw will land:** while Throw is held, a dotted arc in the thrower's colour runs to a ring on the ground. It shows the real landing: if a wall is in the way, or the spot is in a block's shadow, the ring sits on that block, dashed, and nobody will be hit. It grows with the wind-up and shimmers at full reach. After the throw the ring stays until the snowball lands, so the target can dodge; if the block in the way falls first, the ring moves on to where it will now land. Rings are drawn over walls and players, so none is hidden.
- Snowballs are drawn raised by their height, with a shadow on the ground; splats fade on the snow.
- Score strip: Left players first, then Right, each with hearts, dimmed when out. When the hearts would wrap the strip to a second row (above 6 players, or 6 with a side's extra hearts after a kick) it shows faces only, so it is always one row. Round clock top right. Banners: "Sam is out", "Thaw", "Left wins", "Draw". The card between rounds: "Round 2", "Left 1 – 0 Right".

## Results

The winning side shares 1st, the other side 2nd; a tied game puts everyone 1st. A player who moved sides is placed with the side they ended on. Awards: **Most hits** (hearts knocked off enemies) and **Wall breaker** (wall layers knocked off).

## Parts

Joystick, big button (charge meter and reload ring), status panel.

## Fort layouts

Four, each mirrored so both sides match, one per round in a shuffled order: **Long wall** (a front wall by the creek with two gaps), **Pillars** (four two-block pillars), **Zigzag** (three short staggered walls), **Corners** (L-walls top and bottom, open middle). Each also has two lone blocks near the back.

## Tuning (starting values)

- Field 1590×780 px from y 234 (a top-row avatar clears the clock, which reaches y 198; a bottom-row player's hearts end at y 1025), creek 30 px; blocks 60 px, three layers of 26 px. Pennants from y 148, between the strip (one row, to y 141) and the field.
- Walk 270 px/s; player radius 28, standing height 60.
- Wind-up 1.3 s to full; reach 120 → 1000 px (a tap reaches someone right across the creek); reload 0.6 s.
- Flight 0.40 → 0.85 s; the arc rises 0.3 × reach above the line from an 80 px hand (walls are 78 px); snowball radius 12, splat radius 30.
- A block's shadow: 20 px a layer (60 at full height) behind its footprint widened by a snowball.
- 3 hearts; 0.6 s of safety and a 40 px shove after a hit.
- Thaw at 60 s, a layer every 4 s; round limit 90 s; break 2.6 s.

## Joining

- Late joiners watch from the waiting screen and play from the next game.
- A disconnected player stands still, drawn asleep, and can still be hit; a wind-up in progress is dropped. They pick up where they were when back.
- A kicked player leaves the field at once, with their snowballs in flight. If their side is then empty, the other side wins the round.
- A host refresh replays the current round from its start, in the same fort, with round wins, sides and award counts kept. Each round is also saved as it ends, with the win counted: a refresh in the break goes on to the next round, and one after the deciding win goes to the results (the phones show each side's place under the countdown).

## Secrets

None: aims show on the shared TV on purpose.

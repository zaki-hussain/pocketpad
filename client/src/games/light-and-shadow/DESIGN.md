# Light & Shadow: design

Side view, one screen per level, working together. Each player is **Light** or **Shadow**. Glow blocks are lit while a lamp shines on them and dark otherwise. Light players can stand only on lit blocks and Shadow players only on dark ones; to the other side a block is air. Levers and plates switch lamps, so every flip changes the path for the other side, and can drop a teammate who is standing on the wrong block.

## Players
- 2–12. Teams of 2–4: 2–4 players are one team, 5–8 are two, 9–12 are three, sized as evenly as possible (7 → 4 + 3). Teams are named Lantern, Candle and Torch.
- In a team the roles split as evenly as they can (2: 1 + 1, 3: 2 + 1, 4: 2 + 2). Roles change every level, so everyone plays both sides, and in a team of 3 the lone role passes round.
- With more than one team, each team plays its own copy of the same level, and the copies race side by side on the TV.

## Rules
- A game is the 6 levels in order. A level ends when every team has cleared it, or when its clock (150 s) runs out. Once one team clears, the rest have at most 45 s left.
- A team clears a level when all its awake members stand at their own door at once, with at least one awake Light at the sun door and one awake Shadow at the moon door. Leaving a door un-counts you, so you can still go back and help.
- **Flip** works within reach of a lever and toggles every lamp wired to it. A **plate** inverts its lamps while anyone awake stands on it. Stone is solid for everyone. Players pass through each other, so nobody stands on a teammate's head.
- Falling out of the level, or being caught inside a block that just became solid for you (and more than half a tile deep), puts you back at your side's start after a short puff.
- **Reset:** hold Reset. When two members of a team have held it within 10 s (one, if only one is connected), that team's copy starts over. Its clock keeps running.
- **Scoring:** clearing a level gives each member a star, and the first team to clear it gets one more each (only with two or more teams). Ties on stars go to the lower total clear time (an uncleared level counts as 150 s). Equal on both shares the place, so a lone team shares first.

## Phone
- `gamepad`: joystick `move` (horizontal); buttons **Jump**; **Flip** (`bolt`, disabled unless a lever is in reach); **Reset** (`undo`, secondary, hold 1.2 s, pips for the team's votes).
- Status: `sun` icon and **Light**, or `moon` and **Shadow**, with the player's stars. While at their door it says **Home** (good).
- Team cleared, waiting for the others: `message`, `star`, **Cleared** (good). Clock ran out: `message`, `clock`, **Time** (warn). Buzz `turn` only when a player's side changes (a new level, or a teammate leaving), `hit` on a fall, `win` on a clear. A refresh after the last level shows `message`, `star`, **Done** until the results.

## TV
- Play area: the kit's `playArea`, clear of the score strip (laid out for two-digit stars from the start, so nothing moves when a count reaches 10) and of the round clock. Copies follow the kit's `splitViews`: 1 copy fills it (24 × 12 tiles); 2 sit side by side; 3 take two on top and one centred below. With two or more copies each has a band over its stone frame holding its team tag (name and stars, in 28 px text like the name tags), so the tag never covers a lamp or a lever. When a whole team has gone, its copy is no longer drawn and the copies left close up (one copy left fills the area, with no tag).
- Each copy: a night backdrop of its own (`world-bg` darkening to `world-void`; the kit's backdrop is the pale `world-ground` sky, which would hide lit blocks), stone frame and ledges, lamps with beams falling straight down and stopping at stone, glow blocks lit or dark, levers that tip, plates that sink, dashed wires from each lever and plate to its lamps, and the two doors, each with a pip per awake member that fills when they are home (one pip at least: a side all asleep shows an empty pip).
- **Lit against dark, in every theme:** the light colour is the brightest of the world tokens (`world-item`, `world-ground`, `world-ground-2`) and the dark colour the darkest (`world-void`, `world-wall-edge`, `world-bg`), picked by luminance each frame. If they come out closer than 3:1, the pair falls back to `surface` and `ink`, which every theme keeps far apart for text. Colour is never the only cue: lit blocks sit inside a visible beam with a bright top rim and small ray marks; dark blocks have a hard outline in `world-line` and star specks, so they stand off a near-black Midnight backdrop and differ from brick-patterned stone. Beams take `glow` (Arcade neon), outlines take `wobble` (Sketchbook).
- Avatars: the kit's `drawBodies` with `ring`, 1.3 × the body and never under 56 px on screen, so they stay readable in split copies while the whole level stays in view; Light players have a soft light aura and a sun badge, Shadow players a dark aura and a moon badge, each badge 0.4 × the avatar and never under 26 px. Name tags from the kit.
- Levers are drawn over the avatars, so a player at a lever never hides it. Name tags are the SDK's, sized as the kit's; tags that would overlap (two players at their doors side by side) spread apart sideways.
- A flip snaps the beam on or off and ripples across its blocks; a fall puffs; a clear bursts both doors (rays in the light colour over the dark, and a ring in `good`, every theme) and puts a **Cleared** seal on the copy. Shared HUD: score strip (stars), level clock, banners ("Candle clears" when teams race, "Hurry"); a lone team's clear is the seal only.
- On a pale backdrop (Sketchbook's paper, where the light colour is under 3:1 against `world-bg`) beams are denser and pencil-hatched in the dark colour.
- Sound: lamp on `reveal`, lamp off `whoosh`, fall `fall`, home `score`, team clear `goal`, reset `crumble`, clock out `timer-end`. Music `chill`, `tense` for the last 20 s.

## Results
- Placements by stars, then total clear time; teammates tie with each other, and a lone team shares first.
- Awards: **Most flips** (levers flipped) and **First home** (most levels as the first of their team home), only if above zero.

## Parts
- Joystick, big button, status panel (the card shows joystick and button).

## Tuning
- Tile 64 px, smaller in copies. Body 48 × 48 (the kit's). Run 384 px/s (6 tiles/s). Jump 2.35 tiles with its apex at 330 ms (2-tile steps yes, 3 no), the kit's 1.6 × gravity falling; coyote 90 ms, jump buffer 120 ms (the kit's).
- Flip reach 72 px across and 36 px up or down from the lever, standing; a lever ignores flips for 0.4 s after one. Respawn 0.8 s, then 1 s of see-through safety: a block turning solid around them then does not send them back, the kit's world eases them out of it (checked again when the second is up). Squish nudge up to 0.5 tile.
- Level clock 150 s; hurry 45 s; Reset hold 1.2 s, 2 votes within 10 s.

## Joining
- Late joiners watch and join from the next game (platform).
- Disconnected: asleep where they stand and out of play: stick at zero, their body holds no plate down and throws no lever, and they are not needed at a door. A side whose only players are all asleep is waited for, so one side cannot do its part, drop its phone and let the other walk home; the host can kick a sleeper, which re-deals as below. On return they carry on from there.
- Kicked: gone at once. If their team has lost its last Light or Shadow, a teammate switches side and restarts at that side's start. A player left alone moves to the smallest other team still playing the level and starts in that copy. If every other team has cleared, nobody can finish alone, so the level ends there and then (their copy on Time); with a team again from the next level. A player left alone on a team that has already cleared stays put until the next level. If the last team still playing loses everyone, the level ends. Stars go with the player.
- Host refresh: a checkpoint at every level start and every level end (level, teams without anyone kicked, role turn, stars, clear times, award counts); at a level end it names the next level, or "all played" after the last. A refresh mid-level replays that level from its start with a full clock and the stars from before it; a refresh in the break goes on to the next level; a refresh after the last level goes straight to the results.

## Secrets
- None. The whole puzzle is on the TV.

## Kit use
- From the kit: running and jumping under gravity, tile collisions, the level format with custom tiles and things, `fit` cameras and `splitViews` (one world per copy, stepped side by side), stone drawn by the kit's themed tiles, `drawBodies` and name tags, `readPad` and `formTeams`. No movers, boxes, links or gravity flip; bodies pass through each other (the kit's default contact).
- Per-body solidity through the world's `solidFor` hook (glow blocks are solid or air per body, from its side and the lights), `overlapsSolid` for the squish, and look `'custom'` tiles drawn by the game.
- In this folder: lamps and their beam cells, levers, plates and wires, doors and home checks, roles and teams, squish and respawn, reset votes, scoring, and the drawing of beams, glow blocks, lamps and role badges.

## Levels
Hand-built for 2–4 on a 24 × 12 grid, each solvable by one Light and one Shadow, and each needing at least one flip or plate from each side. Known trade-off: in a team with two players on one side (every team of 4), that side can do all the work on Hold On and Seesaw if one of its players then drops their phone, because a sleeper isn't needed at a door. It needs a deliberate disconnect, so it is accepted as the price of a dropped phone never blocking the team. A side that can never throw a lever stands at least a tile (64 px) out of its reach, and the first spot a lever can be thrown from is on stone, so a flip never drops its own thrower. A test solves every level by script and plays the solution with the kit's physics; another searches every level with the real physics (walks, run-ups, held and tapped jumps, late jumps off ledges in the coyote window) with each side in turn doing no puzzle work, either side free to sleep and wake, and finds no state that clears: neither both home nor one side home while the other sleeps.
1. **First Light:** two gaps, one bridge lit and one dark, a lever on each far side: each crosses first, then flips for the other.
2. **Hold On:** two plates; each side holds one so the other can cross. The two-tile wall stands against the first gap with two tiles of floor before the second, so nobody jumps the second gap off its top.
3. **Light Walls:** lamps over glow columns: lit columns stop Light and let Shadow through, dark ones the other way round.
4. **Crossing:** the starts are swapped, each door is behind a wall only the other side can open, from a shelf only they can stand on.
5. **Climb:** two shafts side by side; each side climbs its own, and every lever is for the other shaft.
6. **Seesaw:** one pair of lamps, one on and one off, and two levers each wired to both, so every flip swaps which bridge is lit; each lever sits on a shelf only one side can stand on, one of them lit by a lamp of its own overhead, with no stone near it for Shadow to stand on.

Bigger teams play the same levels: extra members walk the same routes and bring spare hands (one holds a plate while another flips). The game tests play all six from the phones at 2, 3, 9 and 12 players (teams of two, three and four), and `play.ts` plays each solution with the kit's physics.

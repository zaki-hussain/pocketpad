# Lane Dash: design

Category `arcade`. Card: "Switch lanes, barge rivals". How to play: "Flick to switch lanes", "Grab boosts, tap Boost", "Barge rivals into crates". Music `action`, `tense` for each heat's final stretch. Host option: **Heats**, a stepper 1–5, default 3.

Apart from Kart Dash: on foot, no steering, no laps and no split screen. Three fixed lanes on one shared picture, a chaser instead of a lap count, and contact between runners is the heart of it.

- **Players:** 1–12, all on one track. The rules are the same at every count; only the starting grid (one row per three runners) and how often a crate row blocks two lanes (see Tuning) change with it. One player is a time trial against the roller.
- **Rules:**
  - A game is three heats (the option). Each heat is a sprint of about 45 s down a straight three-lane track to a finish line. Everyone runs by themselves at the same speed, with a little catch-up for anyone behind the leader; the stick only changes lanes, or eases off.
  - The track is generated from a seed per heat, the same for everyone. Crates fill one lane of a row (sometimes two, never three); mud patches slow you while you cross them; boosts sit in lanes and are grabbed by running through them. The first stretch after the start is clear.
  - **Lanes:** a flick up or down moves you one lane, with a quick hop. Holding repeats. Pulling the stick back eases off to 70% speed, to drop in behind someone.
  - **Crowded lanes:** you can't run through the runner ahead in your lane. You stay just behind them at their speed, and get a small draft boost while close behind, so you can pull out and overtake. A runner who has crashed still takes up room: get round them. Nobody is ever drawn on top of another runner.
  - **Barging:** switching into a lane where a rival is alongside you (overlapping along the track) barges them one lane further over, and you take their spot. If they can't go further (the rail, or another runner there), they are pinned: they stumble, and you bounce back to your lane. Two runners switching into the same spot, or into each other, clash: both bounce back. A barged runner can't be barged again for 1 s. Lane moves are resolved together in each step, so nobody wins on update order.
  - **Boosts:** you carry up to 3, and start each heat with 1. Boost is a 1 s surge. Boosting into the back of a runner knocks them aside into an open neighbouring lane (the one with more clear track ahead), and you pass. With no open lane, they stumble and you leapfrog over them. A runner who is down, or already being passed, can't be rammed.
  - **Crates:** running into one is a crash: you tumble for 0.7 s at a crawl, then blink for a moment. The crate smashes, so the lane is clear for whoever follows. A rival barged into a crate counts as a knock-in for the barger.
  - **The roller:** a huge rolling drum chases the pack from the left edge of the TV, a little slower than a runner but speeding up through the heat. It never falls more than a screen's width behind the leader, so the whole field is always on screen, and a runaway leader drags it forward. Caught by it means out for the heat.
  - **The finish:** when the line comes into view the camera stops, the roller rolls on across the screen, and everyone left races it to the line. Finishers are placed in crossing order; caught runners are placed behind every finisher, the last caught first. Crossing or being caught in the same step shares the place.
  - **Heat points:** one for each runner placed behind you, plus one for finishing (so one player still scores by finishing). The heat ends when everyone has finished or been caught.
  - **Start grid:** lanes filled across, rows one runner-length apart. Heat 1 in a random order; later heats in reverse standings, so the leader starts at the back.
  - **Winning:** most points after the last heat. Equal points: more heat wins goes first; still equal, they share the place.
- **Phone:** the `gamepad` template.
  - Left: the joystick (analog). Flick up or down for lanes; pull back to ease off.
  - Right: one button, **Boost** (`boost` icon), its pips showing boosts held (out of 3). The template needs a button; it carries the game's one optional choice: when to surge.
  - Status strip: your points and your place in the heat right now.
  - Buzz: `tap` when you grab a boost, `hit` when you crash, are barged or pinned, `lose` when caught, `win` for first across the line.
  - Caught: a `message` screen, title **Caught**, your place, tone `bad`, `skull` icon. Finished: title **Finish**, your place, tone `good`, `crown` icon for first. Between heats: title **Heat 2** with your points.
- **TV:** a side-on view of the track from a little above, scrolling sideways: the three lanes run across the whole width, one above the other, and runners head right. The wide TV gives the most track, so position across the screen is your place in the race.
  - Verges above and below with simple posts that scroll at their own pace; dashed lane lines; a rail along each edge.
  - Runners are the shared avatars at a size readable across the room, bobbing as they run, leaning forward, with dust puffs and a name tag under each, or over the head when the tag of the runner just behind would cover it. A runner and its tag fit inside its lane, so runners in different lanes never overlap. A boost leaves a streak in the runner's colour.
  - Lane hops show as a short arc with a streak. A barge is a burst at the contact point with the victim squashed sideways; a pin throws sparks off the rail; a crash is a tumble with the `hit` face and the crate breaking apart; boosting past someone pinned is a leapfrog.
  - The roller fills the left edge from top lane to bottom, striped and turning, with the ground shaking in front of it; runners near it show the `hit` face.
  - At a glance: the score strip (points; runners caught this heat are dimmed), and a thin progress line along the bottom with a dot per runner in their colour, the roller as a dark wedge and the finish flag at the end.
  - Sounds: `whoosh` (lane hop, soft), `push` (barge), `bounce` (pin or clash), `hit` and `crumble` (crash), `pickup` in the runner's note (boost grabbed), `boost` (boost used), `lap` (crossing the line), `eliminated` (caught), `round-end`.
  - Between heats: a **Heat 2** card with the leader's name under it.
- **Results:** placed by total points (ties as in Rules). Awards: **Most barges** (barges that landed) and **Most boosts** (boosts grabbed), each only when above zero.
- **Parts:** joystick, big button, status panel.

**Tuning** (set by eye and by a simulated field of 1, 4 and 12 runners, until someone plays on real phones; stage pixels):

| What | Start |
|------|-------|
| Run speed / avatar size / lane height | 480 px/s / 92 px / 228 px |
| Lane hop / flick / repeat while held | 0.14 s / stick past 0.55, re-armed under 0.3 / every 0.32 s |
| Ease off / draft / catch-up | 70% speed with the stick back past 0.55 / +10% within 300 px behind someone in your lane / up to +20%, in full 1,050 px behind the leader |
| Boost | +40% for 1 s; carry 3, start with 1 |
| Barge reach / barged stumble / pinned / clash | within 112 px along the track / 0.4 s at 70% / 0.5 s at 60% / 0.3 s at 70% |
| Crash / mud | 0.7 s at 20%, then 0.6 s safe from crates / 50% across a 300 px patch |
| Roller | starts 450 px behind the back row, 80% of run speed rising to 94%, never more than 1,050 px behind the leader; its front edge 140 px from the TV's left |
| Heat length / camera stop | finish at 21,000 px (about 45 s) / line held at x 1500; no heat runs past 90 s |
| Crate rows | 380–640 px apart, closer later; two-lane rows in 1 of 4 with up to 6 runners, 1 of 8 above; boosts only in a lane open through the next row too, none on the start straight |
| Grid | rows of three, 120 px apart |

**Joining:**

- Late joiners wait as spectators (the platform's waiting screen) and join from the next game.
- A disconnected runner keeps running in their lane, drawn asleep; crates, barges and the roller still count. Back in, they carry on from where they are, or from the next heat if caught.
- A kicked runner vanishes from the track and the strip at once; if everyone left has finished or been caught, the heat ends.
- A host refresh replays the current heat from its start line on the same track. Checkpoint at every heat start: `{ heat, seed, points, wins, barges, grabs }`.

**Secrets:** none. Everything happens on the TV.

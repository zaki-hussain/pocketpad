# Water Fight

A back garden on a hot day, a toy squirter each. Spray rivals, refill at the fountains,
stay dry: the wetter you are the slower you walk, and soaked through you're out.

## Players

- 2 to 12. A fresh garden each round, sized by the count (18×9 tiles for 2–4, 22×11
  for 5–8, 26×13 for 9–12) and scaled to fill the screen, so a duel is drawn closer.
- Fountains: 2 for 2–6, 3 for 7–9, 4 for 10–12. Spawns round the edge, opposite
  corners first, seats shuffled each round.

## Rules

- Hold **Squirt** for a stream of drops while the tank lasts. Drops stop at hedges and
  never wet their owner. Each drop that lands is 1 soak; 28 is soaked through, out for
  the round. A full tank (32), every drop landing, soaks one player through.
- Soak slows you, down to half speed just before you're out. Squirting slows you too.
- Fountains: stand on the wet paving round a basin to refill, any number at once. The
  basin is solid and blocks drops, so it is cover as well.
- Towel: from 15 s one appears now and then on open lawn; grab it to dry off fully.
- Rain at 60 s (banner "Rain"): everyone soaks slowly, faster every 10 s, and towels
  stop, so the driest lasts longest and every round ends by about 95 s.
- Last one dry wins the round. Soaked in the same step: a shared place, or a draw if
  they were the last. Still dry at 110 s: a draw. First to 2 round wins; after 4
  rounds, most wins.
- How-to: "Steer to walk and aim", "Refill at fountains", "Soaked through is out".

**Aiming: where you walk, with a gentle assist.** You face the way you walk (a hard turn
turns you on the spot first) and keep facing it when you let go. A drop bends towards
the closest rival in range within 15° of your facing, if no hedge is in the way. Why:
- It is Tank Tussle's "steer to aim", so the sister games teach each other.
- It makes the chase: to spray someone you must face them, so fleeing to a fountain
  turns your back, and squirting slows the chaser, so a runner can get out of range.
- Auto-aim would hit on almost every press, pick the wrong target in a crowd of 12 and
  let you spray while running away, so dodging would stop mattering. The narrow assist
  only forgives a thumb on a phone stick and a TV across the room.

## Phone

- `gamepad`: joystick; one button **Squirt** with 8 pips for the tank (4 drops a pip).
  Empty, it reads **Empty** until a refill.
- Status: 4 hearts for how dry you are (7 soak each, as on the TV strip) and 2 pips for
  round wins; tone `warn` on the last heart. A hit buzzes `hit` (at most every 0.6 s);
  a full refill buzzes `tap`.
- Out: `message`, **Out**, place, "by Sam" or **Rain**, `bad`. Last one dry: crown,
  **Round win**, `good`. Draw: **Draw**.

## TV

- The garden fills the stage below the score strip: striped lawn (`world-ground`,
  `world-ground-2`), hedges (`world-wall`, `world-wall-edge`), stone basins with a
  bubbling jet, wet paving round them. Rain: streaks and ripples over a darker yard.
- Each player holds a chunky squirter in their colour, pointing where they face.
  Drops are in the shooter's colour with a white glint, so it shows who sprays whom.
- Under each player: the tank as 8 dots in their colour (the phone's pips) and a soak
  bar, `warn` on the last heart. The wetter, the more they drip and the bigger the
  puddle under them; a hit shows `hit`. Soaked: they sit in a puddle and fade, banner
  "Jo is soaked".
- Score strip: round wins and the 4 dry hearts each, out players dimmed. The HUD timer
  counts down to the rain. Name tags above players, drawn last.

## Results

- Placed by round wins, then soak-outs; still equal shares the place. Awards when
  earned: **Top soaker** (most soak-outs), **Sharp shot** (most drops landed).

## Parts

- Joystick, big button, status panel.

## Tuning

- Player radius 24, avatar 52 (px on the biggest garden). Walk 300 px/s, turn 12 rad/s,
  squirting ×0.7, soak ×(1 − 0.5 × soak / 28).
- Drops 16/s at 800 px/s for 0.5 s (range 400), spread ±3°. Tank 32 (2 s). Soak-out 28.
  Assist ±15°. Refill 24 drops/s within 1.6 tiles of a basin (empty to full 1.3 s).
- Towel from 15 s, every 12–16 s, one at a time, 10 s. Rain from 60 s at 0.5 soak/s,
  +0.25 every 10 s. Backstop 110 s, break 2.6 s.

## Joining

- Late joiners wait for the next game. Kicked: gone at once with their drops in the air;
  the round end is checked.
- Disconnected: stands still, stops squirting, drawn asleep, can still be soaked. Back:
  the controller returns with the current tank and hearts.
- Host refresh: the round replays from its start in the same garden (seed in the
  checkpoint), with round wins, soak-outs and drops landed kept.

## Secrets

- None.

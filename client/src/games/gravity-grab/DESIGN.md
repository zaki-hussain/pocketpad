# Gravity Grab

A side-view arena on one screen. Everyone walks the floor or the ceiling under their own gravity. **Flip** turns your gravity over, and anyone touching you flips with you: catch a rival under a gap or a row of spikes, flip, and drop them. Unlike Flip Run, nothing runs by itself and the screen never scrolls; it is a fight for position.

- **Players:** 2–12. The arena is 24 × 12 tiles for 2–6 players and 32 × 16 for 7–12, framed whole in both (the big one has smaller tiles). Spawns alternate floor and ceiling, spread evenly. Crowds stand shoulder to shoulder, so in big games one flip often grabs two or three.
- **Rules:**
  - Gravity is per player: down (on the floor) or up (on the ceiling, drawn upside down). The stick walks left and right on screen, whichever way up you are. No jump: you cross gaps and reach platforms by flipping.
  - **Flip** works on the ground or in the air, then rests for 1 s. Everyone touching you at that moment takes your new gravity and is dizzy for 0.4 s (cannot flip). Two touching players who flip in the same step flip only themselves.
  - Hazards: gaps in the floor and ceiling open onto the void, and spike strips line some surfaces. Leaving the arena through a gap, or landing on spikes, is a drop: a heart lost, back in 1.5 s on solid ground farthest from rivals, safe from grabs for 1.5 s.
  - A drop is credited to whoever last flipped you, if you have not landed since. Falling on your own costs the heart and scores nobody. A grabbed player who flips back and lands safely makes a save.
  - Three hearts each per round. No hearts left: out for the round. Last one standing wins it.
  - From 40 s the floor and ceiling crumble from both ends inwards, one tile at each end every 6 s (4.5 s in the big arena, so both end with the four middle columns), each flashing first. Spikes standing on a crumbling tile go with it. A step over columns with nothing left to crumble is skipped (Spike Mill's ends are gaps), so the first step shows at 40 s with its banner. Where a gap reaches into the middle columns less is left (Drift Deck's small arena keeps three columns of floor and three of ceiling). At 100 s the round ends and everyone still standing shares the win.
  - Points: 1 per drop, 3 for a round win (each, when shared). If the last players drop in the same step, the round is a draw: no win points.
  - Three rounds, one arena each; most points wins. Arenas are point-symmetric (the same turned 180°), so floor and ceiling spawns are equally fair:
    1. **Gap Yard:** two offset gaps in floor and ceiling, one long floating slab in the middle, safe on both faces. The big arena adds two short blocks, one high on the left, one low on the right.
    2. **Spike Mill:** short gaps at both ends, staggered spike strips on floor and ceiling, two floating blocks each with one spiky face.
    3. **Drift Deck:** wide gaps, crossed by two platforms sliding to and fro, with spiked caps on their outer ends (the teeth fill the cap's box, which is its hit box). The big arena adds a small block in the middle.
- **Phone:** `gamepad`.
  - Left: joystick `move`, `horizontal` mode. Right: button **Flip** (icon `rotate`) with a 1 s cooldown ring, locked by `cooldownUntil` while dizzy (or for what is left of their own flip's rest, if longer) or waiting to come back.
  - Status strip: hearts and points.
  - Out: `message`, **Out**, the place, "by Sam" or **Fell**, tone bad. Round won: crown, **Round win**, tone good. Between rounds: points, busy.
- **TV:**
  - The whole arena under the score strip and the round clock, framed by the platform kit's `playArea` for the strip at its widest (every score at two digits), once per game: it never moves. The strip shows points, and hearts up to 8 players; from 9 players it leaves the hearts out (with them its small cells wrap to a third row at 11–12 players, which would cost the arena a tenth of its height), and each player's hearts show as three small hearts past their name tag.
  - Avatars wear small boots in their dark colour, always toward the side they fall to; on the ceiling they hang upside down. A flip spins the avatar half a turn in 0.2 s.
  - A flip sends out a ring in the flipper's colour, and every rival it grabs wears a halo in that colour (a soft disc with a ring) until they land, so who threw whom reads at a glance. Dizzy shows as circling stars.
  - Gaps open onto `world-void`, the movers' spiked caps are `world-void` teeth, spike strips are the kit's, and crumbling tiles (and the spikes on them) flash `warn`.
  - A drop: the avatar tumbles out of the arena, and a "+1" in the dropper's colour floats away past their name tag (drawn after the tags). Banners for "Sam is out", "Closing in", and the end of a round: "Sam wins", "Shared win" or "Draw".
  - Sounds: flip `whoosh`, grab `push`, landing `bounce`, drop `fall`, out `eliminated`, crumble `crumble`, each in the player's note where it applies.
- **Results:** placed by points; ties go to more round wins, then more drops, then a shared place. Awards: Most drops, Biggest grab (most rivals dropped by one flip, 2 or more), Most saves.
- **Parts:** joystick, big button, status panel.

**Tuning** (in tiles, so both arena sizes feel alike)

- Gravity 45 tiles/s², top fall speed 18 tiles/s (a full flip takes about 0.7 s in the small arena, 0.9 s in the big one).
- Walk 6 tiles/s, with 70% control in the air. Body 0.8 tiles square, as the kit advises for bodies whose gravity turns, avatar drawn at about 1.15 tiles, soft push-apart between bodies.
- Flip rest 1.0 s, dizzy 0.4 s, grab reach: bodies within 0.3 tiles of touching.
- Hearts 3, back after 1.5 s, safe for 1.5 s. Crumble from 40 s, every 6 s (big arena 4.5 s), stopping at four middle columns; round cap 100 s. Drop 1 point, round win 3, three rounds.

**Joining**

- Late joiners wait for the next game. A kicked player is gone at once (their outlines and credit cleared), then the round-end check runs.
- A disconnected player stands still, asleep, keeps their gravity and can still be grabbed. On reconnect they carry on where they stand.
- Host refresh: a checkpoint at each round's start and end (the round to play, points, round wins, drops, saves, best grab). A refresh mid-round replays that round; one in the break goes on to the next round; one after the last round goes to the results.

**Secrets:** none.

**Kit use**

- From `_platform-kit`: tiles and their collision (solid, spikes, gaps), the level format for the three arenas in both sizes, per-body gravity that can flip at any moment (mid-air too) with landing on ceilings, moving platforms that carry riders on either face (Drift Deck), a fixed camera framing the whole level, and tile drawing from theme tokens.
- I will need the kit to offer: gravity direction per body, removing a tile mid-round (crumble) with a flash state, and telling spike contact apart from leaving the level. If any is missing I will ask the lead.
- In this folder: grabbing and dizziness, drop credit, hearts and coming back, the crumble schedule, push-apart between bodies, scoring and awards, the avatar's boots, spin and outlines, and the phones.

# Wall Hop: design

Climb a shaft by hopping from wall to wall while lava rises below. One tap, one hop.

## Players

- 1–12. Everyone climbs the same shaft; climbers pass through each other (no bumping).
- The TV shows the shaft as side-by-side copies, one camera height for all, so a crowd never piles onto two walls: 1–4 players get a copy each, 5–8 share 4 copies two to a copy, 9–12 three to a copy (dealt by seat).
- One player: a solo climb against the lava; no round winner, just height and gems.

## Rules

- A climber clings to a wall and slowly slides down it. **Tap** hops across the shaft in a rising arc to the other wall; a tap in the air counts if it comes just before landing. Hops gain height; waiting slides you down, which is how you time a landing.
- Hazards on the walls, all drawn in the lava's molten colours ("molten hurts"):
  - **Spikes**: landing on or sliding into them knocks you back across the shaft, dazed and lower.
  - **Slick stone**: no grip; you slide fast until you hop off.
  - **Sliders**: spiked blocks moving up and down a stretch of wall.
- Help: **ledges** (one-tile shelves to stand on and rest) and **gems** floating mid-shaft, taken by hopping through them.
- The lava waits 2 s after GO (still, however far ahead anyone races), then rises, faster and faster. From then on it is never more than four hops below the highest climber for long: race ahead and it surges up after you, onto everyone else.
- Touching the lava puts you out for the round. Last one climbing wins it; the last ones caught in the same step share it. At 100 s anyone still climbing shares it (the lava outruns any climber well before that).
- Score: a point for each 10 m marker you reach, a point per gem, 3 for a round win. Three rounds; most points wins, equal points share a place.

## Pieces (the shaft, as data)

The shaft is stacked each round from hand-built pieces 20 tiles tall (one marker apart), from a seed, each maybe mirrored. A floor piece first, then easy pieces, harder ones higher up.

- Easy: Warm-up (plain), Teeth (short spike strips), Wet Patch (one slick stretch), Ledges (rests, gems above), Gem Zigzag.
- Middle: Zipper (offset spikes that force a wait), Wet Walls (slick both sides), Slider, Long Teeth, Gem Teeth (gems between spikes).
- Hard: Gauntlet (spikes both sides, short windows), Twin Sliders, Slick Into Spikes, Chimney (narrow safe windows, gems).

## Phone

- Climbing: `tap` template, zone **Hop**, status with points.
- Out: `message`, **Out**, the place, **Lava**, points, tone bad. Round won: crown, **Round win**, tone good.
- After a refresh in the last break, until the results: the place and points (crown for first).
- Buzz: `hit` on spikes, `lose` on lava, `win` on a round win. No buzz per hop.

## TV

- A rock cliff cut into 1–4 shaft copies across the safe area, under the score strip (the kit's play area, lower when the strip wraps to two rows), each copy with its own climbers and name tags.
- One lava pool spans the whole bottom of the screen and stays there: the world scrolls down past it as it rises, with a surge glow when it chases a leader. During the wait a leader racing ahead pulls the view up with them, so they stay in view; the lava then comes up from below.
- Marker lines cross every copy every 10 m, numbered at the left (a number shows only whole, under the strip). The score strip shows points; climbers who are out are dimmed.
- Out: the avatar sinks with a splash. Up to four players (a copy each) also "Sam is out", one banner at a time ("2 out" when they go in together), none when the fall ends the round; past four the strip and the splash say it, so the TV's top stays clear. Round end: "Sam wins", or "128 m" when solo.

## Results

- Placed by total points; ties share a place.
- Awards: **Highest climb** (best height, "142 m"), **Most gems** (count). Each only when above zero.

## Parts

- Tap zone, status panel.

## Tuning

- Tile 48 px (or the kit's size); 2 tiles = 1 m. Shaft 7 tiles across inside, walls 1 tile; a copy is 432 px, four fill the safe width. Zoom 1.
- Climber drawn 92 px (1.64 × the box's 56 px height, the kit's sizing; sinking into the lava too), body 44 × 56. Gravity 2600 px/s², fastest fall 1100.
- Hop: 960 across, 900 up, so a crossing takes about 0.30 s and gains about 143 px (3 tiles). Next hop 0.10 s after landing; tap buffer 0.15 s (a tap up to 0.15 s before landing counts). Top climbing pace about 330 px/s.
- Wall slide 70 px/s; slick 420 px/s. Spike knock: 700 back, 200 up, dazed 0.4 s, safe 1 s.
- Lava: still for 2 s, then rises at min(380, 60 + 3.6 t) px/s; past 520 px (four hops) below the highest climber it closes the extra gap at 3× per second. On screen its surface sits at y 990 and the copies start at the play area's top (150, or 218 with a two-row strip): about 320 px of look-ahead above the feet of a leader at the reach (250 with two rows). A leader's feet are never drawn above y 350 (only reached during the wait).
- Rounds 3, round limit 100 s, break 2.6 s. Markers every 20 tiles; gem 1, round win 3.

## Joining

- Late joiners wait for the next game (the platform's rule).
- Kicked or left during how-to-play or the countdown: gone from the shaft, and the copies are dealt again at GO; no round end, banner or strip before GO.
- Kicked: gone from the shaft at once, and the round end is checked. Their copy stays (empty) until the next round re-deals the copies.
- Disconnected: drawn asleep, still clinging and sliding like anyone who stops tapping, so the lava usually takes them; their points stay, and they play again next round. Back in time, they carry on.
- Host refresh: mid-round, the round replays from its start (round, seed, points, gems, best height kept), after a fresh countdown. A round is also saved as it ends, win included, with the next round's number: a refresh in the break goes on to the next round, or after the last one to the results (the phones show their places until then).

## Secrets

- None.

## Kit use

- Tile map, collisions, gravity: one shaft map for everyone; copies are only drawing, one viewport each with the same camera height.
- Level format: the pieces as tile data with custom tiles (spikes, slick, ledge, gem). Stacking, mirroring and the seed are mine (`shaft.ts`), so I need to build a map at run time from stacked pieces, about 800 rows tall, with only visible rows drawn.
- From collisions I need, each step, which sides touched and which tile kind (to cling, to hurt, to slip), and a way to cap a body's fall speed (the wall slide).
- Moving platforms: sliders run up and down a wall, with a flag so touching one hurts.
- Camera: plain vertical scroll whose height I set each frame (locked to the lava); fixed zoom.
- Tiles drawn from theme tokens. Mine on top: lava (`world-void`, surface and bubbles in `warn` and `bad`), spike tips and sliders in the same, slick sheen in `world-line`, gems in `world-item`, markers in `world-line`.
- Mine in my folder: cling, slide and hop, knock-back, the chasing lava, gems and markers, copies, rounds and scoring. No gravity flip, no player bumping.
- Tests: a scripted search over hop timings proves every piece can be climbed with no hit, at full pace and from a slower start.

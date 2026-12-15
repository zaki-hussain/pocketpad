# Rooftop Rush — design

Everyone auto-runs along one shared skyline. Tap to hop, hold to leap; gaps, steps and low billboards ask for one or the other, and the camera speeds up. Apart from Flip Run: normal gravity, two jump sizes, an open skyline with gaps to fall into, nobody is knocked out, and the pack's order on screen is the ranking.

## Players
- 1–12. Solo is a score run. With more, the pack spreads across the left half of the screen; it gets tighter as the count grows.

## Rules
- Three runs of 50 s. A run starts on a long flat roof; at GO everyone runs, and nobody can stop or steer.
- The camera starts at 460 px/s and steps up 12% every 10 s (four steps, a "Faster" banner each, each eased in over a second), ending about 1.6x.
- **Tap** starts a hop at once. **Still held at 0.12 s** (while the hop is young and rising), it becomes a leap: higher and longer. Both are fixed sizes, so a nervous tap is always a hop.
- The skyline asks for each: small gaps, 1-tile steps and chimneys want a hop; wide gaps, 2-tile steps and water tanks want a leap; a low billboard over the roof bonks a leap down (often into the gap), so there you hop. Later, short roofs between gaps punish leaping too far, and a window-cleaner's cradle rides up and down in a wide gap.
- Running into a wall, chimney or tank stops you while the world carries you back; you catch up at +25% once clear. Short of a taller roof, you slide down its wall.
- **Falling** into the street (or being carried off the left edge) costs about 2 s: you drop out, then float back down under an umbrella in your colour onto the next long open roof, at your slot. No hearts, no knock-out.
- **Points:** each new building you land on scores 1 x your streak. Eight in a row without a fall makes it x2, sixteen makes x3; a fall resets it to x1, and every run starts at x1.
- **The pack is the ranking:** runners hold slots by total points, leader at the front (least to see ahead, nobody to copy), and slide to new slots as places change. Equal points keep their order.
- Most points after three runs wins; equal points share a place.

## Phone
- `tap` template. The zone **Jump**, with a `status` strip: score, and `x2` / `x3` while a streak is up.
- A `tap` buzz when a hold turns into a leap. On a fall: a `hit` buzz and the zone dims (`disabled`) until the umbrella lands.
- Between runs: `message` with place and score; the leader gets the crown.

## TV
- Side view, 1920x1080, everyone in one scene. Sky and the kit's parallax city behind; buildings with lit windows, roof caps, chimneys, water tanks, billboards on posts, window-cleaner cradles; the street far below in the gaps.
- Runners stretch on take-off and squash on landing (the kit's poses); faces show a bonk, a streak step and a leap. Name tags over heads, the leader's placed first; a tag that would cover another moves up one or two tag heights to wherever it covers least (and overlaps rather than drift further from its runner). Floaters' tags hang under their feet and move down the same way.
- At a glance: the pack order (who leads), `x2` / `x3` badges by the name tags, the score strip from GO, not over how-to-play (a runner's cell dimmed while they are falling), the run timer, speed lines as the camera speeds up.
- After each run a banner "Sam leads" (a tie: "Sam and Jo lead", or "Tied at the top" for three or more; alone, the points), then a "Run 2" card. Tense music for the last 10 s of run 3.

## Results
- Placements by total points over the three runs, ties shared.
- Awards: **Longest streak** (most buildings in a row) and **Big leaper** (most leaps landed), each only if earned.

## Parts
- Tap zone, status panel. Sounds: `jump` (own note; louder for a leap), `score` (streak up), `hit` (bonk), `fall`, `bounce` (umbrella landing), `boost` and `whoosh` (faster), `round-end`.

## Tuning
- Tiles 60 px (32 x 18 on screen); roofs between rows 9 and 14 (y 540 to 840), and nothing a runner can stand on above row 9 (so tanks go on roofs at row 11 or lower, chimneys and cradles at 10 or lower: a leap from there peaks under the strip at its tallest), billboards no higher than y 300; runner box 44 x 56, avatar 81. Name tags, asleep floaters' umbrellas and runners dropping back in stay under the score strip however many rows it wraps to (the kit's `playArea`, scores to 999); the clock is far right of the pack.
- Hop: 1.7 tiles (102 px) high, apex at 0.26 s (gravity about 3020 px/s², 785 px/s up), falling at x1.2 gravity. Leap: a press still held at 0.12 s, within 0.22 s of take-off and still rising, is pushed so the jump peaks 3.5 tiles (210 px) above take-off. On the flat at the start a hop carries about 4 tiles, a leap about 6.
- Coyote time 90 ms and a jump buffer of 120 ms, for phone lag.
- Camera 460 px/s, x1.12 every 10 s. Catch-up +25%. Respawn: 0.8 s out, then a 0.6 s umbrella drop (fading in just under the strip) onto open roof that runs a tile behind and 4 ahead.
- Between chunks, a flat roof 0.4 s long at the speed it is reached. Tier 1 chunks at steps 0–1, tier 2 at 1–3, tier 3 at 2–4, tier 4 at 3–4; every chunk is cleared through the kit at each speed it is used at, also at +25% (catching up) and 90 px/s slower (sliding back to a slot), with a take-off window (tests/games/rooftop-rush-chunks.test.ts).
- Slots: front at x 880, gap min(104, 520/(n-1)) px; solo at x 700; slide at 90 px/s.
- Streak x2 at 8, x3 at 16. Runs 50 s; 2.6 s break between runs.

## Joining
- Late joiners wait for the next game.
- Disconnected: the runner floats asleep under their umbrella above the back of the pack, scoring nothing and never falling; the streak is kept. Back again: dropped in at their slot on the next long roof.
- Kicked: gone at once; the slots close up.
- Host refresh: the current run replays from its start with the earlier runs' points, streak records and leaps kept (checkpoint at every run start, and at every run's end with the next run's seed: a refresh in a break comes back to the next run, or after the last run straight to the results: the phones keep their places through the platform's countdown, with no Jump).

## Secrets
- None.

## Kit use
- **Level format and tiles:** the skyline is built from short hand-made chunks (rooftop runs as tile data) in `chunks.ts`, each tagged with a tier. A seeded picker (`skyline.ts`) strings one run's worth (about 520 tiles) together at run start, getting harder with each speed step. Tiles: roof, wall, chimney, tank, billboard, street; drawn from theme tokens, with windows and details, in `art.ts`.
- **Gravity, jumping, tile collision:** landing on roofs, blocked by walls, bonked by billboards, plus coyote time and a jump buffer. The hop-to-leap upgrade sets the runner's upward speed, in my folder.
- **Moving platforms:** window-cleaner cradles riding up and down in the widest gaps.
- **Camera:** horizontal auto-scroll at a speed the game sets, not following anyone.
- **My folder adds:** chunks and picker, run pacing, pack slots and catch-up, fall and umbrella respawn (no collisions while floating), streak scoring, art (the parallax city behind is the kit's `city` backdrop).
- **Needs from the kit:** bodies whose velocity I can set each step; grounded, wall and ceiling contact flags; runners that do not collide with each other; a level built in code from chunks.

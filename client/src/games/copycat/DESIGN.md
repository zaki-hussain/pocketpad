# Copycat

Draw, pass, copy (PLAN 6.7). Everyone draws the prompt they were dealt. Then
the drawings are passed on, and each player copies the drawing they are handed,
with less time at every pass, so the copies drift. The TV then plays each chain
as a flipbook, from the original to the wreck. Everyone votes for their
favourite chain, and each vote is a point for the player who started it.

3 to 12 players, about 6 minutes. Library category: drawing. Parts: draw pad,
choice list, status panel, timer bar.

## Flow

1. **Warm up.** Until GO, every phone has a pad to scribble on. It has its own
   part id (`pad`), so nothing drawn on it carries into the game.
2. **Draw.** Each player is dealt a prompt (`COPYCAT_PROMPTS`, all different)
   and draws it. 60 s.
3. **Copy.** At every later step each player is handed the newest drawing of
   another player's chain and copies it. They see that drawing only, never the
   prompt. The times shrink: 40, 25, 15, 8 s, then 8 s again.
4. **Pass.** Between steps the TV shows a "Pass!" card with the next step's
   time (1.6 s), and the phones show "Pass".
5. **Album.** After an "Album" card, the TV plays each chain as a flipbook.
   The pages are the chain's drawings, one after another, with the pages so far
   in a strip underneath and each artist's avatar and name. The prompt is
   written over the pages for the whole chain, at 56 px. When the last page is
   in, the whole chain is laid out side by side for a hold.
6. **Vote.** The TV shows the board: every chain at once, its prompt on a
   card, then its first drawing and its last with an arrow between. Below it is
   the row of voters. Each phone lists the chains by prompt, without the
   player's own chain. One tap votes. 20 s, or less if everyone votes sooner.
7. **Results.** The board again, with a star and the number of votes beside
   each chain's prompt. Points go on the score strip, and a banner names the winner ("Ana
   wins") or says "Shared win". Each phone shows its votes, with a crown for a
   top chain. Then, after 6 s, the platform's results.

## Rules

- **Steps.** One step per player, at most 6. So a chain holds its prompt and up
  to 6 drawings, the original and up to five copies. Who works on which chain
  at each step comes from the doodle kit's `PassingOrder`. Nobody works on the
  same chain twice.
- **Pace** (a host option): Relaxed ×1.5, Normal ×1, Quick ×0.75 on every
  step's time. No step is shorter than 5 s.
- **Done.** A player who presses Done waits for the others. A step ends early
  once everyone still in has finished. Anyone who has not finished when time
  runs out hands in whatever is on their pad.
- **Blank pages.** A blank drawing is left out of the chain. The next player
  copies the last real drawing, or draws the prompt if the chain has none yet.
  A chain with no drawing at all is left out of the album and the vote.
- **Votes.** One vote each. You can never vote for your own chain, not even
  with a forged pick. A player with nothing to vote for just watches.
- **Points.** One point for each vote your chain gets. If a chain's owner has
  left, the chain can still be voted for, but its votes score for nobody.
- **Placements.** Most points first. Equal points share a place.
- **Awards** go to a clear leader only. "Most votes" (with its count) and
  "Most strokes" (the most pen strokes over the whole game).

## Players coming and going

- **Leaves mid-game.** What they drew in the step they left goes on the chain
  they were working on: their finished drawing, or else their picture so far
  if it is not blank (the doodle kit's `leaver`). This holds over a host
  refresh too, because the checkpoint holds the phase's own snapshot, with the
  drawings it kept. Their chain goes on without them, and they are skipped in
  the passing. The album still shows their name and face on their drawings.
  The vote lists chains by prompt, so their chain is listed like any other.
- **Drops** (phone asleep or cut off). The TV shows them asleep. Their pad
  comes back with the picture so far when they return. If time runs out, their
  strokes so far are their drawing.
- **Joins late.** A spectator: they are not dealt a chain.
- **Fewer than 3 players left.** The game stops.

## Pads: one id per step

Each step's pad has its own part id, the kit's `stepPadId(step)` (`pad-0`,
`pad-1`, ...). The same id is given to the screen's `pad.id` and to
`drawingPhase`'s `partId`.

Why: a phone keeps its pad when the next screen has the same layout and part
ids, and every step's screen is the same form. With one id for every step, a
phone that dropped near the end of a step and came back in the next would keep
its old pad. It would then send its old picture again as the new step's
picture, or send a Done pressed offline into the new step.

With a new id per step, the phone builds a fresh pad, and the step listens only
to its own id. A host refresh within a step keeps the same id, so a picture in
progress stays on the phone.

## Secrets

- **While people draw,** the TV shows only who has finished, the clock and the
  row of steps. It never shows a drawing or a prompt.
- **What each phone is sent:** its own prompt at step 0, then only the one
  drawing it is to copy at each step. Never the prompt of a chain it copies,
  and never any other drawing.
- **The album** shows everything, and only after the last step.
- **The vote** lists chains by prompt, once the album has shown them all.
- **Tests:** these are checked against the messages each phone actually
  receives, not only what is drawn (`tests/games/copycat.test.ts`, "secrets").

## The TV

- **While people draw:** the kit's done panel (title, clock, avatars with
  ticks) in the safe area below the score strip, as it wraps for this many
  players (the kit's `boardArea`). Under it, the row of steps: a pip for each
  step, with its seconds.
- **Album:** the prompt over the pages, then the kit's flipbook.
- **Vote and results boards:** these are Copycat's own (`board.ts`). They start
  below the HUD's banners, at y 312. The banners start at y 196 and are at
  least 92 tall with their lift, so "Vote!" and "Ana wins" never cover a prompt
  or a vote count.
  - Each prompt card is measured in the theme's font. It is wide enough for the
    longest word at 28 px, and as tall as its prompt's lines need (at most 3).
  - From every column count, and two cell shapes (card over the drawings, or
    beside them at one of four widths), the board takes the one with the
    biggest drawings.
  - On the results board each card keeps room on its right for the votes
    badge (118 px), so the badge never covers the prompt.
  - With 12 chains of the longest prompts, the drawings are about 100 px tall
    on the vote board and 125 px on the results board.
- **Voters row:** under the vote board, a ticked happy face for each player who
  has voted.
  - Name tags are shown only if every tag fits side by side at scale 0.72 or
    more (about 20 px type), up to 0.9. Then the row is 150 tall.
  - Otherwise it shows faces only, with a count ("7/12"), in a row 120 tall.
- **Text:** none on the TV is under 28 px, except name tags. Those are never
  under 0.72.

## Phones

| When | Screen |
| --- | --- |
| Lobby, before GO | Pad, "Warm up" |
| Draw | Prompt, pad, timer bar |
| Copy | The drawing to copy, pad, timer bar |
| After Done | Waiting, timer bar |
| Pass | "Pass" |
| Album | Watch the TV |
| Vote | Chains by prompt (own left out), timer bar |
| Results | Votes for my chain, with a crown for a top chain |

## Checkpoints and host refresh

The game saves at every step, on every drawing handed in, every 5 s while a
clock runs, on every page of the album, at the vote, on every vote, and at the
results. The saved state is: stage, step, passing order, chains (compacted
drawings), the cast (so players who left keep their names), the step or vote
in progress, the album's chain and page, and the ballots.

What a host refresh does in each stage:

- **During a step:** the same step, with the time left and the drawings
  already in, those kept from players who left during it included. Phones
  keep their pads.
- **On the pass card:** the next step starts.
- **During the album:** it goes straight on from the page it was showing.
  There is no "Album" card again, and the chain does not restart. The pages
  before that page show at once, that page gets its full time, and a chain
  that was laid out for its hold holds again.
- **During the vote:** the votes already in are kept. Those players wait, and
  the others vote.
- **On the results:** the same votes are counted again, for the same placements.

## Tuning

| What | Value | Where |
| --- | --- | --- |
| Step times | 60, 40, 25, 15, 8 s (the last repeats) | `STEP_SECONDS` |
| Steps | one per player, at most 6 | `MAX_STEPS` |
| Shortest step | 5 s | `MIN_STEP_SECONDS` |
| Pace | ×1.5 / ×1 / ×0.75 | `PACES` |
| Pad shape | 4:3 | `PAD_ASPECT` |
| Pass card / Album card | 1.6 s / 1.8 s | `PASS_CARD_MS`, `ALBUM_CARD_MS` |
| Album page, 3 → 12 chains | 1100 → 850 ms | `ALBUM_SLOW`, `ALBUM_FAST` |
| Album hold, 3 → 12 chains | 3.4 → 2.2 s | `ALBUM_SLOW`, `ALBUM_FAST` |
| Vote | 20 s | `VOTE_MS` |
| Results | 6 s | `RESULTS_MS` |
| Saves while a clock runs | every 5 s | `SAVE_EVERY_MS` |
| Boards' top (below the banners) | y 312 | `BELOW_BANNER` |
| Room for the votes badge | 118 px | `BADGE_W` |
| Smallest TV text | 28 px | `MIN_TEXT` |
| Smallest name tag | 0.72 | `MIN_TAG_SCALE` |
| Voters row (tags / faces) | 150 / 120 px | `VOTERS_H`, `FACES_H` |
| Album prompt | 56 px | `ALBUM_TITLE` |

## Differences from PLAN 6.7

- **The album's prompt** is written over the pages, not shown as a page of its
  own. A page of words shrinks, in the strip, to a thumbnail too small to read.
- **The vote board** is Copycat's own, not the kit's overview. It gives each
  chain's prompt card the room for 28 px type at 12 chains, and keeps clear of
  the banners.
- **Added beyond the plan:** the Pace option, the two cosmetic awards, and the
  rules for players who leave (their chains stay in, and votes for them score
  for nobody).

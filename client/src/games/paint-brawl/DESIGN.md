# Paint Brawl: design

Two sides paint one floor with paint blasters; a blob of the other side's paint sends you back to base. The team version of Paint Grab (PLAN 6.11): its patterns are copied, nothing is imported. Category `battle`.

## Players

- 2 to 12, in two sides: **Left** (`team-1`, base on the left) and **Right** (`team-2`, base on the right). Two players is a one-on-one.
- Sides are dealt from a seeded shuffle when the game is made, differ by one at most, and stay for the whole game. The odd player's side is random.
- The floor grows with the count: 44×22 cells for two, up to 76×38 for twelve (rows are half the columns).
- Uneven sides: the smaller side paints bigger and walks faster, by k = bigger ÷ smaller (capped at 2): its trail is k times as wide, its blob splats k times the area, and it walks k^0.6 times as fast. Paint alone is not enough: a hit sends a bigger share of a small side home, and the bigger side reaches more buckets. k follows the live side sizes and counts awake players only (a pair with one phone asleep plays a solo at k = 1).
- Fairness, measured with the same AI on every painter over 240 rounds (`tests/games/paint-brawl-fair.test.ts`): the smaller side takes 44% of rounds at 1v2, 46% at 2v3, 37% at 3v4, 41% at 5v6 (without the faster walk: 6%, 10%, 11%, 19%). The test holds each between 35% and 60%.

## Rules

- Top-down floor. A base pad sits in the middle of each short end, and a few low blocks stand on the floor, mirrored left to right. Each round has its own blocks: **Posts** (four round posts about the middle), **Crates** (two short walls in each half), **Gates** (a broken wall down the middle, three gaps). Bases and blocks are never painted and never counted.
- You paint the floor under you in your side's colour as you walk, over the other side's paint. A cell under two rival brushes goes to the nearer one.
- **Fire** shoots a blob the way you face (the stick's last direction). It flies 9 cells and splats a disc of your colour; it splats early on a block, the edge, or a rival. Blobs pass through teammates and through each other.
- The blaster holds 4 blobs. After 0.7 s without firing, one comes back every 0.45 s.
- Hit by the other side's paint (a blob or a bucket splash): a big splat of their colour where you stood, and you are flung home: 0.35 s splatted, then a 0.8 s flight in which you neither paint nor can be hit. You land on your base with a full blaster and 1.5 s of safety, which ends early if you fire.
- A paint bucket drops on the middle line now and then. Whoever touches it splashes a circle of about 6% of the floor in their colour, and every rival caught in it is sent home.
- Players bump apart. No friendly hits.
- A round is 60 s. At the whistle the side with more floor takes the round; equal cell counts draw it. First to two round wins takes the game. If three rounds end level (draws), more floor over all rounds wins; level on that too is a shared win.

## Phone

- `gamepad`: joystick (move and aim, no label); button **Fire** (icon `fire`, pips for blobs left).
- Status strip: `arrow-left` **Left** or `arrow-right` **Right**, and pips for the side's round wins (of 2).
- Splatted: the strip reads **Splat** and the hitter's name, tone bad, and Fire is disabled until landing. Buzz `hit`; the hitter gets `tap`.
- Round end: **Time up** (busy) during the reveal, then `crown` **Round win** with the side's share, **Beaten**, or **Draw**.

## TV

- The whole floor, under a side bar in the score strip's place (the strip is not used): Left's share fills from the left in `team-1`, Right's from the right in `team-2`, unpainted floor between, and a notch at half. Whoever is past the notch leads. Big percentages at each end, the side's round-win pips, and its players' faces (dimmed while splatted). The HUD clock stays top right. Words and numbers on the TV are in `ink` on a `surface` halo, and lit pips in whichever of the two stands out from the outline, so all of it reads on dark themes too.
- Paint is the flat team token with a darker rim; unpainted floor `world-ground`, blocks `world-wall`, bases a striped pad in the side's colour.
- Players: the shared avatar in their own colour with its sticker ring, so it reads on any paint; under it a ring in the side's colour, and a stubby blaster in that colour pointing where they aim. Name tags last, never under 0.72 of the HUD's tag (about 20 px) even with twelve.
- A hit: drips of the hitter's colour on the avatar (`hit` face), then an arc home with a dotted trail; a bubble while safe. Splashes and droplets stay inside the floor.
- Music turns `tense` for the last 10 s with a `tick` each second; the last 5 s count down big and see-through over the floor.
- Round end: everything freezes (someone splatted or flung home stops where they are, mid-air if need be), the bar grows big over the floor and sweeps to the final shares, the winners' faces hop, a banner (**Left wins**, **Right wins**, **Draw**), then the **Round 2** card.
- Sounds: `shoot`, `hit` (hitter's note), `whoosh` (flung home), `pickup` and `explode` (bucket), `tick`, `timer-end`, `reveal`, `win`, `round-end`.

## Results

- The winning side shares first place, the other side second; a shared win is one group.
- Awards: **Most splats** (rivals sent home), **Most floor** (cells turned to their side's colour by their trail, blobs and buckets, over the game; the value is the cell count).

## Parts

Joystick, big button, status panel.

## Tuning

- Move 10 cells/s (×k^0.6 on the smaller side, `SPEED_POW`); body radius 1.25; brush radius 1.5 (×k on the smaller side).
- Blob: 24 cells/s, range 9, splat radius 1.8 (×√k); hit splat radius 2.6. Blaster: 4 blobs, refill 0.45 s each after 0.7 s, 0.16 s between shots.
- Sent home: 350 ms splatted, 800 ms flight, 1500 ms safety.
- Bucket: first at 15 s, then every 15 to 20 s, lasts 12 s, splash 6% of the floor.
- Round 60 s, first to 2 wins, at most 3 rounds; reveal about 5.5 s.

## Joining

- Late joiners wait for the next game (platform).
- Kicked or gone: off the floor at once; their paint stays (it is the side's), and k is worked out again. A side left empty ends the game, the other side first. Between rounds, sides that differ by two or more are evened out: the last-seated player of the bigger side moves across (banner **Sam swaps**) and finishes with that side.
- Disconnected: stands still, drawn asleep, can still be splatted; picks up when back.
- Host refresh: a checkpoint at each round start and each whistle holds the round, sides, round wins, floor totals, award stats and the last round's result; the current round replays on a fresh floor. Refreshed in a break between rounds: the next round's floor and phone screens are up for the countdown. Refreshed after the deciding whistle: the last round's reveal stays on the TV and its result on the phones through the countdown, and GO goes straight to the results (the platform always runs its countdown after a refresh).

## Secrets

None: everything is on the TV.

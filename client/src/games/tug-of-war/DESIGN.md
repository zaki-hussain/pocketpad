# Tug of War: design

Two teams on one rope over a mud pit. Everyone taps their phone in time with a drum; steady beats strong, and mashing tires you out. The losing side is dragged into the mud. PLAN 6.12. Category `arcade`. Rules in `rules.ts`, the TV layout in `layout.ts`, scenery in `art.ts`.

## Players

- 2 to 12, in two teams: **Left** (`team-1`) and **Right** (`team-2`). Two players is a one-on-one.
- Teams are drawn from a seeded shuffle when the game is made, differ by one at most, and stay for the game. Which team gets the odd player is random too.
- Uneven teams: each player on the smaller team pulls (bigger ÷ smaller) times as hard (`BOOST_EXPONENT` 1), so equal players on uneven teams are an even contest. The sizes count everyone in the game, asleep or not; only a kicked player stops counting. So a phone that locks only ever costs its team (with the old count of awake phones, a weak player on the smaller team handed their pull to a stronger teammate by locking).
- Fairness, played out on the rules with simulated players (own tempo, per-tap noise, lapses, phone lag and jitter) in `tests/games/tug-of-war-fair.test.ts`, 160 matches a pairing. The bigger team's share of rounds, alike players / mixed players: 1v2 49% / 48%, 2v3 51% / 49%, 3v4 49% / 46%, 5v6 48% / 52%. The test holds rounds and matches between 40% and 60%. (With the old 0.8 the bigger team won 85–99% of rounds with alike players and 60–74% with mixed ones.)

## Rules

- A drum beats on the TV: 100 beats a minute in round 1, 110 in round 2, 120 from round 3.
- **Pull** is a tap. Each player is judged only on the gaps between their own taps, never on when a tap lands against the beat, so a phone that is always 150 ms late pulls exactly like one on time.
  - The last 4 gaps are judged together. *Pace*: how close their average is to the beat (free within about ±10%, half at about ±37%). *Steadiness*: how even they are (free up to 6% wander). A tap's quality is pace × steadiness, 0.08 at least.
  - The first tap of a run has nothing to judge (quality 0.3). A gap longer than 2.2 beats, a pause, a drop or a new round starts a fresh run.
  - Each tap adds quality × (its gap in beats) to the player's pull, which then fades (0.45 s). So the pull a player keeps up is their quality: tapping twice as fast pulls with the quality of double time, which is poor.
  - Gaps shorter than 0.7 of the beat drain stamina (up to 0.16 a tap); it comes back at 0.22 a second, never below 0.2. Everything a player pulls is scaled by their stamina. Below 0.6 they are tired.
- The rope: each team's pull is its awake players' pulls added up, times the boost. The marker moves towards the stronger side, at 0.2 line-distances a second for one perfect pull per player against none (so a full team moves it as fast as a lone player), easing in.
- A round ends when the marker crosses a team's line: that team takes it. After 45 s the team the marker is nearer takes it; dead centre is a draw.
- Best of three: two round wins take the match. Drawn rounds add rounds, five at most; then more wins takes it, level is a shared win.
- Mashing gives nothing: a masher pulls about 0.02 and is soon tired. Tested in `tug-of-war-rules.test.ts`.

## Phone

- `tap` template, the whole screen is **Pull**, in the team's colour, pulsing with the drum (`beat`, on the server clock, sent at every round start, after a pause, and whenever it drifts 40 ms from the TV's).
- Status: `crown` with pips for the team's round wins (of 2), and how the player is pulling: **On beat** (good), **Too fast**, **Too slow**, **Keep steady** (warn), **Tired** (bad), or nothing while idle.
- Phones get the pull screen as soon as the game is made, so they can practise on the beat through the intro and countdown (taps before GO do nothing).
- Round end: `crown` **Round won** (good), **Round lost** (bad) or **Draw**, with the team's pips. Buzz `win` or `lose`.

## TV

- Side view. The sky with two rows of hills, the ground with each team's turf along the top, the mud pit in the middle, and each team's line (a stripe and a pole with a pennant) 240 px either side.
- Top: each team's round-win panel, a pill in its colour with a star per win needed. The HUD clock stays top right; no score strip.
- The drum and its beat track sit below where the HUD's banners go (two banners reach about y 415; the drum's top is at 428 at full swell), above the tallest players. Dots slide in from both sides and meet the drum on each beat; the drum swells and rings.
- The rope runs from behind one team to behind the other, with twist marks that slide as it moves, and a knot with a ribbon as the marker.
- Players lean on the rope, back of each team first, hands drawn over everyone so every grip shows. A tap tugs them back a little; a tap on the beat sparkles; the tired sweat; two taps on the beat in a row smile. Avatar size goes from 200 (one or two a side) to 118 (six a side). The team's line is spaced so the back player stays inside the safe area with the marker anywhere out to the victory heave (`HEAVE_TO` 1.18 line-distances), leaning back to cheer.
- Anyone the rope drags over the pit sinks into it, up to half their size but never past the face (`FACE_LOW`): the mud stops just under it, and a splash flies up as they go in.
- Name tags under the feet, in rows by rank (front players on the first row). The rows and the tag size are picked so no two tags touch: the fewest rows at full size that fit (three at most), shrinking (down to 0.7, with a row more as they shrink) only when long names crowd a full team. Every tag sits inside the safe area. Tags never move down with a sinking player: the first row starts just under the mud's surface, under the face it names.
- Round end: the winners heave the marker past their line, hop and cheer; the losers lean forward with the `hit` face, and whoever ends up over the pit drops in with a splash. Banner **Left wins**, **Right wins** or **Draw**; 3 s later the **Round 2** card, with **Faster beat** under it when the tempo goes up.
- Sounds: `kick` on every beat (accented every fourth), `round-end`, `fall` for a splash in the break. No music: the drum is the music.

## Results

- The winning team shares first place, the other team second; a shared win is one group.
- Awards: **Best rhythm** (the highest average tap quality, as a percentage, over at least 12 judged taps) and **Most pulls** (the most taps).

## Parts

Tap zone (with `beat` and `team`), status panel.

## Tuning

In `rules.ts`, `layout.ts` and `host.ts`, all named:

- Tempo 600, 545, 500 ms; round 45 s; break 3 s; best of three, five rounds at most.
- Judging: 4 gaps; pace free ±0.1 log-ratio, width 0.3; steadiness free 0.06, width 0.15; on the beat at quality 0.75.
- Stamina: drain below 0.7 of the beat, 0.16 a tap at most, back 0.22/s, floor 0.2, tired below 0.6.
- Pull fades with 0.45 s; rope 0.2 line-distances/s (`ROPE_SPEED`), response 4/s; boost exponent 1; `CROWD_POWER` 1.

## Joining

- Late joiners wait for the next game (platform).
- Kicked or gone: off the rope at once. If the teams now differ by two or more, the last-seated player of the bigger team swaps over (banner **Sam swaps sides**, buzz `turn`) and walks across. Before GO and mid-round their phone turns the new colour at once. In a break it keeps the result of the team they pulled for that round (and the TV shows them with that team's face), and they get the new colour with the next round.
- Disconnected: drawn asleep with a grey tag, no pull, and still counted in the team's size. Their run of taps starts over when they are back, with their team and stats.
- Host refresh: a checkpoint at each round start and at each round's end holds the round to play, the round wins, the teams and the award stats. Refreshed mid-round: that round starts over, after the platform's countdown. Refreshed in a break: the next round. Either way a round after the first shows its card first (**Round 2**, **Faster beat**), as between rounds. Refreshed after the deciding round: straight to the results.

## Known limits

- **Phone jitter.** Taps are timed when they reach the host: the SDK carries no phone timestamp. A steady lag costs nothing (only the gaps count), but lag that changes from tap to tap moves the gaps. Judging 4 gaps together and the free ±6% steadiness forgive about ±40 ms of jitter (a steady tapper with ±40 ms still pulls over 0.9). A phone-side timestamp would remove it, if the SDK ever gets one.
- **Big teams, close contests.** With 10 to 12 equal players the pulls mostly cancel and the rope barely moves: in the sim no 5v6 or 6v6 round with alike players reaches a line (about 12% with mixed players), and the marker ends on average 0.2 from the middle, so the clock decides it by a small lead. Left for the user's play sessions. The knob to try first is `CROWD_POWER` in `rules.ts`: 0.5 makes the rope respond to a big team's lead as it does to a small team's (a whole team pulling against nobody then moves it faster too). `ROPE_SPEED` speeds every rope up alike.
- **A hidden host tab** still takes taps while its clock stands still: a platform matter, passed to the platform builder.

## Secrets

None: everything is on the TV.

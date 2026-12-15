# Swing Rush (arcade): grab, swing, let go

A circus big top at show time. Acrobats swing from ring to ring under the tent roof, over a safety net, while the curtain sweeps in from the left. One button: hold to grab the ring above, let go to fly. Everything is in the timing of the let-go.

## Players
- 1–12, one shared side-view scene, like Flutter Rush: everyone on the same course, passing through each other (no bumping), so nobody is blocked.
- 1: a solo run. The round ends when your hearts run out (or at the limit); stars only, no round-win bonus.
- 2–12: as below. From 9 players avatars are drawn a size smaller so the pack stays readable.

## Rules
- Three rounds, each on a fresh course. Everyone starts on the start pedestal in a row, in an order drawn per round (so nobody always leads).
- **On a pedestal** you run forward by yourself. Run off the end without grabbing and you fall. Grabbing from a pedestal kicks you off into the swing.
- **Hold**: a rope in your colour shoots to the best ring in reach above you (nearest one ahead) and you swing. Held with no ring in reach, the rope flicks out and grabs the moment one comes in reach. A grab keeps all your speed, turned along the swing the way you were going (forward if you drop straight onto it), and each new ring adds a little. A long rope reels in to swinging length; pressed against a wall, you climb the rope up and over.
- **Let go**: you fly off along the swing. Let go on the forward upswing (moving forward, 20°–65° above level) and it is a **great** release: a sparkle, a speed boost, and a buzz on your phone. Too early is a flat skim; too late sends you up or backwards.
- **Stars** float along the arcs that great releases make. Each star counts once for each player who flies through it: 1 point.
- **The camera** scrolls on its own and keeps speeding up; it also moves on so the leader is never past 70% across.
- **The curtain** stays where it is while the camera waits at the start, so nobody at the back of the line is caught at once; then it sweeps after the view until it reaches the left edge, and rides it from then on.
- **Two ways to lose a heart** (three hearts): the **net** at the bottom bounces you back up; the **curtain** at the left edge flicks you forward, out from behind it and faster than it is moving (and under a low beam that blocks you, not into it). Either way you are safe for a moment (you blink; the net and curtain cost nothing then). Touches in a row are one catch.
- Last heart gone: you drop through the net and are out, placed in that round by the order of going out.
- **Round win**: the last one swinging takes 3 points and the round ends. Going out in the same step shares it. At 90 s everyone still swinging shares it.
- Final placement by total points over three rounds; equal points share a place.

## Course
- Built each round from hand-made chunks (level data in this folder), in an order drawn from the round's seed: the start chunk, then easy, then medium, then hard chunks repeated until the round ends.
- Every pedestal sits clear of every ring's swing, and has a ring in kick-off reach.
- Easy: rings close together at one height, wide pedestals to land on. Medium: rings further apart at mixed heights, pillars to swing over, fewer pedestals. Hard: sliding and bobbing rings, low beams to swing under, long gaps only a great release crosses.
- About 16 chunks (1 start, 5 easy, 5 medium, 5 hard), each 24–40 tiles wide.

## Phone
- `tap` template: the whole screen is one zone, **Grab** (held = holding the rope). Status strip: hearts and points. It is the one button of the idea, made as big as the screen; the gamepad template would need a stick.
- Out: `message`, title **Out**, the place (none when alone), **Fell** or **Caught**, tone bad. Round won: `message`, crown, **Round win**, tone good.
- Buzz: tap on a great release, hit on a lost heart, lose when out, win on a round win.

## TV
- Side view of the course under the score strip: the tent roof rail along the top, rings on chains, pedestals and pillars, the net over the drop, stars, and the curtain's folds on the left edge, reaching well inside a TV's cropped edge. Acrobats are drawn over the curtain, so a catch is seen. All from theme tokens (`world-wall`, `world-wall-edge`, `world-line`, `world-ground`, `world-void`, `world-item`).
- Each acrobat: the shared avatar in their colour, tilted with the swing, with a rope in their colour and a streak behind them in flight; name tags drawn last, over the head, or under the feet when they would reach up under the score strip.
- At a glance: who is furthest right is doing best, the curtain shows the danger, and the score strip holds hearts and points (out players dimmed).
- Banners: "Sam is out", "Sam wins", "Shared win".
- Sounds, in the player's note: `tap` (soft) on a grab, `boost` on a great release, `pickup` on a star, `fall` on a lost heart, `eliminated` when out, `round-end`.

## Results
- Podium from the placements above.
- Awards: **Best timing** (most great releases), **Longest flight** (furthest from a let-go to the next grab, in metres; a let-go that ends in the net or the curtain is no flight). Only when earned.

## Parts
- Tap zone, status panel. Manifest parts `['tap', 'status']` (the planned card said `button`). How to play: "Hold to grab, let go to fly", "Fly through stars", "Last one swinging wins". Music: `action`. No host options.

## Tuning (stage px and seconds)
- Tiles of 60, 18 rows: the course fills the stage at zoom 1. The roof is 4 rows deep, so a score strip wrapped to two rows (y 226 at most) sits on it; the net's line is at y 1020, inside the TV-safe area. Gravity 2400, top fall speed 1400, run speed on pedestals 320.
- Reach 400 (rings above you only); ropes 110–300, a longer grab reeling in at 900/s; climbing a wall at 360/s. A new ring adds 3% speed; a great release adds 10%; top speed 1300. The ring just let go of can't be grabbed again for 0.25 s. Kick-off from a pedestal (or 8 px above one): 850 along the swing, the rope's arc clearing the pedestal by 30.
- Great window: forward, 20°–65° above level, at least 500 px/s.
- Camera: waits 1.5 s (only the leader moves it on), then 170 px/s, +5 px/s each second, up to 560.
- Curtain: 150 deep (a TV may crop 96). It stays put for the camera's 1.5 s, then sweeps after the view 400 px/s faster than the camera really moves until it is on its edge. The start line begins 180 in, clear of it.
- Curtain flick: out past the cloth by 30 at once, forward at the curtain's real speed (the leader's push included) + 500, past the top speed while safe; up at 700, or down past a low beam. Touches within 0.3 s are one catch. Net bounce up at 1350, forward at least the camera's real speed + 150. Safe for 1.6 s.
- Stragglers the view leaves behind (before the curtain arrives) are pushed along 150 in from its edge, not under a TV's crop.
- Three hearts, three rounds, 90 s round limit, star 1 point, round win 3.
- Avatars 76 px (64 px from 9 players).

## Joining
- Late joiners watch the TV and play from the next game (platform).
- Kicked: gone at once, avatar and score entry too; if that leaves one swinging, they take the round.
- Disconnected: drawn asleep and treated as holding, so they hang on rather than let go; back with the same hearts and points.
- Host refresh: during a round, the round replays from its start on the same course (seed in the checkpoint), points and award counts kept. A round is saved as it ends, with the next round's course: a refresh in the break goes on to the next round, or after the last one to the results (the phones show places until then).

## Secrets
- None: everything is on the TV.

## Kit use
- Tiles: roof rail, pedestals, pillars, low beams, drawn by the kit from theme tokens. Gravity and tile collision for the acrobat's body. Level format for the chunks, with my own markers for rings, stars and the start row.
- Moving platforms: sliding rings ride a path along the rail; bobbing rings and moving pedestals too.
- Camera: the kit's scroll camera along x, the game setting a rising speed, with the leader push; the game's own curtain (where it is, its check and flick) going by the camera's real movement, and holdInView (150 in) to push stragglers along.
- Play area: `playArea` says where the score strip ends for the player count (cells with hearts are up to 272 wide, 244 from 9 players, measured under the four themes), for the name tags; the roof is deep enough for any count.
- Ropes: the kit's links, a rope from the body to a ring's point (or to the mover a ring rides) that only pulls, keeps the swing's speed and still lets the body hit tiles. The game sets its length to reel in, climb and kick off.
- Mine, in this folder: choosing the ring, judging the release, the net bounce and curtain flick, the course chunks and their order, stars, scoring, art (rail, rings, chains, net, curtain, ropes, sparkle).

# Bubble Dive: design

An underwater cave scrolls past. Each diver rides in an air bubble: hold to swell it and rise, let go to sink. Ride the currents, grab pearls; most pearls wins. Not Flutter Rush: a steady, floaty hold instead of taps, nobody is ever knocked out, currents carry divers ahead of or behind each other, and the pearls are shared, so it is a scramble rather than a survival test.

## Players
- 1–12. One player gets a solo dive through the same caves; the results show the haul.
- Pearls go to whoever touches them first, so more divers means more scramble. Some pearls in the cave data are crowd pearls: they appear only with 5+ divers (more at 9+), so pearls per diver stay roughly even.
- Divers start in a staggered column at the left of the screen (two columns from 7 divers), spread over the cave's height.

## Rules
- Three caves of about 48 s. Each scrolls past by itself at a pace that picks up a little as it goes.
- Divers swim forward at the cave's pace on their own. The player controls only buoyancy: hold to rise, let go to sink. Speed builds and eases off; nothing is instant.
- Currents, shown as flowing streaks: streams push a diver forward or back along the screen; vents lift; down-drafts press down. A forward stream puts you ahead of the pack and first to the next pearls.
- Rock is safe: divers bump and slide along it. Divers bump each other softly.
- Pearl: 1. Big pearl in a clam: 5, only while the clam is open (it opens and shuts slowly). First to touch takes it.
- Urchins (still) and jellies (bobbing) pop your bubble: you tumble, spill 3 pearls (all, if fewer) and are safe for 1.5 s in a fresh bubble. Spilled pearls sink slowly; anyone can grab them, you only after 1.5 s.
- Fall behind and the screen's left edge carries you. Pinned between that edge and rock, you pop as above and a fresh bubble floats you out to open water.
- At GO, divers hover until their first hold or 1.5 s.
- When a cave ends everyone hovers where they are; nothing more is taken or lost until the next cave.
- Most pearls after three caves wins; equal totals share the place.

## Phone
- `tap` template. The whole screen is the zone, label **Hold**; the avatar on it smiles while held (the kit's own touch).
- Status strip: pearls as the score.
- Pearl: `tap` buzz. Big pearl: `win`. Popped: `hit`, and the status says **Popped** (tone bad) for 1.5 s.
- Between caves: the zone is disabled and the status title is **Cave 2** or **Cave 3**. After the last cave the zone stays disabled, with no title, until the results.

## TV
- One shared cave scrolling right to left, as wide as the screen. Its water starts below the score strip and the clock at every player count (the kit's `playArea({ players, clock: true })`, so the cave is drawn a little under 1:1); its rock reaches up behind the strip. Rock from the kit's tile drawing; water in `world-bg`, with slanting light shafts (`world-item`, faint) and drifting specks (`world-line`) moving slower than the rock, for depth.
- Each diver is their avatar inside a clear bubble rimmed in their colour, with their name tag. Held: the bubble swells and the diver tilts up, trailing small bubbles. Let go: it shrinks and tilts down. Who is rising reads at a glance.
- Popped: a burst ring, the `hit` face, pearls spraying out.
- Currents: streaks and specks flowing their way (`world-line`). Pearls glint (`world-item`); clams open and shut; urchins are spiky (`world-void`); jellies bob.
- Score strip: pearls per diver. `hud.timer`: the cave's time left. `+1` pops in the diver's colour per pearl, `+5` per big pearl.
- End of a cave: each diver's haul for it shows as `+N` (`-N` after a net loss), one line per diver beside its avatar, most first, popping in one after another on the side of the screen away from the pack (bunched bubbles can't hide them); then the card **Cave 2**.
- Music `action`, `tense` for the last 10 s of Cave 3.

## Results
- Placements by total pearls; ties share.
- Awards: **Most clams** (big pearls), **Pearl thief** (spilled pearls grabbed), each only when above zero.

## Parts
Tap zone, status panel. Card: "Rise, sink, grab pearls", 1–12, 3 min. How to play: "Hold to rise, let go to sink", "Ride the currents", "Most pearls wins".

## Tuning (world px and seconds; tiles 60)
- The cave is drawn at (1080 − water top) / 900 stage px per world px, about 0.9: its water top is 56 px under the kit's play area (y 266 with up to 10 players, 274 at 11–12, whose strip wraps to two rows), and the floor's row ends at the bottom of the stage.
- Cave: 14 rows of water, 6 rows of rock above it (behind the strip) and 1 below; seven sections of 32 columns, the camera scrolling all but its last view (about 47 s). Pace 210 px/s at a cave's start, rising 1.25 px/s every second; caves 2 and 3 start 20 and 40 faster.
- Hold: 1300 px/s² up. Let go: 1000 px/s² down. Water drag 2.5/s, so top speed is 520 up, 400 down; rises and falls are capped at 520 (the kit's `maxRise` and `maxFall`), so holding in a vent tops out there too.
- Streams ±220 px/s along the screen. Vents 1400 px/s² up (they lift a diver who lets go); down-drafts 1100 px/s² down (a hold still rises, slowly).
- Screen edges (stage px): the left edge pushes at x 100; the right holds divers back at x 1720 (the kit's `{ back, front }` margins).
- Diver box 48 × 48 (drawn 88), so a diver level with a one-tile gap slips through. Pearl reach 44. Clams open 1.5 s in every 4.
- Popped: spill 3, tumble 0.5 s without control, safe 1.5 s.

## Joining
- Late joiners watch and play the next game.
- Kicked: gone at once, with their pearls and their strip entry.
- Disconnected: the bubble goes faint with the avatar asleep inside; it floats mid-water with the cave, passes through rock, can't pop or take pearls. Back: it wakes where it is, safe for 1 s, pearls kept; at GO or between caves it hovers there like everyone else.
- Host refresh: during a cave, that cave replays from its start (same seed, same cave) with earlier caves' totals kept; between caves, the next cave starts with the totals so far; after the last cave, the results. Checkpoints at each cave's start and at its end (naming the next cave).

## Secrets
None: everything is on the TV.

## Caves (data)
- 15 hand-built sections of 32 × 14 tiles, five per cave. Cave 1 gentle: open water, a fork around a rock, a fast lane. Cave 2: vents, clam beds, urchin gardens. Cave 3: tight bends, down-drafts, jellies.
- A cave is an open-water opening, then its five sections in an order drawn from a seed saved in the checkpoint.

## Kit use
- Level format: rock tiles, markers (pearl, crowd pearl, clam, urchin, jelly path, start) and current tiles (stream forward, stream back, vent, down-draft).
- Tile collision: divers slide along rock.
- Buoyancy: a vertical force per body that the game sets every step (hold up, let go down), with water drag and speed caps.
- Currents: the kit applies current tiles to bodies inside them.
- Moving platforms: jellies follow a mover's path, non-solid.
- Camera: auto-scroll at a pace the game sets; pushes bodies at its left edge and says when one is pinned against rock; holds them back at its right edge.
- Tile drawing from theme tokens.
- My folder adds: hold to buoyancy, the bubble divers' art, pearls, clams, urchins, spills, soft diver bumping, the sleep bubble, scoring and awards, and the caves' data.

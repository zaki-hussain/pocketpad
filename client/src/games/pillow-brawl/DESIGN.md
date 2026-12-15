# Pillow Brawl

A log raft on open water, everyone aboard with a pillow. Knock rivals overboard; whoever
goes in swims back. Unlike Plank Panic: one open raft that rocks with its load and with
swells (no walkways, no crumbling); a quick bop or a charged, telegraphed wallop;
knock-back that grows with hits taken; no lives, timed rounds scored by splashes.

## Players

- 2 to 12. The raft scales from 0.7 of full size at 2 to full size at 9+. Start spots
  sit evenly round the raft, facing in, and turn one place each round.

## Rules

- Stick walks and faces; you swing the way you face.
- **Bop** (tap Swing): a quick swat in a short arc. **Wallop** (hold, release): a wedge
  in your colour grows on the floor showing its reach; release for a wider, harder
  swing. You walk slowly while winding up, and a bop on you knocks the wind-up out.
- Each hit adds dizzy stars (bop 1, full wallop 2, at most 5); each star makes the next
  hit throw you further. One fades per 4 s unhit; all go when you fall in.
- **Dash**: a short burst towards the stick; dashing into someone bumps them (no star).
- The raft tips towards weight bunched on one side, and everyone aboard slides gently
  downhill. Every 10 to 14 s a swell, warned by a foam crest crossing the water, shoves
  everyone aboard its way.
- Off the edge: splash. Whoever hit you (pillow or dash) in the last 3 s scores it;
  walking or sliding off alone scores for nobody.
- In the water you swim (Dash paddles). Touch the raft after 1.2 s to climb back on,
  safe for a moment. After 6 s a wave lifts you aboard anyway.
- Rounds of 60 s; the last 15 s are a storm (banner "Storm"): stronger swells every
  4.5 s. Three rounds, a new raft each: Square, Round (a mast in the middle), Long (two
  barrels). Mast and barrels block bodies, not pillows.
- Most splashes over three rounds wins; ties go to fewer falls, then share the place.
- How-to: "Tap bop, hold wallop", "Dizzy flies further", "Most splashes wins".

## Phone

- `gamepad`: joystick walks; **Swing** (primary, icon `throw` until a pillow icon
  exists, `chargeMs` 900, `cooldownMs` 380); **Dash** (secondary, `dash`, `cooldownMs`
  1400). Status: splashes (`score`).
- In the water: Swing disabled, Dash becomes **Paddle** (primary), status **Splash** with
  "by Sam" if scored, tone `warn`. Asleep in a ring: the same, without the Splash.
- Buzz `hit` when hit, `lose` on falling in, `tap` on scoring. Between rounds:
  `message`, title **Time**, splashes and current place.

## TV

- Water fills the stage: no theme has a water colour, so it is `team-2` (a muted blue in
  every theme) over `world-bg`, deepening to `world-void` at the edges; foam, ripples and
  swells in `world-item`. The raft is lashed logs (`world-ground`, `world-ground-2`,
  ropes `world-wall-edge`), its low side dipping. Thick strokes follow `outline-width`.
- With fewer than nine players the view zooms in on the smaller raft (up to 1.35×), so
  bodies and tags are bigger; swimmers stay in the water the screen shows.
- Pillows in each player's colour; bop and wallop arcs as smears; feathers burst on hits.
  Dizzy stars (`warn`) orbit heads and wind-up wedges show where wallops land, so who
  is fragile and who is dangerous reads at a glance.
- Splash ring, "+1" in the scorer's colour; swimmers are heads in a ripple ring;
  climbers blink while safe. Name tags at least 0.72, larger when zoomed, kept on screen
  and nudged apart where they would overlap. Score strip: splashes, redrawn when a phone
  drops or comes back. HUD round timer. Banners: "Storm", and at each round's end "Sam
  leads" (or "wins"), or "Tied" when splashes are level; the view eases down and a touch
  out so the raft clears it and the water's bottom stays on screen.

## Results

- Placements by total splashes (ties above). Awards when earned: **Most bops** (quick
  bops landed, not wallops), **Wallops** (full-charge hits landed).

## Parts

- Joystick, big button (two), status panel.

## Tuning

- Body 28 px, avatar 56. Walk 300 px/s, grip 12/s; knocked, glide at 3.5/s.
- Bop: under 180 ms held; reach 115 px, ±65°, knock 440 px/s. Wallop: full at 900 ms;
  reach 140 px, ±80°, knock 520 to 1000 px/s; 55% walk while winding; lunge 180 px/s.
- Knock × (1 + 0.3 per star). Dash +900 px/s for 0.16 s, bump 340, paddle +400.
- Tilt up to 140 px/s², weight shared by max(players, 4). Swell 420 px/s² for 1.1 s,
  first at 8 s; storm × 1.3.
- Fall at 8 px past the edge; splash 450 ms; swim 170 px/s; climb 400 ms; safe 1.5 s
  (ends at your own swing). Round break 2.6 s.

## Joining

- Late joiners spectate until the next game. Kicked: gone at once, nobody scores.
- Disconnected: floats off asleep in a rubber ring, out of play, score kept. Back: climbs
  aboard, safe, same controller.
- Host refresh: mid-round, the round replays from its start on the same raft; in the
  break, play goes on with the next round (after the last, the results). Splashes, falls
  and award counts come from the checkpoint at each round's start and end.

## Secrets

- None.

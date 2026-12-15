# Bumper Boats

Round inflatable boats in a paddling pool with a drain whirlpool in the middle. Ram
rivals towards the centre; sucked in and you're out. The danger is the centre's pull;
the rim is a ring of tyres that can't knock you out, only spring you back in, and a
boat rammed into them gets flung back towards the drain.

## Players

- 2 to 12. The pool grows with the count (radius 320 px for 2, 400 px for 9+). Boats
  start evenly round a circle at 0.72 of the radius; seats rotate one place a round.

## Rules

- The water swirls anticlockwise, faster near the middle, and pulls everything in:
  weakly at the rim, very hard near the eye. A foam ring marks where the pull beats
  your engine; inside it only a boost gets you out. At GO the pull builds over 2 s.
- Boats that meet fast bounce apart, losing a little. A boosting boat is heavy for a
  moment: its ram hits hard, throws the other boat off faster than it came, barely
  recoils, and knocks the other's motor out for half a second (stars circle the rider;
  stick and Boost do nothing; a Boost pressed meanwhile fires as the motor comes back).
  Boats that only lean on each other don't bounce, and nothing ever goes faster than a
  boost, so a pile-up settles.
- The tyres spring a boat back in. A knocked boat that hits them sinks in for a moment,
  then is flung straight back towards the middle in a hop, over whoever rammed it, its
  motor still out: it lands at the foam ring and has to boost out. Sitting at the rim
  is safe until someone boosts into you.
- A boat whose centre reaches the eye spins down the drain and is out for the round.
- From 30 s the whirlpool grows (banner "Whirlpool grows"): the foam ring widens out
  to the tyres by 75 s, so in the end nowhere is safe, hugging the rim included. At
  100 s (a backstop) the boats still afloat share the round.
- Points: each boat that goes in gives 1 to every boat still afloat, plus 1 to the
  rival who last rammed it within 2 s (a dunk; it counts even if they have gone in
  since, but not for boats going in together). A ram is driving into a boat under your
  own motor or Boost; drifting into one doesn't count. The tyres' fling is still the
  rammer's.
- A round ends when one boat or none is afloat. Boats going in on the same step share
  a place; if they were the last ones, the round is a draw. Three rounds.
- Most points wins; ties go to most dunks, then share the place.
- How-to: "Steer, boost to ram", "The middle sucks you in", "Outlast, dunk".

## Phone

- `gamepad`: joystick (no label); the boat thrusts towards the stick.
- One button, **Boost** (icon `boost`, `cooldownMs` 2500): a burst towards the stick,
  or straight ahead with the stick at rest.
- Status: points. Inside the foam ring it turns `warn`, Boost's icon and **Pull**, with
  a buzz on the way in and again every 0.9 s while it stays in. A hard ram or a knock
  buzzes `hit`. A Boost that fired late (pressed while knocked) restarts the button's
  cooldown ring from then.
- Out: `message`, **Out**, round place, "by Sam" or **Sucked in**, tone `bad`. Last
  afloat: crown, **Round win**, `good`. A draw (several afloat at the time limit, or the
  last boats going in together): **Draw**, 1st.

## TV

- The pool fills the stage below the score strip: water (`world-ground`) darkening
  towards the drain (inside the water only), spiral current lines (`world-line`)
  turning faster near the middle, the eye a dark spiral (`world-void`), and tyres
  (`world-wall`, `world-wall-edge`) that squash when hit, on a `world-ground-2` deck.
- The foam ring is a ring of bobbing bubbles, ringed in `warn` while it grows.
- Boats: an inflatable ring in the player's colour with their avatar inside facing the
  way it moves, a small motor and a wake. Boost: spray and a streak. Rammed: a wobble.
  Knocked out: the hit face and stars circling. Flung by the tyres: the boat hops,
  bigger and higher, drawn over the others, its shadow left on the water.
- Sucked in: the boat spirals into the eye over 0.8 s, shrinking, avatar `hit`, splash,
  banner "Sam dunks Jo" (or "Jo sunk"), one at a time: none while another still shows.
- Score strip: points, out boats dimmed. Name tags under every boat, drawn last: scale
  0.95 up to 4 players, 0.82 up to 8, 0.72 (about 20 px) above.
- Sounds: `boost`, `hit` or `bounce` for bumps and tyres (a pile-up makes one now and
  then, at most every 90 ms), `kick` for a knock, `fall` going in, `score` for a dunk.

## Results

- Placed by total points (ties above). Awards when earned: **Most dunks** and
  **Close calls** (times a boat got back out of the foam ring).

## Parts

- Joystick, big button, status panel.

## Tuning

- Boat radius 34, avatar 56. Engine 1100 px/s², drag 3/s (top speed ~360 px/s).
- Pull 1100 × (foam / distance)² px/s², equal to the engine at the foam ring. Foam
  ring 105 px at the start, growing to the pool's radius; the eye 52 px, widening by a
  quarter of the foam ring's growth.
- Current 150 × (foam / distance) px/s, at most 220.
- Boost lifts the speed along the stick to 640 px/s; mass 3 for 0.4 s; cooldown 2.5 s.
- Speed cap 640 px/s, after a bump too. Restitution: 0.15 for contacts closing slower
  than 200 px/s, 0.8 above, 1.15 when a boosting boat is in it; under 60 px/s there is
  no bump at all. Tyre restitution 0.85, likewise.
- Knock: a boosting boat's ram closing at 200 px/s or more; motor out 0.5 s, water drag
  halved meanwhile; not again until 0.6 s after it ends. The tyres hold a knocked boat
  0.15 s, then fling it at 2.3 × its distance to the foam ring per second, a 0.36 s hop
  (longer, up to twice, while it would land on a boat), motor out another 0.5 s.
- Dunk window 2 s from the last ram (or the fling). A ram: driving into a boat at
  60 px/s or more through the water, stick towards it or Boost on. Close call: 0.3 s
  inside the foam ring, then 20 px clear.
- Growth 30–75 s, cap 100 s, break 2.6 s, 3 rounds.

## Joining

- Late joiners wait for the next game (the platform's default).
- Kicked: the boat vanishes in a ripple at once, nobody scores, the round end is checked.
- Disconnected: the boat drops anchor, drawn asleep with an anchor beside it. The
  current leaves it alone and it drags heavily, but rams still shove it, and once the
  foam ring reaches it the pull takes it like anyone. Back: the anchor lifts and the
  controller returns.
- Host refresh: the round replays from its start, with points, dunks and close calls
  from the checkpoint taken at every round start and end (a refresh in the break goes
  on with the next round, or after the last one straight to the results).

## Secrets

- None.

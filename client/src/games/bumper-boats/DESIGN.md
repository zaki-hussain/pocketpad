# Bumper Boats

Round inflatable boats in a paddling pool with a drain whirlpool in the middle. Ram
rivals towards the centre; sucked in and you're out. The danger is the centre's pull;
the rim is a ring of tyres that can't knock you out, only spring you back in.

## Players

- 2 to 12. The pool grows with the count (radius 330 px for 2, 430 px for 9+). Boats
  start evenly round a circle at 0.72 of the radius; seats rotate one place a round.

## Rules

- The water swirls anticlockwise, faster near the middle, and pulls everything in:
  weakly at the rim, very hard near the eye. A foam ring marks where the pull beats
  your engine; inside it only a boost gets you out. At GO the pull builds over 2 s.
- Boats bounce off each other with a little extra energy. A boosting boat is heavy for
  a moment: its ram hits hard and it barely recoils.
- The tyres spring a boat back in, so a ram into the rim throws you towards the middle.
  Sitting still at the rim is safe until someone rams you.
- A boat whose centre reaches the eye spins down the drain and is out for the round.
- From 40 s the whirlpool grows (banner "Whirlpool grows"): the foam ring widens to
  0.7 of the pool by 90 s. At 100 s the boats still afloat share the round.
- Points: each boat that goes in gives 1 to every boat still afloat, plus 1 to the
  rival who rammed it within the last 3 s (a dunk; it counts even if they are out).
- A round ends when one boat or none is afloat. Boats going in on the same step share
  a place; if they were the last ones, the round is a draw. Three rounds.
- Most points wins; ties go to most dunks, then share the place.
- How-to: "Steer, boost to ram", "The middle sucks you in", "Outlast, dunk".

## Phone

- `gamepad`: joystick (no label); the boat thrusts towards the stick.
- One button, **Boost** (icon `boost`, `cooldownMs` 2500): a burst towards the stick,
  or straight ahead with the stick at rest.
- Status: points. Inside the foam ring it turns `warn` titled **Pull**, with one buzz
  on the way in. A hard ram buzzes `hit`.
- Out: `message`, **Out**, round place, "by Sam" or **Sucked in**, tone `bad`. Last
  afloat: crown, **Round win**, `good`. A draw: **Draw**.

## TV

- The pool fills the stage below the score strip: water (`world-ground`), spiral current
  lines (`world-line`) turning faster near the middle, the eye a dark spiral
  (`world-void`), the foam ring dashed and pulsing, and tyres (`world-wall`,
  `world-wall-edge`) that squash when hit, on a `world-bg` deck.
- Boats: an inflatable ring in the player's colour with their avatar inside facing the
  way it moves, a small motor and a wake. Boost: spray and a streak. Rammed: a wobble.
- Sucked in: the boat spirals into the eye over 0.8 s, shrinking, avatar `hit`, splash,
  banner "Sam dunks Jo" (or "Jo sunk").
- Score strip: points, out boats dimmed. Name tags under every boat, drawn last.

## Results

- Placed by total points (ties above). Awards when earned: **Most dunks** and
  **Close calls** (times a boat got back out of the foam ring).

## Parts

- Joystick, big button, status panel.

## Tuning

- Boat radius 30, avatar 46. Engine 1100 px/s², drag 3/s (top speed ~370 px/s).
- Pull 1100 × (foam / distance)² px/s², equal to the engine at the foam ring. Foam
  ring 105 px at the start; the eye is half the foam ring.
- Current 150 × (foam / distance) px/s, at most 220.
- Boost +520 px/s, mass 3 for 0.4 s, cooldown 2.5 s.
- Boat restitution 1.15, smallest bump 120 px/s; tyre restitution 0.85.
- Dunk window 3 s. Close call: 0.3 s inside the foam ring, then 20 px clear.
- Growth 40–90 s, cap 100 s, break 2.6 s, 3 rounds.

## Joining

- Late joiners wait for the next game (the platform's default).
- Kicked: the boat vanishes in a ripple at once, nobody scores, the round end is checked.
- Disconnected: the boat drops anchor, drawn asleep. Pull and current stop acting on
  it and it drags heavily, but rams still shove it and the eye can still take it.
  Back: the anchor lifts and the controller returns.
- Host refresh: the round replays from its start, with points, dunks and close calls
  from the checkpoint taken at every round start.

## Secrets

- None.

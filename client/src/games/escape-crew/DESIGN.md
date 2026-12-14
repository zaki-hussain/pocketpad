# Escape Crew

A timed escape room on the TV. Every phone holds a different clue, so the code only comes out of talking. Category `puzzle`, music `chill` (to `tense` for a room's last 30 s).

- **Players:** 2–12 (the planned card says 8; 12 gives four crews of three).
  - Crews of 2–4 are dealt at random, sizes within one of each other, and kept for the whole game.
  - Host option **Crews** (stepper): from ceil(n/4) to min(4, floor(n/2)), default ceil(n/4). So 2–4 players are one crew, 5–8 two, 9–12 three; the host can make smaller crews, up to four.
  - One crew plays against the clock. Two or more race on copies of the same room, in step.
- **Rules:**
  - A game is a run of rooms (host option **Rooms**, 1–6, default 3), drawn from the six without repeats and played easiest first. Each room has a clock (4, 5 or 6 min) and three locks in a row; the last is the way out.
  - A lock's code is 3 or 4 symbols, all different, from 6–8 keys (moon, sun, star, heart, crown, skull, bolt, fire, shield, eye, ghost, bomb: kit icons, named aloud).
  - Each lock comes with 4–5 clues, dealt round-robin over the crew (one each for four, 2+1+1 for three, 2+2 or 3+2 for two). Every clue is needed: drop any one and more than one code fits. So no player, and no part of the crew, can open a lock alone.
  - One player is the keyholder and taps the code in order; the role moves round the crew at every lock. The keyholder holds a clue too.
  - Three kinds of lock, mixed in every room:
    - *Order*: logic clues ("Moon 1st", "Sun before Eye", "No Bolt", "Frame 2 is last"), some about picture frames hung on the TV's wall.
    - *Code*: the TV shows a coded message on a board; each phone holds part of the key ("Bolt = Moon").
    - *Dial*: the TV shows a wheel of symbols; phones hold the start ("Start at Star") and the turns ("Turn 2: 3 left"). The code is where the wheel stops.
  - A full wrong code jams the keypad for 4 s and clears it. A right one opens the lock, shows the next lock's prop on the TV, and deals new clues.
  - Stuck: nothing can break, so there is no reset. Instead a crew votes for a **Hint** (every present member holds it for 1 s): the TV shows one more symbol of the code in its slot, +30 s on the crew's time, at most all but one slot.
  - The first crew out starts **Last call**: the others get at most 60 s more. A crew still inside at zero is locked in for that room; the TV then shows its code.
  - Ranking: rooms escaped, then total time (escape time, or the full clock if locked in, plus hint time). Equal on both shares the place.
- **Phone:** `form` template, upright.
  - Keyholder: prompt = their own clue (icon + few words), room-clock timer bar, content = choice grid of the keys (icon + name; `live`, min = max = slots, so taps arrive in order and a second tap takes a key back), action = **Hint** (hold, vote pips).
  - Everyone else: prompt = the lock's name (**Chest**, **Clock**), timer bar, content = private card with the clue (icon + few words; 2–3 clues joined by a dot for small crews), action = **Hint**.
  - Between locks an **Open** screen for 1.5 s with a buzz; after the room a `message`: **Escaped** with the time (good), or **Locked in** (bad); then **Next room** (busy).
- **TV:**
  - Each crew's copy in its own panel: one copy fills the stage; 2 side by side; 3 in thirds; 4 in a 2×2 grid. One scene size, scaled to fit.
  - A panel holds the room (wall, floor, door, the lock objects, and the active lock's prop: frames, a coded board or a wheel), the active lock lit with its slots filling as the keyholder taps and its keys shown small underneath, and three padlocks for progress. The crew stands in the room: keyholder at the lock, asleep avatars when away, name tags.
  - Wrong code: the lock shakes and the slots flash `bad`. Open: the object swings open with a `reveal`. Escape: the door opens and the crew hops out; the panel shows the time.
  - Room clock in the HUD timer; score strip shows each player's rooms escaped. Banners: "Crew 2 out", "Last call".
- **Results:** crews placed by the ranking; teammates share a place, so one crew takes first together. Awards: **Fastest lock** (the keyholder, its time) and **Clean run** (each member of a crew that escaped every room with no hint and no wrong code).
- **Parts:** private card, choice list, button (Hint), timer bar, status panel (`message` screens).

**Tuning** (starting values): room clocks 4 / 5 / 6 min by difficulty; Last call 60 s; jam 4 s; Hint hold 1 s, +30 s; keypad passes on after its keyholder is away 5 s; 3.5 s pause and a room card between rooms; checkpoint at every lock and every 10 s.

**Joining:**
- Late joiners watch and join from the next game.
- Disconnected: drawn asleep, keep their clue (it waits on their phone), and are left out of Hint votes. A keyholder away 5 s passes the keypad to the next present crewmate, who keeps it for that lock.
- Reconnect: the same screen as before.
- Kicked: out of the crew at once; the current lock's clues are dealt again over the rest. A crew emptied by kicks leaves the race; a crew of one plays on with every clue.
- Host refresh: back in the same room and lock, crews and symbols unchanged (seeded), the clock as last saved.

**Secrets:**
- A clue exists only on its holder's phone (card, or the keyholder's prompt). The TV draws props, slots, keys, entered symbols and hints: never a clue, in text, banner or picture.
- Each crew's copy swaps the symbols (seeded), so an answer overheard from, or a phone seen in, another crew is useless.
- The one exception: a kicked player's clues go to their crewmates.
- Harness tests: each clue string is in exactly one phone's screen, never in another crew's or teammate's, nor in any TV text or banner.

**Levels** (rooms are plain data; a test solves each lock from its clues for crews of 2, 3 and 4, and checks every clue is needed):
1. Tea Room (4 min): tea tin (order 3), cupboard (code 4), door (order 3).
2. Greenhouse (4 min): seed box (order 3), sundial (dial 3), gate (code 4).
3. Clock Shop (5 min): cuckoo clock (dial 3), drawer (order 4), door (code 4).
4. Ship's Cabin (5 min): sea chest (code 4), compass (dial 4), hatch (order 4).
5. Observatory (6 min): star chart (order 4, frames), telescope (dial 4), dome (code 4 with order clues).
6. Toy Workshop (6 min): music box (dial 4 with order clues), toy chest (order 4), door (code 4).
- Bigger groups: every crew plays its own copy of the same room, side by side, with its own symbols.

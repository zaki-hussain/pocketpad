# Escape Crew

A timed escape room on the TV. Every phone holds a different clue, so the code only comes out of talking. Category `puzzle`, music `chill` (to `tense` for a room's last 30 s).

- **Players:** 2–12 (the planned card says 8; 12 gives four crews of three).
  - Crews of 2–4 are dealt at random, sizes within one of each other, and kept for the whole game.
  - Host option **Crews** (stepper): from ceil(n/4) to min(4, floor(n/2)), default ceil(n/4). So 2–4 players are one crew, 5–8 two, 9–12 three; the host can make smaller crews, up to four.
  - One crew plays against the clock. Two or more race through the same room, in step, each crew on its own draw of every lock (below).
- **Rules:**
  - A game is a run of rooms (host option **Rooms**, 1–6, default 3), drawn from the six without repeats and played easiest first. Each room has a clock (4, 5 or 6 min) and three locks in a row; the last is the way out.
  - A lock's code is 3 or 4 symbols, all different, from 6–8 keys (moon, sun, star, heart, crown, skull, bolt, fire, shield, eye, ghost, bomb: kit icons, named aloud).
  - Each lock comes with 4–5 clues, shuffled and dealt round-robin over the crew (one each for four, 2+1+1 for three, 2+2 or 3+2 for two). Every clue is needed: drop any one and more than one code fits. So no player, and no part of the crew, can open a lock alone: any hand a deal (or a kick) can give, up to the bigger half of the clues, leaves at least 6 codes.
  - Each crew draws each lock for itself, from its own random stream: its own code, its own panel (frames hung in its own order, its own board symbols, its own wheel order) and its own pattern of clues, picked from the lock's family. A family holds every pattern that is sound and keeps the 6-code floor, kept to those that give nothing away: whatever one player holds, every code those words allow is the answer of some draw that deals them. So another crew's whole lock (code, panel, clues), or the room remembered from an earlier game, adds nothing to a player's own hand.
  - One player is the keyholder and taps the code in order; the role moves round the crew at every lock. The keyholder holds a clue too.
  - Three kinds of lock, mixed in every room:
    - *Order*: logic clues, each read one way only and each about one symbol: "Moon is 1st", "Moon is last", "Moon is in, not 2nd", "Moon is 1st or last", "Moon is in", and "Frame 2 is last" about picture frames hung on the TV's wall. A 3-symbol lock draws from 39 patterns of "is in" clues; a 4-symbol lock places two or three symbols and says something about the rest (28 patterns, the placing clues on the keypad's words or the frames). No clue says two symbols are side by side: every way of drawing one fell under 6 codes for some hand read as "this one, then that one".
    - *Code*: the TV shows a coded message on a board; each phone holds part of the key ("Bolt means Moon"): the whole key, or two or three pairs and order clues for the rest (the same 28 patterns).
    - *Dial*: the TV shows a wheel of symbols; phones hold the start ("Start at Star") and the turns ("Turn 2: 3 left"). The code is where the wheel stops. Every turn moves the pointer (a later one may come back to the start); start and stops are drawn anywhere on the wheel.
  - A full wrong code jams the keypad for 4 s and clears it; each further wrong code on the same lock jams twice as long, up to 16 s, so guessing is slower than talking. A right one opens the lock, shows the next lock's prop on the TV, and deals new clues.
  - Stuck: nothing can break, so there is no reset. Instead a crew votes for a **Hint** (every present member holds it for 1 s, and never fewer than two in a crew of two or more, so nobody calls one alone): the TV shows one more symbol of the code in its slot, +30 s on the crew's time, at most all but one slot of each lock (counted afresh at every lock).
  - The first crew out starts **Last call**: the others get at most 60 s more. A crew still inside at zero is locked in for that room; the TV then shows its code.
  - Ranking: rooms escaped, then total time (escape time, or the full clock if locked in, plus hint time). Equal on both shares the place.
- **Phone:** `form` template, upright.
  - Keyholder: prompt = their own clues (with the icon when there is one; two or more split by a dot, each kept whole), room-clock timer bar, content = choice grid of the keys (icon + name; `live`, min = max = slots, so taps arrive in order and a second tap takes a key back; locked while jammed), action = **Hint** (hold, vote pips: votes so far of those needed).
  - Everyone else: prompt = the lock's name (**Chest**, **Clock**), timer bar, content = their clues as a list, one clue to a row (icon + few words, all ticked, locked: nothing to tap), action = **Hint**.
  - Between locks an **Open** screen for 1.5 s with a buzz; after the room a `message`: **Escaped** with the time (good), or **Locked in** (bad); then **Next room** (busy).
- **TV:**
  - Each crew in its own panel: one crew fills the stage; 2 side by side; 3 in thirds; 4 in a 2×2 grid (crew labels beside). One scene size, scaled to fit, under the HUD as measured (`ctx.hud.top()`: the strip, two rows at 11–12 players) and clear of the clock, placed once at GO for the whole game. Name tags never under 0.72 scale and kept inside their scene (a second row when long names would touch); TV text never under 30 px; symbols (keys, slots, frames, board, wheel) never under 28 px.
  - A panel holds the room (wall, floor, door, the lock objects, and the active lock's prop: frames, a coded board or a wheel), the active lock lit with its slots filling as the keyholder taps and its keys shown small underneath, and three padlocks for progress. The crew stands in the room: keyholder at the lock, asleep avatars when away, name tags.
  - Wrong code: the lock shakes and the slots flash `bad`. Open: the object swings open with a `reveal`. Escape: the door opens and the crew hops out; the panel shows the time.
  - Room clock in the HUD timer; score strip shows each player's rooms escaped. Every room is named by a card before its locks begin, never by a banner over them. Banners: "Last call" (a race, when the first crew gets out), "Escaped" (one crew), "Time".
- **Results:** crews placed by the ranking; teammates share a place, so one crew takes first together. Awards: **Fastest lock** (the keyholder, its time) and **Clean run** (each member of a crew that escaped every room with no hint and no wrong code).
- **Parts:** card (each phone's crew before GO), choice list (the keys; a locked one for clues), button (Hint), timer bar, status panel (`message` screens).

**Tuning** (starting values): room clocks 4 / 5 / 6 min by difficulty; Last call 60 s; jam 4 s, ×2 per further wrong code on a lock, up to 16 s; at least 6 codes for any hand; Hint hold 1 s, +30 s, at least 2 votes, all but one slot per lock; keypad passes on after its keyholder is away 5 s; a room card before each room (3.5 s pause between rooms); checkpoint at every wrong code, hint and lock opened, at each room's end and every 10 s.

**Joining:**
- Late joiners watch and join from the next game.
- Disconnected: drawn asleep, keep their clue (it waits on their phone), and are left out of Hint votes. A keyholder away 5 s passes the keypad to the next present crewmate, who keeps it for that lock.
- Reconnect: the same screen as before.
- Kicked: out of the crew at once; the kicked player's clues for the current lock go to whoever holds fewest, and everyone keeps their own (so nobody sees more than one hand). A crew emptied by kicks leaves the race; a crew of one plays on with every clue (and may call a Hint alone).
- Host refresh: back in the same room and lock, crews, draws and hands unchanged (hands are saved, so a refresh after a kick deals nothing again), the clock as last saved, with the lock's wrong codes (the next jam as long), what was left of a jam, its hints, the keys tapped so far and the time on it (Fastest lock); no card or banner again. In the break after a room: straight on to the next room with the finished one counted; after the last room, the results (the game ends as it is made).

**Secrets:**
- A clue exists only on its holder's phone (their list, or the keyholder's prompt). The TV draws props, slots, keys, entered symbols and hints: never a clue, in text, banner or picture.
- Each crew draws its own code, panel and pattern of clues, so an answer overheard from, a clue read off a phone in, or a panel seen of another crew is useless: a test checks, for every lock and every hand a player can hold, that knowing every pattern the lock can draw leaves exactly the codes the hand's own words allow.
- The one exception: a kicked player's clues go to their crewmates.
- Harness tests: each clue string is in exactly one phone's screen, never in another crew's or teammate's, nor in any TV text or banner; checked on every message each phone is sent through phone reloads, drops, the host's link dropping, kicks and a host refresh. What each player has ever been shown of a lock never opens it alone, through kicks and refreshes.

**Levels** (rooms are plain data, each lock a plan: kind, keys, length and clue family; a test checks every pattern of every family, and many draws of every lock: one code, every clue needed, at least 6 codes for every hand up to the bigger half, and nothing more for knowing the family):
1. Tea Room (4 min): tea tin (order 3), cupboard (code 4, the whole key), door (order 3).
2. Greenhouse (4 min): seed box (order 4, frames), sundial (dial 3), gate (code 4, the whole key).
3. Clock Shop (5 min): cuckoo clock (dial 3), drawer (order 4), door (code 4 with order clues).
4. Ship's Cabin (5 min): sea chest (code 4 with order clues), compass (dial 4), hatch (order 4).
5. Observatory (6 min): star chart (order 4, frames), telescope (dial 4), dome (code 4 with order clues).
6. Toy Workshop (6 min): music box (dial 4), toy chest (order 4), door (code 4 with order clues).
- Bigger groups: every crew plays the same room, side by side, each on its own draw of its locks.

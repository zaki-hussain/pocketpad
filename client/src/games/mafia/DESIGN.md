# Mafia: the design as built

PLAN.md section 6.6 is the brief. This file says how the game works now,
including the choices made while building and checking it.

## Setup

- 5 to 12 players. Options on the how-to card:
  - **Mafia**: a stepper, pre-set to 1 for 5–6 players, 2 for 7–9, 3 for 10–12.
    It goes up to `maxMafia(n) = floor((n - 2) / 2)`: 1 at 5, 2 at 6–7, 3 at 8–9,
    4 at 10–11, 5 at 12. That is the most Mafia for which one night's kill still
    leaves them fewer than the town, so no game can end at the first dawn. (The
    plan said "below half the room"; at odd counts that let one kill end the game.)
  - **Doctor**, **Detective**: on or off. Both off is the plain game.
- Roles are dealt at random and shown on a hold-to-reveal card. Mafia players see
  their teammates' faces on their card.

## The phases

```
roles → nightfall → mafia → doctor → detective → dawn → news → discuss → vote → verdict → nightfall …
                                                         ↘ end ↙            ↘ end ↙
```

- **Roles** (20 s): read your card, press Ready. Ends when everyone connected is ready.
- **Nightfall**: "close your eyes", then 3 s of quiet.
- **Night steps**, one per role in play: "X, open your eyes", every living phone
  gets the same list (the role's picks count, anyone else's do nothing), then
  "X, close your eyes" and 3 s.
  - **Mafia** (40 s): they see each other's picks live. Teammates are on their
    list but greyed out: the Mafia cannot target their own. Ends when every
    Mafia player has pressed Done, or at the timer. Most picks wins, a tie is
    settled at random, no pick at all takes someone from the town at random.
  - **Doctor**: pick anyone, yourself included.
  - **Detective**: pick someone, press Check, and the card turns into that
    player's face under "Town" or "Mafia". It stays on their card until the next
    check. A Done button follows the check.
  - A Doctor's or Detective's step runs for a length drawn at random from 12 s
    (`roleStepMinMs`) up to its timer (20 s, 25 s), the same draw whether that
    player is alive or out, and whatever they press. Done never ends it early.
    The phones' timer shows the drawn length. So nothing about a step's length
    tells the room whether the role is still in the game.
- **Dawn**: "good morning"; the night's loss is settled (the Mafia's target, unless
  the Doctor saved them).
- **News**: who was lost, or a quiet night.
- **Discuss**: 100 s plus 12 s per living player, at most 210 s. More than half the
  living pressing Skip ends it.
- **Vote** (25 s): pick a living player or "None". Ends when everyone connected
  has voted.
- **Verdict**: every vote shown at once on the TV for 8 s, then the result.
  - **The rule: most votes goes.** A tie for the most votes, or "None" having
    the most, sends nobody out. No votes at all sends nobody out. (The plan's
    "a majority eliminates; a tie eliminates nobody" read as most-votes, since
    the tie clause only makes sense that way.)
- **End**: the town wins when every Mafia player is out; the Mafia win when they
  equal the town. The winning side's line, then the cast stands in a row with
  every role shown, and the TV replays each night: who the Mafia went for (and
  "Saved" if the Doctor saved them), who the Doctor protected, who the Detective
  checked and their side, and who the day voted out.

Placements: the winning side first, the losers second. Awards: "Life saver" (the
Doctor, saves that stopped a kill) and "Sharp eye" (the Detective, Mafia found).

## Secrets

- Nothing secret is drawn, shown or said on the TV until the end. At night every
  living player is drawn asleep, and only players already out carry a badge.
- At night every living phone gets a screen of the same shape at the same moment,
  marked `quiet` (no taps, sounds or buzz), from nightfall until dawn.
- The only secrets a phone ever holds: its own role card; for the Mafia, their
  teammates on the card, their teammates' picks and the greyed teammates on
  their list; for the Detective, the answers to their own checks.
- **Ghosts** (out, but still in the room) get the whole cast: every role, the
  living lit up in the ghost's own colour and listed first, the dead greyed out
  and listed last, with the picks and votes being made shown live.

## Host refresh

Each phase is saved as it starts, with a seed for its words and timings. Anything
secret or final is saved the moment it happens:

- every answer confirmed on a phone (a night pick, the Detective's check, a vote);
- each night step's result, before "close your eyes";
- the night's loss and the elimination, before the news is said;
- the vote's tally, before the reveal; the elimination, before the verdict is said;
- the winner, as the end starts.

A resumed phase goes on from what was saved and never decides anything again:
a confirmed pick or vote comes back locked; a Detective who had checked gets the
same answer and no second check; a settled step goes straight to "close your
eyes"; the news, the verdict and the win are said again in the same words; a
player who was out stays out; a closed vote is never held again.

## Players coming and going

- Late joiners wait for the next game.
- A dropped phone is drawn asleep and gets its screen back on return; nothing waits
  on it (the timers run).
- A kicked player leaves at once: their seat stays empty, any pick of them is
  undone so the picker can choose again, and the game ends at once if the kick
  settles it. For the end, kicked players come back in the line-up, faint and
  asleep, with their roles, and appear in the night replay where they were picked.

## The TV

- The square by day and the night sky, players in a ring; directions as large
  words with an icon, and spoken.
- Vote reveal: each group of voters' faces sits in front of whoever they voted
  for ("None" in the middle, behind a cross), with the count right beside its
  own faces. Groups are pushed clear of each other and of every seat, straight
  down from a seat along the top, up from one along the bottom, across from one
  at the sides, so each stays in front of its own player (`voteLayout`, tested
  at every count from 5 to 12).
- Badges beside players (Ready, Skip, voted, out, and the roles at the end) are
  updated in place: only one that is new or changed pops in.
- The replay's words sit on a card with a side-coloured rim, readable in every theme.

## Known gaps

- After a host refresh the platform's 3-2-1-GO countdown still beeps and buzzes
  on every phone, at night too. The game's own screens during that countdown are
  already `quiet` at night; the countdown is the platform's.
- The ghost list's icons replace the players' faces (a choice option with a
  `playerId` shows no icon). A face plus a role badge waits on the choice part.

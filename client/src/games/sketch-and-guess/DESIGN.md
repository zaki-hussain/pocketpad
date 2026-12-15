# Sketch & Guess: design

Category `drawing`. Card: "One draws, everyone guesses". How to play: "Pick a word, draw it", "Type your guesses", "Quick guesses score more". Music `chill` (`tense` for the last 10 s of a drawing). Built on the doodle kit (`_doodle-kit`) and the draw pad, text input and choice list parts. The plan's entry is PLAN.md 6.7; this file is the game as built.

- **Players:** 3–12.
- **Host options:** **Seconds** to draw (40–120, step 10, default 80). **Rounds**: how many times each player draws (1–3; default 2 with four or fewer players, else 1).
- **Rules:**
  - Players take turns as the artist, in one shuffled order repeated for each round.
  - **Pick (15 s):** the artist chooses one of three words (the kit's `WordDealer`, no word twice in a game). Nobody else sees them. If time runs out, one is picked for them. If their phone is away, the turn is skipped.
  - **Draw:** the artist draws, and the strokes appear live on the TV. Everyone else types guesses.
    - Letters are given away as hints: about a third of the letters, at most 5 and never all, spread from 35% to 80% of the drawing time.
    - A right guess scores 10 at the start, falling to 2 as the clock runs out. That guesser is then done for the turn.
    - The artist scores a share of 10: the share of the guessers still in the game who got it. It is worked out again when a guesser leaves, and never goes down.
  - **Judging a guess:** case, spaces, accents and punctuation are ignored.
    - **Close:** "Close!" is shown to that guesser alone, never on the TV. A guess is close when:
      - it is a letter off, or two letters off for words of 8 letters or more, and the word has at least 4 letters;
      - or the word is inside the guess, or the guess inside the word, and the shorter one has at least 4 letters and is at least 55% as long as the other ("snow" on snowman, not "car" on carrot);
      - or one of its words is a whole word of the answer ("teddy" on teddy bear).
    - **Near:** not close, but not shown on the TV either. The guesser is told nothing. A guess is near when:
      - it is within 1 edit of a word up to 4 letters, 2 up to 8 letters, or 3 beyond, either of the whole answer or of one of its words ("snomen", "tedy bare");
      - or it is inside the word, or holds it, with at least 3 letters;
      - or it shares a long run of letters with the word.
    - **Wrong:** everything else goes to the TV's feed.
  - **A turn ends** when:
    - every guesser has it;
    - the time runs out (a guess up to 0.4 s late still counts);
    - the artist leaves (the TV says "Sam left" over the word and the picture so far);
    - the artist's phone has been away for 12 s ("Sam is away").
  - **Reveal (6 s):** the word on the TV, with who got it and for how much.
  - **Winning:** most points. Equal points share the place.
- **Phone:**
  - **Pick:** the artist gets a `form` with the choice list ("Pick one", three words). Everyone else gets "Sam picks".
  - **Draw, artist:** a `form` with the draw pad. The word is the form's prompt text, above the pad, so it stays in view the whole time they draw. It is not the private card: a hold-to-reveal card would hide the word while drawing. Done turns the screen into a message with the word as its title, and the clock keeps running.
  - **Draw, guessers:** a `form` with the text input ("Guess").
    - The hint is the box's placeholder: blanks and letters, with no-break spaces inside a word, so a word never splits across lines.
    - After a close guess the placeholder says "Close!" for 2.5 s.
    - Hints and notes are patches to the box, never a new screen, so a guess on its way is never dropped.
    - A right guess turns the screen into "Got it +8".
  - **Reveal:** the artist sees their points. A guesser sees "Got it +N" or "Missed". Nobody's phone shows the word.
  - **Buzz:** `turn` to the new artist, `win` to a guesser who gets it, `tap` to the artist when someone does and to a guesser on a close guess.
- **TV:**
  - The score strip.
  - The board, a square sheet on the left, with the pen tip shown while drawing.
  - On the right: the hint tiles (one line, or two broken between words, letters never under 28 px); the artist with a pencil and "2 / 6" (turns played and in all); the feed of the last 6 wrong guesses and "got it!"s; and the row of guessers, ticked as they get it.
  - Pick: the board shows three face-down cards and the artist, big, once. Beside it, only the turn count.
  - Reveal: the word on solved tiles, a title ("Everyone got it!", "Nobody got it", "Sam left", "Sam is away"), and the artist and everyone who got it with their points, in two columns above 6.
  - Older feed entries fade a little, never below 78%.
  - Sounds: `whoosh` (pick), `chime` (drawing starts), `pickup` (a hint letter), `score` in the guesser's note (got it), `tick` (last 5 s), `timer-end` or `round-end`, then `reveal`. Nothing is spoken.
- **Results:** placed by points.
  - Awards: **Top artist** (most points as the artist), given only when one or two players share it. **Quickest guess** (fastest right guess, in seconds).
- **Secrets:** the three words and the word go only to the artist's phone until the reveal. The TV shows only blanks and the hint letters, and never a close or near guess. Nothing is spoken.
- **Host refresh:**
  - Every phase carries on with the time it had left. Pick and reveal save their clock each second; a pick gets at least 3 s back.
  - Nothing is played or buzzed a second time.
  - Mid-drawing:
    - the phones keep their screens until GO, so the pad keeps its picture;
    - the TV shows the saved picture (saved whole, not thinned) until the pad sends its own again;
    - an artist who had pressed Done stays done.
  - A phone that comes back gets the picture as the pad's value.
- **Parts:** draw pad, text input, choice list, timer bar, status panel.

**Tuning** (in `rules.ts` and `host.ts`; starting values):

| What | Start |
|------|-------|
| Pick / reveal | 15 s / 6 s; a pick resumed after a host refresh: at least 3 s |
| Drawing time | `seconds` option, default 80 s |
| Hints | `HINT_SHARE` 0.34 of the letters, `MAX_HINTS` 5, from `HINT_START` 0.35 to `HINT_END` 0.8 of the time |
| Guess points | `GUESS_MAX` 10 to `GUESS_MIN` 2 |
| Artist points | `ARTIST_MAX` 10, times the share who got it |
| Artist away | `ARTIST_AWAY_MS` 12 s |
| Close | `CLOSE_SHARE` 0.55, `CLOSE_MIN_LETTERS` 4 |
| Near (kept off the feed) | `feedEdits`: 1 edit up to 4 letters, 2 up to 8, then 3 |
| Feed | `FEED_SIZE` 6, fading to `FEED_FADE_MIN` 0.78 |
| Top artist | not given when more than `MAX_SHARED_AWARD` (2) share it |

**Joining:** late joiners wait as spectators and join from the next game.

// The doodle kit: the code Copycat, Doodle Telephone and Sketch & Guess are
// built on (PLAN 6.7). It is game code like theirs, written against the frozen
// SDK (`ctx`), with the same rules: theme colours only (a drawing's own inks and
// paper excepted: they are the player's art), the game clock for all timing,
// kit parts only on the phones, shared sounds only.
//
// Import from this file:
//   import { drawingPhase, copyScreen, Album, PassingOrder } from '../_doodle-kit/index.ts';
//
// Each file's header says what it is for and shows it in use.
//
//   file          what                                                    Copycat  Telephone  Sketch&Guess
//   types.ts      KitContext (the slice of ctx the kit takes), Chain         x         x           x
//   drawing.ts    blank pages, sizes, copies, compact copies for checkpoints x         x           x
//   sanitize.ts   make a drawing or text from a phone safe to keep and show  x         x           x
//   sheet.ts      a drawing on the TV as a sheet of paper; text as a card    x         x           x
//   replay.ts     redraw a picture stroke by stroke on the game clock        x         x          (x)
//   live.ts       pictures built from the draw pad's live strokes            x         x           x
//   passing.ts    who works on which chain at each step, with leavers        x         x
//   panel.ts      the TV's "who has finished" panel: avatars, ticks, clock   x         x           x
//   phase.ts      a private phase: screens, clock, answers, fallbacks        x         x          (x)
//   screens.ts    the phone forms: draw, copy, describe, write, guess,       x         x           x
//                 pick a word, vote, like, done, watch
//   album.ts      the end-of-game show of chains: flipbook or reveal         x         x
//   scoring.ts    tallies of votes and likes, placements with ties           x         x           x
//   wordplay.ts   dealing words and prompts, checking guesses, hint letters  x         x           x
//   words.ts      the word and prompt lists (content; not code)              x         x           x
//
// How a passing game fits together (Copycat; Doodle Telephone is the same with
// text steps between the drawing ones):
//
//   create:  order = new PassingOrder(ids, steps, ctx.random); chains = one per player,
//            starting with a prompt from dealFrom(ctx.random, COPYCAT_PROMPTS, n)
//   step s:  phase = drawingPhase(ctx, { title, durationMs, screen: (p, timer) =>
//              s === 0 ? drawScreen({ prompt, timer }) : copyScreen({ drawing: last entry, timer }),
//              onEnd: (drawings) => append to chains, checkpoint, next step })
//            render: phase.render(g)                       (the TV shows who has finished)
//   end:     album = new Album(ctx, chains, { style: 'flipbook', onDone: vote })
//            vote:  choicePhase + voteScreen(chainOptions(chains, p.id)) + album.overview()
//            score: tally -> placementsFromPoints -> ctx.end
//
// And Sketch & Guess: WordDealer + pickWordScreen for the artist, drawScreen
// (live) with the secret word as the prompt, LiveDrawings on the TV through
// drawSheet, guessScreen for everyone else with isCorrectGuess and hintText
// (new letters go out with guessPatch, a patch, so no guess in flight is lost),
// DonePanel in its `row` layout as the feed of who got it.
//
// One rule for every screen here: while a player is answering, change their
// phone with ctx.controller.patch, never set (screens.ts explains why).
//
// The phone parts (draw pad, text input, choice list, private card) are built
// separately; the kit only describes screens with them.

export * from './types.ts';
export * from './drawing.ts';
export * from './sanitize.ts';
export * from './sheet.ts';
export * from './replay.ts';
export * from './live.ts';
export * from './passing.ts';
export * from './panel.ts';
export * from './phase.ts';
export * from './screens.ts';
export * from './album.ts';
export * from './scoring.ts';
export * from './wordplay.ts';
export * from './words.ts';

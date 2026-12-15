// Mafia's narration script and pacing (PLAN 6.6). Plain data, no logic.
//
// The game (host.ts) decides when each step plays; this file says what the TV's
// voice says at each step, the few words the TV shows with it, and how long
// things take. The keys are fixed: the game relies on every one of them.
//
// Lines are spoken by the browser's speech voice (ctx.audio.say), so they are
// plain words, short, and easy to say. `{name}` is filled with a player's name,
// and `{n}` with a number, only in the steps whose comment says so; only facts
// the whole town may know are ever filled in.
//
// Written by the content writer; tune PACING after real games, not the keys.

/** One spoken step. */
export interface ScriptLine {
  /** What the narrator says. */
  say: string;
  /** What the TV shows meanwhile, in large type: a few words. */
  show: string;
}

/** Ways to say the same thing. The game picks one with ctx.random, so nights don't repeat word for word. */
export type Lines = readonly [ScriptLine, ...ScriptLine[]];

export const NARRATION = {
  /** Before the first night: everyone looks at their role card. */
  roles: [
    { say: 'Look at your card. Keep it secret.', show: 'Check your role' },
    { say: 'Hold your card to see your role. Tell nobody.', show: 'Your role' },
    { say: 'Peek at your phone. Your role is top secret.', show: 'Top secret' },
    { say: 'Everyone, check your role. Keep a straight face.', show: 'Secret roles' },
  ],
  /** Night begins. */
  nightFalls: [
    { say: 'Night falls. Everyone, close your eyes.', show: 'Night falls' },
    { say: 'The sun goes down. Everyone, close your eyes.', show: 'Eyes closed' },
    { say: 'Night falls on the town. Everyone, close your eyes.', show: 'Goodnight' },
    { say: "It's getting dark. Everyone, close your eyes.", show: 'Lights out' },
    { say: 'Time for bed, town. Everyone, close your eyes.', show: 'Bedtime' },
  ],
  mafiaWake: [
    { say: 'Mafia, open your eyes.', show: 'Mafia' },
    { say: 'Mafia, open your eyes. Choose someone on your phones.', show: 'Mafia, choose' },
    { say: 'Mafia, open your eyes. Who will you take tonight?', show: 'Mafia' },
    { say: 'Mafia, open your eyes. Agree on someone, then press done.', show: "Mafia's turn" },
    { say: 'Mafia, open your eyes. Pick someone, quietly.', show: 'Mafia, wake' },
  ],
  mafiaSleep: [
    { say: 'Mafia, close your eyes.', show: 'Eyes closed' },
    { say: 'Mafia, close your eyes. Back to sleep.', show: 'Mafia, sleep' },
    { say: 'Mafia, close your eyes. Look innocent.', show: 'Eyes closed' },
    { say: 'Mafia, close your eyes. Sleep tight.', show: 'Sleep tight' },
  ],
  doctorWake: [
    { say: 'Doctor, open your eyes. Choose someone to save.', show: 'Doctor' },
    { say: 'Doctor, open your eyes. Who will you protect tonight?', show: "Doctor's turn" },
    { say: 'Doctor, open your eyes. Pick someone to keep safe.', show: 'Doctor, wake' },
    { say: 'Doctor, open your eyes. Who needs looking after tonight?', show: 'Doctor' },
  ],
  doctorSleep: [
    { say: 'Doctor, close your eyes.', show: 'Eyes closed' },
    { say: 'Doctor, close your eyes. Back to sleep.', show: 'Doctor, sleep' },
    { say: 'Doctor, close your eyes. Sleep well.', show: 'Eyes closed' },
    { say: 'Doctor, close your eyes. Rest easy.', show: 'Rest easy' },
  ],
  detectiveWake: [
    { say: 'Detective, open your eyes. Choose someone to check.', show: 'Detective' },
    { say: 'Detective, open your eyes. Who will you look into?', show: "Detective's turn" },
    { say: 'Detective, open your eyes. Pick someone to investigate.', show: 'Detective, wake' },
    { say: 'Detective, open your eyes. Who seems suspicious tonight?', show: 'Detective' },
  ],
  detectiveSleep: [
    { say: 'Detective, close your eyes.', show: 'Eyes closed' },
    { say: 'Detective, close your eyes. Back to sleep.', show: 'Detective, sleep' },
    { say: 'Detective, close your eyes. Sleep well.', show: 'Eyes closed' },
    { say: 'Detective, close your eyes. Sweet dreams.', show: 'Sweet dreams' },
  ],
  /** Everyone opens their eyes. */
  dawn: [
    { say: 'Good morning, town. Everyone, open your eyes.', show: 'Good morning' },
    { say: 'The sun is up. Everyone, open your eyes.', show: 'Morning' },
    { say: 'Rise and shine. Everyone, open your eyes.', show: 'Rise and shine' },
    { say: 'Morning has come. Everyone, open your eyes.', show: 'Sunrise' },
    { say: 'Wake up, town. Everyone, open your eyes.', show: 'Wake up' },
  ],
  /** Morning news: someone was lost in the night. `{name}`. */
  killed: [
    { say: 'Sadly, {name} did not wake up.', show: '{name} is out' },
    { say: 'Oh no. {name} was taken in the night.', show: '{name} was taken' },
    { say: 'Bad news, town. {name} has vanished.', show: '{name} vanished' },
    { say: 'The Mafia paid a visit. {name} is out.', show: 'Goodbye, {name}' },
    { say: '{name} did not wake up. No hints from the sidelines, please.', show: '{name} is out' },
  ],
  /** Morning news: nobody was lost (saved, or no pick). */
  quietNight: [
    { say: 'Everyone woke up. What a quiet night.', show: 'Quiet night' },
    { say: 'Good news. Nobody was taken last night.', show: 'Nobody out' },
    { say: 'Everyone is still here. A peaceful night.', show: 'All here' },
    { say: 'Not a peep last night. Everyone woke up.', show: 'Peaceful night' },
    { say: 'The whole town woke up. Nobody is out.', show: 'All awake' },
  ],
  /** Discussion opens. */
  discuss: [
    { say: 'Talk it over. Who do you suspect?', show: 'Discuss' },
    { say: 'The Mafia are among you. Who could it be?', show: 'Who is it?' },
    { say: 'Time to talk. Who is acting suspicious?', show: 'Talk it over' },
    { say: 'Put your heads together. Find the Mafia.', show: 'Find the Mafia' },
    { say: 'Someone is not telling the truth. Discuss.', show: 'Discuss' },
  ],
  /** The town voted to skip the rest of the discussion. */
  discussSkipped: [
    { say: 'Enough talk.', show: 'Enough talk' },
    { say: 'The town has heard enough.', show: 'Talk over' },
    { say: "Okay, that's enough talking.", show: 'Moving on' },
  ],
  /** Voting opens. */
  vote: [
    { say: 'Vote on your phones.', show: 'Vote' },
    { say: 'Time to vote. Choose on your phones.', show: 'Time to vote' },
    { say: 'Cast your vote on your phone.', show: 'Vote now' },
    { say: 'Who should leave town? Vote on your phones.', show: 'Vote' },
  ],
  /** A majority voted someone out. `{name}`. */
  votedOut: [
    { say: 'The town has spoken. {name} is out.', show: '{name} is out' },
    { say: 'The votes are in. {name}, you are out.', show: '{name} voted out' },
    { say: 'By a show of phones, {name} is out.', show: 'Bye, {name}' },
    { say: 'So long, {name}. The town has decided.', show: 'So long, {name}' },
    { say: '{name} is out. No hints from the sidelines, please.', show: '{name} is out' },
  ],
  /** A tie, or no majority: nobody goes. */
  noMajority: [
    { say: 'No majority. Nobody leaves today.', show: 'No one out' },
    { say: 'The votes are split. Nobody leaves today.', show: 'Split vote' },
    { say: "The town can't agree. Everyone stays, for now.", show: 'Everyone stays' },
    { say: 'No decision today. Everyone stays another night.', show: 'Nobody out' },
  ],
  /** All the Mafia are out. */
  townWins: [
    { say: 'The town wins! All the Mafia are out.', show: 'Town wins' },
    { say: 'The Mafia have been caught. The town wins!', show: 'Town wins!' },
    { say: 'Hooray! The town is safe at last.', show: 'Town saved' },
    { say: 'That was the last of the Mafia. The town wins!', show: 'Town wins' },
  ],
  /** The Mafia equal the town. */
  mafiaWins: [
    { say: 'The Mafia win! They run the town now.', show: 'Mafia win' },
    { say: 'Sneaky, sneaky. The Mafia win!', show: 'Mafia win!' },
    { say: 'Nobody saw it coming. The Mafia win!', show: 'Mafia win' },
    { say: 'The Mafia win! Nice acting, everyone.', show: 'Mafia win' },
  ],
  /** The end-of-game replay opens, roles revealed. */
  replay: [
    { say: "Here's what really happened.", show: 'The story' },
    { say: "Let's see what really happened.", show: 'The truth' },
    { say: 'Cards on the table. Here is the whole story.', show: 'All revealed' },
    { say: "Time for the truth. Here's how it all went.", show: 'What happened' },
  ],
  /** One night in the replay. `{n}` is the night's number. */
  replayNight: [
    { say: 'Night {n}.', show: 'Night {n}' },
    { say: 'Here is night {n}.', show: 'Night {n}' },
    { say: 'Now for night {n}.', show: 'Night {n}' },
  ],
} as const satisfies Record<string, Lines>;

export type NarrationStep = keyof typeof NARRATION;

/**
 * How long things take, in milliseconds.
 *
 * Tuned for about 15 to 25 minutes a game: a typical 8-player game of three
 * nights runs about 16 minutes, about 18 if every timer runs out; 12 players
 * over four nights about 23; 5 players, two nights at most, about 10. A night
 * is about a minute and a half with eyes shut, a little over two at most; the
 * day's discussion is the long part, and the town can vote to skip it.
 */
export const PACING = {
  /**
   * Silence after a line has been spoken, before the next step.
   * 1 s: enough for a line to land, short enough to keep the night moving.
   */
  afterLineMs: 1000,
  /**
   * From "close your eyes" to the next call, so eyes really are shut.
   * 3 s: time to lower a phone and settle, so no rustle shows who just moved.
   */
  eyesClosedMs: 3000,
  /**
   * Reading the role card before the first night.
   * 20 s: once a game, enough to hold the card, read it and put on a straight face.
   */
  rolesMs: 20_000,
  /**
   * The Mafia choose a victim.
   * 40 s: two or three players see each other's picks and may need a change of
   * mind to agree; it ends as soon as all press Done.
   */
  mafiaPickMs: 40_000,
  /**
   * The Doctor chooses someone to save: the longest a Doctor step runs (see
   * roleStepMinMs for the shortest).
   * 20 s: one player, one tap; most take ten seconds or so.
   */
  doctorPickMs: 20_000,
  /**
   * The Detective chooses someone to check: the longest a Detective step runs.
   * 25 s: a little more than the Doctor, to read the answer before Done.
   */
  detectivePickMs: 25_000,
  /**
   * A Doctor or Detective step runs for a length drawn at random between this
   * and its own timer (doctorPickMs, detectivePickMs), the same draw whether
   * that player is in or out, and whether they press Done early or never. So a
   * step's length says nothing about who is still alive. The phones' timer
   * shows the drawn length.
   * 12 s: time to open your eyes, find a name, pick and (for the Detective)
   * read the answer, even on the shortest draw.
   */
  roleStepMinMs: 12_000,
  /**
   * Discussion: a base, plus a little per living player, never more than the cap.
   * 100 s base: even the final three get over two minutes to argue. 12 s per
   * living player: about one more turn to speak each. 3.5 minute cap: a big room
   * argues hard but does not drag; the skip vote ends it sooner.
   */
  discussBaseMs: 100_000,
  discussPerPlayerMs: 12_000,
  discussMaxMs: 210_000,
  /**
   * Voting on the phones.
   * 25 s: time to find a name and change your mind once; ends when all have voted.
   */
  voteMs: 25_000,
  /**
   * The votes revealed together on the TV.
   * 8 s: long enough to see who voted for whom, the best gasp of the day.
   */
  revealMs: 8_000,
  /**
   * Each night in the end replay.
   * 8 s: time to read who was picked, saved and checked that night, roles shown.
   */
  replayNightMs: 8_000,
} as const;

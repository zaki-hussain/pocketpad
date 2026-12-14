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
// Filled in by the content writer; the seed values below show the shape.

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
  roles: [{ say: 'Look at your card. Keep it secret.', show: 'Check your role' }],
  /** Night begins. */
  nightFalls: [{ say: 'Night falls. Everyone, close your eyes.', show: 'Eyes closed' }],
  mafiaWake: [{ say: 'Mafia, open your eyes. Choose someone.', show: 'Mafia' }],
  mafiaSleep: [{ say: 'Mafia, close your eyes.', show: 'Eyes closed' }],
  doctorWake: [{ say: 'Doctor, open your eyes. Choose someone to save.', show: 'Doctor' }],
  doctorSleep: [{ say: 'Doctor, close your eyes.', show: 'Eyes closed' }],
  detectiveWake: [{ say: 'Detective, open your eyes. Choose someone to check.', show: 'Detective' }],
  detectiveSleep: [{ say: 'Detective, close your eyes.', show: 'Eyes closed' }],
  /** Everyone opens their eyes. */
  dawn: [{ say: 'Everyone, open your eyes.', show: 'Morning' }],
  /** Morning news: someone was lost in the night. `{name}`. */
  killed: [{ say: '{name} did not wake up.', show: '{name} is out' }],
  /** Morning news: nobody was lost (saved, or no pick). */
  quietNight: [{ say: 'Everyone woke up. A quiet night.', show: 'Quiet night' }],
  /** Discussion opens. */
  discuss: [{ say: 'Talk it over. Who do you suspect?', show: 'Discuss' }],
  /** The town voted to skip the rest of the discussion. */
  discussSkipped: [{ say: 'Enough talk.', show: 'Vote time' }],
  /** Voting opens. */
  vote: [{ say: 'Vote on your phones.', show: 'Vote' }],
  /** A majority voted someone out. `{name}`. */
  votedOut: [{ say: 'The town has spoken. {name} is out.', show: '{name} is out' }],
  /** A tie, or no majority: nobody goes. */
  noMajority: [{ say: 'No majority. Nobody leaves today.', show: 'No one out' }],
  /** All the Mafia are out. */
  townWins: [{ say: 'The town wins!', show: 'Town wins' }],
  /** The Mafia equal the town. */
  mafiaWins: [{ say: 'The Mafia win!', show: 'Mafia win' }],
  /** The end-of-game replay opens, roles revealed. */
  replay: [{ say: "Here's what really happened.", show: 'The story' }],
  /** One night in the replay. `{n}` is the night's number. */
  replayNight: [{ say: 'Night {n}.', show: 'Night {n}' }],
} as const satisfies Record<string, Lines>;

export type NarrationStep = keyof typeof NARRATION;

/** How long things take, in milliseconds. */
export const PACING = {
  /** Silence after a line has been spoken, before the next step. */
  afterLineMs: 1200,
  /** From "close your eyes" to the next call, so eyes really are shut. */
  eyesClosedMs: 2500,
  /** Reading the role card before the first night. */
  rolesMs: 15_000,
  /** The Mafia choose a victim. */
  mafiaPickMs: 30_000,
  /** The Doctor chooses someone to save. */
  doctorPickMs: 20_000,
  /** The Detective chooses someone to check. */
  detectivePickMs: 20_000,
  /**
   * A Doctor or Detective step whose player is out still lasts a believable
   * while, so the silence gives nothing away: a time between these two.
   */
  emptyStepMinMs: 6_000,
  emptyStepMaxMs: 12_000,
  /** Discussion: a base, plus a little per living player, never more than the cap. */
  discussBaseMs: 60_000,
  discussPerPlayerMs: 10_000,
  discussMaxMs: 180_000,
  /** Voting on the phones. */
  voteMs: 30_000,
  /** The votes revealed together on the TV. */
  revealMs: 6_000,
  /** Each night in the end replay. */
  replayNightMs: 6_000,
} as const;

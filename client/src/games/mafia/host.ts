// Mafia (PLAN 6.6): the TV is the narrator, so nobody sits out to run the game.
// It speaks every direction (ctx.audio.say) and shows a few words of it, while
// the phones hold the secrets: each player's role on a hold-to-reveal card, the
// night's picks, the Detective's answers and the day's votes.
//
// The game is a chain of phases, each saved with ctx.checkpoint as it starts, so
// a host refresh picks up in the phase it was in:
//
//   roles → nightfall → mafia → doctor → detective → dawn → discuss → vote → nightfall …
//                                                       ↘ end (a side has won) ↙
//
// Every phase has a timer and a default, so a sleepy phone never holds the room
// up. Words and timings all come from script.ts; the rules from rules.ts; the
// phone screens from phones.ts.
//
// Secrets: nothing secret is ever drawn, shown or said on the TV until the end,
// and at night every living phone gets a screen of the same shape at the same
// moment, with no buzz. A Doctor or Detective step plays out even when that
// player is out, for a believable while (PACING.emptyStep*).

import './mafia.css';

import { findPart } from '../../../../shared/controller.ts';
import type { ControllerPart, ControllerScreen, IconId, PartPatch, PrivateCardPart, TimerBarPart } from '../../../../shared/controller.ts';
import { colorIndex } from '../../../../shared/palette.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { icon } from '../../design/icons.ts';
import { defineGame } from '../../sdk/game.ts';
import { clamp } from '../../sdk/helpers.ts';
import type { Player } from '../../sdk/types.ts';
import { h } from '../../ui/index.ts';
import { RING, drawScene, lineupPositions, lineupSize, seatPositions, seatSize, towardsMiddle } from './art.ts';
import type { Seat } from './art.ts';
import { manifest } from './manifest.ts';
import {
  ROLE_ICON,
  SIDE_NAME,
  checkedScreen,
  dayScreen,
  discussScreen,
  endScreen,
  ghostScreen,
  pickScreen,
  playerOptions,
  resultCard,
  roleCard,
  rolesScreen,
  sleepScreen,
  voteScreen,
  waitScreen,
} from './phones.ts';
import type { NightStep } from './phones.ts';
import { NOBODY, deal, discussMs, mafiaTarget, nightVictim, scriptLine, sideOf, tally, winner } from './rules.ts';
import type { Role, Side } from './rules.ts';
import { PACING } from './script.ts';
import type { NarrationStep } from './script.ts';

export type Phase = 'roles' | 'nightfall' | 'mafia' | 'doctor' | 'detective' | 'dawn' | 'discuss' | 'vote' | 'end';

/** One night and the day after it, for the morning news and the end replay. */
export interface NightRecord {
  n: number;
  /** Each Mafia player's pick when the step ended. */
  picks: Record<PlayerId, PlayerId>;
  /** Who the Mafia went for. */
  target: PlayerId | null;
  /** Who the Doctor protected. */
  saved: PlayerId | null;
  /** Who the Detective checked. */
  checked: PlayerId | null;
  /** Who was lost: the target, unless saved. */
  killed: PlayerId | null;
  /** The day's votes and who went; absent if the game ended that morning. */
  day?: { votes: Record<PlayerId, string>; out: PlayerId | null };
}

export interface Saved {
  phase: Phase;
  roles: Record<PlayerId, Role>;
  /** Everyone dealt in, in their seats' order round the square; a seat stays empty when its player leaves. */
  seats: PlayerId[];
  /** Eliminated in play, in order. Players who left the room are simply no longer there. */
  out: PlayerId[];
  nights: NightRecord[];
  winner: Side | null;
}

/** What the phones are showing; the same kind for every living phone at any moment. */
type View = 'wait' | 'roles' | 'sleep' | 'pick' | 'day' | 'discuss' | 'vote' | 'end';

/** Thrown inside a phase when it must stop: a kick decided the game, or the game was closed. */
const STOP = new Error('Mafia: phase stopped');

const WAKE: Record<NightStep, NarrationStep> = { mafia: 'mafiaWake', doctor: 'doctorWake', detective: 'detectiveWake' };
const SLEEP: Record<NightStep, NarrationStep> = { mafia: 'mafiaSleep', doctor: 'doctorSleep', detective: 'detectiveSleep' };
/** How long each night step's pick runs, read from the script when it starts. */
const pickMs = (step: NightStep): number => (step === 'mafia' ? PACING.mafiaPickMs : step === 'doctor' ? PACING.doctorPickMs : PACING.detectivePickMs);

/** The icon shown on the TV with each line. */
const LINE_ICON: Record<NarrationStep, IconId> = {
  roles: 'lock',
  nightFalls: 'moon',
  mafiaWake: 'skull',
  mafiaSleep: 'eye-closed',
  doctorWake: 'shield',
  doctorSleep: 'eye-closed',
  detectiveWake: 'eye',
  detectiveSleep: 'eye-closed',
  dawn: 'sun',
  killed: 'ghost',
  quietNight: 'sun',
  discuss: 'sun',
  discussSkipped: 'arrow-right',
  vote: 'check',
  votedOut: 'ghost',
  noMajority: 'cross',
  townWins: 'crown',
  mafiaWins: 'skull',
  replay: 'eye',
  replayNight: 'moon',
};

/** How long the sky takes to turn, in seconds. */
const DUSK_S = 1.6;
/** How long a player takes to fade out when they are eliminated, in ms. */
const OUT_MS = 900;

interface Mark {
  x: number;
  y: number;
  kind: 'badge' | 'count' | 'icon' | 'word';
  icon?: IconId;
  text?: string;
  tone?: 'good' | 'bad';
}

interface Waiter {
  check(): void;
  fail(): void;
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export default defineGame<Saved>({
  manifest,
  create(ctx, resume) {
    const setup = { mafia: Number(ctx.options.mafia), doctor: ctx.options.doctor === true, detective: ctx.options.detective === true };
    const state: Saved = resume
      ? copy(resume)
      : {
          phase: 'roles',
          roles: deal(
            ctx.players.map((p) => p.id),
            setup,
            ctx.random,
          ),
          seats: ctx.players.map((p) => p.id),
          out: [],
          nights: [],
          winner: null,
        };

    // --- Who is who ---

    const roleOf = (id: PlayerId): Role | undefined => state.roles[id];
    /** Still in the game: dealt in, not eliminated, still in the room. */
    const alive = (id: PlayerId): boolean => state.roles[id] !== undefined && !state.out.includes(id) && ctx.player(id) !== undefined;
    const living = (): Player[] => ctx.players.filter((p) => alive(p.id));
    const livingIds = (): PlayerId[] => living().map((p) => p.id);
    const livingSet = (): Set<PlayerId> => new Set(livingIds());
    const holders = (role: Role): PlayerId[] => livingIds().filter((id) => roleOf(id) === role);
    const winnerNow = (): Side | null => winner(state.roles, livingIds());
    const tonight = (): NightRecord => state.nights[state.nights.length - 1]!;

    // --- The phase in hand: what phones show, picks and presses ---

    let view: View = 'wait';
    let step: NightStep | null = null;
    /** Each player's choice on the list in front of them: a night pick or a vote. */
    const picks = new Map<PlayerId, string>();
    /** Pressed the list's own button: Done, Check or Vote. */
    const confirmed = new Set<PlayerId>();
    /** Pressed the footer button: Ready, Skip, or Done after a check. */
    const pressed = new Set<PlayerId>();
    /** The phase's countdown, on the game clock. */
    let clock: { endsAt: number; totalMs: number } | null = null;
    /** The day's votes, shown together on the TV. */
    let reveal: Record<PlayerId, string> | null = null;
    /** The night the end replay is showing. */
    let replaying: NightRecord | null = null;
    /** Roles are shown on the TV: the end. */
    let unmasked = false;

    let destroyed = false;
    let started = false;
    let stopping = false;
    let failure: unknown = null;
    const waiters = new Set<Waiter>();

    // --- Time: game-clock waits that a kick can cut short ---

    /** Resolves when `done()` holds (checked every step) or after `ms` of game time. */
    const until = (ms: number, done: () => boolean): Promise<void> => {
      if (stopping || destroyed) return Promise.reject(STOP);
      return new Promise((resolve, reject) => {
        let cancel = (): void => {};
        const finish = (): void => {
          cancel();
          waiters.delete(waiter);
          resolve();
        };
        const waiter: Waiter = {
          check: () => {
            if (done()) finish();
          },
          fail: () => {
            cancel();
            waiters.delete(waiter);
            reject(STOP);
          },
        };
        cancel = ctx.time.after(ms, finish);
        waiters.add(waiter);
      });
    };
    const wait = (ms: number): Promise<void> => until(ms, () => false);

    /** A kick has decided the game: whatever phase is running stops, and the end plays. */
    const interrupt = (): void => {
      stopping = true;
      for (const waiter of [...waiters]) waiter.fail();
    };

    const startClock = (totalMs: number): void => {
      clock = { endsAt: ctx.time.now() + totalMs, totalMs };
      ctx.hud.timer(clock);
    };
    const stopClock = (): void => {
      clock = null;
      ctx.hud.timer(null);
    };
    const timer = (): TimerBarPart | undefined => (clock ? ctx.time.timerBar('time', clock.totalMs, Math.max(0, clock.endsAt - ctx.time.now())) : undefined);

    // --- The narrator ---

    const night = resume && resume.phase !== 'roles' && resume.phase !== 'dawn' && resume.phase !== 'discuss' && resume.phase !== 'vote' ? 1 : 0;
    let nightTarget = night;

    /** Says one line of the script and shows its few words; then a pause before the next step. */
    const speak = async (key: NarrationStep, fill: { name?: string; n?: number } = {}, pause: number = PACING.afterLineMs): Promise<void> => {
      if (stopping || destroyed) throw STOP;
      const line = scriptLine(key, ctx.random, fill);
      headline(line.show, LINE_ICON[key]);
      await ctx.audio.say(line.say);
      if (stopping || destroyed) throw STOP;
      if (pause > 0) await wait(pause);
    };

    /** Speaks while a phase runs on; `spoken()` turns true when the line and its pause are over. */
    const speakAlong = (key: NarrationStep): { spoken: () => boolean; done: Promise<void> } => {
      let finished = false;
      const done = speak(key).then(() => {
        finished = true;
      });
      done.catch(() => {});
      return { spoken: () => finished, done };
    };

    // --- Phones ---

    const lastCheck = (): PlayerId | null => {
      for (let i = state.nights.length - 1; i >= 0; i--) {
        const checked = state.nights[i]!.checked;
        if (checked) return checked;
      }
      return null;
    };

    const cardFor = (id: PlayerId): PrivateCardPart => {
      const role = roleOf(id)!;
      if (role === 'detective') {
        const checking = view === 'pick' && step === 'detective' && confirmed.has(id) ? (picks.get(id) ?? null) : lastCheck();
        const target = checking ? ctx.player(checking) : undefined;
        const side = checking ? roleOf(checking) : undefined;
        if (target && side) return resultCard(target.id, sideOf(side));
      }
      const mates = role === 'mafia' ? ctx.players.filter((p) => p.id !== id && roleOf(p.id) === 'mafia').map((p) => p.id) : [];
      return roleCard(role, mates);
    };

    /** Who a night list offers: everyone alive but yourself; the Doctor's step offers yourself too. */
    const pickable = (forStep: NightStep, id: PlayerId): PlayerId[] => livingIds().filter((other) => forStep === 'doctor' || other !== id);

    /** Whose picks count in a step. */
    const stepRole: Record<NightStep, Role> = { mafia: 'mafia', doctor: 'doctor', detective: 'detective' };

    /** On a Mafia phone during the Mafia's step: where the rest of the Mafia are pointing. */
    const peerPicksFor = (id: PlayerId): Record<string, PlayerId[]> | undefined => {
      if (view !== 'pick' || step !== 'mafia' || roleOf(id) !== 'mafia') return undefined;
      const peers: Record<string, PlayerId[]> = {};
      for (const mate of holders('mafia')) {
        const target = picks.get(mate);
        if (mate === id || !target) continue;
        (peers[target] ??= []).push(mate);
      }
      return peers;
    };

    /** On a ghost's phone: the picks being made right now (the night's role holders, or the day's votes). */
    const ghostPicks = (): Record<string, PlayerId[]> | undefined => {
      const peers: Record<string, PlayerId[]> = {};
      if (view === 'pick' && step) {
        for (const id of holders(stepRole[step])) {
          const target = picks.get(id);
          if (target) (peers[target] ??= []).push(id);
        }
      } else if (view === 'vote') {
        for (const id of confirmed) {
          const target = picks.get(id);
          if (target && target !== NOBODY && alive(id)) (peers[target] ??= []).push(id);
        }
      } else {
        return undefined;
      }
      return peers;
    };

    /** The words the TV shows for the winning side, kept for the phones' last screen. */
    let endLine: { show: string } | null = null;
    const endTitle = (): string => endLine?.show ?? SIDE_NAME[state.winner ?? 'town'];

    /** From "close your eyes" until dawn every phone is quiet: no taps, no sounds, no buzz, the same for all. */
    const NIGHT_PHASES: readonly Phase[] = ['nightfall', 'mafia', 'doctor', 'detective'];
    const screenFor = (id: PlayerId): ControllerScreen => {
      const screen = screenOf(id);
      return NIGHT_PHASES.includes(state.phase) ? { ...screen, quiet: true } : screen;
    };
    const screenOf = (id: PlayerId): ControllerScreen => {
      const role = roleOf(id);
      if (view === 'wait' || role === undefined) return waitScreen();
      if (view === 'end') return endScreen(role, sideOf(role) === state.winner, endTitle());
      if (!alive(id)) {
        const everyone = ctx.players.filter((p) => roleOf(p.id) !== undefined).map((p) => ({ id: p.id, name: p.name, role: roleOf(p.id)!, out: !alive(p.id) }));
        return ghostScreen(everyone, ghostPicks());
      }
      const card = cardFor(id);
      switch (view) {
        case 'roles':
          return rolesScreen(card, timer(), pressed.has(id));
        case 'sleep':
          return sleepScreen(card);
        case 'pick':
          if (step === 'detective' && confirmed.has(id)) return checkedScreen(card, timer(), pressed.has(id));
          return pickScreen(step!, playerOptions(pickable(step!, id)), timer(), {
            selected: picks.get(id),
            locked: confirmed.has(id),
            peerPicks: peerPicksFor(id),
          });
        case 'day':
          return dayScreen(card);
        case 'discuss':
          return discussScreen(card, timer(), pressed.has(id));
        case 'vote':
          return voteScreen(
            livingIds().filter((other) => other !== id),
            timer(),
            { selected: picks.get(id), locked: confirmed.has(id) },
          );
      }
    };

    /** Every phone at once, so no phone changes at a moment that gives its role away. */
    const sendAll = (): void => {
      for (const p of ctx.players) ctx.controller.set(p, screenFor(p.id));
    };
    const send = (id: PlayerId): void => {
      if (ctx.player(id)) ctx.controller.set(id, screenFor(id));
    };
    /**
     * Brings one phone up to date. Where its screen keeps the same parts, only what
     * changed is patched, so a pick on its way from the phone is not dropped.
     */
    const refresh = (id: PlayerId): void => {
      if (!ctx.player(id)) return;
      const next = screenFor(id);
      const now = ctx.controller.get(id);
      const same =
        now?.template === 'form' &&
        next.template === 'form' &&
        now.quiet === next.quiet &&
        JSON.stringify(now.prompt) === JSON.stringify(next.prompt) &&
        now.content.type === next.content.type &&
        now.content.id === next.content.id &&
        now.action?.id === next.action?.id &&
        !now.timer === !next.timer;
      if (!same) {
        ctx.controller.set(id, next);
        return;
      }
      const pairs: [ControllerPart, ControllerPart][] = [[now.content, next.content]];
      if (now.action && next.action) pairs.push([now.action, next.action]);
      for (const [was, will] of pairs) {
        const before = was as unknown as Record<string, unknown>;
        const after = will as unknown as Record<string, unknown>;
        const props: Record<string, unknown> = {};
        for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
          if (key === 'type' || key === 'id') continue;
          if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) props[key] = after[key] ?? null;
        }
        if (Object.keys(props).length > 0) ctx.controller.patch(id, will.id, props as PartPatch);
      }
    };

    /** Patches a part only where the phone has it. */
    const patchIf = (ids: readonly PlayerId[], partId: string, props: PartPatch): void => {
      const have = ids.filter((id) => {
        const screen = ctx.controller.get(id);
        return screen !== null && findPart(screen, partId) !== undefined;
      });
      if (have.length > 0) ctx.controller.patch(have, partId, props);
    };
    /** Day only: a buzz at night would give its phone's owner away. */
    const buzz = (ids: readonly PlayerId[], pattern: 'turn' | 'lose' | 'win'): void => {
      if (nightTarget === 1 || ids.length === 0) return;
      ctx.controller.buzz(ids, pattern);
    };

    const ghosts = (): PlayerId[] => ctx.players.filter((p) => roleOf(p.id) !== undefined && !alive(p.id)).map((p) => p.id);
    const updateGhosts = (): void => patchIf(ghosts(), 'ghost', { peerPicks: ghostPicks() ?? null });

    // --- Input ---

    const press = (partId: 'ready' | 'skip' | 'done', when: (id: PlayerId) => boolean): void => {
      ctx.input.on(partId, 'down', (player) => {
        if (!alive(player.id) || pressed.has(player.id) || !when(player.id)) return;
        pressed.add(player.id);
        patchIf([player.id], partId, { icon: 'check', disabled: true });
      });
    };
    press('ready', () => view === 'roles');
    press('skip', () => view === 'discuss');
    press('done', (id) => view === 'pick' && step === 'detective' && confirmed.has(id));

    const takePick = (player: Player, ids: readonly string[], confirm: boolean): void => {
      const id = player.id;
      if (view !== 'pick' || !step || !alive(id) || confirmed.has(id)) return;
      const target = ids[0];
      if (!target || !pickable(step, id).includes(target)) return;
      picks.set(id, target);
      if (confirm) {
        confirmed.add(id);
        // The Detective's step turns the list into the card and Done, on every phone that checks.
        if (step === 'detective') send(id);
        else patchIf([id], 'pick', { selected: [target], locked: true });
      }
      if (roleOf(id) === stepRole[step]) {
        if (step === 'mafia') for (const mate of holders('mafia')) if (mate !== id) patchIf([mate], 'pick', { peerPicks: peerPicksFor(mate) ?? null });
        updateGhosts();
      }
    };
    ctx.input.on('pick', 'pick', (player, event) => takePick(player, event.ids, false));
    ctx.input.on('pick', 'choose', (player, event) => takePick(player, event.ids, true));

    ctx.input.on('vote', 'choose', (player, event) => {
      const id = player.id;
      if (view !== 'vote' || !alive(id) || confirmed.has(id)) return;
      const choice = event.ids[0];
      if (!choice || (choice !== NOBODY && (!alive(choice) || choice === id))) return;
      picks.set(id, choice);
      confirmed.add(id);
      patchIf([id], 'vote', { selected: [choice], locked: true });
      updateGhosts();
    });

    // --- Players coming and going ---

    ctx.on('playerLeft', (player) => {
      // Gone at once: their picks and presses, and any pick of them, which the picker may now make again.
      picks.delete(player.id);
      confirmed.delete(player.id);
      pressed.delete(player.id);
      for (const [id, target] of [...picks]) {
        if (target !== player.id) continue;
        picks.delete(id);
        confirmed.delete(id);
      }
      if (reveal) delete reveal[player.id];
      if (started && state.phase !== 'end' && !stopping && winnerNow()) {
        interrupt();
        return;
      }
      if (view !== 'wait') for (const p of ctx.players) refresh(p.id);
    });

    // --- Saving ---

    const save = (): void => ctx.checkpoint(copy(state));

    const enter = (phase: Phase): void => {
      if (phase === 'nightfall') state.nights.push({ n: state.nights.length + 1, picks: {}, target: null, saved: null, checked: null, killed: null });
      if (phase === 'end' && state.winner === null) state.winner = winnerNow() ?? 'town';
      state.phase = phase;
      save();
    };

    // --- Eliminations ---

    const outAt = new Map<PlayerId, number>();
    const eliminate = (id: PlayerId): void => {
      if (state.out.includes(id)) return;
      state.out.push(id);
      outAt.set(id, ctx.time.now());
      const player = ctx.player(id);
      ctx.audio.sfx('eliminated', player ? { color: colorIndex(player.color.id) } : {});
      buzz([id], 'lose');
      send(id);
    };

    // --- The phases ---

    const toNight = (): void => {
      nightTarget = 1;
    };
    const toDay = (): void => {
      nightTarget = 0;
    };

    const rolesPhase = async (): Promise<Phase> => {
      toDay();
      pressed.clear();
      startClock(PACING.rolesMs);
      view = 'roles';
      sendAll();
      const line = speakAlong('roles');
      const here = (): Player[] => living().filter((p) => p.connected);
      await until(PACING.rolesMs, () => line.spoken() && here().every((p) => pressed.has(p.id)));
      await line.done;
      stopClock();
      return 'nightfall';
    };

    const nightfallPhase = async (): Promise<Phase> => {
      toNight();
      stopClock();
      ctx.audio.sfx('night');
      view = 'sleep';
      step = null;
      sendAll();
      await speak('nightFalls', {}, PACING.eyesClosedMs);
      return 'mafia';
    };

    /** One role's turn at night. Every living phone gets the list; only the role's picks count. */
    const nightStep = async (which: NightStep): Promise<void> => {
      toNight();
      view = 'sleep';
      step = null;
      sendAll();
      await speak(WAKE[which], {}, 0);
      picks.clear();
      confirmed.clear();
      pressed.clear();
      const total = pickMs(which);
      const from = ctx.time.now();
      step = which;
      view = 'pick';
      startClock(total);
      sendAll();
      if (which === 'mafia') {
        await until(total, () => holders('mafia').every((id) => confirmed.has(id)));
      } else {
        const holder = holders(stepRole[which])[0];
        if (holder) {
          // At least the shortest empty step, so a quick player sounds like an absent one.
          const finished = (): boolean => !alive(holder) || (which === 'doctor' ? confirmed.has(holder) : pressed.has(holder));
          await until(total, () => finished() && ctx.time.now() - from >= PACING.emptyStepMinMs);
        } else {
          await wait(ctx.random.float(PACING.emptyStepMinMs, PACING.emptyStepMaxMs));
        }
      }
      const record = tonight();
      const live = livingSet();
      if (which === 'mafia') {
        record.picks = Object.fromEntries(holders('mafia').flatMap((id) => (picks.has(id) ? [[id, picks.get(id)!]] : [])));
        record.target = mafiaTarget(record.picks, state.roles, live, ctx.random);
      } else if (which === 'doctor') {
        const doctor = holders('doctor')[0];
        const save = doctor ? picks.get(doctor) : undefined;
        record.saved = save && live.has(save) ? save : null;
      } else {
        const detective = holders('detective')[0];
        const check = detective && confirmed.has(detective) ? picks.get(detective) : undefined;
        record.checked = check && live.has(check) ? check : null;
      }
      stopClock();
      view = 'sleep';
      step = null;
      sendAll();
      await speak(SLEEP[which], {}, PACING.eyesClosedMs);
    };

    const afterStep = (which: NightStep): Phase => {
      const order: NightStep[] = ['mafia', ...(setup.doctor ? (['doctor'] as const) : []), ...(setup.detective ? (['detective'] as const) : [])];
      const next = order[order.indexOf(which) + 1];
      return next ?? 'dawn';
    };

    const dawnPhase = async (): Promise<Phase> => {
      toDay();
      stopClock();
      ctx.audio.sfx('day');
      view = 'day';
      step = null;
      sendAll();
      await speak('dawn');
      const record = tonight();
      record.killed = nightVictim(record.target, record.saved, livingSet());
      if (record.killed) {
        const name = ctx.player(record.killed)?.name ?? '';
        eliminate(record.killed);
        await speak('killed', { name });
      } else {
        await speak('quietNight');
      }
      return winnerNow() ? 'end' : 'discuss';
    };

    const discussPhase = async (): Promise<Phase> => {
      toDay();
      pressed.clear();
      const total = discussMs(living().length, PACING);
      startClock(total);
      view = 'discuss';
      sendAll();
      const majority = (): boolean => {
        const here = living();
        return here.filter((p) => pressed.has(p.id)).length * 2 > here.length;
      };
      const line = speakAlong('discuss');
      await until(total, () => line.spoken() && majority());
      await line.done;
      stopClock();
      if (majority()) await speak('discussSkipped');
      return 'vote';
    };

    const votePhase = async (): Promise<Phase> => {
      toDay();
      ctx.audio.music('tense');
      picks.clear();
      confirmed.clear();
      startClock(PACING.voteMs);
      view = 'vote';
      sendAll();
      buzz(livingIds(), 'turn');
      const line = speakAlong('vote');
      await until(PACING.voteMs, () => line.spoken() && living().every((p) => !p.connected || confirmed.has(p.id)));
      await line.done;
      stopClock();

      // Every vote at once, on the TV.
      const votes: Record<PlayerId, string> = {};
      for (const id of confirmed) {
        const choice = picks.get(id);
        if (choice && alive(id)) votes[id] = choice;
      }
      reveal = votes;
      view = 'day';
      sendAll();
      headline(null);
      ctx.audio.sfx('reveal');
      await wait(PACING.revealMs);
      const { out } = tally(reveal, livingSet());
      tonight().day = { votes: { ...reveal }, out };
      // The faces clear for the verdict, so its words have the middle to themselves.
      reveal = null;
      try {
        if (out) {
          const name = ctx.player(out)?.name ?? '';
          eliminate(out);
          await speak('votedOut', { name });
        } else {
          await speak('noMajority');
        }
      } finally {
        reveal = null;
        ctx.audio.music('chill');
      }
      return winnerNow() ? 'end' : 'nightfall';
    };

    const endPhase = async (): Promise<null> => {
      const side = state.winner ?? 'town';
      const key: NarrationStep = side === 'town' ? 'townWins' : 'mafiaWins';
      stopClock();
      step = null;
      reveal = null;
      // The town wins in daylight; the Mafia take the night.
      nightTarget = side === 'town' ? 0 : 1;
      const line = scriptLine(key, ctx.random);
      endLine = line;
      view = 'end';
      sendAll();
      // Everyone's eyes are open now: every phone may buzz.
      const won = (p: Player): boolean => sideOf(roleOf(p.id)!) === side;
      const dealt = ctx.players.filter((p) => roleOf(p.id) !== undefined);
      ctx.controller.buzz(dealt.filter(won), 'win');
      ctx.controller.buzz(dealt.filter((p) => !won(p)), 'lose');
      ctx.audio.sfx('win');
      headline(line.show, LINE_ICON[key]);
      await ctx.audio.say(line.say);
      if (destroyed) throw STOP;
      await wait(PACING.afterLineMs);

      unmasked = true;
      await speak('replay');
      for (const record of state.nights) {
        replaying = record;
        const from = ctx.time.now();
        await speak('replayNight', { n: record.n }, 0);
        await wait(Math.max(0, PACING.replayNightMs - (ctx.time.now() - from)));
      }
      replaying = null;
      finish(side);
      return null;
    };

    const PHASES: Record<Phase, () => Promise<Phase | null>> = {
      roles: rolesPhase,
      nightfall: nightfallPhase,
      mafia: async () => {
        await nightStep('mafia');
        return afterStep('mafia');
      },
      doctor: async () => {
        await nightStep('doctor');
        return afterStep('doctor');
      },
      detective: async () => {
        await nightStep('detective');
        return afterStep('detective');
      },
      dawn: dawnPhase,
      discuss: discussPhase,
      vote: votePhase,
      end: endPhase,
    };

    const play = async (): Promise<void> => {
      for (;;) {
        let next: Phase | null;
        try {
          next = await PHASES[state.phase]();
        } catch (error) {
          if (destroyed) return;
          if (error !== STOP) {
            failure = error;
            return;
          }
          stopping = false;
          next = state.phase === 'end' ? null : 'end';
        }
        if (destroyed || next === null) return;
        enter(next);
      }
    };

    const finish = (side: Side): void => {
      const present = ctx.players.filter((p) => roleOf(p.id) !== undefined);
      const winners = present.filter((p) => sideOf(roleOf(p.id)!) === side).map((p) => p.id);
      const losers = present.filter((p) => sideOf(roleOf(p.id)!) !== side).map((p) => p.id);
      const awards: Award[] = [];
      const doctor = present.find((p) => roleOf(p.id) === 'doctor');
      const saves = state.nights.filter((r) => r.saved !== null && r.saved === r.target).length;
      if (doctor && saves > 0) awards.push({ playerId: doctor.id, title: 'Life saver', value: String(saves) });
      const detective = present.find((p) => roleOf(p.id) === 'detective');
      const finds = state.nights.filter((r) => r.checked !== null && roleOf(r.checked) === 'mafia').length;
      if (detective && finds > 0) awards.push({ playerId: detective.id, title: 'Sharp eye', value: String(finds) });
      ctx.end({ placements: [winners, losers].filter((group) => group.length > 0), awards });
    };

    // --- The TV: words and badges on the overlay; the players on the canvas ---

    const head = h('div', { class: 'maf__head', hidden: true });
    const marksLayer = h('div', { class: 'maf__marks' });
    const root = h('div', { class: 'maf pp-tv', 'data-scene': night ? 'night' : 'day' }, marksLayer, head);
    ctx.stage.overlay.append(root);

    /** The narrator's words, or nothing. */
    function headline(text: string | null, iconId?: IconId): void {
      if (destroyed) return;
      if (text === null) {
        head.hidden = true;
        head.replaceChildren();
        return;
      }
      head.hidden = false;
      head.replaceChildren(...(iconId ? [icon(iconId)] : []), h('div', { class: 'maf__show' }, text));
      head.classList.remove('is-new');
      void head.offsetWidth;
      head.classList.add('is-new');
    }

    let marksKey = '';
    const showMarks = (marks: Mark[]): void => {
      const key = JSON.stringify(marks.map((m) => [Math.round(m.x), Math.round(m.y), m.kind, m.icon, m.text, m.tone]));
      if (key === marksKey) return;
      marksKey = key;
      marksLayer.replaceChildren(
        ...marks.map((m) => {
          const el = h('div', { class: 'maf__mark', 'data-kind': m.kind, 'data-tone': m.tone, style: `left:${Math.round(m.x)}px;top:${Math.round(m.y)}px` });
          if (m.icon) el.append(icon(m.icon));
          if (m.text !== undefined) el.append(m.text);
          return el;
        }),
      );
    };

    /** Where each player in the room sits. Everyone keeps their seat when someone leaves. */
    const layout = (): { player: Player; seat: Seat }[] => {
      const seats = seatPositions(state.seats.length);
      const list: { player: Player; seat: Seat }[] = [];
      state.seats.forEach((id, i) => {
        const player = ctx.player(id);
        if (player && roleOf(id) !== undefined) list.push({ player, seat: seats[i]! });
      });
      return list;
    };

    /** The day's votes as little faces gathered in front of whoever they were for. */
    const voteClusters = (seats: Map<PlayerId, Seat>): { choice: string; at: Seat; away: Seat; voters: PlayerId[] }[] => {
      if (!reveal) return [];
      const groups = new Map<string, PlayerId[]>();
      for (const [voter, choice] of Object.entries(reveal)) {
        if (!ctx.player(voter)) continue;
        if (choice !== NOBODY && !seats.has(choice)) continue;
        const list = groups.get(choice) ?? [];
        list.push(voter);
        groups.set(choice, list);
      }
      return [...groups].map(([choice, voters]) => {
        if (choice === NOBODY) return { choice, at: { x: RING.x, y: RING.y + 60 }, away: { x: 0, y: -1 }, voters };
        // In front of whoever they were for, with the count on the far side from their seat.
        const seat = seats.get(choice)!;
        const dx = RING.x - seat.x;
        const dy = RING.y - seat.y;
        const length = Math.hypot(dx, dy) || 1;
        return { choice, at: towardsMiddle(seat, 0.45), away: { x: dx / length, y: dy / length }, voters };
      });
    };
    const MINI = 54;
    const clusterSpots = (at: Seat, count: number): Seat[] => {
      const perRow = Math.min(4, count);
      return Array.from({ length: count }, (_, i) => {
        const row = Math.floor(i / perRow);
        const col = i % perRow;
        const inRow = Math.min(perRow, count - row * perRow);
        return { x: at.x + (col - (inRow - 1) / 2) * (MINI + 4), y: at.y + row * (MINI + 2) };
      });
    };

    /** The replay of one night: who each role went for, in columns across the middle. */
    const replayColumns = (record: NightRecord): { icon: IconId; who: PlayerId | null; word?: string; tone?: 'good' | 'bad' }[] => {
      const columns: { icon: IconId; who: PlayerId | null; word?: string; tone?: 'good' | 'bad' }[] = [];
      columns.push({ icon: ROLE_ICON.mafia, who: record.target, ...(record.target && !record.killed ? { word: 'Saved', tone: 'good' as const } : {}) });
      if (setup.doctor) columns.push({ icon: ROLE_ICON.doctor, who: record.saved });
      if (setup.detective) {
        const side = record.checked ? roleOf(record.checked) : undefined;
        columns.push({ icon: ROLE_ICON.detective, who: record.checked, ...(side ? { word: SIDE_NAME[sideOf(side)], tone: sideOf(side) === 'mafia' ? ('bad' as const) : ('good' as const) } : {}) });
      }
      if (record.day) columns.push({ icon: 'sun', who: record.day.out });
      return columns;
    };
    const columnX = (i: number, n: number): number => RING.x + (i - (n - 1) / 2) * 300;
    const COLUMN = { icon: 340, avatar: 488, tag: 584, word: 652 } as const;

    let sceneK = night;
    /** 0 while the players sit round the square, 1 once they stand in a row for the replay. */
    let lineupK = 0;
    const LINEUP_S = 0.9;

    // --- Start ---

    // Until GO (and after a refresh, until the game picks up), phones wait.
    for (const p of ctx.players) ctx.controller.set(p, screenFor(p.id));

    return {
      start() {
        started = true;
        // Someone who left during the countdown may already have settled it.
        if (state.phase !== 'end' && winnerNow()) enter('end');
        else save();
        void play();
      },

      update(dt) {
        if (failure) {
          const error = failure;
          failure = null;
          throw error;
        }
        sceneK = clamp(sceneK + Math.sign(nightTarget - sceneK) * (dt / DUSK_S), Math.min(sceneK, nightTarget), Math.max(sceneK, nightTarget));
        lineupK = clamp(lineupK + (unmasked ? 1 : -1) * (dt / LINEUP_S), 0, 1);
        for (const waiter of [...waiters]) waiter.check();
      },

      render(g) {
        const t = ctx.theme;
        const now = ctx.time.now();
        drawScene(g, t, ctx.stage.width, ctx.stage.height, sceneK, now);
        const scene = sceneK > 0.5 ? 'night' : 'day';
        if (root.dataset.scene !== scene) root.dataset.scene = scene;
        const at = unmasked ? 'top' : 'mid';
        if (head.dataset.at !== at) head.dataset.at = at;

        const seated = layout();
        const seats = new Map(seated.map(({ player, seat }) => [player.id, seat]));
        // For the replay the players leave the square and stand in a row along the bottom.
        const k = lineupK * lineupK * (3 - 2 * lineupK);
        const size = seatSize(state.seats.length) + (lineupSize(seated.length) - seatSize(state.seats.length)) * k;
        if (k > 0) {
          const row = lineupPositions(seated.length);
          seated.forEach((entry, i) => {
            entry.seat = { x: entry.seat.x + (row[i]!.x - entry.seat.x) * k, y: entry.seat.y + (row[i]!.y - entry.seat.y) * k };
          });
        }
        const tagScale = state.seats.length > 9 ? 0.85 : 1;
        const marks: Mark[] = [];
        const corner = (seat: Seat): Seat => ({ x: seat.x + size * 0.38, y: seat.y - size * 0.36 });

        for (const { player, seat } of seated) {
          const out = state.out.includes(player.id);
          const role = roleOf(player.id)!;
          let alpha = 1;
          let x = seat.x;
          let expression: 'idle' | 'happy' | 'hit' | 'asleep' | 'cheer' = 'idle';
          if (out) {
            const k = clamp((now - (outAt.get(player.id) ?? -1e9)) / OUT_MS, 0, 1);
            alpha = 1 - 0.62 * k;
            x += (1 - k) * Math.sin(now / 28) * 12;
            expression = 'hit';
          } else if (unmasked && state.winner) {
            expression = sideOf(role) === state.winner ? 'cheer' : 'hit';
          } else if ((sceneK > 0.5 && view !== 'end') || !player.connected) {
            expression = 'asleep';
          }
          ctx.drawAvatar(g, player, x, seat.y, size, { expression, alpha, shadow: t['world-shadow'] });

          // Beside each player: their role at the end; otherwise out, or done (by day only).
          if (unmasked) {
            marks.push({ ...corner(seat), kind: 'badge', icon: ROLE_ICON[role], tone: role === 'mafia' ? 'bad' : 'good' });
          } else if (out) {
            marks.push({ ...corner(seat), kind: 'badge', icon: 'ghost' });
          } else if ((view === 'roles' || view === 'discuss') && pressed.has(player.id)) {
            marks.push({ ...corner(seat), kind: 'badge', icon: view === 'discuss' ? 'arrow-right' : 'check', tone: 'good' });
          } else if (view === 'vote' && confirmed.has(player.id)) {
            marks.push({ ...corner(seat), kind: 'badge', icon: 'check', tone: 'good' });
          }
        }

        for (const cluster of voteClusters(seats)) {
          const spots = clusterSpots(cluster.at, cluster.voters.length);
          cluster.voters.forEach((voter, i) => {
            const p = ctx.player(voter);
            if (p) ctx.drawAvatar(g, p, spots[i]!.x, spots[i]!.y, MINI, { expression: 'idle' });
          });
          const rows = Math.ceil(cluster.voters.length / 4);
          const cols = Math.min(4, cluster.voters.length);
          // Clear of the faces whichever way it goes: half the cluster's size that way, and a gap.
          const reach = Math.abs(cluster.away.x) * ((cols * (MINI + 4)) / 2) + Math.abs(cluster.away.y) * (cluster.away.y > 0 ? rows * (MINI + 2) - MINI / 2 : MINI / 2) + 44;
          marks.push({ x: cluster.at.x + cluster.away.x * reach, y: cluster.at.y + cluster.away.y * reach, kind: 'count', text: String(cluster.voters.length) });
          if (cluster.choice === NOBODY) marks.push({ x: cluster.at.x, y: cluster.at.y + rows * (MINI + 2) + 30, kind: 'badge', icon: 'cross' });
        }

        const tags: { player: Player; x: number; y: number }[] = [];
        if (replaying) {
          const columns = replayColumns(replaying);
          columns.forEach((column, i) => {
            const x = columnX(i, columns.length);
            marks.push({ x, y: COLUMN.icon, kind: 'icon', icon: column.icon });
            const who = column.who ? ctx.player(column.who) : undefined;
            if (who) {
              ctx.drawAvatar(g, who, x, COLUMN.avatar, 140, { expression: 'idle' });
              tags.push({ player: who, x, y: COLUMN.tag });
            } else {
              marks.push({ x, y: COLUMN.avatar, kind: 'badge', icon: 'cross' });
            }
            if (column.word) marks.push({ x, y: COLUMN.word, kind: 'word', text: column.word, ...(column.tone ? { tone: column.tone } : {}) });
          });
        }

        for (const { player, seat } of seated) {
          ctx.hud.nameTag(g, player, seat.x, seat.y + size * 0.66, { scale: tagScale, alpha: state.out.includes(player.id) ? 0.55 : 1 });
        }
        for (const tag of tags) ctx.hud.nameTag(g, tag.player, tag.x, tag.y);
        showMarks(marks);
      },

      destroy() {
        destroyed = true;
        for (const waiter of [...waiters]) waiter.fail();
        waiters.clear();
        root.remove();
      },
    };
  },
});

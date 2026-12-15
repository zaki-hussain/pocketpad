// @vitest-environment happy-dom
//
// Mafia played through the real session with fake phones. A small "table" plays
// the phones by plan (who the Mafia take, who the Doctor saves, how the town
// votes) and watches everything the game sends: what every phone is shown,
// every buzz, every line the TV speaks and every word on its overlay, so the
// secrecy rules can be checked on whole games.

import { afterEach, describe, expect, it } from 'vitest';

import game from '../../client/src/games/mafia/host.ts';
import type { NightRecord, Phase, Saved } from '../../client/src/games/mafia/host.ts';
import { ROLE_NAME, STEP_PROMPT } from '../../client/src/games/mafia/phones.ts';
import { NOBODY, sideOf } from '../../client/src/games/mafia/rules.ts';
import type { Role } from '../../client/src/games/mafia/rules.ts';
import { NARRATION, PACING } from '../../client/src/games/mafia/script.ts';
import type { NarrationStep } from '../../client/src/games/mafia/script.ts';
import type { ChoiceListPart, ControllerScreen, FormScreen, MessageScreen, PartPatch, PrivateCardPart } from '../../shared/controller.ts';
import type { HostToPhone, PlayerId } from '../../shared/protocol.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;

const NIGHT: readonly Phase[] = ['nightfall', 'mafia', 'doctor', 'detective'];
const ROLE_WORDS = Object.values(ROLE_NAME);

/** What a plan may say about one night or one day. Undefined: that phone does nothing. */
interface Plan {
  ready?: boolean;
  /** The Mafia's pick on night `n` (every Mafia player picks it). */
  kill?: (n: number, table: Table) => PlayerId | undefined;
  save?: (n: number, table: Table) => PlayerId | undefined;
  check?: (n: number, table: Table) => PlayerId | undefined;
  /** Each voter's vote on day `n`. */
  vote?: (voter: PlayerId, n: number, table: Table) => string | undefined;
  skip?: boolean;
  /** Villagers (and anyone whose step it is not) pick too, as a cover. */
  everyone?: boolean;
}

/** Which step a phone's screen belongs to, read from what it shows. */
function kindOf(screen: ControllerScreen | null): string {
  if (!screen) return 'none';
  if (screen.template === 'message') return screen.status.title ? 'end' : 'wait';
  if (screen.template !== 'form') return screen.template;
  if (screen.prompt?.icon === 'ghost') return 'ghost';
  if (screen.action?.id === 'ready') return 'roles';
  if (screen.action?.id === 'skip') return 'discuss';
  if (screen.action?.id === 'done') return 'checked';
  if (screen.content.type === 'choice' && screen.content.id === 'vote') return 'vote';
  if (screen.content.type === 'choice' && screen.content.id === 'pick') {
    for (const [step, prompt] of Object.entries(STEP_PROMPT)) if (prompt.text === screen.prompt?.text) return `pick:${step}`;
  }
  return screen.prompt?.text === 'Night' ? 'sleep' : 'day';
}

/** The shape of a screen: everything a glance at the phone would show, apart from the secret inside the card. */
function shapeOf(screen: ControllerScreen | null): string {
  if (!screen || screen.template !== 'form') return kindOf(screen);
  const content = screen.content;
  const options = content.type === 'choice' ? content.options.length : 0;
  return JSON.stringify([screen.prompt, !!screen.timer, screen.timer?.durationMs, content.type, content.id, options, content.type === 'card' ? content.reveal : null, screen.action?.id]);
}

class Table {
  readonly t: Play;
  plan: Plan;
  step = 0;
  /** Spoken lines, with the game time and phase. */
  readonly said: { text: string; at: number; phase: Phase | undefined }[] = [];
  /** For each phone, each screen it was sent with the step it came in. */
  readonly screens = new Map<PlayerId, { step: number; screen: ControllerScreen | null; phase: Phase | undefined }[]>();
  readonly buzzes: { to: PlayerId; pattern: string; phase: Phase | undefined }[] = [];
  /** Every message to each phone before it was out and before the end, for the secrecy checks. */
  readonly secretSafe = new Map<PlayerId, HostToPhone[]>();
  readonly heads: string[] = [];
  readonly markIcons = new Set<string>();
  readonly markTexts = new Set<string>();
  readonly problems: string[] = [];
  /** Which phones are out, and whether the end has come. */
  readonly ghosted = new Set<PlayerId>();
  ended = false;
  lastPhase: Phase | undefined;
  private seen = 0;
  private acted = new Map<PlayerId, string>();

  /** Everything put on the TV's overlay, however briefly, waiting to be checked. */
  private shown: { head: boolean; text: string; icon: string | null }[] = [];
  private readonly observer: MutationObserver;

  constructor(t: Play, plan: Plan) {
    this.t = t;
    this.plan = plan;
    this.observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
          const head = !!(el?.closest('.maf__head') ?? (node.nodeType === 1 && (node as Element).classList.contains('maf__head')));
          const icon = node.nodeType === 1 ? ((node as Element).getAttribute('data-icon') ?? (node as Element).querySelector('[data-icon]')?.getAttribute('data-icon') ?? null) : null;
          this.shown.push({ head, text: node.textContent ?? '', icon });
        }
      }
    });
    this.observer.observe(t.stage.overlay, { childList: true, subtree: true, characterData: true });
  }

  close(): void {
    this.observer.disconnect();
  }

  /** The game's last checkpoint; null once it has ended (the platform clears it). */
  get saved(): Saved | null {
    return this.t.saved();
  }
  /** The last checkpoint seen, kept after the end. */
  lastSaved: Saved | null = null;
  get state(): Saved {
    const state = this.saved ?? this.lastSaved;
    if (!state) throw new Error('no checkpoint yet');
    return state;
  }
  get lastRoles(): Record<PlayerId, Role> {
    return this.state.roles;
  }
  get lastNights(): NightRecord[] {
    return this.state.nights;
  }
  get phase(): Phase | undefined {
    return this.saved?.phase ?? this.lastPhase;
  }
  role(id: PlayerId): Role {
    return this.state.roles[id]!;
  }
  ids(role?: Role): PlayerId[] {
    const roles = this.state.roles;
    return this.t.ctx.players.map((p) => p.id).filter((id) => roles[id] !== undefined && (!role || roles[id] === role));
  }
  lastIds(role?: Role): PlayerId[] {
    return this.ids(role);
  }
  living(role?: Role): PlayerId[] {
    const out = this.state.out;
    return this.ids(role).filter((id) => !out.includes(id));
  }
  get night(): number {
    return this.saved?.nights.length ?? 0;
  }
  name(id: PlayerId): string {
    return this.t.ctx.player(id)!.name;
  }

  /** Runs the game until `done`, playing the phones and watching everything. */
  async until(done: () => boolean, limitMs = 1_200_000): Promise<void> {
    await this.t.runUntil(() => {
      this.tick();
      return done();
    }, limitMs);
    this.tick();
  }

  async toPhase(phase: Phase, limitMs?: number): Promise<void> {
    await this.until(() => this.phase === phase, limitMs);
  }

  async toEnd(limitMs?: number): Promise<void> {
    await this.until(() => this.t.ended.length > 0, limitMs);
    await settle();
  }

  tick(): void {
    this.step += 1;
    const saved = this.saved;
    if (saved) {
      this.lastPhase = saved.phase;
      this.lastSaved = saved;
    }
    this.watch();
    if (!this.ended) this.act();
  }

  private watch(): void {
    const { t } = this;
    const phase = this.phase;
    if (phase === 'end') this.ended = true;
    while (this.said.length < t.said.length) this.said.push({ text: t.said[this.said.length]!, at: t.ctx.time.now(), phase });

    const sent = t.link.sent;
    for (; this.seen < sent.length; this.seen++) {
      const { to, d } = sent[this.seen]!;
      const targets = to === '*' ? this.t.link.players.map((p) => p.id) : Array.isArray(to) ? to : [to];
      for (const id of targets) {
        if (d[0] === 'b') this.buzzes.push({ to: id, pattern: d[1], phase });
        if (d[0] === 's') {
          const list = this.screens.get(id) ?? [];
          list.push({ step: this.step, screen: d[1], phase });
          this.screens.set(id, list);
          if (kindOf(d[1]) === 'ghost') this.ghosted.add(id);
        }
        if (!this.ended && !this.ghosted.has(id)) {
          const list = this.secretSafe.get(id) ?? [];
          list.push(d);
          this.secretSafe.set(id, list);
        }
      }
    }

    // The TV, while the game is on: what it says and shows may only name players already out.
    // Every word and icon put on the overlay is seen here, however briefly it stayed.
    const shown = this.shown.splice(0);
    if (!this.ended) {
      for (const item of shown) {
        if (item.head) {
          if (item.text && this.heads.at(-1) !== item.text) this.heads.push(item.text);
          this.checkNames(`shown "${item.text}"`, item.text);
        } else {
          if (item.icon) this.markIcons.add(item.icon);
          if (item.text) this.markTexts.add(item.text);
          // At night the only badge is the one on players already out: nothing shows who is acting.
          if (phase && NIGHT.includes(phase) && (item.text || (item.icon && item.icon !== 'ghost'))) this.problems.push(`a ${item.icon ?? item.text} badge at night`);
        }
      }
      for (let i = this.said.length - 1; i >= 0 && this.said[i]!.at === t.ctx.time.now(); i--) this.checkNames(`said "${this.said[i]!.text}"`, this.said[i]!.text);
      // At night every living player looks the same on the TV.
      if (phase && NIGHT.includes(phase) && this.saved) {
        const living = new Set<string>(this.living().map((id) => t.ctx.player(id)!.avatar.color));
        const looks = new Set(t.drawn().filter((d) => living.has(d.color) && d.size > 80).map((d) => JSON.stringify([d.options.expression, d.options.alpha, d.size])));
        if (looks.size > 1) this.problems.push(`living players drawn differently at night: ${[...looks].join(' ')}`);
      }
    }
  }

  private checkNames(what: string, text: string): void {
    for (const p of this.t.ctx.players) {
      if (!new RegExp(`\\b${p.name}\\b`).test(text)) continue;
      if (!this.ghosted.has(p.id)) this.problems.push(`the TV ${what} before ${p.name} was out`);
    }
  }

  /** Plays each phone once per screen, by the plan. */
  private act(): void {
    const { t, plan } = this;
    const saved = this.saved;
    if (!saved) return;
    for (const p of t.ctx.players) {
      const screen = t.screen(p.id);
      const rev = String(t.link.revOf(p.id));
      if (!screen || this.acted.get(p.id) === rev) continue;
      const role = saved.roles[p.id];
      const kind = kindOf(screen);
      const choose = (partId: string, target: string | undefined): void => {
        this.acted.set(p.id, rev);
        if (target) t.link.event(p.id, partId, { n: 'choose', ids: [target] });
      };
      const options = screen.template === 'form' && screen.content.type === 'choice' ? screen.content.options.map((o) => o.id) : [];
      const cover = (): string | undefined => (plan.everyone ? options[(p.index + this.night) % options.length] : undefined);
      switch (kind) {
        case 'roles':
          this.acted.set(p.id, rev);
          if (plan.ready !== false) t.link.event(p.id, 'ready', { n: 'down' });
          break;
        case 'pick:mafia':
          choose('pick', role === 'mafia' ? (plan.kill?.(this.night, this) ?? cover()) : cover());
          break;
        case 'pick:doctor':
          choose('pick', role === 'doctor' ? (plan.save?.(this.night, this) ?? cover()) : cover());
          break;
        case 'pick:detective':
          choose('pick', role === 'detective' ? (plan.check?.(this.night, this) ?? cover()) : cover());
          break;
        case 'checked':
          this.acted.set(p.id, rev);
          t.link.event(p.id, 'done', { n: 'down' });
          break;
        case 'discuss':
          this.acted.set(p.id, rev);
          if (plan.skip) t.link.event(p.id, 'skip', { n: 'down' });
          break;
        case 'vote':
          choose('vote', plan.vote?.(p.id, this.night, this));
          break;
        default:
          this.acted.set(p.id, rev);
      }
    }
  }

  /** The last night's record. */
  get tonight(): NightRecord {
    return this.saved!.nights.at(-1)!;
  }

  /** Which script step a spoken line came from. */
  stepOf(text: string): NarrationStep | undefined {
    for (const [step, lines] of Object.entries(NARRATION) as [NarrationStep, readonly { say: string }[]][]) {
      for (const line of lines) {
        const pattern = new RegExp(`^${line.say.replace(/[.?!]/g, '\\$&').replace('{name}', '.+').replace('{n}', '\\d+')}$`);
        if (pattern.test(text)) return step;
      }
    }
    return undefined;
  }

  steps(): (NarrationStep | undefined)[] {
    return this.said.map((s) => this.stepOf(s.text));
  }
}

const tables: Table[] = [];

function open(o: { players?: number; options?: Record<string, number | boolean>; seed?: number; resume?: Saved; names?: boolean } = {}, plan: Plan = {}): Table {
  const n = o.players ?? 7;
  const players = Array.from({ length: n }, (_, i) => player(`p${i + 1}`, o.names ? { name: ['Sam', 'Priya', 'Jo', 'Mateo', 'Aiko', 'Lena', 'Omar', 'Tunde', 'Freya', 'Kai', 'Noor', 'Bea'][i]! } : {}));
  const t = playGame(game, { players, options: o.options ?? {}, seed: o.seed ?? 7, ...(o.resume ? { resume: o.resume } : {}) });
  const table = new Table(t, plan);
  tables.push(table);
  t.go();
  table.tick();
  return table;
}

afterEach(() => {
  for (const table of tables.splice(0)) {
    table.close();
    table.t.session.destroy();
  }
});

const form = (screen: ControllerScreen | null): FormScreen => {
  if (!screen || screen.template !== 'form') throw new Error(`not a form: ${JSON.stringify(screen)}`);
  return screen;
};
const cardOf = (screen: ControllerScreen | null): PrivateCardPart => {
  const content = form(screen).content;
  if (content.type !== 'card') throw new Error(`no card: ${JSON.stringify(screen)}`);
  return content;
};
const listOf = (screen: ControllerScreen | null): ChoiceListPart => {
  const content = form(screen).content;
  if (content.type !== 'choice') throw new Error(`no list: ${JSON.stringify(screen)}`);
  return content;
};

/** Town players other than `except`, in seat order. */
const town = (table: Table, except: PlayerId[] = []): PlayerId[] => table.living().filter((id) => table.role(id) !== 'mafia' && !except.includes(id));

// A plan that ends games quickly: the Mafia take the first townsperson, the town votes out the first Mafia player.
const brisk: Plan = {
  kill: (_n, table) => town(table)[0],
  vote: (_voter, _n, table) => table.living('mafia')[0],
  skip: true,
};

describe('Mafia: phones', () => {
  it('shows a waiting screen before GO, then every phone its own role on a hold-to-reveal card', () => {
    const t = playGame(game, { players: 7, seed: 3 });
    expect(kindOf(t.screen('p1'))).toBe('wait');
    t.go();
    const table = new Table(t, {});
    tables.push(table);
    table.tick();
    const roles = table.saved!.roles;
    const mafia = Object.keys(roles).filter((id) => roles[id] === 'mafia');
    expect(mafia).toHaveLength(2);
    for (const p of t.ctx.players) {
      const screen = form(t.screen(p.id));
      expect(screen.action).toMatchObject({ id: 'ready', label: 'Ready' });
      expect(screen.timer?.durationMs).toBe(PACING.rolesMs);
      const card = cardOf(screen);
      expect(card).toMatchObject({ reveal: 'hold', text: ROLE_NAME[roles[p.id]!] });
      // The Mafia see each other; nobody else sees anyone.
      if (roles[p.id] === 'mafia') expect(card.players).toEqual(mafia.filter((id) => id !== p.id));
      else expect(card.players).toBeUndefined();
    }
  });

  it('moves on from the roles once everyone is Ready, or when the time is up', async () => {
    const quick = open({ players: 6 }, { ready: true });
    await quick.toPhase('nightfall');
    expect(quick.t.ctx.time.now()).toBeLessThan(PACING.rolesMs / 2);

    const slow = open({ players: 6 }, { ready: false });
    await slow.toPhase('nightfall');
    expect(slow.t.ctx.time.now()).toBeGreaterThanOrEqual(PACING.rolesMs);
  });
});

describe('Mafia: the night', () => {
  it('calls the Mafia, then the Doctor, then the Detective, each with eyes closed in between', async () => {
    const table = open({ players: 7 }, { ...brisk });
    await table.toPhase('discuss');
    // The next phase's first line goes out as the phase begins.
    expect(table.steps()).toEqual(['roles', 'nightFalls', 'mafiaWake', 'mafiaSleep', 'doctorWake', 'doctorSleep', 'detectiveWake', 'detectiveSleep', 'dawn', 'killed', 'discuss']);
    expect(table.tonight.target).toBe(table.tonight.killed);
  });

  it('skips a role the host switched off, every night alike', async () => {
    const table = open({ players: 7, options: { doctor: false } }, { kill: (_n, tb) => town(tb)[0], vote: () => NOBODY, skip: true });
    await table.until(() => table.night === 3 && table.phase === 'dawn');
    const steps = table.steps();
    expect(steps).not.toContain('doctorWake');
    expect(steps.filter((s) => s === 'detectiveWake')).toHaveLength(3);

    const plain = open({ players: 6, options: { doctor: false, detective: false } }, { kill: (_n, tb) => town(tb)[0], vote: () => NOBODY, skip: true });
    await plain.toPhase('discuss');
    expect(plain.steps()).toEqual(['roles', 'nightFalls', 'mafiaWake', 'mafiaSleep', 'dawn', 'killed', 'discuss']);
  });

  it('gives every living phone a screen of the same shape at the same moment, and a villager’s pick does nothing', async () => {
    const table = open({ players: 8, seed: 21 }, { ...brisk, everyone: true });
    const mafiaPick = (_n: number, tb: Table): PlayerId => town(tb)[1]!;
    table.plan.kill = mafiaPick;
    await table.until(() => table.night === 2 && table.phase === 'dawn');
    const living = table.living();
    const timeline = (id: PlayerId): string[] =>
      table.screens
        .get(id)!
        .filter((s) => s.step <= table.step)
        .map((s) => `${s.step} ${shapeOf(s.screen)}`);
    // Compare everyone still in with the first of them, over the whole game so far.
    const first = timeline(living[0]!);
    for (const id of living.slice(1)) expect(timeline(id), `${id} (${table.role(id)})`).toEqual(first);
    // The villagers all picked as well; only the Mafia's pick counted.
    expect(table.saved!.nights[0]!.target).toBe(table.saved!.nights[0]!.picks[table.ids('mafia')[0]!]);
  });

  it('keeps phones silent at night: no buzz from nightfall to dawn', async () => {
    const table = open({ players: 7 }, { ...brisk, everyone: true });
    await table.toEnd();
    expect(table.buzzes.length).toBeGreaterThan(0);
    expect(table.buzzes.filter((b) => b.phase && NIGHT.includes(b.phase))).toEqual([]);
  });

  it('makes every phone quiet from nightfall until dawn, and only then', async () => {
    for (const players of [7, 12]) {
      const table = open({ players, seed: players }, { ...brisk, everyone: true });
      // A phone that drops and comes back at night gets a quiet screen too.
      await table.toPhase('mafia');
      table.t.link.disconnect('p2');
      table.tick();
      table.t.link.reconnect('p2');
      table.tick();
      await table.toEnd();
      let night = 0;
      let day = 0;
      for (const [id, list] of table.screens) {
        for (const { screen, phase } of list) {
          if (!screen || !phase) continue;
          if (NIGHT.includes(phase)) {
            night++;
            expect(screen.quiet, `${id}'s ${kindOf(screen)} screen at ${phase}`).toBe(true);
          } else {
            day++;
            expect(screen.quiet, `${id}'s ${kindOf(screen)} screen at ${phase}`).toBeUndefined();
          }
        }
      }
      expect(night).toBeGreaterThan(players * 4);
      expect(day).toBeGreaterThan(players * 3);
    }
  }, 60_000);

  it('shows the Mafia each other’s picks on their own phones, and nobody else', async () => {
    const table = open({ players: 10, seed: 5 }, {});
    await table.until(() => kindOf(table.t.screen('p1')) === 'pick:mafia');
    const [m1, m2, m3] = table.ids('mafia');
    const target = town(table)[0]!;
    table.t.link.event(m1!, 'pick', { n: 'pick', ids: [target] });
    table.tick();
    expect(listOf(table.t.screen(m2!)).peerPicks).toEqual({ [target]: [m1] });
    expect(listOf(table.t.screen(m3!)).peerPicks).toEqual({ [target]: [m1] });
    expect(listOf(table.t.screen(m1!)).peerPicks).toBeUndefined();
    for (const id of town(table)) expect(listOf(table.t.screen(id)).peerPicks).toBeUndefined();
  });

  it('lets the Doctor save the Mafia’s target, and the morning says only that the night was quiet', async () => {
    const saved = open({ players: 7, seed: 9 }, { kill: (_n, tb) => town(tb, tb.ids('doctor'))[0], save: (_n, tb) => town(tb, tb.ids('doctor'))[0] });
    await saved.toPhase('discuss');
    expect(saved.tonight.target).toBe(saved.tonight.saved);
    expect(saved.tonight.killed).toBeNull();
    expect(saved.saved!.out).toEqual([]);
    expect(saved.steps().slice(-3)).toEqual(['dawn', 'quietNight', 'discuss']);

    // A night where the Doctor saved someone else sounds the same when nobody is lost… and different only when someone is.
    const missed = open({ players: 7, seed: 9 }, { kill: (_n, tb) => town(tb, tb.ids('doctor'))[0], save: (_n, tb) => town(tb, tb.ids('doctor'))[1] });
    await missed.toPhase('discuss');
    expect(missed.tonight.killed).toBe(missed.tonight.target);
    expect(missed.steps().slice(-3)).toEqual(['dawn', 'killed', 'discuss']);
    for (const table of [saved, missed]) expect(table.heads.join(' ')).not.toMatch(/saved/i);
  });

  it('shows the Detective the side of the player checked, on their own card only', async () => {
    const table = open({ players: 8, seed: 13 }, { check: (_n, tb) => tb.ids('mafia')[0], kill: (_n, tb) => town(tb, tb.ids('detective'))[0] });
    await table.until(() => table.phase === 'detective' && kindOf(table.t.screen(table.ids('detective')[0]!)) === 'checked');
    const detective = table.ids('detective')[0]!;
    const checked = table.ids('mafia')[0]!;
    const card = cardOf(table.t.screen(detective));
    expect(card).toMatchObject({ text: 'Mafia', tone: 'bad', players: [checked], reveal: 'hold' });
    await table.toPhase('dawn');
    expect(table.saved!.nights[0]!.checked).toBe(checked);
    // The answer stays on the Detective's card through the day.
    expect(cardOf(table.t.screen(detective)).text).toBe('Mafia');
    for (const id of table.living().filter((id) => id !== detective)) expect(cardOf(table.t.screen(id)).text).toBe(ROLE_NAME[table.role(id)]);
  });

  /** Game time from a wake line to its sleep line on night `night`. */
  const stepTime = (table: Table, wake: NarrationStep, sleep: NarrationStep, night: number): number => {
    const wakes = table.said.filter((l) => table.stepOf(l.text) === wake);
    const sleeps = table.said.filter((l) => table.stepOf(l.text) === sleep);
    return sleeps[night - 1]!.at - wakes[night - 1]!.at;
  };
  /** The timer each night's list for a step showed, in order, as one phone that stays in saw it. */
  const stepTimers = (table: Table, id: PlayerId, kind: string): number[] => {
    const timers: number[] = [];
    let last = '';
    for (const { screen } of table.screens.get(id)!) {
      const k = kindOf(screen);
      if (k === kind && last !== kind) timers.push(form(screen).timer!.durationMs);
      last = k;
    }
    return timers;
  };

  it('runs a Doctor’s or Detective’s step for a drawn length, alive or out, quick or slow', async () => {
    const table = open(
      { players: 8, seed: 17 },
      {
        // Night 1 takes the Doctor; night 2 the Detective. Both press at once while they are in.
        kill: (n, tb) => (n === 1 ? tb.ids('doctor')[0] : tb.living('detective')[0] ?? town(tb)[0]),
        save: (_n, tb) => tb.living()[0],
        check: (_n, tb) => tb.living().find((id) => tb.role(id) !== 'detective'),
        vote: () => NOBODY,
        skip: true,
      },
    );
    await table.until(() => table.night === 3 && table.phase === 'dawn');
    const watcher = table.living('mafia')[0]!;
    const doctorTimers = stepTimers(table, watcher, 'pick:doctor');
    const detectiveTimers = stepTimers(table, watcher, 'pick:detective');
    expect(doctorTimers).toHaveLength(3);
    expect(detectiveTimers).toHaveLength(3);
    for (let night = 1; night <= 3; night++) {
      // The step lasts exactly what every phone's timer showed: never cut short by a quick Done, never longer.
      const doctor = doctorTimers[night - 1]!;
      expect(doctor).toBeGreaterThanOrEqual(PACING.roleStepMinMs);
      expect(doctor).toBeLessThanOrEqual(PACING.doctorPickMs);
      expect(Math.abs(stepTime(table, 'doctorWake', 'doctorSleep', night) - doctor)).toBeLessThanOrEqual(40);
      const detective = detectiveTimers[night - 1]!;
      expect(detective).toBeGreaterThanOrEqual(PACING.roleStepMinMs);
      expect(detective).toBeLessThanOrEqual(PACING.detectivePickMs);
      expect(Math.abs(stepTime(table, 'detectiveWake', 'detectiveSleep', night) - detective)).toBeLessThanOrEqual(40);
    }
    // Every living phone got the same timer.
    for (const id of table.living()) expect(stepTimers(table, id, 'pick:doctor')).toEqual(doctorTimers);
  });

  it('draws the same step length whether the Doctor is alive or not', async () => {
    // Two games alike in every draw, but one loses the Doctor on the first night and the other a villager.
    const plan = (first: (tb: Table) => PlayerId | undefined): Plan => ({ kill: (n, tb) => (n === 1 ? first(tb) : town(tb, tb.ids('doctor'))[0]), vote: () => NOBODY, skip: true });
    const out = open({ players: 8, seed: 40 }, plan((tb) => tb.ids('doctor')[0]));
    const alive = open({ players: 8, seed: 40 }, plan((tb) => town(tb, tb.ids('doctor'))[0]));
    for (const table of [out, alive]) await table.until(() => table.night === 2 && table.phase === 'dawn');
    expect(out.saved!.out).toEqual(out.ids('doctor'));
    expect(alive.saved!.out).not.toContain(alive.ids('doctor')[0]);
    expect(stepTime(out, 'doctorWake', 'doctorSleep', 2)).toBe(stepTime(alive, 'doctorWake', 'doctorSleep', 2));
  });

  it('takes someone at random when the Mafia never pick, so the game cannot stall', async () => {
    const table = open({ players: 6, seed: 2 }, {});
    await table.toEnd();
    expect(table.t.ended[0]).toMatchObject({ type: 'finished' });
    expect(table.saved).toBeNull();
  });
});

describe('Mafia: the day', () => {
  it('opens the discussion with a timer that a majority can skip', async () => {
    const table = open({ players: 7, seed: 4 }, { kill: (_n, tb) => town(tb)[0], skip: false });
    await table.toPhase('discuss');
    const phone = table.living()[0]!;
    await table.until(() => kindOf(table.t.screen(phone)) === 'discuss');
    const screen = form(table.t.screen(phone));
    expect(screen.action).toMatchObject({ id: 'skip', label: 'Skip' });
    const living = table.living();
    expect(screen.timer?.durationMs).toBe(Math.min(PACING.discussMaxMs, PACING.discussBaseMs + PACING.discussPerPlayerMs * living.length));
    // Half is not enough…
    for (const id of living.slice(0, Math.floor(living.length / 2))) table.t.link.event(id, 'skip', { n: 'down' });
    await table.until(() => table.t.ctx.time.now() > 20_000 + table.said.at(-1)!.at);
    expect(table.phase).toBe('discuss');
    // …one more is.
    table.t.link.event(living.at(-1)!, 'skip', { n: 'down' });
    await table.toPhase('vote');
    expect(table.steps().slice(-3)).toEqual(['discuss', 'discussSkipped', 'vote']);
  });

  it('votes out whoever gets the most votes, revealed together on the TV', async () => {
    // Everyone votes for the third player still in; they vote for the first.
    const table = open({ players: 7, seed: 6 }, { kill: (_n, tb) => town(tb)[0], skip: true, vote: (voter, _n, tb) => (voter === tb.living()[2] ? tb.living()[0] : tb.living()[2]) });
    await table.toPhase('vote');
    const living = table.living();
    const target = living[2]!;
    await table.until(() => table.said.some((s) => table.stepOf(s.text) === 'votedOut'));
    expect(kindOf(table.t.screen(target))).toBe('ghost');
    await table.until(() => table.phase !== 'vote');
    expect(table.state.out).toContain(target);
    expect(table.heads.some((head) => head.includes(table.name(target)))).toBe(true);
    expect(table.t.sfx).toContain('reveal');
    expect(kindOf(table.t.screen(target))).toBe('ghost');
    expect(table.markTexts.has(String(living.length - 1))).toBe(true);
  });

  it('sends nobody out on a tie, or when Nobody wins the vote', async () => {
    // Six left after the first night: three and three.
    const tie = open({ players: 7, seed: 6 }, { kill: (_n, tb) => town(tb)[0], skip: true, vote: (voter, _n, tb) => (tb.living().indexOf(voter) % 2 === 0 ? tb.living()[0] : tb.living()[1]) });
    await tie.until(() => tie.phase === 'nightfall' && tie.night === 2);
    expect(tie.saved!.nights[0]!.day).toMatchObject({ out: null });
    expect(tie.steps()).toContain('noMajority');
    expect(tie.saved!.out).toHaveLength(1);

    const nobody = open({ players: 7, seed: 6 }, { kill: (_n, tb) => town(tb)[0], skip: true, vote: (voter, _n, tb) => (voter === tb.living()[0] ? tb.living()[1] : NOBODY) });
    await nobody.until(() => nobody.phase === 'nightfall' && nobody.night === 2);
    expect(nobody.saved!.nights[0]!.day?.out).toBeNull();
  });

  it('gives an eliminated player the ghost view: every role, the living lit, the dead greyed out', async () => {
    const table = open({ players: 7, seed: 8 }, { kill: (n, tb) => (n === 1 ? town(tb)[0] : undefined), skip: true, vote: () => NOBODY });
    await table.toPhase('discuss');
    const victim = table.saved!.out[0]!;
    const screen = form(table.t.screen(victim));
    expect(screen.prompt).toMatchObject({ icon: 'ghost', text: 'Out' });
    const list = listOf(screen);
    expect(list.locked).toBe(true);
    expect(list.options.map((o) => o.id).sort()).toEqual(table.ids().sort());
    for (const option of list.options) {
      const role = table.role(option.id);
      expect(option.label).toBe(table.name(option.id));
      expect(option.icon).toBe({ mafia: 'skull', doctor: 'shield', detective: 'eye', villager: 'heart' }[role]);
      expect(!!option.disabled).toBe(option.id === victim);
    }
    // The living are the list's selection (lit in the ghost's colour), the dead are not.
    expect([...list.selected!].sort()).toEqual(table.living().sort());
    expect(list.max).toBe(table.living().length);
    // The living Mafia first; the dead last.
    expect(table.role(list.options[0]!.id)).toBe('mafia');
    expect(list.options.at(-1)!.id).toBe(victim);
    // At night the ghost sees the picks as they are made.
    await table.until(() => table.phase === 'mafia' && kindOf(table.t.screen(table.living('mafia')[0]!)) === 'pick:mafia');
    const mafia = table.living('mafia')[0]!;
    const target = town(table)[0]!;
    table.t.link.event(mafia, 'pick', { n: 'pick', ids: [target] });
    table.tick();
    expect(listOf(table.t.screen(victim)).peerPicks).toEqual({ [target]: [mafia] });
  });
});

describe('Mafia: the end', () => {
  it('ends with the town winning once every Mafia player is out, then replays every night with roles shown', async () => {
    const table = open({ players: 5, seed: 12 }, { ...brisk });
    await table.toEnd();
    const outcome = table.t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    const steps = table.steps();
    expect(steps).toContain('townWins');
    const replayAt = steps.indexOf('replay');
    expect(replayAt).toBeGreaterThan(steps.indexOf('townWins'));
    const nights = steps.filter((s) => s === 'replayNight').length;
    expect(nights).toBeGreaterThanOrEqual(1);
    expect(steps.slice(replayAt + 1)).toEqual(Array(nights).fill('replayNight'));
    // Winners first, the Mafia after.
    expect(outcome.result.placements).toHaveLength(2);
    const [winners, losers] = outcome.result.placements as [string[], string[]];
    expect(losers).toHaveLength(1);
    expect(winners).toHaveLength(4);
    // The roles are shown on the TV at the end.
    const icons = [...table.t.stage.overlay.querySelectorAll('.maf__mark [data-icon]')].map((el) => el.getAttribute('data-icon'));
    expect(icons).toContain('skull');
    // Every phone says how it went, and what they were.
    for (const id of table.ids()) {
      const end = table.screens.get(id)!.map((s) => s.screen).filter((s) => kindOf(s) === 'end').at(-1) as MessageScreen;
      expect(end.status.text).toBe(ROLE_NAME[table.lastRoles[id]!]);
      expect(end.status.tone).toBe(sideOf(table.lastRoles[id]!) === 'town' ? 'good' : 'bad');
    }
  });

  it('ends with the Mafia winning once they equal the town', async () => {
    const table = open({ players: 5, seed: 3, options: { doctor: false } }, { kill: (_n, tb) => town(tb)[0], vote: () => NOBODY, skip: true });
    await table.toEnd();
    expect(table.steps()).toContain('mafiaWins');
    const outcome = table.t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements[0]).toEqual(table.lastIds('mafia'));
  });

  it('gives the Doctor and Detective awards they earned', async () => {
    const table = open(
      { players: 7, seed: 31 },
      {
        kill: (_n, tb) => town(tb, tb.ids('doctor'))[0],
        save: (_n, tb) => town(tb, tb.ids('doctor'))[0],
        check: (_n, tb) => tb.living('mafia')[0],
        vote: (_voter, _n, tb) => tb.living('mafia')[0],
        skip: true,
      },
    );
    await table.toEnd();
    const outcome = table.t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    const titles = (outcome.result.awards ?? []).map((a) => a.title).sort();
    expect(titles).toEqual(['Life saver', 'Sharp eye']);
  });
});

describe('Mafia: secrets', () => {
  /** Plays whole games and checks every phone and the TV for anything they should not know. */
  async function checkGame(players: number, seed: number, options: Record<string, number | boolean> = {}): Promise<Table> {
    const table = open(
      { players, seed, options, names: true },
      {
        kill: (n, tb) => town(tb)[n % Math.max(1, town(tb).length)],
        save: (n, tb) => tb.living()[n % tb.living().length],
        check: (n, tb) => tb.living()[(n * 3) % tb.living().length],
        vote: (voter, n, tb) => {
          const living = tb.living();
          return living[(living.indexOf(voter) + n) % 3] ?? NOBODY;
        },
        skip: true,
        everyone: true,
      },
    );
    await table.toEnd();
    expect(table.problems).toEqual([]);
    const roles = table.lastRoles;
    const mafia = Object.keys(roles).filter((id) => roles[id] === 'mafia');
    const nights = table.lastNights;

    for (const [id, messages] of table.secretSafe) {
      const role = roles[id]!;
      const allowedWords = new Set([ROLE_NAME[role]]);
      if (role === 'detective') allowedWords.add('Mafia');
      const checks = new Set(nights.map((r) => r.checked).filter((c): c is string => !!c));
      for (const message of messages) {
        const json = JSON.stringify(message);
        for (const word of ROLE_WORDS) if (!allowedWords.has(word)) expect(json, `${id} (${role}) was told "${word}": ${json}`).not.toContain(`"${word}"`);
        if (role !== 'detective') expect(json, `${id} (${role})`).not.toContain('"Town"');
        expect(json, `${id} saw the ghost view while playing`).not.toContain('"ghost"');
        const parts: { players?: string[]; peerPicks?: Record<string, string[]>; type?: string; id?: string }[] = [];
        if (message[0] === 's' && message[1]) {
          const screen = message[1];
          if (screen.template === 'form') parts.push(screen.content);
        }
        if (message[0] === 'p') parts.push(message[2] as PartPatch & { players?: string[]; peerPicks?: Record<string, string[]> });
        for (const part of parts) {
          // Avatars on a card: the rest of the Mafia, for the Mafia; whoever was checked, for the Detective.
          for (const shown of part.players ?? []) {
            if (role === 'mafia') expect(mafia, `${id} card`).toContain(shown);
            else if (role === 'detective') expect([...checks], `${id} card`).toContain(shown);
            else throw new Error(`${id} (${role}) was shown ${shown} on a card`);
          }
          // Picks of others: only the Mafia's, only on a Mafia phone.
          for (const pickers of Object.values(part.peerPicks ?? {})) {
            expect(role, `${id} saw others' picks`).toBe('mafia');
            for (const picker of pickers) expect(mafia).toContain(picker);
          }
        }
      }
    }

    // The TV: no banners or cards, only script lines, and no role or pick until the end.
    expect(table.t.hud.banners).toEqual([]);
    expect(table.t.hud.interstitials).toEqual([]);
    const allShows = new Set(Object.values(NARRATION).flatMap((lines) => lines.map((l) => l.show)));
    for (const head of table.heads) {
      const known = [...allShows].some((show) => new RegExp(`^${show.replace(/[.?!]/g, '\\$&').replace('{name}', '[A-Za-z0-9]+').replace('{n}', '\\d+')}$`).test(head));
      expect(known, head).toBe(true);
    }
    for (const said of table.said.filter((s) => s.phase !== 'end')) expect(table.stepOf(said.text), said.text).toBeDefined();
    expect([...table.markIcons].filter((i) => !['ghost', 'check', 'arrow-right', 'cross'].includes(i))).toEqual([]);
    for (const text of table.markTexts) expect(text).toMatch(/^\d+$/);
    return table;
  }

  it('tells no phone and no part of the TV a secret, in a game of 7', async () => {
    await checkGame(7, 41);
  });

  it('tells no phone and no part of the TV a secret, in a game of 12 with three Mafia', async () => {
    await checkGame(12, 42);
  });

  it('tells no phone and no part of the TV a secret, in the plain game of 5', async () => {
    await checkGame(5, 43, { doctor: false, detective: false });
  });
});

describe('Mafia: players coming and going', () => {
  it('saves every phase, and a host refresh picks up in the phase it was in, roles and all', async () => {
    const table = open({ players: 8, seed: 19 }, { kill: (_n, tb) => town(tb)[0] });
    const phases: Phase[] = [];
    await table.until(() => {
      const phase = table.saved?.phase;
      if (phase && phases.at(-1) !== phase) phases.push(phase);
      return phase === 'detective';
    });
    expect(phases).toEqual(['roles', 'nightfall', 'mafia', 'doctor', 'detective']);
    const saved = table.saved!;
    expect(saved.nights[0]!.target).not.toBeNull();

    // The host refreshes: the game comes back at the Detective's step, with the Mafia's pick and every role kept.
    const back = open({ players: 8, seed: 99, resume: saved }, {});
    expect(back.saved!.roles).toEqual(saved.roles);
    await back.until(() => back.said.length > 0);
    expect(back.steps()).toEqual(['detectiveWake']);
    expect(kindOf(back.t.screen('p1'))).toBe('pick:detective');
    await back.toPhase('dawn');
    expect(back.tonight.target).toBe(saved.nights[0]!.target);
    // Every phone still in has its own role back.
    for (const id of back.living()) expect(cardOf(back.t.screen(id)).text).toBe(ROLE_NAME[saved.roles[id]!]);
  });

  it('resumes a vote as a vote', async () => {
    const table = open({ players: 6, seed: 23 }, { kill: (_n, tb) => town(tb)[0], skip: true });
    await table.toPhase('vote');
    const back = open({ players: 6, seed: 1, resume: table.saved! }, {});
    await back.until(() => back.said.length > 0);
    expect(back.steps()).toEqual(['vote']);
    expect(kindOf(back.t.screen(back.living()[0]!))).toBe('vote');
  });

  it('takes a kicked player out at once and plays on', async () => {
    const table = open({ players: 8, seed: 27 }, { kill: (_n, tb) => town(tb)[0] });
    await table.until(() => kindOf(table.t.screen('p1')) === 'pick:mafia' || kindOf(table.t.screen('p2')) === 'pick:mafia');
    const victim = town(table)[2]!;
    table.t.run(20);
    const before = new Map(table.ids().map((id) => [id, table.t.avatarOf(id)!]));
    table.t.link.remove(victim);
    table.tick();
    expect(table.t.ctx.player(victim)).toBeUndefined();
    // Gone from every list and from the TV; everyone else keeps their seat.
    for (const id of table.living()) expect(listOf(table.t.screen(id)).options.map((o) => o.id)).not.toContain(victim);
    table.t.run(20);
    expect(table.t.drawn().filter((d) => d.size > 80)).toHaveLength(7);
    for (const id of table.ids()) {
      if (id === victim) continue;
      expect(table.t.avatarOf(id)!.x).toBeCloseTo(before.get(id)!.x, 0);
      expect(table.t.avatarOf(id)!.y).toBeCloseTo(before.get(id)!.y, 0);
    }
    await table.toPhase('dawn');
  });

  it('keeps the pick a player is making when someone else leaves', async () => {
    const table = open({ players: 9, seed: 31 }, {});
    await table.until(() => table.ids().every((id) => kindOf(table.t.screen(id)) === 'pick:mafia'));
    const [m1] = table.ids('mafia');
    const target = town(table)[0]!;
    const leaver = town(table)[1]!;
    const revs = new Map(table.ids().map((id) => [id, table.t.link.revOf(id)]));
    table.t.link.remove(leaver);
    table.tick();
    // The lists lose the leaver by a patch: same screen, so a pick sent from it still counts.
    for (const id of table.ids()) {
      expect(table.t.link.revOf(id), id).toBe(revs.get(id));
      expect(listOf(table.t.screen(id)).options.map((o) => o.id)).not.toContain(leaver);
    }
    table.t.link.event(m1!, 'pick', { n: 'choose', ids: [target] }, revs.get(m1!));
    table.tick();
    expect(listOf(table.t.screen(m1!))).toMatchObject({ selected: [target], locked: true });
  });

  it('ends at once when a kick settles it', async () => {
    const table = open({ players: 7, seed: 29, options: { mafia: 1 } }, { kill: (_n, tb) => town(tb)[0] });
    await table.until(() => table.phase === 'doctor');
    table.t.link.remove(table.ids('mafia')[0]!);
    await table.toPhase('end');
    expect(table.saved!.winner).toBe('town');
    await table.toEnd();
    expect(table.t.ended[0]).toMatchObject({ type: 'finished' });
  });

  it('draws a player whose phone has gone as asleep, and gives them back their screen', async () => {
    const table = open({ players: 6, seed: 33 }, { kill: (_n, tb) => town(tb)[0] });
    await table.toPhase('discuss');
    const id = table.living()[0]!;
    table.t.link.disconnect(id);
    table.t.run(40);
    expect(table.t.avatarOf(id)?.options.expression).toBe('asleep');
    const before = table.t.screen(id);
    table.t.link.reconnect(id);
    expect(table.t.link.screensTo(id).at(-1)!.screen).toEqual(before);
    expect(cardOf(before).text).toBe(ROLE_NAME[table.role(id)]);
    table.t.run(40);
    expect(table.t.avatarOf(id)?.options.expression).toBe('idle');
  });

  it('leaves a late joiner out of the game', async () => {
    const table = open({ players: 5, seed: 35 }, {});
    table.t.link.join(player('p9'));
    table.t.run(100);
    expect(table.t.screen('p9')).toBeNull();
    expect(table.saved!.roles.p9).toBeUndefined();
  });
});

describe('Mafia: a host refresh never decides anything twice', () => {
  /** The host page reloads: a new game from the last checkpoint, the same players. */
  const reload = (table: Table, players: number, plan: Plan = {}): Table => open({ players, seed: 99, resume: table.saved! }, plan);
  const lineOf = (table: Table, step: NarrationStep): string | undefined => table.said.filter((l) => table.stepOf(l.text) === step).at(-1)?.text;

  it('keeps a Mafia player’s confirmed pick, locked on their phone', async () => {
    const table = open({ players: 7, seed: 3 }, {});
    await table.until(() => table.ids().every((id) => kindOf(table.t.screen(id)) === 'pick:mafia'));
    const [m1] = table.ids('mafia');
    const target = town(table)[1]!;
    table.t.link.event(m1!, 'pick', { n: 'choose', ids: [target] });
    table.tick();
    expect(table.saved!.ballots).toEqual({ [m1!]: target });
    const back = reload(table, 7);
    await back.until(() => kindOf(back.t.screen(m1!)) === 'pick:mafia');
    expect(listOf(back.t.screen(m1!))).toMatchObject({ selected: [target], locked: true });
    await back.toPhase('doctor');
    expect(back.tonight.target).toBe(target);
  });

  it('keeps the Detective’s check: the same answer comes back, and no second check', async () => {
    const table = open({ players: 7, seed: 13 }, { check: (_n, tb) => tb.ids('mafia')[0], kill: (_n, tb) => town(tb, tb.ids('detective'))[0] });
    const detective = table.ids('detective')[0]!;
    await table.until(() => table.phase === 'detective' && kindOf(table.t.screen(detective)) === 'checked');
    const answer = cardOf(table.t.screen(detective));
    expect(answer).toMatchObject({ text: 'Mafia', players: [table.ids('mafia')[0]] });
    const back = reload(table, 7);
    await back.until(() => ['checked', 'pick:detective'].includes(kindOf(back.t.screen(detective))));
    expect(back.steps()).toEqual(['detectiveWake']);
    expect(kindOf(back.t.screen(detective))).toBe('checked');
    expect(cardOf(back.t.screen(detective))).toEqual(answer);
    // Another check goes nowhere.
    const other = town(back, [detective])[0]!;
    back.t.link.event(detective, 'pick', { n: 'choose', ids: [other] });
    back.tick();
    expect(cardOf(back.t.screen(detective))).toEqual(answer);
    await back.toPhase('dawn');
    expect(back.saved!.nights[0]!.checked).toBe(table.ids('mafia')[0]);
  });

  it('goes on from a settled night step to "close your eyes", the target kept', async () => {
    const table = open({ players: 7, seed: 5 }, { kill: (_n, tb) => town(tb)[2] });
    await table.until(() => table.phase === 'mafia' && table.tonight.done.includes('mafia'));
    const target = table.tonight.target;
    expect(target).toBe(town(table)[2]);
    const back = reload(table, 7, { kill: (_n, tb) => town(tb)[0] });
    await back.toPhase('doctor');
    expect(back.steps()[0]).toBe('mafiaSleep');
    expect(back.steps()).not.toContain('mafiaWake');
    expect(back.tonight.target).toBe(target);
  });

  it('keeps the morning’s loss: the same player stays out, told in the same words', async () => {
    const table = open({ players: 7, seed: 8 }, { kill: (_n, tb) => town(tb)[0] });
    await table.until(() => table.phase === 'news' && lineOf(table, 'killed') !== undefined);
    const victim = table.saved!.nights[0]!.killed!;
    expect(table.saved!.out).toEqual([victim]);
    const words = lineOf(table, 'killed');
    const back = reload(table, 7);
    await back.toPhase('discuss');
    expect(back.steps().slice(0, 2)).toEqual(['killed', 'discuss']);
    expect(lineOf(back, 'killed')).toBe(words);
    expect(back.saved!.out).toEqual([victim]);
    expect(kindOf(back.t.screen(victim))).toBe('ghost');
  });

  it('keeps the vote once it has closed: shown again, never held again, the same player out', async () => {
    // Everyone votes for the third player still in; they vote for the first.
    const plan: Plan = { kill: (_n, tb) => town(tb)[0], skip: true, vote: (voter, _n, tb) => (voter === tb.living()[2] ? tb.living()[0] : tb.living()[2]) };
    const table = open({ players: 7, seed: 6 }, plan);
    await table.toPhase('verdict');
    const day = table.saved!.nights[0]!.day!;
    expect(day.out).toBe(table.living()[2]);
    expect(table.saved!.out).not.toContain(day.out);
    // The host goes away during the reveal; the original carries on to see what it would have said.
    const back = reload(table, 7, { vote: () => NOBODY });
    await table.until(() => lineOf(table, 'votedOut') !== undefined);
    await back.until(() => back.phase === 'nightfall');
    expect([...back.screens.values()].flat().some((s) => kindOf(s.screen) === 'vote')).toBe(false);
    expect(back.t.sfx).toContain('reveal');
    expect(lineOf(back, 'votedOut')).toBe(lineOf(table, 'votedOut'));
    expect(back.saved!.out).toContain(day.out);
    expect(back.saved!.nights[0]!.day).toEqual(day);
  });

  it('keeps a player voted out: still out after a refresh during the verdict, the same words said', async () => {
    const plan: Plan = { kill: (_n, tb) => town(tb)[0], skip: true, vote: (voter, _n, tb) => (voter === tb.living()[2] ? tb.living()[0] : tb.living()[2]) };
    const table = open({ players: 7, seed: 6 }, plan);
    await table.until(() => table.phase === 'verdict' && lineOf(table, 'votedOut') !== undefined);
    const out = table.saved!.nights[0]!.day!.out!;
    expect(table.saved!.out).toContain(out);
    expect(kindOf(table.t.screen(out))).toBe('ghost');
    const back = reload(table, 7, { vote: () => NOBODY });
    await back.until(() => back.phase === 'nightfall');
    expect(back.steps()[0]).toBe('votedOut');
    expect(lineOf(back, 'votedOut')).toBe(lineOf(table, 'votedOut'));
    expect(back.t.sfx).not.toContain('reveal');
    expect([...back.screens.values()].flat().some((s) => kindOf(s.screen) === 'vote')).toBe(false);
    expect(back.saved!.out).toEqual(table.saved!.out);
    expect(kindOf(back.t.screen(out))).toBe('ghost');
  });

  it('keeps each vote cast before a refresh', async () => {
    const table = open({ players: 6, seed: 23 }, { kill: (_n, tb) => town(tb)[0], skip: true });
    await table.until(() => table.phase === 'vote' && kindOf(table.t.screen(table.living()[0]!)) === 'vote');
    const [a, b] = table.living();
    table.t.link.event(a!, 'vote', { n: 'choose', ids: [b!] });
    table.tick();
    const back = reload(table, 6);
    await back.until(() => kindOf(back.t.screen(a!)) === 'vote');
    expect(listOf(back.t.screen(a!))).toMatchObject({ selected: [b], locked: true });
    expect(listOf(back.t.screen(b!)).locked).toBeFalsy();
  });

  it('keeps the winner and its words at the end', async () => {
    const table = open({ players: 5, seed: 12 }, { ...brisk });
    await table.until(() => table.phase === 'end' && lineOf(table, 'replay') !== undefined);
    const winner = table.saved!.winner;
    const words = table.said.find((l) => ['townWins', 'mafiaWins'].includes(table.stepOf(l.text) ?? ''))!.text;
    const back = reload(table, 5);
    await back.toEnd();
    expect(back.said[0]!.text).toBe(words);
    expect(back.lastSaved!.winner).toBe(winner);
    expect(back.t.ended[0]).toMatchObject({ type: 'finished' });
    // A kick on the results leaves nothing saved to come back to.
    back.t.link.remove(back.lastIds()[0]!);
    back.t.run(100);
    expect(back.saved).toBeNull();
  });
});

describe('Mafia: the Mafia’s own', () => {
  it('lets no Mafia player pick a teammate, while every list keeps the same shape', async () => {
    const table = open({ players: 8, seed: 5 }, {});
    await table.until(() => table.ids().every((id) => kindOf(table.t.screen(id)) === 'pick:mafia'));
    const [m1, m2] = table.ids('mafia');
    const list = listOf(table.t.screen(m1!));
    expect(list.options.find((o) => o.id === m2)).toMatchObject({ disabled: true });
    expect(list.options).toHaveLength(7);
    for (const id of town(table)) {
      expect(listOf(table.t.screen(id)).options.some((o) => o.disabled)).toBe(false);
      expect(listOf(table.t.screen(id)).options).toHaveLength(7);
    }
    table.t.link.event(m1!, 'pick', { n: 'choose', ids: [m2!] });
    table.tick();
    expect(listOf(table.t.screen(m1!)).locked).toBeFalsy();
    expect(table.saved!.ballots).toEqual({});
  });
});

describe('Mafia: the TV', () => {
  it('updates the badges in place, so only a new one pops in', async () => {
    const table = open({ players: 7, seed: 6 }, { kill: (_n, tb) => town(tb)[0], skip: true });
    await table.until(() => table.phase === 'vote' && kindOf(table.t.screen(table.living()[0]!)) === 'vote');
    const marks = (): Element[] => [...table.t.stage.overlay.querySelectorAll('.maf__mark')];
    const [a, b] = table.living();
    table.t.link.event(a!, 'vote', { n: 'choose', ids: [NOBODY] });
    table.t.run(40);
    const first = marks();
    table.t.link.event(b!, 'vote', { n: 'choose', ids: [NOBODY] });
    table.t.run(40);
    const second = marks();
    expect(second).toHaveLength(first.length + 1);
    for (const el of first) expect(second).toContain(el);
  });

  it('brings kicked players back for the end, with their roles, and shows who the Mafia went for', async () => {
    const table = open({ players: 7, seed: 9, options: { mafia: 1 } }, { vote: () => NOBODY, skip: true });
    const mafia = table.ids('mafia')[0]!;
    const victim = town(table, table.ids('doctor'))[0]!;
    const colour = (id: PlayerId): string => table.t.ctx.player(id)!.avatar.color;
    const victimColour = colour(victim);
    const mafiaColour = colour(mafia);
    // Night 1: the Mafia go for the victim, who is kicked before dawn.
    await table.until(() => kindOf(table.t.screen(mafia)) === 'pick:mafia');
    table.t.link.event(mafia, 'pick', { n: 'choose', ids: [victim] });
    await table.until(() => table.phase === 'doctor');
    table.t.link.remove(victim);
    await table.toPhase('news');
    expect(table.tonight.killed).toBeNull();
    // Night 2: the Mafia are kicked, and the town wins.
    await table.until(() => table.phase === 'mafia' && table.night === 2);
    table.t.link.remove(mafia);
    await table.until(() => table.said.some((l) => table.stepOf(l.text) === 'replayNight'));
    table.t.run(1200);
    // Both kicked players stand in the line-up, and the replay of night 1 shows the victim, not "nobody", and no "Saved".
    const colours = table.t.drawn().map((d) => d.color);
    expect(colours).toContain(victimColour);
    expect(colours).toContain(mafiaColour);
    expect(table.t.drawn().filter((d) => d.color === victimColour)).toHaveLength(2);
    const overlay = table.t.stage.overlay;
    expect(overlay.textContent).not.toContain('Saved');
    expect([...overlay.querySelectorAll('.maf__mark[data-kind="badge"] [data-icon="skull"]')]).toHaveLength(1);
    await table.toEnd();
    expect(table.t.ended[0]).toMatchObject({ type: 'finished' });
  });
});

describe('Mafia: whole games', () => {
  it('plays a game of 5 to the end', async () => {
    const table = open({ players: 5, seed: 51 }, { kill: (n, tb) => town(tb)[n % 2], vote: (voter, n, tb) => tb.living()[(n + tb.living().indexOf(voter)) % 2], skip: true });
    await table.toEnd();
    const outcome = table.t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements.flat().sort()).toEqual(table.lastIds().sort());
  });

  it('plays a game of 12 to the end', async () => {
    const table = open(
      { players: 12, seed: 52 },
      { kill: (n, tb) => town(tb)[n % 3], save: (n, tb) => tb.living()[n], check: (n, tb) => tb.living()[n * 2], vote: (voter, n, tb) => tb.living()[(tb.living().indexOf(voter) + n) % 4], skip: true },
    );
    await table.toEnd();
    const outcome = table.t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements.flat()).toHaveLength(12);
  }, 60_000);
});


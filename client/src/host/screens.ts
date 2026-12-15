// The runner's own screens (PLAN 3.3): how to play, the countdown, pause, the
// podium and the session leaderboard. Each one only draws what it is given and
// reports what the host presses; runner.ts decides what happens next.
//
// Everything is laid out on the 1920 x 1080 host stage, so lengths in runner.css
// are stage pixels and nothing is smaller than 28px.

import type { AvatarSpec } from '../../../shared/avatar.ts';
import { MAX_ACTION_BUTTONS } from '../../../shared/controller.ts';
import type { ControllerScreen, IconId, PartType } from '../../../shared/controller.ts';
import type { PlayerId } from '../../../shared/protocol.ts';
import type { Award } from '../../../shared/scoring.ts';
import { avatarSvg } from '../avatar/index.ts';
import { icon, setPlayerColor } from '../design/index.ts';
import { stepperRange } from '../sdk/game.ts';
import type { GameManifest, GameOption, GameOptions, OptionValue } from '../sdk/types.ts';
import { button, h, modal, playerChip, stepper, toggle } from '../ui/index.ts';
import type { PlayerChipHandle, PlayerChipState } from '../ui/index.ts';
import { partMarkup } from './library.ts';

/** A player as the runner's screens show them. */
export interface ScreenPlayer {
  id: PlayerId;
  name: string;
  avatar: AvatarSpec;
  connected: boolean;
}

export interface Screen {
  el: HTMLElement;
  destroy(): void;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export function loadingScreen(name: string): Screen {
  const el = h(
    'div',
    { class: 'run-loading' },
    h('div', { class: 'run-title' }, name),
    h('span', { class: 'host-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
  );
  return { el, destroy: () => el.remove() };
}

// ---------------------------------------------------------------------------
// How to play
// ---------------------------------------------------------------------------

/** How a game's controller is held, worked out from the parts it uses. */
export function padShape(parts: readonly PartType[]): 'gamepad' | 'tap' | 'form' {
  if (parts.includes('joystick') || parts.includes('tilt')) return 'gamepad';
  if (parts.includes('tap')) return 'tap';
  if (parts.some((p) => p === 'choice' || p === 'text' || p === 'draw' || p === 'card')) return 'form';
  return parts.includes('button') ? 'gamepad' : 'form';
}

function mark(part: PartType, extra = '', glyph?: IconId): HTMLElement {
  const el = h('span', { class: `run-pad__part ${extra}`.trim(), 'data-part': part });
  if (glyph) el.append(icon(glyph));
  else el.innerHTML = partMarkup(part);
  return el;
}

/**
 * A little phone showing where the game's controls sit. Drawn from the screen
 * the phones really have when there is one to go by (every button, with its
 * own icon), else from the manifest's parts.
 */
export function controllerDiagram(parts: readonly PartType[], screen?: ControllerScreen | null): HTMLElement {
  if (screen && screen.template !== 'message') return diagramOf(screen);
  const shape = padShape(parts);
  const phone = h('div', { class: 'run-pad', 'data-shape': shape, role: 'img', 'aria-label': 'Controller' });
  if (shape === 'gamepad') {
    const stick = parts.find((p) => p === 'joystick' || p === 'tilt');
    const buttons = parts.filter((p) => p === 'button').slice(0, MAX_ACTION_BUTTONS);
    const left = h('div', { class: 'run-pad__left' }, stick ? mark(stick) : null);
    const right = h('div', { class: 'run-pad__right', 'data-count': String(buttons.length) }, ...buttons.map((p, i) => mark(p, i === 0 ? 'is-main' : '')));
    phone.append(left, right);
  } else if (shape === 'tap') {
    phone.append(h('div', { class: 'run-pad__full' }, mark('tap', 'is-main')));
  } else {
    const shown = [...new Set(parts)].filter((p) => p === 'choice' || p === 'text' || p === 'draw' || p === 'card').slice(0, 3);
    phone.append(h('div', { class: 'run-pad__full' }, ...shown.map((p) => mark(p))));
  }
  return phone;
}

function diagramOf(screen: Exclude<ControllerScreen, { template: 'message' }>): HTMLElement {
  const shape = screen.template;
  const phone = h('div', { class: 'run-pad', 'data-shape': shape, role: 'img', 'aria-label': 'Controller' });
  if (screen.template === 'gamepad') {
    const buttons = screen.right.slice(0, MAX_ACTION_BUTTONS);
    const left = h('div', { class: 'run-pad__left' }, mark(screen.left.type));
    const right = h('div', { class: 'run-pad__right', 'data-count': String(buttons.length) }, ...buttons.map((b, i) => mark('button', i === 0 ? 'is-main' : '', b.icon)));
    phone.append(left, right);
  } else if (screen.template === 'tap') {
    phone.append(h('div', { class: 'run-pad__full' }, mark('tap', 'is-main', screen.zone.icon)));
  } else {
    phone.append(h('div', { class: 'run-pad__full' }, mark(screen.content.type), screen.action ? mark('button', '', screen.action.icon) : null));
  }
  return phone;
}

function optionControl(option: GameOption, value: OptionValue, playerCount: number, onChange: (value: OptionValue) => void): HTMLElement {
  switch (option.type) {
    case 'toggle':
      return toggle({ value: value === true, ariaLabel: option.label, onChange }).el;
    case 'stepper': {
      const range = stepperRange(option, playerCount);
      return stepper({ value: typeof value === 'number' ? value : range.value, min: range.min, max: range.max, step: range.step, onChange }).el;
    }
    case 'choice': {
      const group = h('div', { class: 'host-segments', role: 'radiogroup', 'aria-label': option.label });
      const buttons = new Map<string, HTMLButtonElement>();
      const show = (id: string): void => {
        for (const [key, el] of buttons) el.setAttribute('aria-checked', String(key === id));
      };
      for (const choice of option.choices) {
        const el = h('button', { type: 'button', class: 'host-segment', role: 'radio' }, choice.label);
        el.addEventListener('click', () => {
          show(choice.id);
          onChange(choice.id);
        });
        buttons.set(choice.id, el);
        group.append(el);
      }
      show(typeof value === 'string' ? value : option.default);
      return group;
    }
  }
}

export interface IntroPlayer extends ScreenPlayer {
  ready: boolean;
}

export interface IntroOptions {
  manifest: GameManifest;
  /** The option values to start from. */
  values: Readonly<GameOptions>;
  /** How many are taking part, for steppers whose range depends on it. */
  playerCount: number;
  /** What the first player's phone shows, if the game has sent it: the diagram is drawn from it. */
  screen?: ControllerScreen | null;
  onOption(id: string, value: OptionValue): void;
  onStart(): void;
  onBack(): void;
}

export interface IntroScreen extends Screen {
  /** The ready tracker: everyone taking part, in seat order. */
  setPlayers(players: readonly IntroPlayer[]): void;
  /** Whether Start can be pressed (enough players are here). */
  setStartable(ok: boolean): void;
}

/** The ready tracker's chip sizes, largest first. */
const READY_SIZES = ['m', 's', 'xs'] as const;

export function introScreen(options: IntroOptions): IntroScreen {
  const { manifest } = options;

  const steps = h('ol', { class: 'run-steps' });
  manifest.howTo.forEach((line, i) => {
    steps.append(h('li', { class: 'run-step' }, h('span', { class: 'run-step__n pp-number' }, String(i + 1)), h('span', { class: 'run-step__text' }, line)));
  });
  const how = h('section', { class: 'run-intro__how pp-card' }, steps, controllerDiagram(manifest.parts, options.screen));
  how.dataset.steps = String(manifest.howTo.length);

  const rows = (manifest.options ?? []).map((option) =>
    h(
      'div',
      { class: 'host-setting', 'data-option': option.id },
      h('span', { class: 'host-setting__label' }, option.label),
      optionControl(option, options.values[option.id] ?? false, options.playerCount, (value) => options.onOption(option.id, value)),
    ),
  );
  const settings = rows.length ? h('section', { class: 'run-intro__options pp-card', 'aria-label': 'Options' }, ...rows) : null;

  const tracker = h('section', { class: 'run-ready', 'aria-label': 'Ready' });
  const chips = new Map<PlayerId, PlayerChipHandle>();
  let count = 0;
  // Smaller chips when many players, and smaller again while they would run
  // into Back and Start (a game with several options leaves less room).
  const fit = (): void => {
    let size = count > 6 ? 1 : 0;
    tracker.dataset.size = READY_SIZES[size];
    while (size < READY_SIZES.length - 1 && tracker.scrollHeight > tracker.clientHeight + 1) {
      tracker.dataset.size = READY_SIZES[++size];
    }
  };

  const start = button({ label: 'Start', size: 'l', iconEnd: 'arrow-right', onPress: options.onStart });
  start.classList.add('run-start');
  const actions = h('div', { class: 'run-actions' }, button({ label: 'Back', variant: 'soft', onPress: options.onBack }), start);

  const el = h(
    'div',
    { class: 'run-intro host-safe' },
    h('header', { class: 'run-intro__head' }, h('h1', { class: 'run-title' }, manifest.name)),
    how,
    h('div', { class: 'run-intro__side' }, settings, tracker, actions),
  );

  return {
    el,
    setPlayers(players) {
      count = players.length;
      const present = new Set<PlayerId>();
      for (const player of players) {
        present.add(player.id);
        const state: PlayerChipState = !player.connected ? 'asleep' : player.ready ? 'ready' : 'idle';
        let chip = chips.get(player.id);
        if (!chip) {
          chip = playerChip({ name: player.name, avatar: player.avatar, state, layout: 'row', size: 's' });
          chip.el.dataset.player = player.id;
          chips.set(player.id, chip);
        } else {
          chip.update({ name: player.name, avatar: player.avatar, state });
        }
        tracker.append(chip.el);
      }
      for (const [id, chip] of chips) {
        if (present.has(id)) continue;
        chip.el.remove();
        chips.delete(id);
      }
      fit();
      // Again once the screen is laid out (it may not be shown yet, or fonts may still be loading).
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fit);
    },
    setStartable(ok) {
      start.disabled = !ok;
    },
    destroy: () => el.remove(),
  };
}

// ---------------------------------------------------------------------------
// Countdown
// ---------------------------------------------------------------------------

export interface CountdownScreen extends Screen {
  /** Slams a number (or GO) in, replacing the one before. */
  beat(label: string): void;
}

export function countdownScreen(): CountdownScreen {
  const el = h('div', { class: 'run-count', role: 'timer', 'aria-live': 'assertive' });
  return {
    el,
    beat(label) {
      // A fresh element every beat, so the slam animation starts from the top.
      const number = h('div', { class: 'run-count__n' }, label);
      number.dataset.beat = label === 'GO' ? 'go' : 'n';
      el.replaceChildren(h('div', { class: 'run-count__ring', 'data-beat': number.dataset.beat }), number);
    },
    destroy: () => el.remove(),
  };
}

// ---------------------------------------------------------------------------
// Kick dialog (shared by the pause screen)
// ---------------------------------------------------------------------------

export function kickDialog(parent: HTMLElement, player: ScreenPlayer, onKick: () => void): { close(): void } {
  const body = h('div', { class: 'host-kick' }, avatarSvg(player.avatar, { size: 220, expression: player.connected ? 'idle' : 'asleep' }));
  setPlayerColor(body, player.avatar.color);
  const handle = modal({
    title: player.name,
    body: [body],
    parent,
    actions: [
      button({ label: 'Keep', variant: 'soft', onPress: () => handle.close() }),
      button({
        label: 'Kick',
        variant: 'danger',
        onPress: () => {
          handle.close();
          onKick();
        },
      }),
    ],
  });
  return handle;
}

// ---------------------------------------------------------------------------
// Pause
// ---------------------------------------------------------------------------

export interface PauseOptions {
  /** Where the kick dialog goes: the stage element. */
  overlayParent: HTMLElement;
  onResume(): void;
  onQuit(): void;
  onKick(playerId: PlayerId): void;
}

export interface PauseScreen extends Screen {
  /** Everyone in the room. Call again when the room changes. */
  setPlayers(players: readonly ScreenPlayer[]): void;
}

export function pauseScreen(options: PauseOptions): PauseScreen {
  const list = h('div', { class: 'run-pause__players' });
  const seats = new Map<PlayerId, { el: HTMLButtonElement; chip: PlayerChipHandle; player: ScreenPlayer }>();
  let dialog: { close(): void; playerId: PlayerId } | null = null;

  const box = h(
    'div',
    { class: 'run-pause__card pp-card', role: 'dialog', 'aria-label': 'Paused' },
    h('div', { class: 'run-pause__title' }, 'Paused'),
    list,
    h(
      'div',
      { class: 'run-actions' },
      button({ label: 'Quit', variant: 'soft', onPress: options.onQuit }),
      button({ label: 'Resume', size: 'l', onPress: options.onResume }),
    ),
  );
  const el = h('div', { class: 'run-pause' }, box);

  return {
    el,
    setPlayers(players) {
      list.dataset.size = players.length > 6 ? 's' : 'm';
      const present = new Set<PlayerId>();
      for (const player of players) {
        present.add(player.id);
        const state: PlayerChipState = player.connected ? 'idle' : 'asleep';
        let seat = seats.get(player.id);
        if (!seat) {
          const chip = playerChip({ name: player.name, avatar: player.avatar, state, layout: 'row', size: 's' });
          const seatEl = h('button', { type: 'button', class: 'run-seat', 'data-player': player.id, 'aria-label': player.name }, chip.el);
          const made = { el: seatEl, chip, player };
          seatEl.addEventListener('click', () => {
            dialog?.close();
            const playerId = made.player.id;
            dialog = { ...kickDialog(options.overlayParent, made.player, () => options.onKick(playerId)), playerId };
          });
          seats.set(player.id, made);
          seat = made;
        } else {
          seat.chip.update({ name: player.name, avatar: player.avatar, state });
        }
        seat.player = player;
        list.append(seat.el);
      }
      for (const [id, seat] of seats) {
        if (present.has(id)) continue;
        seat.el.remove();
        seats.delete(id);
        if (dialog?.playerId === id) dialog.close();
      }
    },
    destroy() {
      dialog?.close();
      el.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// Results: the podium
// ---------------------------------------------------------------------------

export interface ResultGroup {
  /** 1 for the winners, 2 for the next group, … */
  place: number;
  players: ScreenPlayer[];
  /** Session points each of them gets. */
  points: number;
}

export interface ResultsOptions {
  title: string;
  groups: readonly ResultGroup[];
  awards?: readonly (Award & { player: ScreenPlayer })[];
  /** A group has landed on the podium; `place` 1 is the last to land. */
  onLand?(place: number): void;
  onNext(): void;
}

/** When each podium place hops on, in ms after the screen appears: third first, the winner last. */
export const PODIUM_HOP_AT: Readonly<Record<number, number>> = { 3: 500, 2: 1300, 1: 2200 };
/**
 * The most players on one podium step that still get a name plate each. Past
 * this a tie shows faces only, so a step keeps to one row of names and three
 * tied steps still fit side by side. The leaderboard that follows has the names.
 */
export const PODIUM_NAMES_MAX = 3;
/** When the rest of the field and the Next button appear. */
export const PODIUM_DONE_AT = 3000;
/** The most award pills on the results. Awards sharing a title and a value share a pill. */
export const AWARDS_MAX = 3;
/** Faces on one shared award pill; the rest are counted. */
export const AWARD_FACES_MAX = 4;
/** Places 4 and down are laid out this many to a row, so twelve players still fit. */
const FIELD_COLUMNS = 3;

type ShownAward = Award & { player: ScreenPlayer };

/**
 * The awards as pills: the same title and value earned by several players is
 * one pill with all their faces (a shared "Most hits 4"), in the order the game
 * gave them, and at most `AWARDS_MAX` pills, so awards never push the podium off.
 */
export function awardPills(awards: readonly ShownAward[]): { title: string; value: string | undefined; players: ScreenPlayer[] }[] {
  const pills: { title: string; value: string | undefined; players: ScreenPlayer[] }[] = [];
  for (const award of awards) {
    const same = pills.find((p) => p.title === award.title && p.value === award.value);
    if (same) {
      if (!same.players.some((p) => p.id === award.player.id)) same.players.push(award.player);
    } else pills.push({ title: award.title, value: award.value, players: [award.player] });
  }
  return pills.slice(0, AWARDS_MAX);
}

export function resultsScreen(options: ResultsOptions): Screen {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const podiumGroups = options.groups.filter((g) => g.place <= 3);
  const rest = options.groups.filter((g) => g.place > 3);

  const podium = h('div', { class: 'run-podium' });
  podium.dataset.steps = String(podiumGroups.length);
  // Second, first, third: the winner stands in the middle.
  const order = [2, 1, 3];
  for (const place of order) {
    const group = podiumGroups.find((g) => g.place === place);
    if (!group) continue;
    const crowd = h('div', { class: 'run-podium__crowd' });
    crowd.dataset.count = String(group.players.length);
    const small = group.players.length > 2;
    // A big tie would tower over the screen: past three, faces only, smaller again for a crowd.
    const faces = group.players.length > PODIUM_NAMES_MAX;
    if (faces) crowd.classList.add('is-faces');
    if (group.players.length > 8) crowd.classList.add('is-crowd');
    for (const player of group.players) {
      if (faces) {
        const face = h('span', { class: 'run-podium__face', 'data-player': player.id, 'aria-label': player.name, role: 'img' }, avatarSvg(player.avatar, { size: 84, expression: place === 1 ? 'happy' : 'idle' }));
        setPlayerColor(face, player.avatar.color);
        crowd.append(face);
        continue;
      }
      const chip = playerChip({ name: player.name, avatar: player.avatar, layout: 'stack', size: small ? 's' : 'm', state: place === 1 ? 'ready' : 'idle' });
      // The winner's tick is only there for the happy face.
      chip.el.querySelector('.pp-chip__tail')?.replaceChildren();
      chip.el.dataset.player = player.id;
      crowd.append(chip.el);
    }
    const block = h(
      'div',
      { class: 'run-podium__block' },
      h('span', { class: 'run-podium__place pp-number' }, String(place)),
      h('span', { class: 'run-podium__points pp-number' }, `+${group.points}`),
    );
    const step = h('div', { class: 'run-podium__step', 'data-place': String(place) }, crowd, block);
    podium.append(step);
    timers.push(
      setTimeout(() => {
        step.classList.add('is-landed');
        options.onLand?.(place);
      }, PODIUM_HOP_AT[place] ?? 0),
    );
  }

  const field = h('div', { class: 'run-field' });
  let fieldCount = 0;
  for (const group of rest) {
    for (const player of group.players) {
      fieldCount += 1;
      const chip = playerChip({ name: player.name, avatar: player.avatar, layout: 'row', size: 's' });
      field.append(h('div', { class: 'run-field__entry', 'data-player': player.id }, h('span', { class: 'run-field__place pp-number' }, String(group.place)), chip.el, h('span', { class: 'run-field__points pp-number' }, `+${group.points}`)));
    }
  }
  field.style.setProperty('--cols', String(Math.max(1, Math.min(FIELD_COLUMNS, fieldCount))));
  field.hidden = rest.length === 0;

  const prizes = h('div', { class: 'run-awards' });
  for (const pill of awardPills(options.awards ?? [])) {
    const faces = h('span', { class: 'run-award__faces' });
    const shown = pill.players.length > AWARD_FACES_MAX ? pill.players.slice(0, AWARD_FACES_MAX - 1) : pill.players;
    for (const player of shown) {
      const face = h('span', { class: 'run-award__face', 'data-player': player.id }, avatarSvg(player.avatar, { size: 72, expression: 'happy' }));
      setPlayerColor(face, player.avatar.color);
      faces.append(face);
    }
    if (shown.length < pill.players.length) faces.append(h('span', { class: 'run-award__more pp-number' }, `+${pill.players.length - shown.length}`));
    const el = h(
      'div',
      { class: 'run-award', 'data-player': pill.players[0]!.id, 'aria-label': `${pill.title}: ${pill.players.map((p) => p.name).join(', ')}` },
      faces,
      h('span', { class: 'run-award__title' }, pill.title),
      pill.value ? h('span', { class: 'run-award__value pp-number' }, pill.value) : null,
    );
    if (pill.players.length > 1) el.dataset.shared = String(pill.players.length);
    setPlayerColor(el, pill.players[0]!.avatar.color);
    prizes.append(el);
  }
  prizes.hidden = prizes.childElementCount === 0;

  const next = button({ label: 'Next', size: 'l', iconEnd: 'arrow-right', onPress: options.onNext });
  const actions = h('div', { class: 'run-actions run-results__actions' }, next);

  // A grid, so the title, the podium, the awards and the field each keep their own band
  // whatever the count, the ties or the awards: nothing is pushed over anything else.
  const el = h('div', { class: 'run-results' }, h('div', { class: 'run-results__body host-safe' }, h('h1', { class: 'run-title' }, options.title), podium, prizes, field, actions));
  timers.push(setTimeout(() => el.classList.add('is-done'), podiumGroups.length ? PODIUM_DONE_AT : 0));

  return {
    el,
    destroy() {
      for (const id of timers) clearTimeout(id);
      el.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// Session leaderboard
// ---------------------------------------------------------------------------

export interface LeaderRow extends ScreenPlayer {
  /** Session score before this game and after it. */
  before: number;
  after: number;
  wins: number;
  /** Join order, to keep ties steady. */
  order: number;
}

export interface LeaderboardOptions {
  rows: readonly LeaderRow[];
  /** The rows are about to move to their new places. */
  onShuffle?(): void;
  onAgain(): void;
  onLibrary(): void;
}

/** Rows best first: by score, then by who joined first. */
export function rankRows<T extends { order: number }>(rows: readonly T[], score: (row: T) => number): T[] {
  return [...rows].sort((a, b) => score(b) - score(a) || a.order - b.order);
}

/** Players sharing a score share a rank: 1, 2, 2, 4. */
export function ranksOf<T>(sorted: readonly T[], score: (row: T) => number): number[] {
  const ranks: number[] = [];
  sorted.forEach((row, i) => {
    const previous = sorted[i - 1];
    ranks.push(i > 0 && previous !== undefined && score(previous) === score(row) ? ranks[i - 1]! : i + 1);
  });
  return ranks;
}

/** Rows per column; a full room of 12 makes two columns. */
const BOARD_ROWS = 6;
/** Pause on the old standings before they move, then the time the move takes. */
export const BOARD_HOLD_MS = 900;
export const BOARD_MOVE_MS = 900;

export function leaderboardScreen(options: LeaderboardOptions): Screen {
  const timers: ReturnType<typeof setTimeout>[] = [];
  let frame = 0;
  const columns = options.rows.length > BOARD_ROWS ? 2 : 1;
  const board = h('div', { class: 'run-board' });
  board.dataset.columns = String(columns);
  board.style.setProperty('--rows', String(Math.min(BOARD_ROWS, Math.max(1, options.rows.length))));

  interface Line {
    row: LeaderRow;
    el: HTMLElement;
    rank: HTMLElement;
    score: HTMLElement;
  }
  const lines = new Map<PlayerId, Line>();
  for (const row of options.rows) {
    const chip = playerChip({ name: row.name, avatar: row.avatar, layout: 'row', size: 's', state: row.connected ? 'idle' : 'asleep' });
    const rank = h('span', { class: 'run-board__rank pp-number' });
    const score = h('span', { class: 'run-board__score pp-number' }, String(row.before));
    const gain = row.after - row.before;
    const wins = h('span', { class: 'run-board__wins pp-number' });
    if (row.wins > 0) wins.append(icon('trophy'), String(row.wins));
    const el = h(
      'div',
      { class: 'run-board__row', 'data-player': row.id },
      rank,
      chip.el,
      wins,
      gain > 0 ? h('span', { class: 'run-board__gain pp-number' }, `+${gain}`) : h('span', { class: 'run-board__gain' }),
      score,
    );
    lines.set(row.id, { row, el, rank, score });
    board.append(el);
  }

  const place = (score: (row: LeaderRow) => number): void => {
    const sorted = rankRows(options.rows, score);
    const ranks = ranksOf(sorted, score);
    sorted.forEach((row, i) => {
      const line = lines.get(row.id)!;
      line.el.style.setProperty('--col', String(Math.floor(i / BOARD_ROWS)));
      line.el.style.setProperty('--row', String(i % BOARD_ROWS));
      line.el.dataset.rank = String(ranks[i]);
      line.rank.textContent = String(ranks[i]);
    });
  };
  place((row) => row.before);

  const countUp = (): void => {
    const started = performance.now();
    const tick = (): void => {
      const t = Math.min(1, (performance.now() - started) / BOARD_MOVE_MS);
      const eased = 1 - (1 - t) ** 3;
      for (const line of lines.values()) line.score.textContent = String(Math.round(line.row.before + (line.row.after - line.row.before) * eased));
      frame = t < 1 ? requestAnimationFrame(tick) : 0;
    };
    tick();
  };

  timers.push(
    setTimeout(() => {
      options.onShuffle?.();
      el.classList.add('is-moved');
      place((row) => row.after);
      if (typeof requestAnimationFrame === 'function') countUp();
      else for (const line of lines.values()) line.score.textContent = String(line.row.after);
    }, BOARD_HOLD_MS),
  );

  const actions = h(
    'div',
    { class: 'run-actions' },
    button({ label: 'Library', variant: 'soft', onPress: options.onLibrary }),
    button({ label: 'Play again', size: 'l', onPress: options.onAgain }),
  );
  const el = h('div', { class: 'run-leader' }, h('div', { class: 'run-leader__body host-safe' }, h('h1', { class: 'run-title' }, 'Leaderboard'), board, actions));

  return {
    el,
    destroy() {
      for (const id of timers) clearTimeout(id);
      if (frame) cancelAnimationFrame(frame);
      el.remove();
    },
  };
}

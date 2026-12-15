// Kit-demo samples for the choice part. kit-demo.ts lists them after its own.
//
// One or two per game that uses the part (PLAN 6): Sketch & Guess's three words,
// Kickabout's team swap, Mafia's night picks and day vote (3 and 12 players, as
// a list and as a grid), the drawing games' favourite, plus multi-select, a
// locked choice and a list long enough to scroll.
//
// The demo room has four players. The twelve-player samples bring in eight more
// through the page's script hook (`window.__kit.room`), since KitDemoApi cannot
// add players; the part redraws when the room changes.

import { randomAvatar } from '../../../../shared/avatar.ts';
import type { ChoiceOption, ControllerScreen, TimerBarPart } from '../../../../shared/controller.ts';
import { COLOR_IDS } from '../../../../shared/palette.ts';
import type { ColorId } from '../../../../shared/palette.ts';
import type { PlayerId, PlayerPublic, RoomSnapshot } from '../../../../shared/protocol.ts';
import type { KitDemoApi, KitSamples } from './types.ts';

/** The demo's own player, as kit-demo.ts names it. */
const ME: PlayerId = 'p0';
/** Everyone in a full demo room: me, the demo's three others, then the crowd. */
const EVERYONE: PlayerId[] = Array.from({ length: 12 }, (_, i) => `p${i}`);
const CROWD = ['Aiko', 'Lena', 'Omar', 'Tunde', 'Freya', 'Kai', 'Noor', 'Bea'];

interface RoomHook {
  get(): RoomSnapshot | null;
  set(value: RoomSnapshot | null): void;
}

const roomHook = (): RoomHook | null =>
  (window as unknown as { __kit?: { room?: RoomHook } }).__kit?.room ?? null;

function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function crowdPlayer(index: number, color: ColorId): PlayerPublic {
  return {
    id: `p${4 + index}`,
    name: CROWD[index] ?? `P${4 + index}`,
    avatar: randomAvatar(color, seeded(((index + 3) * 2654435761) % 4294967296)),
    // One of them has dropped out, to show a sleeping face.
    connected: index !== 3,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: 4 + index,
    ready: false,
    spectating: false,
  };
}

/** Makes the demo room twelve strong. On the page's first sample the hook is not there yet, so it waits a tick. */
function fillRoom(): void {
  const add = (): boolean => {
    const room = roomHook();
    const snapshot = room?.get();
    if (!room || !snapshot) return false;
    const have = new Set(snapshot.players.map((p) => p.id));
    const taken = new Set(snapshot.players.map((p) => p.avatar.color));
    const free = COLOR_IDS.filter((c) => !taken.has(c));
    const extra = CROWD.map((_, i) => i)
      .filter((i) => !have.has(`p${4 + i}`))
      .map((i, n) => crowdPlayer(i, free[n % free.length]!));
    if (extra.length > 0) room.set({ ...snapshot, players: [...snapshot.players, ...extra] });
    return true;
  };
  if (!add()) setTimeout(add, 0);
}

const timer = (id: string, leftMs: number, totalMs: number): TimerBarPart => ({
  type: 'timer',
  id,
  endsAt: Date.now() + leftMs,
  durationMs: totalMs,
});

const people = (ids: PlayerId[], disabled: PlayerId[] = []): ChoiceOption[] =>
  ids.map((id) => ({ id, playerId: id, ...(disabled.includes(id) ? { disabled: true } : {}) }));

// ---- Mafia at night: the other Mafia's picks wander while the sample shows ----

const NIGHT_MAFIA: PlayerId[] = ['p1', 'p2'];
const NIGHT_TARGETS: PlayerId[] = EVERYONE.filter((id) => id !== ME && !NIGHT_MAFIA.includes(id));
const NIGHT_DEAD: PlayerId[] = ['p6', 'p11'];
let nightTimer: ReturnType<typeof setInterval> | null = null;
let nightLocked = false;

function nightPicks(): Record<string, PlayerId[]> {
  const alive = NIGHT_TARGETS.filter((id) => !NIGHT_DEAD.includes(id));
  const picks: Record<string, PlayerId[]> = {};
  for (const mafia of NIGHT_MAFIA) {
    const target = alive[Math.floor(Math.random() * alive.length)]!;
    (picks[target] ??= []).push(mafia);
  }
  return picks;
}

function startNight(api: KitDemoApi): void {
  nightLocked = false;
  if (nightTimer !== null) return;
  nightTimer = setInterval(() => {
    if (api.current() !== 'choice-night') {
      clearInterval(nightTimer!);
      nightTimer = null;
      return;
    }
    if (!nightLocked) api.patch('night', { peerPicks: nightPicks() });
  }, 1600);
}

// ---- The samples ----

const WORDS = ['Lighthouse', 'Pancake', 'Volcano'];
const MANY_WORDS = [
  'Apple', 'Bridge', 'Cactus', 'Dragon', 'Engine', 'Forest', 'Guitar', 'Hammock', 'Igloo', 'Jelly',
  'Kettle', 'Ladder', 'Magnet', 'Noodle', 'Octopus', 'Parrot', 'Rocket', 'Saddle', 'Tulip', 'Walrus',
  'Anchor', 'Banana', 'Candle', 'Donut', 'Feather', 'Glove', 'Helmet', 'Island', 'Jacket', 'Kite',
  'Lemon', 'Mitten', 'Nest', 'Orange', 'Pillow', 'Quilt', 'Robot', 'Sock', 'Tiger', 'Umbrella',
];

/** Copycat's chains go by their first prompt: the longest in the word lists run to 35 letters. */
const TITLES = [
  'a sock escaping the washing machine',
  'an elephant hiding behind a tree',
  'a window cleaner on a skyscraper',
  'a tractor pulling a giant carrot',
  'an astronaut golfing on the moon',
  'a dragon toasting marshmallows',
  'a caterpillar putting on shoes',
  'a squirrel with a treasure map',
  'a lighthouse with a disco ball',
  'a rain cloud following a person',
  'a dolphin jumping through a hoop',
  'grandma on a skateboard',
];

/** Samples where the pretend host locks the choice once it is made. */
const LOCK_ON_CHOOSE = new Set([
  'choice-words',
  'choice-vote',
  'choice-grid-12',
  'choice-multi',
  'choice-chains',
  'choice-scroll',
  'choice-titles',
  'choice-titles-5',
]);

export const choiceSamples: KitSamples = {
  samples: {
    // Sketch & Guess: the artist picks one of three words. A tap chooses.
    'choice-words': () => ({
      template: 'form',
      prompt: { text: 'Draw one', icon: 'pencil' },
      timer: timer('t', 11_000, 15_000),
      content: { type: 'choice', id: 'word', options: WORDS.map((w) => ({ id: w.toLowerCase(), label: w })) },
    }),

    // Kickabout: swap sides. Two big options, the current team shown, teammates on each.
    'choice-teams': (api) => ({
      template: 'form',
      prompt: { text: 'Team' },
      content: {
        type: 'choice',
        id: 'team',
        layout: 'grid',
        selected: ['left'],
        options: [
          { id: 'left', label: 'Left', icon: 'arrow-left' },
          { id: 'right', label: 'Right', icon: 'arrow-right' },
        ],
        peerPicks: { left: [api.others[0]!.id], right: api.others.slice(1).map((p) => p.id) },
      },
    }),

    // Mafia's day vote with three others: select, then confirm. Live picks.
    'choice-vote': (api) => ({
      template: 'form',
      prompt: { text: 'Vote', icon: 'sun' },
      timer: timer('t', 21_000, 30_000),
      content: {
        type: 'choice',
        id: 'vote',
        options: people(api.others.map((p) => p.id)),
        submitLabel: 'Vote',
        live: true,
      },
    }),

    // The same vote with twelve players, as a list: a tap votes; yourself greyed out.
    'choice-vote-12': () => {
      fillRoom();
      return {
        template: 'form',
        prompt: { text: 'Vote', icon: 'sun' },
        timer: timer('t', 21_000, 30_000),
        content: { type: 'choice', id: 'vote12', options: people(EVERYONE, [ME]) },
      } satisfies ControllerScreen;
    },

    // Twelve as a grid, with a confirm button and the votes so far.
    'choice-grid-12': () => {
      fillRoom();
      return {
        template: 'form',
        prompt: { text: 'Vote', icon: 'sun' },
        timer: timer('t', 21_000, 30_000),
        content: {
          type: 'choice',
          id: 'grid12',
          layout: 'grid',
          options: people(EVERYONE, [ME]),
          submitLabel: 'Vote',
          peerPicks: { p3: ['p1', 'p5'], p7: ['p2'], p9: ['p4', 'p8', 'p10', 'p11'] },
        },
      } satisfies ControllerScreen;
    },

    // Mafia at night: pick a victim and see the other Mafia's picks move; two are dead.
    'choice-night': (api) => {
      fillRoom();
      startNight(api);
      return {
        template: 'form',
        prompt: { text: 'Mafia', icon: 'moon' },
        timer: timer('t', 25_000, 40_000),
        content: {
          type: 'choice',
          id: 'night',
          options: people(NIGHT_TARGETS, NIGHT_DEAD),
          live: true,
          peerPicks: { p3: ['p1'], p7: ['p2'] },
        },
        action: { type: 'button', id: 'done', label: 'Done', icon: 'check' },
      } satisfies ControllerScreen;
    },

    // Several at once: exactly two, then confirm.
    'choice-multi': () => ({
      template: 'form',
      prompt: { text: 'Pick 2' },
      content: {
        type: 'choice',
        id: 'powers',
        layout: 'grid',
        min: 2,
        max: 2,
        submitLabel: 'Done',
        options: [
          { id: 'shield', label: 'Shield', icon: 'shield' },
          { id: 'speed', label: 'Speed', icon: 'bolt' },
          { id: 'triple', label: 'Triple', icon: 'triple' },
          { id: 'bomb', label: 'Bomb', icon: 'bomb' },
          { id: 'heart', label: 'Heart', icon: 'heart' },
          { id: 'star', label: 'Star', icon: 'star' },
        ],
      },
    }),

    // The drawing games: vote for a favourite chain. Your own is greyed out.
    'choice-chains': (api) => ({
      template: 'form',
      prompt: { text: 'Favourite', icon: 'star' },
      timer: timer('t', 14_000, 20_000),
      content: {
        type: 'choice',
        id: 'fave',
        layout: 'grid',
        options: [ME, ...api.others.map((p) => p.id)].map((id) => ({ id: `chain-${id}`, playerId: id, ...(id === ME ? { disabled: true } : {}) })),
      },
    }),

    // Copycat: vote for a favourite chain by its title. More than six go in a grid, as Copycat does.
    'choice-titles': () => ({
      template: 'form',
      prompt: { text: 'Favourite', icon: 'star' },
      timer: timer('t', 14_000, 20_000),
      content: { type: 'choice', id: 'fave', layout: 'grid', options: TITLES.map((label, i) => ({ id: `chain-${i}`, label })) },
    }),

    // Five of them: a list, each title on one or two lines.
    'choice-titles-5': () => ({
      template: 'form',
      prompt: { text: 'Favourite', icon: 'star' },
      timer: timer('t', 14_000, 20_000),
      content: { type: 'choice', id: 'fave', options: TITLES.slice(0, 5).map((label, i) => ({ id: `chain-${i}`, label })) },
    }),

    // A vote already made: shown, ticked, and closed.
    'choice-locked': (api) => ({
      template: 'form',
      prompt: { text: 'Vote', icon: 'sun' },
      content: {
        type: 'choice',
        id: 'voted',
        options: people(api.others.map((p) => p.id)),
        selected: [api.others[1]!.id],
        submitLabel: 'Vote',
        locked: true,
        peerPicks: { [api.others[1]!.id]: [api.others[0]!.id], [api.others[0]!.id]: [api.others[2]!.id] },
      },
    }),

    // More words than fit: the list scrolls inside itself.
    'choice-scroll': () => ({
      template: 'form',
      prompt: { text: 'Pick 3' },
      content: {
        type: 'choice',
        id: 'words',
        options: MANY_WORDS.map((w) => ({ id: w.toLowerCase(), label: w })),
        min: 3,
        max: 3,
        submitLabel: 'Done',
      },
    }),
  },

  onEvent(part, event, api) {
    const id = api.current();
    if (!id.startsWith('choice-')) return;
    if (id === 'choice-night' && part === 'done' && event.n === 'down') {
      nightLocked = true;
      api.patch('night', { locked: true });
      api.patch('done', { disabled: true });
      api.buzz('tap');
      return;
    }
    if (event.n !== 'choose') return;
    if (id === 'choice-teams') api.patch(part, { selected: event.ids });
    if (LOCK_ON_CHOOSE.has(id)) {
      api.patch(part, { selected: event.ids, locked: true });
      api.buzz('tap');
    }
  },
};

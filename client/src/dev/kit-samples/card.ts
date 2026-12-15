// Kit-demo samples for the card part. kit-demo.ts lists them after its own.
//
//   card-role     Mafia's role card: hold to read, the rest of the Mafia on it.
//                 "Next" deals the next role by patch, so every tone can be seen held.
//   card-doctor   a hold card with no players, good tone
//   card-one      a hold card with one other player
//   card-three    shown openly, three players on it
//   card-word     Sketch & Guess: the artist's word, with a timer
//   card-long     a long word
//   card-drawing  a drawing on the card
//   card-plain    the card alone: no prompt, no footer
//   card-warn     warn tone, shown openly

import type { IconId, PrivateCardPart, Tone } from '../../../../shared/controller.ts';
import type { KitDemoApi, KitSamples } from './types.ts';

interface Role {
  text: string;
  icon: IconId;
  tone: Tone;
  partners: number;
}

const ROLES: Role[] = [
  { text: 'Mafia', icon: 'skull', tone: 'bad', partners: 2 },
  { text: 'Doctor', icon: 'shield', tone: 'good', partners: 0 },
  { text: 'Detective', icon: 'eye', tone: 'warn', partners: 0 },
  { text: 'Villager', icon: 'sun', tone: 'neutral', partners: 0 },
];
let dealt = 0;

function roleCard(api: KitDemoApi, role: Role): Omit<PrivateCardPart, 'type' | 'id'> {
  return {
    title: 'You are',
    text: role.text,
    icon: role.icon,
    tone: role.tone,
    players: api.others.slice(0, role.partners).map((p) => p.id),
    reveal: 'hold',
  };
}

export const cardSamples: KitSamples = {
  samples: {
    'card-role': (api) => {
      dealt = 0;
      return {
        template: 'form',
        prompt: { text: 'Your role', icon: 'moon' },
        content: { type: 'card', id: 'role', ...roleCard(api, ROLES[0]!) },
        action: { type: 'button', id: 'next', label: 'Next', icon: 'arrow-right', variant: 'secondary' },
      };
    },
    'card-doctor': (api) => ({
      template: 'form',
      prompt: { text: 'Your role', icon: 'moon' },
      content: { type: 'card', id: 'role', ...roleCard(api, ROLES[1]!) },
      action: { type: 'button', id: 'ok', label: 'Got it', icon: 'check' },
    }),
    'card-one': (api) => ({
      template: 'form',
      prompt: { text: 'Your role', icon: 'moon' },
      content: { type: 'card', id: 'role', ...roleCard(api, { ...ROLES[0]!, partners: 1 }) },
      action: { type: 'button', id: 'ok', label: 'Got it', icon: 'check' },
    }),
    'card-three': (api) => ({
      template: 'form',
      prompt: { text: 'Mafia', icon: 'moon' },
      content: {
        type: 'card',
        id: 'team',
        title: 'You are',
        text: 'Mafia',
        icon: 'skull',
        tone: 'bad',
        players: api.others.map((p) => p.id),
      },
      action: { type: 'button', id: 'ok', label: 'Got it', icon: 'check' },
    }),
    'card-word': () => ({
      template: 'form',
      prompt: { text: 'Draw', icon: 'pencil' },
      timer: { type: 'timer', id: 't', endsAt: Date.now() + 9_000, durationMs: 12_000 },
      content: { type: 'card', id: 'word', title: 'Your word', text: 'Pineapple', icon: 'pencil' },
      action: { type: 'button', id: 'go', label: 'Draw', icon: 'go' },
    }),
    'card-long': () => ({
      template: 'form',
      prompt: { text: 'Draw', icon: 'pencil' },
      content: { type: 'card', id: 'word', title: 'Your word', text: 'Hot air balloon', icon: 'pencil', reveal: 'hold' },
      action: { type: 'button', id: 'go', label: 'Draw', icon: 'go' },
    }),
    'card-drawing': (api) => ({
      template: 'form',
      prompt: { text: 'Describe', icon: 'eye' },
      content: { type: 'card', id: 'art', title: 'Your card', icon: 'pencil', drawing: api.doodle },
      action: { type: 'button', id: 'ok', label: 'Got it', icon: 'check' },
    }),
    'card-plain': () => ({
      template: 'form',
      content: { type: 'card', id: 'role', title: 'You are', text: 'Villager', icon: 'sun', reveal: 'hold' },
    }),
    'card-warn': () => ({
      template: 'form',
      prompt: { text: 'Result', icon: 'eye' },
      content: { type: 'card', id: 'seen', title: 'Jo is', text: 'Mafia', icon: 'eye', tone: 'warn' },
      action: { type: 'button', id: 'ok', label: 'Done', icon: 'check' },
    }),
  },
  onEvent(part, event, api) {
    // "Next" deals the next role onto the same card, as a patch, so the card stays covered.
    if (api.current() === 'card-role' && part === 'next' && event.n === 'down') {
      dealt = (dealt + 1) % ROLES.length;
      const role = roleCard(api, ROLES[dealt]!);
      api.patch('role', { ...role, players: role.players && role.players.length > 0 ? role.players : null });
    }
  },
};

// The six rooms, easiest first, as plain data. Each has three locks in a row;
// the last is the way out. tests/games/escape-crew-rooms.test.ts checks every
// lock: its clues allow exactly its answer, every clue is needed, no hand a
// player can hold leaves fewer than six codes, and the same holds for every
// crew's draw of it.
//
// Each lock here is an example. Every crew plays its own draw (puzzle.ts,
// drawLock): the same kind, keys and clue pattern, with its own code and its
// own frames, board or wheel. Frames and wheels hold every key; a board holds
// symbols that are not keys.

import type { Room } from './puzzle.ts';

export const ROOMS: readonly Room[] = [
  {
    id: 'tea-room',
    name: 'Tea Room',
    minutes: 4,
    look: { wall: 'stripes', window: 'day' },
    locks: [
      {
        kind: 'order',
        thing: 'chest',
        name: 'Tin',
        keys: ['moon', 'sun', 'star', 'heart', 'crown', 'eye'],
        answer: ['sun', 'heart', 'moon'],
        clues: [
          { k: 'notAt', s: 'sun', i: 2 },
          { k: 'notAt', s: 'moon', i: 1 },
          { k: 'ends', s: 'sun' },
          { k: 'has', s: 'heart' },
        ],
      },
      {
        kind: 'code',
        thing: 'cabinet',
        name: 'Cupboard',
        keys: ['moon', 'star', 'heart', 'eye', 'sun', 'crown', 'shield'],
        message: ['bolt', 'fire', 'ghost', 'skull'],
        answer: ['star', 'eye', 'moon', 'heart'],
        clues: [
          { k: 'pair', from: 'bolt', to: 'star' },
          { k: 'pair', from: 'fire', to: 'eye' },
          { k: 'pair', from: 'ghost', to: 'moon' },
          { k: 'pair', from: 'skull', to: 'heart' },
        ],
      },
      {
        kind: 'order',
        thing: 'door',
        name: 'Door',
        keys: ['moon', 'star', 'heart', 'skull', 'bolt', 'shield'],
        answer: ['bolt', 'star', 'skull'],
        clues: [
          { k: 'notAt', s: 'bolt', i: 2 },
          { k: 'notAt', s: 'star', i: 2 },
          { k: 'ends', s: 'bolt' },
          { k: 'has', s: 'skull' },
        ],
      },
    ],
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    minutes: 4,
    look: { wall: 'tiles', window: 'day' },
    locks: [
      {
        kind: 'order',
        thing: 'crate',
        name: 'Seeds',
        keys: ['sun', 'fire', 'heart', 'shield', 'ghost', 'crown', 'bolt'],
        frames: ['ghost', 'shield', 'fire', 'sun', 'bolt', 'heart', 'crown'],
        answer: ['fire', 'crown', 'shield', 'ghost'],
        clues: [
          { k: 'at', s: 'fire', i: 0 },
          { k: 'frame', f: 1, i: 2 },
          { k: 'ends', s: 'ghost' },
          { k: 'beside', a: 'fire', b: 'crown' },
        ],
      },
      {
        kind: 'dial',
        thing: 'clock',
        name: 'Sundial',
        keys: ['sun', 'moon', 'star', 'eye', 'bolt', 'heart'],
        wheel: ['sun', 'moon', 'star', 'eye', 'bolt', 'heart'],
        answer: ['bolt', 'moon', 'eye'],
        clues: [
          { k: 'start', s: 'star' },
          { k: 'turn', n: 1, by: 2 },
          { k: 'turn', n: 2, by: 3 },
          { k: 'turn', n: 3, by: 2 },
        ],
      },
      {
        kind: 'code',
        thing: 'door',
        name: 'Gate',
        keys: ['heart', 'skull', 'sun', 'ghost', 'fire', 'crown', 'shield'],
        message: ['moon', 'eye', 'bomb', 'star'],
        answer: ['skull', 'fire', 'sun', 'ghost'],
        clues: [
          { k: 'pair', from: 'moon', to: 'skull' },
          { k: 'pair', from: 'eye', to: 'fire' },
          { k: 'pair', from: 'bomb', to: 'sun' },
          { k: 'pair', from: 'star', to: 'ghost' },
        ],
      },
    ],
  },
  {
    id: 'clock-shop',
    name: 'Clock Shop',
    minutes: 5,
    look: { wall: 'panels', window: 'none' },
    locks: [
      {
        kind: 'dial',
        thing: 'clock',
        name: 'Clock',
        keys: ['moon', 'sun', 'star', 'heart', 'crown', 'skull', 'bolt', 'fire'],
        wheel: ['moon', 'sun', 'star', 'heart', 'crown', 'skull', 'bolt', 'fire'],
        answer: ['fire', 'star', 'bolt'],
        clues: [
          { k: 'start', s: 'crown' },
          { k: 'turn', n: 1, by: 3 },
          { k: 'turn', n: 2, by: 3 },
          { k: 'turn', n: 3, by: 4 },
        ],
      },
      {
        kind: 'order',
        thing: 'cabinet',
        name: 'Drawer',
        keys: ['eye', 'ghost', 'bomb', 'shield', 'star', 'moon', 'sun'],
        answer: ['ghost', 'sun', 'eye', 'bomb'],
        clues: [
          { k: 'at', s: 'sun', i: 1 },
          { k: 'notAt', s: 'ghost', i: 3 },
          { k: 'ends', s: 'bomb' },
          { k: 'beside', a: 'eye', b: 'bomb' },
        ],
      },
      {
        kind: 'code',
        thing: 'door',
        name: 'Door',
        keys: ['ghost', 'eye', 'bomb', 'moon', 'shield', 'star', 'sun'],
        message: ['heart', 'crown', 'skull', 'fire'],
        answer: ['eye', 'moon', 'ghost', 'bomb'],
        clues: [
          { k: 'pair', from: 'crown', to: 'moon' },
          { k: 'pair', from: 'skull', to: 'ghost' },
          { k: 'notAt', s: 'eye', i: 3 },
          { k: 'beside', a: 'ghost', b: 'bomb' },
        ],
      },
    ],
  },
  {
    id: 'ships-cabin',
    name: "Ship's Cabin",
    minutes: 5,
    look: { wall: 'planks', window: 'sea' },
    locks: [
      {
        kind: 'code',
        thing: 'chest',
        name: 'Chest',
        keys: ['bolt', 'sun', 'ghost', 'moon', 'star', 'fire', 'skull'],
        message: ['heart', 'crown', 'eye', 'shield'],
        answer: ['bolt', 'sun', 'ghost', 'moon'],
        clues: [
          { k: 'pair', from: 'heart', to: 'bolt' },
          { k: 'pair', from: 'eye', to: 'ghost' },
          { k: 'ends', s: 'moon' },
          { k: 'beside', a: 'bolt', b: 'sun' },
        ],
      },
      {
        kind: 'dial',
        thing: 'clock',
        name: 'Compass',
        keys: ['eye', 'bomb', 'crown', 'heart', 'fire', 'ghost', 'skull', 'shield'],
        wheel: ['eye', 'bomb', 'crown', 'heart', 'fire', 'ghost', 'skull', 'shield'],
        answer: ['skull', 'bomb', 'ghost', 'shield'],
        clues: [
          { k: 'start', s: 'heart' },
          { k: 'turn', n: 1, by: 3 },
          { k: 'turn', n: 2, by: 3 },
          { k: 'turn', n: 3, by: 4 },
          { k: 'turn', n: 4, by: 2 },
        ],
      },
      {
        kind: 'order',
        thing: 'door',
        name: 'Hatch',
        keys: ['heart', 'bolt', 'fire', 'skull', 'moon', 'crown', 'star', 'shield'],
        answer: ['skull', 'heart', 'moon', 'bolt'],
        clues: [
          { k: 'at', s: 'heart', i: 1 },
          { k: 'notAt', s: 'moon', i: 3 },
          { k: 'ends', s: 'skull' },
          { k: 'beside', a: 'moon', b: 'bolt' },
        ],
      },
    ],
  },
  {
    id: 'observatory',
    name: 'Observatory',
    minutes: 6,
    look: { wall: 'dots', window: 'night' },
    locks: [
      {
        kind: 'order',
        thing: 'cabinet',
        name: 'Chart',
        keys: ['star', 'moon', 'sun', 'eye', 'bolt', 'heart', 'ghost', 'crown'],
        frames: ['sun', 'eye', 'moon', 'star', 'crown', 'bolt', 'ghost', 'heart'],
        answer: ['moon', 'bolt', 'star', 'heart'],
        clues: [
          { k: 'frame', f: 2, i: 0 },
          { k: 'frame', f: 5, i: 1 },
          { k: 'notAt', s: 'star', i: 3 },
          { k: 'beside', a: 'star', b: 'heart' },
        ],
      },
      {
        kind: 'dial',
        thing: 'safe',
        name: 'Telescope',
        keys: ['moon', 'star', 'sun', 'fire', 'shield', 'eye', 'crown', 'bomb'],
        wheel: ['moon', 'star', 'sun', 'fire', 'shield', 'eye', 'crown', 'bomb'],
        answer: ['star', 'fire', 'bomb', 'sun'],
        clues: [
          { k: 'start', s: 'eye' },
          { k: 'turn', n: 1, by: 4 },
          { k: 'turn', n: 2, by: 2 },
          { k: 'turn', n: 3, by: 4 },
          { k: 'turn', n: 4, by: 3 },
        ],
      },
      {
        kind: 'code',
        thing: 'door',
        name: 'Dome',
        keys: ['ghost', 'crown', 'skull', 'heart', 'bolt', 'fire', 'shield', 'sun'],
        message: ['moon', 'star', 'eye', 'bomb'],
        answer: ['crown', 'bolt', 'ghost', 'fire'],
        clues: [
          { k: 'pair', from: 'moon', to: 'crown' },
          { k: 'pair', from: 'eye', to: 'ghost' },
          { k: 'beside', a: 'crown', b: 'bolt' },
          { k: 'has', s: 'fire' },
        ],
      },
    ],
  },
  {
    id: 'toy-workshop',
    name: 'Toy Workshop',
    minutes: 6,
    look: { wall: 'bricks', window: 'none' },
    locks: [
      {
        kind: 'dial',
        thing: 'safe',
        name: 'Music box',
        keys: ['heart', 'ghost', 'sun', 'skull', 'star', 'bolt', 'crown', 'shield'],
        wheel: ['heart', 'ghost', 'sun', 'skull', 'star', 'bolt', 'crown', 'shield'],
        answer: ['bolt', 'crown', 'ghost', 'skull'],
        clues: [
          { k: 'start', s: 'sun' },
          { k: 'turn', n: 1, by: 3 },
          { k: 'turn', n: 2, by: 1 },
          { k: 'turn', n: 3, by: 3 },
          { k: 'turn', n: 4, by: 2 },
        ],
      },
      {
        kind: 'order',
        thing: 'chest',
        name: 'Toy chest',
        keys: ['ghost', 'bomb', 'heart', 'sun', 'crown', 'eye', 'skull', 'fire'],
        answer: ['eye', 'heart', 'fire', 'ghost'],
        clues: [
          { k: 'at', s: 'fire', i: 2 },
          { k: 'notAt', s: 'heart', i: 0 },
          { k: 'ends', s: 'ghost' },
          { k: 'beside', a: 'eye', b: 'heart' },
        ],
      },
      {
        kind: 'code',
        thing: 'door',
        name: 'Door',
        keys: ['star', 'moon', 'shield', 'bolt', 'skull', 'sun', 'heart', 'bomb'],
        message: ['crown', 'eye', 'fire', 'ghost'],
        answer: ['moon', 'bolt', 'skull', 'star'],
        clues: [
          { k: 'pair', from: 'eye', to: 'bolt' },
          { k: 'pair', from: 'fire', to: 'skull' },
          { k: 'notAt', s: 'star', i: 0 },
          { k: 'beside', a: 'moon', b: 'bolt' },
        ],
      },
    ],
  },
];

// The six rooms, easiest first, as plain data. Each has three locks in a row;
// the last is the way out. A lock here is a plan: its kind, its keys, how long
// its code is and which family of clue patterns it draws from. Every crew plays
// its own draw of every lock (puzzle.ts, drawLock), so no crew's code, panel or
// clues say anything about another's. tests/games/escape-crew-rooms.test.ts
// checks every family and many draws of every lock: one code from all the
// clues, every clue needed, and six codes or more for any hand a player can
// hold, whatever else they know.

import type { Room } from './puzzle.ts';

export const ROOMS: readonly Room[] = [
  {
    id: 'tea-room',
    name: 'Tea Room',
    minutes: 4,
    look: { wall: 'stripes', window: 'day' },
    locks: [
      { kind: 'order', thing: 'chest', name: 'Tin', keys: ['moon', 'sun', 'star', 'heart', 'crown', 'eye'], len: 3, clues: 'logic' },
      { kind: 'code', thing: 'cabinet', name: 'Cupboard', keys: ['moon', 'star', 'heart', 'eye', 'sun', 'crown', 'shield'], len: 4, clues: 'pairs' },
      { kind: 'order', thing: 'door', name: 'Door', keys: ['moon', 'star', 'heart', 'skull', 'bolt', 'shield'], len: 3, clues: 'logic' },
    ],
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    minutes: 4,
    look: { wall: 'tiles', window: 'day' },
    locks: [
      { kind: 'order', thing: 'crate', name: 'Seeds', keys: ['sun', 'fire', 'heart', 'shield', 'ghost', 'crown', 'bolt'], len: 4, clues: 'places', frames: true },
      { kind: 'dial', thing: 'clock', name: 'Sundial', keys: ['sun', 'moon', 'star', 'eye', 'bolt', 'heart'], len: 3, clues: 'dial' },
      { kind: 'code', thing: 'door', name: 'Gate', keys: ['heart', 'skull', 'sun', 'ghost', 'fire', 'crown', 'shield'], len: 4, clues: 'pairs' },
    ],
  },
  {
    id: 'clock-shop',
    name: 'Clock Shop',
    minutes: 5,
    look: { wall: 'panels', window: 'none' },
    locks: [
      { kind: 'dial', thing: 'clock', name: 'Clock', keys: ['moon', 'sun', 'star', 'heart', 'crown', 'skull', 'bolt', 'fire'], len: 3, clues: 'dial' },
      { kind: 'order', thing: 'cabinet', name: 'Drawer', keys: ['eye', 'ghost', 'bomb', 'shield', 'star', 'moon', 'sun'], len: 4, clues: 'places' },
      { kind: 'code', thing: 'door', name: 'Door', keys: ['ghost', 'eye', 'bomb', 'moon', 'shield', 'star', 'sun'], len: 4, clues: 'places' },
    ],
  },
  {
    id: 'ships-cabin',
    name: "Ship's Cabin",
    minutes: 5,
    look: { wall: 'planks', window: 'sea' },
    locks: [
      { kind: 'code', thing: 'chest', name: 'Chest', keys: ['bolt', 'sun', 'ghost', 'moon', 'star', 'fire', 'skull'], len: 4, clues: 'places' },
      { kind: 'dial', thing: 'clock', name: 'Compass', keys: ['eye', 'bomb', 'crown', 'heart', 'fire', 'ghost', 'skull', 'shield'], len: 4, clues: 'dial' },
      { kind: 'order', thing: 'door', name: 'Hatch', keys: ['heart', 'bolt', 'fire', 'skull', 'moon', 'crown', 'star', 'shield'], len: 4, clues: 'places' },
    ],
  },
  {
    id: 'observatory',
    name: 'Observatory',
    minutes: 6,
    look: { wall: 'dots', window: 'night' },
    locks: [
      { kind: 'order', thing: 'cabinet', name: 'Chart', keys: ['star', 'moon', 'sun', 'eye', 'bolt', 'heart', 'ghost', 'crown'], len: 4, clues: 'places', frames: true },
      { kind: 'dial', thing: 'safe', name: 'Telescope', keys: ['moon', 'star', 'sun', 'fire', 'shield', 'eye', 'crown', 'bomb'], len: 4, clues: 'dial' },
      { kind: 'code', thing: 'door', name: 'Dome', keys: ['ghost', 'crown', 'skull', 'heart', 'bolt', 'fire', 'shield', 'sun'], len: 4, clues: 'places' },
    ],
  },
  {
    id: 'toy-workshop',
    name: 'Toy Workshop',
    minutes: 6,
    look: { wall: 'bricks', window: 'none' },
    locks: [
      { kind: 'dial', thing: 'safe', name: 'Music box', keys: ['heart', 'ghost', 'sun', 'skull', 'star', 'bolt', 'crown', 'shield'], len: 4, clues: 'dial' },
      { kind: 'order', thing: 'chest', name: 'Toy chest', keys: ['ghost', 'bomb', 'heart', 'sun', 'crown', 'eye', 'skull', 'fire'], len: 4, clues: 'places' },
      { kind: 'code', thing: 'door', name: 'Door', keys: ['star', 'moon', 'shield', 'bolt', 'skull', 'sun', 'heart', 'bomb'], len: 4, clues: 'places' },
    ],
  },
];

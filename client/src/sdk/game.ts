// Defining a game, checking its manifest, resolving the host's options, the
// library registry, and the saved checkpoint (PLAN 3.1, 3.5).

import { PART_TYPES } from '../../../shared/controller.ts';
import { MAX_PLAYERS } from '../../../shared/limits.ts';
import { STORAGE_KEYS, isRoomCode } from '../../../shared/protocol.ts';
import type { RoomCode } from '../../../shared/protocol.ts';
import type {
  AnyGameDefinition,
  Availability,
  GameDefinition,
  GameEntry,
  GameManifest,
  GameOption,
  GameOptions,
  GameRegistry,
  OptionValue,
  PerPlayerCount,
  SavedCheckpoint,
} from './types.ts';

// ---------------------------------------------------------------------------
// defineGame
// ---------------------------------------------------------------------------

/**
 * The SDK games are written against. Version 1 is frozen (PLAN 9.2): it only
 * grows, by optional additions, and nothing in it is removed or changes meaning.
 * tests/sdk/surface.test.ts lists the frozen surface; docs/game-builder-guide.md
 * explains it.
 */
export const SDK_VERSION = 1;

/** Longest list of how-to-play bullets (PLAN 3.1). */
export const MAX_HOW_TO = 3;

/** Problems with a manifest, as short messages; empty when it is fine. */
export function manifestProblems(manifest: GameManifest): string[] {
  const problems: string[] = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(manifest.id)) problems.push(`id "${manifest.id}" must be lowercase letters, digits and dashes`);
  if (!manifest.name.trim()) problems.push('name is empty');
  if (!Number.isInteger(manifest.minPlayers) || manifest.minPlayers < 0) problems.push('minPlayers must be a whole number, 0 or more');
  if (!Number.isInteger(manifest.maxPlayers) || manifest.maxPlayers > MAX_PLAYERS) problems.push(`maxPlayers must be a whole number up to ${MAX_PLAYERS}`);
  if (manifest.minPlayers > manifest.maxPlayers) problems.push('minPlayers is more than maxPlayers');
  if (manifest.howTo.length > MAX_HOW_TO) problems.push(`howTo has more than ${MAX_HOW_TO} bullets`);
  for (const part of manifest.parts) {
    if (!(PART_TYPES as readonly string[]).includes(part)) problems.push(`unknown controller part "${part}"`);
  }
  const ids = new Set<string>();
  for (const option of manifest.options ?? []) {
    if (ids.has(option.id)) problems.push(`option id "${option.id}" is used twice`);
    ids.add(option.id);
    if (option.type === 'choice') {
      if (option.choices.length === 0) problems.push(`option "${option.id}" has no choices`);
      else if (!option.choices.some((c) => c.id === option.default)) problems.push(`option "${option.id}" defaults to a choice it does not have`);
    }
    if (option.type === 'stepper' && option.step !== undefined && !(option.step > 0)) problems.push(`option "${option.id}" has a step that is not positive`);
  }
  return problems;
}

/**
 * Declares a game. The default export of a game's host.ts:
 *
 *   export default defineGame({
 *     manifest,
 *     create(ctx, resume) {
 *       ctx.controller.set('all', { template: 'tap', zone: { type: 'tap', id: 'flap' } });
 *       return { update(dt) { … }, render(g) { … }, destroy() {} };
 *     },
 *   });
 *
 * The type parameter is the shape of the game's checkpoint.
 */
export function defineGame<C = unknown>(definition: GameDefinition<C>): GameDefinition<C> {
  const problems = manifestProblems(definition.manifest);
  if (problems.length > 0) throw new Error(`Game "${definition.manifest.id}": ${problems.join('; ')}`);
  return definition;
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

function perCount(value: PerPlayerCount, playerCount: number): number {
  return typeof value === 'function' ? value(playerCount) : value;
}

/** A stepper's range and default for a given number of players. */
export function stepperRange(option: Extract<GameOption, { type: 'stepper' }>, playerCount: number): { min: number; max: number; step: number; value: number } {
  const min = perCount(option.min, playerCount);
  const max = Math.max(min, perCount(option.max, playerCount));
  const step = option.step ?? 1;
  const value = Math.min(max, Math.max(min, perCount(option.default, playerCount)));
  return { min, max, step, value };
}

function resolveOne(option: GameOption, chosen: OptionValue | undefined, playerCount: number): OptionValue {
  switch (option.type) {
    case 'toggle':
      return typeof chosen === 'boolean' ? chosen : option.default;
    case 'stepper': {
      const range = stepperRange(option, playerCount);
      if (typeof chosen !== 'number' || !Number.isFinite(chosen)) return range.value;
      const snapped = range.min + Math.round((chosen - range.min) / range.step) * range.step;
      return Math.min(range.max, Math.max(range.min, snapped));
    }
    case 'choice':
      return typeof chosen === 'string' && option.choices.some((c) => c.id === chosen) ? chosen : option.default;
  }
}

/**
 * The value of every option of a game: what the host chose where that is valid
 * for this many players, the default otherwise. Unknown keys are dropped.
 */
export function resolveOptions(manifest: GameManifest, playerCount: number, chosen: Readonly<GameOptions> = {}): GameOptions {
  const out: GameOptions = {};
  for (const option of manifest.options ?? []) out[option.id] = resolveOne(option, chosen[option.id], playerCount);
  return out;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/** Whether a game can start with this many players. */
export function availability(manifest: GameManifest, playerCount: number): Availability {
  if (playerCount < manifest.minPlayers) return { ok: false, reason: 'too-few', needed: manifest.minPlayers };
  if (playerCount > manifest.maxPlayers) return { ok: false, reason: 'too-many', needed: manifest.maxPlayers };
  return { ok: true };
}

/**
 * Builds the library from its entries, in the order given.
 *
 *   export const games = createRegistry([
 *     { manifest: timer, load: () => import('./timer/host.ts') },
 *   ]);
 */
export function createRegistry(entries: readonly GameEntry[]): GameRegistry {
  const byId = new Map<string, GameEntry>();
  for (const entry of entries) {
    const problems = manifestProblems(entry.manifest);
    if (problems.length > 0) throw new Error(`Game "${entry.manifest.id}": ${problems.join('; ')}`);
    if (byId.has(entry.manifest.id)) throw new Error(`Game id "${entry.manifest.id}" is registered twice`);
    byId.set(entry.manifest.id, entry);
  }
  const list = [...entries];
  const loaded = new Map<string, Promise<AnyGameDefinition>>();
  return {
    list: () => list,
    get: (id) => byId.get(id),
    load(id) {
      const entry = byId.get(id);
      if (!entry) return Promise.reject(new Error(`No game "${id}" in the library`));
      let promise = loaded.get(id);
      if (!promise) {
        promise = entry.load().then((module) => {
          const definition = module.default;
          if (definition.manifest.id !== id) throw new Error(`Game "${id}" loaded a module for "${definition.manifest.id}"`);
          return definition;
        });
        // A failed fetch (offline for a moment) can be tried again.
        promise.catch(() => loaded.delete(id));
        loaded.set(id, promise);
      }
      return promise;
    },
    availability(id, playerCount) {
      const entry = byId.get(id);
      if (!entry) throw new Error(`No game "${id}" in the library`);
      return availability(entry.manifest, playerCount);
    },
  };
}

// ---------------------------------------------------------------------------
// Checkpoint storage
// ---------------------------------------------------------------------------

/** The part of Web Storage used here (the same shape the net layer uses). */
export interface CheckpointStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): CheckpointStorage | null {
  try {
    return (globalThis as { localStorage?: CheckpointStorage }).localStorage ?? null;
  } catch {
    return null; // blocked by the browser's privacy settings
  }
}

function isSavedCheckpoint(value: unknown): value is SavedCheckpoint {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.v === 1 &&
    isRoomCode(v.code) &&
    typeof v.gameId === 'string' &&
    typeof v.options === 'object' &&
    v.options !== null &&
    Array.isArray(v.players) &&
    v.players.every((id) => typeof id === 'string') &&
    typeof v.savedAt === 'number'
  );
}

/**
 * The running game's resume point, in the host browser's local storage
 * (PLAN 3.5). There is one at most: it names the room it belongs to, and a
 * checkpoint for any other room is thrown away when read.
 *
 * Where storage is missing, blocked or full it falls back to memory, which
 * survives a dropped connection but not a page refresh.
 */
export class CheckpointStore {
  private readonly storage: CheckpointStorage | null;
  private memory: string | null = null;

  constructor(storage: CheckpointStorage | null | undefined = defaultStorage()) {
    this.storage = storage ?? null;
  }

  /**
   * The checkpoint saved for this room, or null. Anything else found there (a
   * different room, or data that does not parse) is removed.
   */
  load(code: RoomCode): SavedCheckpoint | null {
    const raw = this.read();
    if (raw === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!isSavedCheckpoint(parsed) || parsed.code !== code) {
      this.clear();
      return null;
    }
    return parsed;
  }

  /** Saves the checkpoint. Throws if it is not plain JSON data. Returns false when it only fit in memory. */
  save(checkpoint: SavedCheckpoint): boolean {
    const raw = JSON.stringify(checkpoint);
    this.memory = raw;
    if (!this.storage) return false;
    try {
      this.storage.setItem(STORAGE_KEYS.checkpoint, raw);
      return true;
    } catch {
      return false; // full or blocked: memory still has it
    }
  }

  /** Forgets the checkpoint: the game ended, was quit, or its room is gone. */
  clear(): void {
    this.memory = null;
    try {
      this.storage?.removeItem(STORAGE_KEYS.checkpoint);
    } catch {
      // nothing to remove from
    }
  }

  private read(): string | null {
    try {
      const raw = this.storage?.getItem(STORAGE_KEYS.checkpoint);
      if (typeof raw === 'string') return raw;
    } catch {
      // blocked: fall through to memory
    }
    return this.memory;
  }
}

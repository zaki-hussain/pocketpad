// Room state and its rules (PLAN 2.4). No sockets and no timers in here: the hub
// (hub.ts) owns connections and calls these methods, which makes every rule
// testable without a network.

import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { cleanAvatarPatch, isAvatarSpec, randomAvatar } from '../shared/avatar.ts';
import type { AvatarSpec } from '../shared/avatar.ts';
import { HOST_ABSENCE_TIMEOUT_MS, MAX_PLAYERS, ROOM_CODE_LENGTH } from '../shared/limits.ts';
import { firstFreeColor } from '../shared/palette.ts';
import type { ColorId } from '../shared/palette.ts';
import { ROOM_PHASES, cleanName, isRoomCode, isValidName, sameName } from '../shared/protocol.ts';
import type { ErrorCode, GameRef, PlayerId, PlayerPublic, RoomCode, RoomPhase, RoomSnapshot } from '../shared/protocol.ts';
import { DEFAULT_THEME, isThemeId } from '../shared/theme.ts';
import type { ThemeId } from '../shared/theme.ts';

/** Rooms one server will hold at once. Creating more is refused until some close. */
export const MAX_ROOMS = 1000;

/** Longest game id / name the host may put in a snapshot. */
const GAME_REF_MAX = 64;
/** Largest single score change, to keep totals sane whatever a host sends. */
const SCORE_DELTA_MAX = 1_000_000;

/** A player slot. Everything in PlayerPublic plus what only the server and that phone know. */
export interface PlayerRecord extends PlayerPublic {
  /** The secret that proves ownership. */
  token: string;
  /** Highest numbered command applied for this player (see AckMessage in protocol.ts). */
  seq: number;
  /** The nonce of the join that last took this slot, so a repeat of that join finds it again. */
  nonce?: string;
}

/** A join nonce worth remembering: a string of sensible length. */
function cleanNonce(value: unknown): string | undefined {
  return typeof value === 'string' && value.length >= 8 && value.length <= 64 ? value : undefined;
}

export type JoinResult =
  | { kind: 'joined'; player: PlayerRecord; rejoined: boolean }
  /** A disconnected player has this name: the phone should ask "Rejoin as <name>?". */
  | { kind: 'reclaim-offer'; name: string }
  | { kind: 'error'; code: ErrorCode };

export interface UpdateResult {
  changed: boolean;
  /** One entry per field that was refused; the other fields still applied. */
  errors: ErrorCode[];
}

function newToken(): string {
  return randomBytes(18).toString('base64url');
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function isGameRef(value: unknown): value is GameRef {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    v.id.length >= 1 &&
    v.id.length <= GAME_REF_MAX &&
    v.name.length <= GAME_REF_MAX
  );
}

export class Room {
  readonly code: RoomCode;
  readonly hostToken: string;
  phase: RoomPhase = 'lobby';
  game: GameRef | null = null;
  goAt: number | null = null;
  paused = false;
  locked = false;
  theme: ThemeId;
  hostConnected = false;
  /** Highest numbered command applied for the host (see AckMessage in protocol.ts). */
  hostSeq = 0;
  /** When the host was last seen leaving; null while the host is connected. */
  hostGoneAt: number | null;
  /** In join order. */
  players: PlayerRecord[] = [];
  private nextJoinOrder = 0;

  constructor(code: RoomCode, theme: ThemeId, now: number, hostToken: string = newToken()) {
    this.code = code;
    this.theme = theme;
    this.hostToken = hostToken;
    this.hostGoneAt = now;
  }

  // --- reading ---------------------------------------------------------------

  snapshot(now: number): RoomSnapshot {
    return {
      code: this.code,
      phase: this.phase,
      game: this.game,
      goAt: this.goAt,
      paused: this.paused,
      locked: this.locked,
      theme: this.theme,
      hostConnected: this.hostConnected,
      players: this.players.map(({ token: _token, seq: _seq, nonce: _nonce, ...publicFields }) => publicFields),
      now,
    };
  }

  player(id: PlayerId): PlayerRecord | undefined {
    return this.players.find((p) => p.id === id);
  }

  checkHostToken(token: unknown): boolean {
    return typeof token === 'string' && sameSecret(token, this.hostToken);
  }

  /** How long until this room is cleaned up for having no host; null while the host is here. */
  msUntilExpiry(now: number): number | null {
    if (this.hostGoneAt === null) return null;
    return Math.max(0, this.hostGoneAt + HOST_ABSENCE_TIMEOUT_MS - now);
  }

  private takenColors(except?: PlayerId): Set<ColorId> {
    return new Set(this.players.filter((p) => p.id !== except).map((p) => p.avatar.color));
  }

  // --- host ------------------------------------------------------------------

  hostArrived(): void {
    this.hostConnected = true;
    this.hostGoneAt = null;
  }

  hostLeft(now: number): void {
    this.hostConnected = false;
    this.hostGoneAt = now;
  }

  /** Removes a player for good (kick or leave): the token dies and the colour is freed. */
  remove(id: PlayerId): boolean {
    const index = this.players.findIndex((p) => p.id === id);
    if (index === -1) return false;
    this.players.splice(index, 1);
    return true;
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setTheme(theme: unknown): boolean {
    if (!isThemeId(theme)) return false;
    this.theme = theme;
    return true;
  }

  /** Moves to a phase. Clears every Ready flag and un-pauses; the lobby also clears spectating. */
  setPhase(phase: unknown, game: unknown, goAt: unknown): boolean {
    if (typeof phase !== 'string' || !(ROOM_PHASES as readonly string[]).includes(phase)) return false;
    if (game !== null && !isGameRef(game)) return false;
    if (goAt !== null && !(typeof goAt === 'number' && Number.isFinite(goAt))) return false;
    this.phase = phase as RoomPhase;
    this.game = this.phase === 'lobby' || game === null ? null : { id: game.id, name: game.name };
    this.goAt = this.phase === 'countdown' ? (goAt as number | null) : null;
    this.paused = false;
    for (const p of this.players) {
      p.ready = false;
      if (this.phase === 'lobby') p.spectating = false;
    }
    return true;
  }

  /** Adds to the session leaderboard. Unknown players and malformed entries are skipped. */
  addScores(deltas: unknown): boolean {
    if (!Array.isArray(deltas)) return false;
    let changed = false;
    for (const delta of deltas.slice(0, MAX_PLAYERS * 4)) {
      if (typeof delta !== 'object' || delta === null) continue;
      const { playerId, points, win } = delta as Record<string, unknown>;
      const player = typeof playerId === 'string' ? this.player(playerId) : undefined;
      if (!player || typeof points !== 'number' || !Number.isFinite(points)) continue;
      player.score += Math.max(-SCORE_DELTA_MAX, Math.min(SCORE_DELTA_MAX, Math.round(points)));
      if (win === true) player.wins += 1;
      changed = true;
    }
    return changed;
  }

  // --- players ---------------------------------------------------------------

  /**
   * A phone asking to come in by name. An existing disconnected player with the
   * same name is offered back (or taken over when `reclaim` is set), which is
   * allowed even when the room is locked or full, since no new slot is used.
   *
   * `rawNonce` identifies this join attempt. The same join arriving again means
   * the phone never got its welcome, so it is given the slot the first attempt
   * took, whether or not the server has noticed that the first connection died.
   */
  join(rawName: unknown, avatarPatch: unknown, reclaim: boolean, random: () => number = Math.random, rawNonce?: unknown): JoinResult {
    if (typeof rawName !== 'string') return { kind: 'error', code: 'name-invalid' };
    const name = cleanName(rawName);
    if (!isValidName(name)) return { kind: 'error', code: 'name-invalid' };

    const nonce = cleanNonce(rawNonce);
    const sameAttempt = nonce === undefined ? undefined : this.players.find((p) => p.nonce === nonce);
    if (sameAttempt) {
      this.attach(sameAttempt);
      return { kind: 'joined', player: sameAttempt, rejoined: reclaim };
    }

    const namesake = this.players.find((p) => sameName(p.name, name));
    if (namesake) {
      if (namesake.connected) return { kind: 'error', code: 'name-taken' };
      if (!reclaim) return { kind: 'reclaim-offer', name: namesake.name };
      if (nonce !== undefined) namesake.nonce = nonce;
      this.attach(namesake);
      return { kind: 'joined', player: namesake, rejoined: true };
    }

    if (this.locked) return { kind: 'error', code: 'room-locked' };
    if (this.players.length >= MAX_PLAYERS) return { kind: 'error', code: 'room-full' };

    const patch = cleanAvatarPatch(avatarPatch);
    const taken = this.takenColors();
    const color = patch.color !== undefined && !taken.has(patch.color) ? patch.color : firstFreeColor(taken);
    if (color === null) return { kind: 'error', code: 'room-full' };

    const joinOrder = this.nextJoinOrder++;
    const player: PlayerRecord = {
      id: `p${joinOrder.toString(36)}`,
      token: newToken(),
      seq: 0,
      name,
      avatar: { ...randomAvatar(color, random), ...patch, color },
      connected: false,
      session: 0,
      score: 0,
      wins: 0,
      joinOrder,
      ready: false,
      // Arriving mid-game: watch this one, play the next.
      spectating: this.phase !== 'lobby',
    };
    if (nonce !== undefined) player.nonce = nonce;
    this.players.push(player);
    this.attach(player);
    return { kind: 'joined', player, rejoined: false };
  }

  /** A phone coming back with its saved id and token. */
  rejoin(playerId: unknown, token: unknown): PlayerRecord | null {
    if (typeof playerId !== 'string' || typeof token !== 'string') return null;
    const player = this.player(playerId);
    if (!player || !sameSecret(token, player.token)) return null;
    this.attach(player);
    return player;
  }

  private attach(player: PlayerRecord): void {
    player.connected = true;
    player.session += 1;
  }

  disconnect(id: PlayerId): boolean {
    const player = this.player(id);
    if (!player || !player.connected) return false;
    player.connected = false;
    return true;
  }

  /** Name and look, field by field. A refused field is reported; the rest still applies. */
  update(id: PlayerId, rawName: unknown, avatarPatch: unknown): UpdateResult {
    const result: UpdateResult = { changed: false, errors: [] };
    const player = this.player(id);
    if (!player) return result;

    if (rawName !== undefined) {
      const name = typeof rawName === 'string' ? cleanName(rawName) : '';
      if (!isValidName(name)) result.errors.push('name-invalid');
      // Any other slot counts, connected or not: two slots with one name would
      // make "Rejoin as Sam?" ambiguous.
      else if (this.players.some((p) => p.id !== id && sameName(p.name, name))) result.errors.push('name-taken');
      else if (name !== player.name) {
        player.name = name;
        result.changed = true;
      }
    }

    const patch = cleanAvatarPatch(avatarPatch);
    if (patch.color !== undefined && patch.color !== player.avatar.color && this.takenColors(id).has(patch.color)) {
      result.errors.push('color-taken');
      delete patch.color;
    }
    const next: AvatarSpec = { ...player.avatar, ...patch };
    if ((Object.keys(next) as (keyof AvatarSpec)[]).some((key) => next[key] !== player.avatar[key])) {
      player.avatar = next;
      result.changed = true;
    }
    return result;
  }

  /** Ready only means something on the how-to-play screen. */
  setReady(id: PlayerId, ready: boolean): boolean {
    const player = this.player(id);
    if (!player || this.phase !== 'intro' || player.ready === ready) return false;
    player.ready = ready;
    return true;
  }

  // --- the room file ---------------------------------------------------------

  toJSON(): SavedRoom {
    return {
      code: this.code,
      hostToken: this.hostToken,
      phase: this.phase,
      game: this.game,
      goAt: this.goAt,
      paused: this.paused,
      locked: this.locked,
      theme: this.theme,
      hostSeq: this.hostSeq,
      hostGoneAt: this.hostGoneAt,
      nextJoinOrder: this.nextJoinOrder,
      players: this.players,
    };
  }

  /**
   * Rebuilds a room after a server restart. Nobody is connected yet, so every
   * player is marked disconnected and the host-absence clock starts no later
   * than the moment the file was written. Returns null for a record that does
   * not look like a room.
   */
  static fromJSON(data: unknown, savedAt: number): Room | null {
    if (typeof data !== 'object' || data === null) return null;
    const d = data as Partial<SavedRoom>;
    if (!isRoomCode(d.code) || typeof d.hostToken !== 'string' || !Array.isArray(d.players)) return null;
    const room = new Room(d.code, isThemeId(d.theme) ? d.theme : DEFAULT_THEME, savedAt, d.hostToken);
    room.setPhase(d.phase ?? 'lobby', d.game ?? null, d.goAt ?? null);
    room.paused = d.paused === true;
    room.locked = d.locked === true;
    room.hostSeq = Number(d.hostSeq) || 0;
    room.hostGoneAt = typeof d.hostGoneAt === 'number' ? Math.min(d.hostGoneAt, savedAt) : savedAt;

    const colors = new Set<ColorId>();
    for (const raw of d.players as Partial<PlayerRecord>[]) {
      if (
        typeof raw?.id !== 'string' ||
        typeof raw.token !== 'string' ||
        typeof raw.name !== 'string' ||
        !isAvatarSpec(raw.avatar) ||
        colors.has(raw.avatar.color) ||
        room.player(raw.id)
      ) {
        continue;
      }
      colors.add(raw.avatar.color);
      const nonce = cleanNonce(raw.nonce);
      room.players.push({
        id: raw.id,
        token: raw.token,
        seq: Number(raw.seq) || 0,
        ...(nonce === undefined ? {} : { nonce }),
        name: raw.name,
        avatar: raw.avatar,
        connected: false,
        session: Number(raw.session) || 0,
        score: Number(raw.score) || 0,
        wins: Number(raw.wins) || 0,
        joinOrder: Number(raw.joinOrder) || 0,
        ready: raw.ready === true,
        spectating: raw.spectating === true,
      });
    }
    const highest = room.players.reduce((max, p) => Math.max(max, p.joinOrder), -1);
    room.nextJoinOrder = Math.max(Number(d.nextJoinOrder) || 0, highest + 1);
    return room;
  }
}

/** One room as written to the room file. */
export interface SavedRoom {
  code: RoomCode;
  hostToken: string;
  phase: RoomPhase;
  game: GameRef | null;
  goAt: number | null;
  paused: boolean;
  locked: boolean;
  theme: ThemeId;
  hostSeq: number;
  hostGoneAt: number | null;
  nextJoinOrder: number;
  players: PlayerRecord[];
}

interface SavedFile {
  /** 2 since the avatar's `accessory` became `extra`; older files are ignored. */
  version: 2;
  savedAt: number;
  rooms: SavedRoom[];
}

/** Every live room, by code. */
export class RoomStore {
  readonly rooms = new Map<RoomCode, Room>();

  get size(): number {
    return this.rooms.size;
  }

  get(code: unknown): Room | undefined {
    return typeof code === 'string' ? this.rooms.get(code) : undefined;
  }

  /** A new room with an unused random code, or null when the server is full. */
  create(theme: ThemeId, now: number): Room | null {
    if (this.rooms.size >= MAX_ROOMS) return null;
    for (;;) {
      const code = randomInt(0, 10 ** ROOM_CODE_LENGTH).toString().padStart(ROOM_CODE_LENGTH, '0');
      if (this.rooms.has(code)) continue;
      const room = new Room(code, theme, now);
      this.rooms.set(code, room);
      return room;
    }
  }

  delete(code: RoomCode): boolean {
    return this.rooms.delete(code);
  }

  serialize(now: number): string {
    const file: SavedFile = { version: 2, savedAt: now, rooms: [...this.rooms.values()].map((r) => r.toJSON()) };
    return JSON.stringify(file);
  }

  /**
   * Loads rooms from the text of a room file, skipping anything malformed and
   * any room whose host has already been away too long. Returns how many rooms
   * were restored.
   */
  restore(text: string, now: number): number {
    let file: Partial<SavedFile>;
    try {
      file = JSON.parse(text) as Partial<SavedFile>;
    } catch {
      return 0;
    }
    if (typeof file !== 'object' || file === null || file.version !== 2 || !Array.isArray(file.rooms)) return 0;
    const savedAt = typeof file.savedAt === 'number' ? Math.min(file.savedAt, now) : now;
    let restored = 0;
    for (const raw of file.rooms) {
      const room = Room.fromJSON(raw, savedAt);
      if (!room || this.rooms.has(room.code) || room.msUntilExpiry(now) === 0) continue;
      this.rooms.set(room.code, room);
      restored += 1;
    }
    return restored;
  }
}

// --- room file I/O -----------------------------------------------------------
// Written to a temporary name and renamed, so a crash mid-write never leaves a
// half file behind.

export function readRoomFile(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export async function writeRoomFile(path: string, text: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, text, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

export function writeRoomFileSync(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

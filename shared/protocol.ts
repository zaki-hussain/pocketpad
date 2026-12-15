// The wire protocol (PLAN 2.4 – 2.6). One WebSocket per device, at WS_PATH.
// Every frame is one JSON object with a `t` field naming the message.
//
// The server understands everything here except the contents of `relay.d`,
// which it only forwards: phone -> host, and host -> one, several or all phones.

import type { AvatarSpec } from './avatar.ts';
import type { BuzzPattern, ControllerScreen, PartEvent, PartId, PartPatch } from './controller.ts';
import { NAME_MAX_LENGTH, ROOM_CODE_LENGTH } from './limits.ts';
import type { ScoreDelta } from './scoring.ts';
import type { ThemeId } from './theme.ts';

/**
 * Sent in the first message of a connection. A mismatch is answered with
 * `bad-version`, and the page offers a reload. 2: the avatar's `accessory` became `extra`.
 */
export const PROTOCOL_VERSION = 2;

/** Opaque, short, unique within a room, stable for the life of the room. */
export type PlayerId = string;
/** ROOM_CODE_LENGTH decimal digits, kept as a string so leading zeros survive. */
export type RoomCode = string;

// ---------------------------------------------------------------------------
// Room state
// ---------------------------------------------------------------------------

/**
 *   lobby      library and player grid
 *   intro      how-to-play on the TV, practice controller and Ready on phones
 *   countdown  3-2-1-GO; `goAt` says when GO lands
 *   playing    the game
 *   results    podium, then leaderboard
 */
export const ROOM_PHASES = ['lobby', 'intro', 'countdown', 'playing', 'results'] as const;
export type RoomPhase = (typeof ROOM_PHASES)[number];

/** The library entry in play. `name` is included so phones need no game code. */
export interface GameRef {
  id: string;
  name: string;
}

/** A player as everyone in the room sees them. Tokens are never in here. */
export interface PlayerPublic {
  id: PlayerId;
  name: string;
  avatar: AvatarSpec;
  /** False while the phone is locked, refreshing or gone. The slot is kept. */
  connected: boolean;
  /**
   * Goes up by one every time a phone attaches to this slot (join, rejoin,
   * reclaim). The host re-sends the controller screen when it changes, which
   * also covers a refresh too quick for `connected` to flip.
   */
  session: number;
  /** Session leaderboard. */
  score: number;
  wins: number;
  /** 0 for the first player to join, then 1, 2, … Never reused. */
  joinOrder: number;
  /** Pressed Ready during `intro`. Cleared by the server on every phase change. */
  ready: boolean;
  /**
   * Joined while a game was under way: watches until the room is back in the
   * lobby, when the server clears this.
   */
  spectating: boolean;
}

/** The whole room. Broadcast to every device on any change. */
export interface RoomSnapshot {
  code: RoomCode;
  phase: RoomPhase;
  /** Null in the lobby. */
  game: GameRef | null;
  /** Server time (ms) of GO. Set only in `countdown`. */
  goAt: number | null;
  paused: boolean;
  /** No new players may join. Existing players can still rejoin. */
  locked: boolean;
  theme: ThemeId;
  /** False while the big screen is away; phones show "Reconnecting…". */
  hostConnected: boolean;
  /** In join order. */
  players: PlayerPublic[];
  /** Server clock (ms) when this snapshot was made. */
  now: number;
}

// ---------------------------------------------------------------------------
// Relay payloads: host <-> phone, opaque to the server
// ---------------------------------------------------------------------------

/** Axis values travel as integers from -AXIS_SCALE to AXIS_SCALE. */
export const AXIS_SCALE = 100;

export function encodeAxis(value: number): number {
  return Math.round(Math.max(-1, Math.min(1, value)) * AXIS_SCALE);
}

export function decodeAxis(wire: number): number {
  return Math.max(-1, Math.min(1, wire / AXIS_SCALE));
}

/**
 * Phone -> host. Tuples, to keep the hot path small.
 *
 *   ['a', partId, x, y]        continuous input. x and y are encoded axis values.
 *                              State, not events: sent at most INPUT_RATE_HZ times a
 *                              second, only when changed, and always ends on 0, 0.
 *                              The host keeps the latest value per part.
 *   ['e', partId, event, rev]  discrete input, delivered in order. `rev` is the
 *                              revision of the screen the player was looking at;
 *                              the host drops events from a screen it has replaced.
 */
export type PhoneToHost = ['a', PartId, number, number] | ['e', PartId, PartEvent, number];

/**
 * The part id of the small joystick on the phone's lobby screen (PLAN 5.4). It
 * travels as ordinary continuous input, ['a', LOBBY_STICK_ID, x, y], and the
 * host's lobby playground reads it. Added after the freeze, and optional: a
 * page that does not know it never sends it, and a host that does not know it
 * ignores it, so that player's avatar simply stands still.
 */
export const LOBBY_STICK_ID: PartId = 'lobby';

/**
 * Host -> phone.
 *
 *   ['s', screen, rev]          show this controller screen (null: no controller,
 *                               the phone falls back to its screen for the room
 *                               phase). `rev` goes up with every 's' sent to that
 *                               phone. The host remembers the last one per player
 *                               and re-sends it when the player's `session` changes.
 *   ['p', partId, patch, rev]   change some props of one part on screen `rev`.
 *                               Ignored by the phone if it is showing another rev.
 *   ['b', pattern]              fire feedback on this phone.
 */
export type HostToPhone =
  | ['s', ControllerScreen | null, number]
  | ['p', PartId, PartPatch, number]
  | ['b', BuzzPattern];

/** Who a host relay goes to: one player, several, or every connected player. */
export type RelayTarget = PlayerId | PlayerId[] | '*';

// ---------------------------------------------------------------------------
// Shared small messages
// ---------------------------------------------------------------------------

/** Clock sync and heartbeat. `c` is the sender's clock (ms), echoed back. */
export interface PingMessage {
  t: 'ping';
  c: number;
}

/** `s` is the server clock (ms) at the moment of reply. */
export interface PongMessage {
  t: 'pong';
  c: number;
  s: number;
}

export const ERROR_CODES = [
  'bad-message', // not JSON, unknown `t`, or missing fields
  'bad-version', // PROTOCOL_VERSION mismatch: the page is stale, reload it
  'too-large', // frame over the size cap
  'rate-limited', // too many join attempts from this address
  'not-allowed', // message not valid for this connection's role or state
  'room-not-found', // no room with that code
  'room-locked', // host has locked the room to new players
  'room-full', // MAX_PLAYERS reached
  'bad-token', // rejoin or resume with a wrong or cancelled token
  'name-invalid', // empty after trimming, or too long
  'name-taken', // a connected player already has this name
  'color-taken', // someone else holds that colour
  'internal', // server fault
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorMessage {
  t: 'error';
  code: ErrorCode;
  /** For logs and developers; never shown to players. */
  detail?: string;
}

/** Why a room stopped existing. */
export type CloseReason = 'host-ended' | 'host-timeout' | 'server-shutdown';

/** The room is gone. Devices forget their saved session. */
export interface ClosedMessage {
  t: 'closed';
  reason: CloseReason;
}

/** A newer connection took over this slot ("Moved to another tab"). Do not reconnect. */
export interface ReplacedMessage {
  t: 'replaced';
}

export interface RoomMessage {
  t: 'room';
  room: RoomSnapshot;
}

/**
 * Numbered commands. A command (anything below with an optional `n`) may carry
 * a number that goes up by one with each command the sender issues in a room,
 * starting from the `seq` in its welcome plus one. The server applies each
 * number once, answers with `ack`, and ignores a number it has already seen.
 * So a sender that is unsure a command arrived (the link died around then)
 * simply sends it again after reconnecting, and it can never apply twice.
 * Commands without `n` are applied as they come and are not acknowledged.
 *
 * `n` in an `ack` is the highest number applied so far for this sender.
 */
export interface AckMessage {
  t: 'ack';
  n: number;
}

// ---------------------------------------------------------------------------
// Host -> server
// ---------------------------------------------------------------------------

export type HostToServer =
  /** First message of a new host. Answered with `host:welcome`. */
  | { t: 'host:create'; v: number; theme?: ThemeId }
  /** First message of a returning host (refresh). Answered with `host:welcome` or `bad-token`. */
  | { t: 'host:resume'; v: number; code: RoomCode; hostToken: string }
  /** Remove a player: cancels their token and frees their colour. */
  | { t: 'host:kick'; playerId: PlayerId; n?: number }
  | { t: 'host:lock'; locked: boolean; n?: number }
  /**
   * Move the room to a phase. All three fields are always sent: `game` is null
   * for the lobby, `goAt` is null outside `countdown`. Clears every `ready`
   * flag and un-pauses; entering the lobby also clears `spectating`.
   */
  | { t: 'host:phase'; phase: RoomPhase; game: GameRef | null; goAt: number | null; n?: number }
  | { t: 'host:pause'; paused: boolean; n?: number }
  | { t: 'host:theme'; theme: ThemeId; n?: number }
  /** Add to the session leaderboard. Unknown player ids are ignored. */
  | { t: 'host:scores'; deltas: ScoreDelta[]; n?: number }
  /** End the session: every device gets `closed` and the room is deleted. */
  | { t: 'host:end'; n?: number }
  /** Forward `d` to phones. Disconnected targets are skipped, not queued. */
  | { t: 'relay'; to: RelayTarget; d: HostToPhone }
  | PingMessage;

// ---------------------------------------------------------------------------
// Phone -> server
// ---------------------------------------------------------------------------

export type PhoneToServer =
  /**
   * First message of a new player. `avatar` fields that are missing or invalid
   * are filled in by the server; a taken colour is swapped for a free one, not
   * refused. Answered with `player:welcome`, `player:reclaim` or an error.
   *
   * `reclaim: true` takes over the slot of the disconnected player with this
   * name, after the phone showed the offer from `player:reclaim`.
   *
   * `nonce` is a random string the phone makes up for this join. If the welcome
   * is lost and the phone sends the same join again, the server recognises the
   * nonce and hands back the player the first attempt created, instead of
   * treating the phone as a stranger who wants a name that is now taken.
   */
  | { t: 'player:join'; v: number; code: RoomCode; name: string; avatar?: Partial<AvatarSpec>; reclaim?: boolean; nonce?: string }
  /** First message of a returning player. Answered with `player:welcome` or `bad-token`. */
  | { t: 'player:rejoin'; v: number; code: RoomCode; playerId: PlayerId; token: string }
  /**
   * Change name and/or look. Applied field by field; a colour someone else
   * holds is answered with `color-taken` and the rest still applies.
   */
  | { t: 'player:update'; name?: string; avatar?: Partial<AvatarSpec>; n?: number }
  | { t: 'player:ready'; ready: boolean; n?: number }
  /** Leave for good: frees the slot and the colour. */
  | { t: 'player:leave' }
  /** Forward `d` to the host. Dropped while the host is away. */
  | { t: 'relay'; d: PhoneToHost }
  | PingMessage;

export type ClientToServer = HostToServer | PhoneToServer;

// ---------------------------------------------------------------------------
// Server -> host
// ---------------------------------------------------------------------------

export type ServerToHost =
  /**
   * The room is yours. Save `code` and `hostToken` to resume after a refresh.
   * `seq` is the highest numbered command applied for this host so far.
   */
  | { t: 'host:welcome'; code: RoomCode; hostToken: string; resumed: boolean; room: RoomSnapshot; seq?: number }
  | RoomMessage
  | AckMessage
  | { t: 'relay'; from: PlayerId; d: PhoneToHost }
  | ClosedMessage
  | ReplacedMessage
  | ErrorMessage
  | PongMessage;

// ---------------------------------------------------------------------------
// Server -> phone
// ---------------------------------------------------------------------------

export type ServerToPhone =
  /**
   * You are in. Save `code`, `playerId` and `token` to come back as yourself.
   * `seq` is the highest numbered command applied for this player so far.
   */
  | { t: 'player:welcome'; playerId: PlayerId; token: string; rejoined: boolean; room: RoomSnapshot; seq?: number }
  /**
   * A disconnected player has this name. The phone asks "Rejoin as <name>?" and
   * re-sends `player:join` with `reclaim: true`, or picks another name.
   */
  | { t: 'player:reclaim'; name: string }
  | RoomMessage
  | AckMessage
  | { t: 'relay'; d: HostToPhone }
  /** Removed by the host. Forget the saved session; do not reconnect. */
  | { t: 'kicked' }
  | ClosedMessage
  | ReplacedMessage
  | ErrorMessage
  | PongMessage;

export type ServerToClient = ServerToHost | ServerToPhone;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The message with a given `t` from a message union. */
export type MessageOf<Union extends { t: string }, T extends Union['t']> = Extract<Union, { t: T }>;

/** What a device keeps in local storage to come back after a refresh. */
export interface SavedPlayerSession {
  code: RoomCode;
  playerId: PlayerId;
  token: string;
}

export interface SavedHostSession {
  code: RoomCode;
  hostToken: string;
}

/** Local-storage keys. */
export const STORAGE_KEYS = {
  playerSession: 'pocketpad:player',
  hostSession: 'pocketpad:host',
  /** The running game's last checkpoint (PLAN 3.5). Host only. */
  checkpoint: 'pocketpad:checkpoint',
} as const;

/**
 * Estimates `serverTime - localTime` from one ping round trip, assuming the
 * trip took equally long each way. `receivedAt` is the local clock on reply.
 */
export function clockOffset(pong: PongMessage, receivedAt: number): number {
  const roundTrip = receivedAt - pong.c;
  return pong.s + roundTrip / 2 - receivedAt;
}

/** Trims and collapses whitespace in a player name. */
export function cleanName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/** True for a name that is already clean, not empty and not too long. */
export function isValidName(name: string): boolean {
  const length = [...name].length;
  return name === cleanName(name) && length >= 1 && length <= NAME_MAX_LENGTH;
}

/** Names are compared without regard to case when checking for duplicates. */
export function sameName(a: string, b: string): boolean {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

export function isRoomCode(value: unknown): value is RoomCode {
  return typeof value === 'string' && value.length === ROOM_CODE_LENGTH && /^\d+$/.test(value);
}

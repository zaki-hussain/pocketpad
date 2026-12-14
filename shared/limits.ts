// Hard limits and timings shared by the server, the host and the phones.

/** Player slots in a room (PLAN 0, 2.4). */
export const MAX_PLAYERS = 12;

/** Longest player name, in characters. */
export const NAME_MAX_LENGTH = 12;

/** Room codes are this many decimal digits. */
export const ROOM_CODE_LENGTH = 6;

/** Continuous input (joystick, tilt) is sent at most this often, and only when it changes. */
export const INPUT_RATE_HZ = 30;
export const INPUT_INTERVAL_MS = Math.round(1000 / INPUT_RATE_HZ);

/** A room with no host connected is deleted after this long (PLAN 2.4, 3.5). */
export const HOST_ABSENCE_TIMEOUT_MS = 30 * 60 * 1000;

/** Largest single WebSocket frame accepted from a phone / from the host, in bytes. */
export const MAX_PHONE_MESSAGE_BYTES = 64 * 1024;
export const MAX_HOST_MESSAGE_BYTES = 256 * 1024;

/** Clock sync doubles as the heartbeat. A socket silent for the timeout is dropped. */
export const PING_INTERVAL_MS = 5_000;
export const PING_TIMEOUT_MS = 15_000;

/** Delays between reconnection attempts; the last value repeats. */
export const RECONNECT_BACKOFF_MS = [250, 500, 1_000, 2_000, 4_000] as const;

/** Join attempts allowed per network address per minute (six digits are guessable). */
export const JOIN_ATTEMPTS_PER_MINUTE = 12;

/** Caps on one drawing (see `Drawing` in controller.ts). */
export const MAX_DRAWING_STROKES = 400;
export const MAX_DRAWING_POINTS = 6_000;

/** Longest text a text-input part may submit, whatever the part asks for. */
export const MAX_TEXT_INPUT_LENGTH = 120;

/** Where things live on the network. */
export const WS_PATH = '/ws';
export const HEALTH_PATH = '/healthz';
export const DEFAULT_PORT = 3000;

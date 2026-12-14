// The lobby (PLAN 5.2): the join card with its QR code, the players, and the
// library. It only draws what a room snapshot says and reports what the host
// clicks; the shell in index.ts owns the connection.

import qrcode from 'qrcode-generator';
import type { PlayerId, PlayerPublic, RoomCode, RoomSnapshot } from '../../../shared/protocol.ts';
import { MAX_PLAYERS } from '../../../shared/limits.ts';
import { icon, setPlayerColor } from '../design/index.ts';
import { avatarSvg } from '../avatar/index.ts';
import { button, h, modal, playerChip } from '../ui/index.ts';
import type { PlayerChipHandle } from '../ui/index.ts';
import { libraryCard } from './library.ts';
import type { GameManifest } from '../sdk/types.ts';
import type { LibraryCard } from './library.ts';

// ---------------------------------------------------------------------------
// Join link and QR code
// ---------------------------------------------------------------------------

/** The address a phone opens to join: what the QR code holds. */
export function joinUrl(origin: string, code: RoomCode): string {
  return `${origin.replace(/\/+$/, '')}/join?code=${code}`;
}

/** The site as people would type it: no scheme, no `www.`, no trailing slash. */
export function siteLabel(origin: string): string {
  return origin
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '');
}

/** "482913" as "482 913". */
export function formatCode(code: RoomCode): string {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)} ${code.slice(half)}`;
}

/** The QR code for a text as rows of dark (true) and light modules, without a quiet zone. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => qr.isDark(row, col)));
}

/** Light modules kept clear around a QR code, as the standard asks. */
const QUIET_ZONE = 4;

/** The QR code as an SVG that takes its colours from `currentColor` and its parent's background. */
export function qrSvg(text: string): SVGSVGElement {
  const matrix = qrMatrix(text);
  const size = matrix.length + QUIET_ZONE * 2;
  let d = '';
  matrix.forEach((cells, row) => {
    let col = 0;
    while (col < cells.length) {
      if (!cells[col]) {
        col++;
        continue;
      }
      let run = 1;
      while (cells[col + run]) run++;
      d += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h${run}v1h-${run}z`;
      col += run;
    }
  });
  const holder = document.createElement('div');
  holder.innerHTML =
    `<svg class="host-qr" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code">` +
    `<path fill="currentColor" d="${d}"/></svg>`;
  return holder.firstElementChild as SVGSVGElement;
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

export interface LobbyOptions {
  /** Where overlays go: the stage element. */
  overlayParent: HTMLElement;
  entries: readonly GameManifest[];
  /** The site's address, e.g. `https://play.example.com`. */
  origin: string;
  onKick(playerId: PlayerId): void;
  onPick(entry: GameManifest): void;
  /** A pick that does not fit the room. */
  onRefuse?(entry: GameManifest): void;
  onSettings(): void;
  onFullscreen(): void;
  /** Opens the library screen (library-screen.ts). Given, the top bar has a Games button. */
  onLibrary?(): void;
}

export interface Lobby {
  el: HTMLElement;
  /** Draws the room. Call with every snapshot. */
  render(room: RoomSnapshot): void;
  /** Changes the address on the join card and in the QR code. */
  setOrigin(origin: string): void;
  /** Number of players that can play right now. */
  readonly ready: number;
  dispose(): void;
}

interface Seat {
  el: HTMLButtonElement;
  chip: PlayerChipHandle;
  player: PlayerPublic;
}

/** Empty seats shown while the room is small, so the grid never looks broken. */
const SEATS_SHOWN = 6;

export function createLobby(options: LobbyOptions): Lobby {
  let origin = options.origin;
  let code: RoomCode | null = null;
  let shownLink = '';
  let ready = 0;
  const seats = new Map<PlayerId, Seat>();
  let kickModal: { close(): void; playerId: PlayerId } | null = null;

  // --- Top bar ---
  const games = options.onLibrary ? button({ label: 'Games', iconEnd: 'arrow-right', size: 's', onPress: options.onLibrary }) : null;
  games?.setAttribute('data-action', 'library');
  const top = h(
    'header',
    { class: 'host-top' },
    h('div', { class: 'host-logo' }, 'Pocketpad'),
    h(
      'div',
      { class: 'host-top__actions' },
      games,
      button({ label: 'Full screen', variant: 'soft', size: 's', onPress: options.onFullscreen }),
      button({ label: 'Settings', variant: 'soft', size: 's', onPress: options.onSettings }),
    ),
  );

  // --- Join card ---
  const site = h('div', { class: 'host-join__site' });
  const qrBox = h('div', { class: 'host-join__qr' });
  const lockBadge = h('div', { class: 'host-join__lock' }, icon('lock'));
  const codeEl = h('div', { class: 'host-join__code', 'aria-label': 'Room code' });
  const join = h('aside', { class: 'host-join pp-card' }, site, qrBox, codeEl, lockBadge);

  const drawJoin = (): void => {
    site.textContent = siteLabel(origin);
    if (!code) return;
    codeEl.textContent = formatCode(code);
    const link = joinUrl(origin, code);
    if (link === shownLink) return;
    shownLink = link;
    qrBox.textContent = '';
    qrBox.append(qrSvg(link));
    qrBox.dataset.link = link;
  };

  // --- Players ---
  const grid = h('div', { class: 'host-players__grid' });
  const players = h('section', { class: 'host-players', 'aria-label': 'Players' }, grid);

  const openKick = (seat: Seat): void => {
    kickModal?.close();
    const big = avatarSvg(seat.player.avatar, { size: 220, expression: seat.player.connected ? 'idle' : 'asleep' });
    const body = h('div', { class: 'host-kick' }, big);
    setPlayerColor(body, seat.player.avatar.color);
    const playerId = seat.player.id;
    const handle = modal({
      title: seat.player.name,
      body: [body],
      parent: options.overlayParent,
      actions: [
        button({ label: 'Keep', variant: 'soft', onPress: () => handle.close() }),
        button({
          label: 'Kick',
          variant: 'danger',
          onPress: () => {
            handle.close();
            options.onKick(playerId);
          },
        }),
      ],
      onClose: () => {
        if (kickModal?.playerId === playerId) kickModal = null;
      },
    });
    kickModal = { close: handle.close, playerId };
  };

  const drawPlayers = (room: RoomSnapshot): void => {
    const size = room.players.length > SEATS_SHOWN ? 's' : 'm';
    grid.dataset.size = size;
    const scored = room.players.some((p) => p.score > 0);
    const present = new Set<PlayerId>();
    for (const player of room.players) {
      present.add(player.id);
      const state = player.connected ? 'idle' : 'asleep';
      const score = scored ? player.score : undefined;
      let seat = seats.get(player.id);
      if (!seat) {
        const chip = playerChip({ name: player.name, avatar: player.avatar, state, score, layout: 'stack', size });
        const el = h('button', { type: 'button', class: 'host-seat is-new', 'data-player': player.id }, chip.el);
        const made: Seat = { el, chip, player };
        el.addEventListener('click', () => openKick(made));
        seats.set(player.id, made);
        seat = made;
      } else {
        seat.chip.update({ name: player.name, avatar: player.avatar, state, score });
      }
      seat.player = player;
      seat.el.setAttribute('aria-label', player.name);
      // The chip's size is fixed when it is made; the grid shrinks everyone once it needs two rows.
      seat.chip.el.classList.toggle('pp-chip--s', size === 's');
      // Keeps join order even after someone leaves and the rest shuffle up.
      grid.append(seat.el);
    }
    for (const [id, seat] of seats) {
      if (present.has(id)) continue;
      seat.el.remove();
      seats.delete(id);
      if (kickModal?.playerId === id) kickModal.close();
    }
    for (const ghost of grid.querySelectorAll('.host-seat--empty')) ghost.remove();
    for (let i = room.players.length; i < Math.min(SEATS_SHOWN, MAX_PLAYERS); i++) {
      grid.append(h('div', { class: 'host-seat host-seat--empty', 'aria-hidden': 'true' }));
    }
  };

  // --- Library ---
  const shelf = h('div', { class: 'host-library__grid' });
  const library = h('section', { class: 'host-library', 'aria-label': 'Games' }, shelf);
  const cards: LibraryCard[] = options.entries.map((entry) => {
    const card = libraryCard(entry, (picked, ok) => {
      if (ok) {
        options.onPick(picked);
        return;
      }
      card.refuse();
      options.onRefuse?.(picked);
    });
    shelf.append(card.el);
    return card;
  });
  library.hidden = cards.length === 0;

  const el = h('div', { class: 'host-lobby host-safe' }, top, join, players, library);
  el.dataset.library = cards.length ? 'yes' : 'no';
  drawJoin();

  return {
    el,
    get ready() {
      return ready;
    },
    render(room) {
      code = room.code;
      drawJoin();
      join.dataset.locked = String(room.locked);
      drawPlayers(room);
      ready = room.players.filter((p) => p.connected).length;
      el.dataset.rows = room.players.length > SEATS_SHOWN ? '2' : '1';
      for (const card of cards) card.setPlayers(ready);
    },
    setOrigin(next) {
      origin = next;
      drawJoin();
    },
    dispose() {
      kickModal?.close();
      el.remove();
    },
  };
}

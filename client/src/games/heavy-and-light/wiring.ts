// Wires: which plates and switches light which lamps, and which lamps drive
// which pieces (gates, bridges, lifts, fans). Plain data, no world: the room
// works out what is pressed, and this says what that powers.
//
// A lamp is lit while any source wired to it is pressed. A piece is powered
// while all of its lamps are lit, so two lamps on a gate mean two people.

export type SourceKind = 'plate' | 'switch';
export type PieceKind = 'gate' | 'bridge' | 'lift' | 'fan';

export interface Wiring {
  /** Plates and switches, by id. */
  sources: Map<string, SourceKind>;
  /** Each lamp's sources. */
  lamps: Map<string, string[]>;
  /** Each piece's lamps, and what it is. */
  pieces: Map<string, { kind: PieceKind; lamps: string[] }>;
}

export interface Power {
  lamps: Set<string>;
  pieces: Set<string>;
}

const PIECE_OF: Readonly<Record<string, PieceKind>> = { gate: 'gate', bridge: 'bridge', platform: 'lift', zone: 'fan' };

/** The wiring of a level, from its things and links (a parsed kit Level has both). */
export function wiringOf(level: { things: readonly { id: string; type: string }[]; links: readonly { from: string; to: string }[] }): Wiring {
  const type = new Map(level.things.map((t) => [t.id, t.type]));
  const sources = new Map<string, SourceKind>();
  const lamps = new Map<string, string[]>();
  const pieces = new Map<string, { kind: PieceKind; lamps: string[] }>();
  for (const t of level.things) {
    if (t.type === 'plate' || t.type === 'switch') sources.set(t.id, t.type);
    if (t.type === 'lamp') lamps.set(t.id, []);
  }
  for (const { from, to } of level.links) {
    if (sources.has(from) && lamps.has(to)) lamps.get(to)!.push(from);
    const kind = PIECE_OF[type.get(to) ?? ''];
    if (lamps.has(from) && kind) {
      const piece = pieces.get(to) ?? { kind, lamps: [] };
      piece.lamps.push(from);
      pieces.set(to, piece);
    }
  }
  return { sources, lamps, pieces };
}

/** What is lit and powered while these sources are pressed. */
export function power(wiring: Wiring, pressed: ReadonlySet<string>): Power {
  const lamps = new Set<string>();
  for (const [id, from] of wiring.lamps) if (from.some((s) => pressed.has(s))) lamps.add(id);
  const pieces = new Set<string>();
  for (const [id, piece] of wiring.pieces) if (piece.lamps.length > 0 && piece.lamps.every((l) => lamps.has(l))) pieces.add(id);
  return { lamps, pieces };
}

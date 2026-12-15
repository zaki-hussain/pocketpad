// The magnet rule (DESIGN.md "Rules"): same poles push, opposite poles pull,
// between any two magnets within MAGNET_RANGE. The force does not grow or fade
// with distance inside the range, so a pull is the same pull anywhere in the
// ring. Both sides feel it, by their mass; forces from several magnets add up.
//
//   players  a pole the player flips; mass 1; not moved while on their feet
//   crates   a printed pole; mass 2. Cargo: players and plates push and pull
//            a crate, but a crate never moves a player (else a crate would be
//            a booster anyone could slide about and use alone)
//   plates   fixed tiles with a printed pole; never move. A run of touching
//            plates of one pole counts as one magnet, measured to its nearest
//            face, so a long ceiling of plates pulls like one plate. Plates act
//            only straight out from a face, on what is in front of it: past
//            the end of a run or round its corner they let go, so a hang ends
//            where the plates do and nobody crawls round a plated lip.
//
// Nothing acts on what it stands on, or on what stands on it: nobody lifts
// the crate under their own feet.
//
// A plates-only magnet (a player hanging hands-off, DESIGN.md "Idle") feels
// the plates and nothing else, and nothing feels it.
//
// Held: a free magnet pulled by anchors (rooted players, plates, a clamped
// crate) at least as hard as its weight is held: one anchor holds a player, a
// crate (twice the weight) takes two. The room turns a held body's gravity off
// and slows it, so a tow glides straight in to the anchor instead of dropping
// short of a ledge, and a hang clings.
//
// Pure: no ctx, no kit calls. The room (room.ts) feeds it the bodies each step
// and adds the accelerations it returns with the kit's addForce.

import type { Rect, Vec2 } from '../../sdk/helpers.ts';
import type { Pole } from './levels.ts';
import { GRAVITY, MAGNET_FORCE, MAGNET_RANGE } from './tuning.ts';

export interface Magnet {
  id: string;
  /** Centre, world units. */
  x: number;
  y: number;
  pole: Pole;
  mass: number;
  /** False: it pushes and pulls but is not moved (a player on their feet). */
  free: boolean;
  /** A crate: it is moved like any magnet, but never moves a player. */
  cargo?: boolean;
  /** The body it stands on, if any: the two never act on each other. */
  on?: string | null;
  /**
   * Plates only: a player in a flight of their own who has not touched the
   * phone for a while. Plates still hold or push them; other magnets neither
   * move them nor feel them.
   */
  plates?: boolean;
}

/** Touching plate tiles of one pole: one fixed magnet. */
export interface Strip {
  id: string;
  pole: Pole;
  rects: Rect[];
}

/** One pair in range, for drawing the field line and crediting launches and tows. */
export interface FieldLink {
  kind: 'push' | 'pull';
  /** Body ids; `b` is a strip id when `strip` is true. */
  a: string;
  b: string;
  strip: boolean;
  /** Where the line runs: a's centre to b's centre, or to the strip's nearest point. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** What one source did to one body this step, as an acceleration. */
export interface Contribution {
  from: string;
  kind: 'push' | 'pull';
  ax: number;
  ay: number;
}

export interface FieldResult {
  /** Summed acceleration per free body id. */
  accel: Map<string, Vec2>;
  /** Per body, every source acting on it (players only need this, for the awards). */
  sources: Map<string, Contribution[]>;
  links: FieldLink[];
  /** Free magnets pulled by anchors (rooted players, plates, clamped crates) at least as hard as their weight. */
  held: Set<string>;
}

export interface FieldOptions {
  range?: number;
  force?: number;
  /** The pull from anchors that holds a body up: its weight, as an acceleration (gravity). */
  weight?: number;
}

function nearestOnRect(p: Vec2, r: Rect): Vec2 {
  return { x: Math.min(Math.max(p.x, r.x), r.x + r.w), y: Math.min(Math.max(p.y, r.y), r.y + r.h) };
}

/**
 * The strip's point nearest to `p` that faces it: on a plate's side, top or
 * bottom with `p` straight out from it, never a corner `p` sees at a slant.
 * Infinite `d` when `p` is in front of no face (past the run's end, round a corner).
 */
export function nearestOnStrip(p: Vec2, strip: Strip): { x: number; y: number; d: number } {
  let best = { x: 0, y: 0, d: Infinity };
  for (const r of strip.rects) {
    const facing = (p.x >= r.x && p.x <= r.x + r.w) || (p.y >= r.y && p.y <= r.y + r.h);
    if (!facing) continue;
    const q = nearestOnRect(p, r);
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < best.d) best = { x: q.x, y: q.y, d };
  }
  return best;
}

/**
 * Every force between magnets and strips this step. Pairs closer than a hair
 * (one inside the other) have no direction and are skipped.
 */
export function computeField(magnets: readonly Magnet[], strips: readonly Strip[], options: FieldOptions = {}): FieldResult {
  const range = options.range ?? MAGNET_RANGE;
  const force = options.force ?? MAGNET_FORCE;
  const weight = options.weight ?? GRAVITY;
  const accel = new Map<string, Vec2>();
  const sources = new Map<string, Contribution[]>();
  const links: FieldLink[] = [];
  const anchored = new Map<string, number>();

  // `by` is the magnet giving the force, or null for a plate strip (always an anchor).
  const give = (m: Magnet, by: Magnet | null, from: string, kind: 'push' | 'pull', ux: number, uy: number): void => {
    if (!m.free) return;
    if (by?.cargo && !m.cargo) return;
    const k = force / Math.max(m.mass, 1e-6);
    if (kind === 'pull' && (by === null || !by.free)) anchored.set(m.id, (anchored.get(m.id) ?? 0) + k);
    const a = accel.get(m.id) ?? { x: 0, y: 0 };
    a.x += ux * k;
    a.y += uy * k;
    accel.set(m.id, a);
    const list = sources.get(m.id) ?? [];
    list.push({ from, kind, ax: ux * k, ay: uy * k });
    sources.set(m.id, list);
  };

  for (let i = 0; i < magnets.length; i++) {
    const a = magnets[i]!;
    for (let j = i + 1; j < magnets.length; j++) {
      const b = magnets[j]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d >= range || d < 1e-3) continue;
      if ((a.on ?? null) === b.id || (b.on ?? null) === a.id) continue;
      if (a.plates || b.plates) continue;
      const ux = dx / d;
      const uy = dy / d;
      const kind = a.pole === b.pole ? 'push' : 'pull';
      // Push: b goes along (a -> b), a the other way. Pull: towards each other.
      const s = kind === 'push' ? 1 : -1;
      give(b, a, a.id, kind, ux * s, uy * s);
      give(a, b, b.id, kind, -ux * s, -uy * s);
      links.push({ kind, a: a.id, b: b.id, strip: false, ax: a.x, ay: a.y, bx: b.x, by: b.y });
    }
  }

  for (const m of magnets) {
    for (const strip of strips) {
      const near = nearestOnStrip(m, strip);
      if (near.d >= range || near.d < 1e-3) continue;
      const ux = (m.x - near.x) / near.d;
      const uy = (m.y - near.y) / near.d;
      const kind = m.pole === strip.pole ? 'push' : 'pull';
      const s = kind === 'push' ? 1 : -1;
      give(m, null, strip.id, kind, ux * s, uy * s);
      links.push({ kind, a: m.id, b: strip.id, strip: true, ax: m.x, ay: m.y, bx: near.x, by: near.y });
    }
  }

  const held = new Set<string>();
  for (const [id, pull] of anchored) if (pull >= weight - 1e-6) held.add(id);
  return { accel, sources, links, held };
}

/**
 * The level's plates as strips: touching cells (side by side or one above the
 * other) with the same pole join up. `poleAt` says a cell's pole, 0 for none.
 */
export function findStrips(cols: number, rows: number, tile: number, poleAt: (col: number, row: number) => Pole | 0): Strip[] {
  const seen = new Uint8Array(cols * rows);
  const strips: Strip[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const pole = poleAt(col, row);
      if (pole === 0 || seen[row * cols + col]) continue;
      const rects: Rect[] = [];
      const stack: [number, number][] = [[col, row]];
      seen[row * cols + col] = 1;
      while (stack.length > 0) {
        const [c, r] = stack.pop()!;
        rects.push({ x: c * tile, y: r * tile, w: tile, h: tile });
        for (const [nc, nr] of [
          [c + 1, r],
          [c - 1, r],
          [c, r + 1],
          [c, r - 1],
        ] as const) {
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || seen[nr * cols + nc]) continue;
          if (poleAt(nc, nr) !== pole) continue;
          seen[nr * cols + nc] = 1;
          stack.push([nc, nr]);
        }
      }
      strips.push({ id: `strip${strips.length + 1}`, pole, rects });
    }
  }
  return strips;
}

/** Flipping: + becomes -, - becomes +. */
export function flipped(pole: Pole): Pole {
  return pole === 1 ? -1 : 1;
}

/** Poles at a level's start: alternating along the team (+, -, +, -). */
export function startPoles(members: readonly string[]): Record<string, Pole> {
  const out: Record<string, Pole> = {};
  members.forEach((id, i) => {
    out[id] = i % 2 === 0 ? 1 : -1;
  });
  return out;
}

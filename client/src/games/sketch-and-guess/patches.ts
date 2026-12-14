// Changing a phone's screen without replacing it. A screen sent with
// `ctx.controller.set` gets a new revision, and the phone's events from the old
// one are dropped on arrival, so a guess typed just as a hint letter came out
// would be lost. When only some props of the same parts change (the hint, a
// "Close!"), the change goes out as patches instead, which keep the revision.

import { partsOf } from '../../../../shared/controller.ts';
import type { ControllerScreen, PartId, PartPatch } from '../../../../shared/controller.ts';

export interface PartChange {
  partId: PartId;
  patch: PartPatch;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The patches that turn `current` into `next`, or null when they cannot: a
 * different template, a different prompt, or different parts. Timer parts are
 * left alone: the platform moves their clocks itself (pauses).
 */
export function screenChanges(current: ControllerScreen | null, next: ControllerScreen): PartChange[] | null {
  if (!current || current.template !== next.template) return null;
  if (current.template === 'form' && next.template === 'form' && !same(current.prompt, next.prompt)) return null;
  const before = partsOf(current);
  const after = partsOf(next);
  if (before.length !== after.length) return null;
  const changes: PartChange[] = [];
  for (let i = 0; i < after.length; i += 1) {
    const a = before[i]! as unknown as Record<string, unknown>;
    const b = after[i]! as unknown as Record<string, unknown>;
    if (a.type !== b.type || a.id !== b.id) return null;
    if (b.type === 'timer') continue;
    const patch: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (key === 'type' || key === 'id') continue;
      if (b[key] === undefined) {
        if (a[key] !== undefined) patch[key] = null;
      } else if (!same(a[key], b[key])) {
        patch[key] = b[key];
      }
    }
    if (Object.keys(patch).length > 0) changes.push({ partId: b.id as PartId, patch: patch as PartPatch });
  }
  return changes;
}

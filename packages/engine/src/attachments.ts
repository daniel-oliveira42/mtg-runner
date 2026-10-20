import type { ObjectId } from './ids';

/** Reject both a path back to the source and an already circular host chain. */
export function attachmentWouldCycle(
  source: ObjectId,
  host: ObjectId,
  lookup: (id: ObjectId) => { attachedTo: ObjectId | null } | undefined,
): boolean {
  const seen = new Set<ObjectId>([source]);
  let current: ObjectId | null = host;
  while (current !== null) {
    if (seen.has(current)) return true;
    seen.add(current);
    current = lookup(current)?.attachedTo ?? null;
  }
  return false;
}

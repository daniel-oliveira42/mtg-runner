import type { ObjectId, ObjectView } from '@mtg-runner/engine';

/** Keep attachment eligibility here so Auras can later supply their own host rules. */
export function isDraggableAttachment(card: ObjectView): boolean {
  return card.zone === 'battlefield' && card.subtypes.includes('Equipment');
}

export function canSnapAttachment(source: ObjectView, host: ObjectView, battlefield: readonly ObjectView[]): boolean {
  if (!isDraggableAttachment(source) || host.zone !== 'battlefield' || !host.types.includes('Creature')) return false;
  // Never create a cycle, including through another attached permanent.
  const seen = new Set<ObjectId>([source.objectId]);
  let current: ObjectView | undefined = host;
  while (current) {
    if (seen.has(current.objectId)) return false;
    seen.add(current.objectId);
    current = battlefield.find((o) => o.objectId === current!.attachedTo);
  }
  return true;
}

/** undefined cancels the drop; null explicitly detaches on empty battlefield. */
export function attachmentDrop(source: ObjectView, host: ObjectView | undefined, emptyField: boolean, battlefield: readonly ObjectView[]): ObjectId | null | undefined {
  if (!isDraggableAttachment(source)) return undefined;
  if (host) return canSnapAttachment(source, host, battlefield) && host.objectId !== source.attachedTo ? host.objectId : undefined;
  return emptyField && source.attachedTo !== null ? null : undefined;
}

export interface AttachmentDrag {
  from: ObjectId;
  hover: ObjectId | null;
  x: number;
  y: number;
  width: number;
  height: number;
  detach: boolean;
}

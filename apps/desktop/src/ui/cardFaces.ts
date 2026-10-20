import type { CardDefinition, ObjectView } from '@mtg-runner/engine';

/**
 * The faces of a card other than the one that is up — public information that
 * anyone may read without transforming it. A face-down card has none to show.
 */
export function otherFaceIndexes(card: ObjectView, def: CardDefinition | undefined): number[] {
  if (card.faceDown || !def || def.faces.length < 2) return [];
  return def.faces.map((_, i) => i).filter((i) => i !== card.faceIndex);
}
